import { join } from "node:path";
import type { AgentEvent } from "@openbot/contracts/ipc";
import type { DiscordApiErrorCode, DiscordApiRequest } from "@openbot/contracts/signal-protocol/discord-api";
import { Effect } from "effect";
import { decodeDiscordApiRequest, type makeDiscordApi } from "../remote/api/src/discord-api";
import { DiscordState } from "../remote/api/src/discord-events";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { type MessagingCredentials, MessagingService } from "../src/backend/messaging/messaging-service";
import { MessagingThreads } from "../src/backend/messaging/messaging-threads";
import {
  DiscordApiError,
  MessagingAdapterError,
  type MessagingIngress,
} from "../src/backend/messaging/messaging-types";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import { idleAgentBrowser, unusedInCheck } from "./provider-fakes/host";

export function memoryCredentials(): MessagingCredentials & { keys(): string[] } {
  const values = new Map<string, Record<string, string>>();
  return {
    keys: () => [...values.keys()],
    status: (connectionId) => (values.has(connectionId) ? "saved" : "missing"),
    get: (connectionId) => values.get(connectionId) ?? null,
    set: (connectionId, value) => Effect.sync(() => void values.set(connectionId, value)),
    clear: (connectionId) => Effect.sync(() => void values.delete(connectionId)),
    retain: (connectionIds) =>
      Effect.sync(() => {
        for (const key of values.keys()) if (!connectionIds.has(key)) values.delete(key);
      }),
  };
}

type MessagingOptions = ConstructorParameters<typeof MessagingService>[0];

export async function withMessaging<T>(
  folders: { userData: string; home: string },
  options: (
    threads: MessagingThreads,
    agents: AgentService,
  ) => Pick<MessagingOptions, "credentials" | "drivers"> &
    Partial<MessagingOptions> & { onAgentEvents?: (listener: (event: AgentEvent) => void) => void },
  use: (services: {
    messaging: MessagingService;
    threads: MessagingThreads;
    mailbox: MailboxStore;
    agents: AgentService;
  }) => Promise<T>,
): Promise<T> {
  const { userData, home } = folders;
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
  await runCauseEffect(sidebar.initialize());
  await runCauseEffect(store.initialize());
  await runCauseEffect(mailbox.initialize());
  const agents = new AgentService({ store, mailbox, browser: idleAgentBrowser, sidebarLayout: sidebar });
  const threads = new MessagingThreads(store.database, mailbox, {
    schedule: () => {},
    queueChanged: () => {},
    busy: () => false,
    laneBusy: () => false,
    interrupt: unusedInCheck,
    forgetThread: () => Effect.void,
    ownChat: () => false,
    appendSystemMessage: () => {},
    contextSession: () => null,
    progressUpdates: () => null,
  });
  const { onAgentEvents, ...overrides } = options(threads, agents);
  const messaging = new MessagingService({
    threads,
    agents: {
      listAgents: () => agents.listAgents(),
      respondToApproval: (input) => agents.respondToApproval(input),
      approvalExecutionThreadId: (requestId) => agents.approvalExecutionThreadId(requestId),
      onEvent: (listener) => {
        onAgentEvents?.(listener);
        return () => {};
      },
      createAgentProfile: (input) => agents.createAgentProfile(input),
      createMemory: (input) => agents.createMemory(input),
      ensureDeletable: (agentId) => agents.ensureAgentDeletable(agentId),
      deleteAgent: (agentId) => agents.deleteAgent(agentId),
      sidebarChatIds: () => agents.sidebarChatIds(),
    },
    downloadsRoot: join(userData, "messaging-downloads"),
    sidebar,
    ...overrides,
  });
  await runCauseEffect(messaging.start());
  try {
    return await use({ messaging, threads, mailbox, agents });
  } finally {
    await runCauseEffect(messaging.stop());
    await runCauseEffect(agents.stop());
    database.close();
  }
}

export const discordGateway = (t: string, d: unknown): Parameters<DiscordState["handle"]>[0] =>
  JSON.parse(JSON.stringify({ op: 0, s: 1, t, d }));

export function discordRelayIngress(
  signalApi: ReturnType<typeof makeDiscordApi>,
  hostRequests: DiscordApiRequest[],
): MessagingIngress {
  return {
    acquire: () => () => {},
    state: () => "online",
    onState: () => () => {},
    handle: () => {},
    telegram: { available: () => false, call: unusedInCheck, download: unusedInCheck, upload: unusedInCheck },
    reconnect: () => {},
    onDiscordRoutes: () => () => {},
    onLinkedRoutes: () => () => {},
    discord: (request, decode) => {
      hostRequests.push(request);
      const decoded = decodeDiscordApiRequest(JSON.parse(JSON.stringify(request)));
      const refused = (code: DiscordApiErrorCode) =>
        Effect.fail(new MessagingAdapterError({ cause: new DiscordApiError(request.op, code) }));
      if (!decoded) return refused("invalid_request");
      return signalApi.call(decoded, null).pipe(
        Effect.map((result) => decode(JSON.parse(JSON.stringify(result)))),
        Effect.catch((failure) => refused(failure.code)),
      );
    },
  };
}

export function readyDiscordState(applicationId: string, guildIds: readonly string[]): DiscordState {
  const state = new DiscordState(applicationId);
  state.handle(
    discordGateway("READY", {
      v: 10,
      user: { id: applicationId, username: "OpenBot", bot: true },
      application: { id: applicationId, flags: 0 },
      guilds: guildIds.map((id) => ({ id, unavailable: true })),
      session_id: "session",
      resume_gateway_url: "wss://gateway.discord.gg",
      shard: [0, 1],
    }),
  );
  return state;
}
