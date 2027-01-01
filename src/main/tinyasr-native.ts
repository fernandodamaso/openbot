import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { VoiceTranscriptionContext } from "@openbot/contracts/ipc";
import { type DetectedSpeechLanguage, readInConversationLanguage } from "@openbot/contracts/tinyasr-reading";
import type * as Koffi from "koffi";
import type { HeardTranscript, TinyAsrCandidate } from "./voice-transcription-protocol";

const MAX_LOADED_PACKS = 3;
const MAX_WARM_PACKS = 2;
const PACK_IDLE_TTL_MS = 600_000;
const MAX_TINYASR_THREADS = 4;
const TINYASR_BEAM_WIDTH = 4;
const TINYASR_CONTEXT_SCORE = 1.5;
const ERROR_BUFFER_BYTES = 512;
const LANG_BUFFER_BYTES = 32;
const SAMPLE_RATE = 16_000;
const MISSED_SPEECH_MINIMUM_SECONDS = 1;
const MISSED_SPEECH_MARGIN_SECONDS = 0.25;
const MISSED_SPEECH_READS = [
  { beamWidth: 1, leadingSeconds: 1 },
  { beamWidth: 1, leadingSeconds: 0.3 },
  { beamWidth: TINYASR_BEAM_WIDTH, leadingSeconds: 1 },
];
const MISSED_SPEECH_TRAILING_SILENCE_SECONDS = 0.5;
const SECOND_READ = { beamWidth: 1, leadingSeconds: 0.3 };
const requireModule = createRequire(import.meta.url);

interface TinyAsrWord {
  text: string;
  join?: boolean;
  start: number;
  end: number;
}

interface TinyAsrFfi {
  tinyasr_load_file: (asrPath: string, vadPath: string, err: Buffer, errLen: number) => unknown;
  tinyasr_set_para_file: (model: unknown, paraPath: string, err: Buffer, errLen: number) => number;
  tinyasr_set_threads: (model: unknown, threads: number) => void;
  tinyasr_free: (model: unknown) => void;
  tinyasr_file_new: (model: unknown, lang: string, beam: number, err: Buffer, errLen: number) => unknown;
  tinyasr_file_set_context: (
    file: unknown,
    title: string | null,
    description: string | null,
    caption: string | null,
    score: number,
  ) => void;
  tinyasr_file_push: (file: unknown, pcm: Float32Array, count: number) => void;
  tinyasr_file_finish: (file: unknown) => void;
  tinyasr_file_next: (file: unknown) => string | null;
  tinyasr_file_free: (file: unknown) => void;
  tinylid_load: (model: Uint8Array, len: number) => unknown;
  tinylid_set_vad: (model: unknown, vad: Uint8Array, len: number) => number;
  tinylid_set_threads: (model: unknown, threads: number) => void;
  tinylid_detect: (
    model: unknown,
    audio: Float32Array,
    count: number,
    candidates: string,
    langOut: Buffer,
    langLen: number,
    probOut: Float32Array,
  ) => number;
  tinylid_free: (model: unknown) => void;
}

interface LoadedPack {
  key: string;
  handle: unknown;
  lastUsedAt: number;
}

interface LoadedLid {
  key: string;
  handle: unknown;
}

let loadedLibrary: { path: string; ffi: TinyAsrFfi } | null = null;
const loadedPacks = new Map<string, LoadedPack>();
let packEvictTimer: NodeJS.Timeout | null = null;
let loadedLid: LoadedLid | null = null;

function schedulePackEviction(): void {
  if (packEvictTimer) clearTimeout(packEvictTimer);
  packEvictTimer = null;
  if (loadedPacks.size === 0 || !loadedLibrary) return;
  let earliestExpiry = Number.POSITIVE_INFINITY;
  for (const pack of loadedPacks.values()) {
    const expiry = pack.lastUsedAt + PACK_IDLE_TTL_MS;
    if (expiry < earliestExpiry) earliestExpiry = expiry;
  }
  const delayMs = Math.max(1_000, earliestExpiry - Date.now());
  packEvictTimer = setTimeout(() => {
    evictExpiredPacks();
  }, delayMs);
  packEvictTimer.unref();
}

function evictExpiredPacks(now = Date.now()): void {
  if (!loadedLibrary) return;
  for (const [key, pack] of loadedPacks) {
    if (now - pack.lastUsedAt >= PACK_IDLE_TTL_MS) {
      loadedPacks.delete(key);
      loadedLibrary.ffi.tinyasr_free(pack.handle);
    }
  }
  schedulePackEviction();
}

