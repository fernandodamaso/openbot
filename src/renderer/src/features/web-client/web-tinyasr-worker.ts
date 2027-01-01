import { setsConversationLanguage } from "@openbot/contracts/conversation-language";
import type { VoiceTranscriptionContext } from "@openbot/contracts/ipc";
import type { SpeechModelFile } from "@openbot/contracts/speech-models";
import {
  joinTinyAsrWords,
  normalizeTinyAsrLanguage,
  TINYASR_LID_FILE,
  TINYASR_PARA_FILE,
  TINYASR_VAD_FILE,
  TINYASR_WASM_FILES,
  type TinyAsrGzFile,
  type TinyAsrPack,
  type TinyAsrWord,
  tinyAsrCodeForLanguage,
  tinyAsrNeedsLid,
  tinyAsrPackForLanguage,
  tinyAsrPacksForLanguages,
} from "@openbot/contracts/tinyasr-models";
import { type DetectedSpeechLanguage, readInConversationLanguage } from "@openbot/contracts/tinyasr-reading";

const CACHE_NAME = "openbot-tinyasr-v1";
const TINYASR_BEAM_WIDTH = 4;
const TINYASR_CONTEXT_SCORE = 1.5;
const SECOND_READ = { beamWidth: 1, leadingSamples: 4_800 };
const ERROR_BUFFER_BYTES = 512;
const LANG_BUFFER_BYTES = 32;

interface TinyAsrWasmExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(size: number): number;
  tinyasr_dealloc(ptr: number, size: number): void;
  tinyasr_load(asr: number, asrLen: number, vad: number, vadLen: number, err: number, errLen: number): number;
  tinyasr_set_para(model: number, para: number, paraLen: number, err: number, errLen: number): number;
  tinyasr_free(model: number): void;
  tinyasr_file_new(model: number, lang: number, beam: number, err: number, errLen: number): number;
  tinyasr_file_set_context(file: number, title: number, description: number, caption: number, score: number): void;
  tinyasr_file_push(file: number, pcm: number, count: number): void;
  tinyasr_file_finish(file: number): void;
  tinyasr_file_next(file: number): number;
  tinyasr_file_free(file: number): void;
  tinylid_load(model: number, len: number): number;
  tinylid_set_vad(model: number, vad: number, len: number): number;
  tinylid_detect(
    model: number,
    audio: number,
    count: number,
    candidates: number,
    langOut: number,
    langLen: number,
    probOut: number,
  ): number;
  tinylid_free(model: number): void;
}

type WorkerRequest =
  | { id: number; type: "prepare"; languages: string[] }
  | { id: number; type: "transcribe"; wav: ArrayBuffer; languages: string[]; context?: VoiceTranscriptionContext };

type WorkerResponse =
  | { id: number; type: "progress"; progress: number }
  | { id: number; type: "ready" }
  | { id: number; type: "result"; text: string }
  | { id: number; type: "error"; message: string };

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

let exportsRef: TinyAsrWasmExports | null = null;
let vadBytes: Uint8Array | null = null;
let paraBytes: Uint8Array | null = null;
let lidHandle = 0;
let conversationLanguage: string | undefined;
const loadedPacks = new Map<string, number>();

function memoryBytes(ex: TinyAsrWasmExports): Uint8Array {
  return new Uint8Array(ex.memory.buffer);
}

function readCString(ex: TinyAsrWasmExports, ptr: number): string {
  if (!ptr) return "";
  const bytes = memoryBytes(ex);
  let end = ptr;
  while (end < bytes.length && bytes[end] !== 0) end += 1;
  return textDecoder.decode(bytes.subarray(ptr, end));
}

function allocBytes(ex: TinyAsrWasmExports, data: Uint8Array): number {
  const ptr = ex.tinyasr_alloc(data.byteLength);
  if (!ptr) throw new Error("TinyASR WebAssembly allocation failed.");
  memoryBytes(ex).set(data, ptr);
  return ptr;
}

