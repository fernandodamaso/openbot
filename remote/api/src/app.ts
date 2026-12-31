import { createSecretKey, randomUUID } from "node:crypto";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import {
  AUTH_EVENT_STORE_HEADER,
  AUTH_EVENT_STORE_VERSION,
  AUTH_EVENT_STORED_HEADER,
  type RemoteAuthEvent,
} from "@openbot/contracts/signal-protocol/auth-events";
import {
  DISCORD_UPLOAD_BYTES_LIMIT,
  type DiscordApiErrorBody,
  type DiscordApiErrorCode,
  type DiscordApiRequest,
} from "@openbot/contracts/signal-protocol/discord-api";
import { DISCORD_API_PATH } from "@openbot/contracts/signal-protocol/discord-route";
import {
  GITHUB_DELIVERY_BODY_BYTES_LIMIT,
  GITHUB_DELIVERY_HEADER,
  GITHUB_DELIVERY_ID_PATTERN,
  GITHUB_EVENT_HEADER,
  GITHUB_EVENT_PATTERN,
  GITHUB_EVENTS_PATH,
  GITHUB_SIGNATURE_HEADER,
  GITHUB_SIGNATURE_PATTERN,
} from "@openbot/contracts/signal-protocol/github-route";
import {
  GOOGLE_MCP_DAILY_UNITS_HEADER,
  GOOGLE_MCP_UNITS_TODAY_HEADER,
  GOOGLE_OAUTH_TOKEN_PATH,
} from "@openbot/contracts/signal-protocol/google-oauth";
import type { IngressRoute } from "@openbot/contracts/signal-protocol/ingress-queue";
import {
  MCP_RELAY_HOST_TIMEOUT_MS,
  MCP_RELAY_PATH,
  MCP_RELAY_REQUEST_BYTES_LIMIT,
  MCP_RELAY_RESPONSE_BYTES_LIMIT,
  MCP_RELAY_TOKEN_PATTERN,
} from "@openbot/contracts/signal-protocol/mcp-relay";
import {
  SIGNAL_MESSAGE_BYTES_LIMIT,
  SIGNAL_TEAM_RELAY_PATH,
  WEBHOOK_DELIVERY_BODY_BYTES_LIMIT,
} from "@openbot/contracts/signal-protocol/messages";
import { SLACK_EVENTS_PATH } from "@openbot/contracts/signal-protocol/slack-route";
import {
  TELEGRAM_BOT_ID_PATTERN,
  TELEGRAM_CHAT_ID_PATTERN,
  TELEGRAM_FILE_BYTES_LIMIT,
  TELEGRAM_FILES_PATH,
  TELEGRAM_LINK_CODE_PATTERN,
  TELEGRAM_UPDATE_BYTES_LIMIT,
  TELEGRAM_UPDATES_PATH,
  TELEGRAM_UPLOADS_PATH,
  type TelegramUploadAnswer,
} from "@openbot/contracts/signal-protocol/telegram-route";
import {
  decodeWatchRelayHttpRequest,
  WATCH_RELAY_BODY_BYTES_LIMIT,
  WATCH_RELAY_PATH,
  WATCH_RELAY_VERSION,
  type WatchRelayHttpReply,
} from "@openbot/contracts/signal-protocol/watch-relay";
import {
  NOTION_SIGNATURE_HEADER,
  NOTION_VERIFY_BODY_BYTES_LIMIT,
  NOTION_VERIFY_SIGNATURE,
  NOTION_VERIFY_TOKEN_PATTERN,
  NOTION_WEBHOOK_FORMAT,
  STANDARD_WEBHOOK_HEADER_SETS,
  STANDARD_WEBHOOK_SIGNATURE_PATTERN,
  STANDARD_WEBHOOKS_FORMAT,
  URL_TOKEN_WEBHOOK_FORMAT,
  WEBHOOK_DELIVERY_ID_HEADER,
  WEBHOOK_DELIVERY_ID_PATTERN,
  WEBHOOK_EVENTS_PATH,
  WEBHOOK_FORM_BODY,
  WEBHOOK_ROUTE_ID_PATTERN,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_SIGNATURE_PATTERN,
  WEBHOOK_TIMESTAMP_HEADER,
  WEBHOOK_TIMESTAMP_PATTERN,
  WEBHOOK_URL_TOKEN_PATTERN,
  type WebhookSignatureFormat,
} from "@openbot/contracts/signal-protocol/webhook-route";
import type { Server, ServerWebSocket, TLSOptions } from "bun";
import { Effect, type ManagedRuntime, Result } from "effect";
import { z } from "zod";
import { readBoundedStream } from "./bounded-stream";
import type { RemoteApiConfig } from "./config";
import { type DiscordApi, type DiscordUpload, decodeDiscordApiRequest } from "./discord-api";
import type { SignalEntry } from "./entry";
import {
  decodeGoogleOAuthTokenRequest,
  exchangeGoogleToken,
  GOOGLE_OAUTH_REQUEST_BYTES_LIMIT,
  googleAppsOverLimit,
  googleOAuthError,
} from "./google-oauth";
import {
  EVENT_FORWARD_LIMITS,
  type ForwardCheck,
  type ForwardLimits,
  forwardRefusedResponse,
  type IngressForward,
} from "./ingress-forward";
import type { IngressHome } from "./ingress-queue";
import { SLACK_DELIVERY_BODY_BYTES_LIMIT, type SlackDeliveryKind } from "./protocol";
import { sameSecret } from "./same-secret";
import {
  AUTHENTICATION_FAILURE_REASONS,
  AUTHENTICATION_UNAVAILABLE_REASONS,
  type SignalService,
  type SignalSocket,
  SignalTokens,
  type SlackDeliveryResponse,
  type TelegramLinkFailure,
  type WatchRelayAnswer,
  type WatchRelayErrorCode,
  WEBHOOK_ANSWER_STATUSES,
  type WebhookAnswerStatus,
  type WebhookDelivery,
} from "./signal-service";
import { telegramFailure } from "./telegram";
import { verifyGitHubSignature, verifySlackSignature, verifyWebhookSignature } from "./tokens";
import type { TurnRelays } from "./turn-relays";

const UTF8_DECODER = new TextDecoder();
const UTF8_FATAL_DECODER = new TextDecoder("utf-8", { fatal: true });
const SLACK_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const SLACK_BOT_ID_PATTERN = /^B[A-Z0-9]{1,127}$/u;
const SLACK_BLOCK_DEPTH_LIMIT = 4;
const SLACK_RETRY_REASON_PATTERN = /^[a-z0-9_]{1,64}$/u;
const DISCORD_SESSION_PATTERN = /^Bearer ([A-Za-z0-9_-]{43})$/u;
const TICKET_BEARER_PATTERN = /^Bearer ([A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,512})$/u;
const DISCORD_JSON_BODY_BYTES_LIMIT = 512 * 1024;
const DISCORD_UPLOAD_BODY_BYTES_LIMIT = DISCORD_UPLOAD_BYTES_LIMIT + 64 * 1024;
const AUTH_EVENT_BODY_BYTES_LIMIT = 64 * 1024;
const CONNECTED_HOSTS_PATH = "/internal/connected-hosts";
const CONNECTED_HOSTS_BODY_BYTES_LIMIT = 256 * 1024;
const connectedHostsRequestSchema = z.strictObject({ hostIds: z.array(z.string().min(1).max(128)).max(2_000) });
const WATCH_TICKET_PATTERN = /^Bearer ([A-Za-z0-9._-]{1,8192})$/u;
const DIRECT_REQUEST: ForwardCheck = { kind: "direct" };

const githubRequestSchema = z.object({
  installation: z.object({ id: z.int().positive() }),
  repository: z.object({ id: z.int().positive() }),
});

const telegramChatSchema = z.object({ id: z.int(), type: z.string().optional().catch(undefined) });
const telegramEntitiesSchema = z
  .array(z.object({ type: z.string() }))
  .optional()
  .catch(undefined);
const telegramUpdateSchema = z.object({
  message: z
    .object({
      chat: telegramChatSchema,
      text: z.string().optional(),
      entities: telegramEntitiesSchema,
      caption_entities: telegramEntitiesSchema,
      reply_to_message: z.unknown().optional(),
      message_thread_id: z.unknown().optional(),
      new_chat_title: z.unknown().optional(),
      left_chat_member: z.unknown().optional(),
      migrate_to_chat_id: z.unknown().optional(),
    })
    .optional(),
  edited_message: z.object({ chat: telegramChatSchema }).optional(),
  callback_query: z.object({ id: z.string(), message: z.object({ chat: telegramChatSchema }).optional() }).optional(),
  my_chat_member: z.object({ chat: telegramChatSchema }).optional(),
});
const TELEGRAM_START_PATTERN = new RegExp(
  `^/start(?:@[A-Za-z0-9_]{1,64})?\\s+(${TELEGRAM_LINK_CODE_PATTERN.source.slice(1, -1)})$`,
  "u",
);

export const HANDOFF_NOT_HELD_HEADER = "OpenBot-Handoff";
export const HANDOFF_NOT_HELD = "not-held";

