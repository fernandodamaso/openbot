import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { UpdateStatus } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Option, Schema } from "effect";
import type { ProgressInfo, UpdateInfo } from "electron-updater";
import { IdleRestart } from "../src/main/idle-restart";
import { stageSquirrelUpdate } from "../src/main/mac-squirrel-stage";
import { saveBrowserBeforeInstall } from "../src/main/update-browser-save";
import { readNotInstalledUpdate, writeUpdateInstallRecord } from "../src/main/update-install-guard";
import {
  type UpdateAdapter,
  type UpdateCheckOutcome,
  type UpdateInstallPreparation,
  UpdateOperationFailure,
  UpdateService,
} from "../src/main/update-service";

const logger = createOpenBotLogger("mac-staged-update-quit-e2e");
const OUT = resolve(import.meta.dirname, "../.openbot-build/mac-staged-update-quit-e2e");
const CURRENT = "1.0.0";
const RELEASE = "1.1.0";
const ZIP = "zip";

class ProbeUpdater implements UpdateAdapter {
  allowPrerelease = false;
  autoDownload = false;
  autoInstallOnAppQuit = false;
  readonly events: string[];
  readonly installed = Promise.withResolvers<void>();
  readonly #emitter = new EventEmitter();
  readonly #downloadedFile: string | undefined;
  downloads = 0;
  version = RELEASE;
  refusal: "none" | "throws" | "reports" = "none";

  constructor(events: string[], downloadedFile?: string) {
    this.events = events;
    this.#downloadedFile = downloadedFile;
  }

  on(event: string, listener: (value: ProgressInfo & UpdateInfo & Error) => void): this {
    this.#emitter.on(event, listener);
    return this;
  }

  async checkForUpdates(): Promise<UpdateCheckOutcome | null> {
    return {
      isUpdateAvailable: true,
      updateInfo: { version: this.version },
      cancellationToken: { cancelled: false, cancel: () => undefined },
    };
  }

  async downloadUpdate(): Promise<unknown> {
    this.downloads += 1;
    if (this.#downloadedFile === undefined) {
      this.#emitter.emit("update-downloaded", { version: this.version });
      return [];
    }
    const reused = await writeFile(this.#downloadedFile, ZIP, { flag: "wx" }).then(
      () => false,
      () => true,
    );
    this.events.push(reused ? `reuse ${this.downloads}` : `download ${this.downloads}`);
    this.#emitter.emit("update-downloaded", { version: this.version, downloadedFile: this.#downloadedFile });
    return [];
  }

  quitAndInstall(): void {
    this.events.push("quitAndInstall");
    this.installed.resolve();
    if (this.refusal === "throws") throw new Error("The installer did not start.");
    if (this.refusal === "reports") this.#emitter.emit("error", new Error("The installer did not start."));
  }
}

interface ScenarioResult {
  name: string;
  platform: NodeJS.Platform;
  events: string[];
  preparation: UpdateInstallPreparation | null;
  recordsAtShutdown: { handover: HandoverRecord | null; install: InstallRecord | null } | null;
  reportedAutomatic: boolean;
}

const HandoverRecord = Schema.Struct({ fromVersion: Schema.String, startedAt: Schema.Number });
const InstallRecord = Schema.Struct({ fromVersion: Schema.String, targetVersion: Schema.String });
type HandoverRecord = typeof HandoverRecord.Type;
type InstallRecord = typeof InstallRecord.Type;

async function readJson(path: string): Promise<string | null> {
  return readFile(path, "utf8").catch(() => null);
}

async function readHandoverRecord(path: string): Promise<HandoverRecord | null> {
  const text = await readJson(path);
  return text === null
    ? null
    : Option.getOrNull(Schema.decodeUnknownOption(Schema.fromJsonString(HandoverRecord))(text));
}

async function readInstallRecord(path: string): Promise<InstallRecord | null> {
  const text = await readJson(path);
  return text === null
    ? null
    : Option.getOrNull(Schema.decodeUnknownOption(Schema.fromJsonString(InstallRecord))(text));
}

