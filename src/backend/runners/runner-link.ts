import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { PassThrough } from "node:stream";
import { agentProviderName } from "@openbot/contracts/agent-providers";
import {
  decodeRunnerClaimAnswer,
  decodeRunnerFileChangeAnswer,
  decodeRunnerListFilesAnswer,
  decodeRunnerReadAnswer,
  decodeRunnerReadFileAnswer,
  decodeRunnerStartAnswer,
  decodeRunnerWaitsAnswer,
  decodeRunnerWaitsRequest,
  RUNNER_LIMITS,
  RUNNER_ROUTES,
  type RunnerFileEntry,
  type RunnerLaunchFile,
  type RunnerProviderId,
} from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Exit, Fiber, Result, Scope, Semaphore } from "effect";
import { LineSplitter, LineTooLongError } from "../jsonl";
import { isPathInside } from "../path-containment";
import type { LaunchedProcess, ProcessLaunch, ProcessLaunchOptions, SessionWaitQuery } from "../process-launch";
import { getString } from "../protocol";
import { type JournalLine, type RunAttach, runAttach } from "./run-attach";
import { runnerVariables } from "./runner-environment";
import {
  isFinal,
  type RunnerFailure,
  RunnerProcessGone,
  RunnerRefused,
  runnerFailed,
  runnerIO,
  runnerSync,
} from "./runner-failure";
import type { RunnerPaths } from "./runner-paths";
import { LAUNCH_FILE_ARGUMENT } from "./runner-process-host";
import type { FileFinish, FolderListing, SyncSide } from "./sync-folder";

const logger = createOpenBotLogger("runner-link");

const START_LIMIT_MS = 60_000;
const LOST_RUN_MS = 24 * 60 * 60_000;
const LOST_LINK_STOP_MS = 5_000;
const LINK_LOST_NOTICE_MS = 5_000;
const RETRY_FIRST_MS = 500;
const RETRY_MAX_MS = 15_000;

export interface RunnerRequests {
  request<Answer>(
    path: string,
    body: unknown,
    decode: (value: unknown) => Answer,
    timeoutMs?: number,
  ): Effect.Effect<Answer, RunnerFailure>;
}

export interface RunnerLink {
  readonly detached: () => boolean;
  readonly changed: (lost: boolean) => void;
  readonly recovered: Effect.Effect<void>;
}

export interface RunnerLaunchContext {
  readonly homeId: string;
  readonly homeRun: string;
  readonly key: string | null;
  readonly attachTo: string | null;
  readonly replaces: readonly string[];
  readonly link: RunnerLink;
  readonly provider: RunnerProviderId;
  readonly requests: RunnerRequests;
  readonly paths: RunnerPaths;
  readonly homeRoot: string;
  readonly launchFileFolder: string;
  readonly beforeInput: (line: string) => Effect.Effect<void>;
  readonly beforeOutput: (line: string) => Effect.Effect<void>;
  readonly claimed: () => void;
  readonly joined: (line: string) => Effect.Effect<void>;
  readonly ended: () => void;
}

const accepted = (): void => undefined;

export class RemoteFolder implements SyncSide {
  constructor(
    readonly homeId: string,
    readonly requests: RunnerRequests,
    readonly modes: boolean,
  ) {}

  readonly list = Effect.fn("RemoteFolder.list")(function* (this: RemoteFolder, folder: string) {
    const files: RunnerFileEntry[] = [];
    const skipped: string[] = [];
    let after: string | null = null;
    do {
      const page: ReturnType<typeof decodeRunnerListFilesAnswer> = yield* this.requests.request(
        RUNNER_ROUTES.listFiles,
        { homeId: this.homeId, folder, after },
        decodeRunnerListFilesAnswer,
        120_000,
      );
      files.push(...page.files.filter((file) => file.path.startsWith(`${folder}/`)));
      skipped.push(...page.skipped);
      after = page.next;
    } while (after !== null);
    return { files, skipped } satisfies FolderListing;
  }).bind(this);

  read(path: string, offset: number) {
    return this.requests
      .request(RUNNER_ROUTES.readFile, { homeId: this.homeId, path, offset }, decodeRunnerReadFileAnswer, 60_000)
      .pipe(Effect.map(({ data, end }) => ({ data: Buffer.from(data, "base64"), end })));
  }

