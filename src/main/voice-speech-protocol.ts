import type { VoiceHostProcess } from "./voice-host-process";

export type VoiceSpeechEngine = "supertonic" | "pokka";

export interface VoiceSpeechRequest {
  id: number;
  engine: VoiceSpeechEngine;
  addonPath: string;
  modelDirectory: string;
  text: string;
  language: string;
  speakerId: number;
  voiceId?: string;
  variety?: string;
  loadOnly: boolean;
  startOfVoiceReply?: boolean;
  selectionSpeed?: number;
  numThreads: number;
  sessionConfig: string;
}

export type VoiceSpeechFailure = "runtime-unavailable" | "model-load-failed" | "inference-failed";

export type VoiceSpeechResponse =
  | {
      id: number;
      pcm: Uint8Array;
      sampleRate: number;
    }
  | { id: number; error: VoiceSpeechFailure };

export type VoiceSpeechHostProcess = VoiceHostProcess<VoiceSpeechRequest, VoiceSpeechResponse>;
