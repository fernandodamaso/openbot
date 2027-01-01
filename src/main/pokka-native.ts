import { createRequire } from "node:module";
import type * as Koffi from "koffi";
import type { VoiceSpeechFailure } from "./voice-speech-protocol";

const ERROR_BUFFER_BYTES = 512;
const requireModule = createRequire(import.meta.url);

interface PokkaFfi {
  pokka_load: (bundleDir: string, backend: string, errBuf: Buffer, errLen: number) => unknown;
  pokka_free: (handle: unknown) => void;
  pokka_synthesize: (
    handle: unknown,
    text: string,
    lang: string,
    voice: string,
    variety: string,
    outLen: BigUint64Array,
    outSr: Uint32Array,
    errBuf: Buffer,
    errLen: number,
  ) => unknown;
  pokka_copy_pcm: (src: unknown, dst: Float32Array, len: bigint) => void;
  pokka_free_pcm: (ptr: unknown, len: bigint) => void;
}

interface LoadedPokkaModel {
  key: string;
  ffi: PokkaFfi;
  handle: unknown;
}

let loadedLibrary: { path: string; ffi: PokkaFfi } | null = null;
let loadedModel: LoadedPokkaModel | null = null;

export class PokkaFailure extends Error {
  constructor(
    readonly category: VoiceSpeechFailure,
    readonly detail?: string,
  ) {
    super(detail ?? category);
  }
}

function readCString(buffer: Buffer): string {
  const zero = buffer.indexOf(0);
  return buffer.subarray(0, zero >= 0 ? zero : buffer.length).toString("utf8");
}

function loadPokkaLibrary(libraryPath: string): PokkaFfi {
  if (loadedLibrary?.path === libraryPath) return loadedLibrary.ffi;
  let koffi: typeof Koffi;
  let library: ReturnType<typeof Koffi.load>;
  try {
    koffi = requireModule("koffi");
    library = koffi.load(libraryPath);
  } catch (error) {
    throw new PokkaFailure("runtime-unavailable", error instanceof Error ? error.message : String(error));
  }
  const ffi: PokkaFfi = {
    pokka_load: library.func("void* pokka_load(const char*, const char*, char*, size_t)"),
    pokka_free: library.func("void pokka_free(void*)"),
    pokka_synthesize: library.func(
      "void* pokka_synthesize(const void*, const char*, const char*, const char*, const char*, uint64_t*, uint32_t*, char*, size_t)",
    ),
    pokka_copy_pcm: library.func("void pokka_copy_pcm(const void*, _Out_ float*, uint64_t)"),
    pokka_free_pcm: library.func("void pokka_free_pcm(void*, uint64_t)"),
  };
  loadedLibrary = { path: libraryPath, ffi };
  return ffi;
}

function getOrLoadModel(libraryPath: string, modelDirectory: string, backend: string): LoadedPokkaModel {
  const key = [libraryPath, modelDirectory, backend].join("\n");
  if (loadedModel?.key === key) return loadedModel;
  const ffi = loadPokkaLibrary(libraryPath);
  if (loadedModel) {
    loadedModel.ffi.pokka_free(loadedModel.handle);
    loadedModel = null;
  }
  const errBuf = Buffer.alloc(ERROR_BUFFER_BYTES);
  const handle = ffi.pokka_load(modelDirectory, backend, errBuf, errBuf.length);
  if (!handle) {
    throw new PokkaFailure("model-load-failed", readCString(errBuf) || "pokka_load returned null");
  }
  loadedModel = { key, ffi, handle };
  return loadedModel;
}

export interface PokkaSynthesizeOptions {
  libraryPath: string;
  modelDirectory: string;
  text: string;
  language: string;
  voiceId: string;
  variety?: string | undefined;
  loadOnly: boolean;
}

export function synthesizeWithPokka(options: PokkaSynthesizeOptions): { samples: Float32Array; sampleRate: number } {
  const backend = process.platform === "darwin" && process.arch === "arm64" ? "auto" : "cpu";
  const model = getOrLoadModel(options.libraryPath, options.modelDirectory, backend);
  if (options.loadOnly) return { samples: new Float32Array(0), sampleRate: 0 };
  const outLen = new BigUint64Array(1);
  const outSr = new Uint32Array(1);
  const errBuf = Buffer.alloc(ERROR_BUFFER_BYTES);
  const ptr = model.ffi.pokka_synthesize(
    model.handle,
    options.text,
    options.language,
    options.voiceId,
    options.variety ?? "",
    outLen,
    outSr,
    errBuf,
    errBuf.length,
  );
  if (!ptr) {
    throw new PokkaFailure("inference-failed", readCString(errBuf) || "pokka_synthesize returned null");
  }
  const rawLen = outLen[0] ?? 0n;
  const len = Number(rawLen);
  const sampleRate = outSr[0] ?? 24_000;
  try {
    if (len === 0) return { samples: new Float32Array(0), sampleRate };
    const samples = new Float32Array(len);
    model.ffi.pokka_copy_pcm(ptr, samples, rawLen);
    return { samples, sampleRate };
  } finally {
    model.ffi.pokka_free_pcm(ptr, rawLen);
  }
}