  write(path: string, uploadId: string, offset: number, data: Buffer, finish: FileFinish | null) {
    return this.requests
      .request(
        RUNNER_ROUTES.writeFile,
        { homeId: this.homeId, path, uploadId, offset, data: data.toString("base64"), finish },
        decodeRunnerFileChangeAnswer,
        60_000,
      )
      .pipe(Effect.map(({ applied }) => applied));
  }

  remove(path: string, expected: string) {
    return this.requests
      .request(RUNNER_ROUTES.removeFile, { homeId: this.homeId, path, expected }, decodeRunnerFileChangeAnswer)
      .pipe(Effect.map(({ applied }) => applied));
  }
}

class RemoteProcess extends EventEmitter implements LaunchedProcess {
  readonly pid = undefined;
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  killed = false;
  sessionWaits?: NonNullable<LaunchedProcess["sessionWaits"]>;
  #ended = false;
  #stop: ((signal: NodeJS.Signals) => void) | null;

  constructor(stop: (signal: NodeJS.Signals) => void) {
    super();
    this.#stop = stop;
  }

  get ended(): boolean {
    return this.#ended;
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    if (this.#ended || !this.#stop) return false;
    this.killed = true;
    this.#stop(signal);
    return true;
  }

  end(code: number | null, signal: NodeJS.Signals | null): void {
    if (!this.#finish()) return;
    this.exitCode = code;
    this.signalCode = signal;
    this.emit("exit", code, signal);
    setImmediate(() => this.emit("close", code, signal));
  }

  fail(error: Error): void {
    if (!this.#finish()) return;
    this.signalCode = "SIGKILL";
    if (this.listenerCount("error") > 0) this.emit("error", error);
    this.emit("exit", null, "SIGKILL");
    setImmediate(() => this.emit("close", null, "SIGKILL"));
  }

  #finish(): boolean {
    if (this.#ended) return false;
    this.#ended = true;
    this.#stop = null;
    this.stdin.destroy();
    this.stdout.end();
    this.stderr.end();
    return true;
  }
}

function newLines(provider: RunnerProviderId): LineSplitter {
  return new LineSplitter(() => new LineTooLongError(agentProviderName(provider)));
}

function takeLines(lines: LineSplitter, chunk: Buffer): Effect.Effect<string[], RunnerFailure> {
  return runnerSync(() => Array.from(lines.push(chunk), (line) => line.toString("utf8")));
}

function keepTrying<Answer>(
  request: Effect.Effect<Answer, RunnerFailure>,
  link: RunnerLink,
  limitMs: number,
): Effect.Effect<Answer, RunnerFailure> {
  return Effect.suspend(() => {
    let lostAt: number | null = null;
    let noted = false;
    const attempts = Effect.gen(function* () {
      for (let wait = RETRY_FIRST_MS; ; wait = Math.min(wait * 2, RETRY_MAX_MS)) {
        const tried = yield* Effect.result(request);
        if (Result.isSuccess(tried)) return tried.success;
        lostAt ??= Date.now();
        const lostFor = Date.now() - lostAt;
        if (isFinal(tried.failure.cause) || lostFor > limitMs || link.detached()) return yield* tried.failure;
        if (!noted && lostFor >= LINK_LOST_NOTICE_MS) {
          noted = true;
          link.changed(true);
        }
        yield* Effect.raceFirst(Effect.sleep(wait), link.recovered);
      }
    });
    return attempts.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (noted) link.changed(false);
        }),
      ),
    );
  });
}

export function untilLinkReturns(requests: RunnerRequests, link: RunnerLink): RunnerRequests {
  return {
    request: (path, body, decode, timeoutMs) =>
      keepTrying(requests.request(path, body, decode, timeoutMs), link, LOST_RUN_MS),
  };
}

interface RunIds {
  readonly homeId: string;
  readonly processId: string;
}

interface RunState {
  readonly attach: RunAttach | null;
  readonly order: Semaphore.Semaphore;
  readonly after: number;
  readonly lastWrite: number;
}

