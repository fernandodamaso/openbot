import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { IncomingMessage, type RequestOptions, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { join, resolve } from "node:path";
import type { TeamMemberSummary, UpdatePreference, UpdatePreferenceChange, UpdateStatus } from "@openbot/contracts/ipc";
import {
  HOST_UPDATE_EARLY_ACCESS_CAPABILITY,
  HOST_UPDATE_EARLY_ACCESS_CODECS,
  HOST_UPDATE_EARLY_ACCESS_ROUTES,
} from "@openbot/contracts/team-protocol/host-update-early-access-v1";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { AppUpdater, type DownloadExecutorResult, type DownloadUpdateOptions } from "electron-updater/out/AppUpdater";
import { parseUpdateInfo } from "electron-updater/out/providers/Provider";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { HostedUpdateAdapter } from "../src/main/hosted-update-adapter";
import { RequestedUpdate } from "../src/main/requested-update";
import { HttpError } from "../src/main/team-api/http-error";
import type { TeamApiRequestContext } from "../src/main/team-api/request-context";
import { routeHostUpdate } from "../src/main/team-api/route-host-update";
import { checkRestartReadiness } from "../src/main/update-readiness";
import { UpdateService } from "../src/main/update-service";
import { parseReleases, startedJobNames } from "./github-releases";
import { mergeMacUpdateManifests } from "./merge-mac-update-manifests";
import { automaticRaise, decide, postOnce, type Report, requestRaise, stepOf } from "./release-health";
import { firstPercentageAfter, nextRolloutStep } from "./rollout-steps";
import { readScriptArguments } from "./script-arguments";
import {
  assertOnlyStagingChanged,
  readStagingPercentage,
  readUpdateManifest,
  setStagingPercentage,
  UPDATE_MANIFESTS,
  type UpdateManifest,
} from "./update-rollout";

const logger = createOpenBotLogger("update-rollout-e2e");
const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build/update-rollout-e2e");
const RELEASE_TAG = "v0.67.0";
const VERSION = RELEASE_TAG.slice(1);
const [MAJOR, MINOR] = VERSION.split(".");
const laterVersion = `${MAJOR}.${Number(MINOR) + 1}.0`;
const INSTALLS = 2000;
const OWNER: TeamMemberSummary = {
  id: "member-owner",
  username: "owner",
  email: null,
  name: "Owner",
  role: "owner",
  createdAt: "2026-11-01T00:00:00.000Z",
  disabled: false,
};
const MEMBER: TeamMemberSummary = { ...OWNER, id: "member-plain", username: "member", name: "Member", role: "member" };

class ProbeUpdater extends AppUpdater {
  constructor(userData: string, version: string, platform: NodeJS.Platform) {
    super(null, {
      version,
      name: "OpenBot",
      isPackaged: true,
      appUpdateConfigPath: join(userData, "app-update.yml"),
      userDataPath: userData,
      baseCachePath: join(userData, "cache"),
      whenReady: () => Promise.resolve(),
      relaunch: () => undefined,
      quit: () => undefined,
      onQuit: () => undefined,
    });
    this.logger = null;
    this.autoDownload = false;
    Object.assign(this, {
      _testOnlyOptions: { platform },
      httpExecutor: {
        request: async (request: RequestOptions) => {
          const response = await fetch(`http://${request.hostname}:${request.port}${request.path}`);
          if (!response.ok) throw new Error(`HTTP ${response.status} for ${request.path}`);
          return response.text();
        },
      },
    });
  }

  async check(feedUrl: string): Promise<boolean> {
    this.setFeedURL({ provider: "generic", url: feedUrl });
    const result = await this.checkForUpdates();
    assert.ok(result, "the updater is active");
    return result.isUpdateAvailable;
  }

  protected doDownloadUpdate(_options: DownloadUpdateOptions): Promise<DownloadExecutorResult> {
    throw new Error("The rollout check downloads nothing.");
  }

  quitAndInstall(): void {
    throw new Error("The rollout check installs nothing.");
  }
}

class DownloadedProbeUpdater extends ProbeUpdater {
  protected override doDownloadUpdate(options: DownloadUpdateOptions): Promise<DownloadExecutorResult> {
    this.emit("update-downloaded", { ...options.updateInfoAndProvider.info, downloadedFile: "" });
    return Promise.resolve({ updateFile: "" });
  }
}

const parsed = readScriptArguments({
  usage: "Usage: bun scripts/update-rollout-e2e.ts [--manifests <dir with the four v0.67.0 manifests>]",
  options: { manifests: { type: "string" } },
});
if (!parsed) process.exit(0);

type ManifestName = (typeof UPDATE_MANIFESTS)[number];

await rm(OUT, { recursive: true, force: true });
const sourceDir = join(OUT, "source");
await mkdir(sourceDir, { recursive: true });
if (parsed.values.manifests) {
  for (const name of UPDATE_MANIFESTS) await cp(join(resolve(parsed.values.manifests), name), join(sourceDir, name));
} else {
  run("gh", [
    "release",
    "download",
    RELEASE_TAG,
    "--repo",
    "openbot-hub/openbot",
    "--pattern",
    "*.yml",
    "--dir",
    sourceDir,
  ]);
}
const originals = new Map<ManifestName, string>();
for (const name of UPDATE_MANIFESTS) originals.set(name, await readFile(join(sourceDir, name), "utf8"));
const original = (name: ManifestName) => originals.get(name) ?? "";
const sourceHashes = Object.fromEntries(UPDATE_MANIFESTS.map((name) => [name, sha256(original(name))]));
for (const name of UPDATE_MANIFESTS) {
  assert.equal(
    readStagingPercentage(readUpdateManifest(original(name))),
    100,
    `${name} of ${RELEASE_TAG} has no stagingPercentage`,
  );
}

const workDir = join(OUT, "work");
const workPaths = UPDATE_MANIFESTS.map((name) => join(workDir, name));
const resetWork = async () => {
  await rm(workDir, { recursive: true, force: true });
  await cp(sourceDir, workDir, { recursive: true });
};
const rollout = (...args: string[]) => run("bun", ["scripts/update-rollout.ts", ...args], { allowFailure: true });
const cliHashes: Record<string, Record<string, string>> = {};
await resetWork();
for (const percentage of [10, 0, 50, 100]) {
  assert.equal(rollout("--version", VERSION, "--percentage", String(percentage), ...workPaths).status, 0);
  assert.equal(rollout("--check", "--version", VERSION, "--percentage", String(percentage), ...workPaths).status, 0);
  const other = percentage === 50 ? "10" : "50";
  assert.notEqual(rollout("--check", "--version", VERSION, "--percentage", other, ...workPaths).status, 0);
  for (const name of UPDATE_MANIFESTS) {
    const changed = await readFile(join(workDir, name), "utf8");
    const expected = percentage === 100 ? original(name) : `${original(name)}stagingPercentage: ${percentage}\n`;
    assert.equal(changed, expected, `${name} at ${percentage}% is the original with only the staging line`);
    assertSameUpdaterValues(original(name), changed, percentage);
  }
  cliHashes[`${percentage}%`] = Object.fromEntries(
    await Promise.all(
      UPDATE_MANIFESTS.map(async (name) => [name, sha256(await readFile(join(workDir, name), "utf8"))]),
    ),
  );
}
assert.deepEqual(cliHashes["100%"], sourceHashes);

const refusals: Record<string, number | null> = {};
const refuse = async (label: string, args: string[]) => {
  await resetWork();
  await setWorkPercentage(10);
  const before = await readWork();
  const result = rollout(...args);
  assert.notEqual(result.status, 0, `${label} must fail`);
  assert.deepEqual(await readWork(), before, `${label} must not change a manifest`);
  refusals[label] = result.status;
};
await refuse("other version", ["--version", "0.66.0", "--percentage", "20", ...workPaths]);
await refuse("three manifests", ["--version", VERSION, "--percentage", "20", ...workPaths.slice(1)]);
await refuse("manifest twice", [
  "--version",
  VERSION,
  "--percentage",
  "20",
  workPaths[0] ?? "",
  ...workPaths.slice(0, 3),
]);
for (const value of ["101", "-1", "2.5", "010", "ten", ""]) {
  await refuse(`percentage "${value}"`, ["--version", VERSION, "--percentage", value, ...workPaths]);
}
await refuse("no percentage", ["--version", VERSION, ...workPaths]);

const tamperCases: Record<string, string> = {};
for (const name of UPDATE_MANIFESTS) {
  const source = original(name);
  const staged = setStagingPercentage(source, 10);
  const sha512 = firstValue(source, "sha512");
  const size = firstValue(source, "size");
  const variants: Record<string, string> = {
    "file sha512": staged.replace(sha512, `${sha512.slice(0, -4)}AAA=`),
    "file size": staged.replace(`size: ${size}`, `size: ${Number(size) + 1}`),
    "extra line": `${staged}minimumSystemVersion: 99.0.0\n`,
    "releaseDate quotes": staged.replace(/releaseDate: (['"])(.+)\1/u, "releaseDate: $2"),
    "second staging line": `${staged}stagingPercentage: 10\n`,
    "staging as text": staged.replace("stagingPercentage: 10", "stagingPercentage: '10'"),
    "other percentage": staged.replace("stagingPercentage: 10", "stagingPercentage: 11"),
  };
  for (const [label, tampered] of Object.entries(variants)) {
    assert.notEqual(tampered, staged, `${name}: the ${label} case changes the text`);
    const error = captureError(() => assertOnlyStagingChanged(source, tampered, 10));
    assert.ok(error, `${name}: the ${label} change must stop the rollout`);
    tamperCases[`${name}: ${label}`] = error;
  }
}

const mac = readUpdateManifest(original("latest-mac.yml"));
const macFiles = mac.files;
const isArm64 = (file: UpdateManifest["files"][number]) => file.url.includes("arm64");
const arm64Half = stringify({ ...mac, files: macFiles.filter(isArm64) }, { version: "1.1" });
const x64Half = stringify({ ...mac, files: macFiles.filter((file) => !isArm64(file)) }, { version: "1.1" });
const merged = mergeMacUpdateManifests(arm64Half, x64Half);
const mergedStaged = setStagingPercentage(merged, 10);
assertSameUpdaterValues(merged, mergedStaged, 10);
assert.deepEqual(parse(merged, { version: "1.1" }), parse(original("latest-mac.yml"), { version: "1.1" }));
const macMerge = { files: macFiles.length, arm64: macFiles.filter(isArm64).length, staged: sha256(mergedStaged) };

const verifyResults: Record<string, number | null> = {};
const verifyRoot = join(OUT, "verify");
const fakeAppImage = Buffer.from("not an AppImage: a small file that the verify script hashes\n");
const linux = readUpdateManifest(original("latest-linux.yml"));
const [linuxFile] = linux.files;
assert.ok(linuxFile, "latest-linux.yml lists the AppImage");
const fakeHash = createHash("sha512").update(fakeAppImage).digest("base64");
const fakeManifest = stringify(
  { ...linux, files: [{ ...linuxFile, sha512: fakeHash, size: fakeAppImage.length }], sha512: fakeHash },
  { version: "1.1" },
);
for (const [label, line, expected] of [
  ["absent", "", 0],
  ["10", "stagingPercentage: 10\n", 0],
  ["0", "stagingPercentage: 0\n", 0],
  ["100", "stagingPercentage: 100\n", 0],
  ["2.5", "stagingPercentage: 2.5\n", 1],
  ['"10"', 'stagingPercentage: "10"\n', 1],
  ["101", "stagingPercentage: 101\n", 1],
  ["-1", "stagingPercentage: -1\n", 1],
] as const) {
  const dist = join(verifyRoot, label.replace(/\W/gu, "_"), "dist");
  await mkdir(join(dist, "linux-unpacked/resources/voice/runtime"), { recursive: true });
  await writeFile(join(dist, "linux-unpacked/resources/voice/runtime/sherpa-onnx.node"), "");
  await writeFile(join(dist, linuxFile.url), fakeAppImage);
  await writeFile(join(dist, "latest-linux.yml"), `${fakeManifest}${line}`);
  const result = run("bun", [join(ROOT, "scripts/verify-update-artifacts.ts"), "linux"], {
    allowFailure: true,
    cwd: join(dist, ".."),
  });
  if (expected === 0) assert.equal(result.status, 0, `verify accepts stagingPercentage ${label}: ${result.stderr}`);
  else assert.notEqual(result.status, 0, `verify stops for stagingPercentage ${label}`);
  verifyResults[label] = result.status;
}

const served = new Map<string, string>();
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const body = served.get(new URL(request.url).pathname);
    return body === undefined ? new Response("not found", { status: 404 }) : new Response(body);
  },
});
const feeds: Array<{ name: ManifestName; platform: NodeJS.Platform; arch: string }> = [
  { name: "latest.yml", platform: "win32", arch: process.arch },
  { name: "latest-mac.yml", platform: "darwin", arch: process.arch },
  { name: "latest-linux.yml", platform: "linux", arch: "x64" },
  { name: "latest-linux-arm64.yml", platform: "linux", arch: "arm64" },
];
const installsRoot = join(OUT, "installs");
const updaterResults: Record<string, { installs: number; offered: Record<string, number> }> = {};
const serviceResults: Record<
  string,
  {
    automatic: UpdateStatus["phase"];
    staged: string | null;
    requested: UpdateStatus["phase"];
    later?: { phase: UpdateStatus["phase"]; staged: string | null };
  }
> = {};
let earlyAccessSwitch: Awaited<ReturnType<typeof earlyAccessTurnedOn>> | null = null;
let automaticInstallChecks: Awaited<ReturnType<typeof downloadedReleaseChecks>> | null = null;
try {
  for (const feed of feeds) {
    process.env.TEST_UPDATER_ARCH = feed.arch;
    const installs = feed.name === "latest-linux.yml" ? INSTALLS : 200;
    const scenarios = { absent: original(feed.name), "10": "", "50": "", "0": "", "100": "" };
    for (const percentage of [10, 50, 0, 100] as const) {
      scenarios[percentage] = setStagingPercentage(original(feed.name), percentage);
    }
    for (const [scenario, body] of Object.entries(scenarios))
      served.set(`/${feed.name}/${scenario}/${feed.name}`, body);
    const offered: Record<string, Set<number>> = {};
    for (const scenario of Object.keys(scenarios)) offered[scenario] = new Set();
    const ids = new Set<string>();
    for (let install = 0; install < installs; install += 1) {
      const userData = join(installsRoot, feed.name, String(install));
      const updater = new ProbeUpdater(userData, "0.66.0", feed.platform);
      for (const scenario of Object.keys(scenarios)) {
        const available = await updater.check(`http://127.0.0.1:${server.port}/${feed.name}/${scenario}/`);
        if (available) offered[scenario]?.add(install);
      }
      const again = await updater.check(`http://127.0.0.1:${server.port}/${feed.name}/10/`);
      assert.equal(again, offered["10"]?.has(install), "an install keeps its place in the stage");
      ids.add((await readFile(join(userData, ".updaterId"), "utf8")).trim());
      const current = new ProbeUpdater(userData, VERSION, feed.platform);
      assert.equal(await current.check(`http://127.0.0.1:${server.port}/${feed.name}/absent/`), false);
    }
    assert.equal(ids.size, installs, "each install has its own .updaterId");
    const count = (scenario: string) => offered[scenario]?.size ?? 0;
    assert.equal(count("absent"), installs, "no field: every install gets the release");
    assert.equal(count("100"), installs, "100%: every install gets the release");
    assert.equal(count("0"), 0, "0%: no install gets the release");
    for (const [scenario, share] of [
      ["10", 0.1],
      ["50", 0.5],
    ] as const) {
      const margin = 5 * Math.sqrt(installs * share * (1 - share));
      assert.ok(
        Math.abs(count(scenario) - installs * share) <= margin,
        `${scenario}%: ${count(scenario)} of ${installs}`,
      );
    }
    for (const install of offered["10"] ?? []) {
      assert.ok(offered["50"]?.has(install), "an install in the 10% stage stays in the 50% stage");
    }
    updaterResults[feed.name] = {
      installs,
      offered: Object.fromEntries(Object.keys(scenarios).map((scenario) => [scenario, count(scenario)])),
    };
  }

  process.env.TEST_UPDATER_ARCH = "x64";
  const feedUrl = (scenario: string) => `http://127.0.0.1:${server.port}/latest-linux.yml/${scenario}/`;
  const placed: { inside?: string; outside?: string } = {};
  for (let install = 0; !(placed.inside && placed.outside); install += 1) {
    const userData = join(installsRoot, "service", String(install));
    const inside = await new ProbeUpdater(userData, "0.66.0", "linux").check(feedUrl("10"));
    placed[inside ? "inside" : "outside"] ??= userData;
  }
  const { inside, outside } = placed;
  assert.ok(inside && outside);
  served.set(
    "/latest-linux.yml/later10/latest-linux.yml",
    setStagingPercentage(original("latest-linux.yml"), 10).replace(/^version: .*$/m, `version: ${laterVersion}`),
  );
  serviceResults.outsideAt10 = await serviceChecks(outside, "0.66.0", feedUrl("10"), feedUrl("later10"));
  serviceResults.insideAt10 = await serviceChecks(inside, "0.66.0", feedUrl("10"));
  serviceResults.outsideAt0 = await serviceChecks(outside, "0.66.0", feedUrl("0"));
  serviceResults.insideAt0 = await serviceChecks(inside, "0.66.0", feedUrl("0"));
  serviceResults.currentAt10 = await serviceChecks(outside, VERSION, feedUrl("10"));
  serviceResults.earlyOutsideAt10 = await serviceChecks(outside, "0.66.0", feedUrl("10"), undefined, true);
  serviceResults.earlyOutsideAt0 = await serviceChecks(outside, "0.66.0", feedUrl("0"), undefined, true);
  const failedChecks = (failed: string, scenario: string, onServer = false) =>
    serviceChecks(outside, "0.66.0", feedUrl(scenario), undefined, false, failed, onServer);
  serviceResults.olderFailedOutsideAt10 = await failedChecks("0.66.1", "10");
  serviceResults.sameFailedOutsideAt10 = await failedChecks(VERSION, "10");
  serviceResults.olderFailedOutsideAt0 = await failedChecks("0.66.1", "0");
  serviceResults.serverOlderFailedOutsideAt10 = await failedChecks("0.66.1", "10", true);
  serviceResults.serverSameFailedOutsideAt10 = await failedChecks(VERSION, "10", true);
  earlyAccessSwitch = await earlyAccessTurnedOn(outside, "0.66.0", feedUrl("10"));
  automaticInstallChecks = await downloadedReleaseChecks(inside, outside, "0.66.0");
  assert.deepEqual(automaticInstallChecks, {
    offered: null,
    paused: "not_offered",
    pausedRequired: "not_offered",
    offeredAgain: null,
    withdrawn: "not_offered",
    feedDown: "check_failed",
    justReleased: "too_new",
    justReleasedRequired: null,
    outsideRollout: "outside_rollout",
    outsideRolloutRequired: null,
    outsideRolloutAfterFailedInstall: "outside_rollout",
    superseded: "superseded",
    afterSuperseded: { phase: "available", availableVersion: laterVersion },
  });
  assert.deepEqual(serviceResults.outsideAt10, {
    automatic: "up-to-date",
    staged: VERSION,
    requested: "available",
    later: { phase: "up-to-date", staged: laterVersion },
  });
  assert.deepEqual(serviceResults.insideAt10, { automatic: "available", staged: null, requested: "available" });
  assert.deepEqual(serviceResults.outsideAt0, { automatic: "up-to-date", staged: null, requested: "up-to-date" });
  assert.deepEqual(serviceResults.insideAt0, { automatic: "up-to-date", staged: null, requested: "up-to-date" });
  assert.deepEqual(serviceResults.currentAt10, { automatic: "up-to-date", staged: null, requested: "up-to-date" });
  assert.deepEqual(serviceResults.earlyOutsideAt10, { automatic: "available", staged: null, requested: "available" });
  assert.deepEqual(serviceResults.earlyOutsideAt0, { automatic: "up-to-date", staged: null, requested: "up-to-date" });
  const offered = { automatic: "available", staged: null, requested: "available" };
  assert.deepEqual(serviceResults.olderFailedOutsideAt10, offered);
  assert.deepEqual(serviceResults.sameFailedOutsideAt10, offered);
  assert.deepEqual(serviceResults.serverSameFailedOutsideAt10, offered);
  assert.equal(serviceResults.serverOlderFailedOutsideAt10.automatic, "up-to-date");
  assert.deepEqual(serviceResults.olderFailedOutsideAt0, {
    automatic: "up-to-date",
    staged: null,
    requested: "up-to-date",
  });
  assert.deepEqual(earlyAccessSwitch, {
    before: "up-to-date",
    staged: VERSION,
    after: "available",
    teamApi: {
      before: { earlyAccess: false, stagedRollout: true },
      memberRead: 403,
      memberSet: 403,
      withoutCapability: 400,
      invalidBody: 400,
      set: { earlyAccess: true, stagedRollout: true },
      after: { earlyAccess: true, stagedRollout: true },
      saved: true,
      remoteUpdatesOff: 403,
    },
  });
} finally {
  server.stop(true);
  delete process.env.TEST_UPDATER_ARCH;
}

for (const name of UPDATE_MANIFESTS) assert.equal(await readFile(join(sourceDir, name), "utf8"), original(name));
const rolloutSteps = await rolloutStepChecks();
const hostedServerRollout = await hostedServerRolloutChecks(installsRoot, original("latest-linux.yml"));

await rm(installsRoot, { recursive: true, force: true });
const report = {
  rolloutSteps,
  hostedServerRollout,
  release: RELEASE_TAG,
  electronUpdater: await packageVersion("electron-updater"),
  source: sourceHashes,
  cli: { ...cliHashes, refusals },
  tamper: tamperCases,
  macMerge,
  verify: verifyResults,
  electronUpdaterChecks: updaterResults,
  updateServiceChecks: serviceResults,
  earlyAccessSwitch,
  automaticInstallChecks,
  ok: true,
};
await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
logger.info(`The staged rollout checks passed. Report: ${join(OUT, "report.json")}`);

async function rolloutStepChecks() {
  assert.deepEqual([0, 10, 15, 20, 50, 100].map(nextRolloutStep), [null, 20, 20, 50, 100, null]);

  const titles = [
    "Rollout v0.66.0 to 0%",
    "Rollout v0.66.0 to 20%",
    "Rollout v0.66.0 to 100% (dry run)",
    "Rollout v0.65.0 to 50%",
    "Release rollout",
  ];
  const releaseJobs = JSON.stringify({
    jobs: [
      { name: "Validate release tag", conclusion: "success" },
      { name: "Publish v0.66.0 to 100%", conclusion: "skipped" },
      { name: "Publish v0.66.0 to 50%", conclusion: "success" },
      { name: "Publish v0.65.0 to 100%", conclusion: "success" },
    ],
  });
  assert.deepEqual(startedJobNames(releaseJobs), [
    "Validate release tag",
    "Publish v0.66.0 to 50%",
    "Publish v0.65.0 to 100%",
  ]);
  const workflows = join(ROOT, ".github/workflows");
  assert.match(
    await readFile(join(workflows, "release.yml"), "utf8"),
    /name: Publish \$\{\{ \S+\.release_tag \}\} to \$\{\{ \S+\.staging_percentage \}\}%\n/u,
  );
  const rolloutWorkflow = await readFile(join(workflows, "release-rollout.yml"), "utf8");
  assert.match(rolloutWorkflow, /run-name: Rollout \$\{\{ inputs\.tag \}\} to \$\{\{ inputs\.percentage \}\}%/u);
  assert.match(rolloutWorkflow, /group: release-rollout-.*\n {2}cancel-in-progress: false\n {2}queue: max\n/u);
  const firstPercentages = {
    afterNormal: firstPercentageAfter({ version: "0.66.0", percentage: 50 }, titles),
    afterPausedAt20: firstPercentageAfter({ version: "0.66.0", percentage: 0 }, titles),
    afterPausedAt100: firstPercentageAfter({ version: "0.66.0", percentage: 0 }, ["Rollout v0.66.0 to 100%"]),
    afterPausedAtFirstStep: firstPercentageAfter({ version: "0.66.0", percentage: 0 }, []),
    afterPausedPatchThatStartedAt50: firstPercentageAfter({ version: "0.66.0", percentage: 0 }, [
      ...startedJobNames(releaseJobs),
      "Rollout v0.66.0 to 0%",
    ]),
  };
  assert.deepEqual(firstPercentages, {
    afterNormal: 10,
    afterPausedAt20: 20,
    afterPausedAt100: 50,
    afterPausedAtFirstStep: 10,
    afterPausedPatchThatStartedAt50: 50,
  });

  const publishedAt = "2026-01-10T00:00:00.000Z";
  const raisedAt = "2026-01-10T06:30:00.000Z";
  const publishedAsset = (updatedAt: string) => [{ name: "latest.yml", updated_at: updatedAt }];
  const item = { tag_name: RELEASE_TAG, published_at: publishedAt, draft: false, prerelease: false };
  const releases = parseReleases(
    JSON.stringify([
      { ...item, tag_name: "v0.66.0", assets: publishedAsset("2026-01-09T23:50:00Z") },
      { ...item, assets: publishedAsset(raisedAt) },
      { ...item, tag_name: "v0.68.0", draft: true, assets: [] },
    ]),
  );
  assert.deepEqual(
    releases.map((release) => [release.version, release.percentageSetAt]),
    [
      [VERSION, raisedAt],
      ["0.66.0", publishedAt],
    ],
  );
  const [raised, untouched] = releases;
  assert.ok(raised && untouched);
  const firstStep = stepOf(untouched, 10);
  const secondStep = stepOf(raised, 20);
  assert.deepEqual(firstStep, { startedAt: publishedAt, followHours: 4 });
  assert.deepEqual(secondStep, { startedAt: raisedAt, followHours: 2 });
  assert.equal(stepOf(raised, 0).startedAt, publishedAt, "a pause starts no step");

  const counts =
    (computers: number, crashedNow: number): Parameters<typeof decide>[0] =>
    (versions, _group, column, slots) => {
      const total = versions.includes(VERSION) ? computers * slots : 20_000;
      if (column === "crashed") return Math.round(total * (versions.includes(VERSION) ? crashedNow : 0.002));
      return ["lost", "unfinished", "failed", "window_gone"].includes(column) ? 0 : total;
    };
  const decideAfter = (hours: number, computers: number, crashedNow = 0.002) =>
    decide(counts(computers, crashedNow), VERSION, secondStep, ["0.66.0"], Date.parse(raisedAt) + hours * 3_600_000);
  const decisions = {
    early: decideAfter(4, 2000).verdict,
    ready: decideAfter(4.2, 2000).verdict,
    worse: decideAfter(4.2, 2000, 0.02).verdict,
    fewComputersFirst: decideAfter(4.2, 600).verdict,
    fewComputersLater: decideAfter(6.2, 600).verdict,
    tooFewComputers: decideAfter(8.2, 100).verdict,
  };
  assert.deepEqual(decisions, {
    early: "WAIT",
    ready: "GO",
    worse: "HOLD",
    fewComputersFirst: "WAIT",
    fewComputersLater: "GO",
    tooFewComputers: "HOLD",
  });

  const raises = {
    from10: automaticRaise({ verdict: "GO", percentage: 10, held: false }),
    from20: automaticRaise({ verdict: "GO", percentage: 20, held: false }),
    from50: automaticRaise({ verdict: "GO", percentage: 50, held: false }),
    paused: automaticRaise({ verdict: "GO", percentage: 0, held: false }),
    onHold: automaticRaise({ verdict: "HOLD", percentage: 10, held: false }),
    onWait: automaticRaise({ verdict: "WAIT", percentage: 10, held: false }),
    afterHold: automaticRaise({ verdict: "GO", percentage: 10, held: true }),
  };
  assert.deepEqual(raises, {
    from10: 20,
    from20: 50,
    from50: null,
    paused: null,
    onHold: null,
    onWait: null,
    afterHold: null,
  });

  const go: Report = {
    generatedAt: raisedAt,
    release: untouched,
    baseline: ["0.65.0"],
    percentage: 10,
    step: firstStep,
    held: false,
    groupHours: 2,
    rows: [],
    bugReports: [],
    verdict: "GO",
    reasons: [],
    nextAt: null,
  };
  const hold: Report = { ...go, verdict: "HOLD", reasons: ["computers with a crash (desktop)"] };
  const messages = {
    raise: await postedTitles("raise", [go, go, go]),
    raisedTwice: await postedTitles("raised-twice", [go, { ...go, percentage: 20, step: secondStep }]),
    lastStep: await postedTitles("last-step", [{ ...go, percentage: 50, step: secondStep }]),
    hold: await postedTitles("hold", [hold, hold, { ...go, held: true }]),
    pausedHold: await postedTitles("paused-hold", [{ ...hold, percentage: 0 }]),
  };
  assert.deepEqual(messages, {
    raise: ["🟢 GO: 0.66.0 goes from 10% to 20%", "🔴 Release health check failed"],
    raisedTwice: ["🟢 GO: 0.66.0 goes from 10% to 20%", "🟢 GO: 0.66.0 goes from 20% to 50%"],
    lastStep: ["🟢 GO: 0.66.0 can go to 100%"],
    hold: ["🔴 HOLD: 0.66.0", "🟢 GO: 0.66.0 can go to 20%"],
    pausedHold: [],
  });
  const heldState = await readFile(join(OUT, "health-state", "hold"), "utf8");
  assert.equal(heldState.split("\n")[2], publishedAt, "the state keeps the step that had a HOLD");

  const outputs = join(OUT, "health-state", "outputs");
  for (const item of [go, hold, { ...go, held: true }, { ...go, percentage: 50 }]) await requestRaise(item, outputs);
  assert.equal(await readFile(outputs, "utf8"), "tag=v0.66.0\nfrom=10\nto=20\n");
  return { firstPercentages, decisions, raises, messages };
}

async function postedTitles(name: string, reports: readonly Report[]): Promise<string[]> {
  const posted: string[] = [];
  const realFetch = globalThis.fetch;
  const realUrl = process.env.RELEASE_REGRESSION_WEBHOOK_URL;
  const state = join(OUT, "health-state", name);
  const discord = async (_url: string | URL | Request, init?: RequestInit) => {
    const body = z.object({ embeds: z.array(z.object({ title: z.string() })) }).parse(JSON.parse(String(init?.body)));
    posted.push(...body.embeds.map((embed) => embed.title));
    return new Response("{}");
  };
  globalThis.fetch = Object.assign(discord, { preconnect: realFetch.preconnect });
  process.env.RELEASE_REGRESSION_WEBHOOK_URL = "https://discord.com/api/webhooks/1/test";
  try {
    for (const item of reports) await postOnce(item, state);
  } finally {
    globalThis.fetch = realFetch;
    if (realUrl === undefined) delete process.env.RELEASE_REGRESSION_WEBHOOK_URL;
    else process.env.RELEASE_REGRESSION_WEBHOOK_URL = realUrl;
  }
  return posted;
}

function notInstalled(version: string | undefined) {
  return version === undefined ? null : { version, attempts: 2, cleaned: true };
}

function rolloutService(
  userData: string,
  version: string,
  feedUrl: string,
  checkIntervalMs: number,
  earlyAccess: boolean,
  notInstalledVersion?: string,
  serverInstaller = false,
) {
  const updater = new ProbeUpdater(userData, version, "linux");
  updater.setFeedURL({ provider: "generic", url: feedUrl });
  const service = new UpdateService(updater, {
    currentVersion: version,
    enabled: true,
    autoDownload: false,
    earlyAccess,
    notInstalledUpdate: notInstalled(notInstalledVersion),
    serverInstaller,
    beforeInstall: async () => undefined,
    platform: "linux",
    initialCheckDelayMs: 0,
    checkIntervalMs,
  });
  return { updater, service };
}

function nextSettledStatus(service: UpdateService): Promise<UpdateStatus> {
  return new Promise<UpdateStatus>((resolvePhase) => {
    let checking = false;
    service.on("status", (status) => {
      if (status.phase === "checking") checking = true;
      else if (checking) resolvePhase(status);
    });
  });
}

async function earlyAccessRoute(
  update: RequestedUpdate,
  route: string,
  body: unknown,
  options: { member?: TeamMemberSummary; capabilities?: string[] } = {},
): Promise<{ status: number; body: unknown }> {
  const request = new IncomingMessage(new Socket());
  request.url = route;
  request.method = "POST";
  request.push(JSON.stringify(body));
  request.push(null);
  let reply: { status: number; body: unknown } = { status: 0, body: null };
  const context: TeamApiRequestContext = {
    request,
    response: new ServerResponse(request),
    method: "POST",
    url: new URL(route, "https://host.test"),
    protocol: 10,
    capabilities: new Set(options.capabilities ?? [HOST_UPDATE_EARLY_ACCESS_CAPABILITY]),
    member: options.member ?? OWNER,
    token: "token-a",
    agentLevel: () => "manage",
    sessionId: "session-a",
    sessionExpiresAt: "2026-12-31T00:00:00.000Z",
    fromChrome: null,
    sentMessage: () => undefined,
    json: (status, value) => {
      const codec = HOST_UPDATE_EARLY_ACCESS_CODECS.get(route);
      assert.ok(codec);
      reply = { status, body: codec.response(status, value) };
      return "handled";
    },
    empty: (status) => {
      reply = { status, body: null };
      return "handled";
    },
  };
  try {
    assert.equal(await routeHostUpdate(context, { update }), "handled");
    return reply;
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, body: null };
    throw error;
  }
}

