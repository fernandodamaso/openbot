import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  OPENCODE_DISCOVERED_MODELS_FOLDER,
  OPENCODE_DISCOVERED_MODELS_PLUGIN,
} from "../src/backend/opencode-discovered-models-plugin";
import { getArray, getString } from "../src/backend/protocol";
import { sendModelDelta, startOpenCodeHarness } from "./opencode-agent-harness";
import { runTurn, startThread, stopClients } from "./provider-fakes/host";

const PROVIDER = "acme";
const MODEL = "listed-model";
const LISTED_MODEL = `${PROVIDER}/${MODEL}`;
const CONTEXT_WINDOW = 65_432;
const KEY = "e2e-discovery-key";
const NEW_ADDRESS = "/moved/v1";
const CHAT_KEY_ADDRESS = "/chat-key/v1";
const CHAT_KEY_MODEL = "chat-key/listed-model";
const WAIT_MS = 45_000;

let listFails = false;
let keyRefused = false;
let listReads = 0;
let chatKeyReads = 0;
const endpoint = createServer((request, response) => {
  request.resume();
  if (request.method === "GET") {
    const chatKey = request.url?.startsWith("/chat-key/") === true;
    if (chatKey) chatKeyReads += 1;
    else listReads += 1;
    const refused = chatKey ? request.url !== `${CHAT_KEY_ADDRESS}/models` : keyRefused;
    response.writeHead(listFails ? 503 : refused ? 403 : 200, { "content-type": "application/json" });
    response.end(JSON.stringify({ data: [{ id: MODEL, context_length: CONTEXT_WINDOW }] }));
    return;
  }
  sendModelDelta(response, { role: "assistant", content: "Answered." }, "stop");
});
await new Promise<void>((listening) => endpoint.listen(0, "127.0.0.1", listening));
const address = endpoint.address();
if (!address || typeof address === "string") throw new Error("The fake endpoint has no port.");
const origin = `http://127.0.0.1:${address.port}`;
const harness = await startOpenCodeHarness("discovered-models");
const savedFolder = join(
  harness.root,
  "provider-state",
  "opencode",
  OPENCODE_DISCOVERED_MODELS_PLUGIN.id,
  OPENCODE_DISCOVERED_MODELS_FOLDER,
);

async function waitUntil(label: string, ready: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}`);
    await new Promise((done) => setTimeout(done, 200));
  }
}

const savedFiles = () => readdir(savedFolder).catch(() => []);

const provider = (path: string, format: string) => ({
  package: "@opencode/ai/providers/openai-compatible",
  settings: { baseURL: `${origin}${path}`, apiKey: KEY },
  discovery: { format },
});

const writeConfig = (path: string) =>
  harness.writeGlobalConfig({
    providers: { [PROVIDER]: provider(path, "openrouter"), "chat-key": provider(CHAT_KEY_ADDRESS, "litellm") },
  });

async function inNewProcess<T>(
  use: (client: AgentClient) => Promise<T>,
  createClient = () => harness.createClient(),
): Promise<T> {
  await promisify(execFile)(harness.cli.executable, ["service", "stop"], { env: process.env }).catch(() => undefined);
  listReads = 0;
  const client = createClient();
  client.start();
  try {
    await startThread(client, { cwd: harness.workspace });
    await waitUntil("OpenCode reads the model list", () => listReads > 0);
    return await use(client);
  } finally {
    await stopClients([client]);
  }
}

const listsModel = async (client: AgentClient, wanted = LISTED_MODEL) => {
  const answer = await runCauseEffect(client.request("model/list", {}, (value) => value));
  return getArray(answer, "data").some((model) => getString(model, "model") === wanted);
};

async function turn(client: AgentClient): Promise<{ reply: string; error: string | null }> {
  const thread = await startThread(client, { cwd: harness.workspace, model: LISTED_MODEL });
  const { reply, error } = await runTurn(client, thread, { text: "Say one word.", timeoutMs: 60_000 });
  return { reply, error };
}

try {
  await writeConfig("/v1");
  const listed = await inNewProcess(async (client) => {
    await waitUntil("OpenCode lists the model", () => listsModel(client));
    await waitUntil("the lists are saved", async () => (await savedFiles()).length === 2);
    return turn(client);
  });
  assert.deepEqual(listed, { reply: "Answered.", error: null }, "A model from the list must answer.");
  const files = await savedFiles();
  const saved = (await Promise.all(files.map((file) => readFile(join(savedFolder, file), "utf8")))).join("");
  assert.ok(saved.includes(String(CONTEXT_WINDOW)), "The saved list must keep the limits of the model.");
  assert.ok(!saved.includes(KEY), "The saved list must not have the key.");

  listFails = true;
  const withoutTools = await inNewProcess(turn, () => harness.createProfileClient());
  assert.deepEqual(
    withoutTools,
    { reply: "Answered.", error: null },
    "A turn without tools, such as channel routing, must keep the model when its list does not load.",
  );
  const failed = await inNewProcess(async (client) => {
    assert.ok(await listsModel(client), "The model must stay in the list when its list does not load.");
    const answer = await turn(client);
    await waitUntil("OpenCode stops its tries", async () => {
      const reads = listReads + chatKeyReads;
      await new Promise((done) => setTimeout(done, 6_000));
      return reads === listReads + chatKeyReads;
    });
    listFails = false;
    keyRefused = true;
    listReads = 0;
    chatKeyReads = 0;
    await waitUntil("a refused key deletes its list", async () => (await savedFiles()).length < 2);
    await waitUntil("the other list is checked", () => chatKeyReads > 0);
    await new Promise((done) => setTimeout(done, 1_000));
    assert.equal(await listsModel(client), false, "A refused key must not keep the saved models.");
    assert.ok(await listsModel(client, CHAT_KEY_MODEL), "A key that can only chat must keep its model.");
    assert.equal((await savedFiles()).length, 1, "A key that can only chat must keep its saved list.");
    return answer;
  });
  assert.deepEqual(failed, { reply: "Answered.", error: null }, "The model must answer when its list does not load.");

  listFails = true;
  await writeConfig(NEW_ADDRESS);
  const moved = await inNewProcess(listsModel);
  assert.equal(moved, false, "A new address must not get the models of the old one.");
  process.stdout.write(
    `passed: ${JSON.stringify({ version: harness.cli.version, listed, withoutTools, failed, moved })}\n`,
  );
} finally {
  await harness.stop();
  endpoint.closeAllConnections();
  endpoint.close();
}
