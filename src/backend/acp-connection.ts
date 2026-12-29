import { execFile, spawn } from "node:child_process";
import { basename } from "node:path";
import { Readable, Writable } from "node:stream";
import { promisify } from "node:util";
import { type Client, ClientSideConnection, ndJsonStream } from "@agentclientprotocol/sdk";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Deferred, Effect } from "effect";
import { retryRefusedRequestsTyped } from "./acp-typed-retry";
import { AgentProcessExitError, type DiagnosticOrigin, ProviderExitedBeforeStartError } from "./agent-client";
import { isPlacedInAgentScope, withLowMemoryExit } from "./agent-process-scope";
import { type AgentCliInfo, cliPathEnvironment, cliSpawnTarget } from "./cli";
import { type DetachedHelperMatch, endDetachedHelpers, findDetachedHelpers } from "./detached-helper-processes";
import { LineTooLongError, limitLineLength, PROVIDER_LINE_LIMIT_BYTES } from "./jsonl";
import type { SpawnTarget } from "./process-confinement";
import { type ProcessLaunch, type StreamedProcess, stopUnspawned } from "./process-launch";
import { processLimitStart } from "./process-limit-start";
import { type ProviderClientOperationError, providerFailure, providerSync } from "./provider-client-effects";
import { endProcessGroupOnExit, PROVIDER_PROCESS_GROUP, withParentDeathSignal } from "./provider-process-group";
import { registerProviderProcess } from "./provider-processes";
import { type ProviderTempOptions, spawnWithProviderTemp } from "./provider-temp";
import { createDiagnosticStream } from "./stderr-diagnostics";
import { reportsWindowsFileBlock, windowsBlockedStart, withWindowsBlockNamed } from "./windows-file-block";
import { endProcessTree } from "./windows-process-tree";

const EXIT_REPORT_WAIT_MS = 2_000;
const CRASH_LINE =
  /^(?:F\d{4} \d\d:\d\d:\d\d|FATAL ERROR:|Fatal Python error:|\*\*\* SIG[A-Z]+ .*received|panic: |fatal error: )/u;
const logger = createOpenBotLogger("acp-connection");
const execFileAsync = promisify(execFile);
interface ProcessEnd {
  ending: string;
  detail: string | null;
  startRefusal?: Error | null;
  child?: StreamedProcess;
}
export type AcpFailureContext = "beforePrompt" | "serverLost" | "request";
export interface AcpConnectionOptions {
  provider: string;
  cli: AgentCliInfo;
  argv: readonly string[];
  env: Record<string, string>;
  extraEnv?: (() => Record<string, string>) | undefined;
  confine?: ((target: SpawnTarget) => SpawnTarget) | undefined;
  causeLine?: ((message: string) => boolean) | undefined;
  privateTemp?: Omit<ProviderTempOptions, "provider"> | undefined;
  launchProcess?: ProcessLaunch | undefined;
  detachedHelper?: DetachedHelperMatch | undefined;
  cwd?: (() => string) | undefined;
  namesWindowsBlock?: boolean;
  label(): string;
  redact(text: string): string;
  consume?: ((message: unknown) => boolean) | undefined;
  historyBackpressure?: () => Promise<void> | undefined;
  retriesRefusedRequestsTyped?: boolean | undefined;
  diagnostic(message: string, origin: DiagnosticOrigin): void;
  exit(error: Error): void;
  client(): Client;
}

