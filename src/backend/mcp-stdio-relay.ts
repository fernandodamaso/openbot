import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ReadBuffer, serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js";
import {
  CallToolResultSchema,
  CancelledNotificationSchema,
  ErrorCode,
  isJSONRPCErrorResponse,
  isJSONRPCNotification,
  isJSONRPCRequest,
  isJSONRPCResultResponse,
  type JSONRPCErrorResponse,
  type JSONRPCMessage,
  type JSONRPCRequest,
  type JSONRPCResultResponse,
  type RequestId,
} from "@modelcontextprotocol/sdk/types.js";
import { sourceText } from "@openbot/i18n/source";
import { registerSecretValue } from "@openbot/logging";
import { Effect } from "effect";
import { ChunkedServerResponse } from "./chunked-server-response";
import { cliSpawnTarget } from "./cli";
import {
  boundedError,
  MCP_STDIO_PROBE_TIMEOUT_MS,
  MCP_TOOL_CALL_TIMEOUT_MS,
  type McpToolArguments,
  type McpToolCallResult,
} from "./mcp-probe";
import { McpResultPages, pageReadMessage, withBoundedTools } from "./mcp-result-pages";
import { withResultAsText } from "./mcp-result-text";
import { asksForForm, StdioMcpCalls, type StdioMcpForms, withFormNote } from "./mcp-stdio-forms";
import {
  announceListChanges,
  answerBody,
  forgetLearnedServer,
  isFirstPage,
  type LearnedAnswer,
  learnedInitialize,
  learnedList,
  learnedServerKey,
  learnServer,
  listChangeOf,
  nextPageOf,
  type ServerAnswer,
  type ServerLearner,
  sameAnswer,
  withNextPage,
} from "./mcp-stdio-lists";
import type { SpawnTarget } from "./process-confinement";
import { type ProcessLaunch, type StreamedProcess, stopUnspawned } from "./process-launch";
import { type ProviderClientOperationError, providerCall, providerFailure } from "./provider-client-effects";
import { endProcessGroupOnExit, PROVIDER_PROCESS_GROUP, withParentDeathSignal } from "./provider-process-group";
import { stopWindowsProcessTree } from "./windows-process-tree";

export interface StdioMcpLaunch {
  command: string;
  args: readonly string[];
  env: Record<string, string>;
  cwd: string;
  onStartAbandoned?: () => void;
  onRefreshFailed?: (() => void) | undefined;
  lateStartLimitMs?: number;
  launchProcess?: ProcessLaunch | undefined;
  resultsAsText?: true | undefined;
  advertisePageTool?: true | undefined;
  claudeFiles?: true | undefined;
  forms?: StdioMcpForms | undefined;
}

export interface McpRelayAddress {
  readonly url: string;
  readonly token: string;
  serve(listener: RequestListener): void;
  release(): void;
}

export type RelayedMcpToolOutcome = { result: McpToolCallResult } | { error: string };

export interface StdioMcpRelay {
  url: string;
  token: string;
  close: () => Effect.Effect<void, ProviderClientOperationError>;
  connected?: () => Promise<boolean>;
  callTool: (name: string, args: McpToolArguments, startedAt?: number) => Effect.Effect<RelayedMcpToolOutcome | null>;
}

export interface KeptStdioMcpRelay extends StdioMcpRelay {
  rest: () => Effect.Effect<void> | null;
  resume: (launch: StdioMcpLaunch) => Effect.Effect<boolean>;
  endSession: () => void;
}

type OwnAnswer = (answer: JSONRPCResultResponse | JSONRPCErrorResponse | null) => void;

interface Handshake {
  request: RequestId;
  reply: RequestId;
  client: string;
  answer: ServerAnswer | null;
}

interface ServerOutput {
  transport: StreamableHTTPServerTransport | null;
  pending: Set<RequestId>;
  listing: Map<RequestId, { method: string; firstPage: boolean }>;
  toolCalls: StdioMcpCalls;
  served: Map<string, LearnedAnswer>;
  own: Map<RequestId, OwnAnswer>;
  handshake: Handshake | null;
  kept: boolean;
  startSettled: boolean;
  ended: boolean;
  learner: ServerLearner | null;
  keepSession: (() => boolean) | null;
  refusedRequest: boolean;
  pages: McpResultPages;
  scope: string;
}

interface ClientSession {
  readonly key: string;
  readonly initialize: JSONRPCRequest;
  readonly started: JSONRPCResultResponse["result"] | null;
}

