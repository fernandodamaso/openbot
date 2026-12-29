import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import type { PropsWithChildren } from "react";
import { View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { InlineAction } from "@/shared/components/states/state-views";
import { showConfirmSheet } from "@/shared/lib/state-feedback";
import { useText } from "@/shared/lib/text";
import { CircleX, Clock } from "@/shared/ui/icons";
import { type OutboxMessage, outboxRetrySafe } from "../model/outbox";

export interface OutboxRowStatus {
  message: OutboxMessage;
  online: boolean;
  heldByFailed: boolean;
  heldBy: OutboxMessage | null;
  showStatus: boolean;
  retry: () => void;
  retryHeld: () => void;
  edit: () => void;
  cancel: () => void;
}

export function OutboxMessageMenu({
  status,
  maxWidth,
  children,
}: PropsWithChildren<{ status: OutboxRowStatus; maxWidth: number }>) {
  const { t } = useText();
  const { theme } = useUniwind();
  const { message } = status;
  const failed = message.state === "failed";
  const retryable = failed && outboxRetrySafe(message, Date.now());
  const actions: MenuAction[] = [
    ...(retryable
      ? [{ id: "retry", title: message.expired ? t("mobile.chat.outbox.sendNow") : t("common.retry") }]
      : []),
    { id: "edit", title: t("common.edit") },
    { id: "cancel", title: t("mobile.chat.outbox.cancelSend"), attributes: { destructive: true } },
  ];
  return (
    <MenuView
      colorScheme={theme === "dark" ? "dark" : "light"}
      shouldOpenOnLongPress
      style={{ alignSelf: "flex-end" }}
      title={retryable && message.error ? message.error : undefined}
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "retry") status.retry();
        if (nativeEvent.event === "edit") status.edit();
        if (nativeEvent.event === "cancel") status.cancel();
      }}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityHint={t("mobile.chat.outbox.menuHint")}
        style={{ maxWidth, opacity: failed ? 1 : 0.55 }}
      >
        {children}
      </View>
    </MenuView>
  );
}

export function ChatOutboxStatus({ status }: { status: OutboxRowStatus }) {
  const { t } = useText();
  const muted = useThemeColor("muted");
  const [danger, warning] = useCSSVariable(["--openbot-danger-text", "--openbot-warning-text"]);
  if (!status.showStatus) return null;
  const { message, online, heldByFailed } = status;
  if (message.state === "failed") {
    const retryable = outboxRetrySafe(message, Date.now());
    const expired = retryable && message.expired === true;
    const text = expired
      ? t("mobile.chat.outbox.expired")
      : retryable
        ? t("mobile.chat.outbox.failed")
        : t("mobile.chat.outbox.unconfirmed");
    const reason = retryable && message.error && message.error !== text ? message.error : null;
    const confirmCancel = () =>
      showConfirmSheet(
        t("mobile.chat.outbox.cancelTitle"),
        retryable ? t("mobile.chat.outbox.cancelBody") : t("mobile.chat.outbox.cancelUnconfirmedBody"),
        [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("mobile.chat.outbox.cancelSend"), style: "destructive", onPress: status.cancel },
        ],
      );
    return (
      <View className="max-w-[88%] items-end self-end px-1">
        <View className="flex-row flex-wrap items-center justify-end gap-x-3">
          <View
            accessible
            accessibilityRole="alert"
            accessibilityLabel={reason ? `${text}. ${reason}` : text}
            className="shrink flex-row items-start gap-1"
          >
            {expired ? (
              <Clock size={12} color={String(warning)} style={{ marginTop: 2 }} />
            ) : (
              <CircleX size={12} color={String(danger)} style={{ marginTop: 2 }} />
            )}
            <Typography.Paragraph
              type="body-xs"
              numberOfLines={3}
              className={expired ? "shrink text-warning-text" : "shrink text-danger-text"}
            >
              {text}
            </Typography.Paragraph>
          </View>
          {retryable ? (
            <InlineAction
              label={expired ? t("mobile.chat.outbox.sendNow") : t("common.retry")}
              onPress={status.retry}
            />
          ) : null}
          <InlineAction label={t("common.edit")} onPress={status.edit} />
          <InlineAction label={t("mobile.chat.outbox.cancelSend")} onPress={confirmCancel} />
        </View>
        {reason ? (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Typography.Paragraph type="body-xs" numberOfLines={3} className="text-right text-muted">
              {reason}
            </Typography.Paragraph>
          </View>
        ) : null}
      </View>
    );
  }
  const text = heldByFailed
    ? t("mobile.chat.outbox.waitingForFailed")
    : online
      ? t("mobile.chat.outbox.waiting")
      : t("mobile.chat.outbox.sendsWhenOnline");
  const retryHeld =
    online && status.heldBy !== null && !status.heldBy.expired && outboxRetrySafe(status.heldBy, Date.now());
  return (
    <View className="max-w-[88%] flex-row flex-wrap items-center justify-end gap-x-3 self-end px-1">
      <View accessible accessibilityLabel={text} className="shrink flex-row items-start gap-1">
        <Clock size={12} color={String(muted)} style={{ marginTop: 2 }} />
        <Typography.Paragraph type="body-xs" numberOfLines={3} className="shrink text-muted">
          {text}
        </Typography.Paragraph>
      </View>
      {retryHeld ? (
        <InlineAction
          label={t("common.retry")}
          accessibilityLabel={t("mobile.chat.outbox.retryHeld")}
          onPress={status.retryHeld}
        />
      ) : null}
    </View>
  );
}
