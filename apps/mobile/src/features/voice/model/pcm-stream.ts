import { concatBytes } from "@openbot/contracts/bytes";

const BYTES_PER_SAMPLE = 2;
const FIRST_CHUNK_SECONDS = 0.12;
const CHUNK_SECONDS = 0.4;

export async function* pcmChunks(
  bytes: AsyncIterable<Uint8Array>,
  sampleRate: number,
): AsyncGenerator<Uint8Array, void, undefined> {
  let waiting: Uint8Array[] = [];
  let size = 0;
  let needed = Math.round(FIRST_CHUNK_SECONDS * sampleRate) * BYTES_PER_SAMPLE;
  const take = (length: number) => {
    const joined = concatBytes(waiting);
    waiting = length < size ? [joined.slice(length)] : [];
    size -= length;
    return joined.slice(0, length);
  };
  for await (const piece of bytes) {
    if (piece.byteLength === 0) continue;
    waiting.push(piece);
    size += piece.byteLength;
    if (size < needed) continue;
    yield take(size - (size % BYTES_PER_SAMPLE));
    needed = Math.round(CHUNK_SECONDS * sampleRate) * BYTES_PER_SAMPLE;
  }
  if (size >= BYTES_PER_SAMPLE) yield take(size - (size % BYTES_PER_SAMPLE));
}

export async function* bodyBytes(response: Response): AsyncGenerator<Uint8Array, void, undefined> {
  const reader = response.body?.getReader();
  if (!reader) {
    yield new Uint8Array(await response.arrayBuffer());
    return;
  }
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        return;
      }
      yield value;
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
  }
}

export interface PcmStream {
  sampleRate: number;
  bytes: AsyncIterable<Uint8Array>;
}

export function createByteFeed() {
  const waiting: Uint8Array[] = [];
  let outcome: { error: unknown } | "open" | "ended" = "open";
  let wake: (() => void) | null = null;
  const notify = () => {
    wake?.();
    wake = null;
  };
  async function* bytes(): AsyncGenerator<Uint8Array, void, undefined> {
    for (;;) {
      const next = waiting.shift();
      if (next) yield next;
      else if (outcome === "ended") return;
      else if (outcome !== "open") throw outcome.error;
      else
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
    }
  }
  return {
    bytes: bytes(),
    push(piece: Uint8Array): void {
      waiting.push(piece);
      notify();
    },
    end(): void {
      if (outcome === "open") outcome = "ended";
      notify();
    },
    fail(error: unknown): void {
      if (outcome === "open") outcome = { error };
      notify();
    },
  };
}

const RIFF_HEADER_BYTES = 12;
const LARGEST_DECLARED_BYTES = 0x7fff_0000;

export function pcm16WavHead(
  wav: Uint8Array,
): { sampleRate: number; start: number; length: number } | "incomplete" | null {
  if (wav.byteLength < RIFF_HEADER_BYTES) return "incomplete";
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const tag = (offset: number) => String.fromCharCode(...wav.subarray(offset, offset + 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let sampleRate = 0;
  let offset = RIFF_HEADER_BYTES;
  while (offset + 8 <= wav.byteLength) {
    const declared = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (tag(offset) === "data") {
      if (sampleRate === 0) return null;
      const known = declared > 0 && declared < LARGEST_DECLARED_BYTES;
      return { sampleRate, start, length: known ? declared : Number.POSITIVE_INFINITY };
    }
    if (tag(offset) === "fmt ") {
      if (start + 16 > wav.byteLength) return "incomplete";
      const plain =
        view.getUint16(start, true) === 1 &&
        view.getUint16(start + 2, true) === 1 &&
        view.getUint16(start + 14, true) === 16;
      if (!plain) return null;
      sampleRate = view.getUint32(start + 4, true);
    }
    offset = start + declared + (declared % 2);
  }
  return "incomplete";
}