function readCString(buffer: Buffer): string {
  const zero = buffer.indexOf(0);
  return buffer.subarray(0, zero >= 0 ? zero : buffer.length).toString("utf8");
}

function loadTinyAsrLibrary(libraryPath: string): TinyAsrFfi {
  if (loadedLibrary?.path === libraryPath) return loadedLibrary.ffi;
  const koffi: typeof Koffi = requireModule("koffi");
  const library = koffi.load(libraryPath);
  const ffi: TinyAsrFfi = {
    tinyasr_load_file: library.func("void* tinyasr_load_file(const char*, const char*, char*, size_t)"),
    tinyasr_set_para_file: library.func("int tinyasr_set_para_file(void*, const char*, char*, size_t)"),
    tinyasr_set_threads: library.func("void tinyasr_set_threads(void*, uint32_t)"),
    tinyasr_free: library.func("void tinyasr_free(void*)"),
    tinyasr_file_new: library.func("void* tinyasr_file_new(const void*, const char*, uint32_t, char*, size_t)"),
    tinyasr_file_set_context: library.func(
      "void tinyasr_file_set_context(void*, const char*, const char*, const char*, float)",
    ),
    tinyasr_file_push: library.func("void tinyasr_file_push(void*, const float*, size_t)"),
    tinyasr_file_finish: library.func("void tinyasr_file_finish(void*)"),
    tinyasr_file_next: library.func("const char* tinyasr_file_next(void*)"),
    tinyasr_file_free: library.func("void tinyasr_file_free(void*)"),
    tinylid_load: library.func("void* tinylid_load(const uint8_t*, size_t)"),
    tinylid_set_vad: library.func("int32_t tinylid_set_vad(void*, const uint8_t*, size_t)"),
    tinylid_set_threads: library.func("void tinylid_set_threads(void*, uint32_t)"),
    tinylid_detect: library.func(
      "int32_t tinylid_detect(const void*, const float*, size_t, const char*, char*, size_t, float*)",
    ),
    tinylid_free: library.func("void tinylid_free(void*)"),
  };
  loadedLibrary = { path: libraryPath, ffi };
  return ffi;
}

function tinyAsrThreads(numThreads: number): number {
  return Math.max(1, Math.min(numThreads, MAX_TINYASR_THREADS));
}

function getOrLoadPack(
  ffi: TinyAsrFfi,
  packPath: string,
  vadPath: string,
  paraPath: string | null,
  threads: number,
): LoadedPack {
  const key = [packPath, vadPath, paraPath ?? "", threads].join("\n");
  const existing = loadedPacks.get(key);
  if (existing) {
    existing.lastUsedAt = Date.now();
    loadedPacks.delete(key);
    loadedPacks.set(key, existing);
    schedulePackEviction();
    return existing;
  }
  const errorBuffer = Buffer.alloc(ERROR_BUFFER_BYTES);
  const handle = ffi.tinyasr_load_file(packPath, vadPath, errorBuffer, errorBuffer.length);
  if (!handle) {
    const reason = readCString(errorBuffer) || "tinyasr_load_file returned null";
    throw new TinyAsrFailure("model-load-failed", reason);
  }
  if (paraPath && existsSync(paraPath)) {
    errorBuffer.fill(0);
    ffi.tinyasr_set_para_file(handle, paraPath, errorBuffer, errorBuffer.length);
  }
  ffi.tinyasr_set_threads(handle, threads);
  while (loadedPacks.size >= MAX_LOADED_PACKS) {
    const oldest = loadedPacks.keys().next().value;
    if (oldest === undefined) break;
    const evicted = loadedPacks.get(oldest);
    loadedPacks.delete(oldest);
    if (evicted) ffi.tinyasr_free(evicted.handle);
  }
  const created: LoadedPack = { key, handle, lastUsedAt: Date.now() };
  loadedPacks.set(key, created);
  schedulePackEviction();
  return created;
}

function getOrLoadLid(ffi: TinyAsrFfi, lidPath: string, vadPath: string, threads: number): LoadedLid | null {
  if (!existsSync(lidPath) || !existsSync(vadPath)) return null;
  const key = [lidPath, vadPath, threads].join("\n");
  if (loadedLid?.key === key) return loadedLid;
  if (loadedLid) {
    ffi.tinylid_free(loadedLid.handle);
    loadedLid = null;
  }
  const lidBytes = readFileSync(lidPath);
  const handle = ffi.tinylid_load(lidBytes, lidBytes.byteLength);
  if (!handle) return null;
  const vadBytes = readFileSync(vadPath);
  ffi.tinylid_set_vad(handle, vadBytes, vadBytes.byteLength);
  ffi.tinylid_set_threads(handle, threads);
  loadedLid = { key, handle };
  return loadedLid;
}

