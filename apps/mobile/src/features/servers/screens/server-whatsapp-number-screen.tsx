import {
  MESSAGING_LIMITS,
  type MessagingConnection,
  type WhatsAppAccount,
  type WhatsAppPairingRequest,
} from "@openbot/contracts/ipc";
import { connectionKind, sharedOrchestrator } from "@openbot/contracts/messaging-connections";
import { APP_LANGUAGE_OPTIONS } from "@openbot/i18n/languages";
import { router, Stack, useNavigation } from "expo-router";
import { Typography } from "heroui-native";
import { useState } from "react";
import { View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import { ConnectorError } from "@/features/servers/components/connector-header";
import { type WhatsAppNumber, WhatsAppNumberBoundary } from "@/features/servers/components/whatsapp-number-boundary";
import {
  WhatsAppRequestRow,
  WhatsAppSenderRow,
  whatsappRequestName,
} from "@/features/servers/components/whatsapp-rows";
import { CONNECTION_KIND_KEYS, whatsappNumberName } from "@/features/servers/model/connectors";
import { useReconnectOffers } from "@/features/servers/model/use-reconnect-offers";
import { useConnectorAction } from "@/features/servers/model/use-server-connectors";
import { useWhatsAppStatusMessages } from "@/features/servers/model/use-whatsapp-status-messages";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPicker, SettingsSwitch } from "@/features/settings/components/settings-controls";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { MenuView } from "@/shared/components/menu-view";
import { showConfirmSheet } from "@/shared/lib/state-feedback";
import { type MobileText, useText } from "@/shared/lib/text";
import { UserRound } from "@/shared/ui/icons";

const SENDERS_SHOWN = 5;
const ICON_SIZE = 20;

export function ServerWhatsAppNumberScreen() {
  return <WhatsAppNumberBoundary>{(number) => <NumberPage {...number} />}</WhatsAppNumberBoundary>;
}

function problemOf({ t, format }: MobileText, connection: MessagingConnection): string | undefined {
  if (connection.retryAt)
    return t("mobile.server.connectors.whatsapp.retryAt", {
      time: format.date(new Date(connection.retryAt), { hour: "numeric", minute: "2-digit" }),
    });
  switch (connection.state) {
    case "invalid_token":
      return t("mobile.server.connectors.whatsapp.helpLoggedOut");
    case "secret_storage_unavailable":
      return t("mobile.server.connectors.whatsapp.helpKeysUnreadable");
    case "error":
      return t("mobile.server.connectors.whatsapp.helpError");
    case "reconnecting":
      return t("mobile.server.connectors.whatsapp.helpReconnecting");
    default:
      return undefined;
  }
}

