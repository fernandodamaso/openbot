import {
  canAdministerServer,
  type NotificationRuleLevel,
  type ServerNotificationLevel,
  type ServerSummary,
} from "@openbot/contracts/ipc";
import type { AppFormat, AppTextKey, AppTranslate } from "@openbot/i18n";
import {
  NOTIFICATION_PAUSES,
  type NotificationPause,
  notificationPauseEnd,
  ownServerPause,
  type ServerNotificationChange,
} from "@openbot/team-client/notification-rules";
import {
  Bell,
  BellOff,
  ChevronRight,
  type ContextMenu,
  EyeOff,
  LogOut,
  RotateCcw,
  Server,
  SlidersHorizontal,
  Trash2,
} from "@openbot/ui";
import { For, Show } from "solid-js";
import { MenuMark } from "../../components/MenuMark";
import { useText } from "../../text";

export const NOTIFICATION_PAUSE_LABELS = {
  hour: "server.pause.for1Hour",
  tomorrow: "server.pause.untilTomorrow",
} as const satisfies Record<NotificationPause, AppTextKey>;

export const SERVER_NOTIFICATION_LEVEL_LABELS = {
  all: "server.notificationLevel.all",
  "needs-me": "server.notificationLevel.needsMe",
  nothing: "server.notificationLevel.nothing",
} as const satisfies Record<ServerNotificationLevel, AppTextKey>;

const SERVER_LEVELS = ["all", "needs-me", "nothing"] as const satisfies readonly ServerNotificationLevel[];

export function notificationPauseText(until: number | null, t: AppTranslate, format: AppFormat): string {
  if (until === null) return t("server.pause.paused");
  const end = new Date(until);
  const sameDay = end.toDateString() === new Date().toDateString();
  const time = format.date(end, {
    hour: "numeric",
    minute: "2-digit",
    ...(sameDay ? {} : { weekday: "short" }),
  });
  return t("server.pause.pausedUntil", { time });
}

export type ServerActionMenu = Pick<
  typeof ContextMenu,
  "Item" | "Sub" | "SubTrigger" | "SubContent" | "Portal" | "RadioGroup" | "RadioItem" | "Separator"
>;

export interface ServerActionCallbacks {
  onChangeNotifications?: ((serverId: string, change: ServerNotificationChange) => void) | undefined;
  onOpenNotificationSettings?: ((serverId: string, trigger: HTMLElement | null) => void) | undefined;
  onOpenSettings?: ((serverId: string, trigger: HTMLElement | null) => void) | undefined;
  onLeave?: ((serverId: string, trigger: HTMLElement | null) => void) | undefined;
  onDelete?: ((serverId: string, trigger: HTMLElement | null) => void) | undefined;
  onRemove?: ((serverId: string, trigger: HTMLElement | null) => void) | undefined;
  canRemove?: ((serverId: string) => boolean) | undefined;
  canDelete?: ((serverId: string) => boolean) | undefined;
  onRestart?: ((serverId: string, trigger: HTMLElement | null) => void) | undefined;
  canRestart?: ((serverId: string) => boolean) | undefined;
  onHide?: ((serverId: string) => void) | undefined;
  canHide?: ((serverId: string) => boolean) | undefined;
  planDeletesAt?: ((serverId: string) => number | null) | undefined;
  onRenewPlan?: ((serverId: string) => Promise<void>) | undefined;
}

function levelLabel(level: Exclude<NotificationRuleLevel, "default">): AppTextKey {
  return level === "custom" ? "settings.notificationRules.levelCustom" : SERVER_NOTIFICATION_LEVEL_LABELS[level];
}

