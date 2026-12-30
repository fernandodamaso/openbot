import {
  HOSTED_SITE_OPEN_END_HEADER,
  HOSTED_SITE_RELEASE_ON_FAILURE_HEADER,
  legacyHostedSiteExpiry,
} from "@openbot/contracts/hosted-sites";
import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../../../server/effect-runtime";
import { requireIdempotencyKey } from "../../../../../server/hosted-site-contract";
import {
  apiError,
  hostedSiteErrorResponse,
  json,
  requestHostedSiteService,
  requestUser,
  requireSitePublishingEnabled,
} from "../../../../../server/request-auth";

export const Route = createFileRoute("/v1/sites/uploads/$uploadId/activate")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        runApiResponse(
          Effect.gen(function* () {
            requireSitePublishingEnabled();
            const user = yield* requestUser(request);
            if (!user) return apiError(401, "unauthorized", "Sign in is required.");
            const site = yield* requestHostedSiteService().activate(
              user.id,
              params.uploadId,
              requireIdempotencyKey(request),
              request.headers.get(HOSTED_SITE_RELEASE_ON_FAILURE_HEADER),
            );
            const knowsOpenEnd = request.headers.has(HOSTED_SITE_OPEN_END_HEADER);
            return json(
              knowsOpenEnd || site.expiresAt !== null
                ? site
                : { ...site, expiresAt: new Date(legacyHostedSiteExpiry(Date.now())).toISOString() },
            );
          }),
          hostedSiteErrorResponse,
        ),
    },
  },
});
