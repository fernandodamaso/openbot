import type { TeamCurrentCapability } from "@openbot/contracts/team-protocol/current";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteServerManager } from "../remote-server-manager";

export function capabilityPost<Body = unknown>(
  remoteServers: Pick<RemoteServerManager, "request" | "supportsCapability">,
  capability: TeamCurrentCapability,
  unsupportedMessage: string,
) {
  return <T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body?: Body): Promise<T> => {
    if (!remoteServers.supportsCapability(serverId, capability)) throw new Error(unsupportedMessage);
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body: body ?? {} }));
  };
}
