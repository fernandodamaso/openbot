import { mobileBugReportFormUrl } from "@openbot/contracts/feedback";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { useSyncExternalStore } from "react";
import { Linking } from "react-native";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { supportLog } from "@/features/support/model/support-log";
import { phoneFeedback } from "@/features/support/model/support-log-capture";
import { useText } from "@/shared/lib/text";

const DISCORD_URL = "https://discord.openbot.run";
const SUPPORT_X_HANDLE = "@OpenBot_";
const SUPPORT_X_URL = "https://x.com/OpenBot_";

export function SupportSettingsScreen() {
  const { t } = useText();
  const entries = useSyncExternalStore(supportLog.subscribe, supportLog.entries);

  function open(url: string) {
    void Linking.openURL(url).catch((error: unknown) =>
      showFailureAlert(error, "other", t("mobile.settings.about.openFailed")),
    );
  }

  return (
    <SettingsContent>
      <SettingsSection title={t("mobile.settings.support.help")}>
        <SettingsRow onPress={() => open(DISCORD_URL)} supportingText={t("mobile.settings.support.discordHint")}>
          <Typography.Paragraph>{t("mobile.settings.support.discord")}</Typography.Paragraph>
        </SettingsRow>
        <SettingsRow onPress={() => open(mobileBugReportFormUrl({}, phoneFeedback()))}>
          <Typography.Paragraph>{t("mobile.settings.support.issues")}</Typography.Paragraph>
        </SettingsRow>
        <SettingsRow onPress={() => open(SUPPORT_X_URL)} supportingText={SUPPORT_X_HANDLE}>
          <Typography.Paragraph>{t("mobile.settings.support.message")}</Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection footer={t("mobile.settings.support.helpFooter")}>
        <SettingsRow
          onPress={() => router.push("/settings/support-log")}
          value={t("mobile.settings.support.events", { count: entries.length })}
        >
          <Typography.Paragraph>{t("mobile.settings.support.log")}</Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
    </SettingsContent>
  );
}
