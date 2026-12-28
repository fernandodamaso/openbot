import { DISCONNECTED_LINK_ACCOUNT, type LinkAccountDesktopApi, type LinkAccountStatus } from "@openbot/contracts/ipc";
import { createMockStatus } from "./mock-support";

const MOCK_SIGN_IN_MS = 4_000;

export function createMockLinkAccount(): LinkAccountDesktopApi {
  const status = createMockStatus<LinkAccountStatus>(DISCONNECTED_LINK_ACCOUNT);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stopTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    status: async () => status.get(),
    connect: async () => {
      stopTimer();
      timer = setTimeout(() => {
        timer = null;
        status.set({ state: "connected", email: "jenny.rosen@example.com", error: null });
      }, MOCK_SIGN_IN_MS);
      return status.set({ ...DISCONNECTED_LINK_ACCOUNT, state: "pending" });
    },
    cancel: async () => {
      stopTimer();
      return status.set(DISCONNECTED_LINK_ACCOUNT);
    },
    disconnect: async () => {
      stopTimer();
      return status.set(DISCONNECTED_LINK_ACCOUNT);
    },
    onChanged: status.onChanged,
  };
}