function NumberPage({ server, query, overview, connection, account }: WhatsAppNumber) {
  const text = useText();
  const { t, errorMessage } = text;
  const { theme } = useUniwind();
  const dark = theme === "dark";
  const agents = useMobileWorkspaceSelector((workspace) => workspace.agents);
  const {
    disconnectWhatsAppNumber,
    reconnectWhatsAppNumber,
    setWhatsAppEnabled,
    setWhatsAppOwnNumber,
    setWhatsAppWorkingMessage,
    setWhatsAppStatusReactions,
    setWhatsAppFailureNotices,
    answerWhatsAppRequest,
  } = useMobileWorkspaceActions();
  const action = useConnectorAction(query.refetch);
  const navigation = useNavigation();
  const reconnectOffers = useReconnectOffers(overview.connections);
  const serverId = server.id;
  const { workspaceId } = connection;
  const statusMessages = useWhatsAppStatusMessages(serverId, workspaceId);
  const name = whatsappNumberName(connection);
  const kind = connectionKind(connection);
  const problem = problemOf(text, connection);
  const needsLink = connection.state === "invalid_token" || connection.state === "secret_storage_unavailable";
  const needsReconnect = !needsLink && (kind === "attention" || reconnectOffers.offers(connection));
  const keepOrchestrator = overview.keepsOrchestrator ?? false;
  const run = (operation: () => Promise<unknown>) =>
    action.perform(async () => {
      await operation();
    });
  const params = { serverId, workspaceId };
  const failure = action.error
    ? errorMessage(
        action.error,
        t("mobile.server.connectors.actionFailed", { name: t("mobile.server.connectors.whatsapp.title") }),
      )
    : query.isError
      ? errorMessage(query.error, t("mobile.server.connectors.readFailed"))
      : null;

  const disconnect = () => {
    const last =
      overview.connections.length === 1 &&
      sharedOrchestrator(
        overview.connections,
        agents.filter((agent) => agent.serverId === serverId),
      ) !== null;
    const body = [
      t("mobile.server.connectors.whatsapp.disconnectBody", { number: name }),
      t("mobile.server.connectors.whatsapp.disconnectEffect", { number: name }),
      t(
        !last
          ? "mobile.server.connectors.whatsapp.removeEffectKept"
          : keepOrchestrator
            ? "mobile.server.connectors.whatsapp.removeEffectKeptLast"
            : "mobile.server.connectors.whatsapp.removeEffectDeleted",
      ),
    ].join("\n\n");
    showConfirmSheet(t("mobile.server.connectors.whatsapp.disconnectTitle", { number: name }), body, [
      { text: t("mobile.server.connectors.whatsapp.keep"), style: "cancel" },
      {
        text: t("mobile.server.connectors.disconnect"),
        style: "destructive",
        onPress: () =>
          void run(() => disconnectWhatsAppNumber({ workspaceId, keepOrchestrator }, serverId)).then((done) => {
            if (done && navigation.isFocused() && router.canGoBack()) router.back();
          }),
      },
    ]);
  };

  const notices = account?.failureNotices;
  const showsStatusMessages = Boolean(statusMessages.query.data) || statusMessages.query.isError;
  const languages = APP_LANGUAGE_OPTIONS.filter(
    ({ id }) =>
      (id !== "uz" || overview.noticeLanguageUz === true || notices?.language === "uz") &&
      (id !== "cs" || overview.noticeLanguageCs === true || notices?.language === "cs"),
  ).map(({ id, label }) => ({ value: id, label: id === "system" ? t("mobile.settings.language.system") : label }));

  return (
    <SettingsContent>
      <Stack.Screen options={{ title: name }} />
      <ConnectorError message={failure} cause={action.error ?? query.error} />
      {problem || kind === "attention" || kind === "setup" ? (
        <SettingsSection>
          <SettingsRow disclosure={false} supportingText={problem}>
            <Typography.Paragraph className={kind === "attention" ? "text-warning-text" : undefined}>
              {t(CONNECTION_KIND_KEYS[kind])}
            </Typography.Paragraph>
          </SettingsRow>
          {needsLink ? (
            <SettingsRow
              disclosure={false}
              disabled={action.busy}
              onPress={() => router.push({ pathname: "/server-settings/whatsapp-link", params: { serverId } })}
            >
              <Typography.Paragraph className="text-accent">
                {t("mobile.server.connectors.whatsapp.linkAgain")}
              </Typography.Paragraph>
            </SettingsRow>
          ) : null}
          {needsReconnect ? (
            <SettingsRow
              disclosure={false}
              disabled={action.busy}
              onPress={() => {
                reconnectOffers.restart(connection);
                void run(() => reconnectWhatsAppNumber({ workspaceId }, serverId));
              }}
            >
              <Typography.Paragraph className="text-accent">
                {t("mobile.server.connectors.reconnect")}
              </Typography.Paragraph>
            </SettingsRow>
          ) : null}
        </SettingsSection>
      ) : null}
      {account ? (
        <RequestsSection
          account={account}
          busy={action.busy}
          onAnswer={(request, approve) =>
            run(() => answerWhatsAppRequest({ workspaceId, code: request.code, approve }, serverId))
          }
        />
      ) : null}
      {kind === "live" || kind === "paused" ? (
        <SettingsSection>
          <SettingsRow>
            <SettingsSwitch
              value={connection.enabled}
              disabled={action.busy}
              label={t("mobile.server.connectors.answerMessages")}
              dark={dark}
              onValueChange={(enabled) => void run(() => setWhatsAppEnabled({ workspaceId, enabled }, serverId))}
            />
          </SettingsRow>
        </SettingsSection>
      ) : null}
      {account ? (
        <SendersSection
          serverId={serverId}
          account={account}
          paused={kind === "paused"}
          busy={action.busy}
          dark={dark}
          onOwnNumberChange={(ownNumber) => void run(() => setWhatsAppOwnNumber({ workspaceId, ownNumber }, serverId))}
        />
      ) : null}
      {account?.workingMessage !== undefined ||
      account?.statusReactions !== undefined ||
      notices ||
      showsStatusMessages ? (
        <SettingsSection title={t("mobile.server.connectors.whatsapp.replies")}>
          {account?.workingMessage !== undefined ? (
            <SettingsRow supportingText={t("mobile.server.connectors.whatsapp.workingMessageDescription")}>
              <SettingsSwitch
                value={account.workingMessage}
                disabled={action.busy}
                label={t("mobile.server.connectors.whatsapp.workingMessage")}
                dark={dark}
                onValueChange={(workingMessage) =>
                  void run(() => setWhatsAppWorkingMessage({ workspaceId, workingMessage }, serverId))
                }
              />
            </SettingsRow>
          ) : null}
          {account?.statusReactions !== undefined ? (
            <SettingsRow>
              <SettingsSwitch
                value={account.statusReactions}
                disabled={action.busy}
                label={t("mobile.server.connectors.whatsapp.statusReactions")}
                dark={dark}
                onValueChange={(statusReactions) =>
                  void run(() => setWhatsAppStatusReactions({ workspaceId, statusReactions }, serverId))
                }
              />
            </SettingsRow>
          ) : null}
          {notices ? (
            <SettingsRow>
              <SettingsSwitch
                value={notices.privateGroups}
                disabled={action.busy}
                label={t("mobile.server.connectors.whatsapp.privateGroupFailures")}
                dark={dark}
                onValueChange={(privateGroups) =>
                  void run(() =>
                    setWhatsAppFailureNotices({ workspaceId, failureNotices: { privateGroups } }, serverId),
                  )
                }
              />
            </SettingsRow>
          ) : null}
          {notices ? (
            <SettingsRow
              trailing={
                <SettingsPicker
                  value={notices.language}
                  options={languages}
                  enabled={!action.busy}
                  dark={dark}
                  label={t("mobile.server.connectors.whatsapp.failureLanguage")}
                  onChange={(language) => {
                    if (language !== notices.language)
                      void run(() =>
                        setWhatsAppFailureNotices({ workspaceId, failureNotices: { language } }, serverId),
                      );
                  }}
                />
              }
            >
              <Typography.Paragraph>{t("mobile.server.connectors.whatsapp.failureLanguage")}</Typography.Paragraph>
            </SettingsRow>
          ) : null}
          {showsStatusMessages ? (
            <SettingsRow onPress={() => router.push({ pathname: "/server-settings/whatsapp-status-messages", params })}>
              <Typography.Paragraph>{t("common.statusMessages.title")}</Typography.Paragraph>
            </SettingsRow>
          ) : null}
        </SettingsSection>
      ) : null}
      <SettingsSection>
        <SettingsRow disclosure={false} disabled={action.busy} onPress={disconnect}>
          <Typography.Paragraph className="text-danger-text">
            {t("mobile.server.connectors.disconnect")}
          </Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
    </SettingsContent>
  );
}

