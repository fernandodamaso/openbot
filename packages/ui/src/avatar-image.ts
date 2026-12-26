import { AVATAR_MIME_TYPES, hasImageSignature, isAvatarMimeType } from "@openbot/contracts/avatar-images";
import { imageSizeFromBytes } from "@openbot/contracts/image-size";
import { AVATAR_IMAGE_LIMITS } from "@openbot/contracts/input-limits";
import type { AvatarImageInput } from "@openbot/contracts/ipc";
import { isOneOf } from "@openbot/contracts/runtime-values";
import { type AvatarCrop, avatarCropSourceRect, DEFAULT_AVATAR_CROP } from "./avatar-crop";
import { currentText } from "./text";

const AVATAR_SOURCE_TYPES = [...AVATAR_MIME_TYPES, "image/gif"] as const;

const ANIMATION_CHUNKS = ["VP8X", "ICCP", "ANIM", "ANMF"] as const;

const ENCODINGS = [
  { size: 512, quality: 0.88 },
  { size: 448, quality: 0.82 },
  { size: 384, quality: 0.76 },
  { size: 320, quality: 0.7 },
] as const;

type Encoding = (typeof ENCODINGS)[number];

export function validateAvatarSourceFile(file: File): void {
  if (!isOneOf(AVATAR_SOURCE_TYPES, file.type)) throw new Error(currentText().t("app.avatar.type"));
  if (file.size > AVATAR_IMAGE_LIMITS.sourceBytes) {
    throw new Error(currentText().t("app.avatar.size"));
  }
}

export async function normalizeAvatarFile(file: File, crop?: AvatarCrop): Promise<AvatarImageInput> {
  validateAvatarSourceFile(file);
  const input = await file.arrayBuffer();
  if (isStorableAnimation(input) && (await decodesEveryFrame(input))) {
    return { mimeType: "image/webp", bytes: new Uint8Array(input) };
  }
  const animated = typeof ImageDecoder !== "undefined" && (hasAnimation(input) || file.type === "image/gif");
  if (animated) {
    for (const encoding of ENCODINGS) {
<<<<<<< HEAD
      const result = await encodeAnimation(input, file.type, encoding, crop);
      if (result) return { mimeType: "image/webp", bytes: result };
=======
      const result = await encodeAnimation(input, file.type, encoding);
      if (result) return result;
>>>>>>> v0.96.6
    }
  } else {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
      for (const encoding of ENCODINGS) {
<<<<<<< HEAD
        const image = await renderAvatar(bitmap, encoding, crop);
        if (image.size > AVATAR_IMAGE_LIMITS.storedBytes) continue;
        return { mimeType: "image/webp", bytes: new Uint8Array(await image.arrayBuffer()) };
=======
        const image = await storableAvatar(await renderAvatar(bitmap, encoding));
        if (image) return image;
>>>>>>> v0.96.6
      }
    } finally {
      bitmap.close();
    }
  }
  throw new Error(currentText().t("app.avatar.tooLarge"));
}

