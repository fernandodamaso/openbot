import { INPUT_LIMITS } from "./input-limits";

const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/iu;
const EMAIL_LOCAL_PART_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/u;
export const ONE_TIME_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const ONE_TIME_CODE_LENGTH = 8;
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TEAM_HOST_PATTERN = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)-([a-z2-7]{8})-host\.openbot\.run$/u;
const TEAM_HOST_SLUG_MIN_LENGTH = 6;
const TEAM_HOST_SLUG_MAX_LENGTH = 44;
const ACCOUNT_NAME_UNSAFE_CHARACTER_PATTERN = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;
const ACCOUNT_NAME_FORMAT_CHARACTER_PATTERN = /\p{Cf}/u;
const ACCOUNT_NAME_ALLOWED_FORMAT_CHARACTERS = new Set(["\u200c", "\u200d"]);
const ACCOUNT_NAME_JOINER_NEIGHBOR_PATTERN = /[\p{L}\p{M}\p{N}\p{S}]/u;

export type ProfileNameValidationError = "required" | "unsafe" | "too-short" | "too-long";

export interface ProfileNameValidationResult {
  name: string;
  error: ProfileNameValidationError | null;
}

export function normalizeAccountName(value: string): string {
  return value
    .normalize("NFC")
    .replace(/\p{Zs}+/gu, " ")
    .trim();
}

export function hasUnsafeAccountNameCharacters(value: string): boolean {
  if (ACCOUNT_NAME_UNSAFE_CHARACTER_PATTERN.test(value)) return true;
  const characters = [...value];
  return characters.some((character, index) => {
    if (!ACCOUNT_NAME_FORMAT_CHARACTER_PATTERN.test(character)) return false;
    if (!ACCOUNT_NAME_ALLOWED_FORMAT_CHARACTERS.has(character)) return true;
    const previous = characters[index - 1];
    const next = characters[index + 1];
    return (
      previous === undefined ||
      next === undefined ||
      !ACCOUNT_NAME_JOINER_NEIGHBOR_PATTERN.test(previous) ||
      !ACCOUNT_NAME_JOINER_NEIGHBOR_PATTERN.test(next)
    );
  });
}

export function validateProfileName(value: string): ProfileNameValidationResult {
  const name = normalizeAccountName(value);
  if (hasUnsafeAccountNameCharacters(value)) return { name, error: "unsafe" };
  const length = countVisibleCharacters(name);
  if (length === 0) return { name, error: "required" };
  if (length < INPUT_LIMITS.profileNameMin) return { name, error: "too-short" };
  if (length > INPUT_LIMITS.profileName || name.length > INPUT_LIMITS.accountName) {
    return { name, error: "too-long" };
  }
  return { name, error: null };
}

function countVisibleCharacters(value: string): number {
  if (!Intl.Segmenter) return [...value].length;
  return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value)].length;
}

export function isValidHostname(value: string, requireDot = true): boolean {
  if (value.length === 0 || value.length > INPUT_LIMITS.hostname || (requireDot && !value.includes("."))) {
    return false;
  }
  return value.split(".").every((label) => label.length <= 63 && DOMAIN_LABEL_PATTERN.test(label));
}

export function normalizeEmailAddress(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  const parts = normalized.split("@");
  if (
    normalized.length > INPUT_LIMITS.email ||
    parts.length !== 2 ||
    !parts[0] ||
    parts[0].length > 64 ||
    !EMAIL_LOCAL_PART_PATTERN.test(parts[0]) ||
    !parts[1] ||
    !isValidHostname(parts[1])
  ) {
    return null;
  }
  return normalized;
}

export function normalizeOneTimeCode(value: string): string | null {
  const normalized = value.toUpperCase().replace(/[\s-]/gu, "");
  return normalized.length === ONE_TIME_CODE_LENGTH &&
    [...normalized].every((character) => ONE_TIME_CODE_ALPHABET.includes(character))
    ? normalized
    : null;
}

export function letterCodeCharacters(text: string): string {
  return text.replace(/[^0-9A-Za-z]/gu, "");
}

