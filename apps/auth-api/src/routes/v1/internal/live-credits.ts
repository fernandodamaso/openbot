import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../server/effect-runtime";
import { HostedSiteInputError } from "../../../server/hosted-site-contract";
import { readJsonObject } from "../../../server/json-body";
import { parseLiveAppCreditsChargeRequest } from "../../../server/live-app-credits";
import {
  apiError,
  creditMediaErrorResponse,
  hostedSiteErrorResponse,
  json,
  requestLiveAppCredits,
  requireLiveCreditsSecret,
} from "../../../server/request-auth";

export const Route = createFileRoute("/v1/internal/live-credits")({
  server: {
    handlers: {
      POST: ({ request }) =>
        runApiResponse(
          Effect.gen(function* () {
            if (!(yield* requireLiveCreditsSecret(request))) {
              return apiError(401, "unauthorized", "Internal authorization is required.");
            }
            const parsed = parseLiveAppCreditsChargeRequest(yield* readJsonObject(request));
            if (!parsed) return apiError(400, "invalid_request", "The live credits request is invalid.");
            return json(yield* requestLiveAppCredits().charge(parsed));
          }),
          (error) =>
            error instanceof HostedSiteInputError ? hostedSiteErrorResponse(error) : creditMediaErrorResponse(error),
        ),
    },
  },
});
