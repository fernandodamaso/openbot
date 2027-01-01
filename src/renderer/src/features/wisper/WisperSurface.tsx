import {
  VOICE_AUDIO_LIMITS,
  type WisperDoneHoldMs,
  type WisperIdleBehavior,
  type WisperOverlayStyle,
  type WisperStateEvent,
} from "@openbot/contracts/ipc";
import { useText } from "@openbot/ui/text";
import { recordingToSamples, samplesAreSilent, samplesToWav } from "@openbot/ui/voice-recording";
import { createSignal, onSettled } from "solid-js";
import { announceGlideListening } from "../conversation/stores/glide-listening";
import workletUrl from "../conversation/voice-tap-worklet.js?url&no-inline";
import { announceDictationCompleted } from "../settings/voice-settings-channel";
import { WisperDrip } from "./WisperDrip";
import {
  type WisperBarSampler,
  type WisperDoneStyle,
  WisperPill,
  type WisperPillHandle,
  type WisperPillPhase,
} from "./WisperPill";
import { wisperPort } from "./wisper-port";

const PCM_READY_TIMEOUT_MS = 250;
const PCM_FLUSH_TIMEOUT_MS = 150;
const PRE_ROLL_SAMPLES = Math.round(VOICE_AUDIO_LIMITS.sampleRate * 0.35);
const DEFAULT_DONE_HOLD_MS: WisperDoneHoldMs = 1500;
const MINIMAL_DONE_HOLD_CAP_MS = 450;
const WPM_ROLL_MS = 180;
const ERROR_HOLD_MS = 2_400;
const SILENCE_FLOOR = 0.01;
const LEVEL_GAIN = 4.2;
const BAND_COUNT = 10;
const BAND_BIN_EDGES = [3, 5, 8, 12, 17, 24, 33, 45, 62, 84, 110] as const;
const FAST_MIN_WPM = 180;
const FAST_MIN_WORDS = 4;
const BARREL_ROLL_PATTERN = /\bdo a barrel roll\b/i;
const HEARTBEAT_PATTERN = /\bheartbeat\b/i;
const MATRIX_PATTERN = /\bmatrix\b/i;

interface RecordedAudio {
  samples: Float32Array;
  liveSamples: number;
}

interface WarmMicController {
  setDevice: (deviceId: string | null) => void;
  activeDeviceId: () => string | null;
  isBusy: () => boolean;
  warm: () => Promise<void>;
  beginCapture: () => number;
  startRecording: (captureId: number) => Promise<boolean>;
  stopRecording: (captureId: number, keepWarmAfter: boolean) => Promise<RecordedAudio>;
  cancelRecording: (captureId: number, keepWarmAfter: boolean) => void;
  readSample: () => WisperBarSampler;
  release: () => void;
}

async function openMicrophoneStream(deviceId: string | null): Promise<MediaStream> {
  const base: MediaTrackConstraints = {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  if (!deviceId) return navigator.mediaDevices.getUserMedia({ audio: base });
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: deviceId } } });
  } catch (error) {
    if (error instanceof DOMException && (error.name === "OverconstrainedError" || error.name === "NotFoundError")) {
      return navigator.mediaDevices.getUserMedia({ audio: base });
    }
    throw error;
  }
}

