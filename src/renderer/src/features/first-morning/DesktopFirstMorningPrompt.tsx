import { runsOnThisComputer } from "@openbot/ui/features/servers/ServerRail";
import { createEffect, createSignal, untrack } from "solid-js";
import { useAuth } from "../account/account-context";
import { useSettings } from "../settings/settings-context";
import { FirstMorningPrompt } from "./FirstMorningPrompt";
import type { FirstMorningController } from "./first-morning-controller";

export function DesktopFirstMorningPrompt(props: { morning: FirstMorningController }) {
  const auth = useAuth();
  const settings = useSettings();
  const [phoneMissing, setPhoneMissing] = createSignal(false);

  createEffect(
    () => {
      const server = props.morning.server();
      const pairs = server?.kind === "local" || server?.mobileConnectAvailable === true;
      return server && pairs && !settings.appSettingsOpen() ? server.id : undefined;
    },
    (serverId) => {
      if (serverId === undefined) return;
      let current = true;
      auth.listMobileConnectedDevices(serverId, runsOnThisComputer(untrack(props.morning.server))).then(
        (devices) => {
          if (current) setPhoneMissing(devices.length === 0);
        },
        () => {
          if (current) setPhoneMissing(true);
        },
      );
      return () => {
        current = false;
      };
    },
  );

  const canKeepAwake = () =>
    runsOnThisComputer(props.morning.server()) && settings.generalSettings().keepAwake === false;

  return (
    <FirstMorningPrompt
      morning={props.morning}
      onKeepAwake={canKeepAwake() ? () => void settings.turnOnKeepAwake() : undefined}
      onConnectPhone={
        phoneMissing()
          ? () => settings.openAppSettingRow("mobile-connect", "settings.mobileConnect.phones.title")
          : undefined
      }
    />
  );
}
