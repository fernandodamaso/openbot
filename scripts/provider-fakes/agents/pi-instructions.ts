import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";

const { FAKE_LOG, FAKE_DIR } = process.env;
type PiLog =
  | ({ event: "argv"; commandLine: string } & ReturnType<typeof inspectPrompt>)
  | { event: "abort" }
  | { event: "prompt"; text: string };
function trace(entry: PiLog) {
  if (FAKE_LOG) appendFileSync(FAKE_LOG, `${JSON.stringify(entry)}\n`);
}

function inspectPrompt(argv: string[]) {
  const flag = argv.indexOf("--append-system-prompt");
  const path = flag === -1 ? undefined : argv[flag + 1];
  if (!path) return { promptIsFile: false, promptLength: 0 };
  try {
    const file = readFileSync(path);
    return { promptIsFile: true, promptLength: file.length, promptPath: path };
  } catch {
    return { promptIsFile: false, promptLength: Buffer.byteLength(path) };
  }
}

const args = process.argv.slice(2);
trace({ event: "argv", commandLine: args.join(" "), ...inspectPrompt(args) });
const state = {
  isCompacting: false,
  isStreaming: false,
  sessionFile: resolve(FAKE_DIR ?? ".", `pi-${process.pid}.jsonl`),
};
type PiAnswer = typeof state | { cancelled: boolean } | { disposition: string };
function send<T extends { type: string }>(event: T): void {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

for await (const input of createInterface({ input: process.stdin })) {
  if (!input.trim()) continue;
  const rpc = JSON.parse(input);
  if (!isDynamicRecord(rpc)) continue;
  const response = { id: rpc.id, type: "response", command: rpc.type };
  const reply = (data: PiAnswer | Record<string, never>) => send({ ...response, data, success: true });
  switch (rpc.type) {
    case "get_state":
      reply(state);
      break;
    case "switch_session":
      reply({ cancelled: false });
      break;
    case "abort":
      trace({ event: "abort" });
      reply({});
      break;
    case "prompt": {
      trace({ event: "prompt", text: String(rpc.message) });
      reply({ disposition: "started" });
      const content = [{ text: "long instructions ok", type: "text" }];
      send({ type: "message_end", message: { content, stopReason: "stop", role: "assistant" } });
      send({ type: "agent_settled" });
      break;
    }
    default:
      send({ ...response, success: false, error: `The fake Pi does not implement ${String(rpc.type)}.` });
  }
}
