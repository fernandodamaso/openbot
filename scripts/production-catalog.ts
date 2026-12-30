import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const authApiRoot = join(projectRoot, "apps", "auth-api");
const executableSuffix = process.platform === "win32" ? ".exe" : "";
export const wrangler = join(projectRoot, "node_modules", ".bin", `wrangler${executableSuffix}`);

export const productionCatalogOwner = {
  id: "openbot-production-catalog",
  identityKey: "openbot-production-catalog",
  email: "catalog@openbot.run",
  name: "OpenBot",
  avatarUrl: "https://openbot.run/icon-192x192.png",
} as const;

export function sql(value: string | number | null): string {
  if (value === null) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

export function runWrangler(args: string[]): Promise<void> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(wrangler, args, { cwd: authApiRoot, stdio: "inherit" });
    child.once("error", rejectRun);
    child.once("exit", (code, signal) => {
      if (code === 0) resolveRun();
      else
        rejectRun(
          new Error(`wrangler failed${signal ? ` with signal ${signal}` : ` with exit code ${code ?? "unknown"}`}.`),
        );
    });
  });
}

export function catalogOwnerSql(now: number): string {
  const { id, identityKey, email, name, avatarUrl } = productionCatalogOwner;
  return `INSERT INTO users(id, identity_key, email, name, avatar_url, created_at, updated_at) VALUES (${sql(id)}, ${sql(identityKey)}, ${sql(email)}, ${sql(name)}, ${sql(avatarUrl)}, ${now}, ${now}) ON CONFLICT(id) DO UPDATE SET identity_key = excluded.identity_key, email = excluded.email, name = excluded.name, avatar_url = excluded.avatar_url, updated_at = excluded.updated_at;`;
}

export function catalogOwnerProfileSql(): string {
  const { id, name, avatarUrl } = productionCatalogOwner;
  return `INSERT INTO apps_user_profiles(user_id, name, avatar_url) VALUES (${sql(id)}, ${sql(name)}, ${sql(avatarUrl)}) ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, avatar_url = excluded.avatar_url;`;
}
