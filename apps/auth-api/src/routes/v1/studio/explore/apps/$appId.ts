import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../../../server/effect-runtime";
import {
  apiError,
  enforceMarketplaceMutationRateLimit,
  json,
  publicMarketplaceJson,
  requestOptionalHostId,
  requestStudioExplore,
  requestUser,
  studioExploreErrorResponse,
} from "../../../../../server/request-auth";

export const Route = createFileRoute("/v1/studio/explore/apps/$appId")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runApiResponse(
          Effect.gen(function* () {
            const user = yield* requestUser(request);
            const app = yield* requestStudioExplore().get(params.appId, user?.id);
            if (!app) return apiError(404, "app_not_found", "The app was not found.");
            return user ? json(app) : publicMarketplaceJson(app);
          }),
          studioExploreErrorResponse,
        ),
      DELETE: ({ request, params }) =>
        runApiResponse(
          Effect.gen(function* () {
            const user = yield* requestUser(request);
            if (!user) return apiError(401, "unauthorized", "Sign in is required.");
            const serverId = yield* requestOptionalHostId(request);
            yield* enforceMarketplaceMutationRateLimit("mutation", user.id);
            yield* requestStudioExplore().unpublish(user.id, params.appId, serverId);
            return json({ deleted: true });
          }),
          studioExploreErrorResponse,
        ),
    },
  },
});