function parseWordsChunk(raw: string): TinyAsrWord[] {
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  const words: TinyAsrWord[] = [];
  for (const item of parsed) {
    if (typeof item === "object" && item !== null && "text" in item && typeof item.text === "string") {
      const joinFlag = "join" in item && item.join === true;
      const previousEnd = words.at(-1)?.end ?? 0;
      const start = "start" in item && typeof item.start === "number" ? item.start : previousEnd;
      const end = "end" in item && typeof item.end === "number" ? item.end : start;
      words.push(joinFlag ? { text: item.text, join: true, start, end } : { text: item.text, start, end });
    }
  }
  return words;
}

function joinWords(words: readonly TinyAsrWord[]): string {
  let output = "";
  for (const word of words) {
    if (!word.text) continue;
    if (output.length > 0 && !word.join && !output.endsWith("\n") && !output.endsWith(" ")) output += " ";
    output += word.text;
  }
  return output.trim();
}

export class TinyAsrFailure extends Error {
  constructor(
    readonly category: "runtime-unavailable" | "model-load-failed" | "inference-failed",
    readonly detail?: string,
  ) {
    super(detail ?? category);
  }
}

export interface TinyAsrTranscribeOptions {
  libraryPath: string;
  modelDirectory: string;
  speechDetector: string;
  candidates: readonly TinyAsrCandidate[];
  expectedLanguage?: string | undefined;
  lidFile?: string | undefined;
  paraFile?: string | undefined;
  numThreads: number;
  context?: VoiceTranscriptionContext | undefined;
  samples: Float32Array;
  speechToRecover?: ((samples: Float32Array) => Float32Array | null) | undefined;
}

function readWords(
  ffi: TinyAsrFfi,
  model: unknown,
  language: string,
  context: VoiceTranscriptionContext | undefined,
  samples: Float32Array,
  beamWidth: number,
): TinyAsrWord[] {
  const errorBuffer = Buffer.alloc(ERROR_BUFFER_BYTES);
  const file = ffi.tinyasr_file_new(model, language, beamWidth, errorBuffer, errorBuffer.length);
  if (!file) {
    const reason = readCString(errorBuffer) || "tinyasr_file_new failed";
    throw new TinyAsrFailure("inference-failed", reason);
  }
  try {
    const title = context?.title?.trim() || null;
    const description = context?.description?.trim() || null;
    if (title || description) {
      ffi.tinyasr_file_set_context(file, title, description, null, TINYASR_CONTEXT_SCORE);
    }
    ffi.tinyasr_file_push(file, samples, samples.length);
    ffi.tinyasr_file_finish(file);
    const words: TinyAsrWord[] = [];
    while (true) {
      const raw = ffi.tinyasr_file_next(file);
      if (!raw) break;
      words.push(...parseWordsChunk(raw));
    }
    return words;
  } catch (error) {
    if (error instanceof TinyAsrFailure) throw error;
    throw new TinyAsrFailure("inference-failed", error instanceof Error ? error.message : String(error));
  } finally {
    ffi.tinyasr_file_free(file);
  }
}

function withSilence(samples: Float32Array, leadingSeconds: number): Float32Array {
  const leading = Math.round(leadingSeconds * SAMPLE_RATE);
  const trailing = Math.round(MISSED_SPEECH_TRAILING_SILENCE_SECONDS * SAMPLE_RATE);
  const padded = new Float32Array(leading + samples.length + trailing);
  padded.set(samples, leading);
  return padded;
}

function withMissedWords(
  words: readonly TinyAsrWord[],
  samples: Float32Array,
  speechToRecover: (samples: Float32Array) => Float32Array | null,
  read: (samples: Float32Array, beamWidth: number) => TinyAsrWord[],
): TinyAsrWord[] {
  const complete: TinyAsrWord[] = [];
  let heardUntil = 0;
  for (const next of [...words, null]) {
    const from = heardUntil + (complete.length > 0 ? MISSED_SPEECH_MARGIN_SECONDS : 0);
    const to = next ? next.start - MISSED_SPEECH_MARGIN_SECONDS : samples.length / SAMPLE_RATE;
    if (to - from >= MISSED_SPEECH_MINIMUM_SECONDS) {
      const missed = speechToRecover(samples.slice(Math.round(from * SAMPLE_RATE), Math.round(to * SAMPLE_RATE)));
      if (missed) {
        let fullest: TinyAsrWord[] = [];
        for (const { beamWidth, leadingSeconds } of MISSED_SPEECH_READS) {
          const found = read(withSilence(missed, leadingSeconds), beamWidth);
          if (found.length > fullest.length) fullest = found;
        }
        complete.push(...fullest);
        missed.fill(0);
      }
    }
    if (!next) break;
    complete.push(next);
    heardUntil = Math.max(heardUntil, next.end);
  }
  return complete;
}

