import { hostname } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import type { GameEngineStatus } from "@openbot/contracts/game-studio";
import {
  type AgentEvent,
  type AgentRuntimeSnapshot,
  agentNotificationLevelMap,
  type BrowserDisplayState,
  type ChannelSummary,
  type ChatWindowTarget,
  type ClientAgentSummary,
  type ConversationSnapshot,
  decodeChannelSummaries,
  type GeminiLiveEvent,
  type HiddenAgentsSnapshot,
  IPC_ENDPOINTS,
  type LayeredVoiceEvent,
  LOCAL_SERVER_ID,
  latestTurnAnswer,
  type NotificationRules,
  type SavedAccountsState,
  type ServerNotificationLevel,
  type SpeechModelStatus,
  type UpdateStatus,
  type VoiceLiveEvent,
  type VoiceModelStatus,
  type VoiceServerSettings,
  type VoiceStreamTranscript,
} from "@openbot/contracts/ipc";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import { AGENT_HIDDEN_ROUTES } from "@openbot/contracts/team-protocol/agent-hidden-v1";
import { AGENT_TASKS_CAPABILITY, AGENT_TASKS_ROUTES } from "@openbot/contracts/team-protocol/agent-tasks-v1";
import {
  CHANNEL_THREADS_CAPABILITY,
  CHANNEL_THREADS_ROUTES,
} from "@openbot/contracts/team-protocol/channel-threads-v1";
import { CHANNEL_ROUTES } from "@openbot/contracts/team-protocol/channels-v1";
import {
  AGENT_HIDDEN_WORK_CAPABILITY,
  TEAM_CHANNEL_ATTENTION_CAPABILITY,
} from "@openbot/contracts/team-protocol/current";
import type { MachineAlertEvent } from "@openbot/contracts/team-protocol/machine-resources-v1";
import { NOTIFICATION_RULES_CAPABILITY } from "@openbot/contracts/team-protocol/notification-rules-v1";
import type { SpokenReplyEvent } from "@openbot/contracts/team-protocol/spoken-reply-v1";
import {
  AGENTS_SYNC_COLLECTION,
  HIDDEN_AGENTS_SYNC_COLLECTION,
  SIDEBAR_LAYOUT_SYNC_COLLECTION,
  SIDEBAR_PINS_SYNC_COLLECTION,
} from "@openbot/contracts/team-protocol/sync-collections";
import type { AppFormat, AppTranslate } from "@openbot/i18n";
import { redactText } from "@openbot/logging";
import {
  type AgentNotificationChannel,
  agentEventAgentId,
  agentEventCanNotify,
  agentEventNeedsUser,
  agentEventRequestThread,
  notificationForAgentEvent,
  notificationForRequestReminder,
  notificationForUsageLimit,
  notificationRequestKey,
  notificationsShareChat,
  settledRequestKeys,
  teammateTurnCompleted,
} from "@openbot/team-client/agent-notifications";
import {
  channelReplyNotifications,
  eventChannelIn,
  newChannelReplies,
  newChannelStops,
  withSideThreadSummaries,
} from "@openbot/team-client/channel-notifications";
import { decodeChannelThreadPage, readChannelThreadPages } from "@openbot/team-client/channel-thread-pages";
import { notificationRulesAllow, notificationTargetMuted } from "@openbot/team-client/notification-rules";
import type { RequestReminder } from "@openbot/team-client/request-reminders";
import { TeammateQuestionHold } from "@openbot/team-client/teammate-question-hold";
import { BrowserWindow, type NativeImage, Notification } from "electron";
import { isNoUpdateAnswer } from "../backend/agent/routine-quiet-runs";
import type { AgentService } from "../backend/agent-service";
import { runCauseEffect } from "../backend/effect-boundary";
import type { WorkflowNotice } from "../backend/workflows/workflows";
import type { AgentPictureLookup } from "./agent-notification-pictures";
import type { HostAnalytics } from "./analytics";
import {
  closeRetainedNotification,
  desktopAgentEventLevel,
  desktopRulesAgentEventLevel,
  forgetRetainedNotifications,
  type NotificationChat,
  RETAINED_NOTIFICATION_LIMIT,
  releaseWhenNotificationGone,
  showRetainedNotification,
} from "./desktop-notifications";
import type { HostService } from "./host-service";
import { withLocalHostSummary } from "./ipc/team-handlers";
import {
  decodeAgentSummaries,
  decodeHiddenAgentsFromHost,
  decodeRemoteTaskConversation,
} from "./remote-agent-decoding";
import type { RemoteServerManager } from "./remote-server-manager";
import { sendToRenderer } from "./renderer-ipc";
import { workflowNoticeText } from "./workflow-notice-text";

type NotifyLevel = (
  agentLevels: ReadonlyMap<string, ServerNotificationLevel> | null,
  hiddenAgentIds?: ReadonlySet<string> | null,
  channelId?: string | null,
) => ServerNotificationLevel | null;

interface ShownReminder {
  keys: Set<string>;
  notification: Notification | null;
}

export interface RendererForwarderDependencies {
  getMainWindow: () => BrowserWindow | null;
  getSecondaryWindows: () => BrowserWindow[];
  chatWindowTarget: (window: BrowserWindow) => ChatWindowTarget | null;
  getAgentService: () => Pick<AgentService, "listAgents" | "listHiddenAgents"> | null;
  getHostService: () => HostService | null;
  getHostAnalytics: () => HostAnalytics | null;
  getRemoteServerManager: () => Pick<
    RemoteServerManager,
    | "localServerGone"
    | "activeServerId"
    | "list"
    | "request"
    | "readAgentConversationPage"
    | "notificationLevels"
    | "cachedNotificationLevels"
    | "knownNotificationLevels"
    | "knownNotificationRules"
    | "notificationRules"
    | "supportsCapability"
    | "sync"
  > | null;
  ownAgentNotificationLevels: () => ReadonlyMap<string, ServerNotificationLevel>;
  ownNotificationRules: () => NotificationRules | null;
  showMainWindow: (window: BrowserWindow) => void;
  getTranslate: () => AppTranslate;
  getFormat: () => AppFormat;
  desktopNotificationsEnabled: () => boolean;
  notificationPreviewEnabled: () => boolean;
  agentPicture: AgentPictureLookup;
}

