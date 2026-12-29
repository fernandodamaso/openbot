import { router } from "expo-router";
import { Typography } from "heroui-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useUniwind } from "uniwind";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { deviceUnlockName } from "@/features/app-lock/components/app-lock-overlay";
import {
  confirmOwner,
  confirmWithDevice,
  turnOffAppLockPin,
  updateAppLockConfig,
  useAppLock,
} from "@/features/app-lock/model/app-lock";
import { appLockEnabled, LOCK_AFTER_OPTIONS_MS } from "@/features/app-lock/model/app-lock-storage";
import { type DeviceUnlockKind, deviceUnlockKind } from "@/features/app-lock/model/device-unlock";
import {
  SETTINGS_GAP,
  SettingsContent,
  SettingsGroupRow,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { SettingsPicker, SettingsSwitch } from "@/features/settings/components/settings-controls";
import { Disclosure } from "@/shared/components/disclosure";
import { type MobileText, useText } from "@/shared/lib/text";

function lockAfterLabel(ms: number, t: MobileText["t"]): string {
  if (ms === 0) return t("mobile.appLock.lockAfter.immediately");
  if (ms >= 3_600_000) return t("mobile.appLock.lockAfter.hours", { count: ms / 3_600_000 });
  return t("mobile.appLock.lockAfter.minutes", { count: ms / 60_000 });
}

export function AppLockSettingsScreen() {
  const { t } = useText();
  const { theme } = useUniwind();
  const dark = theme === "dark";
  const status = useAppLock((state) => state.status);
  const config = useAppLock((state) => state.config);
  const enabled = appLockEnabled(config);
  const [kind, setKind] = useState<DeviceUnlockKind | null>(null);
  const [saving, setSaving] = useState(false);
  const [changes, setChanges] = useState(0);
  const method = deviceUnlockName(kind, t);
  const disabled = status !== "ready" || saving;

  useEffect(() => {
    let active = true;
    void deviceUnlockKind().then((next) => {
      if (active) setKind(next);
    });
    return () => {
      active = false;
    };
  }, []);

  async function change(action: () => Promise<string | null | undefined>) {
    setSaving(true);
    try {
      if (!(await confirmOwner())) return;
      const failure = await action();
      if (failure) showFailureAlert(undefined, "settings", failure);
    } catch (cause) {
      showFailureAlert(cause, "settings", t("mobile.settings.saveFailed"));
    } finally {
      setSaving(false);
      setChanges((count) => count + 1);
    }
  }

  async function turnOnDeviceUnlock(): Promise<string | null> {
    const result = await confirmWithDevice(t("mobile.appLock.device.turnOnPrompt", { method }), t("common.cancel"));
    if (result === "success") {
      await updateAppLockConfig({ deviceUnlock: true });
      return null;
    }
    if (result === "unavailable") return t("mobile.appLock.device.unavailable");
    return result === "cancel" ? null : t("mobile.appLock.device.failed", { method });
  }

  const showsDeviceUnlock = Boolean(kind) || config.deviceUnlock;
  const changePin = (
    <Disclosure open={config.pin}>
      <SettingsGroupRow>
        <SettingsRow
          disabled={disabled}
          onPress={() =>
            void change(async () => {
              router.push("/settings/app-lock-pin");
              return null;
            })
          }
        >
          <Typography.Paragraph>{t("mobile.appLock.changePin")}</Typography.Paragraph>
        </SettingsRow>
      </SettingsGroupRow>
    </Disclosure>
  );

  return (
    <SettingsContent>
      <SettingsSection
        title={t("mobile.appLock.methods.title")}
        footer={
          enabled
            ? undefined
            : kind
              ? t("mobile.appLock.methods.footer", { method })
              : t("mobile.appLock.methods.footerPinOnly")
        }
      >
        <View>
          <SettingsRow>
            <SettingsSwitch
              value={config.pin}
              disabled={disabled}
              label={t("mobile.appLock.method.pin")}
              dark={dark}
              onValueChange={(next) =>
                void change(async () => {
                  if (next) router.push("/settings/app-lock-pin");
                  else await turnOffAppLockPin();
                  return null;
                })
              }
            />
          </SettingsRow>
          {showsDeviceUnlock ? null : changePin}
        </View>
        {showsDeviceUnlock ? (
          <View>
            <SettingsRow>
              <SettingsSwitch
                value={config.deviceUnlock}
                disabled={disabled}
                label={method}
                dark={dark}
                onValueChange={(next) =>
                  void change(async () => {
                    if (next) return turnOnDeviceUnlock();
                    await updateAppLockConfig({ deviceUnlock: false });
                    return null;
                  })
                }
              />
            </SettingsRow>
            {changePin}
          </View>
        ) : null}
      </SettingsSection>
      <Disclosure open={enabled} gap={SETTINGS_GAP}>
        <SettingsSection>
          <SettingsRow
            trailing={
              <SettingsPicker<number>
                key={changes}
                value={config.lockAfterMs}
                options={LOCK_AFTER_OPTIONS_MS.map((ms) => ({ value: ms, label: lockAfterLabel(ms, t) }))}
                enabled={!disabled}
                dark={dark}
                label={t("mobile.appLock.lockAfter.title")}
                onChange={(lockAfterMs) => {
                  if (config.lockAfterMs === lockAfterMs) return;
                  void change(async () => {
                    await updateAppLockConfig({ lockAfterMs });
                    return null;
                  });
                }}
              />
            }
          >
            <Typography.Paragraph>{t("mobile.appLock.lockAfter.title")}</Typography.Paragraph>
          </SettingsRow>
          <SettingsRow>
            <SettingsSwitch
              value={config.lockWithPhone}
              disabled={disabled}
              label={t("mobile.appLock.lockWithPhone")}
              dark={dark}
              onValueChange={(next) =>
                void change(async () => {
                  await updateAppLockConfig({ lockWithPhone: next });
                  return null;
                })
              }
            />
          </SettingsRow>
        </SettingsSection>
      </Disclosure>
    </SettingsContent>
  );
}