async function runScenario(
  name: string,
  platform: NodeJS.Platform,
  staged: boolean,
  silent = false,
): Promise<ScenarioResult> {
  const events: string[] = [];
  const updater = new ProbeUpdater(events);
  const stage = Promise.withResolvers<void>();
  const stageStarted = Promise.withResolvers<void>();
  let preparation: UpdateInstallPreparation | null = null;
  let recordsAtShutdown: ScenarioResult["recordsAtShutdown"] = null;
  const recordDirectory = await mkdtemp(join(tmpdir(), "openbot-staged-update-"));
  const handoverPath = join(recordDirectory, "update-handover.json");
  const installRecordPath = join(recordDirectory, "update-install.json");
  const service = new UpdateService(updater, {
    currentVersion: CURRENT,
    enabled: true,
    autoDownload: true,
    platform,
    initialCheckDelayMs: 3_600_000,
    checkIntervalMs: 3_600_000,
    handoverPath,
    installRecordPath,
    beforeInstall: async (install) => {
      preparation = install;
      recordsAtShutdown = {
        handover: await readHandoverRecord(handoverPath),
        install: await readInstallRecord(installRecordPath),
      };
      events.push(`beforeInstall staged=${install.staged}`);
    },
    ...(staged
      ? {
          stageInstall: () =>
            Effect.tryPromise({
              try: async () => {
                events.push("stage started");
                stageStarted.resolve();
                await stage.promise;
                events.push("stage finished");
              },
              catch: (cause) => new UpdateOperationFailure({ cause }),
            }),
        }
      : {}),
  });
  service.start();
  await Effect.runPromise(service.checkForUpdates());
  assert.equal(service.getStatus().phase, "ready", `${name}: the update is downloaded`);

  let reportedAutomatic = false;
  service.on("status", (status: UpdateStatus) => {
    if (status.phase === "installing") reportedAutomatic = status.installingAutomatically === true;
  });
  const install = Effect.runPromise(service.installUpdate({ silent }));
  if (staged) {
    await stageStarted.promise;
    assert.equal(preparation, null, `${name}: the shutdown waits for the stage`);
    stage.resolve();
  }
  await updater.installed.promise;
  await install;
  await Effect.runPromise(service.stop());
  await rm(recordDirectory, { recursive: true, force: true });
  return { name, platform, events, preparation, recordsAtShutdown, reportedAutomatic };
}

interface MissingDownloadResult {
  name: string;
  events: string[];
  phases: string[];
  firstAttempt: string;
  downloads: number;
}

function phaseReached(service: UpdateService, phase: UpdateStatus["phase"]): Promise<void> {
  const reached = Promise.withResolvers<void>();
  const listener = (status: UpdateStatus) => {
    if (status.phase !== phase) return;
    service.off("status", listener);
    reached.resolve();
  };
  service.on("status", listener);
  return reached.promise;
}

async function runMissingDownloadScenario(
  name: string,
  entry: "install" | "stage",
  damage: "deleted" | "emptied" = "deleted",
): Promise<MissingDownloadResult> {
  const events: string[] = [];
  const directory = await mkdtemp(join(tmpdir(), "openbot-missing-update-"));
  const downloadedFile = join(directory, `OpenBot-${RELEASE}-arm64-mac.zip`);
  const updater = new ProbeUpdater(events, downloadedFile);
  const phases: string[] = [];
  const service = new UpdateService(updater, {
    currentVersion: CURRENT,
    enabled: true,
    autoDownload: true,
    platform: "darwin",
    initialCheckDelayMs: 3_600_000,
    checkIntervalMs: 3_600_000,
    beforeInstall: async () => {
      events.push("beforeInstall");
    },
    stageInstall: () =>
      Effect.tryPromise({
        try: async () => {
          if ((await readFile(downloadedFile, "utf8")) !== ZIP) throw new Error("The staged update is damaged.");
          events.push("staged");
        },
        catch: (cause) => new UpdateOperationFailure({ cause }),
      }),
  });
  service.on("status", (status: UpdateStatus) => {
    if (phases.at(-1) !== status.phase) phases.push(status.phase);
  });
  service.start();
  const downloaded = phaseReached(service, "ready");
  await Effect.runPromise(service.checkForUpdates());
  await downloaded;
  if (damage === "deleted") await rm(downloadedFile);
  else await writeFile(downloadedFile, "");
  phases.length = 0;
  phases.push(service.getStatus().phase);

  const readyAgain = phaseReached(service, "ready");
  const attempt = await Effect.runPromise(
    Effect.result(entry === "install" ? service.installUpdate() : service.stageUpdate()),
  );
  const firstAttempt = attempt._tag === "Success" ? "succeeded" : `failed: ${String(attempt.failure.cause)}`;
  await readyAgain;
  assert.equal(service.getStatus().availableVersion, RELEASE, `${name}: the same release is ready again`);

  await Effect.runPromise(service.installUpdate());
  await updater.installed.promise;
  await Effect.runPromise(service.stop());
  await rm(directory, { recursive: true, force: true });
  return { name, events, phases, firstAttempt, downloads: updater.downloads };
}

