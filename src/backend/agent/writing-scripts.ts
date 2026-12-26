const SCRIPT_GROUPS = [
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu,
  /\p{Script=Hangul}/gu,
  /\p{Script=Cyrillic}/gu,
  /\p{Script=Greek}/gu,
  /\p{Script=Arabic}/gu,
  /\p{Script=Hebrew}/gu,
  /\p{Script=Armenian}/gu,
  /\p{Script=Georgian}/gu,
  /\p{Script=Devanagari}/gu,
  /\p{Script=Bengali}/gu,
  /\p{Script=Gurmukhi}/gu,
  /\p{Script=Gujarati}/gu,
  /\p{Script=Tamil}/gu,
  /\p{Script=Telugu}/gu,
  /\p{Script=Kannada}/gu,
  /\p{Script=Malayalam}/gu,
  /\p{Script=Sinhala}/gu,
  /\p{Script=Thai}/gu,
  /\p{Script=Lao}/gu,
  /\p{Script=Khmer}/gu,
  /\p{Script=Myanmar}/gu,
  /\p{Script=Ethiopic}/gu,
];

export type WritingScripts = readonly RegExp[];

export function scriptsOf(text: string): WritingScripts {
  return SCRIPT_GROUPS.filter((script) => text.search(script) >= 0);
}

export function usesOnlyScripts(text: string, scripts: WritingScripts): boolean {
  return scriptsOf(text).every((script) => scripts.includes(script));
}

export function mixesInUnknownScript(text: string, scripts: WritingScripts): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const unknown = scriptsOf(text)
    .filter((script) => !scripts.includes(script))
    .reduce((count, script) => count + (text.match(script) ?? []).filter((letter) => /\p{L}/u.test(letter)).length, 0);
  return unknown > 0 && unknown < letters / 2;
}
