import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, toNamespacedPath } from "node:path";
import { EXPECTED_SCHEMA_FINGERPRINT } from "@muse-code/sdk";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MuseAgentClient } from "../src/backend/muse-client";
import { type AppServerNotification, getRecord, getString } from "../src/backend/protocol";
import { providerExited, readJsonl, writeProviderReport } from "./provider-fakes/host";

const args = process.argv.slice(2);
const phase = args[0]?.match(/^--phase=(before|after)$/u)?.[1];
assert.ok(args.length === 1 && phase, "Use --phase=before or --phase=after.");
const out = resolve(import.meta.dirname, "../.openbot-build/muse-workspace-roots-e2e", phase);
const deadlineMs = 8000;

const fixture =
  `#!${process.execPath}\n` +
  String.raw`
const { createInterface } = require("node:readline");
const { join, toNamespacedPath } = require("node:path");
const { appendFileSync, readFileSync, realpathSync, writeFileSync } = require("node:fs");
const { HOME, FIXTURE_LOG, FIXTURE_FINGERPRINT } = process.env;
function trace(event, fields = {}) {
  appendFileSync(FIXTURE_LOG, JSON.stringify({ event, ...fields, pid: process.pid }) + "\n");
}
function emit(value) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...value }) + "\n");
}
const connection = { ready: false };
function requireRoots(roots) {
  if (!Array.isArray(roots) || roots.some(root => typeof root !== "string")) throw Error("workspaceRoots must be strings");
  const seen = new Set();
  for (const root of roots) {
    if (seen.has(root)) throw Error("duplicate workspaceRoots");
    seen.add(root);
    let canonical;
    try { canonical = toNamespacedPath(realpathSync.native(root)); } catch {}
    if (canonical !== root) throw Error("expected a canonical path");
  }
}
function acceptSession({ sessionId, workspaceRoot }, create) {
  const target = join(HOME, sessionId + ".json");
  if (create) writeFileSync(target, JSON.stringify({ workspaceRoot, sessionId }));
  else {
    let saved;
    try { saved = JSON.parse(readFileSync(target, "utf8")); } catch {}
    if (!saved || saved.sessionId !== sessionId) throw Error("saved session required");
  }
  connection.sessionId = sessionId;
  return { session: { sessionId } };
}

function handle(method, params, reply) {
  switch (method) {
    case "initialize":
      return reply({
        sessionDurability: "durable", userAgent: "local-e2e", experimentalApi: false,
        serverInfo: { version: "1", name: "workspace-roots-fixture" },
        schema: { fingerprint: FIXTURE_FINGERPRINT, version: 1 },
        platformFamily: "unix", platformOs: process.platform, museHome: HOME, grantedCapabilities: ["sessionMcp"],
      });
    case "initialized":
      connection.ready = true;
      return;
  }
  if (!connection.ready) throw Error("initialized handshake required");
  if (method === "session/start" || method === "session/resume") return reply(acceptSession(params, method === "session/start"));
  const { sessionId, commandId: turnId } = params;
  if (!sessionId || connection.sessionId !== sessionId) throw Error("session mismatch");
  switch (method) {
    case "task/list": return reply({ tasks: [] });
    case "session/read":
      if (!connection.item || params.excludeItems !== false) throw Error("completed turn history required");
      return reply({
        history: { items: [connection.item], snapshot: null, mode: "inline" }, session: { sessionId },
        viewCursor: "1", pendingRequests: [],
      });
    case "turn/start": {
      requireRoots(params.workspaceRoots);
      const item = { kind: "agentMessage", status: "completed", turnId, itemId: turnId + "-reply", text: "OK", revision: 1 };
      connection.item = item;
      trace("accepted", { turnId, method });
      reply({ status: "accepted", turnId, commandId: turnId });
      emit({ params: { item, sessionId }, method: "item/completed" });
      emit({ params: { turnId, sessionId, terminal: "completed" }, method: "turn/completed" });
      return;
    }
    default: throw Error("unexpected method: " + method);
  }
}
trace("spawn", { argv: process.argv.slice(2) });
const timeout = setTimeout(() => { trace("deadline"); process.exit(2); }, 45000);
const reader = createInterface({ input: process.stdin });
reader.once("close", () => { trace("eof"); clearTimeout(timeout); });
reader.on("line", line => {
  const { method, id, params = {} } = JSON.parse(line);
  trace("request", { params, method });
  try {
    handle(method, params, result => emit({ result, id }));
  } catch (failure) {
    trace("rejected", { reason: failure.message, method });
    emit({ error: { message: failure.message, code: -32602, data: { kind: "invalidParams" } }, id });
  }
});
`;

