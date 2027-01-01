import type { WhatsAppSender } from "@openbot/contracts/ipc";
import { Typography } from "heroui-native";
import { useState } from "react";
import { type WhatsAppNumber, WhatsAppNumberBoundary } from "@/features/servers/components/whatsapp-number-boundary";
import { WhatsAppSenderRow, whatsappSenderName } from "@/features/servers/components/whatsapp-rows";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { useText } from "@/shared/lib/text";

const FIRST_ROWS = 50;

export function ServerWhatsAppPeopleScreen() {
  return <WhatsAppNumberBoundary>{(number) => <PeoplePage {...number} />}</WhatsAppNumberBoundary>;
}

function matches(sender: WhatsAppSender, query: string): boolean {
  if (sender.name.toLocaleLowerCase().includes(query)) return true;
  const digits = query.replace(/[\s()+-]/gu, "");
  return sender.kind === "contact" && /^\d+$/u.test(digits) && sender.id.includes(digits);
}

function PeoplePage({ server, connection, account }: WhatsAppNumber) {
  const { t } = useText();
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const senders = [...(account?.allowedSenders ?? [])].reverse();
  const query = search.trim().toLocaleLowerCase();
  const found = query ? senders.filter((sender) => matches(sender, query)) : senders;
  const shown = all ? found : found.slice(0, FIRST_ROWS);
  const [first] = senders;
  if (!first)
    return (
      <SettingsContent>
        <SettingsNote>{t("mobile.server.connectors.whatsapp.sendersEmpty")}</SettingsNote>
      </SettingsContent>
    );
  return (
    <SettingsContent>
      <SheetFormField
        label={t("mobile.server.connectors.whatsapp.senderSearch")}
        hideLabel
        placeholder={whatsappSenderName(first)}
        autoCorrect={false}
        returnKeyType="search"
        value={search}
        onChangeText={setSearch}
      />
      {found.length === 0 ? (
        <SettingsNote>{t("mobile.server.connectors.whatsapp.sendersNoMatch")}</SettingsNote>
      ) : (
        <SettingsSection>
          {shown.map((sender) => (
            <WhatsAppSenderRow
              key={sender.id}
              serverId={server.id}
              workspaceId={connection.workspaceId}
              sender={sender}
              disabled={false}
            />
          ))}
          {shown.length < found.length ? (
            <SettingsRow disclosure={false} onPress={() => setAll(true)}>
              <Typography.Paragraph className="text-accent">
                {t("mobile.server.threads.showAll", { count: found.length })}
              </Typography.Paragraph>
            </SettingsRow>
          ) : null}
        </SettingsSection>
      )}
    </SettingsContent>
  );
}
