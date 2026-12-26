import { IMAGE_SIZE_HEADER_BYTES, type ImageSize, imageSizeFromBytes } from "@openbot/contracts/image-size";

export function imageMimeTypeOfBytes(bytes: Uint8Array) {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 12));
  if (data.length >= 8 && data.readUInt32BE(0) === 0x89504e47 && data.readUInt32BE(4) === 0x0d0a1a0a)
    return "image/png";
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.length >= 6 && ["GIF87a", "GIF89a"].includes(data.toString("latin1", 0, 6))) return "image/gif";
  if (data.length >= 12 && data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP")
    return "image/webp";
  return null;
}

export function imageSizeOfBytes(bytes: Uint8Array): ImageSize | null {
  return imageSizeFromBytes(bytes.subarray(0, IMAGE_SIZE_HEADER_BYTES));
}