function RequestsSection({
  account,
  busy,
  onAnswer,
}: {
  account: WhatsAppAccount;
  busy: boolean;
  onAnswer: (request: WhatsAppPairingRequest, approve: boolean) => Promise<boolean>;
}) {
  const { t } = useText();
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const [denied, setDenied] = useState<WhatsAppPairingRequest | null>(null);
  const requests = account.pendingRequests;
  const deniedShown =
    denied &&
    !requests.some((request) => request.senderId === denied.senderId) &&
    !account.allowedSenders.some((sender) => sender.id === denied.senderId)
      ? denied
      : null;
  if (requests.length === 0 && !deniedShown) return null;
  return (
    <SettingsSection
      title={
        requests.length > 0 ? t("mobile.server.connectors.whatsapp.waiting", { count: requests.length }) : undefined
      }
      footer={requests.length > 0 ? t("mobile.server.connectors.whatsapp.requestsNote") : undefined}
    >
      {requests.map((request) => (
        <WhatsAppRequestRow
          key={request.code}
          request={request}
          disabled={busy}
          onAnswer={(approve) =>
            void onAnswer(request, approve).then((done) => {
              if (done && !approve) setDenied(request);
            })
          }
        />
      ))}
      {deniedShown ? (
        <SettingsRow
          disclosure={false}
          leading={<UserRound size={ICON_SIZE} color={muted} />}
          supportingText={t("mobile.server.connectors.whatsapp.deniedDetail")}
        >
          <Typography.Paragraph>
            {t("mobile.server.connectors.whatsapp.denied", { name: whatsappRequestName(deniedShown) })}
          </Typography.Paragraph>
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
}

function SendersSection({
  serverId,
  account,
  paused,
  busy,
  dark,
  onOwnNumberChange,
}: {
  serverId: string;
  account: WhatsAppAccount;
  paused: boolean;
  busy: boolean;
  dark: boolean;
  onOwnNumberChange: (ownNumber: boolean) => void;
}) {
  const { t } = useText();
  const { workspaceId, allowedSenders: senders } = account;
  const params = { serverId, workspaceId };
  const atCap = senders.length >= MESSAGING_LIMITS.allowedSenders;
  const addDisabled = busy || atCap;
  const groupDisabled = addDisabled || paused;
  const addLabel = t("mobile.server.connectors.whatsapp.addSender");
  const otherPeople = t("mobile.server.connectors.whatsapp.otherPeople");
  return (
    <SettingsSection
      title={t("mobile.server.connectors.whatsapp.whoCanWrite")}
      footer={
        atCap
          ? t("mobile.server.connectors.whatsapp.sendersLimit", { count: MESSAGING_LIMITS.allowedSenders })
          : paused
            ? t("mobile.server.connectors.whatsapp.sendersPaused", {
                setting: t("mobile.server.connectors.answerMessages"),
              })
            : t("mobile.server.connectors.whatsapp.note")
      }
    >
      {senders
        .slice(-SENDERS_SHOWN)
        .reverse()
        .map((sender) => (
          <WhatsAppSenderRow
            key={sender.id}
            serverId={serverId}
            workspaceId={workspaceId}
            sender={sender}
            disabled={busy}
          />
        ))}
      {senders.length === 0 ? (
        <SettingsRow disclosure={false}>
          <Typography.Paragraph className="text-grouped-secondary">
            {t("mobile.server.connectors.whatsapp.sendersEmpty")}
          </Typography.Paragraph>
        </SettingsRow>
      ) : null}
      {senders.length > SENDERS_SHOWN ? (
        <SettingsRow onPress={() => router.push({ pathname: "/server-settings/whatsapp-people", params })}>
          <Typography.Paragraph>{t("mobile.server.threads.showAll", { count: senders.length })}</Typography.Paragraph>
        </SettingsRow>
      ) : null}
      <MenuView
        colorScheme={dark ? "dark" : "light"}
        actions={[
          {
            id: "contact",
            title: t("mobile.server.connectors.whatsapp.addContact"),
            attributes: { disabled: addDisabled },
          },
          {
            id: "group",
            title: t("mobile.server.connectors.whatsapp.addGroup"),
            attributes: { disabled: groupDisabled },
          },
        ]}
        onPressAction={({ nativeEvent }) => {
          const group = nativeEvent.event === "group";
          if (group ? groupDisabled : addDisabled) return;
          router.push({
            pathname: group ? "/server-settings/whatsapp-group" : "/server-settings/whatsapp-contact",
            params,
          });
        }}
        style={{ alignSelf: "flex-start", maxWidth: "100%" }}
      >
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={addLabel}
          accessibilityState={{ disabled: addDisabled }}
          className="min-h-12 min-w-0 shrink justify-center px-4 py-3"
          style={{ opacity: addDisabled ? 0.45 : 1 }}
        >
          <Typography.Paragraph className="text-accent">{addLabel}</Typography.Paragraph>
        </View>
      </MenuView>
      <SettingsRow
        trailing={
          <SettingsPicker
            value={account.ownNumber ? "none" : "code"}
            options={[
              { value: "none", label: t("mobile.server.connectors.whatsapp.otherNoReply") },
              { value: "code", label: t("mobile.server.connectors.whatsapp.otherCode") },
            ]}
            enabled={!busy}
            dark={dark}
            label={otherPeople}
            onChange={(next) => {
              const ownNumber = next === "none";
              if (ownNumber !== account.ownNumber) onOwnNumberChange(ownNumber);
            }}
          />
        }
      >
        <Typography.Paragraph>{otherPeople}</Typography.Paragraph>
      </SettingsRow>
    </SettingsSection>
  );
}
