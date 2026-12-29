import { STUDIO_SHARE_URL_LIMIT, sharedAppLink } from "./game-studio";
import { integerInRange, isBoundedString, isIdentifier } from "./ipc-bounded-values";
import { isLiveKey } from "./live-apps";
import { isBoolean, isDynamicRecord, isNumber, isOneOf, isString } from "./runtime-values";

export const STUDIO_APP_DATA_LIMIT = 5 * 1_024 * 1_024;
export const STUDIO_APP_PIECE_LIMIT = 256 * 1_024;
export const STUDIO_APP_PIECES = 128;

export const STUDIO_COPY_NAME_LIMIT = 80;
export const STUDIO_COPY_PROBLEMS = ["closed", "engine", "failed"] as const;
export type StudioCopyProblem = (typeof STUDIO_COPY_PROBLEMS)[number];

export const STUDIO_ANSWER_LIMIT = 16_384;
export const STUDIO_ANSWERS_PER_PAGE = 200;
export const STUDIO_ANSWER_NAME_LIMIT = 200;

export type StudioAnswerFields = Record<string, string>;

export interface StudioAnswer {
  id: string;
  at: number;
  form: string;
  test: boolean;
  fields: StudioAnswerFields;
}

export interface StudioAppPatch {
  clear: boolean;
  set: Record<string, string>;
  remove: string[];
}

export type StudioAppInput =
  | { kind: "read"; agentId: string; from: number }
  | { kind: "write"; agentId: string; id: string; part: number; last: boolean; text: string }
  | { kind: "clear"; agentId: string }
  | { kind: "answers"; agentId: string; from: number }
  | { kind: "overview"; agentId: string }
  | { kind: "answer"; agentId: string; form: string; fields: StudioAnswerFields }
  | { kind: "clear-answers"; agentId: string }
  | { kind: "remix"; agentId: string; allow: boolean | null }
  | { kind: "copy"; agentId: string; url: string };

export type StudioAppDataInput = Exclude<StudioAppInput, { kind: "remix" | "copy" }>;

export type StudioAppResult =
  | { kind: "saved"; text: string; next: number | null; revision: number }
  | { kind: "answers"; answers: StudioAnswer[]; next: number | null; total: number; stale: boolean }
  | { kind: "overview"; answers: number; canChange: boolean }
  | { kind: "remix"; allowed: boolean }
  | { kind: "copied"; name: string }
  | { kind: "not-copied"; problem: StudioCopyProblem }
  | { kind: "written" }
  | { kind: "again" }
  | { kind: "full" }
  | { kind: "unavailable" };

const RESULT_KINDS: ReadonlySet<unknown> = new Set(["written", "again", "full", "unavailable"]);

function isPosition(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}

export function parseStudioAppInput(value: unknown): StudioAppInput {
  if (isDynamicRecord(value) && isIdentifier(value.agentId)) {
    const { agentId, kind, from, id, part, last, text, form, allow } = value;
    if (kind === "clear" || kind === "clear-answers" || kind === "overview") return { kind, agentId };
    if ((kind === "read" || kind === "answers") && isPosition(from)) return { kind, agentId, from };
    if (kind === "answer" && isLiveKey(form)) {
      const fields = studioAnswerFields(value.fields);
      if (fields) return { kind, agentId, form, fields };
    }
    if (kind === "remix" && (allow === null || isBoolean(allow))) return { kind, agentId, allow };
    if (kind === "copy" && isBoundedString(value.url, STUDIO_SHARE_URL_LIMIT)) {
      const url = sharedAppLink(value.url, true);
      if (url) return { kind, agentId, url };
    }
    if (
      kind === "write" &&
      isIdentifier(id) &&
      integerInRange(part, 0, STUDIO_APP_PIECES - 1) &&
      isBoolean(last) &&
      isBoundedString(text, STUDIO_APP_PIECE_LIMIT)
    )
      return { kind, agentId, id, part, last, text };
  }
  throw new Error("Invalid App Studio data request.");
}

export function readsStudioApp({ kind }: StudioAppInput): boolean {
  return kind === "read" || kind === "answers" || kind === "overview";
}

export function isStudioAnswer(value: unknown): value is StudioAnswer {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isPosition(value.at) &&
    isLiveKey(value.form) &&
    isBoolean(value.test) &&
    isDynamicRecord(value.fields) &&
    Object.values(value.fields).every(isString)
  );
}

function answerText(value: unknown): string {
  if (isString(value)) return value;
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(answerText).filter(Boolean).join("\n");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function studioAnswerFields(value: unknown): StudioAnswerFields | null {
  if (!isDynamicRecord(value)) return null;
  const fields = Object.entries(value).map(
    ([name, item]) => [name.slice(0, STUDIO_ANSWER_NAME_LIMIT), answerText(item)] as const,
  );
  const size = fields.reduce((sum, [name, text]) => sum + name.length + text.length, 0);
  return fields.length && size <= STUDIO_ANSWER_LIMIT ? Object.fromEntries(fields) : null;
}

export function isStudioAppResult(value: unknown): value is StudioAppResult {
  if (!isDynamicRecord(value)) return false;
  if (value.kind === "answers")
    return (
      Array.isArray(value.answers) &&
      value.answers.length <= STUDIO_ANSWERS_PER_PAGE &&
      value.answers.every(isStudioAnswer) &&
      (value.next === null || isPosition(value.next)) &&
      isPosition(value.total) &&
      isBoolean(value.stale)
    );
  if (value.kind === "overview") return isPosition(value.answers) && isBoolean(value.canChange);
  if (value.kind === "remix") return isBoolean(value.allowed);
  if (value.kind === "copied") return isBoundedString(value.name, STUDIO_COPY_NAME_LIMIT);
  if (value.kind === "not-copied") return isOneOf(STUDIO_COPY_PROBLEMS, value.problem);
  if (value.kind !== "saved") return RESULT_KINDS.has(value.kind);
  return (
    isBoundedString(value.text, STUDIO_APP_PIECE_LIMIT) &&
    (value.next === null || isPosition(value.next)) &&
    isPosition(value.revision)
  );
}

export function studioAppItems(value: unknown): Record<string, string> | null {
  if (!isDynamicRecord(value)) return null;
  const items: [string, string][] = [];
  let size = 0;
  for (const [key, item] of Object.entries(value)) {
    if (!isString(item)) return null;
    size += key.length + item.length;
    if (size > STUDIO_APP_DATA_LIMIT) return null;
    items.push([key, item]);
  }
  return Object.fromEntries(items);
}

export function studioAppPatch(value: unknown): StudioAppPatch | null {
  if (!isDynamicRecord(value) || !isBoolean(value.clear) || !Array.isArray(value.remove)) return null;
  const set = studioAppItems(value.set);
  const remove: string[] = [];
  let size = 0;
  for (const key of value.remove) {
    if (!isString(key)) return null;
    size += key.length;
    if (size > STUDIO_APP_DATA_LIMIT) return null;
    remove.push(key);
  }
  return set && { clear: value.clear, set, remove };
}

export function mergeStudioAppPatches(first: StudioAppPatch, second: StudioAppPatch): StudioAppPatch {
  if (second.clear) return second;
  const set = new Map(Object.entries(first.set));
  const remove = new Set(first.remove);
  for (const key of second.remove) {
    set.delete(key);
    remove.add(key);
  }
  for (const [key, value] of Object.entries(second.set)) {
    remove.delete(key);
    set.set(key, value);
  }
  return { clear: first.clear, set: Object.fromEntries(set), remove: [...remove] };
}
