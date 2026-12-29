import { parseStudioAppInput, readsStudioApp, type StudioAppInput } from "@openbot/contracts/studio-apps";
import { STUDIO_APPS_ROUTE } from "@openbot/contracts/team-protocol/studio-apps-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAgents } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { hasAgentLevel, memberSender, readJson, requireAgentLevel } from "./request-helpers";

export async function routeStudioApp(
  context: TeamApiRequestContext,
  agents: Pick<TeamApiAgents, "studioApp" | "listAgents">,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, request, json } = context;
  if (method !== "POST" || url.pathname !== STUDIO_APPS_ROUTE) return "unmatched";
  if (!agents.studioApp) throw new HttpError(400, sourceText("error.team.requestFailed"));
  const body = await readJson(request);
  let input: StudioAppInput;
  try {
    input = parseStudioAppInput(body);
  } catch {
    throw new HttpError(400, sourceText("error.team.requestFailed"));
  }
  const { agentId } = input;
  if (hiddenAgentIds.has(agentId) || !agents.listAgents().some((agent) => agent.id === agentId))
    throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireAgentLevel(context, agentId, "view");
  const canChange = hasAgentLevel(context, agentId, "chat");
  if (!canChange && (input.kind === "write" || input.kind === "answer")) return json(200, { kind: "unavailable" });
  if (!readsStudioApp(input)) requireAgentLevel(context, agentId, "chat");
  const result = await runCauseEffect(agents.studioApp(input, memberSender(context.member)));
  return json(200, result.kind === "overview" ? { ...result, canChange } : result);
}
