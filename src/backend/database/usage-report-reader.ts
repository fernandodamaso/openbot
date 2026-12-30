import { Worker } from "node:worker_threads";
import {
  decodeHostAnalytics,
  decodeServerRecap,
  type HostAnalytics,
  type HostAnalyticsInput,
  type SentMessageStats,
  type ServerRecap,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { decodeMemberMessageStats } from "@openbot/contracts/team-protocol/member-message-stats-v1";
import { Effect, Schema } from "effect";
import { databaseStatVersion } from "../file-stat-version";
import type { ServerRecapQuery } from "./server-recap";

export interface UsageReportWorkerSource {
  readonly databasePath: string;
  readonly workerPath: string;
}

export class UsageReportWorkerFailed extends Schema.TaggedError<UsageReportWorkerFailed>()("UsageReportWorkerFailed", {
  cause: Schema.Defect(),
}) {}

type UsageWorkerRequest =
  | { readonly messages: true }
  | { readonly input: HostAnalyticsInput }
  | { readonly recap: ServerRecapQuery };

interface PooledWorker {
  readonly worker: Worker;
  readonly workerPath: string;
  busy: boolean;
  idleTimer: NodeJS.Timeout | null;
}

interface WorkerWaiter {
  readonly resolve: (entry: PooledWorker) => void;
  readonly reject: (cause: unknown) => void;
}

const MAX_WORKERS_PER_PATH = 2;
const IDLE_WORKER_TIMEOUT_MS = 30_000;

type WorkerReportResult = HostAnalytics | Map<string, SentMessageStats> | ServerRecap[];

const workerPools = new Map<string, PooledWorker[]>();
const workerQueues = new Map<string, WorkerWaiter[]>();
const inFlightReads = new Map<string, Promise<WorkerReportResult>>();
let nextRequestId = 1;

function removePooledWorker(entry: PooledWorker): void {
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
  const pool = workerPools.get(entry.workerPath);
  if (!pool) return;
  const index = pool.indexOf(entry);
  if (index >= 0) pool.splice(index, 1);
  if (pool.length === 0) workerPools.delete(entry.workerPath);
}

function retirePooledWorker(entry: PooledWorker): void {
  removePooledWorker(entry);
  try {
    entry.worker.postMessage({ kind: "close" });
  } catch {}
  void entry.worker.terminate();
}

function createPooledWorker(workerPath: string): PooledWorker {
  const worker = new Worker(workerPath, { workerData: { persistent: true } });
  const entry: PooledWorker = { worker, workerPath, busy: true, idleTimer: null };
  worker.on("error", () => {
    if (!entry.busy) {
      removePooledWorker(entry);
      void worker.terminate();
    }
  });
  worker.once("exit", () => removePooledWorker(entry));
  const pool = workerPools.get(workerPath) ?? [];
  pool.push(entry);
  workerPools.set(workerPath, pool);
  return entry;
}

function acquirePooledWorker(workerPath: string): Promise<PooledWorker> {
  const pool = workerPools.get(workerPath) ?? [];
  const idle = pool.find((candidate) => !candidate.busy);
  if (idle) {
    if (idle.idleTimer) {
      clearTimeout(idle.idleTimer);
      idle.idleTimer = null;
    }
    idle.busy = true;
    idle.worker.ref();
    return Promise.resolve(idle);
  }
  if (pool.length < MAX_WORKERS_PER_PATH) {
    try {
      return Promise.resolve(createPooledWorker(workerPath));
    } catch (cause) {
      return Promise.reject(cause);
    }
  }
  return new Promise<PooledWorker>((resolve, reject) => {
    const queue = workerQueues.get(workerPath) ?? [];
    queue.push({ resolve, reject });
    workerQueues.set(workerPath, queue);
  });
}

function releasePooledWorker(entry: PooledWorker, healthy: boolean): void {
  const queue = workerQueues.get(entry.workerPath);
  const next = queue?.shift();
  if (queue && queue.length === 0) workerQueues.delete(entry.workerPath);
  if (!healthy) {
    removePooledWorker(entry);
    void entry.worker.terminate();
    if (next) {
      try {
        next.resolve(createPooledWorker(entry.workerPath));
      } catch (cause) {
        next.reject(cause);
        const remaining = workerQueues.get(entry.workerPath);
        if (remaining) {
          workerQueues.delete(entry.workerPath);
          for (const waiter of remaining) waiter.reject(cause);
        }
      }
    }
    return;
  }
  if (next) {
    entry.busy = true;
    entry.worker.ref();
    next.resolve(entry);
    return;
  }
  entry.busy = false;
  entry.worker.unref();
  entry.idleTimer = setTimeout(() => {
    if (!entry.busy) retirePooledWorker(entry);
  }, IDLE_WORKER_TIMEOUT_MS);
  entry.idleTimer.unref();
}

function runOnPooledWorker<Report extends WorkerReportResult>(
  source: UsageReportWorkerSource,
  request: UsageWorkerRequest,
  decode: (report: unknown) => Report,
): Promise<Report> {
  return acquirePooledWorker(source.workerPath).then(
    (entry) =>
      new Promise<Report>((resolve, reject) => {
        const id = nextRequestId++;
        let settled = false;
        const finish = (healthy: boolean, callback: () => void) => {
          if (settled) return;
          settled = true;
          entry.worker.off("message", onMessage);
          entry.worker.off("error", onError);
          entry.worker.off("exit", onExit);
          callback();
          releasePooledWorker(entry, healthy);
        };
        const onMessage = (payload: unknown) => {
          if (!isDynamicRecord(payload) || payload.id !== id) return;
          if (payload.ok === true) {
            try {
              const decoded = decode(payload.report);
              finish(true, () => resolve(decoded));
            } catch (cause) {
              finish(true, () => reject(cause));
            }
          } else {
            finish(true, () => reject(new Error(typeof payload.error === "string" ? payload.error : "Worker failed.")));
          }
        };
        const onError = (cause: Error) => finish(false, () => reject(cause));
        const onExit = (exitCode: number) => finish(false, () => reject(exitCode));
        entry.worker.on("message", onMessage);
        entry.worker.once("error", onError);
        entry.worker.once("exit", onExit);
        try {
          entry.worker.postMessage({ id, databasePath: source.databasePath, ...request });
        } catch (cause) {
          finish(false, () => reject(cause));
        }
      }),
  );
}

const readInWorker = <Report extends WorkerReportResult>(
  source: UsageReportWorkerSource,
  request: UsageWorkerRequest,
  decode: (report: unknown) => Report,
  select: (value: WorkerReportResult) => Report,
) =>
  Effect.gen(function* () {
    const dbTag = yield* Effect.tryPromise({
      try: () => databaseStatVersion(source.databasePath),
      catch: (cause) => new UsageReportWorkerFailed({ cause }),
    });
    if (dbTag === null) {
      return yield* Effect.tryPromise({
        try: () => runOnPooledWorker(source, request, decode),
        catch: (cause) => new UsageReportWorkerFailed({ cause }),
      });
    }
    const key = JSON.stringify([source.databasePath, dbTag, source.workerPath, request]);
    let pending = inFlightReads.get(key);
    if (!pending) {
      pending = runOnPooledWorker(source, request, decode).finally(() => {
        if (inFlightReads.get(key) === pending) inFlightReads.delete(key);
      });
      inFlightReads.set(key, pending);
    }
    const shared = pending;
    return yield* Effect.tryPromise({
      try: () => shared.then(select),
      catch: (cause) => new UsageReportWorkerFailed({ cause }),
    });
  });

export const readUsageReportInWorker = (
  source: UsageReportWorkerSource,
  input: HostAnalyticsInput,
): Effect.Effect<HostAnalytics, UsageReportWorkerFailed> =>
  readInWorker(source, { input }, decodeHostAnalytics, (value) => decodeHostAnalytics(value));

export const readMemberMessageStatsInWorker = (source: UsageReportWorkerSource) =>
  readInWorker(
    source,
    { messages: true },
    (report) => {
      if (!(report instanceof Map)) throw new Error("The usage report worker returned no message totals.");
      const totals = new Map<string, SentMessageStats>();
      for (const [id, stats] of report) {
        if (typeof id !== "string") throw new Error("Invalid message sender.");
        totals.set(id, decodeMemberMessageStats(stats));
      }
      return totals;
    },
    (value) => {
      if (!(value instanceof Map)) throw new Error("The usage report worker returned no message totals.");
      return new Map(value);
    },
  );

export const readServerRecapInWorker = (
  source: UsageReportWorkerSource,
  recap: ServerRecapQuery,
): Effect.Effect<ServerRecap[], UsageReportWorkerFailed> =>
  readInWorker(source, { recap }, decodeServerRecaps, (value) => decodeServerRecaps(value));

function decodeServerRecaps(report: unknown): ServerRecap[] {
  if (!Array.isArray(report)) throw new Error("The usage report worker returned no recap list.");
  return report.map(decodeServerRecap);
}
