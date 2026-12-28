import { parseSaveAgentInstructionsInput } from "@openbot/contracts/ipc";
import {
  AGENT_INSTRUCTIONS_CAPABILITY,
  AGENT_INSTRUCTIONS_ROUTES,
} from "@openbot/contracts/team-protocol/agent-instructions-v1";
import { sourceText } from "@openbot/i18n/source";
import { shell } from "electron";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { AgentInstructionsFiles } from "../agent-instructions-files";
import { decodeRemoteAgentInstructionsFile } from "../remote-agent-decoding";
import type { RemoteServerManager } from "../remote-server-manager";
import { parseAgentId } from "./agent-inputs";
import { type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { scopedHandler } from "./scoped-handler";

type AgentInstructionsRemoteServers = Pick<RemoteServerManager, "request" | "supportsCapability">;

export interface AgentInstructionsIpcDependencies {
  files: AgentInstructionsFiles;
  remoteServers: AgentInstructionsRemoteServers;
}

export function agentInstructionsIpcHandlers({
  files,
  remoteServers,
}: AgentInstructionsIpcDependencies): Pick<IpcGroupHandlers, "agentInstructions"> {
  function remote(serverId: string, path: string, body: unknown) {
    if (!remoteServers.supportsCapability(serverId, AGENT_INSTRUCTIONS_CAPABILITY))
      throw new Error(sourceText("error.team.agentInstructionsUnsupported"));
    return runCauseEffect(
      remoteServers.request(serverId, path, decodeRemoteAgentInstructionsFile, { method: "POST", body }),
    );
  }

  return {
    agentInstructions: {
      readAgentInstructions: scopedHandler(parseAgentId, {
        local: (agentId) => files.read(agentId),
        remote: (agentId, serverId) => remote(serverId, AGENT_INSTRUCTIONS_ROUTES.read, { agentId }),
      }),
      saveAgentInstructions: scopedHandler(parseSaveAgentInstructionsInput, {
        local: (input) => files.save(input),
        remote: (input, serverId) => remote(serverId, AGENT_INSTRUCTIONS_ROUTES.save, input),
      }),
      revealAgentInstructions: payloadHandler(parseAgentId, async (agentId) => {
        shell.showItemInFolder(await files.revealPath(agentId));
      }),
    },
  };
}
