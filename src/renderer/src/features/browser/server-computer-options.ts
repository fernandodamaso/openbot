import type { BrowserServerComputerOptions } from "@openbot/ui/features/browser/BrowserServerComputer";
import type { BrowserProfilesStore } from "./stores/browser-profiles-store";

export function serverComputerOptions(
  store: Pick<BrowserProfilesStore, "state" | "setServerComputer">,
  ownDesktop: boolean,
  onError: (error: unknown) => void,
): BrowserServerComputerOptions | undefined {
  const shown = store.state.serverComputer;
  if (!shown || (ownDesktop && shown.computer === null && store.state.sharing === undefined)) return undefined;
  const { computer } = shown;
  const stopped = computer?.mine === true && !computer.online && store.state.sharing === false;
  return {
    computer: stopped ? null : computer,
    canTurnOn: store.state.sharing !== undefined,
    onChange: async (on) => {
      try {
        await store.setServerComputer(on);
      } catch (error) {
        onError(error);
      }
    },
  };
}
