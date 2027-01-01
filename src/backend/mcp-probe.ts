import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { stripVTControlCharacters } from "node:util";
import type { AuthProvider } from "@modelcontextprotocol/client";
import { auth, extractWWWAuthenticateParams, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  AccessDeniedError,
  InvalidClientError,
  InvalidClientMetadataError,
  InvalidGrantError,
  UnauthorizedClientError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import {
  deserializeMessage,
  STDIO_DEFAULT_MAX_BUFFER_SIZE,
  serializeMessage,
} from "@modelcontextprotocol/sdk/shared/stdio.js";
import type { FetchLike, Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  type CallToolRequest,
  CallToolResultSchema,
  ErrorCode,
  type JSONRPCMessage,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { GITHUB_CONNECTOR_MCP_SERVER_ID, hasMcpCredentialHeader, type McpServerConfig } from "@openbot/contracts/ipc";
import { parseRecord } from "@openbot/contracts/json-value";
import { isOutlookMcpUrl } from "@openbot/contracts/outlook-mcp";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { isSearchConsoleMcpUrl } from "@openbot/contracts/search-console-mcp";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import crossSpawn from "cross-spawn";
import { Effect, Exit, Result, Schema, Scope, Semaphore } from "effect";
import { z } from "zod";
import { forgetWindowsRegistryPath } from "./cli";
import { type CodexMcpRefusal, codexToolsPageRefusal } from "./codex-mcp-refusal";
import { type CodexLeftOutTools, codexLeftOutTools, isMcpToolForModel } from "./codex-mcp-tools";
import { causeHelpers } from "./effect-boundary";
import { withSearchConsoleMcp } from "./google-search-console-mcp";
import { asksForApproval } from "./mcp-approval-relay";
import { failedRequestHost, recordFailedRequest } from "./mcp-effects";
import { forgetRememberedServers } from "./mcp-http-lists";
import {
  type AuthorizationServerLookup,
  isLoopback,
  MCP_TOKEN_TIMEOUT_MS,
  type McpOAuthAuthority,
  type McpSignIn,
  namesAuthorizationServer,
  normalizeResource,
  REDIRECT_STATUSES,
  secureOAuthFetch,
  withoutHash,
} from "./mcp-oauth-provider";
import { insufficientScopeChallenge, notConnected } from "./mcp-oauth-proxy";
import {
  clearMcpCommandCache,
  isPaperDesktopServer,
  type McpShapeFailed,
  type McpToolRuntimes,
  mcpHandoffHeaders,
  mcpLaunchEnvironment,
  NO_MCP_TOOL_RUNTIMES,
  type ResolvedMcpServer,
  toMcpShapeFailed,
  type UsableMcpServer,
  usableMcpServer,
} from "./mcp-provider-shapes";
import { redactMcpSecrets, redactMcpValues } from "./mcp-redaction";
import { forgetLearnedServers } from "./mcp-stdio-lists";
import { withMicrosoftGraphMcpFetch } from "./microsoft-graph-mcp";
import { UNTRUSTED_CERTIFICATE_CODES } from "./tls-certificate-errors";

const logger = createOpenBotLogger("mcp-probe");

const MCP_PROBE_TIMEOUT_MS = 30_000;

export const MCP_STDIO_PROBE_TIMEOUT_MS = 60_000;

function probeTimeoutMs(config: McpServerConfig) {
  return config.transport === "stdio" ? MCP_STDIO_PROBE_TIMEOUT_MS : MCP_PROBE_TIMEOUT_MS;
}

type McpProbeNeed = "sign_in" | "key";

const MCP_PROBE_TOOL_NAMES = 50;
export const MCP_PROBE_TOOL_NAME_LENGTH = 128;

export interface McpProbeOutcome {
  toolCount: number;
  error: string | null;
  tools: string[];
  toolSignature: string;
  codexLeftOut?: CodexLeftOutTools;
  needs: McpProbeNeed | null;
  codexRefusal?: CodexMcpRefusal;
  providerNote?: string;
  scopeRefused?: true;
  refusedUnsigned?: true;
}

class McpProbeFailure extends Schema.TaggedError<McpProbeFailure>()("McpProbeFailure", {
  cause: Schema.Defect(),
}) {}

const { io: probeIo, rewrap: toMcpProbeFailure } = causeHelpers(McpProbeFailure);

export type McpSignInPlace = "here" | "host";

export const inspectMcpServer = Effect.fnUntraced(function* (
  config: McpServerConfig,
  timeoutMs = probeTimeoutMs(config),
  tools: McpToolRuntimes = NO_MCP_TOOL_RUNTIMES,
  oauth?: Pick<McpOAuthAuthority, "accessToken" | "signIn">,
  signInPlace: McpSignInPlace | null = null,
  recordScopeRefusal?: McpOAuthAuthority["recordScopeRefusal"],
  onRefusedAccount?: (token: string) => void,
) {
  clearMcpCommandCache();
  forgetWindowsRegistryPath();
  forgetLearnedServers();
  forgetRememberedServers();
  return yield* Effect.acquireUseRelease(
    Effect.sync(() => (config.transport === "http" ? (oauth?.signIn(config.url) ?? null) : null)),
    (signIn) =>
      Effect.gen(function* () {
        const server = yield* usableMcpServer(
          config,
          tools,
          oauth
            ? (subject) =>
                oauth
                  .accessToken(subject.url)
                  .pipe(Effect.map((authorization) => ({ url: subject.url, authorization, proxied: false })))
            : undefined,
        );
        return yield* probeMcpServerEffect(
          server,
          timeoutMs,
          signIn,
          signInPlace,
          recordScopeRefusal,
          onRefusedAccount,
        );
      }),
    (signIn) => Effect.sync(() => signIn?.abandon()),
  );
});

export const MCP_TOOL_CALL_TIMEOUT_MS = 5 * 60_000;

export type McpToolCallResult = Awaited<ReturnType<Client["callTool"]>>;
export type McpToolArguments = NonNullable<CallToolRequest["params"]["arguments"]>;

export const callMcpServerTool = Effect.fnUntraced(function* (
  config: McpServerConfig,
  name: string,
  args: McpToolArguments,
  tools: McpToolRuntimes,
  oauth?: Pick<McpOAuthAuthority, "accessToken">,
  kept?: McpToolSessionOwner,
): Effect.fn.Return<McpToolCallOutcome, McpShapeFailed> {
  return yield* askMcpServer(config, (connection) => callToolOnClient(connection, name, args), tools, oauth, kept);
});

export interface ListedMcpTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: unknown;
}

export const listMcpServerTools = Effect.fnUntraced(function* (
  config: McpServerConfig,
  tools: McpToolRuntimes,
  oauth?: Pick<McpOAuthAuthority, "accessToken">,
  kept?: McpToolSessionOwner,
): Effect.fn.Return<McpAnswer<readonly ListedMcpTool[]>, McpShapeFailed> {
  const timeoutMs = probeTimeoutMs(config);
  const list = (connection: McpToolConnection) => listToolsOnClient(connection).pipe(failAfter(timeoutMs));
  return yield* askMcpServer(config, list, tools, oauth, kept);
});

type AskMcpClient<Answer> = (connection: McpToolConnection) => Effect.Effect<Answer, McpProbeFailure>;

const askMcpServer = Effect.fnUntraced(function* <Answer>(
  config: McpServerConfig,
  ask: AskMcpClient<Answer>,
  tools: McpToolRuntimes,
  oauth?: Pick<McpOAuthAuthority, "accessToken">,
  kept?: McpToolSessionOwner,
): Effect.fn.Return<McpAnswer<Answer>, McpShapeFailed> {
  const server = yield* usableMcpServer(
    config,
    tools,
    oauth
      ? (subject) =>
          oauth
            .accessToken(subject.url)
            .pipe(Effect.map((authorization) => ({ url: subject.url, authorization, proxied: false })))
      : undefined,
  );
  if (server.error !== undefined) return { error: boundedError(server.error) };
  if (kept && server.config.transport === "http") return yield* kept.sessions.ask(kept.owner, server, ask);
  const timeoutMs = probeTimeoutMs(config);
  const seen: { challenge: McpChallenge | null } = { challenge: null };
  const called = yield* Effect.result(
    Effect.acquireUseRelease(
      Effect.try({
        try: (): McpToolConnection => ({
          server,
          client: new Client(TOOL_CLIENT_INFO, { capabilities: {} }),
          transport: createTransport(server, null, (challenge) => {
            seen.challenge = challenge;
          }),
          seen,
          newer: { opened: null },
        }),
        catch: (cause) => new McpProbeFailure({ cause }),
      }),
      (connection) => connectToolClient(connection, timeoutMs).pipe(Effect.andThen(ask(connection))),
      closeToolClient,
    ),
  );
  if (Result.isSuccess(called)) return { result: called.success };
  return toolCallFailure(called.failure.cause, server, seen.challenge);
});

interface McpCallFailure {
  error: string;
  refusedScope?: string | null;
  status?: number;
  answered?: true;
  asksApproval?: true;
}

export type McpAnswer<Answer> = { result: Answer } | McpCallFailure;
export type McpToolCallOutcome = McpAnswer<McpToolCallResult>;

const TOOL_CLIENT_INFO = { name: "openbot", version: "1" };

interface McpToolConnection {
  readonly server: ResolvedMcpServer;
  readonly client: Client;
  readonly transport: Transport;
  readonly seen: { challenge: McpChallenge | null };
  readonly newer: { opened: NewerMcpConnection | null };
}

const connectToolClient = Effect.fnUntraced(function* (connection: McpToolConnection, timeoutMs: number) {
  const { server, client, transport, seen, newer } = connection;
  const startedAt = Date.now();
  const older = yield* Effect.result(
    probeIo((signal) => client.connect(transport, { signal })).pipe(failAfter(timeoutMs)),
  );
  if (Result.isSuccess(older)) return;
  const remainingMs = timeoutMs - (Date.now() - startedAt);
  if (!offersNewerVersion(server, older.failure.cause) || remainingMs <= 0) return yield* Effect.fail(older.failure);
  yield* Effect.gen(function* () {
    const fetchFn = challengeRecordingFetch(
      (challenge) => {
        seen.challenge = challenge;
      },
      server.config,
      null,
    );
    const opened = yield* openNewerConnection(server, TOOL_CLIENT_INFO, { fetch: fetchFn });
    newer.opened = opened;
    yield* probeIo(opened.connect).pipe(Effect.mapError(opened.explain));
  }).pipe(
    failAfter(remainingMs),
    Effect.mapError((failure) => ofFullLimit(failure, timeoutMs)),
  );
});

function callToolOnClient({ client, newer }: McpToolConnection, name: string, args: McpToolArguments) {
  return Effect.suspend(() => {
    const { opened } = newer;
    if (opened) return probeIo((signal) => opened.callTool(name, args, signal)).pipe(Effect.mapError(opened.explain));
    return probeIo((signal) =>
      client.callTool({ name, arguments: args }, undefined, { signal, timeout: MCP_TOOL_CALL_TIMEOUT_MS }),
    );
  });
}

function closeToolClient({ client, transport, newer: { opened } }: McpToolConnection) {
  const closed = closeQuietlyEffect(client, transport);
  return opened ? closeQuietlyEffect(opened.client, opened.transport).pipe(Effect.andThen(closed)) : closed;
}

const listToolsOnClient = Effect.fnUntraced(function* ({ client, newer: { opened } }: McpToolConnection) {
  const lister = opened ? newerToolLister(opened.client) : toolLister(client, LISTED_TOOLS_PAGE);
  const tools: ListedMcpTool[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  while (tools.length < INPUT_LIMITS.mcpToolCount) {
    const page = yield* probeIo((signal) =>
      lister.listTools(cursor === undefined ? undefined : { cursor }, { signal }),
    ).pipe(Effect.mapError((failure) => unreadableToolList(opened ? opened.explain(failure) : failure)));
    for (const { name, description, inputSchema } of page.tools)
      tools.push({
        name,
        description: isString(description) ? description : "",
        inputSchema: inputSchema ?? { type: "object" },
      });
    cursor = page.nextCursor;
    if (cursor === undefined || seen.has(cursor)) break;
    seen.add(cursor);
  }
  return tools.slice(0, INPUT_LIMITS.mcpToolCount);
});

function toolCallFailure(cause: unknown, server: ResolvedMcpServer, challenge: McpChallenge | null): McpCallFailure {
  const described = describeMcpError(cause, server.config);
  const error = boundedError(redactMcpValues(described, probeSecrets(server, null)));
  const scope = challenge?.scope;
  const status = httpStatus(cause);
  const answered = status !== null || serverAnswered(cause);
  return {
    error,
    ...(scope === undefined ? {} : { refusedScope: scope }),
    ...(status === null ? {} : { status }),
    ...(answered ? { answered: true } : {}),
    ...(cause instanceof Error && asksForApproval(cause.message) ? { asksApproval: true } : {}),
  };
}

function serverAnswered(error: unknown): boolean {
  return (
    error instanceof McpError && error.code !== ErrorCode.RequestTimeout && error.code !== ErrorCode.ConnectionClosed
  );
}

const MCP_TOOL_SESSION_IDLE_MS = 15 * 60_000;

const MCP_TOOL_SESSION_SWEEP_MS = 60_000;

const MCP_TOOL_SESSION_TERMINATE_TIMEOUT_MS = 5_000;

interface KeptMcpToolSession extends McpToolConnection {
  readonly key: string;
  readonly fingerprint: string;
  readonly transport: Transport & StreamableHTTPClientTransport;
  readonly connect: Effect.Effect<void, McpProbeFailure>;
  connected: boolean;
  retired: boolean;
  ended: boolean;
  active: number;
  usedAt: number;
}

export interface McpToolSessionOwner {
  readonly sessions: McpToolSessions;
  readonly owner: string;
}

export function mcpServerFingerprint(server: ResolvedMcpServer): string {
  return createHash("sha256")
    .update(JSON.stringify([server.config, server.url, server.authorization, server.proxied]))
    .digest("base64url");
}

function toolSessionExpired(error: unknown, transport: StreamableHTTPClientTransport): boolean {
  if (transport.sessionId === undefined || !(error instanceof StreamableHTTPError)) return false;
  return (
    error.code === 404 ||
    ((error.code === 400 || error.code === 401) && /session|not initialized/iu.test(error.message))
  );
}

export class McpToolSessions {
  readonly #kept = new Map<string, KeptMcpToolSession>();
  readonly #lock = Semaphore.makeUnsafe(1);
  readonly #scope = Scope.makeUnsafe();
  #sweeping = false;

  readonly ask = Effect.fnUntraced(function* <Answer>(
    this: McpToolSessions,
    owner: string,
    server: ResolvedMcpServer,
    ask: AskMcpClient<Answer>,
  ): Effect.fn.Return<McpAnswer<Answer>> {
    const key = `${owner}\u0000${server.config.id}`;
    const first = yield* this.#askOnce(key, server, ask);
    if (!first.expired) return first.outcome;
    return (yield* this.#askOnce(key, server, ask)).outcome;
  });

  readonly release = Effect.fnUntraced(function* (this: McpToolSessions, owner: string) {
    yield* this.#closeWhere((session) => session.key.startsWith(`${owner}\u0000`));
  });

  readonly close = Effect.fnUntraced(function* (this: McpToolSessions) {
    yield* this.#closeWhere(() => true);
    yield* Scope.close(this.#scope, Exit.void);
  });

  readonly #askOnce = Effect.fnUntraced(function* <Answer>(
    this: McpToolSessions,
    key: string,
    server: ResolvedMcpServer,
    ask: AskMcpClient<Answer>,
  ): Effect.fn.Return<{ expired: boolean; outcome: McpAnswer<Answer> }> {
    const opened = yield* Effect.result(
      Effect.acquireUseRelease(
        this.#open(key, server),
        (session) => {
          const reused = session.connected;
          return Effect.result(
            session.connect.pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  session.connected = true;
                }),
              ),
              Effect.andThen(ask(session)),
            ),
          ).pipe(Effect.map((called) => ({ session, reused, called })));
        },
        (session) => this.#leave(session),
      ),
    );
    if (Result.isFailure(opened))
      return { expired: false, outcome: toolCallFailure(opened.failure.cause, server, null) };
    const { session, reused, called } = opened.success;
    if (Result.isSuccess(called)) return { expired: false, outcome: { result: called.success } };
    const expired = reused && toolSessionExpired(called.failure.cause, session.transport);
    if (expired) {
      session.connected = false;
      yield* this.#retire(session);
    }
    const refused = [401, 403].includes(httpStatus(called.failure.cause) ?? 0);
    return {
      expired,
      outcome: toolCallFailure(called.failure.cause, server, refused ? session.seen.challenge : null),
    };
  });

  #open(key: string, server: ResolvedMcpServer): Effect.Effect<KeptMcpToolSession, McpProbeFailure> {
    return Effect.gen({ self: this }, function* () {
      const fingerprint = mcpServerFingerprint(server);
      const current = this.#kept.get(key);
      if (current?.fingerprint === fingerprint) {
        current.active += 1;
        return { session: current, stale: null };
      }
      const seen: { challenge: McpChallenge | null } = { challenge: null };
      const made = yield* Effect.try({
        try: () => {
          const client = new Client(TOOL_CLIENT_INFO, { capabilities: {} });
          const transport = createTransport(server, null, (challenge) => {
            seen.challenge = challenge;
          });
          if (!(transport instanceof StreamableHTTPClientTransport)) throw new Error("Expected an HTTP MCP transport.");
          return { server, client, transport, seen, newer: { opened: null } };
        },
        catch: (cause) => new McpProbeFailure({ cause }),
      });
      const connect = yield* Effect.cached(connectToolClient(made, probeTimeoutMs(server.config)));
      const session: KeptMcpToolSession = {
        key,
        fingerprint,
        ...made,
        connect,
        connected: false,
        retired: false,
        ended: false,
        active: 1,
        usedAt: Date.now(),
      };
      this.#kept.set(key, session);
      return { session, stale: current ?? null };
    }).pipe(
      (opening) => this.#lock.withPermit(opening),
      Effect.tap(({ stale }) =>
        stale ? this.#retire(stale).pipe(Effect.forkIn(this.#scope), Effect.asVoid) : Effect.void,
      ),
      Effect.tap(() => this.#watchIdle()),
      Effect.map(({ session }) => session),
    );
  }

  #leave(session: KeptMcpToolSession): Effect.Effect<void> {
    return Effect.suspend(() => {
      session.active -= 1;
      session.usedAt = Date.now();
      if (session.active > 0) return Effect.void;
      if (session.retired || !session.connected) return this.#retire(session);
      return Effect.void;
    });
  }

  #retire(session: KeptMcpToolSession): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#kept.get(session.key) === session) this.#kept.delete(session.key);
      session.retired = true;
      return session.active === 0 ? this.#end(session) : Effect.void;
    });
  }

  #closeWhere(selected: (session: KeptMcpToolSession) => boolean): Effect.Effect<void> {
    return Effect.suspend(() => {
      const closing = [...this.#kept.values()].filter(selected);
      return Effect.forEach(closing, (session) => this.#retire(session), { concurrency: "unbounded", discard: true });
    });
  }

  #watchIdle(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#sweeping) return Effect.void;
      this.#sweeping = true;
      const sweep: Effect.Effect<void> = Effect.sleep(MCP_TOOL_SESSION_SWEEP_MS).pipe(
        Effect.andThen(
          this.#closeWhere((session) => session.active === 0 && Date.now() - session.usedAt > MCP_TOOL_SESSION_IDLE_MS),
        ),
        Effect.andThen(
          Effect.suspend(() => {
            if (this.#kept.size > 0) return sweep;
            this.#sweeping = false;
            return Effect.void;
          }),
        ),
      );
      return sweep.pipe(Effect.forkIn(this.#scope), Effect.asVoid);
    });
  }

  #end(session: KeptMcpToolSession): Effect.Effect<void> {
    if (session.ended) return Effect.void;
    session.ended = true;
    const terminate =
      session.connected && session.transport.sessionId !== undefined
        ? probeIo(() => session.transport.terminateSession()).pipe(
            Effect.timeoutOrElse({ duration: MCP_TOOL_SESSION_TERMINATE_TIMEOUT_MS, orElse: () => Effect.void }),
            Effect.catch(() => Effect.void),
          )
        : Effect.void;
    return terminate.pipe(Effect.andThen(closeToolClient(session)));
  }
}

