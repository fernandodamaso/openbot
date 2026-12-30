import { appendFile, mkdir, readFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { type AgentEvent, IPC_ENDPOINTS } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { redactText, secretRegistryMayMatchIsoTimestamp, secretRegistryVersion, toLogValue } from "@openbot/logging";
import { Effect, Exit, Scope, Semaphore } from "effect";
import { analyticsIO } from "./analytics-effects";

const TRACE_KINDS = ["ipc", "turn", "crash", "connect", "exit", "stall"] as const;
const TRACE_KIND_SET: ReadonlySet<string> = new Set(TRACE_KINDS);

function collectIpcChannels(value: unknown, channels: Set<string>): void {
  if (typeof value !== "object" || value === null) return;
  if ("channel" in value && typeof value.channel === "string") {
    channels.add(value.channel);
    return;
  }
  for (const entry of Object.values(value)) collectIpcChannels(entry, channels);
}

const KNOWN_IPC_CHANNELS: ReadonlySet<string> = (() => {
  const channels = new Set<string>();
  collectIpcChannels(IPC_ENDPOINTS, channels);
  return channels;
})();

const TRACE_STATIC_KEYS = ["at", "kind", "name", "durationMs", "outcome"] as const;
let cachedSecretVersion = -1;
let cachedStaticKeysSafe = false;
let cachedRedactIsoTimestamp = false;
const cachedChannelNames = new Map<string, string>();
const cachedKinds = new Map<string, string>();
let cachedErrorOutcome: string | null = null;

function syncRedactionCache(): void {
  const version = secretRegistryVersion();
  if (version === cachedSecretVersion) return;
  cachedSecretVersion = version;
  cachedChannelNames.clear();
  cachedKinds.clear();
  cachedErrorOutcome = null;
  cachedStaticKeysSafe = TRACE_STATIC_KEYS.every((key) => redactText(key) === key);
  cachedRedactIsoTimestamp = secretRegistryMayMatchIsoTimestamp();
}

function formatSpanKind(kind: string): string {
  let formatted = cachedKinds.get(kind);
  if (formatted === undefined) {
    formatted = JSON.stringify(redactText(kind));
    cachedKinds.set(kind, formatted);
  }
  return formatted;
}

function formatSpanName(name: string): string {
  if (!KNOWN_IPC_CHANNELS.has(name)) return JSON.stringify(redactText(name));
  let formatted = cachedChannelNames.get(name);
  if (formatted === undefined) {
    formatted = JSON.stringify(redactText(name));
    cachedChannelNames.set(name, formatted);
  }
  return formatted;
}

function formatSpanOutcome(outcome: string): string {
  if (outcome === "ok") return '"ok"';
  if (outcome === "error") {
    cachedErrorOutcome ??= JSON.stringify(redactText("error"));
    return cachedErrorOutcome;
  }
  return JSON.stringify(redactText(outcome));
}

export interface TraceSpan {
  kind: (typeof TRACE_KINDS)[number];
  name: string;
  durationMs: number;
  outcome: string;
}

export interface TraceFileOptions {
  directory: string;
}

const FILE_NAME = "trace.ndjson";
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const FLUSH_DELAY_MS = 1_000;
const MAX_PENDING_LINES = 256;
const MAX_BUFFERED_LINES = 4_096;
const TURN_STATUSES = new Set(["completed", "failed", "interrupted", "cancelled"]);
const MAX_OPEN_TURNS = 256;

export class TraceFile {
  readonly #directory: string;
  readonly #path: string;
  readonly #openTurns = new Map<string, { startedAt: number; origin: string }>();
  #pending: string[] = [];
  #timer: NodeJS.Timeout | null = null;
  #writes = Semaphore.makeUnsafe(1);
  #writingLines = 0;
  readonly #scope = Scope.makeUnsafe();

  constructor(options: TraceFileOptions) {
    this.#directory = options.directory;
    this.#path = join(options.directory, FILE_NAME);
  }

  record(span: TraceSpan): void {
    if (this.#pending.length + this.#writingLines >= MAX_BUFFERED_LINES) return;
    const at = new Date().toISOString();
    const durationMs = Math.max(0, Math.round(span.durationMs));
    if (
      TRACE_KIND_SET.has(span.kind) &&
      typeof span.name === "string" &&
      typeof span.outcome === "string" &&
      Number.isFinite(durationMs)
    ) {
      syncRedactionCache();
      if (cachedStaticKeysSafe) {
        const atJson = cachedRedactIsoTimestamp ? JSON.stringify(redactText(at)) : `"${at}"`;
        const kindJson = formatSpanKind(span.kind);
        const nameJson = formatSpanName(span.name);
        const outcomeJson = formatSpanOutcome(span.outcome);
        this.#pending.push(
          `{"at":${atJson},"kind":${kindJson},"name":${nameJson},"durationMs":${durationMs},"outcome":${outcomeJson}}`,
        );
      } else {
        const line = toLogValue({
          at,
          kind: span.kind,
          name: span.name,
          durationMs,
          outcome: span.outcome,
        });
        this.#pending.push(JSON.stringify(line));
      }
    } else {
      const line = toLogValue({
        at,
        kind: span.kind,
        name: span.name,
        durationMs,
        outcome: span.outcome,
      });
      this.#pending.push(JSON.stringify(line));
    }
    if (this.#pending.length >= MAX_PENDING_LINES) {
      this.#flushLater();
      return;
    }
    if (this.#timer) return;
    this.#timer = setTimeout(() => this.#flushLater(), FLUSH_DELAY_MS);
    this.#timer.unref();
  }

  observeAgentEvent(event: AgentEvent): void {
    if (event.type === "turn-started") {
      if (this.#openTurns.size >= MAX_OPEN_TURNS) {
        const oldest = this.#openTurns.keys().next();
        if (!oldest.done) this.#openTurns.delete(oldest.value);
      }
      this.#openTurns.set(event.turnId, { startedAt: performance.now(), origin: event.origin ?? "unknown" });
      return;
    }
    if (event.type !== "turn-completed") return;
    const started = this.#openTurns.get(event.turnId);
    this.#openTurns.delete(event.turnId);
    if (!started) return;
    this.record({
      kind: "turn",
      name: event.origin && event.origin !== "unknown" ? event.origin : started.origin,
      durationMs: performance.now() - started.startedAt,
      outcome: TURN_STATUSES.has(event.status) ? event.status : "other",
    });
  }

  readonly flush = Effect.fn("TraceFile.flush")(function* (this: TraceFile) {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    const lines = this.#pending;
    this.#pending = [];
    this.#writingLines += lines.length;
    const file = { directory: this.#directory, path: this.#path, maxBytes: MAX_FILE_BYTES };
    yield* this.#writes
      .withPermit(lines.length ? appendRotatingLines(file, lines).pipe(Effect.ignore) : Effect.void)
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#writingLines -= lines.length;
          }),
        ),
      );
  }, Effect.uninterruptible);

  readonly close = Effect.fn("TraceFile.close")(function* (this: TraceFile) {
    yield* this.flush();
    yield* Scope.close(this.#scope, Exit.void);
  });

  #flushLater(): void {
    Effect.runFork(Effect.forkIn(this.flush(), this.#scope, { startImmediately: true }));
  }

  readonly summarize = Effect.fn("TraceFile.summarize")(function* (this: TraceFile) {
    yield* this.flush();
    const text = (yield* this.#writes.withPermit(
      Effect.forEach([`${this.#path}.1`, this.#path], readOptional, { concurrency: "unbounded" }),
    )).join("");
    const groups = new Map<
      string,
      { kind: string; name: string; durations: number[]; outcomes: Record<string, number> }
    >();
    for (const line of text.split("\n")) {
      const span = parseLine(line);
      if (!span) continue;
      const key = `${span.kind}\u0000${span.name}`;
      const group = groups.get(key) ?? { kind: span.kind, name: span.name, durations: [], outcomes: {} };
      group.durations.push(span.durationMs);
      group.outcomes[span.outcome] = (group.outcomes[span.outcome] ?? 0) + 1;
      groups.set(key, group);
    }
    return [...groups.values()]
      .map(({ kind, name, durations, outcomes }) => {
        const sorted = durations.sort((left, right) => left - right);
        return {
          kind,
          name,
          count: sorted.length,
          outcomes,
          p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0,
          maxMs: sorted.at(-1) ?? 0,
        };
      })
      .sort((left, right) => left.kind.localeCompare(right.kind) || left.name.localeCompare(right.name));
  });
}

export const appendRotatingLines = Effect.fn("TraceFile.appendRotatingLines")(function* (
  file: { directory: string; path: string; maxBytes: number },
  lines: readonly string[],
) {
  yield* analyticsIO(() => mkdir(file.directory, { recursive: true }));
  yield* analyticsIO(() => stat(file.path)).pipe(
    Effect.flatMap((stats) =>
      stats.size >= file.maxBytes ? analyticsIO(() => rename(file.path, `${file.path}.1`)) : Effect.void,
    ),
    Effect.catch(() => Effect.void),
  );
  yield* analyticsIO(() => appendFile(file.path, `${lines.join("\n")}\n`, { encoding: "utf8", mode: 0o600 }));
});

const readOptional = Effect.fn("TraceFile.readOptional")((path: string) =>
  analyticsIO(() => readFile(path, "utf8")).pipe(Effect.catch(() => Effect.succeed(""))),
);

function isTraceKind(value: unknown): value is TraceSpan["kind"] {
  return TRACE_KINDS.some((kind) => kind === value);
}

function parseLine(line: string): TraceSpan | null {
  if (!line) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isDynamicRecord(parsed)) return null;
  const { kind, name, durationMs, outcome } = parsed;
  if (!isTraceKind(kind)) return null;
  if (typeof name !== "string" || typeof outcome !== "string" || typeof durationMs !== "number") return null;
  return { kind, name, durationMs, outcome };
}
