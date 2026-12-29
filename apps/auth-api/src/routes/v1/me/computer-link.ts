import { sourceText } from "@openbot/i18n/source";
import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { sendComputerLinkEmail } from "../../../server/computer-link-email";
import { runApiResponse } from "../../../server/effect-runtime";
import {
  apiError,
  authErrorResponse,
  requestAuthService,
  requestComputerLinkEmailDelivery,
  requestUser,
} from "../../../server/request-auth";
import { requestSourceIp } from "../../../server/source-ip";

export const Route = createFileRoute("/v1/me/computer-link")({
  server: {
    handlers: {
      POST: ({ request }) =>
        runApiResponse(
          Effect.gen(function* () {
            const user = yield* requestUser(request);
            if (!user) return apiError(401, "unauthorized", sourceText("error.auth.signInRequired"));
            yield* sendComputerLinkEmail(
              { auth: requestAuthService(), delivery: requestComputerLinkEmailDelivery },
              user,
              requestSourceIp(request),
            );
            return new Response(null, { status: 204 });
          }),
          authErrorResponse,
        ),
    },
  },
});
