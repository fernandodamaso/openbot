import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../server/effect-runtime";
import { parseHostedSiteUploadRequest, requireIdempotencyKey } from "../../../server/hosted-site-contract";
import { readJsonObject } from "../../../server/json-body";
import {
  apiError,
  hostedSiteErrorResponse,
  json,
  requestHostedSiteScope,
  requestHostedSiteService,
  requestLiveAppCredits,
  requestUser,
  requireSitePublishingEnabled,
} from "../../../server/request-auth";

export const Route = createFileRoute("/v1/sites/")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runApiResponse(
          Effect.gen(function* () {
            const user = yield* requestUser(request);
            if (!user) return apiError(401, "unauthorized", "Sign in is required.");
            const scope = yield* requestHostedSiteScope(request, user.id);
            const listed = yield* requestHostedSiteService().list(scope);
            const usage = yield* requestLiveAppCredits()
              .paidCreditsForSites(listed.sites.filter((site) => site.liveCreditCap).map((site) => site.id))
              .pipe(Effect.orElseSucceed(() => new Map<string, number>()));
            return json({
              ...listed,
              sites: listed.sites.map((site) => ({
                ...site,
                liveCreditsUsed: usage.get(site.id) ?? 0,
              })),
            });
          }),
          hostedSiteErrorResponse,
        ),
      POST: ({ request }) =>
        runApiResponse(
          Effect.gen(function* () {
            requireSitePublishingEnabled();
            const user = yield* requestUser(request);
            if (!user) return apiError(401, "unauthorized", "Sign in is required.");
            const scope = yield* requestHostedSiteScope(request, user.id);
            const input = parseHostedSiteUploadRequest(yield* readJsonObject(request));
            return json(
              yield* requestHostedSiteService().createUpload(scope, input, requireIdempotencyKey(request)),
              201,
            );
          }),
          hostedSiteErrorResponse,
        ),
    },
  },
});
