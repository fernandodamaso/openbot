import { createHash, randomBytes } from "node:crypto";
import { googleAppsTierChanged } from "@openbot/contracts/google-apps-usage";
import { isRawP256PublicKey } from "@openbot/contracts/host-grant";
import type { DiscordDelivery } from "@openbot/contracts/signal-protocol/discord-api";
import { DISCORD_ROUTE_GUILDS_LIMIT, type DiscordRouteGuild } from "@openbot/contracts/signal-protocol/discord-route";
import {
  GITHUB_ROUTE_REPOSITORIES_LIMIT,
  type GitHubRouteRepository,
} from "@openbot/contracts/signal-protocol/github-route";
import {
  GOOGLE_MCP_FREE_DAILY_UNITS,
  type GoogleMcpUsageReport,
  googleMcpDay,
} from "@openbot/contracts/signal-protocol/google-oauth";
import {
  INGRESS_QUEUE_CAPABILITY,
  type IngressRoute,
  type QueuedSignalMessage,
} from "@openbot/contracts/signal-protocol/ingress-queue";
import {
  INGRESS_RESUME_CAPABILITY,
  INGRESS_RESUME_ROUTE_KINDS,
  INGRESS_RESUME_TOKEN_LENGTH_LIMIT,
  type IngressResumeRouteKind,
  type IngressResumeRoutes,
} from "@openbot/contracts/signal-protocol/ingress-resume";
import {
  MCP_RELAY_CAPABILITY,
  MCP_RELAY_PENDING_PER_HOST,
  MCP_RELAY_RESPONSE_BYTES_LIMIT,
  type McpRelayHostStatus,
} from "@openbot/contracts/signal-protocol/mcp-relay";
import {
  INGRESS_ROUTES_CAPABILITY,
  SIGNAL_GO_AWAY_CAPABILITY,
  SIGNAL_GO_AWAY_WITHIN_MS_LIMIT,
  SIGNAL_HOME_WATCH_CAPABILITY,
  SIGNAL_RESUME_FROM_CAPABILITY,
  SIGNAL_TEAM_RELAY_CAPABILITY,
} from "@openbot/contracts/signal-protocol/messages";
import { SLACK_ROUTE_TEAMS_LIMIT, type SlackRouteTeam } from "@openbot/contracts/signal-protocol/slack-route";
import {
  TELEGRAM_CAPABILITY,
  TELEGRAM_ROUTE_CHATS_LIMIT,
  TELEGRAM_ROUTE_TTL_SECONDS,
  type TelegramCallResult,
  type TelegramRouteChat,
  telegramRouteChatKey,
} from "@openbot/contracts/signal-protocol/telegram-route";
import {
  verifyWatchProof,
  WATCH_RELAY_CAPABILITY,
  WATCH_RELAY_HOST_TIMEOUT_MS,
  WATCH_RELAY_PENDING_PER_HOST,
  type WatchRelayHostStatus,
  type WatchRelayHttpRequest,
  type WatchRelayStatus,
  type WatchTicketClaims,
  watchClockAccepts,
  watchProofMessage,
  watchSealedDigest,
} from "@openbot/contracts/signal-protocol/watch-relay";
import {
  WEBHOOK_ROUTES_LIMIT,
  type WebhookBodyType,
  type WebhookRoute,
  type WebhookSignatureFormat,
} from "@openbot/contracts/signal-protocol/webhook-route";
import { sourceText } from "@openbot/i18n/source-english";
import { Context, Deferred, Effect, Fiber, Layer, Result, Schema } from "effect";
import {
  type HandedOverQueue,
  type IngressHome,
  IngressQueue,
  queueRouteKey,
  type RouteWake,
  type RouteWaker,
} from "./ingress-queue";
import {
  type DecodedSignalClientMessage,
  decodeSignalClientMessage,
  encodeSignalServerMessage,
  type IceServer,
  type RemoteTicketClaims,
  SIGNAL_CLIENT_RECONNECT_GRACE_MS,
  SIGNAL_DEFAULT_RECONNECT_GRACE_MS,
  SIGNAL_MESSAGE_BYTES_LIMIT,
  SIGNAL_SESSIONS_ENDED_LIMIT,
  type SignalClientMessage,
  type SignalErrorCode,
  type SignalServerMessage,
  SLACK_LEGACY_DELIVERY_BODY_BYTES_LIMIT,
  type SlackDeliveryKind,
  type SlackDeliveryStatus,
  type TelegramCall,
  WEBHOOK_LEGACY_DELIVERY_BODY_BYTES_LIMIT,
  type WebhookDeliveryStatus,
} from "./protocol";
import type { SignalRefusals } from "./state-snapshot";
import { type TeamRelaySocket, TeamRelays } from "./team-relay";
import { runTelegramCall, type SignalTelegram, type TelegramAnswer, telegramFailure } from "./telegram";
import {
  isHs256Jwt,
  isIngressResumeToken,
  RemoteTokenError,
  RemoteTokenUnavailableError,
  type TelegramLinkAnswer,
  type TelegramLinkRefusal,
} from "./tokens";

export type TelegramLinkFailure = TelegramLinkRefusal | "telegram_link_unavailable";

export interface GoogleMcpQuota {
  dailyUnits: number;
  unitsToday: number | null;
  overLimit: boolean;
}

interface SlackRoute {
  teams: SlackRouteTeam[];
  issuedAt?: number | undefined;
}

interface DiscordRoute {
  guilds: DiscordRouteGuild[];
  issuedAt?: number | undefined;
}

interface WebhookRouteTicket {
  routes: WebhookRoute[];
  issuedAt?: number | undefined;
}

interface GitHubRoute {
  repositories: GitHubRouteRepository[];
}

interface TelegramRoute {
  chats: TelegramRouteChat[];
  issuedAt?: number | undefined;
}

export interface RemoteTokenProvider {
  verifyTicket(token: string): Effect.Effect<RemoteTicketClaims, RemoteTokenError>;
  verifyTicketSync?(
    token: string,
  ): { ok: true; claims: RemoteTicketClaims } | { ok: false; error: RemoteTokenError } | "async";
  verifyResumeToken(token: string): Effect.Effect<RemoteTicketClaims, RemoteTokenError | RemoteTokenUnavailableError>;
  verifyTrustedResumeSync?(token: string): RemoteTicketClaims | "async";
  validateClaims(claims: RemoteTicketClaims): Effect.Effect<boolean, RemoteTokenUnavailableError>;
  issueResumeToken(claims: RemoteTicketClaims): Effect.Effect<string, RemoteTokenError>;
  issueResumeTokenSync?(claims: RemoteTicketClaims, nowSeconds?: number): string;
  issueIngressResumeToken?(
    claims: RemoteTicketClaims,
    routes: IngressResumeRoutes,
  ): Effect.Effect<{ token: string; expiresAt: number }, RemoteTokenError>;
  verifyIngressResumeToken?(
    token: string,
  ): Effect.Effect<{ claims: RemoteTicketClaims; routes: IngressResumeRoutes }, RemoteTokenError>;
  verifyContinuity?(token: string, ticket: RemoteTicketClaims): Effect.Effect<boolean>;
  iceServers(claims: RemoteTicketClaims, nowSeconds?: number): IceServer[];
  verifySlackRoute?(token: string, hostId: string): Effect.Effect<SlackRoute, RemoteTokenError>;
  validateSlackRoute?(hostId: string, teams: SlackRouteTeam[]): Effect.Effect<string[], RemoteTokenError>;
  verifyTelegramRoute?(token: string, hostId: string): Effect.Effect<TelegramRoute, RemoteTokenError>;
  validateTelegramRoute?(
    hostId: string,
    chats: TelegramRouteChat[],
  ): Effect.Effect<TelegramRouteChat[], RemoteTokenError>;
  linkTelegramChat?(botId: string, chatId: string, code: string): Effect.Effect<TelegramLinkAnswer, RemoteTokenError>;
  verifyDiscordRoute?(token: string, hostId: string): Effect.Effect<DiscordRoute, RemoteTokenError>;
  validateDiscordRoute?(hostId: string, guilds: DiscordRouteGuild[]): Effect.Effect<string[], RemoteTokenError>;
  verifyWebhookRoute?(token: string, hostId: string): Effect.Effect<WebhookRouteTicket, RemoteTokenError>;
  validateWebhookRoute?(hostId: string, routes: WebhookRoute[]): Effect.Effect<string[], RemoteTokenError>;
  verifyGitHubRoute?(token: string, hostId: string): Effect.Effect<GitHubRoute, RemoteTokenError>;
  verifyGoogleAppsReceipt?(token: string, hostId: string, month: string): Effect.Effect<number, RemoteTokenError>;
  verifyWatchTicket?(token: string): Effect.Effect<WatchTicketClaims, RemoteTokenError>;
  revokeHost?(hostId: string, authEpoch: number): void;
  revokeSession?(sessionId: string): void;
  revokeRefusedTrust?(refused: (token: { hostId: string; sessionId: string; authEpoch: number }) => boolean): void;
}

export class SignalTokens extends Context.Service<SignalTokens, RemoteTokenProvider>()(
  "@openbot/remote-api/SignalTokens",
) {
  static layer(provider: RemoteTokenProvider) {
    return Layer.succeed(SignalTokens, provider);
  }
}

export interface SignalSocket {
  id: string;
  ip: string;
  send(message: string): void;
  ping(): void;
  bufferedBytes(): number;
  close(code: number, reason: string): void;
}

interface HostProbe {
  host: SignalSocket;
  deadline: number;
  connectionIds: Set<string>;
}

interface RateWindow {
  startedAt: number;
  count: number;
}

interface AuthenticatedPeer {
  socket: SignalSocket;
  claims: RemoteTicketClaims;
  peer: "host" | "client" | "ingress";
  connectionId: string | null;
  releasedConnectionId: string | null;
  resumed: boolean;
  multiplex: boolean;
  teamRelay: boolean;
  peerClients: boolean;
  appVersion: string | null;
  slackTeams: Map<string, number> | undefined;
  telegramChats: Map<string, number> | undefined;
  discordGuilds: Map<string, number> | undefined;
  discordSession: string | null;
  webhookRoutes: Map<string, number> | undefined;
  webhookFormats: ReadonlySet<string> | undefined;
  githubRepositories: string[] | undefined;
  watchRelay: boolean;
  mcpRelay: boolean;
  largeSlackBodies: boolean;
  largeWebhookBodies: boolean;
  goAway: boolean;
  waitsForHost: boolean;
  refresh: { resumeToken: string; iceServers: IceServer[]; issuedAt: number } | null;
  ingressResume: IngressResumeState | null;
  rateWindow: RateWindow | null;
}

interface IngressResumeState {
  slack: Map<string, SlackRouteTeam> | null;
  discord: Map<string, DiscordRouteGuild> | null;
  webhook: Map<string, WebhookRoute> | null;
  github: Map<string, GitHubRouteRepository> | null;
  telegram: Map<string, TelegramRouteChat> | null;
}

export interface SignalGoAwayWaves {
  waveSize: number;
  waveIntervalMs: number;
  withinMs: number;
}

interface SignalDrain {
  withinMs: number;
  hostIds: Set<string>;
  waitingSessions: Set<string>;
  timers: Set<ReturnType<typeof setTimeout>>;
}

const CLIENT_GO_AWAY_WINDOW_MS = 5_000;
const HOME_WATCH_GO_AWAY_WINDOW_MS = 30_000;
const HOME_WATCH_FORGET_MILLISECONDS = 5 * 60_000;

interface HostWait {
  since: number;
  seenAt: number;
}

function hostWaitKey(claims: RemoteTicketClaims): string {
  return hostSessionKey(claims.hostId, claims.sessionId);
}

function hostSessionKey(hostId: string, sessionId: string): string {
  return `${hostId}\n${sessionId}`;
}

function clientSessionKey(claims: RemoteTicketClaims): string {
  return `${claims.userId}\n${claims.hostId}\n${claims.sessionId}`;
}

type IndexEntry = string | Set<string>;
type StringIndex = Map<string, IndexEntry>;

function addToIndex(index: StringIndex, key: string, value: string): void {
  const existing = index.get(key);
  if (existing === undefined) {
    index.set(key, value);
    return;
  }
  if (typeof existing === "string") {
    if (existing !== value) index.set(key, new Set([existing, value]));
    return;
  }
  existing.add(value);
}

function removeFromIndex(index: StringIndex, key: string, value: string): void {
  const existing = index.get(key);
  if (existing === undefined) return;
  if (typeof existing === "string") {
    if (existing === value) index.delete(key);
    return;
  }
  existing.delete(value);
  if (existing.size === 0) {
    index.delete(key);
  } else if (existing.size === 1) {
    for (const remaining of existing) index.set(key, remaining);
  }
}

function firstInIndex(index: StringIndex, key: string): string | undefined {
  const existing = index.get(key);
  if (existing === undefined || typeof existing === "string") return existing;
  for (const value of existing) return value;
  return undefined;
}

function indexSize(index: StringIndex, key: string): number {
  const existing = index.get(key);
  if (existing === undefined) return 0;
  return typeof existing === "string" ? 1 : existing.size;
}

function indexHas(index: StringIndex, key: string, value: string): boolean {
  const existing = index.get(key);
  if (existing === undefined) return false;
  return typeof existing === "string" ? existing === value : existing.has(value);
}

function addToSetIndex(index: Map<string, Set<string>>, key: string, value: string): void {
  const values = index.get(key);
  if (values) values.add(value);
  else index.set(key, new Set([value]));
}

function removeFromSetIndex(index: Map<string, Set<string>>, key: string, value: string): void {
  const values = index.get(key);
  if (!values) return;
  values.delete(value);
  if (values.size === 0) index.delete(key);
}

function clientGoAwayWindow(drain: SignalDrain): number {
  return Math.min(drain.withinMs, CLIENT_GO_AWAY_WINDOW_MS);
}

interface ActiveConnection {
  id: string;
  relayRequested?: boolean;
  hostId: string;
  sessionId: string;
  client: SignalSocket;
  host: SignalSocket;
}

export const WEBHOOK_ANSWER_STATUSES = [200, 202, 400, 401, 404, 413, 415, 429, 503, 504] as const;
export type WebhookAnswerStatus = (typeof WEBHOOK_ANSWER_STATUSES)[number];
const SLOW_WEBHOOK_WAIT_MILLISECONDS = 5_000;
export const AUTHENTICATION_FAILURE_REASONS = [
  "expired",
  "inactive",
  "invalid",
  "role",
  "route",
  "revoked",
  "replayed",
] as const;
type AuthenticationFailureReason = (typeof AUTHENTICATION_FAILURE_REASONS)[number];
export const AUTHENTICATION_UNAVAILABLE_REASONS = ["ticket", "resume", "sibling"] as const;
type AuthenticationUnavailableReason = (typeof AUTHENTICATION_UNAVAILABLE_REASONS)[number];
type AuthenticationStep = "ticket" | "role" | "route" | "revoked" | "replayed";

function authenticationFailureReason(
  step: AuthenticationStep,
  failure: unknown,
  initialTicketReason: AuthenticationFailureReason | undefined,
): AuthenticationFailureReason {
  if (step !== "ticket") return step;
  if (failure instanceof RemoteTokenUnavailableError) return "revoked";
  return (failure instanceof RemoteTokenError ? failure.reason : undefined) ?? initialTicketReason ?? "invalid";
}

export interface SignalMetrics {
  acceptedConnections: number;
  authenticationFailures: number;
  authenticationFailureReasons: Record<AuthenticationFailureReason, number>;
  authenticationUnavailable: number;
  authenticationUnavailableReasons: Record<AuthenticationUnavailableReason, number>;
  protocolFailures: number;
  relayedMessages: number;
  activeSockets: number;
  activePeerConnections: number;
  slackDeliveries: number;
  slackDeliveriesUnavailable: number;
  telegramDeliveries: number;
  telegramDeliveriesUnrouted: number;
  telegramCalls: number;
  telegramCallsRefused: number;
  discordDeliveries: number;
  discordDeliveriesUnavailable: number;
  discordApiCalls: number;
  discordApiFailures: number;
  webhookDeliveries: number;
  webhookDeliveriesUnavailable: number;
  webhookAnswers: Record<WebhookAnswerStatus, number>;
  webhookWaits: number;
  webhookWaitMilliseconds: number;
  webhookSlowWaits: number;
  githubDeliveries: number;
  githubDeliveriesUnavailable: number;
  queuedDeliveries: number;
  queuedDeliveriesFlushed: number;
}

export type DiscordCaller = { ok: true; hostId: string } | { ok: false; code: "unauthorized" | "unknown_guild" };

export interface SignalServiceOptions {
  discord?: boolean;
  telegram?: SignalTelegram | null;
  routeWaker?: RouteWaker | null;
  hostWaker?: HostWaker | null;
  fork?: (work: Effect.Effect<unknown>) => void;
  isEntry?: () => boolean;
  homeWatch?: boolean;
}

class NotEntryError extends Schema.TaggedError<NotEntryError>()("NotEntryError", {}) {}
const NOT_ENTRY_REASON = "This Signal is not the entry.";
const HOMED_ELSEWHERE_REASON = "This host has another Signal home.";
const HANDOFF_CLOSE_CODE = 1012;
const HANDOFF_CLOSE_REASON = "This Signal is restarting.";

export interface SignalCutoffs {
  ticket: number;
  route: number;
}

export interface SignalSibling {
  readonly role: "old" | "new";
  claimTicket(claims: RemoteTicketClaims): Effect.Effect<boolean, RemoteTokenUnavailableError>;
  deliverDiscord(guildId: string, delivery: DiscordDelivery): Effect.Effect<boolean>;
}

export interface SignalHostSocket {
  hostId: string;
  socketId: string;
}

export interface SignalSocketCounts {
  unauthenticated: number;
  ingress: number;
  host: number;
  client: number;
}

export interface DiscordMembership {
  isMember(guildId: string): boolean | null;
  left(guildId: string): void;
}

export interface SlackDelivery {
  kind: SlackDeliveryKind;
  retryNum: number | null;
  retryReason: string | null;
  body: Uint8Array;
  wakes: boolean;
  chatter: boolean;
}

export interface SlackDeliveryResponse {
  status: SlackDeliveryStatus | 413;
  contentType?: "application/json" | "text/plain";
  body?: string;
}

export interface WebhookDelivery {
  timestamp: string;
  deliveryId: string;
  signature: string;
  body: Uint8Array;
  format?: WebhookSignatureFormat;
  bodyType?: WebhookBodyType;
}

interface WebhookDeliveryResponse {
  status: WebhookDeliveryStatus | 504;
}

export interface GitHubDelivery {
  installationId: number;
  repositoryId: number;
  event: string;
  deliveryId: string;
  body: Uint8Array;
}

export interface GitHubDeliveryResponse {
  status: 202 | 204 | 503;
}

type IngressDeliveryKind = "slack" | "webhook" | "github";

type IngressDeliveryResult = Extract<SignalClientMessage, { type: `${IngressDeliveryKind}-delivery-result` }>;

const SENT_WITHOUT_ANSWER = { type: "sent-without-answer" } as const;

type TelegramDeliveryMessage = Extract<QueuedSignalMessage, { type: "telegram-delivery" }>;

interface PendingDelivery {
  kind: IngressDeliveryKind;
  socketId: string;
  hostId: string;
  bytes: number;
  timer: ReturnType<typeof setTimeout>;
  resolve(result: IngressDeliveryResult | null): void;
}

export type HostWaker = (hostId: string) => Effect.Effect<RouteWake | null>;

export type WatchRelayErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "too_large"
  | "rate_limited"
  | "host_offline"
  | "waking"
  | "timeout";

export type WatchRelayAnswer =
  | { status: 200; sealed: string }
  | { status: Exclude<WatchRelayStatus, 200>; error: WatchRelayErrorCode };

type WatchDeliveryResult = Extract<SignalClientMessage, { type: "watch-delivery-result" }>;

type WatchDeliveryOutcome = WatchDeliveryResult | "timeout" | "closed";

export type McpRelayAnswer =
  | { status: McpRelayHostStatus; body: Uint8Array<ArrayBuffer> | null }
  | { status: 429 | 504; body: null };

type McpDeliveryResult = Extract<SignalClientMessage, { type: "mcp-delivery-result" }>;

interface PendingMcpRequest {
  socketId: string;
  hostId: string;
  timer: ReturnType<typeof setTimeout>;
  chunks: Buffer[];
  bytes: number;
  resolve(answer: McpRelayAnswer): void;
}

const MCP_HOST_OFFLINE: McpRelayAnswer = { status: 503, body: null };
const MCP_RATE_LIMITED: McpRelayAnswer = { status: 429, body: null };
const MCP_RESULT_UNKNOWN: McpRelayAnswer = { status: 504, body: null };
const MCP_TOO_LARGE: McpRelayAnswer = { status: 502, body: null };
const MCP_RECONNECT_WAIT_MILLISECONDS = 20_000;
const MCP_RECONNECT_WAIT_AFTER_CLEAN_CLOSE_MILLISECONDS = 5_000;
const CLEAN_CLOSE_CODE = 1000;
const MCP_BUFFERED_BYTES_LIMIT = 64 * 1024 * 1024;

interface PendingWatchRequest {
  socketId: string;
  hostId: string;
  timer: ReturnType<typeof setTimeout>;
  resolve(outcome: WatchDeliveryOutcome): void;
}

const WATCH_UNAUTHORIZED: WatchRelayAnswer = { status: 401, error: "unauthorized" };
const WATCH_RATE_LIMITED: WatchRelayAnswer = { status: 429, error: "rate_limited" };
const WATCH_HOST_OFFLINE: WatchRelayAnswer = { status: 503, error: "host_offline" };
const WATCH_WAKING: WatchRelayAnswer = { status: 503, error: "waking" };
const WATCH_TIMEOUT: WatchRelayAnswer = { status: 504, error: "timeout" };
const WATCH_HOST_ERRORS: Record<Exclude<WatchRelayHostStatus, 200>, WatchRelayErrorCode> = {
  400: "invalid_request",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  413: "too_large",
  429: "rate_limited",
  503: "host_offline",
};
const WATCH_SESSION_REQUESTS_PER_MINUTE = 60;
const WATCH_ADDRESS_REQUESTS_PER_MINUTE = 120;
const WATCH_HOST_WAKE_CHECK_MILLISECONDS = 60_000;
const MAXIMUM_WATCH_HOST_WAKES = 100_000;

class WatchProofError extends Schema.TaggedError<WatchProofError>()("WatchProofError", {}) {}

