import { type DynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { redactText } from "@openbot/logging";
import { Effect } from "effect";
import type { AgentClient } from "../agent-client";
import { splitsSurrogatePair } from "../model-text-limit";
import { getArray, getRecord, getString, isRecord } from "../protocol";
import { providerFailure, providerSync } from "../provider-client-effects";

export const REASONING_ID = /:(?:reasoning|thought(?::\d+)?)$/u;

const STEP_LIMIT = 1_000;
const OUTPUT_TAIL = 600;
const TOOL_ERROR_TAIL = 240;
const TURN_LIMIT = 4_000;
const FAILURE_DETAIL_KEYS = [
  "error",
  "stderr",
  "message",
  "output",
  "text",
  "content",
  "contentItems",
  "result",
] as const;

function field(item: unknown, key: string): string | null {
  const value = getString(item, key);
  return value === null ? null : redactText(value);
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function unwrapJsonError(part: string): string {
  if (!part.startsWith("{")) return part;
  try {
    return getString(JSON.parse(part), "error")?.trim() || part;
  } catch {
    return part;
  }
}

function failureDetailParts(value: unknown, depth = 0): string[] {
  if (depth > 4) return [];
  if (isString(value)) {
    const trimmed = value.trim();
    return trimmed ? [unwrapJsonError(trimmed)] : [];
  }
  if (Array.isArray(value)) return value.flatMap((entry) => failureDetailParts(entry, depth + 1));
  if (!isRecord(value)) return [];
  for (const key of FAILURE_DETAIL_KEYS) {
    const parts = failureDetailParts(value[key], depth + 1);
    if (parts.length > 0) return parts;
  }
  return [];
}

function toolErrorTail(item: DynamicRecord, status: string): string | null {
  const errorParts = failureDetailParts(item.error);
  if (status !== "failed" && errorParts.length === 0) return null;
  const parts = errorParts.length > 0 ? errorParts : failureDetailParts(item);
  if (parts.length === 0) return null;
  const compact = redactText(parts.join("\n")).replace(/\s+/gu, " ").trim();
  if (!compact) return null;
  if (compact.length <= TOOL_ERROR_TAIL) return compact;
  const rawStart = compact.length - (TOOL_ERROR_TAIL - 1);
  const start = splitsSurrogatePair(compact, rawStart) ? rawStart + 1 : rawStart;
  return `…${compact.slice(start)}`;
}

function formatToolStep(header: string, item: DynamicRecord, status: string): string {
  const detail = toolErrorTail(item, status);
  return detail ? `${header}\n${detail}` : header;
}

export function capturedNote(text: string): string {
  return `note: ${clip(redactText(text).trim(), STEP_LIMIT)}`;
}

function renderStep(item: DynamicRecord): string | null {
  const status = field(item, "status") ?? "unknown";
  switch (getString(item, "type")) {
    case "commandExecution": {
      const command = field(item, "command");
      if (!command) return null;
      const result = isNumber(item.exitCode) ? `exit ${item.exitCode}` : status;
      const output = field(item, "aggregatedOutput")?.trim();
      const tail = output && output.length > OUTPUT_TAIL ? `…${output.slice(-OUTPUT_TAIL)}` : output;
      return [`$ ${clip(command, STEP_LIMIT - OUTPUT_TAIL)} (${result})`, tail].filter(Boolean).join("\n");
    }
    case "fileChange": {
      const changes = getArray(item, "changes").flatMap((change) => {
        const path = field(change, "path");
        return path ? [`${field(getRecord(change, "kind"), "type") ?? "change"} ${path}`] : [];
      });
      return changes.length > 0 ? `files (${status}): ${clip(changes.join(", "), STEP_LIMIT)}` : null;
    }
    case "mcpToolCall": {
      const tool = field(item, "tool");
      return tool ? formatToolStep(`tool ${field(item, "server") ?? "mcp"}/${tool} (${status})`, item, status) : null;
    }
    case "dynamicToolCall": {
      const tool = field(item, "tool");
      const namespace = field(item, "namespace");
      return tool ? formatToolStep(`tool ${namespace ? `${namespace}/` : ""}${tool} (${status})`, item, status) : null;
    }
    case "toolCall": {
      const name = field(item, "name");
      return name ? formatToolStep(`tool ${clip(name, STEP_LIMIT)} (${status})`, item, status) : null;
    }
    case "webSearch": {
      const query = field(item, "query");
      return query ? `searched: ${clip(query, STEP_LIMIT)}` : null;
    }
    case "agentMessage": {
      const id = getString(item, "id") ?? "";
      if (getString(item, "phase") !== "commentary" || REASONING_ID.test(id)) return null;
      const text = getString(item, "text");
      return text?.trim() ? capturedNote(text) : null;
    }
    default:
      return null;
  }
}

const CAPTURED_TURNS = 60;

interface KeptStep {
  readonly id: string | null;
  readonly item: DynamicRecord;
  readonly text: string;
}

export const readCapturedSteps = Effect.fn("ProviderHistory.readCapturedSteps")(function* (
  client: AgentClient,
  threadId: string,
  turnId?: string,
) {
  if (!client.readHistory) return yield* providerFailure(new Error("Provider history reader is unavailable."));
  const captured = new Map<string, string>();
  const continuations = new Map<string, { steps: KeptStep[]; omitted: number }>();
  let kept: KeptStep[] = [];
  let size = 0;
  let omitted = 0;
  const trim = () => {
    while (size > TURN_LIMIT - 100 && kept.length) {
      size -= (kept.shift()?.text.length ?? 0) + 1;
      omitted += 1;
    }
  };
  const append = (step: KeptStep) => {
    kept.push(step);
    size += step.text.length + 1;
    trim();
  };
  yield* client.readHistory({ threadId, items: "full" }, (fragment) =>
    providerSync(() => {
      for (const item of fragment.items) {
        const id = getString(item, "id");
        const index = id === null ? -1 : kept.findIndex((step) => step.id === id);
        const earlier = kept[index];
        const merged = earlier ? { ...earlier.item, ...item } : item;
        const text = renderStep(merged);
        if (!text) continue;
        const step = { id, item: merged, text };
        if (earlier) {
          kept[index] = step;
          size += text.length - earlier.text.length;
          trim();
        } else append(step);
      }
      if (!fragment.complete) return true;
      const root = fragment.rootTurnId ?? fragment.turnId;
      const later = continuations.get(root);
      if (later?.omitted) {
        omitted += kept.length + later.omitted;
        kept = later.steps;
      } else if (later) {
        for (const step of later.steps) append(step);
      }
      if (fragment.rootTurnId) {
        if (kept.length) continuations.set(root, { steps: kept, omitted });
      } else {
        continuations.delete(root);
        if (kept.length) {
          captured.set(
            root,
            [
              "[work steps]",
              ...(omitted ? [`(${omitted} earlier steps left out)`] : []),
              ...kept.map((step) => step.text),
              "[end work steps]",
            ].join("\n"),
          );
        }
      }
      kept = [];
      size = 0;
      omitted = 0;
      return fragment.turnId !== turnId && captured.size < CAPTURED_TURNS;
    }),
  );
  return captured;
});

export function decodeCapturedSteps(text: string): Map<string, string> {
  const parsed = JSON.parse(text);
  if (!isRecord(parsed)) throw new Error("Invalid captured work steps.");
  return new Map(Object.entries(parsed).filter((entry): entry is [string, string] => isString(entry[1])));
}
