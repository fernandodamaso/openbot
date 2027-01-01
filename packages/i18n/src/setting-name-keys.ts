import type { AppMessages } from "./messages/en/index";
import type { AppMobileMessages } from "./messages/en/mobile";

export const SETTING_NAME_KEYS = [
  "browser.profiles.title",
  "followUps.list",
  "followUps.title",
  "server.mcp.title",
  "server.rail.settings",
  "server.settings.agentDefaultsTitle",
  "server.settings.auditTitle",
  "server.settings.desktopTitle",
  "server.settings.experimentalTitle",
  "server.settings.generalTitle",
  "server.settings.hostedSitesTitle",
  "server.settings.importTitle",
  "server.settings.membersTitle",
  "server.settings.memoryTitle",
  "server.settings.personalityTitle",
  "server.settings.providersTitle",
  "server.settings.rolesTitle",
  "server.settings.routinesTitle",
  "server.settings.storageTitle",
  "server.settings.transferTitle",
  "server.settings.updatesTitle",
  "server.settings.vaultTitle",
  "settings.googleApps.title",
] as const satisfies readonly (keyof AppMessages)[];

export const PHONE_SETTING_NAME_KEYS = [
  "mobile.app.route.remoteDesktop",
  "mobile.server.drawer.serverSettings",
  "mobile.server.incomingMcp.title",
  "mobile.server.route.agents",
  "mobile.server.route.audit",
  "mobile.server.route.browserProfiles",
  "mobile.server.route.experimental",
  "mobile.server.route.googleApps",
  "mobile.server.route.personality",
  "mobile.server.route.roles",
  "mobile.server.settings.importAgents",
  "mobile.server.settings.members",
  "mobile.server.settings.providers",
  "mobile.server.settings.sites",
  "mobile.server.settings.storage",
  "mobile.server.settings.transfer",
  "mobile.server.settings.updates",
  "mobile.server.settings.vault",
] as const satisfies readonly (keyof AppMobileMessages)[];

export type SettingNameKey = (typeof SETTING_NAME_KEYS)[number];
export type PhoneSettingNameKey = (typeof PHONE_SETTING_NAME_KEYS)[number];
