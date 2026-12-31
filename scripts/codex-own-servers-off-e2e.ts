import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Result } from "effect";
import { readCodexMcpConfig } from "../src/backend/agent/codex-mcp-config";
import { toollessConfig } from "../src/backend/agent/profile-generation";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { resolveCodexCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  CODEX_PLACEHOLDER_URL,
  type CodexMcpServer,
  codexDisabledServers,
  codexThreadMcpServers,
  toMcpShapeFailed,
} from "../src/backend/mcp-provider-shapes";
import { decodeRecordResponse, getRecord, getString } from "../src/backend/protocol";
import { deadline, listenLocally, modelMessage, modelStreamServer } from "./provider-fakes/host";
import { fakeModelConfig, initializeCodex, PING_MCP_PROGRAM } from "./provider-fakes/real-codex";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-own-servers-off-e2e");
const NL = String.fromCharCode(10);
const DEADLINE_MS = 60_000;
const HTTP_URL = "http://127.0.0.1:9/mcp?key=private-value";

interface Paths {
  script: string;
  ownMark: string;
  openBotMark: string;
}

interface OpenBotServer {
  key: string;
  server: (paths: Paths) => CodexMcpServer;
}

interface Case {
  name: string;
  launch?: (paths: Paths) => string[];
  user?: (paths: Paths) => string;
  removedAfterRead?: boolean;
  otherChatServer?: OpenBotServer;
  openBotServer?: OpenBotServer;
}

interface Outcome {
  name: string;
  chatError: string | null;
  textError: string | null;
  ownServerStarted: boolean;
  openBotServerStarted: boolean;
  settingsError: string | null;
  sent: DynamicRecord;
}

const stdioTable = (key: string) => (paths: Paths) =>
  `[mcp_servers.${key}]${NL}command = "node"${NL}args = ["${paths.script}", "${paths.ownMark}"]${NL}`;
const httpTable = () => `[mcp_servers.own]${NL}url = "${HTTP_URL}"${NL}`;
const stdioLaunch = (paths: Paths) => [
  'mcp_servers.own.command="node"',
  `mcp_servers.own.args=["${paths.script}", "${paths.ownMark}"]`,
];
const openBotServer = (key: string): OpenBotServer => ({
  key,
  server: ({ script, openBotMark }) => ({ command: "node", args: [script, openBotMark], env: {} }),
});

const CASES: Case[] = [
  { name: "no-own-server" },
  { name: "file-stdio", user: stdioTable("own") },
  { name: "file-http", user: httpTable },
  { name: "file-dotted-name", user: stdioTable('"own.server"') },
  { name: "launch-stdio", launch: stdioLaunch },
  { name: "launch-http", launch: () => [`mcp_servers.own.url="${HTTP_URL}"`] },
  { name: "removed-stdio", user: stdioTable("own"), removedAfterRead: true },
  { name: "removed-http", user: httpTable, removedAfterRead: true },
  { name: "launch-stdio-with-openbot-server", launch: stdioLaunch, openBotServer: openBotServer("openbot_row") },
  { name: "own-server-with-openbot-prefix", user: stdioTable("openbot_own") },
  {
    name: "other-chat-changes-openbot-placeholder",
    user: () => `[mcp_servers.openbot_row]${NL}url = "${CODEX_PLACEHOLDER_URL}"${NL}enabled = false${NL}`,
    otherChatServer: openBotServer("openbot_row"),
  },
  {
    name: "same-key-openbot-server",
    user: (paths) => `${stdioTable("own")(paths)}[mcp_servers.own.tools.ping]${NL}approval_mode = "approve"${NL}`,
    openBotServer: openBotServer("own"),
  },
];

