import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EXPECTED_SCHEMA_FINGERPRINT } from "@muse-code/sdk";
import { sourceText } from "@openbot/i18n/source";
import type { AgentClient } from "../src/backend/agent-client";
import { shellQuote } from "../src/backend/automation-command";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MuseAgentClient } from "../src/backend/muse-client";
import { PiAgentClient } from "../src/backend/pi-client";
import { getArray, getString, isRecord } from "../src/backend/protocol";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { completeLines } from "./complete-lines";
import { completeProviderTurn, providerExited, startThread, writeProviderReport } from "./provider-fakes/host";

const out = resolve(import.meta.dirname, "../.openbot-build/provider-image-mime-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-image-mime-"));
const consumers = ["acp", "muse", "pi"] as const;
type Consumer = (typeof consumers)[number];
function sample(extensions: string, mime: string, data: string) {
  return { extensions: extensions.split(","), mime: `image/${mime}`, data };
}
const fixtures = [
  sample(
    "png",
    "png",
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWOQj9stH7ebAUIBAB++BOGo8pLDAAAAAElFTkSuQmCC",
  ),
  sample(
    "jpg,jpeg",
    "jpeg",
    "/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCHAUESf//Z",
  ),
  sample("webp", "webp", "UklGRjoAAABXRUJQVlA4IC4AAADQAQCdASoCAAIAAUAmJaACdLoB+AADsAD+8MQL/1BnyDPkGfqpf/MEr8g3KgAA"),
  sample("gif", "gif", "R0lGODlhAgACAIAAAExpcR9euyH5BAUAAAAALAAAAAACAAIAAAICjFMAOw=="),
  sample(
    "avif",
    "avif",
    "AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAACQAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAsbWRhdBIACgc4ADaQENBpMhcZQmMEwAA0AACQQMkcYUgodsysaa6PgA==",
  ),
];

const childSource = String.raw`
const { createInterface } = require("node:readline");
const { appendFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const [mode, log, sessionFile, fingerprint, modelInput] = process.argv.slice(2);
const record = (event, fields = {}) => appendFileSync(log, JSON.stringify({ event, pid: process.pid, ...fields }) + "\n");
const write = frame => process.stdout.write(JSON.stringify(frame) + "\n");
const rpc = body => write({ jsonrpc: "2.0", ...body });
function capture(method, input) {
  const images = [];
  for (const part of input) {
    if (part.type !== "image") continue;
    const raw = Buffer.from(part.data ?? part.base64Data, "base64");
    const sha256 = createHash("sha256").update(raw).digest("hex");
    images.push({ mime: part.mimeType ?? part.mediaType, sha256, size: raw.byteLength });
  }
  record("prompt", { method, images });
}

let serial = 0;
const acp = {
  initialize: () => ({
    agentCapabilities: { promptCapabilities: { image: true } },
    agentInfo: { version: "1", name: "image-fixture" }, protocolVersion: 1,
  }),
  "session/new": () => ({ sessionId: "fixture-" + ++serial }),
  "session/prompt": ({ sessionId, prompt }) => {
    capture("session/prompt", prompt);
    const update = { sessionUpdate: "agent_message_chunk", content: { text: "OK", type: "text" } };
    rpc({ method: "session/update", params: { update, sessionId } });
    return { stopReason: "end_turn" };
  },
};
const pi = {
  get_state: () => modelInput ? { sessionFile, model: { input: modelInput.split(",") } } : { sessionFile },
  get_session_stats: () => ({ tokens: { cacheRead: 0, cacheWrite: 0, input: 0, output: 0 } }),
  switch_session: () => ({}), set_model: () => ({}),
  prompt: ({ images = [] }) => {
    capture("prompt", images);
    return { disposition: "handled" };
  },
};
const history = new Map();
let active;
const muse = {
  initialize: () => ({
    schema: { fingerprint, version: 1 }, sessionDurability: "durable",
    serverInfo: { version: "1", name: "image-fixture" }, userAgent: "image-fixture",
    grantedCapabilities: ["sessionMcp"], experimentalApi: false, museHome: process.cwd(),
    platformOs: "linux", platformFamily: "unix",
  }),
  "session/start": ({ sessionId }) => {
    active = sessionId;
    history.clear();
    return { session: { sessionId } };
  },
  "session/read": ({ sessionId, excludeItems }) => {
    if (!active || active !== sessionId) throw Error("Session mismatch");
    if (excludeItems !== false || !history.size) throw Error("Completed history required");
    return { session: { sessionId }, viewCursor: String(history.size), pendingRequests: [],
      history: { items: Array.from(history.values()), mode: "inline", snapshot: null } };
  },
  "turn/start": ({ sessionId, input, commandId: turnId }) => {
    if (!active || active !== sessionId) throw Error("Session mismatch");
    capture("turn/start", input);
    if (typeof turnId !== "string" || history.has(turnId)) throw Error("A new command ID is required");
    const item = { turnId, text: "OK", itemId: turnId + "-reply", kind: "agentMessage", status: "completed", revision: 1 };
    history.set(turnId, item);
    queueMicrotask(() => {
      rpc({ method: "item/completed", params: { sessionId, item } });
      rpc({ method: "turn/completed", params: { turnId, terminal: "completed", sessionId } });
    });
    return { commandId: turnId, turnId, startedNewTurn: true, disposition: "started", status: "accepted" };
  },
};
const commands = { acp, muse, pi }[mode];
record("start", { mode });
const input = createInterface({ input: process.stdin });
input.on("line", line => {
  const frame = JSON.parse(line);
  const { id } = frame;
  const method = mode === "pi" ? frame.type : frame.method;
  record("request", { method });
  if (id === undefined) return;
  if (!Object.hasOwn(commands, method)) return rpc({ id, error: { code: -32601, message: "Fixture does not implement " + method } });
  try {
    const result = commands[method](mode === "pi" ? frame : frame.params ?? {});
    if (mode === "pi") write({ type: "response", command: method, success: true, data: result, id });
    else rpc({ id, result });
  } catch (error) {
    rpc({ id, error: { data: { kind: "invalidParams" }, code: -32602, message: error.message } });
  }
});
input.once("close", () => { record("stdin-closed"); process.exit(0); });
`;

