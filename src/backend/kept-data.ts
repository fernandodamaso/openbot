import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { parseStoredJson } from "./atomic-json-file";
import { isMissingFileError } from "./file-errors";

const logger = createOpenBotLogger("kept-data");

export const KEPT_DATA_FOLDER = "kept-data";
const DATABASE = "openbot.db";
const WAL = `${DATABASE}-wal`;
const DAMAGED_MARKER = "database-damaged";
const REFRESH_MS = 60_000;

interface FileIdentity {
  id: string;
  size: bigint;
  modified: bigint;
}

export class KeptData {
  readonly #dataPath: string;
  readonly #folder: string;
  readonly #files: readonly string[];
  readonly #notRestored = new Set<string>();
  readonly #reported = new Set<string>();
  readonly #verifiedJson = new Map<string, string>();
  #initialKeep: ReturnType<typeof setImmediate> | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;

  constructor(dataPath: string, files: readonly string[]) {
    this.#dataPath = dataPath;
    this.#folder = join(dataPath, KEPT_DATA_FOLDER);
    this.#files = files;
  }

  restore(): string[] {
    const restored = this.#restoreDatabase() ? [DATABASE] : [];
    for (const name of this.#files) if (this.#restoreFile(name)) restored.push(name);
    if (restored.length > 0) logger.warn(`Restored missing or damaged data files: ${restored.join(", ")}.`);
    return restored;
  }

  start(): void {
    rmSync(this.#kept(DAMAGED_MARKER), { force: true });
    if (!this.#initialKeep) {
      this.#initialKeep = setImmediate(() => {
        this.#initialKeep = null;
        this.keep();
      });
      this.#initialKeep.unref?.();
    }
    this.#timer ??= setInterval(() => this.keep(), REFRESH_MS);
    this.#timer.unref();
  }

