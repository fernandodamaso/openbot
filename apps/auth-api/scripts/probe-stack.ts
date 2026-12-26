import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { type Unstable_DevWorker, unstable_dev } from "wrangler";
import { applyLocalD1Migrations } from "../../../scripts/local-worker-storage.ts";

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, "../../..");
const APP = join(ROOT, "apps", "auth-api");
const WRANGLER = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
const DATABASES = {
  "openbot-auth": { binding: "DB", migrations: "migrations" },
  "openbot-hosts": { binding: "HOST_DB", migrations: "migrations-hosts" },
  "openbot-billing": { binding: "BILLING_DB", migrations: "migrations-billing" },
  "openbot-apps": { binding: "APPS_DB", migrations: "migrations-apps" },
} as const;
type DatabaseName = keyof typeof DATABASES;

interface ProbeWorkerOptions {
  readonly work: string;
  readonly name: string;
  readonly main: string;
  readonly seeds: Partial<Record<DatabaseName, string>>;
  readonly config?: object;
  readonly testScheduled?: boolean;
}

export async function prepareProbeWorker({
  work,
  name,
  main,
  seeds,
  config = {},
  testScheduled = false,
}: ProbeWorkerOptions): Promise<() => Promise<Unstable_DevWorker>> {
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const state = join(work, "state");
  const configFile = join(work, "wrangler.jsonc");
  const databases = (["openbot-auth", "openbot-hosts", "openbot-billing", "openbot-apps"] as const).filter(
    (database) => seeds[database] !== undefined,
  );
  await writeFile(
    configFile,
    JSON.stringify({
      name,
      main,
      compatibility_date: "2026-08-18",
      compatibility_flags: ["nodejs_compat"],
      define: { "import.meta.env.PROD": "false", "import.meta.env.DEV": "true", "import.meta.env.SSR": "true" },
      d1_databases: databases.map((database) => ({
        binding: DATABASES[database].binding,
        database_name: database,
        database_id: `${name}-${database}`,
        migrations_dir: join(APP, DATABASES[database].migrations),
      })),
      ...config,
    }),
  );
  const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
  for (const database of databases) {
    await applyLocalD1Migrations({ config: configFile, persistTo: state, database });
    const sql = seeds[database];
    if (!sql) continue;
    const seed = join(work, `${database}.sql`);
    await writeFile(seed, sql);
    await run(
      WRANGLER,
      ["d1", "execute", database, "--local", "--persist-to", state, "-c", configFile, "--file", seed],
      { cwd: work, env, maxBuffer: 64 * 1024 * 1024 },
    );
  }
  return () =>
    unstable_dev(main, {
      config: configFile,
      persistTo: state,
      local: true,
      logLevel: "error",
      experimental: { disableExperimentalWarning: true, testScheduled },
    });
}

export async function startProbeWorker(options: ProbeWorkerOptions): Promise<Unstable_DevWorker> {
  const start = await prepareProbeWorker(options);
  return start();
}

export function probeCaller<Body, Result>(worker: Unstable_DevWorker, path: "/" | "/__probe" = "/") {
  return async (body: Body): Promise<Result> => {
    const response = await worker.fetch(`http://probe.test${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    const answered = path === "/" ? response.headers.get("content-type")?.includes("application/json") : response.ok;
    if (!answered) throw new Error(`Probe failed with ${response.status}: ${text.slice(0, 2_000)}`);
    return JSON.parse(text);
  };
}