export interface AppHandoff {
  linked(): boolean;
  isOld(): boolean;
  forwarded(request: Request): boolean;
  address(request: Request): string | null;
  forward(
    request: Request,
    body: Uint8Array<ArrayBuffer>,
    remoteAddress: string | undefined,
    timeoutMilliseconds?: number,
  ): Promise<Response | null>;
  authEvent(body: string): Promise<boolean>;
  discordCall(contentType: string, body: Uint8Array<ArrayBuffer>): Promise<Response | null>;
}

export interface RemoteApiAppOptions {
  handoff: AppHandoff;
  ingressForward: IngressForward;
  authEventApplied: () => void;
  slackWorkspaceRemoved: (removal: SlackWorkspaceRemoval) => Effect.Effect<void, { readonly message: string }>;
  authEventStore: AuthEventStore | null;
}

export interface SlackWorkspaceRemoval {
  appId: string;
  teamId: string;
  removedAt: number;
}

export interface AuthEventStore {
  append(body: string): Effect.Effect<boolean>;
}

export function applyAuthEvent(signal: SignalService, event: RemoteAuthEvent): void {
  if (event.type === "remote-auth-changed") signal.revoke(event.hostId, event.authEpoch);
  else if (event.type === "account-profile-changed") signal.profileChanged(event.userId);
  else if (event.type === "account-servers-changed") signal.serversChanged(event.userId);
  else if (event.type === "slack-route-revoked") signal.revokeSlackRoute(event.appId, event.teamId, event.through);
  else if (event.type === "telegram-route-revoked")
    signal.revokeTelegramRoute(event.botId, event.chatId, event.through);
  else if (event.type === "discord-route-revoked") signal.revokeDiscordRoute(event.guildId, event.through);
  else if (event.type === "webhook-route-revoked") signal.revokeWebhookRoute(event.routeId, event.through);
  else if (event.type === "remote-membership-revoked")
    signal.revokeMembership(event.hostId, event.membershipId, event.revokedAt);
  else signal.revokeSession(event.sessionId, event.hostId);
}

function notHeldResponse(): Response {
  return new Response(null, {
    status: 421,
    headers: { "Cache-Control": "no-store", [HANDOFF_NOT_HELD_HEADER]: HANDOFF_NOT_HELD },
  });
}

const JSON_CONTENT_HEADERS = { headers: { "Content-Type": "application/json; charset=utf-8" } } as const;
const READY_BODY = '{"service":"openbot-remote-api","status":"ready"}';
const notFoundResponse = () => new Response("Not found", { status: 404 });

type SignalWsData = {
  kind: "signal";
  id: string;
  ip: string;
  socket: SignalSocket | null;
};

type TeamRelayWsData = {
  kind: "team-relay";
  id: string;
  ip: string;
};

type RemoteWsData = SignalWsData | TeamRelayWsData;

class BunSignalSocket implements SignalSocket {
  readonly id: string;
  readonly ip: string;
  readonly #ws: ServerWebSocket<RemoteWsData>;

  constructor(id: string, ip: string, ws: ServerWebSocket<RemoteWsData>) {
    this.id = id;
    this.ip = ip;
    this.#ws = ws;
  }

  send(message: string): void {
    this.#ws.sendText(message);
  }

  ping(): void {
    this.#ws.ping();
  }

  bufferedBytes(): number {
    return this.#ws.getBufferedAmount();
  }

  close(code: number, reason: string): void {
    this.#ws.close(code, reason.slice(0, 123));
  }
}

class BunTeamRelaySocket {
  readonly id: string;
  readonly #ws: ServerWebSocket<RemoteWsData>;

  constructor(id: string, ws: ServerWebSocket<RemoteWsData>) {
    this.id = id;
    this.#ws = ws;
  }

  sendText(data: string): number {
    return this.#ws.sendText(data);
  }

  sendBinary(data: Uint8Array): number {
    return this.#ws.sendBinary(data);
  }

  close(code: number): void {
    this.#ws.close(code);
  }
}

interface RemoteApiListenOptions {
  hostname: string;
  port: number;
  reusePort?: boolean;
  tls?: TLSOptions;
}

interface RemoteApiApp {
  readonly server: Server<RemoteWsData> | null;
  listen(options: RemoteApiListenOptions): void;
  stop(closeActiveConnections?: boolean): Promise<void>;
  handle(request: Request): Promise<Response>;
}

function requestPathname(url: string): string {
  const schemeEnd = url.indexOf("://");
  const pathStart = schemeEnd >= 0 ? url.indexOf("/", schemeEnd + 3) : 0;
  if (pathStart < 0) return "/";
  const queryStart = url.indexOf("?", pathStart);
  return queryStart < 0 ? url.slice(pathStart) : url.slice(pathStart, queryStart);
}