  stop(): void {
    if (this.#initialKeep) clearImmediate(this.#initialKeep);
    this.#initialKeep = null;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.keep(true);
  }

  keep(databaseClosed = false): void {
    if (!this.#attempt(DATABASE, () => this.#keepDatabase(databaseClosed))) return;
    for (const name of this.#files) this.#attempt(name, () => this.#keepFile(name));
  }

  #attempt(name: string, work: () => boolean): boolean {
    try {
      return work();
    } catch (error) {
      if (!this.#reported.has(name))
        logger.warn(`Could not keep a second name for ${name}. Later failures are not logged.`, toLogValue(error));
      this.#reported.add(name);
      return false;
    }
  }

  #source(name: string): string {
    return join(this.#dataPath, name);
  }

  #kept(name: string): string {
    return join(this.#folder, name);
  }

  #restoreFile(name: string): boolean {
    try {
      const source = identity(this.#source(name));
      const kept = identity(this.#kept(name));
      if (!kept || source?.id === kept.id || (source && this.#hasValidJson(name, source))) return false;
      if (this.#storeSetAside(name, kept)) {
        rmSync(this.#kept(name));
        return false;
      }
      if (!holdsJson(this.#kept(name))) {
        this.#setAsideFile(name);
        return false;
      }
      if (source) this.#setAside(this.#source(name), `unused-${this.#stamp()}-${name}`);
      linkSync(this.#kept(name), this.#source(name));
      this.#verifiedJson.set(name, fileStamp(kept));
      return true;
    } catch (error) {
      this.#notRestored.add(name);
      logger.warn(`Could not restore ${name}.`, toLogValue(error));
      return false;
    }
  }

  #storeSetAside(name: string, kept: FileIdentity): boolean {
    return readdirSync(this.#dataPath).some(
      (entry) => entry.startsWith(`${name}.corrupt-`) && identity(this.#source(entry))?.id === kept.id,
    );
  }

  #restoreDatabase(): boolean {
    const database = this.#source(DATABASE);
    const wal = this.#source(WAL);
    const kept = identity(this.#kept(DATABASE));
    const current = identity(database);
    if (!kept) return false;
    if (current && (current.id === kept.id || holdsWorkspace(database))) {
      if (current.id === kept.id) this.#restoreWal(current);
      return false;
    }
    if (!current && identity(this.#kept(DAMAGED_MARKER))) {
      this.#setAsideDatabase();
      logger.warn("The database was damaged and is gone now, so its second name is not used.");
      return false;
    }
    const keptWal = identity(this.#kept(WAL));
    const currentWal = identity(wal);
    const stamp = this.#stamp();
    if (current?.size === 0n) rmSync(database);
    else if (current) this.#setAside(database, `unused-${stamp}.db`);
    if (currentWal && currentWal.id !== keptWal?.id && (current || keptWal))
      this.#setAside(wal, `unused-${stamp}.db-wal`);
    rmSync(this.#source(`${DATABASE}-shm`), { force: true });
    if (keptWal && currentWal?.id !== keptWal.id) linkSync(this.#kept(WAL), wal);
    linkSync(this.#kept(DATABASE), database);
    return true;
  }

  #restoreWal(database: FileIdentity): void {
    const wal = identity(this.#source(WAL));
    const kept = identity(this.#kept(WAL));
    if (!kept || wal?.id === kept.id) return;
    if ((wal && wal.size > 0n) || kept.modified < database.modified) {
      const earlier = `earlier-${this.#stamp()}.db-wal`;
      this.#setAside(this.#kept(WAL), earlier);
      logger.warn(`The kept ${WAL} does not belong to the current database. It is ${earlier} in ${KEPT_DATA_FOLDER}.`);
      return;
    }
    if (wal) rmSync(this.#source(WAL));
    rmSync(this.#source(`${DATABASE}-shm`), { force: true });
    linkSync(this.#kept(WAL), this.#source(WAL));
    logger.warn(`Restored the missing ${WAL}.`);
  }

  #keepDatabase(databaseClosed: boolean): boolean {
    const current = identity(this.#source(DATABASE));
    if (!current) return false;
    const kept = identity(this.#kept(DATABASE));
    if (kept && kept.id !== current.id) {
      if (!holdsWorkspace(this.#source(DATABASE))) return false;
      this.#retire(kept, current);
    }
    if (kept?.id !== current.id) this.#link(DATABASE);
    if (databaseClosed) rmSync(this.#kept(WAL), { force: true });
    const currentWal = identity(this.#source(WAL));
    const keptWal = identity(this.#kept(WAL));
    if (
      currentWal &&
      (!keptWal ||
        (keptWal.id !== currentWal.id &&
          (currentWal.size > 0n || keptWal.size === 0n || keptWal.modified < current.modified)))
    ) {
      this.#linkWalAtomically();
    }
    return true;
  }

  #retire(kept: FileIdentity, current: FileIdentity): void {
    const keptWal = identity(this.#kept(WAL));
    if (!keptWal && kept.size === current.size && kept.modified === current.modified) {
      rmSync(this.#kept(DATABASE), { force: true });
      return;
    }
    const earlier = this.#setAsideDatabase();
    logger.warn(`Another file replaced the database. The earlier one is ${earlier} in ${KEPT_DATA_FOLDER}.`);
  }

  #setAsideDatabase(): string {
    const name = `earlier-${this.#stamp()}.db`;
    if (identity(this.#kept(WAL))) this.#setAside(this.#kept(WAL), `${name}-wal`);
    this.#setAside(this.#kept(DATABASE), name);
    return name;
  }

  #keepFile(name: string): boolean {
    const current = identity(this.#source(name));
    if (!current || identity(this.#kept(name))?.id === current.id || !this.#hasValidJson(name, current)) return false;
    if (this.#notRestored.has(name)) this.#setAsideFile(name);
    else rmSync(this.#kept(name), { force: true });
    this.#notRestored.delete(name);
    this.#link(name);
    return true;
  }

  #hasValidJson(name: string, file: FileIdentity): boolean {
    const stamp = fileStamp(file);
    if (this.#verifiedJson.get(name) === stamp) return true;
    if (!holdsJson(this.#source(name))) return false;
    this.#verifiedJson.set(name, stamp);
    return true;
  }

  #link(name: string): void {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    linkSync(this.#source(name), this.#kept(name));
  }

  #linkWalAtomically(): void {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    const temp = this.#kept(`.relink-${process.pid}-${randomBytes(4).toString("hex")}-${WAL}`);
    try {
      linkSync(this.#source(WAL), temp);
    } catch (error) {
      if (isMissingFileError(error)) return;
      throw error;
    }
    try {
      renameSync(temp, this.#kept(WAL));
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  }

  #setAside(path: string, name: string): void {
    renameSync(path, join(this.#folder, name));
  }

  #setAsideFile(name: string): void {
    this.#setAside(this.#kept(name), `earlier-${this.#stamp()}-${name}`);
  }

  #stamp(): string {
    return new Date().toISOString().replaceAll(":", "-");
  }
}

export function noteDamagedDatabase(dataPath: string): void {
  const folder = join(dataPath, KEPT_DATA_FOLDER);
  if (!identity(folder)) return;
  try {
    writeFileSync(join(folder, DAMAGED_MARKER), "", { mode: 0o600 });
  } catch (error) {
    logger.warn("Could not note the damaged database.", toLogValue(error));
  }
}

export function agentFoldersWithoutData(agentsRoot: string): number {
  try {
    return readdirSync(agentsRoot, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && !entry.name.startsWith("."),
    ).length;
  } catch (error) {
    if (!isMissingFileError(error)) logger.warn("Could not read the agent folders.", toLogValue(error));
    return 0;
  }
}

function fileStamp(file: FileIdentity): string {
  return `${file.id}:${file.size}:${file.modified}`;
}

function identity(path: string): FileIdentity | null {
  try {
    const file = statSync(path, { bigint: true });
    return { id: `${file.dev}:${file.ino}`, size: file.size, modified: file.mtimeNs };
  } catch (error) {
    if (isMissingFileError(error)) return null;
    throw error;
  }
}

function holdsJson(path: string): boolean {
  const text = readFileSync(path, "utf8");
  try {
    parseStoredJson(path, text, (value) => value);
    return true;
  } catch {
    return false;
  }
}

function holdsWorkspace(path: string): boolean {
  if (identity(path)?.size === 0n) return false;
  const url = pathToFileURL(path);
  url.searchParams.set("immutable", "1");
  try {
    const database = new DatabaseSync(url, { readOnly: true });
    try {
      return (
        database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'schema_migrations'").get() !==
        undefined
      );
    } finally {
      database.close();
    }
  } catch (error) {
    logger.warn("Could not read the current database before a restore.", toLogValue(error));
    return true;
  }
}
