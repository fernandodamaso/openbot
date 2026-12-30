import { isString } from "@openbot/contracts/runtime-values";
import {
  deflateTeamFrame,
  FRAME_DEFLATE_MIN_BYTES,
  inflateTeamFrame,
} from "@openbot/contracts/team-protocol/frame-deflate-v1";
import {
  TEAM_PROTOCOL_V2_MAX_BINARY_FRAME_BYTES,
  TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES,
} from "@openbot/contracts/team-protocol/v2";

const FRAME_MAGIC = 0x4f425732;
export const FRAME_HEADER_BYTES = 17;
const FRAME_TYPE_TEXT = 1;
const FRAME_TYPE_BINARY = 2;
const FRAME_TYPE_DEFLATE_JSON = 3;
const MAXIMUM_ASSEMBLIES = 16;
const MAXIMUM_BUFFERED_BYTES = 8 * 1024 * 1024;
const ASSEMBLY_IDLE_MILLISECONDS = 30_000;
const textEncoder = new TextEncoder();
let textDecoder: TextDecoder | null = null;

function decodeUtf8Strict(bytes: Uint8Array): string {
  textDecoder ??= new TextDecoder("utf-8", { fatal: true });
  return textDecoder.decode(bytes);
}
let nextMessageId = Math.floor(Math.random() * 0xffffffff) >>> 0;

function allocateMessageId(): number {
  nextMessageId = (nextMessageId + 1) >>> 0;
  return nextMessageId;
}

interface Assembly {
  type: number;
  bytes: Uint8Array<ArrayBuffer>;
  received: number;
  updatedAt: number;
}

export interface TeamWebRtcEncodeOptions {
  readonly deflate?: boolean;
}

export function encodeTeamWebRtcPayload(
  data: string | ArrayBuffer,
  maximumMessageSize: number,
  messageId = allocateMessageId(),
  options: TeamWebRtcEncodeOptions = {},
): Array<string | ArrayBuffer> {
  const prepared = prepareTeamWebRtcPayload(data, maximumMessageSize, messageId, options);
  if (prepared.kind === "raw-text") return [prepared.text];
  const { bytes, maximumChunkBytes, type } = prepared;
  const frames: Array<ArrayBuffer> = [];
  for (
    let offset = 0;
    offset < bytes.byteLength || (bytes.byteLength === 0 && offset === 0);
    offset += maximumChunkBytes
  ) {
    const chunk = bytes.subarray(offset, Math.min(bytes.byteLength, offset + maximumChunkBytes));
    const frame = new Uint8Array(FRAME_HEADER_BYTES + chunk.byteLength);
    writeTeamWebRtcFrameHeader(
      frame,
      new DataView(frame.buffer),
      0,
      prepared.messageId,
      bytes.byteLength,
      offset,
      type,
    );
    frame.set(chunk, FRAME_HEADER_BYTES);
    frames.push(frame.buffer);
    if (bytes.byteLength === 0) break;
  }
  return frames;
}

export type PreparedTeamWebRtcPayload =
  | { readonly kind: "raw-text"; readonly text: string; readonly maxUtf8Bytes: number; readonly bytes?: Uint8Array }
  | {
      readonly kind: "framed";
      readonly type: number;
      readonly messageId: number;
      readonly bytes: Uint8Array;
      readonly maximumChunkBytes: number;
    };

export function prepareTeamWebRtcPayload(
  data: string | ArrayBuffer,
  maximumMessageSize: number,
  messageId = allocateMessageId(),
  options: TeamWebRtcEncodeOptions = {},
): PreparedTeamWebRtcPayload {
  const maximumFrameBytes = normalizedMaximumMessageSize(maximumMessageSize);
  if (isString(data)) {
    const maxUtf8Bytes = data.length * 3;
    if (maxUtf8Bytes <= maximumFrameBytes && (options.deflate !== true || maxUtf8Bytes < FRAME_DEFLATE_MIN_BYTES)) {
      return { kind: "raw-text", text: data, maxUtf8Bytes };
    }
    const plain = textEncoder.encode(data);
    if (plain.byteLength > TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES) {
      throw new Error("The WebRTC payload is larger than the protocol limit.");
    }
    const compressed = options.deflate === true ? smallerDeflatedText(plain) : null;
    if (!compressed && plain.byteLength <= maximumFrameBytes) {
      return { kind: "raw-text", text: data, maxUtf8Bytes: plain.byteLength, bytes: plain };
    }
    const maximumChunkBytes = maximumFrameBytes - FRAME_HEADER_BYTES;
    if (maximumChunkBytes <= 0) throw new Error("The negotiated WebRTC message size is too small.");
    return {
      kind: "framed",
      type: compressed ? FRAME_TYPE_DEFLATE_JSON : FRAME_TYPE_TEXT,
      messageId,
      bytes: compressed ?? plain,
      maximumChunkBytes,
    };
  }
  const bytes = new Uint8Array(data);
  if (bytes.byteLength > TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES) {
    throw new Error("The WebRTC payload is larger than the protocol limit.");
  }
  const maximumChunkBytes = maximumFrameBytes - FRAME_HEADER_BYTES;
  if (maximumChunkBytes <= 0) throw new Error("The negotiated WebRTC message size is too small.");
  return { kind: "framed", type: FRAME_TYPE_BINARY, messageId, bytes, maximumChunkBytes };
}

