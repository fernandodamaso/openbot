import {
  type AgentEvent,
  type AgentNotificationLevelsSnapshot,
  agentNotificationLevelMap,
  type ChannelSummary,
  type ClientAgentSummary,
  type NotificationRules,
  type ServerNotificationLevel,
} from "@openbot/contracts/ipc";
import {
  type AgentNotificationChannel,
  agentEventAgentId,
  agentEventRequestThread,
  agentNotificationLevel,
  notificationForAgentEvent,
  notificationForRequestReminder,
  notificationRequestKey,
  notificationsShareChat,
  settledRequestKeys,
  teammateTurnCompleted,
} from "@openbot/team-client/agent-notifications";
import { type ChannelNotificationContent, channelReplyNotifications } from "@openbot/team-client/channel-notifications";
import {
  notificationAllowed,
  notificationRulesAllow,
  notificationRulesAllowMutableKind,
  notificationTargetForAgentEvent,
  notificationTargetMuted,
} from "@openbot/team-client/notification-rules";
import type { RequestReminder } from "@openbot/team-client/request-reminders";
import { TeammateQuestionHold } from "@openbot/team-client/teammate-question-hold";
import type { TextValue } from "@openbot/ui/text";
import { createSignal, onCleanup, untrack } from "solid-js";
import { startActionSounds } from "../../action-sounds";
import { playCompletionSoundForAgentEvent, unlockCompletionSound } from "../../completion-sound";
import { createAgentEventSounds } from "../agents/agent-event-sounds";
import type { WebWorkspace } from "./web-client-context";
import { webHostNotice } from "./web-host-connections";
import { createWebNotificationIcons, type WebNotificationIcons } from "./web-notification-icons";
import type { createWebServerNotifications } from "./web-notification-preferences";
import {
  requestWebNotificationPermission,
  showWebAgentNotification,
  showWebChannelNotifications,
  showWebFollowUpNotification,
  showWebRequestReminder,
  watchWebTabFocus,
  webNotificationsShow,
  withdrawSettledWebAgentNotifications,
  withdrawWebAgentNotification,
} from "./web-notifications";
import { createWebRequestReminders } from "./web-request-reminders";

const RULES_CACHE_MS = 30_000;

