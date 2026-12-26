import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { z } from "zod";
import { developmentChildEnvironment } from "./development-environment";

const ROOT = resolve(import.meta.dirname, "..");
const d1ResultSchema = z.array(z.object({ results: z.array(z.unknown()) }));

export function d1<T>(sql: string, schema: z.ZodType<T>): T[] {
  const result = spawnSync(
    resolve(ROOT, "node_modules/.bin/wrangler"),
    ["d1", "execute", "openbot-auth", "--local", "--json", "--command", sql],
    { cwd: resolve(ROOT, "apps/auth-api"), encoding: "utf8", env: developmentChildEnvironment(process.env, "app") },
  );
  if (result.status !== 0) {
    const detail = result.stderr?.slice(0, 400) || result.error?.message || `exit ${String(result.status)}`;
    throw new Error(`D1 failed: ${detail}`);
  }
  return d1ResultSchema
    .parse(JSON.parse(result.stdout))
    .flatMap((entry) => entry.results)
    .map((row) => schema.parse(row));
}