function decodePathParam(segment: string): string | null {
  if (!segment.includes("%")) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function matchSingleSegment(pathname: string, prefix: string): string | null {
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  if (rest.length === 0 || rest.includes("/")) return null;
  return decodePathParam(rest);
}

function matchOneOrTwoSegments(pathname: string, prefix: string): [string, string | null] | null {
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  if (rest.length === 0) return null;
  const slash = rest.indexOf("/");
  if (slash < 0) {
    const first = decodePathParam(rest);
    return first !== null ? [first, null] : null;
  }
  if (slash === 0 || slash === rest.length - 1 || rest.indexOf("/", slash + 1) >= 0) return null;
  const first = decodePathParam(rest.slice(0, slash));
  const second = decodePathParam(rest.slice(slash + 1));
  return first !== null && second !== null ? [first, second] : null;
}

export function createRemoteApiApp(
  config: RemoteApiConfig,
  signal: SignalService,
  runtime: ManagedRuntime.ManagedRuntime<SignalTokens, never>,
  turnRelays: TurnRelays,
  entry: SignalEntry,
  discordApi: () => DiscordApi | null,
  options: RemoteApiAppOptions,
): RemoteApiApp {
  const { handoff, ingressForward } = options;
  const authWebhookKey = createSecretKey(Buffer.from(config.authWebhookSecret, "utf8"));
  const slackSigningKeys = config.slackSigningSecrets.map(({ appId, secret }) => ({
    appId,
    key: createSecretKey(Buffer.from(secret, "utf8")),
  }));
  const githubWebhookKey = config.githubWebhookSecret
    ? createSecretKey(Buffer.from(config.githubWebhookSecret, "utf8"))
    : null;
  const liveBody = JSON.stringify({
    service: "openbot-remote-api",
    status: "live",
    commit: config.sourceCommit,
  });
  const webhooksPrefix = `${WEBHOOK_EVENTS_PATH}/`;
  const mcpPrefix = `${MCP_RELAY_PATH}/`;
  const telegramUpdatesPrefix = `${TELEGRAM_UPDATES_PATH}/`;
  const telegramFilesPrefix = `${TELEGRAM_FILES_PATH}/`;
  const telegramUploadsPrefix = `${TELEGRAM_UPLOADS_PATH}/`;
  let socketSequence = 0;
  const handOff = async (
    request: Request,
    body: Uint8Array<ArrayBuffer>,
    remoteAddress: string | undefined,
    timeoutMilliseconds?: number,
  ): Promise<Response | null> => {
    if (!handoff.linked()) return null;
    if (handoff.forwarded(request)) return handoff.isOld() ? notHeldResponse() : null;
    return handoff.forward(request, body, handoff.address(request) ?? remoteAddress, timeoutMilliseconds);
  };
  const clientAddress = (request: Request, remoteAddress: string | undefined) =>
    signalClientIp(
      handoff.address(request) ?? remoteAddress,
      request.headers.get("x-forwarded-for"),
      config.trustProxy,
    );
  const isThisHome = (id: string | null) => (id === null ? entry.isEntry : id === config.signalId);
  const forwardToHome = async (
    route: IngressRoute,
    request: Request,
    body: Uint8Array<ArrayBuffer>,
    address: string,
    forward: ForwardCheck,
    limits = EVENT_FORWARD_LIMITS,
  ): Promise<Response | null> => {
    if (forward.kind !== "direct") return null;
    const sendTo = async (home: IngressHome | null): Promise<Response | null> => {
      if (!home || isThisHome(home.id)) return null;
      const origin = ingressForward.origin(home);
      if (!origin) return null;
      return runtime.runPromise(ingressForward.forward(origin, home, request, body, address, limits), {
        signal: request.signal,
      });
    };
    const locate = () => runtime.runPromise(signal.locateIngressHome(route, address), { signal: request.signal });
    const home = await locate();
    const sent = await sendTo(home);
    if (sent || !home || isThisHome(home.id)) return sent;
    signal.retryIngressHomeSoon(route);
    const moved = await locate();
    if (!moved || isThisHome(moved.id)) return null;
    const resent = moved.id === home.id ? null : await sendTo(moved);
    if (!resent) signal.retryIngressHomeSoon(route);
    return resent;
  };
  const receiveWebhook = async (
    request: Request,
    routeId: string,
    pathToken: string | null,
    remoteAddress: string | undefined,
  ): Promise<Response> => {
    const answer = (status: WebhookAnswerStatus) => {
      signal.recordWebhookAnswer(status);
      return webhookResponse(status);
    };
    if (!WEBHOOK_ROUTE_ID_PATTERN.test(routeId)) return answer(404);
    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (!Number.isFinite(declaredLength) || declaredLength > WEBHOOK_DELIVERY_BODY_BYTES_LIMIT) {
      return answer(413);
    }
    const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    const form = mediaType === FORM_MEDIA_TYPE;
    if (!isJsonMediaType(mediaType) && !form) return answer(415);
    let signed = webhookSignedHeaders(request.headers, pathToken);
    if (form && signed?.format !== URL_TOKEN_WEBHOOK_FORMAT) return answer(415);
    let body: Uint8Array<ArrayBuffer> | null = null;
    if (!signed) {
      if (pathToken !== null || !isJsonMediaType(mediaType) || declaredLength > NOTION_VERIFY_BODY_BYTES_LIMIT)
        return answer(401);
      body = await readBoundedStream(request.body, NOTION_VERIFY_BODY_BYTES_LIMIT);
      if (!body || !isNotionVerificationBody(body)) return answer(401);
      signed = notionVerifyDelivery();
    }
    let address = clientAddress(request, remoteAddress);
    let forward = DIRECT_REQUEST;
    if (ingressForward.marked(request)) {
      body ??= await readBoundedStream(request.body, WEBHOOK_DELIVERY_BODY_BYTES_LIMIT);
      if (!body) return answer(413);
      forward = ingressForward.check(request, body);
      if (forward.kind === "refused") return forwardRefusedResponse();
      if (forward.kind === "forwarded") address = forward.address;
    }
    if (!signal.holdsWebhookRoute(routeId)) {
      body ??= await readBoundedStream(request.body, WEBHOOK_DELIVERY_BODY_BYTES_LIMIT);
      if (!body) return answer(413);
      const moved = await handOff(request, body, remoteAddress);
      if (moved) return moved;
      const forwarded = await forwardToHome({ platform: "webhook", routeId }, request, body, address, forward);
      if (forwarded) return forwarded;
      const kept = keepLocally(forward);
      if (kept === "refuse") return forwardRefusedResponse();
      if (kept === "unavailable") return answer(503);
      signal.wakeWebhookRoute(routeId, address);
      return answer(503);
    }
    if (signed.format && !signal.webhookRouteAccepts(routeId, signed.format)) return answer(401);
    if (!signal.acceptWebhookRequest(`${routeId}:${address}`)) return answer(429);
    body ??= await readBoundedStream(request.body, WEBHOOK_DELIVERY_BODY_BYTES_LIMIT);
    if (!body) return answer(413);
    const delivery: WebhookDelivery = { ...signed, body, ...(form ? { bodyType: WEBHOOK_FORM_BODY } : {}) };
    const result = await runtime.runPromise(signal.deliverWebhook(routeId, delivery), { signal: request.signal });
    const senderAccepted = signed.format !== undefined && result.status === 202;
    return answer(senderAccepted ? 200 : result.status);
  };
  const receiveMcp = async (
    request: Request,
    routeId: string,
    remoteAddress: string | undefined,
  ): Promise<Response> => {
    if (!WEBHOOK_ROUTE_ID_PATTERN.test(routeId)) return mcpResponse(404);
    if (request.headers.has("origin")) return mcpResponse(403);
    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (!Number.isFinite(declaredLength) || declaredLength > MCP_RELAY_REQUEST_BYTES_LIMIT) return mcpResponse(413);
    const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (mediaType !== "application/json") return mcpResponse(415);
    const token = BEARER_PATTERN.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!token || !MCP_RELAY_TOKEN_PATTERN.test(token)) return mcpResponse(401);
    const waitStartedAt = performance.now();
    if (!handoff.isOld()) {
      const wait = await runtime.runPromise(signal.awaitMcpRoute(routeId), { signal: request.signal });
      if (wait === "too_many") return mcpResponse(429);
    }
    const replyTimeout = MCP_RELAY_HOST_TIMEOUT_MS - (performance.now() - waitStartedAt);
    let address = clientAddress(request, remoteAddress);
    const body = await readBoundedStream(request.body, MCP_RELAY_REQUEST_BYTES_LIMIT);
    if (!body) return mcpResponse(413);
    const forward = ingressForward.marked(request) ? ingressForward.check(request, body) : DIRECT_REQUEST;
    if (forward.kind === "refused") return forwardRefusedResponse();
    if (forward.kind === "forwarded") address = forward.address;
    if (!signal.acceptMcpRequest(`${routeId}:${address}`)) return mcpResponse(429);
    if (!signal.holdsWebhookRoute(routeId)) {
      const moved = await handOff(request, body, remoteAddress, MCP_FORWARD_LIMITS.deadlineMilliseconds);
      if (moved) return moved;
      const route = { platform: "webhook", routeId } as const;
      const forwarded = await forwardToHome(route, request, body, address, forward, MCP_FORWARD_LIMITS);
      if (forwarded) return forwarded;
      const kept = keepLocally(forward);
      if (kept === "refuse") return forwardRefusedResponse();
      if (kept === "keep") signal.wakeWebhookRoute(routeId, address);
      return mcpResponse(503);
    }
    const answer = await runtime.runPromise(signal.relayMcp(routeId, token, body, replyTimeout), {
      signal: request.signal,
    });
    return mcpResponse(answer.status, answer.body);
  };
  const releaseSlackWorkspace = (workspace: { appId: string; teamId: string }, removedAt: number): Promise<boolean> => {
    return runtime.runPromise(
      options.slackWorkspaceRemoved({ appId: workspace.appId, teamId: workspace.teamId, removedAt }).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      ),
    );
  };
  const keepLocally = (forward: ForwardCheck): "keep" | "refuse" | "unavailable" => {
    if (forward.kind === "forwarded") return isThisHome(forward.home) ? "keep" : "refuse";
    return entry.isEntry ? "keep" : "unavailable";
  };
  const handlePost = async (
    request: Request,
    pathname: string,
    server: Server<RemoteWsData> | undefined,
  ): Promise<Response> => {
    if (pathname === "/internal/auth-events") {
      const timestamp = request.headers.get("OpenBot-Timestamp") ?? "";
      const signature = request.headers.get("OpenBot-Signature") ?? "";
      const bytes = await readBody(request, AUTH_EVENT_BODY_BYTES_LIMIT);
      if (!bytes) {
        return Response.json(
          { error: { code: "event_too_large", message: "The auth event is too large." } },
          { status: 413 },
        );
      }
      const body = UTF8_DECODER.decode(bytes);
      if (!verifyWebhookSignature(body, timestamp, signature, authWebhookKey)) {
        return Response.json(
          { error: { code: "invalid_signature", message: "The auth event signature is invalid." } },
          { status: 401 },
        );
      }
      const event = decodeAuthEvent(body);
      if (!event) {
        return Response.json(
          { error: { code: "invalid_event", message: "The auth event is invalid." } },
          { status: 400 },
        );
      }
      const stored =
        options.authEventStore && request.headers.get(AUTH_EVENT_STORE_HEADER) === AUTH_EVENT_STORE_VERSION
          ? await runtime.runPromise(options.authEventStore.append(body))
          : false;
      applyAuthEvent(signal, event);
      options.authEventApplied();
      if (handoff.linked() && !(await handoff.authEvent(body))) {
        return Response.json(
          { error: { code: "handoff_unavailable", message: "The other Signal process did not take the event." } },
          { status: 503 },
        );
      }
      return new Response(null, {
        status: 204,
        ...(stored ? { headers: { [AUTH_EVENT_STORED_HEADER]: AUTH_EVENT_STORE_VERSION } } : {}),
      });
    }
    if (pathname === CONNECTED_HOSTS_PATH) {
      const token = BEARER_PATTERN.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
      if (!config.fleetToken || !sameSecret(token, config.fleetToken)) return emptyResponse(404);
      const body = await readBody(request, CONNECTED_HOSTS_BODY_BYTES_LIMIT);
      if (!body) return emptyResponse(413);
      const hostIds = connectedHostsRequest(body);
      if (!hostIds) return emptyResponse(400);
      return Response.json(
        {
          connected: signal.connectedHosts(hostIds),
          versions: signal.hostVersions(hostIds),
          single: !handoff.linked(),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (pathname === SLACK_EVENTS_PATH) {
      if (slackSigningKeys.length === 0) return slackResponse({ status: 503 });
      const declaredLength = Number(request.headers.get("content-length") ?? "0");
      if (!Number.isFinite(declaredLength) || declaredLength > SLACK_DELIVERY_BODY_BYTES_LIMIT) {
        return slackResponse({ status: 413 });
      }
      const kind = slackDeliveryKind(request.headers.get("content-type"));
      if (!kind) return slackResponse({ status: 415 });
      const body = await readBoundedStream(request.body, SLACK_DELIVERY_BODY_BYTES_LIMIT);
      if (!body) return slackResponse({ status: 413 });
      const forward = ingressForward.check(request, body);
      if (forward.kind === "refused") return forwardRefusedResponse();
      const remoteAddress = server?.requestIP(request)?.address;
      const address = forward.kind === "forwarded" ? forward.address : clientAddress(request, remoteAddress);
      const timestamp = request.headers.get("x-slack-request-timestamp") ?? "";
      const signature = request.headers.get("x-slack-signature") ?? "";
      const signer = slackSigningKeys.find(({ key }) => verifySlackSignature(body, timestamp, signature, key));
      if (!signer) {
        return slackResponse({ status: signal.acceptSlackRequest(`address:${address}`) ? 401 : 429 });
      }
      const slack = slackRequest(kind, body);
      if (!slack) return slackResponse({ status: 400 });
      if ("challenge" in slack) {
        return slackResponse({ status: 200, contentType: "text/plain", body: slack.challenge });
      }
      if (slack.appId !== signer.appId) return slackResponse({ status: 401 });
      const deliver = async (): Promise<Response> => {
        if (!signal.holdsSlackRoute(slack.appId, slack.teamId)) {
          const moved = await handOff(request, body, remoteAddress);
          if (moved) return moved;
          const route: IngressRoute = { platform: "slack", appId: slack.appId, teamId: slack.teamId };
          const forwarded = await forwardToHome(route, request, body, address, forward);
          if (forwarded) return forwarded;
          const kept = keepLocally(forward);
          if (kept === "refuse") return forwardRefusedResponse();
          if (kept === "unavailable") return slackResponse({ status: 503 });
        }
        if (!signal.acceptSlackRequest(`team:${slack.teamId}`)) return slackResponse({ status: 429 });
        const retryNum = Number(request.headers.get("x-slack-retry-num") ?? "");
        const retryReason = request.headers.get("x-slack-retry-reason");
        return slackResponse(
          await runtime.runPromise(
            signal.deliverSlack(slack.appId, slack.teamId, {
              kind,
              retryNum: Number.isInteger(retryNum) && retryNum >= 0 && retryNum < 100 ? retryNum : null,
              retryReason: retryReason && SLACK_RETRY_REASON_PATTERN.test(retryReason) ? retryReason : null,
              body,
              wakes: slack.wakes,
              chatter: slack.chatter,
            }),
            { signal: request.signal },
          ),
        );
      };
      const delivered = await deliver();
      if (slack.removedAt === null) return delivered;
      return (await releaseSlackWorkspace(slack, slack.removedAt)) ? delivered : slackResponse({ status: 503 });
    }
    const webhookParams = matchOneOrTwoSegments(pathname, webhooksPrefix);
    if (webhookParams) {
      return receiveWebhook(request, webhookParams[0], webhookParams[1], server?.requestIP(request)?.address);
    }
    const mcpRouteId = matchSingleSegment(pathname, mcpPrefix);
    if (mcpRouteId !== null) {
      return receiveMcp(request, mcpRouteId, server?.requestIP(request)?.address);
    }
    if (pathname === GITHUB_EVENTS_PATH) {
      if (!githubWebhookKey || !entry.isEntry) return emptyResponse(503);
      const declaredLength = Number(request.headers.get("content-length") ?? "0");
      if (!Number.isFinite(declaredLength) || declaredLength > GITHUB_DELIVERY_BODY_BYTES_LIMIT) {
        await request.body?.cancel();
        return emptyResponse(413);
      }
      const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
      if (mediaType !== "application/json") return emptyResponse(415);
      const event = request.headers.get(GITHUB_EVENT_HEADER) ?? "";
      const deliveryId = request.headers.get(GITHUB_DELIVERY_HEADER) ?? "";
      const signature = request.headers.get(GITHUB_SIGNATURE_HEADER) ?? "";
      const address = () => clientAddress(request, server?.requestIP(request)?.address);
      if (
        !GITHUB_EVENT_PATTERN.test(event) ||
        !GITHUB_DELIVERY_ID_PATTERN.test(deliveryId) ||
        !GITHUB_SIGNATURE_PATTERN.test(signature)
      ) {
        await request.body?.cancel();
        return emptyResponse(signal.acceptGitHubRequest(`address:${address()}`) ? 401 : 429);
      }
      const body = await readBoundedStream(request.body, GITHUB_DELIVERY_BODY_BYTES_LIMIT);
      if (!body) return emptyResponse(413);
      if (!verifyGitHubSignature(body, signature, githubWebhookKey))
        return emptyResponse(signal.acceptGitHubRequest(`address:${address()}`) ? 401 : 429);
      const github = githubRequest(body);
      if (!github) return emptyResponse(204);
      if (!signal.holdsGitHubRepository(github.installationId, github.repositoryId)) {
        const moved = await handOff(request, body, server?.requestIP(request)?.address);
        if (moved) return moved;
      }
      if (!signal.acceptGitHubRequest(`installation:${github.installationId}`)) return emptyResponse(429);
      const result = await runtime.runPromise(signal.deliverGitHub({ ...github, event, deliveryId, body }), {
        signal: request.signal,
      });
      return emptyResponse(result.status);
    }
    if (pathname === WATCH_RELAY_PATH) {
      const declaredLength = Number(request.headers.get("content-length") ?? "0");
      if (!Number.isFinite(declaredLength) || declaredLength > WATCH_RELAY_BODY_BYTES_LIMIT) {
        await request.body?.cancel();
        return watchError(413, "too_large");
      }
      const address = clientAddress(request, server?.requestIP(request)?.address);
      if (!signal.acceptWatchRequest(address)) {
        await request.body?.cancel();
        return watchError(429, "rate_limited");
      }
      const ticket = WATCH_TICKET_PATTERN.exec(request.headers.get("authorization") ?? "")?.[1];
      if (!ticket) {
        await request.body?.cancel();
        return watchError(401, "unauthorized");
      }
      const body = await readBoundedStream(request.body, WATCH_RELAY_BODY_BYTES_LIMIT);
      if (!body) return watchError(413, "too_large");
      const relay = watchRelayRequest(body);
      if (!relay) return watchError(400, "invalid_request");
      return watchResponse(await runtime.runPromise(signal.relayWatch(ticket, relay), { signal: request.signal }));
    }
    if (pathname === DISCORD_API_PATH) {
      const discord = discordApi();
      if (!discord && !handoff.linked()) return discordError(503, "unavailable");
      const token = DISCORD_SESSION_PATTERN.exec(request.headers.get("authorization") ?? "")?.[1];
      const session = token ? signal.discordCaller(token, null) : null;
      if (!token || !session?.ok) {
        if (!handoff.linked()) return discordError(401, "unauthorized");
        const raw = await readDiscordBytes(request);
        if ("status" in raw) return discordError(raw.status, "invalid_request");
        return (
          (await handOff(request, raw.body, server?.requestIP(request)?.address)) ?? discordError(401, "unauthorized")
        );
      }
      const retryAfterMs = signal.acceptDiscordCall(session.hostId);
      if (retryAfterMs !== null) return discordError(429, "rate_limited", retryAfterMs);
      const raw = await readDiscordBytes(request);
      if ("status" in raw) return discordError(raw.status, "invalid_request");
      const input = await parseDiscordCall(raw.contentType, raw.body);
      if ("status" in input) return discordError(input.status, "invalid_request");
      const caller = signal.discordCaller(token, input.request.guildId);
      if (!caller.ok) return discordError(caller.code === "unauthorized" ? 401 : 403, caller.code);
      if (!discord) return (await handoff.discordCall(raw.contentType, raw.body)) ?? discordError(503, "unavailable");
      return discordCallResponse(signal, runtime, discord, input, request.signal);
    }
    if (pathname === GOOGLE_OAUTH_TOKEN_PATH) {
      const ticket = TICKET_BEARER_PATTERN.exec(request.headers.get("authorization") ?? "")?.[1];
      const verified = ticket
        ? await runtime.runPromise(
            Effect.gen(function* () {
              const tokens = yield* SignalTokens;
              return yield* tokens.verifyTicket(ticket);
            }).pipe(Effect.result),
          )
        : null;
      const claims = verified && Result.isSuccess(verified) ? verified.success : null;
      const caller = claims ? signal.acceptGoogleTokenRequest(claims) : "unauthorized";
      if (!claims || caller !== "ok") {
        await request.body?.cancel();
        return caller === "rate_limited" ? googleOAuthError(429, caller) : googleOAuthError(401, "unauthorized");
      }
      const google = config.google;
      if (!google) {
        await request.body?.cancel();
        return googleOAuthError(503, "unavailable");
      }
      if ((request.headers.get("content-type") ?? "").split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
        await request.body?.cancel();
        return googleOAuthError(400, "invalid_request");
      }
      const body = await readBody(request, GOOGLE_OAUTH_REQUEST_BYTES_LIMIT);
      const input = body ? decodeGoogleOAuthTokenRequest(body) : null;
      if (!input) return googleOAuthError(400, "invalid_request");
      const quota = signal.googleMcpQuota(claims, input.usage);
      const apps = input.apps;
      const receipt = apps?.receipt;
      const paidCredits =
        apps && receipt
          ? await runtime.runPromise(
              Effect.gen(function* () {
                const tokens = yield* SignalTokens;
                if (!tokens.verifyGoogleAppsReceipt) return 0;
                return yield* tokens.verifyGoogleAppsReceipt(receipt, claims.hostId, apps.month);
              }).pipe(Effect.orElseSucceed(() => 0)),
            )
          : 0;
      const answer = quota.overLimit
        ? googleOAuthError(429, "daily_limit")
        : apps && googleAppsOverLimit(apps.calls, paidCredits)
          ? googleOAuthError(429, "monthly_limit")
          : await exchangeGoogleToken(google, input, request.signal);
      answer.headers.set(GOOGLE_MCP_DAILY_UNITS_HEADER, String(quota.dailyUnits));
      if (quota.unitsToday !== null) answer.headers.set(GOOGLE_MCP_UNITS_TODAY_HEADER, String(quota.unitsToday));
      return answer;
    }
    const botId = matchSingleSegment(pathname, telegramUpdatesPrefix);
    if (botId !== null) {
      const telegram = signal.telegram;
      if (!telegram?.bot.hasBot(botId)) return emptyResponse(404);
      if (!telegram.bot.verifyWebhook(botId, request.headers.get("x-telegram-bot-api-secret-token") ?? "")) {
        await request.body?.cancel();
        const address = clientAddress(request, server?.requestIP(request)?.address);
        return emptyResponse(signal.acceptTelegramRequest(`address:${address}`) ? 401 : 429);
      }
      const body = await readBody(request, TELEGRAM_UPDATE_BYTES_LIMIT);
      const forward = body ? ingressForward.check(request, body) : DIRECT_REQUEST;
      if (forward.kind === "refused") return forwardRefusedResponse();
      const update = body ? telegramUpdate(body) : null;
      if (!body || !update || !signal.acceptTelegramRequest(`chat:${botId}:${update.chatId}`))
        return emptyResponse(200);
      const remoteAddress = server?.requestIP(request)?.address;
      const route: IngressRoute = { platform: "telegram", botId, chatId: update.chatId };
      const senderAddress = () =>
        forward.kind === "forwarded" ? forward.address : clientAddress(request, remoteAddress);
      const holdsChat = () => signal.holdsTelegramChat(botId, update.chatId);
      const linkChat = async () =>
        update.linkCode
          ? await runtime.runPromise(signal.linkTelegramChat(botId, update.chatId, update.linkCode))
          : false;
      const refuseLink = (failure: TelegramLinkFailure) => {
        signal.refuseTelegramLink(botId, update.chatId, failure);
        return emptyResponse(200);
      };
      let linked: boolean | TelegramLinkFailure | null = null;
      if (!holdsChat()) {
        const moved = await handOff(request, body, remoteAddress);
        if (moved) return moved;
        if (forward.kind === "direct") linked = await linkChat();
        if (typeof linked === "string") return refuseLink(linked);
        if (!holdsChat()) {
          const forwarded = await forwardToHome(route, request, body, senderAddress(), forward);
          if (forwarded) return forwarded;
          const kept = keepLocally(forward);
          if (kept === "refuse") return forwardRefusedResponse();
          if (kept === "unavailable") return emptyResponse(503);
        }
      }
      if (linked === null) {
        linked = await linkChat();
        if (typeof linked === "string") return refuseLink(linked);
        if (linked && !holdsChat()) {
          const forwarded = await forwardToHome(route, request, body, senderAddress(), forward);
          if (forwarded) return forwarded;
        }
      }
      signal.deliverTelegram(
        botId,
        update.chatId,
        body,
        update.callbackQueryId,
        linked,
        update.wakes,
        update.addresses,
      );
      return emptyResponse(200);
    }
    const uploadToken = matchSingleSegment(pathname, telegramUploadsPrefix);
    if (uploadToken !== null) {
      const telegram = signal.telegram;
      const grant = telegram?.files.consumeUpload(uploadToken);
      if (!telegram || !grant) {
        await request.body?.cancel();
        return emptyResponse(404);
      }
      const body = await readBody(request, TELEGRAM_FILE_BYTES_LIMIT);
      if (!body) return uploadResponse(telegramFailure(413, "Request Entity Too Large"), 413);
      return uploadResponse(await runtime.runPromise(telegram.bot.sendDocument(grant, body)));
    }
    return notFoundResponse();
  };
  const handleAsyncGet = async (pathname: string): Promise<Response> => {
    if (pathname === "/health/turn") {
      const result = await runtime.runPromise(turnRelays.localProbe.pipe(Effect.result));
      if (Result.isSuccess(result)) return Response.json({ service: "openbot-turn", status: "ready" });
      return Response.json(
        result.failure.reason === "full"
          ? { error: { code: "turn_full", message: "The TURN relay has no free allocation." } }
          : { error: { code: "turn_unavailable", message: "The TURN relay did not allocate a relay address." } },
        { status: 503 },
      );
    }
    if (matchSingleSegment(pathname, mcpPrefix) !== null) return mcpResponse(405);
    const fileToken = matchSingleSegment(pathname, telegramFilesPrefix);
    if (fileToken !== null) {
      const telegram = signal.telegram;
      const grant = telegram?.files.verifyFile(fileToken);
      if (!telegram || !grant) return emptyResponse(404);
      const response = await runtime.runPromise(telegram.bot.download(grant.botId, grant.filePath)).catch(() => null);
      const declaredLength = Number(response?.headers.get("content-length") ?? "0");
      if (
        !response?.ok ||
        !response.body ||
        !Number.isFinite(declaredLength) ||
        declaredLength > TELEGRAM_FILE_BYTES_LIMIT
      ) {
        await response?.body?.cancel();
        return emptyResponse(502);
      }
      return new Response(limitStream(response.body, TELEGRAM_FILE_BYTES_LIMIT), {
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/octet-stream",
          ...(declaredLength > 0 ? { "Content-Length": String(declaredLength) } : {}),
        },
      });
    }
    return notFoundResponse();
  };
  const routeRequest = (
    request: Request,
    server: Server<RemoteWsData> | undefined,
  ): Response | undefined | Promise<Response | undefined> => {
    const pathname = requestPathname(request.url);
    const method = request.method;
    if (method === "GET") {
      if (pathname === "/v1/signal" && server) {
        const ip = signalClientIp(
          server.requestIP(request)?.address,
          request.headers.get("x-forwarded-for"),
          config.trustProxy,
        );
        socketSequence += 1;
        const id = `s${socketSequence}`;
        if (server.upgrade(request, { data: { kind: "signal", id, ip, socket: null } })) return undefined;
        return new Response("Upgrade required", { status: 426 });
      }
      if (pathname === SIGNAL_TEAM_RELAY_PATH && server) {
        const ip = signalClientIp(
          server.requestIP(request)?.address,
          request.headers.get("x-forwarded-for"),
          config.trustProxy,
        );
        socketSequence += 1;
        const id = `r${socketSequence}`;
        if (server.upgrade(request, { data: { kind: "team-relay", id, ip } })) return undefined;
        return new Response("Upgrade required", { status: 426 });
      }
      if (pathname === "/health/ready") return new Response(READY_BODY, JSON_CONTENT_HEADERS);
      if (pathname === "/health/live") return new Response(liveBody, JSON_CONTENT_HEADERS);
      return handleAsyncGet(pathname);
    }
    if (method === "POST") return handlePost(request, pathname, server);
    if (method === "DELETE" && matchSingleSegment(pathname, mcpPrefix) !== null) return mcpResponse(405);
    return notFoundResponse();
  };
  let currentServer: Server<RemoteWsData> | null = null;
  return {
    get server() {
      return currentServer;
    },
    listen(listenOptions: RemoteApiListenOptions) {
      currentServer = Bun.serve<RemoteWsData>({
        hostname: listenOptions.hostname,
        port: listenOptions.port,
        reusePort: listenOptions.reusePort,
        idleTimeout: 120,
        ...(listenOptions.tls ? { tls: listenOptions.tls } : {}),
        routes: {
          "/health/ready": {
            GET: new Response(READY_BODY, JSON_CONTENT_HEADERS),
            HEAD: new Response(null, JSON_CONTENT_HEADERS),
          },
          "/health/live": {
            GET: new Response(liveBody, JSON_CONTENT_HEADERS),
            HEAD: new Response(null, JSON_CONTENT_HEADERS),
          },
        },
        fetch: (request, server) => routeRequest(request, server),
        websocket: {
          idleTimeout: 120,
          maxPayloadLength: SIGNAL_MESSAGE_BYTES_LIMIT,
          backpressureLimit: 1024 * 1024,
          closeOnBackpressureLimit: true,
          perMessageDeflate: false,
          sendPings: true,
          open(ws: ServerWebSocket<RemoteWsData>) {
            const data = ws.data;
            if (data.kind === "team-relay") {
              signal.openTeamRelay(new BunTeamRelaySocket(data.id, ws), data.ip);
              return;
            }
            const socket = new BunSignalSocket(data.id, data.ip, ws);
            if (signal.connect(socket)) data.socket = socket;
          },
          message(ws: ServerWebSocket<RemoteWsData>, message: string | Buffer) {
            const data = ws.data;
            if (data.kind === "team-relay") {
              signal.teamRelays.receive(data.id, message);
              return;
            }
            const socket = data.socket;
            if (!socket) return;
            try {
              const effect = signal.dispatchRaw(socket, message);
              if (effect) {
                void runtime.runPromise(effect).catch((error) => {
                  console.error(
                    "Remote signal WebSocket failed.",
                    error instanceof Error ? error.message : "Unknown error",
                  );
                });
              }
            } catch (error) {
              console.error(
                "Remote signal WebSocket failed.",
                error instanceof Error ? error.message : "Unknown error",
              );
            }
          },
          pong(ws: ServerWebSocket<RemoteWsData>) {
            if (ws.data.kind === "signal") signal.heard(ws.data.id);
          },
          close(ws: ServerWebSocket<RemoteWsData>, code: number) {
            const data = ws.data;
            if (data.kind === "team-relay") {
              signal.teamRelays.disconnect(data.id);
              return;
            }
            const socket = data.socket;
            if (!socket) return;
            data.socket = null;
            try {
              const effect = signal.disconnectSyncOrEffect(socket, code);
              if (effect) {
                void runtime.runPromise(effect).catch((error) => {
                  console.error(
                    "Remote signal WebSocket failed.",
                    error instanceof Error ? error.message : "Unknown error",
                  );
                });
              }
            } catch (error) {
              console.error(
                "Remote signal WebSocket failed.",
                error instanceof Error ? error.message : "Unknown error",
              );
            }
          },
        },
      });
    },
    async stop(closeActiveConnections = false) {
      if (currentServer) await currentServer.stop(closeActiveConnections);
    },
    async handle(request: Request) {
      return (await routeRequest(request, undefined)) ?? notFoundResponse();
    },
  };
}

function signalClientIp(
  remoteAddress: string | undefined,
  forwardedFor: string | null | undefined,
  trustProxy: boolean,
) {
  if (!trustProxy) return remoteAddress ?? "unknown";
  const forwarded = forwardedFor?.split(",", 1)[0]?.trim();
  return forwarded || remoteAddress || "unknown";
}

function slackDeliveryKind(contentType: string | null): SlackDeliveryKind | null {
  const mediaType = contentType?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType === "application/json") return "events";
  if (mediaType === "application/x-www-form-urlencoded") return "interactivity";
  return null;
}

