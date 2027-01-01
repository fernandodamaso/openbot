import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chmod, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  type AgentBackupModels,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  defaultProviderModel,
  SIGN_IN_FAILURE_ITEM_TYPE_PREFIX,
  TURN_FAILURE_NOTICE_ITEM_TYPE,
  type TurnRetryOffer,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { TEAM_PROTOCOL_VERSION_HEADER } from "@openbot/contracts/team-protocol";
import { CLAUDE_API_KEY_ACCOUNT_ID } from "@openbot/contracts/team-protocol/claude-api-key-v1";
import { teamCapabilityHeaders } from "@openbot/contracts/team-protocol/current";
import { PROVIDERS_ADMIN_CAPABILITY, PROVIDERS_ADMIN_ROUTES } from "@openbot/contracts/team-protocol/providers-v1";
import { TEAM_PROTOCOL_V10 } from "@openbot/contracts/team-protocol/v10";
import { sourceText } from "@openbot/i18n/source";
import { teeLogLines } from "@openbot/logging";
import { userErrorMessage } from "@openbot/user-errors";
import { Effect } from "effect";
import { z } from "zod";
import { completeLines, readJsonLines } from "./complete-lines";
import { stubElectron } from "./electron-stub";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser, waitForProvider as waitFor } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-ended-sign-in-e2e");
const KEY = "sk-ant-e2e-ended-sign-in-6b20";
const MODEL = defaultProviderModel("claude");
const EXPIRED = sourceText("error.provider.signInExpired", { provider: "Claude" });
const root = await mkdtemp(join(tmpdir(), "openbot-claude-ended-sign-in-"));
const home = join(root, "home");
const claudeHome = join(root, "own-sign-in");
const startLog = join(root, "claude-starts.jsonl");
const executable = join(root, "claude");
const refusalFile = join(root, "refusal");
const loginErrorsFile = join(root, "login-errors");
const servedFile = join(root, "served.json");
const sessionLog = join(root, "claude-sessions.log");
const heldTurnEnd = join(root, "held-turn-end");
const codexExecutable = join(root, "codex");
const codexLog = join(root, "codex.jsonl");
const toolCallFile = join(root, "tool-call.json");
const toolAnswerFile = join(root, "tool-answer.json");
for (const name of Object.keys(process.env)) if (/^(ANTHROPIC|CLAUDE)/.test(name)) delete process.env[name];
process.env.HOME = home;
process.env.CLAUDE_CONFIG_DIR = claudeHome;
process.env.OPENBOT_CLAUDE_PATH = executable;
process.env.OPENBOT_CODEX_PATH = codexExecutable;
mkdirSync(home, { recursive: true });
mkdirSync(claudeHome, { recursive: true });

stubElectron("claude-ended-sign-in-electron-boundary", "0.0.0-e2e");

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ProviderAccountStore } = await import("../src/backend/agent/provider-account-store");
const { listModelsPayload } = await import("../src/backend/agent/model-tools");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");
const { routeProviders } = await import("../src/main/team-api/route-providers");
const { callMcpServerTool } = await import("../src/backend/mcp-probe");
const { NO_MCP_TOOL_RUNTIMES } = await import("../src/backend/mcp-provider-shapes");
const { mcpTaskSenderId } = await import("../src/backend/agent/mcp-task-access");
const { digest } = await import("../src/main/openbot-mcp-access");
const { OpenBotMcpServer } = await import("../src/main/openbot-mcp-server");
const { mcpServerConfig } = await import("./mcp-e2e-support");
const { actionFixture, mcpTables } = await import("./openbot-mcp-actions-e2e");

const FAKE_CLAUDE = `#!${process.execPath}
const fs = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
const NL = String.fromCharCode(10);
const VERSION = "2.1.354";
if (args.includes("--version")) { process.stdout.write(VERSION + " (Claude Code)" + NL); process.exit(0); }
const folder = process.env.CLAUDE_CONFIG_DIR;
const key = process.env.ANTHROPIC_API_KEY;
const settingsPath = join(folder, ".claude.json");
const credentialsPath = join(folder, ".credentials.json");
const readJson = (path) => { try { return JSON.parse(fs.readFileSync(path, "utf8")); } catch { return {}; } };
const command = args.join(" ");
if (command === "auth logout") {
  const { oauthAccount, ...settings } = readJson(settingsPath);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(settings));
  fs.rmSync(credentialsPath, { force: true });
  process.exit(0);
}
if (command.startsWith("auth login")) {
  if (fs.existsSync(${JSON.stringify(loginErrorsFile)})) {
    process.stdout.write("If the browser didn't open, visit:" + NL + "https://claude.example/authorize?state=e2e-login-state" + NL);
    process.stderr.write(fs.readFileSync(${JSON.stringify(loginErrorsFile)}, "utf8"));
    process.exit(1);
  }
  const credentials = readJson(credentialsPath);
  credentials.claudeAiOauth = { ...credentials.claudeAiOauth, accessToken: "rt-login", refreshToken: "rt-login" };
  fs.writeFileSync(credentialsPath, JSON.stringify(credentials));
  process.exit(0);
}
const plan = Boolean(readJson(credentialsPath).claudeAiOauth?.refreshToken);
if (command === "auth status --json") {
  process.stdout.write(JSON.stringify(key
    ? { loggedIn: true, authMethod: "api_key", apiProvider: "firstParty", apiKeySource: "ANTHROPIC_API_KEY" }
    : [process.env, readJson(join(folder, "settings.json")).env ?? {}].some((env) => env.CLAUDE_CODE_OAUTH_TOKEN || env.ANTHROPIC_AUTH_TOKEN)
      ? { loggedIn: true, authMethod: "oauth_token", apiProvider: "firstParty" }
    : plan
      ? { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email: "owner@example.invalid", subscriptionType: "max" }
      : { loggedIn: false, authMethod: "none", apiProvider: "firstParty" }));
  process.exit(0);
}
fs.appendFileSync(${JSON.stringify(sessionLog)}, "session" + NL);
if (folder !== ${JSON.stringify(claudeHome)} && readJson(${JSON.stringify(servedFile)}).addedFails === VERSION) process.exit(1);
const write = (message) => process.stdout.write(JSON.stringify(message) + NL);
const option = (name) => { const index = args.indexOf(name); return index < 0 ? null : args[index + 1]; };
const sessionId = option("--resume") ?? option("--session-id") ?? randomUUID();
const models = [{ value: ${JSON.stringify(MODEL)}, resolvedModel: ${JSON.stringify(MODEL)}, displayName: "Claude", description: "" }];
const served = () => readJson(${JSON.stringify(servedFile)});
let model = option("--model") ?? args.find((arg) => arg.startsWith("--model="))?.slice("--model=".length) ?? null;
let buffer = "";
let afterToolCall = () => {};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf(NL);
  while (newline >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    newline = buffer.indexOf(NL);
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.type === "control_response" && message.response?.request_id === "req_tool_call") {
      fs.writeFileSync(${JSON.stringify(toolAnswerFile)}, JSON.stringify(message.response));
      afterToolCall();
    } else if (message.type === "control_request") {
      if (message.request?.subtype === "set_model") model = message.request.model ?? model;
      write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: { models, commands: [], agents: [], ...served().answer, ...served().answers?.[VERSION]?.[folder === ${JSON.stringify(claudeHome)} ? "own" : "added"] } } });
    } else if (message.type === "user") {
      fs.appendFileSync(${JSON.stringify(startLog)}, JSON.stringify({ text: JSON.stringify(message.message), key: key === undefined ? "absent" : key === ${JSON.stringify(KEY)} ? "saved" : "other", model, account: folder === ${JSON.stringify(claudeHome)} ? "own" : "added", process: process.pid }) + NL);
      const answer = () => {
      const missing = served().refused === model ? "There's an issue with the selected model (" + model + "). It may not exist or you may not have access to it." : null;
      const local = JSON.stringify(message.message).includes("LOCAL-COMMAND");
      const refusal = local || (key && key === served().acceptedKey) || (served().refusedKey && key !== served().refusedKey) ? null : missing ?? (() => { try { return fs.readFileSync(${JSON.stringify(refusalFile)}, "utf8"); } catch { return null; } })();
      if (refusal !== null) {
        write({ type: "assistant", error: missing ? "model_not_found" : served().refusalError ?? "authentication_failed", parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID(),
          message: { id: randomUUID(), type: "message", role: "assistant", model: "<synthetic>", content: [{ type: "text", text: refusal }],
            stop_reason: "stop_sequence", stop_sequence: "", usage: { input_tokens: 0, output_tokens: 0 } } });
        write({ type: "result", subtype: "success", is_error: true, result: refusal, session_id: sessionId, uuid: randomUUID(),
          duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 }, permission_denials: [] });
        return;
      }
      const text = JSON.stringify(message.message);
      if (text.includes("BACKGROUND-")) write({ type: "system", subtype: "background_tasks_changed", session_id: sessionId, uuid: randomUUID(),
        tasks: text.includes("BACKGROUND-START") ? [{ task_id: "task-1", task_type: "local_bash", description: "Watch" }] : [] });
      if (!local) write({ type: "assistant", parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID(),
        message: { id: randomUUID(), type: "message", role: "assistant", model: ${JSON.stringify(MODEL)}, content: [{ type: "text", text: "Done." }],
          stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      write({ type: "result", subtype: "success", is_error: false, result: "Done.", session_id: sessionId, uuid: randomUUID(),
        duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 }, permission_denials: [] });
      };
      if (JSON.stringify(message.message).includes("TOOL-CALL")) {
        afterToolCall = answer;
        write({ type: "control_request", request_id: "req_tool_call", request: { subtype: "mcp_message", server_name: "openbot",
          message: { jsonrpc: "2.0", id: 1, method: "tools/call", params: readJson(${JSON.stringify(toolCallFile)}) } } });
        continue;
      }
      if (!JSON.stringify(message.message).includes("HELD-")) { answer(); continue; }
      const poll = setInterval(() => { if (fs.existsSync(${JSON.stringify(heldTurnEnd)})) { clearInterval(poll); answer(); } }, 20);
    }
  }
});
process.stdin.on("end", () => process.exit(0));
`;

interface TurnLog {
  readonly text: string;
  readonly key: "absent" | "saved" | "other";
  readonly model: string | null;
  readonly account: "own" | "added";
  readonly process: number;
}

const report: { checks: { name: string; passed: boolean; detail?: unknown }[]; passed: boolean; error?: string } = {
  checks: [],
  passed: false,
};

function pass(name: string, condition: boolean, detail?: unknown) {
  report.checks.push({ name, passed: condition, detail });
  assert.ok(condition, `${name}: ${JSON.stringify(detail)}`);
}

const unused = () => Effect.die(new Error("Not used by this check."));
const OWNER = {
  id: "owner",
  username: "owner",
  email: null,
  name: null,
  role: "owner" as const,
  createdAt: "2026-01-01T00:00:00.000Z",
  disabled: false,
};
const turnsWith = (text: string) => readJsonLines<TurnLog>(startLog).filter((turn) => turn.text.includes(text));

function writeSignIn(refreshToken: string, folder = claudeHome) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, ".claude.json"),
    JSON.stringify({ oauthAccount: { emailAddress: "owner@example.invalid", organizationUuid: "org-owner" } }),
  );
  writeFileSync(
    join(folder, ".credentials.json"),
    JSON.stringify({
      claudeAiOauth: { accessToken: refreshToken, refreshToken, expiresAt: 0, subscriptionType: "max" },
    }),
  );
}

type KeyRouteService = InstanceType<typeof AgentService>;
type KeyRouteCredentials = NonNullable<NonNullable<Parameters<typeof routeProviders>[1]>["providers"]>["credentials"];

async function callKeyRoute(
  path: string,
  body: { provider: string; key?: string },
  agents: KeyRouteService,
  credentials: KeyRouteCredentials,
) {
  const notUsed = (): never => {
    throw new Error("Not used by this check.");
  };
  const server = createServer((request, response) => {
    const reply = (status: number, value: object | null) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
      return "handled" as const;
    };
    void routeProviders(
      {
        request,
        response,
        method: request.method ?? "GET",
        url: new URL(request.url ?? "/", "http://127.0.0.1"),
        protocol: TEAM_PROTOCOL_V10,
        capabilities: new Set([PROVIDERS_ADMIN_CAPABILITY]),
        member: OWNER,
        token: "",
        sessionId: "",
        sessionExpiresAt: "",
        fromChrome: null,
        sentMessage: () => {},
        agentLevel: notUsed,
        json: reply,
        empty: (status) => reply(status, null),
      },
      {
        providers: {
          service: agents,
          credentials,
          runtimes: {
            getStatus: notUsed,
            download: unused,
            cancel: unused,
            checkForUpdates: unused,
            startKeyProviderCli: () => Effect.succeed(false),
            measureDownload: () => Effect.succeed({ bytes: 0, versions: 0 }),
            removeDownload: () => Effect.die("unused"),
          },
          customProviders: {
            list: notUsed,
            save: unused,
            peerUpdate: unused,
            peerHarnessUpdate: unused,
            peerModelSettingsUpdate: unused,
            remove: unused,
            listUnreadable: notUsed,
            removeUnreadable: unused,
          },
          pasteSignIn: false,
        },
      },
    ).catch((error: unknown) => reply(500, { error: error instanceof Error ? error.message : String(error) }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
        ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, [PROVIDERS_ADMIN_CAPABILITY]),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.text() };
  } finally {
    server.close();
  }
}

