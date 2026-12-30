import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { runMessageSearch, SEARCH_LIVE_FUNCTION } from "./conversation-message-search";
import {
  SEARCH_CANCELLED_MESSAGE,
  type SearchWorkerData,
  type SearchWorkerReply,
  type SearchWorkerRequest,
} from "./conversation-search-protocol";
import { registerTextFunctions } from "./text-functions";

const BUSY_TIMEOUT_MS = 5_000;
const CACHE_SIZE_KIB = 65_536;
const IDLE_CLOSE_MS = 20_000;

function readWorkerData(value: unknown): SearchWorkerData {
  if (
    !isDynamicRecord(value) ||
    typeof value.databasePath !== "string" ||
    !(value.cancelFlag instanceof SharedArrayBuffer)
  )
    throw new Error("The conversation search worker received no database path.");
  return { databasePath: value.databasePath, cancelFlag: value.cancelFlag };
}

const port = parentPort;
if (!port) throw new Error("The conversation search worker has no parent port.");
const data = readWorkerData(workerData);
const cancelled = new Int32Array(data.cancelFlag);
let connection: DatabaseSync | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let runningId = 0;

function clearIdleTimer(): void {
  if (idleTimer === null) return;
  clearTimeout(idleTimer);
  idleTimer = null;
}

function closeConnection(): void {
  clearIdleTimer();
  const active = connection;
  connection = null;
  if (!active) return;
  try {
    active.close();
  } catch {}
}

function openConnection(): DatabaseSync {
  if (connection) return connection;
  const db = new DatabaseSync(data.databasePath, { readOnly: true });
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    db.exec(`PRAGMA cache_size = -${CACHE_SIZE_KIB}`);
    db.exec("PRAGMA temp_store = MEMORY");
    registerTextFunctions(db);
    db.function(SEARCH_LIVE_FUNCTION, { deterministic: false, varargs: true }, () => {
      if (Atomics.load(cancelled, 0) === runningId) throw new Error(SEARCH_CANCELLED_MESSAGE);
      return 1;
    });
    connection = db;
    return db;
  } catch (error) {
    try {
      db.close();
    } catch {}
    throw error;
  }
}

function scheduleIdleClose(): void {
  clearIdleTimer();
  if (!connection) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (runningId === 0) closeConnection();
  }, IDLE_CLOSE_MS);
  idleTimer.unref?.();
}

function reply(message: SearchWorkerReply): void {
  port?.postMessage(message);
}

port.on("message", (request: SearchWorkerRequest) => {
  if (request.kind === "close") {
    closeConnection();
    port.close();
    return;
  }
  clearIdleTimer();
  runningId = request.id;
  try {
    const active = openConnection();
    reply({ kind: "page", id: request.id, page: runMessageSearch(active, request.plan, { checkLive: true }) });
  } catch (cause) {
    reply({ kind: "failed", id: request.id, message: cause instanceof Error ? cause.message : String(cause) });
  } finally {
    runningId = 0;
    scheduleIdleClose();
  }
});
reply({ kind: "ready" });