async function earlyAccessTurnedOn(userData: string, version: string, feedUrl: string) {
  const { service } = rolloutService(userData, version, feedUrl, 3_600_000, false);
  let preference: UpdatePreference = {
    autoDownload: false,
    allowRemoteUpdates: true,
    autoInstall: false,
    earlyAccess: false,
  };
  const update = new RequestedUpdate({
    updater: service,
    describeReadiness: () =>
      checkRestartReadiness({
        agentWork: [],
        hostBlockers: [],
        activeBrowserControls: 0,
        activeFileTransfers: false,
        updaterBusy: false,
        initializationPending: false,
      }),
    preference,
    savePreference: (change: UpdatePreferenceChange) =>
      Effect.sync(() => {
        preference = { ...preference, ...change };
        return preference;
      }),
    log: () => {},
  });
  const automatic = nextSettledStatus(service);
  try {
    service.start();
    const before = await automatic;
    assert.equal(before.errorCode, null, `the automatic check has no error: ${before.message}`);
    const { read, set } = HOST_UPDATE_EARLY_ACCESS_ROUTES;
    const readBefore = await earlyAccessRoute(update, read, {});
    const memberRead = await earlyAccessRoute(update, read, {}, { member: MEMBER });
    const memberSet = await earlyAccessRoute(update, set, { earlyAccess: true }, { member: MEMBER });
    const withoutCapability = await earlyAccessRoute(update, set, { earlyAccess: true }, { capabilities: [] });
    const invalidBody = await earlyAccessRoute(update, set, { earlyAccess: "yes" });
    assert.equal(service.getEarlyAccess(), false, "a refused request does not change early access");
    const after = nextSettledStatus(service);
    const turnedOn = await earlyAccessRoute(update, set, { earlyAccess: true });
    const settled = await after;
    assert.equal(settled.errorCode, null, `the early access check has no error: ${settled.message}`);
    const readAfter = await earlyAccessRoute(update, read, {});
    await Effect.runPromise(update.setPreference({ allowRemoteUpdates: false }));
    const remoteUpdatesOff = await earlyAccessRoute(update, set, { earlyAccess: false });
    return {
      before: before.phase,
      staged: before.stagedVersion ?? null,
      after: settled.phase,
      teamApi: {
        before: readBefore.body,
        memberRead: memberRead.status,
        memberSet: memberSet.status,
        withoutCapability: withoutCapability.status,
        invalidBody: invalidBody.status,
        set: turnedOn.body,
        after: readAfter.body,
        saved: preference.earlyAccess,
        remoteUpdatesOff: remoteUpdatesOff.status,
      },
    };
  } finally {
    await Effect.runPromise(update.dispose());
    await Effect.runPromise(service.stop());
  }
}

