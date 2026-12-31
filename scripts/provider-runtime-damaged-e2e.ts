import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { AGENT_PROVIDERS, type ProviderRuntimeSnapshot } from "@openbot/contracts/ipc";
import { Effect, Result } from "effect";
import { AgentLifecycleFailed, AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { type CodexCliInfo, chooseInstalledFirst, noteManagedStartFailure, resolveCodexCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { ProviderRuntimeFailure } from "../src/main/provider-runtime-effects";
import { ProviderRuntimeManager } from "../src/main/provider-runtime-manager";
import { idleAgentBrowser, installFakeAgent, waitForProvider } from "./provider-fakes/host";
import { fakeCodexRelease, sha256 } from "./provider-fakes/managed-runtime";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-runtime-damaged-e2e");
const WAIT_MS = 20_000;
const VERSION = "999.0.0";
const OLD_SYSTEM_VERSION = "0.160.0";
const HOST = "codex-code-mode-host";
const root = await mkdtemp(join(tmpdir(), "openbot-provider-runtime-damaged-"));

interface Outcome {
  name: string;
  phase: string;
  damaged: boolean;
  downloads: number;
  cli: string;
}

interface ChatOutcome {
  deliveries: string[];
  crashes: number;
  downloads: number;
  repaired: boolean;
}

const report: { passed: boolean; outcomes: Outcome[]; chats: Record<string, ChatOutcome>; error?: string } = {
  passed: false,
  outcomes: [],
  chats: {},
};

const { program: good, archive, license, pinned: lock, lock: pinnedLock } = fakeCodexRelease(root, VERSION);
const crashing = Buffer.from("#!/bin/sh\nkill -SEGV $$\n".padEnd(good.length, "#"));
assert.equal(crashing.length, good.length, "the damaged program keeps its size");

function installedCodex(version: string): string {
  const executable = join(root, `system-${version}`, "codex");
  mkdirSync(dirname(executable), { recursive: true });
  writeFileSync(executable, `#!/bin/sh\necho "codex-cli ${version}"\n`, { mode: 0o755 });
  writeFileSync(join(dirname(executable), HOST), "host");
  return executable;
}

class Store {
  downloads = 0;
  offline = false;
  readonly folder: string;
  manager: ProviderRuntimeManager;

  constructor(
    readonly name: string,
    readonly systemCandidates: string[] = [],
    readonly prefersInstalled = false,
    readonly runtimeLock = lock,
  ) {
    this.folder = join(root, name);
    this.manager = this.start();
  }

  start(): ProviderRuntimeManager {
    return new ProviderRuntimeManager({
      root: join(this.folder, "store"),
      downloadRoot: join(this.folder, "downloads"),
      platform: "linux",
      architecture: "x64",
      lock: this.runtimeLock,
      isProviderOn: (provider) => provider === "codex",
      prefersInstalledCli: () => this.prefersInstalled,
      availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (this.offline) throw new TypeError("fetch failed");
        if (url.endsWith("/repos/openai/codex/releases/latest")) {
          const name = lock.codex.artifacts["linux-x64"].asset;
          return Response.json({
            tag_name: `rust-v${VERSION}`,
            assets: [{ name, size: archive.length, digest: `sha256:${sha256(archive)}` }],
          });
        }
        if (url.endsWith("/LICENSE")) return new Response(license);
        if (url.endsWith(".tar.gz")) {
          this.downloads += 1;
          return new Response(archive, { headers: { "content-length": String(archive.length) } });
        }
        return new Response("not found", { status: 404 });
      },
    });
  }

  async install(): Promise<void> {
    await runCauseEffect(this.manager.initialize());
    await runCauseEffect(this.manager.checkForUpdates()).catch(() => undefined);
    await runCauseEffect(this.manager.downloadAndWait("codex"));
    assert.equal(this.manager.getStatus().providers.codex.version, VERSION, "the upstream release is installed");
    this.downloads = 0;
  }

  async restart(): Promise<void> {
    await runCauseEffect(this.manager.stop());
    this.manager = this.start();
    await runCauseEffect(this.manager.initialize());
    await runCauseEffect(this.manager.checkForUpdates()).catch(() => undefined);
  }

  program(): string {
    return join(this.folder, "store", "codex", "linux-x64", VERSION, "bin", "codex");
  }

  damage(content = crashing): void {
    const program = this.program();
    const versionRoot = dirname(dirname(program));
    const before = lstatSync(program);
    writeFileSync(program, content);
    utimesSync(program, before.atime, before.mtime);
    const recordPath = join(dirname(versionRoot), `.${VERSION}.verified.json`);
    const record: { files: string[] } = JSON.parse(readFileSync(recordPath, "utf8"));
    record.files = record.files.map((line) => {
      const [path = ""] = line.split("\0");
      const info = lstatSync(join(versionRoot, path), { bigint: true });
      return [path, info.size, info.mtimeNs, info.ctimeNs, info.ino, info.dev].join("\0");
    });
    writeFileSync(recordPath, `${JSON.stringify(record)}\n`);
  }

  async resolveCli(): Promise<string> {
    const found = await runCauseEffect(
      chooseInstalledFirst<CodexCliInfo, unknown>(
        (input) => resolveCodexCli({ systemCandidates: this.systemCandidates, ...input }),
        this.program(),
        true,
        this.prefersInstalled,
      ).pipe(Effect.result),
    );
    const cli = Result.isSuccess(found) ? found.success.cli : null;
    this.manager.setSystemVersion("codex", cli?.source === "system" ? cli.version : null);
    return cli ? `${cli.source} ${cli.version}` : "none";
  }

  async statusEvent(): Promise<void> {
    await runCauseEffect(this.manager.repairDamagedCopies());
    await this.settled();
  }

  async settled(): Promise<void> {
    const busy = (snapshot: ProviderRuntimeSnapshot) =>
      ["downloading", "finishing"].includes(snapshot.providers.codex.phase);
    if (!busy(this.manager.getStatus())) return;
    await new Promise<void>((resolveWait, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name}: the download did not end.`)), WAIT_MS);
      const listener = (snapshot: ProviderRuntimeSnapshot) => {
        if (busy(snapshot)) return;
        clearTimeout(timer);
        this.manager.off("status", listener);
        resolveWait();
      };
      this.manager.on("status", listener);
    });
  }

  async expect(step: string, expected: Omit<Outcome, "name">): Promise<void> {
    const outcome: Outcome = {
      name: `${this.name}: ${step}`,
      phase: this.manager.getStatus().providers.codex.phase,
      damaged: !readFileSync(this.program()).equals(good),
      downloads: this.downloads,
      cli: await this.resolveCli(),
    };
    report.outcomes.push(outcome);
    assert.deepEqual(outcome, { name: outcome.name, ...expected });
  }
}

const REPAIRED = { phase: "ready", damaged: false, downloads: 1, cli: `managed ${VERSION}` };

async function withStore(store: Store, run: (store: Store) => Promise<void>): Promise<void> {
  try {
    await store.install();
    await run(store);
  } finally {
    await runCauseEffect(store.manager.stop()).catch(() => undefined);
  }
}

async function chatCrash(name: string, damaged: boolean): Promise<ChatOutcome> {
  const version = "1.5.20";
  const home = join(root, name);
  const crashes = join(home, "crashes");
  const crashing = join(home, "crashing");
  const source = join(home, "source", "antigravity");
  await installFakeAgent(source, "antigravity-nearly-empty-hold", {
    FAKE_LOG: join(home, "agent.jsonl"),
    FAKE_MODELS: "gemini-fake",
  });
  const crash = `echo crash >> "${crashes}"; kill -SEGV $$`;
  const intact = readFileSync(source, "utf8").replace(
    "#!/bin/sh\n",
    () => `#!/bin/sh\nif [ -f "${crashing}" ] && [ "$1" != --version ]; then ${crash}; fi\n`,
  );
  writeFileSync(source, intact);
  const archivePath = join(home, "antigravity.tar.gz");
  execFileSync("tar", ["-czf", archivePath, "-C", dirname(source), "antigravity"]);
  const release = readFileSync(archivePath);
  const url = "https://example.test/antigravity.tar.gz";
  const chatLock = structuredClone(lock);
  chatLock.antigravity.version = version;
  chatLock.antigravity.artifacts["linux-x64"] = {
    url,
    assetSha256: sha256(release),
    downloadBytes: release.length,
    installedBytes: intact.length,
    executable: "antigravity",
    files: { "bin/antigravity": sha256(Buffer.from(intact)) },
  };
  let downloads = 0;
  const manager = new ProviderRuntimeManager({
    root: join(home, "store"),
    downloadRoot: join(home, "downloads"),
    platform: "linux",
    architecture: "x64",
    lock: chatLock,
    isProviderOn: (provider) => provider === "antigravity",
    availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
    updateRuntime: (runtime, install, signal, onWait, keepsWorkingCopy) =>
      runtime === "antigravity" && downloads > 1
        ? agents
            .updateProviderCli(
              runtime,
              () =>
                install().pipe(Effect.mapError(({ cause }) => new AgentLifecycleFailed({ operation: name, cause }))),
              signal,
              onWait,
              keepsWorkingCopy,
            )
            .pipe(
              Effect.asVoid,
              Effect.mapError(({ cause }) => new ProviderRuntimeFailure({ cause })),
            )
        : install().pipe(Effect.asVoid),
    fetchImpl: async (input) => {
      if (String(input instanceof Request ? input.url : input) !== url) throw new TypeError("fetch failed");
      downloads += 1;
      return new Response(release, { headers: { "content-length": String(release.length) } });
    },
  });
  await runCauseEffect(manager.initialize());
  await runCauseEffect(manager.downloadAndWait("antigravity"));
  const program = join(home, "store", "antigravity", "linux-x64", version, "bin", "antigravity");
  const userData = join(home, "user-data");
  const store = new AgentStore(userData, home, new OpenBotDatabase(userData));
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser: idleAgentBrowser,
    preferredProvider: "antigravity",
    bundledExecutables: manager.bundledExecutables(),
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "antigravity"),
  });
  agents.on("event", (event) => {
    if (event.type === "status") Effect.runFork(manager.repairDamagedCopies());
  });
  const chat = async (agentName: string) => {
    const agent = await runCauseEffect(
      agents.createAgent({
        name: agentName,
        description: "Checks a crash at the start of a chat.",
        avatarSeed: "chat-crash",
        avatarHue: null,
        initialMessage: "Hello.",
      }),
    );
    return waitForProvider(`the message of ${agentName}`, () => {
      const status = mailbox.listQueue(agent.id).deliveries[0]?.status;
      return status === "completed" || status === "failed" ? status : null;
    });
  };
  try {
    await runCauseEffect(agents.initialize());
    const deliveries: string[] = [await chat("Before")];
    if (damaged) writeFileSync(program, `#!/bin/sh\n${crash}\n`.padEnd(intact.length, "#"));
    else writeFileSync(crashing, "");
    deliveries.push(await chat("After"));
    return {
      deliveries,
      crashes: existsSync(crashes) ? readFileSync(crashes, "utf8").trim().split("\n").length : 0,
      downloads: downloads - 1,
      repaired: damaged && readFileSync(program, "utf8") === intact,
    };
  } finally {
    await runCauseEffect(agents.stop());
    await runCauseEffect(manager.stop());
  }
}

