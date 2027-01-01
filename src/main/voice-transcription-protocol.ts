import type { VoiceTranscriptionContext } from "@openbot/contracts/ipc";
import type { VoiceHostProcess } from "./voice-host-process";

export type VoiceTranscriptionEngine =
  | "tinyasr"
  | "nemo-transducer"
  | "whisper"
  | "cohere-transcribe"
  | "qwen3-asr"
  | "sense-voice"
  | "zipformer-transducer";

export interface TinyAsrCandidate {
  code: string;
  packFile: string;
}

export interface VoiceTranscriptionRequest {
  id: number;
  addonPath: string;
  tinyAsrLibraryPath?: string;
  tinyAsrCandidates?: readonly TinyAsrCandidate[];
  tinyAsrExpectedLanguage?: string;
  tinyAsrLidFile?: string;
  tinyAsrParaFile?: string;
  modelDirectory: string;
  engine: VoiceTranscriptionEngine;
  language: string;
  context?: VoiceTranscriptionContext;
  leadingSilenceSamples: number;
  trailingSilenceSamples: number;
  numThreads: number;
  sessionConfig: string;
  speechDetector: string;
  pcm: Uint8Array;
}

export interface VoiceSpeechCheckRequest {
  smartTurn?: boolean;
  strict?: boolean;
  clear?: boolean;
  id: number;
  addonPath: string;
  speechDetector: string;
  pcm: Uint8Array;
}

type VoiceHostRequest = VoiceTranscriptionRequest | VoiceSpeechCheckRequest;

export type VoiceTranscriptionFailure =
  | "runtime-unavailable"
  | "model-load-failed"
  | "inference-failed"
  | "not-understood";

export interface HeardTranscript {
  text: string;
  language?: string;
  skippedRepeatLoop?: true;
}

export type VoiceTranscriptionResponse =
  | ({ id: number } & HeardTranscript)
  | { id: number; speech: boolean }
  | { id: number; probability: number }
  | { id: number; error: VoiceTranscriptionFailure; detail?: string };

export type VoiceTranscriptionHostProcess = VoiceHostProcess<VoiceHostRequest, VoiceTranscriptionResponse>;