async function downloadedReleaseChecks(inside: string, outside: string, version: string) {
  const path = "/latest-linux.yml/downloaded/latest-linux.yml";
  const feedUrl = `http://127.0.0.1:${server.port}/latest-linux.yml/downloaded/`;
  const staged = (percentage: number) => setStagingPercentage(original("latest-linux.yml"), percentage);
  const changed = (key: string, value: string) =>
    staged(10).replace(new RegExp(`^${key}: .*$`, "m"), `${key}: ${value}`);
  const withDownload = async (userData: string, notInstalledVersion?: string) => {
    served.set(path, staged(10));
    const updater = new DownloadedProbeUpdater(userData, version, "linux");
    updater.setFeedURL({ provider: "generic", url: feedUrl });
    const service = new UpdateService(updater, {
      currentVersion: version,
      enabled: true,
      autoDownload: false,
      notInstalledUpdate: notInstalled(notInstalledVersion),
      beforeInstall: async () => undefined,
      platform: "linux",
      initialCheckDelayMs: 3_600_000,
    });
    service.start();
    await Effect.runPromise(service.checkForUpdates());
    await Effect.runPromise(service.downloadUpdate());
    assert.equal(service.getStatus().phase, "ready", "the release is downloaded");
    const refusal = (body: string | null, required = false) => {
      if (body === null) served.delete(path);
      else served.set(path, body);
      return Effect.runPromise(service.findReleaseRefusal({ required, minimumAgeMs: 12 * 60 * 60 * 1000 }));
    };
    return { service, refusal };
  };
  const install = await withDownload(inside);
  const other = await withDownload(outside);
  const failed = await withDownload(outside, "0.66.1");
  const releasedNow = changed("releaseDate", `'${new Date().toISOString()}'`);
  try {
    const results = {
      offered: await install.refusal(staged(10)),
      paused: await install.refusal(staged(0)),
      pausedRequired: await install.refusal(staged(0), true),
      offeredAgain: await install.refusal(staged(10)),
      withdrawn: await install.refusal(changed("version", version)),
      feedDown: await install.refusal(null),
      justReleased: await install.refusal(releasedNow),
      justReleasedRequired: await install.refusal(releasedNow, true),
      outsideRollout: await other.refusal(staged(10)),
      outsideRolloutRequired: await other.refusal(staged(10), true),
      outsideRolloutAfterFailedInstall: await failed.refusal(staged(10)),
    };
    assert.equal(install.service.getStatus().phase, "ready", "a refusal keeps the downloaded release for the person");
    const superseded = await install.refusal(changed("version", laterVersion));
    const { phase, availableVersion } = install.service.getStatus();
    return { ...results, superseded, afterSuperseded: { phase, availableVersion } };
  } finally {
    await Effect.runPromise(install.service.stop());
    await Effect.runPromise(other.service.stop());
    await Effect.runPromise(failed.service.stop());
  }
}