function slackRequest(
  kind: SlackDeliveryKind,
  body: Uint8Array,
):
  | { challenge: string }
  | { appId: string; teamId: string; wakes: boolean; chatter: boolean; removedAt: number | null }
  | null {
  let value: unknown;
  try {
    const text = UTF8_DECODER.decode(body);
    value = kind === "events" ? JSON.parse(text) : JSON.parse(new URLSearchParams(text).get("payload") ?? "null");
  } catch {
    return null;
  }
  if (!isDynamicRecord(value)) return null;
  const type = value.type;
  if (type !== undefined && typeof type !== "string") return null;
  const challenge = value.challenge;
  if (challenge !== undefined && (typeof challenge !== "string" || challenge.length > 1_024)) return null;
  const apiAppId = value.api_app_id;
  if (apiAppId !== undefined && typeof apiAppId !== "string") return null;
  const topTeamId = value.team_id;
  if (topTeamId !== undefined && typeof topTeamId !== "string") return null;
  let nestedTeamId: string | undefined;
  if (value.team !== undefined && value.team !== null) {
    if (!isDynamicRecord(value.team) || typeof value.team.id !== "string") return null;
    nestedTeamId = value.team.id;
  }
  let authTeamId: string | undefined;
  if (value.authorizations !== undefined) {
    if (!Array.isArray(value.authorizations)) return null;
    for (const auth of value.authorizations) {
      if (!isDynamicRecord(auth) || typeof auth.team_id !== "string") return null;
    }
    const first = value.authorizations[0];
    if (isDynamicRecord(first) && typeof first.team_id === "string") authTeamId = first.team_id;
  }
  if (kind === "events" && type === "url_verification" && challenge) {
    return { challenge };
  }
  const eventTime =
    typeof value.event_time === "number" && Number.isSafeInteger(value.event_time) && value.event_time > 0
      ? value.event_time
      : undefined;
  const rawEvent = isDynamicRecord(value.event) ? value.event : undefined;
  const eventType = rawEvent && typeof rawEvent.type === "string" ? rawEvent.type : undefined;
  const eventChannelType = rawEvent && typeof rawEvent.channel_type === "string" ? rawEvent.channel_type : undefined;
  const eventThreadTs = rawEvent && typeof rawEvent.thread_ts === "string" ? rawEvent.thread_ts : undefined;
  const eventBotId = rawEvent && typeof rawEvent.bot_id === "string" ? rawEvent.bot_id : undefined;
  const eventSubtype = rawEvent && typeof rawEvent.subtype === "string" ? rawEvent.subtype : undefined;
  const eventValid =
    rawEvent !== undefined &&
    (rawEvent.type === undefined || typeof rawEvent.type === "string") &&
    (rawEvent.channel_type === undefined || typeof rawEvent.channel_type === "string") &&
    (rawEvent.thread_ts === undefined || typeof rawEvent.thread_ts === "string") &&
    (rawEvent.bot_id === undefined || typeof rawEvent.bot_id === "string") &&
    (rawEvent.subtype === undefined || typeof rawEvent.subtype === "string");
  const teamId = topTeamId ?? nestedTeamId ?? authTeamId;
  const appId = apiAppId;
  const wakes =
    kind === "interactivity" ||
    (eventValid &&
      (eventType === "app_mention" ||
        (eventType === "message" &&
          !eventBotId &&
          eventSubtype !== "message_changed" &&
          eventSubtype !== "message_deleted" &&
          (eventChannelType === "im" || eventThreadTs !== undefined || mentionsAppBotId(rawEvent.blocks)))));
  const removed = kind === "events" && eventValid && eventType === "app_uninstalled";
  return teamId && appId && SLACK_ID_PATTERN.test(teamId) && SLACK_ID_PATTERN.test(appId)
    ? {
        appId,
        teamId,
        wakes,
        chatter: kind === "events" && eventValid && eventType === "message" && !wakes,
        removedAt: removed && eventTime !== undefined ? eventTime * 1_000 : null,
      }
    : null;
}

