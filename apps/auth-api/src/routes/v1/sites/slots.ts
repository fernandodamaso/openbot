import { parseBuyHostedSiteSlots } from "@openbot/contracts/hosted-sites";
import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../server/effect-runtime";
import { HostedSiteInputError } from "../../../server/hosted-site-contract";
import { readJsonObject } from "../../../server/json-body";
import {
  apiError,
  creditMediaErrorResponse,
  hostedSiteErrorResponse,
  json,
  requestHostedSiteScope,
  requestLiveAppCredits,
  requestUser,
} from "../../../server/request-auth";

export const Route = createFileRoute("/v1/sites/slots")({
  server: {
    handlers: {
      POST: ({ request }) =>
        runApiResponse(
          Effect.gen(function* () {
            const user = yield* requestUser(request);
            if (!user) return apiError(401, "unauthorized", "Sign in is required.");
            const body = yield* readJsonObject(request);
            const purchase = yield* Effect.try({
              try: () => parseBuyHostedSiteSlots(body),
              catch: () => new HostedSiteInputError(400, "invalid_request", "The site slot request is invalid."),
            });
            const scope = yield* requestHostedSiteScope(request, user.id);
            return json(yield* requestLiveAppCredits().buySiteSlots(scope, purchase));
          }),
          (error) =>
            error instanceof HostedSiteInputError ? hostedSiteErrorResponse(error) : creditMediaErrorResponse(error),
        ),
    },
  },
});
