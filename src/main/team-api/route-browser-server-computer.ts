import { parseSetBrowserServerComputerInput } from "@openbot/contracts/ipc";
import { BROWSER_SERVER_COMPUTER_ROUTES } from "@openbot/contracts/team-protocol/browser-server-computer-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import { BrowserProfileRejectedError } from "../browser-profile-service";
import type { TeamApiBrowserProfiles } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { parsedInput, readJson, requireAdmin } from "./request-helpers";

export async function routeBrowserServerComputer(
  context: TeamApiRequestContext,
  profiles: TeamApiBrowserProfiles | undefined,
): Promise<RouteOutcome> {
  const { method, url, member, request, json } = context;
  const { read, set } = BROWSER_SERVER_COMPUTER_ROUTES;
  if (method !== "POST" || (url.pathname !== read && url.pathname !== set)) return "unmatched";
  if (!profiles) throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  if (url.pathname === read) return json(200, { computer: profiles.serverComputer(member.id) });
  const { on } = parsedInput(parseSetBrowserServerComputerInput, body, "Invalid browser computer request.");
  try {
    return json(200, {
      computer: await runCauseEffect(on ? profiles.useServerComputer(member.id) : profiles.stopServerComputer()),
    });
  } catch (error) {
    if (error instanceof BrowserProfileRejectedError) throw new HttpError(409, error.message);
    throw error;
  }
}