const INGRESS_DELIVERY_LIMITS = {
  timeoutMilliseconds: 2_500,
  maximumPendingPerHost: 16,
  maximumPendingBytesPerHost: 768 * 1024,
  maximumPending: 1_000,
};

const UNAVAILABLE = { status: 503 } as const;
const RESULT_UNKNOWN = { status: 504 } as const;
const TOO_LARGE = { status: 413 } as const;
const REFUSED_FORMAT = { status: 401 } as const;

const MAXIMUM_RATE_WINDOWS = 100_000;
const RATE_WINDOW_MILLISECONDS = 60_000;
const GOOGLE_TOKEN_RATE_FACTOR = 1 / 20;
const MAXIMUM_GOOGLE_MCP_ACCOUNTS = 200_000;
const SIGNAL_HELLO_DEADLINE_MILLISECONDS = 30_000;
const HOST_PROBE_DEADLINE_MILLISECONDS = 15_000;
const REFRESH_REUSE_MILLISECONDS = 5 * 60_000;
const MAXIMUM_SOCKETS_PER_HOST = 4;
const TICKET_CLOCK_SKEW_SECONDS = 5;
const INGRESS_RESUME_REFRESH_MINIMUM_MILLISECONDS = 5_000;
const MAXIMUM_EXPIRATION_TIMER_MILLISECONDS = 24 * 60 * 60_000;
const INGRESS_RATE_FACTOR = 10;
const HOST_RATE_FACTOR = 10;
const ENDED_SESSION_MEMORY_SECONDS = 24 * 60 * 60;
const LONG_REPLAY_PRUNE_INTERVAL_SECONDS = 60;
const SLACK_TEAM_RATE_FACTOR = 2;
const WEBHOOK_WAKE_RATE_FACTOR = 1 / 10;
const WEBHOOK_WAKE_TOTAL_RATE_FACTOR = 1;
const INGRESS_LOOKUP_RATE_FACTOR = 1 / 10;
const INGRESS_LOOKUP_TOTAL_RATE_FACTOR = 1;
const TELEGRAM_CALLBACK_TTL_MILLISECONDS = 15 * 60_000;
const MAXIMUM_TELEGRAM_CALLBACKS = 100_000;
const TELEGRAM_UNLINKED_NOTICE_INTERVAL_MILLISECONDS = 24 * 60 * 60_000;
const MAXIMUM_TELEGRAM_UNLINKED_NOTICES = 100_000;
const TELEGRAM_LINK_REFUSAL_INTERVAL_MILLISECONDS = 30_000;
const MAXIMUM_TELEGRAM_LINK_REFUSALS = 100_000;
const TELEGRAM_LINK_FAILURE_TEXT = {
  telegram_chat_taken: "status.messaging.telegramLinkTaken",
  telegram_chat_limit: "status.messaging.telegramLinkLimit",
  telegram_link_invalid: "status.messaging.telegramLinkExpired",
  telegram_link_unavailable: "status.messaging.telegramLinkFailed",
} as const;
const MAXIMUM_PENDING_TELEGRAM_CALLS = 32;
const TELEGRAM_FORBIDDEN = telegramFailure(403, "forbidden");
const DISCORD_SESSION_TOKEN_BYTES = 32;
const DISCORD_NEW_LINK_MILLISECONDS = 5 * 60_000;

