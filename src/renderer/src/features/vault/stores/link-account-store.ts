import { DISCONNECTED_LINK_ACCOUNT, type LinkAccountStatus } from "@openbot/contracts/ipc";
import { createStore } from "solid-js";

export function createLinkAccountStore() {
  const [state, setState] = createStore<{ status: LinkAccountStatus }>({ status: { ...DISCONNECTED_LINK_ACCOUNT } });
  let request = 0;

  const write = (status: LinkAccountStatus) =>
    setState((draft) => {
      draft.status.state = status.state;
      draft.status.email = status.email;
      draft.status.error = status.error;
    });

  const show = (status: LinkAccountStatus) => {
    request++;
    write(status);
  };

  return {
    state,
    refresh: async () => {
      const current = ++request;
      const status = await window.openbot.linkAccount.status();
      if (current === request) write(status);
    },
    subscribe: () => window.openbot.linkAccount.onChanged(show),
    connect: async () => show(await window.openbot.linkAccount.connect()),
    cancel: async () => show(await window.openbot.linkAccount.cancel()),
    disconnect: async () => show(await window.openbot.linkAccount.disconnect()),
  };
}

export type LinkAccountStore = ReturnType<typeof createLinkAccountStore>;
