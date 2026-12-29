import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenCodeHost } from "../src/backend/opencode-host";
import { removeOldOpenCodeToolLists } from "../src/backend/opencode-tool-list-cleanup";
import { runTurn, waitForProvider, writeProviderReport } from "./provider-fakes/host";
import { openCodeLab } from "./provider-fakes/opencode-lab";

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-tool-list-cleanup");
const OLD_LISTS = Number(process.env.OLD_LISTS ?? 3_000);
const STARTS = 5;
const LONG_LOCK_MS = 6_500;
const DAY_MS = 24 * 60 * 60_000;
const OLD = Date.now() - 2 * DAY_MS;
const KV = "CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT, time_created INTEGER, time_updated INTEGER)";

interface Report {
  passed: boolean;
  oldLists: number;
  openCodeVersion?: string;
  cleanupMs?: number;
  stepsDuringCleanup?: number;
  lockErrors?: number;
  error?: string;
}

const report: Report = { passed: false, oldLists: OLD_LISTS };

function edit<T>(path: string, change: (database: DatabaseSync) => T): T {
  const database = new DatabaseSync(path);
  try {
    database.exec("PRAGMA busy_timeout = 20000");
    return change(database);
  } finally {
    database.close();
  }
}

function addLists(database: DatabaseSync, name: string, total: number, updated: number, bytes = 200_000) {
  const value = JSON.stringify({ skills: [], tools: [{ description: "d".repeat(bytes) }], updated });
  const insert = database.prepare("INSERT INTO kv (key, value, time_created, time_updated) VALUES (?, ?, ?, ?)");
  database.exec("BEGIN");
  for (let index = 0; index < total; index += 1) insert.run(`${name}${index}`, value, updated, updated);
  database.exec("COMMIT");
}

const countOf = (path: string, where: string) =>
  edit(path, (database) => Number(database.prepare(`SELECT count(*) AS total FROM kv WHERE ${where}`).get()?.total));

async function checkSafeguards(folder: string) {
  const clean = (path: string) => runCauseEffect(removeOldOpenCodeToolLists(path));
  const missing = join(folder, "missing.db");
  assert.equal(await clean(missing), null);
  assert.equal(existsSync(missing), false, "The cleanup must not make a database.");

  const other = join(folder, "other.db");
  edit(other, (database) => database.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, data TEXT)"));
  assert.equal((await clean(other))?.stopped, "unknown-format");

  const few = join(folder, "few.db");
  edit(few, (database) => {
    database.exec(KV);
    addLists(database, "mcp/tools/", 20, OLD, 100);
  });
  assert.deepEqual(await clean(few), { found: 20, deleted: 0, stopped: "few-lists" });

  const busy = join(folder, "busy.db");
  edit(busy, (database) => {
    database.exec(`PRAGMA journal_mode = WAL; ${KV}`);
    addLists(database, "mcp/tools/", 400, OLD, 100);
  });
  const writer = new DatabaseSync(busy);
  writer.exec("BEGIN IMMEDIATE");
  const refused = await runCauseEffect(removeOldOpenCodeToolLists(busy, 2_000));
  writer.exec("ROLLBACK");
  writer.close();
  assert.deepEqual(refused, { found: 400, deleted: 0, stopped: "busy" });
  assert.equal(countOf(busy, "1"), 400);
  const longLock = new DatabaseSync(busy);
  longLock.exec("BEGIN IMMEDIATE");
  const patient = clean(busy);
  await delay(LONG_LOCK_MS);
  longLock.exec("ROLLBACK");
  longLock.close();
  assert.deepEqual(await patient, { found: 400, deleted: 400, stopped: null }, "The cleanup must outlast a long lock.");
}

let working = true;
let steps = 0;
const lab = await openCodeLab("opencode-tool-list-cleanup", async ({ prompt }) => {
  if (!prompt.includes("Work") || !working) return { text: "Done." };
  steps += 1;
  await delay(250);
  return { code: `return ${steps} * 7` };
});
const folder = await mkdtemp(join(tmpdir(), "openbot-tool-list-safeguards-"));
const host = new OpenCodeHost();
try {
  report.openCodeVersion = lab.version;
  await checkSafeguards(folder);

  const first = lab.open(new OpenCodeHost());
  const thread = await lab.chat(first, "worker");
  const path = await lab.database();
  edit(path, (database) => {
    addLists(database, "mcp/tools/old-", OLD_LISTS, OLD);
    addLists(database, "mcp/tools/new-", 5, Date.now());
    addLists(database, "other/", 5, OLD);
  });
  const sessions = () =>
    edit(path, (database) => Number(database.prepare("SELECT count(*) AS total FROM session_v2").get()?.total));
  const sessionsBefore = sessions();
  const turn = runTurn(first, thread, { text: "Work.", timeoutMs: 110_000 });
  await waitForProvider("the running reply", () => steps > 2);
  const started = Date.now();
  await lab.chat(lab.open(host), "starter");
  await waitForProvider("the end of the cleanup", () => countOf(path, "key LIKE 'mcp/tools/old-%'") === 0, 90_000, 500);
  report.cleanupMs = Date.now() - started;
  report.stepsDuringCleanup = steps;
  await Promise.all(Array.from({ length: STARTS }, (_, index) => lab.chat(lab.open(host), `start-${index}`)));
  working = false;
  assert.equal((await turn).error, null, "The running reply must finish.");
  assert.equal(countOf(path, "key LIKE 'mcp/tools/new-%'"), 5, "Lists that are in use must stay.");
  assert.equal(countOf(path, "key LIKE 'other/%'"), 5, "Other saved values must stay.");
  assert.ok(sessions() >= sessionsBefore, "Sessions must stay.");
  edit(path, (database) =>
    assert.equal(database.prepare("PRAGMA quick_check").get()?.quick_check, "ok", "The database must stay correct."),
  );
  const data = join(lab.root, "data");
  const logs = (await readdir(data, { recursive: true })).filter((entry) => entry.endsWith(".log"));
  const text = (await Promise.all(logs.map((entry) => readFile(join(data, entry), "utf8")))).join("\n");
  report.lockErrors = text.match(/database is locked/g)?.length ?? 0;
  assert.equal(report.lockErrors, 0, "OpenCode must not lose a write.");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  working = false;
  await lab.close();
  await runCauseEffect(host.close());
  await rm(folder, { recursive: true, force: true });
  await writeProviderReport(OUT, report);
  process.stdout.write(`${report.passed ? "passed" : "failed"}: ${join(OUT, "report.json")}\n`);
}
