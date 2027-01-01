import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type AgentEvent,
  type AgentPictureRequest,
  type AgentRuntimeSnapshot,
  IPC_ENDPOINTS,
  LOCAL_SERVER_ID,
  NOTIFICATION_KINDS,
  type NotificationKind,
  type NotificationRules,
  type RoutineFailureKind,
  type ServerNotificationLevel,
  type ServerSummary,
} from "@openbot/contracts/ipc";
import { PUSH_NOTIFICATION_THREADS_CAPABILITY } from "@openbot/contracts/team-protocol/push-notification-threads-v1";
import { createFormat, translateFor } from "@openbot/i18n";
import { notificationsShareChat } from "@openbot/team-client/agent-notifications";
import {
  defaultNotificationDefaults,
  notificationException,
  putNotificationException,
} from "@openbot/team-client/notification-rules";
import {
  REQUEST_REMINDER_CHECK_MS,
  REQUEST_REMINDER_STEPS_MS,
  REQUEST_REMINDER_WAKE_WAIT_MS,
  type RequestReminder,
} from "@openbot/team-client/request-reminders";
import { routinePausedAlert } from "@openbot/team-client/routine-failure-text";
import { TEAMMATE_ANSWER_WAIT_MS } from "@openbot/team-client/teammate-question-hold";
import { Effect } from "effect";
import type { NativeImage } from "electron";
import { AttentionRegistry } from "../src/backend/agent/attention-registry";
import { ProviderSignInWaits } from "../src/backend/agent/provider-sign-in-waits";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import type { RequestId } from "../src/backend/protocol";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import type { AgentPictureLookup } from "../src/main/agent-notification-pictures";
import type { NotificationRelayRequest } from "../src/main/push-notifications";
import { createRequestReminderStore, startRequestReminders } from "../src/main/request-reminder-service";
import { decodeAgentPictureRequest } from "../src/preload/app-decoding";
import { createWebRequestReminders } from "../src/renderer/src/features/web-client/web-request-reminders";
import { type E2eStep, makeStep } from "./e2e-report";
import { stubElectron } from "./electron-stub";
import { idleAgentBrowser, unusedInCheck } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/desktop-notifications-e2e");
const APP_VERSION = "0.0.0-e2e";
const STEP_DEADLINE_MS = 30_000;
const OWNER_ID = "owner";
const english = translateFor("en");

interface RecordedNotification {
  title: string;
  body: string;
  icon?: NativeImage;
  closed: boolean;
  click: () => void;
  timeOut: () => void;
}

const shown: RecordedNotification[] = [];
const opened: unknown[] = [];
const remindersOpened: unknown[] = [];
const foregroundNotices: unknown[] = [];
const pictureRequests: AgentPictureRequest[] = [];
const testPicture = { isEmpty: () => false };
let focused = false;
let onShown: (() => void) | undefined;

class RecordingNotification {
  readonly #record: RecordedNotification;
  readonly #listeners = new Map<string, ((details: { reason?: string }) => void)[]>();
  constructor(options: { title: string; body: string; icon?: NativeImage }) {
    this.#record = {
      ...options,
      closed: false,
      click: () => this.#emit("click", {}),
      timeOut: () => this.#emit("close", { reason: "timedOut" }),
    };
  }
  #emit(event: string, details: { reason?: string }) {
    for (const listener of this.#listeners.get(event) ?? []) listener(details);
  }
  static isSupported() {
    return true;
  }
  on(event: string, listener: (details: { reason?: string }) => void) {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener]);
    return this;
  }
  show() {
    shown.push(this.#record);
    onShown?.();
  }
  close() {
    this.#record.closed = true;
    this.#emit("close", {});
  }
}

stubElectron("desktop-notifications-electron-boundary", APP_VERSION, {
  BrowserWindow: class TestWindow {
    static getAllWindows() {
      return [];
    }
    readonly webContents = {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      getURL: () => "app://openbot/index.html",
      mainFrame: { isDestroyed: () => false, detached: false },
      send: (channel: string, payload: unknown) => {
        if (channel === IPC_ENDPOINTS.notifications.opened.channel) opened.push(payload);
        if (channel === IPC_ENDPOINTS.notifications.followUpsOpened.channel) remindersOpened.push(payload);
        if (channel === IPC_ENDPOINTS.notifications.followUpsNotice.channel) foregroundNotices.push(payload);
        if (channel === IPC_ENDPOINTS.notifications.agentPictureRequested.channel)
          pictureRequests.push(decodeAgentPictureRequest(payload));
      },
    };
    isDestroyed() {
      return false;
    }
    isFocused() {
      return focused;
    }
  },
  Notification: RecordingNotification,
  nativeImage: { createFromBuffer: () => testPicture },
});
const { RemoteServerManager } = await import("../src/main/remote-server-manager");
const { AgentNotificationPictures } = await import("../src/main/agent-notification-pictures");
const { createRendererForwarders } = await import("../src/main/renderer-forwarders");
const { desktopRulesAgentEventLevel, desktopShowsAgentEvent } = await import("../src/main/desktop-notifications");
const { PushNotificationService } = await import("../src/main/push-notifications");
const { notificationRulesQuietAgents } = await import("../src/main/notification-rule-filters");
const { BrowserWindow, nativeImage } = await import("electron");
const mainWindow = new BrowserWindow();

const report: { passed: boolean; unverified: string[]; steps: E2eStep[] } = {
  passed: false,
  unverified: [
    "An answer that arrives while a remote server's agent list is read. For the local server the notification shows before the forwarder returns, so no answer can come between.",
    "The `hostComputerInUse` closure in `application-services.ts`. The phone steps use the same expression with an unfocused window and recent input.",
  ],
  steps: [],
};

const step = makeStep(report.steps, { deadlineMs: STEP_DEADLINE_MS });

const root = await mkdtemp(join(tmpdir(), "openbot-desktop-notifications-"));
const userData = join(root, "user-data");
const cipher = {
  encrypt: (value: string) => Buffer.from(value, "utf8"),
  decrypt: (value: Buffer) => value.toString("utf8"),
};
const centralAccount = { createTeamAuthTicket: unusedInCheck, getEmail: () => "e2e@example.invalid" };