export function avatarImageDataUrl(image: AvatarImageInput): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < image.bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...image.bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${image.mimeType};base64,${btoa(binary)}`;
}

function hasAnimation(input: ArrayBuffer) {
  if (input.byteLength < 21) return false;
  const bytes = new Uint8Array(input);
  const extended = new TextDecoder().decode(bytes.subarray(12, 16)) === "VP8X";
  return extended && hasImageSignature("image/webp", bytes) && ((bytes[20] ?? 0) & 2) === 2;
}

function isStorableAnimation(input: ArrayBuffer): boolean {
  if (!hasAnimation(input) || input.byteLength > AVATAR_IMAGE_LIMITS.storedBytes) return false;
  const riffBytes = new DataView(input).getUint32(4, true);
  const size = imageSizeFromBytes(new Uint8Array(input));
  return (
    input.byteLength === 8 + riffBytes &&
    size !== null &&
    size.width === size.height &&
    size.width <= AVATAR_IMAGE_LIMITS.outputPixels &&
    hasOnlyAnimationChunks(input)
  );
}

function hasOnlyAnimationChunks(input: ArrayBuffer): boolean {
  const fields = new DataView(input);
  const reader = new TextDecoder();
  let position = 12;
  while (position <= input.byteLength - 8) {
    if (!isOneOf(ANIMATION_CHUNKS, reader.decode(new Uint8Array(input, position, 4)))) return false;
    const length = fields.getUint32(position + 4, true);
    position += 8 + length + (length & 1);
  }
  return position === input.byteLength;
}

async function decodesEveryFrame(input: ArrayBuffer): Promise<boolean> {
  if (typeof ImageDecoder === "undefined") return false;
  const decoder = new ImageDecoder({ type: "image/webp", data: input });
  try {
    await decoder.tracks.ready;
    const frameCount = decoder.tracks.selectedTrack?.frameCount ?? 0;
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
      (await decoder.decode({ frameIndex })).image.close();
    }
    return frameCount > 1;
  } catch {
    return false;
  } finally {
    decoder.close();
  }
}

function webpAnimation(side: number) {
  const output = new Uint8Array(AVATAR_IMAGE_LIMITS.storedBytes);
  const fields = new DataView(output.buffer);
  const tags = new TextEncoder();
  function dimensions(offset: number) {
    fields.setUint16(offset, side - 1, true);
    fields.setUint16(offset + 3, side - 1, true);
  }
  output.set(tags.encode("RIFF"));
  output.set(tags.encode("WEBPVP8X"), 8);
  fields.setUint32(16, 10, true);
  output[20] = 0x12;
  dimensions(24);
  output.set(tags.encode("ANIM"), 30);
  fields.setUint32(34, 6, true);
  let cursor = 44;

  function append(frame: ArrayBuffer, milliseconds: number) {
    const start = cursor;
    if (start + 24 > output.length) return false;
    output.set(tags.encode("ANMF"), start);
    dimensions(start + 14);
    fields.setUint32(start + 20, milliseconds, true);
    output[start + 23] = 2;
    cursor += 24;

    const data = new DataView(frame);
    const reader = new TextDecoder();
    let position = 12;
    while (position <= frame.byteLength - 8) {
      const id = reader.decode(new Uint8Array(frame, position, 4));
      const length = data.getUint32(position + 4, true);
      const block = 8 + length + (length & 1);
      if (id === "VP8 " || id === "VP8L" || id === "ALPH") {
        if (position + block > frame.byteLength || cursor + block > output.length) return false;
        output.set(new Uint8Array(frame, position, block), cursor);
        cursor += block;
      }
      position += block;
    }
    fields.setUint32(start + 4, cursor - start - 8, true);
    return true;
  }

  return {
    append,
    finish() {
      fields.setUint32(4, cursor - 8, true);
      return output.slice(0, cursor);
    },
  };
}

<<<<<<< HEAD
async function encodeAnimation(input: ArrayBuffer, type: string, encoding: Encoding, crop?: AvatarCrop) {
=======
async function storableAvatar(image: Blob): Promise<AvatarImageInput | null> {
  if (!isAvatarMimeType(image.type)) throw new Error(currentText().t("app.avatar.processFailed"));
  if (image.size > AVATAR_IMAGE_LIMITS.storedBytes) return null;
  return { mimeType: image.type, bytes: new Uint8Array(await image.arrayBuffer()) };
}

async function encodeAnimation(input: ArrayBuffer, type: string, encoding: Encoding): Promise<AvatarImageInput | null> {
>>>>>>> v0.96.6
  const source = new ImageDecoder({ type, data: input });
  try {
    await source.tracks.ready;
    const count = source.tracks.selectedTrack?.frameCount ?? 0;
    const output = webpAnimation(encoding.size);
    for (let index = 0; index < count; index++) {
      const frame = (await source.decode({ frameIndex: index })).image;
      const duration = Math.round((frame.duration ?? 0) / 1000);
<<<<<<< HEAD
      const still = await renderAvatar(frame, encoding, crop).finally(() => frame.close());
      if (count === 1) {
        return still.size <= AVATAR_IMAGE_LIMITS.storedBytes ? new Uint8Array(await still.arrayBuffer()) : null;
      }
=======
      const still = await renderAvatar(frame, encoding).finally(() => frame.close());
      if (count === 1 || still.type !== "image/webp") return await storableAvatar(still);
>>>>>>> v0.96.6
      if (!output.append(await still.arrayBuffer(), duration)) return null;
    }
    return { mimeType: "image/webp", bytes: output.finish() };
  } finally {
    source.close();
  }
}

async function renderAvatar(
  source: ImageBitmap | VideoFrame,
  { size: outputSize, quality }: Encoding,
  crop?: AvatarCrop,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = outputSize;
  canvas.height = outputSize;
  const context = canvas.getContext("2d");
  if (!context) throw new Error(currentText().t("app.avatar.processingUnavailable"));
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  const width = "displayWidth" in source ? source.displayWidth : source.width;
  const height = "displayWidth" in source ? source.displayHeight : source.height;
  const { sourceX, sourceY, sourceSize } = avatarCropSourceRect(width, height, crop ?? DEFAULT_AVATAR_CROP);
  context.drawImage(source, sourceX, sourceY, sourceSize, sourceSize, 0, 0, outputSize, outputSize);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
  if (!blob) throw new Error(currentText().t("app.avatar.processFailed"));
  return blob;
}