export function runnerProcessLaunch(context: RunnerLaunchContext): ProcessLaunch {
  return (options) => {
    let processId = context.attachTo ?? randomUUID();
    let mayEnd = context.attachTo === null;
    const scope = Scope.makeUnsafe();
    let running: Fiber.Fiber<void, never> | null = null;
    let started = false;
    const child = new RemoteProcess((signal) => {
      if (context.link.detached()) {
        child.end(null, "SIGTERM");
        return;
      }
      if (!started && running) {
        Effect.runFork(Fiber.interrupt(running));
        return;
      }
      const sent = signal === "SIGTERM" || signal === "SIGINT" ? signal : "SIGKILL";
      Effect.runFork(stopRun(context, processId, sent).pipe(Effect.ignore));
      if (sent !== "SIGINT") setTimeout(() => child.end(null, sent), LOST_LINK_STOP_MS).unref();
    });
    if (context.provider === "codex")
      child.sessionWaits = (query) => waitingSessions(context, { homeId: context.homeId, processId }, query);
    const work = Effect.gen(function* () {
      const claimed =
        context.attachTo === null
          ? null
          : yield* claimRun(context, { homeId: context.homeId, processId }).pipe(
              Effect.catch((failure) =>
                failure.cause instanceof RunnerProcessGone ? Effect.succeed(null) : Effect.fail(failure),
              ),
            );
      if (context.attachTo !== null) context.claimed();
      mayEnd = true;
      if (!claimed && context.attachTo !== null) processId = randomUUID();
      const run = claimed ?? (yield* startRun(context, options, processId));
      const ids: RunIds = { homeId: context.homeId, processId };
      started = true;
      child.emit("spawn");
      yield* sendInput(context, ids, child, run).pipe(
        Effect.catch((failure) => Effect.sync(() => endLost(context, child, failure, processId))),
        Effect.forkIn(scope),
      );
      yield* Effect.raceFirst(receiveOutput(context, ids, child, run), endOf(child));
    }).pipe(
      Effect.catch((failure) => Effect.sync(() => endLost(context, child, failure, mayEnd ? processId : null))),
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          if (mayEnd) Effect.runFork(stopRun(context, processId, "SIGKILL").pipe(Effect.ignore));
          child.end(null, "SIGKILL");
        }),
      ),
      Effect.ensuring(Effect.sync(context.ended).pipe(Effect.andThen(Scope.close(scope, Exit.void)))),
    );
    queueMicrotask(() => {
      running = Effect.runFork(work);
    });
    return child;
  };
}

function endOf(child: RemoteProcess): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    const done = () => resume(Effect.void);
    if (child.ended) done();
    else child.once("exit", done);
    return Effect.sync(() => child.off("exit", done));
  });
}

function endLost(
  context: RunnerLaunchContext,
  child: RemoteProcess,
  failure: RunnerFailure,
  processId: string | null,
): void {
  if (context.link.detached()) {
    child.end(null, "SIGTERM");
    return;
  }
  logger.warn("Lost a provider process on a runner.", { provider: context.provider });
  if (processId !== null && !(failure.cause instanceof RunnerRefused))
    Effect.runFork(stopRun(context, processId, "SIGKILL").pipe(Effect.ignore));
  child.fail(asError(failure.cause));
}

function waitingSessions(context: RunnerLaunchContext, ids: RunIds, query: SessionWaitQuery) {
  const { path, threadId, turnId, reason, candidates } = query;
  const terminals = query.terminals.flatMap((terminal) => {
    const itemId = getString(terminal, "itemId");
    const processId = getString(terminal, "processId");
    return itemId && processId ? [{ itemId, processId, command: getString(terminal, "command") ?? "" }] : [];
  });
  const translated = context.paths.lineToRunner(
    JSON.stringify({
      ...ids,
      path,
      threadId,
      turnId,
      reason,
      terminals,
      candidates: [...candidates].map(([itemId, processId]) => ({ itemId, processId })),
    }),
  );
  return runnerSync(() => decodeRunnerWaitsRequest(JSON.parse(translated))).pipe(
    Effect.flatMap((body) => context.requests.request(RUNNER_ROUTES.waits, body, decodeRunnerWaitsAnswer)),
    Effect.map(({ processIds }) => processIds),
  );
}