interface McpChallenge {
  status: number;
  refusedToken?: string;
  bearer: boolean;
  resourceMetadata: boolean;
  keyOnly?: boolean;
  insufficientScope?: boolean;
  scope?: string | null;
  cookieCheck?: boolean;
  url: string;
}

interface McpSignInAnswer {
  scope?: string | undefined;
  refusedToken?: string | undefined;
}

const probeMcpServerEffect = Effect.fnUntraced(function* (
  server: UsableMcpServer,
  timeoutMs: number,
  signIn: McpSignIn | null,
  signInPlace: McpSignInPlace | null,
  recordScopeRefusal?: McpOAuthAuthority["recordScopeRefusal"],
  onRefusedAccount?: (token: string) => void,
): Effect.fn.Return<McpProbeOutcome, McpShapeFailed> {
  const { config } = server;
  if (server.reason === "command_not_found" && isPaperDesktopServer(config))
    return {
      toolCount: 0,
      error: sourceText("error.backend.mcpPaperDesktopMissing"),
      tools: [],
      toolSignature: "",
      needs: null,
    };
  if (server.error !== undefined)
    return { toolCount: 0, error: boundedError(server.error), tools: [], toolSignature: "", needs: null };
  const seen: { challenge: McpChallenge | null; answer: McpSignInAnswer | null } = { challenge: null, answer: null };
  const record = (next: McpChallenge) => {
    seen.challenge = next;
  };
  const recordAnswer = (next: McpSignInAnswer) => {
    seen.answer = next;
  };
  const failure = (error: unknown, signedIn = false): McpProbeOutcome => {
    const accountRefused = refusesSignedInAccount(error, server, signIn, seen.challenge, signedIn);
    if (accountRefused && signedIn && seen.challenge?.refusedToken) onRefusedAccount?.(seen.challenge.refusedToken);
    if (signedIn && seen.answer?.refusedToken) onRefusedAccount?.(seen.answer.refusedToken);
    const described = describeProbeFailure(error, config, signIn, seen.challenge, signInPlace, accountRefused);
    const needs = signIn || accountRefused ? null : probeNeed(config, seen.challenge);
    const refusedUnsigned = seen.challenge?.status === 401 && !server.authorization;
    return {
      toolCount: 0,
      error: boundedError(redactMcpValues(described, probeSecrets(server, signIn))),
      tools: [],
      toolSignature: "",
      needs,
      ...(refusedUnsigned ? { refusedUnsigned } : {}),
    };
  };
  const found = (listed: ListedTools): McpProbeOutcome => ({
    toolCount: listed.count,
    error: null,
    tools: listed.names,
    toolSignature: listed.signature,
    codexLeftOut: listed.codexLeftOut,
    ...(listed.codexRefusal ? { codexRefusal: listed.codexRefusal } : {}),
    needs: null,
  });
  const afterSignIn = Effect.fnUntraced(function* (active: McpSignIn) {
    const scopeBefore = seen.answer?.scope;
    seen.challenge = null;
    seen.answer = null;
    const recordNewAnswer = ({ refusedToken, scope }: McpSignInAnswer) =>
      recordAnswer(scope === undefined || scope === scopeBefore ? { refusedToken, scope } : { scope });
    const retry = yield* Effect.result(
      active
        .complete()
        .pipe(
          toMcpProbeFailure,
          Effect.andThen(connectAndCountEffect(server, timeoutMs, active, record, undefined, recordNewAnswer)),
        ),
    );
    return Result.isFailure(retry) ? failure(retry.failure.cause, true) : found(retry.success);
  });
  const startedAt = Date.now();
  const firstTimeoutMs = signIn ? timeoutMs + MCP_TOKEN_TIMEOUT_MS : timeoutMs;
  const first = yield* Effect.result(
    connectAndCountEffect(server, firstTimeoutMs, signIn, record, undefined, recordAnswer),
  );
  if (Result.isSuccess(first)) {
    if (!signIn) return found(first.success);
    const begun = yield* Effect.result(signIn.begin());
    if (Result.isFailure(begun)) return failure(begun.failure.cause);
    return begun.success ? yield* afterSignIn(signIn) : found(first.success);
  }
  const unexplained = seen.challenge;
  if (
    !signIn &&
    recordScopeRefusal &&
    server.authorization &&
    unexplained?.scope !== undefined &&
    !hasMcpCredentialHeader(config)
  ) {
    const refusal = yield* recordScopeRefusal(config.url, server.authorization, unexplained.scope).pipe(
      toMcpShapeFailed,
    );
    if (refusal === "unavailable")
      return {
        toolCount: 0,
        error: sourceText("error.backend.mcpOAuthScopeUnavailable"),
        tools: [],
        toolSignature: "",
        needs: null,
      };
    return { ...failure(first.failure.cause), scopeRefused: true };
  }
  if (!signIn && signInPlace !== null && unexplained && !hasMcpCredentialHeader(config)) {
    const lookupMs = timeoutMs - (Date.now() - startedAt);
    if (unexplained.status === 401 && !unexplained.bearer)
      seen.challenge = {
        ...unexplained,
        bearer: (yield* advertisesOAuth(config.url, lookupMs, resourceMetadata(config.url))) === true,
      };
    else if (unexplained.status === 401 && !unexplained.resourceMetadata)
      seen.challenge = {
        ...unexplained,
        keyOnly: (yield* advertisesOAuth(config.url, lookupMs, signInMetadata(config.url))) === false,
      };
    else if (unexplained.status === 403 && !server.authorization)
      seen.challenge = {
        ...unexplained,
        bearer: yield* offersSignIn(config.url, lookupMs, lookupAfterRefusal(unexplained)),
      };
  }
  const remainingMs = timeoutMs - (Date.now() - startedAt);
  if (!signIn && config.transport === "http" && refusesOlderHandshake(first.failure.cause) && remainingMs > 0) {
    const modern = yield* Effect.result(connectAndCountModernEffect(server, remainingMs));
    if (Result.isSuccess(modern)) return found(modern.success);
  }
  if (!signIn) return failure(first.failure.cause);
  if (first.failure.cause instanceof UnauthorizedError) return yield* afterSignIn(signIn);
  if (httpStatus(first.failure.cause) !== 403 || hasMcpCredentialHeader(config)) return failure(first.failure.cause);
  const refused = seen.challenge?.refusedToken;
  const begun = yield* Effect.result(
    signIn.begin("this-server", refused === server.authorization ? refused : undefined),
  );
  if (Result.isFailure(begun)) {
    seen.challenge = null;
    return failure(begun.failure.cause);
  }
  return begun.success ? yield* afterSignIn(signIn) : failure(first.failure.cause);
});