function mentionsAppBotId(elements: unknown, depth = 0): boolean {
  if (depth > SLACK_BLOCK_DEPTH_LIMIT || !Array.isArray(elements)) return false;
  return elements.some(
    (element: unknown) =>
      isDynamicRecord(element) &&
      ((element.type === "user" && isString(element.user_id) && SLACK_BOT_ID_PATTERN.test(element.user_id)) ||
        mentionsAppBotId(element.elements, depth + 1)),
  );
}

function githubRequest(body: Uint8Array): { installationId: number; repositoryId: number } | null {
  let value: unknown;
  try {
    value = JSON.parse(UTF8_DECODER.decode(body));
  } catch {
    return null;
  }
  const parsed = githubRequestSchema.safeParse(value);
  return parsed.success
    ? { installationId: parsed.data.installation.id, repositoryId: parsed.data.repository.id }
    : null;
}

function slackResponse(response: SlackDeliveryResponse | { status: 413 | 415 | 429 | 401 | 400 | 503 }): Response {
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if ("contentType" in response && response.contentType && response.body !== undefined) {
    headers["Content-Type"] = response.contentType;
    return new Response(response.body, { status: response.status, headers });
  }
  return new Response(null, { status: response.status, headers });
}

function connectedHostsRequest(body: Uint8Array): string[] | null {
  try {
    return connectedHostsRequestSchema.safeParse(JSON.parse(UTF8_DECODER.decode(body))).data?.hostIds ?? null;
  } catch {
    return null;
  }
}

