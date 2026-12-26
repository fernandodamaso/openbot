import { spawn } from "node:child_process";
import { join } from "node:path";
import { PI_MCP_SERVER_VARIABLE } from "../../../src/backend/pi-mcp-names";
import { answer, log, type RpcRecord, refuse, serveFakePi, write } from "../pi-agent";

const BACKGROUND_PROMPT = "start background work";

const sessionArgument = process.argv.indexOf("--session");
let sessionFile =
  sessionArgument >= 0
    ? String(process.argv[sessionArgument + 1])
    : join(process.env.FAKE_DIR ?? process.cwd(), `pi-${process.pid}.jsonl`);

const handlers: Record<string, (command: RpcRecord) => void> = {
  get_state: (command) => answer(command, { sessionFile, isStreaming: false, isCompacting: false }),
  switch_session: (command) => {
    sessionFile = String(command.sessionPath);
    log({ event: "switch_session", sessionFile });
    answer(command, { cancelled: false });
  },
  get_session_stats: (command) => refuse(command, "No stats."),
  set_thinking_level: (command) => {
    log({ event: "set_thinking_level", level: String(command.level), sessionFile });
    answer(command);
  },
  compact: (command) => {
    log({ event: "compact", sessionFile });
    answer(command);
  },
  prompt: (command) => {
    log({ event: "prompt", sessionFile });
    restartServers();
    if (String(command.message).includes(BACKGROUND_PROMPT)) startBackgroundWork();
    answer(command, { disposition: "started" });
    write({
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text: "done" }], stopReason: "stop" },
    });
    write({ type: "agent_settled" });
  },
  abort: (command) => answer(command),
};

const SERVER = "setInterval(() => undefined, 60_000)";
let restartedServers = false;

function startServer(script: string, env: NodeJS.ProcessEnv): void {
  spawn(process.execPath, ["-e", script], { env, stdio: "ignore" });
}

function restartServers(): void {
  if (restartedServers) return;
  restartedServers = true;
  startServer(SERVER, process.env);
  startServer(`${SERVER}; "marked"`, { ...process.env, [PI_MCP_SERVER_VARIABLE]: "1" });
}

function startBackgroundWork(): void {
  const marker = join(process.env.FAKE_DIR ?? process.cwd(), "background-work");
  const work = spawn("sh", ["-c", 'while [ -e "$0" ]; do sleep 0.1; done', marker], { stdio: "ignore" });
  work.once("exit", () => {
    log({ event: "background_end", sessionFile });
    write({ type: "agent_start" });
    write({
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text: "background work done" }], stopReason: "stop" },
    });
    write({ type: "agent_settled" });
  });
}

startServer(SERVER, process.env);

log({ event: "start", sessionFile });
serveFakePi(handlers, (reason) => log({ event: "exit", reason, sessionFile }));
