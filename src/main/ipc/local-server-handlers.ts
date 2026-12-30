import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { LocalServers } from "../local-servers/local-servers";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { stringPayload } from "./validation";

export interface LocalServerIpcDependencies {
  localServers: LocalServers | null;
}

export function localServerIpcHandlers({
  localServers,
}: LocalServerIpcDependencies): Pick<IpcGroupHandlers, "localServers"> {
  const available = (): LocalServers => {
    if (!localServers) throw new Error("This process has no servers of its own.");
    return localServers;
  };
  return {
    localServers: {
      recoveryAvailable: handler(() => localServers?.recoveryAvailable() ?? false),
      leftDefault: handler(() => localServers?.leftDefault() ?? false),
      restoreDefault: handler(() => runCauseEffect(available().recoverDefault("restore"))),
      discardDefault: handler(() => runCauseEffect(available().recoverDefault("discard"))),
      create: payloadHandler(stringPayload("name", INPUT_LIMITS.serverName), (name) =>
        runCauseEffect(available().create(name)),
      ),
      restart: payloadHandler(stringPayload("serverId"), (serverId) => runCauseEffect(available().restart(serverId))),
      delete: payloadHandler(stringPayload("serverId"), (serverId) => runCauseEffect(available().delete(serverId))),
    },
  };
}
