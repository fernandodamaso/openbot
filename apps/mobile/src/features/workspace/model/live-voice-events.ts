import type { LiveVoiceEvent } from "@openbot/contracts/team-protocol/live-voice-v1";
import { createListeners } from "@/shared/lib/listeners";

export const { subscribe: subscribeLiveVoiceEvents, notify: publishLiveVoiceEvent } =
  createListeners<[serverId: string, event: LiveVoiceEvent]>();
