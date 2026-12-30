import {
  createHmac,
  createPublicKey,
  createSecretKey,
  type JsonWebKey,
  type KeyObject,
  randomUUID,
  timingSafeEqual,
  verify as verifySignature,
} from "node:crypto";
import { GOOGLE_APPS_MONTH_PATTERN } from "@openbot/contracts/google-apps-usage";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  DISCORD_ROUTE_AUDIENCE,
  DISCORD_ROUTE_GUILDS_LIMIT,
  type DiscordRouteGuild,
} from "@openbot/contracts/signal-protocol/discord-route";
import {
  GITHUB_ROUTE_AUDIENCE,
  GITHUB_ROUTE_REPOSITORIES_LIMIT,
  type GitHubRouteRepository,
} from "@openbot/contracts/signal-protocol/github-route";
import {
  GOOGLE_APPS_MAXIMUM_MONTHLY_CALLS,
  GOOGLE_APPS_RECEIPT_AUDIENCE,
  GOOGLE_MCP_MAXIMUM_DAILY_UNITS,
} from "@openbot/contracts/signal-protocol/google-oauth";
import {
  INGRESS_RESUME_AUDIENCE,
  INGRESS_RESUME_TTL_SECONDS,
  type IngressResumeRoutes,
} from "@openbot/contracts/signal-protocol/ingress-resume";
import {
  SLACK_ROUTE_AUDIENCE,
  SLACK_ROUTE_TEAMS_LIMIT,
  type SlackRouteTeam,
} from "@openbot/contracts/signal-protocol/slack-route";
import {
  TELEGRAM_BOT_ID_PATTERN,
  TELEGRAM_CHAT_ID_PATTERN,
  TELEGRAM_FILE_TOKEN_TTL_SECONDS,
  TELEGRAM_ROUTE_AUDIENCE,
  TELEGRAM_ROUTE_CHATS_LIMIT,
  type TelegramReplyParameters,
  type TelegramRouteChat,
} from "@openbot/contracts/signal-protocol/telegram-route";
import {
  WATCH_TICKET_AUDIENCE,
  WATCH_TICKET_TTL_SECONDS,
  type WatchTicketClaims,
} from "@openbot/contracts/signal-protocol/watch-relay";
import {
  WEBHOOK_ROUTE_AUDIENCE,
  WEBHOOK_ROUTES_LIMIT,
  type WebhookRoute,
} from "@openbot/contracts/signal-protocol/webhook-route";
import { Effect, Result, Schema } from "effect";
import { createRemoteJWKSet, type JSONWebKeySet, type RemoteJWKSet } from "jose";
import { z } from "zod";
import type { RemoteApiConfig } from "./config";
import {
  type IceServer,
  REMOTE_TICKET_AUDIENCE,
  REMOTE_TICKET_PROTOCOL_VERSION,
  type RemoteTicketClaims,
  SIGNAL_TURN_CREDENTIAL_TTL_SECONDS,
} from "./protocol";
import type { TrustedResumeTokenEntry } from "./state-snapshot";

const RESUME_AUDIENCE = "openbot-remote-resume";
const RESUME_TTL_SECONDS = 10 * 60;
const MAXIMUM_STALE_RESUME_SECONDS = 24 * 60 * 60;
const MAXIMUM_TRUSTED_RESUME_TOKENS = 100_000;
const TRUSTED_RESUME_PRUNE_SECONDS = 10;
const FULL_TRUSTED_RESUME_PRUNE_SECONDS = 1;
const JWKS_RELOAD_COOLDOWN_MS = 30_000;
const JWKS_CACHE_MAX_AGE_MS = 10 * 60_000;
const HS256_HEADER_B64 = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url");
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/u;
const ES256_HEADER_CACHE_LIMIT = 32;
function asTicketRole(value: unknown): RemoteTicketClaims["role"] | null {
  if (value === "host" || value === "owner" || value === "admin" || value === "member" || value === "peer")
    return value;
  return null;
}
const jwksSchema = z.object({ keys: z.array(z.object({ kty: z.string() }).loose()).min(1) });
const watchTicketClaimsSchema = z.object({
  aud: z.literal(WATCH_TICKET_AUDIENCE),
  jti: z.string().min(1).max(256),
  watchSessionId: z.string().min(1).max(256),
  hostId: z.string().min(1).max(256),
  userId: z.string().min(1).max(256),
  membershipId: z.string().min(1).max(256),
  role: z.enum(["owner", "admin", "member"]),
  authEpoch: z.number().int().nonnegative(),
  clientPublicKey: z.string().min(1).max(256),
  signal: z.string().min(1).max(64).optional(),
  iat: z.number().int().nonnegative(),
  exp: z.number().int().nonnegative(),
}) satisfies z.ZodType<WatchTicketClaims>;
const identifierSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);
const slackRouteTeamsSchema = z
  .array(z.object({ id: identifierSchema, appId: identifierSchema, linkedAt: z.number().int().nonnegative() }))
  .max(SLACK_ROUTE_TEAMS_LIMIT);
const discordRouteGuildsSchema = z
  .array(z.object({ id: z.string().regex(/^[0-9]{1,20}$/u), linkedAt: z.number().int().nonnegative() }))
  .max(DISCORD_ROUTE_GUILDS_LIMIT);
const webhookRoutesSchema = z
  .array(z.object({ id: identifierSchema, linkedAt: z.number().int().nonnegative() }))
  .max(WEBHOOK_ROUTES_LIMIT);
const githubRouteRepositoriesSchema = z
  .array(z.object({ id: z.int().positive(), installationId: z.int().positive() }))
  .max(GITHUB_ROUTE_REPOSITORIES_LIMIT);
const telegramRouteChatsSchema = z
  .array(
    z.object({
      id: z.string().regex(TELEGRAM_CHAT_ID_PATTERN),
      botId: z.string().regex(TELEGRAM_BOT_ID_PATTERN),
      linkedAt: z.int().nonnegative(),
    }),
  )
  .max(TELEGRAM_ROUTE_CHATS_LIMIT);
const slackRouteClaimsSchema = z.object({
  hid: identifierSchema,
  iat: z.number().int().nonnegative().optional(),
  teams: slackRouteTeamsSchema,
});
const discordRouteClaimsSchema = z.object({
  hid: identifierSchema,
  iat: z.number().int().nonnegative().optional(),
  guilds: discordRouteGuildsSchema,
});
const webhookRouteClaimsSchema = z.object({
  hid: identifierSchema,
  iat: z.number().int().nonnegative().optional(),
  routes: webhookRoutesSchema,
});
const googleAppsReceiptClaimsSchema = z.object({
  hid: identifierSchema,
  month: z.string().regex(GOOGLE_APPS_MONTH_PATTERN),
  paid: z.number().int().nonnegative().max(GOOGLE_APPS_MAXIMUM_MONTHLY_CALLS),
});
const githubRouteClaimsSchema = z.object({
  hid: identifierSchema,
  repositories: githubRouteRepositoriesSchema,
});
const telegramRouteClaimsSchema = z.object({
  hid: identifierSchema,
  iat: z.number().int().nonnegative().optional(),
  chats: telegramRouteChatsSchema,
});
const ingressResumeRoutesSchema = z.object({
  slack: slackRouteTeamsSchema.optional(),
  discord: discordRouteGuildsSchema.optional(),
  webhook: webhookRoutesSchema.optional(),
  github: githubRouteRepositoriesSchema.optional(),
  telegram: telegramRouteChatsSchema.optional(),
}) satisfies z.ZodType<IngressResumeRoutes>;
const SLACK_SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

