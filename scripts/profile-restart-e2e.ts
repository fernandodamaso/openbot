import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AgentRoutineStore } from "../src/backend/agent-routine-store";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { agentFoldersWithoutData, KEPT_DATA_FOLDER, KeptData, noteDamagedDatabase } from "../src/backend/kept-data";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import { readSetupState, startupDatabaseState, writeSetupState } from "../src/main/setup-store";

if (process.argv[2] === "crash" && process.argv[3]) await crashWithoutWal(process.argv[3]);
const output = resolve(import.meta.dirname, "../.openbot-build/profile-restart-e2e");
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, "run-"));
const profile = join(root, "profile");
const setup = join(profile, "openbot-setup-v2.json");
const preferences = { preferredProvider: "opencode", preferredModel: null } as const;

async function boot<T>(
  path: string,
  expected: "present" | "empty" | "missing",
  run: (store: AgentStore, mailbox: MailboxStore, routines: AgentRoutineStore) => Promise<T>,
) {
  const database = new OpenBotDatabase(path);
  const store = new AgentStore(path, join(root, "home"), database);
  const mailbox = new MailboxStore(path, store.sharedRoot, database);
  try {
    const state = await runCauseEffect(startupDatabaseState(database.path));
    assert.equal(state, expected);
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    return await run(store, mailbox, new AgentRoutineStore(database));
  } finally {
    database.close();
  }
}

const checks: string[] = [];
const DATABASE_FILES = ["openbot.db", "openbot.db-wal", "openbot.db-shm"];
const SERVER_FILE = "openbot-team-server-v2.json";
const LAYOUT_FILE = "openbot-sidebar-layout-v1.json";
const SERVER_TEXT = JSON.stringify({ serverId: "server-1" });

async function removeDatabase(path: string) {
  for (const name of DATABASE_FILES) await rm(join(path, name), { force: true });
}

async function crashWithoutWal(path: string) {
  const kept = new KeptData(path, []);
  kept.restore();
  const database = new OpenBotDatabase(path);
  const store = new AgentStore(path, `${path}-home`, database);
  await runCauseEffect(store.initialize());
  kept.start();
  await runCauseEffect(store.createAgent({ name: "crash", description: "", avatarSeed: "crash", avatarHue: null }));
  await rm(join(path, "openbot.db-wal"));
  if (process.argv[4] === "empty-wal") {
    const worker = new DatabaseSync(join(path, "openbot.db"));
    try {
      worker.prepare("SELECT count(*) FROM sqlite_schema").get();
    } catch {}
    assert.equal((await stat(join(path, "openbot.db-wal"))).size, 0);
  }
  kept.keep();
  process.kill(process.pid, "SIGKILL");
  await new Promise(() => {});
}

async function keptRun(path: string, name: string, duringRun: () => Promise<void> = async () => {}) {
  const kept = new KeptData(path, [SERVER_FILE, LAYOUT_FILE]);
  const restored = kept.restore();
  const database = new OpenBotDatabase(path);
  const store = new AgentStore(path, `${path}-home`, database);
  await runCauseEffect(store.initialize());
  const agentsAtStart = store.agentCount();
  kept.start();
  await duringRun();
  await runCauseEffect(store.createAgent({ name, description: "", avatarSeed: name, avatarHue: null }));
  kept.keep();
  database.close();
  kept.stop();
  return { restored, agentsAtStart };
}