function describeProbeFailure(
  error: unknown,
  config: McpServerConfig,
  signIn: McpSignIn | null,
  challenge: McpChallenge | null,
  signInPlace: McpSignInPlace | null,
  accountRefused: boolean,
): string {
  if (signIn?.cancelled()) return sourceText("error.backend.mcpSignInCancelled");
  const otherAddress = signIn?.otherAddress();
  if (otherAddress) return sourceText("error.backend.mcpSignInOtherAddress", { url: otherAddress });
  if (signIn?.signInServerMissing()) return BEARER_KEY;
  if (error instanceof McpInitializeUnreadable && signIn?.metadataInvalid() && !hasMcpCredentialHeader(config))
    return sourceText("error.backend.mcpSignInMetadataInvalid");
  if (signIn && isRegistrationRefusal(error, signIn))
    return signIn.registrationUnsupported() ? REGISTRATION_UNAVAILABLE : REGISTRATION_REFUSED;
  if (accountRefused) return sourceText("error.backend.mcpSignInAccountRefused");
  const status = httpStatus(error);
  if (signIn && status === 401) return sourceText("error.backend.mcpSignInNotAccepted");
  if (signIn?.exchangeFailed() && error instanceof InvalidGrantError)
    return sourceText("error.backend.mcpSignInGrantRefused");
  if (signIn?.exchangeFailed() && status !== null && status >= 400 && status < 500)
    return sourceText("error.backend.mcpSignInNotAccepted");
  if (challenge?.status === 401 && challenge.bearer && (challenge.keyOnly || authorizationWithoutScheme(config)))
    return BEARER_KEY;
  if (challenge?.bearer && !hasMcpCredentialHeader(config)) {
    const described = describeSignInChallenge(config.url, challenge.url, signInPlace);
    if (described) return described;
  }
  if (challenge?.cookieCheck && status === challenge.status) return sourceText("error.backend.mcpServerCookieCheck");
  const signInFailed = signIn?.exchangeFailed() || signIn?.registrationFailed();
  return describeMcpError(error, config, (signInFailed && signIn?.signInServerHost()) || mcpServerHost(config));
}