interface ServedSession extends ClientSession {
  readonly served: Map<string, LearnedAnswer>;
}

interface Standby extends ServedSession {
  queue: JSONRPCMessage[];
  waking: boolean;
  old?: boolean;
}

interface ServerProcess {
  readonly child: StreamedProcess;
  readonly forceStop: () => void;
}

interface RunningServer {
  server: ServerProcess | null;
  standby: Standby | null;
  session: ClientSession | null;
  initialized: boolean;
  output: ServerOutput;
  keptUntil: ReturnType<typeof setTimeout> | null;
}

const STOP_GRACE_MS = 2_000;

const OUTPUT_DRAIN_MS = 1_000;

const LISTS_CHECK_LIMIT_MS = 10_000;

const LEFT_SESSION_GRACE_MS = 5 * 60_000;

function stdioMcpRelay(firstLaunch: StdioMcpLaunch, token: string, keepsSessions: boolean) {
  const expected = Buffer.from(`Bearer ${token}`);
  const transports = new Set<StreamableHTTPServerTransport>();
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  const openResponses = new Map<StreamableHTTPServerTransport, number>();
  const leaveTimers = new Map<StreamableHTTPServerTransport, ReturnType<typeof setTimeout>>();
  const listening = new Set<StreamableHTTPServerTransport>();
  const endedStreams = new WeakSet<StreamableHTTPServerTransport>();
  const children = new Set<ServerProcess>();
  const running: RunningServer[] = [];
  const pages = new McpResultPages();
  let starting: RunningServer | null = null;
  let connectedBefore = false;
  let closing = false;
  let launch = firstLaunch;
  let resting: ServedSession | null = null;
  let asleep = false;
  let refreshed = Promise.resolve(true);
  let left = false;
  const anyAge = launch.onRefreshFailed !== undefined;

  const authorized = (request: IncomingMessage) => {
    const header = Buffer.from(request.headers.authorization ?? "");
    return header.length === expected.length && timingSafeEqual(header, expected);
  };

  const newestInitialized = () =>
    running.findLast(({ initialized, server }) => initialized && (!server || server.child.stdin.writable === true));

  const stayInSession = (transport: StreamableHTTPServerTransport) => {
    clearTimeout(leaveTimers.get(transport));
    leaveTimers.delete(transport);
  };

  const closeLeftSessionLater = (transport: StreamableHTTPServerTransport) => {
    stayInSession(transport);
    if (closing || !transports.has(transport)) return;
    const timer = setTimeout(() => {
      const entry = running.find(({ output }) => output.transport === transport);
      if (entry && (entry.output.own.size > 0 || entry === newestInitialized()))
        return closeLeftSessionLater(transport);
      void transport.close().catch(() => undefined);
    }, LEFT_SESSION_GRACE_MS);
    timer.unref();
    leaveTimers.set(transport, timer);
  };

  const followSession = (
    transport: StreamableHTTPServerTransport,
    request: IncomingMessage,
    response: ServerResponse,
  ) => {
    const opensStream = request.method === "GET";
    stayInSession(transport);
    if (opensStream) {
      endedStreams.delete(transport);
      listening.add(transport);
    }
    openResponses.set(transport, (openResponses.get(transport) ?? 0) + 1);
    response.once("close", () => {
      const open = (openResponses.get(transport) ?? 1) - 1;
      if (open > 0) openResponses.set(transport, open);
      else openResponses.delete(transport);
      if (opensStream) {
        endedStreams.add(transport);
        listening.delete(transport);
      }
      if (open === 0 && endedStreams.has(transport)) closeLeftSessionLater(transport);
    });
  };

  const addServer = (transport: StreamableHTTPServerTransport | null, standby: Standby | null, scope: string) => {
    const output = serverOutput(transport, standby !== null, pages, scope);
    const entry: RunningServer = {
      server: null,
      standby,
      session: standby,
      initialized: false,
      output,
      keptUntil: null,
    };
    running.push(entry);
    return entry;
  };

  const removeServer = (entry: RunningServer) => {
    if (entry.keptUntil) clearTimeout(entry.keptUntil);
    if (starting === entry) starting = null;
    const index = running.indexOf(entry);
    if (index >= 0) running.splice(index, 1);
  };

  const spawnOrRemove = (entry: RunningServer) => {
    try {
      return startServer(launch, entry.output);
    } catch (error) {
      removeServer(entry);
      throw error;
    }
  };

  const launchServer = (entry: RunningServer, key: string | null) => {
    const { output } = entry;
    output.learner = key === null ? null : learnServer(key);
    if (keepsSessions) output.keepSession = () => entry.output === output && keepEndedSession(entry);
    const server = spawnOrRemove(entry);
    entry.server = server;
    const forget = () => {
      children.delete(server);
      if (entry.server !== server) return;
      removeServer(entry);
      const { transport } = entry.output;
      if (key !== null && !closing && transport && transports.has(transport)) forgetLearnedServer(key);
    };
    children.add(server);
    server.child.once("exit", forget);
    server.child.once("error", forget);
  };

  const write = ({ server, output }: RunningServer, message: JSONRPCMessage) => {
    output.learner?.sent(message);
    server?.child.stdin.write(serializeMessage(message));
  };

  const ask = (entry: RunningServer, method: string, params: JSONRPCRequest["params"]) =>
    new Promise<ServerAnswer | null>((resolve) => {
      const id = `openbot-${randomBytes(12).toString("hex")}`;
      entry.output.own.set(id, (answer) => {
        entry.output.own.delete(id);
        resolve(answer);
      });
      write(entry, { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
    });

  const askList = async (entry: RunningServer, method: string): Promise<LearnedAnswer | null> => {
    const first = await ask(entry, method, undefined);
    let list = first && answerBody(first);
    for (let cursor = list && nextPageOf(list); list && cursor; cursor = nextPageOf(list)) {
      const page = await ask(entry, method, { cursor });
      if (!page) return null;
      list = withNextPage(list, answerBody(page));
    }
    return list;
  };

  const servedSession = ({ initialized, session, standby, output }: RunningServer): ServedSession | null => {
    if (!initialized || !session || !output.transport || !transports.has(output.transport)) return null;
    const { served } = standby ?? output;
    const tools = served.get("tools/list");
    if (!tools || !("result" in tools)) return null;
    const answer = output.handshake?.answer;
    const started = answer && isJSONRPCResultResponse(answer) ? answer.result : session.started;
    return { ...session, started, served };
  };

  const standByAgain = (entry: RunningServer, session: ServedSession) => {
    const { output, server } = entry;
    void refusePending(output);
    entry.output = serverOutput(output.transport, true, pages, output.scope);
    output.transport = null;
    entry.server = null;
    entry.session = session;
    entry.standby = { ...session, queue: [], waking: false };
    if (!running.includes(entry)) running.push(entry);
    return server ? stopServer(server) : Promise.resolve();
  };

  const keepEndedSession = (entry: RunningServer) => {
    const session = closing || entry.standby ? null : servedSession(entry);
    if (!session) return false;
    void standByAgain(entry, session);
    return true;
  };

  const standBy = (
    transport: StreamableHTTPServerTransport,
    initialize: JSONRPCRequest,
    key: string,
    scope: string,
  ) => {
    const result = connectedBefore ? null : learnedInitialize(key, anyAge);
    connectedBefore = true;
    if (!result) return null;
    const entry = addServer(
      transport,
      {
        key,
        initialize,
        started: result,
        served: new Map(),
        queue: [],
        waking: false,
        old: learnedInitialize(key) === null,
      },
      scope,
    );
    void transport.send({ jsonrpc: "2.0", id: initialize.id, result }).catch(() => undefined);
    return entry;
  };

  const replaySession = async (
    entry: RunningServer,
    standby: Standby,
    wokenBy: RequestId | undefined,
  ): Promise<boolean> => {
    const { output, server } = entry;
    const started = await ask(entry, "initialize", standby.initialize.params);
    if (!started || entry.standby !== standby) return false;
    if (isJSONRPCErrorResponse(started) || started.result.protocolVersion !== standby.started?.protocolVersion) {
      left ||= !isJSONRPCErrorResponse(started);
      if (server) await stopServer(server);
      return false;
    }
    output.handshake = {
      request: started.id,
      reply: started.id,
      client: handshakeClient(standby.initialize),
      answer: keepsSessions ? announceListChanges(started) : started,
    };
    write(entry, { jsonrpc: "2.0", method: "notifications/initialized" });
    standby.old = false;
    const lists = await Promise.all(
      [...standby.served].map(async ([method, served]) => {
        const list = await askList(entry, method);
        if (!list) return undefined;
        output.served.set(method, list);
        return sameAnswer(list, served) ? undefined : listChangeOf(method);
      }),
    );
    if (output.ended || entry.standby !== standby) return false;
    const { transport } = output;
    const related =
      wokenBy === undefined || (transport && listening.has(transport)) ? {} : { relatedRequestId: wokenBy };
    for (const method of new Set(lists)) {
      if (!method) continue;
      await transport?.send({ jsonrpc: "2.0", method }, related).catch(() => undefined);
    }
    entry.standby = null;
    for (const message of standby.queue) write(entry, message);
    return started.result.instructions === standby.started?.instructions && lists.every((method) => !method);
  };

  const wake = async (entry: RunningServer, standby: Standby, wokenBy?: RequestId): Promise<boolean> => {
    if (standby.waking || closing) return false;
    standby.waking = true;
    try {
      launchServer(entry, standby.key);
    } catch {
      forgetLearnedServer(standby.key);
      endServer(launch, entry.output);
      return false;
    }
    const { server } = entry;
    const limit = setTimeout(() => {
      if (server) void stopServer(server);
    }, launch.lateStartLimitMs ?? MCP_STDIO_PROBE_TIMEOUT_MS);
    return await replaySession(entry, standby, wokenBy).finally(() => clearTimeout(limit));
  };

  const refresh = (entry: RunningServer, standby: Standby) => {
    if (!standby.old || standby.waking || closing) return;
    refreshed = wake(entry, standby).then(() => {
      const connected = entry.server !== null && entry.standby !== standby;
      if (!connected && !closing && !left) launch.onRefreshFailed?.();
      return connected;
    });
  };

  const submit = (entry: RunningServer, message: JSONRPCRequest, wokenBy?: RequestId) => {
    const { standby } = entry;
    if (!standby) return write(entry, message);
    standby.queue.push(message);
    void wake(entry, standby, wokenBy);
  };

  const cancel = (entry: RunningServer, requestId: RequestId) => {
    const { standby, output } = entry;
    output.toolCalls.cancel(requestId);
    if (!standby) return write(entry, { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId } });
    standby.queue = standby.queue.filter((queued) => !isJSONRPCRequest(queued) || queued.id !== requestId);
  };

  const learnedAnswer = ({ key, served, waking, old }: Standby, request: JSONRPCRequest): LearnedAnswer | null => {
    if (waking && !old) return null;
    if (request.method === "ping") return { result: {} };
    const list = isFirstPage(request) ? learnedList(key, request.method, anyAge) : null;
    if (list) served.set(request.method, list);
    return list;
  };

  const receiveInStandby = (entry: RunningServer, standby: Standby, message: JSONRPCMessage) => {
    if (isJSONRPCRequest(message)) {
      const answer = learnedAnswer(standby, message);
      if (answer) {
        const reply = { jsonrpc: "2.0" as const, id: message.id, ...answer };
        const sent =
          message.method === "tools/list"
            ? withBoundedTools(reply, launch.advertisePageTool === true && isFirstPage(message))
            : reply;
        void entry.output.transport?.send(sent).catch(() => undefined);
        if (message.method === "tools/list") refresh(entry, standby);
        return;
      }
      entry.output.pending.add(message.id);
      if (message.method === "tools/call") entry.output.toolCalls.start(message);
      submit(entry, message, message.id);
      return;
    }
    if (!isJSONRPCNotification(message)) return write(entry, message);
    if (message.method === "notifications/initialized") entry.initialized = true;
    else if (message.method === "notifications/cancelled") {
      const cancelled = CancelledNotificationSchema.safeParse(message);
      if (cancelled.success && cancelled.data.params.requestId !== undefined)
        cancel(entry, cancelled.data.params.requestId);
    } else if (standby.waking) standby.queue.push(message);
  };

  const adoptStartingServer = (transport: StreamableHTTPServerTransport, request: JSONRPCRequest, key: string) => {
    const entry = starting;
    const handshake = entry?.output.handshake;
    if (!entry || !handshake || handshake.client !== handshakeClient(request)) return null;
    starting = null;
    if (handshake.answer && isJSONRPCErrorResponse(handshake.answer)) {
      stopEntry(entry);
      return null;
    }
    entry.output.transport = transport;
    entry.session = { key, initialize: request, started: null };
    handshake.reply = request.id;
    if (handshake.answer) void transport.send({ ...handshake.answer, id: request.id }).catch(() => undefined);
    else entry.output.pending.add(request.id);
    return entry;
  };

  const keepStarting = (entry: RunningServer) => {
    const handshake = entry.output.handshake;
    if (starting || !handshake || !running.includes(entry)) return false;
    if (handshake.answer && isJSONRPCErrorResponse(handshake.answer)) return false;
    entry.output.transport = null;
    entry.output.pending.clear();
    entry.output.kept = true;
    starting = entry;
    entry.keptUntil ??= setTimeout(() => giveUpUnansweredStart(entry), MCP_STDIO_PROBE_TIMEOUT_MS);
    return true;
  };

  const giveUpUnansweredStart = (entry: RunningServer) => {
    if (closing || entry.output.handshake?.answer) return;
    if (starting === entry) starting = null;
    reportFailedStart(launch, entry.output);
    stopEntry(entry);
  };

  const stopEntry = (entry: RunningServer) => {
    if (entry.server) void stopServer(entry.server);
    else removeServer(entry);
  };

  const open = (response: ServerResponse) => {
    let live: RunningServer | null = null;
    let abandoned = false;
    let closed = false;
    const scope = randomBytes(12).toString("hex");
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomBytes(16).toString("hex"),
      onsessioninitialized: (id) => {
        sessions.set(id, transport);
      },
    });
    transports.add(transport);
    transport.onmessage = (message) => {
      const pageRead = pageReadMessage(message);
      if (pageRead) {
        void transport
          .send({ jsonrpc: "2.0", id: pageRead.id, result: pages.read(pageRead.cursor, scope) })
          .catch(() => undefined);
        return;
      }
      const initialize = isJSONRPCRequest(message) && message.method === "initialize" ? message : null;
      const key = initialize ? learnedServerKey(launch, initialize) : null;
      if (!live && initialize && key !== null) {
        live = adoptStartingServer(transport, initialize, key) ?? standBy(transport, initialize, key, scope);
        if (live) {
          live.output.scope = scope;
          return;
        }
      }
      if (live?.standby) return receiveInStandby(live, live.standby, message);
      if (!live) {
        const entry = addServer(transport, null, scope);
        if (initialize && key !== null) entry.session = { key, initialize, started: null };
        launchServer(entry, key);
        refreshed = Promise.resolve(true);
        live = entry;
      }
      const output = live.output;
      if (isJSONRPCRequest(message)) {
        output.pending.add(message.id);
        if (message.method === "tools/call") output.toolCalls.start(message);
        if (listChangeOf(message.method))
          output.listing.set(message.id, { method: message.method, firstPage: isFirstPage(message) });
      }
      if (initialize && !output.handshake)
        output.handshake = {
          request: initialize.id,
          reply: initialize.id,
          client: handshakeClient(initialize),
          answer: null,
        };
      if (isJSONRPCNotification(message) && message.method === "notifications/initialized") {
        if (live.initialized) return;
        live.initialized = true;
      }
      const cancelled = CancelledNotificationSchema.safeParse(message);
      if (cancelled.success && cancelled.data.params.requestId !== undefined)
        output.toolCalls.cancel(cancelled.data.params.requestId);
      write(live, message);
    };
    const settleAbandonedStart = (entry: RunningServer) => {
      if (keepStarting(entry)) return;
      entry.output.kept = true;
      reportFailedStart(launch, entry.output);
      entry.output.startSettled = true;
      stopEntry(entry);
    };
    transport.onclose = () => {
      closed = true;
      pages.clear(scope);
      transports.delete(transport);
      stayInSession(transport);
      if (transport.sessionId) sessions.delete(transport.sessionId);
      if (!live || live.output.transport !== transport) return;
      if (abandoned) return settleAbandonedStart(live);
      if (live.output.ended) return;
      left = true;
      live.output.startSettled = true;
      stopEntry(live);
    };
    response.once("close", () => {
      if (response.writableFinished || closing) return;
      abandoned = true;
      if (!closed) {
        void transport.close().catch(() => undefined);
        return;
      }
      if (live && live.output.transport === transport && !live.output.startSettled) settleAbandonedStart(live);
    });
    return transport;
  };

  const handle = (request: IncomingMessage, response: ServerResponse) => {
    if (!authorized(request)) {
      response.writeHead(401).end();
      return;
    }
    const id = request.headers["mcp-session-id"];
    const existing = typeof id === "string" ? sessions.get(id) : undefined;
    if (typeof id === "string" && !existing) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Session not found" } }));
      return;
    }
    if (asleep && (!existing || request.method === "POST")) {
      response.writeHead(existing ? 503 : 401).end();
      return;
    }
    if (existing) followSession(existing, request, response);
    const transport = existing ?? open(response);
    void transport
      .handleRequest(request, response)
      .catch(() => {
        if (!response.headersSent) response.writeHead(500).end();
      })
      .finally(() => {
        if (!existing && !transport.sessionId) void transport.close();
      });
  };

  const callTool = (name: string, args: McpToolArguments, startedAt?: number) =>
    Effect.callback<RelayedMcpToolOutcome | null>((resume, signal) => {
      const target = newestInitialized();
      if (closing || !target) return resume(Effect.succeed(null));
      const id = `openbot-${randomBytes(12).toString("hex")}`;
      target.output.own.set(id, (answer) => {
        target.output.own.delete(id);
        resume(Effect.succeed(relayedOutcome(answer)));
      });
      const request = { jsonrpc: "2.0" as const, id, method: "tools/call", params: { name, arguments: args } };
      target.output.toolCalls.start(request, startedAt);
      submit(target, request);
      signal.addEventListener("abort", () => {
        if (target.output.own.delete(id)) cancel(target, id);
      });
    }).pipe(
      Effect.timeoutOrElse({
        duration: MCP_TOOL_CALL_TIMEOUT_MS,
        orElse: () =>
          Effect.succeed({
            error: sourceText("error.backend.mcpServerNoAnswer", { seconds: MCP_TOOL_CALL_TIMEOUT_MS / 1000 }),
          }),
      }),
    );

  const stopServers = async (kept: StreamableHTTPServerTransport | null = null) => {
    for (const entry of running) entry.output.startSettled = true;
    const ended = [...transports].filter((transport) => transport !== kept);
    const servers = [...children];
    await Promise.all(ended.map((transport) => transport.close().catch(() => undefined)));
    await Promise.all(servers.map(stopServer));
  };

  const rest = () => {
    if (closing) return null;
    const kept = running.findLast((entry) => servedSession(entry) !== null);
    const session = kept ? servedSession(kept) : null;
    if (!kept || !session) return null;
    asleep = true;
    resting = session;
    const stopped = standByAgain(kept, session);
    return Effect.promise(async () => {
      await Promise.all([stopped, stopServers(kept.output.transport)]);
    });
  };

  const startResting = (session: ServedSession) =>
    Effect.suspend(() => {
      const kept = running.find(({ standby }) => standby !== null);
      const standby: Standby = { ...session, queue: [], waking: false };
      const entry = kept ?? addServer(null, standby, randomBytes(12).toString("hex"));
      entry.session = session;
      entry.standby = standby;
      asleep = !kept;
      return Effect.promise(() => wake(entry, standby)).pipe(
        Effect.tap((same) =>
          Effect.promise(async () => {
            if (!same || kept) return;
            if (entry.output.refusedRequest && entry.server) return await stopServer(entry.server);
            entry.initialized = true;
            starting = entry;
          }),
        ),
        Effect.onInterrupt(() =>
          Effect.promise(async () => {
            asleep = true;
            if (kept && entry.output.transport) await standByAgain(entry, session);
            else if (entry.server) await stopServer(entry.server);
          }),
        ),
      );
    });

  const resume = (next: StdioMcpLaunch) =>
    Effect.suspend(() => {
      const session = resting;
      if (closing || !session) return Effect.succeed(false);
      const key = learnedServerKey(next, session.initialize);
      launch = next;
      const unchanged =
        key === session.key &&
        [...session.served].every(([method, list]) => {
          const learned = learnedList(key, method);
          return learned !== null && sameAnswer(learned, list);
        });
      const check = startResting({ ...session, key }).pipe(
        Effect.timeoutOrElse({ duration: LISTS_CHECK_LIMIT_MS, orElse: () => Effect.succeed(false) }),
      );
      return (unchanged ? Effect.succeed(true) : check).pipe(
        Effect.tap((same) =>
          Effect.sync(() => {
            if (!same) return;
            asleep = false;
            resting = null;
            connectedBefore = false;
          }),
        ),
      );
    });

  const endSession = () => {
    if (!asleep) return;
    for (const transport of [...transports]) void transport.close().catch(() => undefined);
  };

  const stop = () => {
    closing = true;
    pages.clearAll();
    for (const transport of [...leaveTimers.keys()]) stayInSession(transport);
    return stopServers();
  };

  return { handle, callTool, connected: () => refreshed, rest, resume, endSession, stop };
}

