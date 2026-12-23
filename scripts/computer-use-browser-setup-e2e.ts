import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type DynamicRecord, isDynamicRecord, isValueArray } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { RemoteComputerUse } from "../src/main/client-computer-use";
import { CuaDriverDaemonClient } from "../src/main/cua-driver-daemon-client";
import { CuaDriverRuntime } from "../src/main/cua-driver-runtime";

const OUT = resolve(import.meta.dirname, "../.openbot-build/computer-use-browser-setup");
const AGENT_ID = "agent-ada";
const DRIVER_HINT =
  "The driver could not prove this page belongs to that window, so it did nothing. Bind again with get_browser_state, using the browser's main window and pid, not a helper.";
const TURN_ON = "chrome://inspect/#remote-debugging";
const TAB_LEFT = "can still be open in that window";

type Expected = "turn-on" | "turn-on-and-tab" | "driver";

interface RefusalCase {
  code: string;
  message: string;
  detail?: DynamicRecord;
  expected: Expected;
}

const effects = (opened: boolean | string, closed: boolean): DynamicRecord => ({
  setup_side_effects: { opened_setup_page: opened, closed_setup_page: closed, enabled_remote_debugging: false },
});

const CASES: Record<string, RefusalCase> = {
  windowsTabStrip: {
    code: "browser_wrong_target_refused",
    message: "the native tab strip did not expose one exact structural new-tab action",
    detail: effects(false, false),
    expected: "turn-on",
  },
  macTruncatedWalk: {
    code: "browser_wrong_target_refused",
    message: "Google Chrome's accessibility walk stayed truncated after New Tab",
    detail: effects("unknown", false),
    expected: "turn-on-and-tab",
  },
  macNoCloseButton: {
    code: "browser_wrong_target_refused",
    message: "the newly created Google Chrome tab has no exact Close button",
    detail: effects("unknown", false),
    expected: "turn-on-and-tab",
  },
  macAddressField: {
    code: "browser_wrong_target_refused",
    message: "Google Chrome's exact address field did not retain the fixed setup URL",
    detail: effects(true, true),
    expected: "turn-on",
  },
  macNoNewTabButton: {
    code: "browser_wrong_target_refused",
    message: "the approved Google Chrome window has no exact New Tab button",
    expected: "turn-on",
  },
  otherWindow: {
    code: "browser_wrong_target_refused",
    message: "window 7 does not belong to pid 42",
    expected: "driver",
  },
  noGrant: {
    code: "browser_consent_required",
    message: "existing-profile attachment in standard mode requires --grant existing-profile",
    detail: { reason: "launch_grant_required" },
    expected: "driver",
  },
};

function driverResult({ code, message, detail }: RefusalCase): DynamicRecord {
  return {
    content: [{ type: "text", text: `refused (${code}): ${message}\nNext: ${DRIVER_HINT}` }],
    structuredContent: {
      status: "refused",
      refusal: detail ? { code, message, detail } : { code, message },
      hint: DRIVER_HINT,
      next_call: { tool: "get_browser_state", arguments: { pid: 42, window_id: 7 } },
    },
  };
}

const FAKE_DRIVER = `
const { createServer } = require("node:net");
const { rmSync } = require("node:fs");
const results = ${JSON.stringify(Object.fromEntries(Object.entries(CASES).map(([name, item]) => [name, driverResult(item)])))};
const socketPath = process.argv[process.argv.indexOf("--socket") + 1];
rmSync(socketPath, { force: true });
const answer = (request) => {
  if (request.method === "list") return { ok: true, result: { tools: [] } };
  const result = request.name === "browser_prepare" ? results[request.args.fake] : null;
  return { ok: true, result: result ?? { content: [{ type: "text", text: "ok" }] } };
};
const server = createServer((socket) => {
  let pending = "";
  socket.on("error", () => {});
  socket.on("data", (chunk) => {
    pending += chunk.toString("utf8");
    const lines = pending.split("\\n");
    pending = lines.pop();
    for (const line of lines) {
      const request = JSON.parse(line);
      if (request.method === "shutdown") process.exit(0);
      socket.write(JSON.stringify(answer(request)) + "\\n");
    }
  });
});
server.listen(socketPath);
process.stdin.on("end", () => process.exit(0));
process.stdin.resume();
`;

