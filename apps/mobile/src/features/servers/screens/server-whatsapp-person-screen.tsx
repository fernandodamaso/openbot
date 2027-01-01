import { router, Stack, useLocalSearchParams, useNavigation } from "expo-router";
import { Typography } from "heroui-native";
import { useCSSVariable } from "uniwind";
import { WhatsAppActionError } from "@/features/servers/components/whatsapp-action-error";
import { type WhatsAppNumber, WhatsAppNumberBoundary } from "@/features/servers/components/whatsapp-number-boundary";
import { whatsappSenderName } from "@/features/servers/components/whatsapp-rows";
import { whatsappNumberName, whatsappPhoneNumber } from "@/features/servers/model/connectors";
import { useConnectorAction } from "@/features/servers/model/use-server-connectors";
import {
  WHATSAPP_ACCESS_KEYS,
  type WhatsAppAccess,
  whatsappAccess,
  whatsappAccessChange,
  whatsappAccessChoices,
} from "@/features/servers/model/whatsapp-access";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { showConfirmSheet } from "@/shared/lib/state-feedback";
import { useText } from "@/shared/lib/text";
import { Check } from "@/shared/ui/icons";

export function ServerWhatsAppPersonScreen() {
  return <WhatsAppNumberBoundary>{(number) => <PersonPage {...number} />}</WhatsAppNumberBoundary>;
}

function PersonPage({ server, query, connection, account }: WhatsAppNumber) {
  const { t } = useText();
  const accent = String(useCSSVariable("--openbot-accent"));
  const { senderId } = useLocalSearchParams<{ senderId: string }>();
  const { removeWhatsAppSender, setWhatsAppGroupEveryMessage, setWhatsAppSenderReadOnly } = useMobileWorkspaceActions();
  const action = useConnectorAction(query.refetch);
  const navigation = useNavigation();
  const { workspaceId } = connection;
  const sender = account?.allowedSenders.find((entry) => entry.id === senderId);
  if (!sender)
    return (
      <SettingsContent>
        <SettingsNote>{t("mobile.server.connectors.whatsapp.senderGone")}</SettingsNote>
      </SettingsContent>
    );
  const access = whatsappAccess(sender);
  const choices = whatsappAccessChoices(sender);
  const details = [
    sender.kind === "group" ? t("mobile.server.connectors.whatsapp.senderGroup") : whatsappPhoneNumber(sender.id),
    whatsappNumberName(connection),
  ].join(" · ");
  const choose = (next: WhatsAppAccess) => {
    const change = whatsappAccessChange(access, next);
    if (!change) return;
    void action.perform(async () => {
      if (change.setting === "everyMessage")
        await setWhatsAppGroupEveryMessage({ workspaceId, groupId: sender.id, everyMessage: change.value }, server.id);
      else await setWhatsAppSenderReadOnly({ workspaceId, senderId: sender.id, readOnly: change.value }, server.id);
    });
  };
  const remove = () =>
    void action
      .perform(async () => {
        await removeWhatsAppSender({ workspaceId, senderId: sender.id }, server.id);
      })
      .then((done) => {
        if (done && navigation.isFocused() && router.canGoBack()) router.back();
      });
  const confirmRemove = () =>
    showConfirmSheet(whatsappSenderName(sender), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("mobile.server.connectors.whatsapp.removeSender"), style: "destructive", onPress: remove },
    ]);
  return (
    <SettingsContent>
      <Stack.Screen options={{ title: whatsappSenderName(sender) }} />
      <WhatsAppActionError error={action.error} className="px-4" />
      {choices.length > 0 ? (
        <SettingsSection footer={details}>
          {choices.map((choice) => {
            const checked = choice === access;
            return (
              <SettingsRow
                key={choice}
                checked={checked}
                disabled={action.busy}
                disclosure={false}
                supportingText={t(WHATSAPP_ACCESS_KEYS[choice].detail)}
                trailing={checked ? <Check size={18} color={accent} /> : null}
                onPress={() => choose(choice)}
              >
                <Typography.Paragraph>{t(WHATSAPP_ACCESS_KEYS[choice].label)}</Typography.Paragraph>
              </SettingsRow>
            );
          })}
        </SettingsSection>
      ) : null}
      <SettingsSection footer={choices.length > 0 ? undefined : details}>
        <SettingsRow disclosure={false} disabled={action.busy} onPress={confirmRemove}>
          <Typography.Paragraph className="text-danger-text">
            {t("mobile.server.connectors.whatsapp.removeSender")}
          </Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
    </SettingsContent>
  );
}
