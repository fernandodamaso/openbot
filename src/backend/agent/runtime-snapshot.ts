import { CHAT_VISUAL_ITEM_TYPE_PREFIX } from "@openbot/contracts/chat-visual";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  AGENT_RUNTIME_PERMISSION_PATHS_LIMIT,
  AGENT_RUNTIME_QUESTION_DESCRIPTION_LIMIT,
  AGENT_RUNTIME_QUESTION_HEADER_LIMIT,
  AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT,
  AGENT_RUNTIME_TEXT_LIMIT,
  type AgentApproval,
  type AgentPromptQuestion,
  type AgentRuntimeChannelTurn,
  type AgentRuntimeSnapshot,
  type AgentSummary,
  CONVERSATION_PLAN_ITEM_TYPE,
  CONVERSATION_SUBAGENTS_ITEM_TYPE,
  conversationPlanStep,
  ROUTINE_QUIET_ANSWER_ITEM_TYPE,
} from "@openbot/contracts/ipc";
import type { MailboxStore } from "../mailbox-store";
import { cutWithSign } from "../model-text-limit";
import type { OpenBotDatabase } from "../openbot-database";
import { perfTimed } from "../perf-probe-hooks";
import type { AttentionRegistry } from "./attention-registry";
import type { ConversationRuntime } from "./conversation-runtime";
import type { TurnLifecycle } from "./turn-lifecycle";
import type { UsageLimitGate } from "./usage-limit-gate";

export function compactRuntimeQuestion(
  question: AgentPromptQuestion,
): AgentRuntimeSnapshot["pendingPrompts"][number]["questions"][number] {
  return {
    id: question.id,
    header: question.header.slice(0, AGENT_RUNTIME_QUESTION_HEADER_LIMIT),
    question: question.question.slice(0, AGENT_RUNTIME_TEXT_LIMIT),
    ...(question.detail ? { detail: cutWithSign(question.detail, AGENT_RUNTIME_TEXT_LIMIT) } : {}),
    isSecret: question.isSecret,
    options:
      question.options?.map((option) => ({
        label: option.label,
        description: option.description.slice(0, AGENT_RUNTIME_QUESTION_DESCRIPTION_LIMIT),
      })) ?? null,
    ...(question.multiSelect ? { multiSelect: true } : {}),
    ...(question.maxChoices === undefined ? {} : { maxChoices: question.maxChoices }),
    ...(question.typedTextApart ? { typedTextApart: true } : {}),
  };
}

export function compactRuntimeApproval(approval: AgentApproval): AgentRuntimeSnapshot["pendingApprovals"][number] {
  const pathTruncated = (path: string) => path.length > AGENT_RUNTIME_TEXT_LIMIT;
  return {
    ...approval,
    truncated:
      [approval.command, approval.cwd, approval.reason, approval.grantRoot].some(
        (value) => value !== null && value.length > AGENT_RUNTIME_TEXT_LIMIT,
      ) ||
      Boolean(
        approval.permissions &&
          (approval.permissions.fileSystem.read.length > AGENT_RUNTIME_PERMISSION_PATHS_LIMIT ||
            approval.permissions.fileSystem.write.length > AGENT_RUNTIME_PERMISSION_PATHS_LIMIT ||
            approval.permissions.fileSystem.read.some(pathTruncated) ||
            approval.permissions.fileSystem.write.some(pathTruncated)),
      ),
    command: approval.command?.slice(0, AGENT_RUNTIME_TEXT_LIMIT) ?? null,
    cwd: approval.cwd?.slice(0, AGENT_RUNTIME_TEXT_LIMIT) ?? null,
    reason: approval.reason?.slice(0, AGENT_RUNTIME_TEXT_LIMIT) ?? null,
    grantRoot: approval.grantRoot?.slice(0, AGENT_RUNTIME_TEXT_LIMIT) ?? null,
    permissions: approval.permissions
      ? {
          fileSystem: {
            read: approval.permissions.fileSystem.read
              .slice(0, AGENT_RUNTIME_PERMISSION_PATHS_LIMIT)
              .map((path) => path.slice(0, AGENT_RUNTIME_TEXT_LIMIT)),
            write: approval.permissions.fileSystem.write
              .slice(0, AGENT_RUNTIME_PERMISSION_PATHS_LIMIT)
              .map((path) => path.slice(0, AGENT_RUNTIME_TEXT_LIMIT)),
          },
          network: approval.permissions.network,
        }
      : null,
  };
}

