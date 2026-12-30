import type { DatabaseSync } from "node:sqlite";
import { isDynamicRecord, isNumber } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { withTransaction } from "./database/sqlite-transaction";
import type { OpenBotMigration } from "./migrations/migration";
import { MIGRATIONS } from "./migrations/registry";

const BASELINE_SCHEMA_VERSION = 8;
const LARGE_SCAN_MIGRATION_VERSIONS = new Set<number>([40, 41, 43, 67, 70, 73, 74, 81, 83, 89, 92]);

export interface OpenBotSchemaInspection {
  readonly hasSchema: boolean;
  readonly appliedVersions: readonly number[];
  readonly needsMigration: boolean;
  readonly needsReadAhead: boolean;
}

interface OpenBotMigrationOptions {
  appliedAt?: string;
  closedCleanly?: boolean;
  throughVersion?: number;
  inspection?: OpenBotSchemaInspection;
}

const logger = createOpenBotLogger("openbot-database-schema");

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? BASELINE_SCHEMA_VERSION;

function migrationNeedsReadAhead(migration: OpenBotMigration): boolean {
  return (
    Boolean(migration.disableForeignKeys) ||
    Boolean(migration.vacuumAfterCommit) ||
    LARGE_SCAN_MIGRATION_VERSIONS.has(migration.version)
  );
}

export function inspectOpenBotSchema(db: DatabaseSync): OpenBotSchemaInspection {
  const appliedVersions = readAppliedVersionsOrNull(db);
  if (appliedVersions !== null) {
    const currentVersion = latestAppliedVersion(appliedVersions);
    const pending = MIGRATIONS.filter((migration) => migration.version > currentVersion);
    return {
      hasSchema: true,
      appliedVersions,
      needsMigration: pending.length > 0,
      needsReadAhead: pending.some(migrationNeedsReadAhead),
    };
  }
  const hasSchema = hasExistingSchema(db);
  return {
    hasSchema,
    appliedVersions: [],
    needsMigration: true,
    needsReadAhead: hasSchema,
  };
}

export function migrateOpenBotDatabase(db: DatabaseSync, options: OpenBotMigrationOptions = {}): void {
  if (applyOpenBotMigrations(db, options)) assertQuickCheck(db);
}

export function applyOpenBotMigrations(db: DatabaseSync, options: OpenBotMigrationOptions = {}): boolean {
  validateMigrationRegistry();
  const appliedAt = options.appliedAt ?? new Date().toISOString();
  const inspection = options.inspection ?? inspectOpenBotSchema(db);
  const isNewDatabase = !inspection.hasSchema;
  validateAppliedVersions(inspection.appliedVersions);
  const currentVersion = latestAppliedVersion(inspection.appliedVersions);
  const throughVersion = options.throughVersion ?? LATEST_SCHEMA_VERSION;
  const pending = MIGRATIONS.filter(
    (migration) => migration.version > currentVersion && migration.version <= throughVersion,
  );
  let violations: Map<string, number> | undefined;

  for (const migration of pending) {
    try {
      if (migration.disableForeignKeys) {
        violations ??= readOldForeignKeyViolations(db);
        violations = runMigrationWithoutForeignKeys(db, migration, appliedAt, violations);
      } else {
        runMigrationWithForeignKeys(db, migration, appliedAt);
        violations = undefined;
      }
    } catch (error) {
      logger.error(`OpenBot database migration to version ${migration.version} failed.`, toLogValue(error));
      throw new Error(`OpenBot database migration to version ${migration.version} failed.`, {
        cause: error,
      });
    }

    if (migration.vacuumAfterCommit && !isNewDatabase) {
      try {
        db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
        db.exec("VACUUM");
        db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        logger.warn(
          `OpenBot database migration to version ${migration.version} succeeded, but VACUUM failed.`,
          toLogValue(error),
        );
      }
    }
  }

  return pending.length > 0 || !options.closedCleanly;
}

function validateMigrationRegistry(): void {
  let expectedVersion = BASELINE_SCHEMA_VERSION;
  for (const migration of MIGRATIONS) {
    if (!Number.isInteger(migration.version) || migration.version !== expectedVersion) {
      throw new Error(
        `OpenBot database migrations must be contiguous from version ${BASELINE_SCHEMA_VERSION}; expected ${expectedVersion}.`,
      );
    }
    expectedVersion += 1;
  }
}

