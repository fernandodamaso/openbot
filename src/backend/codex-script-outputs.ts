import { isString } from "@openbot/contracts/runtime-values";
import { Effect, Option, Schema } from "effect";
import type { ScriptOutput } from "./agent-client";
import { readSessionLines } from "./codex-session-waits";
import { getRecord, getString } from "./protocol";

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decodeWait = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ cell_id: Schema.String })));

const SCRIPT_RECORD =
  /"(?:task_started|turn_context|token_usage_record|custom_tool_call|custom_tool_call_output|function_call_output)"|"wait"/u;
const SCRIPT_HEADER =
  /^Script (completed|failed|running with cell ID (\d+))\r?\n(?:Wall time [^\n]*(?:\r?\n|$))?(?:Output:(?:\r?\n|$))?/u;
const NESTED_CALL = /\btools\.(\w+)/gu;
const COMPUTES = /\b(?:Date|performance|Math)\b|\.reduce\(/u;
const COMMAND_TOOLS: ReadonlySet<string> = new Set(["exec_command", "write_stdin", "apply_patch"]);

function runsOnlyCommands(script: string): boolean {
  const called = [...script.matchAll(NESTED_CALL)].map(([, tool]) => tool ?? "");
  return called.length > 0 && called.every((tool) => COMMAND_TOOLS.has(tool)) && !COMPUTES.test(script);
}

function outputText(output: unknown): string {
  if (isString(output)) return output;
  if (!Array.isArray(output)) return "";
  return output.flatMap((part) => getString(part, "text") ?? []).join("\n");
}

const returnsPicture = (output: unknown) =>
  Array.isArray(output) && output.some((part) => getString(part, "type") === "input_image");

const unreadScript = (turnId: string, runsOnlyCommands = false): ScriptOutput => ({
  turnId,
  runsOnlyCommands,
  text: null,
  state: "running",
  picture: false,
});

function scriptsOf(lines: readonly string[], cut: boolean, turnIds: ReadonlySet<string>): ScriptOutput[] {
  const scripts: ScriptOutput[] = [];
  const calls = new Map<string, ScriptOutput>();
  const cells = new Map<string, ScriptOutput>();
  const items = lines
    .filter((line) => SCRIPT_RECORD.test(line))
    .flatMap((line) => {
      const payload = getRecord(Option.getOrNull(decodeLine(line)), "payload");
      return payload ? [payload] : [];
    });
  const roots = new Map(
    items.flatMap((item) => {
      const [id, root] = [getString(item, "turn_id"), getString(item, "root_turn_id")];
      return id && root ? [[id, root] as const] : [];
    }),
  );
  const first = items.find((item) => getString(item, "turn_id"));
  const cutTurn = [getString(first, "turn_id"), getString(first, "root_turn_id")].find((id) => id && turnIds.has(id));
  if (cut && cutTurn && getString(first, "type") !== "task_started") scripts.push(unreadScript(cutTurn));
  let current: string | null = null;
  for (const item of items) {
    const kind = getString(item, "type");
    current =
      getString(item, "turn_id") ??
      getString(getRecord(item, "internal_chat_message_metadata_passthrough"), "turn_id") ??
      current;
    const turn = [current, roots.get(current ?? "")].find((id) => id && turnIds.has(id));
    const id = getString(item, "call_id");
    if (!id || !turn) continue;
    if (kind === "custom_tool_call" && item.name === "exec" && isString(item.input)) {
      const script = unreadScript(turn, runsOnlyCommands(item.input));
      scripts.push(script);
      calls.set(id, script);
    } else if (kind === "function_call" && item.name === "wait") {
      const cell = Option.getOrNull(decodeWait(item.arguments))?.cell_id;
      const script = cell === undefined ? undefined : cells.get(cell);
      if (script) calls.set(id, script);
    } else if (kind === "custom_tool_call_output" || kind === "function_call_output") {
      const script = calls.get(id);
      const text = outputText(item.output);
      const header = SCRIPT_HEADER.exec(text);
      if (!script || !header) continue;
      if (header[2]) cells.set(header[2], script);
      script.state = header[1] === "completed" || header[1] === "failed" ? header[1] : "running";
      script.picture ||= returnsPicture(item.output);
      const printed = text.slice(header[0].length).trim();
      script.text = [script.text, printed].filter(Boolean).join("\n");
    }
  }
  return scripts;
}

export function sessionScriptOutputs(
  home: string,
  path: string,
  threadId: string,
  turnIds: ReadonlySet<string>,
): Effect.Effect<readonly ScriptOutput[]> {
  return Effect.tryPromise(async () => {
    const { lines, cut } = await readSessionLines(home, path, threadId);
    return scriptsOf(lines, cut, turnIds);
  }).pipe(Effect.orElseSucceed(() => []));
}