function refusesSignedInAccount(
  error: unknown,
  server: UsableMcpServer,
  signIn: McpSignIn | null,
  challenge: McpChallenge | null,
  signedIn: boolean,
): boolean {
  if (httpStatus(error) !== 403 || signIn?.exchangeFailed() || challenge?.insufficientScope) return false;
  return signedIn || (Boolean(server.authorization) && !hasMcpCredentialHeader(server.config));
}

function describeSignInChallenge(url: string, finalUrl: string, place: McpSignInPlace | null): string | null {
  if (place === null) return null;
  if (!normalizeResource(url))
    return sourceText("error.backend.mcpSignInNeedsHttps", { url: httpsAddress(finalUrl, url) });
  return place === "host" ? sourceText("error.backend.mcpSignInOnHost") : sourceText("error.backend.mcpSignInRequired");
}

function httpsAddress(finalUrl: string, url: string): string {
  const target = URL.canParse(finalUrl) && finalUrl.startsWith("https:") ? new URL(finalUrl) : new URL(url);
  target.protocol = "https:";
  target.search = "";
  target.hash = "";
  return target.toString();
}

function probeNeed(config: McpServerConfig, challenge: McpChallenge | null): McpProbeNeed | null {
  if (!challenge || !isAccessRefusal(challenge.status)) return null;
  if (!challenge.bearer || challenge.keyOnly || hasMcpCredentialHeader(config)) return "key";
  return normalizeResource(config.url) ? "sign_in" : null;
}

function authorizationWithoutScheme(config: McpServerConfig): boolean {
  return config.headers.some(
    ({ key, value }) => key.trim().toLowerCase() === "authorization" && /^\S+$/u.test(value.trim()),
  );
}

const BEARER_KEY = sourceText("error.backend.mcpServerBearerKey");

function probeSecrets(server: UsableMcpServer, signIn: McpSignIn | null): string[] {
  const values = server.authorization ? [server.authorization] : [];
  return [...values, ...(signIn?.secrets() ?? [])];
}

const PROBE_CLIENT_INFO = { name: "openbot-probe", version: "1" };

type ConnectAndCount = [
  server: ResolvedMcpServer,
  timeoutMs: number,
  signIn: McpSignIn | null,
  onChallenge: (challenge: McpChallenge) => void,
  checkTool?: McpToolRule,
  onAnswer?: (answer: McpSignInAnswer) => void,
  onMoved?: () => void,
];

const connectAndCountEffect = Effect.fnUntraced(function* (...input: ConnectAndCount) {
  const [server, timeoutMs, signIn, onChallenge, checkTool, onAnswer, onMoved] = input;
  const startedAt = Date.now();
  const older = yield* Effect.result(connectAndCountOlderEffect(...input));
  if (Result.isSuccess(older)) return older.success;
  const remainingMs = timeoutMs - (Date.now() - startedAt);
  if (!offersNewerVersion(server, older.failure.cause) || remainingMs <= 0) return yield* Effect.fail(older.failure);
  const fetchFn = challengeRecordingFetch(onChallenge, server.config, signIn, onAnswer, onMoved);
  return yield* connectAndCountModernEffect(server, remainingMs, { fetch: fetchFn, signIn }, checkTool).pipe(
    Effect.mapError((failure) => ofFullLimit(failure, timeoutMs)),
  );
});

const connectAndCountOlderEffect = Effect.fnUntraced(function* (
  ...[server, timeoutMs, signIn, onChallenge, checkTool, onAnswer, onMoved]: ConnectAndCount
) {
  const page = checkTool ? CHECKED_TOOLS_PAGE : LISTED_TOOLS_PAGE;
  return yield* countOverEffect(timeoutMs, () => {
    const client = new Client(PROBE_CLIENT_INFO, { capabilities: {} });
    const transport = createTransport(server, signIn, onChallenge, onAnswer, onMoved);
    return {
      client: toolLister(client, page),
      transport,
      connect: (signal) => client.connect(transport, { signal }),
      checkTool,
    };
  });
});

function toolLister(client: Client, page: typeof CHECKED_TOOLS_PAGE | typeof LISTED_TOOLS_PAGE): ProbeClient {
  return {
    listTools: (params, options) => client.request({ method: "tools/list", params }, page, options),
    close: () => client.close(),
  };
}

function newerToolLister(client: NewerMcpConnection["client"]): Pick<ProbeClient, "listTools"> {
  return {
    listTools: async (params, options) =>
      LISTED_TOOLS_PAGE.parse(await client.request({ method: "tools/list", ...(params ? { params } : {}) }, options)),
  };
}

const LISTED_TOOLS_PAGE = z.looseObject({
  tools: z.array(
    z.looseObject({ name: z.string(), description: z.string().nullish(), inputSchema: z.unknown().optional() }),
  ),
  nextCursor: z.string().optional(),
});

const CHECKED_TOOLS_PAGE = z.object({
  tools: z.array(z.looseObject({ name: z.string() })),
  nextCursor: z.string().optional(),
});

interface NewerVersionAccess {
  fetch?: FetchLike;
  signIn?: McpSignIn | null;
}

const connectAndCountModernEffect = Effect.fnUntraced(function* (
  server: ResolvedMcpServer,
  timeoutMs: number,
  access: NewerVersionAccess = {},
  checkTool?: McpToolRule,
) {
  const startedAt = Date.now();
  const { client, transport, connect, explain } = yield* openNewerConnection(server, PROBE_CLIENT_INFO, access).pipe(
    failAfter(timeoutMs),
  );
  const page = checkTool ? CHECKED_TOOLS_PAGE : LISTED_TOOLS_PAGE;
  let answer: unknown;
  transport.onmessage = (message) => {
    if ("result" in message) answer = message.result;
  };
  const lister: ProbeClient = {
    listTools: async (params, options) => {
      answer = undefined;
      await client.request({ method: "tools/list", ...(params ? { params } : {}) }, options).catch((error: unknown) => {
        if (answer === undefined) throw error;
      });
      return page.parse(answer);
    },
    close: () => client.close(),
  };
  return yield* countOverEffect(timeoutMs - (Date.now() - startedAt), () => ({
    client: lister,
    transport,
    connect,
    checkTool,
  })).pipe(Effect.mapError(explain));
});

const openNewerConnection = Effect.fnUntraced(function* (
  server: ResolvedMcpServer,
  clientInfo: { name: string; version: string },
  { fetch: fetchFn, signIn }: NewerVersionAccess,
) {
  const sdk = yield* probeIo(() => import("@modelcontextprotocol/client"));
  return yield* Effect.try({
    try: () => {
      const client = new sdk.Client(clientInfo, {
        capabilities: {},
        versionNegotiation: { mode: { pin: MODERN_PROTOCOL_VERSION } },
      });
      const { config } = server;
      const transport = new sdk.StreamableHTTPClientTransport(new URL(signIn ? config.url : handoffUrl(server)), {
        ...(fetchFn ? { fetch: signIn ? askForScopeAsSignIn(fetchFn) : fetchFn } : {}),
        ...(signIn ? { authProvider: newerSignIn(config, signIn) } : {}),
        requestInit: {
          headers: signIn
            ? Object.fromEntries(config.headers.map(({ key, value }) => [key, value]))
            : mcpHandoffHeaders(server),
        },
      });
      return {
        client,
        transport,
        connect: (signal: AbortSignal) => client.connect(transport, { signal }),
        callTool: async (name: string, args: McpToolArguments, signal: AbortSignal) =>
          CallToolResultSchema.parse(
            await client.callTool({ name, arguments: args }, { signal, timeout: MCP_TOOL_CALL_TIMEOUT_MS }),
          ),
        explain: ({ cause }: McpProbeFailure) => {
          if (cause instanceof sdk.SdkHttpError && cause.status !== undefined)
            return new McpProbeFailure({ cause: new StreamableHTTPError(cause.status, cause.message) });
          if (cause instanceof sdk.InsufficientScopeError)
            return new McpProbeFailure({ cause: new StreamableHTTPError(403, cause.message) });
          if (cause instanceof sdk.ProtocolError)
            return new McpProbeFailure({ cause: new McpError(cause.code, cause.message, cause.data) });
          return new McpProbeFailure({ cause });
        },
      };
    },
    catch: (cause) => new McpProbeFailure({ cause }),
  });
});

