import {
  type AgentEvent,
  type AgentMemory,
  decodeAgentInstructionsFileFromMain,
  FIXED_AGENT_SKILL_LIMIT,
  isAgentMemory,
  type TeamRealtimeEvent,
} from "@openbot/contracts/ipc";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import { AGENT_INSTRUCTIONS_ROUTES } from "@openbot/contracts/team-protocol/agent-instructions-v1";
import { AGENT_MEMORIES_CAPABILITY } from "@openbot/contracts/team-protocol/agent-memories-v1";
import { AGENT_MEMORY_ARCHIVE_CAPABILITY } from "@openbot/contracts/team-protocol/agent-memory-archive-v1";
import { runTeamEffect, runTeamRequest } from "@openbot/team-client";
import {
  addAgentFolder,
  addChannelFolder,
  browseAgentFolders,
  browseChannelFolders,
  excludeAgentFolder,
  getHostAgentMemoryLimit,
  getHostAgentSkillLimit,
  getRoutineResultDestination,
  includeAgentFolder,
  listRoutineModels,
  listRoutineResultOptions,
  readAgentFolders,
  readChannelFolders,
  removeAgentFolder,
  removeChannelFolder,
  setRoutineModel,
  setRoutineResultDestination,
} from "@openbot/team-client/team-admin-requests";
import {
  type AgentMemoriesRequest,
  archiveAgentMemory,
  readAgentMemories,
  readAgentMemorySelection,
  readArchivedAgentMemories,
  restoreAgentMemory,
  setAgentMemoryInclusion,
  type TeamApiRequest,
} from "@openbot/team-client/team-api-requests";
import { Effect } from "effect";
import type { ChannelFoldersApi } from "../channels/channel-folders-port";
import type { AgentFoldersApi, AgentInstructionsApi } from "../conversation/agent-folders-port";
import type { AgentMemoriesApi } from "../conversation/memories-port";
import type { RoutineModelsCalls, RoutineResultsCalls } from "../conversation/routines-port";

type HostEvents = (listener: (event: AgentEvent | TeamRealtimeEvent) => void) => () => void;

function decodeMemory(value: unknown): AgentMemory {
  if (!isAgentMemory(value)) throw new Error("Invalid agent memory.");
  return value;
}

export function webAgentMemoriesApi(
  request: () => TeamApiRequest,
  onHostEvent: HostEvents,
  hasCapability: (capability: string) => boolean,
): AgentMemoriesApi {
  const memoryRequest: AgentMemoriesRequest<unknown> = (method, path, decode, body) =>
    Effect.tryPromise({ try: () => request()(method, path, decode, body), catch: (cause) => cause });
  const paged = () => hasCapability(AGENT_MEMORIES_CAPABILITY);
  return {
    listMemories: (agentId) => runTeamEffect(readAgentMemories(memoryRequest, agentId, paged())),
    getMemorySelection: (agentId) => runTeamEffect(readAgentMemorySelection(memoryRequest, agentId, paged())),
    setMemoryInclusion: (input) => runTeamEffect(setAgentMemoryInclusion(memoryRequest, input)),
    createMemory: ({ agentId, text }) =>
      request()("POST", TEAM_API_ROUTES.agent.memories(agentId), decodeMemory, { text }),
    updateMemory: ({ agentId, memoryId, text }) =>
      request()("PATCH", TEAM_API_ROUTES.agent.memory(agentId, memoryId), decodeMemory, { text }),
    deleteMemory: async ({ agentId, memoryId }) => {
      await request()("DELETE", TEAM_API_ROUTES.agent.memory(agentId, memoryId), () => undefined);
    },
    clearMemories: async (agentId) => {
      await request()("DELETE", TEAM_API_ROUTES.agent.memories(agentId), () => undefined);
    },
    listArchivedMemories: (agentId) =>
      hasCapability(AGENT_MEMORY_ARCHIVE_CAPABILITY)
        ? runTeamEffect(readArchivedAgentMemories(memoryRequest, agentId))
        : Promise.resolve([]),
    archiveMemory: (input) => runTeamEffect(archiveAgentMemory(memoryRequest, input)),
    restoreMemory: (input) => runTeamEffect(restoreAgentMemory(memoryRequest, input)),
    onEvent: (listener) =>
      onHostEvent((event) => {
        if (event.type === "memories-changed") listener(event);
      }),
  };
}

export function webAgentFoldersApi(request: () => TeamApiRequest): AgentFoldersApi {
  return {
    listAgentFolders: (agentId) => runTeamRequest(readAgentFolders(request(), agentId)),
    addAgentFolder: (input) => runTeamRequest(addAgentFolder(request(), input)),
    removeAgentFolder: (input) => runTeamRequest(removeAgentFolder(request(), input)),
    addAgentExclusion: (input) => runTeamRequest(excludeAgentFolder(request(), input)),
    removeAgentExclusion: (input) => runTeamRequest(includeAgentFolder(request(), input)),
    browseAgentFolders: (input) => runTeamRequest(browseAgentFolders(request(), input)),
  };
}

export function webChannelFoldersApi(request: () => TeamApiRequest): ChannelFoldersApi {
  return {
    listChannelFolders: (channelId) => runTeamRequest(readChannelFolders(request(), channelId)),
    addChannelFolder: (input) => runTeamRequest(addChannelFolder(request(), input)),
    removeChannelFolder: (input) => runTeamRequest(removeChannelFolder(request(), input)),
    browseChannelFolders: (input) => runTeamRequest(browseChannelFolders(request(), input)),
  };
}

export function webAgentInstructionsApi(request: () => TeamApiRequest): AgentInstructionsApi {
  return {
    readAgentInstructions: (agentId) =>
      request()("POST", AGENT_INSTRUCTIONS_ROUTES.read, decodeAgentInstructionsFileFromMain, { agentId }),
    saveAgentInstructions: ({ agentId, text, expected }) =>
      request()("POST", AGENT_INSTRUCTIONS_ROUTES.save, decodeAgentInstructionsFileFromMain, {
        agentId,
        text,
        expected,
      }),
  };
}

export function webRoutineModelsCalls(request: () => TeamApiRequest): RoutineModelsCalls {
  return {
    list: (input) => runTeamRequest(listRoutineModels(request(), input)),
    set: (input) => runTeamRequest(setRoutineModel(request(), input)),
  };
}

export function webRoutineResultsCalls(request: () => TeamApiRequest): RoutineResultsCalls {
  return {
    options: () => runTeamRequest(listRoutineResultOptions(request())),
    destination: (input) => runTeamRequest(getRoutineResultDestination(request(), input)),
    setDestination: (input) => runTeamRequest(setRoutineResultDestination(request(), input)),
  };
}

export function webAgentMemoryLimit(request: () => TeamApiRequest): () => Promise<number> {
  return async () => (await runTeamRequest(getHostAgentMemoryLimit(request()))).limit;
}

export async function webAgentSkillLimit(request: TeamApiRequest, supported: boolean): Promise<number> {
  return supported ? (await runTeamRequest(getHostAgentSkillLimit(request))).limit : FIXED_AGENT_SKILL_LIMIT;
}
