import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  AutomaticUpdateRefusal,
  ScheduledUpdateRestart,
  UpdatePreference,
  UpdatePreferenceChange,
  UpdateStatus,
} from "@openbot/contracts/ipc";
import type { HostRestartState } from "@openbot/contracts/team-protocol/host-update-v1";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { HostedUpdateAdapter } from "../src/main/hosted-update-adapter";
import { IdleRestart } from "../src/main/idle-restart";
import { RequestedUpdate } from "../src/main/requested-update";
import {
  type AutomaticUpdateStart,
  createUnattendedInstallPolicy,
  type StartWindowState,
  takeAutomaticUpdateStart,
  type UnattendedInstallSurroundings,
} from "../src/main/unattended-update-policy";
import { readNotInstalledUpdate } from "../src/main/update-install-guard";
import { readUpdatePreference, writeUpdatePreference } from "../src/main/update-preference-store";
import { checkRestartReadiness, type RestartReadinessInput } from "../src/main/update-readiness";
import { UpdateOperationFailure, UpdateService } from "../src/main/update-service";

const logger = createOpenBotLogger("hosted-update-idle-wait-e2e");
const OUT = resolve(import.meta.dirname, "../.openbot-build/hosted-update-idle-wait-e2e");
const RELEASE = "0.99.0";
const POLL_MS = 20;
const MAXIMUM_WAIT_MS = 400;
const POLLS_PAST_MAXIMUM = 10;
const DEADLINE_MS = 20_000;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

class StagedReleaseUpdater extends EventEmitter {
  status: UpdateStatus = {
    phase: "ready",
    currentVersion: "0.98.0",
    availableVersion: RELEASE,
    progress: null,
    checkedAt: null,
    message: null,
    errorCode: null,
  };
  installs = 0;
  #set(change: Partial<UpdateStatus>): void {
    this.status = { ...this.status, ...change };
    this.emit("status", this.status);
  }
  readonly silentInstalls: boolean[] = [];
  installError: Error | null = null;
  setAutomaticRefusal = (refusal: AutomaticUpdateRefusal | null) => {
    const { automaticRefusal: _cleared, ...rest } = this.status;
    this.status = refusal ? { ...rest, automaticRefusal: refusal } : rest;
    this.emit("status", this.status);
  };
  release(version: string): void {
    this.#set({ phase: "ready", availableVersion: version });
  }
  getStatus = () => this.status;
  checkForUpdates = () => Effect.sync(() => this.status);
  downloadUpdate = () => Effect.sync(() => this.status);
  stages = 0;
  stageGate: Promise<void> = Promise.resolve();
  stageUpdate = () =>
    Effect.promise(() => {
      this.stages += 1;
      return this.stageGate;
    });
  installUpdate = ({ silent = false }: { silent?: boolean } = {}) =>
    Effect.suspend(() => {
      this.installs += 1;
      this.silentInstalls.push(silent);
      if (this.installError) return Effect.fail(new UpdateOperationFailure({ cause: this.installError }));
      this.#set({ phase: "installing" });
      return Effect.void;
    });
  assertUnattendedInstall = () => Effect.void;
  setScheduledRestart = (restart: ScheduledUpdateRestart | null) => {
    if (restart) this.#set({ scheduledRestart: restart });
    else {
      const { scheduledRestart: _cleared, ...rest } = this.status;
      this.status = rest;
      this.emit("status", this.status);
    }
  };
  getAutoDownload = () => true;
  setAutoDownload = () => Effect.void;
  getEarlyAccess = () => false;
  setEarlyAccess = () => Effect.void;
  followsStagedRollout = () => false;
  installHandedOff = () => false;
  setIdleRestart = () => {};
}

interface HostState {
  agentTurn: boolean;
  browserView: boolean;
  remoteDesktop: boolean;
  browserControls: number;
  providerIdleWait: boolean;
  providerOperation: boolean;
  clientInUse: boolean;
  initializationPending?: boolean;
  backgroundWork?: boolean;
}

function readinessInput(state: HostState): RestartReadinessInput {
  return {
    agentWork: [
      ...(state.agentTurn ? ["agent-turn"] : []),
      ...(state.backgroundWork ? ["background-work"] : []),
      ...(state.providerIdleWait || state.providerOperation ? ["provider-process"] : []),
    ],
    hostBlockers: [...(state.remoteDesktop ? ["remote-desktop"] : []), ...(state.browserView ? ["browser-view"] : [])],
    activeBrowserControls: state.browserControls,
    activeFileTransfers: false,
    updaterBusy: false,
    initializationPending: state.initializationPending === true,
  };
}

function hostedServer(state: HostState, maximumWaitMs: number | null, spread = { ms: 0, random: Math.random }) {
  const updater = new StagedReleaseUpdater();
  const log: string[] = [];
  const announced: HostRestartState[] = [];
  let readinessChecks = 0;
  const preference: UpdatePreference = {
    autoDownload: true,
    allowRemoteUpdates: true,
    autoInstall: false,
    earlyAccess: false,
  };
  const requested = new RequestedUpdate({
    updater,
    describeReadiness: () => {
      readinessChecks += 1;
      return checkRestartReadiness(readinessInput(state));
    },
    preference,
    savePreference: () => Effect.succeed(preference),
    log: (message) => {
      log.push(message);
      logger.info(message);
    },
    announce: (restartState) => announced.push(restartState),
    pollMs: POLL_MS,
    graceMs: 0,
    automaticSpreadMs: spread.ms,
    random: spread.random,
    clientInUse: () => state.clientInUse,
    alwaysAutomatic: true,
    maximumIdleWait:
      maximumWaitMs === null
        ? undefined
        : { afterMs: maximumWaitMs, providerOperationPending: () => state.providerOperation },
  });
  return { updater, requested, log, announced, readinessChecks: () => readinessChecks };
}

