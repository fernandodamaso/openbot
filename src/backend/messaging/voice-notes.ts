import { type Effect, Schema } from "effect";

const REASONS = {
  "no-model":
    "no speech model that runs on this computer is installed. The OpenBot user can add one in Settings > Voice, or for a server in Server Settings > Speech recognition",
  "no-speech": "the speech model understood no words",
  "not-decoded": "OpenBot could not decode the sound",
  "too-large": "the recording is too long",
  "too-slow": "it took too long",
  failed: "the speech model failed",
  stopped: "OpenBot stopped before it was ready",
} as const;

export class VoiceNoteUnreadable extends Schema.TaggedError<VoiceNoteUnreadable>()("VoiceNoteUnreadable", {
  reason: Schema.Literals(["no-model", "no-speech", "not-decoded", "too-large", "too-slow", "failed", "stopped"]),
}) {}

export interface VoiceNoteText {
  text: string;
  complete: boolean;
}

export interface VoiceNoteReader {
  read(path: string): Effect.Effect<VoiceNoteText, VoiceNoteUnreadable>;
}

export type VoiceWaveformReader = (path: string) => Effect.Effect<Uint8Array | null, VoiceNoteUnreadable>;

export function voiceNoteLine(name: string, note: VoiceNoteText): string {
  const cut = note.complete ? "" : " A part of the recording is missing.";
  return `(Voice message ${name} as text, from a speech model that can mishear words.${cut})\n${note.text}`;
}

export function unreadableVoiceNoteLine(name: string, { reason }: VoiceNoteUnreadable): string {
  return `(OpenBot has no text for the voice message ${name}: ${REASONS[reason]}.)`;
}
