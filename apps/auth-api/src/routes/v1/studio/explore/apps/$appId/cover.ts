import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { matchesEtag } from "../../../../../../lib/etag";
import { runApiResponse } from "../../../../../../server/effect-runtime";
import { apiError, requestStudioExplore, studioExploreErrorResponse } from "../../../../../../server/request-auth";
import { UPLOADED_CONTENT_SECURITY_POLICY } from "../../../../../../server/uploaded-content-headers";

export const Route = createFileRoute("/v1/studio/explore/apps/$appId/cover")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        runApiResponse(
          Effect.gen(function* () {
            const cover = yield* requestStudioExplore().getCover(params.appId);
            if (!cover) return apiError(404, "cover_not_found", "The cover image was not found.");
            const headers = new Headers();
            const versioned = new URL(request.url).searchParams.has("v");
            headers.set("Content-Type", cover.contentType);
            headers.set(
              "Cache-Control",
              versioned ? "public, max-age=86400, immutable" : "public, max-age=300, stale-while-revalidate=3600",
            );
            headers.set("ETag", cover.etag);
            headers.set("X-Content-Type-Options", "nosniff");
            headers.set("Content-Security-Policy", UPLOADED_CONTENT_SECURITY_POLICY);
            if (matchesEtag(request.headers.get("If-None-Match"), cover.etag)) {
              yield* Effect.tryPromise(() => cover.body.cancel()).pipe(Effect.ignore);
              return new Response(null, { status: 304, headers });
            }
            return new Response(cover.body, { headers });
          }),
          studioExploreErrorResponse,
        ),
    },
  },
});
