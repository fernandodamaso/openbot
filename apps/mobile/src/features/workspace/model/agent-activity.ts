import type { AvatarMood } from "@openbot/brand/bloub-avatar-motion";
import type {
  AgentEvent,
  AgentRuntimeChannelTurn,
  AgentRuntimeSilentTurn,
  AgentRuntimeSnapshot,
  TeamRealtimeEvent,
} from "@openbot/contracts/ipc";
import { shownTurnProgress } from "@openbot/team-client/turn-progress";

export type MobileAgentWaitReason = "question" | "approval" | "takeover";

export interface MobileAgentWait {
  reason: MobileAgentWaitReason;
  detail: string | null;
}

export interface MobileAgentActivity {
  agentId?: string;
  turnId: string | null;
  threadId?: string;
  phase: "working" | "responding" | "waiting";
  detail: string | null;
  reason?: MobileAgentWaitReason;
  running?: true;
  channelTurn?: MobileChannelTurn;
}

interface MobileChannelTurn {
  turnId: string;
  threadId: string;
}

export type MobileAgentActivities = Record<string, MobileAgentActivity>;

export function openTurnActivity(
  activity: MobileAgentActivity | undefined,
  conversation: { activeTurnId: string | null; messages: readonly { turnId?: string | null }[] } | undefined,
): MobileAgentActivity | undefined {
  const turnId = activity?.turnId;
  if (!turnId || !conversation || conversation.activeTurnId === turnId) return activity;
  return conversation.messages.some((message) => message.turnId === turnId) ? undefined : activity;
}

export function agentActivityMood(activity: MobileAgentActivity | undefined): AvatarMood {
  if (!activity) return "idle";
  return activity.phase === "waiting" ? "waiting" : "working";
}

export const WAIT_RANK = { approval: 0, takeover: 1, question: 2 } as const satisfies Record<
  MobileAgentWaitReason,
  number
>;

function sameActivity(left: MobileAgentActivity | undefined, right: MobileAgentActivity) {
  return (
    left !== undefined &&
    left.turnId === right.turnId &&
    left.threadId === right.threadId &&
    left.phase === right.phase &&
    left.detail === right.detail &&
    left.reason === right.reason &&
    left.running === right.running &&
    left.channelTurn?.turnId === right.channelTurn?.turnId &&
    left.channelTurn?.threadId === right.channelTurn?.threadId
  );
}

function withActivity(current: MobileAgentActivities, agentId: string, activity: MobileAgentActivity) {
  return sameActivity(current[agentId], activity) ? current : { ...current, [agentId]: activity };
}

function sameActivities(left: MobileAgentActivities, right: MobileAgentActivities) {
  const keys = Object.keys(right);
  return (
    keys.length === Object.keys(left).length &&
    keys.every((key) => {
      const activity = right[key];
      return activity !== undefined && (left[key] === activity || sameActivity(left[key], activity));
    })
  );
}

function runningOn(previous: MobileAgentActivity | undefined, turnId: string | null): { running?: true } {
  return previous?.running && previous.turnId === turnId ? { running: true } : {};
}

export function reduceWorkingAgentIds(
  current: readonly string[],
  event: AgentEvent | TeamRealtimeEvent,
): readonly string[] {
  if (event.type !== "runtime-snapshot") return current;
  const next = (event.snapshot.workingAgents ?? []).map(({ agentId }) => agentId);
  return next.length === current.length && next.every((agentId, index) => agentId === current[index]) ? current : next;
}

export function reduceSilentTurns(
  current: readonly AgentRuntimeSilentTurn[] | undefined,
  event: AgentEvent | TeamRealtimeEvent,
): readonly AgentRuntimeSilentTurn[] | undefined {
  if (event.type !== "runtime-snapshot") return current;
  const next = event.snapshot.silentTurns;
  if (!current || !next || current.length !== next.length) return next;
  const same = next.every((turn, index) => {
    const previous = current[index];
    return (
      previous !== undefined &&
      previous.agentId === turn.agentId &&
      previous.turnId === turn.turnId &&
      previous.since === turn.since &&
      previous.retry === turn.retry
    );
  });
  return same ? current : next;
}

export const NO_CHANNEL_TURNS: readonly AgentRuntimeChannelTurn[] = [];

