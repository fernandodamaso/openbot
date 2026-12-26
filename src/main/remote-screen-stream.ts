import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import type * as Ws from "ws";
import { z } from "zod";
import { rawDataSize, rawDataText } from "./ws-raw-data";

const requireModule = createRequire(import.meta.url);
const webSockets: typeof Ws = requireModule(join(dirname(requireModule.resolve("ws/package.json")), "index.js"));
export const MAX_PENDING_STREAM_BYTES = 1_048_576;
const MAX_PENDING_STREAM_FRAMES = 32;
const MAX_EARLY_HOST_FRAMES = 512;
const START_STEP_LIMIT_MS = 15_000;
const OFFERS_UNTIL_VIDEO = 2;
const REQUEST_FOR_NEW_OFFER = { SetTransport: "WebRTC" };
export const VIDEO_FRAME_QUEUE_SIZE = 3;
export const AUDIO_SAMPLE_QUEUE_SIZE = 20;

export const streamSettingsSchema = z.object({
  bitrate_kbps: z.number().int().min(100).max(500_000),
  fps: z.number().int().min(1).max(480),
  width: z.number().int().min(2).max(8_192),
  height: z.number().int().min(2).max(8_192),
  play_audio_local: z.literal(false),
  supported_codecs: z.number().int().min(1),
  hdr: z.literal(false),
});
type StreamSettings = z.infer<typeof streamSettingsSchema>;

type StartMilestone = "host-ready" | "start-sent" | "stream-started" | "viewer-ready";
type StartStep = "host-starts" | "viewer-answers";
const HOST_MILESTONES: Readonly<Record<string, StartMilestone>> = {
  Setup: "host-ready",
  ConnectionComplete: "stream-started",
};

interface Frame {
  data: Ws.RawData | string;
  binary: boolean;
}

interface RemoteScreenStreamOptions {
  url: URL;
  headers: Record<string, string>;
  queueStart: (start: () => void) => void;
  onStarted: () => void;
  onRefused: (message: string) => void;
  onStartFailed: (step: StartStep) => void;
  onClose: (client: Ws.WebSocket | null) => void;
}

export class RemoteScreenStream {
  readonly #options: RemoteScreenStreamOptions;
  readonly #upstream: Ws.WebSocket;
  readonly #waitingForUpstream: Frame[] = [];
  readonly #earlyHostFrames: Frame[] = [];
  readonly #sentByHost = new Set<string>();
  #waitingBytes = 0;
  #earlyHostBytes = 0;
  #startAllowed = false;
  #startReported = false;
  #client: Ws.WebSocket | null = null;
  #closed = false;
  readonly #reached = new Set<StartMilestone>();
  #answers = 0;
  #startStep: StartStep | null = null;
  #startStepTimer: ReturnType<typeof setTimeout> | null = null;
  #startFailed = false;

