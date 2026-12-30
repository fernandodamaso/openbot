import type { VoiceTranscriptionContext } from "@openbot/contracts/ipc";

type WorkerResponse =
  | { id: number; type: "progress"; progress: number }
  | { id: number; type: "ready" }
  | { id: number; type: "result"; text: string }
  | { id: number; type: "error"; message: string };

interface PendingCall {
  onProgress?: (progress: number) => void;
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

export function webTinyAsrSupported(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof WebAssembly !== "undefined" &&
    typeof DecompressionStream !== "undefined" &&
    typeof crypto !== "undefined" &&
    typeof crypto.subtle !== "undefined"
  );
}

export interface WebTinyAsrClient {
  prepare(languages: readonly string[], onProgress?: (progress: number) => void): Promise<void>;
  transcribe(
    wav: Uint8Array,
    languages: readonly string[],
    context?: VoiceTranscriptionContext,
    onProgress?: (progress: number) => void,
  ): Promise<string>;
  dispose(): void;
}

export function createWebTinyAsrClient(): WebTinyAsrClient {
  let worker: Worker | null = null;
  let nextId = 1;
  const pending = new Map<number, PendingCall>();

  function rejectAll(error: Error): void {
    for (const call of pending.values()) call.reject(error);
    pending.clear();
  }

  function ensureWorker(): Worker {
    if (worker) return worker;
    const created = new Worker(new URL("./web-tinyasr-worker.ts", import.meta.url), { type: "module" });
    created.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const message = event.data;
      const call = pending.get(message.id);
      if (!call) return;
      if (message.type === "progress") {
        call.onProgress?.(message.progress);
        return;
      }
      pending.delete(message.id);
      if (message.type === "error") call.reject(new Error(message.message));
      else if (message.type === "result") call.resolve(message.text);
      else call.resolve("");
    };
    created.onerror = (event) => {
      worker = null;
      rejectAll(new Error(event.message || "TinyASR worker failed."));
    };
    worker = created;
    return created;
  }

  function run(
    payload:
      | { type: "prepare"; languages: string[] }
      | { type: "transcribe"; wav: ArrayBuffer; languages: string[]; context?: VoiceTranscriptionContext },
    transfer: Transferable[],
    onProgress?: (progress: number) => void,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { ...(onProgress ? { onProgress } : {}), resolve, reject });
      try {
        ensureWorker().postMessage({ id, ...payload }, transfer);
      } catch (error) {
        pending.delete(id);
        reject(error instanceof Error ? error : new Error("Could not start TinyASR worker."));
      }
    });
  }

  return {
    async prepare(languages, onProgress) {
      await run({ type: "prepare", languages: [...languages] }, [], onProgress);
    },
    transcribe(wav, languages, context, onProgress) {
      const copy = new Uint8Array(wav.byteLength);
      copy.set(wav);
      return run(
        { type: "transcribe", wav: copy.buffer, languages: [...languages], ...(context ? { context } : {}) },
        [copy.buffer],
        onProgress,
      );
    },
    dispose() {
      worker?.terminate();
      worker = null;
      rejectAll(new Error("TinyASR worker disposed."));
    },
  };
}
