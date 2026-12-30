import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { appendFile, mkdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { redactText } from "@openbot/logging";
import { Deferred, Effect, Result } from "effect";
import { perfCount } from "../backend/perf-probe-hooks";
import { desktopCall, desktopFailure, type RemoteDesktopOperationError } from "./remote-desktop-effects";

const MAX_LOG_BYTES = 1024 * 1024;
const MAX_LINE_CHARACTERS = 8_000;
const BATCH_FLUSH_INTERVAL_MS = 250;
const BATCH_FLUSH_BYTES = 32 * 1024;
const MAX_TRACKED_SINKS = 128;

interface DiagnosticSink {
  readonly directory: string;
  readonly path: string;
  pendingChunks: string[];
  pendingBytes: number;
  waiters: Array<Deferred.Deferred<void>>;
  flushTimer: ReturnType<typeof setTimeout> | null;
  microtaskScheduled: boolean;
  flushing: boolean;
  dirReady: boolean;
  knownSize: number | null;
}

const sinks = new Map<string, DiagnosticSink>();
let exitFlushRegistered = false;

function ensureExitFlushHook(): void {
  if (exitFlushRegistered) return;
  exitFlushRegistered = true;
  process.once("exit", flushPendingDiagnosticLogsSync);
}

function flushPendingDiagnosticLogsSync(): void {
  for (const sink of sinks.values()) {
    clearSinkTimer(sink);
    if (sink.pendingChunks.length === 0) continue;
    const chunks = sink.pendingChunks;
    sink.pendingChunks = [];
    sink.pendingBytes = 0;
    const batch = chunks.length === 1 ? (chunks[0] ?? "") : chunks.join("");
    try {
      if (!sink.dirReady) {
        mkdirSync(sink.directory, { recursive: true });
        sink.dirReady = true;
      }
      const currentSize = statSync(sink.path, { throwIfNoEntry: false })?.size ?? 0;
      if (currentSize >= MAX_LOG_BYTES) {
        try {
          renameSync(sink.path, `${sink.path}.1`);
          sink.knownSize = 0;
        } catch {
          sink.knownSize = null;
        }
      }
      appendFileSync(sink.path, batch, { encoding: "utf8", mode: 0o600 });
    } catch {
      try {
        mkdirSync(sink.directory, { recursive: true });
        appendFileSync(sink.path, batch, { encoding: "utf8", mode: 0o600 });
      } catch {}
    }
  }
}

function diagnosticPath(directory: string, name: string): string {
  const safeName = name.replace(/[^a-zA-Z0-9_-]/gu, "-").slice(0, 80);
  return join(directory, `${safeName}.log`);
}

function redactDiagnosticMessage(message: string | Uint8Array): string {
  return Buffer.from(message).toString("utf8").split("\n").map(redactDiagnosticLine).join("\n");
}

function isSinkIdle(sink: DiagnosticSink): boolean {
  return (
    !sink.flushing &&
    sink.pendingChunks.length === 0 &&
    sink.waiters.length === 0 &&
    sink.flushTimer === null &&
    !sink.microtaskScheduled
  );
}

function getOrCreateSink(directory: string, path: string): DiagnosticSink {
  ensureExitFlushHook();
  const existing = sinks.get(path);
  if (existing) {
    sinks.delete(path);
    sinks.set(path, existing);
    return existing;
  }
  const sink: DiagnosticSink = {
    directory,
    path,
    pendingChunks: [],
    pendingBytes: 0,
    waiters: [],
    flushTimer: null,
    microtaskScheduled: false,
    flushing: false,
    dirReady: false,
    knownSize: null,
  };
  sinks.set(path, sink);
  if (sinks.size > MAX_TRACKED_SINKS) {
    for (const [candidatePath, candidate] of sinks) {
      if (candidatePath !== path && isSinkIdle(candidate)) {
        sinks.delete(candidatePath);
        if (sinks.size <= MAX_TRACKED_SINKS) break;
      }
    }
  }
  return sink;
}

function clearSinkTimer(sink: DiagnosticSink): void {
  if (sink.flushTimer === null) return;
  clearTimeout(sink.flushTimer);
  sink.flushTimer = null;
}

function scheduleTimedFlush(sink: DiagnosticSink): void {
  if (sink.flushing || sink.microtaskScheduled || sink.flushTimer !== null) return;
  sink.flushTimer = setTimeout(() => {
    sink.flushTimer = null;
    startDrain(sink);
  }, BATCH_FLUSH_INTERVAL_MS);
  sink.flushTimer.unref?.();
}

function triggerFlushSoon(sink: DiagnosticSink): void {
  clearSinkTimer(sink);
  if (sink.flushing || sink.microtaskScheduled) return;
  sink.microtaskScheduled = true;
  queueMicrotask(() => {
    sink.microtaskScheduled = false;
    startDrain(sink);
  });
}

function startDrain(sink: DiagnosticSink): void {
  if (sink.flushing) return;
  if (sink.pendingChunks.length === 0 && sink.waiters.length === 0) return;
  clearSinkTimer(sink);
  sink.flushing = true;
  Effect.runFork(drainSinkEffect(sink));
}

const drainSinkEffect = Effect.fn("RemoteDesktop.drainDiagnosticSink")(function* (sink: DiagnosticSink) {
  yield* Effect.gen(function* () {
    while (sink.pendingChunks.length > 0 || sink.waiters.length > 0) {
      const chunks = sink.pendingChunks;
      const bytes = sink.pendingBytes;
      const waiters = sink.waiters;
      sink.pendingChunks = [];
      sink.pendingBytes = 0;
      sink.waiters = [];
      if (chunks.length > 0) {
        const batch = chunks.length === 1 ? (chunks[0] ?? "") : chunks.join("");
        yield* writeDiagnosticEffect(sink, batch, bytes).pipe(Effect.ignore);
      }
      for (const waiter of waiters) yield* Deferred.succeed(waiter, undefined);
    }
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        sink.flushing = false;
        if (sink.pendingChunks.length > 0 || sink.waiters.length > 0) {
          if (sink.waiters.length > 0 || sink.pendingBytes >= BATCH_FLUSH_BYTES) {
            startDrain(sink);
          } else {
            scheduleTimedFlush(sink);
          }
        }
      }),
    ),
  );
}, Effect.uninterruptible);

