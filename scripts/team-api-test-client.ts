import assert from "node:assert/strict";
import type { AgentAccessChange } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_PROTOCOL_V1_WEBSOCKET,
  TEAM_PROTOCOL_VERSION_HEADER,
  teamCapabilityHeaders,
} from "@openbot/contracts/team-protocol";
import { AGENT_ACCESS_CODECS, AGENT_ACCESS_ROUTES } from "@openbot/contracts/team-protocol/agent-access-v1";
import { teamCapabilitiesForProtocol } from "@openbot/contracts/team-protocol/current";
import { Effect } from "effect";
import type { AgentService } from "../src/backend/agent-service";
import { runCauseEffect } from "../src/backend/effect-boundary";

export interface TeamApiAnswer {
  status: number;
  body: unknown;
}

export interface TeamApiInput {
  token?: string;
  body?: unknown;
  protocol?: number;
  capabilities?: readonly string[];
}

export type TeamApiCall = (method: string, path: string, input?: TeamApiInput) => Promise<TeamApiAnswer>;

export function createTeamApiCall(client: {
  port: () => number;
  version: string;
  protocol: number;
  capabilities?: readonly string[];
}): TeamApiCall {
  return async (method, path, input = {}) => {
    const protocol = input.protocol ?? client.protocol;
    const capabilities = input.capabilities ?? client.capabilities ?? teamCapabilitiesForProtocol(protocol);
    const headers: Record<string, string> = {
      Accept: "application/json",
      [TEAM_PROTOCOL_VERSION_HEADER]: String(protocol),
      [TEAM_APP_VERSION_HEADER]: client.version,
      ...teamCapabilityHeaders(protocol, capabilities),
    };
    if (input.body !== undefined) headers["Content-Type"] = "application/json";
    if (input.token) headers.Authorization = `Bearer ${input.token}`;
    const response = await fetch(`http://127.0.0.1:${client.port()}${path}`, {
      method,
      headers,
      body: input.body === undefined ? null : JSON.stringify(input.body),
    });
    const body = await response.text();
    return { status: response.status, body: body ? JSON.parse(body) : null };
  };
}

export function record(value: unknown, label: string): DynamicRecord {
  assert.ok(isDynamicRecord(value), `${label} is not an object.`);
  return value;
}

export function text(value: unknown, label: string): string {
  assert.ok(typeof value === "string", `${label} is not text.`);
  return value;
}

export async function login(call: TeamApiCall, credentials: { username: string; password: string }): Promise<string> {
  const response = await call("POST", TEAM_API_ROUTES.auth.login, { body: credentials });
  assert.equal(response.status, 200, `Sign-in returned ${response.status}.`);
  return text(record(response.body, "login").sessionToken, "session token");
}

export async function setAgentLevels(
  call: TeamApiCall,
  ownerToken: string,
  everyone: AgentAccessChange["everyone"],
): Promise<void> {
  const codec = AGENT_ACCESS_CODECS.get(AGENT_ACCESS_ROUTES.set);
  assert.ok(codec);
  const body: AgentAccessChange = { revision: 0, everyone, roles: [] };
  codec.request(body);
  const response = await call("POST", AGENT_ACCESS_ROUTES.set, { token: ownerToken, body });
  assert.equal(response.status, 200, `Saving the roles returned ${response.status}.`);
}

export async function openEventSocket(
  port: number,
  token: string,
  onMessage?: (value: unknown) => void,
): Promise<WebSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
    TEAM_PROTOCOL_V1_WEBSOCKET,
    `openbot-token.${token}`,
  ]);
  if (onMessage) socket.addEventListener("message", (event) => onMessage(JSON.parse(String(event.data))));
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
  });
  return socket;
}

export function nextMessage<T>(socket: WebSocket, pick: (value: unknown) => T | null): Promise<T> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      const picked = pick(JSON.parse(String(event.data)));
      if (picked === null) return;
      socket.removeEventListener("message", onMessage);
      resolve(picked);
    };
    socket.addEventListener("message", onMessage);
    socket.addEventListener("close", (event) => reject(new Error(`The event socket closed: ${event.code}.`)), {
      once: true,
    });
  });
}

export async function openEventScope(
  port: number,
  token: string,
  capabilities: readonly string[],
  onMessage?: (value: unknown) => void,
): Promise<WebSocket> {
  const socket = await openEventSocket(port, token, onMessage);
  const snapshot = nextMessage(socket, (value) =>
    isDynamicRecord(value) && value.type === "runtime-snapshot" ? value : null,
  );
  socket.send(JSON.stringify({ type: "agent-event-scope", includeConversations: false, capabilities }));
  await snapshot;
  return socket;
}

interface RunningHost {
  server: { stop(): Effect.Effect<void, unknown> };
  agents: Pick<AgentService, "stop">;
  database: { close(): void };
}

export async function stopTeamApiHost(host: RunningHost, closeServices?: () => Promise<unknown>): Promise<void> {
  await Effect.runPromise(host.server.stop()).catch(() => undefined);
  await closeServices?.();
  await runCauseEffect(host.agents.stop()).catch(() => undefined);
  host.database.close();
}