const database = new OpenBotDatabase(userData);
const agentStore = new AgentStore(userData, join(root, "home"), database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const manager = new RemoteServerManager(join(userData, "remote-servers.json"), cipher, centralAccount, {
  appVersion: APP_VERSION,
});
let agents: AgentService | undefined;
const hostEvents = new EventEmitter<{ event: [AgentEvent] }>();
const sent: NotificationRelayRequest[] = [];
const ownLevels = new Map<string, ServerNotificationLevel>();
let ownServerLevel: ServerNotificationLevel | null = null;
let ownRules: NotificationRules | null = null;
let lastUseElsewhere: number | null = null;
const sentWaiters: (() => void)[] = [];
const phone = new PushNotificationService({
  agents: {
    on: (_name, listener) => hostEvents.on("event", listener),
    off: (_name, listener) => hostEvents.off("event", listener),
    listAgents: () => agents?.listAgents() ?? [],
    readConversationPageFor: unusedInCheck,
    readTask: () => {
      throw new Error("Previews are off in this check.");
    },
    getRuntimeSnapshot: () => {
      throw new Error("Not used by this check.");
    },
    listTaskReads: () => [],
    listConversationReads: () => {
      throw new Error("Not used by this check.");
    },
  },
  store: { list: () => [], replace: () => Effect.void },
  send: (request) =>
    Effect.sync(() => {
      sent.push(request);
      for (const resolve of sentWaiters.splice(0)) resolve();
      return "sent" as const;
    }),
  hiddenAgentIds: () => new Set(),
  memberActive: () => true,
  lastUseElsewhere: () => lastUseElsewhere,
  atHostComputer: (memberId, event) =>
    memberId === OWNER_ID &&
    event !== null &&
    (ownRules
      ? desktopRulesAgentEventLevel(event, localServer(), true, ownRules, { now: Date.now() }) !== null
      : desktopShowsAgentEvent(event, localServer(), true, ownLevels)),
  memberRules: (memberId) => (memberId === OWNER_ID ? ownRules : null),
  memberLevels: (memberId) =>
    memberId === OWNER_ID ? { server: ownServerLevel, agents: ownLevels } : { server: null, agents: new Map() },
  liveActivityShows: () => false,
  randomBytes: (size) => crypto.getRandomValues(new Uint8Array(size)),
});

function localServer(): ServerSummary {
  const server = manager.list().find((candidate) => candidate.id === LOCAL_SERVER_ID);
  assert.ok(server, "The server list has no local server.");
  return server;
}

async function setLevel(level: ServerNotificationLevel, muted = false): Promise<void> {
  await runCauseEffect(manager.setNotificationLevel(LOCAL_SERVER_ID, level));
  await runCauseEffect(manager.setMuted(LOCAL_SERVER_ID, muted));
  assert.equal(localServer().notificationLevel, level);
  assert.equal(localServer().notificationsMuted, muted);
}

function shownSince(from: number): string[] {
  return shown.slice(from).map((notification) => notification.body);
}

try {
  const agentId = await step("Start the manager, an agent, the forwarder and the phone service", async () => {
    await runCauseEffect(sidebar.initialize());
    await runCauseEffect(agentStore.initialize());
    await runCauseEffect(mailbox.initialize());
    const agent = await runCauseEffect(
      agentStore.createAgent({
        name: "Notification fixture",
        description: "Synthetic agent for the notification check",
        avatarSeed: "desktop-notifications",
        avatarHue: null,
      }),
    );
    agents = new AgentService({ store: agentStore, mailbox, browser: idleAgentBrowser, sidebarLayout: sidebar });
    await runCauseEffect(manager.initialize());
    phone.start();
    phone.register(
      "phone-session",
      { memberId: OWNER_ID, protocol: 9, capabilities: new Set([PUSH_NOTIFICATION_THREADS_CAPABILITY]) },
      {
        platform: "android",
        value: {
          serverId: "phone-server-id",
          token: "e2e-token-".padEnd(40, "x"),
          secret: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url"),
          locale: "en",
          away: true,
          level: "all",
          mutedUntil: null,
          preview: false,
          sound: "default",
        },
      },
    );
    return agent.id;
  });
  let showsPreview = false;
  let agentPicture: AgentPictureLookup = () => null;
  const picture = nativeImage.createFromBuffer(Buffer.alloc(0));
  const forwarders = createRendererForwarders({
    getMainWindow: () => mainWindow,
    getSecondaryWindows: () => [],
    chatWindowTarget: () => null,
    getAgentService: () => agents ?? null,
    getHostService: () => null,
    getHostAnalytics: () => null,
    getRemoteServerManager: () => manager,
    showMainWindow: () => undefined,
    getTranslate: () => english,
    getFormat: () => createFormat("en"),
    desktopNotificationsEnabled: () => true,
    notificationPreviewEnabled: () => showsPreview,
    agentPicture: (serverId, agent) => agentPicture(serverId, agent),
    ownAgentNotificationLevels: () => ownLevels,
    ownNotificationRules: () => ownRules,
  });
  const desktop = (event: AgentEvent) => forwarders.forwardAgentEvent(LOCAL_SERVER_ID, event);
  const ids = { threadId: "thread-1", turnId: "turn-1" };
  const browserStep = (requestId: number): AgentEvent => ({
    type: "browser-takeover-requested",
    request: { requestId, agentId, ...ids, tabId: "tab-1" },
  });
  const prompt = (requestId: number): AgentEvent => ({
    type: "prompt",
    requestId,
    agentId,
    ...ids,
    questions: [{ id: "q", header: "Question", question: "Which one?", options: null, isSecret: false }],
  });
  const startFailure: AgentEvent = { type: "error", agentId, code: "delivery_start_failed", message: "Refused." };
  const finished: AgentEvent = { type: "turn-completed", agentId, ...ids, status: "completed" };
  const routineThreadId = "routine-thread-1";
  const routineFinished: AgentEvent = {
    type: "thread-turn-completed",
    taskId: "routine-task-1",
    routine: true,
    turn: { type: "turn-completed", agentId, threadId: routineThreadId, turnId: "routine-turn-1", status: "completed" },
  };

  const sideThreadFinished: AgentEvent = {
    type: "thread-turn-completed",
    taskId: "side-task-1",
    routine: false,
    turn: { type: "turn-completed", agentId, threadId: "side-thread-1", turnId: "side-turn-1", status: "completed" },
  };

  await step("A browser step notifies, and its end withdraws the notification", async () => {
    await setLevel("all");
    const from = shown.length;
    desktop(browserStep(1));
    assert.deepEqual(shownSince(from), [english("notification.needsBrowserStep")]);
    const notification = shown[from];
    assert.equal(notification?.closed, false);
    desktop({ type: "browser-takeover-resolved", requestId: 1, agentId });
    assert.equal(notification?.closed, true, "The finished browser step left its notification.");
    return { body: notification?.body };
  });

  await step("A check-in opens the main chat. Its private fallback opens Proactivity once", async () => {
    await setLevel("all");
    const from = shown.length;
    const opens = opened.length;
    desktop({ ...finished, origin: "user" });
    shown[from]?.click();
    assert.deepEqual(opened.slice(opens), [{ serverId: LOCAL_SERVER_ID, agentId, threadId: ids.threadId }]);
    desktop({ ...finished, status: "failed", quiet: true });
    const alert = new Promise<void>((resolve) => {
      onShown = resolve;
    });
    desktop({ type: "follow-ups-changed", ready: true, alert: true });
    await alert;
    onShown = undefined;
    assert.deepEqual(shownSince(from), [english("notification.finished"), english("followUps.alert")]);
    shown[from + 1]?.click();
    assert.deepEqual(remindersOpened, [{ serverId: LOCAL_SERVER_ID }]);
    return { chat: opened.slice(opens), reminders: remindersOpened };
  });

  await step(
    "A message that the agent wrote on its own shows its short text, or no text without previews",
    async () => {
      await setLevel("all");
      const from = shown.length;
      const summary = "I wrote an opening message for Atlas.";
      const notify = async () => {
        const notice = new Promise<void>((resolve) => {
          onShown = resolve;
        });
        forwarders.notifyAgentMessage(LOCAL_SERVER_ID, finished, summary);
        await notice;
        onShown = undefined;
      };
      await notify();
      showsPreview = true;
      try {
        await notify();
      } finally {
        showsPreview = false;
      }
      assert.deepEqual(shownSince(from), [english("notification.finished"), summary]);
      return { bodies: shownSince(from) };
    },
  );

  await step("A private follow-up in the active app shows one notice with only the server ID", async () => {
    const from = shown.length;
    focused = true;
    try {
      const offer = { type: "follow-ups-changed", ready: false, alert: true } as const;
      await setLevel("all", true);
      desktop(offer);
      await Promise.resolve();
      await setLevel("nothing");
      desktop(offer);
      await Promise.resolve();
      await setLevel("all");
      desktop({ ...offer, alert: false });
      await Promise.resolve();
      assert.deepEqual(foregroundNotices, []);
      desktop(offer);
      await Promise.resolve();
      assert.deepEqual(foregroundNotices, [{ serverId: LOCAL_SERVER_ID }]);
      assert.deepEqual(shownSince(from), []);
      assert.equal(remindersOpened.length, 1);
      return { notices: foregroundNotices, system: shownSince(from).length };
    } finally {
      focused = false;
    }
  });

  await step("A run in a routine thread notifies at the level All only, and a click opens its thread", async () => {
    await setLevel("all");
    const from = shown.length;
    desktop(routineFinished);
    assert.deepEqual(shownSince(from), [english("notification.finished")]);
    const opens = opened.length;
    shown[from]?.click();
    assert.deepEqual(opened.slice(opens), [{ serverId: LOCAL_SERVER_ID, agentId, threadId: routineThreadId }]);
    await setLevel("needs-me");
    desktop(routineFinished);
    assert.equal(shown.length, from + 1, "The level Only when it needs me showed a routine run.");
    await setLevel("all");
    return { shown: shownSince(from), opened: opened.slice(opens) };
  });

  await step("A turn of a side thread that is not a routine thread shows no desktop notification", async () => {
    await setLevel("all");
    const from = shown.length;
    desktop(sideThreadFinished);
    desktop(routineFinished);
    assert.deepEqual(shownSince(from), [english("notification.finished")]);
    return { shown: shownSince(from) };
  });

  await step("A message that did not start notifies at the level All only", async () => {
    const from = shown.length;
    desktop(startFailure);
    assert.deepEqual(shownSince(from), [english("notification.failed")]);
    await setLevel("needs-me");
    desktop(startFailure);
    assert.equal(shown.length, from + 1, "The level Only when it needs me showed a start failure.");
    return { shown: shownSince(from) };
  });

  await step("Only when it needs me: requests notify, a finished turn does not", async () => {
    const from = shown.length;
    desktop(finished);
    desktop(prompt(2));
    desktop(browserStep(3));
    assert.deepEqual(shownSince(from), [english("notification.needsInput"), english("notification.needsBrowserStep")]);
    return { shown: shownSince(from) };
  });

  await step("An answer on another device withdraws the question", async () => {
    const question = shown.find((notification) => notification.body === english("notification.needsInput"));
    assert.ok(question);
    desktop({ type: "agent-input-resolved", kind: "approval", requestId: 2, agentId });
    assert.equal(question.closed, false, "An approval answer withdrew a question with the same id.");
    desktop({ type: "agent-input-resolved", kind: "prompt", requestId: 2, agentId });
    assert.equal(question.closed, true, "The answered question left its notification.");
    return { closed: question.closed };
  });

  await step("A request id that comes again replaces the notification before it", async () => {
    const from = shown.length;
    desktop(prompt(4));
    desktop(prompt(4));
    assert.equal(shown.length, from + 2);
    assert.equal(shown[from]?.closed, true, "The earlier notification of the same request stayed.");
    assert.equal(shown[from + 1]?.closed, false);
    return { replaced: shown[from]?.closed };
  });

  await step(
    "A question whose banner timed out into the notification center still leaves when it is answered",
    async () => {
      const from = shown.length;
      desktop(prompt(5));
      const question = shown[from];
      assert.ok(question);
      assert.equal(question.body, english("notification.needsInput"));
      question.timeOut();
      assert.equal(question.closed, false);
      desktop({ type: "agent-input-resolved", kind: "prompt", requestId: 5, agentId });
      assert.equal(question.closed, true, "The answered question stayed in the notification center.");
      return { closed: question.closed };
    },
  );

  await step("Muted or Nothing: no desktop notification", async () => {
    const from = shown.length;
    await setLevel("all", true);
    desktop(browserStep(5));
    desktop(finished);
    await setLevel("nothing");
    desktop(browserStep(6));
    desktop(startFailure);
    assert.deepEqual(shownSince(from), []);
    return { shown: shownSince(from).length };
  });

  const phoneSends = async (event: AgentEvent): Promise<void> => {
    const delivered = new Promise<void>((resolve) => sentWaiters.push(resolve));
    hostEvents.emit("event", event);
    await delivered;
  };
  const phoneCount = async (events: AgentEvent[]): Promise<number> => {
    const from = sent.length;
    for (const event of events) hostEvents.emit("event", event);
    await setLevel("all", true);
    await phoneSends(browserStep(99));
    return sent.length - from - 1;
  };

  await step("The phone stays quiet for the events that the desktop shows", async () => {
    await setLevel("all");
    assert.equal(await phoneCount([browserStep(7), finished, routineFinished, startFailure]), 0);
    await setLevel("needs-me");
    assert.equal(await phoneCount([prompt(8)]), 0);
    return { sent: 0 };
  });

  await step("The phone tells the owner about a side thread turn, which the desktop does not show", async () => {
    await setLevel("all");
    assert.equal(await phoneCount([finished, routineFinished, sideThreadFinished]), 1);
    return { sent: 1 };
  });

  await step("The phone tells the owner when the desktop does not", async () => {
    await setLevel("all", true);
    assert.equal(
      await phoneCount([browserStep(9), finished, routineFinished]),
      3,
      "A muted desktop kept the phone quiet.",
    );
    await setLevel("nothing");
    assert.equal(await phoneCount([prompt(10), startFailure]), 2, "The level Nothing kept the phone quiet.");
    await setLevel("needs-me");
    assert.equal(await phoneCount([finished, startFailure]), 2, "Only when it needs me kept a finished turn off both.");
    return { sent: sent.length };
  });

  await step("The level of an agent replaces the server level on the desktop", async () => {
    const from = shown.length;
    await setLevel("needs-me");
    ownLevels.set(agentId, "all");
    desktop(finished);
    ownLevels.set(agentId, "nothing");
    desktop(prompt(11));
    await setLevel("nothing");
    ownLevels.set(agentId, "all");
    desktop(prompt(12));
    ownLevels.clear();
    assert.deepEqual(shownSince(from), [english("notification.finished")]);
    return { shown: shownSince(from) };
  });

  await step("A hidden agent notifies on the desktop only when it needs the user", async () => {
    const service = agents;
    assert.ok(service);
    const from = shown.length;
    await setLevel("all");
    await runCauseEffect(service.setAgentHidden({ agentId, hidden: true }));
    desktop(finished);
    desktop(startFailure);
    desktop(prompt(18));
    ownLevels.set(agentId, "all");
    desktop(finished);
    ownLevels.clear();
    await runCauseEffect(service.setAgentHidden({ agentId, hidden: false }));
    desktop(startFailure);
    assert.deepEqual(shownSince(from), [
      english("notification.needsInput"),
      english("notification.finished"),
      english("notification.failed"),
    ]);
    return { shown: shownSince(from) };
  });

  await step("The owner's phone follows the level of the agent", async () => {
    await setLevel("all", true);
    const count = async (level: ServerNotificationLevel, events: AgentEvent[]): Promise<number> => {
      const from = sent.length;
      ownLevels.set(agentId, level);
      for (const event of events) hostEvents.emit("event", event);
      ownLevels.clear();
      await phoneSends(browserStep(98));
      return sent.length - from - 1;
    };
    assert.equal(await count("nothing", [browserStep(13), finished]), 0, "Nothing for the agent reached the phone.");
    assert.equal(await count("needs-me", [finished, prompt(14)]), 1, "Only when it needs me sent a finished turn.");
    return { sent: sent.length };
  });

  await step("The owner's phone follows the server level that the owner chose for all devices", async () => {
    await setLevel("all", true);
    const count = async (level: ServerNotificationLevel, events: AgentEvent[]): Promise<number> => {
      const from = sent.length;
      ownServerLevel = level;
      for (const event of events) hostEvents.emit("event", event);
      ownServerLevel = null;
      await phoneSends(browserStep(97));
      return sent.length - from - 1;
    };
    assert.equal(await count("needs-me", [finished, prompt(15)]), 1, "The server level of all devices was not used.");
    assert.equal(await count("nothing", [prompt(16), browserStep(17)]), 0, "The server level Nothing sent a request.");
    ownLevels.set(agentId, "all");
    assert.equal(await count("needs-me", [finished]), 1, "The agent level did not replace the server level.");
    assert.equal(await count("nothing", [finished]), 0, "The agent level opened a server set to Nothing.");
    ownLevels.clear();
    return { sent: sent.length };
  });

  const savedRules = (
    kinds: readonly NotificationKind[] = NOTIFICATION_KINDS,
    defaults: Partial<NotificationRules["defaults"]> = {},
  ): NotificationRules => ({
    saved: true,
    defaults: { ...defaultNotificationDefaults(), kinds: [...kinds], updatedAt: 1, ...defaults },
    exceptions: [],
  });
  const withoutKind = (kind: NotificationKind) => NOTIFICATION_KINDS.filter((candidate) => candidate !== kind);
  const rulesPhoneCount = async (rules: NotificationRules, events: AgentEvent[]): Promise<number> => {
    const from = sent.length;
    ownRules = rules;
    for (const event of events) hostEvents.emit("event", event);
    ownRules = savedRules(NOTIFICATION_KINDS, { phoneOnlyWhenAway: false });
    lastUseElsewhere = null;
    await phoneSends(browserStep(96));
    return sent.length - from - 1;
  };

  await step("Saved rules show a side thread turn on the desktop when they allow threads (#15792)", async () => {
    await setLevel("all");
    const from = shown.length;
    ownRules = savedRules();
    desktop(sideThreadFinished);
    const opens = opened.length;
    shown[from]?.click();
    ownRules = savedRules(withoutKind("thread"));
    desktop(sideThreadFinished);
    desktop(routineFinished);
    ownRules = null;
    desktop(sideThreadFinished);
    assert.deepEqual(shownSince(from), [english("notification.finished"), english("notification.finished")]);
    assert.deepEqual(opened.slice(opens), [{ serverId: LOCAL_SERVER_ID, agentId, threadId: "side-thread-1" }]);
    return { shown: shownSince(from) };
  });

  await step("Saved rules replace the levels on the desktop", async () => {
    await setLevel("nothing");
    const from = shown.length;
    ownRules = savedRules();
    desktop(finished);
    ownRules = putNotificationException(savedRules(), notificationException("agent", agentId, "needs-me"));
    desktop(finished);
    desktop(prompt(30));
    ownRules = putNotificationException(savedRules(), {
      ...notificationException("agent", agentId, "default"),
      devices: { computer: false, phone: true },
    });
    desktop(prompt(31));
    ownRules = putNotificationException(savedRules(), {
      ...notificationException("agent", agentId, "default"),
      mute: { until: null },
    });
    desktop(finished);
    desktop(prompt(32));
    ownRules = putNotificationException(savedRules(), {
      ...notificationException("server", "server", "default"),
      mute: { until: Date.now() - 1_000 },
    });
    desktop(startFailure);
    ownRules = null;
    desktop(finished);
    await setLevel("all");
    assert.deepEqual(shownSince(from), [
      english("notification.finished"),
      english("notification.needsInput"),
      english("notification.needsInput"),
      english("notification.failed"),
    ]);
    return { shown: shownSince(from) };
  });

  await step("Failed channel work uses the rule of its channel on the computer (#39644)", async () => {
    const failure: AgentEvent = { ...finished, status: "failed" };
    const allowed = (rules: NotificationRules, channelWork = true) =>
      desktopRulesAgentEventLevel(failure, localServer(), true, rules, {
        now: Date.now(),
        channelId: "channel-1",
        channelWork,
      }) !== null;
    const phoneOnly = putNotificationException(savedRules(), {
      ...notificationException("channel", "channel-1", "default"),
      devices: { computer: false, phone: true },
    });
    const result = {
      allKinds: allowed(savedRules()),
      phoneOnly: allowed(phoneOnly),
      withoutFailed: allowed(savedRules(withoutKind("failed"))),
      withoutChannel: allowed(savedRules(withoutKind("channel"))),
      ownChat: allowed(savedRules(withoutKind("channel")), false),
    };
    assert.deepEqual(result, {
      allKinds: true,
      phoneOnly: false,
      withoutFailed: true,
      withoutChannel: false,
      ownChat: true,
    });
    return result;
  });

  await step("Saved rules decide the desktop notification of a workflow", async () => {
    const from = shown.length;
    const notice = { kind: "output" as const, workflowId: "workflow-1", workflowTitle: "Report", text: "" };
    ownRules = savedRules(withoutKind("workflow"));
    forwarders.forwardWorkflowNotice(notice);
    ownRules = savedRules();
    forwarders.forwardWorkflowNotice(notice);
    const approval = { ...notice, kind: "approval" as const };
    const quiet = putNotificationException(savedRules(withoutKind("workflow")), {
      ...notificationException("server", "server", "needs-me"),
      mute: { until: null },
    });
    ownRules = quiet;
    forwarders.forwardWorkflowNotice(notice);
    forwarders.forwardWorkflowNotice(approval);
    forwarders.forwardWorkflowNotice({ ...notice, kind: "failed" });
    ownRules = null;
    assert.deepEqual(
      shownSince(from),
      [english("notification.workflowOutput"), english("notification.workflowApproval")],
      "A workflow approval did not show with Needs me, a mute and Routine results off.",
    );
    ownRules = savedRules();
    forwarders.forwardWorkflowNotice({ ...notice, kind: "failed" });
    ownRules = savedRules(withoutKind("failed"));
    forwarders.forwardWorkflowNotice({ ...notice, kind: "failed" });
    ownRules = null;
    assert.deepEqual(
      shownSince(from).slice(2),
      [english("notification.workflowFailed")],
      "A failed workflow did not follow the kind Failures.",
    );
    return { shown: shownSince(from) };
  });

  await step("A routine that OpenBot paused shows on the desktop and the phone when only requests notify", async () => {
    const paused = (reason: RoutineFailureKind): AgentEvent => ({
      type: "routine-paused",
      agentId,
      routineId: "routine-1",
      name: "Morning report",
      reason,
    });
    const texts = [paused("sign-in"), paused("model")].map((event) =>
      event.type === "routine-paused" ? routinePausedAlert(english, null, event.reason) : "",
    );
    const from = shown.length;
    await setLevel("needs-me");
    desktop(paused("sign-in"));
    desktop(paused("model"));
    assert.deepEqual(shownSince(from), texts);
    await setLevel("all", true);
    const sentFrom = sent.length;
    ownServerLevel = "needs-me";
    hostEvents.emit("event", paused("sign-in"));
    await phoneSends(browserStep(98));
    ownServerLevel = null;
    assert.equal(sent.length - sentFrom - 1, 1, "The phone did not get one alert.");
    await setLevel("all");
    const needsMe = putNotificationException(savedRules(), notificationException("agent", agentId, "needs-me"));
    ownRules = needsMe;
    desktop(paused("sign-in"));
    desktop(paused("model"));
    ownRules = null;
    assert.deepEqual(shownSince(from).slice(2), [texts[0]], "Needs me shows sign-ins and no other failures.");
    const service = agents;
    assert.ok(service);
    const hiddenFrom = shown.length;
    ownRules = savedRules();
    await runCauseEffect(service.setAgentHidden({ agentId, hidden: true }));
    desktop(paused("model"));
    desktop(paused("sign-in"));
    assert.deepEqual(shownSince(hiddenFrom), [texts[0]], "With saved rules, a hidden agent shows only a sign-in.");
    await runCauseEffect(service.setAgentHidden({ agentId, hidden: false }));
    desktop(paused("model"));
    ownRules = null;
    assert.deepEqual(shownSince(hiddenFrom), texts, "A shown agent did not show the failed routine.");
    return { shown: shownSince(from) };
  });

  await step("A question that a teammate can answer waits before it notifies (#44269)", async () => {
    await setLevel("all");
    const waits: (() => void)[] = [];
    const startTimer = globalThis.setTimeout;
    globalThis.setTimeout = new Proxy(startTimer, {
      apply: (target, _self, input: Parameters<typeof startTimer>) => {
        const [run, delayMs] = input;
        if (delayMs !== TEAMMATE_ANSWER_WAIT_MS || typeof run !== "function") return target(...input);
        waits.push(() => run());
        return target(() => undefined, 0);
      },
    });
    try {
      const asked = (requestId: number): AgentEvent => ({
        type: "prompt",
        requestId,
        agentId,
        ...ids,
        questions: [{ id: "q", header: "Question", question: "Which one?", options: null, isSecret: false }],
        teammateAsked: true,
      });
      const answer = (requestId: number): AgentEvent => ({
        type: "agent-input-resolved",
        kind: "prompt",
        requestId,
        agentId,
      });
      const snapshot = (requestId: number): AgentEvent => ({
        type: "runtime-snapshot",
        snapshot: {
          agents: [],
          activeTurns: [],
          work: [],
          latestMessages: [],
          attentionComplete: true,
          pendingPrompts: [{ requestId, agentId, ...ids, questions: [] }],
          pendingApprovals: [],
          pendingBrowserTakeovers: [],
          failedTurns: [],
        },
      });
      const from = shown.length;
      desktop(asked(4401));
      assert.deepEqual(shownSince(from), [], "The question notified before the teammate could answer.");
      desktop(answer(4401));
      desktop(asked(4402));
      waits.at(-1)?.();
      assert.deepEqual(shownSince(from), [english("notification.needsInput")]);
      desktop(answer(4402));
      assert.equal(shown[from]?.closed, true, "The late answer left the notification.");
      desktop(asked(4403));
      desktop(snapshot(4403));
      assert.equal(shownSince(from).length, 2, "A question that lost its teammate did not notify at once.");
      desktop(answer(4403));

      const answered = await phoneCount([asked(4404), answer(4404)]);
      assert.equal(answered, 0, "The phone got a question that a teammate answered.");
      hostEvents.emit("event", asked(4405));
      const open = waits.at(-1);
      const before = sent.length;
      await setLevel("nothing");
      open?.();
      await phoneSends(browserStep(98));
      assert.equal(sent.length - before, 2, "The phone did not get a question that stayed open.");
      hostEvents.emit("event", answer(4405));
      return { desktop: shownSince(from), answeredOnPhone: answered, openOnPhone: 1 };
    } finally {
      globalThis.setTimeout = startTimer;
    }
  });

  await step("Saved rules decide what reaches the phone", async () => {
    await setLevel("all", true);
    const phoneOff = putNotificationException(savedRules(), {
      ...notificationException("agent", agentId, "default"),
      devices: { computer: true, phone: false },
    });
    assert.equal(
      await rulesPhoneCount(phoneOff, [prompt(40), finished]),
      0,
      "The phone switch of an agent was not used.",
    );
    assert.equal(await rulesPhoneCount(savedRules(withoutKind("thread")), [sideThreadFinished]), 0);
    assert.equal(await rulesPhoneCount(savedRules(), [sideThreadFinished, finished]), 2);
    const needsMe = putNotificationException(savedRules(), notificationException("server", "server", "needs-me"));
    assert.equal(await rulesPhoneCount(needsMe, [finished, prompt(41)]), 1, "Only when it needs me sent a reply.");
    return { sent: sent.length };
  });

  await step("A pause silences questions, an older mute does not, and Never keeps only the phone quiet", async () => {
    const later = Date.now() + 60 * 60_000;
    const muted = (mute: { until: number; silent?: boolean }): NotificationRules =>
      putNotificationException(savedRules(NOTIFICATION_KINDS, { phoneOnlyWhenAway: false }), {
        ...notificationException("server", "server", "default"),
        mute,
      });
    const everything = (pausedUntil: number) =>
      savedRules(NOTIFICATION_KINDS, { phoneOnlyWhenAway: false, pausedUntil });
    const phoneNever = savedRules(NOTIFICATION_KINDS, { phoneOnlyWhenAway: false, phoneOff: true });
    await setLevel("all");
    const desktopCount = (rules: NotificationRules, id: number) => {
      const from = shown.length;
      ownRules = rules;
      desktop(prompt(id));
      desktop(finished);
      ownRules = null;
      return shownSince(from).length;
    };
    const onDesktop = {
      olderMute: desktopCount(muted({ until: later }), 400),
      pause: desktopCount(muted({ until: later, silent: true }), 401),
      everything: desktopCount(everything(later), 402),
      ended: desktopCount(everything(Date.now() - 1), 403),
      phoneNever: desktopCount(phoneNever, 404),
    };
    await setLevel("all", true);
    const onPhone = {
      olderMute: await rulesPhoneCount(muted({ until: later }), [prompt(410), finished]),
      pause: await rulesPhoneCount(muted({ until: later, silent: true }), [prompt(411), finished]),
      everything: await rulesPhoneCount(everything(later), [prompt(412), finished]),
      ended: await rulesPhoneCount(everything(Date.now() - 1), [prompt(413), finished]),
      phoneNever: await rulesPhoneCount(phoneNever, [prompt(414), finished]),
    };
    await setLevel("all");
    ownRules = null;
    assert.deepEqual(onDesktop, { olderMute: 1, pause: 0, everything: 0, ended: 2, phoneNever: 2 });
    assert.deepEqual(onPhone, { olderMute: 1, pause: 0, everything: 0, ended: 2, phoneNever: 0 });
    return { onDesktop, onPhone };
  });

  await step("Saved rules set when the phone counts the owner as away", async () => {
    await setLevel("all");
    assert.equal(
      await rulesPhoneCount(savedRules(NOTIFICATION_KINDS, { phoneOnlyWhenAway: true }), [prompt(50)]),
      0,
      "The phone sent what the desktop showed.",
    );
    assert.equal(
      await rulesPhoneCount(savedRules(NOTIFICATION_KINDS, { phoneOnlyWhenAway: false }), [prompt(51)]),
      1,
      "The phone waited for the owner to be away although the rules said always.",
    );
    await setLevel("all", true);
    lastUseElsewhere = Date.now() - 60_000;
    const away60 = savedRules(NOTIFICATION_KINDS, { awayAfterSeconds: 30 });
    const awayLong = savedRules(NOTIFICATION_KINDS, { awayAfterSeconds: 120 });
    const afterShort = await rulesPhoneCount(away60, [prompt(52)]);
    lastUseElsewhere = Date.now() - 60_000;
    const afterLong = await rulesPhoneCount(awayLong, [prompt(53)]);
    assert.equal(afterShort, 1, "Use 60 seconds ago kept the phone quiet with an away time of 30 seconds.");
    assert.equal(afterLong, 0, "Use 60 seconds ago reached the phone with an away time of 120 seconds.");
    ownRules = null;
    return { afterShort, afterLong };
  });

  await step(
    "Only my agents mutes all notifications of an agent that a role gives to other members (#32685)",
    async () => {
      await setLevel("all");
      const otherMembersAgent = (onlyMyAgents: boolean): NotificationRules => ({
        ...savedRules(NOTIFICATION_KINDS, { onlyMyAgents, phoneOnlyWhenAway: false }),
        otherMembersAgentIds: [agentId],
      });
      const from = shown.length;
      ownRules = otherMembersAgent(true);
      desktop(prompt(60));
      desktop(finished);
      ownRules = otherMembersAgent(false);
      desktop(prompt(61));
      ownRules = null;
      assert.deepEqual(
        shownSince(from),
        [english("notification.needsInput")],
        "The desktop showed a question of another member's agent with Only my agents on, or hid it with the switch off.",
      );
      await setLevel("all", true);
      const quiet = await rulesPhoneCount(otherMembersAgent(true), [prompt(62), finished]);
      const shownOff = await rulesPhoneCount(otherMembersAgent(false), [prompt(63)]);
      ownRules = null;
      await setLevel("all");
      assert.equal(quiet, 0, "The phone got a notification of another member's agent with Only my agents on.");
      assert.equal(shownOff, 1, "The phone stayed quiet for another member's agent with Only my agents off.");
      const liveActivityQuiet = [true, false].map((on) =>
        notificationRulesQuietAgents(otherMembersAgent(on), [agentId], "phone", Date.now()).has(agentId),
      );
      assert.deepEqual(
        liveActivityQuiet,
        [true, false],
        "The Live Activity showed another member's agent with Only my agents on, or hid it with the switch off.",
      );
      return { shown: shownSince(from), quiet, shownOff, liveActivityQuiet };
    },
  );

  const [FIRST_REMINDER_MS, LAST_REMINDER_MS] = REQUEST_REMINDER_STEPS_MS;
  const reminderFixture = () => {
    const clock = { now: Date.now(), check: (): void => undefined, checking: false };
    const providerAnswers = new Map<RequestId, unknown>();
    class FakeProvider extends CodexAppServerClient {
      override get running(): boolean {
        return true;
      }
      override respond(id: RequestId, result: unknown): void {
        providerAnswers.set(id, result);
      }
    }
    const provider = new FakeProvider("/nonexistent/codex");
    const events = new EventEmitter<{ event: [AgentEvent]; requestAnswered: [RequestId] }>();
    const registry = new AttentionRegistry({
      conversation: {
        agentForThread: () => agentId,
        publicThreadId: (_agentId, threadId) => threadId,
        ensureSnapshot: (_agentId, threadId) => ({
          agentId,
          threadId: threadId ?? ids.threadId,
          activeTurnId: null,
          revision: 0,
          messages: [],
        }),
        emitConversation: () => {},
      },
      browser: {
        listTabs: () => [],
        toolCanUseTab: () => false,
        beginTakeover: () => Effect.succeed(false),
        endTakeover: () => {},
      },
      hostedSites: { prepareApproval: () => Effect.succeed(null), resolveApproval: () => Effect.void },
      routines: { markNeedsAttention: () => {}, markRunningForTurn: () => {}, runsTurn: () => false },
      emit: (event) => {
        desktop(event);
        events.emit("event", event);
      },
      emitError: () => {},
      emitRuntimeSnapshot: () => {},
      lateAnswerTarget: () => ({}),
    });
    const remote = new EventEmitter();
    const facade = Object.assign(events, {
      requestWaits: (requestId: RequestId) => registry.requestWaits(requestId),
      signInWaits: new ProviderSignInWaits(() => true),
    });
    const storePath = join(root, "request-reminders.json");
    let store = createRequestReminderStore(storePath);
    const remoteReminders: RequestReminder[] = [];
    const computerReminders: Promise<void>[] = [];
    let remoteState: "online" | "offline" = "online";
    const start = () =>
      startRequestReminders({
        agents: facade,
        remoteServers: Object.assign(remote, {
          list: () => [{ ...localServer(), id: "joined-server", state: remoteState }],
        }),
        store,
        remindPhones: (reminder) => phone.remind(reminder),
        remindComputer: (reminder) => {
          if (reminder.serverId === LOCAL_SERVER_ID) computerReminders.push(forwarders.notifyRequestReminder(reminder));
          else remoteReminders.push(reminder);
        },
        requestAnswered: () => {},
        logger: { warn: () => {} },
        every: (_intervalMs, run) => {
          clock.check = run;
          clock.checking = true;
          return () => {
            clock.checking = false;
          };
        },
        now: () => clock.now,
      });
    const restart = async () => {
      store = createRequestReminderStore(storePath);
      await runCauseEffect(store.load());
      return start();
    };
    const awake = async (ms: number): Promise<void> => {
      for (const end = clock.now + ms; clock.now < end; ) {
        clock.now = Math.min(clock.now + REQUEST_REMINDER_CHECK_MS, end);
        if (clock.checking) clock.check();
        await Promise.all(computerReminders.splice(0));
      }
    };
    const asleep = async (ms: number): Promise<void> => {
      clock.now += ms;
      if (clock.checking) clock.check();
      await Promise.all(computerReminders.splice(0));
    };
    const ask = (id: RequestId, threadId = ids.threadId) =>
      registry.surfacePrompt(provider, {
        id,
        method: "item/tool/requestUserInput",
        params: {
          threadId,
          turnId: `turn-${id}`,
          itemId: `item-${id}`,
          questions: [
            { id: "q", header: "Question", question: "Which one?", isOther: true, isSecret: false, options: null },
          ],
        },
      });
    const askApproval = (id: RequestId) =>
      registry.surfaceApproval(
        provider,
        {
          id,
          method: "item/fileChange/requestApproval",
          params: { threadId: ids.threadId, turnId: `turn-${id}`, itemId: `item-${id}`, startedAtMs: 0 },
        },
        "file-change",
      );
    const answer = (requestId: RequestId) =>
      runCauseEffect(registry.respondToPrompt({ requestId, answers: { q: ["This one"] } }));
    return {
      clock,
      provider,
      providerAnswers,
      registry,
      remote,
      savedRequests: () => store.get().requests,
      remoteReminders,
      start,
      restart,
      awake,
      asleep,
      ask,
      askApproval,
      answer,
      setRemoteState: (state: typeof remoteState) => {
        remoteState = state;
      },
    };
  };
  const stillWaiting = english("notification.requestReminder.one", { request: english("notification.needsInput") });

  await step(
    "An open question reminds once, and the answer withdraws the reminder and stops the last one",
    async () => {
      await setLevel("all");
      const fixture = reminderFixture();
      const stop = fixture.start();
      const from = shown.length;
      fixture.ask("reminder-1");
      await fixture.awake(FIRST_REMINDER_MS - REQUEST_REMINDER_CHECK_MS);
      assert.deepEqual(shownSince(from), [english("notification.needsInput")], "A reminder came before its time.");
      await fixture.awake(REQUEST_REMINDER_CHECK_MS);
      assert.deepEqual(shownSince(from), [english("notification.needsInput"), stillWaiting]);
      await fixture.awake(60 * 60 * 1_000);
      assert.equal(shown.length, from + 2, "The first reminder came again.");
      const opens = opened.length;
      shown[from + 1]?.click();
      assert.deepEqual(opened.slice(opens), [{ serverId: LOCAL_SERVER_ID, agentId, threadId: ids.threadId }]);
      await fixture.answer("reminder-1");
      assert.equal(fixture.providerAnswers.size, 1, "The provider got no answer.");
      await fixture.awake(LAST_REMINDER_MS);
      assert.equal(shown.length, from + 2, "An answered question reminded again.");
      assert.equal(fixture.clock.checking, false, "The checks did not stop when no request was open.");
      stop();
      return { shown: shownSince(from), checksStopped: !fixture.clock.checking };
    },
  );

  await step("An answer from another client withdraws a reminder that is on the screen", async () => {
    const fixture = reminderFixture();
    const stop = fixture.start();
    const from = shown.length;
    fixture.ask("reminder-2");
    await fixture.awake(FIRST_REMINDER_MS);
    const reminder = shown[from + 1];
    assert.equal(reminder?.closed, false);
    await fixture.answer("reminder-2");
    assert.equal(reminder?.closed, true, "The answered request left its reminder.");
    stop();
    return { closed: reminder?.closed };
  });

  await step("An unanswered request gets the last reminder after 4 hours and no third one", async () => {
    const fixture = reminderFixture();
    const stop = fixture.start();
    const from = shown.length;
    fixture.ask("reminder-3");
    await fixture.awake(LAST_REMINDER_MS + REQUEST_REMINDER_CHECK_MS);
    assert.deepEqual(shownSince(from), [english("notification.needsInput"), stillWaiting, stillWaiting]);
    await fixture.awake(3 * 24 * 60 * 60 * 1_000);
    assert.equal(shown.length, from + 3, "A third reminder came.");
    await fixture.answer("reminder-3");
    stop();
    return { shown: shownSince(from) };
  });

  await step("Several requests of one agent share one reminder", async () => {
    const fixture = reminderFixture();
    const stop = fixture.start();
    const from = shown.length;
    fixture.ask("reminder-4");
    await fixture.awake(3 * 60_000);
    fixture.askApproval("reminder-5");
    await fixture.awake(3 * 60_000);
    fixture.ask("reminder-6", "thread-2");
    await fixture.awake(60 * 60_000);
    const reminders = shown.slice(from + 3);
    assert.deepEqual(
      reminders.map(({ body }) => body),
      [english("notification.requestReminder.many", { count: 3 })],
    );
    await fixture.answer("reminder-4");
    await fixture.answer("reminder-6");
    assert.equal(reminders[0]?.closed, false, "The group left while one of its requests still waited.");
    await runCauseEffect(fixture.registry.respondToApproval({ requestId: "reminder-5", decision: "decline" }));
    assert.equal(reminders[0]?.closed, true, "The group stayed after its last request was answered.");
    stop();
    return { reminders: reminders.map(({ body }) => body) };
  });

  await step("Muted, Nothing or the app in use: no reminder, also not later", async () => {
    const reminded: Record<string, number> = {};
    const quiet = async (name: string, set: () => Promise<void>, unset: () => Promise<void>) => {
      const fixture = reminderFixture();
      const stop = fixture.start();
      await setLevel("all");
      fixture.ask(`reminder-${name}`);
      await set();
      const from = shown.length;
      await fixture.awake(FIRST_REMINDER_MS);
      await unset();
      await fixture.awake(60 * 60_000);
      reminded[name] = shown.length - from;
      await fixture.answer(`reminder-${name}`);
      stop();
    };
    await quiet(
      "muted",
      () => setLevel("all", true),
      () => setLevel("all"),
    );
    await quiet(
      "nothing",
      () => setLevel("nothing"),
      () => setLevel("all"),
    );
    await quiet(
      "agent",
      async () => void ownLevels.set(agentId, "nothing"),
      async () => ownLevels.clear(),
    );
    await quiet(
      "rules",
      async () => {
        ownRules = putNotificationException(savedRules(), {
          ...notificationException("agent", agentId, "default"),
          mute: { until: null },
        });
      },
      async () => {
        ownRules = null;
      },
    );
    await quiet(
      "focused",
      async () => {
        focused = true;
      },
      async () => {
        focused = false;
      },
    );
    assert.deepEqual(reminded, { muted: 0, nothing: 0, agent: 0, rules: 0, focused: 0 });
    return reminded;
  });

  await step("The phone gets one reminder when the desktop shows none, and no reminder when it does", async () => {
    const fixture = reminderFixture();
    const stop = fixture.start();
    await setLevel("all");
    fixture.ask("reminder-7");
    const before = sent.length;
    await fixture.awake(FIRST_REMINDER_MS);
    const withDesktop = sent.length - before;
    await setLevel("all", true);
    const delivered = new Promise<void>((resolve) => sentWaiters.push(resolve));
    await fixture.awake(LAST_REMINDER_MS);
    await delivered;
    const withoutDesktop = sent.length - before;
    await setLevel("all");
    await fixture.answer("reminder-7");
    stop();
    assert.deepEqual({ withDesktop, withoutDesktop }, { withDesktop: 0, withoutDesktop: 1 });
    return { withDesktop, withoutDesktop };
  });

  await step("A read of the main chat closes only the reminder of the main chat", async () => {
    const readMainChat = async (id: string, threadId: string) => {
      const fixture = reminderFixture();
      const stop = fixture.start();
      const from = shown.length;
      fixture.ask(id, threadId);
      await fixture.awake(FIRST_REMINDER_MS);
      const reminder = shown.slice(from).find(({ body }) => body === stillWaiting);
      assert.ok(reminder, "No reminder came.");
      focused = true;
      forwarders.closeChatNotifications(LOCAL_SERVER_ID, { agentId });
      focused = false;
      const { closed } = reminder;
      await fixture.answer(id);
      stop();
      return closed;
    };
    agentStore.restoreThreadIdentity(agentId, ids.threadId, null);
    const closed = {
      mainChat: await readMainChat("reminder-main", ids.threadId),
      routineThread: await readMainChat("reminder-routine", "routine-thread"),
    };
    agentStore.restoreThreadIdentity(agentId, null, null);
    assert.deepEqual(closed, { mainChat: true, routineThread: false });
    return closed;
  });

  await step("Requests with no thread from two agents do not share one chat", async () => {
    const request = (id: string) => ({ agentId: id, threadId: null, title: id, body: "Sign in" });
    const shared = {
      oneAgent: notificationsShareChat([request("agent-a"), request("agent-a")]),
      twoAgents: notificationsShareChat([request("agent-a"), request("agent-b")]),
    };
    assert.deepEqual(shared, { oneAgent: true, twoAgents: false });
    return shared;
  });

  await step("A cancelled request gets no reminder", async () => {
    const fixture = reminderFixture();
    const stop = fixture.start();
    fixture.ask("reminder-8");
    const from = shown.length;
    fixture.registry.cancelRequest(fixture.provider, "reminder-8");
    await fixture.awake(LAST_REMINDER_MS);
    assert.deepEqual(shownSince(from), []);
    stop();
    return { shown: 0 };
  });

  await step("Sleep past both reminders gives one reminder, after a short wait", async () => {
    const fixture = reminderFixture();
    const stop = fixture.start();
    fixture.ask("reminder-9");
    const from = shown.length;
    await fixture.asleep(9 * 60 * 60_000);
    assert.deepEqual(shownSince(from), [], "The reminder came at the moment of the wake.");
    await fixture.awake(REQUEST_REMINDER_WAKE_WAIT_MS);
    assert.deepEqual(shownSince(from), [stillWaiting]);
    await fixture.awake(24 * 60 * 60_000);
    assert.equal(shown.length, from + 1, "The missed reminders came one after the other.");
    await fixture.answer("reminder-9");
    stop();
    return { shown: shownSince(from) };
  });

  const reminderQuestion = (requestId: number) => {
    const question = prompt(requestId);
    assert.ok(question.type === "prompt");
    const { type: _type, ...pending } = question;
    const snapshot = (open: boolean): AgentRuntimeSnapshot => ({
      agents: [],
      activeTurns: [],
      work: [],
      latestMessages: [],
      failedTurns: [],
      pendingPrompts: open ? [pending] : [],
      pendingApprovals: [],
      pendingBrowserTakeovers: [],
      attentionComplete: true,
    });
    return { question, snapshot };
  };

  await step("A restart keeps the reminders of a joined server, with no new burst", async () => {
    const fixture = reminderFixture();
    const { question, snapshot } = reminderQuestion(70);
    const count = () => fixture.remoteReminders.length;
    const saved = async (matches: (requests: { sent: number }[]) => boolean) => {
      while (!matches(fixture.savedRequests())) await new Promise((resolve) => setImmediate(resolve));
    };
    let stop = fixture.start();
    fixture.remote.emit("agent", "joined-server", question);
    await fixture.awake(FIRST_REMINDER_MS);
    assert.equal(count(), 1);
    stop();
    await saved((requests) => requests[0]?.sent === 1);
    const savedText = await readFile(join(root, "request-reminders.json"), "utf8");
    assert.ok(!savedText.includes("Which one?"), "The saved file has the text of the question.");
    stop = await fixture.restart();
    assert.equal(fixture.savedRequests()[0]?.sent, 1, "The restart did not load the saved reminder.");
    fixture.remote.emit("receivedRuntimeSnapshot", "joined-server", snapshot(true));
    await fixture.awake(60 * 60_000);
    assert.equal(count(), 1, "The restart sent the first reminder again.");
    fixture.setRemoteState("offline");
    await fixture.awake(LAST_REMINDER_MS);
    assert.equal(count(), 1, "An offline server reminded.");
    fixture.setRemoteState("online");
    await fixture.awake(REQUEST_REMINDER_CHECK_MS);
    assert.equal(count(), 2, "The last reminder did not come when the server was online again.");
    fixture.remote.emit("receivedRuntimeSnapshot", "joined-server", snapshot(false));
    assert.equal(fixture.clock.checking, false);
    await saved((requests) => requests.length === 0);
    const left = JSON.parse(await readFile(join(root, "request-reminders.json"), "utf8")).requests;
    assert.deepEqual(left, [], "An answered request stayed in the file.");
    stop();
    return { reminders: count(), left };
  });

  await step("A server that moves to another web tab keeps its reminder and gives it once", async () => {
    const stored = new Map<string, string>();
    const checks = new Map<number, () => void>();
    const real = {
      window: globalThis.window,
      now: Date.now,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
    };
    let now = Date.parse("2026-12-20T10:00:00Z");
    let timerId = 0;
    const localStorage = {
      get length() {
        return stored.size;
      },
      key: (index: number) => [...stored.keys()][index] ?? null,
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    };
    const awake = (durationMs: number) => {
      for (const end = now + durationMs; now < end; ) {
        now = Math.min(now + REQUEST_REMINDER_CHECK_MS, end);
        for (const check of [...checks.values()]) check();
      }
    };
    const openTab = (...hosts: string[]) => {
      const held = new Set(hosts);
      const sent: string[] = [];
      const reminders = createWebRequestReminders({
        accountId: "account-e2e",
        hostOnline: () => true,
        hostHeld: (hostId) => held.has(hostId),
        deliver: ({ serverId, step: stage }) => sent.push(`${serverId}:${stage}`),
      });
      return { held, sent, reminders };
    };
    const { question, snapshot } = reminderQuestion(90);
    const storedHosts = () =>
      [...stored]
        .filter(([key]) => key.startsWith("openbot.web.request-reminders:"))
        .flatMap(([, value]) => JSON.parse(value).map((entry: { serverId: string }) => entry.serverId))
        .sort();
    Object.assign(globalThis, {
      window: { localStorage },
      setInterval: (run: () => void) => {
        timerId += 1;
        checks.set(timerId, run);
        return timerId;
      },
      clearInterval: (id: number) => void checks.delete(id),
    });
    Date.now = () => now;
    try {
      const first = openTab("moved-server", "second-server");
      const second = openTab();
      first.reminders.observe("moved-server", question);
      awake(FIRST_REMINDER_MS - 5 * REQUEST_REMINDER_CHECK_MS);
      first.held.delete("moved-server");
      second.held.add("moved-server");
      second.reminders.synced("moved-server", snapshot(true));
      first.reminders.observe("second-server", question);
      assert.deepEqual(storedHosts(), ["moved-server", "second-server"], "One tab removed the request of the other.");
      awake(5 * REQUEST_REMINDER_CHECK_MS);
      assert.deepEqual(first.sent, [], "The tab that lost the server reminded.");
      assert.deepEqual(second.sent, ["moved-server:first"], "The move started the wait again.");
      second.reminders.synced("moved-server", snapshot(false));
      assert.deepEqual(storedHosts(), ["second-server"]);
      first.reminders.synced("second-server", snapshot(false));
      assert.deepEqual(storedHosts(), [], "The first tab saved the answered request again.");
      awake(LAST_REMINDER_MS + REQUEST_REMINDER_CHECK_MS);
      assert.deepEqual([...first.sent, ...second.sent], ["moved-server:first"], "An answered request reminded.");
      first.reminders.dispose();
      second.reminders.dispose();
      return { first: first.sent, second: second.sent };
    } finally {
      Date.now = real.now;
      Object.assign(globalThis, {
        window: real.window,
        setInterval: real.setInterval,
        clearInterval: real.clearInterval,
      });
    }
  });

  await step("A notification shows the picture of its agent, and none when there is no picture", async () => {
    await setLevel("all");
    const from = shown.length;
    const asked: (string | undefined)[] = [];
    try {
      agentPicture = (serverId, agent) => {
        asked.push(`${serverId}:${agent?.id}`);
        return picture;
      };
      desktop(routineFinished);
      agentPicture = () => null;
      desktop(routineFinished);
    } finally {
      agentPicture = () => null;
    }
    assert.deepEqual(asked, [`${LOCAL_SERVER_ID}:${agentId}`]);
    assert.equal(shown[from]?.icon, picture);
    assert.equal(shown[from + 1]?.icon, undefined);
    return { asked, icons: shown.slice(from).map((notification) => notification.icon !== undefined) };
  });

  await step(
    "The picture service asks the page once, keeps the picture, and survives a photo that it cannot read",
    async () => {
      const listed = agents?.listAgents().find((agent) => agent.id === agentId);
      assert.ok(listed);
      const from = pictureRequests.length;
      const service = new AgentNotificationPictures({
        getMainWindow: () => mainWindow,
        getAgentService: () => ({
          resolveAvatar: () => {
            throw new Error("The photo is not readable.");
          },
        }),
        getRemoteServerManager: () => manager,
      });
      const answer = (index: number, png: Uint8Array | null) => {
        const request = pictureRequests[index];
        assert.ok(request, "The page got no picture request.");
        service.answer({ requestId: request.requestId, png });
      };
      const first = service.lookup(LOCAL_SERVER_ID, listed);
      const second = service.lookup(LOCAL_SERVER_ID, listed);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(pictureRequests.length, from + 1, "Two notifications of one agent asked for two drawings.");
      assert.equal(pictureRequests[from]?.photo, null);
      service.answer({ requestId: "unknown-request", png: null });
      answer(from, new Uint8Array([1]));
      assert.equal(await first, picture);
      assert.equal(await second, picture);
      assert.equal(service.lookup(LOCAL_SERVER_ID, listed), picture, "The picture was not kept.");
      const withPhoto = { ...listed, avatarUrl: `openbot-avatar://agent/${agentId}?v=1` };
      const unreadable = service.lookup(LOCAL_SERVER_ID, withPhoto);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(pictureRequests[from + 1]?.photo, null, "The page did not draw the avatar in place of the photo.");
      answer(from + 1, new Uint8Array([1]));
      assert.equal(await unreadable, picture);
      const drawnAgain = service.lookup(LOCAL_SERVER_ID, withPhoto);
      assert.ok(drawnAgain instanceof Promise, "The avatar was kept as the photo.");
      await new Promise((resolve) => setImmediate(resolve));
      answer(from + 2, null);
      assert.equal(await drawnAgain, null);
      return { requests: pictureRequests.length - from };
    },
  );

  await step("An answer or a focused window during the picture work stops the notification", async () => {
    await setLevel("all");
    const from = shown.length;
    const drawn = Promise.withResolvers<NativeImage | null>();
    try {
      agentPicture = () => drawn.promise;
      desktop(prompt(30));
      desktop({ type: "agent-input-resolved", kind: "prompt", requestId: 30, agentId });
      desktop(prompt(31));
      drawn.resolve(picture);
      const alert = new Promise<void>((resolve) => {
        onShown = resolve;
      });
      await alert;
      onShown = undefined;
      assert.deepEqual(shownSince(from), [english("notification.needsInput")]);
      assert.equal(shown[from]?.icon, picture);
      desktop({ type: "agent-input-resolved", kind: "prompt", requestId: 31, agentId });
      assert.equal(shown[from]?.closed, true);

      const late = Promise.withResolvers<NativeImage | null>();
      agentPicture = () => late.promise;
      desktop(routineFinished);
      focused = true;
      late.resolve(picture);
      await late.promise;
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(shown.length, from + 1, "A notification came while the user looked at the app.");
      return { shown: shownSince(from) };
    } finally {
      focused = false;
      onShown = undefined;
      agentPicture = () => null;
    }
  });

  await step(
    "Focus clears the notifications left in the notification center, and only when there are some",
    async () => {
      await setLevel("all");
      let historyClears = 0;
      const clearHistory = () => {
        historyClears += 1;
      };
      forwarders.clearShownNotifications(clearHistory);
      assert.equal(historyClears, 1, "The notifications of the earlier steps were not cleared.");
      forwarders.clearShownNotifications(clearHistory);
      assert.equal(historyClears, 1, "A focus with no new notification cleared the history again.");

      const clicked = shown.length;
      desktop(prompt(20));
      shown[clicked]?.click();
      forwarders.clearShownNotifications(clearHistory);
      assert.equal(historyClears, 1, "A clicked notification, which Windows already removed, cleared the history.");

      const from = shown.length;
      desktop(prompt(21));
      desktop(routineFinished);
      assert.deepEqual(shownSince(from), [english("notification.needsInput"), english("notification.finished")]);
      for (const notification of shown.slice(from)) notification.timeOut();
      forwarders.clearShownNotifications(clearHistory);
      assert.equal(historyClears, 2, "Notifications that timed out into the notification center stayed.");
      desktop({ type: "agent-input-resolved", kind: "prompt", requestId: 21, agentId });
      assert.equal(shown[from]?.closed, false, "The forwarder still held a notification that the clear removed.");
      return { historyClears };
    },
  );

  report.passed = true;
} finally {
  await runCauseEffect(phone.dispose()).catch(() => undefined);
  await runCauseEffect(manager.stop()).catch(() => undefined);
  if (agents) await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
}
