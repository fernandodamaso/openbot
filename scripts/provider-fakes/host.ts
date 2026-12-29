import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { Effect } from "effect";
import type { AttentionRegistryOptions } from "../../src/backend/agent/attention-registry";
import type { MemoryContext } from "../../src/backend/agent/developer-instructions";
import { mcpTaskSenderId } from "../../src/backend/agent/mcp-task-access";
import type { ProviderHooks } from "../../src/backend/agent/provider-runtime";
import type { AgentBrowserHost } from "../../src/backend/agent/turn-lifecycle";
import type { AgentClient } from "../../src/backend/agent-client";
import type { ClaudeAgentClient } from "../../src/backend/claude-client";
import { runCauseEffect } from "../../src/backend/effect-boundary";
import { type AppServerNotification, getRecord, getString, isRecord } from "../../src/backend/protocol";
import type { CustomProviderCipher } from "../../src/main/custom-provider-store";
import type { TeamApiBrowser } from "../../src/main/team-api/dependencies";
import { completeLines } from "../complete-lines";
import { waitFor } from "../wait-for";

export async function prepareLoginShell(home: string, profile: string) {
  for (const file of [".profile", ".bash_profile", ".zprofile", ".zshrc"]) {
    await writeFile(resolve(home, file), profile);
  }
  delete process.env.ZDOTDIR;
  Object.assign(process.env, {
    HOME: home,
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    ...(process.platform === "darwin" ? {} : { SHELL: "/bin/bash" }),
  });
}

export function providerExited(pid: number) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if (getString(error, "code") !== "ESRCH") throw error;
    return true;
  }
}

export async function linkedServerSender(mcpRoot: string, agentId: string): Promise<{ id: string; name: string }> {
  const name = `peer-${agentId.slice(-8)}`;
  const token = `linked-server-token-${agentId}`;
  const grantId = createHash("sha256").update(token).digest("hex");
  for (const folder of ["clients", "grants"]) await mkdir(resolve(mcpRoot, folder), { recursive: true });
  await writeFile(resolve(mcpRoot, "clients", name), token);
  await writeFile(
    resolve(mcpRoot, "grants", `${grantId}.json`),
    JSON.stringify({ name, agentIds: [agentId], expiresAt: null }),
  );
  return { id: mcpTaskSenderId(grantId), name: `MCP · ${name}` };
}

type TestResult = { passed: boolean } | { ok: boolean };

export async function writeProviderReport<T extends TestResult>(
  directory: string,
  data: T,
  file = "report.json",
): Promise<string> {
  const output = `${JSON.stringify(data, null, 2)}\n`;
  await mkdir(directory, { recursive: true });
  await writeFile(resolve(directory, file), output);
  return output;
}

export const waitForProvider = <T>(
  condition: string,
  sample: () => T | undefined | null | false | Promise<T | undefined | null | false>,
  timeout = 30_000,
  interval = 25,
): Promise<T> => waitFor(condition, sample, timeout, interval);

export const waitForEntry = (
  log: string,
  match: (entry: { event: string; sessionId?: string; text?: string }) => boolean,
  timeoutMs = 10_000,
): Promise<true> =>
  waitForProvider(
    "the expected request in the fake agent log",
    async () => (await readJsonl<Parameters<typeof match>[0]>(log)).some(match),
    timeoutMs,
  );

type QueryFactory = NonNullable<ConstructorParameters<typeof ClaudeAgentClient>[1]>;

export function claudeUsageQuery<T>(read: (debugFile: string | undefined) => T): QueryFactory {
  const acknowledge = async () => undefined;
  async function* initialize() {
    yield { subtype: "init", type: "system" };
  }
  return ({ options }) => ({
    [Symbol.asyncIterator]: initialize,
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => read(options?.debugFile),
    supportedModels: async () => [],
    applyFlagSettings: acknowledge,
    interrupt: acknowledge,
    setModel: acknowledge,
    setPermissionMode: acknowledge,
    close() {},
  });
}

