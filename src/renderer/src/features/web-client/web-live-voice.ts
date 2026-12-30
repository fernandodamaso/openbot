import {
  type AgentEvent,
  type CodexLiveModel,
  isCodexLiveModel,
  isPreferredVoiceLanguages,
  type TeamRealtimeEvent,
  type WhisperLanguage,
} from "@openbot/contracts/ipc";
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
import { geminiLiveLanguages, systemLocales, withSpokenLanguage } from "../conversation/voice-languages";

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

const liveLanguages = createShortcutPreference<string>(
  "openbot:web-live-voice-languages",
  (stored) => stored ?? "",
  String,
  import.meta.hot,
);

export function webLiveLanguages(): readonly WhisperLanguage[] | null {
  const languages = liveLanguages.mode().split(",");
  return isPreferredVoiceLanguages(languages) ? languages : null;
}

export function setWebLiveLanguages(languages: readonly WhisperLanguage[]): void {
  liveLanguages.save(languages.join(","));
}

const spokenLiveLanguages = () => liveVoiceLanguages(null, webLiveLanguages(), systemLocales());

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

function webLiveText(hostText: string): string {
  if (hostText === sourceText("error.voice.live.timedOut")) return currentText().t("webClient.voice.liveTimedOut");
  if (hostText === sourceText("error.voice.live.unavailable"))
    return currentText().t("webClient.voice.liveUnavailable");
  return hostText;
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
    knowsNoLanguage: async () => hostTakesLanguages() && spokenLiveLanguages().length === 0,
    saveLanguage: async (language) => setWebLiveLanguages(withSpokenLanguage(language, webLiveLanguages())),
    startLive: async (input) => {
      const model = liveModel();
      const serverOfCall = callRequest();
      const session = await runTeamEffect(
        startLiveVoice(request(), {
          ...input,
          ...(model ? { model } : {}),
          ...(hostTakesLanguages() ? { languages: spokenLiveLanguages() } : {}),
        }).pipe(
          Effect.mapError(({ cause }) => {
            if (!(cause instanceof Error)) return cause;
            const text = webLiveText(cause.message);
            return text === cause.message ? cause : new Error(text);
          }),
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
            : { type: "ended", sessionId: event.sessionId, error: event.error && webLiveText(event.error) },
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
      runTeamEffect(
        startGeminiLiveVoice(request(), { languages: geminiLiveLanguages(spokenLiveLanguages()), ...input }).pipe(
          Effect.mapError((error) => error.cause),
        ),
      ),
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
