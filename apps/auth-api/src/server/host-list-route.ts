import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { runApiResponse } from "./effect-runtime";
import { settledHostD1At } from "./host-d1";
import { copiedHostList, copiedListResponse, hostListCopyNamespace, requestBookmarks } from "./host-list-copy";
import {
  apiError,
  json,
  remoteControlPlaneErrorResponse,
  requestRemoteControlPlane,
  requestUser,
} from "./request-auth";
import { requireWorkerBindings } from "./types";

export function hostListResponse(request: Request): Promise<Response> {
  return runApiResponse(
    Effect.gen(function* () {
      const user = yield* requestUser(request);
      if (!user) return apiError(401, "unauthorized", "Sign in is required.");
      const bindings = requireWorkerBindings(env);
      const copy = hostListCopyNamespace(bindings);
      const copied = copy
        ? yield* copiedHostList(copy, user, requestBookmarks(request), settledHostD1At(bindings))
        : null;
      if (copied !== null) return copiedListResponse(copied);
      return json(yield* requestRemoteControlPlane().listHostsWithTransfers(user));
    }),
    remoteControlPlaneErrorResponse,
  );
}