function emptyResponse(status: number): Response {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

function uploadResponse(answer: TelegramUploadAnswer, status = 200): Response {
  return Response.json(answer, { status, headers: { "Cache-Control": "no-store" } });
}

async function readBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declaredLength) || declaredLength > limit) {
    await request.body?.cancel();
    return null;
  }
  return readBoundedStream(request.body, limit);
}

const FORM_MEDIA_TYPE = "application/x-www-form-urlencoded";
const STRUCTURED_JSON_MEDIA_TYPE_PATTERN = /^application\/[a-z0-9][a-z0-9!#$&^_.+-]*\+json$/u;
const BEARER_PATTERN = /^Bearer\s+(\S+)$/iu;

interface WebhookHeaderSet {
  deliveryId: string;
  timestamp: string;
  signature: string;
  pattern: RegExp;
  format?: WebhookSignatureFormat;
}

const WEBHOOK_HEADER_SETS: readonly WebhookHeaderSet[] = [
  {
    deliveryId: WEBHOOK_DELIVERY_ID_HEADER,
    timestamp: WEBHOOK_TIMESTAMP_HEADER,
    signature: WEBHOOK_SIGNATURE_HEADER,
    pattern: WEBHOOK_SIGNATURE_PATTERN,
  },
  ...STANDARD_WEBHOOK_HEADER_SETS.map(
    (names): WebhookHeaderSet => ({
      ...names,
      pattern: STANDARD_WEBHOOK_SIGNATURE_PATTERN,
      format: STANDARD_WEBHOOKS_FORMAT,
    }),
  ),
];

function webhookSignedHeaders(headers: Headers, pathToken: string | null): Omit<WebhookDelivery, "body"> | null {
  for (const names of WEBHOOK_HEADER_SETS) {
    const timestamp = headers.get(names.timestamp);
    const deliveryId = headers.get(names.deliveryId);
    const signature = headers.get(names.signature);
    if (timestamp === null && deliveryId === null && signature === null) continue;
    if (
      timestamp === null ||
      deliveryId === null ||
      signature === null ||
      !WEBHOOK_TIMESTAMP_PATTERN.test(timestamp) ||
      !WEBHOOK_DELIVERY_ID_PATTERN.test(deliveryId) ||
      !names.pattern.test(signature)
    )
      return null;
    return { timestamp, deliveryId, signature, ...(names.format ? { format: names.format } : {}) };
  }
  if (pathToken === null) {
    const notionSignature = headers.get(NOTION_SIGNATURE_HEADER);
    if (notionSignature !== null) {
      if (!WEBHOOK_SIGNATURE_PATTERN.test(notionSignature)) return null;
      return {
        timestamp: String(Math.floor(Date.now() / 1000)),
        deliveryId: randomUUID(),
        signature: notionSignature,
        format: NOTION_WEBHOOK_FORMAT,
      };
    }
  }
  const token = pathToken ?? bearerToken(headers.get("authorization"));
  if (token !== null) return senderDelivery(token);
  return null;
}

function isNotionVerificationBody(body: Uint8Array): boolean {
  try {
    const parsed = JSON.parse(UTF8_FATAL_DECODER.decode(body));
    if (!isDynamicRecord(parsed)) return false;
    const keys = Object.keys(parsed);
    return (
      keys.length === 1 &&
      keys[0] === "verification_token" &&
      isString(parsed.verification_token) &&
      NOTION_VERIFY_TOKEN_PATTERN.test(parsed.verification_token)
    );
  } catch {
    return false;
  }
}

function notionVerifyDelivery(): Omit<WebhookDelivery, "body"> {
  return {
    timestamp: String(Math.floor(Date.now() / 1000)),
    deliveryId: randomUUID(),
    signature: NOTION_VERIFY_SIGNATURE,
    format: NOTION_WEBHOOK_FORMAT,
  };
}

function isJsonMediaType(mediaType: string | undefined): boolean {
  return (
    mediaType === "application/json" || (mediaType !== undefined && STRUCTURED_JSON_MEDIA_TYPE_PATTERN.test(mediaType))
  );
}

function bearerToken(authorization: string | null): string | null {
  const match = authorization === null ? null : BEARER_PATTERN.exec(authorization);
  return match?.[1] ?? null;
}

function senderDelivery(signature: string): Omit<WebhookDelivery, "body"> | null {
  if (!WEBHOOK_URL_TOKEN_PATTERN.test(signature)) return null;
  return {
    timestamp: String(Math.floor(Date.now() / 1000)),
    deliveryId: randomUUID(),
    signature,
    format: URL_TOKEN_WEBHOOK_FORMAT,
  };
}

const MCP_FORWARD_LIMITS: ForwardLimits = {
  deadlineMilliseconds: MCP_RELAY_HOST_TIMEOUT_MS + 5_000,
  answerBytes: MCP_RELAY_RESPONSE_BYTES_LIMIT,
};
const MCP_RETRY_AFTER_SECONDS = "30";
const MCP_ERRORS: Partial<Record<number, { code: string; message: string }>> = {
  503: {
    code: "host_offline",
    message: "OpenBot is not connected. Make sure that it is open and signed in, then try again.",
  },
  504: {
    code: "result_unknown",
    message:
      "OpenBot did not confirm this request, but it can be done already. Check the result before you send it again.",
  },
};

function mcpResponse(status: number, reply: Uint8Array<ArrayBuffer> | null = null): Response {
  const error = MCP_ERRORS[status];
  const body = reply ?? (error ? JSON.stringify({ error }) : null);
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (body) headers.set("Content-Type", "application/json");
  if (status === 401) headers.set("WWW-Authenticate", "Bearer");
  if (status === 405) headers.set("Allow", "POST");
  if (status === 429 || status === 503) headers.set("Retry-After", MCP_RETRY_AFTER_SECONDS);
  return new Response(body, { status, headers });
}

function webhookResponse(status: WebhookAnswerStatus): Response {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function discordCallResponse(
  signal: SignalService,
  runtime: ManagedRuntime.ManagedRuntime<SignalTokens, never>,
  discord: DiscordApi,
  input: { request: DiscordApiRequest; file: DiscordUpload | null },
  abort: AbortSignal,
): Promise<Response> {
  const result = await runtime.runPromise(discord.call(input.request, input.file).pipe(Effect.result), {
    signal: abort,
  });
  signal.recordDiscordCall(Result.isSuccess(result));
  if (Result.isFailure(result)) {
    return discordError(result.failure.status, result.failure.code, result.failure.retryAfterMs);
  }
  return Response.json(result.success, { headers: { "Cache-Control": "no-store" } });
}

export { discordError };

function discordMediaType(contentType: string): "multipart" | "json" | null {
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType === "multipart/form-data") return "multipart";
  return mediaType === "application/json" ? "json" : null;
}

export async function readDiscordBytes(
  request: Request,
): Promise<{ contentType: string; body: Uint8Array<ArrayBuffer> } | { status: 400 | 413 }> {
  const contentType = request.headers.get("content-type") ?? "";
  const media = discordMediaType(contentType);
  if (!media) return { status: 400 };
  const limit = media === "multipart" ? DISCORD_UPLOAD_BODY_BYTES_LIMIT : DISCORD_JSON_BODY_BYTES_LIMIT;
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declaredLength) || declaredLength > limit) return { status: 413 };
  try {
    const body = await readBoundedStream(request.body, limit);
    return body ? { contentType, body } : { status: 413 };
  } catch {
    return { status: 400 };
  }
}