async function until(label: string, done: () => boolean): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out while waiting for ${label}.`);
    await new Promise((next) => setImmediate(next));
  }
}

async function morePolls(server: ReturnType<typeof hostedServer>, count: number): Promise<void> {
  const target = server.readinessChecks() + count;
  await until(`${count} more readiness checks`, () => server.readinessChecks() >= target);
}

const hasLine = (log: string[], text: string) => log.some((line) => line.includes(text));

const IDLE_STATE: HostState = {
  agentTurn: false,
  browserView: false,
  remoteDesktop: false,
  browserControls: 0,
  providerIdleWait: false,
  providerOperation: false,
  clientInUse: false,
};

const softAndHard: HostState = {
  agentTurn: true,
  browserView: true,
  remoteDesktop: true,
  browserControls: 1,
  providerIdleWait: true,
  providerOperation: false,
  clientInUse: true,
};
const hosted = hostedServer(softAndHard, MAXIMUM_WAIT_MS);
const allReasons = "agent-turn, provider-process, remote-desktop, browser-view, browser-control, client-use";
await until("the logged wait reasons", () => hasLine(hosted.log, `waits for: ${allReasons}.`));
assert.deepEqual(hosted.updater.status.scheduledRestart?.waitingFor, allReasons.split(", "));
softAndHard.clientInUse = false;
await until("the logged change of wait reasons", () =>
  hasLine(hosted.log, "waits for: agent-turn, provider-process, remote-desktop, browser-view, browser-control."),
);
softAndHard.clientInUse = true;
await until("the end of the maximum wait", () => hasLine(hosted.log, "It now waits only for"));
await morePolls(hosted, POLLS_PAST_MAXIMUM);
assert.equal(hosted.updater.installs, 0, "The release installed while an agent turn ran.");
assert.equal(hosted.updater.stages, 0, "The release was staged while an agent turn ran.");
assert.deepEqual(hosted.updater.status.scheduledRestart?.waitingFor, ["agent-turn"]);
assert.ok(hasLine(hosted.log, "waits for: agent-turn."), "The reduced wait reasons were not logged.");
softAndHard.agentTurn = false;
await until("the install that ignores soft blockers", () => hosted.updater.installs === 1);
assert.ok(
  hasLine(hosted.log, "It ignored: provider-process, remote-desktop, browser-view, browser-control, client-use."),
  "The end of the wait was not logged with the ignored reasons.",
);
assert.ok(hosted.log.some((line) => /stopped waiting after \d+ s\./.test(line)));
assert.deepEqual(hosted.announced, ["waiting", "restarting"]);
await Effect.runPromise(hosted.requested.dispose());

const providerState: HostState = { ...IDLE_STATE, browserView: true, providerOperation: true };
const provider = hostedServer(providerState, MAXIMUM_WAIT_MS);
await until("the end of the maximum wait", () => hasLine(provider.log, "It now waits only for"));
await morePolls(provider, POLLS_PAST_MAXIMUM);
assert.equal(provider.updater.installs, 0, "The release installed while a provider CLI was replaced.");
providerState.providerOperation = false;
await until("the install after the provider operation", () => provider.updater.installs === 1);
await Effect.runPromise(provider.requested.dispose());

const stuckSetupState: HostState = { ...IDLE_STATE, initializationPending: true };
const stuckSetupUnlimited = hostedServer({ ...stuckSetupState }, null);
await until("the logged wait for agent setup", () => hasLine(stuckSetupUnlimited.log, "waits for: initialization."));
await morePolls(stuckSetupUnlimited, (MAXIMUM_WAIT_MS / POLL_MS) * 2);
assert.equal(stuckSetupUnlimited.updater.installs, 0, "A schedule without a maximum wait ignored agent setup.");
await Effect.runPromise(stuckSetupUnlimited.requested.dispose());
const stuckSetup = hostedServer(stuckSetupState, MAXIMUM_WAIT_MS);
await until("the install that ignores agent setup that never finished", () => stuckSetup.updater.installs === 1);
assert.ok(hasLine(stuckSetup.log, "It ignored: initialization."), "The ignored agent setup was not logged.");
await Effect.runPromise(stuckSetup.requested.dispose());

const turnDuringStageState: HostState = { ...IDLE_STATE };
const turnDuringStage = hostedServer(turnDuringStageState, null);
let finishStage = () => {};
turnDuringStage.updater.stageGate = new Promise((done) => {
  finishStage = done;
});
await until("the start of the stage", () => turnDuringStage.updater.stages === 1);
turnDuringStageState.agentTurn = true;
finishStage();
await until("the wait for the agent turn that started during the stage", () =>
  hasLine(turnDuringStage.log, "waits for: agent-turn."),
);
await morePolls(turnDuringStage, POLLS_PAST_MAXIMUM);
assert.equal(
  turnDuringStage.updater.installs,
  0,
  "The release installed over an agent turn that started during the stage.",
);
turnDuringStageState.agentTurn = false;
await until("the install after the agent turn", () => turnDuringStage.updater.installs === 1);
await Effect.runPromise(turnDuringStage.requested.dispose());

const backgroundState: HostState = { ...IDLE_STATE, backgroundWork: true };
const background = hostedServer(backgroundState, null);
await until("the logged wait for background work", () => hasLine(background.log, "waits for: background-work."));
await morePolls(background, POLLS_PAST_MAXIMUM);
assert.equal(background.updater.installs, 0, "The release installed while an agent's background subagent ran.");
backgroundState.backgroundWork = false;
await until("the install after the background work", () => background.updater.installs === 1);
await Effect.runPromise(background.requested.dispose());
const endlessBackground = hostedServer({ ...backgroundState, backgroundWork: true }, MAXIMUM_WAIT_MS);
await until("the install that ignores background work past the maximum wait", () =>
  hasLine(endlessBackground.log, "It ignored: background-work."),
);
assert.equal(endlessBackground.updater.installs, 1);
await Effect.runPromise(endlessBackground.requested.dispose());

const idleRestartState: HostState = { ...backgroundState, backgroundWork: true };
let idleRestartChecks = 0;
let routinesHeld = false;
let relaunches = 0;
let routinesHeldAtRelaunch = false;
const idleRestart = new IdleRestart({
  updater: new StagedReleaseUpdater(),
  describeReadiness: () => {
    idleRestartChecks += 1;
    return checkRestartReadiness(readinessInput(idleRestartState));
  },
  holdRoutines: () => {
    routinesHeld = true;
  },
  releaseRoutines: () => {
    routinesHeld = false;
  },
  recordHold: () => {},
  relaunch: () => {
    relaunches += 1;
    routinesHeldAtRelaunch = routinesHeld;
  },
  log: () => {},
  pollMs: POLL_MS,
});
idleRestart.request("relaunch");
const idleRestartTarget = idleRestartChecks + POLLS_PAST_MAXIMUM;
await until("more idle restart checks", () => idleRestartChecks >= idleRestartTarget);
assert.equal(relaunches, 0, "The restart when idle did not wait for background work.");
assert.equal(routinesHeld, false, "Routines stayed held while only background work waited.");
idleRestartState.backgroundWork = false;
await until("the restart after the background work", () => relaunches === 1);
assert.equal(routinesHeldAtRelaunch, true, "Routines were not held again before the restart.");
idleRestart.dispose();

const unlimitedState: HostState = { ...providerState, providerOperation: false, browserView: true };
const unlimited = hostedServer(unlimitedState, null);
await until("the logged wait without a maximum", () => hasLine(unlimited.log, "waits for: browser-view."));
await morePolls(unlimited, (MAXIMUM_WAIT_MS / POLL_MS) * 2);
assert.equal(unlimited.updater.installs, 0, "A schedule without a maximum wait ignored a browser view.");
assert.ok(!hasLine(unlimited.log, "It now waits only for"));
unlimitedState.browserView = false;
await until("the install after the browser view closed", () => unlimited.updater.installs === 1);
await Effect.runPromise(unlimited.requested.dispose());

const SPREAD_MS = 4 * DEADLINE_MS;
const spreadState: HostState = { ...unlimitedState, browserView: false, clientInUse: false };
const spread = hostedServer(spreadState, MAXIMUM_WAIT_MS, { ms: SPREAD_MS, random: () => 0.5 });
const control = hostedServer({ ...spreadState }, MAXIMUM_WAIT_MS);
await until("the install of the host with no spread", () => control.updater.installs === 1);
assert.ok(hasLine(spread.log, `into ${RELEASE} waits ${SPREAD_MS / 2000} s.`), "The spread was not logged.");
assert.equal(spread.updater.installs, 0, "The automatic restart did not wait for its spread.");
assert.equal(spread.readinessChecks(), 0, "The automatic restart checked readiness before its spread ended.");
assert.deepEqual(spread.announced, [], "Members got a restart notice during the spread.");
assert.equal(spread.updater.status.scheduledRestart, undefined, "The spread published a scheduled restart.");
spread.requested.setRequired(true);
await until("the required install that skips the spread", () => spread.updater.installs === 1);
assert.deepEqual(spread.announced, ["waiting", "restarting"]);
await Effect.runPromise(spread.requested.dispose());
await Effect.runPromise(control.requested.dispose());

const SERVER = join(OUT, "server");
const serverPaths = {
  requests: SERVER,
  state: join(SERVER, "state"),
  stagedReady: join(SERVER, "staged.ready"),
};
const installRequest = join(SERVER, "update-install");
const installRecord = join(SERVER, "update-install.json");
mkdirSync(SERVER, { recursive: true });

function startServer(currentVersion: string, release: string) {
  const notInstalledUpdate = Effect.runSync(readNotInstalledUpdate(installRecord, currentVersion));
  const updater = new UpdateService(
    new HostedUpdateAdapter({
      currentVersion,
      arch: "x64",
      paths: serverPaths,
      pollIntervalMs: POLL_MS,
      fetch: async () =>
        new Response(`version: ${release}\nfiles:\n  - url: OpenBot-${release}-x86_64.AppImage\n    sha512: x\n`),
    }),
    {
      currentVersion,
      enabled: true,
      autoDownload: true,
      platform: "linux",
      beforeInstall: async () => {
        assert.ok(existsSync(installRecord), "The try was not saved before the server stopped its work.");
      },
      installRecordPath: installRecord,
      notInstalledUpdate,
      serverInstaller: true,
      initialCheckDelayMs: 1,
    },
  );
  const log: string[] = [];
  const preference: UpdatePreference = {
    autoDownload: true,
    allowRemoteUpdates: true,
    autoInstall: true,
    earlyAccess: false,
  };
  const requested = new RequestedUpdate({
    updater,
    describeReadiness: () => checkRestartReadiness(readinessInput(IDLE_STATE)),
    preference,
    savePreference: () => Effect.succeed(preference),
    log: (message) => log.push(message),
    notInstalledVersion: notInstalledUpdate?.version ?? null,
    pollMs: POLL_MS,
    graceMs: 0,
    automaticSpreadMs: 0,
  });
  updater.start();
  return {
    requested,
    log,
    stage: async () => {
      const request = join(SERVER, "update-stage");
      await until("the download request", () => existsSync(request));
      writeFileSync(serverPaths.stagedReady, release);
      rmSync(request);
      await until("the staged release", () => ["ready", "installing"].includes(updater.getStatus().phase));
    },
    stop: async () => {
      await Effect.runPromise(requested.dispose());
      await Effect.runPromise(updater.stop());
      rmSync(installRequest, { force: true });
    },
  };
}

const firstTry = startServer("0.98.0", RELEASE);
await firstTry.stage();
await until("the automatic install request", () => existsSync(installRequest));
await firstTry.stop();

const afterFailedTry = startServer("0.98.0", RELEASE);
await afterFailedTry.stage();
await new Promise((next) => setTimeout(next, POLLS_PAST_MAXIMUM * POLL_MS));
assert.equal(existsSync(installRequest), false, "The next start tried the same release again.");
assert.ok(hasLine(afterFailedTry.log, `The automatic install skips ${RELEASE}`), "The skip was not logged.");
const offered = afterFailedTry.requested.snapshot();
assert.deepEqual([offered.phase, offered.availableVersion, offered.errorCode], ["ready", RELEASE, null]);
await Effect.runPromise(afterFailedTry.requested.start({ id: "owner", name: "Owner" }, "now"));
await until("the install that a member asked for", () => existsSync(installRequest));
await afterFailedTry.stop();

const newerRelease = startServer("0.98.0", "0.99.1");
await newerRelease.stage();
await until("the automatic install of a newer release", () => existsSync(installRequest));
await newerRelease.stop();

const installed = startServer("0.99.1", "0.99.1");
assert.equal(existsSync(installRecord), false, "The record stayed after the release was installed.");
await installed.stop();

const DESKTOP = join(OUT, "desktop");
const DESKTOP_IDLE: HostState = { ...spreadState, backgroundWork: false };
const DESKTOP_DEFAULT: UpdatePreference = {
  autoDownload: true,
  allowRemoteUpdates: true,
  autoInstall: true,
  autoInstallIsDefault: true,
  earlyAccess: false,
};
let desktopCount = 0;

type DesktopSurroundings = {
  -readonly [Key in keyof UnattendedInstallSurroundings]: UnattendedInstallSurroundings[Key];
};

function desktopSurroundings(change: Partial<UnattendedInstallSurroundings> = {}): DesktopSurroundings {
  desktopCount += 1;
  const folder = join(DESKTOP, String(desktopCount));
  const applications = join(folder, "Applications");
  mkdirSync(join(applications, "OpenBot.app"), { recursive: true });
  return {
    recordPath: join(folder, "record.json"),
    platform: "darwin",
    executablePath: join(applications, "OpenBot.app/Contents/MacOS/OpenBot"),
    appBundlePath: join(applications, "OpenBot.app"),
    appImagePath: undefined,
    windowsProgramsPath: undefined,
    dataPath: folder,
    databasePath: join(folder, "openbot.db"),
    awaySeconds: 600,
    minimumReleaseAgeMs: 1_000,
    routineDueMaximumWaitMs: 60_000,
    idleSeconds: () => 3_600,
    resumedAt: () => null,
    onBattery: () => false,
    nextRoutineDueAt: () => null,
    openTerminals: () => 0,
    voiceCalls: () => 0,
    activeDownloads: () => 0,
    openWindows: () => 0,
    unsavedWork: () => [],
    windowState: () => "hidden",
    findReleaseRefusal: () => Effect.succeed(null),
    warn: (message) => logger.info(message),
    ...change,
  };
}

function desktopApp(
  surroundings: DesktopSurroundings,
  options: {
    state?: HostState;
    preference?: UpdatePreference;
    installError?: Error;
    spreadMs?: number;
  } = {},
) {
  const updater = new StagedReleaseUpdater();
  updater.installError = options.installError ?? null;
  const state = options.state ?? { ...DESKTOP_IDLE };
  const log: string[] = [];
  const announced: HostRestartState[] = [];
  const preferences: UpdatePreference[] = [];
  let readinessChecks = 0;
  let preference = options.preference ?? DESKTOP_DEFAULT;
  const requested = new RequestedUpdate({
    updater,
    describeReadiness: () => {
      readinessChecks += 1;
      return checkRestartReadiness(readinessInput(state));
    },
    preference,
    savePreference: (change: UpdatePreferenceChange) =>
      Effect.sync(() => {
        const { autoInstallIsDefault: _chosen, ...rest } = preference;
        preference = { ...rest, ...change };
        return preference;
      }),
    log: (message) => {
      log.push(message);
      logger.info(message);
    },
    announce: (restartState) => announced.push(restartState),
    pollMs: 5,
    graceMs: 0,
    automaticSpreadMs: options.spreadMs ?? 0,
    random: () => 0.5,
    refusalRetryMs: 5,
    clientInUse: () => state.clientInUse,
    unattended: createUnattendedInstallPolicy(surroundings),
  });
  requested.on("preference", (changed) => preferences.push(changed));
  return {
    updater,
    requested,
    state,
    log,
    announced,
    preferences,
    readinessChecks: () => readinessChecks,
    close: () => Effect.runPromise(requested.dispose()),
  };
}

const preferenceFile = join(OUT, "update-preference.json");
const readPreference = async (content: string | null, installsByDefault: boolean) => {
  rmSync(preferenceFile, { force: true });
  if (content !== null) writeFileSync(preferenceFile, content);
  const { autoInstall, autoInstallIsDefault } = await Effect.runPromise(
    readUpdatePreference(preferenceFile, installsByDefault),
  );
  return { autoInstall, isDefault: autoInstallIsDefault === true };
};
const ON_BY_DEFAULT = { autoInstall: true, isDefault: true };
const OFF_BY_DEFAULT = { autoInstall: false, isDefault: true };
const CHOSEN_OFF = { autoInstall: false, isDefault: false };
const CHOSEN_ON = { autoInstall: true, isDefault: false };
const preferenceCases = {
  desktopWithoutFile: [null, true, ON_BY_DEFAULT],
  serverWithoutFile: [null, false, OFF_BY_DEFAULT],
  fileBeforeTheSwitch: ['{"version":1,"autoDownload":true}', true, ON_BY_DEFAULT],
  serverFileBeforeTheSwitch: ['{"version":1,"autoDownload":true}', false, OFF_BY_DEFAULT],
  downloadsOffWithoutChoice: ['{"version":1,"autoDownload":false}', true, OFF_BY_DEFAULT],
  savedOff: ['{"version":1,"autoDownload":true,"autoInstall":false}', true, CHOSEN_OFF],
  savedOnServer: ['{"version":1,"autoDownload":true,"autoInstall":true}', false, CHOSEN_ON],
  brokenFile: ['{"version":1,"autoDow', true, CHOSEN_OFF],
  unknownVersion: ['{"version":9,"autoDownload":true}', true, CHOSEN_OFF],
} as const;
for (const [label, [content, installsByDefault, expected]] of Object.entries(preferenceCases)) {
  assert.deepEqual(await readPreference(content, installsByDefault), expected, label);
}
await readPreference(null, true);
const otherSwitch = await Effect.runPromise(writeUpdatePreference(preferenceFile, { earlyAccess: true }, true));
assert.equal(otherSwitch.autoInstallIsDefault, true, "Another switch turned the default into a choice.");
assert.ok(!readFileSync(preferenceFile, "utf8").includes("autoInstall"), "Another switch saved the default.");
const turnedOff = await Effect.runPromise(writeUpdatePreference(preferenceFile, { autoInstall: false }, true));
assert.deepEqual([turnedOff.autoInstall, turnedOff.autoInstallIsDefault], [false, undefined]);
assert.equal((await Effect.runPromise(readUpdatePreference(preferenceFile, true))).autoInstall, false);

const clean = desktopApp(desktopSurroundings());
await until("the install on a computer that nobody uses", () => clean.updater.installs === 1);
assert.deepEqual(clean.updater.silentInstalls, [true], "The automatic install was not silent.");
assert.deepEqual(clean.announced, ["restarting"], "Members got a waiting notice for an automatic desktop restart.");
await clean.close();

const soon = () => new Date(Date.now() + 5 * 60_000).toISOString();
const surroundingBlockers: Record<string, [reason: string, change: Partial<UnattendedInstallSurroundings>]> = {
  recentInput: ["computer-in-use", { idleSeconds: () => 599 }],
  wokeUp: ["computer-in-use", { resumedAt: () => Date.now() - 60_000 }],
  draft: ["unsaved-work", { unsavedWork: () => ["draft"] }],
  settingsEdit: ["unsaved-work", { unsavedWork: () => ["edit"] }],
  secondWindow: ["open-window", { openWindows: () => 1 }],
  terminal: ["open-terminal", { openTerminals: () => 1 }],
  voiceCall: ["voice-call", { voiceCalls: () => 1 }],
  voiceRecording: ["voice-call", { unsavedWork: () => ["voice"] }],
  download: ["file-transfer", { activeDownloads: () => 1 }],
  battery: ["battery", { onBattery: () => true }],
  routineSoon: ["routine-due", { nextRoutineDueAt: soon }],
};
const blockerResults: Record<string, { waitingFor: string[] | undefined; installsWhileBlocked: number }> = {};
const checkBlocker = async (label: string, reason: string, app: ReturnType<typeof desktopApp>, release: () => void) => {
  await until(`the wait for ${label}`, () => hasLine(app.log, `waits for: ${reason}.`));
  await morePolls(app, POLLS_PAST_MAXIMUM);
  const waitingFor = app.updater.status.scheduledRestart?.waitingFor;
  assert.deepEqual(waitingFor, [reason], label);
  assert.equal(app.updater.installs, 0, `The release installed with ${label}.`);
  blockerResults[label] = { waitingFor, installsWhileBlocked: app.updater.installs };
  release();
  await until(`the install after ${label}`, () => app.updater.installs === 1);
  await app.close();
};
const surroundingChecks = Object.entries(surroundingBlockers).map(([label, [reason, change]]) => {
  const surroundings = desktopSurroundings(change);
  return checkBlocker(label, reason, desktopApp(surroundings), () =>
    Object.assign(surroundings, desktopSurroundings({ recordPath: surroundings.recordPath })),
  );
});
const hostBlockers: Record<string, [reason: string, change: Partial<HostState>]> = {
  agentTurn: ["agent-turn", { agentTurn: true }],
  backgroundWork: ["background-work", { backgroundWork: true }],
  browserView: ["browser-view", { browserView: true }],
  browserControl: ["browser-control", { browserControls: 1 }],
  remoteDesktop: ["remote-desktop", { remoteDesktop: true }],
  clientUse: ["client-use", { clientInUse: true }],
};
const hostChecks = Object.entries(hostBlockers).map(([label, [reason, change]]) => {
  const state = { ...DESKTOP_IDLE, ...change };
  return checkBlocker(label, reason, desktopApp(desktopSurroundings(), { state }), () =>
    Object.assign(state, DESKTOP_IDLE),
  );
});
await Promise.all([...surroundingChecks, ...hostChecks]);

const ROUTINE_WAIT_MS = 400;
const everyThreeMinutes = () => new Date(Date.now() + 3 * 60_000).toISOString();
const frequent = desktopSurroundings({
  nextRoutineDueAt: everyThreeMinutes,
  routineDueMaximumWaitMs: ROUTINE_WAIT_MS,
  onBattery: () => true,
});
const frequentApp = desktopApp(frequent);
await until("the wait for the battery", () => hasLine(frequentApp.log, "waits for: battery"));
const batteryFrom = Date.now();
await until("a battery wait past the routine limit", () => Date.now() - batteryFrom > 2 * ROUTINE_WAIT_MS);
assert.equal(frequentApp.updater.installs, 0, "The routine limit also ended the wait for the battery.");
const routineFrom = Date.now();
frequent.onBattery = () => false;
await until("the wait for the routine", () => hasLine(frequentApp.log, "waits for: routine-due."));
await until("the install past a routine of each 3 minutes", () => frequentApp.updater.installs === 1);
const routineWaitMs = Date.now() - routineFrom;
assert.ok(routineWaitMs >= ROUTINE_WAIT_MS, `The routine delayed the install for only ${routineWaitMs} ms.`);
await frequentApp.close();

const waitingRelease = desktopSurroundings({
  routineDueMaximumWaitMs: ROUTINE_WAIT_MS,
  findReleaseRefusal: () => Effect.succeed("too_new"),
});
const waitingReleaseApp = desktopApp(waitingRelease);
const refusedFrom = Date.now();
await until("a refused release past the routine limit", () => Date.now() - refusedFrom > 2 * ROUTINE_WAIT_MS);
const laterRoutineFrom = Date.now();
waitingRelease.nextRoutineDueAt = everyThreeMinutes;
waitingRelease.findReleaseRefusal = () => Effect.succeed(null);
await until("the install after the later routine", () => waitingReleaseApp.updater.installs === 1);
const laterRoutineWaitMs = Date.now() - laterRoutineFrom;
assert.ok(
  laterRoutineWaitMs >= ROUTINE_WAIT_MS,
  `After a refused release, the routine delayed the install for only ${laterRoutineWaitMs} ms.`,
);
await waitingReleaseApp.close();

const lateInput = desktopSurroundings();
const inputDuringStage = desktopApp(lateInput);
let finishDesktopStage = () => {};
inputDuringStage.updater.stageGate = new Promise((done) => {
  finishDesktopStage = done;
});
await until("the start of the desktop stage", () => inputDuringStage.updater.stages === 1);
lateInput.idleSeconds = () => 0;
finishDesktopStage();
await until("the wait for the person who came back", () =>
  hasLine(inputDuringStage.log, "waits for: computer-in-use."),
);
await morePolls(inputDuringStage, POLLS_PAST_MAXIMUM);
assert.equal(inputDuringStage.updater.installs, 0, "The release installed when the person came back during the stage.");

await Effect.runPromise(inputDuringStage.requested.setPreference({ autoInstall: false }));
assert.equal(inputDuringStage.updater.status.scheduledRestart, undefined, "Turning the switch off kept the schedule.");
assert.equal(inputDuringStage.preferences.at(-1)?.autoInstall, false, "The windows did not get the new choice.");
lateInput.idleSeconds = () => 3_600;
const checksAfterSwitchOff = inputDuringStage.readinessChecks();
await new Promise((next) => setTimeout(next, 100));
assert.equal(inputDuringStage.readinessChecks(), checksAfterSwitchOff, "The install kept checking after the switch.");
assert.equal(inputDuringStage.updater.installs, 0, "The release installed after the switch was turned off.");
await Effect.runPromise(inputDuringStage.requested.setPreference({ autoInstall: true }));
await until("the install after the switch was turned on again", () => inputDuringStage.updater.installs === 1);
await inputDuringStage.close();

const spreadOff = desktopApp(desktopSurroundings(), { spreadMs: 100 });
await until("the start of the spread", () => hasLine(spreadOff.log, `into ${RELEASE} waits`));
await Effect.runPromise(spreadOff.requested.setPreference({ autoInstall: false }));
await new Promise((next) => setTimeout(next, 200));
assert.equal(spreadOff.updater.installs, 0, "Turning the switch off did not stop the spread.");
await spreadOff.close();

const cancelPlace = desktopSurroundings({ idleSeconds: () => 0 });
const cancelled = desktopApp(cancelPlace);
await until("the schedule to cancel", () => cancelled.updater.status.scheduledRestart !== undefined);
cancelled.requested.cancel();
assert.equal(cancelled.updater.status.scheduledRestart, undefined, "Cancel kept the schedule.");
await cancelled.close();
cancelPlace.idleSeconds = () => 3_600;
const afterCancel = desktopApp(cancelPlace);
await new Promise((next) => setTimeout(next, 100));
assert.equal(afterCancel.updater.installs, 0, "The next start installed the cancelled release.");
afterCancel.updater.release("0.99.1");
await until("the install of the release after the cancelled one", () => afterCancel.updater.installs === 1);
await afterCancel.close();

const releaseRefusals: AutomaticUpdateRefusal[] = [
  "check_failed",
  "not_offered",
  "outside_rollout",
  "superseded",
  "too_new",
];
const refusedResults: Record<string, string | undefined> = {};
for (const reason of releaseRefusals) {
  let refusal: AutomaticUpdateRefusal | null = reason;
  let feedChecks = 0;
  const app = desktopApp(
    desktopSurroundings({
      findReleaseRefusal: () =>
        Effect.sync(() => {
          feedChecks += 1;
          return refusal;
        }),
    }),
  );
  await until(`repeated release checks with ${reason}`, () => feedChecks >= 3);
  assert.equal(app.updater.installs, 0, `The release installed with ${reason}.`);
  assert.equal(app.updater.stages, 0, `The release was staged with ${reason}.`);
  assert.equal(app.updater.status.automaticRefusal, reason);
  refusedResults[reason] = app.updater.status.automaticRefusal;
  refusal = null;
  await until(`the install after ${reason}`, () => app.updater.installs === 1);
  assert.equal(app.updater.status.automaticRefusal, undefined, "The refusal stayed after the install started.");
  await app.close();
}

const readOnly = desktopSurroundings();
const readOnlyFolder = join(readOnly.dataPath, "Applications");
const programs = join(DESKTOP, "Programs");
mkdirSync(join(programs, "openbot"), { recursive: true });
const places: Record<string, [expected: AutomaticUpdateRefusal, surroundings: DesktopSurroundings]> = {
  macFolderNeedsPassword: ["needs_permission", readOnly],
  macTranslocated: [
    "install_location",
    desktopSurroundings({ appBundlePath: "/private/var/folders/x/AppTranslocation/1/d/OpenBot.app" }),
  ],
  windowsForAllUsers: [
    "install_location",
    desktopSurroundings({
      platform: "win32",
      executablePath: join(DESKTOP, "Program Files/openbot/OpenBot.exe"),
      windowsProgramsPath: programs,
    }),
  ],
  linuxPackage: ["install_location", desktopSurroundings({ platform: "linux" })],
  smallDisk: ["low_disk", desktopSurroundings()],
};
const smallDisk = places.smallDisk?.[1];
assert.ok(smallDisk);
writeFileSync(smallDisk.databasePath, "");
truncateSync(smallDisk.databasePath, 8 * 1024 ** 4);
chmodSync(readOnlyFolder, 0o555);
try {
  for (const [label, [expected, surroundings]] of Object.entries(places)) {
    const app = desktopApp(surroundings);
    await until(`the refusal for ${label}`, () => app.updater.status.automaticRefusal !== undefined);
    assert.equal(app.updater.status.automaticRefusal, expected, label);
    assert.equal(app.updater.installs, 0, `The release installed for ${label}.`);
    refusedResults[label] = app.updater.status.automaticRefusal;
    await app.close();
  }
} finally {
  chmodSync(readOnlyFolder, 0o755);
  rmSync(smallDisk.databasePath);
}
const windowsUser = desktopApp(
  desktopSurroundings({
    platform: "win32",
    executablePath: join(programs, "openbot/OpenBot.exe"),
    windowsProgramsPath: programs,
  }),
);
await until("the install in the programs folder of the user", () => windowsUser.updater.installs === 1);
await windowsUser.close();
const appImage = desktopApp(
  desktopSurroundings({ platform: "linux", appImagePath: join(programs, "OpenBot.AppImage") }),
);
await until("the install of an AppImage in a writable folder", () => appImage.updater.installs === 1);
await appImage.close();

const failingPlace = desktopSurroundings();
const failing = desktopApp(failingPlace, { installError: new Error("The installer stopped.") });
await until("the failed install", () => hasLine(failing.log, "restart failed: The installer stopped."));
await new Promise((next) => setTimeout(next, 100));
assert.equal(failing.updater.installs, 1, "The app tried the failed release again.");
await failing.close();
assert.deepEqual(JSON.parse(readFileSync(failingPlace.recordPath, "utf8")), { refusedVersion: RELEASE, install: null });
const afterFailure = desktopApp(failingPlace);
await new Promise((next) => setTimeout(next, 100));
assert.equal(afterFailure.updater.installs, 0, "The next start tried the failed release again.");
await afterFailure.close();

const unrecorded = desktopApp(desktopSurroundings({ recordPath: join(DESKTOP, "missing/record.json") }));
await until("the stop without a record", () => hasLine(unrecorded.log, "record could not be saved"));
assert.equal(unrecorded.updater.installs, 0, "The release installed without a record of the attempt.");
await unrecorded.close();

const startStates: Record<string, AutomaticUpdateStart> = {};
for (const window of ["hidden", "minimized", "visible"] as const satisfies readonly StartWindowState[]) {
  const place = desktopSurroundings({ windowState: () => window });
  const app = desktopApp(place);
  await until(`the install with a ${window} window`, () => app.updater.installs === 1);
  await app.close();
  const start = { path: place.recordPath, currentVersion: RELEASE, now: Date.now() };
  const first = takeAutomaticUpdateStart(start);
  assert.deepEqual(first, { installed: true, window });
  assert.ok(!existsSync(place.recordPath), "The record stayed after the update.");
  assert.deepEqual(takeAutomaticUpdateStart(start), { installed: false, window: null });
  startStates[window] = first;
}
const oldVersionPlace = desktopSurroundings();
const interrupted = desktopApp(oldVersionPlace);
await until("the install that a crash interrupts", () => interrupted.updater.installs === 1);
await interrupted.close();
const oldStart = { path: oldVersionPlace.recordPath, currentVersion: "0.98.0", now: Date.now() + 60 * 60_000 };
assert.deepEqual(takeAutomaticUpdateStart(oldStart), { installed: false, window: null });
const afterCrash = desktopApp(oldVersionPlace);
await new Promise((next) => setTimeout(next, 100));
assert.equal(afterCrash.updater.installs, 0, "The old version tried the release again after a crash.");
await afterCrash.close();

const requiredChecks: boolean[] = [];
const requiredPlace = desktopSurroundings({
  idleSeconds: () => 0,
  findReleaseRefusal: ({ required }) =>
    Effect.sync(() => {
      requiredChecks.push(required);
      return null;
    }),
});
const requiredApp = desktopApp(requiredPlace, {
  preference: { ...DESKTOP_DEFAULT, autoInstall: false },
  spreadMs: SPREAD_MS,
});
requiredApp.requested.setRequired(true);
await until("the wait of the required update", () => hasLine(requiredApp.log, "waits for: computer-in-use."));
await morePolls(requiredApp, POLLS_PAST_MAXIMUM);
assert.equal(requiredApp.updater.installs, 0, "A required update installed while a person used the computer.");
requiredPlace.idleSeconds = () => 3_600;
await until("the required install", () => requiredApp.updater.installs === 1);
assert.deepEqual(requiredChecks, [true]);
await requiredApp.close();

const memberApp = desktopApp(desktopSurroundings({ idleSeconds: () => 0 }));
await until("the automatic wait before the request", () => memberApp.updater.status.scheduledRestart !== undefined);
await Effect.runPromise(memberApp.requested.start({ id: "member-1", name: "Owner" }, "when-idle"));
await until("the install that a member asked for", () => memberApp.updater.installs === 1);
assert.deepEqual(memberApp.updater.silentInstalls, [false]);
await memberApp.close();
rmSync(DESKTOP, { recursive: true, force: true });

let hostedReleaseRefusal: AutomaticUpdateRefusal | null = "not_offered";
let pausedHostedBusy = false;
const pausedHostedUpdater = new StagedReleaseUpdater();
const pausedHostedLog: string[] = [];
const pausedHostedAnnounced: HostRestartState[] = [];
const pausedHosted = new RequestedUpdate({
  updater: pausedHostedUpdater,
  describeReadiness: () =>
    checkRestartReadiness(
      readinessInput({
        agentTurn: pausedHostedBusy,
        browserView: false,
        remoteDesktop: false,
        browserControls: 0,
        providerIdleWait: false,
        providerOperation: false,
        clientInUse: false,
      }),
    ),
  preference: { autoDownload: true, allowRemoteUpdates: true, autoInstall: false, earlyAccess: false },
  savePreference: () =>
    Effect.succeed({ autoDownload: true, allowRemoteUpdates: true, autoInstall: false, earlyAccess: false }),
  log: (line) => {
    pausedHostedLog.push(line);
  },
  announce: (restartState) => pausedHostedAnnounced.push(restartState),
  pollMs: POLL_MS,
  graceMs: POLL_MS,
  automaticSpreadMs: 0,
  refusalRetryMs: POLL_MS * 2,
  alwaysAutomatic: true,
  checkAutomaticRelease: () => Effect.sync(() => hostedReleaseRefusal),
});
await until(
  "the paused hosted release refusal",
  () =>
    pausedHostedUpdater.status.automaticRefusal === "not_offered" &&
    pausedHostedUpdater.status.scheduledRestart?.waitingFor.includes("release-check") === true,
);
assert.equal(pausedHostedUpdater.installs, 0, "A hosted server installed a paused release.");
assert.equal(
  pausedHostedAnnounced.at(-1),
  "none",
  "A refused hosted automatic install kept the restart announcement open.",
);
pausedHostedBusy = true;
await until(
  "the refused hosted release to see busy work without announcing waiting",
  () => pausedHostedUpdater.status.scheduledRestart?.waitingFor.includes("agent-turn") === true,
);
assert.equal(
  pausedHostedAnnounced.at(-1),
  "none",
  "A refused hosted release re-announced a waiting restart while busy.",
);
pausedHostedBusy = false;
await Effect.runPromise(pausedHosted.start({ id: "member-1", name: "Alice" }, "now"));
await until(
  "the member install of a paused hosted release to fail without restarting",
  () => pausedHosted.snapshot().errorCode === "install_failed" && pausedHosted.snapshot().restart === null,
);
assert.equal(pausedHostedUpdater.installs, 0, "A member install restarted the server for a paused release.");
hostedReleaseRefusal = null;
await Effect.runPromise(pausedHosted.start({ id: "member-1", name: "Alice" }, "now"));
await until("the hosted install after unpause", () => pausedHostedUpdater.installs === 1);
await Effect.runPromise(pausedHosted.dispose());

const report = {
  ok: true,
  desktop: {
    preferences: Object.fromEntries(
      Object.entries(preferenceCases).map(([label, [, , expected]]) => [label, expected]),
    ),
    blockers: blockerResults,
    frequentRoutine: { limitMs: ROUTINE_WAIT_MS, installedAfterMs: routineWaitMs },
    routineAfterRefusedRelease: { limitMs: ROUTINE_WAIT_MS, installedAfterMs: laterRoutineWaitMs },
    refusals: refusedResults,
    startStates,
    failedInstall: { installs: failing.updater.installs, installsAfterRestart: afterFailure.updater.installs },
    interruptedInstall: { installsAfterRestart: afterCrash.updater.installs },
    cancelled: { log: cancelled.log, installsOfNextRelease: afterCancel.updater.installs },
    switchOff: { log: inputDuringStage.log },
  },
  checkedAt: new Date().toISOString(),
  maximumWaitMs: MAXIMUM_WAIT_MS,
  pollMs: POLL_MS,
  hosted: {
    installs: hosted.updater.installs,
    announced: hosted.announced,
    log: hosted.log,
    pausedRefusal: { installs: pausedHostedUpdater.installs, log: pausedHostedLog },
  },
  providerOperation: { installs: provider.updater.installs, log: provider.log },
  turnDuringStage: {
    stages: turnDuringStage.updater.stages,
    installs: turnDuringStage.updater.installs,
    log: turnDuringStage.log,
  },
  backgroundWork: {
    installs: background.updater.installs,
    log: background.log,
    pastMaximum: { installs: endlessBackground.updater.installs, log: endlessBackground.log },
    idleRestart: { relaunches, routinesHeldAtRelaunch },
  },
  withoutMaximum: { installs: unlimited.updater.installs, log: unlimited.log },
  spread: { spreadMs: SPREAD_MS, installs: spread.updater.installs, log: spread.log },
};
writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
logger.info(`Passed. Report: ${resolve(OUT, "report.json")}`);
