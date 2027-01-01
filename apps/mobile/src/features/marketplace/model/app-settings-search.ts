import type { MobileTextKey, MobileTranslate } from "@openbot/i18n/mobile";
import type { MobileConnectorId } from "@/features/servers/model/connectors";
import type { YourApp } from "./your-apps";

const MAX_HITS = 6;

const CONNECTOR_SETTINGS: Partial<Record<MobileConnectorId, readonly MobileTextKey[]>> = {
  whatsapp: [
    "mobile.server.connectors.answerMessages",
    "mobile.server.connectors.whatsapp.whoCanWrite",
    "mobile.server.connectors.whatsapp.addContact",
    "mobile.server.connectors.whatsapp.addGroup",
    "mobile.server.connectors.whatsapp.whoAnswers",
  ],
  slack: ["mobile.server.connectors.answerMessages", "mobile.server.connectors.slack.orchestratorTitle"],
  discord: ["mobile.server.connectors.answerMessages", "mobile.server.connectors.discord.orchestratorTitle"],
  telegram: ["mobile.server.connectors.answerMessages", "mobile.server.connectors.telegram.orchestratorTitle"],
};

const MCP_SETTINGS: readonly MobileTextKey[] = ["mobile.server.mcp.enabledLabel"];

function settingKeys(listing: YourApp["listing"]): readonly MobileTextKey[] {
  if (listing.source === "connector") return CONNECTOR_SETTINGS[listing.connector] ?? [];
  return listing.source === "x" ? [] : MCP_SETTINGS;
}

export interface AppSettingHit {
  id: string;
  label: string;
  app: YourApp;
}

export function findAppSettings(apps: readonly YourApp[], search: string, t: MobileTranslate): AppSettingHit[] {
  const words = search.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return [];
  return apps
    .flatMap((app) => {
      const { listing } = app;
      const keys = settingKeys(listing);
      const name = listing.name.toLocaleLowerCase();
      return keys.flatMap((key): AppSettingHit[] => {
        const label = t(key);
        const text = label.toLocaleLowerCase();
        const rest = words.filter((word) => !name.includes(word));
        return rest.length > 0 && rest.every((word) => text.includes(word))
          ? [{ id: `${listing.id}:${key}`, label, app }]
          : [];
      });
    })
    .slice(0, MAX_HITS);
}
