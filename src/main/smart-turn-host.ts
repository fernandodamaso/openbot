import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type * as Koffi from "koffi";
import { SMART_TURN_MODEL } from "./smart-turn-model";

const requireModule = createRequire(import.meta.url);
const ORT_API_VERSION = 17;
const ORT_FLOAT = 1;
const WINDOW_SAMPLES = 128_000;
const ORT_API = {
  CreateEnv: 3,
  DisableTelemetryEvents: 6,
  CreateSessionFromArray: 8,
  Run: 9,
  CreateSessionOptions: 10,
  SetIntraOpNumThreads: 24,
  CreateTensorAsOrtValue: 48,
  GetTensorMutableData: 51,
  GetAllocatorWithDefaultOptions: 78,
  ReleaseEnv: 92,
  ReleaseStatus: 93,
  ReleaseSession: 95,
  ReleaseValue: 96,
  ReleaseSessionOptions: 100,
} as const;

function runtimeFile() {
  if (process.platform === "win32") return "onnxruntime.dll";
  return process.platform === "darwin" ? "libonnxruntime.dylib" : "libonnxruntime.so";
}

export function loadSmartTurn(directory: string) {
  const model = readFileSync(join(directory, SMART_TURN_MODEL.name));
  if (
    model.byteLength !== SMART_TURN_MODEL.bytes ||
    createHash("sha256").update(model).digest("hex") !== SMART_TURN_MODEL.sha256
  )
    throw new Error("Invalid Smart Turn model.");
  const koffi: typeof Koffi = requireModule("koffi");
  const runtime = koffi.load(join(directory, runtimeFile()));
  const resources: Array<() => void> = [() => runtime.unload()];
  function dispose() {
    while (resources.length) resources.pop()?.();
  }
  try {
    const base = runtime.func("void *OrtGetApiBase(void)")();
    const api = koffi.call(koffi.decode(base, "void *"), koffi.proto("void *", ["uint32_t"]), ORT_API_VERSION);
    if (!api) throw new Error("Unsupported ONNX Runtime.");
    const address = (name: keyof typeof ORT_API) => koffi.decode(api, ORT_API[name] * koffi.sizeof("void *"), "void *");
    const release = koffi.proto("void", ["void *"]);
    function check(status: bigint | null) {
      if (!status) return;
      koffi.call(address("ReleaseStatus"), release, status);
      throw new Error("Smart Turn inference failed.");
    }
    function allocate(
      name: keyof typeof ORT_API,
      types: string[],
      args: (string | number | bigint | bigint[] | Buffer)[],
      cleanup?: keyof typeof ORT_API,
    ): bigint {
      const out: (bigint | null)[] = [null];
      check(koffi.call(address(name), koffi.proto("void *", [...types, koffi.out("void **")]), ...args, out));
      const pointer = out[0];
      if (!pointer) throw new Error("Smart Turn allocation failed.");
      if (cleanup) resources.push(() => koffi.call(address(cleanup), release, pointer));
      return pointer;
    }
    const env = allocate("CreateEnv", ["int", "str"], [3, "OpenBot"], "ReleaseEnv");
    check(koffi.call(address("DisableTelemetryEvents"), koffi.proto("void *", ["void *"]), env));
    const options = allocate("CreateSessionOptions", [], [], "ReleaseSessionOptions");
    check(koffi.call(address("SetIntraOpNumThreads"), koffi.proto("void *", ["void *", "int"]), options, 2));
    const session = allocate(
      "CreateSessionFromArray",
      ["void *", "void *", "size_t", "void *"],
      [env, model, model.byteLength, options],
      "ReleaseSession",
    );
    const allocator = allocate("GetAllocatorWithDefaultOptions", [], []);
    function tensor(length: number) {
      const value = allocate(
        "CreateTensorAsOrtValue",
        ["void *", "int64_t *", "size_t", "int"],
        [allocator, [1n, BigInt(length)], 2, ORT_FLOAT],
        "ReleaseValue",
      );
      return { value, data: allocate("GetTensorMutableData", ["void *"], [value]) };
    }
    const input = tensor(WINDOW_SAMPLES);
    const output = tensor(1);
    const run = koffi.proto("void *", ["void *", "void *", "str *", "void **", "size_t", "str *", "size_t", "void **"]);
    const samples = new Float32Array(WINDOW_SAMPLES);
    return {
      predict(audio: Float32Array): number {
        if (resources.length === 0) throw new Error("Smart Turn is closed.");
        const tail = audio.subarray(-WINDOW_SAMPLES);
        samples.set(tail, WINDOW_SAMPLES - tail.length);
        try {
          koffi.encode(input.data, "float", samples, WINDOW_SAMPLES);
          check(
            koffi.call(address("Run"), run, session, null, ["audio"], [input.value], 1, ["probability"], 1, [
              output.value,
            ]),
          );
          return koffi.decode.float(output.data);
        } finally {
          samples.fill(0);
          koffi.encode(input.data, "float", samples, WINDOW_SAMPLES);
        }
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