export function modelStreamServer(respond: (body: string) => { id: string; type: string }) {
  return createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const item = respond(Buffer.concat(chunks).toString("utf8"));
    const usage = { total_tokens: 2, output_tokens: 1, input_tokens: 1 };
    const events = [
      { type: "response.created", response: { status: "in_progress", id: "r" } },
      { type: "response.output_item.done", item, output_index: 0 },
      { type: "response.completed", response: { id: "r", output: [item], status: "completed", usage } },
    ];
    res.setHeader("Content-Type", "text/event-stream");
    for (const event of events) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
}

export const modelMessage = (text: string) => ({
  type: "message",
  role: "assistant",
  id: "m",
  content: [{ type: "output_text", text }],
});

export async function listenLocally(server: Server) {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert(address && typeof address === "object");
  return {
    port: address.port,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

export function deadline(what: string, ms: number): Promise<never> {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new Error(`No answer for ${what} in ${ms} ms.`)), ms).unref();
  });
}

export async function installFakeAgent(
  executable: string,
  agent: string,
  env: Readonly<Record<string, string>> = {},
): Promise<void> {
  const file = resolve(import.meta.dirname, "agents", `${agent}.ts`);
  const exports = Object.entries(env)
    .map(([name, value]) => `export ${name}=${JSON.stringify(value)}\n`)
    .join("");
  await mkdir(dirname(executable), { recursive: true });
  await writeFile(executable, `#!/bin/sh\n${exports}exec "${process.execPath}" "${file}" "$@"\n`);
  await chmod(executable, 0o755);
}