async function run(executable: string, test: Case): Promise<Outcome> {
  const home = join(OUT, test.name);
  await mkdir(home, { recursive: true });
  const posix = (name: string) => join(home, name).replaceAll("\\", "/");
  const paths: Paths = {
    script: posix("mcp-server.cjs"),
    ownMark: posix("own-started"),
    openBotMark: posix("openbot-started"),
  };
  await writeFile(paths.script, PING_MCP_PROGRAM);
  const model = await listenLocally(modelStreamServer(() => modelMessage("done")));
  const file = join(home, "config.toml");
  await writeFile(file, fakeModelConfig(model.port, { user: test.user?.(paths) }));
  const client = new CodexAppServerClient(
    executable,
    30_000,
    { CODEX_HOME: home, FAKE_KEY: "e2e" },
    undefined,
    test.launch?.(paths) ?? [],
  );
  const turnDone = new Promise<void>((done) => {
    client.on("notification", ({ method }) => {
      if (method === "turn/completed") done();
    });
  });
  const start = (config: DynamicRecord) =>
    runCauseEffect(
      Effect.result(
        client.request(
          "thread/start",
          { cwd: home, model: "fake-model", approvalPolicy: "never", sandbox: "read-only", config },
          decodeRecordResponse,
        ),
      ),
    );
  client.start();
  try {
    await initializeCodex(client);
    const own = await runCauseEffect(
      codexDisabledServers(() => readCodexMcpConfig(client, () => ({})).pipe(toMcpShapeFailed)),
    );
    const text = await runCauseEffect(toollessConfig(client));
    if (test.removedAfterRead) await writeFile(file, fakeModelConfig(model.port));
    const servers = test.openBotServer ? { [test.openBotServer.key]: test.openBotServer.server(paths) } : {};
    const sent = codexThreadMcpServers(own, servers, true);
    const textThread = await start(text);
    const chat = await start({ mcp_servers: sent });
    let settingsError: string | null = null;
    if (Result.isSuccess(chat)) {
      const threadId = getString(getRecord(chat.success, "thread"), "id");
      assert(threadId, "thread/start returned no thread id");
      const other = test.otherChatServer;
      if (other) await runCauseEffect(readCodexMcpConfig(client, () => ({ [other.key]: other.server(paths) })));
      const status = await runCauseEffect(
        Effect.result(client.request("mcpServerStatus/list", { threadId }, decodeRecordResponse)),
      );
      if (Result.isFailure(status)) settingsError = String(status.failure.cause);
      await runCauseEffect(
        client.request("turn/start", { threadId, input: [{ type: "text", text: "hello" }] }, decodeRecordResponse),
      );
      await Promise.race([turnDone, deadline(test.name, DEADLINE_MS)]);
    }
    return {
      name: test.name,
      chatError: Result.isFailure(chat) ? String(chat.failure.cause) : null,
      textError: Result.isFailure(textThread) ? String(textThread.failure.cause) : null,
      ownServerStarted: await exists(paths.ownMark),
      openBotServerStarted: await exists(paths.openBotMark),
      settingsError,
      sent: { ...sent },
    };
  } finally {
    await runCauseEffect(client.stop());
    await model.close();
  }
}

async function exists(path: string): Promise<boolean> {
  return readFile(path).then(
    () => true,
    () => false,
  );
}

function check(test: Case, outcome: Outcome): string | null {
  try {
    assert.equal(outcome.chatError, null);
    assert.equal(outcome.textError, null);
    assert.equal(outcome.settingsError, null);
    assert.equal(outcome.ownServerStarted, false, "a turned-off server started");
    assert.equal(outcome.openBotServerStarted, test.openBotServer !== undefined, "the OpenBot server state is wrong");
    assert.ok(!JSON.stringify(outcome.sent).includes("private-value"), "the address of the user's server was sent");
    if (test.name === "same-key-openbot-server")
      assert.deepEqual(getRecord(getRecord(outcome.sent, "own"), "tools"), { ping: { approval_mode: "approve" } });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const cli = await runCauseEffect(resolveCodexCli());
const results = await Promise.all(
  CASES.map(async (test) => {
    const outcome = await run(cli.executable, test);
    return { ...outcome, failure: check(test, outcome) };
  }),
);
const failures = results.filter(({ failure }) => failure !== null);
await writeFile(
  join(OUT, "report.json"),
  `${JSON.stringify({ ok: failures.length === 0, codex: { version: cli.version }, results }, null, 2)}${NL}`,
);
for (const { name, failure } of results) process.stdout.write(`${failure === null ? "pass" : "FAIL"} ${name}${NL}`);
for (const { name, failure } of failures) process.stderr.write(`${name}: ${failure}${NL}`);
process.stdout.write(
  `codex-own-servers-off-e2e: ${results.length - failures.length} of ${results.length} cases passed with Codex ${cli.version}${NL}`,
);
process.exitCode = failures.length === 0 ? 0 : 1;
