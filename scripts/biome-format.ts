import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

export function biomeFormatted(text: string, path: string): string {
  return execFileSync(join(ROOT, "node_modules", ".bin", "biome"), ["format", `--stdin-file-path=${path}`], {
    cwd: ROOT,
    encoding: "utf8",
    input: text,
    maxBuffer: Number.POSITIVE_INFINITY,
  });
}