export function pastedLetterCode(text: string, length: number): string {
  const characters = letterCodeCharacters(text);
  if (characters.length <= length) return characters;
  const words = [...text.matchAll(/[0-9A-Za-z]+/gu)].map((match) => ({ at: match.index, text: match[0] }));
  const found = words.flatMap((_, index) => codeAt(text, words, index, length) ?? []);
  const isWhole = (code: string) => words.some((word) => word.text === code);
  const whole = found.filter(isWhole);
  const clear = whole.find((code) => !/^[A-Za-z]+[0-9]+$/u.test(code));
  if (clear) return isWhole(found[0] ?? "") ? clear : "";
  if (whole.length > 0 && whole.length < found.length) return "";
  if (found[0]) return found[0];
  const digits = characters.replace(/[^0-9]/gu, "");
  if (digits.length === length || digits === characters) return digits.slice(0, length);
  const capitals = words.filter((word) => word.text.length === length && /^[A-Z]+$/u.test(word.text));
  return capitals.length === 1 ? (capitals[0]?.text ?? "") : "";
}

const CODE_SPACE = /^[^\S\n]{1,2}$/u;
const CODE_DASH = /^[-\u2010-\u2015.·•_]$/u;

function codeAt(text: string, words: { at: number; text: string }[], index: number, length: number): string | null {
  const size = words[index]?.text.length ?? 0;
  const count = length / size;
  const parts = words.slice(index, index + count);
  if (parts.length !== count || parts.some((part) => part.text.length !== size)) return null;
  const code = parts.map((part) => part.text).join("");
  if (!/[0-9]/u.test(code)) return null;
  const gapAfter = (word: number) =>
    text.slice((words[word]?.at ?? 0) + (words[word]?.text.length ?? 0), words[word + 1]?.at);
  const neighbors = [
    { word: words[index - 1]?.text ?? "", gap: gapAfter(index - 1), before: true },
    { word: words[index + count]?.text ?? "", gap: gapAfter(index + count - 1), before: false },
  ].filter(({ word }) => /[0-9]/u.test(word));
  if (count === 1) return /[A-Za-z]/u.test(code) || !neighbors.some(({ gap }) => CODE_DASH.test(gap)) ? code : null;
  const gaps = parts.slice(1).map((_, part) => gapAfter(index + part));
  const spaced = gaps.every((gap) => CODE_SPACE.test(gap)) && parts.every((part) => /[0-9]/u.test(part.text));
  const dashed = size > 2 && gaps.every((gap) => CODE_DASH.test(gap));
  const continues = neighbors.some(
    ({ word, gap, before }) =>
      (word.length >= size || (before && word.length === 1)) && (CODE_SPACE.test(gap) || CODE_DASH.test(gap)),
  );
  return (spaced || dashed) && !continues ? code : null;
}

export function isUuidV4(value: string): boolean {
  return UUID_V4_PATTERN.test(value);
}

export function isOpenBotTeamApiHostname(value: string): boolean {
  const match = TEAM_HOST_PATTERN.exec(value);
  return Boolean(match && !value.startsWith("vnc-") && isValidTeamHostSlug(match[1]));
}

export type ServerNameIssue = "length" | "control-characters";

export function serverNameIssue(value: string): ServerNameIssue | null {
  const name = value.trim();
  if (name.length < INPUT_LIMITS.serverNameMin || name.length > INPUT_LIMITS.serverName) return "length";
  return /\p{Cc}/u.test(name) ? "control-characters" : null;
}

export function slugifyTeamServerName(value: string): string {
  const normalized = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase();
  return normalized
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, TEAM_HOST_SLUG_MAX_LENGTH)
    .replace(/-+$/gu, "");
}

function isValidTeamHostSlug(value: string | undefined): boolean {
  return Boolean(
    value &&
      value.length >= TEAM_HOST_SLUG_MIN_LENGTH &&
      value.length <= TEAM_HOST_SLUG_MAX_LENGTH &&
      !value.includes("--"),
  );
}

export function legacyAgentId(agentId: string): string {
  if (!agentId.startsWith("agent-") || !isGeneratedAgentId(agentId)) return agentId;
  return `bot-${agentId.slice("agent-".length)}`;
}

export function isGeneratedAgentId(agentId: string): boolean {
  const prefix = agentId.startsWith("agent-") ? "agent-" : agentId.startsWith("bot-") ? "bot-" : null;
  return prefix !== null && isUuidV4(agentId.slice(prefix.length));
}
