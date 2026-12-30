import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";
import {
  createGeminiLiveSession,
  GEMINI_LIVE_INPUT_RATE,
  GEMINI_LIVE_OUTPUT_RATE,
  type GeminiLiveAudio,
  type GeminiLiveView,
} from "@openbot/team-client/gemini-live-session";
import { toast } from "@openbot/ui";
import type { VoicePhase } from "@openbot/ui/features/conversation/VoicePill";
import { currentText } from "@openbot/ui/text";
import { createStore, onCleanup } from "solid-js";
import { geminiLiveLanguages, savedVoiceLanguages } from "../voice-languages";
import { voiceCaptureError } from "../voice-status";
import { createTalkControl } from "../voice-talk-mode";
import { createLiveMicrophone } from "./live-microphone";
import {
  createSilentMicrophoneNotice,
  LEVEL_INTERVAL_MS,
  type LiveConversationDeps,
  type LiveState,
  loudness,
  quietLevels,
  restartLiveCall,
} from "./live-voice-levels";

const CAPTURE_FRAMES = 4_096;

export type GeminiLivePort = Pick<
  OpenBotDesktopApi["voice"],
  "startGeminiLive" | "askGeminiLive" | "stopGeminiLive" | "onGeminiLiveEvent"
>;

function geminiLivePort(): GeminiLivePort {
  const { voice } = window.openbot;
  return {
    startGeminiLive: async (input, serverId) =>
      voice.startGeminiLive(
        { ...input, languages: input.languages ?? geminiLiveLanguages(await savedVoiceLanguages(voice)) },
        serverId,
      ),
    askGeminiLive: (input) => voice.askGeminiLive(input),
    stopGeminiLive: (input) => voice.stopGeminiLive(input),
    onGeminiLiveEvent: (listener) => voice.onGeminiLiveEvent(listener),
  };
}

