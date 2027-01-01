import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { RUNNER_CODECS } from "@openbot/contracts/team-protocol/runner-v1";
import { Effect } from "effect";
import { claudeMachineSignIn } from "../src/backend/claude-client";
import type { LaunchedProcess } from "../src/backend/process-launch";
import { RunnerFailure } from "../src/backend/runners/runner-failure";
import { RunnerHost } from "../src/backend/runners/runner-process-host";
import { type RunnerComputers, RunnerService } from "../src/backend/runners/runner-service";
import { RunnerStore } from "../src/backend/runners/runner-store";
import { RunnerDoor } from "../src/main/runner-door";
import { refusedWith } from "../src/main/runner-services";
import { HttpError } from "../src/main/team-api/http-error";
import { type RunnerDoors, routeRunner } from "../src/main/team-api/route-runner";
import { type E2eCheck, finishChecks, makeRecord } from "./e2e-report";
import { listenLocally } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = join(resolve(import.meta.dirname, ".."), ".openbot-build", "runner-e2e");
export const RUNNER_ID = "server-office";

const FAKE_CLI = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
if (process.argv[2] === "--version") { console.log("9.9.9"); process.exit(0); }
const claude = process.argv.includes("--session-id") || process.argv.includes("--resume");
const given = process.argv[process.argv.indexOf("--settings") + 1] ?? "";
const inline = given.startsWith("{");
const settings = () => (inline ? given : readFileSync(given, "utf8"));
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
if (process.argv.includes("--settings")) {
  writeFileSync("received.json", JSON.stringify({ cwd: process.cwd(), inline, settings: JSON.parse(settings()) }));
  send({ hello: true, cwd: process.cwd(), env: process.env, settings: settings() });
}
const answers = new Map();
let calls = 0;
const gate = async (file) => { while (!existsSync(file)) await new Promise((done) => setTimeout(done, 40)); };
const call = (thread, tool) => {
  const id = "call-" + process.pid + "-" + (calls += 1);
  const answer = new Promise((done) => answers.set(id, done));
  if (claude) send({ type: "control_request", request_id: id, request: { subtype: "mcp_message", server_name: "openbot", message: { jsonrpc: "2.0", id: calls, method: "tools/call", params: { name: tool } } } });
  else send({ id, method: "item/tool/call", params: { threadId: thread, tool } });
  return answer;
};
const say = (thread, text) => send(claude ? { type: "assistant", text } : { method: "item/agentMessage/delta", params: { threadId: thread, delta: text } });
const work = async (thread, turn, steps) => {
  for (const step of steps) {
    if (step.say) say(thread, step.say);
    if (step.gate) await gate(step.gate);
    if (step.write) writeFileSync(step.write.path, step.write.text);
    if (step.read) send({ read: readFileSync(step.read, "utf8"), path: step.read });
    if (step.big) send({ big: "x".repeat(step.big) });
    if (step.raw) send(step.raw);
    if (step.crash) process.exit(7);
    if (step.tool) say(thread, "result " + JSON.stringify(await call(thread, step.tool)));
  }
  send(claude ? { subtype: "success", type: "result" } : { method: "turn/completed", params: { threadId: thread, turn: { id: turn } } });
};
createInterface({ input: process.stdin }).on("line", (line) => {
  appendFileSync("inputs.log", line + "\\n");
  const message = JSON.parse(line);
  if (message.method === "initialize") send({ id: message.id, result: { userAgent: "fake " + process.pid } });
  else if (message.method === "thread/resume") send({ id: message.id, result: { thread: { id: message.params.threadId } } });
  else if (message.method === "turn/start") {
    const { threadId, clientUserMessageId, steps } = message.params;
    const begin = () => {
      send({ id: message.id, result: { turn: { id: "turn-" + clientUserMessageId } } });
      void work(threadId, "turn-" + clientUserMessageId, steps);
    };
    if (steps[0]?.refuse) send({ id: message.id, error: { code: -32600, message: "Refused." } });
    else if (steps[0]?.answerAfter) void gate(steps[0].answerAfter).then(begin);
    else begin();
  } else if (message.method === undefined && answers.has(message.id)) answers.get(message.id)(message.result);
  else if (message.type === "control_request") setTimeout(send, message.request_id.startsWith("late-") ? 300 : 0, { type: "control_response", response: { subtype: "success", request_id: message.request_id, response: { pid: process.pid } } });
  else if (message.type === "control_response") answers.get(message.response.request_id)?.(message.response.response);
  else if (message.type === "user") void work("session", "", JSON.parse(message.message.content));
}).on("close", () => process.exit(0));
`;

export const codexTurn = (thread: string, message: string, steps: DynamicRecord[], id = 7) => ({
  id,
  method: "turn/start",
  params: { threadId: thread, clientUserMessageId: message, steps },
});

export async function startAgent(
  service: RunnerService,
  homeRoot: string,
  provider: "claude" | "codex",
  agentId: string,
  session = "",
) {
  const workspacePath = join(homeRoot, "Agents", agentId);
  mkdirSync(workspacePath, { recursive: true });
  const launch = await run(service.launch(RUNNER_ID, provider, { id: agentId, workspacePath }));
  const child = launch.launchProcess({
    command: launch.cli.executable,
    args: provider === "codex" ? ["app-server"] : ["--session-id", session],
    cwd: workspacePath,
    env: {},
  });
  return { child, lines: new Lines(child) };
}

export type RunnerRole = "owner" | "admin";

const checks: E2eCheck[] = [];
export const check = makeRecord(checks);

export const run = Effect.runPromise;
export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
export const until = (test: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<boolean> =>
  waitFor("the state", test, timeoutMs).then(
    () => true,
    () => false,
  );

export class Lines {
  readonly #lines: string[] = [];
  readonly #waiting = new Set<() => void>();
  #held = "";

  constructor(child: LaunchedProcess) {
    child.stdout.on("data", (chunk: Buffer) => {
      const parts = (this.#held + chunk.toString("utf8")).split("\n");
      this.#held = parts.pop() ?? "";
      this.#lines.push(...parts);
      for (const wake of [...this.#waiting]) wake();
    });
  }

  count(marker: string): number {
    return this.#lines.filter((line) => line.includes(marker)).length;
  }

  async until(marker: string, timeoutMs = 20_000): Promise<string> {
    const ends = Date.now() + timeoutMs;
    for (;;) {
      const index = this.#lines.findIndex((line) => line.includes(marker));
      if (index !== -1) return this.#lines.splice(index, 1)[0] ?? "";
      if (Date.now() > ends) throw new Error(`No line with ${marker}.`);
      await new Promise<void>((resolveWait) => {
        const done = () => {
          clearTimeout(timer);
          this.#waiting.delete(done);
          resolveWait();
        };
        const timer = setTimeout(done, 500);
        this.#waiting.add(done);
      });
    }
  }
}

function serveRunner(runner: () => RunnerHost, role: () => RunnerRole, doors: RunnerDoors) {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://runner");
    const json = (status: number, value: object | null) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(RUNNER_CODECS.get(url.pathname)?.response(status, value) ?? value));
      return "handled" as const;
    };
    const context = { request, response, method: request.method ?? "", url, json, member: { role: role() } };
    routeRunner(context, runner(), doors).catch((error: unknown) => {
      json(error instanceof HttpError ? error.status : 500, { error: String(error) });
    });
  });
  return listenLocally(server);
}

export interface Link {
  up: boolean;
  online: boolean;
  supported: boolean;
  dropNext: number;
  before: ((path: string, body: unknown) => Promise<void>) | null;
  after: ((path: string) => Promise<void>) | null;
  readonly changed: Set<() => void>;
}

export function newLink(): Link {
  return { up: true, online: true, supported: true, dropNext: 0, before: null, after: null, changed: new Set() };
}

export function setLink(link: Link, up: boolean): void {
  link.up = up;
  link.online = up;
  for (const listener of link.changed) listener();
}

export async function runnerWorld(
  name: string,
  options: {
    enabled(homeId: string): boolean;
    role(): RunnerRole;
    beforeCli?(): Promise<void>;
    claudeDirectory?: string;
    variables?: Readonly<Record<string, string>>;
    program?(root: string): string;
    hostKeys?(): string[];
  },
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `openbot-${name}-`)));
  const homeRoot = join(root, "home", "OpenBot");
  const homeData = join(root, "home-data");
  const runnerRoot = join(root, "office", "OpenBot", "Runner");
  const cli = join(root, "fake-cli.js");
  writeFileSync(cli, options.program?.(root) ?? FAKE_CLI);
  chmodSync(cli, 0o755);
  mkdirSync(homeData, { recursive: true });
  const newHost = () =>
    new RunnerHost({
      root: runnerRoot,
      enabled: options.enabled,
      environment: (): Record<string, string> => ({
        ...options.variables,
        ...(options.claudeDirectory ? { CLAUDE_CONFIG_DIR: options.claudeDirectory } : {}),
      }),
      claudeSignIn: claudeMachineSignIn,
      cli: () =>
        Effect.promise(async () => {
          await options.beforeCli?.();
          return { executable: cli, version: "9.9.9", source: "managed" as const };
        }),
    });
  const host = newHost();
  let current = host;
  const restartRunner = async (): Promise<RunnerHost> => {
    await run(current.dispose());
    current = newHost();
    return current;
  };
  const runnerStore = new RunnerStore(join(root, "office", "openbot-runners-v1.json"));
  await run(runnerStore.initialize());
  const door = new RunnerDoor({
    host,
    store: runnerStore,
    ownerId: () => "owner",
    hostKeys: async () => options.hostKeys?.() ?? [],
  });
  await door.restore();
  const server = await serveRunner(() => current, options.role, door);
  const { port } = server;

  const computers = (link: Link): RunnerComputers => ({
    list: () => [
      { id: RUNNER_ID, name: "Office PC", connection: null, online: link.online, supported: link.supported },
    ],
    ready: () => true,
    onChanged: (listener) => {
      link.changed.add(listener);
      return () => link.changed.delete(listener);
    },
    request: (_runnerId, path, body, decode, timeoutMs = 15_000) =>
      Effect.tryPromise({
        try: async (signal) => {
          if (!link.up || link.dropNext > 0) {
            link.dropNext = Math.max(0, link.dropNext - 1);
            throw new Error("The link is lost.");
          }
          await link.before?.(path, body);
          const lost = new AbortController();
          const onChange = () => {
            if (!link.up) lost.abort(new Error("The link is lost."));
          };
          const stop = () => lost.abort(new Error("The request ended."));
          const timer = setTimeout(stop, timeoutMs);
          signal.addEventListener("abort", stop);
          link.changed.add(onChange);
          try {
            const response = await fetch(`http://127.0.0.1:${port}${path}`, {
              method: "POST",
              body: JSON.stringify(RUNNER_CODECS.get(path)?.request(body)),
              signal: lost.signal,
            });
            const answer = await response.json();
            await link.after?.(path);
            const problem = JSON.stringify(answer);
            if (!response.ok) throw refusedWith(response.status, problem) ?? new Error(problem);
            return decode(answer);
          } finally {
            clearTimeout(timer);
            signal.removeEventListener("abort", stop);
            link.changed.delete(onChange);
          }
        },
        catch: (cause) => new RunnerFailure({ cause }),
      }),
  });

  const home = async (link: Link, excludedFolders: readonly string[] = []) => {
    const store = new RunnerStore(join(homeData, "openbot-runners-v1.json"));
    await run(store.initialize());
    const service = new RunnerService({
      store,
      computers: computers(link),
      openbotRoot: homeRoot,
      userDataPath: homeData,
      excludedFolders: () => excludedFolders,
      homeName: () => "MacBook",
    });
    return { store, service, computers: computers(link) };
  };

  const close = async (): Promise<void> => {
    await run(current.dispose());
    door.close();
    await server.close();
    rmSync(root, { recursive: true, force: true });
  };

  return {
    root,
    cli,
    homeRoot,
    homeData,
    runnerRoot,
    runnerStore,
    door,
    host,
    currentHost: () => current,
    restartRunner,
    home,
    close,
    gate: (gateName: string) => join(root, `gate-${gateName}`),
    openGate: (gateName: string) => writeFileSync(join(root, `gate-${gateName}`), ""),
  };
}

export function report(name: string): never {
  const out = join(OUT, name);
  mkdirSync(out, { recursive: true });
  const failed = checks.filter(({ passed }) => !passed);
  writeFileSync(join(out, "report.json"), `${JSON.stringify({ passed: failed.length === 0, checks }, null, 2)}\n`);
  for (const { name: missed, detail } of failed) process.stdout.write(`${missed}: ${JSON.stringify(detail ?? null)}\n`);
  process.stdout.write(`${checks.length - failed.length}/${checks.length} checks passed\n`);
  finishChecks(out, checks, failed.length === 0);
  process.exit(0);
}
