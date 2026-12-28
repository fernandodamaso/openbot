import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../../server/effect-runtime";
import { marketplaceCardResponse } from "../../../../server/marketplace-cards";
import { marketplaceErrorResponse, requestAgentTemplates } from "../../../../server/request-auth";

export const Route = createFileRoute("/v1/agent-templates/$templateId/card")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runApiResponse(
          Effect.gen(function* () {
            return marketplaceCardResponse(yield* requestAgentTemplates().card(params.templateId, request.headers));
          }),
          marketplaceErrorResponse,
        ),
    },
  },
});
