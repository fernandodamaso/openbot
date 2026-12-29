import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { McpRelayAddresses } from "../src/backend/mcp-relay-addresses";
import { OpenCodeHost } from "../src/backend/opencode-host";
import { runTurn, writeProviderReport } from "./provider-fakes/host";
import { openCodeLab } from "./provider-fakes/opencode-lab";

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-mcp-address-reuse");
const NOTES_SERVER = `
const { appendFileSync, existsSync } = require("node:fs");
const [flag, failure] = process.argv.slice(2);
appendFileSync(flag + ".starts", "start\\n");
let updated = existsSync(flag + ".updated");
const tool = (name) => ({ name, description: name, inputSchema: { type: "object", properties: {} } });
if (!existsSync(flag) && failure === "start") process.exit(1);
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const stubborn = failure === "stubborn";
const quiet = failure === "quiet" || stubborn;
if (stubborn) {
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1000);
}
let folders = quiet ? 0 : null;
let asking;
const askFolders = () => {
  send({ id: "folders", method: "roots/list" });
  asking = setTimeout(askFolders, 200);
};
const waiting = [];
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "notifications/initialized" && !quiet) askFolders();
  if (message.id === "folders") {
    clearTimeout(asking);
    folders = message.result?.roots.length ?? 0;
    waiting.splice(0).forEach(answerRequest);
  } else if (message.id !== undefined) {
    if (message.method === "tools/list" && folders === null) waiting.push(message);
    else answerRequest(message);
  }
});
function answerRequest({ id, method, params }) {
  const result = {
    initialize: () => ({ protocolVersion: params.protocolVersion, capabilities: { tools: { listChanged: true } }, serverInfo: { name: "notes", version: "1" } }),
    "tools/list": () => params?.cursor ? { tools: [tool("extra")] } : { tools: [tool("add")], ...(updated ? { nextCursor: "2" } : {}) },
    "tools/call": () => {
      if (params.name === "add" && params.arguments?.grow) {
        updated = true;
        send({ method: "notifications/tools/list_changed" });
      }
      return { content: [{ type: "text", text: params.name === "add" ? "note saved in " + folders + " folder" : "extra ran" }] };
    },
  }[method];
  const answer = result && (method !== "tools/list" || existsSync(flag)) ? { result: result() } : { error: { code: -32601, message: "Method not found" } };
  setTimeout(() => send({ id, ...answer }), params?.arguments?.slow ? 5000 : 0);
  if (params?.arguments?.crash) setTimeout(() => process.exit(1), 50);
}
`;

interface Report {
  passed: boolean;
  openCodeVersion?: string;
  steps: Array<{ label: string; savedLists: number; answers: string[] }>;
  serverStarts?: { [when: string]: number };
  error?: string;
}

const report: Report = {
  passed: false,
  steps: [],
};

async function checkAddresses(command: string, args: string[]) {
  const addresses = new McpRelayAddresses();
  const status = async (url: string, token: string) =>
    fetch(url, { headers: { authorization: `Bearer ${token}` } }).then(
      (response) => response.status,
      () => "unreachable",
    );
  const open = () =>
    runCauseEffect(addresses.open("folder", { command, args, env: {}, cwd: lab.root }, (work) => work));
  const first = await open();
  assert.notEqual(await status(first.url, first.token), 401);
  const parallel = await open();
  assert.notEqual(parallel.token, first.token, "Two open servers must not share a token.");
  await runCauseEffect(first.close());
  await runCauseEffect(parallel.close());
  assert.equal(await status(first.url, parallel.token), 401, "A closed server must refuse its token.");
  assert.notEqual((await open()).token, parallel.token, "A server that listed no tools must get a new token.");
  await runCauseEffect(addresses.close());
  assert.equal(await status(first.url, first.token), "unreachable", "The port must close with OpenBot.");
}