async function runRestartNowWithMissingDownload() {
  const events: string[] = [];
  const directory = await mkdtemp(join(tmpdir(), "openbot-restart-now-"));
  const downloadedFile = join(directory, `OpenBot-${RELEASE}-arm64-mac.zip`);
  const updater = new ProbeUpdater(events, downloadedFile);
  const service = new UpdateService(updater, {
    currentVersion: CURRENT,
    enabled: true,
    autoDownload: true,
    platform: "darwin",
    initialCheckDelayMs: 3_600_000,
    checkIntervalMs: 3_600_000,
    beforeInstall: async () => {
      events.push("beforeInstall");
    },
    stageInstall: () => Effect.sync(() => events.push("staged")),
  });
  const idleRestart = new IdleRestart({
    updater: service,
    describeReadiness: () => ({ safeToRestart: false, reasons: ["agent-turn"] }),
    holdRoutines: () => events.push("routines held"),
    releaseRoutines: () => events.push("routines released"),
    recordHold: () => {},
    relaunch: () => assert.fail("Unexpected relaunch"),
    log: () => {},
  });
  const restartNow = async () => {
    const settled = Promise.withResolvers<void>();
    const listener = (status: UpdateStatus) => {
      if (!status.idleRestart) settled.resolve();
    };
    idleRestart.request("update");
    service.on("status", listener);
    idleRestart.restartNow();
    await settled.promise;
    service.off("status", listener);
  };
  service.start();
  const downloaded = phaseReached(service, "ready");
  await Effect.runPromise(service.checkForUpdates());
  await downloaded;
  await rm(downloadedFile);

  await restartNow();
  if (service.getStatus().phase !== "ready") await phaseReached(service, "ready");
  const missingDownload = events.splice(0);
  await restartNow();
  await updater.installed.promise;
  idleRestart.dispose();
  await Effect.runPromise(service.stop());
  await rm(directory, { recursive: true, force: true });
  return { name: "Restart now with a missing macOS download", missingDownload, installed: events };
}

async function runRestartNowWithoutBrowserSave(
  name: string,
  save: Effect.Effect<void, UpdateOperationFailure>,
): Promise<{ name: string; events: string[] }> {
  const events: string[] = [];
  const updater = new ProbeUpdater(events);
  const service = new UpdateService(updater, {
    currentVersion: CURRENT,
    enabled: true,
    autoDownload: true,
    platform: "darwin",
    initialCheckDelayMs: 3_600_000,
    checkIntervalMs: 3_600_000,
    beforeInstall: async () => {
      await Effect.runPromise(saveBrowserBeforeInstall(save, "50 millis"));
      events.push("shutdown");
    },
    stageInstall: () => Effect.sync(() => events.push("staged")),
  });
  const idleRestart = new IdleRestart({
    updater: service,
    describeReadiness: () => ({ safeToRestart: false, reasons: ["agent-turn"] }),
    holdRoutines: () => events.push("routines held"),
    releaseRoutines: () => events.push("routines released"),
    recordHold: () => {},
    relaunch: () => assert.fail("Unexpected relaunch"),
    log: () => {},
  });
  service.start();
  const downloaded = phaseReached(service, "ready");
  await Effect.runPromise(service.checkForUpdates());
  await downloaded;
  idleRestart.request("update");
  idleRestart.restartNow();
  await Promise.race([updater.installed.promise, phaseReached(service, "error")]);
  idleRestart.dispose();
  await Effect.runPromise(service.stop());
  return { name, events };
}

