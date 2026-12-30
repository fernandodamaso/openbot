import {
  type ClientSideConnection,
  type ContentBlock,
  type InitializeResponse,
  RequestError,
} from "@agentclientprotocol/sdk";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Result } from "effect";
import { getString, isRecord } from "./protocol";
import { providerCall, providerFailure } from "./provider-client-effects";

const STEER_METHOD = "_session/steering";

const NO_RUNNING_TURN = "promptRequired";

const REFUSED_PICTURE: ContentBlock = { type: "image", mimeType: "image/png", data: "" };

export function acpSessionSteers(initialization: InitializeResponse): boolean {
  const steering = isRecord(initialization._meta) ? initialization._meta.steering : null;
  return isRecord(steering) && steering.supported === true;
}

export const steerAcpSession = Effect.fn("Acp.steerSession")(function* (
  connection: ClientSideConnection,
  message: { sessionId: string; blocks: ContentBlock[] },
) {
  const answer = yield* providerCall(() =>
    connection.extMethod(STEER_METHOD, { sessionId: message.sessionId, prompt: message.blocks }),
  );
  if (getString(answer, "outcome") === NO_RUNNING_TURN)
    return yield* providerFailure(new Error(sourceText("error.backend.steerTurnChanged")));
});

const probeTurn = (connection: ClientSideConnection, sessionId: string) =>
  providerCall(() => connection.extMethod(STEER_METHOD, { sessionId, prompt: [REFUSED_PICTURE] }));

export const acpSessionIsIdle = Effect.fn("Acp.sessionIsIdle")(function* (
  connection: ClientSideConnection,
  sessionId: string,
) {
  return getString(yield* probeTurn(connection, sessionId), "outcome") === NO_RUNNING_TURN;
});

export const acpSessionRunsTurn = Effect.fn("Acp.sessionRunsTurn")(function* (
  connection: ClientSideConnection,
  sessionId: string,
) {
  const answer = yield* Effect.result(probeTurn(connection, sessionId));
  if (Result.isSuccess(answer)) return false;
  const refusal = answer.failure.cause;
  return refusal instanceof RequestError && isRecord(refusal.data) && refusal.data.field === "prompt";
});
