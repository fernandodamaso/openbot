import { isString } from "@openbot/contracts/runtime-values";
import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../../server/effect-runtime";
import { readJsonObject } from "../../../../server/json-body";
import {
  apiError,
  hostedSiteErrorResponse,
  json,
  requestHostedSiteService,
  requireOperationsAdmin,
} from "../../../../server/request-auth";

export const Route = createFileRoute("/v1/sites/admin/limits")({
  server: {
    handlers: {
      PUT: ({ request }) =>
        runApiResponse(
          Effect.gen(function* () {
            if (!(yield* requireOperationsAdmin(request))) {
              return apiError(401, "unauthorized", "Admin access is required.");
            }
            const body = yield* readJsonObject(request);
            const limit = body.siteLimit;
            if (isString(body.serverId) && body.serverId.trim()) {
              if (!isString(body.ownerUserId) || !body.ownerUserId.trim() || typeof limit !== "number") {
                return apiError(400, "invalid_request", "serverId, ownerUserId, and siteLimit are required.");
              }
              return json(
                yield* requestHostedSiteService().setServerSiteLimit(
                  body.serverId.trim(),
                  body.ownerUserId.trim(),
                  limit,
                ),
              );
            }
            if (!isString(body.userId) || !body.userId.trim()) {
              return apiError(400, "invalid_request", "userId or serverId is required.");
            }
            if (limit !== null && typeof limit !== "number") {
              return apiError(400, "invalid_request", "siteLimit must be a number or null.");
            }
            return json(yield* requestHostedSiteService().setAccountSiteLimit(body.userId.trim(), limit));
          }),
          hostedSiteErrorResponse,
        ),
    },
  },
});
