import {
  disconnectedPasswordManager,
  type OpenBotDesktopApi,
  type PasswordManagerId,
  type PasswordManagerStatus,
} from "@openbot/contracts/ipc";
import { createMockStatus } from "./mock-support";

type PasswordManagersApi = OpenBotDesktopApi["passwordManagers"];

const MOCK_SIGN_IN_MS = 2_500;
const MOCK_SETUP_MS = 1_500;
const MOCK_KEY_DAYS = 365;

const SIGN_IN_URL = "https://account.proton.me/authorize?app=proton-pass-cli";

function connected(manager: PasswordManagerId): PasswordManagerStatus {
  return {
    ...disconnectedPasswordManager(manager, ["browser", "key"]),
    state: "connected",
    vaultNames: ["Shared with OpenBot"],
    loginCount: 12,
    expiresAt: Date.now() + MOCK_KEY_DAYS * 24 * 60 * 60 * 1_000,
  };
}

export function createMockPasswordManagers(): PasswordManagersApi {
  const manager: PasswordManagerId = "protonpass";
  const status = createMockStatus(disconnectedPasswordManager(manager, ["browser", "key"]));
  let attempt = 0;
  const later = (current: number, ms: number, next: () => PasswordManagerStatus) => {
    setTimeout(() => {
      if (current === attempt) status.set(next());
    }, ms);
  };
  const reset = () => {
    attempt += 1;
    return status.set(disconnectedPasswordManager(manager, ["browser", "key"]));
  };
  const api = {
    list: async () => [status.get()],
    connect: async ({ method }) => {
      attempt += 1;
      const current = attempt;
      if (method.kind === "key") return status.set(connected(manager));
      const signingIn = { ...disconnectedPasswordManager(manager, ["browser", "key"]), state: "signing-in" as const };
      later(current, MOCK_SIGN_IN_MS, () => ({ ...signingIn, step: "setup" }));
      later(current, MOCK_SIGN_IN_MS + MOCK_SETUP_MS, () => connected(manager));
      return status.set({ ...signingIn, step: "browser", signInUrl: SIGN_IN_URL });
    },
    cancel: async () => reset(),
    disconnect: async () => reset(),
    openSignIn: async () => undefined,
    onChanged: status.onChanged,
  } satisfies Omit<PasswordManagersApi, `host${string}`>;
  return {
    ...api,
    hostList: () => api.list(),
    hostConnect: (input) => api.connect(input),
    hostCancel: () => api.cancel(),
    hostDisconnect: () => api.disconnect(),
    hostOpenSignIn: () => api.openSignIn(),
  };
}