try {
  process.env.HOME = root;
  process.env.GEMINI_HOME = join(root, "gemini");
  const [damagedChat, intactChat] = await Promise.all([
    chatCrash("damaged-chat", true),
    chatCrash("intact-chat", false),
  ]);
  report.chats = { damagedChat, intactChat };
  assert.deepEqual(report.chats, {
    damagedChat: { deliveries: ["completed", "completed"], crashes: 1, downloads: 1, repaired: true },
    intactChat: { deliveries: ["completed", "failed"], crashes: 2, downloads: 0, repaired: false },
  });

  const oldCodex = installedCodex(OLD_SYSTEM_VERSION);
  const sameCodex = installedCodex(VERSION);

  await withStore(new Store("older-installed-codex", [oldCodex]), async (store) => {
    store.damage();
    await store.restart();
    assert.equal(await store.resolveCli(), `system ${OLD_SYSTEM_VERSION}`, "the older Codex runs first");
    await store.statusEvent();
    await store.expect("repaired after a restart", REPAIRED);
    store.damage();
    await store.resolveCli();
    await store.statusEvent();
    await store.expect("one automatic repair per run", {
      phase: "ready",
      damaged: true,
      downloads: 1,
      cli: `system ${OLD_SYSTEM_VERSION}`,
    });
    await store.restart();
    await store.resolveCli();
    await store.statusEvent();
    await store.expect("the next run repairs it again", { ...REPAIRED, downloads: 2 });
  });

  await withStore(new Store("no-installed-codex"), async (store) => {
    store.damage();
    assert.equal(await store.resolveCli(), "none", "no Codex starts");
    store.offline = true;
    await store.statusEvent();
    await store.expect("the download fails offline", {
      phase: "download-error",
      damaged: true,
      downloads: 0,
      cli: "none",
    });
    store.offline = false;
    await runCauseEffect(store.manager.download("codex"));
    await store.settled();
    await store.expect("Retry repairs it", REPAIRED);
  });

  await withStore(new Store("zero-filled", [oldCodex]), async (store) => {
    store.damage(Buffer.alloc(good.length));
    assert.equal(await store.resolveCli(), `system ${OLD_SYSTEM_VERSION}`, "the older Codex runs first");
    await store.statusEvent();
    await store.expect("a program of zeros is repaired", REPAIRED);
  });

  await withStore(new Store("pinned-codex", [oldCodex], false, pinnedLock), async (store) => {
    noteManagedStartFailure(store.program());
    await store.statusEvent();
    await store.expect("a pinned copy that answers stays", { ...REPAIRED, downloads: 0 });
    store.damage();
    await store.resolveCli();
    await store.statusEvent();
    await store.expect("a pinned copy that crashes is repaired", REPAIRED);
  });

  await withStore(new Store("pinned-codex-refused", [oldCodex], false, pinnedLock), async (store) => {
    store.damage(Buffer.concat([Buffer.from("\x7fELF"), Buffer.alloc(good.length - 4)]));
    await store.resolveCli();
    await store.statusEvent();
    await store.expect("a pinned copy that Linux refuses is repaired", REPAIRED);
  });

  await withStore(new Store("pinned-codex-start-denied", [oldCodex], false, pinnedLock), async (store) => {
    const lockedInterpreter = join(root, "locked-interpreter");
    writeFileSync(lockedInterpreter, "", { mode: 0o600 });
    store.damage(Buffer.from(`#!${lockedInterpreter}\n`));
    await store.resolveCli();
    await store.statusEvent();
    await store.expect("a pinned copy that may not start is repaired", REPAIRED);
  });

  await withStore(new Store("pinned-codex-manifest", [oldCodex], false, pinnedLock), async (store) => {
    writeFileSync(join(dirname(dirname(store.program())), "codex-package.json"), Buffer.alloc(32));
    store.damage();
    await store.resolveCli();
    await store.statusEvent();
    await store.expect("a pinned copy with a manifest of zeros is repaired", REPAIRED);
  });

  await withStore(new Store("release-unknown", [oldCodex]), async (store) => {
    store.damage();
    store.offline = true;
    await store.restart();
    await store.resolveCli();
    await store.statusEvent();
    await store.expect("no try is used offline", {
      phase: "ready",
      damaged: true,
      downloads: 0,
      cli: `system ${OLD_SYSTEM_VERSION}`,
    });
    store.offline = false;
    await store.statusEvent();
    await store.expect("the repair runs when the release is known", REPAIRED);
  });

  await withStore(new Store("fails-after-version-check"), async (store) => {
    noteManagedStartFailure(store.program());
    await store.statusEvent();
    await store.expect("an intact copy is not downloaded", { ...REPAIRED, downloads: 0 });
    noteManagedStartFailure(store.program());
    await runCauseEffect(store.manager.download("codex"));
    await store.settled();
    await store.expect("a download request does not replace an intact copy", { ...REPAIRED, downloads: 0 });
    store.damage();
    noteManagedStartFailure(store.program());
    await store.statusEvent();
    await store.expect("a damaged copy is repaired", REPAIRED);
  });

  await withStore(new Store("prefers-installed-codex", [oldCodex], true), async (store) => {
    store.damage();
    await store.resolveCli();
    await store.statusEvent();
    await store.expect("the chosen Codex stays", {
      phase: "ready",
      damaged: true,
      downloads: 0,
      cli: `system ${OLD_SYSTEM_VERSION}`,
    });
  });

  await withStore(new Store("same-installed-codex", [sameCodex]), async (store) => {
    store.damage();
    await store.resolveCli();
    await store.statusEvent();
    await store.expect("the installed Codex stays", {
      phase: "ready",
      damaged: true,
      downloads: 0,
      cli: `system ${VERSION}`,
    });
  });

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}

process.stdout.write(
  `provider-runtime-damaged-e2e: ${report.passed ? "passed" : "failed"}, report in ${OUT}/report.json\n`,
);
process.exit(process.exitCode ?? 0);
