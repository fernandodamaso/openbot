import { isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import {
  decodeTeamProtocolV2FileChunk,
  decodeTeamProtocolV2FileControlFrame,
} from "@openbot/contracts/team-protocol/v2";
import { sourceText } from "@openbot/i18n/source";
import { type ClientTimer, clientRuntime } from "./client-runtime";
import { encodeTeamWebRtcPayload, TeamWebRtcPayloadDecoder } from "./webrtc-framing";

export const TEAM_BULK_SIGNAL_CHANNEL = "openbot.team-bulk.v1";
export const TEAM_BULK_LANE_CHANNEL = "openbot.team-bulk-lane.v1";
export const TEAM_BULK_MAX_LANES = 8;
export const FILES_CHANNEL_QUEUE_BYTES = 4 * 1024 * 1024;
export const FILES_CHANNEL_LOW_BYTES = 1024 * 1024;

const PACED_BINARY_FRAME_BYTES = 16 * 1024;
const LAN_RTT_THRESHOLD_MS = 15;
const HIGH_RTT_THRESHOLD_MS = 80;
const RTT_SAMPLE_INTERVAL_MS = 400;
const WAN_QUEUE_BYTES = 32 * 1024;
const WAN_LOW_BYTES = 16 * 1024;
const WAN_PENDING_CAP_BYTES = 128 * 1024;
const WAN_BURST_CAP_BYTES = 16 * 1024;
const INITIAL_WAN_BYTES_PER_MS = 4_096;
const MIN_WAN_BYTES_PER_MS = 1_536;
const MAX_WAN_BYTES_PER_MS = 8_192;
const CHANNEL_STALL_MS = 60_000;
const LANE_IDLE_MS = 90_000;
const LANE_HEALTH_INTERVAL_MS = 2_000;
const HOST_REQUEST_RETRY_MS = 5_000;
const MAX_PENDING_ICE = 128;
const MAX_SIGNAL_BYTES = 64 * 1024;

type BulkSignalMessage =
  | { type: "bulk-ready"; maxLanes: number; mixedLanes: boolean }
  | { type: "bulk-request"; count: number }
  | { type: "bulk-offer"; laneId: number; generation: number; sdp: string }
  | { type: "bulk-answer"; laneId: number; generation: number; sdp: string }
  | {
      type: "bulk-ice";
      laneId: number;
      generation: number;
      candidate: string;
      sdpMid: string | null;
      sdpMLineIndex: number | null;
    }
  | { type: "bulk-close"; laneId: number; generation: number };

function sdpHasFingerprint(sdp: string): boolean {
  return /^a=fingerprint:sha-256\s+\S+$/imu.test(sdp);
}

function isValidLaneId(value: unknown): value is number {
  return isNumber(value) && Number.isInteger(value) && value >= 0 && value < TEAM_BULK_MAX_LANES;
}

function isValidGeneration(value: unknown): value is number {
  return isNumber(value) && Number.isInteger(value) && value >= 0 && value <= 1_000_000;
}

function parseBulkSignal(raw: unknown): BulkSignalMessage | null {
  if (!isString(raw) || raw.length > MAX_SIGNAL_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isDynamicRecord(parsed) || !isString(parsed.type)) return null;
  if (parsed.type === "bulk-ready") {
    const maxLanes =
      isNumber(parsed.maxLanes) && Number.isInteger(parsed.maxLanes)
        ? Math.min(TEAM_BULK_MAX_LANES, Math.max(1, parsed.maxLanes))
        : TEAM_BULK_MAX_LANES;
    return { type: "bulk-ready", maxLanes, mixedLanes: parsed.mixedLanes === true };
  }
  if (parsed.type === "bulk-request") {
    const count =
      isNumber(parsed.count) && Number.isInteger(parsed.count)
        ? Math.min(TEAM_BULK_MAX_LANES, Math.max(1, parsed.count))
        : TEAM_BULK_MAX_LANES;
    return { type: "bulk-request", count };
  }
  if (parsed.type === "bulk-offer" || parsed.type === "bulk-answer") {
    if (!isValidLaneId(parsed.laneId) || !isValidGeneration(parsed.generation) || !isString(parsed.sdp)) return null;
    if (!sdpHasFingerprint(parsed.sdp)) return null;
    return { type: parsed.type, laneId: parsed.laneId, generation: parsed.generation, sdp: parsed.sdp };
  }
  if (parsed.type === "bulk-ice") {
    if (!isValidLaneId(parsed.laneId) || !isValidGeneration(parsed.generation) || !isString(parsed.candidate))
      return null;
    const sdpMid = parsed.sdpMid === null || isString(parsed.sdpMid) ? parsed.sdpMid : null;
    const sdpMLineIndex =
      parsed.sdpMLineIndex === null || (isNumber(parsed.sdpMLineIndex) && Number.isInteger(parsed.sdpMLineIndex))
        ? parsed.sdpMLineIndex
        : null;
    return {
      type: "bulk-ice",
      laneId: parsed.laneId,
      generation: parsed.generation,
      candidate: parsed.candidate,
      sdpMid,
      sdpMLineIndex,
    };
  }
  if (parsed.type === "bulk-close") {
    if (!isValidLaneId(parsed.laneId) || !isValidGeneration(parsed.generation)) return null;
    return { type: "bulk-close", laneId: parsed.laneId, generation: parsed.generation };
  }
  return null;
}

let yieldPort1: MessagePort | null = null;
let yieldPort2: MessagePort | null = null;
const yieldQueue: Array<() => void> = [];

function unrefIfPresent(port: MessagePort): void {
  if ("unref" in port && typeof port.unref === "function") port.unref();
}

function yieldMicroTurn(): Promise<void> {
  if (typeof MessageChannel === "undefined") return sleepTimer(1);
  if (!yieldPort1 || !yieldPort2) {
    const channel = new MessageChannel();
    yieldPort1 = channel.port1;
    yieldPort2 = channel.port2;
    yieldPort1.onmessage = () => {
      const next = yieldQueue.shift();
      next?.();
    };
    unrefIfPresent(yieldPort1);
    unrefIfPresent(yieldPort2);
  }
  const port = yieldPort2;
  return new Promise((resolve) => {
    yieldQueue.push(resolve);
    port.postMessage(0);
  });
}

function sleepTimer(ms: number): Promise<void> {
  return new Promise((resolve) => {
    clientRuntime.setTimeout(resolve, Math.max(1, Math.ceil(ms)));
  });
}

function sleepMs(ms: number, useMicroYield: boolean): Promise<void> {
  if (useMicroYield && ms < 3 && typeof MessageChannel !== "undefined") return yieldMicroTurn();
  return sleepTimer(ms);
}

interface CancellableWait {
  promise: Promise<void>;
  cancel: () => void;
}

interface PendingBinaryItem {
  data: ArrayBuffer;
  transferId: string | null;
  settled: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
}

export function readFileChunkRange(data: ArrayBuffer): { transferId: string; endOffset: number } | null {
  try {
    const chunk = decodeTeamProtocolV2FileChunk(data);
    return { transferId: chunk.transferId, endOffset: chunk.offset + chunk.bytes.byteLength };
  } catch {
    return null;
  }
}

export function readFileControlFrame(data: string): {
  type: "file-open" | "file-ack" | "file-complete" | "file-cancel";
  transferId: string;
  receivedThrough?: number;
} | null {
  try {
    const frame = decodeTeamProtocolV2FileControlFrame(data, true);
    if (frame.type === "file-ack") {
      return { type: "file-ack", transferId: frame.transferId, receivedThrough: frame.receivedThrough };
    }
    return { type: frame.type, transferId: frame.transferId };
  } catch {
    return null;
  }
}

export class PacedChannelSender {
  readonly #connection: RTCPeerConnection;
  readonly #channel: RTCDataChannel;
  readonly #isPaused: (() => boolean) | undefined;
  readonly #pending: PendingBinaryItem[] = [];
  readonly #drainWaiters = new Set<() => void>();
  #activeItem: PendingBinaryItem | null = null;
  #pendingBytes = 0;
  #pumping = false;
  #lastError: Error | null = null;
  #queuedTotal = 0;
  #tokens = WAN_BURST_CAP_BYTES;
  #lastTokenAt = performance.now();
  #bytesPerMs = INITIAL_WAN_BYTES_PER_MS;
  #rttMs: number | null = null;
  #lastRttSampleAt = 0;
  #samplingRtt = false;
  #lastRateAdjustAt = performance.now();
  #lastDrainedAtAdjust = 0;

  constructor(connection: RTCPeerConnection, channel: RTCDataChannel, isPaused?: () => boolean) {
    this.#connection = connection;
    this.#channel = channel;
    this.#isPaused = isPaused;
    channel.bufferedAmountLowThreshold = FILES_CHANNEL_LOW_BYTES;
    channel.addEventListener("open", () => {
      this.#lastRttSampleAt = 0;
      this.#sampleRttIfDue();
    });
    if (channel.readyState === "open") this.#sampleRttIfDue();
  }

  get bufferedAmount(): number {
    return this.#channel.bufferedAmount;
  }

  get inFlightBytes(): number {
    return this.#channel.bufferedAmount + this.#pendingBytes;
  }

  get #isWan(): boolean {
    return this.#rttMs !== null && this.#rttMs >= LAN_RTT_THRESHOLD_MS;
  }

  get #effectiveQueueCap(): number {
    return this.#isWan ? WAN_PENDING_CAP_BYTES : FILES_CHANNEL_QUEUE_BYTES;
  }

  get hasRoom(): boolean {
    return this.isOpen && this.inFlightBytes < this.#effectiveQueueCap;
  }

  get drainedBytes(): number {
    return Math.max(0, this.#queuedTotal - this.#channel.bufferedAmount);
  }

  get rttMs(): number | null {
    return this.#rttMs;
  }

  get isOpen(): boolean {
    return this.#channel.readyState === "open";
  }

  createRoomWait(): CancellableWait {
    if (!this.isOpen || this.hasRoom) return { promise: Promise.resolve(), cancel: () => undefined };
    const channel = this.#channel;
    let settled = false;
    let stop: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => {
      const cleanup = () => {
        if (settled) return;
        settled = true;
        this.#drainWaiters.delete(wake);
        channel.removeEventListener("bufferedamountlow", onLow);
        channel.removeEventListener("close", wake);
        clientRuntime.clearInterval(poll);
      };
      const wake = () => {
        if (settled) return;
        cleanup();
        resolve();
      };
      const onLow = () => {
        if (!this.isOpen || this.hasRoom) wake();
      };
      const poll = clientRuntime.setInterval(() => {
        if (!this.isOpen || this.hasRoom) wake();
      }, 25);
      stop = cleanup;
      this.#drainWaiters.add(wake);
      channel.addEventListener("bufferedamountlow", onLow);
      channel.addEventListener("close", wake);
      if (!this.isOpen || this.hasRoom) wake();
    });
    return { promise, cancel: stop };
  }

  waitForRoom(): Promise<void> {
    return this.createRoomWait().promise;
  }

  async flushTransfer(transferId: string): Promise<void> {
    for (;;) {
      const waits: Promise<void>[] = [];
      if (this.#activeItem?.transferId === transferId) waits.push(this.#activeItem.settled);
      for (const item of this.#pending) {
        if (item.transferId === transferId) waits.push(item.settled);
      }
      if (waits.length === 0) break;
      await Promise.all(waits);
    }
    if (this.#lastError) {
      const error = this.#lastError;
      this.#lastError = null;
      throw error;
    }
  }

  enqueueBinary(data: ArrayBuffer, onFailure?: (unsent: ArrayBuffer[]) => void): Promise<void> {
    if (this.#lastError) {
      const error = this.#lastError;
      this.#lastError = null;
      return Promise.reject(error);
    }
    if (!this.isOpen) return Promise.reject(new Error(sourceText("error.remote.channelNotOpen")));
    this.#pendingBytes += data.byteLength;
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const settled = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const transferId = readFileChunkRange(data)?.transferId ?? null;
    this.#pending.push({ data, transferId, settled, resolve, reject });
    if (!this.#pumping) void this.#pump(onFailure);
    if (this.inFlightBytes <= this.#effectiveQueueCap) {
      settled.catch(() => undefined);
      return Promise.resolve();
    }
    return this.waitForRoom().then(() => {
      if (!this.isOpen) return settled;
      if (this.#lastError) {
        const error = this.#lastError;
        this.#lastError = null;
        throw error;
      }
    });
  }

  #notifyDrainWaiters(): void {
    if (this.isOpen && !this.hasRoom) return;
    for (const wake of [...this.#drainWaiters]) wake();
  }

  async #pump(onFailure?: (unsent: ArrayBuffer[]) => void): Promise<void> {
    if (this.#pumping) return;
    this.#pumping = true;
    try {
      while (this.#pending.length > 0) {
        const current = this.#pending[0];
        if (!current) break;
        this.#activeItem = current;
        try {
          await this.#sendNow(current.data);
          this.#pending.shift();
          this.#activeItem = null;
          this.#pendingBytes = Math.max(0, this.#pendingBytes - current.data.byteLength);
          current.resolve();
          this.#notifyDrainWaiters();
        } catch (error) {
          const failure = error instanceof Error ? error : new Error(sourceText("error.remote.requestNotSent"));
          const remaining = this.#pending.splice(0);
          this.#activeItem = null;
          this.#pendingBytes = 0;
          const unsent = remaining.map((item) => item.data);
          if (onFailure) {
            onFailure(unsent);
            for (const item of remaining) item.resolve();
          } else {
            this.#lastError = failure;
            for (const item of remaining) item.reject(failure);
          }
          this.#notifyDrainWaiters();
          return;
        }
      }
    } finally {
      this.#activeItem = null;
      this.#pumping = false;
      this.#notifyDrainWaiters();
    }
  }

  async #sendNow(data: ArrayBuffer): Promise<void> {
    if (this.#channel.readyState !== "open") throw new Error(sourceText("error.remote.channelNotOpen"));
    this.#sampleRttIfDue();
    if (this.#rttMs === null) await this.#probeInitialRtt();
    const isWan = this.#isWan;
    const sctpLimit = this.#connection.sctp?.maxMessageSize ?? Number.POSITIVE_INFINITY;
    const maxFrame = isWan ? Math.min(sctpLimit, PACED_BINARY_FRAME_BYTES) : sctpLimit;
    const queueLimit = isWan ? WAN_QUEUE_BYTES : FILES_CHANNEL_QUEUE_BYTES;
    const lowLimit = isWan ? WAN_LOW_BYTES : FILES_CHANNEL_LOW_BYTES;
    if (this.#channel.bufferedAmountLowThreshold !== lowLimit) this.#channel.bufferedAmountLowThreshold = lowLimit;
    const frames = encodeTeamWebRtcPayload(data, maxFrame);
    for (const frame of frames) {
      if (this.#channel.readyState !== "open") throw new Error(sourceText("error.remote.channelNotOpen"));
      await this.#waitForWritable(queueLimit);
      const size = typeof frame === "string" ? frame.length : frame.byteLength;
      if (isWan) await this.#pace(size);
      if (this.#channel.readyState !== "open") throw new Error(sourceText("error.remote.channelNotOpen"));
      const before = this.#channel.bufferedAmount;
      if (typeof frame === "string") this.#channel.send(frame);
      else this.#channel.send(frame);
      const added = Math.max(0, this.#channel.bufferedAmount - before);
      this.#queuedTotal += added > 0 ? added : size;
      if (this.#channel.bufferedAmount > queueLimit) await this.#waitForLow();
    }
    if (isWan) this.#adjustRate();
  }

  async #probeInitialRtt(): Promise<void> {
    if (typeof this.#connection.getStats !== "function") return;
    try {
      const stats = await this.#connection.getStats();
      this.#applyRttStats(stats);
    } catch {}
  }

  #applyRttStats(stats: RTCStatsReport): void {
    let best: number | null = null;
    stats.forEach((report: unknown) => {
      if (!isDynamicRecord(report) || report.type !== "candidate-pair") return;
      const rtt = report.currentRoundTripTime;
      if (!isNumber(rtt) || !Number.isFinite(rtt)) return;
      if (report.nominated === true || report.state === "succeeded") {
        const ms = rtt * 1000;
        if (best === null || ms < best) best = ms;
      }
    });
    if (best !== null) this.#rttMs = best;
  }

  #sampleRttIfDue(): void {
    const now = performance.now();
    if (this.#samplingRtt || now - this.#lastRttSampleAt < RTT_SAMPLE_INTERVAL_MS) return;
    if (typeof this.#connection.getStats !== "function") return;
    this.#samplingRtt = true;
    this.#lastRttSampleAt = now;
    void this.#connection
      .getStats()
      .then((stats) => this.#applyRttStats(stats))
      .catch(() => undefined)
      .finally(() => {
        this.#samplingRtt = false;
      });
  }

  async #pace(frameBytes: number): Promise<void> {
    let stalledMicroYields = 0;
    for (;;) {
      if (this.#channel.readyState !== "open") throw new Error(sourceText("error.remote.channelNotOpen"));
      const now = performance.now();
      const elapsed = Math.max(0, now - this.#lastTokenAt);
      this.#lastTokenAt = now;
      this.#tokens = Math.min(WAN_BURST_CAP_BYTES, this.#tokens + elapsed * this.#bytesPerMs);
      if (this.#tokens >= frameBytes) {
        this.#tokens -= frameBytes;
        return;
      }
      if (elapsed === 0) stalledMicroYields += 1;
      else stalledMicroYields = 0;
      const needed = frameBytes - this.#tokens;
      const waitMs = needed / this.#bytesPerMs;
      await sleepMs(waitMs, stalledMicroYields < 2);
    }
  }

  #adjustRate(): void {
    const now = performance.now();
    const dt = now - this.#lastRateAdjustAt;
    if (dt < 250) return;
    const drained = this.drainedBytes;
    const deltaDrained = Math.max(0, drained - this.#lastDrainedAtAdjust);
    this.#lastRateAdjustAt = now;
    this.#lastDrainedAtAdjust = drained;
    const observedRate = deltaDrained / dt;
    const buffered = this.#channel.bufferedAmount;
    if (buffered <= WAN_LOW_BYTES) {
      this.#bytesPerMs = Math.min(MAX_WAN_BYTES_PER_MS, Math.max(this.#bytesPerMs * 1.15, observedRate * 1.25));
    } else if (observedRate > 0 && observedRate < this.#bytesPerMs * 0.5) {
      this.#bytesPerMs = Math.max(MIN_WAN_BYTES_PER_MS, observedRate * 1.25);
    }
  }

  async #waitForWritable(queueLimit = FILES_CHANNEL_QUEUE_BYTES): Promise<void> {
    while (this.#channel.bufferedAmount > queueLimit) {
      if (this.#channel.readyState !== "open") throw new Error(sourceText("error.remote.channelNotOpen"));
      await this.#waitForLow();
    }
  }

  #waitForLow(): Promise<void> {
    const channel = this.#channel;
    return new Promise((resolve, reject) => {
      let lowestBuffered = channel.bufferedAmount;
      let timer: ClientTimer | undefined;
      const stop = () => {
        clientRuntime.clearTimeout(timer);
        channel.removeEventListener("bufferedamountlow", onLow);
        channel.removeEventListener("close", onClosed);
      };
      const checkDrain = () => {
        if (channel.readyState !== "open") {
          stop();
          reject(new Error(sourceText("error.remote.channelNotOpen")));
          return;
        }
        if (!this.#isPaused?.() && channel.bufferedAmount >= lowestBuffered) {
          stop();
          reject(new Error(sourceText("error.remote.channelBackpressure")));
          return;
        }
        lowestBuffered = channel.bufferedAmount;
        timer = clientRuntime.setTimeout(checkDrain, CHANNEL_STALL_MS);
      };
      const onLow = () => {
        stop();
        resolve();
      };
      const onClosed = () => {
        stop();
        reject(new Error(sourceText("error.remote.channelNotOpen")));
      };
      timer = clientRuntime.setTimeout(checkDrain, CHANNEL_STALL_MS);
      channel.addEventListener("bufferedamountlow", onLow);
      channel.addEventListener("close", onClosed);
      if (channel.bufferedAmount <= channel.bufferedAmountLowThreshold) onLow();
    });
  }
}

interface UnackedChunk {
  transferId: string;
  endOffset: number;
  data: ArrayBuffer;
}

interface BulkLane {
  laneId: number;
  generation: number;
  connection: RTCPeerConnection;
  channel: RTCDataChannel | null;
  sender: PacedChannelSender | null;
  decoder: TeamWebRtcPayloadDecoder;
  pendingIce: RTCIceCandidateInit[];
  unacked: UnackedChunk[];
  remoteSet: boolean;
  lastHealthDrained: number;
  slowStrikes: number;
  draining: boolean;
  closed: boolean;
}

export interface BulkWebRtcPoolOptions {
  role: "client" | "host";
  getIceServers: () => RTCIceServer[];
  getIceTransportPolicy: () => RTCIceTransportPolicy;
  onBinaryData: (data: ArrayBuffer) => void;
  onFallbackSend?: (data: ArrayBuffer) => Promise<void>;
  onLaneCountChange?: (openCount: number) => void;
  maxLanes?: number;
}

export class BulkWebRtcPool {
  readonly #options: BulkWebRtcPoolOptions;
  readonly #maxLanes: number;
  readonly #lanes = new Map<number, BulkLane>();
  readonly #generations = new Map<number, number>();
  #signalChannel: RTCDataChannel | null = null;
  #supported = false;
  #remoteMaxLanes = TEAM_BULK_MAX_LANES;
  #lastRequestedAt = 0;
  #requeueChain: Promise<void> = Promise.resolve();
  #closed = false;
  #lastActivityAt = 0;
  #idleTimer: ClientTimer | null = null;
  #healthTimer: ClientTimer | null = null;
  #nextRoundRobin = 0;

  constructor(options: BulkWebRtcPoolOptions) {
    this.#options = options;
    this.#maxLanes = Math.min(TEAM_BULK_MAX_LANES, Math.max(1, options.maxLanes ?? TEAM_BULK_MAX_LANES));
  }

  get openLaneCount(): number {
    let count = 0;
    for (const lane of this.#lanes.values()) {
      if (!lane.closed && lane.sender?.isOpen) count += 1;
    }
    return count;
  }

  attachSignalChannel(channel: RTCDataChannel): void {
    if (this.#closed) {
      channel.close();
      return;
    }
    const previous = this.#signalChannel;
    this.#signalChannel = channel;
    if (previous && previous !== channel) previous.close();
    channel.binaryType = "arraybuffer";
    const announceIfHost = () => {
      if (this.#closed || this.#signalChannel !== channel || channel.readyState !== "open") return;
      if (this.#options.role === "host") {
        this.#supported = true;
        this.#sendSignal({ type: "bulk-ready", maxLanes: this.#maxLanes, mixedLanes: true });
      }
    };
    channel.onopen = announceIfHost;
    if (channel.readyState === "open") announceIfHost();
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (this.#closed || this.#signalChannel !== channel) return;
      const message = parseBulkSignal(event.data);
      if (!message) return;
      void this.#handleSignal(message).catch(() => undefined);
    };
    channel.onclose = () => {
      if (this.#signalChannel === channel) this.#signalChannel = null;
    };
  }

  ensureActive(rttMs?: number | null): void {
    if (this.#closed || !this.#supported) return;
    if (rttMs !== undefined && rttMs !== null && rttMs < LAN_RTT_THRESHOLD_MS) return;
    this.#touchActivity();
    const desired = rttMs !== undefined && rttMs !== null && rttMs < HIGH_RTT_THRESHOLD_MS ? 4 : TEAM_BULK_MAX_LANES;
    const target = Math.min(this.#maxLanes, this.#remoteMaxLanes, desired);
    if (this.#options.role === "client") {
      for (let laneId = 0; laneId < target; laneId += 1) {
        if (!this.#lanes.has(laneId)) void this.#openClientLane(laneId).catch(() => undefined);
      }
      return;
    }
    const now = performance.now();
    if (this.#lanes.size === 0 && now - this.#lastRequestedAt >= HOST_REQUEST_RETRY_MS) {
      this.#lastRequestedAt = now;
      this.#sendSignal({ type: "bulk-request", count: target });
    }
  }

  acknowledgeTransfer(transferId: string, receivedThrough: number): void {
    for (const lane of this.#lanes.values()) {
      if (lane.unacked.length === 0) continue;
      let write = 0;
      for (let read = 0; read < lane.unacked.length; read += 1) {
        const entry = lane.unacked[read];
        if (!entry) continue;
        if (entry.transferId === transferId && entry.endOffset <= receivedThrough) continue;
        lane.unacked[write] = entry;
        write += 1;
      }
      lane.unacked.length = write;
    }
  }

  dropTransfer(transferId: string): void {
    for (const lane of this.#lanes.values()) {
      if (lane.unacked.length === 0) continue;
      let write = 0;
      for (let read = 0; read < lane.unacked.length; read += 1) {
        const entry = lane.unacked[read];
        if (!entry || entry.transferId === transferId) continue;
        lane.unacked[write] = entry;
        write += 1;
      }
      lane.unacked.length = write;
    }
  }

  async flushTransfer(transferId: string): Promise<void> {
    for (;;) {
      const chainBefore = this.#requeueChain;
      await chainBefore;
      const flushes: Array<Promise<void>> = [];
      for (const lane of this.#lanes.values()) {
        if (!lane.closed && lane.sender) flushes.push(lane.sender.flushTransfer(transferId).catch(() => undefined));
      }
      if (flushes.length > 0) await Promise.all(flushes);
      if (this.#requeueChain === chainBefore) break;
    }
  }

  async trySendBinary(data: ArrayBuffer, rttMs?: number | null): Promise<boolean> {
    if (this.#closed || !this.#supported) return false;
    if (rttMs !== undefined && rttMs !== null && rttMs < LAN_RTT_THRESHOLD_MS) return false;
    this.ensureActive(rttMs);
    const range = readFileChunkRange(data);
    for (;;) {
      const open = this.#openLanes();
      if (open.length === 0) return false;
      const withRoom = open.filter((entry) => entry.sender.hasRoom);
      const picked = this.#pickLeastLoaded(withRoom.length > 0 ? withRoom : open);
      if (!picked) return false;
      if (!picked.sender.hasRoom) {
        const waits = open.map((entry) => entry.sender.createRoomWait());
        try {
          await Promise.race(waits.map((wait) => wait.promise));
        } finally {
          for (const wait of waits) wait.cancel();
        }
        if (this.#closed) return false;
        continue;
      }
      const { lane, sender } = picked;
      const record: UnackedChunk | null = range
        ? { transferId: range.transferId, endOffset: range.endOffset, data }
        : null;
      if (record) lane.unacked.push(record);
      try {
        await sender.enqueueBinary(data, (unsent) => {
          this.#closeLane(lane.laneId, lane.generation, true, unsent);
        });
        this.#touchActivity();
        return true;
      } catch {
        if (record) {
          const idx = lane.unacked.indexOf(record);
          if (idx >= 0) lane.unacked.splice(idx, 1);
        }
        this.#closeLane(lane.laneId, lane.generation, true);
        return false;
      }
    }
  }

  #requeueUnsent(unsent: ArrayBuffer[]): void {
    if (this.#closed || unsent.length === 0) return;
    this.#requeueChain = this.#requeueChain
      .then(async () => {
        for (const chunk of unsent) {
          if (this.#closed) return;
          const sent = await this.trySendBinary(chunk);
          if (!sent && this.#options.onFallbackSend) {
            await this.#options.onFallbackSend(chunk).catch(() => undefined);
          }
        }
      })
      .catch(() => undefined);
  }

  #openLanes(): Array<{ lane: BulkLane; sender: PacedChannelSender }> {
    const open: Array<{ lane: BulkLane; sender: PacedChannelSender }> = [];
    for (const lane of this.#lanes.values()) {
      if (!lane.closed && !lane.draining && lane.sender?.isOpen) open.push({ lane, sender: lane.sender });
    }
    return open;
  }

  #pickLeastLoaded(
    open: Array<{ lane: BulkLane; sender: PacedChannelSender }>,
  ): { lane: BulkLane; sender: PacedChannelSender } | null {
    const first = open[this.#nextRoundRobin % open.length];
    if (!first) return null;
    let best = first;
    let bestLoad = best.sender.inFlightBytes;
    for (let index = 0; index < open.length; index += 1) {
      const candidate = open[(this.#nextRoundRobin + index) % open.length];
      if (!candidate) continue;
      const load = candidate.sender.inFlightBytes;
      if (load < bestLoad) {
        best = candidate;
        bestLoad = load;
      }
    }
    this.#nextRoundRobin = (this.#nextRoundRobin + 1) % open.length;
    return best;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#clearTimers();
    const signal = this.#signalChannel;
    this.#signalChannel = null;
    try {
      signal?.close();
    } catch {}
    for (const lane of [...this.#lanes.values()]) this.#destroyLane(lane);
    this.#lanes.clear();
  }

  #sendSignal(message: BulkSignalMessage): void {
    const channel = this.#signalChannel;
    if (this.#closed || !channel || channel.readyState !== "open") return;
    try {
      channel.send(JSON.stringify(message));
    } catch {}
  }

  async #handleSignal(message: BulkSignalMessage): Promise<void> {
    if (this.#closed) return;
    if (message.type === "bulk-ready") {
      if (this.#options.role !== "client") return;
      this.#supported = true;
      this.#remoteMaxLanes = message.mixedLanes ? Math.min(this.#maxLanes, message.maxLanes) : 1;
      return;
    }
    if (message.type === "bulk-request") {
      if (this.#options.role !== "client" || !this.#supported) return;
      this.#touchActivity();
      const target = Math.min(this.#maxLanes, this.#remoteMaxLanes, message.count);
      for (let laneId = 0; laneId < target; laneId += 1) {
        if (!this.#lanes.has(laneId)) void this.#openClientLane(laneId).catch(() => undefined);
      }
      return;
    }
    if (message.type === "bulk-close") {
      this.#closeLane(message.laneId, message.generation, false);
      return;
    }
    if (message.type === "bulk-offer") {
      if (this.#options.role !== "host" || message.laneId >= this.#maxLanes) return;
      await this.#acceptHostLane(message.laneId, message.generation, message.sdp);
      return;
    }
    if (message.type === "bulk-answer") {
      if (this.#options.role !== "client") return;
      const lane = this.#lanes.get(message.laneId);
      if (!lane || lane.closed || lane.generation !== message.generation) return;
      try {
        await lane.connection.setRemoteDescription({ type: "answer", sdp: message.sdp });
        if (this.#closed || lane.closed || this.#lanes.get(message.laneId) !== lane) return;
        lane.remoteSet = true;
        await this.#flushPendingIce(lane);
      } catch {
        this.#closeLane(message.laneId, message.generation, false);
      }
      return;
    }
    if (message.type === "bulk-ice") {
      const lane = this.#lanes.get(message.laneId);
      if (!lane || lane.closed || lane.generation !== message.generation) return;
      const candidate: RTCIceCandidateInit = {
        candidate: message.candidate,
        sdpMid: message.sdpMid,
        sdpMLineIndex: message.sdpMLineIndex,
      };
      if (!lane.remoteSet) {
        if (lane.pendingIce.length < MAX_PENDING_ICE) lane.pendingIce.push(candidate);
        return;
      }
      await lane.connection.addIceCandidate(candidate).catch(() => undefined);
    }
  }

  #createPeerConnection(laneId: number, generation: number): RTCPeerConnection {
    const connection = new RTCPeerConnection({
      iceServers: this.#options.getIceServers(),
      bundlePolicy: "max-bundle",
      iceTransportPolicy: this.#options.getIceTransportPolicy(),
    });
    connection.onicecandidate = (event) => {
      if (this.#closed || !event.candidate) return;
      const current = this.#lanes.get(laneId);
      if (!current || current.closed || current.generation !== generation) return;
      this.#sendSignal({
        type: "bulk-ice",
        laneId,
        generation,
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
      });
    };
    connection.onconnectionstatechange = () => {
      const current = this.#lanes.get(laneId);
      if (!current || current.closed || current.generation !== generation) return;
      if (connection.connectionState === "failed" || connection.connectionState === "closed") {
        this.#closeLane(laneId, generation, false);
      }
    };
    return connection;
  }

  async #openClientLane(laneId: number): Promise<void> {
    if (this.#closed || this.#options.role !== "client") return;
    const generation = (this.#generations.get(laneId) ?? 0) + 1;
    this.#generations.set(laneId, generation);
    const previous = this.#lanes.get(laneId);
    if (previous) this.#destroyLane(previous);
    const connection = this.#createPeerConnection(laneId, generation);
    const channel = connection.createDataChannel(TEAM_BULK_LANE_CHANNEL, { ordered: true });
    const lane: BulkLane = {
      laneId,
      generation,
      connection,
      channel: null,
      sender: null,
      decoder: new TeamWebRtcPayloadDecoder(),
      pendingIce: [],
      unacked: [],
      remoteSet: false,
      lastHealthDrained: 0,
      slowStrikes: 0,
      draining: false,
      closed: false,
    };
    this.#lanes.set(laneId, lane);
    this.#bindLaneChannel(lane, channel);
    try {
      const offer = await connection.createOffer();
      if (this.#closed || lane.closed || this.#lanes.get(laneId) !== lane) return;
      await connection.setLocalDescription(offer);
      if (this.#closed || lane.closed || this.#lanes.get(laneId) !== lane) return;
      if (!offer.sdp || !sdpHasFingerprint(offer.sdp)) {
        this.#closeLane(laneId, generation, false);
        return;
      }
      this.#sendSignal({ type: "bulk-offer", laneId, generation, sdp: offer.sdp });
    } catch {
      this.#closeLane(laneId, generation, false);
    }
  }

  async #acceptHostLane(laneId: number, generation: number, sdp: string): Promise<void> {
    if (this.#closed || this.#options.role !== "host") return;
    if (generation <= (this.#generations.get(laneId) ?? 0)) return;
    const previous = this.#lanes.get(laneId);
    if (previous) this.#destroyLane(previous);
    this.#generations.set(laneId, generation);
    this.#touchActivity();
    const connection = this.#createPeerConnection(laneId, generation);
    const lane: BulkLane = {
      laneId,
      generation,
      connection,
      channel: null,
      sender: null,
      decoder: new TeamWebRtcPayloadDecoder(),
      pendingIce: [],
      unacked: [],
      remoteSet: false,
      lastHealthDrained: 0,
      slowStrikes: 0,
      draining: false,
      closed: false,
    };
    this.#lanes.set(laneId, lane);
    connection.ondatachannel = (event) => {
      if (this.#closed || lane.closed || this.#lanes.get(laneId) !== lane) return;
      if (event.channel.label !== TEAM_BULK_LANE_CHANNEL) {
        event.channel.close();
        return;
      }
      this.#bindLaneChannel(lane, event.channel);
    };
    try {
      await connection.setRemoteDescription({ type: "offer", sdp });
      if (this.#closed || lane.closed || this.#lanes.get(laneId) !== lane) return;
      lane.remoteSet = true;
      await this.#flushPendingIce(lane);
      const answer = await connection.createAnswer();
      if (this.#closed || lane.closed || this.#lanes.get(laneId) !== lane) return;
      await connection.setLocalDescription(answer);
      if (this.#closed || lane.closed || this.#lanes.get(laneId) !== lane) return;
      if (!answer.sdp || !sdpHasFingerprint(answer.sdp)) {
        this.#closeLane(laneId, generation, false);
        return;
      }
      this.#sendSignal({ type: "bulk-answer", laneId, generation, sdp: answer.sdp });
    } catch {
      this.#closeLane(laneId, generation, false);
    }
  }

  #bindLaneChannel(lane: BulkLane, channel: RTCDataChannel): void {
    lane.channel = channel;
    channel.binaryType = "arraybuffer";
    lane.sender = new PacedChannelSender(lane.connection, channel);
    const notifyOpen = () => {
      if (this.#closed || lane.closed || lane.channel !== channel) return;
      this.#options.onLaneCountChange?.(this.openLaneCount);
    };
    channel.onopen = notifyOpen;
    if (channel.readyState === "open") notifyOpen();
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (this.#closed || lane.closed || lane.channel !== channel) return;
      try {
        if (typeof event.data !== "string" && !(event.data instanceof ArrayBuffer)) return;
        const decoded = lane.decoder.push(event.data);
        if (decoded instanceof ArrayBuffer) {
          this.#touchActivity();
          this.#options.onBinaryData(decoded);
        }
      } catch {
        this.#closeLane(lane.laneId, lane.generation, true);
      }
    };
    channel.onerror = () => {
      this.#closeLane(lane.laneId, lane.generation, false);
    };
    channel.onclose = () => {
      this.#closeLane(lane.laneId, lane.generation, false);
    };
  }

  async #flushPendingIce(lane: BulkLane): Promise<void> {
    const queued = lane.pendingIce.splice(0);
    for (const candidate of queued) {
      if (this.#closed || lane.closed) return;
      await lane.connection.addIceCandidate(candidate).catch(() => undefined);
    }
  }

  #closeLane(laneId: number, generation: number, notifyRemote: boolean, extraUnsent?: ArrayBuffer[]): void {
    const lane = this.#lanes.get(laneId);
    if (!lane || lane.generation !== generation) {
      if (extraUnsent && extraUnsent.length > 0) this.#requeueUnsent(extraUnsent);
      return;
    }
    this.#lanes.delete(laneId);
    const lost = lane.unacked.splice(0).map((entry) => entry.data);
    this.#destroyLane(lane);
    if (notifyRemote) this.#sendSignal({ type: "bulk-close", laneId, generation });
    if (this.#lanes.size === 0) this.#lastRequestedAt = 0;
    this.#options.onLaneCountChange?.(this.openLaneCount);
    if (!this.#closed) {
      const toResend = new Set<ArrayBuffer>(lost);
      if (extraUnsent) {
        for (const chunk of extraUnsent) toResend.add(chunk);
      }
      if (toResend.size > 0) this.#requeueUnsent([...toResend]);
    }
  }

  #destroyLane(lane: BulkLane): void {
    if (lane.closed) return;
    lane.closed = true;
    lane.unacked.length = 0;
    lane.decoder.reset();
    try {
      lane.channel?.close();
    } catch {}
    try {
      lane.connection.close();
    } catch {}
  }

  #touchActivity(): void {
    this.#lastActivityAt = performance.now();
    if (this.#idleTimer === null) {
      this.#idleTimer = clientRuntime.setInterval(() => {
        if (this.#closed) return;
        if (this.#lanes.size === 0) {
          this.#clearTimers();
          return;
        }
        if (performance.now() - this.#lastActivityAt < LANE_IDLE_MS) return;
        for (const lane of [...this.#lanes.values()]) {
          this.#closeLane(lane.laneId, lane.generation, true);
        }
        this.#clearTimers();
      }, 15_000);
    }
    if (this.#options.role === "client" && this.#healthTimer === null) {
      this.#healthTimer = clientRuntime.setInterval(() => this.#checkLaneHealth(), LANE_HEALTH_INTERVAL_MS);
    }
  }

  #checkLaneHealth(): void {
    if (this.#closed || this.#options.role !== "client") return;
    const deltas: Array<{ lane: BulkLane; drained: number }> = [];
    let fastest = 0;
    for (const lane of this.#lanes.values()) {
      if (lane.closed || !lane.sender?.isOpen) continue;
      const nowDrained = lane.sender.drainedBytes;
      const delta = Math.max(0, nowDrained - lane.lastHealthDrained);
      lane.lastHealthDrained = nowDrained;
      deltas.push({ lane, drained: delta });
      if (delta > fastest) fastest = delta;
    }
    if (deltas.length < 2 || fastest < 512 * 1024) return;
    for (const { lane, drained } of deltas) {
      const sender = lane.sender;
      if (!sender) continue;
      if (lane.draining) {
        if (sender.inFlightBytes === 0 && lane.unacked.length === 0) {
          this.#closeLane(lane.laneId, lane.generation, true);
          void this.#openClientLane(lane.laneId).catch(() => undefined);
        }
        continue;
      }
      if (sender.bufferedAmount >= WAN_LOW_BYTES && drained < fastest * 0.2) {
        lane.slowStrikes += 1;
        if (lane.slowStrikes >= 2) lane.draining = true;
      } else if (drained >= fastest * 0.3) {
        lane.slowStrikes = 0;
      }
    }
  }

  #clearTimers(): void {
    if (this.#idleTimer !== null) {
      clientRuntime.clearInterval(this.#idleTimer);
      this.#idleTimer = null;
    }
    if (this.#healthTimer !== null) {
      clientRuntime.clearInterval(this.#healthTimer);
      this.#healthTimer = null;
    }
  }
}