export function stopRun(
  context: Pick<RunnerLaunchContext, "homeId" | "requests" | "link">,
  processId: string,
  signal: "SIGTERM" | "SIGINT" | "SIGKILL",
): Effect.Effect<void, RunnerFailure> {
  return keepTrying(
    context.requests.request(RUNNER_ROUTES.stop, { homeId: context.homeId, processId, signal }, accepted),
    context.link,
    LOST_RUN_MS,
  );
}

const startRun = Effect.fn("RunnerLink.startRun")(function* (
  context: RunnerLaunchContext,
  options: ProcessLaunchOptions,
  processId: string,
) {
  for (const replaced of context.replaces) yield* stopRun(context, replaced, "SIGKILL").pipe(Effect.ignore);
  const request = yield* startRequest(context, options, processId);
  yield* keepTrying(
    context.requests.request(RUNNER_ROUTES.start, request, decodeRunnerStartAnswer, 60_000),
    context.link,
    START_LIMIT_MS,
  );
  return { attach: null, order: Semaphore.makeUnsafe(1), after: 0, lastWrite: 0 } satisfies RunState;
});

const claimRun = Effect.fn("RunnerLink.claimRun")(function* (context: RunnerLaunchContext, ids: RunIds) {
  const claim = yield* keepTrying(
    context.requests.request(
      RUNNER_ROUTES.claim,
      { ...ids, homeRun: context.homeRun },
      decodeRunnerClaimAnswer,
      60_000,
    ),
    context.link,
    START_LIMIT_MS,
  );
  const lines: JournalLine[] = [];
  const held = {
    stdin: newLines(context.provider),
    stdout: newLines(context.provider),
  };
  let after = 0;
  while (after < claim.last) {
    const page = yield* keepTrying(
      context.requests.request(
        RUNNER_ROUTES.read,
        { ...ids, after, waitMs: 0, journal: true },
        decodeRunnerReadAnswer,
        60_000,
      ),
      context.link,
      LOST_RUN_MS,
    );
    if ((page.output[0]?.seq ?? Number.POSITIVE_INFINITY) > claim.last) break;
    for (const { seq, stream, data } of page.output) {
      if (seq > claim.last) break;
      after = seq;
      if (stream === "stderr") continue;
      for (const line of yield* takeLines(held[stream], Buffer.from(data, "base64")))
        lines.push({ input: stream === "stdin", line: context.paths.lineToHome(line), seen: seq <= claim.seen });
    }
  }
  logger.info("Connected again to a provider process on a runner.", {
    provider: context.provider,
    lines: lines.length,
  });
  return {
    order: Semaphore.makeUnsafe(1),
    attach: runAttach(context.provider, lines, randomUUID().slice(0, 8)),
    after: claim.last,
    lastWrite: claim.lastWrite,
  } satisfies RunState;
});

function asError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}

const startRequest = Effect.fn("RunnerLink.startRequest")(function* (
  context: RunnerLaunchContext,
  options: ProcessLaunchOptions,
  processId: string,
) {
  const files: RunnerLaunchFile[] = [];
  const args: string[] = [];
  for (const argument of options.args) {
    if (!isAbsolute(argument) || !isPathInside(context.launchFileFolder, argument)) {
      args.push(context.paths.toRunner(argument));
      continue;
    }
    const text = yield* runnerIO(() => readFile(argument, "utf8"));
    const token = randomUUID();
    files.push({ token, text: context.paths.lineToRunner(text) });
    args.push(`${LAUNCH_FILE_ARGUMENT}${token}`);
  }
  const tooLarge =
    args.some((argument) => argument.length > RUNNER_LIMITS.argument) ||
    files.some(({ text }) => text.length > RUNNER_LIMITS.launchFileText) ||
    Buffer.byteLength(JSON.stringify([args, files])) > RUNNER_LIMITS.launchFileText * 2;
  if (tooLarge) return yield* runnerFailed(sourceText("error.runner.launchTooLarge"));
  return {
    homeId: context.homeId,
    homeRun: context.homeRun,
    processId,
    provider: context.provider,
    key: context.key,
    args,
    files,
    cwd: relativeFolder(context.homeRoot, options.cwd),
    env: runnerVariables(options.env, context.provider === "codex" ? process.env : {}),
  };
});

function relativeFolder(root: string, cwd: string | undefined): string | null {
  if (cwd === undefined || !isPathInside(root, cwd)) return null;
  const path = relative(root, cwd).split(sep).join("/");
  return path === "" ? null : path;
}