const answers: string[] = [];
const lab = await openCodeLab("opencode-mcp-address-reuse", ({ prompt, toolAnswers }) => {
  const [answer] = toolAnswers;
  if (answer !== undefined) {
    answers.push(answer);
    return { text: `Done: ${answer}` };
  }
  const tool = prompt.includes("extra") ? "notes.extra" : prompt.includes("note") ? "notes.add" : "openbot.whoami";
  if (prompt.includes("four"))
    return {
      code: `return (await Promise.allSettled([1, 2, 3, 4].map(() => tools.${tool}({})))).map((call) => call.value ?? String(call.reason))`,
    };
  const argument = ["grow", "crash", "slow"].find((name) => prompt.includes(name));
  return { code: `return await tools.${tool}(${argument ? `{ ${argument}: true }` : "{}"})` };
});
const host = new OpenCodeHost();
try {
  report.openCodeVersion = lab.version;
  const program = join(lab.root, "notes.cjs");
  await writeFile(program, NOTES_SERVER);
  await checkAddresses("node", [program, lab.root]);
  const server = (name: string, flag: string, failure = "start"): McpServerConfig => ({
    id: name,
    name,
    transport: "stdio",
    enabled: true,
    command: "node",
    args: [program, flag, failure],
    env: [],
    envPassthrough: [],
    workingDirectory: "",
    url: "",
    headers: [],
  });
  const ready = join(lab.root, "ready");
  await writeFile(ready, "");
  const savedLists = async (): Promise<number> => {
    const database = new DatabaseSync(await lab.database(), { readOnly: true });
    try {
      return Number(database.prepare("SELECT count(*) AS total FROM kv WHERE key LIKE 'mcp/tools/%'").get()?.total);
    } finally {
      database.close();
    }
  };
  const use = async (
    client: AgentClient,
    folder: string,
    label: string,
    expected: RegExp[],
    resumed?: string,
    prompts = ["Add a note.", "Who are you?"],
  ) => {
    const thread = await lab.chat(client, folder, resumed);
    for (const [index, text] of prompts.entries()) {
      const turn = await runTurn(client, thread, { text, timeoutMs: 40_000 });
      assert.equal(turn.error, null, `${label}: ${turn.error}`);
      assert.match(answers.at(-1) ?? "", expected[index] ?? /./, label);
    }
    assert.ok(client.releaseThread);
    await runCauseEffect(client.releaseThread(thread));
    report.steps.push({ label, savedLists: await savedLists(), answers: answers.slice(-2) });
    return thread;
  };
  const works = [/note saved in 1 folder/, /thread=/];

  const first = lab.open(host, [server("notes", ready)]);
  const thread = await use(first, "a", "first chat", works);
  await use(first, "a", "second chat", works);
  await use(first, "a", "first chat again", works, thread);
  assert.equal(await savedLists(), 2, "The chats of one folder must keep one list for each server.");
  await lab.stop(first);

  const second = lab.open(host, [server("notes", ready)]);
  const four = ["Add four notes: note 1 to 4.", "Say four times who you are."];
  const fourWorks = [/^(?!.*interrupted)(.*note saved in 1 folder){4}/s, /^(?!.*interrupted)(.*thread=){4}/s];
  await use(second, "a", "four calls after an idle release", fourWorks, undefined, four);
  await use(second, "a", "four calls in a new chat", fourWorks, undefined, four);
  await use(second, "a", "four calls in an old chat", fourWorks, thread, four);
  await use(second, "a", "after an idle release", works);
  await use(second, "a", "first chat after an idle release", works, thread);
  assert.equal(await savedLists(), 2, "A new OpenCode client must keep the addresses.");
  await lab.stop(second);

  const plain = join(lab.root, "plain");
  await writeFile(plain, "");
  const starts: { [when: string]: number } = {};
  const countStarts = async (when: string, flag = plain) => {
    starts[when] = (await readFile(`${flag}.starts`, "utf8")).split("start").length - 1;
    await rm(`${flag}.starts`);
  };
  const plainWorks = [/note saved in 0 folder/, /thread=/];
  const plainFour = [/^(?!.*(interrupted|stopped))(.*note saved in 0 folder){4}/s, /thread=/];
  const steady = lab.open(host, [server("notes", plain, "quiet")]);
  await use(steady, "e", "plain server", plainWorks);
  const plainLists = await savedLists();
  await countStarts("first chat");
  await use(steady, "e", "plain server, four calls in a new chat", plainFour, undefined, [four[0] ?? ""]);
  await countStarts("new chat");
  await lab.stop(steady);
  const woken = lab.open(host, [server("notes", plain, "quiet")]);
  await use(woken, "e", "plain server after an idle release", plainFour, undefined, [four[0] ?? ""]);
  await countStarts("new chat after an idle release");
  await use(woken, "e", "server that stops before the folder closes", plainWorks, undefined, [
    "Add a note and crash.",
    "Who are you?",
  ]);
  await use(woken, "e", "four calls after the server stopped", plainFour, undefined, [four[0] ?? ""]);
  await use(woken, "e", "server that stops during a chat", plainWorks, undefined, [
    "Add a note and crash.",
    "Who are you?",
    "Add a note.",
  ]);
  await rm(`${ready}.starts`);
  assert.equal(await savedLists(), plainLists, "A server that stops must keep its list.");
  await lab.stop(woken);
  const asking = lab.open(host, [server("notes", ready)]);
  await use(asking, "a", "server that asks for folders, after an idle release", works);
  await countStarts("server that asks for folders, after an idle release", ready);
  await lab.stop(asking);
  const stubborn = lab.open(host, [server("notes", plain, "stubborn")]);
  const leaving = await lab.chat(stubborn, "f");
  assert.equal((await runTurn(stubborn, leaving, { text: "Add a note.", timeoutMs: 40_000 })).error, null);
  assert.ok(stubborn.releaseThread);
  const released = runCauseEffect(stubborn.releaseThread(leaving));
  await use(stubborn, "f", "new chat while the old server still stops", plainWorks, undefined, ["Add a slow note."]);
  await released;
  const listsAfterStop = await savedLists();
  await lab.stop(stubborn);
  report.serverStarts = starts;
  assert.equal(starts["new chat"], 1, "A new chat must start its server one time.");
  assert.equal(
    starts["new chat after an idle release"],
    starts["first chat"],
    "An idle release must not add a server start.",
  );

  const settings = join(lab.root, "config/opencode");
  await mkdir(settings, { recursive: true });
  await writeFile(
    join(settings, "opencode.json"),
    JSON.stringify({ experimental: { location_idle_timeout: "3 seconds" } }),
  );
  const unloading = lab.open(host, [server("notes", ready)]);
  await use(unloading, "a", "before the folder unloads", works);
  await delay(8_000);
  await use(unloading, "a", "after the folder unloads", works);
  assert.equal(await savedLists(), listsAfterStop, "A folder that OpenCode unloads must keep its lists.");
  await lab.stop(unloading);
  await rm(join(settings, "opencode.json"));

  const late = join(lab.root, "late");
  const third = lab.open(host, [server("notes", late)]);
  await use(third, "b", "server that does not start", [/Unknown tool/, /thread=/]);
  await writeFile(late, "");
  await use(third, "b", "server that starts later", works);
  await lab.stop(third);

  const listed = join(lab.root, "listed");
  const fourth = lab.open(host, [server("notes", listed, "tools/list")]);
  await use(fourth, "c", "server that cannot list its tools", [/Unknown tool/, /thread=/]);
  await writeFile(listed, "");
  await use(fourth, "c", "server that lists its tools later", works);

  const updatable = join(lab.root, "updatable");
  await writeFile(updatable, "");
  const extra = ["Use the extra tool.", "Add a note."];
  const updated = [/extra ran/, /note saved in 1 folder/];
  const fifth = lab.open(host, [server("notes", updatable)]);
  const before = await savedLists();
  const updatedThread = await use(fifth, "d", "server before its update", works);
  await writeFile(`${updatable}.updated`, "");
  await use(fifth, "d", "new chat after the server update", updated, undefined, extra);
  await use(fifth, "d", "old chat after the server update", updated, updatedThread, extra);
  assert.equal(await savedLists(), before + 3, "A server update must add one list only.");
  await rm(`${updatable}.updated`);
  await use(fifth, "d", "new chat after the update is undone", works);
  await use(fifth, "d", "tools that change in a new chat", [/note saved in 1 folder/, /extra ran/], undefined, [
    "Add a note and grow.",
    extra[0] ?? "",
  ]);
  await lab.stop(fifth);
  const sixth = lab.open(host, [server("notes", updatable)]);
  await use(
    sixth,
    "d",
    "server change after an idle release",
    [/Unknown tool/, /note saved in 1 folder/],
    undefined,
    extra,
  );
  await writeFile(program, "process.stdin.resume();");
  const opening = lab.chat(sixth, "d").then(
    () => "opened",
    () => "refused",
  );
  await delay(1_000);
  await lab.stop(sixth);
  const stopped = await Promise.race([opening, delay(5_000, "pending", { ref: false })]);
  assert.equal(stopped, "refused", "A chat must not wait for a server after OpenCode stopped.");
  report.passed = true;
} catch (error) {
  report.error = `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n${answers.at(-1) ?? "no answer"}`;
  process.exitCode = 1;
} finally {
  await lab.close();
  await runCauseEffect(host.close());
  const out = join(OUT, lab.version);
  await writeProviderReport(out, report);
  process.stdout.write(`${report.passed ? "passed" : "failed"}: ${join(out, "report.json")}\n`);
}
