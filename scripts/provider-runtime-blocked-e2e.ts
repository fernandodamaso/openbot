import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import lockValue from "../native-runtime.lock.json";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { ProviderRuntimeManager } from "../src/main/provider-runtime-manager";
import { parseAgentRuntimeLock } from "./agent-runtime-lock";
import { nextRuntimeStatus } from "./provider-fakes/managed-runtime";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-runtime-blocked-e2e");
const WAIT_MS = 15_000;
const BLOCKLIST_URL = "https://raw.githubusercontent.com/openbot-hub/openbot/main/provider-runtime-blocklist.json";
const LICENSE = "fake OpenCode license\n";

interface Scenario {
  versionBefore: string | null;
  versionAfter: string | null;
  blockedCopyKept: boolean;
}

interface Report {
  passed: boolean;
  pinnedVersion?: string;
  blocked?: Scenario & {
    versionAfterRestart: string | null;
    copyInUseKept: boolean;
    agentCopyKept: boolean;
    unusedCopyKept: boolean;
  };
  notBlocked?: Scenario;
  userCli?: Scenario;
  crashed?: Record<string, CrashView>;
}

interface CrashView {
  phase: string;
  version: string | null;
  offer: string | null;
  message: string | null;
  brokenDownloads: number;
}

const root = await mkdtemp(join(tmpdir(), "openbot-provider-runtime-blocked-e2e-"));
const report: Report = { passed: false };
const baseLock = parseAgentRuntimeLock(lockValue);
const pinnedVersion = baseLock.opencode.version;
const [pinnedMajor] = pinnedVersion.split(".");
const BLOCKED_VERSION = `${Number(pinnedMajor) + 1}.0.0`;
report.pinnedVersion = pinnedVersion;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const executableText = (version: string) => `#!/bin/sh\necho ${version}\n`;

type OpencodeTarget = keyof typeof baseLock.opencode.artifacts;

function isOpencodeTarget(value: string): value is OpencodeTarget {
  return Object.hasOwn(baseLock.opencode.artifacts, value);
}

function lockFor(target: OpencodeTarget) {
  const lock = structuredClone(baseLock);
  lock.opencode.artifacts[target].binarySha256 = sha256(executableText(pinnedVersion));
  lock.opencode.licenseSha256 = sha256(LICENSE);
  return lock;
}

function blocklistFetch(blocked: string[]) {
  return async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== BLOCKLIST_URL) throw new TypeError("fetch failed");
    return new Response(JSON.stringify({ schemaVersion: 1, blocked: { opencode: blocked } }), {
      headers: { "content-type": "application/json" },
    });
  };
}

async function writeCopy(versionRoot: string, version: string, executable: string, recorded: boolean): Promise<void> {
  await mkdir(join(versionRoot, "bin"), { recursive: true });
  const text = executableText(version);
  await writeFile(join(versionRoot, "bin", executable), text, { mode: 0o755 });
  await writeFile(join(versionRoot, "LICENSE"), LICENSE);
  if (!recorded) return;
  const target = basename(dirname(versionRoot));
  const record = {
    layoutVersion: 1,
    runtime: "opencode",
    version,
    target,
    files: { [`bin/${executable}`]: sha256(text), LICENSE: sha256(LICENSE) },
  };
  await writeFile(join(versionRoot, "openbot-install.json"), `${JSON.stringify(record)}\n`);
}

const managers: ProviderRuntimeManager[] = [];