async function runRejectedUpdate(entry: "install" | "stage") {
  const events: string[] = [];
  const updater = new ProbeUpdater(events);
  const native = Object.assign(new EventEmitter(), {
    getFeedURL: () => assert.fail("Unexpected feed read"),
    setFeedURL: () => assert.fail("Unexpected feed change"),
    quitAndInstall: () => assert.fail("Unexpected native install"),
    checkForUpdates() {
      events.push("verify");
      if (updater.version !== RELEASE) native.emit("update-downloaded");
      else if (events.length === 1) native.emit("update-not-available");
      else native.emit("error", new Error("Code signature at URL file:///test.app did not pass validation."));
    },
  });
  const service = new UpdateService(updater, {
    currentVersion: CURRENT,
    enabled: true,
    autoDownload: true,
    platform: "darwin",
    stageInstall: () =>
      stageSquirrelUpdate(native).pipe(Effect.mapError((cause) => new UpdateOperationFailure({ cause }))),
    beforeInstall: async () => {
      events.push("beforeInstall");
    },
  });
  service.start(false);
  try {
    await Effect.runPromise(service.checkForUpdates());
    const attempt = () =>
      Effect.runPromise(Effect.flip(entry === "install" ? service.installUpdate() : service.stageUpdate()));
    assert.equal(String((await attempt()).cause), `Error: ${sourceText("error.update.restartFailed")}`);
    assert.equal(service.getStatus().phase, "ready");
    const message = sourceText("error.update.macSignatureRejected");
    assert.equal(String((await attempt()).cause), `Error: ${message}`);
    const rejected = service.getStatus();
    assert.equal(rejected.phase, "error");
    assert.equal(rejected.errorCode, "install_failed");
    assert.equal(rejected.message, message);
    await Effect.runPromise(Effect.flip(service.installUpdate()));
    await Effect.runPromise(service.checkForUpdates());
    await Effect.runPromise(Effect.flip(service.stageUpdate()));
    assert.deepEqual(service.getStatus(), rejected);
    assert.deepEqual(events, ["verify", "verify"]);
    assert.equal(updater.downloads, 1);
    updater.version = "1.2.0";
    if (entry === "stage") await Effect.runPromise(service.setAutoDownload(false));
    await Effect.runPromise(service.checkForUpdates());
    if (entry === "stage") {
      assert.equal(service.getStatus().phase, "available");
      await Effect.runPromise(service.downloadUpdate());
    }
    assert.equal(service.getStatus().availableVersion, updater.version);
    assert.equal(service.getStatus().phase, "ready");
    assert.equal(service.getStatus().message, null);
    await Effect.runPromise(service.installUpdate());
    assert.deepEqual(events.slice(-3), ["verify", "beforeInstall", "quitAndInstall"]);
    return { name: `macOS signature rejection during ${entry}`, rejected, events };
  } finally {
    await Effect.runPromise(service.stop());
  }
}

async function runRepeatedStageFailure(entry: "install" | "stage") {
  const events: string[] = [];
  const updater = new ProbeUpdater(events);
  const service = new UpdateService(updater, {
    currentVersion: CURRENT,
    enabled: true,
    autoDownload: true,
    platform: "darwin",
    openDownloadPage: () => Effect.sync(() => void events.push("openDownloadPage")),
    stageInstall: () =>
      Effect.suspend(() => {
        events.push("stage");
        return updater.version === RELEASE
          ? Effect.fail(new UpdateOperationFailure({ cause: new Error("Could not unzip the update.") }))
          : Effect.void;
      }),
    beforeInstall: async () => undefined,
  });
  service.start(false);
  try {
    await Effect.runPromise(service.checkForUpdates());
    const attempts = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const failure = await Effect.runPromise(
        Effect.flip(entry === "install" ? service.installUpdate() : service.stageUpdate()),
      );
      const { phase, message } = service.getStatus();
      const opensDownloadPage = await Effect.runPromise(service.openDownloadPageIfInstallKeepsFailing());
      attempts.push({ failure: String(failure.cause), phase, message, opensDownloadPage });
    }
    updater.version = "1.2.0";
    await Effect.runPromise(service.checkForUpdates());
    const { phase, message } = service.getStatus();
    await Effect.runPromise(service.installUpdate());
    return { name: `the download page replaces a macOS ${entry} that fails twice`, attempts, phase, message, events };
  } finally {
    await Effect.runPromise(service.stop());
  }
}

