import { isIdentifier } from "@openbot/contracts/ipc-bounded-values";
import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../../../../server/effect-runtime";
import { readJsonObject } from "../../../../../../server/json-body";
import {
  apiError,
  enforceMarketplaceMutationRateLimit,
  json,
  requestStudioExplore,
  requestUser,
  studioExploreErrorResponse,
} from "../../../../../../server/request-auth";

export const Route = createFileRoute("/v1/studio/explore/apps/$appId/remix")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        runApiResponse(
          Effect.gen(function* () {
            const user = yield* requestUser(request);
            if (!user) return apiError(401, "unauthorized", "Sign in is required.");
            yield* enforceMarketplaceMutationRateLimit("mutation", user.id);
            const value = yield* readJsonObject(request);
            if (!isIdentifier(value.receiptId)) {
              return apiError(400, "invalid_receipt", "A remix receipt is required.");
            }
            const result = yield* requestStudioExplore().recordRemix(user.id, params.appId, value.receiptId);
            return json(result);
          }),
          studioExploreErrorResponse,
        ),
    },
  },
});