function createWarmMic(): WarmMicController {
  const maxSamples = VOICE_AUDIO_LIMITS.sampleRate * VOICE_AUDIO_LIMITS.maximumSeconds;
  const preRoll = new Float32Array(PRE_ROLL_SAMPLES);
  let preRollCursor = 0;
  let preRollLength = 0;

  let stream: MediaStream | null = null;
  let audioContext: AudioContext | null = null;
  let processor: AudioWorkletNode | null = null;
  let analyser: AnalyserNode | null = null;
  let timeData: Float32Array<ArrayBuffer> | null = null;
  let freqData: Uint8Array<ArrayBuffer> | null = null;
  const bands = new Float32Array(BAND_COUNT);
  let usingWorklet = false;
  let warmPromise: Promise<void> | null = null;
  let openGeneration = 0;
  let targetDeviceId: string | null = null;
  let openedDeviceId: string | null = null;

  let activeCaptureId = 0;
  let recording = false;
  const recordedChunks: Float32Array[] = [];
  let recordedSamples = 0;
  let liveRecordedSamples = 0;
  let flushResolve: (() => void) | undefined;
  let mediaRecorder: MediaRecorder | null = null;
  const fallbackBlobs: Blob[] = [];

  function writePreRoll(samples: Float32Array): void {
    const length = samples.length;
    if (length >= PRE_ROLL_SAMPLES) {
      preRoll.set(samples.subarray(length - PRE_ROLL_SAMPLES));
      preRollCursor = 0;
      preRollLength = PRE_ROLL_SAMPLES;
      return;
    }
    const first = Math.min(PRE_ROLL_SAMPLES - preRollCursor, length);
    preRoll.set(samples.subarray(0, first), preRollCursor);
    if (first < length) preRoll.set(samples.subarray(first), 0);
    preRollCursor = (preRollCursor + length) % PRE_ROLL_SAMPLES;
    preRollLength = Math.min(PRE_ROLL_SAMPLES, preRollLength + length);
  }

  function takePreRoll(): Float32Array | null {
    if (preRollLength === 0) return null;
    const output = new Float32Array(preRollLength);
    const start = (preRollCursor + PRE_ROLL_SAMPLES - preRollLength) % PRE_ROLL_SAMPLES;
    const first = Math.min(PRE_ROLL_SAMPLES - start, preRollLength);
    output.set(preRoll.subarray(start, start + first), 0);
    if (first < preRollLength) output.set(preRoll.subarray(0, preRollLength - first), first);
    preRollCursor = 0;
    preRollLength = 0;
    preRoll.fill(0);
    return output;
  }

  function isLive(): boolean {
    if (!stream) return false;
    return stream.getAudioTracks().some((track) => track.readyState === "live");
  }

  async function ensureOpen(): Promise<void> {
    if (isLive() && openedDeviceId === targetDeviceId && audioContext && audioContext.state !== "closed") {
      if (audioContext.state === "suspended") await audioContext.resume().catch(() => undefined);
      return;
    }
    if (warmPromise && openedDeviceId === targetDeviceId) return warmPromise;
    release();
    const generation = openGeneration;
    const requestedDeviceId = targetDeviceId;
    openedDeviceId = requestedDeviceId;
    const opening = (async () => {
      const nextStream = await openMicrophoneStream(requestedDeviceId);
      if (generation !== openGeneration) {
        for (const track of nextStream.getTracks()) track.stop();
        return;
      }
      stream = nextStream;

      try {
        const nextContext = new AudioContext({ sampleRate: VOICE_AUDIO_LIMITS.sampleRate });
        if (generation !== openGeneration) {
          void nextContext.close().catch(() => undefined);
          return;
        }
        audioContext = nextContext;
        const source = nextContext.createMediaStreamSource(nextStream);
        const nextAnalyser = nextContext.createAnalyser();
        nextAnalyser.fftSize = 512;
        nextAnalyser.smoothingTimeConstant = 0.45;
        analyser = nextAnalyser;
        timeData = new Float32Array(nextAnalyser.fftSize);
        freqData = new Uint8Array(nextAnalyser.frequencyBinCount);
        source.connect(nextAnalyser);

        if (nextContext.sampleRate === VOICE_AUDIO_LIMITS.sampleRate && nextContext.audioWorklet) {
          let timedOut = false;
          const ready = await Promise.race([
            nextContext.audioWorklet
              .addModule(workletUrl)
              .then(() => {
                if (timedOut || generation !== openGeneration || audioContext !== nextContext) return false;
                const node = new AudioWorkletNode(nextContext, "openbot-voice-tap", {
                  channelCount: 1,
                  channelCountMode: "explicit",
                });
                const sink = nextContext.createGain();
                sink.gain.value = 0;
                node.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => {
                  if (data === null) {
                    const done = flushResolve;
                    flushResolve = undefined;
                    done?.();
                    return;
                  }
                  if (data.length === 0) return;
                  if (recording) {
                    if (recordedSamples >= maxSamples) return;
                    const remaining = maxSamples - recordedSamples;
                    const kept = data.length <= remaining ? data : data.subarray(0, remaining);
                    recordedChunks.push(kept);
                    recordedSamples += kept.length;
                    liveRecordedSamples += kept.length;
                  } else {
                    writePreRoll(data);
                  }
                };
                source.connect(node);
                node.connect(sink);
                sink.connect(nextContext.destination);
                processor = node;
                return true;
              })
              .catch(() => false),
            new Promise<boolean>((resolve) =>
              setTimeout(() => {
                timedOut = true;
                resolve(false);
              }, PCM_READY_TIMEOUT_MS),
            ),
          ]);
          usingWorklet = ready && generation === openGeneration;
        }
      } catch {
        usingWorklet = false;
      }
    })();
    warmPromise = opening;

    try {
      await opening;
    } finally {
      if (warmPromise === opening) warmPromise = null;
    }
  }

  function release(): void {
    openGeneration += 1;
    warmPromise = null;
    openedDeviceId = null;
    recording = false;
    flushResolve?.();
    flushResolve = undefined;
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      try {
        mediaRecorder.stop();
      } catch {}
    }
    mediaRecorder = null;
    fallbackBlobs.length = 0;
    recordedChunks.length = 0;
    recordedSamples = 0;
    liveRecordedSamples = 0;
    preRollCursor = 0;
    preRollLength = 0;
    preRoll.fill(0);
    if (processor) {
      processor.port.onmessage = null;
      try {
        processor.disconnect();
      } catch {}
      processor = null;
    }
    analyser = null;
    timeData = null;
    freqData = null;
    usingWorklet = false;
    if (audioContext) {
      void audioContext.close().catch(() => undefined);
      audioContext = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
  }

  function setDevice(deviceId: string | null): void {
    if (targetDeviceId === deviceId) return;
    targetDeviceId = deviceId;
    if (!recording && !starting) release();
  }

  function activeDeviceId(): string | null {
    const track = stream?.getAudioTracks().find((candidate) => candidate.readyState === "live");
    return track?.getSettings().deviceId ?? null;
  }

  async function warm(): Promise<void> {
    await ensureOpen();
  }

  function beginCapture() {
    activeCaptureId += 1;
    recording = false;
    flushResolve?.();
    flushResolve = undefined;
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      try {
        mediaRecorder.stop();
      } catch {}
    }
    mediaRecorder = null;
    fallbackBlobs.length = 0;
    recordedChunks.length = 0;
    recordedSamples = 0;
    liveRecordedSamples = 0;
    return activeCaptureId;
  }

  let starting = false;

  async function startRecording(captureId: number): Promise<boolean> {
    if (captureId !== activeCaptureId) return false;
    starting = true;
    try {
      await ensureOpen();
    } finally {
      starting = false;
    }
    if (captureId !== activeCaptureId) return false;
    recordedChunks.length = 0;
    recordedSamples = 0;
    liveRecordedSamples = 0;
    fallbackBlobs.length = 0;

    if (usingWorklet) {
      const lead = takePreRoll();
      if (lead) {
        recordedChunks.push(lead);
        recordedSamples += lead.length;
      }
      recording = true;
      return true;
    }

    if (stream && typeof MediaRecorder !== "undefined") {
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (event) => {
        if (captureId === activeCaptureId && event.data.size > 0) fallbackBlobs.push(event.data);
      };
      mediaRecorder = recorder;
      recording = true;
      recorder.start();
      return true;
    }
    return false;
  }

  async function stopRecording(captureId: number, keepWarmAfter: boolean): Promise<RecordedAudio> {
    const empty: RecordedAudio = { samples: new Float32Array(0), liveSamples: 0 };
    if (captureId !== activeCaptureId) return empty;
    if (!recording && (!mediaRecorder || mediaRecorder.state === "inactive")) {
      activeCaptureId += 1;
      if (!keepWarmAfter) release();
      return empty;
    }
    if (warmPromise) await warmPromise.catch(() => undefined);
    if (captureId !== activeCaptureId) return empty;

    if (usingWorklet && processor && recording) {
      const active = processor;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (flushResolve === done) flushResolve = undefined;
          resolve();
        }, PCM_FLUSH_TIMEOUT_MS);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        flushResolve = done;
        try {
          active.port.postMessage("flush");
        } catch {
          clearTimeout(timer);
          flushResolve = undefined;
          resolve();
        }
      });
      if (captureId !== activeCaptureId) return empty;
      recording = false;
      const merged = new Float32Array(recordedSamples);
      let offset = 0;
      for (const chunk of recordedChunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      const liveSamples = liveRecordedSamples;
      recordedChunks.length = 0;
      recordedSamples = 0;
      liveRecordedSamples = 0;
      if (!keepWarmAfter || openedDeviceId !== targetDeviceId) {
        release();
        if (keepWarmAfter) void warm().catch(() => undefined);
      }
      return { samples: merged, liveSamples };
    }

    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      const recorder = mediaRecorder;
      await new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
        recorder.stop();
      });
      if (captureId !== activeCaptureId) return empty;
      mediaRecorder = null;
      recording = false;
      const blobs = fallbackBlobs.slice();
      fallbackBlobs.length = 0;
      if (!keepWarmAfter || openedDeviceId !== targetDeviceId) {
        release();
        if (keepWarmAfter) void warm().catch(() => undefined);
      }
      if (blobs.length === 0) return empty;
      const samples = await recordingToSamples(new Blob(blobs, { type: recorder.mimeType || "audio/webm" }));
      return { samples, liveSamples: samples.length };
    }

    recording = false;
    if (!keepWarmAfter || openedDeviceId !== targetDeviceId) {
      release();
      if (keepWarmAfter) void warm().catch(() => undefined);
    }
    return empty;
  }

  function cancelRecording(captureId: number, keepWarmAfter: boolean): void {
    if (captureId !== activeCaptureId) return;
    activeCaptureId += 1;
    recording = false;
    flushResolve?.();
    flushResolve = undefined;
    recordedChunks.length = 0;
    recordedSamples = 0;
    liveRecordedSamples = 0;
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      try {
        mediaRecorder.stop();
      } catch {}
    }
    mediaRecorder = null;
    fallbackBlobs.length = 0;
    if (!keepWarmAfter || openedDeviceId !== targetDeviceId) {
      release();
      if (keepWarmAfter) void warm().catch(() => undefined);
    }
  }

  function readSample(): WisperBarSampler {
    if (!analyser || !timeData || !freqData) return { level: 0 };
    analyser.getFloatTimeDomainData(timeData);
    let sum = 0;
    for (let index = 0; index < timeData.length; index += 1) {
      const sample = timeData[index] ?? 0;
      sum += sample * sample;
    }
    const rms = Math.sqrt(sum / timeData.length);
    const level = rms <= SILENCE_FLOOR ? 0 : Math.min(1, (rms - SILENCE_FLOOR) * LEVEL_GAIN);

    analyser.getByteFrequencyData(freqData);
    for (let band = 0; band < BAND_COUNT; band += 1) {
      const from = BAND_BIN_EDGES[band] ?? 3;
      const to = Math.min(freqData.length, Math.max(from + 1, BAND_BIN_EDGES[band + 1] ?? from + 1));
      let energySum = 0;
      let peak = 0;
      for (let bin = from; bin < to; bin += 1) {
        const value = (freqData[bin] ?? 0) / 255;
        energySum += value;
        if (value > peak) peak = value;
      }
      const mean = energySum / Math.max(1, to - from);
      const combined = peak * 0.55 + mean * 0.45;
      const gated = Math.max(0, (combined - 0.18) * 1.15);
      bands[band] = level > 0 ? Math.min(1, gated) : 0;
    }
    return { level, bands };
  }

  return {
    setDevice,
    activeDeviceId,
    isBusy: () => recording || starting,
    warm,
    beginCapture,
    startRecording,
    stopRecording,
    cancelRecording,
    readSample,
    release,
  };
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/u).filter(Boolean).length;
}

