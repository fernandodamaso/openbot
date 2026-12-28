import { type AgentEvent, type CodexLiveModel, isCodexLiveModel, type TeamRealtimeEvent } from "@openbot/contracts/ipc";
import { liveVoiceLanguages } from "@openbot/contracts/team-protocol/live-voice-v1";
import { sourceText } from "@openbot/i18n/source";
import { runTeamEffect } from "@openbot/team-client";
import {
  askGeminiLiveVoice,
  startGeminiLiveVoice,
  startLiveVoice,
  stopGeminiLiveVoice,
  stopLiveVoice,
  type TeamApiRequest,
} from "@openbot/team-client/team-api-requests";
import { currentText } from "@openbot/ui/text";
import { Effect } from "effect";
import { createShortcutPreference } from "../../send-shortcut-preference";
import type { CodexLivePort } from "../conversation/stores/codex-live-conversation-store";
import type { GeminiLivePort } from "../conversation/stores/gemini-live-conversation-store";
import { systemLocales } from "../conversation/voice-languages";

const isStoredTrue = (stored: string | null) => stored === "true";
const codexLive = createShortcutPreference<boolean>("openbot:web-live-voice", isStoredTrue, String, import.meta.hot);
const geminiLive = createShortcutPreference<boolean>(
  "openbot:web-gemini-live-voice",
  isStoredTrue,
  String,
  import.meta.hot,
);
const codexLiveModel = createShortcutPreference<CodexLiveModel | "automatic">(
  "openbot:web-live-voice-model",
  (stored) => (isCodexLiveModel(stored) ? stored : "automatic"),
  String,
  import.meta.hot,
);

export function webLiveModel(): CodexLiveModel | null {
  const model = codexLiveModel.mode();
  return isCodexLiveModel(model) ? model : null;
}

export function setWebLiveModel(model: CodexLiveModel | null): void {
  codexLiveModel.save(model ?? "automatic");
}

export function useWebLiveVoice(): () => boolean {
  return codexLive.mode;
}

export function setWebLiveVoice(enabled: boolean): void {
  codexLive.save(enabled);
  if (enabled) geminiLive.save(false);
}

export function useWebGeminiLive(): () => boolean {
  return geminiLive.mode;
}

export function setWebGeminiLive(enabled: boolean): void {
  geminiLive.save(enabled);
  if (enabled) codexLive.save(false);
}

function startTimedOut(cause: unknown): boolean {
  return cause instanceof Error && cause.message === sourceText("error.voice.live.timedOut");
}

export function webLiveVoicePort(
  request: () => TeamApiRequest,
  callRequest: () => () => TeamApiRequest | undefined,
  onHostEvent: (listener: (event: AgentEvent | TeamRealtimeEvent) => void) => () => void,
  liveModel: () => CodexLiveModel | null,
  hostTakesLanguages: () => boolean,
): CodexLivePort {
  const calls = new Map<string, () => TeamApiRequest | undefined>();
  return {
    startLive: async (input) => {
      const model = liveModel();
      const serverOfCall = callRequest();
      const session = await runTeamEffect(
        startLiveVoice(request(), {
          ...input,
          ...(model ? { model } : {}),
          ...(hostTakesLanguages() ? { languages: liveVoiceLanguages(null, null, systemLocales()) } : {}),
        }).pipe(
          Effect.mapError((error) =>
            startTimedOut(error.cause) ? new Error(currentText().t("webClient.voice.liveTimedOut")) : error.cause,
          ),
        ),
      );
      calls.set(session.sessionId, serverOfCall);
      return session;
    },
    stopLive: async ({ sessionId }) => {
      const server = calls.get(sessionId)?.();
      if (!server) throw new Error(currentText().t("webClient.error.connectionClosed"));
      return runTeamEffect(stopLiveVoice(server, sessionId).pipe(Effect.mapError((error) => error.cause)));
    },
    onLiveEvent: (listener) =>
      onHostEvent((event) => {
        if (event.type !== "live-voice") return;
        listener(
          event.kind === "transcript"
            ? { type: "transcript", sessionId: event.sessionId, role: event.role, text: event.text, final: event.final }
            : { type: "ended", sessionId: event.sessionId, error: event.error },
        );
      }),
  };
}

export function webGeminiLivePort(
  request: () => TeamApiRequest,
  onHostEvent: (listener: (event: AgentEvent | TeamRealtimeEvent) => void) => () => void,
): GeminiLivePort {
  return {
    startGeminiLive: (input) =>
      runTeamEffect(startGeminiLiveVoice(request(), { ...input }).pipe(Effect.mapError((error) => error.cause))),
    askGeminiLive: (input) =>
      runTeamEffect(askGeminiLiveVoice(request(), input).pipe(Effect.mapError((error) => error.cause))),
    stopGeminiLive: (input) =>
      runTeamEffect(stopGeminiLiveVoice(request(), input.sessionId).pipe(Effect.mapError((error) => error.cause))),
    onGeminiLiveEvent: (listener) =>
      onHostEvent((event) => {
        if (event.type !== "gemini-live-voice") return;
        listener(
          event.kind === "answer"
            ? {
                type: "answer",
                sessionId: event.sessionId,
                callId: event.callId,
                success: event.success,
                text: event.text,
                ...(event.more ? { more: true } : {}),
              }
            : { type: "ended", sessionId: event.sessionId, error: event.error },
        );
      }),
  };
}