function downsampled(input: Float32Array, rate: number): Int16Array<ArrayBuffer> {
  const ratio = rate / GEMINI_LIVE_INPUT_RATE;
  const output = new Int16Array(Math.floor(input.length / ratio));
  for (let index = 0; index < output.length; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(input.length, Math.floor((index + 1) * ratio));
    let sum = 0;
    for (let at = start; at < end; at += 1) sum += input[at] ?? 0;
    const sample = end > start ? sum / (end - start) : (input[start] ?? 0);
    output[index] = Math.round(Math.max(-1, Math.min(1, sample)) * 0x7fff);
  }
  return output;
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function pcmSamples(data: string): Float32Array<ArrayBuffer> {
  const binary = atob(data);
  const samples = new Float32Array(Math.floor(binary.length / 2));
  for (let index = 0; index < samples.length; index += 1) {
    const value = binary.charCodeAt(index * 2) | (binary.charCodeAt(index * 2 + 1) << 8);
    samples[index] = (value >= 0x8000 ? value - 0x10000 : value) / 0x8000;
  }
  return samples;
}

export function createGeminiLiveConversation(
  deps: LiveConversationDeps & { keepWords: (words: string) => void; port?: GeminiLivePort },
) {
  const [state, setState] = createStore<LiveState & { ended: boolean }>({
    step: "starting",
    muted: deps.startMuted === true,
    error: null,
    levels: quietLevels(),
    ended: false,
  });
  let disposed = false;
  let microphone: MediaStream | undefined;
  let context: AudioContext | undefined;
  let capture: ScriptProcessorNode | undefined;
  let captureSource: MediaStreamAudioSourceNode | undefined;
  let captureSink: GainNode | undefined;
  let output: GainNode | undefined;
  let microphoneMeter: AnalyserNode | undefined;
  let replyMeter: AnalyserNode | undefined;
  let meterTimer: ReturnType<typeof setInterval> | undefined;
  const silentMicrophone = createSilentMicrophoneNotice({
    microphone: () => microphone,
    error: () => state.error,
    setError: (error) => {
      setState((draft) => {
        draft.error = error;
      });
    },
    heard: () => liveMicrophone.heard(),
    silent: () => liveMicrophone.silent(),
  });
  const liveMicrophone = createLiveMicrophone({
    usable: () => !session.muted() && !session.ending() && !session.failed() && !disposed,
    use: useMicrophone,
    lost: (error) => {
      applyMute(true);
      setState((draft) => {
        draft.error = voiceCaptureError(error);
      });
    },
  });
  const playing = new Set<AudioBufferSourceNode>();
  let playAt = 0;
  const endedToastId = `gemini-live-ended-${deps.serverId}-${deps.agentId}`;
  const keptToastId = `gemini-live-kept-${crypto.randomUUID()}`;

  function play(data: string): boolean {
    if (!context || !output) return false;
    const samples = pcmSamples(data);
    if (samples.length === 0) return false;
    const buffer = context.createBuffer(1, samples.length, GEMINI_LIVE_OUTPUT_RATE);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(output);
    const at = Math.max(context.currentTime, playAt);
    source.start(at);
    playAt = at + buffer.duration;
    playing.add(source);
    source.onended = () => {
      playing.delete(source);
      if (playing.size === 0) session.playbackEnded();
    };
    return true;
  }

  function stopPlayback(): void {
    for (const source of playing) {
      source.onended = null;
      try {
        source.stop();
      } catch {}
    }
    playing.clear();
    playAt = 0;
  }

  function enableMicrophone(enabled: boolean): void {
    for (const track of microphone?.getAudioTracks() ?? []) track.enabled = enabled;
  }

  function meterMicrophone(audio: AudioContext, stream: MediaStream): void {
    microphoneMeter = audio.createAnalyser();
    microphoneMeter.fftSize = 512;
    audio.createMediaStreamSource(stream).connect(microphoneMeter);
  }

  async function useMicrophone(stream: MediaStream): Promise<void> {
    microphone = stream;
    enableMicrophone(!session.muted() && !session.ending());
    if (!context) return;
    meterMicrophone(context, stream);
    if (!capture) return;
    captureSource?.disconnect();
    captureSource = context.createMediaStreamSource(stream);
    captureSource.connect(capture);
  }

  function startCapture(): void {
    if (capture || !context || !microphone) return;
    const audio = context;
    captureSource = audio.createMediaStreamSource(microphone);
    capture = audio.createScriptProcessor(CAPTURE_FRAMES, 1, 1);
    captureSink = audio.createGain();
    captureSink.gain.value = 0;
    capture.addEventListener("audioprocess", (event) => {
      if (!session.acceptsAudio()) return;
      const pcm = downsampled(event.inputBuffer.getChannelData(0), audio.sampleRate);
      session.sendAudio(base64(new Uint8Array(pcm.buffer)));
    });
    captureSource.connect(capture);
    capture.connect(captureSink);
    captureSink.connect(audio.destination);
  }

  function startMeter(): void {
    const samples = new Float32Array(512);
    meterTimer = setInterval(() => {
      const analyser = session.step() === "speaking" ? replyMeter : microphoneMeter;
      const level = analyser && !(session.step() !== "speaking" && session.muted()) ? loudness(analyser, samples) : 0;
      if (
        analyser &&
        analyser === microphoneMeter &&
        !session.muted() &&
        !session.ending() &&
        !liveMicrophone.opening() &&
        context?.state === "running"
      )
        silentMicrophone.listen(samples, { holding: talk.push(), countsSilence: session.step() === "listening" });
      setState((draft) => {
        draft.levels = [...draft.levels.slice(1), level];
      });
    }, LEVEL_INTERVAL_MS);
  }

  const audio: GeminiLiveAudio = {
    async openMicrophone() {
      microphone = await liveMicrophone.open();
    },
    prepare() {
      if (!microphone) return;
      context = new AudioContext();
      meterMicrophone(context, microphone);
      output = context.createGain();
      replyMeter = context.createAnalyser();
      replyMeter.fftSize = 512;
      output.connect(replyMeter);
      output.connect(context.destination);
    },
    started: startMeter,
    capture: startCapture,
    setMicrophone: enableMicrophone,
    play,
    playing: () => playing.size > 0,
    stopPlayback,
    close() {
      silentMicrophone.reset();
      if (meterTimer) clearInterval(meterTimer);
      meterTimer = undefined;
      stopPlayback();
      capture?.disconnect();
      captureSource?.disconnect();
      captureSink?.disconnect();
      capture = undefined;
      captureSource = undefined;
      captureSink = undefined;
      liveMicrophone.release();
      microphone = undefined;
      microphoneMeter = undefined;
      replyMeter = undefined;
      output = undefined;
      void context?.close().catch(() => undefined);
      context = undefined;
    },
  };

  const view: GeminiLiveView = {
    step(next) {
      setState((draft) => {
        draft.step = next;
      });
    },
    muted(muted) {
      setState((draft) => {
        draft.muted = muted;
      });
    },
    failed(message) {
      setState((draft) => {
        draft.muted = true;
        draft.error = message;
        draft.levels = quietLevels();
      });
    },
    ended(wordsKept) {
      const { t } = currentText();
      setState((draft) => {
        draft.ended = true;
        draft.error = t(wordsKept ? "conversation.voice.endedWordsKept" : "conversation.voice.ended");
      });
    },
    endedReason(message) {
      toast.error(message, { id: endedToastId });
    },
    wordsKept() {
      toast.info(currentText().t("conversation.voice.wordsKept"), { id: keptToastId });
    },
    restarting() {
      toast.dismiss(endedToastId);
      setState((draft) => {
        draft.error = null;
        draft.ended = false;
      });
    },
    microphoneFailure: voiceCaptureError,
    startFailure(error) {
      const { t, errorMessage } = currentText();
      return errorMessage(error, t("conversation.voice.error"));
    },
  };

  const session = createGeminiLiveSession({
    port: deps.port ?? geminiLivePort(),
    audio,
    view,
    text: {
      disconnected: () => currentText().t("error.voice.live.disconnected"),
      connectionLost: () => currentText().t("error.voice.geminiLive.connectionLost"),
      failed: (reason) => currentText().t("error.voice.live.failed", { reason }),
      message: (error, fallback) => currentText().errorMessage(error, fallback),
    },
    agentId: deps.agentId,
    taskId: deps.taskId,
    serverId: deps.serverId,
    agentName: deps.agentName,
    keepWords: deps.keepWords,
    end: deps.end,
    startMuted: deps.startMuted === true,
    restart: (start) => restartLiveCall(deps, { disposed: () => disposed, muted: session.muted, start }),
  });

  function applyMute(next: boolean): void {
    const restarts = session.failed();
    silentMicrophone.reset();
    session.setMuted(next);
    if (next) liveMicrophone.pause();
    else if (!restarts && liveMicrophone.resume())
      setState((draft) => {
        draft.error = null;
      });
  }

  const talk = createTalkControl({
    muted: session.muted,
    applyMute,
    toggleMute: () => applyMute(!session.muted()),
    pressed() {
      session.interrupt();
      if (session.muted()) applyMute(false);
    },
    released(cancelled) {
      const heldInSilence = !cancelled && silentMicrophone.heldInSilence();
      if (!session.muted()) applyMute(true);
      if (heldInSilence) {
        silentMicrophone.show();
        liveMicrophone.replaceAtUnmute();
      }
    },
  });

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    toast.dismiss(endedToastId);
    session.dispose();
  }
  onCleanup(dispose);

  session.start();

  const phase = (): VoicePhase => (state.ended ? "ended" : state.step);
  return {
    phase,
    muted: () => state.muted,
    ...talk.actions,
    error: () => state.error,
    downloadProgress: () => null,
    levels: () => state.levels,
    interrupt: session.interrupt,
  };
}
