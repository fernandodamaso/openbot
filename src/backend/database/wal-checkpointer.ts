import type { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";

const logger = createOpenBotLogger("wal-checkpointer");

const IDLE = 0;
const RUNNING = 1;
const CLOSING = 2;
const CLOSED = 3;
const STATE_SLOT = 0;
const HANDLE_SLOT = 1;
const COMMITS_PER_CHECKPOINT = 64;
const SHORTEST_CHECKPOINT_GAP_MS = 1000;
const LONGEST_CLOSE_WAIT_MS = 5000;
const WORKER_IDLE_CLOSE_MS = 20_000;
const WORKER_BUSY_TIMEOUT_MS = 100;
export const MAIN_THREAD_CHECKPOINT_PAGES = 2000;
const BACKSTOP_CHECKPOINT_PAGES = 8000;
const WORKER_CHECKPOINT_FRAMES = 2000;

const CHECKPOINT_WORKER_SOURCE = `
const { DatabaseSync } = require("node:sqlite");
const { parentPort, workerData } = require("node:worker_threads");
const state = new Int32Array(workerData.state);
let handle = null;
let idleTimer = null;
function clearIdleTimer() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}
function closeHandle() {
  clearIdleTimer();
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
    handle = { db, checkpoint: db.prepare("PRAGMA wal_checkpoint(PASSIVE)") };
    Atomics.store(state, ${HANDLE_SLOT}, 1);
    return handle;
  } catch (error) {
    try { db.close(); } catch {}
    Atomics.store(state, ${HANDLE_SLOT}, 0);
    throw error;
  }
}
function scheduleIdleClose() {
  clearIdleTimer();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (Atomics.compareExchange(state, ${STATE_SLOT}, ${IDLE}, ${RUNNING}) !== ${IDLE}) return;
    closeHandle();
    if (Atomics.compareExchange(state, ${STATE_SLOT}, ${RUNNING}, ${IDLE}) === ${CLOSING}) {
      Atomics.store(state, ${STATE_SLOT}, ${CLOSED});
    }
    Atomics.notify(state, ${STATE_SLOT});
  }, ${WORKER_IDLE_CLOSE_MS});
  idleTimer.unref?.();
}
parentPort.on("message", (command) => {
  if (command === "close") {
    closeHandle();
    Atomics.store(state, ${STATE_SLOT}, ${CLOSED});
    Atomics.notify(state, ${STATE_SLOT});
    return;
  }
  const previous = Atomics.compareExchange(state, ${STATE_SLOT}, ${IDLE}, ${RUNNING});
  if (previous !== ${IDLE}) {
    if (previous === ${CLOSING}) {
      closeHandle();
      Atomics.store(state, ${STATE_SLOT}, ${CLOSED});
      Atomics.notify(state, ${STATE_SLOT});
    }
    return;
  }
  clearIdleTimer();
  let failure = null;
  let frames = 0;
  try {
    frames = Number(openHandle().checkpoint.get()?.log ?? 0);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    closeHandle();
  }
  if (failure === null) scheduleIdleClose();
  if (Atomics.compareExchange(state, ${STATE_SLOT}, ${RUNNING}, ${IDLE}) === ${CLOSING}) {
    closeHandle();
    Atomics.store(state, ${STATE_SLOT}, ${CLOSED});
  }
  Atomics.notify(state, ${STATE_SLOT});
  parentPort.postMessage({ failure, frames });
});
`;

interface CheckpointResult {
  failure: unknown;
  frames: number;
}

function checkpointResult(message: unknown): CheckpointResult {
  if (typeof message !== "object" || message === null) return { failure: "Invalid checkpoint result", frames: 0 };
  const failure = "failure" in message ? message.failure : null;
  const frames = "frames" in message && typeof message.frames === "number" ? message.frames : 0;
  return { failure, frames };
}

export interface WalCheckpointerOptions {
  path: string;
  connection: DatabaseSync;
}

export class WalCheckpointer {
  readonly #path: string;
  readonly #connection: DatabaseSync;
  readonly #state = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT * 2));
  #worker: Worker | null = null;
  #commits = 0;
  #commitsSinceCheckpoint = 0;
  #commitsPerCheckpoint = 1;
  #lastRequestAt = Number.NEGATIVE_INFINITY;
  #requested = false;
  #backstop = false;
  #stopped = false;

  constructor(options: WalCheckpointerOptions) {
    this.#path = options.path;
    this.#connection = options.connection;
  }

  noteCommit(): void {
    this.#commits += 1;
    this.#commitsSinceCheckpoint += 1;
    if (this.#stopped || this.#requested || this.#commits < this.#commitsPerCheckpoint) return;
    const now = performance.now();
    const gap = (SHORTEST_CHECKPOINT_GAP_MS * this.#commitsPerCheckpoint) / COMMITS_PER_CHECKPOINT;
    if (now - this.#lastRequestAt < gap) return;
    this.#commits = 0;
    this.#lastRequestAt = now;
    try {
      this.#ensureWorker().postMessage(null);
      this.#requested = true;
    } catch (error) {
      this.#fail(error);
    }
  }

  close(): void {
    const worker = this.#worker;
    this.#worker = null;
    this.#stopped = true;
    if (!worker) return;
    this.#closeWorker(worker);
    void worker.terminate();
  }

  #ensureWorker(): Worker {
    if (this.#worker) return this.#worker;
    const worker = new Worker(CHECKPOINT_WORKER_SOURCE, {
      eval: true,
      workerData: { path: this.#path, state: this.#state.buffer },
    });
    worker.unref();
    worker.on("message", (message: unknown) => this.#checkpointed(checkpointResult(message)));
    worker.once("error", (error) => this.#fail(error));
    worker.once("exit", (exitCode) => {
      if (this.#worker === worker) this.#fail(new Error(`WAL checkpoint worker exited with code ${exitCode}`));
    });
    this.#worker = worker;
    return worker;
  }

  #checkpointed({ failure, frames }: CheckpointResult): void {
    this.#requested = false;
    if (this.#stopped) return;
    const succeeded = failure === null;
    if (succeeded) this.#adaptToFrames(frames);
    if (!succeeded && this.#backstop) {
      logger.warn(
        "Unable to checkpoint the database off the main thread; the main thread checkpoints it",
        toLogValue(failure),
      );
    }
    this.#setBackstop(succeeded);
  }

  #adaptToFrames(frames: number): void {
    const framesPerCommit = frames / Math.max(1, this.#commitsSinceCheckpoint);
    this.#commitsSinceCheckpoint = 0;
    const commits =
      framesPerCommit > 0 ? Math.floor(WORKER_CHECKPOINT_FRAMES / framesPerCommit) : COMMITS_PER_CHECKPOINT;
    this.#commitsPerCheckpoint = Math.max(1, Math.min(COMMITS_PER_CHECKPOINT, commits));
  }

  #fail(error: unknown): void {
    if (this.#stopped) return;
    logger.warn(
      "Unable to checkpoint the database off the main thread; the main thread checkpoints it",
      toLogValue(error),
    );
    this.#stopped = true;
    this.#requested = false;
    this.#setBackstop(false);
    const worker = this.#worker;
    this.#worker = null;
    Atomics.store(this.#state, STATE_SLOT, CLOSED);
    if (worker) void worker.terminate();
  }

  #setBackstop(enabled: boolean): void {
    if (this.#backstop === enabled) return;
    try {
      this.#connection.exec(
        `PRAGMA wal_autocheckpoint = ${enabled ? BACKSTOP_CHECKPOINT_PAGES : MAIN_THREAD_CHECKPOINT_PAGES}`,
      );
      this.#backstop = enabled;
    } catch (error) {
      logger.warn("Unable to change the database checkpoint size", toLogValue(error));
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
