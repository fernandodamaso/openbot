import type { ServerNotificationLevel } from "@openbot/contracts/ipc";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { useIsFocused } from "expo-router";
import { useMinuteClock } from "@/features/dashboard/model/card-age";
import { NotificationPauseRow } from "@/features/push-notifications/components/notification-rule-parts";
import {
  mutedUntil,
  saveServerNotificationSetting,
  serverNotificationSetting,
  usePushNotificationPreference,
} from "@/features/settings/model/push-notifications";
import { haptics } from "@/shared/lib/haptics";
import type { SaveFailure } from "@/shared/lib/save-failure";
import { currentText } from "@/shared/lib/text";

export const NOTIFICATION_LEVEL_KEYS = {
  all: "mobile.settings.notifications.level.all",
  "needs-me": "mobile.settings.notifications.level.needsMe",
  nothing: "mobile.settings.notifications.level.nothing",
} as const satisfies Record<ServerNotificationLevel, MobileTextKey>;

export function ServerMuteRow({
  serverId,
  enabled,
  label,
  onError,
}: {
  serverId: string;
  enabled: boolean;
  label?: string;
  onError: (failure: SaveFailure | null) => void;
}) {
  const preference = usePushNotificationPreference();
  const now = useMinuteClock(useIsFocused());
  const until = mutedUntil(serverNotificationSetting(preference, serverId), now);

  function save(end: number | null) {
    onError(null);
    void haptics.selection();
    void saveServerNotificationSetting(serverId, { mute: end === null ? null : { until: end } }).catch(
      (cause: unknown) => {
        onError({ message: currentText().t("mobile.settings.saveFailed"), cause });
        void haptics.notification("error");
      },
    );
  }

  return (
    <NotificationPauseRow
      until={until === null ? undefined : until === Number.POSITIVE_INFINITY ? null : until}
      enabled={enabled}
      label={label}
      onChange={save}
    />
  );
}