async function openService(
  name: string,
  startKey: string | null,
  startVariables: Record<string, string> = {},
  providerIdleRelease?: { afterMs: number; checkMs: number },
  providers: readonly string[] = ["claude"],
) {
  const userData = join(root, name);
  let key = startKey;
  let variables = startVariables;
  const accounts = new ProviderAccountStore(
    join(userData, "openbot-provider-accounts-v1.json"),
    join(userData, "provider-accounts"),
  );
  await runCauseEffect(accounts.load());
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    providerAccounts: accounts,
    credentials: {
      ...NO_PROVIDER_CREDENTIALS,
      apiKey: (provider) => (provider === "claude" ? key : null),
      accountKeys: { get: () => null, set: () => Effect.void },
      providerEnvironment: (provider) => (provider === "claude" ? variables : {}),
    },
    preferredProvider: "claude",
    offProviders: AGENT_PROVIDERS.filter((provider) => !providers.includes(provider)),
    ...(providerIdleRelease ? { providerIdleRelease } : {}),
  });
  const retryOffers: TurnRetryOffer[] = [];
  agents.on("event", (event) => {
    if (event.type === "error" && event.retry) retryOffers.push(event.retry);
  });
  const signInWaits: string[] = [];
  agents.signInWaits.on("signInWait", () => signInWaits.push("wait"));
  agents.signInWaits.on("signInSettled", () => signInWaits.push("settled"));
  const claude = () => agents.getStatus().providers?.find((row) => row.id === "claude");
  const account = (id: string) => claude()?.accounts?.find((row) => row.id === id);
  const lastFailure = async (agentId: string) =>
    (await runCauseEffect(agents.readConversation(agentId))).messages.findLast(
      ({ itemType }) =>
        itemType === TURN_FAILURE_NOTICE_ITEM_TYPE || itemType?.startsWith(SIGN_IN_FAILURE_ITEM_TYPE_PREFIX),
    )?.text ?? null;
  const send = async (agentId: string, text: string) => {
    const triesBefore = turnsWith("").length;
    const receipt = await runCauseEffect(agents.sendMessage({ agentId, text }));
    const deliveryId = receipt.deliveries.at(-1)?.id;
    assert.ok(deliveryId, `No delivery for "${text}".`);
    const ended = await waitFor(`"${text}" to end`, () => {
      const delivery = mailbox.getDelivery(deliveryId)?.delivery;
      if (delivery?.status === "completed" || delivery?.status === "failed")
        return { status: delivery.status, error: delivery.error ?? null };
      const waits =
        delivery?.status === "queued" &&
        agents.listQueue(agentId).hold?.reason === "sign-in" &&
        turnsWith("").length > triesBefore;
      return waits ? { status: "waiting" as const, error: null } : null;
    });
    const error = ended.status === "waiting" ? await lastFailure(agentId) : ended.error;
    return { deliveryId, status: ended.status, error, turns: turnsWith(text) };
  };
  const statusOf = (deliveryId: string) => mailbox.getDelivery(deliveryId)?.delivery.status;
  const lastNotice = async (agentId: string) =>
    (await runCauseEffect(agents.readConversation(agentId))).messages.findLast(
      (message) => message.itemType === TURN_FAILURE_NOTICE_ITEM_TYPE,
    )?.text;
  const create = async (agentName: string, firstMessage: string, model: string = MODEL) => {
    const agent = await runCauseEffect(
      agents.createAgent({
        name: agentName,
        description: agentName,
        avatarSeed: agentName.toLowerCase(),
        avatarHue: null,
        initialMessage: firstMessage,
        provider: "claude",
        model,
      }),
    );
    await waitFor(`the first turn of ${agentName}`, () => turnsWith(firstMessage).length > 0);
    await waitFor(`${agentName} to be idle`, () =>
      agents
        .listQueue(agent.id)
        .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status)),
    );
    return agent.id;
  };
  return {
    agents,
    store,
    mailbox,
    claude,
    account,
    send,
    statusOf,
    retryOffers,
    signInWaits,
    lastNotice,
    create,
    addPlanAccount: async () => {
      const added = await runCauseEffect(accounts.create("claude"));
      assert.ok(added, "No room for an added account.");
      writeSignIn("rt-added", accounts.home(added));
      return added.id;
    },
    keyRoute: (path: string, body: { provider: string; key?: string }) =>
      callKeyRoute(path, body, agents, {
        status: () => (key ? "saved" : "missing"),
        set: (_provider, value) =>
          Effect.sync(() => {
            key = value;
          }),
        clear: () =>
          Effect.sync(() => {
            key = null;
          }),
      }),
    startHeldTurn: async (agentId: string, text: string) => {
      await rm(heldTurnEnd, { force: true });
      const ended = agents.listQueue(agentId).deliveries.map((delivery) => delivery.id);
      const receipt = await runCauseEffect(agents.sendMessage({ agentId, text }));
      const deliveryId = receipt.deliveries.find((delivery) => !ended.includes(delivery.id))?.id;
      assert.ok(deliveryId, `No delivery for "${text}".`);
      await waitFor(`"${text}" to run`, () => turnsWith(text).length > 0);
      return async () => {
        writeFileSync(heldTurnEnd, "");
        const delivery = await waitFor(`"${text}" to end`, () => {
          const current = mailbox.getDelivery(deliveryId)?.delivery;
          if (current?.status === "completed" || current?.status === "failed") return { status: current.status };
          const waits = current?.status === "queued" && agents.listQueue(agentId).hold?.reason === "sign-in";
          return waits ? { status: "waiting" as const } : null;
        });
        return { deliveryId, status: delivery.status, turns: turnsWith(text) };
      };
    },
    saveKey: (value: string) =>
      runCauseEffect(
        agents.changeProviderCredential("claude", () =>
          Effect.sync(() => {
            key = value;
          }),
        ),
      ),
    starts: () => completeLines(readFileSync(sessionLog, "utf8")).filter(Boolean).length,
    saveVariables: (value: Record<string, string>) => {
      variables = value;
      return runCauseEffect(agents.providerSpawnSettingsChanged("claude"));
    },
    close: async () => {
      await runCauseEffect(agents.stop()).catch(() => {});
      database.close();
    },
  };
}

async function endedPlan() {
  writeSignIn("rt-plan");
  const service = await openService("ended-plan", KEY);
  try {
    await runCauseEffect(service.agents.initialize());
    const own = await service.create("Own", "OWN-FIRST");
    const onKey = await service.create("Keyed", "KEYED-FIRST");
    await useApiKeyAccount(service, onKey);
    const planTurn = await service.send(own, "OWN-ON-PLAN");
    pass(
      "With a plan sign-in, the default account runs without the saved key",
      planTurn.status === "completed" &&
        planTurn.turns.length > 0 &&
        planTurn.turns.every((turn) => turn.key === "absent"),
      planTurn,
    );

    writeSignIn("");
    await runCauseEffect(service.agents.restartProvider("claude"));
    await waitFor(
      "the default account to be signed out and the API key account to stay connected",
      () =>
        service.claude()?.state === "available" &&
        service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "signed-out" &&
        service.account(CLAUDE_API_KEY_ACCOUNT_ID)?.state === "connected",
    );
    pass(
      "After the plan sign-in ended, the default account is signed out and does not use the key",
      service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.usesApiKey === undefined,
      service.claude()?.accounts?.map(({ id, state, usesApiKey }) => ({ id, state, usesApiKey })),
    );
    const stopped = await service.send(own, "OWN-AFTER-END");
    pass(
      "The agent on the default account stops and names the expired sign-in",
      stopped.status === "failed" && stopped.turns.length === 0 && stopped.error === EXPIRED,
      stopped,
    );
    const keyed = await service.send(onKey, "KEYED-AFTER-END");
    pass(
      "The agent on the API key account keeps working on the key",
      keyed.status === "completed" && keyed.turns.length > 0 && keyed.turns.every((turn) => turn.key === "saved"),
      keyed,
    );

    await runCauseEffect(service.agents.signOutProvider("claude"));
    await waitFor(
      "the default account to use the key after Disconnect",
      () => service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.usesApiKey === true,
    );
    const back = await service.send(own, "OWN-AFTER-DISCONNECT");
    pass(
      "After Disconnect, the agent on the default account uses the key",
      back.status === "completed" && back.turns.length > 0 && back.turns.every((turn) => turn.key === "saved"),
      back,
    );
  } finally {
    await service.close();
  }
}

async function localCommandKeepsSignInNotice() {
  writeSignIn("rt-local-command");
  let service = await openService("local-command", null);
  try {
    await runCauseEffect(service.agents.initialize());
    const agent = await service.create("Local", "LOCAL-FIRST");
    const signInNotices = async () =>
      (await runCauseEffect(service.agents.readConversation(agent))).messages.filter(({ itemType }) =>
        itemType?.startsWith(SIGN_IN_FAILURE_ITEM_TYPE_PREFIX),
      ).length;
    writeFileSync(refusalFile, "Failed to authenticate. API Error: 401 OAuth access token is invalid.");
    const refused = await service.send(agent, "LOCAL-REFUSED");
    await runCauseEffect(service.agents.cancelQueuedMessage(agent, refused.deliveryId));
    await service.close();
    service = await openService("local-command", null);
    await runCauseEffect(service.agents.initialize());
    const local = await service.send(agent, "LOCAL-COMMAND");
    const noticesAfterCommand = await signInNotices();
    await rm(refusalFile);
    const works = await service.send(agent, "LOCAL-WORKS");
    const noticesAfterWork = await signInNotices();
    pass(
      "After a restart, a command that Claude Code answers itself keeps the sign-in notice, and an answer removes it",
      local.status === "completed" &&
        noticesAfterCommand === 1 &&
        works.status === "completed" &&
        noticesAfterWork === 0,
      { local, noticesAfterCommand, works, noticesAfterWork },
    );
  } finally {
    await rm(refusalFile, { force: true });
    await service.close();
  }
}

async function scriptMessagesWaitForSignIn() {
  writeSignIn("rt-script");
  let service = await openService("script-messages", null);
  try {
    await runCauseEffect(service.agents.initialize());
    const agentId = await service.create("Bridge", "BRIDGE-FIRST");
    const post = (text: string) =>
      runCauseEffect(service.agents.sendQueuedMessage({ agentId, text, clientMessageId: `automation:${text}` }));
    const statuses = (text: string) =>
      service.agents
        .listQueue(agentId)
        .deliveries.filter((delivery) => delivery.text === text)
        .map((delivery) => delivery.status);

    await service.close();
    writeSignIn("");
    service = await openService("script-messages", null);
    const notices: string[] = [];
    service.agents.signInWaits.on("signInWait", (wait) => notices.push(wait.provider));
    await runCauseEffect(service.agents.initialize());
    const first = await post("SCRIPT-ONE");
    const again = await post("SCRIPT-ONE");
    await post("SCRIPT-TWO");
    const chat = await runCauseEffect(service.agents.sendMessage({ agentId, text: "CHAT-SIGNED-OUT" })).then(
      () => "accepted",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    const { hold } = service.agents.listQueue(agentId);
    pass(
      "Script messages wait for the only provider's sign-in with one notice, and a chat message gets the reason",
      first.messageId === again.messageId &&
        hold?.reason === "sign-in" &&
        notices.join() === "claude" &&
        chat === service.claude()?.message &&
        statuses("CHAT-SIGNED-OUT").length === 0,
      { hold, notices, chat },
    );

    await service.close();
    service = await openService("script-messages", null);
    await runCauseEffect(service.agents.initialize());
    const kept = [statuses("SCRIPT-ONE"), statuses("SCRIPT-TWO")];
    writeSignIn("rt-script-back");
    await runCauseEffect(service.agents.refreshProvider("claude"));
    await waitFor("the script messages to end", () =>
      ["SCRIPT-ONE", "SCRIPT-TWO"].every((text) => statuses(text).join() === "completed"),
    );
    const turns = [turnsWith("SCRIPT-ONE").length, turnsWith("SCRIPT-TWO").length];
    pass(
      "After a restart and a sign-in, each script message runs once",
      kept.flat().join() === "queued,queued" && turns.join() === "1,1",
      { kept, turns },
    );
  } finally {
    await service.close();
  }
}

async function openMcp(service: Service, agentId: string, apiKey?: string) {
  const { agents, mailbox, store } = service;
  const tables = mcpTables(store.sharedRoot);
  const server = new OpenBotMcpServer(store.mcpRoot, {
    agents,
    mailbox,
    turnAnswer: () => null,
    actions: () => actionFixture(agents, tables),
  });
  await Effect.runPromise(server.start());
  const list = () => Effect.runPromise(server.manage({ action: "list" }));
  const created = apiKey
    ? null
    : await Effect.runPromise(
        server.manage({
          action: "create",
          name: "caller",
          agentIds: [agentId],
          actions: ["tasks", "publish", "chats"],
          resourceIds: [],
          runsPerHour: 50,
        }),
      );
  const key = apiKey ?? created?.connection?.apiKey;
  const url = created?.connection?.url ?? (await list()).grants.find((grant) => grant.name === "caller")?.url;
  assert.ok(key && url, "No MCP key.");
  const headers = { authorization: `Bearer ${key}`, accept: "application/json, text/event-stream" };
  const listed = await fetch(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  const ask = /"name":"(ask_[^"]+)"/u.exec(await listed.text())?.[1];
  assert.ok(ask, "No named tool for the agent.");
  const config = mcpServerConfig({
    id: "caller",
    name: "caller",
    url,
    headers: [{ key: "Authorization", value: headers.authorization }],
  });
  return {
    key,
    ask,
    call: async (tool: string, args: Record<string, string>) => {
      const answer = await runCauseEffect(callMcpServerTool(config, tool, args, NO_MCP_TOOL_RUNTIMES));
      if ("error" in answer) throw new Error(answer.error);
      const texts = z
        .array(z.object({ text: z.string() }))
        .parse(answer.result.content)
        .map(({ text }) => text);
      return { failed: answer.result.isError === true, texts, value: answer.result.structuredContent };
    },
    activity: async () => (await list()).activity.map(({ action, outcome }) => `${action}: ${outcome}`),
    stop: () => Effect.runPromise(server.stop()),
  };
}

