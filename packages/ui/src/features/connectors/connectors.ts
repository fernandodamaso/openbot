import { CONNECTOR_IDS, type ConnectorId } from "@openbot/contracts/ipc";
import { BITWARDEN_CONNECTOR_CAPABILITY } from "@openbot/contracts/team-protocol/bitwarden-connector-v1";
import { CONNECTORS_CAPABILITY } from "@openbot/contracts/team-protocol/connectors-v1";
import type { TeamCurrentCapability } from "@openbot/contracts/team-protocol/current";
import { ONEPASSWORD_CONNECTOR_CAPABILITY } from "@openbot/contracts/team-protocol/onepassword-connector-v1";
import { PASSWORD_MANAGERS_CAPABILITY } from "@openbot/contracts/team-protocol/password-managers-v1";
import { WHATSAPP_CONNECTOR_CAPABILITY } from "@openbot/contracts/team-protocol/whatsapp-connector-v1";

export const CONNECTORS: Readonly<Record<ConnectorId, TeamCurrentCapability>> = {
  slack: CONNECTORS_CAPABILITY,
  discord: CONNECTORS_CAPABILITY,
  telegram: CONNECTORS_CAPABILITY,
  whatsapp: WHATSAPP_CONNECTOR_CAPABILITY,
  github: CONNECTORS_CAPABILITY,
  onepassword: ONEPASSWORD_CONNECTOR_CAPABILITY,
  bitwarden: BITWARDEN_CONNECTOR_CAPABILITY,
  protonpass: PASSWORD_MANAGERS_CAPABILITY,
};

const CONNECTOR_ID_SET = new Set<string>(CONNECTOR_IDS);

export function isConnectorId(value: string): value is ConnectorId {
  return CONNECTOR_ID_SET.has(value);
}
