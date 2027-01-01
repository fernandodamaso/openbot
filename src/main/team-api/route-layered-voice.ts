import {
  canAdministerServer,
  type LayeredVoiceAsk,
  type LayeredVoiceEvent,
  type LayeredVoiceSession,
  type LayeredVoiceStart,
} from "@openbot/contracts/ipc";
import {
  decodeLayeredVoiceAsk,
  decodeLayeredVoiceStart,
  decodeLayeredVoiceStop,
  LAYERED_VOICE_CAPABILITY,
  LAYERED_VOICE_EVENT,
  LAYERED_VOICE_ROUTES,
  LAYERED_VOICE_WIRE_LIMITS,
  type LayeredVoiceWireEvent,
} from "@openbot/contracts/team-protocol/layered-voice-v1";
import { sourceText } from "@openbot/i18n/source";
import type { Effect } from "effect";
import type { LiveVoiceOwner } from "../../backend/agent/live-voice";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAgents } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { memberSender, readJson, requireAgentLevel, userFacing, validInput } from "./request-helpers";
import type { TeamLiveVoiceSessions } from "./route-live-voice";

export interface TeamApiLayeredVoice {
  start(
    input: LayeredVoiceStart,
    owner: LiveVoiceOwner | null,
  ): Effect.Effect<LayeredVoiceSession, { readonly cause: unknown }>;
  ask(input: LayeredVoiceAsk, memberId: string | null): Effect.Effect<void, { readonly cause: unknown }>;
  stop(sessionId: string, memberId: string | null, finishesRequest: boolean): Effect.Effect<void>;
  subscribe(listener: (event: LayeredVoiceEvent, memberId: string | null) => void): () => void;
}

const ROUTES: ReadonlySet<string> = new Set(Object.values(LAYERED_VOICE_ROUTES));

export function layeredVoiceEventToWire(event: LayeredVoiceEvent): LayeredVoiceWireEvent {
  const { sessionId } = event;
  if (event.type === "ended")
    return {
      type: LAYERED_VOICE_EVENT,
      kind: "ended",
      sessionId,
      error: event.error === null ? null : event.error.slice(0, LAYERED_VOICE_WIRE_LIMITS.reason),
    };
  const { callId } = event;
  if (event.type === "ignored") return { type: LAYERED_VOICE_EVENT, kind: "ignored", sessionId, callId };
  const text = event.text.slice(0, LAYERED_VOICE_WIRE_LIMITS.text);
  if (event.type === "waiting") return { type: LAYERED_VOICE_EVENT, kind: "waiting", sessionId, callId, text };
  return {
    type: LAYERED_VOICE_EVENT,
    kind: "say",
    sessionId,
    callId,
    text,
    last: event.last,
    ...(event.onlyInSilence ? { onlyInSilence: true } : {}),
  };
}

export function layeredVoiceEventFromWire(event: LayeredVoiceWireEvent): LayeredVoiceEvent {
  const { sessionId } = event;
  if (event.kind === "ended") return { type: "ended", sessionId, error: event.error };
  const { callId } = event;
  if (event.kind === "ignored") return { type: "ignored", sessionId, callId };
  const { text } = event;
  if (event.kind === "waiting") return { type: "waiting", sessionId, callId, text };
  return {
    type: "say",
    sessionId,
    callId,
    text,
    last: event.last,
    ...(event.onlyInSilence ? { onlyInSilence: true } : {}),
  };
}

export interface LayeredVoiceRouteOptions {
  layeredVoice: TeamApiLayeredVoice | undefined;
  agents: Pick<TeamApiAgents, "listAgents">;
  hiddenAgentIds: ReadonlySet<string>;
  sessions: TeamLiveVoiceSessions;
  hasEventConnection(teamSessionId: string, memberId: string): boolean;
}

export async function routeLayeredVoice(
  context: TeamApiRequestContext,
  options: LayeredVoiceRouteOptions,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json, member, sessionId } = context;
  if (method !== "POST" || !ROUTES.has(url.pathname)) return "unmatched";
  const { layeredVoice } = options;
  if (!layeredVoice || !capabilities.has(LAYERED_VOICE_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.layeredVoiceUnsupported"));
  const body = await readJson(request);
  if (url.pathname === LAYERED_VOICE_ROUTES.stop) {
    const voiceSessionId = validInput(decodeLayeredVoiceStop, body, sourceText("error.team.requestFailed"));
    await runCauseEffect(layeredVoice.stop(voiceSessionId, member.id, true));
    return json(200, {});
  }
  if (url.pathname === LAYERED_VOICE_ROUTES.ask) {
    const input = validInput(decodeLayeredVoiceAsk, body, sourceText("error.team.requestFailed"));
    await userFacing(runCauseEffect(layeredVoice.ask(input, member.id)));
    return json(200, {});
  }
  const input = validInput(decodeLayeredVoiceStart, body, sourceText("error.team.requestFailed"));
  const { agentId } = input;
  if (options.hiddenAgentIds.has(agentId) || !options.agents.listAgents().some((agent) => agent.id === agentId))
    throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireAgentLevel(context, agentId, "chat");
  if (!options.hasEventConnection(sessionId, member.id))
    throw new HttpError(409, sourceText("error.voice.live.disconnected"));
  const session = await userFacing(
    runCauseEffect(
      layeredVoice.start(input, {
        memberId: member.id,
        sender: memberSender(member),
        privileged: canAdministerServer(member.role),
      }),
    ),
  );
  if (!options.hasEventConnection(sessionId, member.id)) {
    await runCauseEffect(layeredVoice.stop(session.sessionId, member.id, false));
    throw new HttpError(409, sourceText("error.voice.live.disconnected"));
  }
  options.sessions.add(session.sessionId, member.id, agentId, sessionId);
  return json(200, session);
}