function hasExistingSchema(db: DatabaseSync): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1").get(),
  );
}

function readAppliedVersionsOrNull(db: DatabaseSync): number[] | null {
  const hasMigrationTable = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get();
  if (!hasMigrationTable) return null;
  return db
    .prepare("SELECT version FROM schema_migrations ORDER BY version")
    .all()
    .map((row) => {
      if (!isDynamicRecord(row) || !isNumber(row.version) || !Number.isInteger(row.version)) {
        throw new Error("OpenBot database contains an invalid schema migration version.");
      }
      return row.version;
    });
}

export class NewerDatabaseError extends Error {
  constructor(databaseVersion: number, supportedVersion: number) {
    super(`OpenBot database version ${databaseVersion} is newer than this application supports (${supportedVersion}).`);
  }
}

export class DamagedDatabaseError extends Error {}

function validateAppliedVersions(versions: readonly number[]): void {
  const newestVersion = versions.at(-1) ?? 0;
  if (newestVersion > LATEST_SCHEMA_VERSION) {
    throw new NewerDatabaseError(newestVersion, LATEST_SCHEMA_VERSION);
  }

  const baselineAndLater = versions.filter((version) => version >= BASELINE_SCHEMA_VERSION);
  if (baselineAndLater.length === 0) return;
  const applied = new Set(baselineAndLater);
  for (let version = BASELINE_SCHEMA_VERSION; version <= newestVersion; version += 1) {
    if (!applied.has(version)) {
      throw new Error(`OpenBot database migration history is missing version ${version}.`);
    }
  }
}

function latestAppliedVersion(versions: readonly number[]): number {
  const baselineAndLater = versions.filter((version) => version >= BASELINE_SCHEMA_VERSION);
  return baselineAndLater.at(-1) ?? BASELINE_SCHEMA_VERSION - 1;
}

function runMigrationWithForeignKeys(db: DatabaseSync, migration: OpenBotMigration, appliedAt: string): void {
  withTransaction(db, () => {
    migration.up(db, appliedAt);
    db.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(migration.version, appliedAt);
  });
}

function runMigrationWithoutForeignKeys(
  db: DatabaseSync,
  migration: OpenBotMigration,
  appliedAt: string,
  violationsBefore: ReadonlyMap<string, number>,
): Map<string, number> {
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    return withTransaction(db, () => {
      migration.up(db, appliedAt);
      db.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(migration.version, appliedAt);
      return assertForeignKeys(db, violationsBefore);
    });
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}

function assertForeignKeys(db: DatabaseSync, before: ReadonlyMap<string, number>): Map<string, number> {
  const violations = readForeignKeyViolations(db);
  const added = [...violations]
    .map(([reference, count]) => [reference, count - (before.get(reference) ?? 0)] as const)
    .filter(([, count]) => count > 0);
  if (added.length > 0) {
    const total = added.reduce((sum, [, count]) => sum + count, 0);
    const references = added.map(([reference]) => reference).join(", ");
    throw new Error(`OpenBot database migration produced ${total} foreign-key violation(s) in ${references}.`);
  }
  return violations;
}

function readForeignKeyViolations(db: DatabaseSync): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of db.prepare("PRAGMA foreign_key_check").all()) {
    const reference = isDynamicRecord(row) ? `${String(row.table)} -> ${String(row.parent)}` : "unknown";
    counts.set(reference, (counts.get(reference) ?? 0) + 1);
  }
  return counts;
}

function readOldForeignKeyViolations(db: DatabaseSync): Map<string, number> {
  const violations = readForeignKeyViolations(db);
  if (violations.size > 0) {
    logger.warn("The OpenBot database has foreign-key violations from before this upgrade. They stay as they are.", {
      violations: Object.fromEntries(violations),
    });
  }
  return violations;
}

export function assertQuickCheck(db: DatabaseSync): void {
  assertQuickCheckResult(
    db
      .prepare("PRAGMA quick_check(20)")
      .all()
      .map((row) => (isDynamicRecord(row) ? row.quick_check : row)),
  );
}

export function assertQuickCheckResult(problems: readonly unknown[]): void {
  if (problems.length === 1 && problems[0] === "ok") return;
  logger.error("The OpenBot database failed its integrity check.", { problems });
  throw new DamagedDatabaseError(sourceText("error.backend.databaseIntegrity"));
}