function ServerNotificationItems(props: {
  menu: ServerActionMenu;
  server: ServerSummary;
  trigger: () => HTMLElement | null;
  onChange: (change: ServerNotificationChange) => void;
  onOpenSettings: ServerActionCallbacks["onOpenNotificationSettings"];
}) {
  const { t, format } = useText();
  const Menu = props.menu;
  const choice = () => props.server.notificationChoice;
  const offline = () => props.server.state !== "online";
  const ownPause = () => ownServerPause(props.server);
  const quiet = () => {
    const everything = props.server.everythingPausedUntil;
    return ownPause() ?? (everything === undefined ? null : { until: everything });
  };
  const level = () => {
    const current = choice();
    return current ? (current.own ?? current.fallback) : props.server.notificationLevel;
  };
  const checked = () => {
    if (ownPause()) return "";
    const current = choice();
    return current ? (current.own ?? "default") : props.server.notificationLevel;
  };
  const state = () => {
    const pause = quiet();
    return pause ? notificationPauseText(pause.until, t, format) : t(levelLabel(level()));
  };
  const openSettings = () => props.onOpenSettings?.(props.server.id, props.trigger());
  function select(value: string): void {
    if (value === "custom") {
      openSettings();
      return;
    }
    const next = value === "default" ? value : SERVER_LEVELS.find((candidate) => candidate === value);
    if (next && next !== checked()) props.onChange({ type: "level", level: next });
  }
  return (
    <>
      <Menu.Sub>
        <Menu.SubTrigger class="server-rail-menu-detail-item">
          <Show
            when={quiet() || level() === "nothing"}
            fallback={<Bell class="agent-context-icon size-4" aria-hidden="true" />}
          >
            <BellOff class="agent-context-icon size-4" aria-hidden="true" />
          </Show>
          <span class="server-rail-menu-label">
            <span>{t("settings.notificationRules.notifications")}</span>
            <span class="server-rail-menu-detail">{state()}</span>
          </span>
          <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
        </Menu.SubTrigger>
        <Menu.Portal>
          <Menu.SubContent
            class="ui-action-menu agent-context-menu"
            aria-label={t("settings.notificationRules.notifications")}
          >
            <Show when={ownPause()}>
              {(pause) => (
                <>
                  <Menu.Item
                    class="server-rail-menu-detail-item"
                    disabled={offline() && Boolean(choice()?.pause)}
                    onSelect={() => props.onChange({ type: "resume" })}
                  >
                    <Bell class="agent-context-icon size-4" aria-hidden="true" />
                    <span class="server-rail-menu-label">
                      <span>{t("server.pause.resumeNow")}</span>
                      <span class="server-rail-menu-detail">{notificationPauseText(pause().until, t, format)}</span>
                    </span>
                  </Menu.Item>
                  <Menu.Separator />
                </>
              )}
            </Show>
            <Menu.RadioGroup value={checked()} onChange={select}>
              <Show when={choice()}>
                {(current) => (
                  <Menu.RadioItem closeOnSelect disabled={offline()} value="default">
                    <MenuMark on={checked() === "default"} />
                    <span>{t("settings.notificationRules.useDefault")}</span>
                    <span class="ui-menu-trailing">{t(levelLabel(current().fallback))}</span>
                  </Menu.RadioItem>
                )}
              </Show>
              <For each={SERVER_LEVELS}>
                {(item) => (
                  <Menu.RadioItem closeOnSelect disabled={offline()} value={item}>
                    <MenuMark on={checked() === item} />
                    <span>{t(SERVER_NOTIFICATION_LEVEL_LABELS[item])}</span>
                  </Menu.RadioItem>
                )}
              </For>
              <Show when={choice()?.own === "custom" && props.onOpenSettings}>
                <Menu.RadioItem closeOnSelect value="custom">
                  <MenuMark on={checked() === "custom"} />
                  <span>{t(levelLabel("custom"))}</span>
                </Menu.RadioItem>
              </Show>
            </Menu.RadioGroup>
            <Menu.Separator />
            <For each={NOTIFICATION_PAUSES}>
              {(pause) => (
                <Menu.Item
                  onSelect={() => props.onChange({ type: "pause", until: notificationPauseEnd(pause, Date.now()) })}
                >
                  <span>{t(NOTIFICATION_PAUSE_LABELS[pause])}</span>
                </Menu.Item>
              )}
            </For>
            <Show when={props.onOpenSettings}>
              <Menu.Separator />
              <Menu.Item onSelect={openSettings}>
                <SlidersHorizontal class="agent-context-icon size-4" aria-hidden="true" />
                <span>{t("server.rail.notificationSettings")}</span>
              </Menu.Item>
            </Show>
          </Menu.SubContent>
        </Menu.Portal>
      </Menu.Sub>
      <Menu.Separator />
    </>
  );
}