async function mcpCallsNameTheSignIn() {
  writeSignIn("rt-mcp");
  let service = await openService("mcp-calls", null);
  let mcp: Awaited<ReturnType<typeof openMcp>> | undefined;
  try {
    await runCauseEffect(service.agents.initialize());
    const agentId = await service.create("Shared", "SHARED-FIRST");
    const before = await openMcp(service, agentId);
    mcp = before;
    const { key, ask } = before;
    const started = await before.call("start_task", { agentId, text: "MCP-BEFORE", requestId: "before" });
    const { taskRef } = z.object({ taskRef: z.string() }).parse(started.value);
    await waitFor(
      "the first MCP task to end",
      () => service.mailbox.getDelivery(taskRef)?.delivery.status === "completed",
    );
    await before.stop();
    await service.close();

    writeSignIn("");
    service = await openService("mcp-calls", null);
    await runCauseEffect(service.agents.initialize());
    const signedOut = await openMcp(service, agentId, key);
    mcp = signedOut;
    const calls = [
      [ask, { text: "MCP-ASK", requestId: "ask" }],
      ["start_task", { agentId, text: "MCP-START", requestId: "start" }],
      ["send_task_message", { taskRef, text: "MCP-FOLLOW", requestId: "follow" }],
      ["send_chat_message", { agentId, text: "MCP-CHAT", requestId: "chat" }],
    ] as const;
    const callAll = async () => {
      const answers = [];
      for (const [tool, args] of calls) answers.push(await signedOut.call(tool, args));
      return answers;
    };
    const saved = () =>
      calls.map(
        ([, { text }]) =>
          service.mailbox
            .deliveriesForMember(mcpTaskSenderId(digest(key)))
            .filter(({ id }) => service.mailbox.getDelivery(id)?.delivery.text === text).length,
      );
    const reason = service.claude()?.message ?? "";
    const refused = [...(await callAll()), ...(await callAll())];
    const activity = (await signedOut.activity()).slice(0, refused.length);
    pass(
      "Each MCP task or message to a signed-out agent, also a repeated one, gets the reason and is not saved",
      reason.length > 0 &&
        refused.every(
          ({ failed, texts }) => failed && texts[0] === "provider_unavailable" && texts[1]?.includes(reason),
        ) &&
        activity.every((entry) => entry.endsWith(": provider_unavailable")) &&
        saved().join() === "0,0,0,0",
      { reason, refused, activity, saved: saved() },
    );

    const requests = join(service.store.mcpRoot, "requests");
    await runCauseEffect(
      service.agents.saveMcpServer({
        config: mcpServerConfig({
          id: "",
          name: "secret-app",
          enabled: false,
          url: "https://secret-app.example.invalid/mcp",
          headers: [
            { key: "Authorization", value: reason },
            { key: "X-Private-Folder", value: requests },
          ],
        }),
      }),
    );
    const masked = await signedOut.call("start_task", { agentId, text: "MCP-MASKED", requestId: "masked" });
    pass(
      "The reason of a refused MCP task masks a saved secret",
      masked.texts[0] === "provider_unavailable" && !masked.texts.join().includes(reason),
      masked,
    );

    await chmod(requests, 0o500);
    const logged: string[] = [];
    const stopTee = teeLogLines(["openbot-mcp"], (line) => logged.push(line));
    const unknown = await signedOut.call("start_task", { agentId, text: "MCP-UNKNOWN", requestId: "unknown" });
    stopTee();
    await chmod(requests, 0o700);
    pass(
      "An MCP call that fails for an unknown reason logs the cause and masks a saved secret",
      unknown.texts.join() === "operation_failed" &&
        logged.length === 1 &&
        logged.join().includes("EACCES") &&
        !logged.join().includes(requests),
      { unknown, logged },
    );

    writeSignIn("rt-mcp-back");
    await runCauseEffect(service.agents.refreshProvider("claude"));
    const accepted = await callAll();
    await waitFor("the repeated MCP calls to end", () => calls.every(([, { text }]) => turnsWith(text).length > 0));
    const again = await callAll();
    pass(
      "After the sign-in, the same request IDs run each MCP task or message once",
      [...accepted, ...again].every(({ failed }) => !failed) && saved().join() === "1,1,1,1",
      { accepted, again, saved: saved() },
    );
  } finally {
    await mcp?.stop();
    await service.close();
  }
}

async function firstKeyAfterEndedPlan() {
  writeSignIn("");
  const service = await openService("first-key", null);
  try {
    await runCauseEffect(service.agents.initialize());
    pass("With an ended plan and no key, Claude asks for a sign-in", service.claude()?.state === "sign-in-required", {
      state: service.claude()?.state,
    });
    await service.saveKey(KEY);
    await waitFor("Claude to be available on the first saved key", () => service.claude()?.state === "available");
    await service.create("Fresh", "FRESH-FIRST");
    const turns = turnsWith("FRESH-FIRST");
    pass(
      "The first key that a user saves after an ended plan works for a new agent",
      turns.length > 0 && turns.every((turn) => turn.key === "saved"),
      turns,
    );
  } finally {
    await service.close();
  }
}

async function firstKeyAfterTerminalSignIn() {
  writeSignIn("");
  const service = await openService("terminal-sign-in", null);
  try {
    await runCauseEffect(service.agents.initialize());
    writeSignIn("rt-terminal");
    pass(
      "OpenBot still shows the old signed-out state after a sign-in in a terminal",
      service.claude()?.state === "sign-in-required",
      { state: service.claude()?.state },
    );
    await service.saveKey(KEY);
    await waitFor("Claude to be available after the key save", () => service.claude()?.state === "available");
    pass(
      "A first key keeps a plan sign-in that was made in a terminal",
      readFileSync(join(claudeHome, ".credentials.json"), "utf8").includes("rt-terminal") &&
        service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "connected" &&
        service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.usesApiKey === undefined,
      service.claude()?.accounts?.map(({ id, state, usesApiKey }) => ({ id, state, usesApiKey })),
    );
    await service.create("Terminal", "TERMINAL-FIRST");
    const turns = turnsWith("TERMINAL-FIRST");
    pass(
      "The default account then runs on the plan, not on the key",
      turns.length > 0 && turns.every((turn) => turn.key === "absent"),
      turns,
    );
  } finally {
    await service.close();
  }
}

const TOKEN_REFUSED = "Failed to authenticate. API Error: 401 OAuth access token is invalid.";
const KEY_REFUSED = "Invalid API key · Fix external API key";

type Service = Awaited<ReturnType<typeof openService>>;

const ownRow = (service: Service) => {
  const row = service.account(DEFAULT_PROVIDER_ACCOUNT_ID);
  return { state: row?.state, message: row?.message };
};

const showsRefusal = (service: Service, reason: string) => {
  const row = ownRow(service);
  return service.claude()?.state === "available" && row.state === "error" && row.message === reason;
};

async function restart(service: Service) {
  const starts = service.starts();
  await runCauseEffect(service.agents.restartProvider("claude"));
  await waitFor("Claude to start again", () => service.starts() > starts && service.claude()?.state === "available");
}

async function refusedPlan() {
  writeSignIn("rt-refused");
  const service = await openService("refused-plan", null);
  try {
    await runCauseEffect(service.agents.initialize());
    const agent = await service.create("Refused", "REFUSED-FIRST");
    const signInNotices = async () =>
      (await runCauseEffect(service.agents.readConversation(agent))).messages.filter(({ itemType }) =>
        itemType?.startsWith(SIGN_IN_FAILURE_ITEM_TYPE_PREFIX),
      ).length;
    pass("Before a refusal, the default account is connected", ownRow(service).state === "connected", ownRow(service));

    writeFileSync(refusalFile, TOKEN_REFUSED);
    const refused = await service.send(agent, "REFUSED-PLAN");
    pass(
      "A refused plan sign-in marks the default account, gives the reason and keeps the message",
      refused.status === "waiting" && refused.error === EXPIRED && showsRefusal(service, EXPIRED),
      { refused, row: ownRow(service) },
    );
    pass(
      "The error of a message that waits for the sign-in offers no retry",
      service.retryOffers.length === 0,
      service.retryOffers,
    );
    await restart(service);
    pass(
      "A restart with the same sign-in keeps the mark, also when Claude Code says that it is signed in",
      showsRefusal(service, EXPIRED),
      ownRow(service),
    );
    const again = await service.send(agent, "REFUSED-AGAIN");
    const tries = turnsWith("REFUSED-PLAN").length;
    pass(
      "A new message tries the sign-in again, and both messages wait",
      tries === refused.turns.length + 1 && again.status === "waiting" && again.error === EXPIRED,
      { again, tries },
    );
    for (const { deliveryId } of [refused, again])
      await runCauseEffect(service.agents.cancelQueuedMessage(agent, deliveryId));
    pass(
      "The user can cancel the messages that wait for the sign-in",
      service.agents.listQueue(agent).hold === undefined &&
        [refused, again].every(({ deliveryId }) => service.statusOf(deliveryId) !== "queued"),
      {
        queue: service.agents.listQueue(agent),
        statuses: [refused, again].map((row) => service.statusOf(row.deliveryId)),
      },
    );
    pass(
      "The wait for the sign-in ends when no message waits for it",
      service.signInWaits.at(-1) === "settled",
      service.signInWaits,
    );

    const local = await service.send(agent, "LOCAL-COMMAND");
    pass(
      "A command that Claude Code answers itself keeps the mark",
      local.status === "completed" && showsRefusal(service, EXPIRED),
      { local, row: ownRow(service) },
    );
    const noticesWhileRefused = await signInNotices();
    await rm(refusalFile);
    const works = await service.send(agent, "REFUSED-WORKS");
    pass(
      "A turn that works makes the default account connected again",
      works.status === "completed" && ownRow(service).state === "connected",
      { works, row: ownRow(service) },
    );
    const noticesAfterWork = await signInNotices();
    pass(
      "The chat keeps its sign-in notices while Claude refuses the sign-in, and loses them after a turn that works",
      noticesWhileRefused > 0 && noticesAfterWork === 0,
      { noticesWhileRefused, noticesAfterWork },
    );

    writeFileSync(refusalFile, TOKEN_REFUSED);
    const waitsBefore = service.signInWaits.length;
    const beforeLogin = await service.send(agent, "REFUSED-LOGIN");
    assert.ok(showsRefusal(service, EXPIRED));
    const noticesBeforeLogin = await signInNotices();
    await restart(service);
    pass(
      "A refused sign-in keeps its wait open, also after a restart of Claude Code",
      service.signInWaits.slice(waitsBefore).join() === "wait",
      service.signInWaits.slice(waitsBefore),
    );
    await rm(refusalFile);
    await runCauseEffect(service.agents.connectProvider("claude", async () => {}));
    await waitFor("the new sign-in to end the mark", () => ownRow(service).state === "connected");
    pass(
      "Sign in again ends the mark, also for the same account",
      readFileSync(join(claudeHome, ".credentials.json"), "utf8").includes("rt-login"),
      ownRow(service),
    );
    pass(
      "The new sign-in settles the wait one time",
      service.signInWaits.slice(waitsBefore).join() === "wait,settled",
      service.signInWaits.slice(waitsBefore),
    );
    await waitFor(
      "the message to continue after the sign-in",
      () => service.statusOf(beforeLogin.deliveryId) === "completed",
    );
    pass(
      "After the sign-in, the message that waited runs one time",
      beforeLogin.status === "waiting" && turnsWith("REFUSED-LOGIN").length === beforeLogin.turns.length + 1,
      { beforeLogin, turns: turnsWith("REFUSED-LOGIN") },
    );
    const noticesAfterLogin = await signInNotices();
    pass(
      "A new refusal shows one new sign-in notice, and the answer after the sign-in removes it",
      noticesBeforeLogin === 1 && noticesAfterLogin === 0,
      { noticesBeforeLogin, noticesAfterLogin },
    );

    writeFileSync(refusalFile, TOKEN_REFUSED);
    const beforeLogout = await service.send(agent, "REFUSED-LOGOUT");
    assert.ok(showsRefusal(service, EXPIRED));
    writeSignIn("");
    await runCauseEffect(service.agents.restartProvider("claude"));
    await waitFor("Claude to ask for a sign-in", () => service.claude()?.state === "sign-in-required");
    const failedLogin = async (errors: string) => {
      writeFileSync(loginErrorsFile, errors);
      await runCauseEffect(service.agents.connectProvider("claude", async () => {}));
      await waitFor("the failed sign-in to end", () => service.claude()?.connectionState !== "connecting");
      return service.claude();
    };
    const refusedLogin = await failedLogin(
      "Couldn't log in: Request failed with status code 400, state=e2e-login-state" + "\n",
    );
    const silentLogin = await failedLogin("");
    await rm(loginErrorsFile);
    pass(
      "A failed sign-in shows the reason of Claude Code with no link or state",
      refusedLogin?.state === "sign-in-required" &&
        refusedLogin.message ===
          sourceText("error.provider.acpSignInFailedReason", {
            reason: "Request failed with status code 400, state=[redacted]",
          }) &&
        silentLogin?.message === "OpenBot could not connect Claude. Try again.",
      { refusedLogin, silentLogin },
    );
    await rm(refusalFile);
    writeSignIn("rt-new");
    await runCauseEffect(service.agents.restartProvider("claude")).catch(() => {});
    await waitFor("Claude to be available after a new sign-in", () => service.claude()?.state === "available");
    await waitFor(
      "the message from before the sign-out to complete",
      () => service.statusOf(beforeLogout.deliveryId) === "completed",
    );
    pass(
      "After a sign-out and a new sign-in, the default account has no old mark",
      ownRow(service).state === "connected",
      ownRow(service),
    );

    writeFileSync(refusalFile, TOKEN_REFUSED);
    await service.send(agent, "REFUSED-KEY");
    assert.ok(showsRefusal(service, EXPIRED));
    const starts = service.starts();
    await service.saveKey(KEY);
    await waitFor(
      "Claude to start with the key",
      () => service.starts() > starts && service.claude()?.state === "available",
    );
    pass("A saved key for another account keeps the mark", showsRefusal(service, EXPIRED), ownRow(service));
  } finally {
    await rm(refusalFile, { force: true });
    await service.close();
  }
}

