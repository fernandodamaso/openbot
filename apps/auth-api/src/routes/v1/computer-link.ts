import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../server/effect-runtime";
import { isSameOriginReportRequest } from "../../server/hosted-site-report-request";
import { readJsonObject } from "../../server/json-body";
import { apiError, authErrorResponse, requestVisitorComputerLinkServices } from "../../server/request-auth";
import { requestSourceIp } from "../../server/source-ip";
import { sendVisitorComputerLink } from "../../server/visitor-computer-link";

export const Route = createFileRoute("/v1/computer-link")({
  server: {
    handlers: {
      POST: ({ request }) =>
        runApiResponse(
          Effect.gen(function* () {
            if (!isSameOriginReportRequest(request)) {
              return apiError(403, "invalid_computer_link_origin", "Ask for the link on openbot.run.");
            }
            const body = yield* readJsonObject(request);
            yield* sendVisitorComputerLink(requestVisitorComputerLinkServices(), body, requestSourceIp(request));
            return new Response(null, { status: 204 });
          }),
          authErrorResponse,
        ),
    },
  },
});
