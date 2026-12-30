import type { DatabaseSync } from "node:sqlite";
import { createOpenBotLogger } from "@openbot/logging";

const logger = createOpenBotLogger("sqlite-transaction");

const MAX_KEPT_COMMIT_DURATIONS = 10_000;
let commitDurations: number[] = [];
const commitObservers = new WeakMap<DatabaseSync, () => void>();
const transactionOwners = new WeakMap<DatabaseSync, TransactionOwner>();

interface TransactionOwner {
  running: boolean;
}

export function observeCommits(db: DatabaseSync, observer: () => void): void {
  commitObservers.set(db, observer);
}

export function drainCommitDurations(): number[] {
  const drained = commitDurations;
  commitDurations = [];
  return drained;
}

function beginTransaction(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
}

function commitTransaction(db: DatabaseSync): void {
  const startedAt = performance.now();
  db.exec("COMMIT");
  if (commitDurations.length < MAX_KEPT_COMMIT_DURATIONS) commitDurations.push(performance.now() - startedAt);
  commitObservers.get(db)?.();
}

function transactionOwner(db: DatabaseSync): TransactionOwner {
  const known = transactionOwners.get(db);
  if (known) return known;
  const owner = { running: false };
  transactionOwners.set(db, owner);
  return owner;
}

export function rollbackAbandonedTransaction(db: DatabaseSync): void {
  if (!db.isTransaction || transactionOwner(db).running) return;
  db.exec("ROLLBACK");
  logger.warn("Rolled back a database transaction that an earlier failure left open");
}

export function withTransaction<T>(db: DatabaseSync, work: () => T): T {
  rollbackAbandonedTransaction(db);
  return db.isTransaction ? withSavepoint(db, work) : withOwnTransaction(db, work);
}

function withSavepoint<T>(db: DatabaseSync, work: () => T): T {
  db.exec("SAVEPOINT openbot_savepoint");
  try {
    const result = work();
    db.exec("RELEASE openbot_savepoint");
    return result;
  } catch (error) {
    rollback(db, true);
    throw error;
  }
}

function withOwnTransaction<T>(db: DatabaseSync, work: () => T): T {
  const owner = transactionOwner(db);
  beginTransaction(db);
  owner.running = true;
  try {
    const result = work();
    commitTransaction(db);
    return result;
  } catch (error) {
    rollback(db, false);
    throw error;
  } finally {
    owner.running = false;
  }
}

export async function withTransactionAsync<T>(db: DatabaseSync, work: () => Promise<T>): Promise<T> {
  rollbackAbandonedTransaction(db);
  if (db.isTransaction) {
    throw new Error("withTransactionAsync cannot start within a transaction.");
  }
  const owner = transactionOwner(db);
  beginTransaction(db);
  owner.running = true;
  try {
    const result = await work();
    commitTransaction(db);
    return result;
  } catch (error) {
    rollback(db, false);
    throw error;
  } finally {
    owner.running = false;
  }
}

function rollback(db: DatabaseSync, nested: boolean): void {
  if (!db.isTransaction) return;
  db.exec(nested ? "ROLLBACK TO openbot_savepoint; RELEASE openbot_savepoint" : "ROLLBACK");
}
