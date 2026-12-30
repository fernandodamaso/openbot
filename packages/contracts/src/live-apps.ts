import { isDynamicRecord, isNumber, isString } from "./runtime-values";

export const LIVE_APP_PATH = "/_openbot/live/v1/";
export const LIVE_PAUSE_FILE = "pause.js";
export const LIVE_APP_FILE = "openbot-live.json";
export const LIVE_ROOM_PARAMETER = "room";
const CONFIG_VERSION = 1;

export const LIVE_FREE_MONTHLY_MICRODOLLARS = 10_000;
export const LIVE_MICRODOLLARS_PER_CREDIT = 10_000;
export const LIVE_CREDIT_BLOCK_FIRST = 1;
export const LIVE_CREDIT_BLOCK_BULK = 5;
export const LIVE_CREDIT_CAP_MAX = 10_000;
export const LIVE_CREDIT_PRESETS = [0, 25, 100, 500] as const;
export const LIVE_CREDIT_MODEL_ID = "live-apps";
export const LIVE_CREDITS_INTERNAL_PATH = "/v1/internal/live-credits";

export function isLiveCreditCap(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= LIVE_CREDIT_CAP_MAX;
}

export const LIVE_LIMITS = {
  playersPerRoom: 16,
  playersPerSite: 50,
  playerSecondsPerMonth: 500 * 60 * 60,
  watchers: 200,
  watchersPerNetwork: 100,
  batchCharacters: 32_768,
  batchRequests: 64,
  batchesPerSecond: 40,
  roomKeys: 200,
  roomCharacters: 65_536,
  sharedKeys: 500,
  valueCharacters: 4_096,
  keyCharacters: 64,
  nameCharacters: 32,
  scoresPerBoard: 1_000,
  boards: 20,
  topScores: 50,
  waitingAnswers: 2_000,
  answerCharacters: 40_960,
  answersPerPage: 100,
} as const;

export const LIVE_CLOSE = {
  replaced: 4000,
  full: 4001,
  limit: 4002,
  ended: 4003,
  missing: 4004,
  tooFast: 4008,
} as const;

export interface LiveAppConfig {
  version: typeof CONFIG_VERSION;
  ownerKeyHash: string;
  publicKey: string;
}

export function liveAppConfig(ownerKeyHash: string, publicKey: string): LiveAppConfig {
  return { version: CONFIG_VERSION, ownerKeyHash, publicKey };
}

export function decodeLiveAppConfig(value: unknown): LiveAppConfig | null {
  if (!isDynamicRecord(value) || value.version !== CONFIG_VERSION) return null;
  const { ownerKeyHash, publicKey } = value;
  if (!isString(ownerKeyHash) || !/^[a-f0-9]{64}$/u.test(ownerKeyHash)) return null;
  if (!isString(publicKey) || !/^[A-Za-z0-9+/]{87}=$/u.test(publicKey)) return null;
  return liveAppConfig(ownerKeyHash, publicKey);
}

export type LiveValue = string | number | boolean | null | readonly LiveValue[] | { readonly [key: string]: LiveValue };

export function liveValueText(value: unknown, limit: number): string | null {
  try {
    const text: string | undefined = JSON.stringify(value);
    return text !== undefined && text.length <= limit ? text : null;
  } catch {
    return null;
  }
}

export function isLiveKey(value: unknown): value is string {
  return isString(value) && value.length > 0 && value.length <= LIVE_LIMITS.keyCharacters && value !== "__proto__";
}

export function liveName(value: unknown): string {
  return isString(value) ? value.replace(/\s+/gu, " ").trim().slice(0, LIVE_LIMITS.nameCharacters) : "";
}

export function liveRoomCode(value: unknown): string | null {
  if (!isString(value)) return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{3,12}$/u.test(code) ? code : null;
}

const OPEN_ROOM_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const OPEN_ROOM_CODE = new RegExp(`^[${OPEN_ROOM_LETTERS}]{4}$`, "u");

export function newOpenRoomCode(): string {
  const bytes = [...crypto.getRandomValues(new Uint8Array(4))];
  return bytes.map((byte) => OPEN_ROOM_LETTERS[byte % OPEN_ROOM_LETTERS.length]).join("");
}

export function isOpenRoomCode(code: string): boolean {
  return OPEN_ROOM_CODE.test(code);
}

export function liveRoomSize(value: unknown): number {
  return Math.min(LIVE_LIMITS.playersPerRoom, Math.max(2, Math.trunc(Number(value)) || 2));
}

export function isLiveToken(value: unknown): value is string {
  return isString(value) && /^[a-f0-9]{32}$/u.test(value);
}

export interface LivePlayer {
  id: string;
  name: string;
  value: LiveValue;
}

export type LiveRoomRequest =
  | { t: "set"; k: string; v: LiveValue }
  | { t: "me"; v: LiveValue }
  | { t: "send"; to: string | null; d: LiveValue };

export type LiveRoomEvent =
  | { t: "hello"; id: string; code: string; host: string; players: LivePlayer[]; state: Record<string, LiveValue> }
  | { t: "join"; player: LivePlayer }
  | { t: "leave"; id: string; host: string }
  | { t: "set"; k: string; v: LiveValue; by: string }
  | { t: "me"; id: string; v: LiveValue }
  | { t: "msg"; from: string; d: LiveValue };