interface Entry {
  pid: number;
  event: string;
  method?: string;
  params?: { workspaceRoots?: string[] };
  reason?: string;
}

interface CaseResult {
  name: string;
  operation: string;
  inputRoots: string[];
  expectedRoots: string[];
  observedRoots?: unknown;
  clientResult?: unknown;
  clientError?: string;
  notifications: AppServerNotification[];
  requests: Entry[];
  failures: string[];
  cleanup: { clientStopped: boolean; children: { pid: number; stopped: boolean; eof: boolean }[] };
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function bounded<T>(task: Promise<T>, name: string, timeout = deadlineMs): Promise<T> {
  const limit = Promise.withResolvers<never>();
  const alarm = setTimeout(() => limit.reject(new Error(`No response to ${name}.`)), timeout);
  try {
    return await Promise.race([task, limit.promise]);
  } finally {
    clearTimeout(alarm);
  }
}

interface Report {
  phase: string;
  passed: boolean;
  sourceSha256: Record<string, string>;
  sdkVersion: string;
  cases: CaseResult[];
  failures: string[];
  failureCount: number;
  tempRemoved: boolean;
}

const report: Report = {
  sourceSha256: {},
  sdkVersion: "",
  cases: [],
  failureCount: 0,
  failures: [],
  phase,
  passed: false,
  tempRemoved: false,
};

async function sendTurn(client: MuseAgentClient, threadId: string, row: CaseResult) {
  const done = Promise.withResolvers<void>();
  function track(event: AppServerNotification) {
    if (threadId !== getString(event.params, "threadId")) return;
    row.notifications.push(event);
    if (event.method === "turn/completed") done.resolve();
  }
  client.on("notification", track);
  client.once("exit", done.reject);
  void done.promise.catch(() => undefined);
  try {
    const input = [{ text: "Reply OK.", type: "text" }];
    const request = client.request("turn/start", { input, threadId }, (response) => response);
    row.clientResult = await bounded(runCauseEffect(request), "turn/start").catch((error) => {
      row.clientError = message(error);
    });
    await bounded(done.promise, "turn/completed");
  } finally {
    client.off("exit", done.reject);
    client.off("notification", track);
  }
}

function inspect(row: CaseResult) {
  const events = (name: string) => row.requests.filter(({ event }) => event === name);
  for (const { pid } of events("spawn")) {
    const stopped = providerExited(pid);
    row.cleanup.children.push({ pid, stopped, eof: events("eof").some((entry) => entry.pid === pid) });
    if (!stopped) {
      process.kill(pid, "SIGKILL");
      row.failures.push("The SDK left the test process running. The check stopped it.");
    }
  }
  const requests = events("request");
  const turns = requests.filter(({ method }) => method === "turn/start");
  row.observedRoots = turns[0]?.params?.workspaceRoots;
  assert.equal(turns.length, 1);
  assert.equal(row.cleanup.clientStopped, true);
  assert.equal(row.cleanup.children.length, 1);
  assert.ok(row.cleanup.children[0]?.eof && row.cleanup.children[0].stopped);
  const names = requests.map((entry) => entry.method).filter((name) => name !== "task/list");
  const ordered = ["initialize", "initialized", row.operation.replace("thread/", "session/"), "turn/start"];
  if (events("accepted").length) ordered.push("session/read");
  assert.deepEqual(names, ordered);
  assert.equal(events("deadline").length, 0);
  assert.equal(events("rejected").length, row.clientError ? 1 : 0);
  assert.ok(!row.clientError, row.clientError);
  assert.deepEqual(row.observedRoots, row.expectedRoots);
  assert.equal(events("accepted").length, 1);
  const finished = row.notifications.filter(({ method }) => method === "turn/completed");
  assert.equal(finished.length, 1);
  assert.equal(getString(getRecord(finished[0]?.params, "turn"), "status"), "completed");
  const replies = row.notifications.filter(({ method }) => method === "item/completed");
  assert.ok(replies.some(({ params }) => getString(getRecord(params, "item"), "text") === "OK"));
}

type Sample = { name: string; cwd: string; roots: string[]; expected: string[] };

async function exercise(root: string, sample: Sample) {
  let saved: string | undefined;
  for (const operation of ["thread/start", "thread/resume"]) {
    const log = join(root, `${sample.name}-${operation.replace("/", "-")}.jsonl`);
    const env = {
      HOME: join(root, "home"),
      TMPDIR: root,
      FIXTURE_FINGERPRINT: EXPECTED_SCHEMA_FINGERPRINT,
      FIXTURE_LOG: log,
    };
    const cli = { version: "fixture", executable: join(root, "fixture.cjs") };
    const client = new MuseAgentClient(cli, { env, requestTimeoutMs: deadlineMs, apiKey: () => null });
    const row: CaseResult = {
      operation,
      name: sample.name,
      inputRoots: sample.roots,
      expectedRoots: sample.expected,
      cleanup: { children: [], clientStopped: false },
      requests: [],
      notifications: [],
      failures: [],
    };
    report.cases.push(row);
    try {
      client.start();
      if (operation === "thread/resume") assert.ok(saved, "Resume needs the id from the first process.");
      const params = { runtimeWorkspaceRoots: sample.roots, cwd: sample.cwd, ...(saved && { threadId: saved }) };
      const opening = client.request(operation, params, (reply) => getString(getRecord(reply, "thread"), "id"));
      const id = await bounded(runCauseEffect(opening), operation);
      assert.ok(id);
      saved = id;
      await sendTurn(client, id, row);
    } catch (error) {
      row.failures.push(message(error));
    } finally {
      try {
        await bounded(runCauseEffect(client.stop()), "stop", 15_000);
        row.cleanup.clientStopped = !client.running;
      } catch (error) {
        row.failures.push(message(error));
      }
      try {
        row.requests = await readJsonl<Entry>(log);
        inspect(row);
      } catch (error) {
        row.failures.push(message(error));
      }
    }
  }
}

async function makeDirectory(root: string, name: string) {
  const path = join(root, name);
  const link = join(root, `linked-${name}`);
  await mkdir(path);
  await symlink(path, link, "junction");
  const canonical = toNamespacedPath(await realpath(path));
  return { path, link, canonical };
}

async function run() {
  const read = (file: string) => readFile(resolve(import.meta.dirname, file));
  const manifest = await read("../node_modules/@muse-code/sdk/package.json");
  report.sdkVersion = JSON.parse(manifest.toString()).version;
  for (const source of ["../src/backend/muse-client.ts", "muse-workspace-roots-e2e.ts"]) {
    const hash = createHash("sha256");
    hash.update(await read(source));
    report.sourceSha256[source] = hash.digest("hex");
  }
  const root = await mkdtemp(join(tmpdir(), "openbot-muse-roots-e2e-"));
  try {
    await writeFile(join(root, "fixture.cjs"), fixture, { mode: 0o700 });
    await mkdir(join(root, "home"));
    const base = await makeDirectory(root, "workspace");
    const shared = await makeDirectory(root, "shared");
    const expected = [base.canonical, shared.canonical];
    await exercise(root, { name: "control", roots: [], cwd: base.path, expected: [base.canonical] });
    await exercise(root, {
      name: "duplicate-input",
      roots: [base.path, shared.path, shared.path],
      cwd: base.path,
      expected,
    });
    await exercise(root, { name: "linked-roots", roots: [shared.link, shared.path], cwd: base.link, expected });
  } finally {
    await rm(root, { force: true, recursive: true });
    report.tempRemoved = true;
  }
}

try {
  await run();
} catch (error) {
  report.failures.push(message(error));
}
report.failureCount = report.failures.length + report.cases.flatMap((row) => row.failures).length;
report.passed = report.tempRemoved && report.cases.length === 6 && !report.failureCount;
await writeProviderReport(out, report);
const summary = { passed: report.passed, failureCount: report.failureCount, report: join(out, "report.json") };
process.stdout.write(`${JSON.stringify(summary)}\n`);
process.exitCode = Number(!report.passed);
