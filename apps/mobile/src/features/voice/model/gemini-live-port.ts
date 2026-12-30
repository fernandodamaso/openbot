import type { GeminiLiveEvent } from "@openbot/contracts/ipc";
import type { GeminiLiveVoiceEvent } from "@openbot/contracts/team-protocol/gemini-live-voice-v1";
import { geminiLiveLanguages } from "@openbot/team-client/gemini-live-languages";
import type { GeminiLivePort } from "@openbot/team-client/gemini-live-session";

import { subscribeGeminiLiveEvents } from "@/features/workspace/model/gemini-live-events";
import type { MobileWorkspaceContextValue } from "@/features/workspace/model/workspace-types";
import { phoneLanguages } from "@/shared/lib/phone-languages";

type GeminiLiveRequests = Pick<MobileWorkspaceContextValue, "startGeminiLive" | "askGeminiLive" | "stopGeminiLive">;

function sessionEvent(event: GeminiLiveVoiceEvent): GeminiLiveEvent {
  if (event.kind === "ended") return { type: "ended", sessionId: event.sessionId, error: event.error };
  const { sessionId, callId, success, text, more } = event;
  return { type: "answer", sessionId, callId, success, text, ...(more ? { more } : {}) };
}

export function geminiLivePort(
  serverId: string,
  requests: () => GeminiLiveRequests,
  spokenLanguages: () => string[],
): GeminiLivePort {
  return {
    startGeminiLive: ({ agentId, languages }) =>
      requests().startGeminiLive(
        { agentId, languages: languages ?? geminiLiveLanguages(spokenLanguages(), phoneLanguages()) },
        serverId,
      ),
    askGeminiLive: (input) => requests().askGeminiLive(input, serverId),
    stopGeminiLive: ({ sessionId }) => requests().stopGeminiLive(sessionId, serverId),
    onGeminiLiveEvent: (listener) =>
      subscribeGeminiLiveEvents((from, event) => {
        if (from === serverId) listener(sessionEvent(event));
      }),
  };
}
