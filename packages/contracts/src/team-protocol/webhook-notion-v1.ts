import { adminRoute, fields, identifier, type OptionalRouteCodec, oneOf, string } from "./admin-wire";
import { routineOwner } from "./events-v1";

export const WEBHOOK_NOTION_ROUTES = {
  verify: "/v1/admin/events/routines/notion-verify",
} as const;

export const WEBHOOK_NOTION_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    WEBHOOK_NOTION_ROUTES.verify,
    adminRoute(
      fields({ id: identifier, owner: routineOwner, action: oneOf("start", "poll", "cancel") }),
      fields({ state: oneOf("idle", "waiting", "ready") }, { expiresAt: string(64), token: string(1024) }),
    ),
  ],
]);
