import { lstat } from "node:fs/promises";
import { isMissingFileError } from "../src/backend/file-errors";

export async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (isMissingFileError(error)) return false;
    throw error;
  }
}