const RemoteTokenFailureReason = Schema.Literals(["expired", "inactive"]);

export class RemoteTokenError extends Schema.TaggedError<RemoteTokenError>()("RemoteTokenError", {
  message: Schema.String,
  reason: Schema.optionalKey(RemoteTokenFailureReason),
}) {}

class RemoteSessionExpiredError extends Error {}

class JwtExpiredError extends Error {}

const isExpiry = (error: unknown) => error instanceof JwtExpiredError || error instanceof RemoteSessionExpiredError;

export class RemoteTokenUnavailableError extends Schema.TaggedError<RemoteTokenUnavailableError>()(
  "RemoteTokenUnavailableError",
  {
    message: Schema.String,
    hostId: Schema.String,
    sessionId: Schema.String,
    role: Schema.String,
    authEpoch: Schema.Number,
  },
) {}

const tokenError = (error: unknown) =>
  new RemoteTokenError({
    message: error instanceof Error ? error.message : "Remote token operation failed.",
    ...(isExpiry(error) ? { reason: "expired" as const } : {}),
  });
const tokenCall = <A>(operation: () => Promise<A>) => Effect.tryPromise({ try: operation, catch: tokenError });
const tokenDecode = <A>(operation: () => A) => Effect.try({ try: operation, catch: tokenError });

interface ParsedCompactJwt {
  readonly signingInput: string;
  readonly headerB64: string;
  readonly payloadB64: string;
  readonly signatureB64: string;
}

function splitCompactJwt(token: string): ParsedCompactJwt | null {
  const first = token.indexOf(".");
  if (first <= 0) return null;
  const second = token.indexOf(".", first + 1);
  if (second <= first + 1 || second >= token.length - 1) return null;
  if (token.indexOf(".", second + 1) !== -1) return null;
  const headerB64 = token.slice(0, first);
  const payloadB64 = token.slice(first + 1, second);
  const signatureB64 = token.slice(second + 1);
  if (
    !BASE64URL_PATTERN.test(headerB64) ||
    !BASE64URL_PATTERN.test(payloadB64) ||
    !BASE64URL_PATTERN.test(signatureB64)
  )
    return null;
  return { signingInput: token.slice(0, second), headerB64, payloadB64, signatureB64 };
}

function decodeBase64UrlJson(part: string): DynamicRecord | null {
  try {
    const parsed = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return isDynamicRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function validateJwtPayload(
  payload: DynamicRecord,
  audience: string,
  now: Date,
  requiredClaims?: readonly string[],
): DynamicRecord {
  const aud = payload.aud;
  if (aud !== audience && !(Array.isArray(aud) && aud.includes(audience))) throw new Error("Unexpected JWT audience.");
  const nowSeconds = Math.floor(now.getTime() / 1_000);
  if (requiredClaims) {
    for (const claim of requiredClaims) {
      if (payload[claim] === undefined) throw new Error(`Missing required JWT claim: ${claim}.`);
    }
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf) || payload.nbf > nowSeconds)
      throw new Error("JWT is not active yet.");
  }
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) throw new Error("Invalid JWT exp.");
    if (payload.exp <= nowSeconds) throw new JwtExpiredError("JWT expired.");
  }
  return payload;
}

interface Es256KeyEntry {
  readonly kid: string | undefined;
  readonly key: KeyObject;
}

