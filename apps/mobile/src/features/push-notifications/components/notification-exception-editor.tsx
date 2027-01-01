import { NEEDS_ME_NOTIFICATION_KINDS, type NotificationScope } from "@openbot/contracts/ipc";
import {
  changeNotificationException,
  effectiveNotificationKinds,
  findNotificationException,
  type NotificationChoice,
  notificationException,
  notificationExceptionShows,
  notificationMuteActive,
  notificationTargetOf,
  removeNotificationException as withoutNotificationException,
} from "@openbot/team-client/notification-rules";
import { Stack, useIsFocused } from "expo-router";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { useChannelList } from "@/features/channels/components/use-channels";
import { useMinuteClock } from "@/features/dashboard/model/card-age";
import {
  CHOICE_HINT_KEYS,
  CHOICE_KEYS,
  choiceSummary,
  kindCount,
  NOTIFICATION_CHOICES,
  NotificationKindSections,
  NotificationPauseRow,
  toggledKinds,
} from "@/features/push-notifications/components/notification-rule-parts";
import { NotificationExceptionLead } from "@/features/push-notifications/components/notification-rules-settings";
import {
  useNotificationRulesLoader,
  useNotificationRuleWrites,
} from "@/features/push-notifications/use-notification-rules";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { useNotificationRules } from "@/features/settings/model/notification-rules";
import { useMobileWorkspace, useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import type { MobileServer } from "@/features/workspace/model/workspace-types";
import { RetryLine } from "@/shared/components/states/state-views";
import { haptics } from "@/shared/lib/haptics";
import { currentText, useText } from "@/shared/lib/text";
import { Check, Trash2 } from "@/shared/ui/icons";

export function NotificationExceptionEditor({
  serverId,
  scope,
  id,
  onRemoved,
}: {
  serverId: string;
  scope: NotificationScope;
  id: string;
  onRemoved?: () => void;
}) {
  const text = useText();
  const { t } = text;
  const accent = String(useThemeColor("accent"));
  const { servers, agents } = useMobileWorkspace();
  const { updateAgent } = useMobileWorkspaceActions();
  const server = servers.find((candidate) => candidate.id === serverId);
  const loaderServers = useMemo(() => (server ? [server] : []), [server]);
  const { loading, retry } = useNotificationRulesLoader(loaderServers);
  const { saveException, removeException } = useNotificationRuleWrites();
  const rules = useNotificationRules((state) => state.servers[serverId]);
  const loadFailed = useNotificationRules((state) => state.loadFailed.includes(serverId));
  const channels = useChannelList(serverId);
  const [turningOn, setTurningOn] = useState(false);
  const agent = scope === "agent" ? agents.find((item) => item.serverId === serverId && item.id === id) : undefined;
  const channel = scope === "channel" ? channels.find((item) => item.id === id) : undefined;
  const stored = rules ? findNotificationException(rules, scope, id) : undefined;
  const exception = stored ?? notificationException(scope, id, "default");
  const online = server?.state === "online";
  const editable = Boolean(rules && online);
  const name =
    scope === "server" ? (server?.name ?? "") : scope === "agent" ? (agent?.name ?? "") : `#${channel?.name ?? ""}`;
  const now = useMinuteClock(useIsFocused());

  if (!server) return <SettingsContent />;

  function save(change: Parameters<typeof changeNotificationException>[3]): void {
    if (!editable || !rules) return;
    void haptics.selection();
    const next = changeNotificationException(rules, scope, id, change);
    if (notificationExceptionShows(next, Date.now())) saveException(serverId, next);
    else removeException(serverId, scope, id);
  }

  function choose(choice: NotificationChoice | "default"): void {
    if (choice === shownChoice || !rules) return;
    if (choice !== "custom") {
      save({ level: choice, kinds: [], mute: null });
      return;
    }
    const kinds = effectiveNotificationKinds(rules, notificationTargetOf(scope, id));
    save({ level: "custom", kinds: kinds.length > 0 ? kinds : [...NEEDS_ME_NOTIFICATION_KINDS], mute: null });
  }

  async function turnOnAgent(agentId: string): Promise<void> {
    setTurningOn(true);
    try {
      await updateAgent({ agentId, notifications: true }, serverId);
      void haptics.notification("success");
    } catch (cause) {
      const current = currentText();
      showFailureAlert(
        cause,
        "settings",
        current.t("mobile.settings.notificationRules.saveFailed"),
        current.errorMessage(cause, current.t("mobile.settings.notificationRules.saveFailedBody")),
      );
    } finally {
      setTurningOn(false);
    }
  }

  const pausedUntil = notificationMuteActive(exception, now) ? (exception.mute?.until ?? null) : undefined;
  const shownChoice = pausedUntil === undefined ? exception.level : null;
  const inherited = rules
    ? choiceSummary(
        effectiveNotificationKinds(withoutNotificationException(rules, scope, id), notificationTargetOf(scope, id)),
        text,
      )
    : undefined;

  return (
    <SettingsContent>
      <Stack.Screen options={{ title: name }} />
      <View className="flex-row items-center gap-3 px-4">
        <NotificationExceptionLead
          server={server}
          scope={scope}
          agent={agent}
          channel={channel}
          agents={new Map(agents.filter((item) => item.serverId === serverId).map((item) => [item.id, item]))}
        />
        <Typography.Paragraph type="body-sm" numberOfLines={2} className="min-w-0 shrink text-grouped-secondary">
          {scope === "server"
            ? t("mobile.settings.notificationRules.head.server")
            : t(
                scope === "agent"
                  ? "mobile.settings.notificationRules.head.agent"
                  : "mobile.settings.notificationRules.head.channel",
                { server: server.name },
              )}
        </Typography.Paragraph>
      </View>
      <EditorStatus
        server={server}
        loaded={rules !== undefined}
        failed={loadFailed}
        retrying={loading.has(serverId)}
        onRetry={() => retry(serverId)}
      />
      {agent?.notifications === false ? (
        <SettingsSection footer={t("mobile.settings.notifications.offForEveryone")}>
          <SettingsRow disclosure={false} disabled={!online || turningOn} onPress={() => void turnOnAgent(agent.id)}>
            <Typography.Paragraph className="text-accent">
              {t("mobile.settings.notifications.turnOn")}
            </Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
      ) : null}
      <SettingsSection title={t("mobile.settings.notificationRules.notifyAbout")}>
        {(["default", ...NOTIFICATION_CHOICES] as const).map((choice) => {
          const checked = shownChoice === choice;
          return (
            <SettingsRow
              key={choice}
              checked={checked}
              disabled={!editable}
              disclosure={false}
              supportingText={
                choice === "default"
                  ? inherited
                  : choice === "custom" && checked
                    ? kindCount(exception.kinds, text)
                    : choice === "nothing"
                      ? undefined
                      : t(CHOICE_HINT_KEYS[choice])
              }
              trailing={checked ? <Check size={18} color={accent} /> : null}
              onPress={() => choose(choice)}
            >
              <Typography.Paragraph>
                {t(choice === "default" ? "mobile.settings.notificationRules.level.default" : CHOICE_KEYS[choice])}
              </Typography.Paragraph>
            </SettingsRow>
          );
        })}
      </SettingsSection>
      {shownChoice === "custom" ? (
        <NotificationKindSections
          kinds={exception.kinds}
          disabled={!editable}
          onToggle={(kind, on) => save({ level: "custom", kinds: toggledKinds(exception.kinds, kind, on) })}
        />
      ) : null}
      <SettingsSection
        footer={
          pausedUntil === undefined || pausedUntil === null
            ? undefined
            : !rules?.pauses
              ? t("mobile.settings.notificationRules.updateForPause", { servers: server.name })
              : exception.mute?.silent
                ? t("mobile.settings.notificationRules.pausedFooter")
                : undefined
        }
      >
        <NotificationPauseRow
          until={pausedUntil}
          enabled={editable}
          onChange={(until) => save({ mute: until === null ? null : { until, silent: true } })}
        />
      </SettingsSection>
      {stored ? (
        <SettingsSection footer={t("mobile.settings.notificationRules.removeFooter", { name })}>
          <SettingsRow
            leading={<RowIcon icon={Trash2} tone="danger" />}
            disclosure={false}
            disabled={!editable}
            onPress={() => {
              void haptics.notification("warning");
              removeException(serverId, scope, id);
              onRemoved?.();
            }}
          >
            <Typography.Paragraph className="text-danger-text">
              {t("mobile.settings.notificationRules.remove")}
            </Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
      ) : null}
    </SettingsContent>
  );
}

function EditorStatus({
  server,
  loaded,
  failed,
  retrying,
  onRetry,
}: {
  server: MobileServer;
  loaded: boolean;
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { t } = useText();
  if (server.state !== "online")
    return (
      <SettingsSection>
        <SettingsRow>
          <Typography.Paragraph className="text-grouped-secondary">
            {t("mobile.settings.notificationRules.editorOffline", { server: server.name })}
          </Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
    );
  if (loaded || !failed) return null;
  return (
    <RetryLine
      message={t("mobile.settings.notificationRules.loadFailed", { server: server.name })}
      retrying={retrying}
      onRetry={onRetry}
    />
  );
}