function newerSignIn(config: McpServerConfig, { provider }: McpSignIn): AuthProvider {
  const ownAuthorization = config.headers.some(({ key }) => key.trim().toLowerCase() === "authorization");
  return {
    token: async () => (ownAuthorization ? undefined : (await provider.tokens())?.access_token),
    onUnauthorized: async ({ response, serverUrl, fetchFn }) => {
      const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(response);
      const granted = await auth(provider, {
        serverUrl,
        fetchFn,
        ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}),
        ...(scope ? { scope } : {}),
      });
      if (granted !== "AUTHORIZED") throw new UnauthorizedError();
    },
  };
}

function askForScopeAsSignIn(fetchFn: FetchLike): FetchLike {
  return async (input, init) => {
    const response = await fetchFn(input, init);
    const challenge = response.status === 403 ? response.headers.get("www-authenticate") : null;
    if (challenge === null || insufficientScopeChallenge(challenge) === undefined) return response;
    return new Response(response.body, { status: 401, headers: response.headers });
  };
}

function ofFullLimit(failure: McpProbeFailure, limitMs: number): McpProbeFailure {
  return failure.cause instanceof McpTimeout ? new McpProbeFailure({ cause: new McpTimeout(limitMs) }) : failure;
}

type NewerMcpConnection = Effect.Success<ReturnType<typeof openNewerConnection>>;

const failAfter = (timeoutMs: number) =>
  Effect.timeoutOrElse({
    duration: timeoutMs,
    orElse: () => Effect.fail(new McpProbeFailure({ cause: new McpTimeout(timeoutMs) })),
  });

const MODERN_PROTOCOL_VERSION = "2026-07-28";

const versionRefusal = z.object({
  code: z.literal(-32022),
  data: z.object({ supported: z.array(z.string()) }),
});

function offersNewerVersion(server: ResolvedMcpServer, error: unknown): boolean {
  if (server.config.transport !== "http") return false;
  const body =
    error instanceof StreamableHTTPError ? parseRecord(error.message.slice(error.message.indexOf("{"))) : null;
  const refusal = versionRefusal.safeParse(body ? body.error : error);
  return refusal.success && refusal.data.data.supported.includes(MODERN_PROTOCOL_VERSION);
}

interface ProbeClient {
  listTools(
    params: { cursor: string } | undefined,
    options: { signal: AbortSignal },
  ): Promise<{
    tools: ReadonlyArray<{ name: string; description?: unknown; inputSchema?: unknown }>;
    nextCursor?: string | undefined;
  }>;
  close(): Promise<void>;
}

interface ProbeConnection {
  client: ProbeClient;
  transport: Pick<Transport, "close">;
  connect: (signal: AbortSignal) => Promise<void>;
  checkTool?: McpToolRule | undefined;
}

const countOverEffect = Effect.fnUntraced(function* (timeoutMs: number, open: () => ProbeConnection) {
  return yield* Effect.acquireUseRelease(
    Effect.try({ try: open, catch: (cause) => new McpProbeFailure({ cause }) }),
    ({ client, transport, connect, checkTool }) =>
      Effect.gen(function* () {
        yield* probeIo(connect).pipe(Effect.mapError((failure) => unreadableInitialize(failure, transport)));
        return yield* countToolsEffect(client, checkTool);
      }).pipe(
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () => Effect.fail(new McpProbeFailure({ cause: new McpTimeout(timeoutMs) })),
        }),
        Effect.catch((failure) => explainWithOutputEffect(failure, transport)),
      ),
    ({ client, transport }) => closeQuietlyEffect(client, transport),
  );
});

const explainWithOutputEffect = Effect.fnUntraced(function* (
  failure: McpProbeFailure,
  transport: Pick<Transport, "close">,
): Effect.fn.Return<never, McpProbeFailure> {
  const timedOut = failure.cause instanceof McpTimeout ? failure.cause : null;
  if (!(transport instanceof TailedStdioTransport) || !(timedOut || isConnectionClosed(failure.cause)))
    return yield* Effect.fail(failure);
  const { stderr, stdout, code } = yield* transport.output();
  if (timedOut) {
    if (!stderr.output) return yield* Effect.fail(failure);
    return yield* Effect.fail(new McpProbeFailure({ cause: new McpTimeout(timedOut.timeoutMs, stderr) }));
  }
  const written = stderr.output ? stderr : stdout;
  return yield* Effect.fail(new McpProbeFailure({ cause: new McpServerExit(written.output, written.cut, code) }));
});

const MCP_STDERR_SHOWN = 1_000;

const MCP_STDERR_KEPT = 8_000;

const MCP_STDERR_SETTLE_MS = 250;

const MCP_STOP_WAIT_MS = 2_000;

interface StdioServer {
  command: string;
  args: string[];
  cwd?: string;
  env: Record<string, string>;
}

class OutputTail {
  #text = "";
  #cut = false;
  readonly #decoder = new StringDecoder("utf8");

  keep(chunk: Buffer | string) {
    const text = this.#text + (typeof chunk === "string" ? chunk : this.#decoder.write(chunk));
    this.#cut ||= text.length > MCP_STDERR_KEPT;
    this.#text = text.slice(-MCP_STDERR_KEPT);
  }

  end() {
    this.keep(this.#decoder.end());
  }

  clear() {
    this.#text = "";
    this.#cut = false;
  }

  read(): ServerOutput {
    return { output: stripVTControlCharacters(this.#text).trim(), cut: this.#cut };
  }
}

function stopWait(closed: Promise<void>) {
  return Promise.race([closed, new Promise<void>((resolve) => setTimeout(resolve, MCP_STOP_WAIT_MS).unref())]);
}

class TailedStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  readonly #server: StdioServer;
  readonly #stderr = new OutputTail();
  readonly #stdout = new OutputTail();
  readonly #ended: Promise<void>;
  #markEnded: () => void = () => undefined;
  #child: ChildProcess | undefined;
  #started = false;
  #pending: Buffer = Buffer.alloc(0);
  #exitCode: number | null = null;

  constructor(server: StdioServer) {
    this.#server = server;
    this.#ended = new Promise((resolve) => {
      this.#markEnded = resolve;
    });
  }

  start(): Promise<void> {
    if (this.#started) return Promise.reject(new Error("The MCP server process is already started."));
    this.#started = true;
    return new Promise((resolve, reject) => {
      const child = crossSpawn(this.#server.command, this.#server.args, {
        env: this.#server.env,
        stdio: ["pipe", "pipe", "pipe"],
        shell: false,
        windowsHide: process.platform === "win32",
        cwd: this.#server.cwd,
      });
      this.#child = child;
      child.on("error", (error) => {
        reject(error);
        this.#markEnded();
        this.onerror?.(error);
      });
      child.on("spawn", () => resolve());
      child.once("exit", (code) => {
        this.#exitCode = code;
      });
      child.on("close", (code) => {
        this.#exitCode = code ?? this.#exitCode;
        this.#child = undefined;
        this.#keepUnendedLine();
        this.#stderr.end();
        this.#markEnded();
        this.onclose?.();
      });
      child.stdin?.on("error", (error) => this.onerror?.(error));
      child.stdout?.on("data", (chunk: Buffer) => this.#read(chunk));
      child.stdout?.on("error", (error) => this.onerror?.(error));
      child.stderr?.on("data", (chunk: Buffer) => this.#stderr.keep(chunk));
    });
  }

  #read(chunk: Buffer) {
    this.#pending = this.#pending.length === 0 ? chunk : Buffer.concat([this.#pending, chunk]);
    if (this.#pending.length > STDIO_DEFAULT_MAX_BUFFER_SIZE) {
      this.#pending = Buffer.alloc(0);
      this.onerror?.(new Error(`ReadBuffer exceeded maximum size of ${STDIO_DEFAULT_MAX_BUFFER_SIZE} bytes`));
      this.close().catch(() => undefined);
      return;
    }
    for (let newline = this.#pending.indexOf(10); newline !== -1; newline = this.#pending.indexOf(10)) {
      const line = this.#pending.toString("utf8", 0, newline).replace(/\r$/u, "");
      this.#pending = this.#pending.subarray(newline + 1);
      this.#receive(line);
    }
  }

  #keepUnendedLine() {
    const rest = this.#pending.toString("utf8");
    this.#pending = Buffer.alloc(0);
    if (rest.trim()) this.#stdout.keep(rest);
  }