export async function parseDiscordCall(
  contentType: string,
  body: Uint8Array<ArrayBuffer>,
): Promise<{ request: DiscordApiRequest; file: DiscordUpload | null } | { status: 400 | 413 }> {
  const media = discordMediaType(contentType);
  if (!media) return { status: 400 };
  const multipart = media === "multipart";
  try {
    if (!multipart) {
      const call = decodeDiscordApiRequest(JSON.parse(UTF8_DECODER.decode(body)));
      return call && call.op !== "upload" ? { request: call, file: null } : { status: 400 };
    }
    const form = await new Response(body, { headers: { "Content-Type": contentType } }).formData();
    const fields = form.get("request");
    const file = form.get("file");
    if (typeof fields !== "string" || !(file instanceof Blob)) return { status: 400 };
    if (file.size > DISCORD_UPLOAD_BYTES_LIMIT) return { status: 413 };
    const call = decodeDiscordApiRequest(JSON.parse(fields));
    if (call?.op !== "upload" || file.size === 0) return { status: 400 };
    return {
      request: call,
      file: { name: call.filename, data: new Uint8Array(await file.arrayBuffer()), contentType: file.type || null },
    };
  } catch {
    return { status: 400 };
  }
}

function watchRelayRequest(body: Uint8Array) {
  try {
    return decodeWatchRelayHttpRequest(JSON.parse(UTF8_DECODER.decode(body)));
  } catch {
    return null;
  }
}

function watchError(status: number, error: WatchRelayErrorCode): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

function watchResponse(answer: WatchRelayAnswer): Response {
  if (answer.status !== 200) return watchError(answer.status, answer.error);
  const reply: WatchRelayHttpReply = { v: WATCH_RELAY_VERSION, sealed: answer.sealed };
  return Response.json(reply, { headers: { "Cache-Control": "no-store" } });
}

function discordError(status: number, code: DiscordApiErrorCode, retryAfterMs?: number): Response {
  const body: DiscordApiErrorBody = { error: retryAfterMs === undefined ? { code } : { code, retryAfterMs } };
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function limitStream(body: ReadableStream<Uint8Array>, limit: number): ReadableStream<Uint8Array> {
  let total = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > limit) controller.error(new Error("The Telegram file is too large."));
        else controller.enqueue(chunk);
      },
    }),
  );
}

function telegramUpdate(body: Uint8Array): {
  chatId: string;
  callbackQueryId: string | null;
  linkCode: string | null;
  wakes: boolean;
  addresses: boolean;
} | null {
  let value: unknown;
  try {
    value = JSON.parse(UTF8_DECODER.decode(body));
  } catch {
    return null;
  }
  const parsed = telegramUpdateSchema.safeParse(value);
  if (!parsed.success) return null;
  const update = parsed.data;
  const chat =
    update.message?.chat ??
    update.edited_message?.chat ??
    update.callback_query?.message?.chat ??
    update.my_chat_member?.chat;
  const chatId = chat ? String(chat.id) : null;
  if (!chatId || !TELEGRAM_CHAT_ID_PATTERN.test(chatId)) return null;
  const callbackQueryId = update.callback_query?.id ?? "";
  return {
    chatId,
    callbackQueryId: callbackQueryId.length > 0 && callbackQueryId.length <= 128 ? callbackQueryId : null,
    linkCode: update.message?.text?.match(TELEGRAM_START_PATTERN)?.[1] ?? null,
    wakes:
      update.callback_query !== undefined || (update.message !== undefined && telegramMessageWakes(update.message)),
    addresses: update.message !== undefined && telegramMessageAddresses(update.message),
  };
}

const TELEGRAM_ADDRESSING_ENTITIES = new Set(["mention", "text_mention", "bot_command"]);

type TelegramMessage = NonNullable<z.output<typeof telegramUpdateSchema>["message"]>;

