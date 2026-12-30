import type { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { databaseRows, optionalStringColumn, requiredNumberColumn, requiredStringColumn } from "./database-rows";
import { withTransaction } from "./sqlite-transaction";
import { cachedStatement } from "./statement-cache";

const logger = createOpenBotLogger("message-search-indexer");

const IDLE = 0;
const RUNNING = 1;
const CLOSING = 2;
const CLOSED = 3;
const STATE_SLOT = 0;
const HANDLE_SLOT = 1;
const BATCH_ROWS = 16;
const BATCH_BUDGET_MS = 2;
const FIRST_BATCH_DELAY_MS = 250;
const SHORTEST_REST_MS = 5;
const REST_PER_WORK = 2;
const LONGEST_CLOSE_WAIT_MS = 5000;
const WORKER_BUSY_TIMEOUT_MS = 75;
const BUSY_RETRY_MS = 250;

const PENDING_ROWS_SQL = `SELECT rowid AS pending_rowid, thread_id, message_id
  FROM thread_message_search_pending ORDER BY rowid LIMIT ${BATCH_ROWS}`;
const READY_PENDING_ROWS_SQL = `SELECT pending.rowid AS pending_rowid, pending.thread_id, pending.message_id,
  message.status AS status
  FROM thread_message_search_pending pending
  LEFT JOIN projection_thread_messages message
    ON message.thread_id = pending.thread_id AND message.message_id = pending.message_id
  WHERE message.status IS NULL OR message.status IS NOT 'streaming'
  ORDER BY pending.rowid LIMIT ${BATCH_ROWS}`;
const ENSURE_MAP_SQL = `INSERT INTO thread_message_search_map(thread_id, message_id)
  SELECT ?1, ?2
  WHERE EXISTS (SELECT 1 FROM projection_thread_messages WHERE thread_id = ?1 AND message_id = ?2)
    AND NOT EXISTS (SELECT 1 FROM thread_message_search_map WHERE thread_id = ?1 AND message_id = ?2)`;
const REMOVE_INDEXED_SQL = `DELETE FROM thread_message_search
  WHERE rowid IN (SELECT search_rowid FROM thread_message_search_map WHERE thread_id = ?1 AND message_id = ?2)`;
const INDEX_SQL = `INSERT INTO thread_message_search(rowid, text)
  SELECT fts_map.search_rowid, COALESCE(json_extract(message.message_json, '$.text'), '')
  FROM thread_message_search_map fts_map
  JOIN projection_thread_messages message
    ON message.thread_id = fts_map.thread_id AND message.message_id = fts_map.message_id
  WHERE fts_map.thread_id = ?1 AND fts_map.message_id = ?2 AND message.status IS NOT 'streaming'`;
const DONE_SQL = "DELETE FROM thread_message_search_pending WHERE rowid = ?";
const ANY_PENDING_SQL = "SELECT 1 AS pending FROM thread_message_search_pending LIMIT 1";
const ANY_READY_PENDING_SQL = `SELECT 1 AS pending
  FROM thread_message_search_pending pending
  LEFT JOIN projection_thread_messages message
    ON message.thread_id = pending.thread_id AND message.message_id = pending.message_id
  WHERE message.status IS NULL OR message.status IS NOT 'streaming'
  LIMIT 1`;

const INDEXER_WORKER_SOURCE = `
const { DatabaseSync } = require("node:sqlite");
const { parentPort, workerData } = require("node:worker_threads");
const state = new Int32Array(workerData.state);
let handle = null;
function closeHandle() {
  if (!handle) return;
  const db = handle.db;
  handle = null;
  try { db.close(); } catch {}
  Atomics.store(state, ${HANDLE_SLOT}, 0);
}
function openHandle() {
  if (handle) return handle;
  const db = new DatabaseSync(workerData.path);
  try {
    db.exec("PRAGMA busy_timeout = ${WORKER_BUSY_TIMEOUT_MS}");
    db.exec("PRAGMA synchronous = NORMAL");
    const anyPending = db.prepare(${JSON.stringify(ANY_READY_PENDING_SQL)});
    if (!anyPending.get()) {
      db.close();
      return null;
    }
    handle = {
      db,
      begin: db.prepare("BEGIN IMMEDIATE"),
      commit: db.prepare("COMMIT"),
      rollback: db.prepare("ROLLBACK"),
      anyPending,
      pending: db.prepare(${JSON.stringify(READY_PENDING_ROWS_SQL)}),
      ensureMap: db.prepare(${JSON.stringify(ENSURE_MAP_SQL)}),
      removeIndexed: db.prepare(${JSON.stringify(REMOVE_INDEXED_SQL)}),
      index: db.prepare(${JSON.stringify(INDEX_SQL)}),
      done: db.prepare(${JSON.stringify(DONE_SQL)}),
    };
    Atomics.store(state, ${HANDLE_SLOT}, 1);
    return handle;
  } catch (error) {
    try { db.close(); } catch {}
    Atomics.store(state, ${HANDLE_SLOT}, 0);
    throw error;
  }
}
function indexBatch(active) {
  if (!active.anyPending.get()) return { more: false };
  active.begin.run();
  try {
    const started = performance.now();
    const rows = active.pending.all();
    let indexed = 0;
    for (const row of rows) {
      if (row.status === null) {
        active.removeIndexed.run(row.thread_id, row.message_id);
      } else {
        if (Number(active.ensureMap.run(row.thread_id, row.message_id).changes) === 0) {
          active.removeIndexed.run(row.thread_id, row.message_id);
        }
        active.index.run(row.thread_id, row.message_id);
      }
      active.done.run(row.pending_rowid);
      indexed += 1;
      if (performance.now() - started >= ${BATCH_BUDGET_MS}) break;
    }
    active.commit.run();
    return { more: indexed < rows.length || rows.length === ${BATCH_ROWS} };
  } catch (error) {
    if (active.db.isTransaction) active.rollback.run();
    throw error;
  }
}
parentPort.on("message", (command) => {
  if (command === "close") {
    closeHandle();
    Atomics.store(state, 0, ${CLOSED});
    Atomics.notify(state, 0);
    return;
  }
  const previous = Atomics.compareExchange(state, 0, ${IDLE}, ${RUNNING});
  if (previous !== ${IDLE}) {
    if (previous === ${CLOSING}) {
      closeHandle();
      Atomics.store(state, 0, ${CLOSED});
      Atomics.notify(state, 0);
    }
    return;
  }
  const started = performance.now();
  let failure = null;
  let busy = false;
  let result = { more: false };
  try {
    const active = openHandle();
    if (active) result = indexBatch(active);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    const primaryCode = typeof error?.errcode === "number" ? error.errcode & 0xff : null;
    busy = primaryCode === 5 || primaryCode === 6;
  }
  if (!result.more || failure !== null) closeHandle();
  if (Atomics.compareExchange(state, 0, ${RUNNING}, ${IDLE}) === ${CLOSING}) {
    closeHandle();
    Atomics.store(state, 0, ${CLOSED});
  }
  Atomics.notify(state, 0);
  parentPort.postMessage({ failure, busy, more: result.more, workMs: performance.now() - started });
});
`;

interface BatchResult {
  failure: unknown;
  busy: boolean;
  more: boolean;
  workMs: number;
}

function batchResult(message: unknown): BatchResult {
  if (typeof message !== "object" || message === null)
    return { failure: "Invalid index result", busy: false, more: false, workMs: 0 };
  const failure = "failure" in message ? message.failure : null;
  const busy = "busy" in message && message.busy === true;
  const more = "more" in message && message.more === true;
  const workMs = "workMs" in message && typeof message.workMs === "number" ? message.workMs : 0;
  return { failure, busy, more, workMs };
}

export function indexPendingMessageSearchBatch(db: DatabaseSync): { more: boolean } {
  if (!cachedStatement(db, ANY_PENDING_SQL).get()) return { more: false };
  return withTransaction(db, () => {
    const started = performance.now();
    const rows = databaseRows(cachedStatement(db, PENDING_ROWS_SQL).all());
    const ensureMap = cachedStatement(db, ENSURE_MAP_SQL);
    const removeIndexed = cachedStatement(db, REMOVE_INDEXED_SQL);
    const index = cachedStatement(db, INDEX_SQL);
    const done = cachedStatement(db, DONE_SQL);
    let indexed = 0;
    for (const row of rows) {
      const threadId = requiredStringColumn(row, "thread_id");
      const messageId = requiredStringColumn(row, "message_id");
      ensureMap.run(threadId, messageId);
      removeIndexed.run(threadId, messageId);
      index.run(threadId, messageId);
      done.run(requiredNumberColumn(row, "pending_rowid"));
      indexed += 1;
      if (performance.now() - started >= BATCH_BUDGET_MS) break;
    }
    return { more: indexed < rows.length || rows.length === BATCH_ROWS };
  });
}

function indexReadyPendingMessageSearchBatch(db: DatabaseSync): { more: boolean } {
  if (!cachedStatement(db, ANY_READY_PENDING_SQL).get()) return { more: false };
  return withTransaction(db, () => {
    const started = performance.now();
    const rows = databaseRows(cachedStatement(db, READY_PENDING_ROWS_SQL).all());
    const ensureMap = cachedStatement(db, ENSURE_MAP_SQL);
    const removeIndexed = cachedStatement(db, REMOVE_INDEXED_SQL);
    const index = cachedStatement(db, INDEX_SQL);
    const done = cachedStatement(db, DONE_SQL);
    let indexed = 0;
    for (const row of rows) {
      const threadId = requiredStringColumn(row, "thread_id");
      const messageId = requiredStringColumn(row, "message_id");
      if (optionalStringColumn(row, "status") === null) {
        removeIndexed.run(threadId, messageId);
      } else {
        if (Number(ensureMap.run(threadId, messageId).changes) === 0) {
          removeIndexed.run(threadId, messageId);
        }
        index.run(threadId, messageId);
      }
      done.run(requiredNumberColumn(row, "pending_rowid"));
      indexed += 1;
      if (performance.now() - started >= BATCH_BUDGET_MS) break;
    }
    return { more: indexed < rows.length || rows.length === BATCH_ROWS };
  });
}

export interface MessageSearchIndexerOptions {
  path: string;
  connection: DatabaseSync;
}

export class MessageSearchIndexer {
  readonly #path: string;
  readonly #connection: DatabaseSync;
  readonly #state = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT * 2));
  #worker: Worker | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #requested = false;
  #workerHasOpenDb = false;
  #dirty = false;
  #onMainThread = false;
  #mainThreadBatch = false;
  #stopped = false;
  #idleWaiters: Array<() => void> = [];

  constructor(options: MessageSearchIndexerOptions) {
    this.#path = options.path;
    this.#connection = options.connection;
    this.#schedule(0);
  }

  noteCommit(): void {
    if (this.#mainThreadBatch) return;
    this.#dirty = true;
    this.#schedule(FIRST_BATCH_DELAY_MS);
  }

  idle(): Promise<void> {
    if (this.#stopped || (!this.#timer && !this.#requested)) return Promise.resolve();
    this.#holdProcess(true);
    return new Promise((resolve) => this.#idleWaiters.push(resolve));
  }

  close(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    const worker = this.#worker;
    this.#worker = null;
    if (worker) {
      this.#closeWorker(worker);
      void worker.terminate();
    }
    this.#settleIdle();
  }

  #schedule(delayMs: number): void {
    if (this.#stopped || this.#timer || this.#requested) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#run();
    }, delayMs);
    if (this.#idleWaiters.length === 0) this.#timer.unref?.();
  }

  #hasPendingRows(): boolean {
    try {
      return cachedStatement(this.#connection, ANY_READY_PENDING_SQL).get() !== undefined;
    } catch {
      return true;
    }
  }

  #run(): void {
    if (this.#stopped) return;
    this.#dirty = false;
    if (!this.#workerHasOpenDb && !this.#hasPendingRows()) {
      this.#settleIdle();
      return;
    }
    if (this.#onMainThread) {
      this.#runOnMainThread();
      return;
    }
    try {
      this.#ensureWorker().postMessage(null);
      this.#requested = true;
    } catch (error) {
      this.#fail(error);
    }
  }

  #runOnMainThread(): void {
    const started = performance.now();
    let more = false;
    this.#mainThreadBatch = true;
    try {
      more = indexReadyPendingMessageSearchBatch(this.#connection).more;
    } catch (error) {
      logger.warn("Unable to update the message search index", toLogValue(error));
    } finally {
      this.#mainThreadBatch = false;
    }
    this.#afterBatch(more, performance.now() - started);
  }

  #ensureWorker(): Worker {
    if (this.#worker) return this.#worker;
    const worker = new Worker(INDEXER_WORKER_SOURCE, {
      eval: true,
      workerData: { path: this.#path, state: this.#state.buffer },
    });
    if (this.#idleWaiters.length === 0) worker.unref();
    worker.on("message", (message: unknown) => this.#indexed(batchResult(message)));
    worker.once("error", (error) => this.#fail(error));
    worker.once("exit", (exitCode) => {
      if (this.#worker === worker) this.#fail(new Error(`Message search worker exited with code ${exitCode}`));
    });
    this.#worker = worker;
    return worker;
  }

  #indexed({ failure, busy, more, workMs }: BatchResult): void {
    this.#requested = false;
    this.#workerHasOpenDb = failure === null && more;
    if (this.#stopped) return;
    if (failure !== null && busy) {
      this.#schedule(BUSY_RETRY_MS);
      return;
    }
    if (failure !== null) {
      this.#fail(failure);
      return;
    }
    this.#afterBatch(more, workMs);
  }

  #afterBatch(more: boolean, workMs: number): void {
    if (more || this.#dirty) this.#schedule(Math.max(SHORTEST_REST_MS, workMs * REST_PER_WORK));
    else this.#settleIdle();
  }

  #fail(error: unknown): void {
    if (this.#stopped || this.#onMainThread) return;
    logger.warn(
      "Unable to update the message search index off the main thread; the main thread updates it",
      toLogValue(error),
    );
    this.#onMainThread = true;
    this.#requested = false;
    this.#workerHasOpenDb = false;
    const worker = this.#worker;
    this.#worker = null;
    Atomics.store(this.#state, 0, CLOSED);
    if (worker) void worker.terminate();
    this.#schedule(FIRST_BATCH_DELAY_MS);
  }

  #settleIdle(): void {
    const waiters = this.#idleWaiters;
    this.#idleWaiters = [];
    if (waiters.length > 0) this.#holdProcess(false);
    for (const resolve of waiters) resolve();
  }

  #holdProcess(hold: boolean): void {
    if (hold) {
      this.#timer?.ref?.();
      this.#worker?.ref();
    } else {
      this.#timer?.unref?.();
      this.#worker?.unref();
    }
  }

  #closeWorker(worker: Worker): void {
    const deadline = performance.now() + LONGEST_CLOSE_WAIT_MS;
    while (true) {
      const current = Atomics.load(this.#state, STATE_SLOT);
      if (current === CLOSED) return;
      if (current === IDLE) {
        if (Atomics.load(this.#state, HANDLE_SLOT) === 0) {
          if (Atomics.compareExchange(this.#state, STATE_SLOT, IDLE, CLOSED) === IDLE) return;
          continue;
        }
        if (Atomics.compareExchange(this.#state, STATE_SLOT, IDLE, CLOSING) === IDLE) {
          try {
            worker.postMessage("close");
          } catch {
            Atomics.store(this.#state, STATE_SLOT, CLOSED);
            return;
          }
          break;
        }
        continue;
      }
      if (current === RUNNING) {
        if (Atomics.compareExchange(this.#state, STATE_SLOT, RUNNING, CLOSING) === RUNNING) break;
        continue;
      }
      break;
    }
    while (Atomics.load(this.#state, STATE_SLOT) !== CLOSED) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) return;
      Atomics.wait(this.#state, STATE_SLOT, CLOSING, remaining);
    }
  }
}