function runningChannelTurns(
  conversation: Pick<ConversationRuntime, "workingChannelSnapshots" | "channelForThread">,
  agentId: string,
): AgentRuntimeChannelTurn[] {
  return conversation.workingChannelSnapshots(agentId).flatMap((snapshot) => {
    const channelId = conversation.channelForThread(snapshot.threadId);
    return channelId && snapshot.threadId && snapshot.activeTurnId
      ? [{ agentId, channelId, threadId: snapshot.threadId, turnId: snapshot.activeTurnId }]
      : [];
  });
}

const RUNTIME_SNAPSHOT_ENVELOPE_OVERHEAD_BYTES = 48;

function jsonUtf8UpperBound(value: unknown): number {
  if (typeof value === "string") return value.length * 6 + 2;
  if (typeof value === "number") return 24;
  if (typeof value === "boolean") return 5;
  if (value === null || value === undefined) return 4;
  if (Array.isArray(value)) {
    let total = 2;
    for (let index = 0; index < value.length; index += 1) {
      total += jsonUtf8UpperBound(value[index]) + 1;
    }
    return total;
  }
  if (typeof value === "object") {
    if ("toJSON" in value && typeof value.toJSON === "function") return Number.POSITIVE_INFINITY;
    let total = 2;
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue;
      total += key.length * 6 + 4 + jsonUtf8UpperBound(entry);
    }
    return total;
  }
  return 0;
}

function fitRuntimeSnapshot(snapshot: AgentRuntimeSnapshot): AgentRuntimeSnapshot {
  if (jsonUtf8UpperBound(snapshot) + RUNTIME_SNAPSHOT_ENVELOPE_OVERHEAD_BYTES <= AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT) {
    return snapshot;
  }
  if (runtimeSnapshotBytes(snapshot) <= AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT) return snapshot;

  if (snapshot.threadContextStates?.length) {
    snapshot.threadContextStates = [];
    if (runtimeSnapshotBytes(snapshot) <= AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT) return snapshot;
  }
  if (snapshot.contextStates?.length) {
    snapshot.contextStates = [];
    if (runtimeSnapshotBytes(snapshot) <= AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT) return snapshot;
  }

  snapshot.agents = snapshot.agents.map((agent) => ({ ...agent, preview: "", avatarUrl: null }));
  if (runtimeSnapshotBytes(snapshot) <= AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT) return snapshot;

  snapshot.work = [];
  if (runtimeSnapshotBytes(snapshot) <= AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT) return snapshot;

  snapshot.latestMessages = snapshot.latestMessages.map((message) => ({ ...message, text: "" }));
  if (runtimeSnapshotBytes(snapshot) <= AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT) return snapshot;

  snapshot.pendingPrompts = snapshot.pendingPrompts.map((prompt) => ({
    ...prompt,
    questions: prompt.questions.map((question) => ({
      ...question,
      header: question.header.slice(0, 40),
      question: question.question.slice(0, 80),
      options: question.options?.map((option) => ({ label: option.label, description: "" })) ?? null,
    })),
  }));
  snapshot.pendingApprovals = snapshot.pendingApprovals.map((approval) => ({
    ...approval,
    truncated: true,
    command: approval.command?.slice(0, 80) ?? null,
    cwd: approval.cwd?.slice(0, 80) ?? null,
    reason: approval.reason?.slice(0, 80) ?? null,
    grantRoot: approval.grantRoot?.slice(0, 80) ?? null,
    permissions: approval.permissions
      ? { fileSystem: { read: [], write: [] }, network: approval.permissions.network }
      : null,
  }));
  if (runtimeSnapshotBytes(snapshot) <= AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT) return snapshot;

  while (
    runtimeSnapshotBytes(snapshot) > AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT &&
    snapshot.pendingPrompts.length + snapshot.pendingApprovals.length + snapshot.pendingBrowserTakeovers.length > 0
  ) {
    snapshot.attentionComplete = false;
    if (snapshot.pendingBrowserTakeovers.length > 0) snapshot.pendingBrowserTakeovers.shift();
    else if (snapshot.pendingApprovals.length > 0) snapshot.pendingApprovals.pop();
    else snapshot.pendingPrompts.pop();
  }
  if (runtimeSnapshotBytes(snapshot) <= AGENT_RUNTIME_SNAPSHOT_BYTES_LIMIT) return snapshot;

  snapshot.agents = snapshot.agents.map((agent) => ({
    ...agent,
    name: agent.name.slice(0, 40),
    preview: "",
    avatarSeed: agent.id,
    avatarUrl: null,
  }));
  return snapshot;
}

