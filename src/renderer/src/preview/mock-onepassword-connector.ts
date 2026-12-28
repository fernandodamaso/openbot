import {
  DISCONNECTED_ONEPASSWORD_CONNECTOR,
  type OnePasswordConnectorDesktopApi,
  type OnePasswordConnectorStatus,
  type OnePasswordSetup,
} from "@openbot/contracts/ipc";
import { createMockStatus } from "./mock-support";

const MOCK_INSTALL_MS = 1_500;
const MOCK_CONNECT_MS = 1_500;

const READY: OnePasswordSetup = { cli: "ready", cliVersion: "2.39.0", canInstall: true, appIntegration: true };

const CONNECTED: OnePasswordConnectorStatus = {
  ...DISCONNECTED_ONEPASSWORD_CONNECTOR,
  state: "connected",
  setup: READY,
  vaultNames: ["Shared with OpenBot"],
  loginCount: 3,
};

export function createMockOnePasswordConnector(): OnePasswordConnectorDesktopApi {
  const status = createMockStatus<OnePasswordConnectorStatus>({
    ...DISCONNECTED_ONEPASSWORD_CONNECTOR,
    setup: { cli: "missing", cliVersion: null, canInstall: true, appIntegration: null },
  });
  let appOpened = false;
  let attempt = 0;
  const disconnected = (): OnePasswordConnectorStatus => ({
    ...DISCONNECTED_ONEPASSWORD_CONNECTOR,
    setup: status.get().setup,
  });
  const api = {
    status: async () => status.get(),
    checkSetup: async () => {
      if (status.get().setup.cli !== "ready") return status.get();
      return status.set({ ...status.get(), setup: { ...status.get().setup, appIntegration: appOpened } });
    },
    installCli: async () => {
      status.set({ ...status.get(), error: null, setup: { ...status.get().setup, cli: "installing" } });
      await new Promise<void>((resolve) => setTimeout(resolve, MOCK_INSTALL_MS));
      return status.set({ ...status.get(), setup: { ...READY, appIntegration: appOpened } });
    },
    openApp: async () => {
      appOpened = true;
    },
    connect: async ({ accountId }) => {
      attempt += 1;
      const current = attempt;
      if (!accountId)
        return status.set({
          ...disconnected(),
          state: "choose-account",
          accounts: [
            { id: "personal", label: "ada@example.com (my.1password.com)" },
            { id: "work", label: "ada@example.org (example.1password.com)" },
          ],
        });
      status.set({ ...disconnected(), state: "connecting" });
      await new Promise<void>((resolve) => setTimeout(resolve, MOCK_CONNECT_MS));
      if (current !== attempt) return status.get();
      return status.set(CONNECTED);
    },
    connectWithToken: async (_token: string) => {
      attempt += 1;
      return status.set({ ...CONNECTED, setup: status.get().setup });
    },
    cancel: async () => {
      attempt += 1;
      return status.set(disconnected());
    },
    disconnect: async () => {
      attempt += 1;
      return status.set(disconnected());
    },
    onChanged: status.onChanged,
  } satisfies Omit<OnePasswordConnectorDesktopApi, `host${string}`>;
  return {
    ...api,
    hostStatus: api.status,
    hostConnectWithToken: ({ token }) => api.connectWithToken(token),
    hostDisconnect: api.disconnect,
  };
}
