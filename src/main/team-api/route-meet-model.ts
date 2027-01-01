import {
  DEFAULT_MEET_MODEL_ID,
  type MeetModelId,
  type MeetModelSettings,
  parseMeetModelRequest,
} from "@openbot/contracts/ipc";
import {
  AGENT_MEET_COHERE_NANO_CAPABILITY,
  AGENT_MEET_MODEL_CAPABILITY,
  AGENT_MEET_TINYASR_CAPABILITY,
  MEET_MODEL_ROUTE,
} from "@openbot/contracts/team-protocol/agent-meet-model-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAgents } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin, validInput } from "./request-helpers";

const MODEL_CAPABILITIES: ReadonlyMap<MeetModelId, string> = new Map([
  ["tinyasr", AGENT_MEET_TINYASR_CAPABILITY],
  ["cohere-transcribe-2-nano", AGENT_MEET_COHERE_NANO_CAPABILITY],
]);

function forClient(settings: MeetModelSettings, capabilities: ReadonlySet<string>): MeetModelSettings {
  const known = (modelId: MeetModelId) => {
    const capability = MODEL_CAPABILITIES.get(modelId);
    return capability === undefined || capabilities.has(capability);
  };
  const available = settings.available.filter(known);
  const fallback = available[0] ?? DEFAULT_MEET_MODEL_ID;
  return {
    ...settings,
    modelId: known(settings.modelId) ? settings.modelId : fallback,
    defaultModelId: known(settings.defaultModelId) ? settings.defaultModelId : fallback,
    available,
  };
}

export async function routeMeetModel(context: TeamApiRequestContext, agents: TeamApiAgents): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || url.pathname !== MEET_MODEL_ROUTE) return "unmatched";
  requireAdmin(member);
  if (!agents.meetEnabled || !agents.meetModelSettings || !capabilities.has(AGENT_MEET_MODEL_CAPABILITY))
    throw new HttpError(400, sourceText("status.agent.meetDisabled"));
  const body = await readJson(request);
  const input = validInput(parseMeetModelRequest, body, sourceText("error.team.requestFailed"));
  const result = await runCauseEffect(agents.meetModelSettings(input)).catch((error: unknown) => {
    if (
      error instanceof Error &&
      [
        sourceText("status.agent.meetMissing"),
        sourceText("status.agent.meetModelUnavailable"),
        sourceText("status.agent.meetDisabled"),
      ].includes(error.message)
    )
      throw new HttpError(409, error.message);
    throw error;
  });
  return json(200, forClient(result, capabilities));
}
