import { deflateSync } from "node:zlib";

const REPEAT_LOOP_COMPRESSION_RATIO = 2.4;
const LONGEST_LOOP_CHECK_SECONDS = 60;
const MAXIMUM_LETTERS_PER_SECOND = 12;
const SHORT_AUDIO_SECONDS = 10;
const SHORT_AUDIO_MAXIMUM_LETTERS_PER_SECOND = 10;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const PHRASE_COPIES = 3;
const LONGEST_PHRASE_LETTERS = 200;
const REPEATED_PHRASE_SHARE = 0.5;

function compressionRatio(text: string): number {
  const codes = new Map<string, number>();
  const characters = Uint8Array.from(text, (character) => {
    const code = codes.get(character) ?? codes.size % 256;
    codes.set(character, code);
    return code;
  });
  return characters.byteLength === 0 ? 0 : characters.byteLength / deflateSync(characters).byteLength;
}

function repeatsOnePhrase(text: string): boolean {
  const letters = Array.from(text.toLowerCase()).filter((character) => LETTER_OR_DIGIT.test(character));
  const needed = letters.length * REPEATED_PHRASE_SHARE;
  const longestPhrase = Math.min(LONGEST_PHRASE_LETTERS, Math.floor(letters.length / PHRASE_COPIES));
  for (let phrase = 1; phrase <= longestPhrase; phrase += 1) {
    const enough = Math.max(needed, phrase * PHRASE_COPIES) - phrase;
    let run = 0;
    for (let index = phrase; index < letters.length; index += 1) {
      run = letters[index] === letters[index - phrase] ? run + 1 : 0;
      if (run >= enough) return true;
    }
  }
  return false;
}

export function isDenseRepeatLoop(text: string, audioSeconds: number): boolean {
  if (audioSeconds > LONGEST_LOOP_CHECK_SECONDS) return false;
  const letters = Array.from(text).filter((character) => LETTER_OR_DIGIT.test(character)).length;
  const lettersPerSecond =
    audioSeconds <= SHORT_AUDIO_SECONDS ? SHORT_AUDIO_MAXIMUM_LETTERS_PER_SECOND : MAXIMUM_LETTERS_PER_SECOND;
  return (
    letters > audioSeconds * lettersPerSecond &&
    compressionRatio(text) > REPEAT_LOOP_COMPRESSION_RATIO &&
    repeatsOnePhrase(text)
  );
}