export class SignalService {
  readonly teamRelays = new TeamRelays();
  readonly #tokens: RemoteTokenProvider;
  readonly #maximumConnectionsPerUser: number;
  readonly #maximumConnectionsPerIp: number;
  readonly #maximumMessagesPerMinute: number;
  readonly #sockets = new Map<string, SignalSocket>();
  readonly #socketsPerIp = new Map<string, number>();
  readonly #peers = new Map<string, AuthenticatedPeer>();
  readonly #peersByUser: StringIndex = new Map();
  readonly #peersByHost: StringIndex = new Map();
  readonly #clientsBySession: StringIndex = new Map();
  readonly #clientsByUser: StringIndex = new Map();
  readonly #hosts = new Map<string, Set<string>>();
  readonly #hostSocketSince = new Map<string, number>();
  readonly #hostsHomedElsewhere = new Map<string, number>();
  readonly #hostWaits = new Map<string, HostWait>();
  readonly #hostProbes = new Map<string, HostProbe>();
  readonly #homeWatch: boolean;
  readonly #slackTeams = new Map<string, string>();
  readonly #slackRouteFloor = new Map<string, number>();
  readonly #telegramChats = new Map<string, string>();
  readonly #telegramRouteFloor = new Map<string, number>();
  readonly #telegramLinks = new Map<
    string,
    { hostId: string; botId: string; chatId: string; linkedAt: number; expiresAt: number }
  >();
  readonly #telegramCallbacks = new Map<string, { socketId: string; expiresAt: number }>();
  readonly #telegramCalls = new Map<string, Set<Fiber.Fiber<void>>>();
  readonly #telegramUnlinkedNoticeTimes = new Map<string, number>();
  readonly #telegramLinkRefusalTimes = new Map<string, number>();
  readonly #telegram: SignalTelegram | null;
  readonly #discordGuilds = new Map<string, string>();
  readonly #discordRouteFloor = new Map<string, number>();
  readonly #webhookRoutes = new Map<string, string>();
  readonly #webhookRouteFloor = new Map<string, number>();
  readonly #githubRepositories = new Map<string, Map<string, string>>();
  readonly #discordSessions = new Map<string, string>();
  readonly #discordEnabled: boolean;
  #discordMembership: DiscordMembership | null = null;
  readonly #pendingDeliveries = new Map<string, PendingDelivery>();
  readonly #pendingDeliveriesByHost = new Map<string, { count: number; bytes: number }>();
  readonly #pendingDeliveriesBySocket = new Map<string, Set<string>>();
  readonly #watchRelays = new Map<string, string>();
  readonly #pendingWatchRequests = new Map<string, PendingWatchRequest>();
  readonly #pendingWatchByHost = new Map<string, number>();
  readonly #pendingWatchBySocket = new Map<string, Set<string>>();
  readonly #pendingMcpRequests = new Map<string, PendingMcpRequest>();
  readonly #pendingMcpByHost = new Map<string, number>();
  readonly #pendingMcpBySocket = new Map<string, Set<string>>();
  readonly #utf8Decoder = new TextDecoder();
  readonly #mcpRouteReturnDeadlines = new Map<string, number>();
  readonly #mcpRouteWaiters = new Map<string, Set<() => void>>();
  #waitingMcpRequests = 0;
  #mcpBufferedBytes = 0;
  readonly #hostWaker: HostWaker | null;
  readonly #hostWakes = new Map<string, { at: number; outcome: Deferred.Deferred<WatchRelayAnswer> }>();
  readonly #queue: IngressQueue;
  readonly #fork: (work: Effect.Effect<unknown>) => void;
  readonly #isEntry: () => boolean;
  readonly #connections = new Map<string, ActiveConnection>();
  readonly #connectionsByHost: StringIndex = new Map();
  readonly #connectionsBySession: StringIndex = new Map();
  readonly #connectionsBySocket: StringIndex = new Map();
  readonly #connectionDropTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #peerExpirationTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #peerExpirationBucket = new Map<string, number>();
  readonly #peerExpirationWheel = new Map<number, Set<string>>();
  readonly #helloDeadlines = new Map<string, number>();
  #sweepTimer: ReturnType<typeof setInterval> | null = null;
  #lastSweepSecond = Math.floor(Date.now() / 1_000);
  readonly #ingressResumeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #usedTicketIds = new Map<string, number>();
  readonly #revokedEpochs = new Map<string, number>();
  readonly #revokedSessions = new Map<string, number>();
  readonly #revokedMemberships = new Map<string, number>();
  readonly #endedHostSessions = new Map<string, Map<string, number>>();
  readonly #rateWindows = new Map<string, RateWindow>();
  readonly #ipRateWindows = new Map<string, RateWindow>();
  readonly #userRateWindows = new Map<string, RateWindow>();
  readonly #hostRateWindows = new Map<string, RateWindow>();
  readonly #googleMcpUnits = new Map<string, number>();
  #googleMcpDay = "";
  #ticketsIssuedBeforeStartUntil = Math.floor(Date.now() / 1_000) + TICKET_CLOCK_SKEW_SECONDS;
  #routesIssuedBeforeStartUntil = this.#ticketsIssuedBeforeStartUntil;
  #sibling: SignalSibling | null = null;
  #draining = false;
  #lastRatePruneAt = 0;
  #lastReplayPruneAt = 0;
  #lastLongReplayPruneAt = 0;
  #revokedSessionsOrdered = true;
  #lastRevokedSessionExp = 0;
  #usedTicketIdsOrdered = true;
  #lastUsedTicketExp = 0;
  #drain: SignalDrain | null = null;
  readonly #metrics: SignalMetrics = {
    acceptedConnections: 0,
    authenticationFailures: 0,
    authenticationFailureReasons: {
      expired: 0,
      inactive: 0,
      invalid: 0,
      role: 0,
      route: 0,
      revoked: 0,
      replayed: 0,
    },
    authenticationUnavailable: 0,
    authenticationUnavailableReasons: { ticket: 0, resume: 0, sibling: 0 },
    protocolFailures: 0,
    relayedMessages: 0,
    activeSockets: 0,
    activePeerConnections: 0,
    slackDeliveries: 0,
    slackDeliveriesUnavailable: 0,
    telegramDeliveries: 0,
    telegramDeliveriesUnrouted: 0,
    telegramCalls: 0,
    telegramCallsRefused: 0,
    discordDeliveries: 0,
    discordDeliveriesUnavailable: 0,
    discordApiCalls: 0,
    discordApiFailures: 0,
    webhookDeliveries: 0,
    webhookDeliveriesUnavailable: 0,
    webhookAnswers: { 200: 0, 202: 0, 400: 0, 401: 0, 404: 0, 413: 0, 415: 0, 429: 0, 503: 0, 504: 0 },
    webhookWaits: 0,
    webhookWaitMilliseconds: 0,
    webhookSlowWaits: 0,
    githubDeliveries: 0,
    githubDeliveriesUnavailable: 0,
    queuedDeliveries: 0,
    queuedDeliveriesFlushed: 0,
  };

  readonly dependencies: Layer.Layer<SignalTokens>;

  constructor(
    tokens: RemoteTokenProvider,
    maximumConnectionsPerUser: number,
    maximumConnectionsPerIp = 32,
    maximumMessagesPerMinute = 600,
    options: SignalServiceOptions = {},
  ) {
    this.#tokens = tokens;
    this.dependencies = SignalTokens.layer(tokens);
    this.#maximumConnectionsPerUser = maximumConnectionsPerUser;
    this.#maximumConnectionsPerIp = maximumConnectionsPerIp;
    this.#maximumMessagesPerMinute = maximumMessagesPerMinute;
    this.#discordEnabled = options.discord === true;
    this.#telegram = options.telegram ?? null;
    this.#fork = options.fork ?? ((work) => void Effect.runFork(work));
    this.#isEntry = options.isEntry ?? (() => true);
    this.#queue = new IngressQueue(options.routeWaker ?? null, { fork: this.#fork });
    this.#hostWaker = options.hostWaker ?? null;
    this.#homeWatch = options.homeWatch === true;
  }

  get telegram(): SignalTelegram | null {
    return this.#telegram;
  }

  get cutoffs(): SignalCutoffs {
    return { ticket: this.#ticketsIssuedBeforeStartUntil, route: this.#routesIssuedBeforeStartUntil };
  }

  setCutoffs(cutoffs: SignalCutoffs): void {
    this.#ticketsIssuedBeforeStartUntil = cutoffs.ticket;
    this.#routesIssuedBeforeStartUntil = cutoffs.route;
  }

  setSibling(sibling: SignalSibling | null): void {
    this.#sibling = sibling;
  }

  claimTicket(jti: string, expiresAt: number): boolean {
    this.#pruneReplayCacheEachSecond();
    if (this.#ticketUsed(jti)) return false;
    this.#rememberUsedTicket(jti, expiresAt);
    return true;
  }

  #rememberUsedTicket(jti: string, expiresAt: number): void {
    if (this.#usedTicketIds.has(jti)) this.#usedTicketIds.delete(jti);
    if (expiresAt < this.#lastUsedTicketExp) this.#usedTicketIdsOrdered = false;
    else this.#lastUsedTicketExp = expiresAt;
    this.#usedTicketIds.set(jti, expiresAt);
  }

  exportRefusals(): SignalRefusals {
    this.#pruneReplayCache();
    return {
      usedTicketIds: [...this.#usedTicketIds],
      revokedEpochs: [...this.#revokedEpochs],
      revokedSessions: [...this.#revokedSessions],
      revokedMemberships: [...this.#revokedMemberships],
      endedHostSessions: [...this.#endedHostSessions].map(([hostId, sessions]) => [hostId, [...sessions]] as const),
      slackRouteFloors: [...this.#slackRouteFloor],
      telegramRouteFloors: [...this.#telegramRouteFloor],
      discordRouteFloors: [...this.#discordRouteFloor],
      webhookRouteFloors: [...this.#webhookRouteFloor],
    };
  }

  exportRefusalIterables(): {
    readonly usedTicketIds: Iterable<readonly [string, number]>;
    readonly revokedEpochs: Iterable<readonly [string, number]>;
    readonly revokedSessions: Iterable<readonly [string, number]>;
    readonly revokedMemberships: Iterable<readonly [string, number]>;
    readonly endedHostSessions: Iterable<readonly [string, readonly (readonly [string, number])[]]>;
    readonly slackRouteFloors: Iterable<readonly [string, number]>;
    readonly telegramRouteFloors: Iterable<readonly [string, number]>;
    readonly discordRouteFloors: Iterable<readonly [string, number]>;
    readonly webhookRouteFloors: Iterable<readonly [string, number]>;
  } {
    this.#pruneReplayCache();
    const endedHostSessions = this.#endedHostSessions;
    return {
      usedTicketIds: this.#usedTicketIds,
      revokedEpochs: this.#revokedEpochs,
      revokedSessions: this.#revokedSessions,
      revokedMemberships: this.#revokedMemberships,
      endedHostSessions: {
        *[Symbol.iterator]() {
          for (const [hostId, sessions] of endedHostSessions) yield [hostId, [...sessions]] as const;
        },
      },
      slackRouteFloors: this.#slackRouteFloor,
      telegramRouteFloors: this.#telegramRouteFloor,
      discordRouteFloors: this.#discordRouteFloor,
      webhookRouteFloors: this.#webhookRouteFloor,
    };
  }

  *importRefusalSteps(parts: readonly SignalRefusals[]): Generator<void> {
    for (const refusals of parts) {
      this.#raiseRefusals(refusals);
      yield;
    }
    this.#settleRefusals();
  }

  #raiseRefusals(refusals: SignalRefusals): void {
    const raise = (target: Map<string, number>, entries: readonly (readonly [string, number])[]) => {
      for (const [key, value] of entries)
        if (value > (target.get(key) ?? Number.NEGATIVE_INFINITY)) target.set(key, value);
    };
    raise(this.#usedTicketIds, refusals.usedTicketIds);
    if (refusals.usedTicketIds.length > 0) this.#usedTicketIdsOrdered = false;
    for (const [hostId, authEpoch] of refusals.revokedEpochs) this.#revokeEpoch(hostId, authEpoch);
    raise(this.#revokedSessions, refusals.revokedSessions);
    if (refusals.revokedSessions.length > 0) this.#revokedSessionsOrdered = false;
    raise(this.#revokedMemberships, refusals.revokedMemberships ?? []);
    for (const [hostId, sessions] of refusals.endedHostSessions) {
      for (const [sessionId, expiresAt] of sessions) this.#rememberEndedHostSession(hostId, sessionId, expiresAt);
    }
    raise(this.#slackRouteFloor, refusals.slackRouteFloors);
    raise(this.#telegramRouteFloor, refusals.telegramRouteFloors);
    raise(this.#discordRouteFloor, refusals.discordRouteFloors);
    raise(this.#webhookRouteFloor, refusals.webhookRouteFloors);
  }

  #settleRefusals(): void {
    this.#pruneReplayCache();
    this.#reorderExpiringMap(this.#usedTicketIds);
    this.#usedTicketIdsOrdered = true;
    this.#lastUsedTicketExp = lastMapValue(this.#usedTicketIds);
    this.#reorderExpiringMap(this.#revokedSessions);
    this.#revokedSessionsOrdered = true;
    this.#lastRevokedSessionExp = lastMapValue(this.#revokedSessions);
    this.teamRelays.checkAccess();
    this.#tokens.revokeRefusedTrust?.((token) => this.refusesTrust(token));
  }

  #reorderExpiringMap(map: Map<string, number>): void {
    if (map.size <= 1) return;
    const sorted = [...map].sort((a, b) => a[1] - b[1]);
    map.clear();
    for (const [key, expiresAt] of sorted) map.set(key, expiresAt);
  }

  refusesTrust(token: { hostId: string; sessionId: string; authEpoch: number }): boolean {
    return (this.#revokedEpochs.get(token.hostId) ?? 0) > token.authEpoch || this.#sessionRevoked(token.sessionId);
  }

  socketCounts(): SignalSocketCounts {
    const counts: SignalSocketCounts = { unauthenticated: 0, ingress: 0, host: 0, client: 0 };
    for (const socketId of this.#sockets.keys()) {
      const peer = this.#peers.get(socketId);
      counts[peer ? peer.peer : "unauthenticated"] += 1;
    }
    return counts;
  }

  startDrain(): void {
    this.#draining = true;
    for (const socket of [...this.#sockets.values()]) {
      if (!this.#peers.has(socket.id)) socket.close(HANDOFF_CLOSE_CODE, HANDOFF_CLOSE_REASON);
    }
  }

  drainGroups(): { ingress: string[][]; hosts: string[][] } {
    const ingress: string[][] = [];
    const hosts: string[][] = [];
    const grouped = new Set<string>();
    for (const peer of this.#peers.values()) {
      if (peer.peer !== "ingress") continue;
      ingress.push([peer.socket.id]);
      grouped.add(peer.socket.id);
    }
    for (const peer of this.#peers.values()) {
      if (peer.peer !== "host") continue;
      const group = [peer.socket.id];
      for (const connection of this.#socketConnections(peer.socket.id)) {
        if (connection.host.id === peer.socket.id && !grouped.has(connection.client.id))
          group.push(connection.client.id);
      }
      for (const id of group) grouped.add(id);
      hosts.push(group);
    }
    for (const socketId of this.#sockets.keys()) if (!grouped.has(socketId)) hosts.push([socketId]);
    return { ingress, hosts };
  }

  closeForHandoff(socketIds: readonly string[]): void {
    for (const socketId of socketIds) this.#sockets.get(socketId)?.close(HANDOFF_CLOSE_CODE, HANDOFF_CLOSE_REASON);
  }

  closeAllForHandoff(): void {
    this.closeForHandoff([...this.#sockets.keys()]);
  }

  get sealsQueuedDelivery(): boolean {
    return this.#queue.sealing;
  }

  handOverQueue(): HandedOverQueue {
    return this.#queue.handOver();
  }

  adoptQueue(queue: HandedOverQueue): void {
    this.#queue.adopt(queue);
    for (const peer of this.#peers.values()) if (peer.peer === "ingress") this.#flushQueue(peer);
  }

  holdsSlackRoute(appId: string, teamId: string): boolean {
    const socketId = this.#slackTeams.get(slackRouteKey(appId, teamId));
    return socketId !== undefined && this.#peers.has(socketId);
  }

  holdsTelegramChat(botId: string, chatId: string): boolean {
    const socketId = this.#telegramChats.get(telegramRouteKey(botId, chatId));
    return socketId !== undefined && this.#peers.has(socketId);
  }

  holdsGitHubRepository(installationId: number, repositoryId: number): boolean {
    const hosts = this.#githubRepositories.get(githubRepositoryKey(installationId, repositoryId));
    return [...(hosts?.values() ?? [])].some((socketId) => this.#peers.has(socketId));
  }

  connectedHosts(hostIds: readonly string[]): string[] {
    return hostIds.filter((hostId) => this.#currentHost(hostId) !== null);
  }

  hostVersions(hostIds: readonly string[]): Record<string, string> {
    return Object.fromEntries(
      hostIds.flatMap((hostId) => {
        const appVersion = this.#currentHost(hostId)?.appVersion;
        return appVersion ? [[hostId, appVersion]] : [];
      }),
    );
  }

  settledHosts(signalId: string, settledBefore: number): SignalHostSocket[] {
    const settled: SignalHostSocket[] = [];
    for (const hostId of this.#hostsHomedElsewhere.keys()) this.#homedElsewhere(hostId);
    for (const hostId of this.#hosts.keys()) {
      const host = this.#currentHost(hostId);
      const since = host ? this.#hostSocketSince.get(host.socket.id) : undefined;
      if (host && since !== undefined && since <= settledBefore && host.claims.signal === signalId)
        settled.push({ hostId, socketId: host.socket.id });
    }
    return settled;
  }

  moveHostsElsewhere(hosts: readonly SignalHostSocket[], refuseUntil: number): number {
    let moved = 0;
    for (const { hostId, socketId } of hosts) {
      if (this.#currentHost(hostId)?.socket.id !== socketId) continue;
      this.#hostsHomedElsewhere.set(hostId, refuseUntil);
      for (const hostSocketId of [...(this.#hosts.get(hostId) ?? [])])
        this.#sockets.get(hostSocketId)?.close(1013, HOMED_ELSEWHERE_REASON);
      moved += 1;
    }
    return moved;
  }

  waitingClientHosts(signalId: string, waitingBefore: number): string[] {
    const forgetBefore = Date.now() - HOME_WATCH_FORGET_MILLISECONDS;
    for (const [key, wait] of this.#hostWaits) if (wait.seenAt < forgetBefore) this.#hostWaits.delete(key);
    const hostIds = new Set<string>();
    for (const peer of this.#peers.values())
      if (this.#waitsHereForHost(peer, signalId, waitingBefore)) hostIds.add(peer.claims.hostId);
    return [...hostIds];
  }

  sendWaitingClientsHome(signalId: string, hostIds: readonly string[], waitingBefore: number): number {
    const homedElsewhere = new Set(hostIds);
    let sent = 0;
    for (const peer of this.#peers.values()) {
      if (!homedElsewhere.has(peer.claims.hostId) || !this.#waitsHereForHost(peer, signalId, waitingBefore)) continue;
      this.#send(peer.socket, { type: "go-away", version: 1, withinMs: HOME_WATCH_GO_AWAY_WINDOW_MS });
      sent += 1;
    }
    return sent;
  }

  #waitsHereForHost(peer: AuthenticatedPeer, signalId: string, waitingBefore: number): boolean {
    if (peer.peer !== "client" || !peer.goAway || !peer.waitsForHost || peer.connectionId !== null) return false;
    if (peer.claims.signal !== undefined && peer.claims.signal !== signalId) return false;
    const wait = this.#hostWaits.get(hostWaitKey(peer.claims));
    return wait !== undefined && wait.since <= waitingBefore && this.#currentHost(peer.claims.hostId) === null;
  }

  #rememberHostWait(peer: AuthenticatedPeer): void {
    const key = hostWaitKey(peer.claims);
    const now = Date.now();
    const wait = this.#hostWaits.get(key);
    if (wait) wait.seenAt = now;
    else this.#hostWaits.set(key, { since: now, seenAt: now });
  }

  #homedElsewhere(hostId: string): boolean {
    const until = this.#hostsHomedElsewhere.get(hostId);
    if (until === undefined) return false;
    if (until > Date.now()) return true;
    this.#hostsHomedElsewhere.delete(hostId);
    return false;
  }

  closeEntrySockets(): void {
    for (const peer of [...this.#peers.values()]) {
      if (!peer.claims.signal) peer.socket.close(1013, NOT_ENTRY_REASON);
    }
  }

  close(): void {
    this.teamRelays.close();
    if (this.#sweepTimer) clearInterval(this.#sweepTimer);
    this.#sweepTimer = null;
    for (const timer of this.#connectionDropTimers.values()) clearTimeout(timer);
    for (const timer of this.#peerExpirationTimers.values()) clearTimeout(timer);
    for (const timer of this.#ingressResumeTimers.values()) clearTimeout(timer);
    this.#connectionDropTimers.clear();
    this.#peerExpirationTimers.clear();
    this.#peerExpirationBucket.clear();
    this.#peerExpirationWheel.clear();
    this.#helloDeadlines.clear();
    this.#hostProbes.clear();
    this.#ingressResumeTimers.clear();
    for (const timer of this.#drain?.timers ?? []) clearTimeout(timer);
    this.#drain?.timers.clear();
    for (const requestId of [...this.#pendingDeliveries.keys()]) this.#settleDelivery(requestId, null);
    for (const requestId of [...this.#pendingWatchRequests.keys()]) this.#settleWatch(requestId, "closed");
    for (const requestId of [...this.#pendingMcpRequests.keys()]) this.#settleMcp(requestId, MCP_RESULT_UNKNOWN);
    for (const routeId of [...this.#mcpRouteWaiters.keys()]) this.#endMcpRouteWait(routeId);
    this.#queue.close();
  }

  openTeamRelay(socket: TeamRelaySocket, ip: string): void {
    if (!this.#acceptRateKey(`team-relay:${ip}`, Date.now())) {
      socket.close(1013);
      return;
    }
    this.teamRelays.open(socket, ip, this.#maximumConnectionsPerIp);
  }

  connect(socket: SignalSocket): boolean {
    if (this.#sockets.has(socket.id)) return true;
    if (this.#socketIpCount(socket.ip) >= this.#maximumConnectionsPerIp) {
      this.#fail(socket, "rate_limited", "Too many remote connections from this address.", 1008);
      return false;
    }
    this.#addSocket(socket);
    this.#helloDeadlines.set(socket.id, Date.now() + SIGNAL_HELLO_DEADLINE_MILLISECONDS);
    this.#ensureSweepTimer();
    return true;
  }

  readonly receive = Effect.fn("Signal.receive")((socket: SignalSocket, input: string | Uint8Array) =>
    Effect.suspend((): Effect.Effect<void, RemoteTokenError, SignalTokens> => {
      return this.dispatchRaw(socket, input) ?? Effect.void;
    }),
  );

  dispatchRaw(
    socket: SignalSocket,
    input: string | Uint8Array,
  ): Effect.Effect<void, RemoteTokenError, SignalTokens> | null {
    if (this.#hostProbes.size > 0) this.heard(socket.id);
    const peer = this.#peers.get(socket.id);
    if (!this.#acceptMessage(socket, peer)) {
      this.#fail(socket, "rate_limited", "Too many signal messages.", 1008);
      return null;
    }
    if (input instanceof Uint8Array && input.byteLength > SIGNAL_MESSAGE_BYTES_LIMIT) {
      this.#fail(socket, "invalid_message", "Signal message is too large.", 1009);
      return null;
    }
    const text = input instanceof Uint8Array ? this.#utf8Decoder.decode(input) : input;
    if (
      text.length > SIGNAL_MESSAGE_BYTES_LIMIT ||
      (text.length * 3 > SIGNAL_MESSAGE_BYTES_LIMIT && Buffer.byteLength(text, "utf8") > SIGNAL_MESSAGE_BYTES_LIMIT)
    ) {
      this.#fail(socket, "invalid_message", "Signal message is too large.", 1009);
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.#metrics.protocolFailures += 1;
      this.#fail(socket, "invalid_message", "Signal message is invalid.", 1003);
      return null;
    }
    return this.#decodeAndDispatch(socket, peer, parsed);
  }

  #decodeAndDispatch(
    socket: SignalSocket,
    peer: AuthenticatedPeer | undefined,
    value: unknown,
  ): Effect.Effect<void, RemoteTokenError, SignalTokens> | null {
    let message: DecodedSignalClientMessage;
    try {
      message = decodeSignalClientMessage(value);
    } catch {
      this.#metrics.protocolFailures += 1;
      this.#fail(socket, "invalid_message", "Signal message is invalid.", 1003);
      return null;
    }
    return this.#dispatchDecodedMessage(socket, peer, message);
  }

  #dispatchDecodedMessage(
    socket: SignalSocket,
    peer: AuthenticatedPeer | undefined,
    message: DecodedSignalClientMessage,
  ): Effect.Effect<void, RemoteTokenError, SignalTokens> | null {
    if (message.type === "hello") {
      this.#clearHelloTimer(socket.id);
      return this.#tryAuthenticateSync(socket, message);
    }
    if (!peer) {
      this.#fail(socket, "authentication_required", "Authenticate before sending signal messages.", 1008);
      return null;
    }
    if (message.type === "turn-refresh") {
      const now = Date.now();
      const nowSeconds = Math.floor(now / 1_000);
      if (peer.claims.sessionExpiresAt <= nowSeconds) {
        this.#fail(socket, "authentication_required", "The remote session expired.", 1008);
        return null;
      }
      if (message.connectionId !== null && !this.#ownsConnection(peer, message.connectionId)) {
        this.#fail(socket, "permission_denied", "The connection does not belong to this peer.");
        return null;
      }
      if (peer.refresh && now - peer.refresh.issuedAt < REFRESH_REUSE_MILLISECONDS) {
        this.#sendTurnRefreshReady(socket, peer, message.connectionId, peer.refresh);
        return null;
      }
      if (this.#tokens.issueResumeTokenSync) {
        const resumeToken = this.#tokens.issueResumeTokenSync(peer.claims, nowSeconds);
        const refresh = { resumeToken, iceServers: this.#tokens.iceServers(peer.claims, nowSeconds), issuedAt: now };
        peer.refresh = refresh;
        this.#sendTurnRefreshReady(socket, peer, message.connectionId, refresh);
        return null;
      }
      return this.#refreshTurn(socket, peer, message.connectionId, now);
    }
    if (message.type === "disconnect") {
      if (this.#ownsConnection(peer, message.connectionId)) this.#dropConnection(message.connectionId, socket.id);
      return null;
    }
    if (message.type === "queued-delivery-ack") {
      if (peer.peer === "ingress") this.#queue.acknowledge(peer.claims.hostId, message.id);
      return null;
    }
    if (
      message.type === "slack-delivery-result" ||
      message.type === "webhook-delivery-result" ||
      message.type === "github-delivery-result"
    ) {
      const pending = this.#pendingDeliveries.get(message.requestId);
      if (!pending || pending.socketId !== socket.id || `${pending.kind}-delivery-result` !== message.type) {
        this.#fail(socket, "permission_denied", "The delivery does not belong to this peer.");
        return null;
      }
      this.#settleDelivery(message.requestId, message);
      return null;
    }
    if (message.type === "watch-delivery-result") {
      const pending = this.#pendingWatchRequests.get(message.requestId);
      if (!pending || pending.socketId !== socket.id) {
        this.#fail(socket, "permission_denied", "The delivery does not belong to this peer.");
        return null;
      }
      this.#settleWatch(message.requestId, message);
      return null;
    }
    if (message.type === "mcp-delivery-result") {
      this.#receiveMcpResult(socket.id, message);
      return null;
    }
    if (message.type === "ingress-routes") {
      if (peer.peer !== "ingress") {
        this.#fail(socket, "permission_denied", "Only an ingress socket can add routes.");
        return null;
      }
      return this.#addIngressRoutes(peer, message);
    }
    if (message.type === "telegram-call") {
      if (peer.peer !== "ingress") {
        this.#fail(socket, "permission_denied", "Only an ingress socket can call the Bot API.");
        return null;
      }
      return this.#startTelegramCall(peer, message);
    }
    const connection = this.#connections.get(message.connectionId);
    if (message.type === "team-relay-request") {
      const ownsConnection = connection
        ? connection.client.id === socket.id
        : peer.releasedConnectionId === message.connectionId;
      if (peer.peer !== "client" || !ownsConnection) {
        this.#fail(socket, "permission_denied", "The connection does not belong to this peer.");
        return null;
      }
      if (connection?.relayRequested) return null;
      if (!connection || !this.#grantTeamRelay(peer, connection)) {
        this.#send(socket, { type: "team-relay-unavailable", version: 1, connectionId: message.connectionId });
      }
      return null;
    }
    if (!connection || (connection.client.id !== socket.id && connection.host.id !== socket.id)) {
      this.#fail(socket, "permission_denied", "The connection does not belong to this peer.");
      return null;
    }
    const target = connection.client.id === socket.id ? connection.host : connection.client;
    this.#send(target, message);
    this.#metrics.relayedMessages += 1;
    return null;
  }

  #sendTurnRefreshReady(
    socket: SignalSocket,
    peer: AuthenticatedPeer,
    connectionId: string | null,
    refresh: NonNullable<AuthenticatedPeer["refresh"]>,
  ): void {
    this.#send(socket, {
      type: "ready",
      version: 1,
      connectionId,
      resumeToken: refresh.resumeToken,
      iceServers: refresh.iceServers,
      ...this.#capabilities(peer),
    });
  }

  readonly #refreshTurn = Effect.fn("Signal.refreshTurn")(
    (socket: SignalSocket, peer: AuthenticatedPeer, connectionId: string | null, now: number) =>
      Effect.gen({ self: this }, function* () {
        const tokens = yield* SignalTokens;
        const resumeToken = yield* tokens.issueResumeToken(peer.claims);
        const refresh = { resumeToken, iceServers: this.#tokens.iceServers(peer.claims), issuedAt: now };
        peer.refresh = refresh;
        this.#sendTurnRefreshReady(socket, peer, connectionId, refresh);
      }),
  );

  readonly disconnect = Effect.fn("Signal.disconnect")((socket: SignalSocket) =>
    Effect.suspend(() => this.disconnectSyncOrEffect(socket) ?? Effect.void),
  );

  disconnectSyncOrEffect(
    socket: SignalSocket,
    closeCode?: number,
  ): Effect.Effect<void, RemoteTokenError, SignalTokens> | null {
    this.heard(socket.id);
    this.#removeSocket(socket.id);
    this.#hostSocketSince.delete(socket.id);
    const peer = this.#peers.get(socket.id);
    this.#clearPeerExpiration(socket.id);
    this.#clearHelloTimer(socket.id);
    this.#clearIngressResumeTimer(socket.id);
    if (!peer) return null;
    this.#removePeer(socket.id);
    if (peer.peer === "host") {
      const hostSockets = this.#hosts.get(peer.claims.hostId);
      hostSockets?.delete(socket.id);
      if (hostSockets?.size === 0) {
        this.#hosts.delete(peer.claims.hostId);
        this.#sendClientsGoAway(peer.claims.hostId);
      }
    }
    let calls: Set<Fiber.Fiber<void>> | undefined;
    let heirs: Set<AuthenticatedPeer> | null = null;
    if (peer.peer === "ingress") {
      const passRoutes = (
        owners: Map<string, string>,
        routes: Map<string, number> | undefined,
        heirOf: (route: string) => AuthenticatedPeer | null,
      ) => {
        if (!routes) return;
        for (const route of routes.keys()) {
          if (owners.get(route) !== socket.id) continue;
          const heir = heirOf(route);
          if (heir) {
            owners.set(route, heir.socket.id);
            heirs ??= new Set();
            heirs.add(heir);
          } else owners.delete(route);
        }
      };
      const { hostId } = peer.claims;
      passRoutes(this.#slackTeams, peer.slackTeams, (route) =>
        this.#chatRouteHeir(hostId, this.#slackRouteFloor.get(route), (copy) => copy.slackTeams?.get(route)),
      );
      passRoutes(this.#telegramChats, peer.telegramChats, (route) =>
        this.#chatRouteHeir(hostId, this.#telegramRouteFloor.get(route), (copy) => copy.telegramChats?.get(route)),
      );
      passRoutes(this.#discordGuilds, peer.discordGuilds, (guildId) =>
        this.#chatRouteHeir(hostId, this.#discordRouteFloor.get(guildId), (copy) => copy.discordGuilds?.get(guildId)),
      );
      passRoutes(this.#webhookRoutes, peer.webhookRoutes, (route) => this.#webhookRouteHeir(peer, route));
      if (peer.mcpRelay) this.#expectMcpRoutes(peer, closeCode);
      calls = this.#telegramCalls.get(socket.id);
      this.#telegramCalls.delete(socket.id);
      const pendingDeliveries = this.#pendingDeliveriesBySocket.get(socket.id);
      if (pendingDeliveries) {
        for (const requestId of [...pendingDeliveries]) this.#settleDelivery(requestId, null);
      }
      const pendingWatches = this.#pendingWatchBySocket.get(socket.id);
      if (pendingWatches) {
        for (const requestId of [...pendingWatches]) this.#settleWatch(requestId, "closed");
      }
      const pendingMcp = this.#pendingMcpBySocket.get(socket.id);
      if (pendingMcp) {
        for (const requestId of [...pendingMcp]) this.#settleMcp(requestId, MCP_RESULT_UNKNOWN);
      }
      if (this.#watchRelays.get(peer.claims.hostId) === socket.id) {
        this.#watchRelays.delete(peer.claims.hostId);
        for (const other of this.#hostPeers(peer.claims.hostId)) {
          if (other.peer === "ingress" && other.watchRelay) this.#watchRelays.set(peer.claims.hostId, other.socket.id);
        }
      }
      if (peer.githubRepositories) {
        for (const route of peer.githubRepositories) {
          const hosts = this.#githubRepositories.get(route);
          if (hosts?.get(peer.claims.hostId) !== socket.id) continue;
          const heir = this.#githubRepositoryHeir(peer.claims.hostId, route);
          if (heir) {
            hosts.set(peer.claims.hostId, heir.socket.id);
            heirs ??= new Set();
            heirs.add(heir);
            continue;
          }
          hosts.delete(peer.claims.hostId);
          if (hosts.size === 0) this.#githubRepositories.delete(route);
        }
      }
      if (peer.discordSession) this.#discordSessions.delete(peer.discordSession);
    }
    for (const connection of this.#socketConnections(socket.id)) {
      if (connection.client.id === socket.id) {
        this.#scheduleConnectionDrop(connection);
        continue;
      }
      this.#clearConnectionDrop(connection.id);
      this.#removeConnection(connection.id);
      const clientPeer = this.#peers.get(connection.client.id);
      if (clientPeer) {
        clientPeer.connectionId = null;
        clientPeer.releasedConnectionId = connection.id;
      }
    }
    const replacement = peer.peer === "host" ? this.#currentHost(peer.claims.hostId) : null;
    if ((!calls || calls.size === 0) && (!heirs || heirs.size === 0) && !replacement) return null;
    const activeCalls = calls;
    const activeHeirs = heirs;
    return Effect.gen({ self: this }, function* () {
      if (activeCalls && activeCalls.size > 0) yield* Fiber.interruptAll([...activeCalls]);
      if (activeHeirs) {
        for (const heir of activeHeirs) yield* this.#sendIngressResume(heir);
      }
      if (replacement) yield* this.#restoreWaitingClients(replacement);
    });
  }

  heard(socketId: string): void {
    if (this.#hostProbes.size === 0) return;
    this.#hostProbes.delete(socketId);
  }

  #probeHost(host: SignalSocket, connectionId: string): void {
    const running = this.#hostProbes.get(host.id);
    if (running) {
      running.connectionIds.add(connectionId);
      return;
    }
    const connectionIds = new Set([connectionId]);
    this.#hostProbes.set(host.id, { host, deadline: Date.now() + HOST_PROBE_DEADLINE_MILLISECONDS, connectionIds });
    this.#ensureSweepTimer();
    host.ping();
  }

  #ensureSweepTimer(): void {
    if (this.#sweepTimer) return;
    this.#lastSweepSecond = Math.floor(Date.now() / 1_000);
    this.#sweepTimer = setInterval(() => this.#sweepDeadlines(), 1_000);
    this.#sweepTimer.unref?.();
  }

  #sweepDeadlines(): void {
    const now = Date.now();
    if (this.#helloDeadlines.size > 0) {
      for (const [socketId, deadline] of this.#helloDeadlines) {
        if (now < deadline) continue;
        this.#helloDeadlines.delete(socketId);
        const socket = this.#sockets.get(socketId);
        if (socket && !this.#peers.has(socketId)) {
          this.#fail(socket, "authentication_required", "Authenticate before sending signal messages.", 1008);
        }
      }
    }
    if (this.#hostProbes.size > 0) {
      for (const [socketId, probe] of this.#hostProbes) {
        if (now < probe.deadline) continue;
        this.#closeSilentHost(probe.host, probe.connectionIds);
        this.#hostProbes.delete(socketId);
      }
    }
    const nowSecond = Math.floor(now / 1_000);
    if (this.#peerExpirationWheel.size > 0) {
      const expireBucket = (bucket: Set<string>) => {
        for (const socketId of bucket) {
          this.#peerExpirationBucket.delete(socketId);
          const peer = this.#peers.get(socketId);
          if (!peer) continue;
          if (peer.claims.sessionExpiresAt * 1_000 > now) {
            this.#schedulePeerExpiration(peer);
            continue;
          }
          this.#fail(peer.socket, "authentication_required", "The remote session expired.", 1008);
        }
      };
      if (nowSecond - this.#lastSweepSecond <= 3_600) {
        for (let second = this.#lastSweepSecond; second <= nowSecond; second += 1) {
          const bucket = this.#peerExpirationWheel.get(second);
          if (!bucket) continue;
          this.#peerExpirationWheel.delete(second);
          expireBucket(bucket);
        }
      } else {
        for (const [second, bucket] of this.#peerExpirationWheel) {
          if (second > nowSecond) continue;
          this.#peerExpirationWheel.delete(second);
          expireBucket(bucket);
        }
      }
    }
    this.#lastSweepSecond = nowSecond + 1;
    if (
      this.#helloDeadlines.size === 0 &&
      this.#hostProbes.size === 0 &&
      this.#peerExpirationWheel.size === 0 &&
      this.#sweepTimer
    ) {
      clearInterval(this.#sweepTimer);
      this.#sweepTimer = null;
    }
  }

  #closeSilentHost(host: SignalSocket, connectionIds: ReadonlySet<string>): void {
    this.#hostProbes.delete(host.id);
    const clients = [...connectionIds].flatMap((connectionId) => {
      const connection = this.#connections.get(connectionId);
      const client = connection && this.#peers.get(connection.client.id);
      return client && !client.resumed && !client.waitsForHost ? [client] : [];
    });
    host.close(1013, "The host does not answer.");
    for (const client of clients) this.#fail(client.socket, "host_unavailable", "The host is offline.", 1013);
  }

  profileChanged(userId: string): void {
    this.#notifyAccount(userId, "account-profile-changed");
  }

  serversChanged(userId: string): void {
    this.#notifyAccount(userId, "account-servers-changed");
  }

  #notifyAccount(userId: string, type: "account-profile-changed" | "account-servers-changed"): void {
    for (const peer of this.#userPeers(userId)) this.#send(peer.socket, { type, version: 1 });
  }

  revoke(hostId: string, authEpoch: number): void {
    if (this.#revokeEpoch(hostId, authEpoch)) this.#tokens.revokeHost?.(hostId, authEpoch);
  }

  #revokeEpoch(hostId: string, authEpoch: number): boolean {
    const current = this.#revokedEpochs.get(hostId) ?? 0;
    if (authEpoch <= current) return false;
    this.#revokedEpochs.set(hostId, authEpoch);
    for (const connection of this.#hostConnections(hostId)) {
      const host = this.#peers.get(connection.host.id);
      if (host && host.claims.authEpoch < authEpoch) this.#dropConnection(connection.id, connection.client.id);
    }
    for (const peer of this.#hostPeers(hostId)) {
      if (peer.claims.authEpoch >= authEpoch) continue;
      if (peer.connectionId) this.#dropConnection(peer.connectionId, peer.socket.id);
      this.#fail(peer.socket, "session_revoked", "Remote access was revoked.", 1008);
    }
    return true;
  }

  revokeSlackRoute(appId: string, teamId: string, through: number): void {
    const route = slackRouteKey(appId, teamId);
    const floor = this.#slackRouteFloor.get(route) ?? 0;
    if (floor > through) return;
    this.#slackRouteFloor.set(route, through + 1);
    this.#slackTeams.delete(route);
  }

  revokeTelegramRoute(botId: string, chatId: string, through: number): void {
    const route = telegramRouteKey(botId, chatId);
    const floor = this.#telegramRouteFloor.get(route) ?? 0;
    if (floor > through) return;
    this.#telegramRouteFloor.set(route, through + 1);
    this.#telegramChats.delete(route);
  }

  setDiscordMembership(membership: DiscordMembership | null): void {
    this.#discordMembership = membership;
  }

  revokeDiscordRoute(guildId: string, through: number): void {
    const floor = this.#discordRouteFloor.get(guildId) ?? 0;
    if (floor > through) return;
    this.#discordRouteFloor.set(guildId, through + 1);
    this.#discordGuilds.delete(guildId);
  }

  revokeWebhookRoute(routeId: string, through: number): void {
    const floor = this.#webhookRouteFloor.get(routeId) ?? 0;
    if (floor > through) return;
    this.#webhookRouteFloor.set(routeId, through + 1);
    this.#webhookRoutes.delete(routeId);
    this.#endMcpRouteWait(routeId);
    this.#queue.forget(queueRouteKey("webhook", routeId));
  }

  wakeWebhookRoute(routeId: string, address: string): void {
    if (!this.#queue.enabled) return;
    this.#fork(
      this.#queue.wakeOnly({ platform: "webhook", routeId }, queueRouteKey("webhook", routeId), () => {
        const now = Date.now();
        return (
          this.#acceptRateKey(`webhook-wake:${address}`, now, WEBHOOK_WAKE_RATE_FACTOR) &&
          this.#acceptRateKey("webhook-wake", now, WEBHOOK_WAKE_TOTAL_RATE_FACTOR)
        );
      }),
    );
  }

  retryIngressHomeSoon(route: IngressRoute): void {
    this.#queue.retryLocateSoon(queueRouteKey(route.platform, ingressRouteKey(route)));
  }

  readonly locateIngressHome = Effect.fn("Signal.locateIngressHome")(function* (
    this: SignalService,
    route: IngressRoute,
    address: string,
  ): Effect.fn.Return<IngressHome | null> {
    const wake = yield* this.#queue.locate(route, queueRouteKey(route.platform, ingressRouteKey(route)), () => {
      const now = Date.now();
      return (
        this.#acceptRateKey(`ingress-lookup:${address}`, now, INGRESS_LOOKUP_RATE_FACTOR) &&
        this.#acceptRateKey("ingress-lookup", now, INGRESS_LOOKUP_TOTAL_RATE_FACTOR)
      );
    });
    return wake?.home ?? null;
  });

  #keepDiscord(guildId: string, delivery: DiscordDelivery, frame: QueuedSignalMessage): Effect.Effect<void> {
    return Effect.suspend(() => {
      this.#metrics.discordDeliveriesUnavailable += 1;
      return delivery.kind === "removed"
        ? Effect.void
        : this.#keep({ platform: "discord", guildId }, guildId, true, frame).pipe(Effect.asVoid);
    });
  }

  deliverDiscord(guildId: string, delivery: DiscordDelivery, forwarded = false): boolean {
    const socketId = this.#discordGuilds.get(guildId);
    const ingress = socketId ? this.#peers.get(socketId) : undefined;
    const frame = { type: "discord-delivery", version: 1, guildId, delivery } as const;
    const message = encodeSignalServerMessage(frame);
    if (Buffer.byteLength(message, "utf8") > SIGNAL_MESSAGE_BYTES_LIMIT) {
      this.#metrics.discordDeliveriesUnavailable += 1;
      return false;
    }
    if (!ingress) {
      const sibling = this.#sibling;
      if (sibling && !forwarded) {
        this.#fork(
          sibling
            .deliverDiscord(guildId, delivery)
            .pipe(
              Effect.flatMap((delivered) => (delivered ? Effect.void : this.#keepDiscord(guildId, delivery, frame))),
            ),
        );
        return false;
      }
      if (forwarded) return false;
      this.#fork(this.#keepDiscord(guildId, delivery, frame));
      return false;
    }
    ingress.socket.send(message);
    this.#metrics.discordDeliveries += 1;
    return true;
  }

  discordCaller(token: string, guildId: string | null): DiscordCaller {
    const socketId = this.#discordSessions.get(discordSessionKey(token));
    const peer = socketId ? this.#peers.get(socketId) : undefined;
    if (!socketId || !peer) return { ok: false, code: "unauthorized" };
    if (guildId !== null && this.#discordGuilds.get(guildId) !== socketId) return { ok: false, code: "unknown_guild" };
    return { ok: true, hostId: peer.claims.hostId };
  }

  acceptDiscordCall(hostId: string, now = Date.now()): number | null {
    const key = `discord-host:${hostId}`;
    if (this.#acceptRateKey(key, now)) return null;
    const window = this.#rateWindows.get(key);
    return window ? Math.max(1, window.startedAt + RATE_WINDOW_MILLISECONDS - now) : RATE_WINDOW_MILLISECONDS;
  }

  acceptGoogleTokenRequest(claims: RemoteTicketClaims, now = Date.now()): "ok" | "unauthorized" | "rate_limited" {
    if (claims.role !== "host" || this.#isRevoked(claims)) return "unauthorized";
    return this.#acceptRateKey(`google-host:${claims.hostId}`, now, GOOGLE_TOKEN_RATE_FACTOR) ? "ok" : "rate_limited";
  }

  googleMcpQuota(
    claims: RemoteTicketClaims,
    usage: GoogleMcpUsageReport | undefined,
    now = Date.now(),
  ): GoogleMcpQuota {
    const dailyUnits = claims.googleMcpDailyUnits ?? GOOGLE_MCP_FREE_DAILY_UNITS;
    const day = googleMcpDay(new Date(now));
    if (day !== this.#googleMcpDay) {
      this.#googleMcpUnits.clear();
      this.#googleMcpDay = day;
    }
    if (!usage || usage.day !== day) return { dailyUnits, unitsToday: null, overLimit: false };
    const key = `${claims.hostId}:${usage.account}`;
    const known = this.#googleMcpUnits.get(key);
    const unitsToday = Math.max(known ?? 0, usage.units);
    if (known !== undefined || this.#googleMcpUnits.size < MAXIMUM_GOOGLE_MCP_ACCOUNTS)
      this.#googleMcpUnits.set(key, unitsToday);
    const grewOverLimit =
      googleAppsTierChanged(day.slice(0, 7)) && known !== undefined && known >= dailyUnits && usage.units > known;
    return { dailyUnits, unitsToday, overLimit: grewOverLimit };
  }

  acceptWebhookRequest(key: string): boolean {
    return this.#acceptRateKey(`webhook:${key}`, Date.now());
  }

  acceptMcpRequest(key: string): boolean {
    return this.#acceptRateKey(`mcp:${key}`, Date.now());
  }

  recordWebhookAnswer(status: WebhookAnswerStatus): void {
    this.#metrics.webhookAnswers[status] += 1;
  }

  #recordWebhookWait(waitMilliseconds: number): void {
    this.#metrics.webhookWaits += 1;
    this.#metrics.webhookWaitMilliseconds += Math.max(0, Math.round(waitMilliseconds));
    if (waitMilliseconds >= SLOW_WEBHOOK_WAIT_MILLISECONDS) this.#metrics.webhookSlowWaits += 1;
  }

  recordDiscordCall(succeeded: boolean): void {
    this.#metrics.discordApiCalls += 1;
    if (!succeeded) this.#metrics.discordApiFailures += 1;
  }

  revokeSession(sessionId: string, hostId: string): void {
    const expiresAt = Math.floor(Date.now() / 1_000) + ENDED_SESSION_MEMORY_SECONDS;
    if (this.#revokedSessions.has(sessionId)) this.#revokedSessions.delete(sessionId);
    if (expiresAt < this.#lastRevokedSessionExp) this.#revokedSessionsOrdered = false;
    else this.#lastRevokedSessionExp = expiresAt;
    this.#revokedSessions.set(sessionId, expiresAt);
    this.#rememberEndedHostSession(hostId, sessionId, expiresAt);
    this.#tokens.revokeSession?.(sessionId);
    for (const connection of this.#indexedConnections(this.#connectionsBySession, hostSessionKey(hostId, sessionId)))
      this.#dropConnection(connection.id, connection.client.id);
    for (const peer of this.#hostPeers(hostId)) {
      if (peer.peer === "client" && peer.claims.sessionId === sessionId) {
        if (peer.connectionId) this.#dropConnection(peer.connectionId, peer.socket.id);
        this.#fail(peer.socket, "session_revoked", "The remote session ended.", 1008);
      }
    }
    for (const socketId of this.#hosts.get(hostId) ?? []) {
      const host = this.#peers.get(socketId);
      if (host) this.#send(host.socket, { type: "sessions-ended", version: 1, sessionIds: [sessionId] });
    }
  }

  revokeMembership(hostId: string, membershipId: string, revokedAt: number): void {
    const key = membershipKey(hostId, membershipId);
    this.#revokedMemberships.set(key, Math.max(this.#revokedMemberships.get(key) ?? 0, revokedAt));
    for (const peer of this.#hostPeers(hostId)) {
      if (peer.peer !== "client" || peer.claims.membershipId !== membershipId || peer.claims.iat > revokedAt) continue;
      if (peer.connectionId) this.#dropConnection(peer.connectionId, peer.socket.id);
      this.#fail(peer.socket, "session_revoked", "Remote access was revoked.", 1008);
    }
  }

  #rememberEndedHostSession(hostId: string, sessionId: string, expiresAt: number): void {
    const sessions = this.#endedHostSessions.get(hostId) ?? new Map<string, number>();
    sessions.delete(sessionId);
    sessions.set(sessionId, expiresAt);
    for (const oldest of sessions.keys()) {
      if (sessions.size <= SIGNAL_SESSIONS_ENDED_LIMIT) break;
      sessions.delete(oldest);
    }
    this.#endedHostSessions.set(hostId, sessions);
  }

  #sendEndedHostSessions(host: AuthenticatedPeer): void {
    const nowSeconds = Math.floor(Date.now() / 1_000);
    this.#pruneReplayCacheEachSecond(nowSeconds);
    const sessionIds: string[] = [];
    for (const [sessionId, expiresAt] of this.#endedHostSessions.get(host.claims.hostId) ?? [])
      if (expiresAt > nowSeconds) sessionIds.push(sessionId);
    if (sessionIds.length === 0) return;
    this.#send(host.socket, { type: "sessions-ended", version: 1, sessionIds });
  }

  readonly deliverSlack = Effect.fn("Signal.deliverSlack")((appId: string, teamId: string, delivery: SlackDelivery) => {
    const route = slackRouteKey(appId, teamId);
    const socketId = this.#slackTeams.get(route);
    const frame = (requestId: string, bodyBase64: string) =>
      ({
        type: "slack-delivery",
        version: 1,
        requestId,
        teamId,
        kind: delivery.kind,
        retryNum: delivery.retryNum,
        retryReason: delivery.retryReason,
        bodyBase64,
      }) as const;
    const ingress = socketId ? this.#peers.get(socketId) : undefined;
    const large = delivery.body.byteLength > SLACK_LEGACY_DELIVERY_BODY_BYTES_LIMIT;
    if (large && ingress && !ingress.largeSlackBodies)
      return Effect.succeed<SlackDeliveryResponse>(delivery.chatter ? { status: 200 } : TOO_LARGE);
    if (!ingress) {
      this.#undelivered("slack");
      if (large) {
        if (delivery.wakes && this.#queue.enabled)
          this.#fork(
            this.#queue.wakeOnly({ platform: "slack", appId, teamId }, queueRouteKey("slack", route), () => true),
          );
        return Effect.succeed<SlackDeliveryResponse>(delivery.chatter ? { status: 200 } : UNAVAILABLE);
      }
      return this.#keep(
        { platform: "slack", appId, teamId },
        route,
        delivery.wakes,
        frame(randomIdentifier(), Buffer.from(delivery.body).toString("base64")),
      ).pipe(
        Effect.map(
          (outcome): SlackDeliveryResponse =>
            (outcome === "unavailable" || outcome === "unlinked") && !delivery.chatter ? UNAVAILABLE : { status: 200 },
        ),
      );
    }
    return this.#deliver("slack", socketId, delivery.body, frame).pipe(
      Effect.map(
        (result): SlackDeliveryResponse =>
          result?.type === "slack-delivery-result"
            ? {
                status: result.status,
                ...(result.contentType && result.body !== undefined
                  ? { contentType: result.contentType, body: result.body }
                  : {}),
              }
            : UNAVAILABLE,
      ),
    );
  });

  holdsWebhookRoute(routeId: string): boolean {
    const socketId = this.#webhookRoutes.get(routeId);
    return socketId !== undefined && this.#peers.has(socketId);
  }

  webhookRouteAccepts(routeId: string, format: WebhookSignatureFormat): boolean {
    const socketId = this.#webhookRoutes.get(routeId);
    const peer = socketId === undefined ? undefined : this.#peers.get(socketId);
    return peer?.webhookFormats?.has(format) === true;
  }

  readonly deliverWebhook = Effect.fn("Signal.deliverWebhook")((routeId: string, delivery: WebhookDelivery) => {
    const socketId = this.#webhookRoutes.get(routeId);
    const ingress = socketId === undefined ? undefined : this.#peers.get(socketId);
    if (delivery.format && ingress && !ingress.webhookFormats?.has(delivery.format))
      return Effect.succeed<WebhookDeliveryResponse>(REFUSED_FORMAT);
    if (ingress && !ingress.largeWebhookBodies && delivery.body.byteLength > WEBHOOK_LEGACY_DELIVERY_BODY_BYTES_LIMIT)
      return Effect.succeed<WebhookDeliveryResponse>(TOO_LARGE);
    return this.#deliver("webhook", socketId, delivery.body, (requestId, bodyBase64) => ({
      type: "webhook-delivery",
      version: 1,
      requestId,
      routeId,
      timestamp: delivery.timestamp,
      deliveryId: delivery.deliveryId,
      signature: delivery.signature,
      bodyBase64,
      ...(delivery.format ? { format: delivery.format } : {}),
      ...(delivery.bodyType ? { bodyType: delivery.bodyType } : {}),
    })).pipe(
      Effect.map((result): WebhookDeliveryResponse => {
        if (result?.type === "webhook-delivery-result") return { status: result.status };
        return result === SENT_WITHOUT_ANSWER ? RESULT_UNKNOWN : UNAVAILABLE;
      }),
    );
  });

  #holdWebhookRoute(route: WebhookRoute, socketId: string): void {
    this.#webhookRouteFloor.set(route.id, route.linkedAt);
    this.#webhookRoutes.set(route.id, socketId);
    this.#endMcpRouteWait(route.id);
  }

  #expectMcpRoutes(peer: AuthenticatedPeer, closeCode: number | undefined): void {
    if (!peer.webhookRoutes) return;
    const now = Date.now();
    for (const [routeId, deadline] of this.#mcpRouteReturnDeadlines)
      if (deadline <= now) this.#mcpRouteReturnDeadlines.delete(routeId);
    const wait =
      closeCode === CLEAN_CLOSE_CODE
        ? MCP_RECONNECT_WAIT_AFTER_CLEAN_CLOSE_MILLISECONDS
        : MCP_RECONNECT_WAIT_MILLISECONDS;
    for (const [routeId, linkedAt] of peer.webhookRoutes) {
      if (this.#webhookRoutes.has(routeId) || linkedAt < (this.#webhookRouteFloor.get(routeId) ?? 0)) continue;
      this.#mcpRouteReturnDeadlines.set(routeId, now + wait);
    }
  }

  #endMcpRouteWait(routeId: string): void {
    this.#mcpRouteReturnDeadlines.delete(routeId);
    for (const proceed of this.#mcpRouteWaiters.get(routeId) ?? []) proceed();
  }

  awaitMcpRoute(routeId: string): Effect.Effect<"proceed" | "too_many"> {
    return Effect.suspend(() => {
      const remaining = (this.#mcpRouteReturnDeadlines.get(routeId) ?? 0) - Date.now();
      if (remaining <= 0) return Effect.succeed("proceed");
      const waiters = this.#mcpRouteWaiters.get(routeId) ?? new Set<() => void>();
      if (
        waiters.size >= MCP_RELAY_PENDING_PER_HOST ||
        this.#waitingMcpRequests >= INGRESS_DELIVERY_LIMITS.maximumPending
      )
        return Effect.succeed("too_many");
      this.#mcpRouteWaiters.set(routeId, waiters);
      this.#waitingMcpRequests += 1;
      const returned = Deferred.makeUnsafe<void>();
      const proceed = () => Deferred.doneUnsafe(returned, Effect.void);
      waiters.add(proceed);
      return Deferred.await(returned).pipe(
        Effect.timeoutOption(remaining),
        Effect.as("proceed" as const),
        Effect.ensuring(
          Effect.sync(() => {
            this.#waitingMcpRequests -= 1;
            waiters.delete(proceed);
            if (waiters.size === 0) this.#mcpRouteWaiters.delete(routeId);
          }),
        ),
      );
    });
  }

  readonly relayMcp = Effect.fn("Signal.relayMcp")(function* (
    this: SignalService,
    routeId: string,
    token: string,
    body: Uint8Array,
    timeoutMilliseconds: number,
  ): Effect.fn.Return<McpRelayAnswer> {
    const socketId = this.#webhookRoutes.get(routeId);
    const ingress = socketId === undefined ? undefined : this.#peers.get(socketId);
    if (!ingress) return MCP_HOST_OFFLINE;
    if (!ingress.mcpRelay) return { status: 404, body: null };
    const hostId = ingress.claims.hostId;
    const bytes = Math.ceil(body.byteLength / 3) * 4;
    const hostPending = this.#pendingMcpByHost.get(hostId) ?? 0;
    if (
      hostPending >= MCP_RELAY_PENDING_PER_HOST ||
      this.#pendingMcpRequests.size >= INGRESS_DELIVERY_LIMITS.maximumPending ||
      !this.#hasRoom(ingress.socket, bytes)
    )
      return MCP_RATE_LIMITED;
    const requestId = randomIdentifier();
    return yield* Effect.callback<McpRelayAnswer>((resume) => {
      const timer = setTimeout(() => this.#settleMcp(requestId, MCP_RESULT_UNKNOWN), timeoutMilliseconds);
      timer.unref?.();
      this.#pendingMcpRequests.set(requestId, {
        socketId: ingress.socket.id,
        hostId,
        timer,
        chunks: [],
        bytes: 0,
        resolve: (answer) => resume(Effect.succeed(answer)),
      });
      this.#pendingMcpByHost.set(hostId, (this.#pendingMcpByHost.get(hostId) ?? 0) + 1);
      addToSetIndex(this.#pendingMcpBySocket, ingress.socket.id, requestId);
      this.#send(ingress.socket, {
        type: "mcp-delivery",
        version: 1,
        requestId,
        routeId,
        token,
        bodyBase64: Buffer.from(body).toString("base64"),
      });
    }).pipe(Effect.ensuring(Effect.sync(() => this.#takeMcpRequest(requestId))));
  });

  #receiveMcpResult(socketId: string, message: McpDeliveryResult): void {
    const pending = this.#pendingMcpRequests.get(message.requestId);
    if (pending?.socketId !== socketId) return;
    if (message.bodyBase64) {
      const chunk = Buffer.from(message.bodyBase64, "base64");
      pending.chunks.push(chunk);
      pending.bytes += chunk.byteLength;
      this.#mcpBufferedBytes += chunk.byteLength;
      if (pending.bytes > MCP_RELAY_RESPONSE_BYTES_LIMIT || this.#mcpBufferedBytes > MCP_BUFFERED_BYTES_LIMIT) {
        this.#settleMcp(message.requestId, MCP_TOO_LARGE);
        return;
      }
    }
    if (message.more === true) return;
    this.#settleMcp(message.requestId, {
      status: message.status,
      body: pending.bytes > 0 ? Buffer.concat(pending.chunks) : null,
    });
  }

  #settleMcp(requestId: string, answer: McpRelayAnswer): void {
    this.#takeMcpRequest(requestId)?.resolve(answer);
  }

  #takeMcpRequest(requestId: string): PendingMcpRequest | undefined {
    const pending = this.#pendingMcpRequests.get(requestId);
    if (!pending) return undefined;
    this.#pendingMcpRequests.delete(requestId);
    removeFromSetIndex(this.#pendingMcpBySocket, pending.socketId, requestId);
    const remaining = (this.#pendingMcpByHost.get(pending.hostId) ?? 1) - 1;
    if (remaining > 0) this.#pendingMcpByHost.set(pending.hostId, remaining);
    else this.#pendingMcpByHost.delete(pending.hostId);
    this.#mcpBufferedBytes -= pending.bytes;
    clearTimeout(pending.timer);
    return pending;
  }

  acceptGitHubRequest(key: `installation:${number}` | `address:${string}`): boolean {
    return this.#acceptRateKey(`github-${key}`, Date.now(), key.startsWith("installation:") ? INGRESS_RATE_FACTOR : 1);
  }

  readonly deliverGitHub = Effect.fn("Signal.deliverGitHub")(function* (
    this: SignalService,
    delivery: GitHubDelivery,
  ): Effect.fn.Return<GitHubDeliveryResponse> {
    const hosts = this.#githubRepositories.get(githubRepositoryKey(delivery.installationId, delivery.repositoryId));
    if (!hosts || hosts.size === 0) return { status: 204 };
    const results = yield* Effect.forEach(
      [...hosts.values()],
      (socketId) =>
        this.#deliver("github", socketId, delivery.body, (requestId, bodyBase64) => ({
          type: "github-delivery",
          version: 1,
          requestId,
          event: delivery.event,
          deliveryId: delivery.deliveryId,
          bodyBase64,
        })),
      { concurrency: "unbounded" },
    );
    const statuses = results.map((result) => (result?.type === "github-delivery-result" ? result.status : null));
    if (statuses.includes(202)) return { status: 202 };
    return statuses.every((status) => status === 404) ? { status: 204 } : UNAVAILABLE;
  });

  acceptWatchRequest(address: string): boolean {
    return this.#acceptRateLimit(`watch-address:${address}`, Date.now(), WATCH_ADDRESS_REQUESTS_PER_MINUTE);
  }

  readonly relayWatch = Effect.fn("Signal.relayWatch")(function* (
    this: SignalService,
    ticket: string,
    request: WatchRelayHttpRequest,
  ): Effect.fn.Return<WatchRelayAnswer, never, SignalTokens> {
    const tokens = yield* SignalTokens;
    if (!tokens.verifyWatchTicket) return WATCH_UNAUTHORIZED;
    const verified = yield* tokens.verifyWatchTicket(ticket).pipe(Effect.result);
    if (Result.isFailure(verified)) return WATCH_UNAUTHORIZED;
    const claims = verified.success;
    if (!claims.signal && !this.#isEntry()) return WATCH_HOST_OFFLINE;
    if (
      this.#isRevoked({
        hostId: claims.hostId,
        sessionId: claims.watchSessionId,
        membershipId: claims.membershipId,
        iat: claims.iat,
        role: claims.role,
        authEpoch: claims.authEpoch,
      })
    )
      return WATCH_UNAUTHORIZED;
    if (!watchClockAccepts(request.ts, Date.now())) return WATCH_UNAUTHORIZED;
    const proven = yield* Effect.tryPromise({
      try: async () =>
        verifyWatchProof(
          claims.clientPublicKey,
          watchProofMessage(claims.hostId, claims.jti, await watchSealedDigest(request.sealed), request.ts),
          request.proof,
        ),
      catch: () => new WatchProofError(),
    }).pipe(Effect.catch(() => Effect.succeed(false)));
    if (!proven) return WATCH_UNAUTHORIZED;
    if (!this.#acceptRateLimit(`watch-session:${claims.watchSessionId}`, Date.now(), WATCH_SESSION_REQUESTS_PER_MINUTE))
      return WATCH_RATE_LIMITED;
    const socketId = this.#watchRelays.get(claims.hostId);
    const ingress = socketId ? this.#peers.get(socketId) : undefined;
    if (!ingress) return yield* this.#wakeHost(claims.hostId);
    const hostPending = this.#pendingWatchByHost.get(claims.hostId) ?? 0;
    if (
      hostPending >= WATCH_RELAY_PENDING_PER_HOST ||
      this.#pendingWatchRequests.size >= INGRESS_DELIVERY_LIMITS.maximumPending
    )
      return WATCH_RATE_LIMITED;
    const requestId = randomIdentifier();
    const outcome = yield* Effect.callback<WatchDeliveryOutcome>((resume) => {
      const timer = setTimeout(() => this.#settleWatch(requestId, "timeout"), WATCH_RELAY_HOST_TIMEOUT_MS);
      timer.unref?.();
      this.#pendingWatchRequests.set(requestId, {
        socketId: ingress.socket.id,
        hostId: claims.hostId,
        timer,
        resolve: (result) => resume(Effect.succeed(result)),
      });
      this.#pendingWatchByHost.set(claims.hostId, (this.#pendingWatchByHost.get(claims.hostId) ?? 0) + 1);
      addToSetIndex(this.#pendingWatchBySocket, ingress.socket.id, requestId);
      this.#send(ingress.socket, {
        type: "watch-delivery",
        version: 1,
        requestId,
        ticket,
        ts: request.ts,
        proof: request.proof,
        sealed: request.sealed,
      });
    }).pipe(Effect.ensuring(Effect.sync(() => this.#takeWatchRequest(requestId))));
    if (outcome === "timeout") return WATCH_TIMEOUT;
    if (outcome === "closed") return WATCH_HOST_OFFLINE;
    if (outcome.status !== 200) return { status: outcome.status, error: WATCH_HOST_ERRORS[outcome.status] };
    return outcome.sealed ? { status: 200, sealed: outcome.sealed } : WATCH_HOST_OFFLINE;
  });

  readonly #wakeHost = Effect.fn("Signal.wakeHost")(function* (this: SignalService, hostId: string) {
    const waker = this.#hostWaker;
    if (!waker) return WATCH_HOST_OFFLINE;
    const now = Date.now();
    const known = this.#hostWakes.get(hostId);
    if (known && now - known.at < WATCH_HOST_WAKE_CHECK_MILLISECONDS) return yield* Deferred.await(known.outcome);
    for (const [key, entry] of this.#hostWakes) {
      if (now - entry.at < WATCH_HOST_WAKE_CHECK_MILLISECONDS && this.#hostWakes.size < MAXIMUM_WATCH_HOST_WAKES) break;
      this.#hostWakes.delete(key);
    }
    const outcome = Deferred.makeUnsafe<WatchRelayAnswer>();
    this.#hostWakes.delete(hostId);
    this.#hostWakes.set(hostId, { at: now, outcome });
    this.#fork(
      waker(hostId).pipe(
        Effect.map((wake) =>
          wake?.hostId === hostId && wake.state === "starting" ? WATCH_WAKING : WATCH_HOST_OFFLINE,
        ),
        Effect.catchCause(() => Effect.succeed(WATCH_HOST_OFFLINE)),
        Effect.flatMap((answer) => Deferred.succeed(outcome, answer)),
      ),
    );
    return yield* Deferred.await(outcome);
  });

  #settleWatch(requestId: string, outcome: WatchDeliveryOutcome): void {
    this.#takeWatchRequest(requestId)?.resolve(outcome);
  }

  #takeWatchRequest(requestId: string): PendingWatchRequest | undefined {
    const pending = this.#pendingWatchRequests.get(requestId);
    if (!pending) return undefined;
    this.#pendingWatchRequests.delete(requestId);
    removeFromSetIndex(this.#pendingWatchBySocket, pending.socketId, requestId);
    const remaining = (this.#pendingWatchByHost.get(pending.hostId) ?? 1) - 1;
    if (remaining > 0) this.#pendingWatchByHost.set(pending.hostId, remaining);
    else this.#pendingWatchByHost.delete(pending.hostId);
    clearTimeout(pending.timer);
    return pending;
  }

  readonly #deliver = Effect.fn("Signal.deliver")(
    (
      kind: IngressDeliveryKind,
      socketId: string | undefined,
      body: Uint8Array,
      frame: (requestId: string, bodyBase64: string) => SignalServerMessage,
    ) =>
      Effect.gen({ self: this }, function* () {
        const ingress = socketId ? this.#peers.get(socketId) : undefined;
        if (!ingress) return this.#undelivered(kind);
        const hostId = ingress.claims.hostId;
        const hostStats = this.#pendingDeliveriesByHost.get(hostId);
        const hostPending = hostStats?.count ?? 0;
        const hostBytes = hostStats?.bytes ?? 0;
        const bytes = Math.ceil(body.byteLength / 3) * 4;
        if (
          this.#pendingDeliveries.size >= INGRESS_DELIVERY_LIMITS.maximumPending ||
          hostPending >= INGRESS_DELIVERY_LIMITS.maximumPendingPerHost ||
          hostBytes + bytes > INGRESS_DELIVERY_LIMITS.maximumPendingBytesPerHost ||
          !this.#hasRoom(ingress.socket, bytes)
        ) {
          return this.#undelivered(kind);
        }
        const requestId = randomIdentifier();
        const sentAt = performance.now();
        return yield* Effect.callback<IngressDeliveryResult | typeof SENT_WITHOUT_ANSWER>((resume) => {
          const resolve = (result: IngressDeliveryResult | null) =>
            resume(Effect.succeed(result ?? SENT_WITHOUT_ANSWER));
          const timer = setTimeout(
            () => this.#settleDelivery(requestId, null),
            INGRESS_DELIVERY_LIMITS.timeoutMilliseconds,
          );
          timer.unref?.();
          this.#pendingDeliveries.set(requestId, { kind, socketId: ingress.socket.id, hostId, bytes, timer, resolve });
          addToSetIndex(this.#pendingDeliveriesBySocket, ingress.socket.id, requestId);
          const current = this.#pendingDeliveriesByHost.get(hostId);
          if (current) {
            current.count += 1;
            current.bytes += bytes;
          } else {
            this.#pendingDeliveriesByHost.set(hostId, { count: 1, bytes });
          }
          this.#metrics[`${kind}Deliveries`] += 1;
          this.#send(ingress.socket, frame(requestId, Buffer.from(body).toString("base64")));
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              this.#takeDelivery(requestId);
              if (kind === "webhook") this.#recordWebhookWait(performance.now() - sentAt);
            }),
          ),
        );
      }),
  );

  acceptSlackRequest(key: `team:${string}` | `address:${string}`): boolean {
    return this.#acceptRateKey(`slack-${key}`, Date.now(), key.startsWith("team:") ? SLACK_TEAM_RATE_FACTOR : 1);
  }

  acceptTelegramRequest(key: `chat:${string}` | `address:${string}`): boolean {
    return this.#acceptRateKey(`telegram-${key}`, Date.now());
  }

  deliverTelegram(
    botId: string,
    chatId: string,
    body: Uint8Array,
    callbackQueryId: string | null,
    linked = false,
    wakes = false,
    addresses = false,
  ): boolean {
    const route = telegramRouteKey(botId, chatId);
    const socketId = this.#telegramChats.get(route);
    const ingress = socketId ? this.#peers.get(socketId) : undefined;
    const frame: TelegramDeliveryMessage = {
      type: "telegram-delivery",
      version: 1,
      botId,
      chatId,
      bodyBase64: Buffer.from(body).toString("base64"),
      ...(linked ? { linked: true as const } : {}),
    };
    const link = linked ? this.#telegramLinks.get(route) : undefined;
    if (link && this.#queue.enabled) {
      this.#fork(this.#keepLink(link.hostId, botId, chatId, frame));
      return ingress !== undefined;
    }
    if (!ingress) {
      this.#metrics.telegramDeliveriesUnrouted += 1;
      const noticeDue = addresses && !linked && this.#unlinkedNoticeDue(route, Date.now());
      this.#fork(
        this.#keep(
          { platform: "telegram", botId, chatId },
          route,
          wakes && !linked,
          frame,
          callbackQueryId ? { botId, queryId: callbackQueryId } : null,
        ).pipe(
          Effect.flatMap((outcome) =>
            noticeDue && outcome === "unlinked" ? this.#sendUnlinkedNotice(botId, chatId, route) : Effect.void,
          ),
        ),
      );
      return false;
    }
    if (callbackQueryId) this.#rememberCallback(telegramRouteKey(botId, callbackQueryId), ingress.socket.id);
    this.#metrics.telegramDeliveries += 1;
    this.#send(ingress.socket, frame);
    return true;
  }

  #unlinkedNoticeDue(route: string, now: number): boolean {
    if (this.#telegramChats.has(route) || this.#telegramRouteFloor.has(route)) return false;
    const last = this.#telegramUnlinkedNoticeTimes.get(route);
    return last === undefined || now - last >= TELEGRAM_UNLINKED_NOTICE_INTERVAL_MILLISECONDS;
  }

  readonly #sendUnlinkedNotice = Effect.fn("Signal.sendUnlinkedNotice")(function* (
    this: SignalService,
    botId: string,
    chatId: string,
    route: string,
  ) {
    const now = Date.now();
    if (!this.#telegram || !this.#unlinkedNoticeDue(route, now)) return;
    for (const [key, sentAt] of this.#telegramUnlinkedNoticeTimes) {
      if (
        now - sentAt < TELEGRAM_UNLINKED_NOTICE_INTERVAL_MILLISECONDS &&
        this.#telegramUnlinkedNoticeTimes.size < MAXIMUM_TELEGRAM_UNLINKED_NOTICES
      )
        break;
      this.#telegramUnlinkedNoticeTimes.delete(key);
    }
    this.#telegramUnlinkedNoticeTimes.delete(route);
    this.#telegramUnlinkedNoticeTimes.set(route, now);
    yield* this.#telegram.bot.call(botId, "sendMessage", {
      chat_id: Number(chatId),
      text: sourceText("status.messaging.telegramNotLinked"),
    });
  });

  readonly #keepLink = Effect.fn("Signal.keepLink")(function* (
    this: SignalService,
    hostId: string,
    botId: string,
    chatId: string,
    frame: TelegramDeliveryMessage,
  ) {
    const route = telegramRouteKey(botId, chatId);
    const outcome = yield* this.#queue.keep(
      hostId,
      { platform: "telegram", botId, chatId },
      queueRouteKey("telegram", route),
      frame,
    );
    const socketId = this.#telegramChats.get(route);
    const peer = socketId ? this.#peers.get(socketId) : undefined;
    if (outcome === "queued") {
      this.#metrics.queuedDeliveries += 1;
      if (peer) this.#flushQueue(peer);
      return;
    }
    if (!peer) {
      this.#metrics.telegramDeliveriesUnrouted += 1;
      return;
    }
    this.#metrics.telegramDeliveries += 1;
    this.#send(peer.socket, frame);
  });

  readonly linkTelegramChat = Effect.fn("Signal.linkTelegramChat")((botId: string, chatId: string, code: string) =>
    Effect.gen({ self: this }, function* () {
      const tokens = yield* SignalTokens;
      if (!this.#telegram || !tokens.linkTelegramChat) return false;
      const link: TelegramLinkAnswer | "telegram_link_unavailable" = yield* tokens
        .linkTelegramChat(botId, chatId, code)
        .pipe(Effect.catch(() => Effect.succeed("telegram_link_unavailable" as const)));
      if (link === null) return false;
      if (typeof link === "string") return link;
      const route = telegramRouteKey(botId, chatId);
      if (link.linkedAt < (this.#telegramRouteFloor.get(route) ?? 0)) return false;
      this.#telegramRouteFloor.set(route, link.linkedAt);
      this.#queue.forget(queueRouteKey("telegram", route));
      const now = Date.now();
      for (const [key, entry] of this.#telegramLinks) {
        if (entry.expiresAt > now) break;
        this.#telegramLinks.delete(key);
      }
      this.#telegramLinks.delete(route);
      this.#telegramLinks.set(route, {
        hostId: link.hostId,
        botId,
        chatId,
        linkedAt: link.linkedAt,
        expiresAt: now + TELEGRAM_ROUTE_TTL_SECONDS * 1_000,
      });
      let ingress: AuthenticatedPeer | null = null;
      for (const peer of this.#hostPeers(link.hostId)) if (peer.peer === "ingress") ingress = peer;
      if (ingress) {
        this.#telegramChats.set(route, ingress.socket.id);
        ingress.telegramChats ??= new Map();
        ingress.telegramChats.set(route, link.linkedAt);
        ingress.ingressResume?.telegram?.set(route, { id: chatId, botId, linkedAt: link.linkedAt });
        yield* this.#sendIngressResume(ingress);
      } else this.#telegramChats.delete(route);
      return true;
    }),
  );

  refuseTelegramLink(botId: string, chatId: string, failure: TelegramLinkFailure): void {
    const route = `${telegramRouteKey(botId, chatId)}:${failure}`;
    const now = Date.now();
    const last = this.#telegramLinkRefusalTimes.get(route);
    if (!this.#telegram || (last !== undefined && now - last < TELEGRAM_LINK_REFUSAL_INTERVAL_MILLISECONDS)) return;
    for (const [key, sentAt] of this.#telegramLinkRefusalTimes) {
      if (
        now - sentAt < TELEGRAM_LINK_REFUSAL_INTERVAL_MILLISECONDS &&
        this.#telegramLinkRefusalTimes.size < MAXIMUM_TELEGRAM_LINK_REFUSALS
      )
        break;
      this.#telegramLinkRefusalTimes.delete(key);
    }
    this.#telegramLinkRefusalTimes.delete(route);
    this.#telegramLinkRefusalTimes.set(route, now);
    const key =
      chatId.startsWith("-") && failure !== "telegram_link_unavailable"
        ? "status.messaging.telegramLinkRefusedGroup"
        : TELEGRAM_LINK_FAILURE_TEXT[failure];
    this.#fork(this.#telegram.bot.call(botId, "sendMessage", { chat_id: Number(chatId), text: sourceText(key) }));
  }

  #rememberCallback(key: string, socketId: string, now = Date.now()): void {
    for (const [callback, entry] of this.#telegramCallbacks) {
      if (entry.expiresAt > now && this.#telegramCallbacks.size < MAXIMUM_TELEGRAM_CALLBACKS) break;
      this.#telegramCallbacks.delete(callback);
    }
    this.#telegramCallbacks.delete(key);
    this.#telegramCallbacks.set(key, { socketId, expiresAt: now + TELEGRAM_CALLBACK_TTL_MILLISECONDS });
  }

  #telegramCallAllowed(peer: AuthenticatedPeer, call: TelegramCall): boolean {
    if (!this.#telegram?.bot.hasBot(call.botId)) return false;
    if (call.method === "getMe") return true;
    if (call.method === "answerCallbackQuery") {
      const callback = this.#telegramCallbacks.get(telegramRouteKey(call.botId, call.params.callback_query_id));
      return Boolean(callback && callback.socketId === peer.socket.id && callback.expiresAt > Date.now());
    }
    return this.#telegramChats.get(telegramRouteKey(call.botId, String(call.params.chat_id))) === peer.socket.id;
  }

  readonly #startTelegramCall = Effect.fn("Signal.startTelegramCall")((peer: AuthenticatedPeer, call: TelegramCall) =>
    Effect.gen({ self: this }, function* () {
      const socket = peer.socket;
      const answer = (result: TelegramAnswer<TelegramCallResult>) => {
        if (this.#peers.get(socket.id) !== peer) return;
        this.#send(socket, {
          type: "telegram-call-result",
          version: 1,
          requestId: call.requestId,
          ...(result.ok ? { ok: true, result: result.result } : result),
        });
      };
      const telegram = this.#telegram;
      if (!telegram || !this.#telegramCallAllowed(peer, call)) {
        this.#metrics.telegramCallsRefused += 1;
        answer(TELEGRAM_FORBIDDEN);
        return;
      }
      const pending = this.#telegramCalls.get(socket.id) ?? new Set<Fiber.Fiber<void>>();
      if (pending.size >= MAXIMUM_PENDING_TELEGRAM_CALLS) {
        this.#metrics.telegramCallsRefused += 1;
        answer(telegramFailure(429, "Too Many Requests: too many pending calls", 1));
        return;
      }
      this.#telegramCalls.set(socket.id, pending);
      this.#metrics.telegramCalls += 1;
      const fiber = yield* runTelegramCall(telegram, call).pipe(
        Effect.flatMap((result) =>
          Effect.sync(() => {
            if (result.ok && call.method === "answerCallbackQuery")
              this.#telegramCallbacks.delete(telegramRouteKey(call.botId, call.params.callback_query_id));
            answer(result);
          }),
        ),
        Effect.forkDetach,
      );
      pending.add(fiber);
      fiber.addObserver(() => pending.delete(fiber));
    }),
  );

  goAway(waves: SignalGoAwayWaves): { hosts: number; waves: number; withoutCapability: number } {
    const withinMs = Math.min(Math.max(0, Math.floor(waves.withinMs)), SIGNAL_GO_AWAY_WITHIN_MS_LIMIT);
    const drain = this.#drain ?? {
      withinMs,
      hostIds: new Set<string>(),
      waitingSessions: new Set<string>(),
      timers: new Set(),
    };
    drain.withinMs = withinMs;
    this.#drain = drain;
    const hostIds: string[] = [];
    let withoutCapability = 0;
    for (const hostId of this.#hosts.keys()) {
      if (drain.hostIds.has(hostId)) continue;
      if (this.#currentHost(hostId)?.goAway) hostIds.push(hostId);
      else withoutCapability += 1;
    }
    const waveSize = Math.max(1, Math.floor(waves.waveSize));
    const waveCount = Math.ceil(hostIds.length / waveSize);
    for (let wave = 0; wave < waveCount; wave += 1) {
      const batch = hostIds.slice(wave * waveSize, (wave + 1) * waveSize);
      for (const hostId of batch) drain.hostIds.add(hostId);
      const send = () => {
        for (const hostId of batch) this.#sendHostGoAway(hostId);
      };
      if (wave === 0) {
        send();
        continue;
      }
      const timer = setTimeout(() => {
        drain.timers.delete(timer);
        send();
      }, wave * Math.max(0, waves.waveIntervalMs));
      timer.unref?.();
      drain.timers.add(timer);
    }
    return { hosts: hostIds.length, waves: waveCount, withoutCapability };
  }

  #sendHostGoAway(hostId: string): void {
    const drain = this.#drain;
    if (!drain) return;
    drain.hostIds.add(hostId);
    for (const socketId of this.#hosts.get(hostId) ?? []) {
      const host = this.#peers.get(socketId);
      if (host?.goAway) this.#send(host.socket, { type: "go-away", version: 1, withinMs: drain.withinMs });
    }
  }

  #sendClientsGoAway(hostId: string): void {
    const drain = this.#drain;
    if (!drain?.hostIds.has(hostId)) return;
    for (const peer of this.#hostPeers(hostId)) {
      if (peer.peer === "client" && peer.goAway)
        this.#send(peer.socket, { type: "go-away", version: 1, withinMs: clientGoAwayWindow(drain) });
    }
  }

  #grantTeamRelay(client: AuthenticatedPeer, connection: ActiveConnection): boolean {
    const host = this.#teamRelayHost(client, connection);
    if (!host) return false;
    connection.relayRequested = true;
    const grants = this.teamRelays.issue(connection.id, () => this.#teamRelayHost(client, connection) === host);
    if (!grants) return false;
    const grant = { type: "team-relay-grant", version: 1, connectionId: connection.id } as const;
    this.#send(connection.host, { ...grant, grant: grants.host });
    this.#send(connection.client, { ...grant, grant: grants.client });
    return true;
  }

  #teamRelayHost(client: AuthenticatedPeer, connection: ActiveConnection): AuthenticatedPeer | null {
    if (client.peer !== "client" || !client.teamRelay || client.connectionId !== connection.id) return null;
    if (this.#connections.get(connection.id) !== connection || this.#peers.get(connection.client.id) !== client)
      return null;
    const host = this.#peers.get(connection.host.id);
    if (!host?.teamRelay || host.peer !== "host") return null;
    const now = Math.floor(Date.now() / 1_000);
    if (host.claims.sessionExpiresAt <= now || client.claims.sessionExpiresAt <= now) return null;
    return this.#isRevoked(host.claims) || this.#isRevoked(client.claims) ? null : host;
  }

  #canOfferTeamRelay(peer: AuthenticatedPeer): boolean {
    const connection = peer.connectionId && this.#connections.get(peer.connectionId);
    return Boolean(connection && this.teamRelays.available && this.#teamRelayHost(peer, connection));
  }

  #capabilities(peer: AuthenticatedPeer): { capabilities?: string[] } {
    if (peer.peer !== "ingress") {
      const capabilities = peer.goAway ? [SIGNAL_GO_AWAY_CAPABILITY, SIGNAL_RESUME_FROM_CAPABILITY] : [];
      if (this.#canOfferTeamRelay(peer)) capabilities.push(SIGNAL_TEAM_RELAY_CAPABILITY);
      return capabilities.length ? { capabilities } : {};
    }
    const capabilities = [
      ...(this.#telegram ? [TELEGRAM_CAPABILITY] : []),
      ...(this.#queue.enabled ? [INGRESS_QUEUE_CAPABILITY] : []),
      WATCH_RELAY_CAPABILITY,
      MCP_RELAY_CAPABILITY,
      INGRESS_ROUTES_CAPABILITY,
      ...(this.#ingressResumeAvailable() ? [INGRESS_RESUME_CAPABILITY] : []),
    ];
    return { capabilities };
  }

  #settleDelivery(requestId: string, result: IngressDeliveryResult | null): void {
    const pending = this.#takeDelivery(requestId);
    if (!pending) return;
    if (!result) this.#undelivered(pending.kind);
    pending.resolve(result);
  }

  #takeDelivery(requestId: string): PendingDelivery | undefined {
    const pending = this.#pendingDeliveries.get(requestId);
    if (!pending) return undefined;
    this.#pendingDeliveries.delete(requestId);
    removeFromSetIndex(this.#pendingDeliveriesBySocket, pending.socketId, requestId);
    const current = this.#pendingDeliveriesByHost.get(pending.hostId);
    if (current) {
      current.count -= 1;
      current.bytes -= pending.bytes;
      if (current.count <= 0) this.#pendingDeliveriesByHost.delete(pending.hostId);
    }
    clearTimeout(pending.timer);
    return pending;
  }

  #undelivered(kind: IngressDeliveryKind): null {
    this.#metrics[`${kind}DeliveriesUnavailable`] += 1;
    return null;
  }

  readonly #keep = Effect.fn("Signal.keep")(function* (
    this: SignalService,
    route: IngressRoute,
    key: string,
    wakes: boolean,
    message: QueuedSignalMessage,
    telegramCallback: { botId: string; queryId: string } | null = null,
  ) {
    const outcome = yield* this.#queue.offline(
      route,
      queueRouteKey(route.platform, key),
      wakes,
      message,
      telegramCallback,
    );
    if (outcome === "queued") this.#metrics.queuedDeliveries += 1;
    const socketId =
      route.platform === "slack"
        ? this.#slackTeams.get(key)
        : route.platform === "discord"
          ? this.#discordGuilds.get(key)
          : this.#telegramChats.get(key);
    const peer = socketId ? this.#peers.get(socketId) : undefined;
    if (peer) this.#flushQueue(peer);
    return outcome;
  });

  #flushQueue(peer: AuthenticatedPeer): void {
    const socketId = peer.socket.id;
    const held = new Set<string>();
    if (peer.slackTeams)
      for (const key of peer.slackTeams.keys())
        if (this.#slackTeams.get(key) === socketId) held.add(queueRouteKey("slack", key));
    if (peer.telegramChats)
      for (const key of peer.telegramChats.keys())
        if (this.#telegramChats.get(key) === socketId) held.add(queueRouteKey("telegram", key));
    if (peer.discordGuilds)
      for (const key of peer.discordGuilds.keys())
        if (this.#discordGuilds.get(key) === socketId) held.add(queueRouteKey("discord", key));
    for (const frame of this.#queue.take(peer.claims.hostId, socketId, (route) => held.has(route))) {
      if (frame.telegramCallback)
        this.#rememberCallback(
          telegramRouteKey(frame.telegramCallback.botId, frame.telegramCallback.queryId),
          peer.socket.id,
        );
      this.#metrics.queuedDeliveriesFlushed += 1;
      this.#send(peer.socket, { type: "queued-delivery", version: 1, id: frame.id, sealed: frame.sealed });
    }
  }

  metrics(): SignalMetrics {
    this.#pruneReplayCacheEachSecond();
    return {
      ...this.#metrics,
      authenticationFailureReasons: { ...this.#metrics.authenticationFailureReasons },
      authenticationUnavailableReasons: { ...this.#metrics.authenticationUnavailableReasons },
      webhookAnswers: { ...this.#metrics.webhookAnswers },
      activeSockets: this.#sockets.size,
      activePeerConnections: this.#connections.size,
    };
  }

  #hasWaitingClients(hostId: string): boolean {
    const socketIds = this.#peersByHost.get(hostId);
    if (socketIds === undefined) return false;
    if (typeof socketIds === "string") {
      const peer = this.#peers.get(socketIds);
      return Boolean(peer && peer.peer === "client" && peer.connectionId === null);
    }
    for (const socketId of socketIds) {
      const peer = this.#peers.get(socketId);
      if (peer && peer.peer === "client" && peer.connectionId === null) return true;
    }
    return false;
  }

  #tryAuthenticateSync(
    socket: SignalSocket,
    message: Extract<SignalClientMessage, { type: "hello" }>,
  ): Effect.Effect<void, RemoteTokenError, SignalTokens> | null {
    if (!this.#sockets.has(socket.id)) return null;
    if (
      message.peer === "ingress" ||
      this.#sibling !== null ||
      message.resumeFrom !== undefined ||
      !this.#tokens.issueResumeTokenSync ||
      !this.#tokens.verifyTicketSync ||
      !this.#tokens.verifyTrustedResumeSync
    )
      return this.#authenticate(socket, message);
    if (this.#peers.has(socket.id)) {
      this.#fail(socket, "protocol_error", "This socket is already authenticated.", 1008);
      return null;
    }
    if (this.#draining) {
      socket.close(HANDOFF_CLOSE_CODE, HANDOFF_CLOSE_REASON);
      return null;
    }
    let claims: RemoteTicketClaims;
    let usedInitialTicket = true;
    if (isHs256Jwt(message.token)) {
      usedInitialTicket = false;
      const resumed = this.#tokens.verifyTrustedResumeSync(message.token);
      if (resumed === "async") return this.#authenticate(socket, message);
      claims = resumed;
    } else {
      const verified = this.#tokens.verifyTicketSync(message.token);
      if (verified === "async") return this.#authenticate(socket, message);
      if (!verified.ok) return this.#authenticate(socket, message);
      if (this.#issuedBeforeStart(verified.claims.iat)) return this.#authenticate(socket, message);
      claims = verified.claims;
    }
    if (!claims.signal && !this.#isEntry()) {
      socket.close(1013, NOT_ENTRY_REASON);
      return null;
    }
    if (
      (message.peer !== "client" && claims.role !== "host") ||
      (message.peer === "client" && claims.role === "host")
    ) {
      this.#metrics.authenticationFailures += 1;
      this.#metrics.authenticationFailureReasons.role += 1;
      this.#fail(socket, "authentication_required", "Remote ticket is invalid or expired.", 1008);
      return null;
    }
    if (this.#isRevoked(claims)) {
      this.#metrics.authenticationFailures += 1;
      this.#metrics.authenticationFailureReasons.revoked += 1;
      this.#fail(socket, "authentication_required", "Remote ticket is invalid or expired.", 1008);
      return null;
    }
    const nowMs = Date.now();
    const nowSeconds = Math.floor(nowMs / 1_000);
    this.#pruneReplayCacheEachSecond(nowSeconds);
    if (usedInitialTicket && this.#ticketUsed(claims.jti, nowSeconds)) {
      this.#metrics.authenticationFailures += 1;
      this.#metrics.authenticationFailureReasons.replayed += 1;
      this.#fail(socket, "authentication_required", "Remote ticket is invalid or expired.", 1008);
      return null;
    }
    if (claims.sessionExpiresAt <= nowSeconds) {
      this.#metrics.authenticationFailures += 1;
      this.#metrics.authenticationFailureReasons.expired += 1;
      this.#fail(socket, "authentication_required", "Remote ticket is invalid or expired.", 1008);
      return null;
    }
    if (message.peer === "host" && this.#homedElsewhere(claims.hostId)) {
      socket.close(1013, HOMED_ELSEWHERE_REASON);
      return null;
    }
    const replaced = message.peer === "client" ? this.#clientForSession(claims) : null;
    if (
      message.peer === "client" &&
      this.#userClientCount(claims.userId, replaced?.socket.id) >= this.#maximumConnectionsPerUser
    ) {
      this.#fail(socket, "rate_limited", "Too many active remote connections.", 1008);
      return null;
    }
    const resumeToken = this.#tokens.issueResumeTokenSync(claims, nowSeconds);
    if (usedInitialTicket) this.#rememberUsedTicket(claims.jti, claims.exp);
    const peer: AuthenticatedPeer = {
      socket,
      claims,
      peer: message.peer,
      connectionId: null,
      releasedConnectionId: null,
      resumed: !usedInitialTicket,
      multiplex: message.peer === "host" && message.multiplex === true,
      teamRelay: message.teamRelay === true,
      peerClients: message.peer === "host" && message.peerClients === true,
      appVersion: message.peer === "host" ? (message.appVersion ?? null) : null,
      slackTeams: undefined,
      telegramChats: undefined,
      discordGuilds: undefined,
      discordSession: null,
      webhookRoutes: undefined,
      webhookFormats: undefined,
      githubRepositories: undefined,
      watchRelay: false,
      mcpRelay: false,
      largeSlackBodies: false,
      largeWebhookBodies: false,
      goAway: message.goAway === true,
      waitsForHost: message.peer === "client" && message.waitForHost === true,
      refresh: null,
      ingressResume: null,
      rateWindow: null,
    };
    this.#addPeer(peer);
    this.#schedulePeerExpiration(peer);
    this.#metrics.acceptedConnections += 1;
    if (message.peer === "host") {
      for (const socketId of this.#hosts.get(claims.hostId) ?? []) this.#releaseHostClients(socketId);
      const hostSockets = this.#hosts.get(claims.hostId) ?? new Set<string>();
      for (const socketId of [...hostSockets].slice(0, Math.max(0, hostSockets.size - MAXIMUM_SOCKETS_PER_HOST + 1))) {
        hostSockets.delete(socketId);
        this.#hostSocketSince.delete(socketId);
        this.#removePeer(socketId);
        this.#clearPeerExpiration(socketId);
        this.#sockets.get(socketId)?.close(1013, "Host has too many Signal connections.");
      }
      hostSockets.add(socket.id);
      this.#hosts.set(claims.hostId, hostSockets);
      this.#hostSocketSince.set(socket.id, nowMs);
      this.#send(socket, {
        type: "ready",
        version: 1,
        connectionId: null,
        resumeToken,
        iceServers: this.#tokens.iceServers(claims, nowSeconds),
        ...this.#capabilities(peer),
      });
      this.#sendEndedHostSessions(peer);
      if (this.#hasWaitingClients(claims.hostId)) {
        return this.#restoreWaitingClients(peer).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              if (this.#drain) this.#sendHostGoAway(claims.hostId);
            }),
          ),
        );
      }
      if (this.#drain) this.#sendHostGoAway(claims.hostId);
      return null;
    }
    const host = this.#currentHost(claims.hostId);
    if (!host && message.waitForHost === true) {
      if (replaced && peer.resumed) peer.releasedConnectionId = replaced.releasedConnectionId;
      if (replaced && this.#peers.has(replaced.socket.id)) this.#replaceClientPeer(replaced);
      if (peer.goAway && this.#homeWatch) this.#rememberHostWait(peer);
      this.#send(socket, {
        type: "host-waiting",
        version: 1,
        resumeToken,
        ...(peer.goAway && this.#homeWatch ? { capabilities: [SIGNAL_HOME_WATCH_CAPABILITY] } : {}),
      });
      const drain = this.#drain;
      if (peer.goAway && drain?.hostIds.has(claims.hostId) && !drain.waitingSessions.has(claims.sessionId)) {
        drain.waitingSessions.add(claims.sessionId);
        this.#send(socket, { type: "go-away", version: 1, withinMs: clientGoAwayWindow(drain) });
      }
      return null;
    }
    if (!host) {
      this.#removePeer(socket.id);
      this.#clearPeerExpiration(socket.id);
      this.#fail(socket, "host_unavailable", "The host is offline.", 1013);
      return null;
    }
    if (!hostAcceptsClient(host, claims)) {
      this.#removePeer(socket.id);
      this.#clearPeerExpiration(socket.id);
      this.#fail(socket, "host_unavailable", "The host does not accept server peers.", 1013);
      return null;
    }
    const existing = this.#connectionForSession(claims.hostId, claims.sessionId);
    if (!host.multiplex && this.#hostConnectionCount(claims.hostId) > (existing === null ? 0 : 1)) {
      this.#removePeer(socket.id);
      this.#clearPeerExpiration(socket.id);
      this.#fail(socket, "host_busy", "The host already has an active remote session.", 1013);
      return null;
    }
    if (existing) this.#replaceClientSignal(existing);
    if (replaced && this.#peers.has(replaced.socket.id)) this.#replaceClientPeer(replaced);
    const connectionId = randomIdentifier();
    peer.connectionId = connectionId;
    this.#hostWaits.delete(hostWaitKey(claims));
    this.#addConnection({
      id: connectionId,
      hostId: claims.hostId,
      sessionId: claims.sessionId,
      client: socket,
      host: host.socket,
    });
    this.#send(socket, {
      type: "ready",
      version: 1,
      connectionId,
      resumeToken,
      iceServers: this.#tokens.iceServers(claims, nowSeconds),
      reconnectGraceMs: this.#reconnectGrace(host),
      ...this.#capabilities(peer),
    });
    this.#send(host.socket, {
      type: "peer-ready",
      version: 1,
      connectionId,
      ...(this.#canOfferTeamRelay(peer) ? { teamRelay: true } : {}),
      sessionId: claims.sessionId,
      userId: claims.userId,
      membershipId: claims.membershipId,
      role: clientRole(claims.role),
      sessionExpiresAt: claims.sessionExpiresAt,
      resumed: peer.resumed,
    });
    this.#probeHost(host.socket, connectionId);
    return null;
  }

  readonly #authenticate = Effect.fn("Signal.authenticate")(
    (socket: SignalSocket, message: Extract<SignalClientMessage, { type: "hello" }>) =>
      Effect.gen({ self: this }, function* () {
        if (this.#peers.has(socket.id)) {
          this.#fail(socket, "protocol_error", "This socket is already authenticated.", 1008);
          return;
        }
        if (this.#draining) {
          socket.close(HANDOFF_CLOSE_CODE, HANDOFF_CLOSE_REASON);
          return;
        }
        const tokens = yield* SignalTokens;
        let usedInitialTicket = true;
        let step: AuthenticationStep = "ticket";
        let initialTicketReason: AuthenticationFailureReason | undefined;
        let unavailableReason: AuthenticationUnavailableReason = "ticket";
        const resuming =
          message.peer === "ingress" && message.ingressResume === true && isIngressResumeToken(message.token);
        const authentication = yield* Effect.gen({ self: this }, function* () {
          let claims: RemoteTicketClaims;
          let resumedRoutes: IngressResumeRoutes | null = null;
          if (resuming) {
            usedInitialTicket = false;
            if (!tokens.verifyIngressResumeToken)
              return yield* new RemoteTokenError({ message: "Ingress resume is not available." });
            if (hasRouteTickets(message))
              return yield* new RemoteTokenError({ message: "An ingress resume hello carries no route tickets." });
            const resumed = yield* tokens.verifyIngressResumeToken(message.token);
            if (resumed.claims.iat <= Math.max(this.#ticketsIssuedBeforeStartUntil, this.#routesIssuedBeforeStartUntil))
              return yield* new RemoteTokenError({ message: "The ingress resume token is older than this process." });
            claims = resumed.claims;
            resumedRoutes = resumed.routes;
          } else if (isHs256Jwt(message.token)) {
            usedInitialTicket = false;
            unavailableReason = "resume";
            claims = yield* tokens.verifyResumeToken(message.token);
          } else {
            const initial = yield* Effect.gen({ self: this }, function* () {
              const claims = yield* tokens.verifyTicket(message.token);
              if (this.#issuedBeforeStart(claims.iat) && !(yield* tokens.validateClaims(claims))) {
                return yield* new RemoteTokenError({
                  message: "The remote session is not active.",
                  reason: "inactive",
                });
              }
              return claims;
            }).pipe(Effect.result);
            if (Result.isFailure(initial)) {
              if (initial.failure._tag === "RemoteTokenUnavailableError") return yield* initial.failure;
              usedInitialTicket = false;
              initialTicketReason = initial.failure.reason;
              unavailableReason = "resume";
              claims = yield* tokens.verifyResumeToken(message.token);
            } else claims = initial.success;
          }
          if (!claims.signal && !this.#isEntry()) return yield* new NotEntryError();
          step = "role";
          if (message.peer !== "client" && claims.role !== "host")
            return yield* new RemoteTokenError({ message: "Host role required." });
          if (message.peer === "client" && claims.role === "host")
            return yield* new RemoteTokenError({ message: "Member role required." });
          let slackRoute: SlackRoute = { teams: [] };
          let telegramRoute: TelegramRoute = { chats: [] };
          let discordRoute: DiscordRoute = { guilds: [] };
          let webhookRoute: WebhookRouteTicket = { routes: [] };
          let githubRoute: GitHubRoute = { repositories: [] };
          step = "route";
          if (resumedRoutes) {
            if (!INGRESS_RESUME_ROUTE_KINDS.some((kind) => resumedRoutes[kind]) && message.watchRelay !== true)
              return yield* new RemoteTokenError({ message: "The ingress resume token holds no routes." });
            const telegram = this.#telegram;
            slackRoute = { teams: resumedRoutes.slack ?? [] };
            discordRoute = { guilds: resumedRoutes.discord ?? [] };
            webhookRoute = { routes: resumedRoutes.webhook ?? [] };
            githubRoute = { repositories: resumedRoutes.github ?? [] };
            telegramRoute = {
              chats: telegram ? (resumedRoutes.telegram ?? []).filter((chat) => telegram.bot.hasBot(chat.botId)) : [],
            };
          } else if (message.peer === "ingress") {
            if (
              !message.slackRoute &&
              !message.discordRoute &&
              !message.webhookRoute &&
              !message.telegramRoute &&
              !message.githubRoute &&
              message.watchRelay !== true
            )
              return yield* new RemoteTokenError({
                message: "A Slack, Discord, Telegram, webhook or GitHub route, or the watch relay, is required.",
              });
            if (message.slackRoute) {
              if (!tokens.verifySlackRoute) return yield* new RemoteTokenError({ message: "Slack route required." });
              slackRoute = yield* tokens.verifySlackRoute(message.slackRoute, claims.hostId);
              if (this.#routeIssuedBeforeStart(slackRoute.issuedAt)) {
                if (!tokens.validateSlackRoute)
                  return yield* new RemoteTokenError({ message: "Slack route validation required." });
                const linked = new Set(yield* tokens.validateSlackRoute(claims.hostId, slackRoute.teams));
                slackRoute = { teams: slackRoute.teams.filter((team) => linked.has(team.id)) };
              }
            }
            if (message.discordRoute) {
              if (!tokens.verifyDiscordRoute)
                return yield* new RemoteTokenError({ message: "Discord route verification required." });
              discordRoute = yield* tokens.verifyDiscordRoute(message.discordRoute, claims.hostId);
              if (this.#routeIssuedBeforeStart(discordRoute.issuedAt)) {
                if (!tokens.validateDiscordRoute)
                  return yield* new RemoteTokenError({ message: "Discord route validation required." });
                const linked = new Set(yield* tokens.validateDiscordRoute(claims.hostId, discordRoute.guilds));
                discordRoute = { guilds: discordRoute.guilds.filter((guild) => linked.has(guild.id)) };
              }
            }
            if (message.webhookRoute) {
              if (!tokens.verifyWebhookRoute)
                return yield* new RemoteTokenError({ message: "Webhook route verification required." });
              webhookRoute = yield* tokens.verifyWebhookRoute(message.webhookRoute, claims.hostId);
              if (this.#routeIssuedBeforeStart(webhookRoute.issuedAt)) {
                if (!tokens.validateWebhookRoute)
                  return yield* new RemoteTokenError({ message: "Webhook route validation required." });
                const linked = new Set(yield* tokens.validateWebhookRoute(claims.hostId, webhookRoute.routes));
                webhookRoute = { routes: webhookRoute.routes.filter((route) => linked.has(route.id)) };
              }
            }
            if (message.githubRoute) {
              if (!tokens.verifyGitHubRoute)
                return yield* new RemoteTokenError({ message: "GitHub route verification required." });
              githubRoute = yield* tokens.verifyGitHubRoute(message.githubRoute, claims.hostId);
            }
            const telegram = this.#telegram;
            if (message.telegramRoute && telegram) {
              if (!tokens.verifyTelegramRoute)
                return yield* new RemoteTokenError({ message: "Telegram route verification required." });
              const verified = yield* tokens.verifyTelegramRoute(message.telegramRoute, claims.hostId);
              telegramRoute = { chats: verified.chats.filter((chat) => telegram.bot.hasBot(chat.botId)) };
              if (this.#routeIssuedBeforeStart(verified.issuedAt) && telegramRoute.chats.length > 0) {
                if (!tokens.validateTelegramRoute)
                  return yield* new RemoteTokenError({ message: "Telegram route validation required." });
                const linked = new Set(
                  (yield* tokens.validateTelegramRoute(claims.hostId, telegramRoute.chats)).map(telegramRouteChatKey),
                );
                telegramRoute = {
                  chats: telegramRoute.chats.filter((chat) => linked.has(telegramRouteChatKey(chat))),
                };
              }
            }
          }
          step = "ticket";
          const resumeToken = yield* tokens.issueResumeToken(claims);
          step = "revoked";
          if (this.#isRevoked(claims))
            return yield* new RemoteTokenError({ message: "Revoked ticket or ended session." });
          step = "replayed";
          this.#pruneReplayCacheEachSecond();
          if (usedInitialTicket && this.#ticketUsed(claims.jti))
            return yield* new RemoteTokenError({ message: "Ticket was already used." });
          const sibling = this.#sibling;
          if (usedInitialTicket && sibling) {
            this.#rememberUsedTicket(claims.jti, claims.exp);
            unavailableReason = "sibling";
            if (!(yield* sibling.claimTicket(claims)))
              return yield* new RemoteTokenError({ message: "Ticket was already used." });
          }
          const continued =
            usedInitialTicket && message.peer === "client" && message.resumeFrom && tokens.verifyContinuity
              ? yield* tokens.verifyContinuity(message.resumeFrom, claims)
              : false;
          return {
            claims,
            slackRoute,
            telegramRoute,
            discordRoute,
            webhookRoute,
            githubRoute,
            resumeToken,
            continued,
            routeKinds: requestedRouteKinds(message, resumedRoutes),
          };
        }).pipe(Effect.result);
        if (Result.isFailure(authentication)) {
          const failure = authentication.failure;
          if (failure._tag === "RemoteTokenUnavailableError" && !this.#isRevoked(failure)) {
            this.#metrics.authenticationUnavailable += 1;
            this.#metrics.authenticationUnavailableReasons[unavailableReason] += 1;
            socket.close(1013, "The account service is unavailable.");
            return;
          }
          if (failure._tag === "NotEntryError") {
            socket.close(1013, NOT_ENTRY_REASON);
            return;
          }
          this.#metrics.authenticationFailures += 1;
          this.#metrics.authenticationFailureReasons[authenticationFailureReason(step, failure, initialTicketReason)] +=
            1;
          this.#fail(socket, "authentication_required", "Remote ticket is invalid or expired.", 1008);
          return;
        }
        if (!this.#sockets.has(socket.id)) return;
        if (this.#peers.has(socket.id)) {
          this.#fail(socket, "protocol_error", "This socket is already authenticated.", 1008);
          return;
        }
        if (!authentication.success.claims.signal && !this.#isEntry()) {
          socket.close(1013, NOT_ENTRY_REASON);
          return;
        }
        if (message.peer === "host" && this.#homedElsewhere(authentication.success.claims.hostId)) {
          socket.close(1013, HOMED_ELSEWHERE_REASON);
          return;
        }
        const {
          claims,
          slackRoute,
          telegramRoute,
          discordRoute,
          webhookRoute,
          githubRoute,
          resumeToken,
          continued,
          routeKinds,
        } = authentication.success;
        const replaced = message.peer === "client" ? this.#clientForSession(claims) : null;
        if (
          message.peer === "client" &&
          this.#userClientCount(claims.userId, replaced?.socket.id) >= this.#maximumConnectionsPerUser
        ) {
          this.#fail(socket, "rate_limited", "Too many active remote connections.", 1008);
          return;
        }
        if (usedInitialTicket) this.#rememberUsedTicket(claims.jti, claims.exp);
        const peer: AuthenticatedPeer = {
          socket,
          claims,
          peer: message.peer,
          connectionId: null,
          releasedConnectionId: null,
          resumed: !usedInitialTicket || continued,
          multiplex: message.peer === "host" && message.multiplex === true,
          teamRelay: message.peer !== "ingress" && message.teamRelay === true,
          peerClients: message.peer === "host" && message.peerClients === true,
          appVersion: message.peer === "host" ? (message.appVersion ?? null) : null,
          slackTeams: undefined,
          telegramChats: undefined,
          discordGuilds: undefined,
          discordSession: null,
          webhookRoutes:
            webhookRoute.routes.length > 0
              ? new Map(webhookRoute.routes.map((route) => [route.id, route.linkedAt]))
              : undefined,
          webhookFormats:
            message.peer === "ingress" && message.webhookFormats && message.webhookFormats.length > 0
              ? new Set(message.webhookFormats)
              : undefined,
          githubRepositories:
            githubRoute.repositories.length > 0
              ? githubRoute.repositories.map((repository) =>
                  githubRepositoryKey(repository.installationId, repository.id),
                )
              : undefined,
          watchRelay: message.peer === "ingress" && message.watchRelay === true,
          mcpRelay: message.peer === "ingress" && message.mcpRelay === true,
          largeSlackBodies: message.peer === "ingress" && message.largeSlackBodies === true,
          largeWebhookBodies: message.peer === "ingress" && message.largeWebhookBodies === true,
          goAway: message.peer !== "ingress" && message.goAway === true,
          waitsForHost: message.peer === "client" && message.waitForHost === true,
          refresh: null,
          ingressResume:
            message.peer === "ingress" && message.ingressResume === true && this.#ingressResumeAvailable()
              ? ingressResumeState(routeKinds)
              : null,
          rateWindow: null,
        };
        this.#addPeer(peer);
        this.#schedulePeerExpiration(peer);
        this.#metrics.acceptedConnections += 1;
        if (message.peer === "ingress") {
          for (const team of slackRoute.teams) {
            const route = slackRouteKey(team.appId, team.id);
            if (team.linkedAt < (this.#slackRouteFloor.get(route) ?? 0)) continue;
            this.#slackRouteFloor.set(route, team.linkedAt);
            this.#slackTeams.set(route, socket.id);
            peer.slackTeams ??= new Map();
            peer.slackTeams.set(route, team.linkedAt);
            peer.ingressResume?.slack?.set(route, team);
          }
          for (const chat of telegramRoute.chats) {
            const route = telegramRouteKey(chat.botId, chat.id);
            if (chat.linkedAt < (this.#telegramRouteFloor.get(route) ?? 0)) continue;
            this.#telegramRouteFloor.set(route, chat.linkedAt);
            this.#telegramChats.set(route, socket.id);
            peer.telegramChats ??= new Map();
            peer.telegramChats.set(route, chat.linkedAt);
            peer.ingressResume?.telegram?.set(route, chat);
          }
          if (routeKinds.has("telegram") && this.#telegram) this.#holdTelegramLinks(peer);
          for (const guild of discordRoute.guilds) {
            if (guild.linkedAt < (this.#discordRouteFloor.get(guild.id) ?? 0)) continue;
            if (
              this.#discordMembership?.isMember(guild.id) === false &&
              Date.now() - guild.linkedAt > DISCORD_NEW_LINK_MILLISECONDS
            ) {
              this.#discordMembership.left(guild.id);
              continue;
            }
            this.#discordRouteFloor.set(guild.id, guild.linkedAt);
            this.#discordGuilds.set(guild.id, socket.id);
            peer.discordGuilds ??= new Map();
            peer.discordGuilds.set(guild.id, guild.linkedAt);
            peer.ingressResume?.discord?.set(guild.id, guild);
          }
          for (const route of webhookRoute.routes) {
            if (route.linkedAt < (this.#webhookRouteFloor.get(route.id) ?? 0)) continue;
            this.#holdWebhookRoute(route, socket.id);
            peer.ingressResume?.webhook?.set(route.id, route);
          }
          for (const repository of githubRoute.repositories) {
            const route = githubRepositoryKey(repository.installationId, repository.id);
            const hosts = this.#githubRepositories.get(route) ?? new Map<string, string>();
            hosts.set(claims.hostId, socket.id);
            this.#githubRepositories.set(route, hosts);
            peer.ingressResume?.github?.set(route, repository);
          }
          if (peer.watchRelay) this.#watchRelays.set(claims.hostId, socket.id);
          this.#send(socket, {
            type: "ready",
            version: 1,
            connectionId: null,
            resumeToken,
            iceServers: this.#tokens.iceServers(claims),
            ...this.#capabilities(peer),
          });
          if (webhookRoute.routes.length > 0) {
            this.#send(socket, { type: "webhook-ready", version: 1 });
          }
          if (routeKinds.has("github")) this.#send(socket, { type: "github-ready", version: 1 });
          if (this.#discordEnabled && routeKinds.has("discord")) {
            const token = randomBytes(DISCORD_SESSION_TOKEN_BYTES).toString("base64url");
            peer.discordSession = discordSessionKey(token);
            this.#discordSessions.set(peer.discordSession, socket.id);
            this.#send(socket, {
              type: "discord-session",
              version: 1,
              token,
              guilds: peer.discordGuilds ? [...peer.discordGuilds.keys()] : [],
            });
          }
          const queueKey = message.queueKey && isRawP256PublicKey(message.queueKey) ? message.queueKey : null;
          this.#queue.rememberKey(claims.hostId, queueKey);
          if (queueKey) this.#flushQueue(peer);
          yield* this.#sendIngressResume(peer);
          return;
        }
        if (message.peer === "host") {
          for (const socketId of this.#hosts.get(claims.hostId) ?? []) this.#releaseHostClients(socketId);
          const hostSockets = this.#hosts.get(claims.hostId) ?? new Set<string>();
          for (const socketId of [...hostSockets].slice(
            0,
            Math.max(0, hostSockets.size - MAXIMUM_SOCKETS_PER_HOST + 1),
          )) {
            hostSockets.delete(socketId);
            this.#hostSocketSince.delete(socketId);
            this.#removePeer(socketId);
            this.#clearPeerExpiration(socketId);
            this.#sockets.get(socketId)?.close(1013, "Host has too many Signal connections.");
          }
          hostSockets.add(socket.id);
          this.#hosts.set(claims.hostId, hostSockets);
          this.#hostSocketSince.set(socket.id, Date.now());
          this.#send(socket, {
            type: "ready",
            version: 1,
            connectionId: null,
            resumeToken,
            iceServers: this.#tokens.iceServers(claims),
            ...this.#capabilities(peer),
          });
          this.#sendEndedHostSessions(peer);
          yield* this.#restoreWaitingClients(peer);
          if (this.#drain) this.#sendHostGoAway(claims.hostId);
          return;
        }
        const host = this.#currentHost(claims.hostId);
        if (!host && message.waitForHost === true) {
          if (replaced && peer.resumed) peer.releasedConnectionId = replaced.releasedConnectionId;
          if (replaced && this.#peers.has(replaced.socket.id)) this.#replaceClientPeer(replaced);
          if (peer.goAway && this.#homeWatch) this.#rememberHostWait(peer);
          this.#send(socket, {
            type: "host-waiting",
            version: 1,
            resumeToken,
            ...(peer.goAway && this.#homeWatch ? { capabilities: [SIGNAL_HOME_WATCH_CAPABILITY] } : {}),
          });
          const drain = this.#drain;
          if (peer.goAway && drain?.hostIds.has(claims.hostId) && !drain.waitingSessions.has(claims.sessionId)) {
            drain.waitingSessions.add(claims.sessionId);
            this.#send(socket, { type: "go-away", version: 1, withinMs: clientGoAwayWindow(drain) });
          }
          return;
        }
        if (!host) {
          this.#removePeer(socket.id);
          this.#fail(socket, "host_unavailable", "The host is offline.", 1013);
          return;
        }
        if (!hostAcceptsClient(host, claims)) {
          this.#removePeer(socket.id);
          this.#clearPeerExpiration(socket.id);
          this.#fail(socket, "host_unavailable", "The host does not accept server peers.", 1013);
          return;
        }
        const existing = this.#connectionForSession(claims.hostId, claims.sessionId);
        if (!host.multiplex && this.#hostConnectionCount(claims.hostId) > (existing === null ? 0 : 1)) {
          this.#removePeer(socket.id);
          this.#clearPeerExpiration(socket.id);
          this.#fail(socket, "host_busy", "The host already has an active remote session.", 1013);
          return;
        }
        if (existing) this.#replaceClientSignal(existing);
        if (replaced && this.#peers.has(replaced.socket.id)) this.#replaceClientPeer(replaced);
        const connectionId = randomIdentifier();
        peer.connectionId = connectionId;
        this.#hostWaits.delete(hostWaitKey(claims));
        this.#addConnection({
          id: connectionId,
          hostId: claims.hostId,
          sessionId: claims.sessionId,
          client: socket,
          host: host.socket,
        });
        this.#send(socket, {
          type: "ready",
          version: 1,
          connectionId,
          resumeToken,
          iceServers: this.#tokens.iceServers(claims),
          reconnectGraceMs: this.#reconnectGrace(host),
          ...this.#capabilities(peer),
        });
        this.#send(host.socket, {
          type: "peer-ready",
          version: 1,
          connectionId,
          ...(this.#canOfferTeamRelay(peer) ? { teamRelay: true } : {}),
          sessionId: claims.sessionId,
          userId: claims.userId,
          membershipId: claims.membershipId,
          role: clientRole(claims.role),
          sessionExpiresAt: claims.sessionExpiresAt,
          resumed: peer.resumed,
        });
        this.#probeHost(host.socket, connectionId);
      }),
  );

  readonly #addIngressRoutes = Effect.fn("Signal.addIngressRoutes")(
    (peer: AuthenticatedPeer, message: Extract<SignalClientMessage, { type: "ingress-routes" }>) =>
      Effect.gen({ self: this }, function* () {
        const tokens = yield* SignalTokens;
        const hostId = peer.claims.hostId;
        const verified = yield* Effect.gen({ self: this }, function* () {
          let webhookRoute: WebhookRouteTicket = { routes: [] };
          let githubRoute: GitHubRoute = { repositories: [] };
          let telegramRoute: TelegramRoute = { chats: [] };
          if (message.webhookRoute) {
            if (!tokens.verifyWebhookRoute)
              return yield* new RemoteTokenError({ message: "Webhook route verification required." });
            webhookRoute = yield* tokens.verifyWebhookRoute(message.webhookRoute, hostId);
            if (this.#issuedBeforeStart(webhookRoute.issuedAt)) {
              if (!tokens.validateWebhookRoute)
                return yield* new RemoteTokenError({ message: "Webhook route validation required." });
              const linked = new Set(yield* tokens.validateWebhookRoute(hostId, webhookRoute.routes));
              webhookRoute = { routes: webhookRoute.routes.filter((route) => linked.has(route.id)) };
            }
          }
          if (message.githubRoute) {
            if (!tokens.verifyGitHubRoute)
              return yield* new RemoteTokenError({ message: "GitHub route verification required." });
            githubRoute = yield* tokens.verifyGitHubRoute(message.githubRoute, hostId);
          }
          const telegram = this.#telegram;
          if (message.telegramRoute && telegram) {
            if (!tokens.verifyTelegramRoute)
              return yield* new RemoteTokenError({ message: "Telegram route verification required." });
            const ticket = yield* tokens.verifyTelegramRoute(message.telegramRoute, hostId);
            telegramRoute = { chats: ticket.chats.filter((chat) => telegram.bot.hasBot(chat.botId)) };
            if (this.#issuedBeforeStart(ticket.issuedAt) && telegramRoute.chats.length > 0) {
              if (!tokens.validateTelegramRoute)
                return yield* new RemoteTokenError({ message: "Telegram route validation required." });
              const linked = new Set(
                (yield* tokens.validateTelegramRoute(hostId, telegramRoute.chats)).map(telegramRouteChatKey),
              );
              telegramRoute = { chats: telegramRoute.chats.filter((chat) => linked.has(telegramRouteChatKey(chat))) };
            }
          }
          return { webhookRoute, githubRoute, telegramRoute };
        }).pipe(Effect.result);
        const socket = peer.socket;
        if (this.#peers.get(socket.id) !== peer) return;
        if (Result.isFailure(verified)) {
          this.#send(socket, {
            type: "ingress-routes-result",
            version: 1,
            requestId: message.requestId,
            status: "refused",
          });
          return;
        }
        const { webhookRoute, githubRoute, telegramRoute } = verified.success;
        const resume = peer.ingressResume;
        if (resume) {
          if (message.webhookRoute) resume.webhook ??= new Map();
          if (message.githubRoute) resume.github ??= new Map();
          if (message.telegramRoute) resume.telegram ??= new Map();
        }
        for (const route of webhookRoute.routes) {
          if (route.linkedAt < (this.#webhookRouteFloor.get(route.id) ?? 0)) continue;
          this.#holdWebhookRoute(route, socket.id);
          peer.webhookRoutes ??= new Map();
          peer.webhookRoutes.set(route.id, route.linkedAt);
          resume?.webhook?.set(route.id, route);
        }
        for (const repository of githubRoute.repositories) {
          const route = githubRepositoryKey(repository.installationId, repository.id);
          const hosts = this.#githubRepositories.get(route) ?? new Map<string, string>();
          hosts.set(hostId, socket.id);
          this.#githubRepositories.set(route, hosts);
          peer.githubRepositories ??= [];
          if (!peer.githubRepositories.includes(route)) peer.githubRepositories.push(route);
          resume?.github?.set(route, repository);
        }
        for (const chat of telegramRoute.chats) {
          const route = telegramRouteKey(chat.botId, chat.id);
          if (chat.linkedAt < (this.#telegramRouteFloor.get(route) ?? 0)) continue;
          this.#telegramRouteFloor.set(route, chat.linkedAt);
          this.#telegramChats.set(route, socket.id);
          peer.telegramChats ??= new Map();
          peer.telegramChats.set(route, chat.linkedAt);
          resume?.telegram?.set(route, chat);
        }
        if (message.telegramRoute && this.#telegram) this.#holdTelegramLinks(peer);
        this.#send(socket, {
          type: "ingress-routes-result",
          version: 1,
          requestId: message.requestId,
          status: "accepted",
        });
        if (webhookRoute.routes.length > 0) this.#send(socket, { type: "webhook-ready", version: 1 });
        if (message.githubRoute) this.#send(socket, { type: "github-ready", version: 1 });
        yield* this.#sendIngressResume(peer);
      }),
  );

  #holdTelegramLinks(peer: AuthenticatedPeer): void {
    const now = Date.now();
    for (const [route, link] of this.#telegramLinks) {
      if (link.hostId !== peer.claims.hostId || link.expiresAt <= now || peer.telegramChats?.has(route)) continue;
      if (link.linkedAt < (this.#telegramRouteFloor.get(route) ?? 0)) continue;
      this.#telegramChats.set(route, peer.socket.id);
      peer.telegramChats ??= new Map();
      peer.telegramChats.set(route, link.linkedAt);
      peer.ingressResume?.telegram?.set(route, { id: link.chatId, botId: link.botId, linkedAt: link.linkedAt });
    }
  }

  #ingressResumeAvailable(): boolean {
    return Boolean(this.#tokens.issueIngressResumeToken && this.#tokens.verifyIngressResumeToken);
  }

  readonly #sendIngressResume = Effect.fn("Signal.sendIngressResume")((peer: AuthenticatedPeer) =>
    Effect.gen({ self: this }, function* () {
      const tokens = this.#tokens;
      const resume = peer.ingressResume;
      if (!resume || !tokens.issueIngressResumeToken || this.#peers.get(peer.socket.id) !== peer) return;
      const issued = yield* tokens
        .issueIngressResumeToken(peer.claims, this.#ingressResumeRoutes(peer, resume))
        .pipe(Effect.result);
      if (Result.isFailure(issued) || this.#peers.get(peer.socket.id) !== peer) return;
      const { token, expiresAt } = issued.success;
      if (token.length > INGRESS_RESUME_TOKEN_LENGTH_LIMIT) return;
      this.#send(peer.socket, { type: "ingress-resume", version: 1, token, expiresAt });
      this.#scheduleIngressResume(peer, expiresAt);
    }),
  );

  #ingressResumeRoutes(peer: AuthenticatedPeer, resume: IngressResumeState): IngressResumeRoutes {
    const socketId = peer.socket.id;
    const held = <T>(
      routes: Map<string, T> | null,
      owner: (key: string) => string | undefined,
      floor: (key: string) => number,
      linkedAt: (route: T) => number,
      limit: number,
    ): T[] | undefined => {
      if (!routes) return undefined;
      const kept = [...routes].filter(([key, route]) => owner(key) === socketId && linkedAt(route) >= floor(key));
      return kept.length <= limit ? kept.map(([, route]) => route) : undefined;
    };
    const slack = held(
      resume.slack,
      (key) => this.#slackTeams.get(key),
      (key) => this.#slackRouteFloor.get(key) ?? 0,
      (team) => team.linkedAt,
      SLACK_ROUTE_TEAMS_LIMIT,
    );
    const discord = held(
      resume.discord,
      (key) => this.#discordGuilds.get(key),
      (key) => this.#discordRouteFloor.get(key) ?? 0,
      (guild) => guild.linkedAt,
      DISCORD_ROUTE_GUILDS_LIMIT,
    );
    const webhook = held(
      resume.webhook,
      (key) => this.#webhookRoutes.get(key),
      (key) => this.#webhookRouteFloor.get(key) ?? 0,
      (route) => route.linkedAt,
      WEBHOOK_ROUTES_LIMIT,
    );
    const github = held(
      resume.github,
      (key) => this.#githubRepositories.get(key)?.get(peer.claims.hostId),
      () => 0,
      () => 0,
      GITHUB_ROUTE_REPOSITORIES_LIMIT,
    );
    const telegram = held(
      resume.telegram,
      (key) => this.#telegramChats.get(key),
      (key) => this.#telegramRouteFloor.get(key) ?? 0,
      (chat) => chat.linkedAt,
      TELEGRAM_ROUTE_CHATS_LIMIT,
    );
    return {
      ...(slack ? { slack } : {}),
      ...(discord ? { discord } : {}),
      ...(webhook ? { webhook } : {}),
      ...(github ? { github } : {}),
      ...(telegram ? { telegram } : {}),
    };
  }

  #scheduleIngressResume(peer: AuthenticatedPeer, expiresAt: number): void {
    this.#clearIngressResumeTimer(peer.socket.id);
    const remaining = expiresAt * 1_000 - Date.now();
    if (remaining < INGRESS_RESUME_REFRESH_MINIMUM_MILLISECONDS * 2) return;
    const timer = setTimeout(() => {
      this.#ingressResumeTimers.delete(peer.socket.id);
      if (this.#peers.get(peer.socket.id) === peer) this.#fork(this.#sendIngressResume(peer));
    }, remaining / 2);
    timer.unref?.();
    this.#ingressResumeTimers.set(peer.socket.id, timer);
  }

  #clearIngressResumeTimer(socketId: string): void {
    const timer = this.#ingressResumeTimers.get(socketId);
    if (timer) clearTimeout(timer);
    this.#ingressResumeTimers.delete(socketId);
  }

  #issuedBeforeStart(issuedAt: number | undefined): boolean {
    return issuedAt === undefined || issuedAt <= this.#ticketsIssuedBeforeStartUntil;
  }

  #routeIssuedBeforeStart(issuedAt: number | undefined): boolean {
    return issuedAt === undefined || issuedAt <= this.#routesIssuedBeforeStartUntil;
  }

  #currentHost(hostId: string): AuthenticatedPeer | null {
    let current: AuthenticatedPeer | null = null;
    for (const socketId of this.#hosts.get(hostId) ?? []) current = this.#peers.get(socketId) ?? current;
    return current;
  }

  #addSocket(socket: SignalSocket): void {
    this.#sockets.set(socket.id, socket);
    this.#socketsPerIp.set(socket.ip, this.#socketIpCount(socket.ip) + 1);
  }

  #removeSocket(socketId: string): void {
    const socket = this.#sockets.get(socketId);
    if (!socket) return;
    this.#sockets.delete(socketId);
    const remaining = this.#socketIpCount(socket.ip) - 1;
    if (remaining > 0) this.#socketsPerIp.set(socket.ip, remaining);
    else this.#socketsPerIp.delete(socket.ip);
  }

  #addPeer(peer: AuthenticatedPeer): void {
    this.#peers.set(peer.socket.id, peer);
    addToIndex(this.#peersByUser, peer.claims.userId, peer.socket.id);
    addToIndex(this.#peersByHost, peer.claims.hostId, peer.socket.id);
    if (peer.peer !== "client") return;
    addToIndex(this.#clientsBySession, clientSessionKey(peer.claims), peer.socket.id);
    addToIndex(this.#clientsByUser, peer.claims.userId, peer.socket.id);
  }

  #removePeer(socketId: string): void {
    const peer = this.#peers.get(socketId);
    if (!peer) return;
    if (peer.connectionId) this.teamRelays.revoke(peer.connectionId);
    this.#peers.delete(socketId);
    removeFromIndex(this.#peersByUser, peer.claims.userId, socketId);
    removeFromIndex(this.#peersByHost, peer.claims.hostId, socketId);
    if (peer.peer !== "client") return;
    removeFromIndex(this.#clientsBySession, clientSessionKey(peer.claims), socketId);
    removeFromIndex(this.#clientsByUser, peer.claims.userId, socketId);
  }

  #addConnection(connection: ActiveConnection): void {
    this.#connections.set(connection.id, connection);
    addToIndex(this.#connectionsByHost, connection.hostId, connection.id);
    addToIndex(this.#connectionsBySession, hostSessionKey(connection.hostId, connection.sessionId), connection.id);
    addToIndex(this.#connectionsBySocket, connection.client.id, connection.id);
    addToIndex(this.#connectionsBySocket, connection.host.id, connection.id);
  }

  #removeConnection(connectionId: string): void {
    const connection = this.#connections.get(connectionId);
    if (!connection) return;
    this.teamRelays.revoke(connectionId);
    this.#connections.delete(connectionId);
    removeFromIndex(this.#connectionsByHost, connection.hostId, connectionId);
    removeFromIndex(this.#connectionsBySession, hostSessionKey(connection.hostId, connection.sessionId), connectionId);
    removeFromIndex(this.#connectionsBySocket, connection.client.id, connectionId);
    removeFromIndex(this.#connectionsBySocket, connection.host.id, connectionId);
  }

  #indexedPeers(index: StringIndex, key: string): AuthenticatedPeer[] {
    const entry = index.get(key);
    if (entry === undefined) return [];
    if (typeof entry === "string") {
      const peer = this.#peers.get(entry);
      return peer ? [peer] : [];
    }
    const peers: AuthenticatedPeer[] = [];
    for (const socketId of entry) {
      const peer = this.#peers.get(socketId);
      if (peer) peers.push(peer);
    }
    return peers;
  }

  #indexedConnections(index: StringIndex, key: string): ActiveConnection[] {
    const entry = index.get(key);
    if (entry === undefined) return [];
    if (typeof entry === "string") {
      const connection = this.#connections.get(entry);
      return connection ? [connection] : [];
    }
    const connections: ActiveConnection[] = [];
    for (const connectionId of entry) {
      const connection = this.#connections.get(connectionId);
      if (connection) connections.push(connection);
    }
    return connections;
  }

  #userPeers(userId: string): AuthenticatedPeer[] {
    return this.#indexedPeers(this.#peersByUser, userId);
  }

  #hostPeers(hostId: string): AuthenticatedPeer[] {
    return this.#indexedPeers(this.#peersByHost, hostId);
  }

  #liveIngressCopies(hostId: string): AuthenticatedPeer[] {
    const now = Date.now();
    return this.#hostPeers(hostId).filter(
      (peer) => peer.peer === "ingress" && peer.claims.sessionExpiresAt * 1_000 > now && !this.#isRevoked(peer.claims),
    );
  }

  #chatRouteHeir(
    hostId: string,
    floor: number | undefined,
    linkedAt: (copy: AuthenticatedPeer) => number | undefined,
  ): AuthenticatedPeer | null {
    return (
      this.#liveIngressCopies(hostId).findLast(
        (copy) => (linkedAt(copy) ?? Number.NEGATIVE_INFINITY) >= (floor ?? 0),
      ) ?? null
    );
  }

  #webhookRouteHeir(closing: AuthenticatedPeer, routeId: string): AuthenticatedPeer | null {
    const floor = this.#webhookRouteFloor.get(routeId) ?? 0;
    return (
      this.#liveIngressCopies(closing.claims.hostId).findLast(
        (peer) =>
          (peer.webhookRoutes?.get(routeId) ?? Number.NEGATIVE_INFINITY) >= floor &&
          (peer.largeWebhookBodies || !closing.largeWebhookBodies) &&
          (peer.mcpRelay || !closing.mcpRelay) &&
          (!closing.webhookFormats ||
            [...closing.webhookFormats].every((format) => peer.webhookFormats?.has(format) === true)),
      ) ?? null
    );
  }

  #githubRepositoryHeir(hostId: string, route: string): AuthenticatedPeer | null {
    return (
      this.#liveIngressCopies(hostId).findLast((peer) => peer.githubRepositories?.includes(route) === true) ?? null
    );
  }

  #hostConnections(hostId: string): ActiveConnection[] {
    return this.#indexedConnections(this.#connectionsByHost, hostId);
  }

  #hostConnectionCount(hostId: string): number {
    return indexSize(this.#connectionsByHost, hostId);
  }

  #socketConnections(socketId: string): ActiveConnection[] {
    return this.#indexedConnections(this.#connectionsBySocket, socketId);
  }

  #connectionForSession(hostId: string, sessionId: string): ActiveConnection | null {
    const connectionId = firstInIndex(this.#connectionsBySession, hostSessionKey(hostId, sessionId));
    return (connectionId === undefined ? undefined : this.#connections.get(connectionId)) ?? null;
  }

  #clientForSession(claims: RemoteTicketClaims): AuthenticatedPeer | null {
    const socketId = firstInIndex(this.#clientsBySession, clientSessionKey(claims));
    return (socketId === undefined ? undefined : this.#peers.get(socketId)) ?? null;
  }

  readonly #restoreWaitingClients = Effect.fn("Signal.restoreWaitingClients")((host: AuthenticatedPeer) =>
    Effect.gen({ self: this }, function* () {
      const tokens = yield* SignalTokens;
      const clients = this.#hostPeers(host.claims.hostId).filter(
        (peer) => peer.peer === "client" && peer.connectionId === null,
      );
      for (const client of clients) {
        if (!host.multiplex && this.#hostConnectionCount(host.claims.hostId) > 0) return;
        if (!hostAcceptsClient(host, client.claims)) continue;
        const released = client.releasedConnectionId;
        if (released && !host.resumed) {
          client.releasedConnectionId = null;
          this.#send(client.socket, { type: "disconnect", version: 1, connectionId: released });
          continue;
        }
        const resumeToken = yield* tokens.issueResumeToken(client.claims);
        if (this.#peers.get(host.socket.id) !== host) return;
        if (this.#peers.get(client.socket.id) !== client || client.connectionId !== null) continue;
        const connectionId = randomIdentifier();
        client.connectionId = connectionId;
        this.#hostWaits.delete(hostWaitKey(client.claims));
        this.#addConnection({
          id: connectionId,
          hostId: host.claims.hostId,
          sessionId: client.claims.sessionId,
          client: client.socket,
          host: host.socket,
        });
        this.#send(client.socket, {
          type: "ready",
          version: 1,
          connectionId,
          resumeToken,
          iceServers: this.#tokens.iceServers(client.claims),
          reconnectGraceMs: this.#reconnectGrace(host),
          ...this.#capabilities(client),
        });
        this.#send(host.socket, {
          type: "peer-ready",
          version: 1,
          connectionId,
          ...(this.#canOfferTeamRelay(client) ? { teamRelay: true } : {}),
          sessionId: client.claims.sessionId,
          userId: client.claims.userId,
          membershipId: client.claims.membershipId,
          role: clientRole(client.claims.role),
          sessionExpiresAt: client.claims.sessionExpiresAt,
          resumed: host.resumed || client.resumed,
        });
      }
    }),
  );

  #replaceClientSignal(connection: ActiveConnection): void {
    this.#clearConnectionDrop(connection.id);
    this.#removeConnection(connection.id);
    const previous = this.#peers.get(connection.client.id);
    if (previous) this.#replaceClientPeer(previous);
  }

  #replaceClientPeer(peer: AuthenticatedPeer): void {
    this.#removePeer(peer.socket.id);
    this.#clearPeerExpiration(peer.socket.id);
    peer.socket.close(4000, "Remote session resumed");
  }

  #releaseHostClients(hostSocketId: string): void {
    for (const connection of this.#socketConnections(hostSocketId)) {
      if (connection.host.id !== hostSocketId) continue;
      this.#clearConnectionDrop(connection.id);
      this.#removeConnection(connection.id);
      const clientPeer = this.#peers.get(connection.client.id);
      if (clientPeer) {
        clientPeer.connectionId = null;
        clientPeer.releasedConnectionId = connection.id;
      }
    }
  }

  #dropConnection(connectionId: string, sourceSocketId: string): void {
    const connection = this.#connections.get(connectionId);
    if (!connection) return;
    this.#clearConnectionDrop(connectionId);
    this.#removeConnection(connectionId);
    const target = connection.client.id === sourceSocketId ? connection.host : connection.client;
    this.#send(target, { type: "disconnect", version: 1, connectionId });
    const clientPeer = this.#peers.get(connection.client.id);
    if (clientPeer) {
      clientPeer.connectionId = null;
      clientPeer.releasedConnectionId = null;
    }
  }

  #schedulePeerExpiration(peer: AuthenticatedPeer): void {
    this.#clearPeerExpiration(peer.socket.id);
    const now = Date.now();
    const remaining = peer.claims.sessionExpiresAt * 1_000 - now;
    if (remaining <= 0) {
      this.#fail(peer.socket, "authentication_required", "The remote session expired.", 1008);
      return;
    }
    if (remaining < 10_000) {
      const timer = setTimeout(() => {
        this.#peerExpirationTimers.delete(peer.socket.id);
        if (this.#peers.get(peer.socket.id) !== peer) return;
        if (peer.claims.sessionExpiresAt * 1_000 > Date.now()) {
          this.#schedulePeerExpiration(peer);
          return;
        }
        this.#fail(peer.socket, "authentication_required", "The remote session expired.", 1008);
      }, remaining);
      timer.unref?.();
      this.#peerExpirationTimers.set(peer.socket.id, timer);
      return;
    }
    const expiresSecond = Math.ceil((now + Math.min(remaining, MAXIMUM_EXPIRATION_TIMER_MILLISECONDS)) / 1_000);
    this.#peerExpirationBucket.set(peer.socket.id, expiresSecond);
    const bucket = this.#peerExpirationWheel.get(expiresSecond);
    if (bucket) bucket.add(peer.socket.id);
    else this.#peerExpirationWheel.set(expiresSecond, new Set([peer.socket.id]));
    this.#ensureSweepTimer();
  }

  #clearHelloTimer(socketId: string): void {
    this.#helloDeadlines.delete(socketId);
  }

  #clearPeerExpiration(socketId: string): void {
    const timer = this.#peerExpirationTimers.get(socketId);
    if (timer) {
      clearTimeout(timer);
      this.#peerExpirationTimers.delete(socketId);
    }
    const bucketSecond = this.#peerExpirationBucket.get(socketId);
    if (bucketSecond !== undefined) {
      this.#peerExpirationBucket.delete(socketId);
      const bucket = this.#peerExpirationWheel.get(bucketSecond);
      if (bucket) {
        bucket.delete(socketId);
        if (bucket.size === 0) this.#peerExpirationWheel.delete(bucketSecond);
      }
    }
  }

  #reconnectGrace(host: AuthenticatedPeer | undefined): number {
    return host?.multiplex ? SIGNAL_CLIENT_RECONNECT_GRACE_MS : SIGNAL_DEFAULT_RECONNECT_GRACE_MS;
  }

  #scheduleConnectionDrop(connection: ActiveConnection): void {
    this.#clearConnectionDrop(connection.id);
    const timer = setTimeout(
      () => this.#dropConnection(connection.id, connection.client.id),
      this.#reconnectGrace(this.#peers.get(connection.host.id)),
    );
    timer.unref?.();
    this.#connectionDropTimers.set(connection.id, timer);
  }

  #clearConnectionDrop(connectionId: string): void {
    const timer = this.#connectionDropTimers.get(connectionId);
    if (timer) clearTimeout(timer);
    this.#connectionDropTimers.delete(connectionId);
  }

  #ownsConnection(peer: AuthenticatedPeer, connectionId: string): boolean {
    const connection = this.#connections.get(connectionId);
    return Boolean(connection && (connection.client.id === peer.socket.id || connection.host.id === peer.socket.id));
  }

  #userClientCount(userId: string, exceptSocketId?: string): number {
    const count = indexSize(this.#clientsByUser, userId);
    if (count === 0) return 0;
    return exceptSocketId !== undefined && indexHas(this.#clientsByUser, userId, exceptSocketId) ? count - 1 : count;
  }

  #socketIpCount(ip: string): number {
    return this.#socketsPerIp.get(ip) ?? 0;
  }

  #acceptMessage(socket: SignalSocket, peer: AuthenticatedPeer | undefined, now = Date.now()): boolean {
    if (peer?.peer === "ingress") {
      const limit = this.#maximumMessagesPerMinute * INGRESS_RATE_FACTOR;
      const current = peer.rateWindow;
      if (!current || now - current.startedAt >= RATE_WINDOW_MILLISECONDS) {
        peer.rateWindow = { startedAt: now, count: 1 };
        return true;
      }
      current.count += 1;
      return current.count <= limit;
    }
    if (peer?.peer === "host") {
      return this.#acceptRateInMap(
        this.#hostRateWindows,
        peer.claims.hostId,
        now,
        this.#maximumMessagesPerMinute * HOST_RATE_FACTOR,
      );
    }
    if (!this.#acceptRateInMap(this.#ipRateWindows, socket.ip || socket.id, now, this.#maximumMessagesPerMinute))
      return false;
    return peer
      ? this.#acceptRateInMap(this.#userRateWindows, peer.claims.userId, now, this.#maximumMessagesPerMinute)
      : true;
  }

  #acceptRateKey(key: string, now: number, factor = 1): boolean {
    return this.#acceptRateLimit(key, now, this.#maximumMessagesPerMinute * factor);
  }

  #acceptRateLimit(key: string, now: number, limit: number): boolean {
    return this.#acceptRateInMap(this.#rateWindows, key, now, limit);
  }

  #acceptRateInMap(windows: Map<string, RateWindow>, key: string, now: number, limit: number): boolean {
    this.#pruneRateWindows(now);
    const current = windows.get(key);
    if (!current) {
      if (windows.size >= MAXIMUM_RATE_WINDOWS) {
        for (const oldestKey of windows.keys()) {
          windows.delete(oldestKey);
          break;
        }
      }
      windows.set(key, { startedAt: now, count: 1 });
      return true;
    }
    if (now - current.startedAt >= RATE_WINDOW_MILLISECONDS) {
      current.startedAt = now;
      current.count = 1;
      return true;
    }
    current.count += 1;
    return current.count <= limit;
  }

  #ticketUsed(jti: string, nowSeconds = Math.floor(Date.now() / 1_000)): boolean {
    const expiresAt = this.#usedTicketIds.get(jti);
    return expiresAt !== undefined && expiresAt > nowSeconds;
  }

  #membershipRevoked(
    hostId: string,
    membershipId: string,
    issuedAt: number,
    nowSeconds = Math.floor(Date.now() / 1_000),
  ): boolean {
    if (this.#revokedMemberships.size === 0) return false;
    const revokedAt = this.#revokedMemberships.get(membershipKey(hostId, membershipId));
    return revokedAt !== undefined && issuedAt <= revokedAt && revokedAt + ENDED_SESSION_MEMORY_SECONDS > nowSeconds;
  }

  #sessionRevoked(sessionId: string, nowSeconds = Math.floor(Date.now() / 1_000)): boolean {
    const expiresAt = this.#revokedSessions.get(sessionId);
    return expiresAt !== undefined && expiresAt > nowSeconds;
  }

  #pruneUsedTickets(nowSeconds: number): void {
    if (this.#usedTicketIds.size === 0) return;
    if (this.#usedTicketIdsOrdered) {
      for (const [jti, expiresAt] of this.#usedTicketIds) {
        if (expiresAt > nowSeconds) break;
        this.#usedTicketIds.delete(jti);
      }
    } else {
      for (const [jti, expiresAt] of this.#usedTicketIds) if (expiresAt <= nowSeconds) this.#usedTicketIds.delete(jti);
    }
    if (this.#usedTicketIds.size === 0) {
      this.#usedTicketIdsOrdered = true;
      this.#lastUsedTicketExp = 0;
    }
  }

  #pruneReplayCacheEachSecond(nowSeconds = Math.floor(Date.now() / 1_000)): void {
    if (nowSeconds <= this.#lastReplayPruneAt) return;
    this.#lastReplayPruneAt = nowSeconds;
    this.#pruneUsedTickets(nowSeconds);
    if (nowSeconds - this.#lastLongReplayPruneAt >= LONG_REPLAY_PRUNE_INTERVAL_SECONDS) {
      this.#pruneLongReplayMaps(nowSeconds);
    }
  }

  #pruneReplayCache(nowSeconds = Math.floor(Date.now() / 1_000)): void {
    this.#lastReplayPruneAt = nowSeconds;
    this.#pruneUsedTickets(nowSeconds);
    this.#pruneLongReplayMaps(nowSeconds);
  }

  #pruneLongReplayMaps(nowSeconds: number): void {
    this.#lastLongReplayPruneAt = nowSeconds;
    if (this.#revokedSessionsOrdered) {
      for (const [sessionId, expiresAt] of this.#revokedSessions) {
        if (expiresAt > nowSeconds) break;
        this.#revokedSessions.delete(sessionId);
      }
    } else {
      for (const [sessionId, expiresAt] of this.#revokedSessions) {
        if (expiresAt <= nowSeconds) this.#revokedSessions.delete(sessionId);
      }
    }
    if (this.#revokedSessions.size === 0) {
      this.#revokedSessionsOrdered = true;
      this.#lastRevokedSessionExp = 0;
    }
    for (const [membership, revokedAt] of this.#revokedMemberships) {
      if (revokedAt + ENDED_SESSION_MEMORY_SECONDS <= nowSeconds) this.#revokedMemberships.delete(membership);
    }
    for (const [hostId, sessions] of this.#endedHostSessions) {
      for (const [sessionId, expiresAt] of sessions) if (expiresAt <= nowSeconds) sessions.delete(sessionId);
      if (sessions.size === 0) this.#endedHostSessions.delete(hostId);
    }
  }

  #pruneRateWindows(now: number): void {
    if (now - this.#lastRatePruneAt < RATE_WINDOW_MILLISECONDS) return;
    this.#lastRatePruneAt = now;
    for (const windows of [this.#rateWindows, this.#ipRateWindows, this.#userRateWindows, this.#hostRateWindows]) {
      for (const [key, window] of windows) {
        if (now - window.startedAt >= RATE_WINDOW_MILLISECONDS) windows.delete(key);
      }
    }
  }

  #hasRoom(socket: SignalSocket, bytes: number): boolean {
    return socket.bufferedBytes() + bytes <= INGRESS_DELIVERY_LIMITS.maximumPendingBytesPerHost;
  }

  #send(socket: SignalSocket, message: SignalServerMessage): void {
    socket.send(encodeSignalServerMessage(message));
  }

  #isRevoked(claims: {
    hostId: string;
    sessionId: string;
    membershipId?: string;
    iat?: number;
    role: string;
    authEpoch: number;
  }): boolean {
    if ((this.#revokedEpochs.get(claims.hostId) ?? 0) > claims.authEpoch) return true;
    if (claims.role === "host") return false;
    if (
      claims.membershipId !== undefined &&
      claims.iat !== undefined &&
      this.#membershipRevoked(claims.hostId, claims.membershipId, claims.iat)
    )
      return true;
    return this.#sessionRevoked(claims.sessionId);
  }

  #fail(socket: SignalSocket, code: SignalErrorCode, message: string, closeCode?: number): void {
    this.#send(socket, { type: "error", version: 1, code, message });
    if (closeCode) socket.close(closeCode, message);
  }
}

function lastMapValue(map: Map<string, number>): number {
  let last = 0;
  for (const value of map.values()) last = value;
  return last;
}

function clientRole(role: RemoteTicketClaims["role"]): Exclude<RemoteTicketClaims["role"], "host"> {
  if (role === "host") throw new Error("A host cannot create a client connection.");
  return role;
}

function hostAcceptsClient(host: AuthenticatedPeer, claims: RemoteTicketClaims): boolean {
  return claims.role !== "peer" || host.peerClients;
}

const RANDOM_ID_POOL_SIZE = 4_096;
let randomIdPool = randomBytes(RANDOM_ID_POOL_SIZE);
let randomIdOffset = 0;

function randomIdentifier(): string {
  if (randomIdOffset + 16 > RANDOM_ID_POOL_SIZE) {
    randomIdPool = randomBytes(RANDOM_ID_POOL_SIZE);
    randomIdOffset = 0;
  }
  const id = randomIdPool.toString("hex", randomIdOffset, randomIdOffset + 16);
  randomIdOffset += 16;
  return id;
}

function discordSessionKey(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

function hasRouteTickets(message: Extract<SignalClientMessage, { type: "hello" }>): boolean {
  return Boolean(
    message.slackRoute || message.discordRoute || message.webhookRoute || message.githubRoute || message.telegramRoute,
  );
}

function requestedRouteKinds(
  message: Extract<SignalClientMessage, { type: "hello" }>,
  resumedRoutes: IngressResumeRoutes | null,
): ReadonlySet<IngressResumeRouteKind> {
  const requested: Record<IngressResumeRouteKind, boolean> = {
    slack: Boolean(message.slackRoute),
    discord: Boolean(message.discordRoute),
    webhook: Boolean(message.webhookRoute),
    github: Boolean(message.githubRoute),
    telegram: Boolean(message.telegramRoute),
  };
  return new Set(INGRESS_RESUME_ROUTE_KINDS.filter((kind) => requested[kind] || resumedRoutes?.[kind] !== undefined));
}

function ingressResumeState(kinds: ReadonlySet<IngressResumeRouteKind>): IngressResumeState {
  return {
    slack: kinds.has("slack") ? new Map() : null,
    discord: kinds.has("discord") ? new Map() : null,
    webhook: kinds.has("webhook") ? new Map() : null,
    github: kinds.has("github") ? new Map() : null,
    telegram: kinds.has("telegram") ? new Map() : null,
  };
}

function membershipKey(hostId: string, membershipId: string): string {
  return JSON.stringify([hostId, membershipId]);
}

function slackRouteKey(appId: string, teamId: string): string {
  return `${appId}:${teamId}`;
}

function telegramRouteKey(botId: string, chatId: string): string {
  return `${botId}:${chatId}`;
}

function githubRepositoryKey(installationId: number, repositoryId: number): string {
  return `${installationId}:${repositoryId}`;
}

function ingressRouteKey(route: IngressRoute): string {
  if (route.platform === "slack") return slackRouteKey(route.appId, route.teamId);
  if (route.platform === "telegram") return telegramRouteKey(route.botId, route.chatId);
  if (route.platform === "discord") return route.guildId;
  return route.routeId;
}