const sendInput = Effect.fn("RunnerLink.sendInput")(function* (
  context: RunnerLaunchContext,
  ids: RunIds,
  child: RemoteProcess,
  run: RunState,
) {
  const lines = newLines(context.provider);
  let seq = run.lastWrite;
  const send = (data: Buffer, end: boolean) =>
    Effect.suspend(() => {
      seq += 1;
      return keepTrying(
        context.requests.request(
          RUNNER_ROUTES.write,
          { ...ids, seq, data: data.toString("base64"), end },
          accepted,
          60_000,
        ),
        context.link,
        LOST_RUN_MS,
      );
    });
  const sendLine = Effect.fn("RunnerLink.sendLine")(function* (line: string) {
    const data = Buffer.from(`${context.paths.lineToRunner(line)}\n`);
    for (let start = 0; start < data.length; start += RUNNER_LIMITS.chunkBytes)
      yield* send(data.subarray(start, start + RUNNER_LIMITS.chunkBytes), false);
  });
  const takeLine = Effect.fn("RunnerLink.takeLine")(function* (line: string) {
    const { attach } = run;
    const step = attach
      ? yield* run.order.withPermit(
          Effect.gen(function* () {
            const next = attach.input(line);
            if (next.joined) yield* context.joined(line);
            for (const received of next.receive) yield* deliver(context, child, received);
            return next;
          }),
        )
      : { send: [line], joined: false };
    if (!step.joined && step.send.length > 0) yield* context.beforeInput(line);
    for (const sent of step.send) yield* sendLine(sent);
  });
  const input = child.stdin[Symbol.asyncIterator]();
  for (;;) {
    const next = yield* runnerIO(() => input.next());
    if (next.done) break;
    for (const line of yield* takeLines(lines, next.value)) yield* takeLine(line);
  }
  if (context.link.detached()) return;
  const rest = lines.rest().toString("utf8");
  if (rest !== "") yield* takeLine(rest);
  yield* send(Buffer.alloc(0), true);
});

const deliver = Effect.fn("RunnerLink.deliver")(function* (
  context: RunnerLaunchContext,
  child: RemoteProcess,
  line: string,
) {
  yield* context.beforeOutput(line);
  child.stdout.write(`${line}\n`);
});

const receiveOutput = Effect.fn("RunnerLink.receiveOutput")(function* (
  context: RunnerLaunchContext,
  ids: RunIds,
  child: RemoteProcess,
  run: RunState,
) {
  const streams = {
    stdout: newLines(context.provider),
    stderr: newLines(context.provider),
  };
  let after = run.after;
  for (;;) {
    const answer = yield* keepTrying(
      context.requests.request(
        RUNNER_ROUTES.read,
        { ...ids, after, waitMs: RUNNER_LIMITS.waitMs, journal: false },
        decodeRunnerReadAnswer,
        RUNNER_LIMITS.waitMs + 20_000,
      ),
      context.link,
      LOST_RUN_MS,
    );
    for (const { seq, stream, data } of answer.output) {
      if (seq <= after || stream === "stdin") continue;
      after = seq;
      for (const line of yield* takeLines(streams[stream], Buffer.from(data, "base64"))) {
        const text = context.paths.lineToHome(line);
        if (stream === "stderr") child.stderr.write(`${text}\n`);
        else {
          yield* run.order.withPermit(
            Effect.suspend(() =>
              Effect.forEach(run.attach?.output(text) ?? [text], (shown) => deliver(context, child, shown), {
                discard: true,
              }),
            ),
          );
        }
      }
    }
    if (!answer.exit) continue;
    for (const stream of ["stdout", "stderr"] as const) {
      const rest = streams[stream].rest().toString("utf8");
      if (rest !== "") child[stream].write(context.paths.lineToHome(rest));
    }
    child.end(answer.exit.code, signalName(answer.exit.signal));
    return;
  }
});

function signalName(signal: string | null): NodeJS.Signals | null {
  if (signal === null) return null;
  return signal === "SIGTERM" || signal === "SIGINT" || signal === "SIGABRT" || signal === "SIGSEGV"
    ? signal
    : "SIGKILL";
}
