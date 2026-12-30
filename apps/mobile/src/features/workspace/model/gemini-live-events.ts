import type { GeminiLiveVoiceEvent } from "@openbot/contracts/team-protocol/gemini-live-voice-v1";
import { createListeners } from "@/shared/lib/listeners";

export const { subscribe: subscribeGeminiLiveEvents, notify: publishGeminiLiveEvent } =
  createListeners<[serverId: string, event: GeminiLiveVoiceEvent]>();
