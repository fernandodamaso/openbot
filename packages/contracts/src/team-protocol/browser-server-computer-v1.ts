import { adminRoute, boolean, empty, fields, nullable, type OptionalRouteCodec, string } from "./admin-wire";

export const BROWSER_SERVER_COMPUTER_CAPABILITY = "browser-server-computer-v1";

export const BROWSER_SERVER_COMPUTER_ROUTES = {
  read: "/v1/admin/browser-server-computer",
  set: "/v1/admin/browser-server-computer/set",
} as const;

const state = fields({
  computer: nullable(fields({ memberId: string(255), name: nullable(string(255)), online: boolean, mine: boolean })),
});

export const BROWSER_SERVER_COMPUTER_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [BROWSER_SERVER_COMPUTER_ROUTES.read, adminRoute(empty, state)],
  [BROWSER_SERVER_COMPUTER_ROUTES.set, adminRoute(fields({ on: boolean }), state)],
]);
