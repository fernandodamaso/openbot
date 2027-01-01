import {
  NEEDS_ME_NOTIFICATION_KINDS,
  NOTIFICATION_KINDS,
  type NotificationDevice,
  type NotificationException,
  type NotificationKind,
} from "@openbot/contracts/ipc";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import {
  choiceForKinds,
  type NotificationChoice,
  type NotificationPause,
  notificationMuteActive,
  notificationPauseEnd,
} from "@openbot/team-client/notification-rules";
import { Typography } from "heroui-native";
import { useUniwind } from "uniwind";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPicker, SettingsSwitch } from "@/features/settings/components/settings-controls";
import { type MobileText, useText } from "@/shared/lib/text";

const KIND_TEXT = {
  input: "mobile.settings.notificationRules.kind.input",
  approval: "mobile.settings.notificationRules.kind.approval",
  "sign-in": "mobile.settings.notificationRules.kind.signIn",
  browser: "mobile.settings.notificationRules.kind.browser",
  reply: "mobile.settings.notificationRules.kind.reply",
  failed: "mobile.settings.notificationRules.kind.failed",
  workflow: "mobile.settings.notificationRules.kind.workflow",
  channel: "mobile.settings.notificationRules.kind.channel",
  thread: "mobile.settings.notificationRules.kind.thread",
} as const satisfies Record<NotificationKind, MobileTextKey>;

export const NOTIFICATION_CHOICES = [
  "all",
  "needs-me",
  "nothing",
  "custom",
] as const satisfies readonly NotificationChoice[];

export const CHOICE_KEYS = {
  all: "mobile.settings.notifications.level.all",
  "needs-me": "mobile.settings.notifications.level.needsMe",
  nothing: "mobile.settings.notifications.level.nothing",
  custom: "mobile.settings.notificationRules.chooseKinds",
} as const satisfies Record<NotificationChoice, MobileTextKey>;

export const CHOICE_HINT_KEYS = {
  all: "mobile.settings.notificationRules.level.allHint",
  "needs-me": "mobile.settings.notificationRules.level.needsMeHint",
  nothing: "mobile.settings.notificationRules.level.nothingHint",
  custom: "mobile.settings.notificationRules.chooseKindsHint",
} as const satisfies Record<NotificationChoice, MobileTextKey>;

const DEVICE_KEYS = {
  computer: "mobile.settings.notificationRules.computer",
  phone: "mobile.settings.notificationRules.phone",
} as const satisfies Record<NotificationDevice, MobileTextKey>;

function muteEndText(until: number, format: MobileText["format"]): string {
  const end = new Date(until);
  return format.date(end, {
    ...(end.toDateString() === new Date().toDateString() ? {} : { weekday: "short" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

function pauseText(until: number | null, text: MobileText): string {
  return until === null
    ? text.t("mobile.settings.notificationRules.paused")
    : text.t("mobile.settings.notificationRules.pausedUntil", { time: muteEndText(until, text.format) });
}

export function kindCount(kinds: readonly NotificationKind[], text: MobileText): string {
  return text.t("mobile.settings.notificationRules.kindCount", {
    on: text.format.number(kinds.length),
    total: text.format.number(NOTIFICATION_KINDS.length),
  });
}

export function choiceSummary(kinds: readonly NotificationKind[], text: MobileText): string {
  const choice = choiceForKinds(kinds);
  return choice === "custom" ? kindCount(kinds, text) : text.t(CHOICE_KEYS[choice]);
}

function devicesSummary(exception: NotificationException, text: MobileText): string | null {
  const on = (["computer", "phone"] as const).filter((device) => exception.devices[device]);
  if (on.length === 2) return null;
  const [only] = on;
  return only
    ? text.t("mobile.settings.notificationRules.summary.onlyDevice", { device: text.t(DEVICE_KEYS[only]) })
    : text.t("mobile.settings.notificationRules.summary.noDevices");
}

export function exceptionSummary(
  exception: NotificationException,
  inherited: readonly NotificationKind[],
  now: number,
  text: MobileText,
): string {
  const state = notificationMuteActive(exception, now)
    ? pauseText(exception.mute?.until ?? null, text)
    : exception.level === "default"
      ? choiceSummary(inherited, text)
      : exception.level === "custom"
        ? choiceSummary(exception.kinds, text)
        : text.t(CHOICE_KEYS[exception.level]);
  const devices = devicesSummary(exception, text);
  return devices ? `${state} · ${devices}` : state;
}

export type PausePick = NotificationPause | "current" | "off";

export function NotificationPauseRow({
  until,
  enabled,
  label,
  onChange,
}: {
  until: number | null | undefined;
  enabled: boolean;
  label?: string;
  onChange: (until: number | null) => void;
}) {
  const text = useText();
  const { t } = text;
  const { theme } = useUniwind();
  const paused = until !== undefined;
  return (
    <SettingsRow
      trailing={
        <SettingsPicker<PausePick>
          value={paused ? "current" : "off"}
          options={[
            ...(paused
              ? [
                  {
                    value: "current" as const,
                    label:
                      until === null
                        ? t("mobile.settings.notificationRules.paused")
                        : t("mobile.settings.notifications.mute.until", { time: muteEndText(until, text.format) }),
                  },
                ]
              : []),
            { value: "off", label: t("mobile.settings.notifications.mute.off") },
            { value: "hour", label: t("mobile.settings.notifications.mute.for1Hour") },
            { value: "tomorrow", label: t("mobile.settings.notificationRules.mute.untilTomorrow") },
          ]}
          enabled={enabled}
          dark={theme === "dark"}
          label={label ?? t("mobile.settings.notificationRules.pause")}
          onChange={(pick) => {
            if (pick === "off") onChange(null);
            else if (pick !== "current") onChange(notificationPauseEnd(pick, Date.now()));
          }}
        />
      }
    >
      <Typography.Paragraph>{label ?? t("mobile.settings.notificationRules.pause")}</Typography.Paragraph>
    </SettingsRow>
  );
}

export function NotificationKindSections({
  kinds,
  disabled,
  onToggle,
}: {
  kinds: readonly NotificationKind[];
  disabled: boolean;
  onToggle: (kind: NotificationKind, on: boolean) => void;
}) {
  const { t } = useText();
  const { theme } = useUniwind();
  const row = (kind: NotificationKind) => (
    <SettingsRow key={kind}>
      <SettingsSwitch
        value={kinds.includes(kind)}
        disabled={disabled}
        label={t(KIND_TEXT[kind])}
        dark={theme === "dark"}
        onValueChange={(on) => onToggle(kind, on)}
      />
    </SettingsRow>
  );
  return (
    <>
      <SettingsSection title={t("mobile.settings.notificationRules.needsTitle")}>
        {NOTIFICATION_KINDS.filter((kind) => NEEDS_ME_NOTIFICATION_KINDS.includes(kind)).map(row)}
      </SettingsSection>
      <SettingsSection title={t("mobile.settings.notificationRules.updatesTitle")}>
        {NOTIFICATION_KINDS.filter((kind) => !NEEDS_ME_NOTIFICATION_KINDS.includes(kind)).map(row)}
      </SettingsSection>
    </>
  );
}

export function toggledKinds(kinds: readonly NotificationKind[], kind: NotificationKind, on: boolean) {
  return NOTIFICATION_KINDS.filter((candidate) => (candidate === kind ? on : kinds.includes(candidate)));
}
