import { dummyLogger, type Logger } from "ts-log";

export { maskIdentifiers } from "./identifiers";
export type { Logger };
export { dummyLogger };

export type LogValue = string | number | boolean | bigint | null | undefined | LogValue[] | { [key: string]: LogValue };

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "silent";

const LEVEL_RANK: Record<LogLevel, number> = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, silent: 60 };
const LOG_LEVELS: LogLevel[] = ["trace", "debug", "info", "warn", "error", "silent"];

const SECRET_LABEL = `[A-Za-z0-9_.-]{0,64}(?:password|passwd|passphrase|secret|token|credential|authorization|cookie|api[_-]?key|private[_-]?key|signing[_-]?key)[A-Za-z0-9_.-]{0,64}`;

const BEARER_SECRET = /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/giu;
const AUTH_HEADER_SECRET = /(authorization["']?\s*[=:]+\s*)[A-Za-z][A-Za-z0-9_-]{0,31}\s+[A-Za-z0-9._~+/=-]{8,}/giu;
const CREDENTIAL_ASSIGNMENT = new RegExp(
  String.raw`(["']?(?:${SECRET_LABEL})["']?\s*[=:]+\s*)(\[redacted\]|"[^"]*"|'[^']*'|[^\s,;)}\]]+)`,
  "giu",
);
const KNOWN_SECRET_PREFIXES =
  /(^|[^A-Za-z0-9_-])(?:(?:sk-ant|sk-|sk_|xai-|ghp_|gho_|ghu_|ghr_|ghs_|github_pat_|AKIA|xox[abeoprs]-|xapp-|glpat-|rk_live_|rk_test_)[A-Za-z0-9._-]{8,}|whsec_[A-Za-z0-9+/=._-]{8,}|AIza[A-Za-z0-9_-]{30,}|(?:npm|hf|gsk)_[A-Za-z0-9]{30,}|ASIA[A-Z0-9]{16}(?![A-Za-z0-9])|ya29\.[A-Za-z0-9_-]{20,}|oba1\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|1\/\/0[A-Za-z0-9_-]{20,}|GOCSPX-[A-Za-z0-9_-]{20,}|(?:bot)?\d{6,12}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-]))/g;