  #receive(line: string) {
    let message: JSONRPCMessage;
    try {
      message = deserializeMessage(line);
    } catch (error) {
      if (line.trim()) this.#stdout.keep(`${line}\n`);
      this.onerror?.(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    this.#stdout.clear();
    this.onmessage?.(message);
  }

  send(message: JSONRPCMessage): Promise<void> {
    return new Promise((resolve, reject) => {
      const stdin = this.#child?.stdin;
      if (!stdin) return reject(new Error("Not connected"));
      if (stdin.write(serializeMessage(message))) resolve();
      else stdin.once("drain", resolve);
    });
  }

  output() {
    return Effect.promise(() => this.#ended).pipe(
      Effect.timeoutOption(MCP_STDERR_SETTLE_MS),
      Effect.map(() => ({ stderr: this.#stderr.read(), stdout: this.#stdout.read(), code: this.#exitCode })),
    );
  }

  async close() {
    const child = this.#child;
    this.#child = undefined;
    this.#pending = Buffer.alloc(0);
    if (!child) return;
    const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
    try {
      child.stdin?.end();
    } catch {}
    await stopWait(closed);
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      if (child.exitCode !== null || child.signalCode !== null) break;
      try {
        child.kill(signal);
      } catch {}
      if (signal === "SIGTERM") await stopWait(closed);
    }
    child.stdout?.destroy();
    child.stderr?.destroy();
  }
}

export type McpToolRule = (
  name: string,
  inputSchema: unknown,
  tool?: unknown,
) => "unsupported_schema" | "unsupported_tool_name" | null;

interface UnsupportedMcpTool {
  reason: NonNullable<ReturnType<McpToolRule>>;
  detail: string;
}

interface ListedTools {
  count: number;
  names: string[];
  signature: string;
  codexLeftOut: CodexLeftOutTools;
  unsupported: UnsupportedMcpTool | null;
  codexRefusal: CodexMcpRefusal | null;
}

export const findUnsupportedMcpTool = Effect.fn("McpProbe.findUnsupportedTool")(function* (
  server: ResolvedMcpServer,
  timeoutMs: number,
  checkTool: McpToolRule,
  onMoved?: () => void,
) {
  const listed = yield* Effect.result(
    connectAndCountEffect(server, timeoutMs, null, () => {}, checkTool, undefined, onMoved),
  );
  return Result.isSuccess(listed) ? listed.success.unsupported : undefined;
});

export const mcpServerAnswer = Effect.fn("McpProbe.serverAnswer")(function* (
  server: ResolvedMcpServer,
  timeoutMs: number,
): Effect.fn.Return<"works" | "refuses" | "silent"> {
  const listed = yield* Effect.result(connectAndCountEffect(server, timeoutMs, null, () => {}));
  if (Result.isSuccess(listed)) return "works";
  return isSilence(server, listed.failure.cause) ? "silent" : "refuses";
});

export const isSilentMcpServer = (server: ResolvedMcpServer, timeoutMs: number) =>
  mcpServerAnswer(server, timeoutMs).pipe(Effect.map((answer) => answer === "silent"));

function isSilence(server: ResolvedMcpServer, cause: unknown): boolean {
  if (cause instanceof McpTimeout || CONNECT_TIMEOUT_CODES.has(networkFailureCode(cause) ?? "")) return true;
  if (server.config.id === GITHUB_CONNECTOR_MCP_SERVER_ID) return isGitHubToolServerUnreachable(cause);
  return LINKED_SERVER_URL.test(server.config.url) && httpStatus(cause) === 502;
}

const CONNECT_TIMEOUT_CODES = new Set(["UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT"]);
const LINKED_SERVER_URL = /^http:\/\/127\.0\.0\.1:\d+\/link\/[^/]+\/mcp$/u;

const countToolsEffect = Effect.fnUntraced(function* (client: ProbeClient, checkTool?: McpToolRule) {
  const seen = new Set<string>();
  const names: string[] = [];
  const toolDigests: string[] = [];
  const tools: DynamicRecord[] = [];
  let codexRefusal: CodexMcpRefusal | null = null;
  const listed = (count: number, unsupported: UnsupportedMcpTool | null): ListedTools => ({
    count,
    names,
    signature: sha256([...toolDigests].sort().join("\n")),
    codexLeftOut: codexLeftOutTools(tools),
    unsupported,
    codexRefusal,
  });
  let count = 0;
  let cursor: string | undefined;
  for (;;) {
    const page = yield* probeIo((signal) =>
      client.listTools(cursor === undefined ? undefined : { cursor }, { signal }),
    ).pipe(Effect.mapError(unreadableToolList));
    codexRefusal ??= codexToolsPageRefusal(page);
    for (const tool of page.tools) {
      tools.push({ ...tool, name: tool.name.slice(0, MCP_PROBE_TOOL_NAME_LENGTH) });
      if (names.length < MCP_PROBE_TOOL_NAMES) names.push(tool.name.slice(0, MCP_PROBE_TOOL_NAME_LENGTH));
      toolDigests.push(
        sha256(
          sortedKeysJson([tool.name, tool.description ?? null, tool.inputSchema ?? null, isMcpToolForModel(tool)]),
        ),
      );
      const reason = checkTool?.(tool.name, tool.inputSchema, tool);
      if (reason) return listed(count, { reason, detail: tool.name.slice(0, MCP_PROBE_TOOL_NAME_LENGTH) });
    }
    count += page.tools.length;
    if (count >= INPUT_LIMITS.mcpToolCount) return listed(INPUT_LIMITS.mcpToolCount, null);
    cursor = page.nextCursor;
    if (cursor !== undefined && seen.has(cursor)) codexRefusal ??= { tool: null };
    if (cursor === undefined || seen.has(cursor)) return listed(count, null);
    seen.add(cursor);
  }
});

function sortedKeysJson(value: unknown): string {
  return JSON.stringify(value, (_key, part: unknown) =>
    isDynamicRecord(part)
      ? Object.fromEntries(Object.entries(part).sort(([left], [right]) => compareKeys(left, right)))
      : part,
  );
}

function compareKeys(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function boundedError(text: string): string {
  if (text.length <= INPUT_LIMITS.mcpErrorText) return text;
  return `${text.slice(0, INPUT_LIMITS.mcpErrorText - 1)}…`;
}

function createTransport(
  server: ResolvedMcpServer,
  signIn: McpSignIn | null,
  onChallenge: (challenge: McpChallenge) => void,
  onAnswer?: (answer: McpSignInAnswer) => void,
  onMoved?: () => void,
): Transport {
  const { config } = server;
  const authProvider = signIn?.provider;
  if (config.transport === "http") {
    const headers = authProvider
      ? Object.fromEntries(config.headers.map(({ key, value }) => [key, value]))
      : mcpHandoffHeaders(server);
    const transportFetch = challengeRecordingFetch(onChallenge, config, signIn, onAnswer, onMoved);
    return new StreamableHTTPClientTransport(new URL(authProvider ? config.url : handoffUrl(server)), {
      fetch: transportFetch,
      ...(authProvider ? { authProvider } : {}),
      requestInit: { headers },
    });
  }
  const launchEnvironment = mcpLaunchEnvironment(server, MCP_TOOL_CALL_TIMEOUT_MS);
  return new TailedStdioTransport({
    command: server.command ?? config.command,
    args: server.args,
    ...(server.workingDirectory ? { cwd: server.workingDirectory } : {}),
    env: mcpStdioEnvironment(launchEnvironment),
  });
}

export function mcpStdioEnvironment(launchEnvironment: Record<string, string>): Record<string, string> {
  return {
    ...getDefaultEnvironment(),
    ...windowsSystemEnvironment(launchEnvironment),
    ...launchEnvironment,
  };
}

const WINDOWS_SYSTEM_VARIABLES = ["COMSPEC", "PATHEXT", "PROGRAMDATA", "PROGRAMFILES(X86)", "PROGRAMW6432", "WINDIR"];

function windowsSystemEnvironment(launchEnvironment: Record<string, string>): Record<string, string> {
  if (process.platform !== "win32") return {};
  const configured = new Set(Object.keys(launchEnvironment).map((name) => name.toUpperCase()));
  const environment: Record<string, string> = {};
  for (const name of WINDOWS_SYSTEM_VARIABLES) {
    const value = process.env[name];
    if (value !== undefined && !configured.has(name)) environment[name] = value;
  }
  return environment;
}

function handoffUrl(server: ResolvedMcpServer): string {
  return server.proxied ? server.url : server.config.url;
}

function challengeRecordingFetch(
  onChallenge: (challenge: McpChallenge) => void,
  config: McpServerConfig,
  signIn: McpSignIn | null,
  onAnswer?: (answer: McpSignInAnswer) => void,
  onMoved?: () => void,
): FetchLike {
  const resource = config.url;
  const request = signIn
    ? botProtectionRefusingFetch(secureOAuthFetch({ resource, mcpTraffic: true }))
    : failureRecordingFetch(fetchAgainWhenNotConnected);
  const run = withSearchConsoleMcp(withMicrosoftGraphMcpFetch(request, resource), resource);
  const send = signIn ? signIn.watchRegistration(run) : botProtectionRefusingFetch(run);
  return async (input, init) => {
    const response = await send(input, init);
    if (response.redirected && new URL(response.url).origin !== new URL(input).origin) onMoved?.();
    const signInCall =
      signIn !== null &&
      init?.method === "POST" &&
      !hasMcpCredentialHeader(config) &&
      normalizeResource(String(input)) === normalizeResource(resource);
    const sentToken = signInCall ? bearerToken(init?.headers) : undefined;
    if (signInCall) onAnswer?.(signInAnswer(response, sentToken));
    if (signIn && (response.status !== 403 || !signInCall)) return response;
    if (response.status === 401 || response.status === 403) {
      const challenge = response.headers.get("www-authenticate") ?? "";
      const bearer = /(?:^|,)\s*bearer\b/iu.test(challenge);
      const scope = response.status === 403 ? insufficientScopeChallenge(challenge) : undefined;
      const insufficientScope = scope !== undefined;
      if (signIn && (insufficientScope || !sentToken)) return response;
      onChallenge({
        ...(sentToken ? { refusedToken: sentToken } : {}),
        status: response.status,
        bearer: (response.status === 401 && bearer) || insufficientScope,
        insufficientScope,
        ...(scope !== undefined ? { scope } : {}),
        resourceMetadata: /\bresource_metadata\s*=/iu.test(challenge),
        url: response.url || input.toString(),
      });
    } else if (redirectsHereWithCookie(response, input)) {
      onChallenge({
        status: response.status,
        bearer: false,
        resourceMetadata: false,
        cookieCheck: true,
        url: input.toString(),
      });
    }
    return response;
  };
}

function bearerToken(headers: RequestInit["headers"]): string | undefined {
  return new Headers(headers).get("authorization")?.match(/^Bearer (\S+)$/iu)?.[1];
}

function signInAnswer(response: Response, sentToken: string | undefined): McpSignInAnswer {
  if (response.status !== 401) return {};
  const { scope, error } = extractWWWAuthenticateParams(response);
  return { scope, refusedToken: error === "insufficient_scope" ? undefined : sentToken };
}

function redirectsHereWithCookie(response: Response, requested: string | URL): boolean {
  const location = response.headers.get("location");
  if (!REDIRECT_STATUSES.has(response.status) || location === null) return false;
  if (response.headers.getSetCookie().length === 0 || !URL.canParse(location, requested)) return false;
  return withoutHash(new URL(location, requested)) === withoutHash(new URL(requested));
}

function botProtectionRefusingFetch(fetchFn: FetchLike): FetchLike {
  return async (input, init) => refuseBotProtection(await fetchFn(input, init), input);
}

async function refuseBotProtection(response: Response, input: string | URL): Promise<Response> {
  if (!isBotProtectionReply(response)) return response;
  await response.body?.cancel();
  throw new McpBotProtection(new URL(response.url || String(input)).hostname);
}

function isBotProtectionReply(response: Response): boolean {
  if (response.status !== 403 && response.status !== 429) return false;
  const vercel = mitigation(response, "x-vercel-mitigated");
  return vercel === "challenge" || vercel === "deny" || mitigation(response, "cf-mitigated") === "challenge";
}

function mitigation(response: Response, header: string): string | undefined {
  return response.headers.get(header)?.trim().toLowerCase();
}

class McpBotProtection extends Error {
  constructor(readonly host: string) {
    super("The bot protection of the server refused the request.");
  }
}

async function fetchAgainWhenNotConnected(input: string | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (init?.signal?.aborted || !notConnected(error)) throw error;
    return await fetch(input, init);
  }
}

function failureRecordingFetch(fetchFn: FetchLike): FetchLike {
  return async (input, init) => {
    try {
      return await fetchFn(input, init);
    } catch (error) {
      recordFailedRequest(error, input);
      throw error;
    }
  };
}

const ORIGIN_METADATA = ["/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server"];

function resourceMetadata(url: string): string[] {
  const path = new URL(url).pathname.replace(/\/+$/u, "");
  return path ? [`/.well-known/oauth-protected-resource${path}`, ...ORIGIN_METADATA] : ORIGIN_METADATA;
}

function signInMetadata(url: string): string[] {
  return [...resourceMetadata(url), "/.well-known/openid-configuration"];
}

const advertisesOAuth = Effect.fnUntraced(function* (url: string, remainingMs: number, paths: readonly string[]) {
  if (isOutlookMcpUrl(url) || isSearchConsoleMcpUrl(url)) return true;
  if (remainingMs <= 0) return null;
  const { origin } = new URL(url);
  const lookups = paths.map((path) =>
    Effect.tryPromise({
      try: async (signal): Promise<boolean | null> => {
        const response = await fetch(`${origin}${path}`, { signal, headers: { accept: "application/json" } });
        await response.body?.cancel();
        if (response.ok) return (response.headers.get("content-type") ?? "").includes("json");
        return response.status === 404 || response.status === 410 || response.status === 401 ? false : null;
      },
      catch: (cause) => new McpProbeFailure({ cause }),
    }).pipe(Effect.catch(() => Effect.succeed(null))),
  );
  const found: readonly (boolean | null)[] = yield* Effect.all(lookups, { concurrency: "unbounded" }).pipe(
    Effect.timeoutOrElse({ duration: remainingMs, orElse: () => Effect.succeed([null]) }),
  );
  if (found.includes(true)) return true;
  return found.includes(null) ? null : false;
});

function lookupAfterRefusal(challenge: McpChallenge | null): AuthorizationServerLookup {
  return challenge?.insufficientScope ? "this-server-or-origin" : "this-server";
}

const offersSignIn = Effect.fnUntraced(function* (url: string, remainingMs: number, lookup: AuthorizationServerLookup) {
  if (remainingMs <= 0) return false;
  const controller = new AbortController();
  const fetchFn: FetchLike = (input, init) => fetch(input, { ...init, signal: controller.signal });
  return yield* namesAuthorizationServer(normalizeResource(url) ?? url, fetchFn, lookup).pipe(
    Effect.map((issuer) => issuer !== null),
    Effect.timeoutOrElse({ duration: remainingMs, orElse: () => Effect.succeed(false) }),
    Effect.catch(() => Effect.succeed(false)),
    Effect.ensuring(Effect.sync(() => controller.abort())),
  );
});

const closeQuietlyEffect = Effect.fnUntraced(function* (client: ProbeClient, transport: Pick<Transport, "close">) {
  yield* probeIo(() => client.close()).pipe(Effect.catch(() => Effect.void));
  yield* probeIo(() => transport.close()).pipe(Effect.catch(() => Effect.void));
});

class McpTimeout extends Error {
  constructor(
    readonly timeoutMs: number,
    readonly output: ServerOutput | null = null,
  ) {
    super(`Timed out after ${timeoutMs}ms.`);
  }
}

interface ServerOutput {
  readonly output: string;
  readonly cut: boolean;
}

class McpInitializeUnreadable extends Error {
  constructor() {
    super("The server answered initialize with a result that is not an MCP initialize result.");
  }
}

function unreadableInitialize(failure: McpProbeFailure, transport: Pick<Transport, "close">): McpProbeFailure {
  return !(transport instanceof TailedStdioTransport) && failure.cause instanceof z.core.$ZodError
    ? new McpProbeFailure({ cause: new McpInitializeUnreadable() })
    : failure;
}

class McpToolListUnreadable extends Error {
  constructor() {
    super("The server answered tools/list with a result that is not a tool list.");
  }
}

function unreadableToolList(failure: McpProbeFailure): McpProbeFailure {
  if (!(failure.cause instanceof z.core.$ZodError)) return failure;
  logger.warn("An MCP server gave no tool list that OpenBot can read.", {
    message: failure.cause.message.slice(0, 500),
  });
  return new McpProbeFailure({ cause: new McpToolListUnreadable() });
}

class McpServerExit extends Error {
  constructor(
    readonly output: string,
    readonly cut: boolean,
    readonly code: number | null,
  ) {
    super("The MCP server stopped before it answered.");
  }
}

function serverOutput(error: ServerOutput, config: McpServerConfig): string {
  const output = redactMcpSecrets(error.output, config).trim();
  if (!error.cut && output.length <= MCP_STDERR_SHOWN) return output;
  return `…${output.slice(-MCP_STDERR_SHOWN).replace(/^[\uDC00-\uDFFF]/u, "")}`;
}

function serverExitText(error: McpServerExit, config: McpServerConfig): string {
  const code = error.code === null ? null : String(error.code);
  if (!error.output)
    return code === null
      ? sourceText("error.backend.mcpServerExited")
      : sourceText("error.backend.mcpServerExitedSilentlyWithCode", { code });
  const detail = serverOutput(error, config);
  return code === null
    ? sourceText("error.backend.mcpServerExitedWithOutput", { detail })
    : sourceText("error.backend.mcpServerExitedWithCode", { code, detail });
}

function describeMcpError(error: unknown, config: McpServerConfig, host = mcpServerHost(config)): string {
  const described = describeMcpErrorText(error, config, host);
  const bridgeUrl = mcpRemoteBridgeUrl(config);
  if (
    bridgeUrl === null ||
    !(error instanceof McpTimeout || error instanceof McpServerExit || isConnectionClosed(error))
  )
    return described;
  return sourceText("error.backend.mcpRemoteBridge", { reason: described, url: bridgeUrl });
}

function describeMcpErrorText(error: unknown, config: McpServerConfig, host: string | null): string {
  if (error instanceof McpTimeout && error.output && isPackageDownloadUnfinished(error.output.output))
    return sourceText("error.backend.mcpServerDownloadUnfinished", { seconds: Math.round(error.timeoutMs / 1000) });
  if (error instanceof McpTimeout && error.output)
    return sourceText("error.backend.mcpServerNoAnswerWithOutput", {
      seconds: Math.round(error.timeoutMs / 1000),
      detail: serverOutput(error.output, config),
    });
  if (error instanceof McpTimeout)
    return sourceText("error.backend.mcpServerNoAnswer", { seconds: Math.round(error.timeoutMs / 1000) });
  if (error instanceof UnauthorizedError) return sourceText("error.backend.mcpSignInNotAccepted");
  if (error instanceof McpBotProtection)
    return sourceText("error.backend.mcpServerBlocksNetwork", { host: error.host });
  const unusableCaFile = error instanceof McpServerExit ? UNUSABLE_CA_FILE.exec(error.output)?.[1] : undefined;
  if (unusableCaFile)
    return sourceText("error.backend.mcpServerCaFileUnusable", { path: redactMcpSecrets(unusableCaFile, config) });
  if (error instanceof McpServerExit && isPackageDownloadFailure(error.output))
    return sourceText("error.backend.mcpServerDownloadFailed");
  if (error instanceof McpServerExit) return serverExitText(error, config);
  if (config.transport === "stdio" && isConnectionClosed(error)) return sourceText("error.backend.mcpServerExited");
  if (config.transport === "http") {
    const described = describeConnectionFailure(error, config.url);
    if (described) return described;
  }
  if (config.id === GITHUB_CONNECTOR_MCP_SERVER_ID && isGitHubToolServerUnreachable(error))
    return GITHUB_TOOL_SERVER_UNREACHABLE;
  const refusal = config.id === GITHUB_CONNECTOR_MCP_SERVER_ID ? gitHubConnectionRefusal(error) : null;
  if (refusal) return refusal;
  const status = httpStatus(error);
  if (status !== null) return httpStatusMessage(status, host);
  if (config.transport === "http" && isNetworkFailure(error)) return unreachableText(error);
  if (config.transport === "http" && error instanceof McpInitializeUnreadable)
    return hasMcpCredentialHeader(config)
      ? sourceText("error.backend.mcpServerKeyNotAccepted")
      : sourceText("error.backend.mcpServerIncompatible");
  if (error instanceof McpToolListUnreadable) return sourceText("error.backend.mcpServerNoToolList");
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("ENOENT")) return sourceText("error.backend.mcpCommandNotFound", { command: config.command });
  return redactMcpSecrets(message, config);
}

function mcpRemoteBridgeUrl(config: McpServerConfig): string | null {
  if (config.transport !== "stdio") return null;
  const words = [basename(config.command), ...config.args];
  const bridge = words.findIndex((word) => /^mcp-remote(@\S*)?$/u.test(word.trim()));
  if (bridge === -1) return null;
  for (const word of words.slice(bridge + 1)) {
    if (!URL.canParse(word.trim())) continue;
    const url = new URL(word.trim());
    if (url.protocol === "http:" || url.protocol === "https:") return `${url.origin}${url.pathname}`;
  }
  return null;
}

const UNUSABLE_CA_FILE = /(?:could not (?:find|load)(?: the)?|invalid) CA file:? '([^'\n]{1,300})'/u;
const BUN_DOWNLOAD_FAILURE = /error: \w+ downloading (?:package manifest|tarball) /u;
const BUN_DOWNLOAD_START = /^Resolving dependencies$/mu;
const BUN_DOWNLOAD_END = /^Resolved, downloaded and extracted /mu;
const NPM_DOWNLOAD_FAILURE =
  /npm (?:ERR!|error) (?:code|errno) (?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)\b/u;