const ANSWER_LOOKUP_LIMIT = 20;
const SELECTED_SERVER_EVENTS: ReadonlySet<AgentEvent["type"]> = new Set([
  "conversation-page",
  "conversation-invalidated",
  "channels-changed",
  "waits-changed",
  "usage-changed",
  "thread-turn-completed",
  "sidebar-pins-changed",
  "sidebar-layout-changed",
  "hidden-agents-changed",
]);
const SIDEBAR_LIST_EVENTS: ReadonlySet<AgentEvent["type"]> = new Set([
  "agents-changed",
  "hidden-agents-changed",
  "sidebar-layout-changed",
  "sidebar-pins-changed",
]);
const SIDEBAR_LIST_COLLECTIONS: ReadonlySet<string> = new Set([
  AGENTS_SYNC_COLLECTION.name,
  HIDDEN_AGENTS_SYNC_COLLECTION.name,
  SIDEBAR_LAYOUT_SYNC_COLLECTION.name,
  SIDEBAR_PINS_SYNC_COLLECTION.name,
]);
const WORKFLOW_NOTICE_LENGTH = 200;
const CHANNEL_READ_GAP_MS = 250;

function agentNotification(
  { title, body }: { title: string; body: string },
  picture: NativeImage | null | undefined,
): Notification {
  return new Notification({ title, body, ...(picture ? { icon: picture } : {}) });
}

