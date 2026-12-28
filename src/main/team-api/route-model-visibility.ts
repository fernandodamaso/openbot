import { parseProviderModelVisibilityChange, parseProviderModelVisibilityProvider } from "@openbot/contracts/ipc";
import {
  MODEL_VISIBILITY_KEPT_CAPABILITY,
  MODEL_VISIBILITY_KEPT_ROUTES,
} from "@openbot/contracts/team-protocol/model-visibility-kept-v1";
import {
  MODEL_VISIBILITY_CAPABILITY,
  MODEL_VISIBILITY_ROUTES,
} from "@openbot/contracts/team-protocol/model-visibility-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAdmin } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { parsedInput, readJson, requireAdmin } from "./request-helpers";

export async function routeModelVisibility(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method === "POST" && url.pathname === MODEL_VISIBILITY_KEPT_ROUTES.list) {
    const visibility = admin?.modelVisibility;
    if (!visibility || !capabilities.has(MODEL_VISIBILITY_KEPT_CAPABILITY))
      throw new HttpError(400, sourceText("error.team.modelVisibilityUnsupported"));
    return json(200, { models: await runCauseEffect(visibility.kept()) });
  }
  if (
    method !== "POST" ||
    (url.pathname !== MODEL_VISIBILITY_ROUTES.settings &&
      url.pathname !== MODEL_VISIBILITY_ROUTES.update &&
      url.pathname !== MODEL_VISIBILITY_ROUTES.listing)
  )
    return "unmatched";
  const visibility = admin?.modelVisibility;
  if (!visibility || !capabilities.has(MODEL_VISIBILITY_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.modelVisibilityUnsupported"));
  if (url.pathname === MODEL_VISIBILITY_ROUTES.listing)
    return json(200, { models: await runCauseEffect(visibility.listings()) });
  requireAdmin(member);
  const body = await readJson(request);
  if (url.pathname === MODEL_VISIBILITY_ROUTES.settings) {
    const provider = parsedInput(parseProviderModelVisibilityProvider, body.provider, "Invalid model list.");
    return json(200, await runCauseEffect(visibility.settings(provider)));
  }
  const change = parsedInput(parseProviderModelVisibilityChange, body, "Invalid model list.");
  return json(200, await runCauseEffect(visibility.set(change)));
}