export function enqueueRemoteDiagnosticLog(directory: string, name: string, message: string | Uint8Array): void {
  perfCount("log.diagnosticAppend");
  const clean = redactDiagnosticMessage(message);
  if (!clean) return;
  const path = diagnosticPath(directory, name);
  const sink = getOrCreateSink(directory, path);
  sink.pendingChunks.push(clean);
  sink.pendingBytes += Buffer.byteLength(clean, "utf8");
  if (sink.pendingBytes >= BATCH_FLUSH_BYTES) {
    triggerFlushSoon(sink);
  } else {
    scheduleTimedFlush(sink);
  }
}

export const flushRemoteDiagnosticLog = Effect.fn("RemoteDesktop.flushDiagnosticLog")(function* (
  directory: string,
  name: string,
) {
  const path = diagnosticPath(directory, name);
  const sink = sinks.get(path);
  if (!sink || (!sink.flushing && sink.pendingChunks.length === 0 && sink.waiters.length === 0)) return;
  const waiter = Deferred.makeUnsafe<void>();
  sink.waiters.push(waiter);
  clearSinkTimer(sink);
  startDrain(sink);
  yield* Deferred.await(waiter);
});

export const flushAllRemoteDiagnosticLogs = Effect.fn("RemoteDesktop.flushAllDiagnosticLogs")(function* () {
  const waiters: Array<Deferred.Deferred<void>> = [];
  for (const sink of [...sinks.values()]) {
    clearSinkTimer(sink);
    if (!sink.flushing && sink.pendingChunks.length === 0 && sink.waiters.length === 0) continue;
    const waiter = Deferred.makeUnsafe<void>();
    sink.waiters.push(waiter);
    waiters.push(waiter);
    startDrain(sink);
  }
  if (waiters.length > 0) {
    yield* Effect.forEach(waiters, Deferred.await, { concurrency: "unbounded" });
  }
});

export const appendRemoteDiagnosticLog = Effect.fn("RemoteDesktop.appendDiagnosticLog")(function* (
  directory: string,
  name: string,
  message: string | Uint8Array,
) {
  perfCount("log.diagnosticAppend");
  const path = diagnosticPath(directory, name);
  const clean = redactDiagnosticMessage(message);
  const existing = sinks.get(path);
  if (
    !clean &&
    (!existing || (!existing.flushing && existing.pendingChunks.length === 0 && existing.waiters.length === 0))
  ) {
    return;
  }
  const sink = getOrCreateSink(directory, path);
  if (clean) {
    sink.pendingChunks.push(clean);
    sink.pendingBytes += Buffer.byteLength(clean, "utf8");
  }
  const waiter = Deferred.makeUnsafe<void>();
  sink.waiters.push(waiter);
  triggerFlushSoon(sink);
  yield* Deferred.await(waiter);
}, Effect.uninterruptible);