export function writeTeamWebRtcFrameHeader(
  target: Uint8Array,
  view: DataView,
  byteOffset: number,
  messageId: number,
  totalBytes: number,
  offset: number,
  type: number,
): void {
  view.setUint32(byteOffset, FRAME_MAGIC);
  view.setUint32(byteOffset + 4, messageId);
  view.setUint32(byteOffset + 8, totalBytes);
  view.setUint32(byteOffset + 12, offset);
  target[byteOffset + 16] = type;
}

export function readWholeBinaryFrame(start: Uint8Array, packetBytes: number): Uint8Array | null {
  const view = new DataView(start.buffer, start.byteOffset, start.byteLength);
  const whole =
    packetBytes <= TEAM_PROTOCOL_V2_MAX_BINARY_FRAME_BYTES &&
    view.getUint32(0) === FRAME_MAGIC &&
    view.getUint32(8) === packetBytes - FRAME_HEADER_BYTES &&
    view.getUint32(12) === 0 &&
    start[16] === FRAME_TYPE_BINARY;
  return whole ? start.subarray(FRAME_HEADER_BYTES) : null;
}

export class TeamWebRtcPayloadDecoder {
  readonly #assemblies = new Map<number, Assembly>();
  #bufferedBytes = 0;

  push(data: string | ArrayBuffer | Uint8Array, now = Date.now()): string | ArrayBuffer | undefined {
    if (isString(data)) return data;
    const frame = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (frame.byteLength < FRAME_HEADER_BYTES) throw new Error("The WebRTC payload frame is invalid.");
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    if (view.getUint32(0) !== FRAME_MAGIC) throw new Error("The WebRTC payload frame is invalid.");
    const messageId = view.getUint32(4);
    const totalBytes = view.getUint32(8);
    const offset = view.getUint32(12);
    const type = frame[16];
    const chunk = frame.subarray(FRAME_HEADER_BYTES);
    if (
      (type !== FRAME_TYPE_TEXT && type !== FRAME_TYPE_BINARY && type !== FRAME_TYPE_DEFLATE_JSON) ||
      totalBytes > TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES ||
      offset > totalBytes ||
      offset + chunk.byteLength > totalBytes ||
      (totalBytes > 0 && chunk.byteLength === 0)
    ) {
      this.#delete(messageId);
      throw new Error("The WebRTC payload frame is invalid.");
    }
    if (offset === 0 && chunk.byteLength === totalBytes) {
      if (this.#assemblies.has(messageId)) this.#delete(messageId);
      if (type === FRAME_TYPE_TEXT) return decodeUtf8Strict(chunk);
      if (type === FRAME_TYPE_DEFLATE_JSON) return decodeUtf8Strict(inflateTeamFrame(chunk));
      return frame.buffer instanceof ArrayBuffer
        ? frame.buffer.slice(frame.byteOffset + FRAME_HEADER_BYTES, frame.byteOffset + FRAME_HEADER_BYTES + totalBytes)
        : Uint8Array.from(chunk).buffer;
    }
    let assembly = this.#assemblies.get(messageId);
    if (offset === 0) {
      if (assembly) this.#delete(messageId);
      if (!this.#hasRoomFor(totalBytes)) this.#dropIdle(now);
      if (!this.#hasRoomFor(totalBytes)) throw new Error("Too many WebRTC payloads are being assembled.");
      assembly = { type, bytes: new Uint8Array(totalBytes), received: 0, updatedAt: now };
      this.#assemblies.set(messageId, assembly);
      this.#bufferedBytes += totalBytes;
    }
    if (
      !assembly ||
      assembly.type !== type ||
      assembly.bytes.byteLength !== totalBytes ||
      offset !== assembly.received
    ) {
      this.#delete(messageId);
      throw new Error("The WebRTC payload fragments are not contiguous.");
    }
    assembly.bytes.set(chunk, offset);
    assembly.received += chunk.byteLength;
    assembly.updatedAt = now;
    if (assembly.received !== totalBytes) return undefined;
    const result = assembly.bytes;
    this.#delete(messageId);
    if (type === FRAME_TYPE_TEXT) return decodeUtf8Strict(result);
    if (type === FRAME_TYPE_DEFLATE_JSON) return decodeUtf8Strict(inflateTeamFrame(result));
    return result.buffer;
  }

  reset(): void {
    this.#assemblies.clear();
    this.#bufferedBytes = 0;
  }

  #hasRoomFor(totalBytes: number): boolean {
    return this.#assemblies.size < MAXIMUM_ASSEMBLIES && this.#bufferedBytes + totalBytes <= MAXIMUM_BUFFERED_BYTES;
  }

  #dropIdle(now: number): void {
    for (const [messageId, assembly] of this.#assemblies) {
      if (now - assembly.updatedAt >= ASSEMBLY_IDLE_MILLISECONDS) this.#delete(messageId);
    }
  }

  #delete(messageId: number): void {
    const assembly = this.#assemblies.get(messageId);
    if (!assembly) return;
    this.#bufferedBytes -= assembly.bytes.byteLength;
    this.#assemblies.delete(messageId);
  }
}

function smallerDeflatedText(plain: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (plain.byteLength < FRAME_DEFLATE_MIN_BYTES) return null;
  const compressed = deflateTeamFrame(plain);
  return compressed.byteLength + FRAME_HEADER_BYTES < plain.byteLength ? compressed : null;
}

function normalizedMaximumMessageSize(maximumMessageSize: number): number {
  if (!Number.isFinite(maximumMessageSize) || maximumMessageSize <= 0) return TEAM_PROTOCOL_V2_MAX_BINARY_FRAME_BYTES;
  return Math.min(Math.floor(maximumMessageSize), TEAM_PROTOCOL_V2_MAX_BINARY_FRAME_BYTES);
}
