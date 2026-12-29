import { join } from "node:path";
import { answer, log, type RpcRecord, readPiCommands, refuse, runPiCommand, write } from "../pi-agent";

const sessionFile = join(process.env.FAKE_DIR ?? process.cwd(), `pi-${process.pid}.jsonl`);
const QUEUE_THAT_REFUSES_CLEAR = "hold and refuse the clear";
let streaming = false;
let queue: string[] = [];
let questionsLeft = 0;
let questionOpen = false;
let abortWaiting: RpcRecord | null = null;

function settle(text: string): void {
  streaming = false;
  write({
    type: "message_end",
    message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" },
  });
  write({ type: "agent_settled" });
}

function askNext(): void {
  questionOpen = questionsLeft > 0;
  if (questionOpen) {
    questionsLeft -= 1;
    write({
      type: "extension_ui_request",
      id: `question-${questionsLeft}`,
      method: "confirm",
      title: "Gate",
      message: "Run it?",
    });
  } else if (abortWaiting) {
    answer(abortWaiting);
    abortWaiting = null;
    settle("aborted");
  }
}

const handlers: Record<string, (command: RpcRecord) => void> = {
  get_state: (command) => answer(command, { sessionFile, isStreaming: streaming, isCompacting: false }),
  switch_session: (command) => answer(command, { cancelled: false }),
  get_session_stats: (command) => refuse(command, "No stats."),
  prompt: (command) => {
    log({ event: "prompt", text: String(command.message), streamingBehavior: String(command.streamingBehavior) });
    if (streaming) return refuse(command, "Agent is already processing.");
    streaming = true;
    answer(command, { disposition: "started" });
    questionsLeft = Number(/^ask (\d+)$/u.exec(String(command.message))?.[1] ?? 0);
    if (questionsLeft > 0) askNext();
  },
  steer: (command) => {
    const text = String(command.message);
    log({ event: "steer", text, images: Array.isArray(command.images) ? command.images.length : 0 });
    if (text.startsWith("refuse")) return refuse(command, `Pi refused the steer: ${text}`);
    queue.push(text);
    if (text.startsWith("slow")) return;
    answer(command, { disposition: "queued" });
    if (text.startsWith("hold") || !streaming) return;
    setTimeout(() => {
      const read = queue.join(", ");
      queue = [];
      settle(`steered: ${read}`);
    }, 50);
  },
  clear_queue: (command) => {
    log({ event: "clear_queue", steering: queue.join(", ") });
    if (queue.includes(QUEUE_THAT_REFUSES_CLEAR)) return refuse(command, "Pi refused to clear the queue.");
    answer(command, { steering: queue, followUp: [] });
    queue = [];
  },
  abort: (command) => {
    log({ event: "abort" });
    if (questionOpen) {
      abortWaiting = command;
      return;
    }
    answer(command);
    queue = [];
    if (streaming) settle("aborted");
  },
  extension_ui_response: (command) => {
    log({ event: "dialog_answer", cancelled: command.cancelled === true });
    if (command.cancelled !== true) questionsLeft = 0;
    askNext();
  },
  compact: (command) => {
    write({ type: "compaction_start", reason: "manual" });
    write({ type: "compaction_end", reason: "manual", aborted: false });
    answer(command);
  },
};

readPiCommands((command) => runPiCommand(handlers, command));