function runtimeSnapshotBytes(snapshot: AgentRuntimeSnapshot): number {
  return Buffer.byteLength(JSON.stringify({ type: "runtime-snapshot", snapshot }));
}

export interface RuntimeSnapshotSources {
  contextStates?: AgentRuntimeSnapshot["contextStates"];
  threadContextStates?: AgentRuntimeSnapshot["threadContextStates"];
  agents: AgentSummary[];
  conversation: Pick<ConversationRuntime, "loadedSnapshot" | "workingChannelSnapshots" | "channelForThread">;
  database: Pick<OpenBotDatabase, "readConversationRuntimes">;
  mailbox: Pick<MailboxStore, "listRuntimeWork">;
  turn: Pick<TurnLifecycle, "failedTurns" | "subagentTurns" | "backgroundWork">;
  attention: Pick<AttentionRegistry, "runtimeAttention">;
  usageLimits: Pick<UsageLimitGate, "limitedAgents" | "limitedModels" | "failedModels" | "agentFailedModels">;
  waitsForLimit: (agentId: string) => boolean;
  waitsForHeldBackup: (agentId: string) => boolean;
  agentsWithPoolRoom: string[];
  workingAgentIds: ReadonlySet<string>;
  silentTurns: AgentRuntimeSnapshot["silentTurns"];
}

export function buildRuntimeSnapshot(sources: RuntimeSnapshotSources): AgentRuntimeSnapshot {
  return perfTimed("runtime.snapshot", () => buildRuntimeSnapshotNow(sources));
}