function claudeFolderPathsInTheChat() {
  for (const path of ["~/.claude", "/home/ana/claude", "/Volumes/Work/claude", "C:\\Users\\ana\\.claude"])
    for (const key of ["error.provider.claudeFolderUnavailable", "error.provider.claudeFolderReadOnly"] as const) {
      const shown = userErrorMessage(sourceText(key, { path }), "no reason");
      pass(`The chat shows the full text of ${key} for ${path}`, shown === sourceText(key, { path }), shown);
    }
  const raw = userErrorMessage("Claude failed at C:\\Users\\ana\\.claude", "no reason");
  pass("The chat still hides other text with a path", raw === "no reason", raw);
}

async function brokenClaudeFolder() {
  writeSignIn("rt-folder");
  const service = await openService("broken-folder", null);
  const away = `${claudeHome}-away`;
  const path = { path: claudeHome };
  try {
    await runCauseEffect(service.agents.initialize());
    const agent = await service.create("Folder", "FOLDER-FIRST");
    for (const [variant, refusal] of [
      ["TOKEN", TOKEN_REFUSED],
      ["NOT-LOGGED-IN", "Not logged in · Please run /login"],
    ] as const) {
      await rename(claudeHome, away);
      await symlink(join(root, "drive-not-connected"), claudeHome);
      writeFileSync(refusalFile, refusal);
      const unavailable = await service.send(agent, `FOLDER-UNAVAILABLE-${variant}`);
      const reason = sourceText("error.provider.claudeFolderUnavailable", path);
      pass(
        `A Claude folder on a drive that is not connected is named in the chat and in the account (${variant})`,
        unavailable.status === "failed" &&
          unavailable.error === reason &&
          (await service.lastNotice(agent)) === reason &&
          showsRefusal(service, reason),
        { unavailable, notice: await service.lastNotice(agent), row: ownRow(service) },
      );
      await rm(claudeHome);
      await rename(away, claudeHome);
    }

    writeFileSync(refusalFile, TOKEN_REFUSED);
    await chmod(claudeHome, 0o555);
    const readOnly = await service.send(agent, "FOLDER-READ-ONLY");
    await chmod(claudeHome, 0o755);
    const readOnlyReason = sourceText("error.provider.claudeFolderReadOnly", path);
    pass(
      "A read-only Claude folder is named in the chat and in the account",
      readOnly.error === readOnlyReason &&
        (await service.lastNotice(agent)) === readOnlyReason &&
        showsRefusal(service, readOnlyReason),
      { readOnly, notice: await service.lastNotice(agent), row: ownRow(service) },
    );

    const refused = await service.send(agent, "FOLDER-WORKS-REFUSED");
    pass(
      "With a folder that works, a refused sign-in gives the sign-in reason again",
      refused.error === EXPIRED && showsRefusal(service, EXPIRED),
      { refused, row: ownRow(service) },
    );
    await rm(refusalFile);
    const works = await service.send(agent, "FOLDER-WORKS");
    pass(
      "A turn that works ends the mark of the folder",
      works.status === "completed" && ownRow(service).state === "connected",
      { works, row: ownRow(service) },
    );
  } finally {
    await rm(refusalFile, { force: true });
    await service.close();
  }
}

async function refusedSavedKey() {
  await rm(claudeHome, { recursive: true, force: true });
  mkdirSync(claudeHome, { recursive: true });
  const service = await openService("refused-saved-key", KEY);
  try {
    await runCauseEffect(service.agents.initialize());
    const agent = await service.create("Saved", "SAVED-KEY-FIRST");
    writeFileSync(refusalFile, KEY_REFUSED);
    await service.send(agent, "SAVED-KEY-REFUSED");
    pass(
      "A refused saved key marks the default account that runs on it",
      showsRefusal(service, sourceText("error.provider.accountKeySignedOut", { provider: "Claude" })),
      ownRow(service),
    );
    await service.saveKey(`${KEY}-new`);
    await waitFor("Claude to be available on the new key", () => service.claude()?.state === "available");
    pass("A new key ends the mark", ownRow(service).state === "connected", ownRow(service));
  } finally {
    await rm(refusalFile, { force: true });
    await service.close();
  }
}

async function refusedCredential(
  name: string,
  variable: string,
  refusal: string,
  reason: "error.provider.claudeEnvTokenRefused" | "error.provider.claudeExternalApiKeyRefused",
) {
  process.env[variable] = "e2e-host-credential";
  const service = await openService(name, null);
  try {
    await runCauseEffect(service.agents.initialize());
    const agent = await service.create(name, `${name}-FIRST`);
    writeFileSync(refusalFile, refusal);
    await service.send(agent, `${name}-REFUSED`);
    pass(`A refused ${variable} of the host is named`, showsRefusal(service, sourceText(reason)), ownRow(service));
    await rm(refusalFile);
    await service.send(agent, `${name}-WORKS`);
    pass(`A turn that works ends the mark of ${variable}`, ownRow(service).state === "connected", ownRow(service));
  } finally {
    delete process.env[variable];
    await rm(refusalFile, { force: true });
    await service.close();
  }
}

async function refusedTokenSetting() {
  writeSignIn("rt-setting");
  const service = await openService("token-setting", null, { CLAUDE_CODE_OAUTH_TOKEN: "e2e-setting-token" });
  try {
    await runCauseEffect(service.agents.initialize());
    const agent = await service.create("Setting", "SETTING-FIRST");
    writeFileSync(refusalFile, TOKEN_REFUSED);
    await service.send(agent, "SETTING-REFUSED");
    const reason = sourceText("error.provider.claudeEnvTokenRefusedSetting");
    pass("A refused token of the Environment section is named", showsRefusal(service, reason), ownRow(service));
    const starts = service.starts();
    await runCauseEffect(service.agents.connectProvider("claude", async () => {}));
    await waitFor(
      "the sign-in to end",
      () => service.starts() > starts && service.claude()?.connectionState !== "connecting",
    );
    pass(
      "A new sign-in does not hide a refused token, because the token still runs",
      readFileSync(join(claudeHome, ".credentials.json"), "utf8").includes("rt-login") && showsRefusal(service, reason),
      ownRow(service),
    );
    await service.saveVariables({ CLAUDE_CODE_OAUTH_TOKEN: "e2e-setting-token", OTHER: "1" });
    pass("A change of another variable keeps the mark", showsRefusal(service, reason), ownRow(service));
    await service.saveVariables({});
    pass("Removal of the token ends the mark", ownRow(service).state === "connected", ownRow(service));
  } finally {
    await rm(refusalFile, { force: true });
    await service.close();
  }
}

async function refusedSettingsFile() {
  for (const [variable, named] of [
    ["CLAUDE_CODE_OAUTH_TOKEN", true],
    ["ANTHROPIC_AUTH_TOKEN", false],
  ] as const) {
    writeFileSync(join(claudeHome, "settings.json"), JSON.stringify({ env: { [variable]: "e2e-file-token" } }));
    const service = await openService(`settings-file-${variable}`, null);
    try {
      await runCauseEffect(service.agents.initialize());
      const agent = await service.create("File", `${variable}-FILE-FIRST`);
      writeFileSync(refusalFile, TOKEN_REFUSED);
      await service.send(agent, `${variable}-FILE-REFUSED`);
      pass(
        named
          ? "A refused token of the Claude Code settings is named"
          : "A refused ANTHROPIC_AUTH_TOKEN is not named as another token",
        named
          ? showsRefusal(service, sourceText("error.provider.claudeEnvTokenRefused"))
          : ownRow(service).state === "connected",
        ownRow(service),
      );
    } finally {
      await rm(join(claudeHome, "settings.json"), { force: true });
      await rm(refusalFile, { force: true });
      await service.close();
    }
  }
}

async function otherRefusals() {
  writeSignIn("rt-other");
  const service = await openService("other-refusals", null);
  try {
    await runCauseEffect(service.agents.initialize());
    const agent = await service.create("Other", "OTHER-FIRST");
    writeFileSync(refusalFile, "Failed to authenticate. API Error: 403 Request not allowed");
    const denied = await service.send(agent, "OTHER-DENIED");
    pass(
      "A 403 access refusal does not mark the default account",
      denied.status === "failed" && ownRow(service).state === "connected",
      { denied, row: ownRow(service) },
    );
  } finally {
    await rm(refusalFile, { force: true });
    await service.close();
  }
  process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
  const custom = await openService("custom-address", null);
  try {
    await runCauseEffect(custom.agents.initialize());
    const agent = await custom.create("Custom", "CUSTOM-FIRST");
    writeFileSync(refusalFile, TOKEN_REFUSED);
    const refused = await custom.send(agent, "CUSTOM-REFUSED");
    pass(
      "A refusal of a custom API address does not mark the default account",
      refused.status === "failed" && ownRow(custom).state === "connected",
      { refused, row: ownRow(custom) },
    );
  } finally {
    delete process.env.ANTHROPIC_BASE_URL;
    await rm(refusalFile, { force: true });
    await custom.close();
  }
}

const SONNET = "claude-sonnet-5-6";
const OLDER_SONNET = "claude-sonnet-5-5";
const OPUS = "claude-opus-5-6";
const OLDER_OPUS = "claude-opus-5-5";
const HAIKU = "claude-haiku-5-5";

interface ServedAccount {
  readonly apiProvider: string;
  readonly subscriptionType?: string;
}

const FIRST_PARTY_ACCOUNT: ServedAccount = { apiProvider: "firstParty" };
const PRO_ACCOUNT: ServedAccount = { ...FIRST_PARTY_ACCOUNT, subscriptionType: "Claude Pro" };

const servedModels = (ids: readonly string[]) =>
  ids.map((id) => ({
    value: id,
    resolvedModel: id,
    displayName: id,
    description: "",
    supportsEffort: true,
    supportedEffortLevels: ["low", "medium", "high"],
  }));

function serve(account: ServedAccount, ids: readonly string[], refused?: string) {
  writeFileSync(servedFile, JSON.stringify({ answer: { models: servedModels(ids), account }, refused }));
}

const claudeModels = (service: Service) =>
  service.agents
    .listModels()
    .filter((model) => model.provider === "claude")
    .map((model) => model.id)
    .sort();

async function listsModels(label: string, service: Service, expected: readonly string[]) {
  const wanted = expected.toSorted().join();
  await waitFor(label, () => claudeModels(service).join() === wanted).catch(() => {});
  pass(label, claudeModels(service).join() === wanted, claudeModels(service));
}

async function opusOnPlan(plan: "Pro" | "Max" | "Ultra") {
  const account = { ...FIRST_PARTY_ACCOUNT, subscriptionType: `Claude ${plan}` };
  const mark = plan.toUpperCase();
  const profile = `${plan.toLowerCase()}-plan`;
  writeSignIn(`rt-${profile}`);
  serve(account, [SONNET, OLDER_SONNET, HAIKU]);
  let service = await openService(profile, null);
  try {
    await runCauseEffect(service.agents.initialize());
    await listsModels(`A ${plan} plan with no Opus in Claude's list still offers Opus`, service, [
      SONNET,
      OLDER_SONNET,
      HAIKU,
      OPUS,
      OLDER_OPUS,
    ]);
    const agentId = await service.create("Opus", `${mark}-OPUS-FIRST`, OPUS);
    const other = await service.create("Older", `${mark}-OLDER-FIRST`, OLDER_OPUS);
    const turns = [turnsWith(`${mark}-OPUS-FIRST`), turnsWith(`${mark}-OLDER-FIRST`)].map((own) =>
      own.map((turn) => turn.model),
    );
    pass(`${plan}: an agent on an offered Opus runs on it`, turns.flat().join() === [OPUS, OLDER_OPUS].join(), turns);

    await service.close();
    service = await openService(profile, null);
    await runCauseEffect(service.agents.initialize());
    await runCauseEffect(service.agents.restartProvider("claude"));
    const afterRestart = await service.send(agentId, `${mark}-OPUS-RESTART`);
    const saved = () => [agentId, other].map((id) => service.store.get(id)?.model);
    pass(
      `${plan}: the agents stay on Opus after a restart`,
      afterRestart.turns.map((turn) => turn.model).join() === OPUS && saved().join() === [OPUS, OLDER_OPUS].join(),
      { turns: afterRestart.turns, saved: saved() },
    );

    serve(account, [SONNET, OLDER_SONNET, HAIKU], OPUS);
    const refusals = [
      await service.send(agentId, `${mark}-OPUS-REFUSED-ONE`),
      await service.send(agentId, `${mark}-OPUS-REFUSED-TWO`),
      await service.send(agentId, `${mark}-OPUS-REFUSED-THREE`),
    ];
    pass(
      `${plan}: when Claude refuses Opus, the message shows the reason and the agent does not go to another model`,
      refusals.every(({ status }) => status === "failed") &&
        refusals.some(({ error }) => error?.includes("may not have access")) &&
        saved().join() === [OPUS, OLDER_OPUS].join(),
      { refusals, saved: saved() },
    );
    serve(account, [SONNET, OLDER_SONNET, HAIKU]);
  } finally {
    await service.close();
    await rm(servedFile, { force: true });
  }
}

