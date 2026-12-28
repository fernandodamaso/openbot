import {
  WHATSAPP_AGENT_CONNECTOR_CAPABILITY,
  WHATSAPP_AGENT_CONNECTOR_ROUTES,
} from "@openbot/contracts/team-protocol/whatsapp-agent-connector-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import { parseConnectWhatsAppAgentInput, parseMessagingWorkspaceInput } from "../ipc/messaging-inputs";
import type { TeamApiConnectors } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { parsedInput, readJson, requireAdmin } from "./request-helpers";

const ROUTES: ReadonlySet<string> = new Set(Object.values(WHATSAPP_AGENT_CONNECTOR_ROUTES));

export async function routeWhatsAppAgentConnector(
  context: TeamApiRequestContext,
  connectors: TeamApiConnectors | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !ROUTES.has(url.pathname)) return "unmatched";
  if (!connectors || !capabilities.has(WHATSAPP_AGENT_CONNECTOR_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.connectorsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  const { messaging } = connectors;
  if (url.pathname === WHATSAPP_AGENT_CONNECTOR_ROUTES.overview) return json(200, messaging.whatsappAgentOverview());
  if (url.pathname === WHATSAPP_AGENT_CONNECTOR_ROUTES.connect) {
    const input = parsedInput(parseConnectWhatsAppAgentInput, body, "A WhatsApp request is invalid.");
    return json(200, await runCauseEffect(messaging.connectWhatsAppAgent(input)));
  }
  const { workspaceId } = parsedInput(parseMessagingWorkspaceInput, body, "A WhatsApp request is invalid.");
  await runCauseEffect(messaging.disconnectWhatsAppAgent(workspaceId));
  return json(200, {});
}
