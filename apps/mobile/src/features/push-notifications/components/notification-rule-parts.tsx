import {
  NEEDS_ME_NOTIFICATION_KINDS,
  NOTIFICATION_KINDS,
  type NotificationDevice,
  type NotificationException,
  type NotificationKind,
  type NotificationRuleLevel,
} from "@openbot/contracts/ipc";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { notificationMuteActive } from "@openbot/team-client/notification-rules";
import { useUniwind } from "uniwind";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsSwitch } from "@/features/settings/components/settings-controls";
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

export const RULE_LEVEL_KEYS = {
  default: "mobile.settings.notificationRules.level.default",
  all: "mobile.settings.notificationRules.level.all",
  "needs-me": "mobile.settings.notificationRules.level.needsMe",
  nothing: "mobile.settings.notificationRules.level.nothing",
  custom: "mobile.settings.notificationRules.level.custom",
} as const satisfies Record<NotificationRuleLevel, MobileTextKey>;

const DEVICE_KEYS = {
  computer: "mobile.settings.notificationRules.computer",
  phone: "mobile.settings.notificationRules.phone",
} as const satisfies Record<NotificationDevice, MobileTextKey>;

const SUMMARY_KIND_LIMIT = 3;
const SUMMARY_KIND_SHOWN = 2;

export function deviceLabel(device: NotificationDevice, text: MobileText): string {
  return text.t(DEVICE_KEYS[device]);
}

export function muteEndText(until: number, format: MobileText["format"]): string {
  const end = new Date(until);
  return format.date(end, {
    ...(end.toDateString() === new Date().toDateString() ? {} : { weekday: "short" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

function kindsSummary(kinds: readonly NotificationKind[], text: MobileText): string {
  const titles = NOTIFICATION_KINDS.filter((kind) => kinds.includes(kind)).map((kind) => text.t(KIND_TEXT[kind]));
  if (titles.length === 0) return text.t("mobile.settings.notificationRules.level.nothing");
  if (titles.length <= SUMMARY_KIND_LIMIT) return text.format.list(titles);
  return text.t("mobile.settings.notificationRules.summary.more", {
    kinds: text.format.list(titles.slice(0, SUMMARY_KIND_SHOWN)),
    more: text.format.number(titles.length - SUMMARY_KIND_SHOWN),
  });
}

function devicesSummary(exception: NotificationException, text: MobileText): string | null {
  const on = (["computer", "phone"] as const).filter((device) => exception.devices[device]);
  if (on.length === 2) return null;
  const [only] = on;
  return only
    ? text.t("mobile.settings.notificationRules.summary.onlyDevice", { device: deviceLabel(only, text) })
    : text.t("mobile.settings.notificationRules.summary.noDevices");
}

export function exceptionSummary(exception: NotificationException, now: number, text: MobileText): string | null {
  const parts: string[] = [];
  if (notificationMuteActive(exception, now)) {
    const until = exception.mute?.until ?? null;
    parts.push(
      until === null
        ? text.t("mobile.settings.notificationRules.summary.mutedForever")
        : text.t("mobile.settings.notificationRules.summary.mutedUntil", { time: muteEndText(until, text.format) }),
    );
  }
  if (exception.level === "custom") parts.push(kindsSummary(exception.kinds, text));
  else if (exception.level !== "default") parts.push(text.t(RULE_LEVEL_KEYS[exception.level]));
  if (exception.level !== "nothing") {
    const devices = devicesSummary(exception, text);
    if (devices) parts.push(devices);
  }
  return parts.length ? parts.join(" · ") : null;
}

export function NotificationKindSections({
  kinds,
  disabled,
  updatesFooter,
  onToggle,
}: {
  kinds: readonly NotificationKind[];
  disabled: boolean;
  updatesFooter?: string;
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
      <SettingsSection title={t("mobile.settings.notificationRules.updatesTitle")} footer={updatesFooter}>
        {NOTIFICATION_KINDS.filter((kind) => !NEEDS_ME_NOTIFICATION_KINDS.includes(kind)).map(row)}
      </SettingsSection>
    </>
  );
}

export function toggledKinds(kinds: readonly NotificationKind[], kind: NotificationKind, on: boolean) {
  return NOTIFICATION_KINDS.filter((candidate) => (candidate === kind ? on : kinds.includes(candidate)));
}
