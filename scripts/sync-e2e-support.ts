import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createInviteUrl, parseInviteUrl } from "@openbot/contracts/invite-links";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import { decodeSyncServerMessage, type SyncServerMessage } from "@openbot/contracts/team-protocol/sync-v1";
import { Effect } from "effect";
import type { AgentAccessState } from "../src/main/agent-access-store";
import type { TeamApiAgentAccess, TeamApiOptions } from "../src/main/team-api/dependencies";
import type { TeamStore } from "../src/main/team-store";
import { unusedInCheck } from "./provider-fakes/host";
import { openEventSocket, record, type TeamApiCall, text } from "./team-api-test-client";

type Barrier = Extract<SyncServerMessage, { type: "sync-barrier" }>;

export interface SyncQueueSocket {
  readonly queue: SyncServerMessage[];
  readonly closed: Promise<number>;
  send(value: unknown): void;
  wait<T>(read: () => T | undefined): Promise<T>;
  next<T extends SyncServerMessage>(match: (message: SyncServerMessage) => message is T): Promise<T>;
  barrier(): Promise<void>;
  close(): Promise<number>;
}

export function createAgentAccess(team: TeamStore) {
  let levels: AgentAccessState = { revision: 0, everyone: {}, roles: [] };
  const listeners = new Set<(serverId: string, state: AgentAccessState) => void>();
  const agentAccess: TeamApiAgentAccess = {
    get: () => levels,
    levels: () => levels,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: unusedInCheck,
    copyAgent: unusedInCheck,
  };
  const setAccess = (state: AgentAccessState): void => {
    levels = state;
    for (const listener of listeners) listener(team.getIdentity()?.serverId ?? "", levels);
  };
  return { agentAccess, setAccess };
}

export function inviteCreator(team: TeamStore, port: () => number): TeamApiOptions["createInvite"] {
  return (input) =>
    Effect.gen(function* () {
      const identity = team.getIdentity();
      assert.ok(identity, "The host has no identity.");
      const invite = yield* team.createInvite(input.role, input.email, {});
      return {
        id: invite.id,
        role: input.role,
        expiresAt: invite.expiresAt,
        usedAt: null,
        inviteUrl: createInviteUrl(
          {
            apiUrl: `http://localhost:${port()}`,
            serverId: identity.serverId,
            fingerprint: identity.fingerprint,
            token: invite.token,
          },
          { allowLocalDevelopmentApiUrl: true },
        ),
        email: invite.email,
        permanent: invite.permanent,
        useCount: invite.useCount,
      };
    });
}

export async function joinMember(
  call: TeamApiCall,
  ownerToken: string,
  credentials: { username: string; password: string },
): Promise<void> {
  const created = await call("POST", TEAM_API_ROUTES.team.invites, { token: ownerToken, body: { role: "member" } });
  assert.equal(created.status, 201, `Invite creation returned ${created.status}.`);
  const link = parseInviteUrl(text(record(created.body, "invite").inviteUrl, "invite link"), {
    allowLocalDevelopmentApiUrl: true,
  });
  const joined = await call("POST", TEAM_API_ROUTES.join.server, { body: { inviteToken: link.token, ...credentials } });
  assert.equal(joined.status, 201, `Join returned ${joined.status}.`);
}

export async function openSyncSocket(options: {
  port: number;
  token: string;
  capabilities: readonly string[];
  sockets: WebSocket[];
  onSync?: ((message: SyncServerMessage) => void) | undefined;
  onMessage?: (value: unknown, sync: SyncServerMessage | null) => void;
}): Promise<SyncQueueSocket> {
  const queue: SyncServerMessage[] = [];
  const waiters = new Set<() => void>();
  const socket = await openEventSocket(options.port, options.token, (value) => {
    const sync = decodeSyncServerMessage(value);
    options.onMessage?.(value, sync);
    if (sync && options.onSync) options.onSync(sync);
    else if (sync) queue.push(sync);
    for (const wake of [...waiters]) wake();
  });
  options.sockets.push(socket);
  const closed = new Promise<number>((resolveClose) =>
    socket.addEventListener("close", (event) => resolveClose(event.code), { once: true }),
  );
  const send = (value: unknown) => socket.send(JSON.stringify(value));
  const wait = <T>(read: () => T | undefined): Promise<T> =>
    new Promise<T>((resolveWait) => {
      const wake = () => {
        const value = read();
        if (value === undefined) return;
        waiters.delete(wake);
        resolveWait(value);
      };
      waiters.add(wake);
      wake();
    });
  const next = <T extends SyncServerMessage>(match: (message: SyncServerMessage) => message is T): Promise<T> =>
    wait(() => {
      const found = queue.find(match);
      if (found) queue.splice(queue.indexOf(found), 1);
      return found;
    });
  send({ type: "agent-event-scope", includeConversations: false, capabilities: options.capabilities });
  return {
    queue,
    closed,
    send,
    wait,
    next,
    async barrier() {
      const id = randomUUID();
      send({ type: "sync-barrier", id });
      await next((message): message is Barrier => message.type === "sync-barrier" && message.id === id);
    },
    async close() {
      socket.close();
      return closed;
    },
  };
}
