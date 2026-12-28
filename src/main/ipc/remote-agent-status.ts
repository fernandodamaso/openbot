import { type AgentStatus, decodeProviderModelSources, withModelSources } from "@openbot/contracts/ipc";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  PROVIDER_MODEL_SOURCE_CAPABILITY,
  PROVIDER_MODEL_SOURCE_ROUTES,
} from "@openbot/contracts/team-protocol/provider-model-source-v1";
import { Effect } from "effect";
import { decodeAgentStatusFromHost } from "../remote-agent-decoding";
import type { RemoteServerManager } from "../remote-server-manager";

export const readRemoteAgentStatus = Effect.fn("RemoteAgentStatus.read")(function* (
  remoteServers: Pick<RemoteServerManager, "request" | "supportsCapability">,
  serverId: string,
) {
  const status = remoteServers.request(serverId, TEAM_API_ROUTES.agents.status, decodeAgentStatusFromHost);
  const sources = remoteServers.supportsCapability(serverId, PROVIDER_MODEL_SOURCE_CAPABILITY)
    ? remoteServers
        .request(serverId, PROVIDER_MODEL_SOURCE_ROUTES.list, decodeProviderModelSources, { method: "POST", body: {} })
        .pipe(Effect.orElseSucceed(() => []))
    : Effect.succeed([]);
  const [rows, listed] = yield* Effect.all([status, sources], { concurrency: "unbounded" });
  return withModelSources(rows, listed) satisfies AgentStatus;
});
