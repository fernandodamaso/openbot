import { setSystemTime } from "bun:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  IPC_ENDPOINTS,
  LOCAL_SERVER_ID,
  LONGEST_SERVER_MUTE_MS,
  type NotificationDefaults,
  type NotificationRules,
  type ServerSummary,
} from "@openbot/contracts/ipc";
import { createFormat, translateFor } from "@openbot/i18n";
import {
  newestNotificationDefaultsOf,
  ownServerPause,
  serverHasNotificationDefaults,
} from "@openbot/team-client/notification-rules";
import { Effect } from "effect";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import { changeServerNotifications } from "../src/renderer/src/features/servers/server-notification-change";
import { type E2eStep, makeStep } from "./e2e-report";
import { stubElectron } from "./electron-stub";
import { idleAgentBrowser, idleTeamBrowser } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/server-mute-e2e");
const APP_VERSION = "0.0.0-e2e";
const TRUSTED_SENDER = { senderFrame: { url: "openbot-app://app/index.html" } };
const UNTRUSTED_SENDER = { senderFrame: { url: "https://example.com/" } };
const STEP_DEADLINE_MS = 30_000;
const FIFTEEN_MINUTES = 15 * 60_000;

delete process.env.ELECTRON_RENDERER_URL;

const shown: { title: string; body: string }[] = [];
const shownWaiters: (() => void)[] = [];
const ipcListeners = new Map<string, (event: unknown, payload: unknown) => unknown>();