export async function readJsonl<T>(path: string): Promise<T[]> {
  const text = await readFile(path, "utf8").catch(() => "");
  return completeLines(text)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export const xorCipher: CustomProviderCipher = {
  canPersist: () => true,
  encrypt: (value) => Buffer.from(Buffer.from(value, "utf8").map((byte) => byte ^ 0x5a)),
  decrypt: (value) => Buffer.from(value.map((byte) => byte ^ 0x5a)).toString("utf8"),
};

interface ThreadStartParams {
  cwd: string;
  model?: string;
  effort?: string;
  runtimeWorkspaceRoots?: string[];
  dynamicTools?: readonly object[];
  computerUse?: boolean;
  developerInstructions?: string;
  memoryContext?: MemoryContext;
  openbotAgentId?: string;
}

export async function startThread(client: AgentClient, params: ThreadStartParams): Promise<string> {
  const response = await runCauseEffect(client.request("thread/start", params, (value) => value));
  const id = getString(getRecord(response, "thread"), "id");
  if (!id) throw new Error("thread/start answers no thread id.");
  return id;
}

export interface TurnResult {
  reply: string;
  error: string | null;
  status: string | null;
}

const TURN_TIMEOUT_MS = 300_000;

export async function runTurn(
  client: AgentClient,
  thread: string,
  options: {
    model?: string;
    effort?: string;
    text?: string;
    openBotApiReference?: string;
    images?: readonly string[];
    timeoutMs?: number;
    answerOptional?: boolean;
    taskUpdate?: boolean;
  } = {},
): Promise<TurnResult> {
  const result: TurnResult = { reply: "", error: null, status: null };
  let finished = false;
  let timer: NodeJS.Timeout | undefined;
  let notified: ((notification: AppServerNotification) => void) | undefined;
  let exited: ((error: Error) => void) | undefined;
  const done = new Promise<void>((finish, fail) => {
    notified = (notification) => {
      if (finished || getString(notification.params, "threadId") !== thread) return;
      if (notification.method === "item/completed" && isRecord(notification.params)) {
        result.reply += getString(notification.params.item, "text") ?? "";
      }
      if (notification.method === "error") {
        const { params } = notification;
        result.error = getString(getRecord(params, "error"), "message") ?? getString(params, "message") ?? "error";
      }
      if (notification.method === "turn/completed") {
        result.status = getString(getRecord(notification.params, "turn"), "status");
        finished = true;
        finish();
      }
    };
    client.on("notification", notified);
    exited = (error) => fail(new Error(`The agent exited before the turn completed: ${error.message}`));
    client.once("exit", exited);
    const timeoutMs = options.timeoutMs ?? TURN_TIMEOUT_MS;
    timer = setTimeout(() => fail(new Error(`The turn did not complete in ${timeoutMs / 1000} s.`)), timeoutMs);
  });
  done.catch(() => undefined);
  try {
    const input = [
      { type: "text", text: options.text ?? "hello", text_elements: [] },
      ...(options.images ?? []).map((path) => ({ type: "localImage", path })),
    ];
    await runCauseEffect(
      client.request(
        "turn/start",
        {
          threadId: thread,
          ...(options.model ? { model: options.model } : {}),
          ...(options.effort ? { effort: options.effort } : {}),
          ...(options.openBotApiReference ? { openBotApiReference: options.openBotApiReference } : {}),
          ...(options.answerOptional ? { answerOptional: true } : {}),
          ...(options.taskUpdate ? { taskUpdate: true } : {}),
          input,
        },
        (value) => value,
      ),
    );
    await done;
    return result;
  } finally {
    finished = true;
    clearTimeout(timer);
    if (notified) client.off("notification", notified);
    if (exited) client.off("exit", exited);
  }
}

export async function stopClients(clients: readonly AgentClient[]): Promise<void> {
  await Promise.all(clients.map((client) => runCauseEffect(client.stop()).catch(() => undefined)));
}

export async function refusalOf(run: Promise<unknown>, accepted = "the answer was accepted"): Promise<string> {
  const outcome = await run.then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  assert.ok(outcome !== null, accepted);
  return outcome;
}

export const steerRefusal = (steer: Promise<string | null>) => refusalOf(steer, "The steer must be refused.");

export const unusedInCheck = () => Effect.die(new Error("Not used by this check."));

export const idleAgentBrowser: AgentBrowserHost = {
  listTabs: () => [],
  toolCanUseTab: () => false,
  beginTakeover: unusedInCheck,
  endTakeover: () => {},
  userControlTabFor: () => null,
  awaitUserControlRelease: unusedInCheck,
  resolveUploadTarget: unusedInCheck,
  handleDynamicTool: unusedInCheck,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

export const idleTeamBrowser: TeamApiBrowser = {
  listTabs: () => [],
  getControlState: () => ({ sessions: [] }),
  open: unusedInCheck,
  activate: unusedInCheck,
  navigate: unusedInCheck,
  reload: unusedInCheck,
  stop: unusedInCheck,
  clearSiteData: unusedInCheck,
  answerPermission: unusedInCheck,
  takeUserControl: unusedInCheck,
  startTeach: unusedInCheck,
  stopTeach: () => [],
  releaseUserControl: () => {},
  releaseUserControlHeldBy: () => {},
  releaseUserControlRefused: () => {},
  close: unusedInCheck,
  capturePreview: unusedInCheck,
  setVisible: unusedInCheck,
  getDisplayState: () => ({ tabs: [], activeTabId: null }),
  loadUrl: unusedInCheck,
  isPrivate: () => false,
  startView: unusedInCheck,
  dispatchViewInput: unusedInCheck,
  copyViewSelection: unusedInCheck,
  answerViewDialog: unusedInCheck,
  answerViewFileChooser: unusedInCheck,
  importSignIn: unusedInCheck,
  answerHttpSignIn: unusedInCheck,
  changeElementNotes: unusedInCheck,
  takeElementNotes: unusedInCheck,
};

export const idleProviderHooks = (root: string): ProviderHooks => ({
  bindClient: () => undefined,
  onProvidersReady: () => Effect.void,
  onProviderLost: () => undefined,
  onClientStopped: () => Effect.void,
  isStopping: () => false,
  isProviderBusy: () => false,
  isAgentBusy: () => false,
  isProviderAssigned: () => true,
  onAgentClientLost: () => Effect.void,
  sharedRoot: () => resolve(root, "shared"),
  onProviderResumed: () => undefined,
  onProviderActivated: () => Effect.void,
  captureConfigRevision: () => 0,
});

export const idleAttentionOptions = {
  browser: {
    listTabs: () => [],
    toolCanUseTab: () => false,
    beginTakeover: () => Effect.succeed(false),
    endTakeover: () => {},
  },
  hostedSites: { prepareApproval: () => Effect.succeed(null), resolveApproval: () => Effect.void },
  routines: { markNeedsAttention: () => {}, markRunningForTurn: () => {}, runsTurn: () => false },
  emitError: () => {},
  emitRuntimeSnapshot: () => {},
} satisfies Partial<AttentionRegistryOptions>;
