const REPLACEMENT = 0xfffd;
const CHUNK = 0x2000;
const ASCII_RUN_MIN = 32;

const fromCharCodeBatch: (thisArg: null, codes: ArrayLike<number>) => string = Function.prototype.apply.bind(
  String.fromCharCode,
);

function bytesOf(input: ArrayBuffer | ArrayBufferView | undefined): Uint8Array {
  if (input === undefined) return new Uint8Array(0);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
}

function sequenceLength(lead: number): 0 | 2 | 3 | 4 {
  if (lead >= 0xc2 && lead <= 0xdf) return 2;
  if (lead >= 0xe0 && lead <= 0xef) return 3;
  if (lead >= 0xf0 && lead <= 0xf4) return 4;
  return 0;
}

function secondByteRange(lead: number): readonly [number, number] {
  if (lead === 0xe0) return [0xa0, 0xbf];
  if (lead === 0xed) return [0x80, 0x9f];
  if (lead === 0xf0) return [0x90, 0xbf];
  if (lead === 0xf4) return [0x80, 0x8f];
  return [0x80, 0xbf];
}

function decodeAsciiRun(bytes: Uint8Array, start: number, end: number, parts: string[]): void {
  for (let offset = start; offset < end; offset += CHUNK) {
    const stop = offset + CHUNK < end ? offset + CHUNK : end;
    parts.push(fromCharCodeBatch(null, bytes.subarray(offset, stop)));
  }
}

export class StrictUtf8Decoder {
  readonly encoding = "utf-8";
  readonly fatal: boolean;
  readonly ignoreBOM = false;

  constructor(label = "utf-8", options: { fatal?: boolean } = {}) {
    if (label.toLowerCase() !== "utf-8" && label.toLowerCase() !== "utf8") throw new RangeError(label);
    this.fatal = options.fatal === true;
  }

  decode(input?: ArrayBuffer | ArrayBufferView): string {
    const bytes = bytesOf(input);
    const length = bytes.length;
    const units: number[] = [];
    const parts: string[] = [];
    let index = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
    const invalid = (): number => {
      if (this.fatal) throw new TypeError("The encoded data is not valid UTF-8.");
      return REPLACEMENT;
    };
    while (index < length) {
      const lead = bytes[index] ?? 0;
      if (lead < 0x80) {
        let end = index + 1;
        while (end < length && (bytes[end] ?? 0) < 0x80) end += 1;
        if (end - index >= ASCII_RUN_MIN) {
          if (units.length > 0) {
            parts.push(fromCharCodeBatch(null, units));
            units.length = 0;
          }
          decodeAsciiRun(bytes, index, end, parts);
        } else {
          for (let cursor = index; cursor < end; cursor += 1) units.push(bytes[cursor] ?? 0);
          if (units.length >= CHUNK) {
            parts.push(fromCharCodeBatch(null, units));
            units.length = 0;
          }
        }
        index = end;
        continue;
      }
      const seqLength = sequenceLength(lead);
      const [low, high] = secondByteRange(lead);
      let read = 1;
      let valid = seqLength > 0;
      let point = seqLength === 2 ? lead & 0x1f : seqLength === 3 ? lead & 0x0f : lead & 0x07;
      while (valid && read < seqLength) {
        const next = bytes[index + read];
        const min = read === 1 ? low : 0x80;
        const max = read === 1 ? high : 0xbf;
        if (next === undefined || next < min || next > max) valid = false;
        else {
          point = (point << 6) | (next & 0x3f);
          read += 1;
        }
      }
      index += valid ? seqLength : Math.max(1, read);
      if (!valid) point = invalid();
      if (point > 0xffff) {
        const offset = point - 0x10000;
        units.push(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
      } else units.push(point);
      if (units.length >= CHUNK) {
        parts.push(fromCharCodeBatch(null, units));
        units.length = 0;
      }
    }
    if (units.length > 0) parts.push(fromCharCodeBatch(null, units));
    if (parts.length === 0) return "";
    if (parts.length === 1) return parts[0] ?? "";
    return parts.join("");
  }
}