async function runRepeatedInstallFailure(platform: "darwin" | "win32") {
  const directory = await mkdtemp(join(tmpdir(), "openbot-repeated-install-failure-"));
  const installRecordPath = join(directory, "update-install.json");
  const starts = [];
  try {
    for (const version of [RELEASE, RELEASE, RELEASE, "1.2.0"]) {
      const events: string[] = [];
      const updater = new ProbeUpdater(events);
      updater.version = version;
      const service = new UpdateService(updater, {
        currentVersion: CURRENT,
        enabled: true,
        autoDownload: true,
        platform,
        installRecordPath,
        notInstalledUpdate: Effect.runSync(readNotInstalledUpdate(installRecordPath, CURRENT)),
        updaterCacheDirectory: join(directory, "cache"),
        openDownloadPage: () => Effect.sync(() => void events.push("openDownloadPage")),
        beforeInstall: async () => undefined,
      });
      const ready = phaseReached(service, "ready");
      service.start(false);
      await Effect.runPromise(service.checkForUpdates());
      await ready;
      const status = service.getStatus();
      if (!(await Effect.runPromise(service.openDownloadPageIfInstallKeepsFailing())))
        await Effect.runPromise(service.installUpdate());
      starts.push({
        version,
        message: status.message,
        events,
      });
      await Effect.runPromise(service.stop());
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  return { name: `the download page replaces the installer after two failed installs on ${platform}`, starts };
}

async function runMemberRequestOnAdministratorMac(failedInstalls: number) {
  const directory = await mkdtemp(join(tmpdir(), "openbot-administrator-mac-"));
  const applications = join(directory, "Applications");
  const appBundlePath = join(applications, "OpenBot.app");
  const installRecordPath = join(directory, "update-install.json");
  const events: string[] = [];
  await mkdir(appBundlePath, { recursive: true });
  await chmod(applications, 0o555);
  if (failedInstalls > 0)
    await Effect.runPromise(writeUpdateInstallRecord(installRecordPath, CURRENT, RELEASE, failedInstalls, true));
  const service = new UpdateService(new ProbeUpdater(events), {
    currentVersion: CURRENT,
    enabled: true,
    autoDownload: true,
    platform: "darwin",
    appBundlePath,
    stageInstall: () => Effect.fail(new UpdateOperationFailure({ cause: new Error("Could not unzip the update.") })),
    installRecordPath,
    notInstalledUpdate: Effect.runSync(readNotInstalledUpdate(installRecordPath, CURRENT)),
    openDownloadPage: () => Effect.sync(() => void events.push("openDownloadPage")),
    beforeInstall: async () => undefined,
  });
  try {
    const ready = phaseReached(service, "ready");
    service.start(false);
    await Effect.runPromise(service.checkForUpdates());
    await ready;
    const refusal = await Effect.runPromise(Effect.flip(service.assertUnattendedInstall()));
    assert.equal(String(refusal.cause), `Error: ${sourceText("error.update.needsAdministrator")}`);
    if (failedInstalls === 0) await Effect.runPromise(Effect.flip(service.stageUpdate()));
    const { phase, message } = service.getStatus();
    const opensDownloadPage = await Effect.runPromise(service.openDownloadPageIfInstallKeepsFailing());
    return {
      name: `a member request on a Mac that needs an administrator after ${failedInstalls} failed installs`,
      phase,
      message,
      opensDownloadPage,
    };
  } finally {
    await Effect.runPromise(service.stop());
    await chmod(applications, 0o755);
    await rm(directory, { recursive: true, force: true });
  }
}

async function runFailedInstall(
  name: string,
  platform: "darwin" | "linux" | "win32",
  failure: "none" | "throws" | "reports" | "shutdown",
) {
  const events: string[] = [];
  const updater = new ProbeUpdater(events);
  if (failure !== "shutdown") updater.refusal = failure;
  const service = new UpdateService(updater, {
    currentVersion: CURRENT,
    enabled: true,
    autoDownload: true,
    platform,
    initialCheckDelayMs: 3_600_000,
    checkIntervalMs: 3_600_000,
    beforeInstall: async () => {
      events.push("beforeInstall");
      if (failure === "shutdown") throw new Error("The shutdown did not finish.");
    },
    ...(platform === "darwin" ? { stageInstall: () => Effect.void } : {}),
  });
  service.start();
  try {
    await Effect.runPromise(service.checkForUpdates());
    const beforeTheInstall = service.failedInstallRestart();
    await Effect.runPromise(Effect.result(service.installUpdate()));
    const afterTheInstall = service.failedInstallRestart();
    const phase = service.getStatus().phase;
    service.installStagedUpdate();
    service.installStagedUpdate();
    return {
      name,
      phase,
      beforeTheInstall,
      afterTheInstall,
      afterTheSecondHandover: service.failedInstallRestart(),
      installerStarts: events.filter((event) => event === "quitAndInstall").length,
    };
  } finally {
    await Effect.runPromise(service.stop());
  }
}

const results: Array<
  | ScenarioResult
  | MissingDownloadResult
  | Awaited<ReturnType<typeof runRejectedUpdate>>
  | Awaited<ReturnType<typeof runRepeatedStageFailure>>
  | Awaited<ReturnType<typeof runRepeatedInstallFailure>>
  | Awaited<ReturnType<typeof runMemberRequestOnAdministratorMac>>
  | Awaited<ReturnType<typeof runFailedInstall>>
  | Awaited<ReturnType<typeof runRestartNowWithMissingDownload>>
  | Awaited<ReturnType<typeof runRestartNowWithoutBrowserSave>>
> = [];
results.push(await runRejectedUpdate("install"), await runRejectedUpdate("stage"));

for (const entry of ["install", "stage"] as const) {
  const result = await runRepeatedStageFailure(entry);
  const again = sourceText("error.update.notInstalledAgain");
  assert.deepEqual(result.attempts, [
    {
      failure: `Error: ${sourceText("error.update.restartFailed")}`,
      phase: "ready",
      message: null,
      opensDownloadPage: false,
    },
    { failure: `Error: ${again}`, phase: "ready", message: again, opensDownloadPage: true },
  ]);
  assert.equal(result.phase, "ready");
  assert.equal(result.message, null, "a newer release starts again with Restart");
  assert.deepEqual(result.events, ["stage", "stage", "openDownloadPage", "stage", "quitAndInstall"]);
  results.push(result);
}

for (const platform of ["darwin", "win32"] as const) {
  const result = await runRepeatedInstallFailure(platform);
  assert.deepEqual(result.starts, [
    { version: RELEASE, message: null, events: ["quitAndInstall"] },
    { version: RELEASE, message: sourceText("error.update.notInstalled"), events: ["quitAndInstall"] },
    {
      version: RELEASE,
      message: sourceText("error.update.notInstalledAgain"),
      events: ["openDownloadPage"],
    },
    { version: "1.2.0", message: null, events: ["quitAndInstall"] },
  ]);
  results.push(result);
}

for (const failedInstalls of [0, 1, 2]) {
  const result = await runMemberRequestOnAdministratorMac(failedInstalls);
  const again = failedInstalls === 2;
  assert.equal(result.phase, "ready");
  assert.equal(result.opensDownloadPage, again);
  assert.equal(
    result.message,
    sourceText(again ? "error.update.notInstalledAgain" : "error.update.needsAdministrator"),
    "the message agrees with what the click does",
  );
  results.push(result);
}

{
  const result = await runScenario("a macOS update is staged before the shutdown", "darwin", true);
  assert.deepEqual(result.events, ["stage started", "stage finished", "beforeInstall staged=true", "quitAndInstall"]);
  assert.deepEqual(result.preparation, { staged: true });
  assert.deepEqual(result.recordsAtShutdown?.install, { fromVersion: CURRENT, targetVersion: RELEASE });
  assert.equal(
    result.recordsAtShutdown?.handover?.fromVersion,
    CURRENT,
    "the ShipIt handover record exists before the shutdown starts",
  );
  results.push(result);
}

{
  const result = await runScenario("an update with no stage keeps the long install deadline", "linux", false);
  assert.deepEqual(result.events, ["beforeInstall staged=false", "quitAndInstall"]);
  assert.deepEqual(result.preparation, { staged: false });
  assert.deepEqual(result.recordsAtShutdown, { handover: null, install: null });
  assert.equal(result.reportedAutomatic, false, "an install that the user starts is not reported as automatic");
  results.push(result);
}

{
  const result = await runScenario("an install that OpenBot starts is reported as automatic", "linux", false, true);
  assert.equal(result.reportedAutomatic, true);
  results.push(result);
}

{
  const result = await runRestartNowWithMissingDownload();
  assert.deepEqual(
    result.missingDownload.toSorted(),
    ["download 1", "download 2", "routines held", "routines released"],
    "the routines run again when the restart only downloads the update again",
  );
  assert.deepEqual(
    result.installed,
    ["routines held", "staged", "beforeInstall", "quitAndInstall"],
    "the routines stay held while the update installs",
  );
  results.push(result);
}

{
  const result = await runMissingDownloadScenario(
    "a click on a macOS update whose download is gone downloads it again",
    "install",
  );
  assert.equal(result.firstAttempt, "succeeded", "the click reports no restart failure");
  assert.deepEqual(result.phases, ["ready", "available", "downloading", "ready", "installing"]);
  assert.deepEqual(result.events, ["download 1", "download 2", "staged", "beforeInstall", "quitAndInstall"]);
  assert.equal(result.downloads, 2);
  results.push(result);
}

{
  const result = await runMissingDownloadScenario(
    "a restart when idle on a macOS update whose download is gone downloads it again",
    "stage",
  );
  assert.equal(result.firstAttempt, `failed: Error: ${sourceText("error.update.notReady")}`);
  assert.deepEqual(result.phases, ["ready", "available", "downloading", "ready", "installing"]);
  assert.deepEqual(result.events, ["download 1", "download 2", "staged", "beforeInstall", "quitAndInstall"]);
  assert.equal(result.downloads, 2);
  results.push(result);
}

{
  const result = await runMissingDownloadScenario(
    "a click on a macOS update whose download is empty downloads it again",
    "install",
    "emptied",
  );
  assert.equal(result.firstAttempt, "succeeded", "the click reports no restart failure");
  assert.deepEqual(result.phases, ["ready", "available", "downloading", "ready", "installing"]);
  assert.deepEqual(result.events, ["download 1", "download 2", "staged", "beforeInstall", "quitAndInstall"]);
  assert.equal(result.downloads, 2);
  results.push(result);
}

for (const platform of ["linux", "win32"] as const) {
  for (const failure of ["throws", "reports"] as const) {
    const result = await runFailedInstall(
      `OpenBot opens again when the ${platform} installer ${failure}`,
      platform,
      failure,
    );
    assert.equal(result.phase, "error", result.name);
    assert.equal(result.beforeTheInstall, "none", result.name);
    assert.equal(result.afterTheInstall, "app", result.name);
    assert.equal(result.installerStarts, 1, result.name);
    results.push(result);
  }
  const result = await runFailedInstall(`OpenBot leaves the restart to the ${platform} installer`, platform, "none");
  assert.equal(result.afterTheInstall, "none", result.name);
  assert.equal(result.installerStarts, 1, result.name);
  results.push(result);
}

{
  const result = await runFailedInstall(
    "a staged macOS update still installs when the shutdown fails",
    "darwin",
    "shutdown",
  );
  assert.equal(result.beforeTheInstall, "none");
  assert.equal(result.afterTheInstall, "installer");
  assert.equal(result.afterTheSecondHandover, "none");
  assert.equal(result.installerStarts, 1, "the installer starts one time");
  results.push(result);
}

for (const [name, save] of [
  [
    "Restart now when the browser data cannot be saved",
    Effect.fail(new UpdateOperationFailure({ cause: new Error("ENOSPC: no space left on device, write") })),
  ],
  ["Restart now when the save of the browser data never ends", Effect.uninterruptible(Effect.never)],
] as const) {
  const result = await runRestartNowWithoutBrowserSave(name, save);
  assert.deepEqual(result.events, ["routines held", "staged", "shutdown", "quitAndInstall"], name);
  results.push(result);
}

await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, "report.json"), `${JSON.stringify({ passed: true, results }, null, 2)}\n`);
for (const result of results) logger.info(`ok - ${result.name}`);
logger.info(`Wrote ${join(OUT, "report.json")}`);
