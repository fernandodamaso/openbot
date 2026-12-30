import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  SIGNAL_TEAM_RELAY_FRAME_LIMIT,
  SIGNAL_TEAM_RELAY_PATH,
  SIGNAL_TEAM_RELAY_READY,
} from "@openbot/contracts/signal-protocol/messages";
import { sourceText } from "@openbot/i18n/source";
import { bytesToBase64Url } from "./base64";
import { type ClientTimer, clientRuntime } from "./client-runtime";
import {
  FRAME_HEADER_BYTES,
  prepareTeamWebRtcPayload,
  TeamWebRtcPayloadDecoder,
  writeTeamWebRtcFrameHeader,
} from "./webrtc-framing";

export const TEAM_RELAY_DELAY_MS = 2_000;
const CHANNELS = ["rpc", "events", "files", "desktop", "egress"] as const;
type Channel = (typeof CHANNELS)[number];
const ACK = 255;
const PING = 254;
const PONG = 253;
const KEEPALIVE_MS = 20_000;
const WINDOW_BYTES = 768 * 1024;
const PRIORITY_RESERVE_BYTES = 128 * 1024;
const ACK_BYTES = 32 * 1024;
const TAG_BYTES = 16;
const TEXT = 128;
const encoder = new TextEncoder();
let decoder: TextDecoder | null = null;

function decodeUtf8Strict(bytes: Uint8Array): string {
  decoder ??= new TextDecoder("utf-8", { fatal: true });
  return decoder.decode(bytes);
}

interface RelayOptions {
  role: "client" | "host";
  signalUrl: string;
  connectionId: string;
  grant: string;
  accept: () => boolean | "standby";
  connected: (binding: { localFingerprint: string; remoteFingerprint: string }) => void;
  data: (channel: Channel, data: string | ArrayBuffer) => void;
  progress?: (received: number) => void;
  lost: (selected: boolean) => void;
}

class Direction {
  readonly #nonce = new Uint8Array(12);
  readonly #nonceView = new DataView(this.#nonce.buffer);
  #sequence = 0;
  constructor(readonly key: Uint8Array) {}