function redactDiagnosticLine(line: string): string {
  return redactText(line).replace(/token[=: ]+[A-Za-z0-9._-]{8,}/giu, "[redacted]");
}

export function forwardDiagnosticLines(stream: Readable | null | undefined, forward: (text: string) => void): void {
  const decoder = new StringDecoder("utf8");
  let partial = "";
  let dropping = false;
  stream?.on("data", (chunk: Buffer | string) => {
    const lines = (partial + (typeof chunk === "string" ? chunk : decoder.write(chunk))).split("\n");
    partial = lines.pop() ?? "";
    const complete: string[] = [];
    for (const line of lines) {
      if (!dropping) complete.push(cutLine(line));
      dropping = false;
    }
    if (dropping) partial = "";
    else if (partial.length > MAX_LINE_CHARACTERS) {
      complete.push(cutLine(partial));
      partial = "";
      dropping = true;
    }
    if (complete.length) forward(`${complete.join("\n")}\n`);
  });
  stream?.on("end", () => {
    const rest = partial + decoder.end();
    if (rest && !dropping) forward(`${rest}\n`);
    partial = "";
  });
}

function cutLine(line: string): string {
  return line.length > MAX_LINE_CHARACTERS ? line.slice(0, MAX_LINE_CHARACTERS).replace(/\S+$/u, "") : line;
}

const writeDiagnosticEffect = Effect.fn("RemoteDesktop.writeDiagnostic")(function* (
  sink: DiagnosticSink,
  clean: string,
  cleanBytes: number,
) {
  if (!sink.dirReady) {
    yield* desktopCall(() => mkdir(sink.directory, { recursive: true }));
    sink.dirReady = true;
  }
  let checkedStat = false;
  if (sink.knownSize === null) {
    sink.knownSize = yield* desktopCall(() => stat(sink.path)).pipe(
      Effect.map((info) => info.size),
      Effect.catch(() => Effect.succeed(0)),
    );
    checkedStat = true;
  }
  if (sink.knownSize >= MAX_LOG_BYTES) {
    const currentSize = checkedStat
      ? sink.knownSize
      : yield* desktopCall(() => stat(sink.path)).pipe(
          Effect.map((info) => info.size),
          Effect.catch(() => Effect.succeed(0)),
        );
    if (currentSize >= MAX_LOG_BYTES) {
      const rotated = yield* desktopCall(() => rename(sink.path, `${sink.path}.1`)).pipe(Effect.result);
      sink.knownSize = Result.isSuccess(rotated) ? 0 : null;
    } else {
      sink.knownSize = currentSize;
    }
  }
  const appended = yield* desktopCall(() => appendFile(sink.path, clean, { encoding: "utf8", mode: 0o600 })).pipe(
    Effect.result,
  );
  if (Result.isFailure(appended)) {
    sink.dirReady = false;
    sink.knownSize = null;
    yield* desktopCall(() => mkdir(sink.directory, { recursive: true }));
    sink.dirReady = true;
    yield* desktopCall(() => appendFile(sink.path, clean, { encoding: "utf8", mode: 0o600 }));
    return;
  }
  if (sink.knownSize !== null) sink.knownSize += cleanBytes;
});

interface ManagedChildProcess {
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  killed: boolean;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: string, listener: (...args: unknown[]) => unknown): unknown;
  removeListener?(event: string, listener: (...args: unknown[]) => unknown): unknown;
}

export const stopRemoteProcess = Effect.fn("RemoteDesktop.stopProcess")(function* (
  child: ManagedChildProcess,
  graceMs = 2_000,
) {
  if (child.exitCode !== null || child.signalCode !== null || child.killed) return;
  yield* Effect.callback<void, RemoteDesktopOperationError>((resume) => {
    let complete = false;
    const finish = () => {
      if (complete) return;
      complete = true;
      clearTimeout(forceTimer);
      resume(Effect.void);
    };
    const forceTimer = setTimeout(() => {
      try {
        if (child.exitCode === null) child.kill("SIGKILL");
        finish();
      } catch (cause) {
        complete = true;
        resume(Effect.fail(desktopFailure(cause)));
      }
    }, graceMs);
    child.once("exit", finish);
    try {
      child.kill("SIGTERM");
    } catch (cause) {
      complete = true;
      resume(Effect.fail(desktopFailure(cause)));
    }
    return Effect.sync(() => {
      clearTimeout(forceTimer);
      child.removeListener?.("exit", finish);
      if (!complete && child.exitCode === null) child.kill("SIGKILL");
    });
  });
});
