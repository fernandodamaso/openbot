import { insideCodeFence } from "@openbot/contracts/markdown-lists";

export const CLAUDE_TASK_HEADER = "[SYSTEM NOTIFICATION - NOT USER INPUT]";
export const CLAUDE_TASK_START = "<task-notification>";
export const CLAUDE_TASK_TRAILER =
  /^(?:Read the output file to retrieve the result|Full transcript available at): [^\r\n<]+/;
const CLAUDE_TASK_END = "</task-notification>";
const REMINDER_START = "<system-reminder>";
const REMINDER_END = "</system-reminder>";
const HOOK_TEXT = "UserPromptSubmit hook additional context:";

const NOTICE_START =
  /(?:<system-reminder>\s*)?(?:(?<=^[ \t]*)[Ss]ystem:?\s*)?\[SYSTEM NOTIFICATION - NOT USER INPUT\]\s*(?:This is an automated background-task event[^<]{0,1500})?<task-notification>|(?<=^[ \t]*)(?:<system-reminder>\s*)?<task-notification>/gmu;
const NOTICE_REST =
  /^(?:\s*(?:Read the output file to retrieve the result|Full transcript available at): [^\r\n<]+)?(?:\s*<\/system-reminder>)?(?:\s*(?:<system-reminder>\s*)?UserPromptSubmit hook additional context:\s*<openbot_reply_language>[\s\S]*?<\/openbot_reply_language>(?:\s*<\/system-reminder>)?)?/u;
const BLANK_LINES = /^(?:[ \t]*\r?\n)*/u;
const OPEN_NOTICE =
  /(?:(?<=^[ \t]*)[Ss]ystem:?\s*)?\[SYSTEM NOTIFICATION - NOT USER INPUT\]|<system-reminder>|(?<=^[ \t]*)<task-notification>/gmu;
const ROLE_START = /(?<=(?:^|\n)[ \t]*)[Ss]ystem:?\s*$/u;
const NOTICE_STARTS = [CLAUDE_TASK_HEADER, "System", "system", REMINDER_START, CLAUDE_TASK_START];
const FULL_STARTS = [CLAUDE_TASK_HEADER, REMINDER_START, CLAUDE_TASK_START];
const REST_STARTS = [
  REMINDER_END,
  HOOK_TEXT,
  "Read the output file to retrieve the result: ",
  "Full transcript available at: ",
];

interface TaskNotice {
  start: number;
  end: number;
}

export function claudeTaskNoticeEnd(text: string, start: number): number {
  const end = text.indexOf(CLAUDE_TASK_END, start);
  if (end < 0) return -1;
  const body = text.slice(start, end);
  if (!body.includes("<result>") || body.includes("</result>")) return end + CLAUDE_TASK_END.length;
  const resultEnd = text.indexOf("</result>", end);
  const lastEnd = resultEnd < 0 ? -1 : text.indexOf(CLAUDE_TASK_END, resultEnd);
  return lastEnd < 0 ? -1 : lastEnd + CLAUDE_TASK_END.length;
}

function isQuoted(before: string): boolean {
  const line = before.slice(before.lastIndexOf("\n") + 1);
  return (
    /^(?:\s*>| {4}|\t)|["'“”‘«„「]$/u.test(line) || line.split("`").length % 2 === 0 || insideCodeFence(`${before}<`)
  );
}

function readNotices(text: string): { notices: TaskNotice[]; shown: string } {
  const notices: TaskNotice[] = [];
  let shown = "";
  let from = 0;
  for (const match of text.matchAll(NOTICE_START)) {
    if (match.index < from) continue;
    const before = shown + text.slice(from, match.index);
    if (isQuoted(before)) continue;
    const start = match.index + match[0].length - CLAUDE_TASK_START.length;
    const end = claudeTaskNoticeEnd(text, start);
    if (end < 0 || !text.slice(start, end).includes("<task-id>")) continue;
    from = end + (NOTICE_REST.exec(text.slice(end))?.[0].length ?? 0);
    from += BLANK_LINES.exec(text.slice(from))?.[0].length ?? 0;
    if (!text.slice(from).trim()) from = text.length;
    notices.push({ start: match.index, end: from });
    if (from === text.length) shown = before.trimEnd();
    else shown = /(?:^|\n)[ \t]*$/u.test(before) ? before : `${before}\n\n`;
  }
  return { notices, shown: shown + text.slice(from) };
}

export function withoutClaudeTaskNotices(text: string): string {
  return text.includes(CLAUDE_TASK_START) ? readNotices(text).shown : text;
}

function settledTail(text: string, from: number): number {
  let end = text.length;
  for (let at = Math.max(from, end - CLAUDE_TASK_HEADER.length); at < end; at += 1)
    if (NOTICE_STARTS.some((start) => start.startsWith(text.slice(at)))) end = at;
  const role = ROLE_START.exec(text.slice(Math.max(from, end - 100), end));
  return role ? end - role[0].length : end;
}

function settledLength(text: string): number {
  if (!FULL_STARTS.some((start) => text.includes(start))) return settledTail(text, 0);
  const { notices, shown } = readNotices(text);
  const last = notices.at(-1);
  const from = last?.end ?? 0;
  const rest = text.slice(from);
  const next = rest.trimStart();
  if (last && (!next || REST_STARTS.some((start) => start.startsWith(next) || next.startsWith(start))))
    return last.start;
  const before = shown.slice(0, shown.length - rest.length);
  for (const { index } of text.matchAll(OPEN_NOTICE))
    if (index >= from && !isQuoted(before + text.slice(from, index))) return index;
  return settledTail(text, from);
}

export class ClaudeTaskNoticeFilter {
  #text = "";
  #sent = 0;

  push(delta: string, ended: boolean): string {
    this.#text += delta;
    const shown = withoutClaudeTaskNotices(ended ? this.#text : this.#text.slice(0, settledLength(this.#text)));
    const next = shown.slice(this.#sent);
    this.#sent = ended ? 0 : Math.max(this.#sent, shown.length);
    if (ended) this.#text = "";
    return next;
  }
}