export function reduceChannelTurns(
  current: readonly AgentRuntimeChannelTurn[],
  event: AgentEvent | TeamRealtimeEvent,
): readonly AgentRuntimeChannelTurn[] {
  if (event.type !== "runtime-snapshot") return current;
  const next = event.snapshot.channelTurns ?? NO_CHANNEL_TURNS;
  const same =
    current.length === next.length &&
    next.every((turn, index) => {
      const previous = current[index];
      return (
        previous?.turnId === turn.turnId && previous.agentId === turn.agentId && previous.channelId === turn.channelId
      );
    });
  return same ? current : next;
}

export type MobileBackgroundWork = NonNullable<AgentRuntimeSnapshot["backgroundWork"]>;

export const NO_BACKGROUND_WORK: MobileBackgroundWork = [];

export function reduceBackgroundWork(
  current: MobileBackgroundWork,
  event: AgentEvent | TeamRealtimeEvent,
): MobileBackgroundWork {
  if (event.type !== "runtime-snapshot") return current;
  const next = event.snapshot.backgroundWork ?? NO_BACKGROUND_WORK;
  const same =
    current.length === next.length &&
    next.every((work, index) => current[index]?.agentId === work.agentId && current[index]?.taskId === work.taskId);
  return same ? current : next;
}

export function reduceAgentActivity(
  current: MobileAgentActivities,
  event: AgentEvent | TeamRealtimeEvent,
): MobileAgentActivities {
  const next = reduceLatestActivity(current, event);
  if (next === current || event.type === "runtime-snapshot" || event.type === "agents-changed") return next;
  const kept = Object.entries(current).flatMap(([agentId, activity]) => {
    const { channelTurn } = activity;
    if (!channelTurn || next[agentId] === activity) return [];
    if (event.type === "turn-completed" && event.turnId === channelTurn.turnId) return [];
    const latest = next[agentId];
    if (latest) return [[agentId, { ...latest, channelTurn }] as const];
    return [[agentId, activity.turnId === channelTurn.turnId ? activity : channelActivity(channelTurn)] as const];
  });
  if (kept.length === 0) return next;
  const activities = { ...next, ...Object.fromEntries(kept) };
  return sameActivities(current, activities) ? current : activities;
}

function channelActivity(channelTurn: MobileChannelTurn): MobileAgentActivity {
  return { ...channelTurn, phase: "working", detail: null, channelTurn };
}

