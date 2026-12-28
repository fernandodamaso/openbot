import type { MessagingConnection } from "@openbot/contracts/ipc";
import { connectionKind } from "@openbot/contracts/messaging-connections";
import { Typography } from "heroui-native";
import { useUniwind } from "uniwind";
import { CONNECTION_KIND_KEYS } from "@/features/servers/model/connectors";
import { SettingsGroupRow, SettingsRow } from "@/features/settings/components/settings-content";
import { SettingsSwitch } from "@/features/settings/components/settings-controls";
import { useText } from "@/shared/lib/text";

export function ConnectionStatusRows({
  connection,
  name,
  supportingText,
  disabled,
  onEnabledChange,
}: {
  connection: MessagingConnection;
  name: string;
  supportingText: string | undefined;
  disabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
}) {
  const { t } = useText();
  const { theme } = useUniwind();
  const kind = connectionKind(connection);
  return (
    <>
      <SettingsGroupRow>
        <SettingsRow
          disclosure={false}
          supportingText={supportingText}
          trailing={
            <Typography.Paragraph
              type="body-xs"
              className={kind === "attention" ? "text-warning-text" : "text-grouped-secondary"}
            >
              {t(CONNECTION_KIND_KEYS[kind])}
            </Typography.Paragraph>
          }
        >
          <Typography.Paragraph>{name}</Typography.Paragraph>
        </SettingsRow>
      </SettingsGroupRow>
      {kind === "live" || kind === "paused" ? (
        <SettingsGroupRow>
          <SettingsRow>
            <SettingsSwitch
              value={connection.enabled}
              disabled={disabled}
              label={t("mobile.server.connectors.answerMessages")}
              dark={theme === "dark"}
              onValueChange={onEnabledChange}
            />
          </SettingsRow>
        </SettingsGroupRow>
      ) : null}
    </>
  );
}
