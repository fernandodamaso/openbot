import { homedir } from "node:os";
import { basename } from "node:path";
import { type DynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { redactText } from "@openbot/logging";
import { bridgedToolName, getArray, getRecord, getString, isRecord, type ThreadItem } from "../protocol";

const QUOTE_LIMIT = 48;
const SHELL_WRAPPER = /^(?:\S*\/)?(?:ba|z|da)?sh\s+-l?c\s+['"]?/u;
const PREFIX_VALUE_OPTIONS = new Map<string, ReadonlySet<string>>([
  [
    "sudo",
    new Set([
      "-u",
      "-g",
      "-h",
      "-p",
      "-C",
      "-D",
      "-R",
      "-T",
      "-U",
      "-r",
      "-t",
      "--user",
      "--group",
      "--host",
      "--prompt",
      "--chdir",
    ]),
  ],
  ["time", new Set(["-f", "--format", "-o", "--output"])],
  ["nice", new Set(["-n", "--adjustment"])],
  ["command", new Set()],
  ["exec", new Set(["-a"])],
  ["env", new Set(["-u", "--unset", "-C", "--chdir"])],
  ["nohup", new Set()],
  ["timeout", new Set(["-s", "--signal", "-k", "--kill-after"])],
  ["&", new Set()],
]);
const SETUP_PROGRAMS = new Set([
  "cd",
  "export",
  "set",
  "source",
  "set-location",
  "sl",
  "push-location",
  "pushd",
  "popd",
  "umask",
  "ulimit",
  "unset",
  "shopt",
  ".",
  ":",
  "true",
]);
const READ_PROGRAMS = new Set(["cat", "head", "tail", "less", "more", "bat", "sed", "awk", "jq", "wc", "file", "stat"]);
const LIST_PROGRAMS = new Set(["ls", "find", "fd", "tree", "mdfind", "locate"]);
const SEARCH_PROGRAMS = new Set(["rg", "grep", "ag", "ack", "git-grep"]);
const PROCESS_PROGRAMS = new Set(["ps", "top", "htop", "lsof", "pgrep", "vm_stat", "iostat", "uptime", "pmset"]);

export function stepLabel(item: ThreadItem): string | null {
  const actions = codexActionLabel(item);
  if (actions) return actions;
  const type = item.type.toLowerCase();
  const name = (getString(item, "name") ?? "").toLowerCase();
  const query = getString(item, "query") ?? getString(item, "pattern");
  if (query && (type === "websearch" || name === "websearch"))
    return sourceText("status.agent.webSearching", { query: quote(query) });
  const searched = webSearchQuery(item);
  if (searched) return sourceText("status.agent.webSearching", { query: quote(searched) });
  const url = getString(item, "url");
  const host = url ? urlHost(url) : null;
  if (host) return sourceText("status.agent.urlFetching", { host });
  const path = getString(item, "path");
  if (path && name === "read") return sourceText("status.agent.fileReading", { name: fileName(path) });
  if (query && (name === "grep" || name === "glob"))
    return sourceText("status.agent.textSearching", { query: quote(query) });
  const pattern = searchPattern(item);
  if (pattern) return sourceText("status.agent.textSearching", { query: quote(pattern) });
  const command = shellCommand(item);
  return command ? commandLabel(command) : null;
}

function searchPattern(item: ThreadItem): string | null {
  if (getString(item, "toolKind") !== "search") return null;
  return getString(getRecord(item, "arguments"), "pattern")?.trim() || null;
}

function webSearchQuery(item: ThreadItem): string | null {
  if (bridgedToolName(item) !== "openbot.web_search") return null;
  return getString(getRecord(getRecord(item, "arguments"), "arguments"), "query");
}

function codexActionLabel(item: ThreadItem): string | null {
  if (item.type !== "commandExecution") return null;
  const action = getArray(item, "commandActions").find(isRecord);
  if (!action) return null;
  const path = getString(action, "path");
  switch (action.type) {
    case "read": {
      const name = getString(action, "name") ?? path;
      return name ? sourceText("status.agent.fileReading", { name: fileName(name) }) : null;
    }
    case "listFiles":
      return path
        ? sourceText("status.agent.filesListing", { path: shownPath(path) })
        : sourceText("status.agent.filesLooking");
    case "search": {
      const query = getString(action, "query");
      return query ? sourceText("status.agent.textSearching", { query: quote(query) }) : null;
    }
    default:
      return null;
  }
}

export function shellCommand(item: DynamicRecord): string | null {
  const command = getString(item, "command");
  if (command) return command;
  if (getString(item, "toolKind") !== "execute") return null;
  const input = getRecord(item, "arguments");
  const value = input?.command ?? input?.cmd;
  if (isString(value)) return value;
  return Array.isArray(value) && value.every(isString) ? value.join(" ") : null;
}

function commandLabel(line: string): string | null {
  const command = line.trim().replace(SHELL_WRAPPER, "");
  for (const part of command.split(/&&|\|\||;|\n/u)) {
    const words = (part.split("|")[0] ?? "").match(/(?:'[^']*'|"[^"]*"|\S)+/gu) ?? [];
    dropPrefixWords(words);
    const first = words[0] ?? "";
    if (first.startsWith("@")) return sourceText("status.agent.commandRunningUnnamed");
    if (/^\$[\w:]+(?:=|$)/u.test(first) || first.startsWith("{")) continue;
    const program = basename(first.replace(/['"]/gu, ""));
    if (!program || SETUP_PROGRAMS.has(program.toLowerCase())) continue;
    return programLabel(program, words.slice(1));
  }
  return null;
}

function dropPrefixWords(words: string[]): void {
  while (words.length > 0) {
    const word = words[0] ?? "";
    const valueOptions = PREFIX_VALUE_OPTIONS.get(word);
    if (!valueOptions && !/^[A-Za-z_][A-Za-z0-9_]*=/u.test(word)) return;
    words.shift();
    if (!valueOptions) continue;
    while (words[0]?.startsWith("-")) {
      const option = words.shift() ?? "";
      if (valueOptions.has(option)) words.shift();
    }
    if (word === "timeout" && words[0] && !words[0].startsWith("/")) words.shift();
  }
}

function programLabel(program: string, args: string[]): string {
  if (program === "du") return sourceText("status.agent.folderSizesMeasuring");
  if (program === "df") return sourceText("status.agent.diskSpaceChecking");
  if (PROCESS_PROGRAMS.has(program)) return sourceText("status.agent.processesChecking");
  if (SEARCH_PROGRAMS.has(program)) return sourceText("status.agent.filesSearchingText");
  if (LIST_PROGRAMS.has(program)) {
    const path = args.find((arg) => !arg.startsWith("-"));
    return path && program !== "find"
      ? sourceText("status.agent.filesListing", { path: shownPath(path) })
      : sourceText("status.agent.filesLooking");
  }
  if (READ_PROGRAMS.has(program)) {
    const path = args.filter((arg) => !arg.startsWith("-") && /[./]/u.test(arg)).at(-1);
    return path
      ? sourceText("status.agent.fileReading", { name: fileName(path) })
      : sourceText("status.agent.filesReading");
  }
  if (program === "git") {
    const sub = args.find((arg) => !arg.startsWith("-"));
    return sub && ["status", "log", "diff", "show", "blame", "branch"].includes(sub)
      ? sourceText("status.agent.gitChecking")
      : sourceText("status.agent.commandRunning", { program: "git" });
  }
  if (program === "curl" || program === "wget") {
    const host = args.map(urlHost).find(isString);
    return host
      ? sourceText("status.agent.urlFetching", { host })
      : sourceText("status.agent.commandRunning", { program });
  }
  return sourceText("status.agent.commandRunning", { program: quote(program) });
}

function urlHost(value: string): string | null {
  try {
    const url = new URL(value.replace(/^['"]|['"]$/gu, ""));
    return url.protocol === "http:" || url.protocol === "https:" ? url.hostname : null;
  } catch {
    return null;
  }
}

function fileName(path: string): string {
  return quote(basename(path.replace(/^['"]|['"]$/gu, "")) || path);
}

function shownPath(path: string): string {
  const home = homedir();
  const clean = path.replace(/^['"]|['"]$/gu, "");
  return quote(clean === home ? "~" : clean.startsWith(`${home}/`) ? `~${clean.slice(home.length)}` : clean);
}

export function toolLabel(tool: string, redact: (text: string) => string): string | null {
  const name = quote(redact(tool));
  return name ? sourceText("status.agent.toolUsing", { tool: name }) : null;
}

export function appToolLabel(server: string, tool: string, redact: (text: string) => string): string | null {
  const app = quote(redact(server));
  const name = quote(redact(tool));
  return app && name ? sourceText("status.agent.appToolUsing", { tool: name, app }) : null;
}

function quote(value: string): string {
  const redacted = redactText(value.trim());
  return redacted.length > QUOTE_LIMIT ? `${redacted.slice(0, QUOTE_LIMIT - 1)}…` : redacted;
}
