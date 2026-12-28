import { decodeRoutineResultConnectionOptions, decodeRoutineResultDestinationAnswer } from "@openbot/contracts/ipc";
import {
  ROUTINE_RESULTS_CAPABILITY,
  ROUTINE_RESULTS_ROUTES,
} from "@openbot/contracts/team-protocol/routine-results-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { RoutineResultsHandle } from "../../backend/routine-results/routine-results";
import type { RemoteServerManager } from "../remote-server-manager";
import { capabilityPost } from "./capability-post";
import { type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import {
  parseResendRoutineResult,
  parseRoutineResultRoutine,
  parseSetRoutineResultDestination,
} from "./routine-result-inputs";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

interface RoutineResultIpcDependencies {
  routineResults: RoutineResultsHandle;
  remoteServers: Pick<RemoteServerManager, "request" | "supportsCapability">;
}

export function routineResultIpcHandlers({
  routineResults,
  remoteServers,
}: RoutineResultIpcDependencies): Pick<IpcGroupHandlers, "routineResults"> {
  const remote = capabilityPost(
    remoteServers,
    ROUTINE_RESULTS_CAPABILITY,
    sourceText("error.team.routineResultsUnsupported"),
  );
  return {
    routineResults: {
      options: scopedQueryHandler({
        local: () => Effect.runPromise(routineResults.options()),
        remote: (serverId) =>
          remote(serverId, ROUTINE_RESULTS_ROUTES.options, decodeRoutineResultConnectionOptions, {}),
      }),
      destination: scopedHandler(parseRoutineResultRoutine, {
        local: (input) => runCauseEffect(routineResults.destination(input)),
        remote: (input, serverId) =>
          remote(serverId, ROUTINE_RESULTS_ROUTES.destination, decodeRoutineResultDestinationAnswer, input),
      }),
      setDestination: scopedHandler(parseSetRoutineResultDestination, {
        local: (input) => runCauseEffect(routineResults.setDestination(input)),
        remote: (input, serverId) =>
          remote(serverId, ROUTINE_RESULTS_ROUTES.setDestination, decodeRoutineResultDestinationAnswer, input),
      }),
      deliveries: payloadHandler(parseRoutineResultRoutine, (input) =>
        runCauseEffect(routineResults.deliveries(input)),
      ),
      resend: payloadHandler(parseResendRoutineResult, (input) => runCauseEffect(routineResults.resend(input))),
    },
  };
}