function allocCString(ex: TinyAsrWasmExports, text: string): { ptr: number; len: number } {
  const encoded = textEncoder.encode(`${text}\0`);
  const ptr = allocBytes(ex, encoded);
  return { ptr, len: encoded.byteLength };
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function openCache(): Promise<Cache | null> {
  if (typeof caches === "undefined") return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

async function fetchVerifiedBytes(file: SpeechModelFile, onBytes?: (received: number) => void): Promise<Uint8Array> {
  const cache = await openCache();
  if (cache) {
    const cached = await cache.match(file.url);
    if (cached) {
      const buffer = await cached.arrayBuffer();
      if (buffer.byteLength === file.bytes) {
        onBytes?.(file.bytes);
        return new Uint8Array(buffer);
      }
      await cache.delete(file.url);
    }
  }
  const response = await fetch(file.url);
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}).`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > file.bytes) throw new Error("Downloaded file exceeded expected size.");
    chunks.push(value);
    onBytes?.(received);
  }
  if (received !== file.bytes) throw new Error("Downloaded file was incomplete.");
  const combined = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("download-integrity-failed");
  }
  const digest = toHex(await crypto.subtle.digest("SHA-256", combined));
  if (digest !== file.sha256) throw new Error("download-integrity-failed");
  if (cache) {
    await cache
      .put(file.url, new Response(combined, { headers: { "Content-Type": "application/octet-stream" } }))
      .catch(() => undefined);
  }
  return combined;
}

async function gunzipBytes(compressed: Uint8Array): Promise<Uint8Array> {
  const payload = new Uint8Array(compressed.byteLength);
  payload.set(compressed);
  const decompressed = new Blob([payload]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(decompressed).arrayBuffer());
}

function isTinyAsrExports(exports: WebAssembly.Exports): exports is TinyAsrWasmExports {
  return (
    exports.memory instanceof WebAssembly.Memory &&
    typeof exports.tinyasr_alloc === "function" &&
    typeof exports.tinyasr_dealloc === "function" &&
    typeof exports.tinyasr_load === "function" &&
    typeof exports.tinyasr_set_para === "function" &&
    typeof exports.tinyasr_free === "function" &&
    typeof exports.tinyasr_file_new === "function" &&
    typeof exports.tinyasr_file_set_context === "function" &&
    typeof exports.tinyasr_file_push === "function" &&
    typeof exports.tinyasr_file_finish === "function" &&
    typeof exports.tinyasr_file_next === "function" &&
    typeof exports.tinyasr_file_free === "function" &&
    typeof exports.tinylid_load === "function" &&
    typeof exports.tinylid_set_vad === "function" &&
    typeof exports.tinylid_detect === "function" &&
    typeof exports.tinylid_free === "function"
  );
}

async function instantiateTinyAsr(bytes: Uint8Array): Promise<TinyAsrWasmExports> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const { instance } = await WebAssembly.instantiate(copy.buffer, { env: { now: () => performance.now() / 1_000 } });
  if (!isTinyAsrExports(instance.exports)) throw new Error("Unexpected TinyASR WebAssembly exports.");
  return instance.exports;
}

async function ensureWasm(onProgress?: (bytes: number) => void): Promise<TinyAsrWasmExports> {
  if (exportsRef) return exportsRef;
  try {
    const relaxedBytes = await fetchVerifiedBytes(TINYASR_WASM_FILES.relaxed, onProgress);
    exportsRef = await instantiateTinyAsr(relaxedBytes);
    return exportsRef;
  } catch {
    const standardBytes = await fetchVerifiedBytes(TINYASR_WASM_FILES.standard, onProgress);
    exportsRef = await instantiateTinyAsr(standardBytes);
    return exportsRef;
  }
}

async function fetchAndUnpack(file: TinyAsrGzFile, onBytes?: (received: number) => void): Promise<Uint8Array> {
  return gunzipBytes(await fetchVerifiedBytes(file, onBytes));
}

function loadPackIntoWasm(ex: TinyAsrWasmExports, packId: string, asr: Uint8Array, vad: Uint8Array): number {
  const existing = loadedPacks.get(packId);
  if (existing) return existing;
  const pAsr = allocBytes(ex, asr);
  const pVad = allocBytes(ex, vad);
  const pErr = ex.tinyasr_alloc(ERROR_BUFFER_BYTES);
  try {
    const handle = ex.tinyasr_load(pAsr, asr.byteLength, pVad, vad.byteLength, pErr, ERROR_BUFFER_BYTES);
    if (!handle) throw new Error(readCString(ex, pErr) || "Could not load TinyASR model.");
    if (paraBytes) {
      const pPara = allocBytes(ex, paraBytes);
      try {
        ex.tinyasr_set_para(handle, pPara, paraBytes.byteLength, pErr, ERROR_BUFFER_BYTES);
      } finally {
        ex.tinyasr_dealloc(pPara, paraBytes.byteLength);
      }
    }
    loadedPacks.set(packId, handle);
    return handle;
  } finally {
    ex.tinyasr_dealloc(pAsr, asr.byteLength);
    ex.tinyasr_dealloc(pVad, vad.byteLength);
    ex.tinyasr_dealloc(pErr, ERROR_BUFFER_BYTES);
  }
}

function ensureLidInWasm(ex: TinyAsrWasmExports, lid: Uint8Array, vad: Uint8Array): number {
  if (lidHandle) return lidHandle;
  const pLid = allocBytes(ex, lid);
  const pVad = allocBytes(ex, vad);
  try {
    const handle = ex.tinylid_load(pLid, lid.byteLength);
    if (handle) ex.tinylid_set_vad(handle, pVad, vad.byteLength);
    lidHandle = handle;
    return handle;
  } finally {
    ex.tinyasr_dealloc(pLid, lid.byteLength);
    ex.tinyasr_dealloc(pVad, vad.byteLength);
  }
}

async function prepareForLanguages(
  languages: readonly string[],
  report: (progress: number) => void,
): Promise<TinyAsrPack[]> {
  const packs = tinyAsrPacksForLanguages(languages);
  const missingPacks = packs.filter((entry) => !loadedPacks.has(entry.id));
  const needsLid = tinyAsrNeedsLid(languages);
  const totalBytes =
    (exportsRef ? 0 : TINYASR_WASM_FILES.relaxed.bytes) +
    (vadBytes ? 0 : TINYASR_VAD_FILE.bytes) +
    (paraBytes ? 0 : TINYASR_PARA_FILE.bytes) +
    (needsLid && !lidHandle ? TINYASR_LID_FILE.bytes : 0) +
    missingPacks.reduce((sum, entry) => sum + entry.bytes, 0);
  let completed = 0;
  let lastPercent = -1;
  const emitProgress = (currentFileBytes: number) => {
    if (totalBytes <= 0) return;
    const percent = Math.min(99, Math.round(((completed + currentFileBytes) / totalBytes) * 100));
    if (percent !== lastPercent) {
      lastPercent = percent;
      report(percent);
    }
  };
  const ex = await ensureWasm(emitProgress);
  if (totalBytes > 0 && !vadBytes) completed += TINYASR_WASM_FILES.relaxed.bytes;
  if (!vadBytes) {
    vadBytes = await fetchAndUnpack(TINYASR_VAD_FILE, emitProgress);
    completed += TINYASR_VAD_FILE.bytes;
  }
  if (!paraBytes) {
    paraBytes = await fetchAndUnpack(TINYASR_PARA_FILE, emitProgress);
    completed += TINYASR_PARA_FILE.bytes;
  }
  if (needsLid && !lidHandle) {
    const lid = await fetchAndUnpack(TINYASR_LID_FILE, emitProgress);
    ensureLidInWasm(ex, lid, vadBytes);
    completed += TINYASR_LID_FILE.bytes;
  }
  for (const pack of missingPacks) {
    const asr = await fetchAndUnpack(pack, emitProgress);
    loadPackIntoWasm(ex, pack.id, asr, vadBytes);
    completed += pack.bytes;
  }
  report(100);
  return packs;
}

function wavToSamples(wav: ArrayBuffer): Float32Array {
  const bytes = new Uint8Array(wav);
  const view = new DataView(wav);
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = textDecoder.decode(bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    if (id === "data") {
      const count = Math.floor(size / 2);
      const samples = new Float32Array(count);
      for (let index = 0; index < count; index += 1) {
        samples[index] = view.getInt16(offset + 8 + index * 2, true) / 32_768;
      }
      return samples;
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error("WAV recording has no audio data.");
}

function parseWords(raw: string): TinyAsrWord[] {
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  const words: TinyAsrWord[] = [];
  for (const entry of parsed) {
    if (typeof entry === "object" && entry !== null && "text" in entry && typeof entry.text === "string") {
      words.push("join" in entry && entry.join === true ? { text: entry.text, join: true } : { text: entry.text });
    }
  }
  return words;
}

interface WebTinyAsrCandidate {
  pack: TinyAsrPack;
  code: string;
}

function languageCandidates(packs: readonly TinyAsrPack[], requested: readonly string[]): WebTinyAsrCandidate[] {
  const packIds = new Set(packs.map((entry) => entry.id));
  const candidates: WebTinyAsrCandidate[] = [];
  const seen = new Set<string>();
  const add = (language: string) => {
    const normalized = normalizeTinyAsrLanguage(language);
    if (seen.has(normalized)) return;
    const pack = tinyAsrPackForLanguage(normalized);
    const code = tinyAsrCodeForLanguage(normalized);
    if (!pack || !code || !packIds.has(pack.id)) return;
    seen.add(normalized);
    candidates.push({ pack, code });
  };
  for (const language of requested) add(language);
  if (candidates.length === 0) {
    for (const pack of packs) for (const language of pack.languages) add(language);
  }
  return candidates;
}

function detectLanguage(
  ex: TinyAsrWasmExports,
  samples: Float32Array,
  candidates: readonly WebTinyAsrCandidate[],
): DetectedSpeechLanguage<WebTinyAsrCandidate> | "silence" | null {
  const pAudio = ex.tinyasr_alloc(samples.byteLength);
  new Float32Array(ex.memory.buffer, pAudio, samples.length).set(samples);
  const candidateStr = allocCString(ex, candidates.map((entry) => entry.code).join(","));
  const pLangOut = ex.tinyasr_alloc(LANG_BUFFER_BYTES);
  const pProbOut = ex.tinyasr_alloc(4);
  try {
    const result = ex.tinylid_detect(
      lidHandle,
      pAudio,
      samples.length,
      candidateStr.ptr,
      pLangOut,
      LANG_BUFFER_BYTES,
      pProbOut,
    );
    if (result === 0) return "silence";
    if (result !== 1) return null;
    const code = readCString(ex, pLangOut).toLowerCase();
    const candidate = candidates.find((entry) => entry.code.toLowerCase() === code);
    return candidate ? { candidate, certainty: new Float32Array(ex.memory.buffer, pProbOut, 1)[0] ?? 0 } : null;
  } finally {
    ex.tinyasr_dealloc(pAudio, samples.byteLength);
    ex.tinyasr_dealloc(candidateStr.ptr, candidateStr.len);
    ex.tinyasr_dealloc(pLangOut, LANG_BUFFER_BYTES);
    ex.tinyasr_dealloc(pProbOut, 4);
  }
}

function readWords(
  ex: TinyAsrWasmExports,
  samples: Float32Array,
  candidate: WebTinyAsrCandidate,
  context: VoiceTranscriptionContext | undefined,
  beamWidth: number,
): TinyAsrWord[] {
  const model = loadedPacks.get(candidate.pack.id);
  if (!model) throw new Error("TinyASR language pack is not loaded.");
  const lang = allocCString(ex, candidate.code);
  const pErr = ex.tinyasr_alloc(ERROR_BUFFER_BYTES);
  const file = ex.tinyasr_file_new(model, lang.ptr, beamWidth, pErr, ERROR_BUFFER_BYTES);
  ex.tinyasr_dealloc(lang.ptr, lang.len);
  if (!file) {
    const message = readCString(ex, pErr) || "Could not start TinyASR transcription.";
    ex.tinyasr_dealloc(pErr, ERROR_BUFFER_BYTES);
    throw new Error(message);
  }
  ex.tinyasr_dealloc(pErr, ERROR_BUFFER_BYTES);
  try {
    const title = context?.title?.trim() ? allocCString(ex, context.title.trim()) : null;
    const description = context?.description?.trim() ? allocCString(ex, context.description.trim()) : null;
    if (title || description) {
      ex.tinyasr_file_set_context(file, title?.ptr ?? 0, description?.ptr ?? 0, 0, TINYASR_CONTEXT_SCORE);
      if (title) ex.tinyasr_dealloc(title.ptr, title.len);
      if (description) ex.tinyasr_dealloc(description.ptr, description.len);
    }
    const pAudio = ex.tinyasr_alloc(samples.byteLength);
    if (!pAudio) throw new Error("TinyASR WebAssembly allocation failed.");
    try {
      new Float32Array(ex.memory.buffer, pAudio, samples.length).set(samples);
      ex.tinyasr_file_push(file, pAudio, samples.length);
    } finally {
      ex.tinyasr_dealloc(pAudio, samples.byteLength);
    }
    ex.tinyasr_file_finish(file);
    const words: TinyAsrWord[] = [];
    while (true) {
      const pRes = ex.tinyasr_file_next(file);
      if (!pRes) break;
      words.push(...parseWords(readCString(ex, pRes)));
    }
    return words;
  } finally {
    ex.tinyasr_file_free(file);
  }
}

async function transcribe(
  wav: ArrayBuffer,
  languages: readonly string[],
  context: VoiceTranscriptionContext | undefined,
  report: (progress: number) => void,
): Promise<string> {
  const packs = await prepareForLanguages(languages, report);
  const ex = exportsRef;
  if (!ex) throw new Error("TinyASR WebAssembly is not loaded.");
  const samples = wavToSamples(wav);
  if (samples.length === 0) return "";
  const [first, ...others] = languageCandidates(packs, languages);
  if (!first) return "";
  const detect = (candidates: readonly WebTinyAsrCandidate[]) =>
    others.length > 0 && lidHandle ? detectLanguage(ex, samples, candidates) : null;
  const detected = detect([first, ...others]);
  if (detected === "silence") return "";
  const { candidate, words } = readInConversationLanguage({
    candidates: [first, ...others],
    detected,
    expectedCode: conversationLanguage,
    detect: (candidates) => {
      const found = detect(candidates);
      return found === "silence" ? null : found;
    },
    read: (candidate) => readWords(ex, samples, candidate, context, TINYASR_BEAM_WIDTH),
    readAgain: (candidate) => {
      const shifted = new Float32Array(SECOND_READ.leadingSamples + samples.length);
      shifted.set(samples, SECOND_READ.leadingSamples);
      return readWords(ex, shifted, candidate, context, SECOND_READ.beamWidth);
    },
  });
  const text = joinTinyAsrWords(words);
  if (setsConversationLanguage(text)) conversationLanguage = candidate.code;
  return text;
}

function isWorkerRequest(value: unknown): value is WorkerRequest {
  if (typeof value !== "object" || value === null || !("id" in value) || typeof value.id !== "number") return false;
  if (!("type" in value) || !("languages" in value) || !Array.isArray(value.languages)) return false;
  return (
    value.type === "prepare" || (value.type === "transcribe" && "wav" in value && value.wav instanceof ArrayBuffer)
  );
}

let queue: Promise<void> = Promise.resolve();

globalThis.addEventListener("message", (event: MessageEvent) => {
  if (!isWorkerRequest(event.data)) return;
  const request = event.data;
  queue = queue.then(async () => {
    const report = (progress: number) =>
      globalThis.postMessage({ id: request.id, type: "progress", progress } satisfies WorkerResponse);
    try {
      if (request.type === "prepare") {
        await prepareForLanguages(request.languages, report);
        globalThis.postMessage({ id: request.id, type: "ready" } satisfies WorkerResponse);
      } else {
        const text = await transcribe(request.wav, request.languages, request.context, report);
        globalThis.postMessage({ id: request.id, type: "result", text } satisfies WorkerResponse);
      }
    } catch (error) {
      globalThis.postMessage({
        id: request.id,
        type: "error",
        message: error instanceof Error ? error.message : "TinyASR WebAssembly failed.",
      } satisfies WorkerResponse);
    }
  });
});