export const startStdioMcpRelay = Effect.fn("StdioMcpRelay.start")(function* (launch: StdioMcpLaunch) {
  const token = randomBytes(32).toString("base64url");
  registerSecretValue(token);
  const { handle, callTool, connected, stop } = stdioMcpRelay(launch, token, false);
  const server = createServer({ ServerResponse: ChunkedServerResponse }, handle);
  yield* providerCall(
    () =>
      new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    return yield* Effect.fail(providerFailure(new Error("The MCP server relay has no port.")));
  }
  const relay: StdioMcpRelay = {
    url: `http://127.0.0.1:${address.port}/mcp`,
    token,
    close: () =>
      providerCall(async () => {
        const stopped = stop();
        const closed = new Promise<void>((resolve) => server.close(() => resolve()));
        server.closeAllConnections();
        await stopped;
        await closed;
      }),
    connected,
    callTool,
  };
  return relay;
});

export function startKeptStdioMcpRelay(launch: StdioMcpLaunch, address: McpRelayAddress): KeptStdioMcpRelay {
  const { handle, stop, ...relay } = stdioMcpRelay(launch, address.token, true);
  address.serve(handle);
  return {
    ...relay,
    url: address.url,
    token: address.token,
    close: () =>
      providerCall(() => {
        address.release();
        return stop();
      }),
  };
}

