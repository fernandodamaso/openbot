import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, log, type RpcRecord, refuse, serveFakePi, write } from "../pi-agent";

if (process.argv.includes("--version")) {
  process.stdout.write("1.6.0\n");
  process.exit(0);
}

const CONTEXT_WINDOW = 1_000_000;
const fakeDir = process.env.FAKE_DIR ?? process.cwd();
const resumedSession = process.argv.includes("--session") ? process.argv[process.argv.indexOf("--session") + 1] : null;
let sessionFile = resumedSession ?? join(fakeDir, `pi-${process.pid}.jsonl`);
let compactedSinceLastPrompt = false;

function contextTokens(): number | null {
  const saved = readFileSync(join(fakeDir, "context-tokens"), "utf8");
  return saved === "unknown" ? null : Number(saved);
}

const handlers: Record<string, (command: RpcRecord) => void> = {
  get_state: (command) => answer(command, { sessionFile, isStreaming: false, isCompacting: false }),
  switch_session: (command) => {
    sessionFile = String(command.sessionPath);
    answer(command, { cancelled: false });
  },
  get_session_stats: (command) =>
    answer(command, {
      tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      contextUsage: { tokens: contextTokens(), contextWindow: CONTEXT_WINDOW },
    }),
  prompt: (command) => {
    log({ event: "prompt" });
    compactedSinceLastPrompt = false;
    answer(command, { disposition: "started" });
    write({
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "done" }],
        stopReason: "stop",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      },
    });
    if (existsSync(join(fakeDir, "compacts-itself"))) {
      write({ type: "compaction_start", reason: "threshold" });
      writeFileSync(join(fakeDir, "context-tokens"), "unknown");
      write({ type: "compaction_end", reason: "threshold", aborted: false, willRetry: false });
    }
    write({ type: "agent_settled" });
  },
  compact: (command) => {
    const tokensBefore = contextTokens();
    log({ event: "compact", contextTokens: tokensBefore });
    if (existsSync(join(fakeDir, "compact-fails"))) {
      refuse(command, readFileSync(join(fakeDir, "compact-fails"), "utf8") || "Summarization failed");
      return;
    }
    if (!existsSync(join(fakeDir, "compacts"))) {
      refuse(command, "Nothing to compact (session too small)");
      return;
    }
    if (compactedSinceLastPrompt) {
      refuse(command, "Already compacted");
      return;
    }
    compactedSinceLastPrompt = true;
    writeFileSync(join(fakeDir, "context-tokens"), "unknown");
    answer(command, { summary: "Summary.", firstKeptEntryId: "entry-1", tokensBefore });
  },
  abort: (command) => answer(command),
  clear_queue: (command) => answer(command, { steering: [], followUp: [] }),
  get_messages: (command) => answer(command, { messages: [] }),
  get_available_models: (command) =>
    answer(command, { models: [{ provider: "openrouter", id: "fake/no-op", name: "Fake no-op", reasoning: false }] }),
  set_model: (command) => answer(command, { provider: "openrouter", id: "fake/no-op" }),
  set_thinking_level: (command) => answer(command),
};

serveFakePi(handlers);
