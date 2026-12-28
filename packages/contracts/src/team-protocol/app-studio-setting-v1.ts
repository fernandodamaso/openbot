import { adminRoute, boolean, empty, fields, type OptionalRouteCodec } from "./admin-wire";

export const APP_STUDIO_SETTING_CAPABILITY = "app-studio-setting-v1";

export const APP_STUDIO_SETTING_ROUTES = {
  settings: "/v1/admin/host/app-studio",
  update: "/v1/admin/host/app-studio/update",
} as const;

const snapshot = fields({ enabled: boolean });

export const APP_STUDIO_SETTING_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [APP_STUDIO_SETTING_ROUTES.settings, adminRoute(empty, snapshot)],
  [APP_STUDIO_SETTING_ROUTES.update, adminRoute(snapshot, snapshot)],
]);
