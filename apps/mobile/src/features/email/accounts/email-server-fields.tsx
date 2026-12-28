import { EMAIL_LIMITS, EMAIL_SECURITY, type EmailSecurity } from "@openbot/contracts/ipc";
import type { EmailServerDraft } from "@openbot/team-client/email-server-draft";
import { Typography } from "heroui-native";
import { View } from "react-native";
import { useUniwind } from "uniwind";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPicker } from "@/features/settings/components/settings-controls";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { useText } from "@/shared/lib/text";
import { EMAIL_SECURITY_KEYS } from "./email-account-text";

type ServerProtocol = "imap" | "smtp";

const EXAMPLE_PORTS: Record<ServerProtocol, Record<EmailSecurity, string>> = {
  imap: { tls: "993", starttls: "143" },
  smtp: { tls: "465", starttls: "587" },
};

export function ServerFields({
  protocol,
  value,
  disabled,
  onChange,
}: {
  protocol: ServerProtocol;
  value: EmailServerDraft;
  disabled: boolean;
  onChange: (change: Partial<EmailServerDraft>) => void;
}) {
  const { t } = useText();
  const { theme } = useUniwind();
  const imap = protocol === "imap";
  return (
    <View className="gap-3">
      <Typography type="body-xs" className="px-4 text-grouped-secondary">
        {imap ? t("mobile.emailAccounts.connect.imap") : t("mobile.emailAccounts.connect.smtp")}
      </Typography>
      <SheetFormField
        label={imap ? t("mobile.emailAccounts.connect.imapHost") : t("mobile.emailAccounts.connect.smtpHost")}
        placeholder={
          imap
            ? t("mobile.emailAccounts.connect.imapHostPlaceholder")
            : t("mobile.emailAccounts.connect.smtpHostPlaceholder")
        }
        value={value.host}
        onChangeText={(host) => onChange({ host })}
        editable={!disabled}
        maxLength={EMAIL_LIMITS.host}
        autoCapitalize="none"
        autoCorrect={false}
        inputMode="url"
      />
      <SheetFormField
        label={t("mobile.emailAccounts.connect.port")}
        placeholder={EXAMPLE_PORTS[protocol][value.security]}
        value={value.port}
        allowedText={(port) => port.replace(/\D/gu, "")}
        onChangeText={(port) => onChange({ port })}
        editable={!disabled}
        maxLength={5}
        inputMode="numeric"
      />
      <SettingsSection>
        <SettingsRow
          trailing={
            <SettingsPicker<EmailSecurity>
              value={value.security}
              options={EMAIL_SECURITY.map((security) => ({ value: security, label: t(EMAIL_SECURITY_KEYS[security]) }))}
              enabled={!disabled}
              dark={theme === "dark"}
              label={t("mobile.emailAccounts.connect.security")}
              onChange={(security) => {
                if (security !== value.security) onChange({ security });
              }}
            />
          }
        >
          <Typography.Paragraph>{t("mobile.emailAccounts.connect.security")}</Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
    </View>
  );
}
