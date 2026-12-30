const BLOCK_KIND_PATH = [2, 1, 8];

export function isClaudeProgressNote(signature: unknown): boolean {
  if (typeof signature !== "string") return false;
  let value: Buffer | null = Buffer.from(signature, "base64");
  for (const field of BLOCK_KIND_PATH) value = value && protobufBytes(value, field);
  return value?.toString("utf8") === "narration";
}

function protobufBytes(message: Buffer, field: number): Buffer | null {
  let at = 0;
  const varint = (): number => {
    let value = 0;
    for (let factor = 1; at < message.length; factor *= 128) {
      const byte = message.readUInt8(at);
      at += 1;
      value += (byte % 128) * factor;
      if (byte < 128) break;
    }
    return value;
  };
  while (at < message.length) {
    const key = varint();
    switch (key % 8) {
      case 0:
        varint();
        break;
      case 1:
        at += 8;
        break;
      case 2: {
        const length = varint();
        if (Math.floor(key / 8) === field) return message.subarray(at, at + length);
        at += length;
        break;
      }
      case 5:
        at += 4;
        break;
      default:
        return null;
    }
  }
  return null;
}