function wordsPerMinute(words: number, durationSeconds: number): number {
  if (words === 0) return 0;
  return Math.min(999, Math.max(1, Math.round((words / Math.max(durationSeconds, 0.5)) * 60)));
}

export function WisperSurface() {
  const { t, errorMessage } = useText();
  const port = wisperPort();
  const [phase, setPhase] = createSignal<WisperPillPhase>("idle");
  const [overlayStyle, setOverlayStyle] = createSignal<WisperOverlayStyle>("full");
  const [idleBehavior, setIdleBehavior] = createSignal<WisperIdleBehavior>("hide");
  const [elapsedSeconds, setElapsedSeconds] = createSignal(0);
  const [wpm, setWpm] = createSignal(0);
  const [doneStyle, setDoneStyle] = createSignal<WisperDoneStyle>("normal");
  const [barrelRoll, setBarrelRoll] = createSignal(false);
  const [errorText, setErrorText] = createSignal<string | undefined>(undefined);
  const [shown, setShown] = createSignal(false);
  const [bottomInset, setBottomInset] = createSignal(0);
  const [closingId, setClosingId] = createSignal<number | undefined>(undefined);
  const [pillFace, setPillFace] = createSignal<HTMLElement | undefined>(undefined);
  let pillHandle: WisperPillHandle | undefined;
  let currentId = 0;
  let failedId = 0;
  let suspended = false;

  function reportDismissed(id: number): void {
    const outcome = id === failedId ? "failed" : undefined;
    if (id === failedId) failedId = 0;
    void port.wisper.dismissed(outcome ? { id, outcome } : id).catch(() => undefined);
  }

  onSettled(() => {
    const glideSync = announceGlideListening();
    const mic = createWarmMic();
    let keepMicWarm = true;
    let microphoneId: string | null = null;
    let doneHoldMs: WisperDoneHoldMs = DEFAULT_DONE_HOLD_MS;
    let activeCaptureId = 0;
    let finishedId = 0;
    let modelWarmed = false;
    let startedAt = 0;
    let doneAt = 0;
    let targetWpm = 0;
    let displayedWpm = 0;
    let lastTimerTenth = -1;
    let tickFrame: number | undefined;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let pendingDeviceRecheck = false;

    const handleDeviceChange = () => {
      if (disposed || !keepMicWarm || suspended || !microphoneId) return;
      if (mic.isBusy()) {
        pendingDeviceRecheck = true;
        return;
      }
      pendingDeviceRecheck = false;
      if (mic.activeDeviceId() === microphoneId) return;
      const wanted = microphoneId;
      void navigator.mediaDevices
        ?.enumerateDevices()
        .then((devices) => {
          if (disposed || !keepMicWarm || suspended || mic.isBusy() || microphoneId !== wanted) return;
          if (devices.some((device) => device.kind === "audioinput" && device.deviceId === wanted)) {
            mic.release();
            void mic.warm().catch(() => undefined);
          }
        })
        .catch(() => undefined);
    };

    function warmResources(): void {
      if (suspended) return;
      if (!modelWarmed) {
        modelWarmed = true;
        void port.voice.prepareModel().catch(() => {
          modelWarmed = false;
        });
      }
      if (keepMicWarm) {
        void mic.warm().catch(() => undefined);
      }
    }

    function startTick(): void {
      if (tickFrame !== undefined) return;
      const step = () => {
        tickFrame = requestAnimationFrame(step);
        const currentPhase = phase();
        if (currentPhase === "recording") {
          pillHandle?.sample(mic.readSample());
          if (startedAt > 0) {
            const seconds = (performance.now() - startedAt) / 1_000;
            const tenth = Math.floor(seconds * 10);
            if (tenth !== lastTimerTenth) {
              lastTimerTenth = tenth;
              setElapsedSeconds(seconds);
            }
          }
        } else if (currentPhase === "done") {
          pillHandle?.sample({ level: 0 });
          const progress = Math.min(1, Math.max(0, (performance.now() - doneAt) / WPM_ROLL_MS));
          const eased = 1 - (1 - progress) ** 3;
          const nextWpm = Math.round(targetWpm * (0.25 + 0.75 * eased));
          if (nextWpm !== displayedWpm) {
            displayedWpm = nextWpm;
            setWpm(nextWpm);
          }
        } else {
          pillHandle?.sample({ level: 0 });
        }
      };
      tickFrame = requestAnimationFrame(step);
    }

    function stopTick(): void {
      if (tickFrame !== undefined) {
        cancelAnimationFrame(tickFrame);
        tickFrame = undefined;
      }
    }

    function clearHideTimer(): void {
      if (hideTimer !== undefined) {
        clearTimeout(hideTimer);
        hideTimer = undefined;
      }
    }

    function settleToIdle(id: number): void {
      clearHideTimer();
      stopTick();
      setDoneStyle("normal");
      setBarrelRoll(false);
      if (idleBehavior() === "ambient" && !suspended) {
        setErrorText(undefined);
        setPhase("idle");
        setClosingId(undefined);
        setShown(true);
        pillHandle?.setActive(true);
        if (id > 0) reportDismissed(id);
        return;
      }
      setClosingId(id || 1);
    }

    function showBriefError(id: number, message: string): void {
      if (id !== currentId) return;
      failedId = id;
      setErrorText(message);
      setPhase("error");
      clearHideTimer();
      hideTimer = setTimeout(() => settleToIdle(id), ERROR_HOLD_MS);
    }

    function applyConfig(event: Extract<WisperStateEvent, { kind: "config" }>): void {
      keepMicWarm = event.keepMicWarm;
      microphoneId = event.microphoneId;
      doneHoldMs = event.doneHoldMs;
      mic.setDevice(microphoneId);
      setOverlayStyle(event.overlayStyle);
      setIdleBehavior(event.idleBehavior);
      if (event.bottomInset !== undefined) setBottomInset(event.bottomInset);

      if (keepMicWarm && !suspended && phase() !== "recording") {
        warmResources();
      } else if (!keepMicWarm && phase() !== "recording") {
        mic.release();
      }

      if (phase() === "idle") {
        if (event.idleBehavior === "ambient" && !suspended) {
          setClosingId(undefined);
          setShown(true);
          pillHandle?.setActive(true);
        } else if (shown()) {
          setClosingId(currentId || 1);
        }
      }
    }

    async function beginSession(event: Extract<WisperStateEvent, { kind: "start" }>): Promise<void> {
      clearHideTimer();
      currentId = event.id;
      failedId = 0;
      finishedId = 0;
      const captureId = mic.beginCapture();
      activeCaptureId = captureId;
      targetWpm = 0;
      displayedWpm = 0;
      lastTimerTenth = 0;
      startedAt = performance.now();

      setOverlayStyle(event.overlayStyle);
      if (event.bottomInset !== undefined) setBottomInset(event.bottomInset);
      setErrorText(undefined);
      setElapsedSeconds(0);
      setWpm(0);
      setDoneStyle("normal");
      setBarrelRoll(false);
      setPhase("recording");
      setClosingId(undefined);
      setShown(true);

      pillHandle?.setActive(true);
      startTick();
      glideSync.set(true);

      try {
        const started = await mic.startRecording(captureId);
        if (currentId !== event.id || finishedId === event.id) return;
        if (!started) {
          finishedId = event.id;
          mic.cancelRecording(captureId, keepMicWarm && !suspended);
          if (pendingDeviceRecheck) handleDeviceChange();
          glideSync.set(false);
          showBriefError(event.id, t("settings.wisper.error.microphone"));
          return;
        }
      } catch (cause) {
        if (currentId !== event.id || finishedId === event.id) return;
        finishedId = event.id;
        mic.cancelRecording(captureId, keepMicWarm && !suspended);
        if (pendingDeviceRecheck) handleDeviceChange();
        glideSync.set(false);
        const denied =
          cause instanceof DOMException && (cause.name === "NotAllowedError" || cause.name === "SecurityError");
        showBriefError(
          event.id,
          denied ? t("composer.voice.blocked") : errorMessage(cause, t("settings.wisper.error.microphone")),
        );
      }
    }

    async function finishSession(id: number): Promise<void> {
      if (id !== currentId || finishedId === id) return;
      finishedId = id;
      const captureId = activeCaptureId;
      glideSync.set(false);
      const durationSeconds = startedAt > 0 ? (performance.now() - startedAt) / 1_000 : 0;
      setElapsedSeconds(durationSeconds);
      setPhase("transcribing");

      try {
        const { samples, liveSamples } = await mic.stopRecording(captureId, keepMicWarm && !suspended);
        if (pendingDeviceRecheck) handleDeviceChange();
        if (id !== currentId) return;
        if (liveSamples < VOICE_AUDIO_LIMITS.sampleRate * 0.15 || samplesAreSilent(samples)) {
          settleToIdle(id);
          return;
        }
        const wav = samplesToWav(samples);
        const result = await port.voice.transcribe({ audio: wav, clearSpeechOnly: true });
        if (id !== currentId) return;
        const text = result.text.trim();
        if (!text) {
          settleToIdle(id);
          return;
        }
        const pasted = await port.wisper.paste({ id, text });
        if (id !== currentId) return;
        if (!pasted.ok) {
          const message =
            pasted.reason === "permission"
              ? t("settings.wisper.error.accessibility")
              : t("settings.wisper.error.pasteFailed");
          showBriefError(id, message);
          return;
        }
        announceDictationCompleted();
        const words = wordCount(text);
        targetWpm = wordsPerMinute(words, durationSeconds);
        doneAt = performance.now();
        displayedWpm = Math.max(1, Math.round(targetWpm * 0.25));
        setWpm(displayedWpm);
        const nextStyle: WisperDoneStyle = HEARTBEAT_PATTERN.test(text)
          ? "heartbeat"
          : MATRIX_PATTERN.test(text)
            ? "matrix"
            : words >= FAST_MIN_WORDS && targetWpm >= FAST_MIN_WPM
              ? "fast"
              : "normal";
        setDoneStyle(nextStyle);
        setBarrelRoll(BARREL_ROLL_PATTERN.test(text));
        setPhase("done");
        clearHideTimer();
        const holdMs = overlayStyle() === "minimal" ? Math.min(doneHoldMs, MINIMAL_DONE_HOLD_CAP_MS) : doneHoldMs;
        hideTimer = setTimeout(() => settleToIdle(id), holdMs);
      } catch (cause) {
        if (id !== currentId) return;
        showBriefError(id, errorMessage(cause, t("settings.wisper.error.transcriptionFailed")));
      }
    }

    function cancelSession(id: number): void {
      if (id !== currentId || finishedId === id) return;
      finishedId = id;
      mic.cancelRecording(activeCaptureId, keepMicWarm && !suspended);
      if (pendingDeviceRecheck) handleDeviceChange();
      glideSync.set(false);
      settleToIdle(id);
    }

    const unsubscribe = port.wisper.onState((event) => {
      if (event.kind === "config") {
        applyConfig(event);
        return;
      }
      if (event.kind === "suspend") {
        suspended = event.suspended;
        if (suspended) {
          currentId += 1;
          finishedId = currentId;
          clearHideTimer();
          stopTick();
          mic.cancelRecording(activeCaptureId, false);
          mic.release();
          glideSync.set(false);
          pillHandle?.setActive(false);
          setDoneStyle("normal");
          setBarrelRoll(false);
          setPhase("idle");
          setShown(false);
          setClosingId(undefined);
        } else {
          warmResources();
        }
        return;
      }
      if (event.kind === "start") {
        void beginSession(event);
        return;
      }
      if (event.kind === "stop") {
        void finishSession(event.id);
        return;
      }
      cancelSession(event.id);
    });

    navigator.mediaDevices?.addEventListener("devicechange", handleDeviceChange);

    void port.wisper.overlayReady().catch(() => undefined);

    return () => {
      disposed = true;
      navigator.mediaDevices?.removeEventListener("devicechange", handleDeviceChange);
      unsubscribe();
      clearHideTimer();
      stopTick();
      mic.release();
      glideSync.close();
    };
  });

  function handleClosed(id: number): void {
    if (closingId() !== id) return;
    if (idleBehavior() === "ambient" && !suspended) {
      setClosingId(undefined);
      setPhase("idle");
      setShown(true);
      pillHandle?.setActive(true);
      if (id > 0) reportDismissed(id);
      return;
    }
    pillHandle?.setActive(false);
    setShown(false);
    setClosingId(undefined);
    setDoneStyle("normal");
    setBarrelRoll(false);
    setPhase("idle");
    reportDismissed(id);
  }

  return (
    <div class="wisper-surface" style={{ "padding-bottom": `${28 + bottomInset()}px` }}>
      <WisperDrip
        shown={shown()}
        face={pillFace()}
        bottomInset={bottomInset()}
        closing={closingId()}
        onClosed={handleClosed}
      />
      <WisperPill
        ref={setPillFace}
        phase={phase()}
        overlayStyle={overlayStyle()}
        elapsedSeconds={elapsedSeconds()}
        wpm={wpm()}
        doneStyle={doneStyle()}
        barrelRoll={barrelRoll()}
        errorText={errorText()}
        onHandle={(handle) => {
          pillHandle = handle;
        }}
      />
    </div>
  );
}