function serverOutput(
  transport: StreamableHTTPServerTransport | null,
  startSettled: boolean,
  pages: McpResultPages,
  scope: string,
): ServerOutput {
  return {
    transport,
    pending: new Set(),
    listing: new Map(),
    toolCalls: new StdioMcpCalls(),
    served: new Map(),
    own: new Map(),
    handshake: null,
    kept: false,
    startSettled,
    ended: false,
    learner: null,
    keepSession: null,
    refusedRequest: false,
    pages,
    scope,
  };
}

function relayedOutcome(answer: JSONRPCResultResponse | JSONRPCErrorResponse | null): RelayedMcpToolOutcome {
  if (answer === null) return { error: sourceText("error.backend.mcpServerStoppedDuringCall") };
  if (!isJSONRPCResultResponse(answer)) return { error: boundedError(answer.error.message) };
  const decoded = CallToolResultSchema.safeParse(answer.result);
  return decoded.success ? { result: decoded.data } : { error: boundedError(decoded.error.message) };
}

function reportFailedStart(launch: StdioMcpLaunch, output: ServerOutput): void {
  const answer = output.handshake?.answer;
  if (!output.kept || output.startSettled || (answer && isJSONRPCResultResponse(answer))) return;
  output.startSettled = true;
  launch.onStartAbandoned?.();
}