export type LiveSharedEvent =
  | { t: "all"; values: Record<string, LiveValue> }
  | { t: "set"; k: string; v: LiveValue }
  | { t: "remove"; k: string };

function isLiveValue(value: unknown): value is LiveValue {
  return liveValueText(value, LIVE_LIMITS.valueCharacters) !== null;
}

export function decodeLiveRoomRequests(text: string): LiveRoomRequest[] | null {
  if (text.length > LIVE_LIMITS.batchCharacters) return null;
  let values: unknown;
  try {
    values = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(values) || values.length > LIVE_LIMITS.batchRequests) return null;
  return values.flatMap((value) => decodeLiveRoomRequest(value) ?? []);
}

function decodeLiveRoomRequest(value: unknown): LiveRoomRequest | null {
  if (!isDynamicRecord(value)) return null;
  if (value.t === "set" && isLiveKey(value.k) && isLiveValue(value.v)) return { t: "set", k: value.k, v: value.v };
  if (value.t === "me" && isLiveValue(value.v)) return { t: "me", v: value.v };
  if (value.t === "send" && isLiveValue(value.d) && (value.to === undefined || value.to === null || isString(value.to)))
    return { t: "send", to: value.to ?? null, d: value.d };
  return null;
}

export type LiveSharedChange =
  | { op: "set"; key: string; value: string }
  | { op: "add"; key: string; amount: number }
  | { op: "remove"; key: string };

export function decodeLiveSharedChange(value: unknown): LiveSharedChange | null {
  if (!isDynamicRecord(value) || !isLiveKey(value.key)) return null;
  const { key } = value;
  if (value.op === "remove") return { op: "remove", key };
  if (value.op === "add")
    return isNumber(value.amount) && Number.isFinite(value.amount) ? { op: "add", key, amount: value.amount } : null;
  if (value.op !== "set") return null;
  const text = liveValueText(value.value, LIVE_LIMITS.valueCharacters);
  return text === null ? null : { op: "set", key, value: text };
}

export interface LiveScoreInput {
  board: string;
  token: string;
  name: string;
  score: number;
  lowest: boolean;
}

export function decodeLiveScore(value: unknown): LiveScoreInput | null {
  if (!isDynamicRecord(value) || !isLiveKey(value.board) || !isLiveToken(value.token)) return null;
  if (!isNumber(value.score) || !Number.isFinite(value.score)) return null;
  return {
    board: value.board,
    token: value.token,
    name: liveName(value.name),
    score: value.score,
    lowest: value.lowest === true,
  };
}

export interface LiveScore {
  rank: number;
  name: string;
  score: number;
  you: boolean;
}

export interface LiveSealedAnswer {
  id: number;
  at: number;
  form: string;
  sealed: string;
}

export function decodeLiveSealedAnswer(value: unknown): Pick<LiveSealedAnswer, "form" | "sealed"> | null {
  if (!isDynamicRecord(value) || !isLiveKey(value.form) || !isString(value.sealed)) return null;
  if (value.sealed.length > LIVE_LIMITS.answerCharacters || !/^[A-Za-z0-9+/]{100,}={0,2}$/u.test(value.sealed))
    return null;
  return { form: value.form, sealed: value.sealed };
}

export interface LiveSealedAnswers {
  answers: LiveSealedAnswer[];
  more: boolean;
}

export function decodeLiveSealedAnswers(value: unknown): LiveSealedAnswers | null {
  if (!isDynamicRecord(value) || !Array.isArray(value.answers) || typeof value.more !== "boolean") return null;
  const answers: LiveSealedAnswer[] = [];
  for (const item of value.answers) {
    const answer = decodeLiveSealedAnswer(item);
    if (!answer || !isDynamicRecord(item) || !isNumber(item.id) || !isNumber(item.at)) return null;
    answers.push({ id: item.id, at: item.at, ...answer });
  }
  return { answers, more: value.more };
}

export const LIVE_ANSWER_KEY_INFO = "openbot-live-answer-v1";
export const LIVE_ANSWER_KEY_BYTES = 65;
export const LIVE_ANSWER_IV_BYTES = 12;

export interface LiveOwnerData {
  shared: Record<string, LiveValue>;
  scores: Record<string, { name: string; score: number }[]>;
  players: number;
  seconds: number;
}

export function decodeLiveOwnerData(value: unknown): LiveOwnerData | null {
  if (!isDynamicRecord(value) || !isNumber(value.players) || !isNumber(value.seconds)) return null;
  const shared = liveValues(value.shared);
  if (!shared || !isDynamicRecord(value.scores)) return null;
  const scores: LiveOwnerData["scores"] = {};
  for (const [board, rows] of Object.entries(value.scores)) {
    if (!Array.isArray(rows)) return null;
    scores[board] = rows.flatMap((row) =>
      isDynamicRecord(row) && isNumber(row.score) ? [{ name: liveName(row.name), score: row.score }] : [],
    );
  }
  return { shared, scores, players: value.players, seconds: value.seconds };
}

function liveValues(value: unknown): Record<string, LiveValue> | null {
  if (!isDynamicRecord(value)) return null;
  const values: Record<string, LiveValue> = {};
  for (const [key, item] of Object.entries(value)) if (isLiveKey(key) && isLiveValue(item)) values[key] = item;
  return values;
}
