import { DEFAULT_WHATSAPP_FAILURE_NOTICES } from "@openbot/contracts/ipc";
import {
  WHATSAPP_FAILURE_NOTICES_CAPABILITY,
  WHATSAPP_FAILURE_NOTICES_ROUTES,
  WHATSAPP_NOTICE_LANGUAGE_CS_CAPABILITY,
  WHATSAPP_NOTICE_LANGUAGE_UZ_CAPABILITY,
} from "@openbot/contracts/team-protocol/whatsapp-failure-notices-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import { parseSetWhatsAppFailureNoticesInput } from "../ipc/messaging-inputs";
import type { TeamApiConnectors } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin, validInput } from "./request-helpers";

const ROUTES: ReadonlySet<string> = new Set(Object.values(WHATSAPP_FAILURE_NOTICES_ROUTES));

export async function routeWhatsAppFailureNotices(
  context: TeamApiRequestContext,
  connectors: TeamApiConnectors | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !ROUTES.has(url.pathname)) return "unmatched";
  if (!connectors || !capabilities.has(WHATSAPP_FAILURE_NOTICES_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.connectorsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  const { messaging } = connectors;
  const supportsUz = capabilities.has(WHATSAPP_NOTICE_LANGUAGE_UZ_CAPABILITY);
  const supportsCs = capabilities.has(WHATSAPP_NOTICE_LANGUAGE_CS_CAPABILITY);
  if (url.pathname === WHATSAPP_FAILURE_NOTICES_ROUTES.list)
    return json(200, {
      numbers: messaging.whatsappOverview().accounts.map((account) => {
        const failureNotices = account.failureNotices ?? DEFAULT_WHATSAPP_FAILURE_NOTICES;
        return {
          workspaceId: account.workspaceId,
          failureNotices:
            (!supportsUz && failureNotices.language === "uz") || (!supportsCs && failureNotices.language === "cs")
              ? { ...failureNotices, language: "system" }
              : failureNotices,
        };
      }),
    });
  const input = validInput(parseSetWhatsAppFailureNoticesInput, body, sourceText("error.team.requestFailed"));
  if (
    (!supportsUz && input.failureNotices.language === "uz") ||
    (!supportsCs && input.failureNotices.language === "cs")
  )
    throw new HttpError(400, sourceText("error.team.requestFailed"));
  await runCauseEffect(messaging.setWhatsAppFailureNotices(input.workspaceId, input.failureNotices));
  return json(200, {});
}