  next() {
    if (this.#sequence >= 2 ** 32) throw new Error("Relay record limit");
    this.#nonceView.setUint32(8, this.#sequence++);
    return chacha20poly1305(this.key, this.#nonce);
  }
}

function sessionKeys(role: RelayOptions["role"], connectionId: string, secret: Uint8Array, remote: Uint8Array) {
  const local = x25519.getPublicKey(secret);
  const localFingerprint = `team-relay-v1:${bytesToBase64Url(local)}`;
  const remoteFingerprint = `team-relay-v1:${bytesToBase64Url(remote)}`;
  const client = role === "client";
  const context = encoder.encode(
    JSON.stringify([
      "openbot-team-relay-v1",
      connectionId,
      client ? localFingerprint : remoteFingerprint,
      client ? remoteFingerprint : localFingerprint,
    ]),
  );
  const shared = x25519.getSharedSecret(secret, remote);
  const keys = hkdf(sha256, shared, undefined, context, 64);
  shared.fill(0);
  const toHost = new Direction(keys.subarray(0, 32));
  const toClient = new Direction(keys.subarray(32));
  return {
    binding: { localFingerprint, remoteFingerprint },
    tx: client ? toHost : toClient,
    rx: client ? toClient : toHost,
  };
}

export class TeamRelay {
  readonly #options: RelayOptions;
  readonly #socket: WebSocket;
  readonly #decoders = CHANNELS.map(() => new TeamWebRtcPayloadDecoder());
  readonly #scratch = new Uint8Array(SIGNAL_TEAM_RELAY_FRAME_LIMIT - TAG_BYTES);
  readonly #scratchView = new DataView(this.#scratch.buffer);
  readonly #deadline: ClientTimer;
  readonly #queues = new Map<Channel, Promise<void>>();
  #secret: Uint8Array | null = null;
  #session: ReturnType<typeof sessionKeys> | null = null;
  #heartbeat: ClientTimer | null = null;
  #lastReceived = 0;
  #selected = false;
  #closed = false;
  #received = 0;
  #records = 0;
  #unacknowledged = 0;
  #outstanding = 0;
  #drain: { promise: Promise<void>; resolve: () => void; timer: ClientTimer } | null = null;

  constructor(options: RelayOptions) {
    this.#options = options;
    const url = new URL(SIGNAL_TEAM_RELAY_PATH, options.signalUrl);
    const socket = new WebSocket(url.href);
    this.#socket = socket;
    this.#deadline = clientRuntime.setTimeout(() => this.#fail(), 20_000);
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      if (this.#closed) return;
      try {
        socket.send(options.grant);
      } catch {
        this.#fail();
      }
    };
    socket.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (this.#closed) return;
      try {
        this.#receive(data);
      } catch {
        this.#fail();
      }
    };
    socket.onerror = socket.onclose = () => this.#fail();
  }

  get open(): boolean {
    return this.#selected && !this.#closed;
  }

  promote(): void {
    if (this.#closed || !this.#session) return;
    if (!this.#selected) this.#select();
  }

  ping(): number {
    this.#write(Uint8Array.of(PING));
    return this.#records;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clientRuntime.clearTimeout(this.#deadline);
    this.#wake();
    if (this.#heartbeat !== null) clientRuntime.clearInterval(this.#heartbeat);
    this.#socket.close();
    this.#secret?.fill(0);
    this.#scratch.fill(0);
    this.#session?.tx.key.fill(0);
    this.#session?.rx.key.fill(0);
    this.#session = null;
    for (const decoder of this.#decoders) decoder.reset();
  }

  #fail(): void {
    if (this.#closed) return;
    this.close();
    this.#options.lost(this.#selected);
  }

  #select() {
    if (!this.#session || this.#selected || this.#closed) return;
    const decision = this.#options.accept();
    if (decision === "standby") return;
    if (!decision) return this.close();
    clientRuntime.clearTimeout(this.#deadline);
    this.#selected = true;
    this.#lastReceived = performance.now();
    this.#heartbeat = clientRuntime.setInterval(() => {
      if (!this.open) return;
      const silence = performance.now() - this.#lastReceived;
      if (silence >= KEEPALIVE_MS * 2) {
        this.#fail();
      } else if (silence >= KEEPALIVE_MS) {
        try {
          this.#write(Uint8Array.of(PING));
        } catch {
          this.#fail();
        }
      }
    }, KEEPALIVE_MS);
    this.#options.connected(this.#session.binding);
  }

  #receive(data: unknown) {
    if (!this.#session && !this.#secret && data === SIGNAL_TEAM_RELAY_READY) {
      this.#secret = crypto.getRandomValues(new Uint8Array(32));
      this.#socket.send(Uint8Array.from(x25519.getPublicKey(this.#secret)).buffer);
      return;
    }
    if (!(data instanceof ArrayBuffer) || data.byteLength > SIGNAL_TEAM_RELAY_FRAME_LIMIT) return this.#fail();
    if (!this.#session) {
      if (data.byteLength !== 32 || !this.#secret) return this.#fail();
      this.#session = sessionKeys(this.#options.role, this.#options.connectionId, this.#secret, new Uint8Array(data));
      this.#secret.fill(0);
      this.#secret = null;
      if (this.#options.role === "client") this.#select();
      return;
    }
    const record = this.#session.rx.next().decrypt(new Uint8Array(data));
    const header = record[0];
    if (header === undefined) return this.#fail();
    this.#records += 1;
    this.#lastReceived = performance.now();
    if (header === PING || header === PONG) {
      if (!this.open || record.length !== 1) return this.#fail();
      if (header === PING) this.#write(Uint8Array.of(PONG));
      return;
    }
    if (header === ACK) {
      if (record.length !== 5) return this.#fail();
      const bytes = new DataView(record.buffer, record.byteOffset).getUint32(1);
      if (bytes < 16 * 1024 || bytes > this.#outstanding) return this.#fail();
      this.#outstanding -= bytes;
      this.#wake();
      return;
    }
    const index = header & 127;
    const channel = CHANNELS[index];
    const assembly = this.#decoders[index];
    if (!channel || !assembly) return this.#fail();
    if (!this.#selected) {
      if (channel !== "rpc") return this.#fail();
      this.#select();
      if (!this.open) return;
    }
    const payload = record.subarray(1);
    const decoded = assembly.push(header & TEXT ? decodeUtf8Strict(payload) : payload);
    this.#received += payload.length;
    this.#unacknowledged += record.length;
    if (this.#unacknowledged >= ACK_BYTES) {
      const ack = new Uint8Array(5);
      ack[0] = ACK;
      new DataView(ack.buffer).setUint32(1, this.#unacknowledged);
      this.#write(ack);
      this.#unacknowledged = 0;
    }
    this.#options.progress?.(this.#received);
    if (decoded !== undefined) this.#options.data(channel, decoded);
  }

  #writableSession() {
    const session = this.#session;
    if (!session || !this.open || this.#socket.readyState !== WebSocket.OPEN)
      throw new Error(sourceText("error.remote.channelNotOpen"));
    return session;
  }

  #write(record: Uint8Array): void {
    const sealed = this.#writableSession().tx.next().encrypt(record);
    this.#socket.send(
      sealed.byteOffset === 0 && sealed.byteLength === sealed.buffer.byteLength
        ? sealed.buffer
        : sealed.buffer.slice(sealed.byteOffset, sealed.byteOffset + sealed.byteLength),
    );
  }

  #wake(): void {
    if (!this.#drain) return;
    clientRuntime.clearTimeout(this.#drain.timer);
    this.#drain.resolve();
    this.#drain = null;
  }

  #waitForAck(): Promise<void> {
    if (!this.#drain) {
      let release = () => {};
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      this.#drain = { promise, resolve: release, timer: clientRuntime.setTimeout(() => this.#fail(), 60_000) };
    }
    return this.#drain.promise;
  }

  send(channel: Channel, data: string | ArrayBuffer, deflate = false): Promise<void> {
    const previous = this.#queues.get(channel) ?? Promise.resolve();
    const sent = previous.then(async () => {
      const channelIndex = CHANNELS.indexOf(channel);
      const prepared = prepareTeamWebRtcPayload(data, SIGNAL_TEAM_RELAY_FRAME_LIMIT - TAG_BYTES - 1, undefined, {
        deflate,
      });
      const windowLimit = channel === "files" ? WINDOW_BYTES - PRIORITY_RESERVE_BYTES : WINDOW_BYTES;
      if (prepared.kind === "raw-text") {
        if (!prepared.bytes && this.#outstanding + 1 + prepared.maxUtf8Bytes <= windowLimit) {
          this.#writableSession();
          this.#scratch[0] = channelIndex | TEXT;
          const { written } = encoder.encodeInto(prepared.text, this.#scratch.subarray(1));
          const recordLength = 1 + written;
          this.#write(this.#scratch.subarray(0, recordLength));
          this.#outstanding += recordLength;
          return;
        }
        const bytes = prepared.bytes ?? encoder.encode(prepared.text);
        const recordLength = 1 + bytes.byteLength;
        while (this.open && this.#outstanding + recordLength > windowLimit) await this.#waitForAck();
        this.#writableSession();
        this.#scratch[0] = channelIndex | TEXT;
        this.#scratch.set(bytes, 1);
        this.#write(this.#scratch.subarray(0, recordLength));
        this.#outstanding += recordLength;
        return;
      }
      const { bytes, maximumChunkBytes, messageId, type } = prepared;
      for (
        let offset = 0;
        offset < bytes.byteLength || (bytes.byteLength === 0 && offset === 0);
        offset += maximumChunkBytes
      ) {
        const chunkEnd = Math.min(bytes.byteLength, offset + maximumChunkBytes);
        const chunkLength = chunkEnd - offset;
        const recordLength = 1 + FRAME_HEADER_BYTES + chunkLength;
        while (this.open && this.#outstanding + recordLength > windowLimit) await this.#waitForAck();
        this.#writableSession();
        this.#scratch[0] = channelIndex;
        writeTeamWebRtcFrameHeader(this.#scratch, this.#scratchView, 1, messageId, bytes.byteLength, offset, type);
        this.#scratch.set(bytes.subarray(offset, chunkEnd), 1 + FRAME_HEADER_BYTES);
        this.#write(this.#scratch.subarray(0, recordLength));
        this.#outstanding += recordLength;
        if (bytes.byteLength === 0) break;
      }
    });
    this.#queues.set(channel, sent);
    return sent
      .catch(() => {
        this.#fail();
        throw new Error(sourceText("error.remote.requestNotSent"));
      })
      .finally(() => {
        if (this.#queues.get(channel) === sent) this.#queues.delete(channel);
      });
  }
}