function handshakeClient(request: JSONRPCRequest): string {
  return JSON.stringify([request.params?.protocolVersion, request.params?.capabilities]);
}

function spawnServer(launch: StdioMcpLaunch, target: SpawnTarget): ServerProcess {
  const launchProcess = launch.launchProcess;
  if (launchProcess) {
    const child = launchProcess({
      command: target.command,
      args: target.args,
      ...(launch.cwd ? { cwd: launch.cwd } : {}),
      env: launch.env,
      windowsVerbatimArguments: target.windowsVerbatimArguments,
    });
    return { child, forceStop: () => child.kill("SIGKILL") };
  }
  const parentDeathTarget = withParentDeathSignal(target.command, target.args, { cwd: launch.cwd, env: launch.env });
  const child = spawn(parentDeathTarget.command, parentDeathTarget.args, {
    ...(launch.cwd ? { cwd: launch.cwd } : {}),
    env: launch.env,
    stdio: ["pipe", "pipe", "pipe"],
    detached: PROVIDER_PROCESS_GROUP,
    windowsVerbatimArguments: target.windowsVerbatimArguments,
    windowsHide: true,
  });
  endProcessGroupOnExit(child);
  const pid = child.pid;
  return {
    child,
    forceStop: () => {
      if (pid === undefined) return;
      try {
        process.kill(PROVIDER_PROCESS_GROUP ? -pid : pid, "SIGKILL");
      } catch {}
    },
  };
}

