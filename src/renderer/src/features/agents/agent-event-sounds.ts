import type { AgentEvent, TeamRealtimeEvent } from "@openbot/contracts/ipc";
import { TeammateQuestionHold } from "@openbot/team-client/teammate-question-hold";
import { onCleanup } from "solid-js";
import { playActionSound } from "../../action-sounds";

export function createAgentEventSounds(
  notifies: (agentId: string) => boolean,
): (event: AgentEvent | TeamRealtimeEvent) => void {
  const teammateQuestions = new TeammateQuestionHold();
  onCleanup(() => teammateQuestions.clear());
  const askedRequests = new Map<string, string>();
  const ask = (agentId: string, request: string) => {
    if (askedRequests.get(agentId) === request) return;
    askedRequests.set(agentId, request);
    if (notifies(agentId)) playActionSound("attention");
  };
  const askQuestion = ({ agentId, turnId, requestId }: Extract<AgentEvent, { type: "prompt" }>) =>
    ask(agentId, `prompt:${turnId}:${requestId}`);
  return (event) => {
    switch (event.type) {
      case "approval":
        ask(event.approval.agentId, `approval:${event.approval.turnId}:${event.approval.requestId}`);
        return;
      case "prompt":
        if (!teammateQuestions.holds("", event, askQuestion)) askQuestion(event);
        return;
      case "agent-input-resolved":
        teammateQuestions.holds("", event, askQuestion);
        return;
      case "runtime-snapshot":
        teammateQuestions.synced("", event.snapshot);
        return;
      case "browser-takeover-requested":
        ask(event.request.agentId, `browser:${event.request.turnId}:${event.request.requestId}`);
        return;
      case "turn-completed":
        if (
          event.status === "failed" &&
          event.origin !== "routine" &&
          event.origin !== "agent" &&
          notifies(event.agentId)
        ) {
          playActionSound("error");
        }
        return;
    }
  };
}
