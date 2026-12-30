import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Typography } from "heroui-native";
import { useState } from "react";
import { showFailureAlert, showWarningAlert } from "@/features/analytics/failure-reports";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { refreshPhoneNetwork } from "@/features/support/model/phone-network-capture";
import { clearSupportLog, supportLogFileText } from "@/features/support/model/support-log-capture";
import { inShareSheetTurn } from "@/shared/lib/share-sheet-turn";
import { showConfirmSheet } from "@/shared/lib/state-feedback";
import { useText } from "@/shared/lib/text";

export function SupportLogActions({ empty, onClear }: { empty: boolean; onClear: () => void }) {
  const { t } = useText();
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!(await Sharing.isAvailableAsync())) {
      showWarningAlert("other", t("mobile.settings.support.sharingUnavailable"));
      return;
    }
    setSaving(true);
    const file = new File(Paths.cache, `openbot-support-log-${new Date().toISOString().replace(/[:.]/gu, "-")}.txt`);
    try {
      await refreshPhoneNetwork().catch(() => undefined);
      file.writeSync(supportLogFileText());
      await inShareSheetTurn(() =>
        Sharing.shareAsync(file.uri, {
          mimeType: "text/plain",
          UTI: "public.plain-text",
          dialogTitle: t("mobile.settings.support.save"),
        }),
      );
    } catch (error) {
      showFailureAlert(error, "other", t("mobile.settings.support.saveFailed"));
    } finally {
      if (file.exists) file.delete();
      setSaving(false);
    }
  }

  function clearLog() {
    clearSupportLog();
    onClear();
  }

  function clear() {
    showConfirmSheet(t("mobile.settings.support.clearTitle"), t("mobile.settings.support.clearBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("mobile.settings.support.clear"), style: "destructive", onPress: clearLog },
    ]);
  }

  return (
    <SettingsSection footer={t("mobile.settings.support.logFooter")}>
      <SettingsRow onPress={() => void save()} disabled={saving} disclosure={false}>
        <Typography.Paragraph>{t("mobile.settings.support.save")}</Typography.Paragraph>
      </SettingsRow>
      <SettingsRow onPress={clear} disabled={empty} disclosure={false}>
        <Typography.Paragraph className="text-danger-text">{t("mobile.settings.support.clear")}</Typography.Paragraph>
      </SettingsRow>
    </SettingsSection>
  );
}
