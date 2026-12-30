import { stat } from "node:fs/promises";

export async function fileStatVersion(path: string): Promise<string | null> {
  try {
    const info = await stat(path, { bigint: true });
    return `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
  } catch {
    return null;
  }
}

export async function databaseStatVersion(databasePath: string): Promise<string | null> {
  const [dbTag, walTag] = await Promise.all([fileStatVersion(databasePath), fileStatVersion(`${databasePath}-wal`)]);
  if (dbTag === null) return null;
  return `${dbTag}|${walTag ?? "missing"}`;
}