interface CaseResult {
  name: string;
  expectedMime: string;
  expectedSha256: string;
  expectedSize: number;
  observedMime: string | null;
  observedSha256: string | null;
  observedSize: number | null;
  imageCount: number;
  completed: boolean;
  passed: boolean;
}

function fixtureNumber(event: unknown, key: "size" | "pid") {
  const field = isRecord(event) ? event[key] : null;
  return typeof field === "number" ? field : null;
}

class ConsumerRun {
  status: "NOT_RUN" | "PASS" | "MIME_MISMATCH" | "ERROR" = "NOT_RUN";
  reason?: string = "Not started";
  readonly cases: CaseResult[] = [];
  readonly cleanup: { pid: number; stopped: boolean }[] = [];
  traffic: object[] = [];

  get childrenStopped() {
    return this.cleanup.every(({ stopped }) => stopped);
  }

  recordShutdown(events: object[]) {
    this.traffic = events;
    const started = new Set<number>();
    for (const event of events) {
      if (getString(event, "event") !== "start") continue;
      const pid = fixtureNumber(event, "pid");
      if (pid !== null) started.add(pid);
    }
    for (const pid of started) this.cleanup.push({ pid, stopped: providerExited(pid) });
    if (this.childrenStopped) return;
    this.status = "ERROR";
    this.reason = [this.reason, "Owned child cleanup was not confirmed."].join(" ").trim();
  }
}

interface RefusalResult {
  passed: boolean;
  error: string | null;
  prompts: number;
}

async function entries(path: string) {
  const events: object[] = [];
  let buffer: string;
  try {
    buffer = await readFile(path, "utf8");
  } catch (error) {
    if (getString(error, "code") === "ENOENT") return events;
    throw error;
  }
  for (const row of completeLines(buffer)) {
    if (!row.trim()) continue;
    const event = JSON.parse(row);
    assert.ok(isRecord(event), "Invalid fixture event.");
    events.push(event);
  }
  return events;
}

