import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isDynamicRecord, type DynamicRecord as RpcRecord } from "@openbot/contracts/runtime-values";

if (process.argv.includes("--version")) {
  process.stdout.write("1.11.0\n");
  process.exit(0);
}

const MODEL = { provider: "openrouter", id: "fake/broken", name: "Fake broken", reasoning: false };
const BROKEN = "Lisbon tomorrow: sun";
const LISBON = "Lisbon tomorrow: sunny, 22 degrees.";
let sessionFile = join(process.env.FAKE_DIR ?? process.cwd(), `pi-${process.pid}.jsonl`);
let working = false;

function write(record: RpcRecord): void {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

function answer(command: RpcRecord, data: RpcRecord = {}): void {
  write({ type: "response", id: command.id, command: command.type, success: true, data });
}

function say(text: string, stopReason: "stop" | "error" | "toolUse"): void {
  const content = [
    { type: "text", text },
    ...(stopReason === "toolUse"
      ? [{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "true" } }]
      : []),
  ];
  const errorMessage = stopReason === "error" ? { errorMessage: "ECONNRESET: The socket connection was closed." } : {};
  write({ type: "message_end", message: { role: "assistant", content, stopReason, ...errorMessage } });
}

function breakThenAnswer(): void {
  say(BROKEN, "error");
  write({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 1, errorMessage: "ECONNRESET" });
  write({ type: "agent_start" });
  say(LISBON, "stop");
}

function settle(): void {
  working = false;
  write({ type: "agent_settled" });
}

function control(): RpcRecord {
  try {
    const value = JSON.parse(readFileSync(process.env.FAKE_CONTROL ?? "", "utf8"));
    return isDynamicRecord(value) ? value : {};
  } catch {
    return {};
  }
}

function holdUntilRelease(): void {
  const timer = setInterval(() => {
    const { release, last } = control();
    if (release !== true) return;
    clearInterval(timer);
    say(String(last), "stop");
    settle();
  }, 25);
}

const handlers: Record<string, (command: RpcRecord) => void> = {
  get_state: (command) => answer(command, { sessionFile, isStreaming: working, isCompacting: false }),
  switch_session: (command) => {
    sessionFile = String(command.sessionPath);
    answer(command, { cancelled: false });
  },
  get_available_models: (command) => answer(command, { models: [MODEL] }),
  set_model: (command) => answer(command, MODEL),
  get_messages: (command) => answer(command, { messages: [] }),
  clear_queue: (command) => answer(command, { steering: [], followUp: [] }),
  prompt: (command) => {
    working = true;
    answer(command, { disposition: "started" });
    const message = String(command.message);
    if (message.includes("TASK-HOLD")) {
      say("I open your Trello board.", "toolUse");
      holdUntilRelease();
      return;
    }
    if (message.includes("Lisbon")) breakThenAnswer();
    else say("OK.", "stop");
    settle();
  },
  steer: (command) => {
    answer(command, { disposition: "queued" });
    appendFileSync(process.env.FAKE_LOG ?? "", `${JSON.stringify({ method: "turn/steer", params: {} })}\n`);
    setTimeout(breakThenAnswer, 50);
  },
};

createInterface({ input: process.stdin }).on("line", (line) => {
  const command = line.trim() ? JSON.parse(line) : null;
  if (!isDynamicRecord(command)) return;
  const handler = handlers[String(command.type)];
  if (handler) handler(command);
  else answer(command);
});
