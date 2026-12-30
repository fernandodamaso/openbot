import type { AgentEvent, AgentRuntimeSnapshot } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { setPerfProbeSink } from "../../src/backend/perf-probe-hooks";
import type { TeamApiAgents, TeamApiBrowser, TeamApiMailbox } from "../../src/main/team-api/dependencies";
import { idleTeamBrowser } from "./host";

const EVENT_DEADLINE_MS = 60_000;

function unused(name: string): () => never {
  return () => {
    throw new Error(`${name} is not used by this Team API event check.`);
  };
}

export function eventAgents(activeTurns: AgentRuntimeSnapshot["activeTurns"] = []) {
  const listeners = new Set<(event: AgentEvent, memberId?: string) => void>();
  const agents: TeamApiAgents = {
    on: (_event, listener) => {
      listeners.add(listener);
    },
    off: (_event, listener) => {
      listeners.delete(listener);
    },
    preferredProvider: () => "codex",
    newAgentProvider: () => "codex",
    getStatus: unused("getStatus"),
    getRuntimeSnapshot: () => ({
      agents: [],
      activeTurns,
      work: [],
      latestMessages: [],
      attentionComplete: true,
      pendingPrompts: [],
      pendingApprovals: [],
      pendingBrowserTakeovers: [],
      failedTurns: [],
    }),
    getUsage: unused("getUsage"),
    refreshUsage: unused("refreshUsage"),
    getAnalytics: unused("getAnalytics"),
    getHostAnalytics: unused("getHostAnalytics"),
    getMemberMessageStats: unused("getMemberMessageStats"),
    getServerRecap: unused("getServerRecap"),
    listModels: unused("listModels"),
    listAgents: () => [],
    sidebarChatIds: unused("sidebarChatIds"),
    listConversationReads: unused("listConversationReads"),
    generateProfile: unused("generateProfile"),
    askSideQuestion: unused("askSideQuestion"),
    prepareScreenAssistant: unused("prepareScreenAssistant"),
    screenAssistantStep: unused("screenAssistantStep"),
    saveSkillSuggestion: unused("saveSkillSuggestion"),
    withdrawFeedback: unused("withdrawFeedback"),
    saveProfile: unused("saveProfile"),
    createAgent: unused("createAgent"),
    committedAgentDuplication: unused("committedAgentDuplication"),
    duplicateAgent: unused("duplicateAgent"),
    commitAgentDuplication: unused("commitAgentDuplication"),
    updateAgent: unused("updateAgent"),
    deleteAgent: unused("deleteAgent"),
    getMemorySelection: unused("getMemorySelection"),
    setMemoryInclusion: unused("setMemoryInclusion"),
    listMemories: unused("listMemories"),
    createMemory: unused("createMemory"),
    updateMemory: unused("updateMemory"),
    deleteMemory: unused("deleteMemory"),
    clearMemories: unused("clearMemories"),
    listArchivedMemories: unused("listArchivedMemories"),
    archiveMemory: unused("archiveMemory"),
    restoreMemory: unused("restoreMemory"),
    listRoutines: unused("listRoutines"),
    listRoutineModels: unused("listRoutineModels"),
    mainChatRoutineIds: unused("mainChatRoutineIds"),
    setRoutineModel: unused("setRoutineModel"),
    createRoutine: unused("createRoutine"),
    updateRoutine: unused("updateRoutine"),
    deleteRoutine: unused("deleteRoutine"),
    testRoutine: unused("testRoutine"),
    listRoutineRuns: unused("listRoutineRuns"),
    listChannelMemories: unused("listChannelMemories"),
    createChannelMemory: unused("createChannelMemory"),
    updateChannelMemory: unused("updateChannelMemory"),
    deleteChannelMemory: unused("deleteChannelMemory"),
    clearChannelMemories: unused("clearChannelMemories"),
    listChannelRoutines: unused("listChannelRoutines"),
    createChannelRoutine: unused("createChannelRoutine"),
    updateChannelRoutine: unused("updateChannelRoutine"),
    deleteChannelRoutine: unused("deleteChannelRoutine"),
    testChannelRoutine: unused("testChannelRoutine"),
    listChannelRoutineRuns: unused("listChannelRoutineRuns"),
    setAvatar: unused("setAvatar"),
    resolveAvatar: unused("resolveAvatar"),
    readConversation: unused("readConversation"),
    readConversationFor: unused("readConversationFor"),
    readConversationHeaderFor: unused("readConversationHeaderFor"),
    readConversationMetadataFor: unused("readConversationMetadataFor"),
    readConversationPageFor: unused("readConversationPageFor"),
    searchConversationMessages: unused("searchConversationMessages"),
    searchConversationFiles: unused("searchConversationFiles"),
    markConversationRead: unused("markConversationRead"),
    markConversationUnread: unused("markConversationUnread"),
    prepareImportedAttachments: unused("prepareImportedAttachments"),
    discardDraftAttachment: unused("discardDraftAttachment"),
    resolveSharedFile: unused("resolveSharedFile"),
    resolveWorkspaceFile: unused("resolveWorkspaceFile"),
    resolveLocalWorkspaceFile: unused("resolveLocalWorkspaceFile"),
    listWorkspaceDirectory: unused("listWorkspaceDirectory"),
    findWorkspacePath: unused("findWorkspacePath"),
    sendMessage: unused("sendMessage"),
    listQueue: unused("listQueue"),
    queuedDeliveryPositions: unused("queuedDeliveryPositions"),
    listActiveQueues: unused("listActiveQueues"),
    acknowledgeFailedTurn: unused("acknowledgeFailedTurn"),
    setMessageReaction: unused("setMessageReaction"),
    deleteConversationMessage: unused("deleteConversationMessage"),
    listPinnedMessages: unused("listPinnedMessages"),
    setMessagePinned: unused("setMessagePinned"),
    cancelQueuedMessage: unused("cancelQueuedMessage"),
    listWaits: unused("listWaits"),
    cancelWait: unused("cancelWait"),
    steerQueuedMessage: unused("steerQueuedMessage"),
    updateQueuedMessage: unused("updateQueuedMessage"),
    editQueuedMessage: unused("editQueuedMessage"),
    reorderQueue: unused("reorderQueue"),
    interrupt: unused("interrupt"),
    retryTurn: unused("retryTurn"),
    stopBackgroundWork: unused("stopBackgroundWork"),
    clearAgentContext: unused("clearAgentContext"),
    deleteAgentHistory: unused("deleteAgentHistory"),
    clearChannelContext: unused("clearChannelContext"),
    compactChannelContext: unused("compactChannelContext"),
    channelCompactAvailable: unused("channelCompactAvailable"),
    deleteChannelHistory: unused("deleteChannelHistory"),
    compactAgentContext: unused("compactAgentContext"),
    compactTaskContext: unused("compactTaskContext"),
    agentIdForRequest: unused("agentIdForRequest"),
    pendingApproval: unused("pendingApproval"),
    pendingMediaApproval: unused("pendingMediaApproval"),
    pendingCreditsHold: unused("pendingCreditsHold"),
    pendingPrompts: unused("pendingPrompts"),
    attentionQueue: unused("attentionQueue"),
    respondToPrompt: unused("respondToPrompt"),
    respondToApproval: unused("respondToApproval"),
    respondToMediaApproval: unused("respondToMediaApproval"),
    respondToCreditsHold: unused("respondToCreditsHold"),
    respondToBrowserSecret: unused("respondToBrowserSecret"),
    respondToBrowserTakeover: unused("respondToBrowserTakeover"),
  };
  const emit = (event: AgentEvent) => {
    for (const listener of listeners) listener(event);
  };
  return { agents, emit };
}

export const eventBrowser: TeamApiBrowser = {
  ...idleTeamBrowser,
  getControlState: unused("getControlState"),
  releaseUserControl: unused("releaseUserControl"),
  stopTeach: unused("stopTeach"),
};

export const eventMailbox: TeamApiMailbox = { resolveAttachment: () => Effect.succeed(null) };

export function countPerfProbes(): Map<string, number> {
  const probes = new Map<string, number>();
  setPerfProbeSink({
    count: (key, amount) => probes.set(key, (probes.get(key) ?? 0) + amount),
    time: () => undefined,
    ipcSend: () => undefined,
  });
  return probes;
}

export function waitForEvent(client: { wake: (() => void) | null }, ready: () => boolean, what: string): Promise<void> {
  return new Promise((resolveReady, reject) => {
    if (ready()) return resolveReady();
    const timer = setTimeout(() => {
      client.wake = null;
      reject(new Error(`A client did not get ${what} in ${EVENT_DEADLINE_MS} ms.`));
    }, EVENT_DEADLINE_MS);
    client.wake = () => {
      if (!ready()) return;
      clearTimeout(timer);
      client.wake = null;
      resolveReady();
    };
  });
}
