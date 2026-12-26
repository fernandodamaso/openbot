import { readFileSync } from "node:fs";

export function completeLines(text: string): string[] {
  return text.split("\n").slice(0, -1);
}

export function readJsonLines<T>(path: string): T[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
  return completeLines(text)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