export function createWebNotificationRouting(options: {
  accountId: string;
  hostOnline: (hostId: string) => boolean;
  hostHeld: (hostId: string) => boolean;
  agentsOf: (hostId: string) => Promise<ClientAgentSummary[]>;
  workspace: Pick<WebWorkspace, "state" | "onHostEvent" | "onHostNotice">;
  notifications: ReturnType<typeof createWebServerNotifications>;
  t: TextValue["t"];
  format: TextValue["format"];
  onOpen: (hostId: string, agentId: string, taskId?: string | null) => void;
  onOpenFollowUps: (hostId: string) => void;
  onFollowUpNotice: (hostId: string) => void;
  onOpenChannel: (hostId: string, channelId: string) => void;
  channelForThread: (hostId: string, threadId: string) => AgentNotificationChannel | null;
  readAgentLevels?: ((hostId: string) => Promise<AgentNotificationLevelsSnapshot>) | undefined;
  readRules?: ((hostId: string) => Promise<NotificationRules | null>) | undefined;
  hiddenAgentIds: (hostId: string) => ReadonlySet<string>;
  pictures: Parameters<typeof createWebNotificationIcons>[0];
}) {
  const { workspace, notifications } = options;
  const [agentLevels, setAgentLevels] = createSignal<
    Readonly<Record<string, ReadonlyMap<string, ServerNotificationLevel>>>
  >({});
  const pictureOf = createWebNotificationIcons(options.pictures);
  const iconOf: WebNotificationIcons = async (hostId, agents, agentId) =>
    webNotificationsShow() ? pictureOf(hostId, agents, agentId) : null;
  const channelNotices = new Map<string, Promise<void>>();
  const NO_MUTED_AGENTS: ReadonlySet<string> = new Set();
  const applied = new Map<string, number>();

  function applyLevels(
    hostId: string,
    snapshot: AgentNotificationLevelsSnapshot,
  ): ReadonlyMap<string, ServerNotificationLevel> {
    const levels = agentNotificationLevelMap(snapshot);
    applied.set(hostId, (applied.get(hostId) ?? 0) + 1);
    setAgentLevels((current) => ({ ...current, [hostId]: levels }));
    notifications.setSyncedLevel(hostId, snapshot.server);
    return levels;
  }
  function mutedAgentIds(hostId: string | null | undefined): ReadonlySet<string> {
    const levels = hostId ? agentLevels()[hostId] : undefined;
    if (!levels) return NO_MUTED_AGENTS;
    return new Set([...levels].flatMap(([agentId, level]) => (level === "nothing" ? [agentId] : [])));
  }
  const openHostAgents = () => [...workspace.state.agents, ...workspace.state.studioProjects];
  const waitingRequests = new Set<string>();
  const reminders = createWebRequestReminders({
    accountId: options.accountId,
    hostOnline: options.hostOnline,
    hostHeld: options.hostHeld,
    deliver: (reminder) => void remind(reminder),
  });
  onCleanup(() => reminders.dispose());
  const teammateQuestions = new TeammateQuestionHold();
  onCleanup(() => teammateQuestions.clear());
  const savedRules = new Map<string, NotificationRules>();
  const rulesApplied = new Map<string, number>();
  const rulesReadAt = new Map<string, number>();
  const rulesReads = new Map<string, Promise<void>>();

  function applyRules(hostId: string, rules: NotificationRules | null): void {
    rulesApplied.set(hostId, (rulesApplied.get(hostId) ?? 0) + 1);
    notifications.setRules(hostId, rules);
    if (rules?.saved) savedRules.set(hostId, rules);
    else savedRules.delete(hostId);
  }
  async function readRules(hostId: string, read: NonNullable<typeof options.readRules>): Promise<void> {
    rulesReadAt.set(hostId, Date.now());
    const before = rulesApplied.get(hostId) ?? 0;
    try {
      const rules = await read(hostId);
      if ((rulesApplied.get(hostId) ?? 0) === before) applyRules(hostId, rules);
    } catch {
      rulesReadAt.delete(hostId);
    }
  }
  async function rulesOf(hostId: string, fresh = false): Promise<NotificationRules | undefined> {
    const read = options.readRules;
    const readAt = rulesReadAt.get(hostId);
    if (read && (fresh || readAt === undefined || Date.now() - readAt > RULES_CACHE_MS)) {
      const current = readRules(hostId, read);
      rulesReads.set(hostId, current);
      await current;
      if (rulesReads.get(hostId) === current) rulesReads.delete(hostId);
    } else await rulesReads.get(hostId);
    return savedRules.get(hostId);
  }
  function rulesDecision(
    hostId: string,
    rules: NotificationRules | undefined,
    event: AgentEvent,
    agentId: string | null,
    hidden: boolean,
  ): boolean | null {
    if (!rules) return null;
    const target = notificationTargetForAgentEvent(event, agentId);
    if (!target) return null;
    const threadId = agentEventRequestThread(event);
    const channelId = threadId === null ? null : (options.channelForThread(hostId, threadId)?.id ?? null);
    return notificationRulesAllow(rules, { ...target, channelId }, "computer", Date.now(), hidden);
  }

  async function levelsOf(hostId: string): Promise<ReadonlyMap<string, ServerNotificationLevel> | null> {
    const read = options.readAgentLevels;
    if (!read) return null;
    const before = applied.get(hostId) ?? 0;
    try {
      const snapshot = await read(hostId);
      if ((applied.get(hostId) ?? 0) !== before) return untrack(agentLevels)[hostId] ?? null;
      return applyLevels(hostId, snapshot);
    } catch {
      return untrack(agentLevels)[hostId] ?? null;
    }
  }
  function refreshLevels(hostId: string): void {
    void levelsOf(hostId);
    void rulesOf(hostId, true);
  }
  function notify(hostId: string, event: AgentEvent, agents: ClientAgentSummary[]): void {
    if (event.type === "agent-access-changed") return;
    if (event.type === "runtime-snapshot") {
      reminders.synced(hostId, event.snapshot);
      teammateQuestions.synced(hostId, event.snapshot);
      for (const key of settledRequestKeys(hostId, event.snapshot, waitingRequests)) waitingRequests.delete(key);
      withdrawSettledWebAgentNotifications(hostId, event.snapshot);
      return;
    }
    reminders.observe(hostId, event);
    if (teammateQuestions.holds(hostId, event, (question) => notify(hostId, question, agents))) return;
    withdrawWebAgentNotification(hostId, event);
    const requestKey = notificationRequestKey(hostId, event);
    if (event.type === "agent-input-resolved" || event.type === "browser-takeover-resolved") {
      if (requestKey) waitingRequests.delete(requestKey);
      return;
    }
    if (teammateTurnCompleted(event)) return;
    if (untrack(() => notifications.state(hostId)).mutedHere) return;
    if (event.type === "follow-ups-changed") {
      if (event.alert)
        void rulesOf(hostId, true).then((rules) => {
          const current = untrack(() => notifications.state(hostId));
          if (current.muted) return;
          if (
            rules
              ? !notificationRulesAllow(
                  rules,
                  { kind: "workflow", agentId: null, channelId: null },
                  "computer",
                  Date.now(),
                )
              : current.level !== "all"
          )
            return;
          if (document.hasFocus()) options.onFollowUpNotice(hostId);
          else showWebFollowUpNotification(hostId, options.t, options.onOpenFollowUps);
        });
      return;
    }
    if (event.type === "usage-limit-reached") {
      void Promise.all([rulesOf(hostId), iconOf(hostId, agents, event.agentId)]).then(([rules, icon]) => {
        const current = untrack(() => notifications.state(hostId));
        if (current.muted) return;
        if (!rules) show(hostId, event, agents, current.level, icon);
        else if (notificationRulesAllowMutableKind(rules, null, "computer", Date.now()))
          show(hostId, event, agents, "all", icon);
      });
      return;
    }
    const agentId = agentEventAgentId(event);
    if (agentId === null) {
      void rulesOf(hostId).then((rules) => {
        const current = untrack(() => notifications.state(hostId));
        if (current.muted) return;
        const allowed = rulesDecision(hostId, rules, event, null, false);
        if (allowed === null) show(hostId, event, agents, current.level, null);
        else if (allowed) show(hostId, event, agents, "all", null);
      });
      return;
    }
    if (requestKey) waitingRequests.add(requestKey);
    void Promise.all([levelsOf(hostId), rulesOf(hostId), iconOf(hostId, agents, agentId)]).then(
      ([levels, rules, icon]) => {
        if (requestKey && !waitingRequests.delete(requestKey)) return;
        const current = untrack(() => notifications.state(hostId));
        if (current.muted) return;
        const hidden = untrack(() => options.hiddenAgentIds(hostId)).has(agentId);
        const allowed = rulesDecision(hostId, rules, event, agentId, hidden);
        if (allowed === null)
          show(hostId, event, agents, agentNotificationLevel(current.level, levels, agentId, hidden), icon);
        else if (allowed) show(hostId, event, agents, "all", icon);
      },
    );
  }
  async function remind(reminder: RequestReminder): Promise<void> {
    const hostId = reminder.serverId;
    for (const { key } of reminder.requests) waitingRequests.add(key);
    const [levels, rules, agents] = await Promise.all([
      levelsOf(hostId),
      rulesOf(hostId, true),
      options.agentsOf(hostId),
    ]);
    const icons = await iconsOf(
      hostId,
      agents,
      reminder.requests.flatMap(({ request }) =>
        request.type === "provider-sign-in-wait" ? [] : (agentEventAgentId(request) ?? []),
      ),
    );
    const requests = reminder.requests.filter(({ key }) => waitingRequests.delete(key));
    const current = untrack(() => notifications.state(hostId));
    if (current.muted) return;
    const hiddenIds = untrack(() => options.hiddenAgentIds(hostId));
    const allowed = requests.flatMap(({ key, request }) => {
      if (request.type === "provider-sign-in-wait") return [];
      const agentId = agentEventAgentId(request);
      if (agentId === null) return [];
      const threadId = agentEventRequestThread(request);
      const channel = threadId === null ? null : options.channelForThread(hostId, threadId);
      if (rules && notificationTargetMuted(rules, { agentId, channelId: channel?.id ?? null }, Date.now())) return [];
      const hidden = hiddenIds.has(agentId);
      const byRules = rulesDecision(hostId, rules, request, agentId, hidden);
      if (byRules === false) return [];
      const level = byRules ? "all" : agentNotificationLevel(current.level, levels, agentId, hidden);
      const content = notificationForAgentEvent(request, agents, options.t, level, null, channel);
      return content ? [{ key, content, channel }] : [];
    });
    const [oldest] = allowed;
    const content = notificationForRequestReminder(
      allowed.map((request) => request.content),
      agents,
      options.t,
    );
    if (!oldest || !content) return;
    const channelId = content.channelId && (oldest.channel?.sideThreadId ?? content.channelId);
    const oneChat = notificationsShareChat(allowed.map((request) => request.content));
    const ownThreadId = agents.find((agent) => agent.id === content.agentId)?.threadId ?? null;
    const agentChat = ownThreadId === null || ownThreadId === content.threadId ? { agentId: content.agentId } : null;
    const oneAgent = allowed.every((request) => request.content.agentId === content.agentId);
    showWebRequestReminder({
      hostId,
      keys: allowed.map(({ key }) => key),
      content,
      icon: oneAgent ? (icons.get(content.agentId) ?? null) : null,
      chat: !oneChat ? null : channelId ? { channelId } : agentChat,
      onOpen: () => (channelId ? options.onOpenChannel(hostId, channelId) : options.onOpen(hostId, content.agentId)),
    });
  }
  async function iconsOf(
    hostId: string,
    agents: readonly ClientAgentSummary[],
    agentIds: readonly string[],
  ): Promise<ReadonlyMap<string, string | null>> {
    return new Map(
      await Promise.all(
        [...new Set(agentIds)].map(async (agentId) => [agentId, await iconOf(hostId, agents, agentId)] as const),
      ),
    );
  }
  function show(
    hostId: string,
    event: AgentEvent,
    agents: ClientAgentSummary[],
    level: ServerNotificationLevel,
    icon: string | null,
  ) {
    if (level === "nothing") return;
    if (event.type === "turn-completed" && level === "all") playCompletionSoundForAgentEvent(event, agents);
    const threadId = agentEventRequestThread(event);
    showWebAgentNotification({
      hostId,
      event,
      agents,
      level,
      translate: options.t,
      format: options.format,
      channel: threadId === null ? null : options.channelForThread(hostId, threadId),
      icon,
      onOpen: (agentId, channelId) =>
        channelId
          ? options.onOpenChannel(hostId, channelId)
          : options.onOpen(hostId, agentId, event.type === "turn-completed" ? event.routineReport?.taskId : undefined),
    });
  }
  function allowedChannelReplies(
    hostId: string,
    previous: ChannelSummary[] | null,
    next: ChannelSummary[],
    agents: ClientAgentSummary[],
  ): ChannelNotificationContent[] {
    const { muted, level } = untrack(() => notifications.state(hostId));
    if (muted) return [];
    const rules = savedRules.get(hostId);
    return channelReplyNotifications(previous, next, {
      agents,
      translate: options.t,
      level: rules ? "all" : level,
      agentLevels: rules ? null : (untrack(agentLevels)[hostId] ?? null),
      redact: null,
      stopsSince: null,
      allows: rules
        ? (agentId, channelId) =>
            notificationAllowed(rules, { kind: "channel", agentId, channelId }, "computer", Date.now())
        : null,
    });
  }
  function notifyChannelReplies(hostId: string, previous: ChannelSummary[] | null, next: ChannelSummary[]): void {
    const agents = untrack(() => workspace.state.agents);
    const agentIds = allowedChannelReplies(hostId, previous, next, agents).map((reply) => reply.agentId);
    if (agentIds.length === 0) return;
    const pictures = iconsOf(hostId, agents, agentIds);
    const earlier = channelNotices.get(hostId) ?? Promise.resolve();
    const shown = earlier
      .then(async () => {
        const icons = await pictures;
        showWebChannelNotifications({
          hostId,
          replies: allowedChannelReplies(hostId, previous, next, agents),
          icons,
          onOpen: (channelId) => options.onOpenChannel(hostId, channelId),
        });
      })
      .catch(() => undefined);
    channelNotices.set(hostId, shown);
  }
  function setMuted(hostId: string, muted: boolean, durationMs?: number) {
    if (!muted) requestWebNotificationPermission(true);
    notifications.setMuted(hostId, muted, durationMs);
  }
  function setNotificationLevel(hostId: string, level: ServerNotificationLevel) {
    if (level !== "nothing") requestWebNotificationPermission(true);
    notifications.setLevel(hostId, level);
  }
  function askPermission(): void {
    requestWebNotificationPermission(true);
  }
  window.addEventListener("pointerdown", unlockCompletionSound, true);
  window.addEventListener("keydown", unlockCompletionSound, true);
  onCleanup(() => {
    window.removeEventListener("pointerdown", unlockCompletionSound, true);
    window.removeEventListener("keydown", unlockCompletionSound, true);
  });
  startActionSounds();
  const playAgentEventSound = createAgentEventSounds((agentId) => {
    const hostId = workspace.state.host?.hostId;
    if (!hostId) return false;
    const { muted, level } = untrack(() => notifications.state(hostId));
    const rules = savedRules.get(hostId);
    const allowed = rules
      ? notificationAllowed(rules, { kind: "reply", agentId, channelId: null }, "computer", Date.now())
      : agentNotificationLevel(level, untrack(agentLevels)[hostId] ?? null, agentId) !== "nothing";
    return !muted && allowed && untrack(openHostAgents).some((agent) => agent.id === agentId && agent.notifications);
  });
  onCleanup(watchWebTabFocus());
  onCleanup(workspace.onHostNotice(notify));
  onCleanup(
    workspace.onHostEvent((event) => {
      const hostId = workspace.state.host?.hostId;
      const notice = hostId ? webHostNotice(event) : null;
      if (hostId && notice) notify(hostId, notice, openHostAgents());
      playAgentEventSound(event);
    }),
  );
  return {
    askPermission,
    setMuted,
    setNotificationLevel,
    notifyChannelReplies,
    refreshLevels,
    applyLevels,
    applyRules,
    mutedAgentIds,
  };
}
