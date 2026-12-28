import {
  type BitwardenConnectorStatus,
  DISCONNECTED_BITWARDEN_CONNECTOR,
  type OpenBotDesktopApi,
} from "@openbot/contracts/ipc";
import { createMockStatus } from "./mock-support";

export function createMockBitwardenConnector(): OpenBotDesktopApi["bitwardenConnector"] {
  const status = createMockStatus<BitwardenConnectorStatus>(DISCONNECTED_BITWARDEN_CONNECTOR);
  let host: BitwardenConnectorStatus = DISCONNECTED_BITWARDEN_CONNECTOR;
  return {
    status: async () => status.get(),
    connect: async () => status.set({ ...DISCONNECTED_BITWARDEN_CONNECTOR, connected: true }),
    disconnect: async () => status.set(DISCONNECTED_BITWARDEN_CONNECTOR),
    onChanged: status.onChanged,
    hostStatus: async () => host,
    hostConnect: async ({ serverUrl }) => {
      host = { ...DISCONNECTED_BITWARDEN_CONNECTOR, connected: true, serverUrl };
      return host;
    },
    hostDisconnect: async () => {
      host = DISCONNECTED_BITWARDEN_CONNECTOR;
      return host;
    },
  };
}