async function serviceChecks(
  userData: string,
  version: string,
  feedUrl: string,
  laterFeedUrl?: string,
  earlyAccess = false,
  notInstalledVersion?: string,
  serverInstaller = false,
) {
  const { updater, service } = rolloutService(
    userData,
    version,
    feedUrl,
    laterFeedUrl ? 100 : 3_600_000,
    earlyAccess,
    notInstalledVersion,
    serverInstaller,
  );
  const automatic = new Promise<UpdateStatus>((resolvePhase) => {
    service.on("status", (status) => {
      if (status.phase !== "idle" && status.phase !== "checking") resolvePhase(status);
    });
  });
  try {
    service.start();
    const first = await automatic;
    assert.equal(first.errorCode, null, `the automatic check has no error: ${first.message}`);
    const requested = await Effect.runPromise(service.checkForUpdates());
    assert.equal(requested.errorCode, null, `the requested check has no error: ${requested.message}`);
    assert.equal(requested.stagedVersion, undefined, "the requested check names no waiting release");
    const result = { automatic: first.phase, staged: first.stagedVersion ?? null, requested: requested.phase };
    if (!laterFeedUrl) return result;
    updater.setFeedURL({ provider: "generic", url: laterFeedUrl });
    const later = await nextSettledStatus(service);
    assert.equal(later.errorCode, null, `the later automatic check has no error: ${later.message}`);
    return { ...result, later: { phase: later.phase, staged: later.stagedVersion ?? null } };
  } finally {
    await Effect.runPromise(service.stop());
  }
}

