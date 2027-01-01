import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { COMPUTER_USE_MCP_SERVER_NAME } from "@openbot/contracts/ipc";
import { isString } from "@openbot/contracts/runtime-values";
import { providerMcpServerName } from "../mcp-provider-shapes";
import { cutWithSign } from "../model-text-limit";
import { getRecord, getString } from "../protocol";

export interface McpAsker {
  readonly name: string;
  readonly servers: readonly string[];
  readonly redact: (text: string) => string;
}

const LONGEST_NAME = 60;
const SHORTEST_VALUE = 40;
const LONGEST_VALUE = 600;
const DETAIL_BUDGET = 1_600;
const UNSEEN_CHARACTERS = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;

export function readableToolName(tool: string, server: string): string {
  const words = tool.replace(/[-_]+/gu, " ").trim();
  const prefix = `${server.replace(/[-_]+/gu, " ").trim()} `;
  const shown = words.toLowerCase().startsWith(prefix.toLowerCase()) ? words.slice(prefix.length) : words;
  return shown || tool;
}

export function shownName(name: string): string {
  return shownLine(name, LONGEST_NAME * 2);
}

export function askedAppName(server: string, asker: McpAsker): string {
  if (server === COMPUTER_USE_MCP_SERVER_NAME) return "Computer Use";
  return asker.servers.find((name) => providerMcpServerName(name) === server) ?? server;
}

export function askedAction(params: unknown, server: string, asker: McpAsker): string {
  const meta = getRecord(params, "_meta");
  const tool = getString(meta, "tool_name") ?? "";
  const title = getString(meta, "tool_title")?.trim() || sentence(readableToolName(tool, server));
  const values = Object.entries(getRecord(meta, "tool_params") ?? {});
  const limit = Math.min(
    LONGEST_VALUE,
    Math.max(SHORTEST_VALUE, Math.floor(DETAIL_BUDGET / Math.max(1, values.length)) - LONGEST_NAME),
  );
  const lines = [shownLine(asker.redact(title), LONGEST_NAME * 2)].filter(Boolean);
  let length = lines.join("\n").length;
  for (const [name, value] of values) {
    const label = sentence(cutWithSign(plainLine(asker.redact(name).replace(/[-_]+/gu, " ")), LONGEST_NAME));
    const named = asker.redact(`${name}: ${valueText(value)}`);
    const masked = named.startsWith(`${name}: `) ? named.slice(name.length + 2) : named;
    const line = shownLine(`${label}: ${masked}`, label.length + limit);
    if (length + line.length + 1 > INPUT_LIMITS.promptQuestion - 2) {
      lines.push("…");
      break;
    }
    lines.push(line);
    length += line.length + 1;
  }
  return lines.join("\n");
}

function valueText(value: unknown): string {
  if (isString(value)) return value;
  if (Array.isArray(value) && value.every((entry) => entry === null || typeof entry !== "object"))
    return value.join(", ");
  return JSON.stringify(value) ?? "";
}

function sentence(text: string): string {
  return `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
}

function plainLine(text: string): string {
  return text.replace(UNSEEN_CHARACTERS, " ").replace(/\s+/gu, " ").trim();
}

function shownLine(text: string, limit: number): string {
  return cutWithSign(plainLine(text), limit)
    .replace(/[\\*`~\]<$|]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|&(?=#?\w+;)/gu, "\\$&")
    .replace(/^[#\-+=:>]/u, "\\$&")
    .replace(/^(\d+)([.)])/u, "$1\\$2");
}