async function plansWithTheirOwnList() {
  writeSignIn("rt-own-list");
  const settingsFile = join(claudeHome, "settings.json");
  const cases: { name: string; account: ServedAccount; ids: string[]; settings?: object; address?: string }[] = [
    { name: "a Team plan", account: { ...FIRST_PARTY_ACCOUNT, subscriptionType: "Claude Team" }, ids: [SONNET, HAIKU] },
    {
      name: "an Enterprise plan",
      account: { ...FIRST_PARTY_ACCOUNT, subscriptionType: "Claude Enterprise" },
      ids: [SONNET, HAIKU],
    },
    { name: "an account with no plan", account: FIRST_PARTY_ACCOUNT, ids: [SONNET, HAIKU] },
    { name: "Bedrock", account: { ...PRO_ACCOUNT, apiProvider: "bedrock" }, ids: [SONNET, HAIKU] },
    { name: "a Pro plan whose list has an Opus model", account: PRO_ACCOUNT, ids: [SONNET, OLDER_OPUS] },
    { name: "a Pro plan with no known Sonnet model", account: PRO_ACCOUNT, ids: [HAIKU] },
    { name: "another API address", account: PRO_ACCOUNT, ids: [SONNET, HAIKU], address: "http://127.0.0.1:9" },
    {
      name: "another API address in the Claude settings",
      account: PRO_ACCOUNT,
      ids: [SONNET, HAIKU],
      settings: { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:9" } },
    },
    {
      name: "a model limit in the Claude settings",
      account: PRO_ACCOUNT,
      ids: [SONNET, HAIKU],
      settings: { availableModels: ["sonnet", "haiku"] },
    },
  ];
  for (const [index, { name, account, ids, settings, address }] of cases.entries()) {
    serve(account, ids);
    if (settings) writeFileSync(settingsFile, JSON.stringify(settings));
    if (address) process.env.ANTHROPIC_BASE_URL = address;
    const service = await openService(`own-list-${index}`, null);
    try {
      await runCauseEffect(service.agents.initialize());
      await listsModels(`OpenBot adds no model for ${name}`, service, ids);
    } finally {
      delete process.env.ANTHROPIC_BASE_URL;
      await service.close();
      await rm(settingsFile, { force: true });
      await rm(servedFile, { force: true });
    }
  }
}

type AccountLists = { own: readonly string[]; added: readonly string[] };

function serveAccounts(versions: Record<string, AccountLists>, addedFails?: string) {
  const account = { ...FIRST_PARTY_ACCOUNT, subscriptionType: "Claude Max" };
  const answers = Object.fromEntries(
    Object.entries(versions).map(([version, { own, added }]) => [
      version,
      { own: { models: servedModels(own), account }, added: { models: servedModels(added), account } },
    ]),
  );
  writeFileSync(servedFile, JSON.stringify({ answers, addedFails }));
}

function listedAccounts(service: Service, query?: string) {
  const { agents } = service;
  const providers = agents.getStatus().providers ?? [];
  return listModelsPayload(
    agents.listModels(),
    "claude",
    (provider) => providers.find((row) => row.id === provider)?.accounts,
    providers,
    { provider: "claude", query },
  ).providers[0];
}

async function addedAccountModels() {
  const version = "2.1.354";
  const newVersion = "2.1.355";
  const newestVersion = "2.1.356";
  const older = [OLDER_OPUS, OLDER_SONNET, HAIKU];
  const newer = [OPUS, SONNET, HAIKU];
  const oldLists = { own: older, added: older };
  writeSignIn("rt-lists");
  serveAccounts({ [version]: oldLists });
  const service = await openService("added-lists", null, {}, { afterMs: Number.MAX_SAFE_INTEGER, checkMs: 100 });
  const realNow = Date.now;
  let skewMs = 0;
  try {
    Date.now = () => realNow() + skewMs;
    const added = await service.addPlanAccount();
    await runCauseEffect(service.agents.initialize());
    await waitFor("the added account to list its models", () => service.account(added)?.models !== undefined);
    const agentId = await service.create("Added", "ADDED-FIRST", OLDER_OPUS);
    const choose = (model: string) =>
      runCauseEffect(service.agents.updateAgent({ agentId, providerAccountId: added, provider: "claude", model }));
    await choose(OLDER_OPUS);
    await service.send(agentId, "ADDED-OLD-VERSION");
    const update = async (to: string) => {
      const updated = join(root, `claude-${to}`);
      await writeFile(updated, FAKE_CLAUDE.replace(`VERSION = "${version}"`, `VERSION = "${to}"`));
      await chmod(updated, 0o755);
      await runCauseEffect(
        service.agents.updateProviderCli(
          "claude",
          () => Effect.succeed(updated),
          new AbortController().signal,
          () => {},
        ),
      );
    };
    const rowOf = (query?: string) => listedAccounts(service, query)?.accounts?.find(({ id }) => id === added);
    const extraOpus = () => (rowOf("opus")?.models ?? []).map(({ id }) => id).join();
    const rowBecomes = async (label: string, opus: string) => {
      await waitFor(
        label,
        () =>
          service.account(added)?.state === "connected" && extraOpus() === opus && claudeModels(service).includes(OPUS),
        5_000,
      ).catch(() => {});
      pass(label, extraOpus() === opus && claudeModels(service).includes(OPUS), listedAccounts(service, "opus"));
    };

    serveAccounts({ [version]: oldLists, [newVersion]: { own: newer, added: newer } });
    await restart(service);
    pass(
      "A restart on the same version less than 5 minutes after the check does not check the added account again",
      service.account(added)?.state === "connected",
      service.account(added)?.state,
    );
    delete process.env.OPENBOT_CLAUDE_PATH;
    await update(newVersion);
    pass("Claude runs on the new version", service.claude()?.version === newVersion, service.claude()?.version);
    await rowBecomes("After an update less than 5 minutes after the check, the added account has the new models", "");
    pass(
      "list_models says that an account row leaves out the provider's own models",
      listedAccounts(service)?.accountsNote !== undefined && rowOf()?.modelsNotRead === undefined,
      listedAccounts(service),
    );

    await choose(OPUS);
    await service.send(agentId, "ADDED-NEW-VERSION");
    const reread = async (addedIds: readonly string[]) => {
      serveAccounts({ [newVersion]: { own: newer, added: addedIds } });
      const starts = service.starts();
      skewMs += 11 * 60_000;
      await waitFor("the timed read of both accounts", () => service.starts() >= starts + 2, 5_000).catch(() => {});
    };
    await reread([...newer, OLDER_OPUS]);
    await rowBecomes("The timed read adds a model that only the added account has", OLDER_OPUS);
    await reread([]);
    await rowBecomes("An empty timed read keeps the last models of the added account", OLDER_OPUS);
    await reread(newer);
    await rowBecomes("The timed read removes a model that the added account lost", "");
    await reread(older);
    await rowBecomes("The timed read shows an account that has only older models", OLDER_OPUS);
    const { model } = service.store.get(agentId) ?? {};
    pass("A timed read without the model of an agent does not move the agent", model === OPUS, model);
    const missing = () => service.account(added)?.missingModels?.toSorted().join();
    pass(
      "The account names the provider's models that it does not list",
      missing() === [OPUS, SONNET].toSorted().join(),
      {
        account: service.account(added)?.missingModels,
        tool: rowOf()?.missingModels,
      },
    );
    const refused = (chosen: string) =>
      choose(chosen).then(
        () => false,
        (error) => String(error).includes(chosen),
      );
    pass("The account refuses a new choice of a model that it does not list", await refused(SONNET), "accepted");
    await choose(OPUS);
    const kept = service.store.get(agentId);
    pass("The agent can keep its model", kept?.model === OPUS && kept.providerAccountId === added, kept?.model);
    const ownId = await service.create("Own", "ADDED-OWN", SONNET);
    await runCauseEffect(service.agents.updateAgent({ agentId: ownId, providerAccountId: added }));
    const moved = service.store.get(ownId);
    pass(
      "A move of only the account gives the agent a model that the account lists",
      moved?.providerAccountId === added && older.includes(moved.model),
      moved?.model,
    );
    const start = (model: string) =>
      runCauseEffect(
        service.agents.startTask({ agentId, text: "ADDED-THREAD", model: { provider: "claude", model } }),
      ).then(
        () => "accepted",
        (error) => String(error),
      );
    const thread = await start(SONNET);
    pass(
      "A thread on the account refuses a model that it does not list",
      thread.includes(sourceText("error.agent.modelUnavailable")),
      thread,
    );
    const ownThread = await start(OPUS);
    pass("A thread can use the model that the agent has already", ownThread === "accepted", ownThread);
    await runCauseEffect(service.agents.setProviderAccountPool("claude", true, [DEFAULT_PROVIDER_ACCOUNT_ID]));
    const { model: beforePool } = service.store.get(ownId) ?? {};
    const pooled = await runCauseEffect(
      service.agents.updateAgent({ agentId: ownId, provider: "claude", model: SONNET }),
    ).then(
      () => "accepted",
      (error) => String(error),
    );
    pass(
      "A pool in which no account lists the model refuses it",
      pooled.includes(SONNET) && service.store.get(ownId)?.model === beforePool,
      pooled,
    );
    await runCauseEffect(service.agents.setProviderAccountPool("claude", false, []));
    const releasedSave = (input: { model?: string; providerAccountId?: string }) =>
      runCauseEffect(service.agents.updateAgent({ agentId: ownId, ...input }, undefined, false));
    await releasedSave({ model: SONNET });
    await releasedSave({ providerAccountId: DEFAULT_PROVIDER_ACCOUNT_ID });
    const saved = service.store.get(ownId);
    pass(
      "A released phone can save a model of the first account and then the account",
      saved?.model === SONNET &&
        (saved.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID) === DEFAULT_PROVIDER_ACCOUNT_ID,
      saved,
    );
    const spentId = await service.create("Spent", "ADDED-SPENT-FIRST", OPUS);
    const servedLists = readFileSync(servedFile, "utf8");
    writeFileSync(servedFile, JSON.stringify({ ...JSON.parse(servedLists), refusalError: "rate_limit" }));
    writeFileSync(refusalFile, "You've hit your session limit · resets 5pm (UTC)");
    await runCauseEffect(service.agents.sendMessage({ agentId: spentId, text: "ADDED-SPENT" }));
    const spent = () =>
      service.agents.getRuntimeSnapshot().usageLimits?.some((limit) => limit.agentId === spentId) === true;
    await waitFor("the first account to reach its limit", spent);
    await rm(refusalFile, { force: true });
    writeFileSync(servedFile, servedLists);
    await runCauseEffect(service.agents.updateAgent({ agentId: ownId, providerAccountId: added }));
    await runCauseEffect(service.agents.setProviderAccountPool("claude", true, []));
    const waiting = await runCauseEffect(
      service.agents.updateAgent({ agentId: ownId, provider: "claude", model: OPUS }),
    ).then(
      ({ model, providerAccountId }) => `${model} on ${providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID}`,
      (error) => String(error),
    );
    pass(
      "A pool gives a model of the first account to that account also at its usage limit",
      waiting === `${OPUS} on ${DEFAULT_PROVIDER_ACCOUNT_ID}`,
      waiting,
    );
    await runCauseEffect(service.agents.setProviderAccountPool("claude", false, []));

    const newestLists = { [newestVersion]: { own: newer, added: newer } };
    serveAccounts(newestLists, newestVersion);
    await update(newestVersion);
    await rowBecomes("An update whose check gets no list keeps the last models of the added account", OLDER_OPUS);
    serveAccounts(newestLists);
    await restart(service);
    await rowBecomes("The next start checks the added account again after a check with no list", "");
  } finally {
    Date.now = realNow;
    process.env.OPENBOT_CLAUDE_PATH = executable;
    await service.close();
    await rm(servedFile, { force: true });
  }
}

async function threadModelOnPoolAccount() {
  const newer = [OPUS, HAIKU];
  const cases = [
    { name: "pool-signed-out", state: "is signed out", own: newer, signsOut: true },
    { name: "pool-older-list", state: "does not list the model", own: [OLDER_OPUS, HAIKU], signsOut: false },
  ];
  for (const { name, state, own, signsOut } of cases) {
    writeSignIn(`rt-${name}`);
    serveAccounts({ "2.1.354": { own, added: newer } });
    const service = await openService(name, null, {}, { afterMs: Number.MAX_SAFE_INTEGER, checkMs: 100 });
    const { agents } = service;
    try {
      const added = await service.addPlanAccount();
      await runCauseEffect(agents.initialize());
      await waitFor("the added account to connect", () => service.account(added)?.state === "connected");
      const agentId = await service.create("Pool", `POOL-FIRST-${name}`, HAIKU);
      const { id: taskId } = await runCauseEffect(agents.startTask({ agentId, text: `POOL-THREAD-${name}` }));
      await waitFor("the thread to start", () => turnsWith(`POOL-THREAD-${name}`).length > 0);
      if (signsOut) {
        await rm(join(claudeHome, ".credentials.json"), { force: true });
        await restart(service);
        await waitFor(
          "only the added account to be connected",
          () =>
            service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "signed-out" &&
            service.account(added)?.state === "connected",
        );
      }
      const picked = { provider: "claude" as const, model: OPUS, providerAccountId: DEFAULT_PROVIDER_ACCOUNT_ID };
      const choose = (model: string) => {
        try {
          return agents.setTaskModel({ agentId, taskId, model: { ...picked, model } })?.providerAccountId;
        } catch (error) {
          return userErrorMessage(error, "no reason");
        }
      };
      const refused = sourceText("error.agent.modelUnavailable");
      const withoutPool = choose(OPUS);
      pass(`With no pool, a thread refuses a model when its account ${state}`, withoutPool === refused, withoutPool);
      await runCauseEffect(agents.setProviderAccountPool("claude", true, [added]));
      const leftOut = choose(OPUS);
      pass(`A thread uses no account that the pool leaves out when the first ${state}`, leftOut === refused, leftOut);
      await runCauseEffect(agents.setProviderAccountPool("claude", true, []));
      const unlisted = choose("claude-opus-0-0");
      pass(`A thread refuses a model of no pool account when the first ${state}`, unlisted === refused, unlisted);
      const pooled = choose(OPUS);
      pass(`A thread takes a pool account that has the model when the first ${state}`, pooled === added, pooled);
      const { id: routineId } = agents.createRoutine({
        agentId,
        name: "Pool",
        instruction: "Check for changes.",
        active: true,
        timezone: "UTC",
        schedule: { kind: "daily", time: "03:00" },
      });
      const routine = agents.setRoutineModel({ agentId, routineId, model: picked })?.providerAccountId;
      pass(`A routine takes a pool account that has the model when the first ${state}`, routine === added, routine);
      const turnInThread = async (text: string) => {
        await waitFor(
          "the thread to be idle",
          () => agents.listTasks(agentId).tasks.find(({ id }) => id === taskId)?.state === "idle",
        );
        await runCauseEffect(agents.sendMessage({ agentId, taskId, text }));
        const { model, account } = await waitFor(`"${text}" to run`, () => turnsWith(text).at(-1));
        return { model, account };
      };
      const inPool = await turnInThread(`POOL-ON-${name}`);
      pass(
        `The thread runs the model on that account when the first ${state}`,
        inPool.model === OPUS && inPool.account === "added",
        inPool,
      );
      await runCauseEffect(agents.setProviderAccountPool("claude", false, []));
      const afterPool = await turnInThread(`POOL-OFF-${name}`);
      pass(
        `The thread keeps the model and the account with the pool off when the first ${state}`,
        afterPool.model === OPUS && afterPool.account === "added",
        afterPool,
      );
    } finally {
      await service.close();
      await rm(servedFile, { force: true });
    }
  }
}

const codexAnswers = () =>
  readJsonLines<unknown>(codexLog)
    .map((entry) => JSON.stringify(entry))
    .filter((line) => line.includes("preferredProvider"));

async function callAgentTool(service: Service, agentId: string, name: string, args: DynamicRecord) {
  await rm(toolAnswerFile, { force: true });
  writeFileSync(
    toolCallFile,
    JSON.stringify({ name: "tool_call", arguments: { name: `openbot.${name}`, arguments: args } }),
  );
  await service.send(agentId, "TOOL-CALL");
  return readFileSync(toolAnswerFile, "utf8");
}

const CODEX_MODEL = "gpt-6-luna";

async function startTaskFromCodex(service: Service, agentId: string, brief: string, args: DynamicRecord) {
  const answers = () =>
    readJsonLines<unknown>(codexLog)
      .map((entry) => JSON.stringify(entry))
      .filter((line) => line.includes("contentItems"));
  const answered = answers().length;
  const call = JSON.stringify({ __tool: "start_task", title: brief, brief, ...args });
  await runCauseEffect(service.agents.sendMessage({ agentId, text: `CODEX-CALL <<ARGS${call}ARGS>>` }));
  return waitFor("the answer of start_task", () => answers()[answered]);
}

async function codexCaller(service: Service, firstMessage: string) {
  await waitFor("Codex to list its model", () => service.agents.listModels().some(({ id }) => id === CODEX_MODEL));
  const caller = await runCauseEffect(
    service.agents.createAgent({
      name: "Caller",
      description: "Caller",
      avatarSeed: "caller",
      avatarHue: null,
      initialMessage: firstMessage,
      provider: "codex",
      model: CODEX_MODEL,
    }),
  );
  return caller.id;
}

async function startTaskOnNamedAccount() {
  const version = "2.1.354";
  const newer = [OPUS, HAIKU];
  const cases = [
    { name: "task-older-list", state: "does not list the model", own: [OLDER_OPUS, HAIKU], signsOut: false },
    { name: "task-signed-out", state: "is signed out", own: newer, signsOut: true },
  ];
  await writeFile(
    codexExecutable,
    fakeCodexProgram({
      logPath: codexLog,
      callMark: "CODEX-CALL",
      models: [{ model: CODEX_MODEL, displayName: "Luna" }],
    }),
    { mode: 0o755 },
  );
  for (const { name, state, own, signsOut } of cases) {
    writeSignIn(`rt-${name}`);
    serveAccounts({ [version]: { own, added: newer } });
    const idleRelease = { afterMs: Number.MAX_SAFE_INTEGER, checkMs: 100 };
    const service = await openService(name, null, {}, idleRelease, ["claude", "codex"]);
    const { agents } = service;
    try {
      const added = await service.addPlanAccount();
      await runCauseEffect(agents.initialize());
      await waitFor("the added account to connect", () => service.account(added)?.state === "connected");
      if (!own.includes(OPUS))
        await waitFor("the added account to list the model", () =>
          service.account(added)?.models?.some(({ id }) => id === OPUS),
        );
      const agentId = await codexCaller(service, `CODEX-FIRST-${name}`);
      if (signsOut) {
        await rm(join(claudeHome, ".credentials.json"), { force: true });
        await restart(service);
        await waitFor(
          "only the added account to be connected",
          () =>
            service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "signed-out" &&
            service.account(added)?.state === "connected",
        );
      }
      const startTask = (brief: string, args: DynamicRecord) => startTaskFromCodex(service, agentId, brief, args);
      const request = { provider: "claude", model: OPUS, reasoningEffort: "high" };
      const unnamed = await startTask(`TASK-UNNAMED-${name}`, request);
      pass(
        `start_task names the connected account that has the model when the default account ${state}`,
        unnamed.includes(`claude (${added})`) && agents.listTasks(agentId).tasks.length === 0,
        unnamed,
      );
      const unlisted = await startTask(`TASK-UNLISTED-${name}`, { ...request, model: "claude-opus-0-0" });
      pass(
        `start_task names no account for a model that no account has when the default account ${state}`,
        unlisted.includes("claude-opus-0-0") && !unlisted.includes(added),
        unlisted,
      );
      const unknown = await startTask(`TASK-UNKNOWN-${name}`, { ...request, providerAccountId: "a0000000000000000" });
      pass(
        `start_task refuses an account that is not there when the default account ${state}`,
        unknown.includes(sourceText("error.provider.accountNotFound", { provider: "Claude" })),
        unknown,
      );
      const malformed = await startTask(`TASK-MALFORMED-${name}`, { ...request, providerAccountId: "not an id" });
      pass(
        `start_task says how to get an account id when the default account ${state}`,
        malformed.includes("Use an account id from list_models."),
        malformed,
      );
      const refused = await startTask(`TASK-DEFAULT-${name}`, {
        ...request,
        providerAccountId: DEFAULT_PROVIDER_ACCOUNT_ID,
      });
      pass(
        `start_task keeps to the named default account and names the other one when it ${state}`,
        refused.includes(`claude (${added})`) && agents.listTasks(agentId).tasks.length === 0,
        refused,
      );
      await runCauseEffect(agents.setProviderAccountPool("claude", true, [added]));
      const leftOut = await startTask(`TASK-LEFT-OUT-${name}`, request);
      pass(
        `start_task does not name an account that the pool leaves out when the default account ${state}`,
        leftOut.includes('"success":false') && !leftOut.includes(added),
        leftOut,
      );
      await runCauseEffect(agents.setProviderAccountPool("claude", false, []));
      const brief = `TASK-NAMED-${name}`;
      const named = await startTask(brief, { ...request, providerAccountId: added });
      const turn = await waitFor("the task to run", () => turnsWith(brief).at(-1)).catch(() => null);
      pass(
        `start_task runs the task on the named account when the default account ${state}`,
        turn?.model === OPUS && turn.account === "added",
        { named, turn },
      );
    } finally {
      await service.close();
      await rm(servedFile, { force: true });
    }
  }
  writeSignIn("");
  serveAccounts({ [version]: { own: newer, added: newer } });
  const idleRelease = { afterMs: Number.MAX_SAFE_INTEGER, checkMs: 100 };
  const service = await openService("task-key-account", KEY, {}, idleRelease, ["claude", "codex"]);
  try {
    const added = await service.addPlanAccount();
    await runCauseEffect(service.agents.initialize());
    await runCauseEffect(service.agents.signOutProvider("claude"));
    await waitFor(
      "the default account to use the key and the added account to connect",
      () =>
        service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.usesApiKey === true &&
        service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "connected" &&
        service.account(added)?.state === "connected",
    );
    const agentId = await codexCaller(service, "CODEX-FIRST-task-key-account");
    const request = { provider: "claude", model: OPUS, reasoningEffort: "ultra" };
    const refused = await startTaskFromCodex(service, agentId, "TASK-EFFORT", request);
    pass(
      "start_task names no other account for an effort that the model of an API key account does not have",
      refused.includes("ultra") && !refused.includes(added),
      refused,
    );
  } finally {
    await service.close();
    await rm(servedFile, { force: true });
  }
}

async function programReplacedOutsideOpenBot() {
  const version = "2.1.354";
  const older = [OLDER_OPUS, OLDER_SONNET, HAIKU];
  const newer = [OPUS, SONNET, HAIKU];
  const newest = [...newer, "claude-opus-5-7"];
  const lists = (ids: readonly string[]) => ({ own: ids, added: ids });
  const replaceProgram = async (body: string) => {
    const next = `${executable}-next`;
    await writeFile(next, body, { mode: 0o755 });
    await rename(next, executable);
  };
  const program = (to: string) => FAKE_CLAUDE.replace(`VERSION = "${version}"`, `VERSION = "${to}"`);
  writeSignIn("rt-replaced");
  serveAccounts({ [version]: lists(older), "2.1.355": lists(newer), "2.1.356": lists(newest) });
  const idleRelease = { afterMs: Number.MAX_SAFE_INTEGER, checkMs: 100 };
  const service = await openService("replaced-program", null, {}, idleRelease, ["claude", "codex"]);
  const realNow = Date.now;
  await writeFile(
    codexExecutable,
    fakeCodexProgram({
      logPath: codexLog,
      callMark: "CODEX-CALL",
      models: [{ model: CODEX_MODEL, displayName: "Luna" }],
    }),
    { mode: 0o755 },
  );
  try {
    const added = await service.addPlanAccount();
    await runCauseEffect(service.agents.initialize());
    await waitFor("the added account to list its models", () => service.account(added)?.models !== undefined);
    const own = await service.create("Own", "REPLACED-OWN", OLDER_OPUS);
    const other = await service.create("Other", "REPLACED-OTHER", OLDER_OPUS);
    await runCauseEffect(
      service.agents.updateAgent({
        agentId: other,
        providerAccountId: added,
        provider: "claude",
        model: OLDER_OPUS,
      }),
    );
    await service.send(other, "REPLACED-ADDED");
    const listModels = () => callAgentTool(service, own, "list_models", { provider: "claude" });
    await waitFor("Codex to list its model", () => service.agents.listModels().some(({ id }) => id === CODEX_MODEL));
    const caller = await runCauseEffect(
      service.agents.createAgent({
        name: "Caller",
        description: "Caller",
        avatarSeed: "caller",
        avatarHue: null,
        initialMessage: "CODEX-FIRST",
        provider: "codex",
        model: CODEX_MODEL,
      }),
    );
    const listModelsFromCodex = async () => {
      const answered = codexAnswers().length;
      const call = JSON.stringify({ __tool: "list_models", provider: "claude" });
      await runCauseEffect(service.agents.sendMessage({ agentId: caller.id, text: `CODEX-CALL <<ARGS${call}ARGS>>` }));
      return waitFor("the answer for Codex", () => codexAnswers()[answered]);
    };

    const before = await listModels();
    pass(
      "list_models gives the list of the first program",
      before.includes(OLDER_OPUS) && !before.includes(OPUS),
      before,
    );

    await replaceProgram(program("2.1.355"));
    const chosen = await callAgentTool(service, own, "update_profile", { agentId: own, model: OPUS });
    pass(
      "update_profile takes a new model at once after the user updated Claude Code",
      service.store.get(own)?.model === OPUS,
      chosen,
    );
    const after = await listModels();
    pass("list_models then lists the new models", after.includes(OPUS) && after.includes(SONNET), after);
    pass(
      "The added account with a running agent has the new models too",
      !service.account(added)?.models?.some(({ id }) => id === OLDER_OPUS),
      service.account(added)?.models,
    );
    const { turns } = await service.send(own, "REPLACED-NEW-MODEL");
    pass("The next message runs on the new model", turns.at(-1)?.model === OPUS, turns);

    const starts = service.starts();
    await listModelsFromCodex();
    pass("list_models starts no Claude for a program it already read", service.starts() === starts, service.starts());

    await replaceProgram(
      `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(sessionLog)}, "session\\n");\nprocess.exit(1);\n`,
    );
    const broken = await listModelsFromCodex();
    const brokenStarts = service.starts();
    await listModelsFromCodex();
    pass(
      "A new program that does not start keeps the last list, and is not tried again at once",
      broken.includes(OPUS) && brokenStarts > starts && service.starts() === brokenStarts,
      { starts, brokenStarts, now: service.starts() },
    );

    let stopped = false;
    const stopTee = teeLogLines(["provider-runtime"], (line) => {
      stopped ||= line.includes("Stopped an idle provider CLI.");
    });
    idleRelease.afterMs = 0;
    await waitFor("the idle Claude to stop", () => stopped);
    idleRelease.afterMs = Number.MAX_SAFE_INTEGER;
    stopTee();
    await replaceProgram(program("2.1.356"));
    const whileStopped = await listModelsFromCodex();
    pass(
      "list_models reads the new models while the own Claude is stopped",
      whileStopped.includes("claude-opus-5-7"),
      whileStopped,
    );

    writeSignIn("");
    await restart(service);
    await waitFor(
      "the own sign-in to be missing while the added account stays connected",
      () =>
        service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "signed-out" &&
        service.account(added)?.state === "connected",
    );
    const chooseOnAdded = async (model: string) => {
      const answer = await callAgentTool(service, other, "update_profile", { agentId: other, model });
      return { chosen: service.store.get(other)?.model === model, answer };
    };
    await service.send(other, "REPLACED-SIGNED-OUT");

    serveAccounts({ "2.1.356": lists(newest), "2.1.357": lists([...newest, "claude-opus-5-8"]) });
    await replaceProgram(program("2.1.357"));
    const signedOut = await chooseOnAdded("claude-opus-5-8");
    pass("An added account gets the new models while the own sign-in is missing", signedOut.chosen, signedOut);

    serveAccounts({ "2.1.358": { own: newest, added: [] } });
    await replaceProgram(program("2.1.358"));
    const failedRead = await chooseOnAdded("claude-opus-5-9");
    serveAccounts({ "2.1.358": { own: newest, added: [...newest, "claude-opus-5-9"] } });
    Date.now = () => realNow() + 31_000;
    const retried = await chooseOnAdded("claude-opus-5-9");
    pass(
      "A failed list read of an added account is tried again after 30 seconds",
      !failedRead.chosen && retried.chosen,
      { failedRead, retried },
    );
  } finally {
    Date.now = realNow;
    await service.close();
    await writeFile(executable, FAKE_CLAUDE, { mode: 0o755 });
    await rm(servedFile, { force: true });
  }
}

async function signInChangesWhileStopped() {
  const cases = [
    { name: "stopped-plan", key: null, addsAccount: false },
    { name: "stopped-added", key: null, addsAccount: true },
    { name: "stopped-key", key: KEY, addsAccount: false },
  ];
  await writeFile(
    codexExecutable,
    fakeCodexProgram({
      logPath: codexLog,
      callMark: "CODEX-CALL",
      models: [{ model: CODEX_MODEL, displayName: "Luna" }],
    }),
    { mode: 0o755 },
  );
  for (const { name, key, addsAccount } of cases) {
    writeSignIn(`rt-${name}`);
    serve({ ...FIRST_PARTY_ACCOUNT, subscriptionType: "Claude Max" }, [SONNET, OLDER_SONNET]);
    const idleRelease = { afterMs: Number.MAX_SAFE_INTEGER, checkMs: 100 };
    const service = await openService(name, key, {}, idleRelease, ["claude", "codex"]);
    try {
      const added = addsAccount ? await service.addPlanAccount() : key ? CLAUDE_API_KEY_ACCOUNT_ID : null;
      await runCauseEffect(service.agents.initialize());
      const own = await service.create("Own", `OWN-${name}`, OLDER_SONNET);
      await waitFor("Codex to list its model", () => service.agents.listModels().some(({ id }) => id === CODEX_MODEL));
      const createCaller = (callerName: string) =>
        runCauseEffect(
          service.agents.createAgent({
            name: callerName,
            description: callerName,
            avatarSeed: callerName.toLowerCase(),
            avatarHue: null,
            initialMessage: "CODEX-FIRST",
            provider: "codex",
            model: CODEX_MODEL,
          }),
        );
      const callers = [await createCaller("Caller"), await createCaller("Second")];
      const answers = () => readJsonLines<unknown>(codexLog).map((entry) => JSON.stringify(entry));
      const callFromCodex = async (tool: string, args: DynamicRecord, from = callers.slice(0, 1)) => {
        const answered = answers().length;
        const call = JSON.stringify({ __tool: tool, ...args });
        await Promise.all(
          from.map(({ id }) =>
            runCauseEffect(service.agents.sendMessage({ agentId: id, text: `CODEX-CALL <<ARGS${call}ARGS>>` })),
          ),
        );
        await waitFor(`the answers of ${tool}`, () => answers().length >= answered + from.length);
        return answers().slice(answered);
      };
      const ownState = () => service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.state;
      const listModels = () => callFromCodex("list_models", { provider: "claude" }, callers);
      const stopClaude = async () => {
        let stopped = false;
        const stopTee = teeLogLines(["provider-runtime"], (line) => {
          stopped ||= line.includes("Stopped an idle provider CLI.") && line.includes("claude");
        });
        idleRelease.afterMs = 0;
        await waitFor("the idle Claude to stop", () => stopped);
        idleRelease.afterMs = Number.MAX_SAFE_INTEGER;
        stopTee();
      };

      await stopClaude();
      const sessions = service.starts();
      await listModels();
      pass(
        `${name}: list_models keeps a signed-in Claude stopped and connected`,
        ownState() === "connected" && service.starts() === sessions,
        { state: ownState(), sessions, now: service.starts() },
      );

      writeSignIn("");
      await callFromCodex("list_models", { provider: "codex" });
      pass(`${name}: list_models for Codex does not check Claude`, ownState() === "connected", ownState());
      const signedOut = await listModels();
      const update = await callFromCodex("update_agents", { agentIds: [own], model: SONNET });
      if (added) {
        pass(
          `${name}: list_models shows the own sign-in as ended and keeps the other account`,
          ownState() === "signed-out" && service.account(added)?.state === "connected" && service.starts() === sessions,
          { signedOut, accounts: service.claude()?.accounts },
        );
      } else {
        pass(
          `${name}: list_models says that Claude needs a sign-in`,
          signedOut.length === 2 && signedOut.every((answer) => answer.includes("sign-in-required")),
          signedOut,
        );
        pass(
          `${name}: update_agents refuses the switch and keeps the model`,
          service.store.get(own)?.model === OLDER_SONNET,
          update,
        );
      }

      writeSignIn(`rt-back-${name}`);
      const back = await listModels();
      pass(
        `${name}: list_models shows Claude as connected after the sign-in returns`,
        ownState() === "connected" && back.every((answer) => answer.includes(SONNET)),
        { state: ownState(), back },
      );
      if (added) continue;

      writeSignIn("");
      await runCauseEffect(service.agents.restartProvider("claude"));
      await waitFor("Claude to need a sign-in", () => service.claude()?.state === "sign-in-required");
      writeSignIn(`rt-restarted-${name}`);
      const restarted = await listModels();
      pass(
        `${name}: list_models finds the sign-in that returns after a start with no sign-in`,
        ownState() === "connected" && restarted.every((answer) => answer.includes(SONNET)),
        { state: ownState(), restarted },
      );
    } finally {
      await service.close();
      await rm(servedFile, { force: true });
    }
  }
}

const { apiKeySet, apiKeyClear } = PROVIDERS_ADMIN_ROUTES;
const NEW_KEY = `${KEY}-new`;
const LOST_WORK_NOTE = "This background work stopped";
const keysOf = (turns: readonly TurnLog[]) => turns.map((turn) => turn.key).join();
const processOf = (text: string) => turnsWith(text).at(-1)?.process;

async function useApiKeyAccount(service: Service, agentId: string) {
  await waitFor(
    "the API key account to connect",
    () => service.account(CLAUDE_API_KEY_ACCOUNT_ID)?.state === "connected",
  );
  await runCauseEffect(
    service.agents.updateAgent({
      agentId,
      providerAccountId: CLAUDE_API_KEY_ACCOUNT_ID,
      provider: "claude",
      model: MODEL,
    }),
  );
}

async function keyInUseChangesDuringTurns() {
  await rm(claudeHome, { recursive: true, force: true });
  mkdirSync(claudeHome, { recursive: true });
  const service = await openService("key-during-turns", KEY);
  try {
    await runCauseEffect(service.agents.initialize());
    const busy = await service.create("Busy", "BUSY-FIRST");
    const idle = await service.create("Idle", "IDLE-FIRST");
    const watcher = await service.create("Watcher", "BACKGROUND-START");
    let endHeld = await service.startHeldTurn(busy, "HELD-REPLACE");
    const saved = await service.keyRoute(apiKeySet, { provider: "claude", key: NEW_KEY });
    pass("The host saves a new Claude key while a turn runs", saved.status === 200, saved);
    const next = await service.send(idle, "IDLE-NEXT");
    pass(
      "Another agent uses the new key at its next turn, while the first turn still runs",
      next.status === "completed" && keysOf(next.turns) === "other" && service.claude()?.restartPending !== true,
      next,
    );
    const background = await service.send(watcher, "BACKGROUND-END");
    pass(
      "A conversation with background work keeps its process until that work ends",
      keysOf(background.turns) === "saved" && processOf("BACKGROUND-END") === processOf("BACKGROUND-START"),
      background,
    );
    const afterBackground = await service.send(watcher, "WATCHER-NEXT");
    pass("The conversation then uses the new key", keysOf(afterBackground.turns) === "other", afterBackground);
    const held = await endHeld();
    pass(
      "The running turn finishes on the old key",
      held.status === "completed" && keysOf(held.turns) === "saved",
      held,
    );
    const busyNext = await service.send(busy, "BUSY-NEXT");
    pass(
      "The first agent uses the new key at its next turn",
      busyNext.status === "completed" && keysOf(busyNext.turns) === "other",
      busyNext,
    );
    const same = await service.send(busy, "BUSY-SAME");
    pass("A conversation on the new key keeps its process", processOf("BUSY-SAME") === processOf("BUSY-NEXT"), same);

    endHeld = await service.startHeldTurn(busy, "HELD-REFUSED");
    await service.keyRoute(apiKeySet, { provider: "claude", key: KEY });
    writeFileSync(refusalFile, KEY_REFUSED);
    const refused = await endHeld();
    await rm(refusalFile, { force: true });
    pass(
      "A refusal of the old key does not mark the new key",
      refused.status === "failed" && ownRow(service).state === "connected",
      { refused, row: ownRow(service) },
    );
    const afterRefusal = await service.send(busy, "BUSY-AFTER-REFUSAL");
    pass(
      "The next turn runs at once on the new key after the old key was refused",
      afterRefusal.status === "completed" && keysOf(afterRefusal.turns) === "saved",
      afterRefusal,
    );
    await runCauseEffect(
      service.agents.sendQueuedMessage({ agentId: idle, text: "IDLE-SCRIPT", clientMessageId: "automation:idle" }),
    );
    await waitFor("an automatic message to run on the new key", () => turnsWith("IDLE-SCRIPT").length > 0);
    pass(
      "An automatic message also runs at once",
      keysOf(turnsWith("IDLE-SCRIPT")) === "saved",
      turnsWith("IDLE-SCRIPT"),
    );
    await service.send(watcher, "BACKGROUND-START-ON-OLD-KEY");
    endHeld = await service.startHeldTurn(busy, "HELD-DEAD-KEY");
    await service.keyRoute(apiKeySet, { provider: "claude", key: NEW_KEY });
    writeFileSync(servedFile, JSON.stringify({ acceptedKey: NEW_KEY }));
    writeFileSync(refusalFile, KEY_REFUSED);
    const onDeadKey = await service.send(watcher, "WATCHER-ON-DEAD-KEY");
    await waitFor("the agent to hear about the work that stopped", () => turnsWith(LOST_WORK_NOTE).length > 0);
    const recovered = await service.send(watcher, "WATCHER-RECOVERED");
    pass(
      "A chat with background work leaves a refused old key after one failed turn, and the agent hears what stopped",
      onDeadKey.status === "failed" &&
        keysOf(onDeadKey.turns) === "saved" &&
        keysOf(turnsWith(LOST_WORK_NOTE)) === "other" &&
        recovered.status === "completed" &&
        keysOf(recovered.turns) === "other" &&
        ownRow(service).state === "connected",
      { onDeadKey, note: turnsWith(LOST_WORK_NOTE), recovered },
    );
    await rm(refusalFile, { force: true });
    await rm(servedFile, { force: true });
    await endHeld();
    await service.keyRoute(apiKeySet, { provider: "claude", key: KEY });
    await waitFor("Claude to be available on the first key", () => service.claude()?.state === "available");

    endHeld = await service.startHeldTurn(idle, "HELD-NEW-REFUSED");
    writeFileSync(refusalFile, KEY_REFUSED);
    const newRefused = await endHeld();
    pass(
      "A refusal of the new key marks the account and keeps the message",
      newRefused.status === "waiting" &&
        showsRefusal(service, sourceText("error.provider.accountKeySignedOut", { provider: "Claude" })),
      ownRow(service),
    );
    await rm(refusalFile, { force: true });
    await service.keyRoute(apiKeySet, { provider: "claude", key: NEW_KEY });
    await waitFor("Claude to be available again", () => service.claude()?.state === "available");
    await waitFor("the message to run on the new key", () => service.statusOf(newRefused.deliveryId) === "completed");
    pass(
      "The message that waited runs one time on the key that the user saved",
      keysOf(turnsWith("HELD-NEW-REFUSED")) === "saved,other",
      turnsWith("HELD-NEW-REFUSED").map(({ key }) => key),
    );

    endHeld = await service.startHeldTurn(busy, "HELD-REMOVE");
    const cleared = await service.keyRoute(apiKeyClear, { provider: "claude" });
    pass(
      "The host removes the Claude key while a turn runs, and shows the account as signed out",
      cleared.status === 200 && ownRow(service).state === "signed-out" && service.claude()?.restartPending === true,
      { cleared, row: ownRow(service) },
    );
    await runCauseEffect(service.agents.refreshProviders({ automatic: false }));
    const withoutKey = await runCauseEffect(service.agents.sendMessage({ agentId: idle, text: "IDLE-NO-KEY" })).then(
      () => "sent",
      () => "refused",
    );
    const removed = await endHeld();
    pass(
      "The running turn finishes after the key is removed",
      removed.status === "completed" && keysOf(removed.turns) === "other",
      removed,
    );
    await waitFor("Claude to ask for a sign-in", () => service.claude()?.state === "sign-in-required");
    pass("No turn starts without a key", turnsWith("IDLE-NO-KEY").length === 0, withoutKey);
  } finally {
    await rm(refusalFile, { force: true });
    writeFileSync(heldTurnEnd, "");
    await service.close();
  }
}

async function removedKeyComesBackDuringTurns() {
  const service = await openService("key-back-during-turns", KEY);
  try {
    await runCauseEffect(service.agents.initialize());
    const busy = await service.create("Busy", "BACK-FIRST");
    const endHeld = await service.startHeldTurn(busy, "HELD-BACK");
    const other = await service.create("Other", "BACK-OTHER-FIRST");
    await service.keyRoute(apiKeyClear, { provider: "claude" });
    service.agents.cancelProviderRestart("claude");
    await runCauseEffect(service.agents.refreshProviders({ automatic: false }));
    const saved = await service.keyRoute(apiKeySet, { provider: "claude", key: NEW_KEY });
    pass("A key can be saved again while the old turn runs", saved.status === 200, saved);
    const atOnce = await service.send(other, "BACK-OTHER-NEXT");
    pass(
      "Another agent uses the key that came back, while the old turn runs",
      atOnce.status === "completed" && keysOf(atOnce.turns) === "other",
      atOnce,
    );
    const held = await endHeld();
    pass("The old turn finishes after a remove, a cancelled restart and a save", held.status === "completed", held);
    await waitFor(
      "the default account to use the key again",
      () =>
        service.claude()?.state === "available" && service.account(DEFAULT_PROVIDER_ACCOUNT_ID)?.usesApiKey === true,
    );
    const next = await service.send(busy, "BACK-NEXT");
    pass("The agent then uses the new key", next.status === "completed" && keysOf(next.turns) === "other", next);
  } finally {
    writeFileSync(heldTurnEnd, "");
    await service.close();
  }
}

async function firstKeyDuringTurns() {
  writeSignIn("rt-first-key");
  const service = await openService("first-key-during-turns", null);
  try {
    const addedAccount = await service.addPlanAccount();
    await runCauseEffect(service.agents.initialize());
    const own = await service.create("Own", "FIRST-KEY-OWN");
    const added = await service.create("Added", "FIRST-KEY-ADDED");
    await waitFor("the added account to connect", () => service.account(addedAccount)?.state === "connected");
    await runCauseEffect(
      service.agents.updateAgent({ agentId: added, providerAccountId: addedAccount, provider: "claude", model: MODEL }),
    );
    const endHeld = await service.startHeldTurn(added, "HELD-FIRST-KEY");
    await service.send(own, "OWN-ON-PLAN-PROCESS");
    writeSignIn("");
    await runCauseEffect(service.agents.refreshProviders({ automatic: false }));
    pass("The own account is signed out after its plan ends", ownRow(service).state === "signed-out", ownRow(service));
    const saved = await service.keyRoute(apiKeySet, { provider: "claude", key: KEY });
    const next = await service.send(own, "OWN-ON-FIRST-KEY");
    pass(
      "A chat that ran on the ended plan uses the first saved key at its next turn, while another agent works",
      saved.status === 200 && next.status === "completed" && keysOf(next.turns) === "saved",
      { saved, next },
    );
    const held = await endHeld();
    pass("The agent on the added account finishes its turn", held.status === "completed", held);
  } finally {
    writeFileSync(heldTurnEnd, "");
    await service.close();
  }
}

async function keyAccountChangesDuringTurns() {
  writeSignIn("rt-plan-turns");
  const service = await openService("key-account-during-turns", KEY);
  try {
    await runCauseEffect(service.agents.initialize());
    const plan = await service.create("Plan", "PLAN-FIRST");
    const keyed = await service.create("KeyBusy", "KEY-BUSY-FIRST");
    const other = await service.create("KeyIdle", "KEY-IDLE-FIRST");
    await useApiKeyAccount(service, keyed);
    await useApiKeyAccount(service, other);
    await service.send(other, "KEY-IDLE-OLD");
    await service.send(plan, "PLAN-OLD");
    let endHeld = await service.startHeldTurn(keyed, "HELD-ACCOUNT");
    const saved = await service.keyRoute(apiKeySet, { provider: "claude", key: NEW_KEY });
    const next = await service.send(other, "KEY-IDLE-NEXT");
    const onPlan = await service.send(plan, "PLAN-NEXT");
    pass(
      "An agent on the API key account uses the new key at its next turn, while another one works",
      saved.status === 200 && next.status === "completed" && keysOf(next.turns) === "other",
      { saved, next },
    );
    pass(
      "An agent on the plan keeps its process and its sign-in",
      keysOf(onPlan.turns) === "absent" && processOf("PLAN-NEXT") === processOf("PLAN-OLD"),
      onPlan,
    );
    const held = await endHeld();
    const heldNext = await service.send(keyed, "KEY-BUSY-NEXT");
    pass(
      "The working agent finishes on the old key and then uses the new key",
      held.status === "completed" && keysOf(held.turns) === "saved" && keysOf(heldNext.turns) === "other",
      { held, heldNext },
    );

    await runCauseEffect(
      service.agents.updateAgent({
        agentId: keyed,
        backupModels: { automatic: true, order: [{ provider: "claude", model: MODEL }] },
      }),
    );
    await service.send(keyed, "BACKGROUND-START-WITH-BACKUP");
    const lostNotes = turnsWith(LOST_WORK_NOTE).length;
    await service.startHeldTurn(keyed, "HELD-BACKUP");
    await service.keyRoute(apiKeySet, { provider: "claude", key: KEY });
    writeFileSync(servedFile, JSON.stringify({ acceptedKey: KEY }));
    writeFileSync(refusalFile, KEY_REFUSED);
    writeFileSync(heldTurnEnd, "");
    await waitFor("the message to run again", () => turnsWith("HELD-BACKUP").length > 1);
    const stays = await service.send(other, "KEY-AFTER-BACKUP");
    await rm(refusalFile, { force: true });
    await rm(servedFile, { force: true });
    pass(
      "After a refusal of the old key, an agent with a backup model and background work stays on the API key account",
      keysOf(turnsWith("HELD-BACKUP")) === "other,saved" &&
        keysOf(stays.turns) === "saved" &&
        keysOf(turnsWith(LOST_WORK_NOTE).slice(lostNotes)) === "saved",
      { again: turnsWith("HELD-BACKUP"), notes: turnsWith(LOST_WORK_NOTE).slice(lostNotes), stays },
    );
    await runCauseEffect(service.agents.updateAgent({ agentId: keyed, backupModels: null }));

    const backupModels: AgentBackupModels = { automatic: true, order: [{ provider: "claude", model: MODEL }] };
    for (const agentId of [keyed, other]) await runCauseEffect(service.agents.updateAgent({ agentId, backupModels }));
    const cases = [
      ["PAYMENT", "unknown", "API Error: 402 This key cannot pay for the request."],
      [
        "SPEND-CAP",
        "rate_limit",
        "API Error: 429 You have reached your specified API usage limits. Contact your admin.",
      ],
      ["LOW-CREDIT", "billing_error", "Credit balance is too low"],
      ["TIMED-LIMIT", "rate_limit", "You've hit your session limit · resets 5pm (UTC)"],
      [
        "MODEL",
        "model_not_found",
        `There's an issue with the selected model (${MODEL}). It may not exist or you may not have access to it.`,
      ],
    ] as const;
    for (const [name, refusalError, text] of cases) {
      const oldKey = await service.keyRoute(apiKeySet, { provider: "claude", key: NEW_KEY });
      endHeld = await service.startHeldTurn(keyed, `HELD-${name}`);
      const newKey = await service.keyRoute(apiKeySet, { provider: "claude", key: KEY });
      writeFileSync(servedFile, JSON.stringify({ refusedKey: NEW_KEY, refusalError }));
      writeFileSync(refusalFile, text);
      const ended = await endHeld();
      const after = await service.send(other, `KEY-AFTER-${name}`);
      await rm(refusalFile, { force: true });
      await rm(servedFile, { force: true });
      pass(
        `An old key that fails with ${name} does not move another agent off the new key`,
        oldKey.status === 200 &&
          newKey.status === 200 &&
          turnsWith(`HELD-${name}`)[0]?.key === "other" &&
          after.status === "completed" &&
          keysOf(after.turns) === "saved",
        { ended, held: turnsWith(`HELD-${name}`), after },
      );
    }
    for (const agentId of [keyed, other])
      await runCauseEffect(service.agents.updateAgent({ agentId, backupModels: null }));

    endHeld = await service.startHeldTurn(keyed, "HELD-CANCELLED-REMOVAL");
    await service.keyRoute(apiKeyClear, { provider: "claude" });
    await service.keyRoute(apiKeySet, { provider: "claude", key: KEY });
    await endHeld();
    await waitFor(
      "the API key account to stay",
      () => service.account(CLAUDE_API_KEY_ACCOUNT_ID)?.state === "connected",
    );
    await useApiKeyAccount(service, keyed);
    const kept = await service.send(keyed, "KEY-KEPT");
    pass("A key saved during a removal keeps the API key account", keysOf(kept.turns) === "saved", kept);

    endHeld = await service.startHeldTurn(keyed, "HELD-ACCOUNT-REMOVE");
    const cleared = await service.keyRoute(apiKeyClear, { provider: "claude" });
    const removed = await endHeld();
    await waitFor("the API key account to go", () => service.account(CLAUDE_API_KEY_ACCOUNT_ID) === undefined);
    const moved = await service.send(keyed, "KEY-MOVED");
    pass(
      "After Remove key, the working agent finishes its turn and then uses the plan",
      cleared.status === 200 &&
        removed.status === "completed" &&
        keysOf(removed.turns) === "saved" &&
        keysOf(moved.turns) === "absent",
      { cleared, removed, moved },
    );
  } finally {
    writeFileSync(heldTurnEnd, "");
    await service.close();
  }
}

await writeFile(executable, FAKE_CLAUDE, { mode: 0o755 });
try {
  await endedPlan();
  await scriptMessagesWaitForSignIn();
  await mcpCallsNameTheSignIn();
  await firstKeyAfterEndedPlan();
  await firstKeyAfterTerminalSignIn();
  await refusedPlan();
  await localCommandKeepsSignInNotice();
  claudeFolderPathsInTheChat();
  await brokenClaudeFolder();
  await refusedSavedKey();
  await keyInUseChangesDuringTurns();
  await removedKeyComesBackDuringTurns();
  await firstKeyDuringTurns();
  await keyAccountChangesDuringTurns();
  await refusedCredential(
    "host-token",
    "CLAUDE_CODE_OAUTH_TOKEN",
    TOKEN_REFUSED,
    "error.provider.claudeEnvTokenRefused",
  );
  await refusedCredential("host-key", "ANTHROPIC_API_KEY", KEY_REFUSED, "error.provider.claudeExternalApiKeyRefused");
  await refusedTokenSetting();
  await refusedSettingsFile();
  await otherRefusals();
  await opusOnPlan("Pro");
  await opusOnPlan("Max");
  await opusOnPlan("Ultra");
  await plansWithTheirOwnList();
  await addedAccountModels();
  await threadModelOnPoolAccount();
  await startTaskOnNamedAccount();
  await programReplacedOutsideOpenBot();
  await signInChangesWhileStopped();
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  for (const check of report.checks) process.stdout.write(`${check.passed ? "PASS" : "FAIL"} ${check.name}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
}
