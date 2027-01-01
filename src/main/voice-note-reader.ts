import { stat } from "node:fs/promises";
import { VOICE_AUDIO_LIMITS } from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Schema } from "effect";
import type { WebContents } from "electron";
import {
  type VoiceNoteReader,
  type VoiceNoteText,
  VoiceNoteUnreadable,
  type VoiceWaveformReader,
} from "../backend/messaging/voice-notes";
import { VideoDecoderWindow } from "./video-decoder-window";
import { DECODER_SCRIPT } from "./video-reader";
import { isNotUnderstood } from "./voice-model-service";
import type { VoiceTranscriptionService } from "./voice-transcription-service";

const logger = createOpenBotLogger("voice-note-reader");

const READ_LIMIT_MS = 2 * 60_000;
const DECODE_TIMEOUT = "30 seconds";
const WAVEFORM_TIMEOUT = "10 seconds";
const WAVEFORM_BARS = 64;
const WAVEFORM_SCRIPT = `(() => {
  const pcm = openbotVideo.pcm;
  const bars = Array.from({ length: ${WAVEFORM_BARS} }, (_, bar) => {
    const start = Math.floor((bar * pcm.length) / ${WAVEFORM_BARS});
    const end = Math.max(start + 1, Math.floor(((bar + 1) * pcm.length) / ${WAVEFORM_BARS}));
    let sum = 0;
    for (let index = start; index < end; index++) sum += Math.abs(pcm[index]);
    return sum / (end - start);
  });
  const peak = Math.max(...bars);
  return peak >= 1 ? bars.map((bar) => Math.round((100 * bar) / peak)) : null;
})()`;
const PART_SECONDS = 60;
const SAMPLE_RATE = VOICE_AUDIO_LIMITS.sampleRate;
const BYTES_PER_SAMPLE = VOICE_AUDIO_LIMITS.bitsPerSample / 8;
const PART_BYTES = PART_SECONDS * SAMPLE_RATE * BYTES_PER_SAMPLE;
const MIME_TYPE = "audio/ogg";

const Waveform = Schema.NullOr(
  Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))).check(
    Schema.isBetweenLength(WAVEFORM_BARS, WAVEFORM_BARS),
  ),
);

const unreadable = (reason: VoiceNoteUnreadable["reason"]) => new VoiceNoteUnreadable({ reason });

type InstalledVoice = Pick<VoiceTranscriptionService, "installedModel" | "transcribeWithInstalledModel">;

export class LocalVoiceNoteReader implements VoiceNoteReader {
  readonly #voice: () => Promise<InstalledVoice>;
  readonly #decoder = new VideoDecoderWindow("openbot-voice-note");

  constructor(voice: () => Promise<InstalledVoice>) {
    this.#voice = voice;
  }