async function startManager(name: string, blocked: string[]) {
  const probe = new ProviderRuntimeManager({ root: join(root, name), isProviderOn: () => false });
  const pinnedExecutable = probe.executablePath("opencode");
  assert.ok(pinnedExecutable, "this platform has a managed OpenCode");
  const pinnedRoot = dirname(dirname(pinnedExecutable));
  const target = basename(dirname(pinnedRoot));
  assert.ok(isOpencodeTarget(target), "the store folder names an OpenCode target");
  const executable = basename(pinnedExecutable);
  const blockedRoot = join(dirname(pinnedRoot), BLOCKED_VERSION);
  await writeCopy(pinnedRoot, pinnedVersion, executable, false);
  await writeCopy(blockedRoot, BLOCKED_VERSION, executable, true);
  const open = async () => {
    const manager = new ProviderRuntimeManager({
      root: join(root, name),
      isProviderOn: (provider) => provider === "opencode",
      lock: lockFor(target),
      fetchImpl: blocklistFetch(blocked),
    });
    managers.push(manager);
    await runCauseEffect(manager.initialize());
    return manager;
  };
  const manager = await open();
  assert.ok(await readFile(join(pinnedRoot, "bin", executable), "utf8"), "the pinned copy is on disk");
  const leaveBlockedCopy = () => writeCopy(blockedRoot, BLOCKED_VERSION, executable, true);
  return { manager, blockedRoot, open, leaveBlockedCopy };
}

const COPILOT_PINNED = baseLock.copilot.version;
const COPILOT_BROKEN = "999.0.0";
const COPILOT_NEXT = "999.0.1";
const COPILOT_LATEST_URL = "https://api.github.com/repos/github/copilot-cli/releases/latest";
const copilotProgram = (version: string) => `#!/bin/sh\necho "GitHub Copilot CLI ${version}."\n`;
const CRASHING_PROGRAM =
  "#!/bin/sh\necho 'dyld: failed to set up thread local variables: unsupported thread-local, larger than 4GB' >&2\nkill -ABRT $$\n";
const FAILING_PROGRAM = "#!/bin/sh\necho 'temporary fault' >&2\nexit 1\n";

async function copilotArchive(name: string, program: string): Promise<Buffer> {
  const folder = join(root, `copilot-${name}`);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "copilot"), program, { mode: 0o755 });
  const archive = `${folder}.tar.gz`;
  execFileSync("tar", ["-czf", archive, "-C", folder, "copilot"]);
  return readFile(archive);
}

async function startCopilot(name: string, options: { installed: boolean; newest: string }) {
  const newest = { version: COPILOT_BROKEN, archive: await copilotArchive(`${name}-newest`, options.newest) };
  const pinnedArchive = await copilotArchive(`${name}-pinned`, copilotProgram(COPILOT_PINNED));
  const store = join(root, name);
  const probe = new ProviderRuntimeManager({ root: store, isProviderOn: () => false });
  const executable = probe.executablePath("copilot");
  assert.ok(executable, "this platform has a managed Copilot");
  const target = basename(dirname(dirname(dirname(executable))));
  assert.ok(isOpencodeTarget(target), "the store folder names a Copilot target");
  const lock = structuredClone(baseLock);
  Object.assign(lock.copilot.artifacts[target], {
    assetSha256: createHash("sha256").update(pinnedArchive).digest("hex"),
    downloadBytes: pinnedArchive.length,
    files: { "bin/copilot": sha256(copilotProgram(COPILOT_PINNED)) },
  });
  if (options.installed) {
    await mkdir(dirname(executable), { recursive: true });
    await writeFile(executable, copilotProgram(COPILOT_PINNED), { mode: 0o755 });
  }
  let brokenDownloads = 0;
  const fetchImpl = async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === BLOCKLIST_URL) return Response.json({ schemaVersion: 1, blocked: { copilot: [] } });
    if (url === COPILOT_LATEST_URL)
      return Response.json({
        tag_name: `v${newest.version}`,
        assets: [
          {
            name: `copilot-${target}.tar.gz`,
            digest: `sha256:${createHash("sha256").update(newest.archive).digest("hex")}`,
            size: newest.archive.length,
          },
        ],
      });
    if (url === lock.copilot.artifacts[target].url) return new Response(new Uint8Array(pinnedArchive));
    if (url.includes(`/copilot-cli/releases/download/v${newest.version}/`)) {
      if (newest.version === COPILOT_BROKEN) brokenDownloads += 1;
      return new Response(new Uint8Array(newest.archive));
    }
    throw new TypeError("fetch failed");
  };
  const open = async () => {
    const manager = new ProviderRuntimeManager({
      root: store,
      isProviderOn: (provider) => provider === "copilot",
      lock,
      fetchImpl,
      availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
    });
    managers.push(manager);
    await runCauseEffect(manager.initialize());
    return manager;
  };
  const view = (manager: ProviderRuntimeManager): CrashView => {
    const { phase, version, availableVersion, message } = manager.getStatus().providers.copilot;
    return { phase, version, offer: availableVersion ?? null, message, brokenDownloads };
  };
  const checkAndSettle = async (manager: ProviderRuntimeManager) => {
    manager.startUpdateChecks();
    await runCauseEffect(manager.checkForUpdates()).catch(() => undefined);
    const busy = () => ["downloading", "finishing"].includes(manager.getStatus().providers.copilot.phase);
    if (busy())
      await nextRuntimeStatus(
        manager,
        "the Copilot update to end",
        (snapshot) => !["downloading", "finishing"].includes(snapshot.providers.copilot.phase),
        WAIT_MS,
      );
    return view(manager);
  };
  const click = async (manager: ProviderRuntimeManager) => {
    await runCauseEffect(manager.downloadAndWait("copilot")).catch(() => undefined);
    return view(manager);
  };
  const recordPath = join(store, `.not-started-versions-${target}.json`);
  return { newest, open, view, checkAndSettle, click, recordPath };
}