function detectLanguage(
  ffi: TinyAsrFfi,
  lid: unknown,
  samples: Float32Array,
  candidates: readonly TinyAsrCandidate[],
): DetectedSpeechLanguage<TinyAsrCandidate> | "silence" | null {
  const codes = candidates.map(({ code }) => code).join(",");
  const langOut = Buffer.alloc(LANG_BUFFER_BYTES);
  const probOut = new Float32Array(1);
  const result = ffi.tinylid_detect(lid, samples, samples.length, codes, langOut, langOut.length, probOut);
  if (result === 0) return "silence";
  if (result !== 1) return null;
  const code = readCString(langOut).toLowerCase();
  const candidate = candidates.find((entry) => entry.code.toLowerCase() === code);
  return candidate ? { candidate, certainty: probOut[0] ?? 0 } : null;
}

export function transcribeWithTinyAsr(options: TinyAsrTranscribeOptions): HeardTranscript {
  let ffi: TinyAsrFfi;
  try {
    ffi = loadTinyAsrLibrary(options.libraryPath);
  } catch (error) {
    throw new TinyAsrFailure("runtime-unavailable", error instanceof Error ? error.message : String(error));
  }
  const threads = tinyAsrThreads(options.numThreads);
  const available = options.candidates.filter((entry) => existsSync(join(options.modelDirectory, entry.packFile)));
  const primary = available[0];
  if (!primary) throw new TinyAsrFailure("model-load-failed", "No matching TinyASR language pack found.");
  const paraCandidate = options.paraFile ? join(options.modelDirectory, options.paraFile) : null;
  const paraPath = paraCandidate && existsSync(paraCandidate) ? paraCandidate : null;
  const lidPath = options.lidFile ? join(options.modelDirectory, options.lidFile) : null;

  if (options.samples.length === 0) {
    const warmed = new Set<string>();
    for (const entry of available) {
      if (warmed.has(entry.packFile)) continue;
      getOrLoadPack(ffi, join(options.modelDirectory, entry.packFile), options.speechDetector, paraPath, threads);
      warmed.add(entry.packFile);
      if (warmed.size >= MAX_WARM_PACKS) break;
    }
    if (available.length > 1 && lidPath) getOrLoadLid(ffi, lidPath, options.speechDetector, threads);
    return { text: "" };
  }

  const lid = available.length > 1 && lidPath ? getOrLoadLid(ffi, lidPath, options.speechDetector, threads) : null;
  if (available.length <= 1 && loadedLid) {
    ffi.tinylid_free(loadedLid.handle);
    loadedLid = null;
  }
  const detect = (candidates: readonly TinyAsrCandidate[]) =>
    lid ? detectLanguage(ffi, lid.handle, options.samples, candidates) : null;
  const detected = detect(available);
  if (detected === "silence" && !options.speechToRecover?.(options.samples.slice())) return { text: "" };
  const readIn = (candidate: TinyAsrCandidate, samples: Float32Array, beamWidth: number) => {
    const packPath = join(options.modelDirectory, candidate.packFile);
    const model = getOrLoadPack(ffi, packPath, options.speechDetector, paraPath, threads);
    return readWords(ffi, model.handle, candidate.code, options.context, samples, beamWidth);
  };
  const { candidate, words } = readInConversationLanguage({
    candidates: [primary, ...available.slice(1)],
    detected: detected === "silence" ? null : detected,
    expectedCode: options.expectedLanguage,
    detect: (candidates) => {
      const found = detect(candidates);
      return found === "silence" ? null : found;
    },
    read: (candidate) => readIn(candidate, options.samples, TINYASR_BEAM_WIDTH),
    readAgain: (candidate) => {
      const soundStart = options.samples.findIndex((sample) => sample !== 0);
      const start = Math.max(0, soundStart - Math.round(SECOND_READ.leadingSeconds * SAMPLE_RATE));
      return readIn(candidate, options.samples.subarray(start), SECOND_READ.beamWidth);
    },
  });
  const complete = options.speechToRecover
    ? withMissedWords(words, options.samples, options.speechToRecover, (samples, beamWidth) =>
        readIn(candidate, samples, beamWidth),
      )
    : words;
  return { text: joinWords(complete), language: candidate.code };
}