  readonly read = Effect.fn("LocalVoiceNoteReader.read")(function* (
    this: LocalVoiceNoteReader,
    path: string,
  ): Effect.fn.Return<VoiceNoteText, VoiceNoteUnreadable> {
    const deadline = Date.now() + READ_LIMIT_MS;
    const voice = yield* Effect.promise(this.#voice);
    const modelId = yield* voice.installedModel().pipe(Effect.mapError(() => unreadable("failed")));
    if (!modelId) return yield* unreadable("no-model");
    const { size } = yield* Effect.tryPromise({ try: () => stat(path), catch: () => unreadable("not-decoded") });
    if (size > VOICE_AUDIO_LIMITS.maximumRecordingBytes) return yield* unreadable("too-large");
    const { pcm, complete } = yield* this.#decode(path);
    const heard: string[] = [];
    let inTime = true;
    let understood = true;
    for (let start = 0; start < pcm.byteLength && inTime; start += PART_BYTES) {
      const text = yield* voice.transcribeWithInstalledModel(pcm.subarray(start, start + PART_BYTES), modelId).pipe(
        Effect.map((part) => {
          if (part.skippedRepeatLoop) understood = false;
          return part.text.trim();
        }),
        Effect.catch((error) => {
          if (!isNotUnderstood(error.cause)) return Effect.fail(unreadable("failed"));
          understood = false;
          return Effect.succeed("");
        }),
        Effect.timeoutOrElse({
          duration: Math.max(0, deadline - Date.now()),
          orElse: () => Effect.succeed(null),
        }),
      );
      if (text === null) inTime = false;
      else if (text) heard.push(text);
    }
    if (heard.length === 0) return yield* unreadable(inTime ? "no-speech" : "too-slow");
    return { text: heard.join(" "), complete: complete && inTime && understood };
  }).bind(this);

  #decode(path: string): Effect.Effect<{ pcm: Buffer; complete: boolean }, VoiceNoteUnreadable> {
    return decodeWith(this.#decoder, path, DECODE_TIMEOUT, decodeIn);
  }
}

export function voiceWaveformReader(): VoiceWaveformReader {
  const decoder = new VideoDecoderWindow("openbot-voice-waveform");
  return (path) => decodeWith(decoder, path, WAVEFORM_TIMEOUT, waveformIn);
}

function decodeWith<A>(
  decoder: VideoDecoderWindow,
  path: string,
  timeout: typeof DECODE_TIMEOUT | typeof WAVEFORM_TIMEOUT,
  decode: (contents: WebContents, origin: string) => Effect.Effect<A, VoiceNoteUnreadable>,
): Effect.Effect<A, VoiceNoteUnreadable> {
  return decoder.use(new Map([["audio", { path, mimeType: MIME_TYPE }]]), decode).pipe(
    Effect.timeoutOrElse({ duration: timeout, orElse: () => Effect.fail(unreadable("not-decoded")) }),
    Effect.catchTag("VideoDecoderFailed", () => Effect.fail(unreadable("not-decoded"))),
  );
}

const waveformIn = Effect.fnUntraced(function* (contents: WebContents, origin: string) {
  const { script, samples } = yield* soundIn(contents, origin);
  if (samples > VOICE_AUDIO_LIMITS.maximumSeconds * SAMPLE_RATE) return null;
  const bars = yield* script(WAVEFORM_SCRIPT, Waveform);
  return bars && Uint8Array.from(bars);
});

const decodeIn = Effect.fnUntraced(function* (contents: WebContents, origin: string) {
  const { script, samples } = yield* soundIn(contents, origin);
  const kept = Math.min(samples, VOICE_AUDIO_LIMITS.maximumSeconds * SAMPLE_RATE);
  const parts: Buffer[] = [];
  for (let start = 0; start < kept; start += PART_SECONDS * SAMPLE_RATE) {
    const encoded = yield* script(`openbotVideo.part(${start}, ${PART_SECONDS * SAMPLE_RATE})`, Schema.String);
    parts.push(Buffer.from(encoded, "base64"));
  }
  return { pcm: Buffer.concat(parts), complete: samples === kept };
});

const soundIn = Effect.fnUntraced(function* (contents: WebContents, origin: string) {
  const script = <A>(code: string, schema: Schema.Decoder<A>) =>
    Effect.tryPromise(() => contents.executeJavaScript(code)).pipe(
      Effect.flatMap((value) => Schema.decodeUnknownEffect(schema)(value)),
      Effect.mapError((error) => {
        logger.warn("A voice message was not decoded.", error._tag);
        return unreadable("not-decoded");
      }),
    );
  yield* Effect.tryPromise({
    try: () => contents.loadURL(`${origin}/page`),
    catch: () => unreadable("not-decoded"),
  });
  yield* script(DECODER_SCRIPT, Schema.Literal(true));
  const samples = yield* script(
    `openbotVideo.sound(${JSON.stringify(`${origin}/audio`)}, ${SAMPLE_RATE}, ${VOICE_AUDIO_LIMITS.maximumSeconds})`,
    Schema.Number,
  );
  if (samples === 0) return yield* unreadable("not-decoded");
  return { script, samples };
});