function telegramMessageWakes(message: TelegramMessage): boolean {
  return (
    telegramMessageAddresses(message) ||
    message.reply_to_message !== undefined ||
    message.message_thread_id !== undefined ||
    message.new_chat_title !== undefined ||
    message.left_chat_member !== undefined ||
    message.migrate_to_chat_id !== undefined
  );
}

function telegramMessageAddresses(message: TelegramMessage): boolean {
  return (
    message.chat.type === "private" ||
    [...(message.entities ?? []), ...(message.caption_entities ?? [])].some((entity) =>
      TELEGRAM_ADDRESSING_ENTITIES.has(entity.type),
    )
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

export function decodeAuthEvent(body: string): RemoteAuthEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isDynamicRecord(value)) return null;
  const type = value.type;
  if (type === "account-profile-changed" || type === "account-servers-changed") {
    return isNonEmptyString(value.userId) ? { type, userId: value.userId } : null;
  }
  if (type === "remote-auth-changed") {
    return isNonEmptyString(value.hostId) && isPositiveInt(value.authEpoch)
      ? { type, hostId: value.hostId, authEpoch: value.authEpoch }
      : null;
  }
  if (type === "remote-session-ended") {
    return isNonEmptyString(value.hostId) && isNonEmptyString(value.sessionId)
      ? { type, hostId: value.hostId, sessionId: value.sessionId }
      : null;
  }
  if (type === "remote-membership-revoked") {
    return isNonEmptyString(value.hostId) && isNonEmptyString(value.membershipId) && isNonNegativeInt(value.revokedAt)
      ? { type, hostId: value.hostId, membershipId: value.membershipId, revokedAt: value.revokedAt }
      : null;
  }
  if (type === "slack-route-revoked") {
    return isNonEmptyString(value.appId) && isNonEmptyString(value.teamId) && isNonNegativeInt(value.through)
      ? { type, appId: value.appId, teamId: value.teamId, through: value.through }
      : null;
  }
  if (type === "discord-route-revoked") {
    return isNonEmptyString(value.guildId) && isNonNegativeInt(value.through)
      ? { type, guildId: value.guildId, through: value.through }
      : null;
  }
  if (type === "webhook-route-revoked") {
    return isNonEmptyString(value.routeId) && isNonNegativeInt(value.through)
      ? { type, routeId: value.routeId, through: value.through }
      : null;
  }
  if (type === "telegram-route-revoked") {
    return typeof value.botId === "string" &&
      TELEGRAM_BOT_ID_PATTERN.test(value.botId) &&
      typeof value.chatId === "string" &&
      TELEGRAM_CHAT_ID_PATTERN.test(value.chatId) &&
      isNonNegativeInt(value.through)
      ? { type, botId: value.botId, chatId: value.chatId, through: value.through }
      : null;
  }
  return null;
}

export function prometheusMetrics(
  signal: SignalService,
  turnRelays: TurnRelays,
  entry: SignalEntry,
  ingressForward: IngressForward,
  processLines: readonly string[],
): string {
  const metrics = signal.metrics();
  const relays = turnRelays.states().filter((relay) => relay.available !== null);
  const entryLabel = entry.signalId ? `{signal="${entry.signalId}"}` : "";
  return [
    ...(entry.enabled
      ? [
          "# TYPE openbot_remote_signal_entry gauge",
          `openbot_remote_signal_entry${entryLabel} ${entry.isEntry ? 1 : 0}`,
        ]
      : []),
    "# TYPE openbot_remote_turn_relay_available gauge",
    ...relays.map((relay) => `openbot_remote_turn_relay_available{host="${relay.host}"} ${relay.available ? 1 : 0}`),
    "# TYPE openbot_remote_team_relay_pairs gauge",
    `openbot_remote_team_relay_pairs ${signal.teamRelays.reservedPairs}`,
    "# TYPE openbot_remote_team_relay_bytes_total counter",
    `openbot_remote_team_relay_bytes_total ${signal.teamRelays.forwardedBytes}`,
    "# TYPE openbot_remote_signal_sockets gauge",
    `openbot_remote_signal_sockets ${metrics.activeSockets}`,
    "# TYPE openbot_remote_peer_connections gauge",
    `openbot_remote_peer_connections ${metrics.activePeerConnections}`,
    "# TYPE openbot_remote_signal_messages_total counter",
    `openbot_remote_signal_messages_total ${metrics.relayedMessages}`,
    "# TYPE openbot_remote_auth_failures_total counter",
    `openbot_remote_auth_failures_total ${metrics.authenticationFailures}`,
    "# TYPE openbot_remote_auth_failure_reasons_total counter",
    ...AUTHENTICATION_FAILURE_REASONS.map(
      (reason) =>
        `openbot_remote_auth_failure_reasons_total{reason="${reason}"} ${metrics.authenticationFailureReasons[reason]}`,
    ),
    "# TYPE openbot_remote_auth_unavailable_total counter",
    `openbot_remote_auth_unavailable_total ${metrics.authenticationUnavailable}`,
    "# TYPE openbot_remote_auth_unavailable_reasons_total counter",
    ...AUTHENTICATION_UNAVAILABLE_REASONS.map(
      (reason) =>
        `openbot_remote_auth_unavailable_reasons_total{reason="${reason}"} ${metrics.authenticationUnavailableReasons[reason]}`,
    ),
    "# TYPE openbot_remote_protocol_failures_total counter",
    `openbot_remote_protocol_failures_total ${metrics.protocolFailures}`,
    "# TYPE openbot_remote_slack_deliveries_total counter",
    `openbot_remote_slack_deliveries_total ${metrics.slackDeliveries}`,
    "# TYPE openbot_remote_slack_deliveries_unavailable_total counter",
    `openbot_remote_slack_deliveries_unavailable_total ${metrics.slackDeliveriesUnavailable}`,
    "# TYPE openbot_remote_webhook_answers_total counter",
    ...WEBHOOK_ANSWER_STATUSES.map(
      (status) => `openbot_remote_webhook_answers_total{status="${status}"} ${metrics.webhookAnswers[status]}`,
    ),
    "# TYPE openbot_remote_webhook_waits_total counter",
    `openbot_remote_webhook_waits_total ${metrics.webhookWaits}`,
    "# TYPE openbot_remote_webhook_wait_milliseconds_total counter",
    `openbot_remote_webhook_wait_milliseconds_total ${metrics.webhookWaitMilliseconds}`,
    "# TYPE openbot_remote_webhook_slow_waits_total counter",
    `openbot_remote_webhook_slow_waits_total ${metrics.webhookSlowWaits}`,
    "# TYPE openbot_remote_github_deliveries_total counter",
    `openbot_remote_github_deliveries_total ${metrics.githubDeliveries}`,
    "# TYPE openbot_remote_github_deliveries_unavailable_total counter",
    `openbot_remote_github_deliveries_unavailable_total ${metrics.githubDeliveriesUnavailable}`,
    "# TYPE openbot_remote_telegram_deliveries_total counter",
    `openbot_remote_telegram_deliveries_total ${metrics.telegramDeliveries}`,
    "# TYPE openbot_remote_telegram_deliveries_unrouted_total counter",
    `openbot_remote_telegram_deliveries_unrouted_total ${metrics.telegramDeliveriesUnrouted}`,
    "# TYPE openbot_remote_telegram_calls_total counter",
    `openbot_remote_telegram_calls_total ${metrics.telegramCalls}`,
    "# TYPE openbot_remote_telegram_calls_refused_total counter",
    `openbot_remote_telegram_calls_refused_total ${metrics.telegramCallsRefused}`,
    "# TYPE openbot_remote_queued_deliveries_total counter",
    `openbot_remote_queued_deliveries_total ${metrics.queuedDeliveries}`,
    "# TYPE openbot_remote_queued_deliveries_flushed_total counter",
    `openbot_remote_queued_deliveries_flushed_total ${metrics.queuedDeliveriesFlushed}`,
    "# TYPE openbot_remote_discord_deliveries_total counter",
    `openbot_remote_discord_deliveries_total ${metrics.discordDeliveries}`,
    "# TYPE openbot_remote_discord_deliveries_unavailable_total counter",
    `openbot_remote_discord_deliveries_unavailable_total ${metrics.discordDeliveriesUnavailable}`,
    "# TYPE openbot_remote_discord_api_calls_total counter",
    `openbot_remote_discord_api_calls_total ${metrics.discordApiCalls}`,
    "# TYPE openbot_remote_discord_api_failures_total counter",
    `openbot_remote_discord_api_failures_total ${metrics.discordApiFailures}`,
    "# TYPE openbot_remote_ingress_forwards_total counter",
    `openbot_remote_ingress_forwards_total{result="forwarded"} ${ingressForward.metrics.forwarded}`,
    `openbot_remote_ingress_forwards_total{result="failed"} ${ingressForward.metrics.failed}`,
    "# TYPE openbot_remote_ingress_forwards_received_total counter",
    `openbot_remote_ingress_forwards_received_total{result="accepted"} ${ingressForward.metrics.received}`,
    `openbot_remote_ingress_forwards_received_total{result="refused"} ${ingressForward.metrics.refused}`,
    ...processLines,
    "",
  ].join("\n");
}