function isPackageDownloadFailure(output: string): boolean {
  return BUN_DOWNLOAD_FAILURE.test(output) || NPM_DOWNLOAD_FAILURE.test(output);
}

function isPackageDownloadUnfinished(output: string): boolean {
  return BUN_DOWNLOAD_START.test(output) && !BUN_DOWNLOAD_END.test(output);
}

function isConnectionClosed(error: unknown): boolean {
  return error instanceof McpError && error.code === ErrorCode.ConnectionClosed;
}

const NETWORK_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "EHOSTUNREACH",
]);

function causeChain(error: unknown): Error[] {
  const chain: Error[] = [];
  for (let current = error; current instanceof Error && chain.length < 4; current = current.cause) chain.push(current);
  return chain;
}

function systemCode(error: Error): string | null {
  const code = isDynamicRecord(error) ? error.code : undefined;
  return typeof code === "string" ? code : null;
}

export function isNetworkFailure(error: unknown): boolean {
  return causeChain(error).some((current) => {
    const code = systemCode(current);
    if (code !== null && NETWORK_ERROR_CODES.has(code)) return true;
    return current instanceof TypeError && current.message === "fetch failed";
  });
}

function unreachableText(error: unknown): string {
  const host = causeChain(error)
    .map(failedRequestHost)
    .find((name) => name !== null);
  return host
    ? sourceText("error.backend.mcpServerUnreachableAt", { host })
    : sourceText("error.backend.mcpServerUnreachable");
}

