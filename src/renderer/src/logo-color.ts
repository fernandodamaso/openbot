import {
  APP_LOGO_COLOR_HEX,
  APP_LOGO_EYE_HEX,
  type AppLogoColor,
  DEFAULT_APP_LOGO_COLOR,
} from "@openbot/contracts/ipc";
import { onSettled } from "solid-js";
import { appPort } from "./app-port";
import { optimisticChoice } from "./optimistic-choice";

function applyLogoColor(color: AppLogoColor): void {
  document.documentElement.style.setProperty("--openbot-logo-production", APP_LOGO_COLOR_HEX[color]);
  document.documentElement.style.setProperty("--openbot-logo-production-eye", APP_LOGO_EYE_HEX[color]);
}

export function syncLogoColor(): () => void {
  let active = true;
  const release = appPort()
    .getAppInfo()
    .then((info) => info.variant === "production")
    .catch(() => false);
  const apply = (color: AppLogoColor) => {
    void release.then((isRelease) => {
      if (active && isRelease) applyLogoColor(color);
    });
  };
  void appPort()
    .getAppLogoColorPreference()
    .then((preference) => apply(preference.color))
    .catch(() => undefined);
  const unsubscribe = appPort().onAppLogoColorPreference((preference) => apply(preference.color));
  return () => {
    active = false;
    unsubscribe();
    document.documentElement.style.removeProperty("--openbot-logo-production");
    document.documentElement.style.removeProperty("--openbot-logo-production-eye");
  };
}

export function useLogoColorChoice() {
  const choice = optimisticChoice<AppLogoColor>(DEFAULT_APP_LOGO_COLOR, (next) =>
    appPort()
      .setAppLogoColorPreference({ color: next })
      .then((preference) => preference.color),
  );

  onSettled(() => {
    void appPort()
      .getAppLogoColorPreference()
      .then((preference) => choice.confirm(preference.color))
      .catch(() => undefined);
    return appPort().onAppLogoColorPreference((preference) => choice.confirm(preference.color));
  });

  return { color: choice.value, changeColor: choice.change };
}