function buildRuntimeSnapshotNow({
  contextStates,
  threadContextStates,
  agents,
  conversation,
  database,
  mailbox,
  turn,
  attention,
  usageLimits,
  waitsForLimit,
  waitsForHeldBackup,
  agentsWithPoolRoom,
  workingAgentIds,
  silentTurns,
}: RuntimeSnapshotSources): AgentRuntimeSnapshot {
  const runtimeAgents: AgentRuntimeSnapshot["agents"] = agents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    notifications: agent.notifications,
    preview: agent.preview.slice(0, AGENT_RUNTIME_TEXT_LIMIT),
    updatedAt: agent.updatedAt,
    avatarSeed: agent.avatarSeed,
    avatarHue: agent.avatarHue,
    avatarUrl: agent.avatarUrl,
  }));
  const agentIds = new Set(agents.map((agent) => agent.id));
  const activeTurns: AgentRuntimeSnapshot["activeTurns"] = [];
  const latestMessages: AgentRuntimeSnapshot["latestMessages"] = [];
  const planSteps: NonNullable<AgentRuntimeSnapshot["planSteps"]> = [];
  const agentLives = agents.map((agent) => {
    const live = conversation.loadedSnapshot(agent.id);
    const liveLatest = live?.messages.findLast(
      (message) =>
        (message.author === "assistant" || message.author === "agent") &&
        !message.senderAgentId &&
        message.itemType !== "commentary" &&
        message.itemType !== "question_prompt" &&
        message.itemType !== "agent_attachment" &&
        !message.itemType?.startsWith(CHAT_VISUAL_ITEM_TYPE_PREFIX) &&
        message.itemType !== CONVERSATION_PLAN_ITEM_TYPE &&
        message.itemType !== CONVERSATION_SUBAGENTS_ITEM_TYPE &&
        message.itemType !== ROUTINE_QUIET_ANSWER_ITEM_TYPE,
    );
    return { agent, live, liveLatest };
  });
  const persistedPairs: { agentId: string; threadId: string }[] = [];
  for (const { agent, live, liveLatest } of agentLives) {
    if ((!live || !liveLatest) && agent.threadId) {
      persistedPairs.push({ agentId: agent.id, threadId: agent.threadId });
    }
  }
  const persistedByThread = persistedPairs.length > 0 ? database.readConversationRuntimes(persistedPairs) : null;
  for (const { agent, live, liveLatest } of agentLives) {
    const persisted =
      (!live || !liveLatest) && agent.threadId
        ? (persistedByThread?.get(agent.threadId) ?? { activeTurnId: null, latestMessage: null })
        : { activeTurnId: null, latestMessage: null };
    const activeTurnId = live ? live.activeTurnId : persisted.activeTurnId;
    if (activeTurnId && agent.threadId) {
      activeTurns.push({ agentId: agent.id, threadId: agent.threadId, turnId: activeTurnId });
      const planId = `${activeTurnId}:plan`;
      const step = conversationPlanStep(live?.messages.find((message) => message.id === planId)?.plan);
      if (step) planSteps.push({ agentId: agent.id, turnId: activeTurnId, ...step });
    }
    const latest = liveLatest ?? persisted.latestMessage;
    if (latest) {
      latestMessages.push({
        agentId: agent.id,
        id: latest.id,
        text: latest.text.slice(0, AGENT_RUNTIME_TEXT_LIMIT),
        createdAt: latest.createdAt,
      });
    }
  }
  const waitingAtLimit = usageLimits.limitedAgents().filter((limit) => waitsForLimit(limit.agentId));
  return fitRuntimeSnapshot({
    agents: runtimeAgents,
    activeTurns,
    work: mailbox.listRuntimeWork(
      agents.map((agent) => agent.id),
      turn.failedTurns(),
    ),
    latestMessages,
    ...attention.runtimeAttention(),
    failedTurns: [...turn.failedTurns()].map(([agentId, turnId]) => ({ agentId, turnId })),
    usageLimits: waitingAtLimit,
    usageLimitedModels: usageLimits.limitedModels(),
    failedModels: usageLimits.failedModels(),
    agentFailedModels: usageLimits.agentFailedModels(),
    agentsWithPoolRoom,
    agentsWaitingForBackup: waitingAtLimit.map(({ agentId }) => agentId).filter(waitsForHeldBackup),
    subagentTurns: turn.subagentTurns(agentIds),
    backgroundWork: turn.backgroundWork(agentIds),
    planSteps,
    workingAgents: agents.filter((agent) => workingAgentIds.has(agent.id)).map((agent) => ({ agentId: agent.id })),
    ...(silentTurns ? { silentTurns } : {}),
    channelTurns: agents
      .flatMap((agent) => runningChannelTurns(conversation, agent.id))
      .slice(0, INPUT_LIMITS.hostAgents),
    ...(contextStates ? { contextStates } : {}),
    ...(threadContextStates ? { threadContextStates } : {}),
  });
}