async function runCrashedVersion(): Promise<Record<string, CrashView>> {
  const views: Record<string, CrashView> = {};
  const kept = { version: COPILOT_PINNED, offer: null, brokenDownloads: 1 };
  const notStarted = sourceText("error.provider.cliVersionNotStarted", { version: COPILOT_BROKEN });

  const update = await startCopilot("crashed-update", { installed: true, newest: CRASHING_PROGRAM });
  const manager = await update.open();
  views.update = await update.checkAndSettle(manager);
  assert.deepEqual(views.update, { ...kept, phase: "download-error", message: notStarted });
  views.updateRetry = await update.click(manager);
  assert.deepEqual(views.updateRetry, views.update, "Retry tries the version again and gives the same answer");
  await runCauseEffect(manager.stop());
  const restarted = await update.open();
  views.updateAfterRestart = await update.checkAndSettle(restarted);
  assert.deepEqual(views.updateAfterRestart, { ...kept, phase: "ready", message: null });
  await runCauseEffect(restarted.stop());
  update.newest.version = COPILOT_NEXT;
  update.newest.archive = await copilotArchive("next", copilotProgram(COPILOT_NEXT));
  views.nextVersion = await update.checkAndSettle(await update.open());
  assert.equal(views.nextVersion.version, COPILOT_NEXT, "the next version installs as usual");

  const first = await startCopilot("crashed-first-install", { installed: false, newest: CRASHING_PROGRAM });
  const firstManager = await first.open();
  await first.checkAndSettle(firstManager);
  views.firstInstall = await first.click(firstManager);
  assert.deepEqual(views.firstInstall, { ...kept, phase: "ready", message: null });

  const damaged = await startCopilot("damaged-record", { installed: true, newest: copilotProgram(COPILOT_BROKEN) });
  await writeFile(damaged.recordPath, "{ damaged");
  views.damagedRecord = await damaged.checkAndSettle(await damaged.open());
  assert.equal(views.damagedRecord.version, COPILOT_BROKEN, "a damaged record does not stop an update");

  const failing = await startCopilot("failed-without-crash", { installed: true, newest: FAILING_PROGRAM });
  views.withoutCrash = await failing.checkAndSettle(await failing.open());
  assert.equal(views.withoutCrash.offer, COPILOT_BROKEN, "a version that did not crash stays offered");
  assert.equal(existsSync(failing.recordPath), false, "a version that did not crash is not saved");
  return views;
}

