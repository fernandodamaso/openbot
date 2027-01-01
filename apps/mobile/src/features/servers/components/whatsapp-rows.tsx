import type { WhatsAppPairingRequest, WhatsAppSender } from "@openbot/contracts/ipc";
import { maskedWhatsAppNumber } from "@openbot/contracts/messaging-connections";
import { router } from "expo-router";
import { Button, Typography } from "heroui-native";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { whatsappPhoneNumber } from "@/features/servers/model/connectors";
import { WHATSAPP_ACCESS_KEYS, whatsappAccess, whatsappAccessChoices } from "@/features/servers/model/whatsapp-access";
import { SettingsRow } from "@/features/settings/components/settings-content";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { ChevronRight, UserRound, UsersRound } from "@/shared/ui/icons";

const ICON_SIZE = 20;

function savedName(name: string, id: string): string | null {
  return name && name !== id ? name : null;
}

export function whatsappRequestName(request: WhatsAppPairingRequest): string {
  return savedName(request.name, request.senderId) ?? maskedWhatsAppNumber(request.senderId);
}

export function whatsappSenderName(sender: WhatsAppSender): string {
  return savedName(sender.name, sender.id) ?? whatsappPhoneNumber(sender.id);
}

export function RowDetail({
  text,
  count = 0,
  attention = false,
}: {
  text?: string | undefined;
  count?: number;
  attention?: boolean;
}) {
  const { format } = useText();
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  return (
    <View className="flex-row items-center gap-2">
      {text ? (
        <Typography.Paragraph
          type="body-xs"
          className={`shrink ${attention ? "text-warning-text" : "text-grouped-secondary"}`}
        >
          {text}
        </Typography.Paragraph>
      ) : null}
      {count > 0 ? (
        <View className="min-h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5">
          <Typography.Paragraph type="body-xs" weight="semibold" className="text-accent-foreground">
            {format.number(count)}
          </Typography.Paragraph>
        </View>
      ) : null}
      <ChevronRight size={18} color={muted} style={MIRROR_IN_RTL} />
    </View>
  );
}

export function WhatsAppSenderRow({
  serverId,
  workspaceId,
  sender,
  disabled,
}: {
  serverId: string;
  workspaceId: string;
  sender: WhatsAppSender;
  disabled: boolean;
}) {
  const { t } = useText();
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const Icon = sender.kind === "group" ? UsersRound : UserRound;
  const access =
    whatsappAccessChoices(sender).length > 0 ? t(WHATSAPP_ACCESS_KEYS[whatsappAccess(sender)].label) : undefined;
  const name = whatsappSenderName(sender);
  return (
    <SettingsRow
      disabled={disabled}
      accessibilityLabel={access ? `${name}, ${access}` : name}
      leading={<Icon size={ICON_SIZE} color={muted} />}
      supportingText={
        sender.kind === "group" ? t("mobile.server.connectors.whatsapp.senderGroup") : whatsappPhoneNumber(sender.id)
      }
      trailing={<RowDetail text={access} />}
      onPress={() =>
        router.push({
          pathname: "/server-settings/whatsapp-person",
          params: { serverId, workspaceId, senderId: sender.id },
        })
      }
    >
      <Typography.Paragraph numberOfLines={2}>{name}</Typography.Paragraph>
    </SettingsRow>
  );
}

export function WhatsAppRequestRow({
  request,
  disabled,
  onAnswer,
}: {
  request: WhatsAppPairingRequest;
  disabled: boolean;
  onAnswer: (approve: boolean) => void;
}) {
  const { t } = useText();
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const name = whatsappRequestName(request);
  const number = maskedWhatsAppNumber(request.senderId);
  const approve = t("mobile.server.connectors.whatsapp.approve");
  const deny = t("mobile.server.connectors.whatsapp.deny");
  const label = (action: string) => t("mobile.server.connectors.rowAction", { action, name });
  return (
    <View className="gap-3 px-4 py-3">
      <View
        accessible
        accessibilityLabel={`${name}, ${t("mobile.server.connectors.whatsapp.requestDetail", { code: request.code, number })}`}
        className="flex-row flex-wrap items-center gap-3"
      >
        <UserRound size={ICON_SIZE} color={muted} />
        <View className="min-w-32 flex-1 gap-1">
          <Typography.Paragraph numberOfLines={2}>{name}</Typography.Paragraph>
          {savedName(request.name, request.senderId) ? (
            <Typography.Paragraph type="body-xs" className="text-grouped-secondary">
              {number}
            </Typography.Paragraph>
          ) : null}
        </View>
        <Typography.Paragraph weight="semibold" className="tracking-openbot-wide">
          {request.code}
        </Typography.Paragraph>
      </View>
      <View className="flex-row gap-3">
        <Button
          className="flex-1"
          size="sm"
          variant="secondary"
          isDisabled={disabled}
          accessibilityLabel={label(deny)}
          onPress={() => onAnswer(false)}
        >
          <Button.Label>{deny}</Button.Label>
        </Button>
        <Button
          className="flex-1"
          size="sm"
          isDisabled={disabled}
          accessibilityLabel={label(approve)}
          onPress={() => onAnswer(true)}
        >
          <Button.Label>{approve}</Button.Label>
        </Button>
      </View>
    </View>
  );
}
