import type { AgentService } from "../backend/agent-service";
import type { TeamApiLayeredVoice } from "./team-api/route-layered-voice";

type LayeredVoiceService = Pick<
  AgentService,
  "startLayeredVoice" | "askLayeredVoice" | "stopLayeredVoice" | "on" | "off"
>;

export function layeredVoiceHost(service: LayeredVoiceService): TeamApiLayeredVoice {
  return {
    start: (input, owner) => service.startLayeredVoice(input, owner),
    ask: (input, memberId) => service.askLayeredVoice(input, memberId),
    stop: (sessionId, memberId, finishesRequest) => service.stopLayeredVoice(sessionId, memberId, finishesRequest),
    subscribe: (listener) => {
      service.on("layeredVoice", listener);
      return () => service.off("layeredVoice", listener);
    },
  };
}