export function networkFailureCode(error: unknown): string | null {
  return (
    causeChain(error)
      .map(systemCode)
      .find((code) => code !== null) ?? null
  );
}

export const GITHUB_TOOL_SERVER_NETWORK_FAILURE = "github_network_unreachable";

export const GITHUB_TOOL_SERVER_UNREACHABLE =
  "The computer that runs OpenBot cannot reach the GitHub tool server (api.githubcopilot.com), so the GitHub " +
  "tools cannot run now. This is a different address from github.com and api.github.com, so those can still " +
  "work. Tell the user to check the internet connection of that computer, and to make sure that a VPN, a proxy, " +
  "a firewall or a DNS filter there does not block api.githubcopilot.com. Then try again. Do not try another " +
  "credential.";

function isGitHubToolServerUnreachable(error: unknown): boolean {
  return causeChain(error).some(
    (current) => current instanceof StreamableHTTPError && current.message.includes(GITHUB_TOOL_SERVER_NETWORK_FAILURE),
  );
}

function gitHubConnectionRefusal(error: unknown): string | null {
  if (!(error instanceof StreamableHTTPError) || (error.code !== 502 && error.code !== 503)) return null;
  const body = parseRecord(error.message.slice(error.message.indexOf("{")));
  return typeof body?.error === "string" ? body.error : null;
}

function describeConnectionFailure(error: unknown, url: string): string | null {
  for (const current of causeChain(error)) {
    const code = systemCode(current);
    if (code === "ECONNREFUSED" && URL.canParse(url)) {
      const address = new URL(url);
      if (isLoopback(address.hostname))
        return sourceText("error.backend.mcpLocalServerOff", { address: address.origin });
    }
    if (code === "EACCES" || code === "EPERM") return sourceText("error.backend.mcpServerBlocked");
    if (code !== null && UNTRUSTED_CERTIFICATE_CODES.has(code))
      return sourceText("error.backend.mcpServerCertificateUntrusted");
    if (isProtocolMismatch(current, code)) return sourceText("error.backend.mcpServerIncompatible");
  }
  return null;
}

function refusesOlderHandshake(error: unknown): boolean {
  return (
    httpStatus(error) === 400 || causeChain(error).some((current) => isProtocolMismatch(current, systemCode(current)))
  );
}

function isProtocolMismatch(error: Error, code: string | null): boolean {
  if (error instanceof StreamableHTTPError) return error.code === -1 || error.code === 405;
  return error.name === "HTTPParserError" || (code?.startsWith("HPE_") ?? false);
}

const REGISTRATION_REFUSED = sourceText("error.backend.mcpRegistrationRefused");

const REGISTRATION_UNAVAILABLE = sourceText("error.backend.mcpSignInAppNeeded");

function isAccessRefusal(status: number | null): boolean {
  return status === 401 || status === 403;
}

function isRegistrationRefusal(error: unknown, signIn: McpSignIn): boolean {
  if (signIn.registrationUnsupported()) return true;
  const status = signIn.registrationStatus();
  if (isAccessRefusal(status)) return true;
  if (signIn.registrationRedirectRefused()) return true;
  if (!signIn.registrationFailed() && status === null) return false;
  if (
    error instanceof AccessDeniedError ||
    error instanceof UnauthorizedClientError ||
    error instanceof InvalidClientError ||
    error instanceof InvalidClientMetadataError
  )
    return true;
  return isAccessRefusal(httpStatus(error));
}

function httpStatusMessage(status: number, host: string | null): string {
  if (isAccessRefusal(status)) return sourceText("error.backend.mcpServerHttpCredentials", { status });
  if (status === 404 || status === 410) return sourceText("error.backend.mcpServerHttpUrl", { status });
  if (status >= 500 && host) return sourceText("error.backend.mcpServerTemporaryFailure", { host });
  return `The server answered ${status}.`;
}

function mcpServerHost(config: McpServerConfig): string | null {
  return config.transport === "http" ? (URL.parse(config.url)?.hostname ?? null) : null;
}

function httpStatus(error: unknown): number | null {
  if (!(error instanceof Error)) return null;
  const code = isDynamicRecord(error) ? error.code : undefined;
  if (typeof code === "number" && code >= 100 && code < 600) return code;
  const match = /\b(4\d\d|5\d\d)\b/u.exec(error.message);
  return match ? Number(match[1]) : null;
}
