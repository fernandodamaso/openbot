import {
  BulkWebRtcPool,
  TEAM_BULK_LANE_CHANNEL,
  TEAM_BULK_SIGNAL_CHANNEL,
} from "@openbot/team-client/bulk-webrtc-pool";

const LANE_ROUND_TRIPS_MS = [20, 5, 20, 5];
const WAN_RTT_MS = 20;
const SENDS = 8;
const CHUNKS_PER_SEND = 32;
const CHUNK_BYTES = 64 * 1024;
const DRAIN_INTERVAL_MS = 5;
const DRAIN_BYTES = 64 * 1024;
const SDP = "v=0\r\na=fingerprint:sha-256 AA\r\n";

class FakeChannel extends EventTarget {
  readonly label: string;
  readyState = "open";
  binaryType = "arraybuffer";
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  sentBytes = 0;
  messages: string[] = [];
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;

  constructor(label: string) {
    super();
    this.label = label;
    setInterval(() => this.#drain(), DRAIN_INTERVAL_MS).unref();
  }

  #drain(): void {
    const before = this.bufferedAmount;
    this.bufferedAmount = Math.max(0, before - DRAIN_BYTES);
    if (before > this.bufferedAmountLowThreshold && this.bufferedAmount <= this.bufferedAmountLowThreshold) {
      this.dispatchEvent(new Event("bufferedamountlow"));
    }
  }

  send(data: string | ArrayBuffer): void {
    if (typeof data === "string") {
      this.messages.push(data);
      return;
    }
    this.bufferedAmount += data.byteLength;
    this.sentBytes += data.byteLength;
  }

  close(): void {
    this.readyState = "closed";
  }
}

const channels: FakeChannel[] = [];
let lanesMade = 0;

class FakeConnection {
  readonly sctp = { maxMessageSize: 256 * 1024 };
  readonly connectionState = "connected";
  ondatachannel: ((event: { channel: FakeChannel }) => void) | null = null;
  #roundTripSeconds = WAN_RTT_MS / 1000;

  createDataChannel(label: string): FakeChannel {
    const channel = new FakeChannel(label);
    channels.push(channel);
    return channel;
  }

  async setRemoteDescription(): Promise<void> {
    this.#roundTripSeconds = (LANE_ROUND_TRIPS_MS[lanesMade % LANE_ROUND_TRIPS_MS.length] ?? WAN_RTT_MS) / 1000;
    lanesMade += 1;
    this.ondatachannel?.({ channel: this.createDataChannel(TEAM_BULK_LANE_CHANNEL) });
  }

  async createOffer() {
    return { type: "offer", sdp: SDP };
  }

  async createAnswer() {
    return { type: "answer", sdp: SDP };
  }

  async setLocalDescription(): Promise<void> {}

  async addIceCandidate(): Promise<void> {}

  async getStats() {
    const pair = {
      type: "candidate-pair",
      nominated: true,
      state: "succeeded",
      currentRoundTripTime: this.#roundTripSeconds,
    };
    return new Map([["pair", pair]]);
  }

  close(): void {}
}

Object.defineProperty(globalThis, "RTCPeerConnection", { value: FakeConnection });

function createPool(role: "client" | "host") {
  const signal = new RTCPeerConnection().createDataChannel(TEAM_BULK_SIGNAL_CHANNEL);
  const sent = channels.at(-1)?.messages ?? [];
  const pool = new BulkWebRtcPool({
    role,
    getIceServers: () => [],
    getIceTransportPolicy: () => "all",
    onBinaryData: () => undefined,
  });
  pool.attachSignalChannel(signal);
  const receive = (data: string) => signal.onmessage?.(new MessageEvent("message", { data }));
  return { pool, receive, sent };
}

async function offeredLanes(ready: { mixedLanes?: boolean }): Promise<number> {
  const { pool, receive, sent } = createPool("client");
  receive(JSON.stringify({ type: "bulk-ready", maxLanes: 8, ...ready }));
  await Bun.sleep(0);
  pool.ensureActive(WAN_RTT_MS);
  await Bun.sleep(20);
  pool.close();
  return sent.filter((message) => message.includes('"bulk-offer"')).length;
}

async function sendOverMixedLanes() {
  const { pool, receive, sent } = createPool("host");
  const firstLane = channels.length;
  for (let laneId = 0; laneId < LANE_ROUND_TRIPS_MS.length; laneId += 1) {
    receive(JSON.stringify({ type: "bulk-offer", laneId, generation: 1, sdp: SDP }));
  }
  await Bun.sleep(50);
  const openLanes = pool.openLaneCount;
  const accepted = await Promise.all(
    Array.from({ length: SENDS }, async () => {
      let count = 0;
      for (let chunk = 0; chunk < CHUNKS_PER_SEND; chunk += 1) {
        if (await pool.trySendBinary(new ArrayBuffer(CHUNK_BYTES), WAN_RTT_MS)) count += 1;
      }
      return count;
    }),
  );
  const expectedBytes = SENDS * CHUNKS_PER_SEND * CHUNK_BYTES;
  const laneChannels = channels.slice(firstLane);
  while (laneChannels.reduce((total, channel) => total + channel.sentBytes, 0) < expectedBytes) await Bun.sleep(5);
  pool.close();
  return {
    announcesMixedLanes: sent.some((message) => message.includes('"mixedLanes":true')),
    openLanes,
    accepted: accepted.reduce((total, count) => total + count, 0),
    expected: SENDS * CHUNKS_PER_SEND,
  };
}

const lanesForOldHost = await offeredLanes({});
const lanesForNewHost = await offeredLanes({ mixedLanes: true });
const mixed = await sendOverMixedLanes();
process.stdout.write(`${JSON.stringify({ lanesForOldHost, lanesForNewHost, mixed })}\n`);
process.exit(0);