  constructor(options: RemoteScreenStreamOptions) {
    this.#options = options;
    this.#upstream = new webSockets.WebSocket(options.url, { headers: options.headers });
    this.#upstream.once("open", () => {
      for (const frame of this.#waitingForUpstream.splice(0)) this.#upstream.send(frame.data, { binary: frame.binary });
      this.#waitingBytes = 0;
    });
    this.#upstream.on("message", (data, binary) => {
      if (!binary) this.#reportRefusal(frameText(data));
      this.#receiveFromHost({ data, binary });
    });
    this.#upstream.once("close", () => {
      if (!this.#startFailed) this.close();
    });
    this.#upstream.on("error", () => {
      if (this.#startFailed) return;
      this.#client?.close(1011, "Moonlight stream failed");
      this.close();
    });
  }

  prepare(hostId: number, appId: number): void {
    this.#sendAsHost("Init", {
      host_id: hostId,
      app_id: appId,
      video_frame_queue_size: VIDEO_FRAME_QUEUE_SIZE,
      audio_sample_queue_size: AUDIO_SAMPLE_QUEUE_SIZE,
    });
    this.#sendAsHost("SetTransport", REQUEST_FOR_NEW_OFFER.SetTransport);
  }

  start(settings: StreamSettings): void {
    this.#sendAsHost("StartStream", { settings });
  }

  attach(client: Ws.WebSocket): void {
    this.#client = client;
    client.on("message", (data, binary) => this.#receiveFromClient({ data, binary }));
    client.once("close", () => this.leave());
    client.on("error", () => client.close(1011, "Moonlight stream failed"));
    for (const frame of this.#earlyHostFrames.splice(0)) client.send(frame.data, { binary: frame.binary });
    this.#earlyHostBytes = 0;
    this.#reportStarted();
  }

  close(): void {
    this.leave();
    this.#upstream.close();
  }

  endForNextViewer(): void {
    if (this.#upstream.readyState === webSockets.WebSocket.OPEN)
      this.#upstream.send(JSON.stringify(REQUEST_FOR_NEW_OFFER));
    this.#upstream.terminate();
  }

  leave(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#clearStartStep();
    this.#client?.close();
    if (!this.#startAllowed) this.#upstream.close();
    this.#options.onClose(this.#client);
  }

  #sendAsHost(name: string, value: unknown): void {
    if (this.#closed || this.#sentByHost.has(name)) return;
    this.#sentByHost.add(name);
    this.#forward(name, { data: JSON.stringify({ [name]: value }), binary: false });
  }

  #receiveFromClient(frame: Frame): void {
    if (this.#closed || this.#startFailed) return;
    const name = frame.binary ? null : messageName(frame.data);
    if (name === "Init") this.#reach("viewer-ready");
    if (name === "WebRtc" && isDescription(frame.data)) {
      this.#answers += 1;
      this.#watchStart();
    }
    if (name !== null && this.#sentByHost.delete(name)) return;
    this.#forward(name, frame);
  }

  #forward(name: string | null, frame: Frame): void {
    if (name !== "StartStream" || this.#startAllowed) {
      this.#sendToHost(frame);
      return;
    }
    this.#options.queueStart(() => {
      if (this.#closed) return;
      this.#startAllowed = true;
      this.#sendToHost(frame);
      this.#reach("start-sent");
      this.#reportStarted();
    });
  }

  #sendToHost(frame: Frame): void {
    if (this.#upstream.readyState === webSockets.WebSocket.OPEN) {
      this.#upstream.send(frame.data, { binary: frame.binary });
      return;
    }
    if (this.#upstream.readyState !== webSockets.WebSocket.CONNECTING) return;
    this.#waitingBytes += frameSize(frame);
    if (this.#waitingForUpstream.length >= MAX_PENDING_STREAM_FRAMES || this.#waitingBytes > MAX_PENDING_STREAM_BYTES) {
      this.#client?.close(1009, "Moonlight stream initialization is too large");
      this.close();
      return;
    }
    this.#waitingForUpstream.push(frame);
  }

  #reportRefusal(message: string): void {
    if (this.#closed || this.#startFailed || !isRefusal(message)) return;
    this.#options.onRefused(message);
  }

  #receiveFromHost(frame: Frame): void {
    if (this.#startFailed) return;
    if (!frame.binary) {
      const milestone = HOST_MILESTONES[messageName(frame.data) ?? ""];
      if (milestone) this.#reach(milestone);
    }
    const client = this.#client;
    if (client) {
      if (client.readyState === webSockets.WebSocket.OPEN) client.send(frame.data, { binary: frame.binary });
      return;
    }
    this.#earlyHostBytes += frameSize(frame);
    if (this.#earlyHostFrames.length >= MAX_EARLY_HOST_FRAMES || this.#earlyHostBytes > MAX_PENDING_STREAM_BYTES) {
      this.close();
      return;
    }
    this.#earlyHostFrames.push(frame);
  }

  #reach(milestone: StartMilestone): void {
    this.#reached.add(milestone);
    this.#watchStart();
  }

  #nextStartStep(): StartStep | null {
    const reached = this.#reached;
    if (!reached.has("host-ready") || !reached.has("start-sent")) return null;
    if (!reached.has("stream-started")) return "host-starts";
    return reached.has("viewer-ready") && this.#answers < OFFERS_UNTIL_VIDEO ? "viewer-answers" : null;
  }

  #watchStart(): void {
    const step = this.#nextStartStep();
    if (step === this.#startStep || this.#closed) return;
    this.#clearStartStep();
    this.#startStep = step;
    if (step) this.#startStepTimer = setTimeout(() => this.#failStart(step), START_STEP_LIMIT_MS);
  }

  #clearStartStep(): void {
    if (this.#startStepTimer) clearTimeout(this.#startStepTimer);
    this.#startStepTimer = null;
    this.#startStep = null;
  }

  #failStart(step: StartStep): void {
    this.#clearStartStep();
    this.#options.onStartFailed(step);
    if (!this.#client) {
      this.close();
      return;
    }
    const failure = { message: sourceText("error.remote.sunshineStartFailed"), ty: "fatalDescription" };
    this.#receiveFromHost({ data: JSON.stringify({ DebugLog: failure }), binary: false });
    this.#startFailed = true;
    this.#upstream.close();
  }

  #reportStarted(): void {
    if (this.#startReported || !this.#startAllowed || !this.#client || this.#closed) return;
    this.#startReported = true;
    this.#options.onStarted();
  }
}

function frameText(data: Ws.RawData | string): string {
  return typeof data === "string" ? data : rawDataText(data);
}

function frameSize({ data }: Frame): number {
  return typeof data === "string" ? Buffer.byteLength(data) : rawDataSize(data);
}

function isDescription(data: Ws.RawData | string): boolean {
  return /^\s*\{\s*"WebRtc"\s*:\s*\{\s*"Description"\s*:/u.test(frameText(data));
}

function isRefusal(message: string): boolean {
  return /^\s*\{\s*"DebugLog"\s*:.*"ty"\s*:\s*"fatal(?:Description)?"/su.test(message);
}

function messageName(data: Ws.RawData | string): string | null {
  return /^\s*\{\s*"(\w+)"\s*:/u.exec(frameText(data))?.[1] ?? null;
}
