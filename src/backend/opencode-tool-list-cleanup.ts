import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Fiber } from "effect";
import { openCodeDatabasePath, readOpenCodeDatabase } from "./opencode-usage";
import { getString, isRecord } from "./protocol";

const FEWEST_LISTS = 200;
const UNUSED_LIST_MS = 24 * 60 * 60_000;
const LISTS_PER_TRANSACTION = 20;
const LOCK_WAIT_MS = 100;
const REST_MS = 20;
const BUSY_REST_MS = 1_000;
const LONGEST_BUSY_MS = 10 * 60_000;
const LONGEST_START_WAIT_MS = 3 * 60_000;

const CLEANUP_WORKER_SOURCE = `
const { DatabaseSync } = require("node:sqlite");
const { parentPort, workerData } = require("node:worker_threads");
const rest = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isBusy = (error) => (error.errcode & 0xff) === 5 || /database is locked/.test(error.message);
function listKeys() {
  const db = new DatabaseSync(workerData.path, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = ${LOCK_WAIT_MS}");
    const columns = new Set(db.prepare("PRAGMA table_info(kv)").all().map((column) => column.name));
    if (!["key", "value", "time_updated"].every((name) => columns.has(name))) return null;
    return db.prepare("SELECT key FROM kv WHERE key >= 'mcp/tools/' AND key < 'mcp/tools0'").all().map((row) => row.key);
  } finally {
    db.close();
  }
}
let progress = Date.now();
async function waitWhileBusy(error) {
  if (!isBusy(error)) throw error;
  if (Date.now() - progress >= workerData.longestBusyMs) return false;
  await rest(${BUSY_REST_MS});
  return true;
}
async function clean() {
  let keys;
  while (keys === undefined) {
    try {
      keys = listKeys();
    } catch (error) {
      if (!(await waitWhileBusy(error))) return { found: 0, deleted: 0, stopped: "busy" };
    }
  }
  if (keys === null) return { found: 0, deleted: 0, stopped: "unknown-format" };
  if (keys.length < ${FEWEST_LISTS}) return { found: keys.length, deleted: 0, stopped: "few-lists" };
  const db = new DatabaseSync(workerData.url);
  let deleted = 0;
  try {
    db.exec("PRAGMA busy_timeout = ${LOCK_WAIT_MS}; PRAGMA synchronous = NORMAL");
    const remove = db.prepare("DELETE FROM kv WHERE key = ? AND time_updated < ?");
    for (let index = 0; index < keys.length; ) {
      try {
        db.exec("BEGIN IMMEDIATE");
        let removed = 0;
        const unusedSince = Date.now() - ${UNUSED_LIST_MS};
        for (const key of keys.slice(index, index + ${LISTS_PER_TRANSACTION})) removed += Number(remove.run(key, unusedSince).changes);
        db.exec("COMMIT");
        deleted += removed;
        index += ${LISTS_PER_TRANSACTION};
        progress = Date.now();
        await rest(${REST_MS});
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        if (!(await waitWhileBusy(error))) return { found: keys.length, deleted, stopped: "busy" };
      }
    }
    return { found: keys.length, deleted, stopped: null };
  } finally {
    db.close();
  }
}
clean().then(
  (result) => parentPort.postMessage(result),
  (error) => parentPort.postMessage({ failure: error.message }),
);
`;

export interface OpenCodeToolListCleanupResult {
  readonly found: number;
  readonly deleted: number;
  readonly stopped: string | null;
}

const logger = createOpenBotLogger("opencode-tool-list-cleanup");

export const removeOldOpenCodeToolLists = (
  path: string,
  longestBusyMs = LONGEST_BUSY_MS,
): Effect.Effect<OpenCodeToolListCleanupResult | null> =>
  Effect.callback((resume) => {
    const url = pathToFileURL(path);
    url.searchParams.set("mode", "rw");
    let worker: Worker;
    try {
      worker = new Worker(CLEANUP_WORKER_SOURCE, { eval: true, workerData: { path, url: url.href, longestBusyMs } });
    } catch (error) {
      logger.warn("Could not start the cleanup of OpenCode's saved tool lists.", toLogValue(error));
      resume(Effect.succeed(null));
      return;
    }
    worker.unref();
    worker.once("message", (message: unknown) => resume(Effect.succeed(cleanupResult(message))));
    worker.once("error", (error) => {
      logger.warn("The cleanup of OpenCode's saved tool lists stopped with an error.", toLogValue(error));
      resume(Effect.succeed(null));
    });
    worker.once("exit", () => resume(Effect.succeed(null)));
    return Effect.promise(async () => {
      await worker.terminate();
    });
  });

const MANY_LISTS_QUERY = `SELECT count(*) AS total FROM
  (SELECT 1 FROM kv WHERE key >= 'mcp/tools/' AND key < 'mcp/tools0' LIMIT ${FEWEST_LISTS})`;

function hasManyLists(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    return readOpenCodeDatabase(path, (database) => database.prepare(MANY_LISTS_QUERY).get()?.total === FEWEST_LISTS);
  } catch (error) {
    return error instanceof Error && /database is locked/u.test(error.message);
  }
}

export class OpenCodeToolListCleanup {
  readonly #checked = new Set<string>();
  readonly #running = new Set<Fiber.Fiber<unknown>>();
  #waitUntil = 0;

  startOnce(env: NodeJS.ProcessEnv): void {
    const path = openCodeDatabasePath(env);
    if (!path || this.#checked.has(path)) return;
    this.#checked.add(path);
    if (!hasManyLists(path)) return;
    this.#running.add(Effect.runFork(removeOldOpenCodeToolLists(path)));
    this.#waitUntil = Date.now() + LONGEST_START_WAIT_MS;
  }

  ended(): Effect.Effect<void> | null {
    const running = [...this.#running].filter((fiber) => !fiber.pollUnsafe());
    const left = this.#waitUntil - Date.now();
    if (running.length === 0 || left <= 0) return null;
    return Fiber.awaitAll(running).pipe(Effect.timeoutOption(left), Effect.asVoid);
  }

  readonly stop = Effect.fn("OpenCodeToolListCleanup.stop")(function* (this: OpenCodeToolListCleanup) {
    yield* Fiber.interruptAll(this.#running);
  });
}

function cleanupResult(message: unknown): OpenCodeToolListCleanupResult | null {
  const failure = getString(message, "failure");
  if (failure !== null) {
    logger.warn("OpenBot could not remove OpenCode's old saved tool lists.", { failure });
    return null;
  }
  const result = {
    found: count(message, "found"),
    deleted: count(message, "deleted"),
    stopped: getString(message, "stopped"),
  };
  if (result.deleted > 0 || result.stopped === "busy")
    logger.info("OpenBot cleaned OpenCode's old saved tool lists.", result);
  return result;
}

function count(message: unknown, key: "found" | "deleted"): number {
  const value = isRecord(message) ? message[key] : undefined;
  return typeof value === "number" ? value : 0;
}
