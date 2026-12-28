import { type AgentEvent, agentMemoryAppConfig, type TeamRealtimeEvent } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { runTeamRequest } from "@openbot/team-client";
import {
  readAgentMemorySource,
  saveMcpServer,
  testMcpServer,
  updateAgentMemorySource,
} from "@openbot/team-client/team-admin-requests";
import type { TeamApiRequest } from "@openbot/team-client/team-api-requests";
import type {
  AgentMemorySourceApi,
  AgentMemorySourceRelay,
  SelfHostedMemorySourceConnection,
} from "@openbot/ui/features/conversation/AgentMemorySource";
import { memorySourceChanges } from "../conversation/memory-source-port";
import { webMcpRelay } from "./web-mcp-relay";

type HostEvents = (listener: (event: AgentEvent | TeamRealtimeEvent) => void) => () => void;

export function webMemorySourceApi(
  request: () => TeamApiRequest,
  onHostEvent: HostEvents,
  hostedReturn: () => boolean,
  selfHosted: () => boolean,
): AgentMemorySourceApi {
  const waiting = new Map<string, (relay: AgentMemorySourceRelay | null) => void>();
  const relay = webMcpRelay((url, page) => {
    waiting.get(url)?.(
      page
        ? {
            page,
            open: () => relay.open(url),
            paste: (address) => relay.paste(url, address),
            cancel: () => relay.cancel(url),
          }
        : null,
    );
  }, hostedReturn);
  const connectSelfHosted = async (
    app: Parameters<NonNullable<AgentMemorySourceApi["connectSelfHosted"]>>[0],
    agentId: string,
    connection: SelfHostedMemorySourceConnection,
  ) => {
    const config = agentMemoryAppConfig(app, agentId, {
      url: connection.url,
      apiKey: connection.apiKey,
    });
    if (connection.keepApiKey) return config.id;
    const result = await runTeamRequest(testMcpServer(request(), { config }));
    if (connection.isCancelled?.()) return config.id;
    if (result.error) throw new Error(result.error);
    await runTeamRequest(saveMcpServer(request(), { config }));
    return config.id;
  };
  return {
    read: (agentId) => runTeamRequest(readAgentMemorySource(request(), agentId)),
    update: (input) => runTeamRequest(updateAgentMemorySource(request(), input)),
    signIn: async (app, agentId, onRelay) => {
      const config = agentMemoryAppConfig(app, agentId);
      const show = onRelay ?? (() => undefined);
      waiting.set(config.url, show);
      try {
        const result = await relay.signIn(request(), config);
        if (!result) throw new Error(sourceText("error.mcp.signInOnHost"));
        if (result.error) throw new Error(result.error);
      } finally {
        if (waiting.get(config.url) === show) waiting.delete(config.url);
        show(null);
      }
      await runTeamRequest(saveMcpServer(request(), { config }));
      return config.id;
    },
    get connectSelfHosted() {
      return selfHosted() ? connectSelfHosted : undefined;
    },
    cancelSignIn: (app, agentId) => relay.cancel(agentMemoryAppConfig(app, agentId).url),
    subscribe: (agentId, listener) => {
      const changed = memorySourceChanges(agentId, listener);
      return onHostEvent((event) => {
        if (event.type === "agents-changed") changed(event.agents);
      });
    },
  };
}
