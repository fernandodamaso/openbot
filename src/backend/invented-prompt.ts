import { insideCodeFence } from "@openbot/contracts/markdown-lists";
import { endsReply } from "./text-tool-call";

export type InventedPromptMatch = "whole" | "partial" | "none";

export class InventedPromptFilter {
  #shown = "";
  #atLineStart = true;
  #held = "";
  #cut = false;

  constructor(private readonly match: (text: string, endedAfter?: string) => InventedPromptMatch) {}

  get hiding(): boolean {
    return this.#cut || this.#held !== "";
  }

  push(text: string): string {
    if (this.#cut) return "";
    let rest = this.#held + text;
    let shown = "";
    this.#held = "";
    while (rest) {
      const lineEnd = rest.indexOf("\n") + 1 || rest.length;
      const found = this.#findStart(rest, lineEnd, shown);
      const end = found?.at ?? lineEnd;
      shown += rest.slice(0, end);
      if (end > 0) this.#atLineStart = rest[end - 1] === "\n";
      rest = rest.slice(end);
      if (!found) continue;
      this.#cut = found.match === "whole";
      this.#held = this.#cut ? "" : rest;
      break;
    }
    this.#shown += shown;
    return shown;
  }

  end(): { rest: string; cut: boolean } {
    const cut = this.#cut || this.match(`${this.#held}\n`, this.#shown) === "whole";
    const rest = cut ? "" : this.#held;
    this.#shown = "";
    this.#atLineStart = true;
    this.#held = "";
    this.#cut = false;
    return { rest, cut };
  }

  #findStart(rest: string, lineEnd: number, before: string): { at: number; match: InventedPromptMatch } | null {
    for (const at of [this.#atLineStart ? 0 : -1, systemNoteStart(rest.slice(0, lineEnd))]) {
      if (at < 0) continue;
      const match = this.#matchOutsideCode(rest.slice(at), before + rest.slice(0, at));
      if (match !== "none") return { at, match };
    }
    return null;
  }

  #matchOutsideCode(text: string, before: string): InventedPromptMatch {
    const match = this.match(text);
    if (match === "none") return match;
    return insideCodeFence(this.#shown + before + text.charAt(0)) ? "none" : match;
  }
}

const REQUEST_TAG = "<USER_REQUEST>";
const REQUEST_TAGS = [REQUEST_TAG, "</USER_REQUEST>"];
const LEADING_REQUEST_TAGS = /^(?:<\/?USER_REQUEST>\s*)*/u;
const SYSTEM_NOTE = "The following is a <SYSTEM_MESSAGE> not actually sent by the user.";
const SYSTEM_TAG = "<SYSTEM_MESSAGE>";
const ROLE_LINES = ["user", "user:", "ユーザー", "ユーザー:", "USER_REQUEST", "USER_REQUEST:"];
const REQUEST_LINES = [REQUEST_TAG, "USER_REQUEST", "USER_REQUEST:"];
const REQUEST_END = /\n<\/USER_REQUEST>\s*<ADDITIONAL_METADATA>/u;

function systemNoteStart(line: string): number {
  const whole = line.lastIndexOf(SYSTEM_NOTE);
  if (whole >= 0) return whole;
  for (let at = Math.max(0, line.length - SYSTEM_NOTE.length); at < line.length; at++)
    if (SYSTEM_NOTE.startsWith(line.slice(at))) return at;
  return -1;
}

function matchOnlyRequestTags(text: string, endedAfter: string | undefined): InventedPromptMatch {
  const tags = LEADING_REQUEST_TAGS.exec(text)?.[0] ?? "";
  const rest = text.slice(tags.length);
  if (endedAfter === undefined) return REQUEST_TAGS.some((tag) => tag.startsWith(rest)) ? "partial" : "none";
  if (!tags || rest) return "none";
  const before = endedAfter.trimEnd();
  return endsReply(before, endedAfter.slice(before.length), tags.split("<").length - 1) ? "whole" : "none";
}

export function matchAntigravityPrompt(text: string, endedAfter?: string): InventedPromptMatch {
  const onlyTags = matchOnlyRequestTags(text, endedAfter);
  if (onlyTags !== "none") return onlyTags;
  const lineEnd = text.indexOf("\n");
  const line = (lineEnd < 0 ? text : text.slice(0, lineEnd)).trimEnd();
  const isSystemNote = line.startsWith(SYSTEM_NOTE);
  if (lineEnd < 0)
    return text &&
      (isSystemNote || [...ROLE_LINES, SYSTEM_NOTE].some((start) => start.startsWith(text) || start === line))
      ? "partial"
      : "none";
  const next = text.slice(lineEnd).trimStart();
  if (isSystemNote) {
    if (/^<SYSTEM_MESSAGE>[ \t]*\r?\n/u.test(next)) return "whole";
    return SYSTEM_TAG.startsWith(next.trimEnd()) ? "partial" : "none";
  }
  if (ROLE_LINES.includes(line)) {
    if (/^<USER_REQUEST>[ \t]*\r?\n/u.test(next) || next.startsWith(SYSTEM_NOTE)) return "whole";
    if ([REQUEST_TAG, SYSTEM_NOTE].some((start) => start.startsWith(next.trimEnd()))) return "partial";
  }
  if (!REQUEST_LINES.includes(line)) return "none";
  return REQUEST_END.test(text) ? "whole" : "partial";
}