const version = (manager: ProviderRuntimeManager) => manager.getStatus().providers.opencode.version;

try {
  const blocked = await startManager("blocked", [BLOCKED_VERSION]);
  const versionBefore = version(blocked.manager);
  assert.equal(versionBefore, BLOCKED_VERSION, "the newest verified copy runs at start");
  const movedBack = nextRuntimeStatus(
    blocked.manager,
    "the move back to the pinned OpenCode",
    (snapshot) =>
      snapshot.providers.opencode.phase === "ready" && snapshot.providers.opencode.version === pinnedVersion,
    WAIT_MS,
  );
  blocked.manager.startUpdateChecks();
  await movedBack;
  await runCauseEffect(blocked.manager.downloadAndWait("opencode"));
  const versionAfter = version(blocked.manager);
  const blockedCopyKept = existsSync(blocked.blockedRoot);
  await runCauseEffect(blocked.manager.stop());
  const restarted = await blocked.open();
  const versionAfterRestart = version(restarted);
  await blocked.leaveBlockedCopy();
  restarted.startUpdateChecks();
  await runCauseEffect(restarted.checkForUpdates()).catch(() => undefined);
  const copyInUseKept = existsSync(blocked.blockedRoot);
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  await utimes(blocked.blockedRoot, old, old);
  restarted.setRunningExecutables(() => [join(blocked.blockedRoot, "bin", "opencode")]);
  await runCauseEffect(restarted.checkForUpdates()).catch(() => undefined);
  const agentCopyKept = existsSync(blocked.blockedRoot);
  restarted.setRunningExecutables(() => []);
  await runCauseEffect(restarted.checkForUpdates()).catch(() => undefined);
  report.blocked = {
    versionBefore,
    versionAfter,
    blockedCopyKept,
    versionAfterRestart,
    copyInUseKept,
    agentCopyKept,
    unusedCopyKept: existsSync(blocked.blockedRoot),
  };
  assert.equal(versionAfter, pinnedVersion, "a copy on a blocked version moves back to the pinned one");
  assert.equal(blockedCopyKept, false, "the blocked copy goes after the move back");
  assert.equal(versionAfterRestart, pinnedVersion, "a restart keeps the pinned copy");
  assert.equal(copyInUseKept, true, "a blocked copy that another OpenBot process stamped stays");
  assert.equal(agentCopyKept, true, "an old copy that an agent's own process runs from stays");
  assert.equal(report.blocked.unusedCopyKept, false, "the next check removes a blocked copy that nothing uses");

  const notBlocked = await startManager("not-blocked", []);
  const notBlockedBefore = version(notBlocked.manager);
  notBlocked.manager.startUpdateChecks();
  await runCauseEffect(notBlocked.manager.checkForUpdates()).catch(() => undefined);
  report.notBlocked = {
    versionBefore: notBlockedBefore,
    versionAfter: version(notBlocked.manager),
    blockedCopyKept: existsSync(notBlocked.blockedRoot),
  };
  assert.equal(report.notBlocked.versionAfter, BLOCKED_VERSION, "a newer copy that is not blocked stays");

  const userCli = await startManager("user-cli", [BLOCKED_VERSION]);
  userCli.manager.setSystemVersion("opencode", BLOCKED_VERSION);
  const userCliBefore = version(userCli.manager);
  userCli.manager.startUpdateChecks();
  await runCauseEffect(userCli.manager.checkForUpdates()).catch(() => undefined);
  report.userCli = {
    versionBefore: userCliBefore,
    versionAfter: version(userCli.manager),
    blockedCopyKept: existsSync(userCli.blockedRoot),
  };
  assert.equal(report.userCli.versionAfter, BLOCKED_VERSION, "OpenBot leaves OpenCode alone next to a user's CLI");

  if (process.platform !== "win32") report.crashed = await runCrashedVersion();

  report.passed = true;
} finally {
  for (const manager of managers) await runCauseEffect(manager.stop()).catch(() => undefined);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