function buildEs256Keys(jwks: JSONWebKeySet): Es256KeyEntry[] {
  const entries: Es256KeyEntry[] = [];
  for (const jwk of jwks.keys) {
    if (jwk.kty !== "EC" || jwk.crv !== "P-256") continue;
    if (typeof jwk.x !== "string" || typeof jwk.y !== "string") continue;
    if (jwk.alg !== undefined && jwk.alg !== "ES256") continue;
    if (jwk.use !== undefined && jwk.use !== "sig") continue;
    if (jwk.key_ops !== undefined && (!Array.isArray(jwk.key_ops) || !jwk.key_ops.includes("verify"))) continue;
    try {
      const publicJwk: JsonWebKey = { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
      const key = createPublicKey({ key: publicJwk, format: "jwk" });
      entries.push({ kid: typeof jwk.kid === "string" ? jwk.kid : undefined, key });
    } catch {}
  }
  return entries;
}

export function isHs256Jwt(token: string): boolean {
  const first = token.indexOf(".");
  if (first <= 0) return false;
  const headerB64 = token.slice(0, first);
  if (headerB64 === HS256_HEADER_B64) return true;
  if (!BASE64URL_PATTERN.test(headerB64)) return false;
  const header = decodeBase64UrlJson(headerB64);
  return header?.alg === "HS256";
}

export class RemoteTokenService {
  readonly #remoteTicketKey: RemoteJWKSet | null;
  #es256Keys: Es256KeyEntry[] = [];
  #es256KeysByKid = new Map<string, KeyObject[]>();
  #es256HeaderCache = new Map<string, string | undefined>();
  #lastJwksReloadAt = 0;
  #es256KeysLoadedAt = 0;
  #pendingJwksReload: Promise<void> | null = null;
  readonly #sessionSecretKey: KeyObject;
  readonly #signalId: string | null;
  readonly #turnSecretKey: KeyObject;
  readonly #turnHost: (hostId: string) => string;
  readonly #turnPort: number;
  readonly #turnTlsPort: number;
  readonly #iceServerTemplates = new Map<string, { stun: IceServer; turnUrls: string[] }>();
  readonly #validateResumeClaims: (claims: RemoteTicketClaims) => Effect.Effect<boolean, RemoteTokenUnavailableError>;
  readonly #validateSlackRoute: (hostId: string, teams: SlackRouteTeam[]) => Effect.Effect<string[], RemoteTokenError>;
  readonly #validateTelegramRoute: (
    hostId: string,
    chats: TelegramRouteChat[],
  ) => Effect.Effect<TelegramRouteChat[], RemoteTokenError>;
  readonly #linkTelegramChat: (
    botId: string,
    chatId: string,
    code: string,
  ) => Effect.Effect<TelegramLinkAnswer, RemoteTokenError>;
  readonly #validateDiscordRoute: (
    hostId: string,
    guilds: DiscordRouteGuild[],
  ) => Effect.Effect<string[], RemoteTokenError>;
  readonly #validateWebhookRoute: (hostId: string, routes: WebhookRoute[]) => Effect.Effect<string[], RemoteTokenError>;
  readonly #trustedResumeTokens = new Map<
    string,
    { expiresAt: number; hostId: string; sessionId: string; authEpoch: number }
  >();
  readonly #trustedResumeTokensByHost = new Map<string, Set<string>>();
  readonly #trustedResumeTokensBySession = new Map<string, Set<string>>();
  readonly #trustedByExpirySecond = new Map<number, Set<string>>();
  #earliestTrustedExpirySecond = Number.POSITIVE_INFINITY;
  #trusted: ((entry: TrustedResumeTokenEntry) => void) | null = null;
  #trustedResumeTokensPrunedAt = Number.NEGATIVE_INFINITY;
  #trustedResumeTokenOrder: MapIterator<string> | null = null;

  constructor(
    config: Pick<
      RemoteApiConfig,
      "ticketJwks" | "ticketJwksUrl" | "sessionSecret" | "turnSecret" | "turnPort" | "turnTlsPort" | "signalId"
    >,
    validateResumeClaims: (claims: RemoteTicketClaims) => Effect.Effect<boolean, RemoteTokenUnavailableError>,
    options: {
      turnHost: (hostId: string) => string;
      validateSlackRoute: (hostId: string, teams: SlackRouteTeam[]) => Effect.Effect<string[], RemoteTokenError>;
      validateTelegramRoute: (
        hostId: string,
        chats: TelegramRouteChat[],
      ) => Effect.Effect<TelegramRouteChat[], RemoteTokenError>;
      linkTelegramChat: (
        botId: string,
        chatId: string,
        code: string,
      ) => Effect.Effect<TelegramLinkAnswer, RemoteTokenError>;
      validateDiscordRoute: (hostId: string, guilds: DiscordRouteGuild[]) => Effect.Effect<string[], RemoteTokenError>;
      validateWebhookRoute: (hostId: string, routes: WebhookRoute[]) => Effect.Effect<string[], RemoteTokenError>;
    },
  ) {
    if (config.ticketJwks) {
      this.#remoteTicketKey = null;
      this.#loadEs256Keys(parseJwks(config.ticketJwks));
    } else {
      this.#remoteTicketKey = createRemoteJWKSet(new URL(config.ticketJwksUrl ?? invalidJwksConfiguration()));
    }
    this.#sessionSecretKey = createSecretKey(Buffer.from(config.sessionSecret, "utf8"));
    this.#signalId = config.signalId;
    this.#turnSecretKey = createSecretKey(Buffer.from(config.turnSecret, "utf8"));
    this.#turnHost = options.turnHost;
    this.#turnPort = config.turnPort;
    this.#turnTlsPort = config.turnTlsPort;
    this.#validateResumeClaims = validateResumeClaims;
    this.#validateSlackRoute = options.validateSlackRoute;
    this.#validateTelegramRoute = options.validateTelegramRoute;
    this.#linkTelegramChat = options.linkTelegramChat;
    this.#validateDiscordRoute = options.validateDiscordRoute;
    this.#validateWebhookRoute = options.validateWebhookRoute;
  }

  #loadEs256Keys(jwks: JSONWebKeySet): void {
    const entries = buildEs256Keys(jwks);
    const byKid = new Map<string, KeyObject[]>();
    for (const entry of entries) {
      if (entry.kid === undefined) continue;
      const list = byKid.get(entry.kid);
      if (list) list.push(entry.key);
      else byKid.set(entry.kid, [entry.key]);
    }
    this.#es256Keys = entries;
    this.#es256KeysByKid = byKid;
  }

  #matchingEs256Keys(kid: string | undefined): KeyObject[] {
    if (kid !== undefined) {
      const exact = this.#es256KeysByKid.get(kid);
      if (exact && exact.length > 0) return exact;
      return this.#es256Keys.filter((entry) => entry.kid === undefined).map((entry) => entry.key);
    }
    return this.#es256Keys.map((entry) => entry.key);
  }

  #verifyEs256Local(
    parts: ParsedCompactJwt,
    kid: string | undefined,
    signatureBytes: Buffer,
    audience: string,
    now: Date,
    requiredClaims?: readonly string[],
  ): DynamicRecord | null {
    const keys = this.#matchingEs256Keys(kid);
    if (keys.length === 0) return null;
    const data = Buffer.from(parts.signingInput, "ascii");
    for (const key of keys) {
      if (verifySignature("sha256", data, { key, dsaEncoding: "ieee-p1363" }, signatureBytes)) {
        const payload = decodeBase64UrlJson(parts.payloadB64);
        if (!payload) throw new Error("Invalid JWT payload.");
        return validateJwtPayload(payload, audience, now, requiredClaims);
      }
    }
    return null;
  }

  #parseEs256HeaderKid(headerB64: string): { ok: true; kid: string | undefined } | { ok: false; message: string } {
    if (this.#es256HeaderCache.has(headerB64)) return { ok: true, kid: this.#es256HeaderCache.get(headerB64) };
    const header = decodeBase64UrlJson(headerB64);
    if (header?.alg !== "ES256" || header.crit !== undefined) return { ok: false, message: "Unsupported JWT header." };
    const kid = header.kid;
    if (kid !== undefined && typeof kid !== "string") return { ok: false, message: "Invalid JWT kid." };
    if (this.#es256HeaderCache.size >= ES256_HEADER_CACHE_LIMIT) this.#es256HeaderCache.clear();
    this.#es256HeaderCache.set(headerB64, kid);
    return { ok: true, kid };
  }

  #es256KeysStale(nowMs = Date.now()): boolean {
    return (
      this.#remoteTicketKey !== null &&
      (this.#es256Keys.length === 0 || nowMs - this.#es256KeysLoadedAt >= JWKS_CACHE_MAX_AGE_MS)
    );
  }

  #reloadRemoteJwks(remote: RemoteJWKSet): Promise<void> {
    const active = this.#pendingJwksReload;
    if (active) return active;
    const nowMs = Date.now();
    if (!this.#es256KeysStale(nowMs) && nowMs - this.#lastJwksReloadAt < JWKS_RELOAD_COOLDOWN_MS)
      return Promise.reject(new Error("Signature verification failed."));
    this.#lastJwksReloadAt = nowMs;
    const reload = (async () => {
      await remote.reload();
      const jwks = remote.jwks();
      if (!jwks) throw new Error("Ticket JWKS did not load.");
      this.#loadEs256Keys(parseJwks(JSON.stringify(jwks)));
      this.#es256KeysLoadedAt = Date.now();
    })().finally(() => {
      if (this.#pendingJwksReload === reload) this.#pendingJwksReload = null;
    });
    this.#pendingJwksReload = reload;
    return reload;
  }

  #verifyEs256Jwt(
    token: string,
    audience: string,
    now: Date,
    requiredClaims?: readonly string[],
  ): Effect.Effect<DynamicRecord, RemoteTokenError> {
    const parts = splitCompactJwt(token);
    if (!parts) return Effect.fail(new RemoteTokenError({ message: "Invalid compact JWS." }));
    const parsedHeader = this.#parseEs256HeaderKid(parts.headerB64);
    if (!parsedHeader.ok) return Effect.fail(new RemoteTokenError({ message: parsedHeader.message }));
    const kid = parsedHeader.kid;
    const signatureBytes = Buffer.from(parts.signatureB64, "base64url");
    if (signatureBytes.length !== 64) return Effect.fail(new RemoteTokenError({ message: "Invalid ES256 signature." }));
    const remote = this.#remoteTicketKey;
    if (!this.#es256KeysStale()) {
      try {
        const verified = this.#verifyEs256Local(parts, kid, signatureBytes, audience, now, requiredClaims);
        if (verified) return Effect.succeed(verified);
      } catch (error) {
        return Effect.fail(tokenError(error));
      }
    }
    if (!remote) return Effect.fail(new RemoteTokenError({ message: "Signature verification failed." }));
    return tokenCall(async () => {
      await this.#reloadRemoteJwks(remote);
      const verified = this.#verifyEs256Local(parts, kid, signatureBytes, audience, now, requiredClaims);
      if (!verified) throw new Error("Signature verification failed.");
      return verified;
    });
  }

  #signHs256Jwt(
    payload: ReturnType<typeof sessionClaims> & {
      jti: string;
      iat: number;
      aud: string;
      exp: number;
      routes?: IngressResumeRoutes;
    },
  ): string {
    const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const signingInput = `${HS256_HEADER_B64}.${payloadB64}`;
    const signature = createHmac("sha256", this.#sessionSecretKey).update(signingInput).digest("base64url");
    return `${signingInput}.${signature}`;
  }

  #verifyHs256Jwt(token: string, audience: string, now: Date, requiredClaims?: readonly string[]): DynamicRecord {
    const parts = splitCompactJwt(token);
    if (!parts) throw new Error("Invalid compact JWS.");
    const expected = createHmac("sha256", this.#sessionSecretKey).update(parts.signingInput).digest();
    const actual = Buffer.from(parts.signatureB64, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw new Error("Signature verification failed.");
    if (parts.headerB64 !== HS256_HEADER_B64) {
      const header = decodeBase64UrlJson(parts.headerB64);
      if (header?.alg !== "HS256" || header.crit !== undefined) throw new Error("Unsupported JWT header.");
    }
    const payload = decodeBase64UrlJson(parts.payloadB64);
    if (!payload) throw new Error("Invalid JWT payload.");
    return validateJwtPayload(payload, audience, now, requiredClaims);
  }

  readonly initialize = Effect.fn("RemoteTokens.initialize")(() =>
    Effect.gen({ self: this }, function* () {
      const key = this.#remoteTicketKey;
      if (!key) return;
      yield* tokenCall(() => key.reload());
      const jwks = key.jwks();
      if (!jwks) return yield* new RemoteTokenError({ message: "Ticket JWKS did not load." });
      const parsed = yield* tokenDecode(() => parseJwks(JSON.stringify(jwks)));
      this.#loadEs256Keys(parsed);
      const loadedAt = Date.now();
      this.#es256KeysLoadedAt = loadedAt;
      this.#lastJwksReloadAt = loadedAt;
    }),
  );

  verifyTicketSync(
    token: string,
    now = new Date(),
  ): { ok: true; claims: RemoteTicketClaims } | { ok: false; error: RemoteTokenError } | "async" {
    if (this.#es256KeysStale()) return "async";
    const parts = splitCompactJwt(token);
    if (!parts) return { ok: false, error: new RemoteTokenError({ message: "Invalid compact JWS." }) };
    const parsedHeader = this.#parseEs256HeaderKid(parts.headerB64);
    if (!parsedHeader.ok) return { ok: false, error: new RemoteTokenError({ message: parsedHeader.message }) };
    const kid = parsedHeader.kid;
    const signatureBytes = Buffer.from(parts.signatureB64, "base64url");
    if (signatureBytes.length !== 64)
      return { ok: false, error: new RemoteTokenError({ message: "Invalid ES256 signature." }) };
    try {
      const payload = this.#verifyEs256Local(parts, kid, signatureBytes, REMOTE_TICKET_AUDIENCE, now);
      if (payload) return { ok: true, claims: decodeTicketClaims(payload, now, this.#signalId) };
    } catch (error) {
      return { ok: false, error: tokenError(error) };
    }
    if (this.#remoteTicketKey) return "async";
    return { ok: false, error: new RemoteTokenError({ message: "Signature verification failed." }) };
  }

  verifyTrustedResumeSync(token: string, now = new Date()): RemoteTicketClaims | "async" {
    this.#pruneTrustedResumeTokensOnSchedule(Math.floor(now.getTime() / 1_000));
    try {
      const payload = this.#verifyHs256Jwt(token, RESUME_AUDIENCE, now);
      const claims = decodeTicketClaims(payload, now, this.#signalId, RESUME_AUDIENCE);
      return this.#trustedResumeTokens.has(claims.jti) ? claims : "async";
    } catch {
      return "async";
    }
  }

  issueResumeTokenSync(claims: RemoteTicketClaims, nowSeconds = Math.floor(Date.now() / 1_000)): string {
    const jti = randomUUID();
    const expiresAt = Math.min(claims.sessionExpiresAt, nowSeconds + RESUME_TTL_SECONDS);
    const token = this.#signHs256Jwt({
      ...sessionClaims(claims),
      jti,
      iat: nowSeconds,
      aud: RESUME_AUDIENCE,
      exp: expiresAt,
    });
    this.#trustResumeToken({ ...claims, jti, iat: nowSeconds, exp: expiresAt });
    return token;
  }

  readonly verifyTicket = Effect.fn("RemoteTokens.verifyTicket")((token: string, now = new Date()) =>
    this.#verifyEs256Jwt(token, REMOTE_TICKET_AUDIENCE, now).pipe(
      Effect.flatMap((payload) => tokenDecode(() => decodeTicketClaims(payload, now, this.#signalId))),
    ),
  );

  readonly verifyWatchTicket = Effect.fn("RemoteTokens.verifyWatchTicket")((token: string, now = new Date()) =>
    Effect.gen({ self: this }, function* () {
      const payload = yield* this.#verifyEs256Jwt(token, WATCH_TICKET_AUDIENCE, now, ["exp", "iat", "jti"]);
      const claims = yield* tokenDecode(() => watchTicketClaimsSchema.parse(payload));
      if (this.#signalId && claims.signal !== undefined && claims.signal !== this.#signalId)
        return yield* new RemoteTokenError({ message: "The ticket belongs to another Signal." });
      if (
        claims.iat > Math.floor(now.getTime() / 1_000) + 60 ||
        claims.exp <= claims.iat ||
        claims.exp - claims.iat > WATCH_TICKET_TTL_SECONDS
      )
        return yield* new RemoteTokenError({ message: "The watch ticket timestamps are invalid." });
      return claims;
    }),
  );

  readonly verifySlackRoute = Effect.fn("RemoteTokens.verifySlackRoute")(
    (token: string, hostId: string, now = new Date()) =>
      Effect.gen({ self: this }, function* () {
        const payload = yield* this.#verifyEs256Jwt(token, SLACK_ROUTE_AUDIENCE, now, ["exp"]);
        const claims = yield* tokenDecode(() => slackRouteClaimsSchema.parse(payload));
        if (claims.hid !== hostId)
          return yield* new RemoteTokenError({ message: "The Slack route belongs to another host." });
        return { teams: claims.teams, issuedAt: claims.iat };
      }),
  );

  readonly validateSlackRoute = Effect.fn("RemoteTokens.validateSlackRoute")(
    (hostId: string, teams: SlackRouteTeam[]) => this.#validateSlackRoute(hostId, teams),
  );

  readonly verifyDiscordRoute = Effect.fn("RemoteTokens.verifyDiscordRoute")(
    (token: string, hostId: string, now = new Date()) =>
      Effect.gen({ self: this }, function* () {
        const payload = yield* this.#verifyEs256Jwt(token, DISCORD_ROUTE_AUDIENCE, now, ["exp"]);
        const claims = yield* tokenDecode(() => discordRouteClaimsSchema.parse(payload));
        if (claims.hid !== hostId)
          return yield* new RemoteTokenError({ message: "The Discord route belongs to another host." });
        return { guilds: claims.guilds, issuedAt: claims.iat };
      }),
  );

  readonly validateDiscordRoute = Effect.fn("RemoteTokens.validateDiscordRoute")(
    (hostId: string, guilds: DiscordRouteGuild[]) => this.#validateDiscordRoute(hostId, guilds),
  );

  readonly verifyWebhookRoute = Effect.fn("RemoteTokens.verifyWebhookRoute")(
    (token: string, hostId: string, now = new Date()) =>
      Effect.gen({ self: this }, function* () {
        const payload = yield* this.#verifyEs256Jwt(token, WEBHOOK_ROUTE_AUDIENCE, now, ["exp"]);
        const claims = yield* tokenDecode(() => webhookRouteClaimsSchema.parse(payload));
        if (claims.hid !== hostId)
          return yield* new RemoteTokenError({ message: "The webhook route belongs to another host." });
        return { routes: claims.routes, issuedAt: claims.iat };
      }),
  );

  readonly verifyGoogleAppsReceipt = Effect.fn("RemoteTokens.verifyGoogleAppsReceipt")(
    (token: string, hostId: string, month: string, now = new Date()) =>
      Effect.gen({ self: this }, function* () {
        const payload = yield* this.#verifyEs256Jwt(token, GOOGLE_APPS_RECEIPT_AUDIENCE, now, ["exp"]);
        const claims = yield* tokenDecode(() => googleAppsReceiptClaimsSchema.parse(payload));
        if (claims.hid !== hostId || claims.month !== month)
          return yield* new RemoteTokenError({ message: "The Google apps receipt belongs to another host or month." });
        return claims.paid;
      }),
  );

  readonly validateWebhookRoute = Effect.fn("RemoteTokens.validateWebhookRoute")(
    (hostId: string, routes: WebhookRoute[]) => this.#validateWebhookRoute(hostId, routes),
  );

  readonly verifyGitHubRoute = Effect.fn("RemoteTokens.verifyGitHubRoute")(
    (token: string, hostId: string, now = new Date()) =>
      Effect.gen({ self: this }, function* () {
        const payload = yield* this.#verifyEs256Jwt(token, GITHUB_ROUTE_AUDIENCE, now, ["exp"]);
        const claims = yield* tokenDecode(() => githubRouteClaimsSchema.parse(payload));
        if (claims.hid !== hostId)
          return yield* new RemoteTokenError({ message: "The GitHub route belongs to another host." });
        return { repositories: claims.repositories satisfies GitHubRouteRepository[] };
      }),
  );

  readonly verifyTelegramRoute = Effect.fn("RemoteTokens.verifyTelegramRoute")(
    (token: string, hostId: string, now = new Date()) =>
      Effect.gen({ self: this }, function* () {
        const payload = yield* this.#verifyEs256Jwt(token, TELEGRAM_ROUTE_AUDIENCE, now, ["exp"]);
        const claims = yield* tokenDecode(() => telegramRouteClaimsSchema.parse(payload));
        if (claims.hid !== hostId)
          return yield* new RemoteTokenError({ message: "The Telegram route belongs to another host." });
        return { chats: claims.chats, issuedAt: claims.iat };
      }),
  );

  readonly validateTelegramRoute = Effect.fn("RemoteTokens.validateTelegramRoute")(
    (hostId: string, chats: TelegramRouteChat[]) => this.#validateTelegramRoute(hostId, chats),
  );

  readonly linkTelegramChat = Effect.fn("RemoteTokens.linkTelegramChat")(
    (botId: string, chatId: string, code: string) => this.#linkTelegramChat(botId, chatId, code),
  );

  readonly validateClaims = Effect.fn("RemoteTokens.validateClaims")((claims: RemoteTicketClaims) =>
    this.#validateResumeClaims(claims),
  );

  readonly verifyResumeToken = Effect.fn("RemoteTokens.verifyResumeToken")((token: string, now = new Date()) =>
    Effect.gen({ self: this }, function* () {
      this.#pruneTrustedResumeTokensOnSchedule(Math.floor(now.getTime() / 1_000));
      const current = yield* Effect.gen({ self: this }, function* () {
        const payload = yield* tokenDecode(() => this.#verifyHs256Jwt(token, RESUME_AUDIENCE, now));
        const claims = yield* tokenDecode(() => decodeTicketClaims(payload, now, this.#signalId, RESUME_AUDIENCE));
        if (this.#trustedResumeTokens.has(claims.jti)) return claims;
        if (!(yield* this.validateClaims(claims)))
          return yield* new RemoteTokenError({ message: "The remote session is not active.", reason: "inactive" });
        this.#trustResumeToken(claims);
        return claims;
      }).pipe(Effect.result);
      if (Result.isSuccess(current)) return current.success;
      const stale = yield* this.#verifyStaleResumeToken(token, now).pipe(Effect.result);
      if (Result.isFailure(stale) || !(yield* this.validateClaims(stale.success))) return yield* current.failure;
      return stale.success;
    }),
  );

  readonly verifyContinuity = Effect.fn("RemoteTokens.verifyContinuity")(
    (token: string, ticket: RemoteTicketClaims, now = new Date()) =>
      tokenDecode(() => {
        const parts = splitCompactJwt(token);
        if (!parts) return false;
        const rawPayload = decodeBase64UrlJson(parts.payloadB64);
        const expiresAt = rawPayload?.exp;
        if (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt)) return false;
        const nowSeconds = Math.floor(now.getTime() / 1_000);
        if (nowSeconds - expiresAt > MAXIMUM_STALE_RESUME_SECONDS) return false;
        const payload = this.#verifyHs256Jwt(
          token,
          RESUME_AUDIENCE,
          expiresAt > nowSeconds ? now : new Date((expiresAt - 1) * 1_000),
        );
        const previous = decodeTicketClaims(payload, now, null, RESUME_AUDIENCE);
        return (
          previous.iat <= nowSeconds &&
          previous.sessionId === ticket.sessionId &&
          previous.hostId === ticket.hostId &&
          previous.userId === ticket.userId &&
          previous.membershipId === ticket.membershipId &&
          previous.authEpoch === ticket.authEpoch &&
          previous.clientPublicKey === ticket.clientPublicKey
        );
      }).pipe(Effect.orElseSucceed(() => false)),
  );

  readonly issueResumeToken = Effect.fn("RemoteTokens.issueResumeToken")(
    (claims: RemoteTicketClaims, nowSeconds = Math.floor(Date.now() / 1_000)) =>
      tokenDecode(() => this.issueResumeTokenSync(claims, nowSeconds)),
  );

  readonly issueIngressResumeToken = Effect.fn("RemoteTokens.issueIngressResumeToken")(
    (claims: RemoteTicketClaims, routes: IngressResumeRoutes, nowSeconds = Math.floor(Date.now() / 1_000)) =>
      tokenDecode(() => {
        const expiresAt = Math.min(claims.sessionExpiresAt, nowSeconds + INGRESS_RESUME_TTL_SECONDS);
        const token = this.#signHs256Jwt({
          ...sessionClaims(claims),
          routes,
          jti: randomUUID(),
          iat: nowSeconds,
          aud: INGRESS_RESUME_AUDIENCE,
          exp: expiresAt,
        });
        return { token, expiresAt };
      }),
  );

  readonly verifyIngressResumeToken = Effect.fn("RemoteTokens.verifyIngressResumeToken")(
    (token: string, now = new Date()) =>
      tokenDecode(() => {
        const payload = this.#verifyHs256Jwt(token, INGRESS_RESUME_AUDIENCE, now, ["exp", "iat", "jti"]);
        const claims = decodeTicketClaims(payload, now, this.#signalId, INGRESS_RESUME_AUDIENCE);
        const routes = ingressResumeRoutesSchema.parse(payload.routes);
        return { claims, routes };
      }),
  );

  revokeHost(hostId: string, authEpoch: number): void {
    const byHost = this.#trustedResumeTokensByHost.get(hostId);
    if (!byHost) return;
    for (const jti of [...byHost]) {
      const token = this.#trustedResumeTokens.get(jti);
      if (token && token.authEpoch < authEpoch) this.#deleteTrustedResumeToken(jti);
    }
  }

  revokeSession(sessionId: string): void {
    const bySession = this.#trustedResumeTokensBySession.get(sessionId);
    if (!bySession) return;
    for (const jti of [...bySession]) this.#deleteTrustedResumeToken(jti);
  }

  revokeRefusedTrust(refused: (token: TrustedResumeTokenEntry[1]) => boolean): void {
    for (const [jti, token] of this.#trustedResumeTokens) if (refused(token)) this.#deleteTrustedResumeToken(jti);
  }

  #trustResumeToken(claims: RemoteTicketClaims): void {
    const token = {
      expiresAt: claims.exp,
      hostId: claims.hostId,
      sessionId: claims.sessionId,
      authEpoch: claims.authEpoch,
    };
    this.#pruneTrustedResumeTokensOnSchedule(Math.floor(Date.now() / 1_000));
    this.#setTrustedResumeToken(claims.jti, token);
    this.#trusted?.([claims.jti, token]);
  }

  #setTrustedResumeToken(jti: string, token: TrustedResumeTokenEntry[1]): void {
    while (this.#trustedResumeTokens.size >= MAXIMUM_TRUSTED_RESUME_TOKENS) {
      const oldest = this.#oldestTrustedResumeToken();
      if (!oldest) break;
      this.#deleteTrustedResumeToken(oldest);
    }
    this.#addTrustedResumeToken(jti, token);
  }

  #addTrustedResumeToken(jti: string, token: TrustedResumeTokenEntry[1]): void {
    const existing = this.#trustedResumeTokens.get(jti);
    if (existing) this.#unindexTrustedResumeToken(jti, existing);
    this.#trustedResumeTokens.set(jti, token);
    let byHost = this.#trustedResumeTokensByHost.get(token.hostId);
    if (!byHost) {
      byHost = new Set();
      this.#trustedResumeTokensByHost.set(token.hostId, byHost);
    }
    byHost.add(jti);
    let bySession = this.#trustedResumeTokensBySession.get(token.sessionId);
    if (!bySession) {
      bySession = new Set();
      this.#trustedResumeTokensBySession.set(token.sessionId, bySession);
    }
    bySession.add(jti);
    let bySecond = this.#trustedByExpirySecond.get(token.expiresAt);
    if (!bySecond) {
      bySecond = new Set();
      this.#trustedByExpirySecond.set(token.expiresAt, bySecond);
    }
    bySecond.add(jti);
    if (token.expiresAt < this.#earliestTrustedExpirySecond) this.#earliestTrustedExpirySecond = token.expiresAt;
  }

  #deleteTrustedResumeToken(jti: string): void {
    const existing = this.#trustedResumeTokens.get(jti);
    if (!existing) return;
    this.#trustedResumeTokens.delete(jti);
    this.#unindexTrustedResumeToken(jti, existing);
  }

  #unindexTrustedResumeToken(jti: string, token: TrustedResumeTokenEntry[1]): void {
    const byHost = this.#trustedResumeTokensByHost.get(token.hostId);
    if (byHost) {
      byHost.delete(jti);
      if (byHost.size === 0) this.#trustedResumeTokensByHost.delete(token.hostId);
    }
    const bySession = this.#trustedResumeTokensBySession.get(token.sessionId);
    if (bySession) {
      bySession.delete(jti);
      if (bySession.size === 0) this.#trustedResumeTokensBySession.delete(token.sessionId);
    }
    const bySecond = this.#trustedByExpirySecond.get(token.expiresAt);
    if (bySecond) {
      bySecond.delete(jti);
      if (bySecond.size === 0) this.#trustedByExpirySecond.delete(token.expiresAt);
    }
  }

  #oldestTrustedResumeToken(): string | undefined {
    const next = this.#trustedResumeTokenOrder?.next();
    if (next && !next.done) return next.value;
    this.#trustedResumeTokenOrder = this.#trustedResumeTokens.keys();
    return this.#trustedResumeTokenOrder.next().value;
  }

  exportTrustedResumeTokenIterable(): Iterable<TrustedResumeTokenEntry> {
    this.#pruneTrustedResumeTokens();
    return this.#trustedResumeTokens;
  }

  importTrustedResumeTokens(
    entries: readonly TrustedResumeTokenEntry[],
    refused: (entry: TrustedResumeTokenEntry[1]) => boolean,
  ): number {
    const nowSeconds = Math.floor(Date.now() / 1_000);
    this.#pruneTrustedResumeTokensOnSchedule(nowSeconds);
    let imported = 0;
    for (const [jti, token] of entries) {
      if (token.expiresAt <= nowSeconds || refused(token) || this.#trustedResumeTokens.has(jti)) continue;
      this.#setTrustedResumeToken(jti, { ...token });
      imported += 1;
    }
    return imported;
  }

  onTrustedResumeToken(listener: ((entry: TrustedResumeTokenEntry) => void) | null): void {
    this.#trusted = listener;
  }

  #pruneTrustedResumeTokensOnSchedule(nowSeconds: number): void {
    const interval =
      this.#trustedResumeTokens.size >= MAXIMUM_TRUSTED_RESUME_TOKENS
        ? FULL_TRUSTED_RESUME_PRUNE_SECONDS
        : TRUSTED_RESUME_PRUNE_SECONDS;
    if (nowSeconds >= this.#trustedResumeTokensPrunedAt && nowSeconds - this.#trustedResumeTokensPrunedAt < interval)
      return;
    this.#pruneTrustedResumeTokens(nowSeconds);
  }

  #pruneTrustedResumeTokens(nowSeconds = Math.floor(Date.now() / 1_000)): void {
    this.#trustedResumeTokensPrunedAt = nowSeconds;
    if (this.#trustedResumeTokens.size === 0) {
      this.#earliestTrustedExpirySecond = Number.POSITIVE_INFINITY;
      return;
    }
    if (this.#earliestTrustedExpirySecond > nowSeconds) return;
    const span = nowSeconds - this.#earliestTrustedExpirySecond;
    if (span <= 3_600) {
      for (let second = this.#earliestTrustedExpirySecond; second <= nowSeconds; second += 1) {
        const bucket = this.#trustedByExpirySecond.get(second);
        if (!bucket) continue;
        for (const jti of bucket) this.#deleteTrustedResumeToken(jti);
      }
      this.#earliestTrustedExpirySecond =
        this.#trustedResumeTokens.size === 0 ? Number.POSITIVE_INFINITY : nowSeconds + 1;
      return;
    }
    let nextEarliest = Number.POSITIVE_INFINITY;
    for (const [second, bucket] of this.#trustedByExpirySecond) {
      if (second <= nowSeconds) {
        for (const jti of bucket) this.#deleteTrustedResumeToken(jti);
      } else if (second < nextEarliest) {
        nextEarliest = second;
      }
    }
    this.#earliestTrustedExpirySecond = nextEarliest;
  }

  readonly #verifyStaleResumeToken = Effect.fn("RemoteTokens.verifyStaleResumeToken")((token: string, now: Date) =>
    tokenDecode(() => {
      const parts = splitCompactJwt(token);
      if (!parts) throw new Error("The resume token cannot be renewed.");
      const rawPayload = decodeBase64UrlJson(parts.payloadB64);
      const expiresAt = rawPayload?.exp;
      if (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt))
        throw new Error("The resume token cannot be renewed.");
      const nowSeconds = Math.floor(now.getTime() / 1_000);
      if (expiresAt > nowSeconds || nowSeconds - expiresAt > MAXIMUM_STALE_RESUME_SECONDS)
        throw new Error("The resume token cannot be renewed.");
      const payload = this.#verifyHs256Jwt(token, RESUME_AUDIENCE, new Date((expiresAt - 1) * 1_000));
      const claims = decodeTicketClaims(payload, now, this.#signalId, RESUME_AUDIENCE);
      if (claims.iat > nowSeconds || claims.exp <= claims.iat)
        throw new Error("The resume token timestamps are invalid.");
      return claims;
    }),
  );

  iceServers(claims: RemoteTicketClaims, nowSeconds = Math.floor(Date.now() / 1_000)): IceServer[] {
    const expiration = Math.min(claims.sessionExpiresAt, nowSeconds + SIGNAL_TURN_CREDENTIAL_TTL_SECONDS);
    if (expiration <= nowSeconds) throw new Error("The remote session has expired.");
    const username = `${expiration}:${claims.sessionId}`;
    const credential = createHmac("sha1", this.#turnSecretKey).update(username).digest("base64");
    const host = this.#turnHost(claims.hostId);
    let template = this.#iceServerTemplates.get(host);
    if (!template) {
      template = {
        stun: { urls: `stun:${host}:${this.#turnPort}` },
        turnUrls: [
          `turn:${host}:${this.#turnPort}?transport=udp`,
          `turn:${host}:${this.#turnPort}?transport=tcp`,
          `turns:${host}:${this.#turnTlsPort}?transport=tcp`,
        ],
      };
      this.#iceServerTemplates.set(host, template);
    }
    return [
      template.stun,
      {
        urls: template.turnUrls,
        username,
        credential,
      },
    ];
  }
}

export function verifySlackSignature(
  body: Uint8Array,
  timestamp: string,
  signature: string,
  secret: string | KeyObject,
  now = Date.now(),
): boolean {
  if (!/^[0-9]{1,12}$/u.test(timestamp)) return false;
  if (Math.abs(now / 1_000 - Number(timestamp)) > SLACK_SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:`).update(body).digest("hex")}`;
  const actualBytes = Buffer.from(signature);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

export function verifyGitHubSignature(body: Uint8Array, signature: string, secret: string | KeyObject): boolean {
  const expected = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const actualBytes = Buffer.from(signature.toLowerCase());
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

interface TelegramChatLink {
  hostId: string;
  linkedAt: number;
}

export const TELEGRAM_LINK_REFUSALS = ["telegram_chat_taken", "telegram_chat_limit", "telegram_link_invalid"] as const;

export type TelegramLinkRefusal = (typeof TELEGRAM_LINK_REFUSALS)[number];

export type TelegramLinkAnswer = TelegramChatLink | TelegramLinkRefusal | null;

export function telegramWebhookSecret(webhookSecret: string, botId: string): string {
  return createHmac("sha256", webhookSecret).update(`telegram-webhook:${botId}`).digest("base64url");
}

export function verifyTelegramWebhookSecret(actual: string, expected: string): boolean {
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

export interface TelegramFileGrant {
  botId: string;
  filePath: string;
}

export interface TelegramUploadGrant {
  botId: string;
  chatId: number;
  fileName: string;
  messageThreadId?: number;
  replyParameters?: TelegramReplyParameters;
}

const telegramFileGrantSchema = z.object({
  botId: z.string().regex(TELEGRAM_BOT_ID_PATTERN),
  filePath: z.string().min(1).max(1_024),
  exp: z.int(),
});
const telegramUploadGrantSchema = z.object({
  botId: z.string().regex(TELEGRAM_BOT_ID_PATTERN),
  chatId: z.int(),
  fileName: z.string().min(1).max(255),
  messageThreadId: z.int().positive().optional(),
  replyParameters: z
    .object({ message_id: z.int().positive(), allow_sending_without_reply: z.boolean().optional() })
    .optional(),
  exp: z.int(),
  nonce: z.string().min(1).max(64),
});

export class TelegramFileTokens {
  readonly #fileKey: Buffer;
  readonly #uploadKey: Buffer;
  readonly #usedUploads = new Map<string, number>();

  constructor(sessionSecret: string) {
    this.#fileKey = createHmac("sha256", sessionSecret).update("openbot-telegram-file-token").digest();
    this.#uploadKey = createHmac("sha256", sessionSecret).update("openbot-telegram-upload-token").digest();
  }

  issueFile(grant: TelegramFileGrant, nowSeconds = Math.floor(Date.now() / 1_000)): string {
    return signGrant(this.#fileKey, { ...grant, exp: nowSeconds + TELEGRAM_FILE_TOKEN_TTL_SECONDS });
  }

  verifyFile(token: string, nowSeconds = Math.floor(Date.now() / 1_000)): TelegramFileGrant | null {
    const claims = verifyGrant(this.#fileKey, token, telegramFileGrantSchema);
    if (!claims || claims.exp <= nowSeconds) return null;
    return { botId: claims.botId, filePath: claims.filePath };
  }

  issueUpload(grant: TelegramUploadGrant, nowSeconds = Math.floor(Date.now() / 1_000)): string {
    return signGrant(this.#uploadKey, {
      ...grant,
      exp: nowSeconds + TELEGRAM_FILE_TOKEN_TTL_SECONDS,
      nonce: randomUUID(),
    });
  }

  consumeUpload(token: string, nowSeconds = Math.floor(Date.now() / 1_000)): TelegramUploadGrant | null {
    for (const [nonce, expiresAt] of this.#usedUploads) {
      if (expiresAt > nowSeconds) break;
      this.#usedUploads.delete(nonce);
    }
    const claims = verifyGrant(this.#uploadKey, token, telegramUploadGrantSchema);
    if (!claims || claims.exp <= nowSeconds || this.#usedUploads.has(claims.nonce)) return null;
    const { exp, nonce, ...grant } = claims;
    this.#usedUploads.set(nonce, exp);
    return grant;
  }
}

function signGrant(
  key: Buffer,
  claims: (TelegramFileGrant | TelegramUploadGrant) & { exp: number; nonce?: string },
): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

function verifyGrant<S extends z.ZodType>(key: Buffer, token: string, schema: S): z.output<S> | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const actualBytes = Buffer.from(signature);
  const expectedBytes = Buffer.from(createHmac("sha256", key).update(payload).digest("base64url"));
  if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(payload, "base64url").toString());
  } catch {
    return null;
  }
  const claims = schema.safeParse(value);
  return claims.success ? claims.data : null;
}

export function verifyWebhookSignature(
  body: string,
  timestamp: string,
  signature: string,
  secret: string | KeyObject,
  now = Date.now(),
): boolean {
  const timestampSeconds = Number(timestamp);
  if (!Number.isSafeInteger(timestampSeconds) || Math.abs(now - timestampSeconds * 1_000) > 5 * 60_000) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("base64url");
  const actualBytes = Buffer.from(signature);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

export function signServiceRequest(body: string, timestamp: string, secret: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("base64url");
}

function parseJwks(value: string): JSONWebKeySet {
  return jwksSchema.parse(JSON.parse(value));
}

function sessionClaims(claims: RemoteTicketClaims) {
  return {
    sessionId: claims.sessionId,
    hostId: claims.hostId,
    userId: claims.userId,
    membershipId: claims.membershipId,
    role: claims.role,
    authEpoch: claims.authEpoch,
    protocolMinimum: claims.protocolMinimum,
    protocolMaximum: claims.protocolMaximum,
    sessionExpiresAt: claims.sessionExpiresAt,
    ...(claims.clientPublicKey ? { clientPublicKey: claims.clientPublicKey } : {}),
    ...(claims.peerHostId ? { peerHostId: claims.peerHostId } : {}),
    ...(claims.signal ? { signal: claims.signal } : {}),
  };
}

export function isIngressResumeToken(token: string): boolean {
  const parts = splitCompactJwt(token);
  if (!parts) return false;
  return decodeBase64UrlJson(parts.payloadB64)?.aud === INGRESS_RESUME_AUDIENCE;
}

function readBoundedString(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max) throw new Error("Invalid string claim.");
  return value;
}

function readOptionalBoundedString(value: unknown, max: number): string | undefined {
  if (value === undefined) return undefined;
  return readBoundedString(value, max);
}

function readNonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid integer claim.");
  return value;
}

function decodeTicketClaims(
  value: unknown,
  now: Date,
  signalId: string | null,
  expectedAudience = REMOTE_TICKET_AUDIENCE,
): RemoteTicketClaims {
  if (!isDynamicRecord(value)) throw new Error("Invalid ticket claims.");
  if (value.aud !== expectedAudience) throw new Error("Invalid ticket audience.");
  const jti = readBoundedString(value.jti, 256);
  const sessionId = readBoundedString(value.sessionId, 256);
  const hostId = readBoundedString(value.hostId, 256);
  const userId = readBoundedString(value.userId, 256);
  const membershipId = readBoundedString(value.membershipId, 256);
  const role = asTicketRole(value.role);
  if (!role) throw new Error("Invalid ticket role.");
  const authEpoch = readNonNegativeInt(value.authEpoch);
  const protocolMinimum = readNonNegativeInt(value.protocolMinimum);
  const protocolMaximum = readNonNegativeInt(value.protocolMaximum);
  const sessionExpiresAt = readNonNegativeInt(value.sessionExpiresAt);
  const clientPublicKey = readOptionalBoundedString(value.clientPublicKey, 8_192);
  const peerHostId = readOptionalBoundedString(value.peerHostId, 256);
  const signal = readOptionalBoundedString(value.signal, 64);
  const googleMcpDailyUnitsRaw = value.googleMcpDailyUnits;
  let googleMcpDailyUnits: number | undefined;
  if (googleMcpDailyUnitsRaw !== undefined) {
    if (
      typeof googleMcpDailyUnitsRaw !== "number" ||
      !Number.isSafeInteger(googleMcpDailyUnitsRaw) ||
      googleMcpDailyUnitsRaw < 1 ||
      googleMcpDailyUnitsRaw > GOOGLE_MCP_MAXIMUM_DAILY_UNITS
    )
      throw new Error("Invalid Google MCP daily units.");
    googleMcpDailyUnits = googleMcpDailyUnitsRaw;
  }
  const iat = readNonNegativeInt(value.iat);
  const exp = readNonNegativeInt(value.exp);
  if (signalId && signal !== undefined && signal !== signalId) throw new Error("The ticket belongs to another Signal.");
  if (protocolMinimum > protocolMaximum) throw new Error("Invalid protocol range.");
  if ((role === "peer") !== (peerHostId !== undefined) || peerHostId === hostId) throw new Error("Invalid peer host.");
  if (protocolMinimum > REMOTE_TICKET_PROTOCOL_VERSION || protocolMaximum < REMOTE_TICKET_PROTOCOL_VERSION)
    throw new Error("Unsupported protocol range.");
  if (sessionExpiresAt <= Math.floor(now.getTime() / 1_000))
    throw new RemoteSessionExpiredError("The remote session expired.");
  const claims: RemoteTicketClaims = {
    aud: REMOTE_TICKET_AUDIENCE,
    jti,
    sessionId,
    hostId,
    userId,
    membershipId,
    role,
    authEpoch,
    protocolMinimum,
    protocolMaximum,
    sessionExpiresAt,
    iat,
    exp,
    ...(clientPublicKey !== undefined ? { clientPublicKey } : {}),
    ...(peerHostId !== undefined ? { peerHostId } : {}),
    ...(signal !== undefined ? { signal } : {}),
    ...(googleMcpDailyUnits !== undefined ? { googleMcpDailyUnits } : {}),
  };
  return claims;
}

function invalidJwksConfiguration(): never {
  throw new Error("Missing ticket JWKS configuration.");
}
