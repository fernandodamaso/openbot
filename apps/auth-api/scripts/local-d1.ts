import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getPlatformProxy } from "wrangler";
import { applyLocalD1Migrations } from "../../../scripts/local-worker-storage.ts";

export async function localD1(name: string) {
  const work = await mkdtemp(join(tmpdir(), `${name}-`));
  const state = join(work, "state");
  const config = join(work, "wrangler.jsonc");
  await writeFile(
    config,
    JSON.stringify({
      name,
      compatibility_date: "2026-08-18",
      compatibility_flags: ["nodejs_compat"],
      d1_databases: [
        {
          binding: "DB",
          database_name: "openbot-auth",
          database_id: name,
          migrations_dir: resolve(import.meta.dirname, "../migrations"),
        },
      ],
    }),
  );
  await applyLocalD1Migrations({ config, persistTo: state, database: "openbot-auth" });
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: config,
    persist: { path: join(state, "v3") },
    envFiles: [],
  });
  return {
    work,
    database: proxy.env.DB,
    dispose: async () => {
      await proxy.dispose();
      await rm(work, { recursive: true, force: true });
    },
  };
}