function assertSameUpdaterValues(before: string, after: string, percentage: number): void {
  const url = new URL("https://example.invalid/latest.yml");
  const old = parseUpdateInfo(before, "latest.yml", url);
  const updated = parseUpdateInfo(after, "latest.yml", url);
  assert.equal(updated.stagingPercentage, percentage === 100 ? undefined : percentage);
  const { stagingPercentage: _old, ...restOld } = old;
  const { stagingPercentage: _updated, ...restUpdated } = updated;
  assert.deepEqual(restUpdated, restOld);
}

async function setWorkPercentage(percentage: number): Promise<void> {
  for (const path of workPaths) await writeFile(path, setStagingPercentage(await readFile(path, "utf8"), percentage));
}

async function readWork(): Promise<string[]> {
  return Promise.all(workPaths.map((path) => readFile(path, "utf8")));
}

function firstValue(source: string, key: string): string {
  const match = new RegExp(`^\\s+(?:- )?${key}: (.+)$`, "mu").exec(source);
  assert.ok(match?.[1], `the manifest has a file ${key}`);
  return match[1];
}

function captureError(action: () => void): string | null {
  try {
    action();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function packageVersion(name: string): Promise<string> {
  const source = await readFile(join(ROOT, "node_modules", name, "package.json"), "utf8");
  return z.object({ version: z.string() }).parse(JSON.parse(source)).version;
}

function run(command: string, args: string[], options: { allowFailure?: boolean; cwd?: string } = {}) {
  const result = spawnSync(command, args, { cwd: options.cwd ?? ROOT, encoding: "utf8" });
  if (result.error) throw result.error;
  if (!options.allowFailure && result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with ${result.status}: ${result.stderr}`);
  }
  return result;
}

async function hostedServerRolloutChecks(rootDir: string, linuxManifest: string) {
  const insideId = "11111111-1111-4111-8111-000000000001";
  const outsideId = "11111111-1111-4111-8111-0000ffffffff";
  const hostedDir = join(rootDir, "hosted-rollout");
  await mkdir(hostedDir, { recursive: true });
  const insideFile = join(hostedDir, "inside-rollout-id");
  const outsideFile = join(hostedDir, "outside-rollout-id");
  await writeFile(insideFile, `${insideId}\n`);
  await writeFile(outsideFile, `${outsideId}\n`);

  const manifestFor = (percentage: number | null) =>
    percentage === null ? linuxManifest : setStagingPercentage(linuxManifest, percentage);

  const checkHosted = async (rolloutIdPath: string, percentage: number | null, earlyAccess = false) => {
    const body = manifestFor(percentage);
    const adapter = new HostedUpdateAdapter({
      currentVersion: "0.66.0",
      arch: "x64",
      rolloutIdPath,
      fetch: async () => new Response(body, { status: 200 }),
    });
    const service = new UpdateService(adapter, {
      currentVersion: "0.66.0",
      enabled: true,
      autoDownload: false,
      earlyAccess,
      beforeInstall: async () => undefined,
      platform: "linux",
      initialCheckDelayMs: 10,
    });
    assert.equal(service.followsStagedRollout(), true, "HostedUpdateAdapter follows staged rollout");
    const automatic = new Promise<UpdateStatus>((resolvePhase) => {
      service.on("status", (status) => {
        if (status.phase !== "idle" && status.phase !== "checking") resolvePhase(status);
      });
    });
    try {
      service.start();
      const first = await automatic;
      const requested = await Effect.runPromise(service.checkForUpdates());
      return { automatic: first.phase, staged: first.stagedVersion ?? null, requested: requested.phase };
    } finally {
      await Effect.runPromise(service.stop());
    }
  };

  const adapterChecks = {
    insideAt10: await checkHosted(insideFile, 10),
    outsideAt10: await checkHosted(outsideFile, 10),
    outsideAt0: await checkHosted(outsideFile, 0),
    insideAt0: await checkHosted(insideFile, 0),
    earlyOutsideAt10: await checkHosted(outsideFile, 10, true),
    earlyOutsideAt0: await checkHosted(outsideFile, 0, true),
    outsideAt100: await checkHosted(outsideFile, 100),
    outsideAbsent: await checkHosted(outsideFile, null),
  };
  assert.deepEqual(adapterChecks, {
    insideAt10: { automatic: "available", staged: null, requested: "available" },
    outsideAt10: { automatic: "up-to-date", staged: VERSION, requested: "available" },
    outsideAt0: { automatic: "up-to-date", staged: null, requested: "up-to-date" },
    insideAt0: { automatic: "up-to-date", staged: null, requested: "up-to-date" },
    earlyOutsideAt10: { automatic: "available", staged: null, requested: "available" },
    earlyOutsideAt0: { automatic: "up-to-date", staged: null, requested: "up-to-date" },
    outsideAt100: { automatic: "available", staged: null, requested: "available" },
    outsideAbsent: { automatic: "available", staged: null, requested: "available" },
  });

  const hostedUpdateScript = join(ROOT, "scripts", "hosting", "openbot-hosted-update");
  const scriptHarness = [
    "set -euo pipefail",
    'source "$1"',
    'INSTALL="$2"',
    'ROLLOUT_ID_FILE="$3"',
    'SCRATCH="$4"',
    'STATE="$4/state"',
    'MANIFEST_FILE="$5"',
    'DOWNLOADS="$6"',
    'TARGET_VERSION="$7"',
    "uname() { echo x86_64; }",
    'fetch() { cat "$MANIFEST_FILE"; }',
    'download() { echo downloaded >>"$DOWNLOADS"; : >"$2"; }',
    'openssl() { if [ "$1" = base64 ]; then sed -n "s/^sha512: *//p" "$MANIFEST_FILE" | head -n 1; fi; }',
    `unpack() { mkdir -p "$(dirname "$1")/squashfs-root/resources/hosting"; printf "[Desktop Entry]\\nX-AppImage-Version=%s\\n" "$TARGET_VERSION" >"$(dirname "$1")/squashfs-root/openbot.desktop"; for f in "\${RELEASE_FILES[@]}"; do : >"$(dirname "$1")/squashfs-root/resources/hosting/$f"; done; }`,
    "prepare_release() { :; }",
    "install_packages() { :; }",
    "install_optional_packages() { :; }",
    'stage_release() { mkdir -p "$INSTALL/staged"; printf "[Desktop Entry]\\nX-AppImage-Version=%s\\n" "$TARGET_VERSION" >"$INSTALL/staged/openbot.desktop"; printf "%s\\n" "$TARGET_VERSION" >"$INSTALL/staged.ready"; }',
    "sync() { :; }",
    "shift 7",
    'stage "$@"',
  ].join("\n");

  const runScriptStage = async (
    name: string,
    rolloutIdValue: string,
    percentage: number | null,
    extraArgs: string[] = [],
    preStaged = false,
  ) => {
    const dir = join(hostedDir, name);
    const install = join(dir, "install");
    const scratch = join(dir, "scratch");
    await mkdir(join(install, "app"), { recursive: true });
    await mkdir(join(install, "hosted"), { recursive: true });
    await mkdir(scratch, { recursive: true });
    await writeFile(join(install, "app", "openbot"), "#!/bin/sh\n", { mode: 0o755 });
    await writeFile(join(install, "app", "openbot.desktop"), "[Desktop Entry]\nX-AppImage-Version=0.66.0\n");
    if (preStaged) {
      await mkdir(join(install, "staged"), { recursive: true });
      await writeFile(join(install, "staged", "openbot.desktop"), `[Desktop Entry]\nX-AppImage-Version=${VERSION}\n`);
      await writeFile(join(install, "staged.ready"), `${VERSION}\n`);
    }
    const idPath = join(install, "hosted", "rollout-id");
    await writeFile(idPath, `${rolloutIdValue}\n`);
    const manifestPath = join(dir, "manifest.yml");
    await writeFile(manifestPath, manifestFor(percentage));
    const downloadsPath = join(dir, "downloads");
    await writeFile(downloadsPath, "");
    const result = run("bash", [
      "-c",
      scriptHarness,
      "hosted-rollout-e2e",
      hostedUpdateScript,
      install,
      idPath,
      scratch,
      manifestPath,
      downloadsPath,
      VERSION,
      ...extraArgs,
    ]);
    const downloads = (await readFile(downloadsPath, "utf8")).trim().split("\n").filter(Boolean).length;
    const stagedReady = await readFile(join(install, "staged.ready"), "utf8").then(
      (value) => value.trim(),
      () => null,
    );
    return { downloads, stagedReady, stdout: result.stdout.trim() };
  };

  const scriptChecks = {
    outsideAt10: await runScriptStage("outside-10", outsideId, 10),
    insideAt10: await runScriptStage("inside-10", insideId, 10),
    outsideAt10Requested: await runScriptStage("outside-10-req", outsideId, 10, ["--requested"]),
    pausedDiscardsStaged: await runScriptStage("paused-discard", insideId, 0, [], true),
    pausedRequestedBlocked: await runScriptStage("paused-req", insideId, 0, ["--requested"], true),
    outsideAt100: await runScriptStage("outside-100", outsideId, 100),
  };
  assert.equal(scriptChecks.outsideAt10.downloads, 0);
  assert.equal(scriptChecks.outsideAt10.stagedReady, null);
  assert.equal(scriptChecks.insideAt10.downloads, 1);
  assert.equal(scriptChecks.insideAt10.stagedReady, VERSION);
  assert.equal(scriptChecks.outsideAt10Requested.downloads, 1);
  assert.equal(scriptChecks.outsideAt10Requested.stagedReady, VERSION);
  assert.equal(scriptChecks.pausedDiscardsStaged.downloads, 0);
  assert.equal(scriptChecks.pausedDiscardsStaged.stagedReady, null);
  assert.equal(scriptChecks.pausedRequestedBlocked.downloads, 0);
  assert.equal(scriptChecks.pausedRequestedBlocked.stagedReady, null);
  assert.equal(scriptChecks.outsideAt100.downloads, 1);
  assert.equal(scriptChecks.outsideAt100.stagedReady, VERSION);

  const boundaryPairs: readonly [string, number, boolean][] = [
    ["00000000-0000-4000-8000-000000000000", 10, true],
    ["00000000-0000-4000-8000-000019999999", 10, true],
    ["00000000-0000-4000-8000-00001999999a", 10, false],
    ["00000000-0000-4000-8000-0000ffffffff", 10, false],
    ["00000000-0000-4000-8000-000000000000", 0, false],
    ["00000000-0000-4000-8000-0000ffffffff", 100, true],
  ];
  for (const [id, pct, expected] of boundaryPairs) {
    const adapter = new HostedUpdateAdapter({
      currentVersion: "0.66.0",
      arch: "x64",
      rolloutIdPath: join(hostedDir, `boundary-${id}-${pct}`),
    });
    await writeFile(join(hostedDir, `boundary-${id}-${pct}`), `${id}\n`);
    const jsResult = await adapter.isUserWithinRollout({
      version: VERSION,
      files: [],
      path: "",
      sha512: "",
      releaseDate: "",
      stagingPercentage: pct,
    });
    const bashResult = run(
      "bash",
      ["-c", 'source "$1"; within_rollout "$2" "$3"', "within-rollout", hostedUpdateScript, String(pct), id],
      { allowFailure: true },
    );
    assert.equal(jsResult, expected, `HostedUpdateAdapter boundary ${id} @ ${pct}%`);
    assert.equal(bashResult.status === 0, expected, `openbot-hosted-update boundary ${id} @ ${pct}%`);
  }

  const pausedRequestDir = join(hostedDir, "paused-request");
  const pausedRequestInstall = join(pausedRequestDir, "install");
  const pausedRequestRequests = join(pausedRequestDir, "requests");
  const pausedRequestScratch = join(pausedRequestDir, "scratch");
  await mkdir(join(pausedRequestInstall, "app"), { recursive: true });
  await mkdir(join(pausedRequestInstall, "hosted"), { recursive: true });
  await mkdir(join(pausedRequestInstall, "staged"), { recursive: true });
  await mkdir(pausedRequestRequests, { recursive: true });
  await mkdir(pausedRequestScratch, { recursive: true });
  await writeFile(join(pausedRequestInstall, "app", "openbot"), "#!/bin/sh\n", { mode: 0o755 });
  await writeFile(join(pausedRequestInstall, "app", "openbot.desktop"), "[Desktop Entry]\nX-AppImage-Version=0.66.0\n");
  await writeFile(
    join(pausedRequestInstall, "staged", "openbot.desktop"),
    `[Desktop Entry]\nX-AppImage-Version=${VERSION}\n`,
  );
  await writeFile(join(pausedRequestInstall, "staged.ready"), `${VERSION}\n`);
  await writeFile(join(pausedRequestInstall, "hosted", "rollout-id"), `${insideId}\n`);
  await writeFile(
    join(pausedRequestInstall, "hosted", "openbot-hosted-update"),
    [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      `source "${hostedUpdateScript}"`,
      `INSTALL="${pausedRequestInstall}"`,
      `ROLLOUT_ID_FILE="${join(pausedRequestInstall, "hosted", "rollout-id")}"`,
      `SCRATCH="${pausedRequestScratch}"`,
      `STATE="${join(pausedRequestScratch, "state")}"`,
      "uname() { echo x86_64; }",
      `fetch() { cat "${join(pausedRequestDir, "manifest.yml")}"; }`,
      'shift; stage "$@"',
    ].join("\n"),
    { mode: 0o755 },
  );
  await writeFile(join(pausedRequestDir, "manifest.yml"), manifestFor(0));
  await writeFile(join(pausedRequestRequests, "update-install"), "");
  const systemctlLog = join(pausedRequestDir, "systemctl.log");
  await writeFile(systemctlLog, "");
  const pausedRequestResult = run(
    "bash",
    [
      "-c",
      [
        "set -euo pipefail",
        'source "$1"',
        'INSTALL="$2"',
        'REQUESTS="$3"',
        'STATE="$4/state"',
        'SYSTEMCTL_LOG="$5"',
        'systemctl() { echo "$*" >>"$SYSTEMCTL_LOG"; }',
        "request",
      ].join("\n"),
      "paused-request-e2e",
      hostedUpdateScript,
      pausedRequestInstall,
      pausedRequestRequests,
      pausedRequestScratch,
      systemctlLog,
    ],
    { allowFailure: true },
  );
  assert.notEqual(pausedRequestResult.status, 0, "request() must fail when a paused release leaves nothing staged");
  assert.equal(
    (await readFile(systemctlLog, "utf8")).trim(),
    "restart --no-block openbot.service",
    "request() must restart openbot when nothing is staged after shutdown",
  );
  assert.equal(
    await readFile(join(pausedRequestInstall, "staged.ready"), "utf8").then(
      () => true,
      () => false,
    ),
    false,
    "request() must discard the paused staged copy",
  );

  let refusalPercentage = 100;
  let refusalVersion = VERSION;
  const refusalRequests = join(hostedDir, "refusal-requests");
  const refusalScratch = join(hostedDir, "refusal-scratch");
  await mkdir(refusalRequests, { recursive: true });
  await mkdir(refusalScratch, { recursive: true });
  const refusalStagedReady = join(hostedDir, "refusal-staged.ready");
  const refusalAdapter = new HostedUpdateAdapter({
    currentVersion: "0.66.0",
    arch: "x64",
    rolloutIdPath: outsideFile,
    paths: { requests: refusalRequests, stagedReady: refusalStagedReady, state: join(refusalScratch, "state") },
    pollIntervalMs: 5,
    fetch: async () =>
      new Response(manifestFor(refusalPercentage).replaceAll(VERSION, refusalVersion), { status: 200 }),
  });
  const refusalService = new UpdateService(refusalAdapter, {
    currentVersion: "0.66.0",
    enabled: true,
    autoDownload: false,
    beforeInstall: async () => undefined,
    platform: "linux",
    initialCheckDelayMs: 60_000,
  });
  try {
    refusalService.start(false);
    await Effect.runPromise(refusalService.checkForUpdates());
    await writeFile(refusalStagedReady, `${VERSION}\n`);
    const stagePromise = Effect.runPromise(refusalService.downloadUpdate());
    const stageFile = join(refusalRequests, "update-stage");
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (
        await readFile(stageFile).then(
          () => true,
          () => false,
        )
      ) {
        await rm(stageFile, { force: true });
        break;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
    }
    await stagePromise;
    refusalPercentage = 10;
    assert.equal(
      await Effect.runPromise(refusalService.findReleaseRefusal({ required: false, minimumAgeMs: 0 })),
      "not_offered",
      "automatic server check refuses a 10% release outside rollout",
    );
    assert.equal(
      await Effect.runPromise(refusalService.findReleaseRefusal({ required: true, minimumAgeMs: 0 })),
      null,
      "required/requested server check allows a 10% release outside rollout",
    );
    refusalPercentage = 0;
    assert.equal(
      await Effect.runPromise(refusalService.findReleaseRefusal({ required: true, minimumAgeMs: 0 })),
      "not_offered",
      "required/requested server check refuses a paused 0% release",
    );
    refusalVersion = laterVersion;
    refusalPercentage = 10;
    assert.equal(
      await Effect.runPromise(refusalService.findReleaseRefusal({ required: true, minimumAgeMs: 0 })),
      "superseded",
      "required/requested server check supersedes to a newer 10% release outside rollout",
    );
    assert.equal(refusalService.getStatus().phase, "available");
    assert.equal(refusalService.getStatus().availableVersion, laterVersion);
  } finally {
    await Effect.runPromise(refusalService.stop());
  }

  return { adapterChecks, scriptChecks, pausedRequestRestarts: true, boundaryPairs: boundaryPairs.length };
}