function textOf(result: DynamicRecord): string {
  assert(isValueArray(result.content));
  return result.content
    .filter(isDynamicRecord)
    .map((item) => String(item.text))
    .join("\n");
}

function checkText(name: string, text: string, { message, expected }: RefusalCase): void {
  const asksPerson = expected !== "driver";
  assert(text.includes(message), `${name}: the reason of the driver is missing.`);
  assert.equal(text.includes(TURN_ON), asksPerson, `${name}: wrong next step.`);
  assert.equal(text.includes(DRIVER_HINT), !asksPerson, `${name}: wrong driver hint.`);
  assert.equal(text.includes(TAB_LEFT), expected === "turn-on-and-tab", `${name}: wrong open tab note.`);
}

function checkStructured(name: string, structured: unknown, { expected }: RefusalCase): void {
  assert(isDynamicRecord(structured) && isDynamicRecord(structured.refusal), `${name}: no refusal.`);
  const asksPerson = expected !== "driver";
  assert.equal(String(structured.hint).includes(TURN_ON), asksPerson, `${name}: wrong structured hint.`);
  assert.equal(Object.hasOwn(structured, "next_call"), !asksPerson, `${name}: wrong next call.`);
}

async function main(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "ob-cbs-"));
  const executable = join(directory, "cua-driver");
  await writeFile(executable, `#!${process.execPath}\n${FAKE_DRIVER}`, { mode: 0o755 });
  const runtime = new CuaDriverRuntime({
    executable,
    endpoint: { kind: "unix-socket", directory: join(directory, "s") },
    stateDirectory: join(directory, "d"),
    supported: true,
    hostBundleId: "run.openbot.computer-use-browser-setup-e2e",
    platform: "linux",
    readPermissions: async () => [],
  });
  const addressFor = (tapId: string) => runtime.mcpServerConfig(tapId)?.args.at(-1) ?? null;
  const client = new CuaDriverDaemonClient(() => addressFor(AGENT_ID), AGENT_ID);
  const shared = new RemoteComputerUse({
    listAddress: () => runtime.tapAddress(),
    addressFor,
    turnStarted: (tapId, threadId) => runtime.agentTurnStarted(tapId, threadId),
    turnEnded: (tapId, threadId) => runtime.agentTurnEnded(tapId, threadId),
    stopAgent: (tapId) => runtime.stopAgentComputerUse(tapId),
    encodeImage: () => null,
  });
  try {
    assert.equal((await Effect.runPromise(runtime.state())).status, "ready");
    const report: Record<string, { expected: Expected; answer: string }> = {};
    for (const [name, item] of Object.entries(CASES)) {
      const answer = await Effect.runPromise(client.call("browser_prepare", { fake: name }));
      assert(answer.ok && isDynamicRecord(answer.result));
      const local = textOf(answer.result);
      checkText(name, local, item);
      checkStructured(name, answer.result.structuredContent, item);
      const remote = await Effect.runPromise(
        shared.call(
          { serverId: "server-vps", serverName: "Team VPS", agentId: AGENT_ID, agentName: "Ada", agentColor: null },
          "browser_prepare",
          { fake: name },
          Date.now(),
        ),
      );
      checkText(`${name} on a shared computer`, remote.text, item);
      report[name] = { expected: item.expected, answer: local.split("\nstructuredContent as JSON")[0] ?? "" };
    }
    await mkdir(OUT, { recursive: true });
    await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`PASS ${Object.keys(CASES).length} refusals ${join(OUT, "report.json")}\n`);
  } finally {
    await Effect.runPromise(client.close());
    await Effect.runPromise(runtime.stop());
    await rm(directory, { recursive: true, force: true });
  }
}

await main();
process.exit(0);