async function turn(client: AgentClient, threadId: string, path: string, model?: string) {
  const input = [
    { text: "Inspect this local fixture.", type: "text" },
    { path, type: "localImage" },
  ];
  await completeProviderTurn(client, threadId, input, model);
}

async function launchScript(kind: Consumer, log: string, textOnly = false) {
  const stem = textOnly ? "pi-text" : kind;
  const session = join(root, textOnly ? "pi-text-session.jsonl" : "pi-session.jsonl");
  const executable = join(root, `${stem}-fixture`);
  const command = [process.execPath, join(root, "fixture.cjs"), kind, log, session, EXPECTED_SCHEMA_FINGERPRINT];
  if (textOnly) command.push("text");
  const script = ["#!/bin/sh", `exec ${command.map(shellQuote).join(" ")}`, ""].join("\n");
  await writeFile(executable, script, { mode: 0o700 });
  return executable;
}

async function piTextModelRefusal(): Promise<RefusalResult> {
  const log = join(root, "pi-text.jsonl");
  const executable = await launchScript("pi", log, true);
  const client = new PiAgentClient(
    { executable, version: "fixture" },
    { requestTimeoutMs: 15_000, providerStateDirectory: root, profileGeneration: true },
  );
  client.start();
  let error: string | null = null;
  try {
    const opened = await runCauseEffect(client.request("thread/start", { cwd: root }, (value) => value));
    const threadId = isRecord(opened) ? getString(opened.thread, "id") : null;
    assert.ok(threadId, "thread/start must return an id.");
    const path = join(root, "text-model.png");
    await writeFile(path, Buffer.from(fixtures[0]?.data ?? "", "base64"));
    try {
      await runCauseEffect(
        client.request(
          "turn/start",
          {
            threadId,
            input: [
              { type: "text", text: "Inspect this local fixture." },
              { type: "localImage", path },
            ],
          },
          (value) => value,
        ),
      );
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  } finally {
    await runCauseEffect(client.stop());
  }
  const prompts = (await entries(log)).filter((entry) => getString(entry, "event") === "prompt").length;
  return {
    passed: error?.includes(sourceText("error.workflow.modelImageUnsupported")) === true && prompts === 0,
    error,
    prompts,
  };
}

const runs = { acp: new ConsumerRun(), muse: new ConsumerRun(), pi: new ConsumerRun() } satisfies Record<
  Consumer,
  ConsumerRun
>;
const sourceHashes: Record<string, string> = {};
const errors: string[] = [];
let refusal: RefusalResult | null = null;

try {
  await writeFile(join(root, "fixture.cjs"), childSource);
  const sources = {
    scripts: ["provider-image-mime-e2e.ts", "provider-fakes/host.ts"],
    "src/backend": [
      "acp-client.ts",
      "acp-connection.ts",
      "automation-command.ts",
      "custom-acp-agents-client.ts",
      "provider-drivers.ts",
      "muse-client.ts",
      "pi-client.ts",
      "pi-messages.ts",
      "pi-rpc.ts",
    ],
    "node_modules/@agentclientprotocol/sdk/dist": ["acp.js", "stream.js"],
    "node_modules/@muse-code/sdk/dist/src/connection": ["spawn.js", "connection.js"],
  };
  for (const [directory, files] of Object.entries(sources)) {
    for (const file of files) {
      const bytes = await readFile(resolve(import.meta.dirname, "..", directory, file));
      sourceHashes[`${directory}/${file}`] = hash("sha256", bytes, "hex");
    }
  }

  for (const consumer of consumers) await examine(consumer);
  refusal = await piTextModelRefusal();
} catch (error) {
  errors.push(error instanceof Error ? error.message : String(error));
} finally {
  const states = Object.values(runs);
  const refused = refusal?.passed ?? false;
  const passed = errors.length === 0 && refused && states.every((run) => run.status === "PASS");
  const canRemove = states.every((run) => run.childrenStopped);
  if (canRemove) await rm(root, { force: true, recursive: true });
  await writeProviderReport(out, {
    passed,
    consumers: runs,
    piTextModelRefusal: refusal,
    errors,
    sourceHashes,
    fixtureChildSha256: hash("sha256", childSource, "hex"),
    networkModelRequests: false,
    defect: "Local image format preservation across provider consumers",
  });
  const summary = Object.fromEntries(consumers.map((name) => [name, runs[name].status]));
  const status = {
    report: join(out, "report.json"),
    passed,
    consumers: summary,
    piTextModelRefusal: refused,
  };
  process.stdout.write(`${JSON.stringify(status)}\n`);
  const failed = states.some(({ status }) => status === "NOT_RUN" || status === "ERROR");
  process.exitCode = passed ? 0 : failed || errors.length ? 2 : 1;
}

function provider(kind: Consumer, executable: string): AgentClient {
  const cli = { version: "fixture", executable };
  const requestTimeoutMs = 15_000;
  switch (kind) {
    case "pi":
      return new PiAgentClient(cli, { providerStateDirectory: root, requestTimeoutMs });
    case "muse":
      return new MuseAgentClient(cli, { requestTimeoutMs, env: {}, apiKey: () => null });
    case "acp": {
      const fixture = {
        id: "image-fixture",
        name: "Image fixture",
        command: executable,
        args: [],
        env: [],
        usagePrompt: null,
      };
      return requireProviderDriver(kind).createClient(
        cli,
        requestTimeoutMs,
        {
          customAgents: () => [fixture],
          mcpServers: () => [],
          customProviders: () => [],
          apiKey: () => null,
        },
        undefined,
      );
    }
  }
}

function* images() {
  for (const { extensions, data, mime } of fixtures) {
    const bytes = Buffer.from(data, "base64");
    const digest = hash("sha256", bytes, "hex");
    for (const ext of extensions) {
      for (const name of [ext, ext.toUpperCase(), ext.charAt(0).toUpperCase() + ext.slice(1)]) {
        yield { name, bytes, expectedSize: bytes.length, expectedSha256: digest, expectedMime: mime };
      }
    }
  }
}

async function examine(kind: Consumer) {
  const log = join(root, `${kind}.jsonl`);
  const result = runs[kind];
  let client: AgentClient | undefined;
  try {
    client = provider(kind, await launchScript(kind, log));
    client.start();
    const model = kind === "acp" ? "image-fixture/default" : undefined;
    const thread = await startThread(client, model ? { cwd: root, model } : { cwd: root });
    for (const { bytes, ...expected } of images()) {
      const path = join(root, `image.${expected.name}`);
      await writeFile(path, bytes);
      await turn(client, thread, path, model);
      const requests = (await entries(log)).filter((row) => getString(row, "event") === "prompt");
      assert.equal(requests.length, result.cases.length + 1);
      const payload = getArray(requests.at(-1), "images");
      const image = payload[0];
      const observedMime = getString(image, "mime");
      const observedSha256 = getString(image, "sha256");
      const observedSize = fixtureNumber(image, "size");
      const passed =
        payload.length === 1 &&
        observedSize === expected.expectedSize &&
        observedSha256 === expected.expectedSha256 &&
        observedMime === expected.expectedMime;
      result.cases.push({
        ...expected,
        passed,
        completed: true,
        imageCount: payload.length,
        observedSize,
        observedMime,
        observedSha256,
      });
    }
    assert.equal(result.cases.length, 18);
    result.status = "PASS";
    for (const test of result.cases) {
      if (
        test.imageCount !== 1 ||
        test.expectedSize !== test.observedSize ||
        test.expectedSha256 !== test.observedSha256
      ) {
        result.status = "ERROR";
        break;
      }
      if (!test.passed) result.status = "MIME_MISMATCH";
    }
    delete result.reason;
  } catch (failure) {
    result.reason = failure instanceof Error ? failure.message : String(failure);
    result.status = result.cases.length === 0 ? "NOT_RUN" : "ERROR";
  } finally {
    if (client) {
      try {
        await runCauseEffect(client.stop());
      } catch (cause) {
        result.status = "ERROR";
        result.reason = `Child shutdown failed: ${String(cause)}`;
      }
    }
    result.recordShutdown(await entries(log));
  }
}