async function keepsLostFiles() {
  const path = join(root, "kept");
  const serverFile = join(path, SERVER_FILE);
  await mkdir(path);
  await writeFile(serverFile, SERVER_TEXT);
  assert.deepEqual(await keptRun(path, "one"), { restored: [], agentsAtStart: 0 });
  assert.deepEqual(await readdir(join(path, KEPT_DATA_FOLDER)), ["openbot.db", SERVER_FILE].sort());

  await removeDatabase(path);
  await rm(serverFile);
  assert.equal(agentFoldersWithoutData(join(`${path}-home`, "OpenBot", "Agents")), 1);
  assert.deepEqual(await keptRun(path, "two"), { restored: ["openbot.db", SERVER_FILE], agentsAtStart: 1 });
  assert.equal(await readFile(serverFile, "utf8"), SERVER_TEXT);
  checks.push("Restore the database and the server file that were removed between two starts");

  assert.deepEqual(await keptRun(path, "three", () => removeDatabase(path)), { restored: [], agentsAtStart: 2 });
  assert.deepEqual(await keptRun(path, "four"), { restored: ["openbot.db"], agentsAtStart: 3 });
  checks.push("Restore the changes that were saved after the database was removed during a run");

  const replaced = async () => {
    await removeDatabase(path);
    const other = new DatabaseSync(join(path, "openbot.db"));
    other.exec("PRAGMA journal_mode = WAL");
    other.close();
  };
  assert.deepEqual(await keptRun(path, "five", replaced), { restored: [], agentsAtStart: 4 });
  assert.deepEqual(await keptRun(path, "six"), { restored: ["openbot.db"], agentsAtStart: 5 });
  checks.push("Restore the database after an empty database took its name");

  const backup = join(root, "backup.db");
  await copyFile(join(path, "openbot.db"), backup);
  await keptRun(path, "seven");
  await removeDatabase(path);
  await copyFile(backup, join(path, "openbot.db"));
  assert.deepEqual(await keptRun(path, "eight"), { restored: [], agentsAtStart: 6 });
  const earlier = (await readdir(join(path, KEPT_DATA_FOLDER))).filter((name) => name.startsWith("earlier-"));
  assert.equal(earlier.length, 1);
  const earlierDatabase = new DatabaseSync(join(path, KEPT_DATA_FOLDER, earlier[0] ?? ""), { readOnly: true });
  assert.equal(earlierDatabase.prepare("SELECT count(*) AS count FROM projection_agents").get()?.count, 7);
  earlierDatabase.close();
  checks.push("Use a backup that the user put back, and keep the database that it replaced");

  const agentCount = (name: string) => {
    const opened = new DatabaseSync(join(path, KEPT_DATA_FOLDER, name));
    const count = opened.prepare("SELECT count(*) AS count FROM projection_agents").get()?.count;
    opened.close();
    return count;
  };
  await keptRun(path, "nine", () => removeDatabase(path));
  await copyFile(backup, join(path, "openbot.db"));
  assert.deepEqual(await keptRun(path, "ten"), { restored: [], agentsAtStart: 6 });
  const replacedNames = (await readdir(join(path, KEPT_DATA_FOLDER))).filter(
    (name) => name.startsWith("earlier-") && name.endsWith(".db") && !earlier.includes(name),
  );
  assert.deepEqual(replacedNames.map(agentCount), [8]);
  checks.push("Keep the changes that only the WAL has when a backup replaces a removed database");

  await rm(serverFile);
  await writeFile(join(path, KEPT_DATA_FOLDER, SERVER_FILE), "{");
  assert.deepEqual((await keptRun(path, "eleven")).restored, []);
  assert.equal((await readdir(path)).includes(SERVER_FILE), false);
  checks.push("Do not restore a damaged workspace file");

  await rm(join(path, KEPT_DATA_FOLDER, SERVER_FILE), { force: true });
  await mkdir(join(path, KEPT_DATA_FOLDER, SERVER_FILE));
  assert.deepEqual((await keptRun(path, "twelve")).restored, []);
  checks.push("Start when a workspace file cannot be restored");

  const keptServerFile = join(path, KEPT_DATA_FOLDER, SERVER_FILE);
  await rm(keptServerFile, { recursive: true, force: true });
  await writeFile(keptServerFile, `\uFEFF${SERVER_TEXT}`);
  assert.deepEqual((await keptRun(path, "thirteen")).restored, [SERVER_FILE]);
  checks.push("Restore a workspace file that starts with a byte order mark");

  await rm(serverFile);
  await chmod(keptServerFile, 0o000);
  assert.deepEqual((await keptRun(path, "fourteen", () => writeFile(serverFile, "{}"))).restored, []);
  const setAside = (await readdir(join(path, KEPT_DATA_FOLDER))).filter((name) => name.endsWith(`Z-${SERVER_FILE}`));
  const texts = await Promise.all(
    setAside.map(async (name) => {
      await chmod(join(path, KEPT_DATA_FOLDER, name), 0o600);
      return readFile(join(path, KEPT_DATA_FOLDER, name), "utf8");
    }),
  );
  assert.deepEqual(texts.sort(), ["{", `\uFEFF${SERVER_TEXT}`].sort());
  assert.equal(await readFile(keptServerFile, "utf8"), "{}");
  checks.push("Keep a workspace file that was damaged or could not be restored after a new one takes its name");

  const agentsBeforeCrash = (await keptRun(path, "fifteen")).agentsAtStart + 1;
  const crash = spawnSync(process.execPath, [...process.execArgv, import.meta.filename, "crash", path]);
  assert.equal(crash.signal, "SIGKILL", crash.stderr.toString());
  assert.equal((await readdir(path)).includes("openbot.db-wal"), false);
  assert.equal((await keptRun(path, "sixteen")).agentsAtStart, agentsBeforeCrash + 1);
  checks.push("Keep the last changes when only the WAL is removed before a crash");
  const emptyWal = spawnSync(process.execPath, [...process.execArgv, import.meta.filename, "crash", path, "empty-wal"]);
  assert.equal(emptyWal.signal, "SIGKILL", emptyWal.stderr.toString());
  assert.equal((await stat(join(path, "openbot.db-wal"))).size, 0);
  assert.equal((await keptRun(path, "after-empty-wal")).agentsAtStart, agentsBeforeCrash + 3);
  checks.push("Keep the last changes when a worker made an empty WAL before a crash");

  const layoutFile = join(path, LAYOUT_FILE);
  await rm(keptServerFile);
  await mkdir(keptServerFile);
  await writeFile(layoutFile, '{"folders":1}');
  await keptRun(path, "seventeen");
  assert.equal(await readFile(join(path, KEPT_DATA_FOLDER, LAYOUT_FILE), "utf8"), '{"folders":1}');
  checks.push("Keep the other workspace files when one of them cannot be kept");

  await rm(layoutFile);
  await writeFile(layoutFile, Buffer.alloc(16));
  assert.deepEqual((await keptRun(path, "eighteen")).restored, [LAYOUT_FILE]);
  assert.equal(await readFile(layoutFile, "utf8"), '{"folders":1}');
  checks.push("Put the last good workspace file back over a zero-filled one");

  await rename(layoutFile, `${layoutFile}.corrupt-1`);
  assert.deepEqual((await keptRun(path, "nineteen")).restored, []);
  assert.deepEqual((await keptRun(path, "twenty")).restored, []);
  checks.push("Do not bring back a workspace file that its store set aside");

  noteDamagedDatabase(path);
  await rename(join(path, "openbot.db"), join(root, "moved-damaged.db"));
  assert.deepEqual(await keptRun(path, "twenty-one"), { restored: [], agentsAtStart: 0 });
  assert.equal((await keptRun(path, "twenty-two")).agentsAtStart, 1);
  await removeDatabase(path);
  assert.deepEqual(await keptRun(path, "twenty-three"), { restored: ["openbot.db"], agentsAtStart: 2 });
  checks.push("Do not bring back a damaged database that the user moved away, and protect the new one");

  const last = new DatabaseSync(join(path, "openbot.db"));
  assert.equal(last.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  last.close();
  checks.push("The database passes its integrity check after each restore");
}
let passed = false;
try {
  const original = await boot(profile, "missing", async (store, mailbox, routines) => {
    const first = await runCauseEffect(
      store.createAgent({ name: "Writer", description: "", avatarSeed: "writer", avatarHue: null }),
    );
    const second = await runCauseEffect(
      store.createAgent({ name: "Reader", description: "", avatarSeed: "reader", avatarHue: null }),
    );
    await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "agent", agentId: first.id },
        recipientAgentIds: [second.id],
        text: "Check the document.",
        idempotencyKey: "restart:check",
      }),
    );
    const routine = routines.create({
      agentId: second.id,
      name: "Daily check",
      instruction: "Check the document.",
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    });
    await runCauseEffect(writeSetupState(setup, preferences));
    const messages = mailbox.conversationMessages(second.id);
    assert.ok(messages.length > 0);
    return { agents: store.list(), recipient: second.id, routine, messages };
  });
  checks.push("Create a profile with two agents, a message and a routine");
  async function checkProfile(name: string, completed: boolean) {
    await boot(profile, "present", async (store, mailbox, routines) => {
      assert.equal((await runCauseEffect(readSetupState(setup))).completed, completed);
      if (!completed) await runCauseEffect(writeSetupState(setup, preferences));
      assert.deepEqual(store.list(), original.agents);
      assert.deepEqual(mailbox.conversationMessages(original.recipient), original.messages);
      assert.deepEqual(routines.get(original.recipient, original.routine.id), original.routine);
      checks.push(name);
    });
  }
  await checkProfile("Restart with saved preferences", true);
  await rename(setup, join(root, "original-setup.json"));
  await checkProfile("Repeat setup after preferences are missing", false);
  await writeFile(setup, "{");
  await checkProfile("Repeat setup after invalid preferences", false);
  await boot(join(root, "other-profile"), "missing", async (store) => {
    assert.equal(store.agentCount(), 0);
    checks.push("A different profile with the same home has no agents");
  });
  const emptyProfile = join(root, "empty-profile");
  await mkdir(emptyProfile);
  await writeFile(join(emptyProfile, "openbot.db"), "");
  await boot(emptyProfile, "empty", async (store) => {
    assert.equal(store.agentCount(), 0);
    checks.push("An empty database is distinct from a missing database");
  });
  await checkProfile("Return to the original profile", true);
  const guided = join(root, "setup-guide");
  const account = "a0123456789abcdef";
  const guide = await boot(guided, "missing", async (store) => {
    const data = { name: "OpenBot", avatarSeed: "setup", description: "Research", avatarHue: null };
    const created = await runCauseEffect(store.createAgent({ ...data, setupGuide: true }));
    store.ensureThreadIdNow(created.id);
    await runCauseEffect(
      store.updateAgent({
        agentId: created.id,
        fastMode: true,
        quickAcknowledgement: false,
        providerAccountId: account,
      }),
    );
    const saved = store.get(created.id);
    assert.ok(saved);
    return saved;
  });
  const edited = await boot(guided, "present", async (store) => {
    assert.deepEqual(store.get(guide.id), guide);
    assert.equal(guide.setupGuide, true);
    const operationId = randomUUID();
    const sidebar = new SidebarLayoutStore(join(guided, "sidebar-layout.json"));
    await runCauseEffect(sidebar.initialize());
    const copy = await runCauseEffect(store.duplicateAgent(guide.id, operationId));
    await runCauseEffect(store.commitAgentDuplication(copy.id, operationId, guide.id, sidebar.getSnapshot()));
    assert.equal(copy.setupGuide, undefined);
    assert.equal(copy.fastMode, true);
    assert.equal(copy.quickAcknowledgement, false);
    assert.equal(copy.providerAccountId, account);
    await runCauseEffect(
      store.updateAgent({ agentId: guide.id, name: "Pilot", avatarSeed: "new-picture", title: "My assistant" }),
    );
    store.setHidden(guide.id, new Date().toISOString());
    return { id: guide.id, copy: copy.id, agents: store.list() };
  });
  await boot(guided, "present", async (store) => {
    assert.deepEqual(store.list(), edited.agents);
    assert.equal(store.get(edited.id)?.setupGuide, true);
    assert.equal(store.get(edited.id)?.title, "My assistant");
    assert.equal(store.isHidden(edited.id), true);
    store.setHidden(edited.id, null);
    await runCauseEffect(store.deleteAgent(edited.copy));
    assert.equal(store.has(edited.copy), false);
    assert.equal(store.get(edited.id)?.setupGuide, true);
    checks.push("Keep protection through edits, Hide, restart and Restore. Delete only the copy");
  });
  await keepsLostFiles();
  passed = true;
} finally {
  await writeFile(join(output, "report.json"), `${JSON.stringify({ passed, checks }, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
