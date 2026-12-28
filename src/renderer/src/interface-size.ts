import { type AppInterfaceSize, DEFAULT_APP_INTERFACE_SIZE } from "@openbot/contracts/ipc";
import { onSettled } from "solid-js";
import { appPort } from "./app-port";
import { optimisticChoice } from "./optimistic-choice";

function applyWindowButtonsScale(percent: AppInterfaceSize): void {
  document.documentElement.style.setProperty("--window-buttons-scale", String(Math.max(1, 100 / percent)));
}

export function syncWindowButtonsScale(): () => void {
  let changed = false;
  void appPort()
    .getAppInterfaceSizePreference()
    .then((preference) => {
      if (!changed) applyWindowButtonsScale(preference.percent);
    })
    .catch(() => undefined);
  return appPort().onAppInterfaceSizePreference((preference) => {
    changed = true;
    applyWindowButtonsScale(preference.percent);
  });
}

export function useInterfaceSizeChoice() {
  const choice = optimisticChoice<AppInterfaceSize>(DEFAULT_APP_INTERFACE_SIZE, (next) =>
    appPort()
      .setAppInterfaceSizePreference({ percent: next })
      .then((preference) => preference.percent),
  );

  onSettled(() => {
    void appPort()
      .getAppInterfaceSizePreference()
      .then((preference) => choice.confirm(preference.percent))
      .catch(() => undefined);
    return appPort().onAppInterfaceSizePreference((preference) => choice.confirm(preference.percent));
  });

  return { percent: choice.value, changePercent: choice.change };
}