function reduceLatestActivity(
  current: MobileAgentActivities,
  event: AgentEvent | TeamRealtimeEvent,
): MobileAgentActivities {
  if (event.type === "runtime-snapshot") {
    const next: MobileAgentActivities = {};
    const channelTurns: Record<string, MobileChannelTurn> = {};
    for (const turn of event.snapshot.activeTurns) {
      const previous = current[turn.agentId];
      next[turn.agentId] =
        previous?.turnId === turn.turnId && previous.phase !== "waiting"
          ? previous
          : {
              turnId: turn.turnId,
              threadId: turn.threadId,
              phase: "working",
              detail: null,
              ...runningOn(previous, turn.turnId),
            };
    }
    for (const turn of event.snapshot.channelTurns ?? []) {
      const channelTurn = { turnId: turn.turnId, threadId: turn.threadId };
      channelTurns[turn.agentId] ??= channelTurn;
      next[turn.agentId] ??= channelActivity(channelTurn);
    }
    for (const work of event.snapshot.workingAgents ? [] : event.snapshot.work) {
      if (work.status === "failed") continue;
      next[work.agentId] ??= { turnId: work.turnId, phase: "working", detail: null };
    }
    const waits = [
      ...event.snapshot.pendingApprovals.map((request) => ({
        request,
        reason: "approval" as const,
        detail: approvalDetail(request),
      })),
      ...event.snapshot.pendingBrowserTakeovers.map((request) => ({
        request,
        reason: "takeover" as const,
        detail: null,
      })),
      ...event.snapshot.pendingPrompts.map((request) => ({
        request,
        reason: "question" as const,
        detail: questionDetail(request.questions),
      })),
    ];
    for (const { request, reason, detail } of waits) {
      next[request.agentId] = {
        turnId: request.turnId,
        threadId: request.threadId,
        phase: "waiting",
        detail,
        reason,
        ...runningOn(current[request.agentId], request.turnId),
      };
    }
    for (const [agentId, { channelTurn: _, ...activity }] of Object.entries(next)) {
      const channelTurn = channelTurns[agentId];
      next[agentId] = channelTurn ? { ...activity, channelTurn } : activity;
    }
    return sameActivities(current, next) ? current : next;
  }
  if (event.type === "agent-tasks-changed") {
    const { agentId, tasks } = event.snapshot;
    const activity = current[agentId];
    if (!activity?.turnId || !tasks.some((task) => task.activeTurnId === activity.turnId)) return current;
    const next = { ...current };
    delete next[agentId];
    return next;
  }
  if (event.type === "agents-changed") {
    const ids = new Set(event.agents.map((agent) => agent.id));
    if (Object.keys(current).every((id) => ids.has(id))) return current;
    return Object.fromEntries(Object.entries(current).filter(([id]) => ids.has(id)));
  }
  if (event.type === "turn-started" || event.type === "turn-progress" || event.type === "conversation-delta") {
    const previous = current[event.agentId];
    const responding = event.type === "conversation-delta" && event.itemType !== "commentary";
    if (responding && previous?.turnId === event.turnId && previous.phase === "responding") return current;
    if (event.type === "conversation-delta" && !responding && previous?.turnId === event.turnId) return current;
    const sameTurn = previous?.turnId === event.turnId;
    const running = event.type === "turn-progress" ? event.running === true : sameTurn && previous.running === true;
    return withActivity(current, event.agentId, {
      turnId: event.turnId,
      threadId: event.threadId,
      phase: responding ? "responding" : "working",
      detail: event.type === "turn-progress" ? shownTurnProgress(event).detail : sameTurn ? previous.detail : null,
      ...(running ? { running: true } : {}),
    });
  }
  if (event.type === "conversation") {
    const { agentId, activeTurnId, messages } = event.snapshot;
    if (!activeTurnId) {
      if (!current[agentId]) return current;
      const next = { ...current };
      delete next[agentId];
      return next;
    }
    const previous = current[agentId];
    const responding = messages.some(
      (message) =>
        message.turnId === activeTurnId &&
        message.author === "assistant" &&
        message.itemType !== "commentary" &&
        message.itemType !== "plan" &&
        message.itemType !== "subagents" &&
        message.status === "streaming" &&
        message.text.trim().length > 0,
    );
    const kept = previous?.turnId === activeTurnId ? previous : undefined;
    const threadId = event.snapshot.threadId ?? kept?.threadId;
    return withActivity(current, agentId, {
      turnId: activeTurnId,
      ...(threadId ? { threadId } : {}),
      phase: responding ? "responding" : (kept?.phase ?? "working"),
      detail: kept?.detail ?? null,
      ...(!responding && kept?.reason ? { reason: kept.reason } : {}),
      ...(kept?.running ? { running: true } : {}),
    });
  }
  if (event.type === "turn-completed") {
    if (current[event.agentId]?.turnId !== event.turnId) return current;
    const next = { ...current };
    delete next[event.agentId];
    return next;
  }
  if (event.type === "prompt" || event.type === "approval" || event.type === "browser-takeover-requested") {
    const request = event.type === "approval" ? event.approval : event.type === "prompt" ? event : event.request;
    const reason = event.type === "approval" ? "approval" : event.type === "prompt" ? "question" : "takeover";
    const detail =
      event.type === "approval"
        ? approvalDetail(event.approval)
        : event.type === "prompt"
          ? questionDetail(event.questions)
          : null;
    const previous = current[request.agentId];
    const kept: MobileAgentWait =
      previous?.phase === "waiting" &&
      previous.turnId === request.turnId &&
      previous.reason &&
      WAIT_RANK[previous.reason] > WAIT_RANK[reason]
        ? { reason: previous.reason, detail: previous.detail }
        : { reason, detail };
    return withActivity(current, request.agentId, {
      turnId: request.turnId,
      threadId: request.threadId,
      phase: "waiting",
      detail: kept.detail,
      reason: kept.reason,
      ...runningOn(previous, request.turnId),
    });
  }
  if (event.type === "agent-input-resolved") {
    const activity = current[event.agentId];
    if (activity) {
      return withActivity(current, event.agentId, {
        turnId: activity.turnId,
        ...(activity.threadId ? { threadId: activity.threadId } : {}),
        phase: "working",
        detail: null,
        ...(activity.running ? { running: true } : {}),
      });
    }
  }
  return current;
}

function questionDetail(questions: readonly { question: string }[]): string | null {
  return questions[0]?.question.trim() || null;
}

function approvalDetail(approval: {
  command: string | null;
  reason: string | null;
  permissions: object | null;
}): string | null {
  const command = approval.command?.trim() || null;
  const reason = approval.reason?.trim() || null;
  return approval.permissions ? reason || command : command || reason;
}
