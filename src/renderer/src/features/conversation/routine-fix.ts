import type { RoutineFix, RoutinePausedMarkerModel } from "@openbot/ui/features/conversation/ChatActionMarker";
import type { TextValue } from "@openbot/ui/text";
import { actionToast } from "../../action-toast";
import { serverRoleCanAdminister } from "../servers/server-capabilities";
import type { ConversationProps } from "./conversation-types";
import type { AgentRoutinesApi } from "./routines-port";

type UpdateRoutine = AgentRoutinesApi["updateRoutine"];

export function createRoutineFix(
  props: Pick<
    ConversationProps,
    "server" | "runtime" | "agent" | "agentStatus" | "routines" | "availableRoutineIds" | "onSignInProvider"
  >,
  view: {
    channel: boolean;
    openRoutine: (routine: { routineId: string; name: string }) => void;
    text: TextValue;
  },
): (marker: RoutinePausedMarkerModel) => RoutineFix | undefined {
  const updateRoutine = (): UpdateRoutine | undefined => {
    if (props.runtime) return props.runtime.routines?.updateRoutine;
    const server = props.server;
    if (!server || !serverRoleCanAdminister(server)) return undefined;
    return (input) => window.openbot.agent.updateRoutine(input, server.id);
  };
  const signIn = (marker: RoutinePausedMarkerModel) => {
    const { onSignInProvider } = props;
    const provider = marker.provider;
    if (!onSignInProvider || !provider || provider === "opencode" || provider !== props.agent?.provider)
      return undefined;
    const signedOut = props.agentStatus.providers?.some(
      (candidate) => candidate.id === provider && candidate.state === "sign-in-required",
    );
    return signedOut ? () => void onSignInProvider(provider) : undefined;
  };
  const resume = (agentId: string, routineId: string) => {
    const update = updateRoutine();
    if (!update) return undefined;
    return () =>
      void update({ agentId, routineId, active: true }).catch((caught: unknown) => {
        actionToast.error(view.text.errorMessage(caught, view.text.t("routine.settings.resumeFailed")));
      });
  };
  return (marker) => {
    const agentId = props.agent?.id;
    if (view.channel || !agentId || !props.availableRoutineIds?.includes(marker.routineId)) return undefined;
    const routine = props.routines?.find((candidate) => candidate.id === marker.routineId);
    const open = () => view.openRoutine({ routineId: marker.routineId, name: routine?.name ?? "" });
    if (!routine || routine.active) return { action: "open", run: open };
    if (marker.action === "sign-in") {
      const run = signIn(marker);
      if (run) return { action: "sign-in", run };
    }
    if (marker.action === "sign-in" || marker.action === "resume") {
      const run = resume(agentId, marker.routineId);
      if (run) return { action: "resume", run };
    }
    return { action: marker.action === "change-model" ? "change-model" : "open", run: open };
  };
}
