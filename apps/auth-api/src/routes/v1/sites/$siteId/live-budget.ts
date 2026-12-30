import { isLiveCreditCap } from "@openbot/contracts/live-apps";
import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../../server/effect-runtime";
import { readJsonObject } from "../../../../server/json-body";
import {
  apiError,
  hostedSiteErrorResponse,
  json,
  requestHostedSiteScope,
  requestHostedSiteService,
  requestLiveAppCredits,
  requestUser,
} from "../../../../server/request-auth";

export const Route = createFileRoute("/v1/sites/$siteId/live-budget")({
  server: {
    handlers: {
      PATCH: ({ request, params }) =>
        runApiResponse(
          Effect.gen(function* () {
            const user = yield* requestUser(request);
            if (!user) return apiError(401, "unauthorized", "Sign in is required.");
            const scope = yield* requestHostedSiteScope(request, user.id);
            const body = yield* readJsonObject(request);
            const cap = body.liveCreditCap;
            if (!isLiveCreditCap(cap)) {
              return apiError(400, "invalid_live_credit_cap", "The monthly credit cap is invalid.");
            }
            const updated = yield* requestHostedSiteService().setLiveCreditCap(scope, params.siteId, cap);
            const usage = yield* requestLiveAppCredits()
              .paidCreditsForSites([updated.id])
              .pipe(Effect.orElseSucceed(() => new Map<string, number>()));
            return json({
              ...updated,
              liveCreditsUsed: usage.get(updated.id) ?? 0,
            });
          }),
          hostedSiteErrorResponse,
        ),
    },
  },
});