function endServer(launch: StdioMcpLaunch, output: ServerOutput): void {
  output.toolCalls.finishAll();
  reportFailedStart(launch, output);
  for (const answer of [...output.own.values()]) answer(null);
  if (output.keepSession?.()) return;
  const { transport } = output;
  void refusePending(output)
    .then(() => transport?.close())
    .catch(() => undefined);
}

function keepPage(
  { served }: ServerOutput,
  { method, firstPage }: { method: string; firstPage: boolean },
  page: LearnedAnswer,
): void {
  const list = firstPage ? undefined : served.get(method);
  served.set(method, list ? withNextPage(list, page) : page);
}

async function refusePending({ transport, pending }: ServerOutput): Promise<void> {
  const ids = [...pending];
  pending.clear();
  const message = sourceText("error.backend.mcpServerStoppedDuringCall");
  await Promise.all(
    ids.map((id) =>
      transport?.send({ jsonrpc: "2.0", id, error: { code: ErrorCode.InternalError, message } }).catch(() => undefined),
    ),
  );
}

function startServer(launch: StdioMcpLaunch, output: ServerOutput): ServerProcess {
  const server = spawnServer(launch, cliSpawnTarget(launch.command, launch.args));
  const { child } = server;
  child.stderr.resume();
  const buffer = new ReadBuffer();
  const end = () => endServer(launch, output);
  child.stdout.on("data", (chunk: Buffer) => {
    try {
      buffer.append(chunk);
    } catch {
      end();
      return;
    }
    for (;;) {
      let message: ReturnType<ReadBuffer["readMessage"]>;
      try {
        message = buffer.readMessage();
      } catch {
        continue;
      }
      if (!message) break;
      output.learner?.received(message);
      let isToolsList = false;
      let isFirstToolsPage = false;
      let isToolCall = false;
      let formNote: string | null = null;
      if ((isJSONRPCResultResponse(message) || isJSONRPCErrorResponse(message)) && message.id !== undefined) {
        const finished = output.toolCalls.finish(message.id);
        formNote = finished?.note ?? null;
        const ownAnswer = output.own.get(message.id);
        if (ownAnswer) {
          ownAnswer(withFormNote(message, formNote));
          continue;
        }
        output.pending.delete(message.id);
        isToolCall = finished !== null;
        const listed = output.listing.get(message.id);
        if (listed && output.listing.delete(message.id)) {
          keepPage(output, listed, answerBody(message));
          isToolsList = listed.method === "tools/list";
          isFirstToolsPage = isToolsList && listed.firstPage;
        }
        const handshake = output.handshake;
        if (handshake && !handshake.answer && message.id === handshake.request) {
          handshake.answer =
            output.keepSession && isJSONRPCResultResponse(message) ? announceListChanges(message) : message;
          if (isJSONRPCErrorResponse(message)) reportFailedStart(launch, output);
          output.pending.delete(handshake.reply);
          void output.transport?.send({ ...handshake.answer, id: handshake.reply }).catch(() => undefined);
          continue;
        }
      }
      if (launch.forms && asksForForm(message)) {
        void Effect.runPromise(output.toolCalls.answerForm(message, launch.forms)).then((reply) => {
          if (reply) child.stdin.write(serializeMessage(reply));
        });
        continue;
      }
      if (output.toolCalls.withdrawsForm(message)) continue;
      if (!output.transport && output.own.size > 0 && isJSONRPCRequest(message)) {
        output.refusedRequest = true;
        const error = { code: ErrorCode.MethodNotFound, message: "Method not found" };
        child.stdin.write(serializeMessage({ jsonrpc: "2.0", id: message.id, error }));
        continue;
      }
      const asText = withFormNote(launch.resultsAsText ? withResultAsText(message) : message, formNote);
      const withTools = isToolsList
        ? withBoundedTools(asText, launch.advertisePageTool === true && isFirstToolsPage)
        : asText;
      const relayed = isToolCall
        ? output.pages.boundMessage(
            withTools,
            output.scope,
            launch.advertisePageTool === true,
            launch.claudeFiles === true,
          )
        : withTools;
      void output.transport?.send(relayed).catch(() => undefined);
    }
  });
  child.stdin.on("error", () => undefined);
  const exited = () => {
    output.ended = true;
    end();
  };
  child.once("error", exited);
  child.once("exit", () => {
    const stdout = child.stdout;
    if (stdout.readableEnded || stdout.destroyed) return exited();
    const drained = () => {
      clearTimeout(limit);
      exited();
    };
    const limit = setTimeout(drained, OUTPUT_DRAIN_MS);
    stdout.once("end", drained);
    stdout.once("close", drained);
  });
  return server;
}

function stopServer({ child, forceStop }: ServerProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  if (process.platform === "win32") return Effect.runPromise(stopWindowsServerTree(child));
  return new Promise((resolve) => {
    const kill = setTimeout(forceStop, STOP_GRACE_MS);
    const stopped = () => {
      clearTimeout(kill);
      child.off("exit", stopped);
      child.off("error", stopped);
      resolve();
    };
    child.once("exit", stopped);
    child.once("error", stopped);
    child.stdin.end();
    if (!child.kill("SIGTERM")) stopped();
  });
}

const stopWindowsServerTree = (child: StreamedProcess): Effect.Effect<void> =>
  stopUnspawned(child) ? Effect.void : stopWindowsProcessTree(child).pipe(Effect.ignore);
