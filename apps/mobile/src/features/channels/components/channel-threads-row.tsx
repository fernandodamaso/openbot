import { useNavigation } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import { SettingsRow } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { ListChecks } from "@/shared/ui/icons";
import { useChannelThreadSupport, useChannelThreads } from "./use-channel-threads";

const THREADS_ROUTE = "channel-threads";

export function ChannelThreadsRow({
  serverId,
  channelId,
  disabled,
}: {
  serverId: string;
  channelId: string;
  disabled: boolean;
}) {
  const { t, format } = useText();
  const sheetStack = useNavigation().getParent();
  const { supported } = useChannelThreadSupport(serverId);
  const open = useChannelThreads(serverId, channelId).filter((thread) => !thread.archived).length;
  if (!supported || !sheetStack) return null;
  return (
    <SettingsRow
      leading={<RowIcon icon={ListChecks} />}
      value={open > 0 ? format.number(open) : undefined}
      disabled={disabled}
      onPress={() => {
        void haptics.impact("soft");
        sheetStack.dispatch(StackActions.replace(THREADS_ROUTE, { serverId, channelId }));
      }}
    >
      <Typography.Paragraph>{t("mobile.app.route.threads")}</Typography.Paragraph>
    </SettingsRow>
  );
}