export function createRendererForwarders({
  getMainWindow,
  getSecondaryWindows,
  chatWindowTarget,
  getAgentService,
  getHostService,
  getHostAnalytics,
  getRemoteServerManager,
  showMainWindow,
  getTranslate,
  getFormat,
  desktopNotificationsEnabled,
  notificationPreviewEnabled,
  agentPicture,
  ownAgentNotificationLevels,
  ownNotificationRules,
}: RendererForwarderDependencies) {
  function appWindows(): BrowserWindow[] {
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return [];
    return [window, ...getSecondaryWindows()];
  }

  function appFocused(window: BrowserWindow): boolean {
    return window.isFocused() || getSecondaryWindows().some((secondary) => secondary.isFocused());
  }

  function deliverAgentEvent(
    target: BrowserWindow,
    mainWindow: BrowserWindow,
    serverId: string,
    agentId: string | null,
    selectedServerEvent: boolean,
    activeServerId: string | null,
    listKey: string | null,
    scoped: { serverId: string; event: AgentEvent; bufferedLive?: boolean },
  ): void {
    const chat = agentId !== null || selectedServerEvent ? chatWindowTarget(target) : null;
    const showsConversation =
      agentId === null
        ? true
        : chat === null
          ? target === mainWindow
          : chat.serverId === serverId && chat.agentId === agentId;
    const showsServer = !selectedServerEvent
      ? true
      : chat !== null
        ? chat.serverId === serverId
        : target !== mainWindow || activeServerId === serverId;
    if (showsConversation && showsServer) {
      if (listKey) {
        sendNewestAfterLoad(target, listKey, () => sendToRenderer(target, IPC_ENDPOINTS.agent.scopedEvent, scoped));
      } else {
        sendToRenderer(target, IPC_ENDPOINTS.agent.scopedEvent, scoped);
      }
    } else if (listKey) {
      missedSends.get(target)?.delete(listKey);
    }
  }

  const missedSends = new WeakMap<BrowserWindow, Map<string, () => boolean>>();

  function sendNewestAfterLoad(window: BrowserWindow, key: string, send: () => boolean): void {
    if (send()) {
      missedSends.get(window)?.delete(key);
      return;
    }
    if (window.isDestroyed() || window.webContents.isDestroyed() || !window.webContents.isLoadingMainFrame()) return;
    const waiting = missedSends.get(window);
    if (waiting) {
      waiting.set(key, send);
      return;
    }
    const missed = new Map([[key, send]]);
    missedSends.set(window, missed);
    window.webContents.once("did-stop-loading", () => {
      missedSends.delete(window);
      for (const [missedKey, missedSend] of missed) sendNewestAfterLoad(window, missedKey, missedSend);
    });
  }

  function forwardAgentEvent(serverId: string, event: AgentEvent, bufferedLive = false): void {
    if (serverId === LOCAL_SERVER_ID) getHostAnalytics()?.handleAgentEvent(event);
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return;
    const scoped = bufferedLive ? { serverId, event, bufferedLive } : { serverId, event };
    const agentId = conversationAgentId(event);
    const selectedServerEvent = SELECTED_SERVER_EVENTS.has(event.type);
    const activeServerId = selectedServerEvent ? (getRemoteServerManager()?.activeServerId ?? LOCAL_SERVER_ID) : null;
    const listKey = SIDEBAR_LIST_EVENTS.has(event.type) ? `${serverId}\n${event.type}` : null;
    deliverAgentEvent(window, window, serverId, agentId, selectedServerEvent, activeServerId, listKey, scoped);
    const secondary = getSecondaryWindows();
    if (secondary.length > 0) {
      for (const target of secondary) {
        deliverAgentEvent(target, window, serverId, agentId, selectedServerEvent, activeServerId, listKey, scoped);
      }
    }
    if (event.type === "browser-changed" && serverId !== LOCAL_SERVER_ID) {
      forwardBrowserDisplayState(serverId, { tabs: event.tabs, activeTabId: event.activeTabId });
    }
    if (event.type !== "conversation-delta" && event.type !== "turn-progress") {
      void notifyAgentEvent(serverId, event).catch(() => undefined);
    }
    if (event.type === "channels-changed") refreshChannels(serverId);
  }

  const channelLists = new Map<string, ChannelSummary[]>();
  const channelReads = new Map<string, boolean>();
  let localStopsSince = new Date().toISOString();
  const channelNotifications = new Map<string, Notification>();
  const chatNotifications = new Map<string, Set<Notification>>();

  function chatKey(serverId: string, chat: NotificationChat): string {
    return "channelId" in chat ? `${serverId}\nchannel:${chat.channelId}` : `${serverId}\nagent:${chat.agentId}`;
  }

  function trackChatNotification(serverId: string, chat: NotificationChat, notification: Notification): void {
    const key = chatKey(serverId, chat);
    const shown = chatNotifications.get(key) ?? new Set<Notification>();
    chatNotifications.set(key, shown);
    shown.add(notification);
    for (const oldest of shown) {
      if (shown.size <= RETAINED_NOTIFICATION_LIMIT) break;
      shown.delete(oldest);
    }
    const release = () => {
      shown.delete(notification);
      if (shown.size === 0 && chatNotifications.get(key) === shown) chatNotifications.delete(key);
    };
    releaseWhenNotificationGone(notification, release);
  }

  function closeChatNotifications(serverId: string, chat: NotificationChat): void {
    const window = getMainWindow();
    if (!window || window.isDestroyed() || !appFocused(window)) return;
    const key = chatKey(serverId, chat);
    const shown = chatNotifications.get(key);
    if (!shown) return;
    chatNotifications.delete(key);
    for (const notification of shown) closeRetainedNotification(notification);
  }

  function clearShownNotifications(clearNotificationHistory: () => void): void {
    if (!forgetRetainedNotifications()) return;
    chatNotifications.clear();
    channelNotifications.clear();
    for (const [key, notification] of requestNotifications) if (notification) requestNotifications.delete(key);
    for (const reminder of shownReminders) if (reminder.notification) shownReminders.delete(reminder);
    clearNotificationHistory();
  }

  function replyLevel(serverId: string) {
    const server = getRemoteServerManager()
      ?.list()
      .find((candidate) => candidate.id === serverId);
    if (!desktopNotificationsEnabled() || !server || server.notificationsMuted) return null;
    return server.notificationLevel;
  }

  function knownSavedRules(serverId: string): NotificationRules | null {
    if (serverId === LOCAL_SERVER_ID) return ownNotificationRules();
    const known = getRemoteServerManager()?.knownNotificationRules(serverId);
    return known?.saved ? known : null;
  }

  function savedNotificationRules(serverId: string): NotificationRules | null | Promise<NotificationRules | null> {
    if (serverId === LOCAL_SERVER_ID) return ownNotificationRules();
    const remoteManager = getRemoteServerManager();
    if (!remoteManager?.supportsCapability(serverId, NOTIFICATION_RULES_CAPABILITY)) return null;
    const known = remoteManager.knownNotificationRules(serverId);
    if (known) return known.saved ? known : null;
    return runCauseEffect(remoteManager.notificationRules(serverId)).then(
      (rules) => (rules.saved ? rules : null),
      () => null,
    );
  }

  function refreshChannels(serverId: string): void {
    const level = replyLevel(serverId);
    if (level !== "all" && (level === null || !knownSavedRules(serverId))) {
      channelLists.delete(serverId);
      if (serverId === LOCAL_SERVER_ID) localStopsSince = new Date().toISOString();
      if (level !== null) void Promise.resolve(savedNotificationRules(serverId)).catch(() => undefined);
      return;
    }
    if (channelReads.has(serverId)) {
      channelReads.set(serverId, true);
      return;
    }
    channelReads.set(serverId, false);
    void (async () => {
      do {
        channelReads.set(serverId, false);
        const startedAt = Date.now();
        const next = await readChannels(serverId);
        if (next) await notifyChannelReplies(serverId, next);
        const gap = CHANNEL_READ_GAP_MS - (Date.now() - startedAt);
        if (channelReads.get(serverId) && gap > 0) await delay(gap, undefined, { ref: false });
      } while (channelReads.get(serverId));
    })()
      .catch(() => undefined)
      .finally(() => channelReads.delete(serverId));
  }

  async function readChannels(serverId: string): Promise<ChannelSummary[] | null> {
    if (serverId === LOCAL_SERVER_ID) {
      const host = getHostService();
      return host ? withSideThreadSummaries(host.listChannels(), host.listChannelThreads()) : null;
    }
    const remoteManager = getRemoteServerManager();
    const server = remoteManager?.list().find((candidate) => candidate.id === serverId);
    if (!remoteManager || !server?.compatibility?.capabilities.includes(TEAM_CHANNEL_ATTENTION_CAPABILITY)) return null;
    const channels =
      remoteManager.sync.channels.values(serverId) ??
      (await runCauseEffect(remoteManager.request(serverId, CHANNEL_ROUTES.list, decodeChannelSummaries)));
    if (!server.compatibility.capabilities.includes(CHANNEL_THREADS_CAPABILITY)) return channels;
    const threads = await readChannelThreadPages((body) =>
      runCauseEffect(
        remoteManager.request(serverId, CHANNEL_THREADS_ROUTES.list, decodeChannelThreadPage, { method: "POST", body }),
      ),
    );
    return withSideThreadSummaries(channels, threads);
  }

  async function notifyChannelReplies(serverId: string, next: ChannelSummary[]): Promise<void> {
    const previous = channelLists.get(serverId) ?? null;
    channelLists.set(serverId, next);
    if (!Notification.isSupported()) return;
    const stopsSince = serverId === LOCAL_SERVER_ID ? localStopsSince : null;
    const level = () => {
      const window = getMainWindow();
      if (!window || window.isDestroyed() || appFocused(window)) return null;
      return replyLevel(serverId);
    };
    if (level() === null) return;
    if (newChannelReplies(previous, next).length === 0 && newChannelStops(previous, next, stopsSince).length === 0)
      return;
    const rulesLookup = savedNotificationRules(serverId);
    const rules = rulesLookup instanceof Promise ? await rulesLookup : rulesLookup;
    if (!rules && level() !== "all") return;
    const agentLookup = notificationAgents(serverId);
    const agents = agentLookup instanceof Promise ? await agentLookup : agentLookup;
    const levelLookup = rules ? null : agentNotificationLevels(serverId);
    const agentLevels = levelLookup instanceof Promise ? await levelLookup : levelLookup;
    const current = level();
    if (!current) return;
    const now = Date.now();
    const replies = channelReplyNotifications(previous, next, {
      agents,
      translate: getTranslate(),
      level: rules ? "all" : current,
      agentLevels,
      redact: notificationPreviewEnabled() ? redactText : null,
      stopsSince,
      allows:
        rules &&
        ((agentId, channelId) =>
          notificationRulesAllow(rules, { kind: "channel", agentId, channelId }, "computer", now)),
    });
    const lookups = agentPictures(
      serverId,
      agents,
      replies.map((reply) => reply.agentId),
    );
    const pictures = lookups instanceof Promise ? await lookups : lookups;
    if (level() === null) return;
    for (const reply of replies) {
      const channelId = reply.sideThreadId ?? reply.channelId;
      const key = `${serverId}\n${channelId}`;
      const notification = agentNotification(reply, pictures.get(reply.agentId));
      const shown = channelNotifications.get(key);
      if (shown) closeRetainedNotification(shown);
      channelNotifications.set(key, notification);
      const release = () => {
        if (channelNotifications.get(key) === notification) channelNotifications.delete(key);
      };
      releaseWhenNotificationGone(notification, release);
      notification.on("click", () => {
        const window = getMainWindow();
        if (!window || window.isDestroyed()) return;
        showMainWindow(window);
        sendToRenderer(window, IPC_ENDPOINTS.notifications.opened, {
          serverId,
          agentId: reply.agentId,
          threadId: null,
          channelId,
        });
      });
      trackChatNotification(serverId, { channelId }, notification);
      showRetainedNotification(notification);
    }
  }

  function eventChannel(
    serverId: string,
    event: AgentEvent,
  ): AgentNotificationChannel | null | Promise<AgentNotificationChannel | null> {
    const threadId = agentEventRequestThread(event);
    if (threadId === null) return null;
    if (serverId === LOCAL_SERVER_ID) return getHostService()?.channelForThread(threadId) ?? null;
    const cached = eventChannelIn(channelLists.get(serverId) ?? [], threadId);
    if (cached) return cached;
    return readChannels(serverId)
      .catch(() => null)
      .then((channels) => (channels ? eventChannelIn(channels, threadId) : null));
  }

  function agentPictures(
    serverId: string,
    agents: readonly ClientAgentSummary[],
    agentIds: readonly string[],
  ): Map<string, NativeImage | null> | Promise<Map<string, NativeImage | null>> {
    const lookups = [...new Set(agentIds)].map(
      (agentId) =>
        [
          agentId,
          agentPicture(
            serverId,
            agents.find((agent) => agent.id === agentId),
          ),
        ] as const,
    );
    const ready = new Map<string, NativeImage | null>();
    for (const [agentId, lookup] of lookups) if (!(lookup instanceof Promise)) ready.set(agentId, lookup);
    if (ready.size === lookups.length) return ready;
    return Promise.all(lookups.map(async ([agentId, lookup]) => [agentId, await lookup] as const)).then(
      (pictures) => new Map(pictures),
    );
  }

  const remoteAgents = new Map<string, ClientAgentSummary[]>();

  function notificationAgents(serverId: string): ClientAgentSummary[] | Promise<ClientAgentSummary[]> {
    if (serverId === LOCAL_SERVER_ID) return getAgentService()?.listAgents() ?? [];
    const remoteManager = getRemoteServerManager();
    if (!remoteManager) return [];
    const synced = remoteManager.sync.agents.values(serverId);
    if (synced) {
      remoteAgents.set(serverId, synced);
      return synced;
    }
    return runCauseEffect(remoteManager.request(serverId, TEAM_API_ROUTES.agents.all, decodeAgentSummaries)).then(
      (agents) => {
        remoteAgents.set(serverId, agents);
        return agents;
      },
      () => remoteAgents.get(serverId) ?? [],
    );
  }

  function agentNotificationLevels(
    serverId: string,
  ): ReadonlyMap<string, ServerNotificationLevel> | Promise<ReadonlyMap<string, ServerNotificationLevel>> {
    if (serverId === LOCAL_SERVER_ID) return ownAgentNotificationLevels();
    const remoteManager = getRemoteServerManager();
    if (!remoteManager) return new Map();
    const known = remoteManager.knownNotificationLevels(serverId);
    if (known) return agentNotificationLevelMap(known);
    return runCauseEffect(remoteManager.notificationLevels(serverId)).then(agentNotificationLevelMap, () =>
      agentNotificationLevelMap(remoteManager.cachedNotificationLevels(serverId)),
    );
  }

  function userHiddenAgentIds(serverId: string): ReadonlySet<string> | Promise<ReadonlySet<string>> {
    const ids = (snapshot: HiddenAgentsSnapshot | undefined) =>
      new Set(snapshot?.agents.map((agent) => agent.agentId) ?? []);
    if (serverId === LOCAL_SERVER_ID) return ids(getAgentService()?.listHiddenAgents());
    const remoteManager = getRemoteServerManager();
    if (!remoteManager?.supportsCapability(serverId, AGENT_HIDDEN_WORK_CAPABILITY)) return ids(undefined);
    return runCauseEffect(
      remoteManager.request(serverId, AGENT_HIDDEN_ROUTES.read, decodeHiddenAgentsFromHost, {
        method: "POST",
        body: {},
      }),
    ).then(ids, () => ids(undefined));
  }

  const requestNotifications = new Map<string, Notification | null>();

  const teammateQuestions = new TeammateQuestionHold();

  const shownReminders = new Set<ShownReminder>();

  function withdrawReminder(key: string, current: ShownReminder | null = null): void {
    for (const reminder of shownReminders) {
      if (reminder === current || !reminder.keys.delete(key) || reminder.keys.size > 0) continue;
      shownReminders.delete(reminder);
      if (reminder.notification) closeRetainedNotification(reminder.notification);
    }
  }

  function withdrawRequestNotification(key: string): void {
    withdrawReminder(key);
    if (!requestNotifications.has(key)) return;
    const notification = requestNotifications.get(key);
    requestNotifications.delete(key);
    if (notification) closeRetainedNotification(notification);
  }

  function withdrawResolvedNotification(serverId: string, event: AgentEvent): void {
    if (event.type !== "agent-input-resolved" && event.type !== "browser-takeover-resolved") return;
    const key = notificationRequestKey(serverId, event);
    if (key) withdrawRequestNotification(key);
  }

  function withdrawSettledNotifications(serverId: string, snapshot: AgentRuntimeSnapshot): void {
    teammateQuestions.synced(serverId, snapshot);
    const reminded = [...shownReminders].flatMap((reminder) => [...reminder.keys]);
    for (const key of settledRequestKeys(serverId, snapshot, new Set([...requestNotifications.keys(), ...reminded])))
      withdrawRequestNotification(key);
  }

  async function notifyAgentEvent(serverId: string, received: AgentEvent, summary?: string): Promise<void> {
    if (received.type === "follow-ups-changed") {
      if (!received.alert || !replyLevel(serverId)) return;
      const rules = await savedNotificationRules(serverId);
      const level = replyLevel(serverId);
      const current = getMainWindow();
      if (!level || !current || current.isDestroyed()) return;
      if (
        rules
          ? !notificationRulesAllow(rules, { kind: "workflow", agentId: null, channelId: null }, "computer", Date.now())
          : level !== "all"
      )
        return;
      if (current.isFocused()) {
        sendToRenderer(current, IPC_ENDPOINTS.notifications.followUpsNotice, { serverId });
        return;
      }
      if (!Notification.isSupported() || appFocused(current)) return;
      const translate = getTranslate();
      const notification = new Notification({
        title: translate("followUps.title"),
        body: translate("followUps.alert"),
      });
      notification.on("click", () => {
        const main = getMainWindow();
        if (!main || main.isDestroyed()) return;
        showMainWindow(main);
        sendToRenderer(main, IPC_ENDPOINTS.notifications.followUpsOpened, { serverId });
      });
      showRetainedNotification(notification);
      return;
    }
    withdrawResolvedNotification(serverId, received);
    if (received.type === "runtime-snapshot" && serverId === LOCAL_SERVER_ID)
      teammateQuestions.synced(serverId, received.snapshot);
    if (
      teammateQuestions.holds(
        serverId,
        received,
        (question) => void notifyAgentEvent(serverId, question).catch(() => undefined),
      )
    )
      return;
    if (teammateTurnCompleted(received)) return;
    const sideThread = received.type === "thread-turn-completed" && !received.routine;
    const taskId = received.type === "thread-turn-completed" ? received.taskId : null;
    const event = received.type === "thread-turn-completed" ? received.turn : received;
    if (!agentEventCanNotify(event) && event.type !== "usage-limit-reached" && event.type !== "subagent-failed") return;
    if (sideThread && teammateTurnCompleted(event)) return;
    const shownServer = () => {
      const window = getMainWindow();
      if (!window || window.isDestroyed() || appFocused(window)) return undefined;
      return getRemoteServerManager()
        ?.list()
        .find((candidate) => candidate.id === serverId);
    };
    if (!shownServer() || !desktopNotificationsEnabled() || !Notification.isSupported()) return;
    const rulesLookup = savedNotificationRules(serverId);
    const rules = rulesLookup instanceof Promise ? await rulesLookup : rulesLookup;
    if (sideThread && !rules) return;
    const notifyLevel: NotifyLevel = (agentLevels, hiddenAgentIds = null, channelId = null) => {
      const server = shownServer();
      if (!server) return null;
      return rules
        ? desktopRulesAgentEventLevel(event, server, desktopNotificationsEnabled(), rules, {
            now: Date.now(),
            channelId,
            hiddenAgentIds,
            sideThread,
          })
        : desktopAgentEventLevel(event, server, desktopNotificationsEnabled(), agentLevels, hiddenAgentIds);
    };
    const agentId = event.type === "usage-limit-reached" ? null : agentEventAgentId(event);
    const mostOpen = agentId === null ? null : new Map([[agentId, "all" as const]]);
    if (!rules && !notifyLevel(mostOpen)) return;
    const requestKey = notificationRequestKey(serverId, event);
    if (!requestKey) return showAgentNotification(serverId, event, notifyLevel, null, taskId, rules !== null, summary);
    if (!requestNotifications.has(requestKey)) requestNotifications.set(requestKey, null);
    try {
      await showAgentNotification(serverId, event, notifyLevel, requestKey, null, rules !== null);
    } finally {
      if (requestNotifications.get(requestKey) === null) requestNotifications.delete(requestKey);
    }
  }

  async function showAgentNotification(
    serverId: string,
    event: AgentEvent,
    notifyLevel: NotifyLevel,
    requestKey: string | null,
    routineTaskId: string | null,
    byRules: boolean,
    summary?: string,
  ): Promise<void> {
    const preview = notificationPreviewEnabled();
    const answer =
      preview && summary === undefined && event.type === "turn-completed" && event.status === "completed"
        ? routineTaskId
          ? routineTurnAnswer(serverId, event.agentId, routineTaskId, event.turnId)
          : turnAnswer(serverId, event.agentId, event.turnId)
        : null;
    const agentLookup = notificationAgents(serverId);
    const agents = agentLookup instanceof Promise ? await agentLookup : agentLookup;
    const reply = summary ?? (answer ? await answer : null);
    const lookup = eventChannel(serverId, event);
    const channel = lookup instanceof Promise ? await lookup : lookup;
    const levelLookup = byRules ? null : agentNotificationLevels(serverId);
    const levels = levelLookup instanceof Promise ? await levelLookup : levelLookup;
    const channelId = channel?.id ?? null;
    const open = notifyLevel(levels, null, channelId);
    const hiddenLookup =
      open === "all" &&
      event.type !== "usage-limit-reached" &&
      (!agentEventNeedsUser(event) || (byRules && event.type === "routine-paused"))
        ? userHiddenAgentIds(serverId)
        : null;
    const level =
      hiddenLookup === null
        ? open
        : notifyLevel(levels, hiddenLookup instanceof Promise ? await hiddenLookup : hiddenLookup, channelId);
    const content = !level
      ? null
      : event.type === "usage-limit-reached"
        ? notificationForUsageLimit(event, agents, getTranslate(), getFormat(), level)
        : notificationForAgentEvent(
            event,
            agents,
            getTranslate(),
            level,
            preview && notificationPreviewEnabled() ? { reply, redact: redactText } : null,
            channel,
          );
    if (!content) return;
    const pictureLookup = agentPicture(
      serverId,
      agents.find((agent) => agent.id === content.agentId),
    );
    const picture = pictureLookup instanceof Promise ? await pictureLookup : pictureLookup;
    if (!notifyLevel(levels, null, channelId) || (requestKey && !requestNotifications.has(requestKey))) return;
    const openedChannelId = content.channelId && (channel?.sideThreadId ?? content.channelId);
    const notification = agentNotification(content, picture);
    if (requestKey) {
      const previous = requestNotifications.get(requestKey);
      if (previous) closeRetainedNotification(previous);
      requestNotifications.set(requestKey, notification);
      for (const oldest of requestNotifications.keys()) {
        if (requestNotifications.size <= RETAINED_NOTIFICATION_LIMIT) break;
        requestNotifications.delete(oldest);
      }
      const release = () => {
        if (requestNotifications.get(requestKey) === notification) requestNotifications.delete(requestKey);
      };
      releaseWhenNotificationGone(notification, release);
    }
    notification.on("click", () => {
      const current = getMainWindow();
      if (!current || current.isDestroyed()) return;
      showMainWindow(current);
      sendToRenderer(current, IPC_ENDPOINTS.notifications.opened, {
        serverId,
        agentId: content.agentId,
        threadId: content.threadId,
        ...(openedChannelId ? { channelId: openedChannelId } : {}),
      });
    });
    const ownThreadId = agents.find((agent) => agent.id === content.agentId)?.threadId ?? null;
    if (openedChannelId) trackChatNotification(serverId, { channelId: openedChannelId }, notification);
    else if (ownThreadId === content.threadId || (!routineTaskId && ownThreadId === null))
      trackChatNotification(serverId, { agentId: content.agentId }, notification);
    showRetainedNotification(notification);
  }

  async function notifyRequestReminder(reminder: RequestReminder): Promise<void> {
    const { serverId } = reminder;
    const shownServer = () => {
      const window = getMainWindow();
      if (!window || window.isDestroyed() || appFocused(window) || !Notification.isSupported()) return undefined;
      return getRemoteServerManager()
        ?.list()
        .find((candidate) => candidate.id === serverId);
    };
    if (!shownServer() || !desktopNotificationsEnabled()) return;
    const waiting = reminder.requests.flatMap(({ key, request }) =>
      request.type === "provider-sign-in-wait" ? [] : [{ key, request }],
    );
    if (waiting.length === 0) return;
    const shown: ShownReminder = { keys: new Set(waiting.map(({ key }) => key)), notification: null };
    shownReminders.add(shown);
    try {
      const [rules, agents, agentLevels, channels] = await Promise.all([
        savedNotificationRules(serverId),
        notificationAgents(serverId),
        agentNotificationLevels(serverId),
        Promise.all(waiting.map(({ request }) => eventChannel(serverId, request))),
      ]);
      const pictures = await agentPictures(
        serverId,
        agents,
        waiting.flatMap(({ request }) => agentEventAgentId(request) ?? []),
      );
      const server = shownServer();
      const enabled = desktopNotificationsEnabled();
      const now = Date.now();
      const translate = getTranslate();
      const preview = notificationPreviewEnabled() ? { reply: null, redact: redactText } : null;
      const allowed = waiting.flatMap(({ key, request }, index) => {
        const channel = channels[index] ?? null;
        const agentId = agentEventAgentId(request);
        const channelId = channel?.id ?? null;
        const level = rules
          ? notificationTargetMuted(rules, { agentId, channelId }, now)
            ? null
            : desktopRulesAgentEventLevel(request, server, enabled, rules, { now, channelId })
          : desktopAgentEventLevel(request, server, enabled, agentLevels);
        const content = level && notificationForAgentEvent(request, agents, translate, level, preview, channel);
        return content && shown.keys.has(key) ? [{ key, content, channel }] : [];
      });
      const [oldest] = allowed;
      const content = notificationForRequestReminder(
        allowed.map((request) => request.content),
        agents,
        translate,
      );
      if (!oldest || !content) return;
      for (const { key } of allowed) {
        const first = requestNotifications.get(key);
        if (first) closeRetainedNotification(first);
        requestNotifications.delete(key);
        withdrawReminder(key, shown);
      }
      shown.keys = new Set(allowed.map(({ key }) => key));
      const oneAgent = allowed.every((request) => request.content.agentId === content.agentId);
      const notification = agentNotification(content, oneAgent ? pictures.get(content.agentId) : null);
      shown.notification = notification;
      releaseWhenNotificationGone(notification, () => shownReminders.delete(shown));
      const openedChannelId = content.channelId && (oldest.channel?.sideThreadId ?? content.channelId);
      notification.on("click", () => {
        const current = getMainWindow();
        if (!current || current.isDestroyed()) return;
        getHostAnalytics()?.handleRequestReminder("opened", "computer", reminder);
        showMainWindow(current);
        sendToRenderer(current, IPC_ENDPOINTS.notifications.opened, {
          serverId,
          agentId: content.agentId,
          threadId: content.threadId,
          ...(openedChannelId ? { channelId: openedChannelId } : {}),
        });
      });
      const ownThreadId = agents.find((agent) => agent.id === content.agentId)?.threadId ?? null;
      if (notificationsShareChat(allowed.map((request) => request.content))) {
        if (openedChannelId) trackChatNotification(serverId, { channelId: openedChannelId }, notification);
        else if (ownThreadId === null || ownThreadId === content.threadId)
          trackChatNotification(serverId, { agentId: content.agentId }, notification);
      }
      showRetainedNotification(notification);
      getHostAnalytics()?.handleRequestReminder("sent", "computer", reminder);
    } finally {
      if (!shown.notification) shownReminders.delete(shown);
    }
  }

  async function turnAnswer(serverId: string, agentId: string, turnId: string): Promise<string | null> {
    const page =
      serverId === LOCAL_SERVER_ID
        ? getHostService()?.readAgentConversationPage(agentId, { type: "latest" }, ANSWER_LOOKUP_LIMIT)
        : getRemoteServerManager()?.readAgentConversationPage(
            agentId,
            { type: "latest" },
            ANSWER_LOOKUP_LIMIT,
            serverId,
          );
    if (!page) return null;
    const loaded = await runCauseEffect(page).catch(() => null);
    const answer = loaded && latestTurnAnswer(loaded.messages, turnId)?.text;
    return answer && !isNoUpdateAnswer(answer) ? answer : null;
  }

  function routineTurnAnswer(
    serverId: string,
    agentId: string,
    taskId: string,
    turnId: string,
  ): string | null | Promise<string | null> {
    const answerOf = (snapshot: ConversationSnapshot | undefined) => {
      const answer = snapshot && latestTurnAnswer(snapshot.messages, turnId)?.text;
      return answer && !isNoUpdateAnswer(answer) ? answer : null;
    };
    if (serverId !== LOCAL_SERVER_ID) {
      const remoteManager = getRemoteServerManager();
      if (!remoteManager?.supportsCapability(serverId, AGENT_TASKS_CAPABILITY)) return null;
      return runCauseEffect(
        remoteManager.request(serverId, AGENT_TASKS_ROUTES.read, decodeRemoteTaskConversation, {
          method: "POST",
          body: { agentId, taskId },
        }),
      ).then(answerOf, () => null);
    }
    try {
      return answerOf(getHostService()?.readAgentTask(agentId, taskId));
    } catch {
      return null;
    }
  }

  function forwardWorkflowNotice(notice: WorkflowNotice): void {
    if (getRemoteServerManager()?.localServerGone || !desktopNotificationsEnabled()) return;
    const rules = ownNotificationRules();
    const target = {
      kind: notice.kind === "output" ? ("workflow" as const) : notice.kind,
      agentId: null,
      channelId: null,
    };
    if (rules && !notificationRulesAllow(rules, target, "computer", Date.now())) return;
    const translate = getTranslate();
    const preview = notificationPreviewEnabled() ? redactText(notice.text).trim() : "";
    const fallback = workflowNoticeText(translate, notice.kind);
    const body =
      preview.length > WORKFLOW_NOTICE_LENGTH
        ? `${preview.slice(0, WORKFLOW_NOTICE_LENGTH - 1)}…`
        : preview || fallback;
    const notification = new Notification({ title: notice.workflowTitle, body });
    notification.on("click", () => {
      const current = getMainWindow();
      if (!current || current.isDestroyed()) return;
      showMainWindow(current);
      sendToRenderer(current, IPC_ENDPOINTS.notifications.workflowOpened, {
        serverId: LOCAL_SERVER_ID,
        workflowId: notice.workflowId,
      });
    });
    showRetainedNotification(notification);
  }

  const shownMachineAlerts = new Set<string>();

  function forwardMachineAlert(serverId: string, event: MachineAlertEvent): void {
    const key = `${serverId}\n${event.alertId}`;
    if (shownMachineAlerts.has(key)) return;
    shownMachineAlerts.add(key);
    for (const oldest of shownMachineAlerts) {
      if (shownMachineAlerts.size <= RETAINED_NOTIFICATION_LIMIT) break;
      shownMachineAlerts.delete(oldest);
    }
    if (!desktopNotificationsEnabled() || !Notification.isSupported()) return;
    const remote = getRemoteServerManager()
      ?.list()
      .find((server) => server.id === serverId);
    if (remote?.notificationsMuted || remote?.notificationLevel === "nothing") return;
    const name =
      serverId === LOCAL_SERVER_ID
        ? (getHostService()?.getStatus().serverName ?? remote?.name ?? hostname())
        : remote?.name;
    if (!name) return;
    const translate = getTranslate();
    const { percent } = getFormat();
    const params = { server: name, percent: percent(event.percent / 100), level: percent(event.level / 100) };
    const title =
      event.metric === "disk"
        ? translate("notification.machineAlert.disk", params)
        : event.metric === "memory"
          ? translate("notification.machineAlert.memory", params)
          : translate("notification.machineAlert.cpu", params);
    const notification = new Notification({ title, body: translate("notification.machineAlert.body", params) });
    notification.on("click", () => {
      const current = getMainWindow();
      if (current && !current.isDestroyed()) showMainWindow(current);
    });
    showRetainedNotification(notification);
  }

  function isBrowserOverlayWindow(window: BrowserWindow): boolean {
    if (window.isDestroyed()) return false;
    const contents = window.webContents;
    if (!contents || contents.isDestroyed()) return false;
    const url = typeof contents.getURL === "function" ? contents.getURL() : "";
    if (url.length === 0) return false;
    const query = url.indexOf("?");
    const hash = url.indexOf("#");
    const end = query === -1 ? (hash === -1 ? url.length : hash) : hash === -1 ? query : Math.min(query, hash);
    const path = end === url.length ? url : url.slice(0, end);
    return path.endsWith("/browser-pip.html") || path.endsWith("/browser-window.html");
  }

  function forwardBrowserDisplayState(serverId: string, state: BrowserDisplayState): void {
    if (serverId !== (getRemoteServerManager()?.activeServerId ?? LOCAL_SERVER_ID)) return;
    const main = getMainWindow();
    const aliveMain = main && !main.isDestroyed() ? main : null;
    const secondary = aliveMain ? getSecondaryWindows() : [];
    if (aliveMain) {
      sendToRenderer(aliveMain, IPC_ENDPOINTS.browser.displayState, state);
      for (const window of secondary) sendToRenderer(window, IPC_ENDPOINTS.browser.displayState, state);
    }
    for (const window of BrowserWindow.getAllWindows()) {
      if (window === aliveMain || (secondary.length > 0 && secondary.includes(window))) continue;
      if (isBrowserOverlayWindow(window)) sendToRenderer(window, IPC_ENDPOINTS.browser.displayState, state);
    }
  }

  function forwardUpdateStatus(status: UpdateStatus): void {
    for (const window of appWindows())
      sendNewestAfterLoad(window, "update", () => sendToRenderer(window, IPC_ENDPOINTS.update.event, status));
  }

  function forwardComputerUseState(state: import("@openbot/contracts/ipc").ComputerUseState): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.computerUse.stateChanged, state);
  }

  function forwardUpdatePreference(preference: import("@openbot/contracts/ipc").UpdatePreference): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.update.preference, preference);
  }

  function forwardVoiceModelStatus(status: VoiceModelStatus): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.voice.modelStatus, status);
  }

  function forwardGameEngineStatus(status: GameEngineStatus): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.gameStudio.engineStatus, status);
  }

  function forwardSpeechModelStatus(status: SpeechModelStatus): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.voice.speechModelStatus, status);
  }

  function forwardLocalSpeechModelStatus(status: SpeechModelStatus): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.voice.localSpeechModelStatus, status);
  }

  function forwardVoiceServerSettings(settings: VoiceServerSettings | null): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.voice.serverSettings, settings);
  }

  function forwardVoiceStreamTranscript(transcript: VoiceStreamTranscript): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.voice.streamTranscript, transcript);
  }

  function forwardVoiceLiveEvent(event: VoiceLiveEvent, memberId: string | null = null): void {
    if (memberId !== null) return;
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.voice.liveEvent, event);
  }

  function forwardGeminiLiveEvent(event: GeminiLiveEvent, memberId: string | null = null): void {
    if (memberId !== null) return;
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.voice.geminiLiveEvent, event);
  }

  function forwardSpokenReply(serverId: string, event: SpokenReplyEvent): void {
    for (const window of appWindows())
      sendToRenderer(window, IPC_ENDPOINTS.voice.spokenReplyEvent, { serverId, event });
  }

  function forwardLayeredVoiceEvent(event: LayeredVoiceEvent, memberId: string | null = null): void {
    if (memberId !== null) return;
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.voice.layeredVoiceEvent, event);
  }

  function forwardProviderRuntimeStatus(snapshot: import("@openbot/contracts/ipc").ProviderRuntimeSnapshot): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.providerRuntimes.event, snapshot);
  }

  function forwardGitHubConnectorStatus(status: import("@openbot/contracts/ipc").GitHubConnectorStatus): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.githubConnector.changed, status);
  }

  function forwardLinkAccountStatus(status: import("@openbot/contracts/ipc").LinkAccountStatus): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.linkAccount.changed, status);
  }

  function forwardNearWalletStatus(status: import("@openbot/contracts/ipc").NearWalletStatus): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.nearWallet.changed, status);
  }

  function forwardRunnersChanged(): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.runners.changed);
  }

  function forwardRunnerSshProgress(progress: import("@openbot/contracts/ipc").RunnerSshProgress): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.runners.sshProgress, progress);
  }

  function forwardOnePasswordConnectorStatus(
    status: import("@openbot/contracts/ipc").OnePasswordConnectorStatus,
  ): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.onePasswordConnector.changed, status);
  }

  function forwardBitwardenConnectorStatus(status: import("@openbot/contracts/ipc").BitwardenConnectorStatus): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.bitwardenConnector.changed, status);
  }
  function forwardPasswordManagerStatus(status: import("@openbot/contracts/ipc").PasswordManagerStatus): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.passwordManagers.changed, status);
  }

  function forwardVaultState(state: import("@openbot/contracts/ipc").VaultState): void {
    for (const window of appWindows()) sendToRenderer(window, IPC_ENDPOINTS.vault.changed, state);
  }

  function forwardHostStatus(status: import("@openbot/contracts/ipc").HostStatus): void {
    const remoteServers = getRemoteServerManager();
    const servers = remoteServers ? withLocalHostSummary(remoteServers.list(), status) : null;
    for (const target of appWindows()) {
      sendToRenderer(target, IPC_ENDPOINTS.host.event, status);
      if (servers) sendToRenderer(target, IPC_ENDPOINTS.servers.event, servers);
    }
  }

  function forwardRemoteDesktopSessions(sessions: import("@openbot/contracts/ipc").RemoteDesktopSession[]): void {
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return;
    sendToRenderer(window, IPC_ENDPOINTS.remoteDesktop.event, sessions);
  }

  function forwardServers(servers: import("@openbot/contracts/ipc").ServerSummary[]): void {
    const host = getHostService();
    const summaries = host ? withLocalHostSummary(servers, host.getStatus()) : servers;
    for (const target of appWindows()) sendToRenderer(target, IPC_ENDPOINTS.servers.event, summaries);
  }

  function forwardSyncChanged(serverId: string, name: string): void {
    for (const target of appWindows()) {
      const send = () => sendToRenderer(target, IPC_ENDPOINTS.agent.syncChanged, { serverId, name });
      if (SIDEBAR_LIST_COLLECTIONS.has(name)) sendNewestAfterLoad(target, `${serverId}\nsync:${name}`, send);
      else send();
    }
  }

  function forwardTeamPresence(
    serverId: string,
    snapshot: import("@openbot/contracts/ipc").TeamPresenceSnapshot,
  ): void {
    for (const target of appWindows()) {
      sendToRenderer(target, IPC_ENDPOINTS.servers.scopedPresence, { serverId, snapshot });
    }
  }

  function forwardDirectMessage(
    serverId: string,
    event: import("@openbot/contracts/ipc").DirectMessageRealtimeEvent,
  ): void {
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return;
    sendToRenderer(window, IPC_ENDPOINTS.servers.scopedDirectMessage, { serverId, event });
  }

  function forwardDirectTyping(
    serverId: string,
    event: import("@openbot/contracts/ipc").DirectTypingRealtimeEvent,
  ): void {
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return;
    sendToRenderer(window, IPC_ENDPOINTS.servers.scopedDirectTyping, { serverId, event });
  }

  function forwardAttachmentDownload(progress: import("@openbot/contracts/ipc").AttachmentDownloadProgress): void {
    for (const target of appWindows())
      sendToRenderer(target, IPC_ENDPOINTS.agentAttachments.attachmentDownload, progress);
  }

  function forwardAttachmentImportProgress(progress: import("@openbot/contracts/ipc").AttachmentImportProgress): void {
    for (const target of appWindows()) sendToRenderer(target, IPC_ENDPOINTS.attachmentImports.importProgress, progress);
  }

  function forwardInstanceTransferUploadProgress(
    progress: import("@openbot/contracts/ipc").InstanceTransferUploadProgress,
  ): void {
    for (const target of appWindows()) sendToRenderer(target, IPC_ENDPOINTS.instanceTransfer.uploadProgress, progress);
  }

  function forwardInstanceTransferDownloadProgress(
    progress: import("@openbot/contracts/ipc").InstanceTransferUploadProgress,
  ): void {
    for (const target of appWindows())
      sendToRenderer(target, IPC_ENDPOINTS.instanceTransfer.downloadProgress, progress);
  }

  function forwardOwnerTransfersChanged(): void {
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return;
    sendToRenderer(window, IPC_ENDPOINTS.auth.ownerTransfersChanged);
  }

  function forwardExtensionSignInRequestsChanged(): void {
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return;
    sendToRenderer(window, IPC_ENDPOINTS.auth.extensionSignInRequestsChanged);
  }

  function forwardSavedAccounts(state: SavedAccountsState): void {
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return;
    sendToRenderer(window, IPC_ENDPOINTS.auth.accountsChanged, state);
  }

  function notifyAgentMessage(serverId: string, event: AgentEvent, summary: string): void {
    if (event.type !== "conversation-delta" && event.type !== "turn-progress") {
      void notifyAgentEvent(serverId, event, summary).catch(() => undefined);
    }
  }

  return {
    closeChatNotifications,
    notifyRequestReminder,
    clearShownNotifications,
    forwardAgentEvent,
    notifyAgentMessage,
    withdrawSettledNotifications,
    forwardWorkflowNotice,
    forwardMachineAlert,
    forwardBrowserDisplayState,
    forwardUpdateStatus,
    forwardComputerUseState,
    forwardUpdatePreference,
    forwardVoiceModelStatus,
    forwardVoiceStreamTranscript,
    forwardVoiceLiveEvent,
    forwardGeminiLiveEvent,
    forwardLayeredVoiceEvent,
    forwardSpokenReply,
    forwardSpeechModelStatus,
    forwardLocalSpeechModelStatus,
    forwardGameEngineStatus,
    forwardVoiceServerSettings,
    forwardProviderRuntimeStatus,
    forwardGitHubConnectorStatus,
    forwardLinkAccountStatus,
    forwardNearWalletStatus,
    forwardRunnersChanged,
    forwardRunnerSshProgress,
    forwardOnePasswordConnectorStatus,
    forwardBitwardenConnectorStatus,
    forwardPasswordManagerStatus,
    forwardVaultState,
    forwardHostStatus,
    forwardRemoteDesktopSessions,
    forwardServers,
    forwardTeamPresence,
    forwardSyncChanged,
    forwardDirectMessage,
    forwardDirectTyping,
    forwardAttachmentDownload,
    forwardAttachmentImportProgress,
    forwardInstanceTransferUploadProgress,
    forwardInstanceTransferDownloadProgress,
    forwardOwnerTransfersChanged,
    forwardExtensionSignInRequestsChanged,
    forwardSavedAccounts,
  };
}

function conversationAgentId(event: AgentEvent): string | null {
  switch (event.type) {
    case "conversation-delta":
    case "turn-progress":
      return event.agentId;
    case "conversation":
      return event.snapshot.agentId;
    case "conversation-page":
      return event.page.agentId;
    default:
      return null;
  }
}