const WEBHOOK_URL_SECRET =
  /(https:\/\/(?:hooks\.slack\.com\/(?:services|workflows|triggers)\/|(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/))(?!\[redacted\])[^\s"'<>?#)\]]+/giu;
const JSON_WEB_TOKEN = /(^|[^A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
const PEM_PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----(?:[\s\S]{0,16384}?-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|(?:\\[rn]|\s)*[A-Za-z0-9+/=]{16,}[\s\S]*$)/gu;
const COOKIE_HEADER =
  /(\bcookie["']?\s*:\s*["']?)[^\s=;,"'\\]{1,256}=(?:\\.|"[^"\r\n\\]{0,4096}"(?=;|[ \t]*(?:[\r\n]|$))|[^\r\n"'\\])*/giu;
const QUERY_SECRET = /([?&](?:key|code|ticket|sig)=)(?!\[redacted\])(?=[^&#\s"'<>)\]]{0,256}\d)[^&#\s"'<>)\]]{8,}/giu;
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/?#@[\]"'<>]{0,256}:)[^\s/?#@"'<>]{1,256}(?=@)/giu;
const EMAIL = /[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,255}\.[A-Z]{2,24}/giu;
const SECRET_KEY = new RegExp(`^(?:${SECRET_LABEL}|keys?)$`, "iu");

const JSON_BARE_KEY = /("keys?"\s*:\s*)(\[redacted\]|"[^"]*"|'[^']*'|[^\s,;)}\]]+)/giu;

const HEADER_KEY = /^headers$/iu;

const MAX_PARAM_LENGTH = 2_000;

const UNSERIALIZABLE = "[unserializable]";

const MIN_REGISTERED_SECRET_LENGTH = 8;
const MIN_SHORT_SECRET_LENGTH = 4;
const SHORT_NUMBER = /^[0-9]{4,7}$/u;
const ORDINARY_WORD_OR_NUMBER = /^(?:\p{Lu}?\p{Ll}+|\p{Lu}+|[\p{Lo}\p{M}]+|\p{N}+)$/u;
const ORDINARY_WORD_MAX_LENGTH = 15;
const NUMBER_LABEL = [
  String.raw`(?<!\p{Script=Latin})pin(?:s|codes?)?(?!\p{Script=Latin})`,
  String.raw`(?<!\p{L})пин(?:а|у|ом)?(?!\p{L})`,
  String.raw`(?<!\p{L})(?:secret|clave|pwd|sandi)(?!\p{L})`,
  "pass(?:word|wd|code|phrase|wort)|api[ _-]?key|kennwort|wachtwoord|contraseña|senha|mot de passe|code secret",
  "hasł|haseł|şifre|parola|парол|كلمة (?:ال)?(?:مرور|سر)|סיסמ|パスワード|パスコード|暗証番号|비밀번호|암호|密码|密碼|รหัส",
].join("|");
const SAME_FIELD = String.raw`(?:[^\n.!?;,]|,(?!\s*["{[]))`;
const LABEL_BEFORE_NUMBER = new RegExp(
  String.raw`(?:${NUMBER_LABEL})${SAME_FIELD}{0,30}(?::[^\p{L}\p{N}]{0,16})?$`,
  "iu",
);
const LABEL_AFTER_NUMBER = new RegExp(String.raw`^(?:(?!\p{N})${SAME_FIELD}){0,16}(?:${NUMBER_LABEL})`, "iu");
const LABEL_NAME = new RegExp(NUMBER_LABEL, "iu");
const LABEL_REACH = 80;
const LABELED_NUMBER = "\uFDD0";
const LABEL_AFTER_HOLD_BACK = 48;
const RULE_WORD =
  /password|passwd|passphrase|secret|token|credential|authorization|cookie|api[_-]?key|private[_-]?key|signing[_-]?key|bearer|basic|digest|headers|keys?/iu;
const TOKEN_CHARACTER = /[A-Za-z0-9._~+/@%-]/u;
const URL_HOST = /((?:^|[^A-Za-z0-9+.-])https?:\/\/(?:[^\s/?#@]*@)?)([\p{L}\p{N}.-]+)/giu;
const VALUE_MARKER = "__openbot_registered_value__";
const LABEL_MARKER = "__openbot_registered_secret_authorization";
const MARKERS = new RegExp(`${VALUE_MARKER}|${LABEL_MARKER}`, "gu");
const registeredSecrets = new Set<string>();
const oneTimeCodes = new Set<string>();

interface SavedValues {
  pattern: RegExp | null;
  tokenPattern: RegExp | null;
  values: readonly string[];
  shorterPrefixes: ReadonlyMap<string, readonly string[]> | null;
  labeledNumbers: RegExp | null;
}

const NO_SAVED_VALUES: SavedValues = {
  pattern: null,
  tokenPattern: null,
  values: [],
  shorterPrefixes: null,
  labeledNumbers: null,
};
const ISO_TIMESTAMP_SUBSTRING = /^[0-9T:.Z+-]+$/u;
let savedValues = NO_SAVED_VALUES;
let publishCheckValues = NO_SAVED_VALUES;
let longestSpacedSecret = 0;
let savedValuesVersion = 0;
let savedValuesMayMatchIsoTimestamp = false;
const publicValues = new Set<string>();

export function secretRegistryVersion() {
  return savedValuesVersion;
}

export function secretRegistryMayMatchIsoTimestamp() {
  return savedValuesMayMatchIsoTimestamp;
}

export function registerPublicValues(values: Iterable<string>): void {
  const size = publicValues.size;
  for (const value of values) if (value) publicValues.add(value);
  if (publicValues.size !== size) savedValuesVersion += 1;
}

function isPublicValueAround(candidate: string, secret: string): boolean {
  return candidate.length > secret.length && candidate.includes(secret) && publicValues.has(candidate);
}

function isPublicToken(token: string, secret: string): boolean {
  if (publicValues.size === 0) return false;
  if (isPublicValueAround(token, secret)) return true;
  return token.endsWith(".") && isPublicValueAround(token.replace(/\.+$/u, ""), secret);
}

interface SecretValueOptions {
  allowShort?: boolean;
  oneTimeCode?: boolean;
}

export function registerSecretValue(value: string, options: SecretValueOptions = {}): void {
  const hadOneTime = options.oneTimeCode ? oneTimeCodes.has(value) : true;
  if (options.oneTimeCode) oneTimeCodes.add(value);
  const size = registeredSecrets.size;
  addSecretForms(registeredSecrets, [value], options);
  if (registeredSecrets.size !== size || !hadOneTime) rebuildSavedValues();
}

export function registerSecretValues(values: Iterable<string>, options: { allowShort?: boolean } = {}): void {
  const size = registeredSecrets.size;
  addSecretForms(registeredSecrets, values, options);
  if (registeredSecrets.size !== size) rebuildSavedValues();
}

export interface SecretValueSet {
  values: Iterable<string>;
  allowShort?: boolean;
  onlyBeforePublish?: boolean;
}

const secretGroups = new Map<string, Set<string>>();
const publishCheckGroups = new Map<string, Set<string>>();

export function replaceSecretValueGroup(group: string, sets: readonly SecretValueSet[]): void {
  const masked = new Set<string>();
  const checked = new Set<string>();
  for (const set of sets) addSecretForms(set.onlyBeforePublish ? checked : masked, set.values, set);
  const maskedChanged = replaceForms(secretGroups, group, masked);
  const checkedChanged = replaceForms(publishCheckGroups, group, checked);
  if (maskedChanged || checkedChanged) rebuildSavedValues();
}

function replaceForms(groups: Map<string, Set<string>>, group: string, forms: Set<string>): boolean {
  if (forms.size === 0) return groups.delete(group);
  groups.set(group, forms);
  return true;
}

function addSecretForms(forms: Set<string>, values: Iterable<string>, options: { allowShort?: boolean }): void {
  const minimumLength = options.allowShort ? MIN_SHORT_SECRET_LENGTH : MIN_REGISTERED_SECRET_LENGTH;
  for (const value of values) {
    if (value.length < minimumLength) continue;
    for (const form of [value, JSON.stringify(value).slice(1, -1), uriEncoded(value), ...tokenLines(value)]) {
      if (form) forms.add(form);
    }
  }
}

const SECRET_LINE = /^[A-Za-z0-9+/=._-]{16,}$/u;
const SECRET_PART = /[A-Za-z0-9+/=._-]{16,}/gu;
const ARMOR_LINE = /^-----(BEGIN|END) [A-Z0-9 ]{1,40}-----$/u;
const ARMORED_DATA_LINE = /^[A-Za-z0-9+/=]+$/u;

function tokenLines(value: string): string[] {
  if (!/[\r\n]/u.test(value)) return [];
  const lines = value
    .split(/\r?\n|\r/u)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const forms = [lines.join("\n")];
  let armored = false;
  for (const [index, line] of lines.entries()) {
    const armor = ARMOR_LINE.exec(line);
    if (armor) armored = armor[1] === "BEGIN";
    else if (SECRET_LINE.test(line)) forms.push(line);
    else if (!armored) continue;
    else if (!ARMORED_DATA_LINE.test(line)) forms.push(...(line.match(SECRET_PART) ?? []));
    else if (line.length >= MIN_REGISTERED_SECRET_LENGTH) forms.push(line);
    else forms.push(...neighborForms(lines, index));
  }
  return forms;
}

function neighborForms(lines: readonly string[], index: number): string[] {
  const line = lines[index] ?? "";
  const before = lines[index - 1];
  const after = lines[index + 1];
  return [before === undefined ? "" : `${before}\n${line}`, after === undefined ? "" : `${line}\n${after}`];
}

function rebuildSavedValues(): void {
  const secrets = new Set(registeredSecrets);
  for (const forms of secretGroups.values()) for (const form of forms) secrets.add(form);
  const numbers = [...secrets].filter((value) => SHORT_NUMBER.test(value) && !oneTimeCodes.has(value));
  const labeledOnly = new Set(numbers);
  const values = longestFirst([...secrets].filter((value) => !labeledOnly.has(value)));
  savedValues = {
    pattern: valuePattern(values),
    tokenPattern: valuePattern(numbers.length > 0 ? [...values, LABELED_NUMBER] : values),
    values,
    shorterPrefixes: buildShorterPrefixes(values),
    labeledNumbers: numberPattern(numbers),
  };
  longestSpacedSecret = longestSpacedValue(secrets);
  for (const forms of publishCheckGroups.values()) for (const form of forms) secrets.add(form);
  const checked = longestFirst(secrets);
  const checkedPattern = valuePattern(checked);
  savedValuesMayMatchIsoTimestamp = values.some((value) => ISO_TIMESTAMP_SUBSTRING.test(value));
  savedValuesVersion += 1;
  publishCheckValues = {
    pattern: checkedPattern,
    tokenPattern: checkedPattern,
    values: checked,
    shorterPrefixes: buildShorterPrefixes(checked),
    labeledNumbers: null,
  };
}

function buildShorterPrefixes(longestFirstValues: readonly string[]): ReadonlyMap<string, readonly string[]> | null {
  if (longestFirstValues.length < 2) return null;
  let map: Map<string, string[]> | null = null;
  for (let index = 0; index < longestFirstValues.length; index += 1) {
    const longer = longestFirstValues[index] ?? "";
    for (let shorterIndex = index + 1; shorterIndex < longestFirstValues.length; shorterIndex += 1) {
      const shorter = longestFirstValues[shorterIndex] ?? "";
      if (shorter.length < longer.length && longer.startsWith(shorter)) {
        if (!map) map = new Map();
        const existing = map.get(longer);
        if (existing) existing.push(shorter);
        else map.set(longer, [shorter]);
      }
    }
  }
  return map;
}

export function hasSavedLabeledNumbers(): boolean {
  return savedValues.labeledNumbers !== null;
}

const FOUR_DIGITS = /\d{4}/u;

export function firstLabeledNumberBoundaryOffset(text: string): number {
  const labelMatch = LABEL_NAME.exec(text);
  const digitMatch = FOUR_DIGITS.exec(text);
  if (!labelMatch) return digitMatch ? digitMatch.index : -1;
  if (!digitMatch) return labelMatch.index;
  return Math.min(labelMatch.index, digitMatch.index);
}

function numberPattern(numbers: readonly string[]): RegExp | null {
  if (numbers.length === 0) return null;
  const edge = String.raw`[\p{Script=Latin}\p{N}]`;
  return new RegExp(`(?<!${edge})(?:${numbers.map(escaped).join("|")})(?!${edge})`, "gu");
}

function markLabeledNumbers(
  value: string,
  getLongerValues: () => readonly string[],
  masksLonger: (start: number, end: number) => boolean,
): string {
  const pattern = savedValues.labeledNumbers;
  if (!pattern) return value;
  let longerValues: readonly string[] | undefined;
  return value.replace(pattern, (number: string, start: number) => {
    const end = start + number.length;
    const labeled =
      LABEL_BEFORE_NUMBER.test(value.slice(Math.max(0, start - LABEL_REACH), start)) ||
      LABEL_AFTER_NUMBER.test(value.slice(end, end + LABEL_REACH));
    if (!labeled) return number;
    longerValues ??= getLongerValues();
    return isInLongerValue(value, start, number, longerValues, masksLonger) ? number : LABELED_NUMBER;
  });
}

function isInLongerValue(
  text: string,
  start: number,
  number: string,
  longerValues: readonly string[],
  masksLonger: (start: number, end: number) => boolean,
): boolean {
  return longerValues.some((longer) => {
    for (let offset = longer.indexOf(number); offset >= 0; offset = longer.indexOf(number, offset + 1)) {
      const from = start - offset;
      if (from >= 0 && text.startsWith(longer, from) && masksLonger(from, from + longer.length)) return true;
    }
    return false;
  });
}

function isLabeledNumber(label: string, value: unknown): boolean {
  if (!savedValues.labeledNumbers || (typeof value !== "string" && typeof value !== "number")) return false;
  const number = String(value);
  return SHORT_NUMBER.test(number) && LABEL_NAME.test(label) && number.replace(savedValues.labeledNumbers, "") === "";
}

function withSavedValues<T>(values: SavedValues, run: () => T): T {
  const masked = savedValues;
  savedValues = values;
  try {
    return run();
  } finally {
    savedValues = masked;
  }
}

function longestFirst(values: Iterable<string>): string[] {
  return [...values].filter((value) => value.length > 0).sort((left, right) => right.length - left.length);
}

function valuePattern(longestFirstValues: readonly string[]): RegExp | null {
  return longestFirstValues.length === 0 ? null : new RegExp(longestFirstValues.map(escaped).join("|"), "gu");
}

function escaped(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function longestSpacedValue(values: Iterable<string>): number {
  let longest = 0;
  for (const value of values) if (/\s/u.test(value)) longest = Math.max(longest, value.length);
  return longest;
}

export function secretHoldBackLength(): number {
  return savedValues.labeledNumbers ? Math.max(longestSpacedSecret, LABEL_AFTER_HOLD_BACK) : longestSpacedSecret;
}

function uriEncoded(value: string): string | null {
  try {
    return encodeURIComponent(value);
  } catch {
    return null;
  }
}

export function isSecretName(name: string): boolean {
  return SECRET_KEY.test(name);
}

export function redactText(value: string): string {
  return redact(value, true);
}

export function redactTextKeepingUnscanned(value: string): string {
  return redact(value, true, "keep");
}

export function redactSecrets(value: string): string {
  return redact(value, false, "keepPastScanBound");
}

export function redactSecretsKeepingUnscanned(value: string): string {
  return redact(value, false, "keep");
}

export function containsSecret(value: string): boolean {
  return withSavedValues(publishCheckValues, () => redact(value, true, "keep") !== value);
}

export function containsPostSecret(value: string): boolean {
  return withSavedValues(publishCheckValues, () => redactPostText(value) !== value);
}

export function redactTextBeforePublish(value: string): string {
  return withSavedValues(publishCheckValues, () => redactText(value));
}

export function containsSecretBesidesSavedValues(value: string): boolean {
  return withSavedValues(NO_SAVED_VALUES, () => redact(value, true, "keep") !== value);
}

interface CachedCombinedValues {
  saved: SavedValues;
  length: number;
  values: readonly string[];
}

const combinedLongerValuesCache = new WeakMap<readonly string[], CachedCombinedValues>();

function combinedLongerValues(valuesMaskedLater: readonly string[]): readonly string[] {
  if (valuesMaskedLater.length === 0) return savedValues.values;
  const cached = combinedLongerValuesCache.get(valuesMaskedLater);
  const savedLen = savedValues.values.length;
  if (cached && cached.saved === savedValues && cached.length === valuesMaskedLater.length) {
    let same = true;
    for (let index = 0; index < valuesMaskedLater.length; index += 1) {
      if (cached.values[savedLen + index] !== valuesMaskedLater[index]) {
        same = false;
        break;
      }
    }
    if (same) return cached.values;
  }
  const values = [...savedValues.values, ...valuesMaskedLater];
  combinedLongerValuesCache.set(valuesMaskedLater, { saved: savedValues, length: valuesMaskedLater.length, values });
  return values;
}

export function redactPostText(value: string, valuesMaskedLater: readonly string[] = []): string {
  const text = applyKeyFormatRules(value);
  const marked = savedValues.labeledNumbers
    ? markLabeledNumbers(
        text,
        () => combinedLongerValues(valuesMaskedLater),
        (start, end) => isWholeToken(text, start, end),
      )
    : text;
  const masked = maskWholeRegisteredSecrets(marked);
  return marked === text ? masked : masked.replaceAll(LABELED_NUMBER, "[redacted]");
}

export function redactBeforeSend(value: string, knownToRecipients = ""): string {
  return withSavedValues(valuesCheckedBeforeSend(knownToRecipients), () => redactPostText(value));
}

function valuesCheckedBeforeSend(knownToRecipients: string): SavedValues {
  const maskedEverywhere = new Set(savedValues.values);
  const secret = publishCheckValues.values.filter((value) => !holdsWholeValue(knownToRecipients, value));
  const onlyWithLabel = secret.filter((value) => !maskedEverywhere.has(value) && looksOrdinary(value));
  const labeled = new Set(onlyWithLabel);
  const values = secret.filter((value) => !labeled.has(value));
  const pattern = valuePattern(values);
  return {
    pattern,
    tokenPattern: pattern,
    values,
    shorterPrefixes: buildShorterPrefixes(values),
    labeledNumbers: numberPattern(onlyWithLabel),
  };
}

function looksOrdinary(value: string): boolean {
  if (value.length < MIN_REGISTERED_SECRET_LENGTH) return true;
  return value.length <= ORDINARY_WORD_MAX_LENGTH && ORDINARY_WORD_OR_NUMBER.test(value);
}

function holdsWholeValue(text: string, value: string): boolean {
  return text.includes(value) && wholeTokenMask([value], "")(text) !== text;
}

const POST_TOKEN_CHARACTER = /[\p{L}\p{N}._~+@%-]/u;
const POST_TOKEN_TAIL = /[\p{L}\p{N}._~+@-]*/uy;
const PERCENT_ESCAPE_BEFORE = /%[0-9A-Fa-f]{2}$/u;
const SENTENCE_DOTS = /^\.*$/u;

function maskWholeRegisteredSecrets(value: string): string {
  return maskWholeMatches(value, savedValues.pattern, savedValues.shorterPrefixes, "[redacted]");
}

export function wholeTokenMask(values: Iterable<string>, replacement: string): (text: string) => string {
  const longestFirstValues = longestFirst(new Set(values));
  const pattern = valuePattern(longestFirstValues);
  const shorterPrefixes = buildShorterPrefixes(longestFirstValues);
  return (text) => maskWholeMatches(text, pattern, shorterPrefixes, replacement);
}

function maskWholeMatches(
  value: string,
  pattern: RegExp | null,
  shorterPrefixes: ReadonlyMap<string, readonly string[]> | null,
  replacement: string,
): string {
  if (!pattern) return value;
  let masked = "";
  let copied = 0;
  pattern.lastIndex = 0;
  for (let match = pattern.exec(value); match; match = pattern.exec(value)) {
    const start = match.index;
    const length = wholeValueLengthAt(value, start, match[0], shorterPrefixes);
    if (length === 0) {
      pattern.lastIndex = nextCodePointIndex(value, start);
      continue;
    }
    masked += value.slice(copied, start) + replacement;
    copied = start + length;
    pattern.lastIndex = copied;
  }
  return copied === 0 ? value : masked + value.slice(copied);
}

function nextCodePointIndex(value: string, index: number): number {
  return index + ((value.codePointAt(index) ?? 0) > 0xffff ? 2 : 1);
}

function wholeValueLengthAt(
  value: string,
  start: number,
  matched: string,
  shorterPrefixes: ReadonlyMap<string, readonly string[]> | null,
): number {
  if (hasInvalidTokenStart(value, start)) return 0;
  if (isWholeTokenEnd(value, start, start + matched.length)) return matched.length;
  const shorter = shorterPrefixes?.get(matched);
  if (!shorter) return 0;
  for (let index = 0; index < shorter.length; index += 1) {
    const candidate = shorter[index];
    if (candidate !== undefined && isWholeTokenEnd(value, start, start + candidate.length)) return candidate.length;
  }
  return 0;
}

function endsWithPercentEscape(value: string, end: number): boolean {
  return end >= 3 && value.charCodeAt(end - 3) === 37 && PERCENT_ESCAPE_BEFORE.test(value.slice(end - 3, end));
}

function isLinkUser(value: string, start: number, end: number): boolean {
  return (
    value.charCodeAt(end) === 64 &&
    start >= 3 &&
    value.charCodeAt(start - 1) === 47 &&
    value.charCodeAt(start - 2) === 47 &&
    value.charCodeAt(start - 3) === 58
  );
}

function hasInvalidTokenStart(value: string, start: number): boolean {
  return start > 0 && POST_TOKEN_CHARACTER.test(value.charAt(start - 1)) && !endsWithPercentEscape(value, start);
}

function isWholeTokenEnd(value: string, start: number, end: number): boolean {
  if (isLinkUser(value, start, end)) return true;
  if (end >= value.length) return true;
  const next = value.charCodeAt(end);
  if (
    next === 32 ||
    next === 10 ||
    next === 13 ||
    next === 9 ||
    next === 44 ||
    next === 41 ||
    next === 58 ||
    next === 59
  )
    return true;
  POST_TOKEN_TAIL.lastIndex = end;
  return SENTENCE_DOTS.test(POST_TOKEN_TAIL.exec(value)?.[0] ?? "");
}

function isWholeToken(value: string, start: number, end: number): boolean {
  if (isLinkUser(value, start, end)) return true;
  if (hasInvalidTokenStart(value, start)) return false;
  return isWholeTokenEnd(value, start, end);
}

type UnscannedText = "drop" | "keepPastScanBound" | "keep";

function redact(value: string, emails: boolean, unscanned: UnscannedText = "drop"): string {
  const marked = markRegisteredSecrets(
    markLabeledNumbers(
      value,
      () => savedValues.values,
      () => true,
    ),
  );
  const redacted =
    redactSerializedJson(marked, emails) ?? applyTextRules(redactEmbeddedJson(marked, emails, unscanned), emails);
  return marked === value ? redacted : redacted.replace(MARKERS, "[redacted]");
}

function markRegisteredSecrets(value: string): string {
  const { tokenPattern: pattern } = savedValues;
  if (!pattern) return value;
  pattern.lastIndex = 0;
  const ranges: Array<{ start: number; end: number }> = [];
  let hosts: Uint8Array | null | undefined;
  for (let match = pattern.exec(value); match !== null; match = pattern.exec(value)) {
    let start = match.index;
    let end = start + match[0].length;
    if (hosts === undefined) hosts = value.includes("://") ? urlHosts(value) : null;
    if (hosts?.subarray(start, end).every((flag) => flag === HOST)) continue;
    const previous = ranges.at(-1);
    const floor = previous?.end ?? 0;
    while (start > floor && !hosts?.[start - 1] && TOKEN_CHARACTER.test(value.charAt(start - 1))) start -= 1;
    if (previous && end <= previous.end) continue;
    while (end < value.length && !hosts?.[end] && TOKEN_CHARACTER.test(value.charAt(end))) end += 1;
    if (isPublicToken(value.slice(start, end), match[0])) continue;
    if (previous && start <= previous.end) previous.end = end;
    else ranges.push({ start, end });
  }
  if (ranges.length === 0) return value;
  let result = "";
  let copied = 0;
  for (const { start, end } of ranges) {
    const token = value.slice(start, end);
    result += value.slice(copied, start) + (RULE_WORD.test(token) ? LABEL_MARKER : VALUE_MARKER);
    copied = end;
  }
  return result + value.slice(copied);
}

const HOST = 1;
const HOST_SEPARATOR = 2;

function urlHosts(value: string): Uint8Array {
  const flags = new Uint8Array(value.length);
  for (const match of value.matchAll(URL_HOST)) {
    const prefix = match[1] ?? "";
    const start = match.index + prefix.length;
    flags.fill(HOST, start, start + (match[2]?.length ?? 0));
    if (prefix.endsWith("@")) flags[start - 1] = HOST_SEPARATOR;
  }
  return flags;
}

function applyKeyFormatRules(value: string): string {
  return redactKeyFormatsAfterLabels(redactKeyFormatsBeforeLabels(value));
}

const COOKIE_HINT = /cookie/iu;
const AUTH_HINT = /authorization/iu;
const WEBHOOK_HOST_HINT = /hooks\.slack\.com\/|discord(?:app)?\.com\/api\//iu;
const BEARER_HINT = /bearer\s/iu;
const KNOWN_DASH_PREFIX_HINT = /sk-|xai-|xox[abeoprs]-|xapp-|glpat-|GOCSPX-/;
const KNOWN_UNDERSCORE_PREFIX_HINT = /sk_|gh[pours]_|github_pat_|rk_(?:live|test)_|whsec_|(?:npm|hf|gsk)_/;
const KNOWN_A_PREFIX_HINT = /AKIA|ASIA|AIza/;
const KNOWN_COLON_PREFIX_HINT = /\d{6}:/;

function hasKnownSecretPrefixHint(value: string): boolean {
  return (
    (value.includes("-") && KNOWN_DASH_PREFIX_HINT.test(value)) ||
    (value.includes("_") && KNOWN_UNDERSCORE_PREFIX_HINT.test(value)) ||
    (value.includes("A") && KNOWN_A_PREFIX_HINT.test(value)) ||
    (value.includes(".") && (value.includes("ya29.") || value.includes("oba1."))) ||
    value.includes("1//0") ||
    (value.includes(":") && KNOWN_COLON_PREFIX_HINT.test(value))
  );
}

function redactKeyFormatsBeforeLabels(value: string): string {
  let result = value;
  if (result.includes("-----BEGIN ") && result.includes("PRIVATE KEY-----"))
    result = result.replace(PEM_PRIVATE_KEY, "[redacted]");
  if (result.includes(":") && result.includes("=") && COOKIE_HINT.test(result))
    result = result.replace(COOKIE_HEADER, "$1[redacted]");
  if ((result.includes(":") || result.includes("=")) && AUTH_HINT.test(result))
    result = result.replace(AUTH_HEADER_SECRET, "$1[redacted]");
  if (BEARER_HINT.test(result)) result = result.replace(BEARER_SECRET, "[redacted]");
  return result;
}

function redactKeyFormatsAfterLabels(value: string): string {
  let result = value;
  if (result.includes("://")) {
    if (result.includes("@")) result = result.replace(URL_PASSWORD, "$1[redacted]");
    if (WEBHOOK_HOST_HINT.test(result)) result = result.replace(WEBHOOK_URL_SECRET, "$1[redacted]");
  }
  if (hasKnownSecretPrefixHint(result)) result = result.replace(KNOWN_SECRET_PREFIXES, "$1[redacted]");
  if (result.includes("eyJ")) result = result.replace(JSON_WEB_TOKEN, "$1[redacted]");
  return result;
}

function applyTextRules(value: string, emails: boolean): string {
  const labeled = redactKeyFormatsBeforeLabels(value)
    .replace(CREDENTIAL_ASSIGNMENT, redactAssignedValue)
    .replace(JSON_BARE_KEY, redactAssignedValue)
    .replace(QUERY_SECRET, "$1[redacted]");
  const redacted = redactKeyFormatsAfterLabels(labeled);
  return emails ? redacted.replace(EMAIL, "[redacted-email]") : redacted;
}

const MAX_EMBEDDED_SCANS = 16;

export const REDACTED_UNSCANNED = "[redacted-unscanned]";

const JSON_ONLY_SECRET_SHAPE = new RegExp(
  String.raw`"headers"\s*:|"(?:name|key)"\s*:\s*"(?:${SECRET_LABEL}|keys?)"|(?:^|[^A-Za-z0-9_.-])(?:["']?(?:${SECRET_LABEL})["']?|"keys?")\s*[=:]\s*[{[]`,
  "iu",
);

const JSON_ESCAPE = /\\(?:u([0-9A-Fa-f]{4})|(["\\/bfnrt]))/gu;

const JSON_ESCAPED_CHARACTERS: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

function jsonUnescaped(text: string): string {
  return text.replace(JSON_ESCAPE, (_escape: string, code: string | undefined, character: string) =>
    code ? String.fromCharCode(Number.parseInt(code, 16)) : (JSON_ESCAPED_CHARACTERS[character] ?? character),
  );
}

function hidesEmail(text: string, decoded: string): boolean {
  const plain = new Map<string, number>();
  for (const email of text.match(EMAIL) ?? []) plain.set(email, (plain.get(email) ?? 0) + 1);
  for (const email of decoded.match(EMAIL) ?? []) {
    const left = plain.get(email) ?? 0;
    if (left === 0) return true;
    plain.set(email, left - 1);
  }
  return false;
}

function hidesSecret(text: string, emails: boolean): boolean {
  const decoded = jsonUnescaped(text);
  if (JSON_ONLY_SECRET_SHAPE.test(decoded)) return true;
  if (decoded === text) return false;
  return applyTextRules(decoded, false) !== decoded || (emails && hidesEmail(text, decoded));
}

function keptOrUnscanned(text: string, emails: boolean): string {
  return hidesSecret(text, emails) ? REDACTED_UNSCANNED : text;
}

function redactEmbeddedJson(value: string, emails: boolean, unscanned: UnscannedText): string {
  let result = "";
  let index = 0;
  let scans = 0;
  while (index < value.length) {
    const start = findPayloadStart(value, index);
    if (start < 0) break;
    if (scans >= MAX_EMBEDDED_SCANS) {
      if (unscanned === "keepPastScanBound") return result + value.slice(index);
      if (unscanned === "keep") return result + value.slice(index, start) + keptOrUnscanned(value.slice(start), emails);
      return `${result + value.slice(index, start)}${REDACTED_UNSCANNED}`;
    }
    scans += 1;
    const end = findBalancedEnd(value, start);
    if (end < 0 && startsLikeJson(value, start)) {
      if (unscanned !== "keep" || hidesSecret(value.slice(start), emails))
        return `${result + value.slice(index, start)}${REDACTED_UNSCANNED}`;
    }
    const parsed = end < 0 ? null : parseRedacted(value.slice(start, end), emails);
    if (parsed === null) {
      if (end >= 0 && startsLikeJson(value, start)) {
        result +=
          value.slice(index, start) +
          (unscanned === "keep" ? keptOrUnscanned(value.slice(start, end), emails) : REDACTED_UNSCANNED);
        index = end;
        continue;
      }
      let next = start + 1;
      while (value[next] === "{" || value[next] === "[") next += 1;
      result += value.slice(index, next);
      index = next;
      continue;
    }
    result += value.slice(index, start) + parsed;
    index = end;
  }
  return result + value.slice(index);
}

const parseLogValue: (text: string) => LogValue = JSON.parse;

const JSON_STRING_OR_VALUE_MARKER = new RegExp(String.raw`"(?:[^"\\]+|\\.)*"?|${VALUE_MARKER}`, "gsu");

function quoteBareValueMarkers(json: string): string {
  return json.replace(JSON_STRING_OR_VALUE_MARKER, (part) => (part === VALUE_MARKER ? `"${part}"` : part));
}

function parseRedacted(candidate: string, emails: boolean): string | null {
  const redacted = redactParsedJson(candidate, emails);
  if (redacted !== null || !candidate.includes(VALUE_MARKER)) return redacted;
  return redactParsedJson(quoteBareValueMarkers(candidate), emails);
}

function redactParsedJson(candidate: string, emails: boolean): string | null {
  try {
    const parsed = parseLogValue(candidate);
    const converted = convertValue(parsed, new Set<object>(), { emails, unscanned: "drop" });
    if (unchangedKeyCount(parsed, converted) === writtenKeyCount(candidate)) return candidate;
    return JSON.stringify(converted) ?? null;
  } catch {
    return null;
  }
}

function unchangedKeyCount(parsed: unknown, converted: unknown): number {
  if (parsed === null || typeof parsed !== "object") return parsed === converted ? 0 : -1;
  if (converted === null || typeof converted !== "object" || Array.isArray(parsed) !== Array.isArray(converted))
    return -1;
  const entries = Object.entries(parsed);
  const convertedEntries = Object.entries(converted);
  if (entries.length !== convertedEntries.length) return -1;
  let count = Array.isArray(parsed) ? 0 : entries.length;
  for (const [index, [key, value]] of entries.entries()) {
    const [convertedKey, convertedValue] = convertedEntries[index] ?? [];
    const inner = key === convertedKey ? unchangedKeyCount(value, convertedValue) : -1;
    if (inner < 0) return -1;
    count += inner;
  }
  return count;
}

function writtenKeyCount(text: string) {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '"') continue;
    index += 1;
    while (index < text.length && text[index] !== '"') index += text[index] === "\\" ? 2 : 1;
    let next = index + 1;
    while (text[next] === " " || text[next] === "\t" || text[next] === "\n" || text[next] === "\r") next += 1;
    if (text[next] === ":") count += 1;
  }
  return count;
}

function startsLikeJson(value: string, start: number): boolean {
  for (let index = start + 1; index < value.length; index += 1) {
    const char = value[index];
    if (char === " " || char === "\t" || char === "\n" || char === "\r" || char === "{" || char === "[") continue;
    return char === '"';
  }
  return false;
}

function findPayloadStart(value: string, from: number): number {
  for (let index = from; index < value.length; index += 1) {
    const char = value[index];
    if (char === "{" || char === "[") return index;
  }
  return -1;
}

function findBalancedEnd(value: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const char = value[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") {
      depth -= 1;
      if (depth === 0) return index + 1;
      if (depth < 0) return -1;
    }
  }
  return -1;
}

function redactAssignedValue(_match: string, label: string, value: string): string {
  const quote = value.startsWith('"') ? '"' : value.startsWith("'") ? "'" : "";
  return `${label}${quote}[redacted]${quote}`;
}

function redactSerializedJson(value: string, emails: boolean): string | null {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  return parseRedacted(trimmed, emails);
}

export function toLogValue(value: unknown): LogValue {
  return convertSafely(value);
}

export function toSecretSafeValue(value: unknown): LogValue {
  return convertSafely(value, CHAT_RULES);
}

interface ConversionRules {
  emails: boolean;
  unscanned: UnscannedText;
}

const LOG_RULES: ConversionRules = { emails: true, unscanned: "drop" };
const CHAT_RULES: ConversionRules = { emails: false, unscanned: "keep" };

function convertSafely<T>(value: T, rules = LOG_RULES): LogValue {
  try {
    return convertValue(value, new Set<object>(), rules);
  } catch {
    return UNSERIALIZABLE;
  }
}

const MAX_CONVERSION_DEPTH = 32;

function convertValue<T>(value: T, seen: Set<object>, rules: ConversionRules, depth = 0): LogValue {
  const text = (input: string) => redact(input, rules.emails, rules.unscanned);
  if (typeof value === "string") return text(value);
  if (value === null) return null;
  if (value === undefined) return undefined;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return `${value.toString()}n`;
  if (value instanceof Error) {
    const converted: { [key: string]: LogValue } = {
      name: text(value.name),
      message: text(value.message),
    };
    if (typeof value.stack === "string") converted.stack = text(value.stack);
    return converted;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return "[circular]";
    if (depth >= MAX_CONVERSION_DEPTH) return "[too deep]";
    seen.add(value);
    return value.map((entry: LogValue) => convertValue(entry, seen, rules, depth + 1));
  }
  if (typeof value === "object") {
    if (seen.has(value)) return "[circular]";
    if (depth >= MAX_CONVERSION_DEPTH) return "[too deep]";
    seen.add(value);
    let entries: [string, unknown][];
    try {
      entries = Object.entries(value);
    } catch {
      return UNSERIALIZABLE;
    }
    const pairNames = entries.flatMap(([key, entry]) =>
      (key === "name" || key === "key") && typeof entry === "string" ? [entry] : [],
    );
    return Object.fromEntries(
      entries.map(([key, entry]): [string, LogValue] => [
        text(key),
        key === "value" && pairNames.some((name) => SECRET_KEY.test(name) || isLabeledNumber(name, entry))
          ? "[redacted]"
          : convertEntry(key, entry, seen, rules, depth),
      ]),
    );
  }
  try {
    return text(String(value));
  } catch {
    return UNSERIALIZABLE;
  }
}

function convertEntry(key: string, entry: unknown, seen: Set<object>, rules: ConversionRules, depth: number): LogValue {
  if (SECRET_KEY.test(key) || isLabeledNumber(key, entry)) return "[redacted]";
  const converted = convertValue(entry, seen, rules, depth + 1);
  if (!HEADER_KEY.test(key) || entry === null || typeof entry !== "object") return converted;
  return redactHeaderStrings(converted);
}

function redactHeaderStrings(value: LogValue): LogValue {
  if (typeof value === "string") return "[redacted]";
  if (Array.isArray(value)) return value.map(redactHeaderStrings);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redactHeaderStrings(entry)]));
  }
  return value;
}

function formatParam(param: LogValue): string {
  if (typeof param === "string") {
    const redacted = redactText(param);
    return redacted.length > MAX_PARAM_LENGTH ? `${redacted.slice(0, MAX_PARAM_LENGTH)}…` : redacted;
  }
  const serialized = JSON.stringify(toLogValue(param)) ?? "undefined";
  return serialized.length > MAX_PARAM_LENGTH ? `${serialized.slice(0, MAX_PARAM_LENGTH)}…` : serialized;
}

function formatLine(level: string, prefix: string, message: LogValue, params: LogValue[]): string {
  const head = typeof message === "string" ? redactText(message) : formatParam(message);
  const tail = params.map((param) => formatParam(param)).join(" ");
  return `${new Date().toISOString()} ${level} [${prefix}]${head ? ` ${head}` : ""}${tail ? ` ${tail}` : ""}`;
}

export function resolveLogLevel(raw: string | undefined): LogLevel {
  for (const level of LOG_LEVELS) {
    if (level === raw) return level;
  }
  return "info";
}

interface LogTee {
  prefixes: ReadonlySet<string>;
  sink: (line: string) => void;
}

const tees = new Set<LogTee>();

export function teeLogLines(prefixes: readonly string[], sink: (line: string) => void): () => void {
  const tee = { prefixes: new Set(prefixes), sink };
  tees.add(tee);
  return () => {
    tees.delete(tee);
  };
}

function writeTee(tee: LogTee, line: string): void {
  try {
    tee.sink(line);
  } catch {
    return;
  }
}

function writeTees(prefix: string, line: string): void {
  for (const tee of tees) {
    if (tee.prefixes.has(prefix)) writeTee(tee, line);
  }
}

export function createOpenBotLogger(prefix: string, sink?: (line: string) => void, level?: LogLevel): Logger {
  const threshold = LEVEL_RANK[level ?? resolveLogLevel(process.env.OPENBOT_LOG_LEVEL)];
  const out = sink ?? ((line: string) => process.stdout.write(`${line}\n`));
  const err = sink ?? ((line: string) => process.stderr.write(`${line}\n`));
  const write = (
    logLevel: LogLevel,
    label: string,
    stream: (line: string) => void,
  ): ((message?: LogValue, ...params: LogValue[]) => void) => {
    if (LEVEL_RANK[logLevel] < threshold) return () => undefined;
    return (message?: LogValue, ...params: LogValue[]) => {
      const line = formatLine(label, prefix, message, params);
      stream(line);
      writeTees(prefix, line);
    };
  };
  return {
    trace: write("trace", "TRACE", out),
    debug: write("debug", "DEBUG", out),
    info: write("info", "INFO", out),
    warn: write("warn", "WARN", err),
    error: write("error", "ERROR", err),
  };
}