class RecordingNotification {
  readonly #options: { title: string; body: string };
  constructor(options: { title: string; body: string }) {
    this.#options = options;
  }
  static isSupported() {
    return true;
  }
  on() {
    return this;
  }
  show() {
    shown.push(this.#options);
    for (const resolve of shownWaiters.splice(0)) resolve();
  }
}
stubElectron("server-mute-electron-boundary", APP_VERSION, {
  BrowserWindow: class UnfocusedWindow {
    static getAllWindows() {
      return [];
    }
    readonly webContents = {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      getURL: () => "app://openbot/index.html",
      mainFrame: { isDestroyed: () => false, detached: false },
      send: () => undefined,
    };
    isDestroyed() {
      return false;
    }
    isFocused() {
      return false;
    }
  },
  Notification: RecordingNotification,
  ipcMain: {
    handle: (channel: string, listener: (event: unknown, payload: unknown) => unknown) =>
      ipcListeners.set(channel, listener),
    removeHandler: () => undefined,
    on: () => undefined,
  },
});
const { RemoteServerManager } = await import("../src/main/remote-server-manager");
const { RemoteDesktopManager } = await import("../src/main/remote-desktop-manager");
const { HostService } = await import("../src/main/host-service");
const { TeamStore } = await import("../src/main/team-store");
const { teamIpcHandlers } = await import("../src/main/ipc/team-handlers");
const { createRendererForwarders } = await import("../src/main/renderer-forwarders");
const { BrowserWindow } = await import("electron");
const mainWindow = new BrowserWindow();

const report: { passed: boolean; unverified: string[]; steps: E2eStep[] } = {
  passed: false,
  unverified: [
    "The manager's own timer that reports the end of a timed mute as a change. It runs on real time, and the shortest mute is 15 minutes.",
  ],
  steps: [],
};

const step = makeStep(report.steps, { deadlineMs: STEP_DEADLINE_MS });

const root = await mkdtemp(join(tmpdir(), "openbot-server-mute-"));
const userData = join(root, "user-data");
const serversPath = join(userData, "remote-servers.json");
const unused = () => Effect.die(new Error("Not used by this check."));
const cipher = {
  encrypt: (value: string) => Buffer.from(value, "utf8"),
  decrypt: (value: Buffer) => value.toString("utf8"),
};
const centralAccount = { createTeamAuthTicket: unused, getEmail: () => "e2e@example.invalid" };

const database = new OpenBotDatabase(userData);
const agentStore = new AgentStore(userData, join(root, "home"), database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
let manager = new RemoteServerManager(serversPath, cipher, centralAccount, { appVersion: APP_VERSION });
let agents: AgentService | undefined;
let restarted = () => {};

function isServerSummary(value: unknown): value is ServerSummary {
  if (typeof value !== "object" || value === null) return false;
  return (
    "id" in value &&
    typeof value.id === "string" &&
    "notificationsMuted" in value &&
    typeof value.notificationsMuted === "boolean" &&
    "notificationsMutedUntil" in value &&
    (value.notificationsMutedUntil === null || typeof value.notificationsMutedUntil === "number")
  );
}

function localServer(servers: ServerSummary[]): ServerSummary {
  const server = servers.find((candidate) => candidate.id === LOCAL_SERVER_ID);
  assert.ok(server, "The server list has no local server.");
  return server;
}

function nextChange(): Promise<ServerSummary[]> {
  return new Promise((resolve) => manager.once("changed", resolve));
}

function nextNotification(): Promise<void> {
  return new Promise((resolve) => shownWaiters.push(resolve));
}

async function restartManager(): Promise<void> {
  await runCauseEffect(manager.stop());
  manager = new RemoteServerManager(serversPath, cipher, centralAccount, { appVersion: APP_VERSION });
  await runCauseEffect(manager.initialize());
  restarted();
}

try {
  const setup = await step("Start the manager, an agent and the forwarder", async () => {
    await runCauseEffect(sidebar.initialize());
    await runCauseEffect(agentStore.initialize());
    await runCauseEffect(mailbox.initialize());
    await runCauseEffect(team.initialize());
    const agent = await runCauseEffect(
      agentStore.createAgent({
        name: "Mute fixture",
        description: "Synthetic agent for the mute check",
        avatarSeed: "server-mute",
        avatarHue: null,
      }),
    );
    agents = new AgentService({ store: agentStore, mailbox, browser: idleAgentBrowser, sidebarLayout: sidebar });
    await runCauseEffect(manager.initialize());
    return { agentId: agent.id, agentName: agent.name, local: localServer(manager.list()).notificationsMuted };
  });
  assert.equal(setup.local, false, "A new profile starts muted.");
  const serviceForHost = agents;
  assert.ok(serviceForHost);
  const host = new HostService({
    appVersion: APP_VERSION,
    store: team,
    agents: serviceForHost,
    agentsReady: () => Effect.void,
    skills: { listInstalledForChatTags: () => Effect.succeed([]) },
    sidebarLayout: sidebar,
    mailbox,
    browser: idleTeamBrowser,
    getSignedInUser: () => ({ id: "e2e-user", email: "e2e@example.invalid", name: null, avatarUrl: null }),
    redeemCentralTicket: () => Effect.succeed(null),
    sendTeamInviteEmail: unused,
  });
  const channel = IPC_ENDPOINTS.servers.setMuted.channel;
  const bindHandler = () => {
    teamIpcHandlers({
      host,
      localServers: null,
      ownerTransfers: { pendingOwnerTransfer: unused, startOwnerTransfer: unused, cancelOwnerTransfer: unused },
      remoteDesktop: new RemoteDesktopManager(manager),
      remoteServers: manager,
      takePendingInvite: () => null,
    }).servers.setMuted(channel);
  };
  bindHandler();
  restarted = bindHandler;
  const invoke = async (payload: unknown, sender: unknown = TRUSTED_SENDER): Promise<ServerSummary[]> => {
    const listener = ipcListeners.get(channel);
    assert.ok(listener, `No IPC handler is registered for ${channel}.`);
    const result = await listener(sender, payload);
    assert.ok(Array.isArray(result) && result.every(isServerSummary), "The handler did not return the server list.");
    return result;
  };

  let turn = 0;
  const finishTurn = () => {
    turn += 1;
    createRendererForwarders({
      getMainWindow: () => mainWindow,
      getSecondaryWindows: () => [],
      chatWindowTarget: () => null,
      getAgentService: () => agents ?? null,
      getHostService: () => null,
      getHostAnalytics: () => null,
      getRemoteServerManager: () => manager,
      showMainWindow: () => undefined,
      getTranslate: () => translateFor("en"),
      getFormat: () => createFormat("en"),
      desktopNotificationsEnabled: () => true,
      notificationPreviewEnabled: () => false,
      agentPicture: () => null,
      ownAgentNotificationLevels: () => new Map(),
      ownNotificationRules: () => null,
    }).forwardAgentEvent(LOCAL_SERVER_ID, {
      type: "turn-completed",
      agentId: setup.agentId,
      threadId: `thread-${turn}`,
      turnId: `turn-${turn}`,
      status: "completed",
    });
  };

  await step("A notification shows while the server is not muted", async () => {
    const notified = nextNotification();
    finishTurn();
    await notified;
    assert.equal(shown.length, 1);
    assert.equal(shown[0]?.title, setup.agentName);
    return { shown: shown.length, title: shown[0]?.title };
  });

  await step("The IPC handler refuses a request that is not valid", async () => {
    const refusals: Record<string, string> = {};
    const attempts: [string, unknown, unknown][] = [
      ["untrusted sender", { serverId: LOCAL_SERVER_ID, muted: true }, UNTRUSTED_SENDER],
      ["a duration that is too short", { serverId: LOCAL_SERVER_ID, muted: true, durationMs: 5_000 }, TRUSTED_SENDER],
      [
        "a duration that is too long",
        { serverId: LOCAL_SERVER_ID, muted: true, durationMs: LONGEST_SERVER_MUTE_MS + 1 },
        TRUSTED_SENDER,
      ],
      [
        "duration on an unmute",
        { serverId: LOCAL_SERVER_ID, muted: false, durationMs: FIFTEEN_MINUTES },
        TRUSTED_SENDER,
      ],
      ["muted is not a boolean", { serverId: LOCAL_SERVER_ID, muted: "yes" }, TRUSTED_SENDER],
    ];
    for (const [label, payload, sender] of attempts) {
      const error = await invoke(payload, sender).then(
        () => null,
        (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
      );
      assert.ok(error, `The handler accepted a request with ${label}.`);
      refusals[label] = error;
    }
    assert.equal(localServer(manager.list()).notificationsMuted, false, "A refused request changed the mute.");
    return refusals;
  });

  await step("Mute until unmuted: no notification, and the mute survives a restart", async () => {
    const changed = nextChange();
    const returned = localServer(await invoke({ serverId: LOCAL_SERVER_ID, muted: true }));
    const emitted = localServer(await changed);
    for (const server of [returned, emitted]) {
      assert.equal(server.notificationsMuted, true);
      assert.equal(server.notificationsMutedUntil, null);
    }
    finishTurn();
    await restartManager();
    const restarted = localServer(manager.list());
    assert.equal(restarted.notificationsMuted, true, "The mute did not survive a restart.");
    finishTurn();
    assert.equal(shown.length, 1, "A muted server showed a notification.");
    return { returned: returned.notificationsMuted, emitted: emitted.notificationsMuted, afterRestart: true };
  });

  await step("Unmute: the next finished turn shows a notification", async () => {
    const changed = nextChange();
    const returned = localServer(await invoke({ serverId: LOCAL_SERVER_ID, muted: false }));
    assert.equal(returned.notificationsMuted, false);
    assert.equal(localServer(await changed).notificationsMuted, false);
    const notified = nextNotification();
    finishTurn();
    await notified;
    assert.equal(shown.length, 2);
    return { shown: shown.length };
  });

  const mutedUntil = await step("Timed mute: it records its end, and it survives a restart", async () => {
    const before = Date.now();
    const returned = localServer(await invoke({ serverId: LOCAL_SERVER_ID, muted: true, durationMs: FIFTEEN_MINUTES }));
    const after = Date.now();
    const until = returned.notificationsMutedUntil;
    assert.equal(returned.notificationsMuted, true);
    assert.ok(until !== null && until >= before + FIFTEEN_MINUTES && until <= after + FIFTEEN_MINUTES);
    finishTurn();
    await restartManager();
    const restarted = localServer(manager.list());
    assert.equal(restarted.notificationsMuted, true);
    assert.equal(restarted.notificationsMutedUntil, until, "The restart changed the end of the mute.");
    finishTurn();
    assert.equal(shown.length, 2, "A server with a timed mute showed a notification.");
    return until;
  });

  await step("Timed mute ends: notifications show again, also after a restart", async () => {
    setSystemTime(new Date(mutedUntil + 1_000));
    const ended = localServer(manager.list());
    assert.equal(ended.notificationsMuted, false);
    assert.equal(ended.notificationsMutedUntil, null);
    const notified = nextNotification();
    finishTurn();
    await notified;
    await restartManager();
    assert.equal(localServer(manager.list()).notificationsMuted, false);
    assert.equal(shown.length, 3);
    return { shown: shown.length };
  });

  await step("A server that gets its update later receives the pause and Never that it dropped", async () => {
    const chosen = {
      kinds: ["input" as const],
      phoneOnlyWhenAway: true,
      awayAfterSeconds: 30,
      updatedAt: 300,
      pausedUntil: 900,
      phoneOff: true,
    };
    const { pausedUntil: _pausedUntil, phoneOff: _phoneOff, ...dropped } = chosen;
    const source = (defaults: NotificationDefaults) => ({ defaults, keepsOnlyMyAgents: false, keepsPause: true });
    const keeps = { onlyMyAgents: false, pause: true };
    for (const order of [
      [chosen, dropped],
      [dropped, chosen],
    ]) {
      const newest = newestNotificationDefaultsOf(order.map(source));
      assert.deepEqual(newest, chosen, "The updated server hid the choice of the user.");
      assert.equal(serverHasNotificationDefaults(dropped, chosen, keeps), false, "The choice is not sent again.");
      assert.equal(serverHasNotificationDefaults(chosen, chosen, keeps), true, "The choice is sent without end.");
    }
    const resumed = { ...dropped, updatedAt: 301 };
    assert.deepEqual(newestNotificationDefaultsOf([chosen, resumed].map(source)), resumed, "A resume did not win.");
    return { chosen, dropped };
  });

  await step("A server offers Resume for its own pause only, also without notification rules", async () => {
    const everythingPausedUntil = Date.now() + FIFTEEN_MINUTES;
    const paused = (until: number | null) => ({ notificationsMuted: true, notificationsMutedUntil: until });
    assert.equal(ownServerPause({ ...paused(everythingPausedUntil), everythingPausedUntil }), null);
    assert.deepEqual(ownServerPause({ ...paused(null), everythingPausedUntil }), { until: null });
    assert.deepEqual(ownServerPause(paused(everythingPausedUntil)), { until: everythingPausedUntil });
    assert.equal(ownServerPause({ notificationsMuted: false, notificationsMutedUntil: null }), null);
    return { everythingPausedUntil };
  });

  await step("A pause ends an older mute with no end, and an offline server gets the mute of this device", async () => {
    const rules: NotificationRules = {
      defaults: { kinds: ["input"], phoneOnlyWhenAway: true, awayAfterSeconds: 30, updatedAt: 1 },
      exceptions: [],
      saved: true,
      pauses: true,
    };
    const change = { type: "pause" as const, until: Date.now() + FIFTEEN_MINUTES };
    const writes: string[] = [];
    const changeWith = (known: NotificationRules | null) =>
      changeServerNotifications({ notificationsMuted: true }, change, {
        readRules: async () => known,
        setException: async ({ mute }) => writes.push(`exception until ${mute?.until === change.until}`),
        removeException: async () => writes.push("remove"),
        setLevel: async (level) => writes.push(`level ${level}`),
        setMuted: async (muted) => writes.push(`muted ${muted}`),
      });
    await changeWith(rules);
    assert.deepEqual(writes.splice(0), ["exception until true", "muted false"]);
    await changeWith(null);
    assert.deepEqual(writes, ["muted true"]);
    return { offline: writes };
  });

  await step("A permanent mute does not end with time", async () => {
    await invoke({ serverId: LOCAL_SERVER_ID, muted: true });
    setSystemTime(new Date(mutedUntil + 365 * 24 * 60 * 60_000));
    await restartManager();
    const server = localServer(manager.list());
    assert.equal(server.notificationsMuted, true);
    finishTurn();
    assert.equal(shown.length, 3);
    const changed = nextChange();
    await invoke({ serverId: LOCAL_SERVER_ID, muted: false });
    assert.equal(localServer(await changed).notificationsMuted, false);
    return { mutedAfterAYear: server.notificationsMuted };
  });

  report.passed = true;
} finally {
  setSystemTime();
  await runCauseEffect(manager.stop()).catch(() => undefined);
  if (agents) await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
}
