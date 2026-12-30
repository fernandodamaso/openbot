import { parseBuyHostedSiteSlots } from "@openbot/contracts/hosted-sites";
import { isLiveCreditCap } from "@openbot/contracts/live-apps";
import { HOSTED_SITES_CAPABILITY, HOSTED_SITES_ROUTES } from "@openbot/contracts/team-protocol/hosted-sites-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiHostedSites } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin, stringField, validInput } from "./request-helpers";

export async function routeHostedSites(
  context: TeamApiRequestContext,
  hostedSites: TeamApiHostedSites | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const list = method === "POST" && url.pathname === HOSTED_SITES_ROUTES.list;
  const remove = method === "POST" && url.pathname === HOSTED_SITES_ROUTES.remove;
  const liveBudget = method === "POST" && url.pathname === HOSTED_SITES_ROUTES.liveBudget;
  const buySlots = method === "POST" && url.pathname === HOSTED_SITES_ROUTES.buySlots;
  if (!list && !remove && !liveBudget && !buySlots) return "unmatched";
  if (!hostedSites || !capabilities.has(HOSTED_SITES_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.hostedSitesUnsupported"));
  if (remove || liveBudget || buySlots) requireAdmin(member);
  const body = await readJson(request);
  try {
    if (list) return json(200, await runCauseEffect(hostedSites.listServerSites()));
    if (remove) {
      await runCauseEffect(hostedSites.deleteServerSite(stringField(body, "siteId")));
      return json(200, {});
    }
    if (liveBudget) {
      const cap = body.liveCreditCap;
      if (!isLiveCreditCap(cap)) throw new HttpError(400, "Invalid monthly credit cap.");
      return json(200, await runCauseEffect(hostedSites.setServerLiveCreditCap(stringField(body, "siteId"), cap)));
    }
    const purchase = validInput(parseBuyHostedSiteSlots, body, "Invalid site slot request.");
    return json(200, await runCauseEffect(hostedSites.buySiteSlots(purchase)));
  } catch (error) {
    if (error instanceof Error && !(error instanceof HttpError)) throw new HttpError(409, error.message);
    throw error;
  }
}