export function accountRestartsServer(server: Pick<ServerSummary, "hosted" | "restartAvailable">): boolean {
  return server.hosted === true && server.restartAvailable !== false;
}

export function ServerActionItems(
  props: ServerActionCallbacks & {
    menu: ServerActionMenu;
    server: ServerSummary;
    trigger: () => HTMLElement | null;
  },
) {
  const { t } = useText();
  const canLeave = () => Boolean(props.onLeave) && props.server.kind === "remote" && props.server.role !== "owner";
  const canDelete = () => Boolean(props.onDelete) && Boolean(props.canDelete?.(props.server.id));
  const canRemove = () =>
    Boolean(props.onRemove) &&
    props.server.kind === "remote" &&
    props.server.role === "owner" &&
    Boolean(props.canRemove?.(props.server.id));
  const canRestart = () =>
    Boolean(props.onRestart) &&
    props.server.kind === "remote" &&
    canAdministerServer(props.server.role) &&
    !(props.server.hostedSleep === "waking" && props.server.hostedStart?.step !== "openbot") &&
    (accountRestartsServer(props.server) || Boolean(props.canRestart?.(props.server.id)));
  const canHide = () => Boolean(props.onHide) && Boolean(props.canHide?.(props.server.id));
  const Menu = props.menu;
  return (
    <>
      <Show when={props.onChangeNotifications}>
        {(change) => (
          <ServerNotificationItems
            menu={props.menu}
            server={props.server}
            trigger={props.trigger}
            onChange={(next) => change()(props.server.id, next)}
            onOpenSettings={props.onOpenNotificationSettings}
          />
        )}
      </Show>
      <Show when={props.onOpenSettings}>
        <Menu.Item onSelect={() => props.onOpenSettings?.(props.server.id, props.trigger())}>
          <Server class="agent-context-icon" />
          <span>{t("server.rail.settings")}</span>
        </Menu.Item>
      </Show>
      <Show when={canRestart() || canLeave() || canDelete() || canRemove() || canHide()}>
        <Menu.Separator />
        <Show when={canHide()}>
          <Menu.Item onSelect={() => props.onHide?.(props.server.id)}>
            <EyeOff class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("server.rail.hide")}</span>
          </Menu.Item>
        </Show>
        <Show when={canRestart()}>
          <Menu.Item onSelect={() => props.onRestart?.(props.server.id, props.trigger())}>
            <RotateCcw class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("server.rail.restart")}</span>
          </Menu.Item>
        </Show>
        <Show when={canLeave()}>
          <Menu.Item
            class="ui-action-menu-danger agent-context-danger"
            onSelect={() => props.onLeave?.(props.server.id, props.trigger())}
          >
            <LogOut class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("server.rail.leave")}</span>
          </Menu.Item>
        </Show>
        <Show when={canRemove()}>
          <Menu.Item
            class="ui-action-menu-danger agent-context-danger"
            onSelect={() => props.onRemove?.(props.server.id, props.trigger())}
          >
            <Trash2 class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("server.rail.remove")}</span>
          </Menu.Item>
        </Show>
        <Show when={canDelete()}>
          <Menu.Item
            class="ui-action-menu-danger agent-context-danger"
            onSelect={() => props.onDelete?.(props.server.id, props.trigger())}
          >
            <Trash2 class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("server.rail.delete")}</span>
          </Menu.Item>
        </Show>
      </Show>
    </>
  );
}