export class AcpConnection {
  #process: StreamedProcess | null = null;
  #started: StreamedProcess | null = null;
  #connection: ClientSideConnection | null = null;
  #ended: Deferred.Deferred<ProcessEnd> | null = null;
  #stopping = false;
  #startedAt = 0;
  #lastOutputAt = 0;
  #lastStdoutAt = 0;
  readonly #stoppedProcesses = new WeakSet<StreamedProcess>();
  readonly #unexpectedExits = new WeakSet<Deferred.Deferred<ProcessEnd>>();
  #exited: Deferred.Deferred<void> | null = null;
  constructor(private readonly options: AcpConnectionOptions) {}
  get running(): boolean {
    return this.#process !== null && this.#process.exitCode === null && !this.#stopping;
  }
  get pid(): number | null {
    return this.#process?.pid ?? null;
  }
  get startedAt(): number {
    return this.#startedAt;
  }
  get ended(): Deferred.Deferred<ProcessEnd> | null {
    return this.#ended;
  }
  get lastOutputAt(): number {
    return this.#lastOutputAt;
  }
  get lastStdoutAt(): number {
    return this.#lastStdoutAt;
  }
  get connection(): ClientSideConnection | null {
    return this.#connection;
  }
  requireConnection(): ClientSideConnection {
    if (!this.#connection) throw new Error("ACP connection is not running.");
    return this.#connection;
  }
  start(): void {
    if (this.running) return;
    if (this.options.namesWindowsBlock) withWindowsBlockNamed(this.options.label(), () => this.#startProcess());
    else this.#startProcess();
  }

  #startProcess(): void {
    this.#stopping = false;
    const direct = cliSpawnTarget(this.options.cli.executable, this.options.argv);
    const target = this.options.confine ? this.options.confine(direct) : direct;
    const privateTemp = this.options.privateTemp;
    const launchProcess = this.options.launchProcess;
    const cwd = this.options.cwd?.();
    const spawnedAt = Date.now();
    const child = spawnWithProviderTemp(
      privateTemp && { ...privateTemp, provider: this.options.label() },
      (tempEnv): StreamedProcess => {
        const env = {
          ...process.env,
          ...cliPathEnvironment(this.options.cli),
          ...this.options.env,
          ...this.options.extraEnv?.(),
          ...tempEnv,
        };
        if (launchProcess)
          return launchProcess({
            command: target.command,
            args: target.args,
            cwd,
            env,
            windowsVerbatimArguments: target.windowsVerbatimArguments,
          });
        const launch = withParentDeathSignal(target.command, target.args, { cwd, env });
        const spawned = spawn(launch.command, launch.args, {
          stdio: ["pipe", "pipe", "pipe"],
          cwd,
          env,
          windowsVerbatimArguments: target.windowsVerbatimArguments,
          windowsHide: true,
          detached: PROVIDER_PROCESS_GROUP,
        });
        endProcessGroupOnExit(spawned);
        return spawned;
      },
    );
    this.#process = child;
    this.#started = child;
    this.#startedAt = spawnedAt;
    this.#lastOutputAt = Date.now();
    const wrote = () => {
      this.#lastOutputAt = Date.now();
    };
    let answered = false;
    child.stdout.on("data", () => {
      answered = true;
      wrote();
      this.#lastStdoutAt = this.#lastOutputAt;
    });
    child.stderr.on("data", wrote);
    const startedAt = performance.now();
    const elapsedMs = () => Math.round(performance.now() - startedAt);
    const logFields = () => ({
      provider: this.options.provider,
      command: basename(this.options.cli.executable),
      pid: child.pid ?? null,
    });
    const started = () => {
      registerProviderProcess(child, this.options.provider);
      logger.info("An ACP agent process started.", logFields());
    };
    if (launchProcess && child.pid === undefined) child.once("spawn", started);
    else started();
    child.stdout.once("data", () =>
      logger.info("An ACP agent process wrote its first output.", { ...logFields(), durationMs: elapsedMs() }),
    );
    const stdout = child.stdout.pipe(
      limitLineLength(() => {
        const error = new LineTooLongError(this.options.label());
        this.#fail(error, child);
        Effect.runFork(endProcess(child, this.options.detachedHelper));
        return error;
      }),
    );
    const { consume, historyBackpressure } = this.options;
    const input = Readable.toWeb(stdout, { strategy: { highWaterMark: 1 } });
    const wire = ndJsonStream(
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: Node and DOM declare the same Web Stream ABI with incompatible generic variance.
      Writable.toWeb(child.stdin) as unknown as WritableStream<Uint8Array>,
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: Node and DOM declare the same Web Stream ABI with incompatible generic variance.
      (input as unknown as ReadableStream<Uint8Array>).pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            controller.enqueue(chunk);
            return historyBackpressure?.();
          },
        }),
      ),
      { maxMessageBytes: PROVIDER_LINE_LIMIT_BYTES },
    );
    const lines = this.options.retriesRefusedRequestsTyped ? retryRefusedRequestsTyped(wire) : wire;
    const stream = consume
      ? {
          writable: lines.writable,
          readable: lines.readable.pipeThrough(
            new TransformStream({
              transform(message, controller) {
                if (!consume(message)) controller.enqueue(message);
                return historyBackpressure?.();
              },
            }),
          ),
        }
      : lines;
    const connection = new ClientSideConnection(() => this.options.client(), stream);
    this.#connection = connection;
    connection.signal.addEventListener("abort", () => this.#connectionLost(connection.signal.reason, child), {
      once: true,
    });
    let lastDiagnostic: string | null = null;
    let crashDiagnostic: string | null = null;
    let blockDiagnostic: string | null = null;
    let causeDiagnostic: string | null = null;
    const diagnostics = createDiagnosticStream({
      redact: (text) => this.options.redact(text),
      emit: (message) => {
        lastDiagnostic = message;
        if (crashDiagnostic === null && CRASH_LINE.test(message)) crashDiagnostic = message;
        if (blockDiagnostic === null && !answered && reportsWindowsFileBlock(message)) blockDiagnostic = message;
        if (causeDiagnostic === null && this.options.causeLine?.(message)) causeDiagnostic = message;
        this.options.diagnostic(message, { duringStop: this.#stoppedProcesses.has(child), stderr: true });
      },
    });
    child.stderr.on("data", (chunk: Buffer) => diagnostics.push(chunk.toString("utf8")));
    const ended = Deferred.makeUnsafe<ProcessEnd>();
    this.#ended = ended;
    const exited = Deferred.makeUnsafe<void>();
    this.#exited = exited;
    child.once("close", (code, signal) => {
      logger.info("An ACP agent process ended.", { ...logFields(), code, signal, durationMs: elapsedMs() });
      diagnostics.flush();
      Deferred.doneUnsafe(
        ended,
        Effect.succeed({
          ending: signal ? `signal ${signal}` : `exit code ${code ?? "unknown"}`,
          detail: crashDiagnostic ?? blockDiagnostic ?? causeDiagnostic ?? lastDiagnostic,
          child,
        }),
      );
    });
    child.once("error", (error) =>
      Deferred.doneUnsafe(
        ended,
        Effect.succeed({
          ending: "it could not start",
          detail: this.options.redact(error.message),
          startRefusal:
            (this.options.namesWindowsBlock ? windowsBlockedStart(this.options.label(), error) : null) ??
            processLimitStart(this.options.label(), error),
        }),
      ),
    );
    child.once("error", (error) => this.#fail(error, child));
    child.once("exit", (code, signal) => {
      if (this.#process === child && !this.#stopping) this.#unexpectedExits.add(ended);
      const suffix = signal ? `signal ${signal}` : `code ${code ?? "unknown"}`;
      this.#fail(withLowMemoryExit(child, new Error(`ACP process exited with ${suffix}.`)), child);
      Deferred.doneUnsafe(exited, Effect.void);
    });
  }

  readonly run = Effect.fn("AcpConnection.run")(function* (
    this: AcpConnection,
    argv: readonly string[],
    timeoutMs: number,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    yield* Effect.tryPromise({
      try: (signal) => {
        const direct = cliSpawnTarget(this.options.cli.executable, argv);
        const target = this.options.confine ? this.options.confine(direct) : direct;
        return execFileAsync(target.command, target.args, {
          signal,
          timeout: timeoutMs,
          maxBuffer: 64 * 1024,
          env: {
            ...process.env,
            ...cliPathEnvironment(this.options.cli),
            ...this.options.env,
            ...this.options.extraEnv?.(),
          },
          windowsVerbatimArguments: target.windowsVerbatimArguments,
          windowsHide: true,
        });
      },
      catch: providerFailure,
    });
  });

  readonly stop = Effect.fn("AcpConnection.stop")(function* (
    this: AcpConnection,
    cleanup: Effect.Effect<void, ProviderClientOperationError>,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    this.#stopping = true;
    const child = this.#process;
    if (child && child.exitCode === null) this.#stoppedProcesses.add(child);
    this.#process = null;
    this.#connection = null;
    yield* cleanup.pipe(
      Effect.ensuring(
        Effect.suspend(() =>
          !child || child.exitCode !== null ? Effect.void : endProcess(child, this.options.detachedHelper),
        ).pipe(Effect.orDie),
      ),
    );
  }, Effect.uninterruptible);
  readonly explainEnd = Effect.fn("AcpConnection.explainEnd")(function* (
    this: AcpConnection,
    error: unknown,
    ended: Deferred.Deferred<ProcessEnd> | null,
    context: AcpFailureContext,
  ): Effect.fn.Return<unknown, ProviderClientOperationError> {
    if (!ended || (context !== "serverLost" && !isClosedConnection(error))) return error;
    const ending = this.#stopping
      ? null
      : yield* Deferred.await(ended).pipe(
          Effect.timeoutOrElse({ duration: EXIT_REPORT_WAIT_MS, orElse: () => Effect.succeed(null) }),
        );
    return yield* providerSync(() => {
      if (ending?.startRefusal) return ending.startRefusal;
      const exit = ending
        ? new AgentProcessExitError(
            `${this.options.label()} stopped before it answered (${ending.ending}).`,
            ending.detail,
            { cause: error },
          )
        : null;
      if (exit && ending?.child) withLowMemoryExit(ending.child, exit);
      if (context === "beforePrompt" && this.#unexpectedExits.has(ended))
        return new ProviderExitedBeforeStartError(this.options.label(), exit);
      return exit ?? error;
    });
  });

  readonly awaitExitAfterClose = Effect.fn("AcpConnection.awaitExitAfterClose")(function* (
    this: AcpConnection,
    error: unknown,
  ): Effect.fn.Return<void> {
    if (!this.#exited || !isClosedConnection(error)) return;
    yield* Deferred.await(this.#exited).pipe(
      Effect.timeoutOrElse({ duration: EXIT_REPORT_WAIT_MS, orElse: () => Effect.void }),
    );
  });

  awaitScopedExitAfterClose(error: unknown): Effect.Effect<void> {
    return this.#started && isPlacedInAgentScope(this.#started) ? this.awaitExitAfterClose(error) : Effect.void;
  }

  explainClose(error: unknown, providerLost: boolean): unknown {
    if (!this.#ended || !isClosedConnection(error)) return error;
    if (this.#stopping && !providerLost) return error;
    const exit = new AgentProcessExitError(
      sourceText("error.provider.acpProcessStopped", { provider: this.options.label() }),
      null,
      { cause: error },
    );
    return this.#started ? withLowMemoryExit(this.#started, exit) : exit;
  }

  #connectionLost(reason: unknown, child: StreamedProcess): void {
    if (this.#process !== child || child.exitCode !== null || this.#stopping || isClosedConnection(reason)) return;
    this.#fail(reason instanceof Error ? reason : new Error(String(reason)), child);
    Effect.runFork(endProcess(child, this.options.detachedHelper));
  }

  #fail(error: Error, child: StreamedProcess): void {
    if (this.#process !== child) return;
    this.#process = null;
    if (!this.#stopping) this.options.exit(error);
  }
}

function isClosedConnection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return message === "ACP connection closed" || message === "ACP client is not running.";
}

const endProcess = Effect.fn("AcpConnection.endProcess")(function* (
  child: StreamedProcess,
  detachedHelper: DetachedHelperMatch | undefined,
) {
  const uncheckedHelpers = (cause: unknown) =>
    logger.warn("OpenBot could not check the helper processes of a provider.", {
      pid: child.pid,
      cause: toLogValue(cause),
    });
  const helpers =
    detachedHelper && child.pid !== undefined && child.exitCode === null
      ? yield* findDetachedHelpers(child.pid, detachedHelper).pipe(
          Effect.tapError((cause) => Effect.sync(() => uncheckedHelpers(cause))),
          Effect.orElseSucceed(() => []),
        )
      : [];
  if (process.platform !== "win32") child.stdin.end();
  if (stopUnspawned(child)) return;
  yield* endProcessTree(child).pipe(Effect.mapError((failure) => providerFailure(failure.cause)));
  const outlived = yield* endDetachedHelpers(helpers).pipe(
    Effect.tapError((cause) => Effect.sync(() => uncheckedHelpers(cause))),
    Effect.orElseSucceed(() => 0),
  );
  if (outlived > 0)
    logger.warn("A provider helper process outlived its parent.", { pid: child.pid, helpers: outlived });
});
