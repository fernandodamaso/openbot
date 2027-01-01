import {
  NEEDS_ME_NOTIFICATION_KINDS,
  NOTIFICATION_AWAY_SECONDS,
  NOTIFICATION_DEVICES,
  NOTIFICATION_KINDS,
  NOTIFICATION_SERVER_SCOPE_ID,
  type NotificationDefaults,
  type NotificationException,
  type NotificationKind,
  type NotificationRules as NotificationRuleSet,
  type NotificationScope,
  type ServerSummary,
} from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import {
  changeNotificationException,
  choiceForKinds,
  effectiveNotificationKinds,
  findNotificationException,
  kindsForLevel,
  NOTIFICATION_PAUSES,
  type NotificationChoice,
  notificationExceptionShows,
  notificationMuteActive,
  notificationPauseEnd,
  notificationsPausedUntil,
  notificationTargetOf,
} from "@openbot/team-client/notification-rules";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Bell,
  BellOff,
  Button,
  Checkbox,
  ChevronDown,
  ChevronsUpDown,
  Dialog,
  DropdownMenu,
  Hash,
  IconButton,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Plus,
  RadioGroup,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  SwitchField,
  X,
} from "@openbot/ui";
import { SearchPicker } from "@openbot/ui/components/SearchPicker";
import { createEffect, createSignal, createUniqueId, For, onCleanup, Show, untrack } from "solid-js";
import { MenuMark } from "../../components/MenuMark";
import type { AgentProfile } from "../../data";
import { spotlight } from "../../spotlight";
import { type TextValue, useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { NOTIFICATION_PAUSE_LABELS, notificationPauseText } from "../servers/ServerActionItems";
import { ServerMark } from "../servers/ServerRail";
import { createNotificationChange } from "./NotificationMatrix";

export interface NotificationRulesAgent extends Pick<AgentProfile, "avatarSeed" | "avatarHue" | "avatarUrl"> {
  id: string;
  name: string;
  detail: string;
}

export interface NotificationRulesChannel {
  id: string;
  name: string;
}

export interface NotificationRulesServer {
  id: string;
  name: string;
  logoUrl: string | null;
  appearance: NonNullable<ServerSummary["appearance"]> | null;
  offline: boolean;
  keepsPause: boolean;
  status: "loading" | "failed" | "ready";
  rules: NotificationRuleSet | null;
  agents: readonly NotificationRulesAgent[];
  channels: readonly NotificationRulesChannel[];
}

export interface NotificationRulesProps {
  servers: readonly NotificationRulesServer[];
  defaults: NotificationDefaults | null;
  onlyMyAgentsAvailable?: boolean | undefined;
  onSetDefaults: (defaults: NotificationDefaults) => Promise<void>;
  onSetException: (serverId: string, exception: NotificationException) => Promise<void>;
  onRemoveException: (serverId: string, scope: NotificationScope, id: string) => Promise<void>;
  onRetry?: ((serverId: string) => void) | undefined;
  focusRequest?: { serverId: string; nonce: number } | null | undefined;
  menuMount?: HTMLElement | undefined;
}

type KindGroup = "needs-me" | "updates";

const KIND_GROUPS: readonly KindGroup[] = ["needs-me", "updates"];
const CHOICES: readonly NotificationChoice[] = ["all", "needs-me", "nothing", "custom"];
const LEVEL_CHOICES = ["all", "needs-me", "nothing"] as const satisfies readonly NotificationChoice[];
const SCOPE_ORDER: readonly NotificationScope[] = ["server", "agent", "channel"];
const SHOWN_EXCEPTIONS = 6;
const PHONE_ALWAYS = "always";
const PHONE_NEVER = "never";

const GROUP_TITLES = {
  "needs-me": "settings.notificationRules.groupNeedsMe",
  updates: "settings.notificationRules.groupUpdates",
} as const satisfies Record<KindGroup, AppTextKey>;

const KIND_TITLES = {
  input: "settings.notificationRules.kindInput",
  approval: "settings.notificationRules.kindApproval",
  "sign-in": "settings.notificationRules.kindSignIn",
  browser: "settings.notificationRules.kindBrowser",
  reply: "settings.notificationRules.kindReply",
  failed: "settings.notificationRules.kindFailed",
  workflow: "settings.notificationRules.kindWorkflow",
  channel: "settings.notificationRules.kindChannel",
  thread: "settings.notificationRules.kindThread",
} as const satisfies Record<NotificationKind, AppTextKey>;

const CHOICE_LABELS = {
  all: "server.notificationLevel.all",
  "needs-me": "server.notificationLevel.needsMe",
  nothing: "server.notificationLevel.nothing",
  custom: "settings.notificationRules.chooseKinds",
} as const satisfies Record<NotificationChoice, AppTextKey>;

const CHOICE_DETAILS = {
  all: "settings.notificationRules.levelAllDetail",
  "needs-me": "settings.notificationRules.levelNeedsMeDetail",
  nothing: "settings.notificationRules.levelNothingDetail",
  custom: "settings.notificationRules.chooseKindsDetail",
} as const satisfies Record<NotificationChoice, AppTextKey>;

const DEVICE_TITLES = {
  computer: "settings.notificationRules.deviceComputer",
  phone: "settings.notificationRules.devicePhone",
} as const satisfies Record<(typeof NOTIFICATION_DEVICES)[number], AppTextKey>;

function kindsOf(group: KindGroup): NotificationKind[] {
  return NOTIFICATION_KINDS.filter((kind) => NEEDS_ME_NOTIFICATION_KINDS.includes(kind) === (group === "needs-me"));
}

function isChoice(value: string): value is NotificationChoice {
  return CHOICES.some((choice) => choice === value);
}

function withKind(kinds: readonly NotificationKind[], kind: NotificationKind, on: boolean): NotificationKind[] {
  return NOTIFICATION_KINDS.filter((item) => (item === kind ? on : kinds.includes(item)));
}

function kindCount(text: TextValue, kinds: readonly NotificationKind[]): string {
  return text.t("settings.notificationRules.kindCount", {
    on: text.format.number(kinds.length),
    total: text.format.number(NOTIFICATION_KINDS.length),
  });
}

function serverException(rules: NotificationRuleSet): NotificationException | undefined {
  return findNotificationException(rules, "server", NOTIFICATION_SERVER_SCOPE_ID);
}

function targetKinds(rules: NotificationRuleSet, scope: NotificationScope, id: string): NotificationKind[] {
  return effectiveNotificationKinds(rules, notificationTargetOf(scope, id));
}

function exceptionState(text: TextValue, rules: NotificationRuleSet, exception: NotificationException, now: number) {
  if (notificationMuteActive(exception, now))
    return notificationPauseText(exception.mute?.until ?? null, text.t, text.format);
  if (exception.level === "default") {
    const choice = choiceForKinds(targetKinds(rules, exception.scope, exception.id));
    return choice === "custom"
      ? kindCount(text, targetKinds(rules, exception.scope, exception.id))
      : text.t(CHOICE_LABELS[choice]);
  }
  if (exception.level === "custom")
    return exception.kinds.length === 0 ? text.t(CHOICE_LABELS.nothing) : kindCount(text, exception.kinds);
  return text.t(CHOICE_LABELS[exception.level]);
}

function onlyDevice(text: TextValue, exception: NotificationException): string | null {
  const on = NOTIFICATION_DEVICES.filter((device) => exception.devices[device]);
  if (on.length === NOTIFICATION_DEVICES.length) return null;
  const [only] = on;
  if (!only) return text.t("settings.notificationRules.noDevices");
  return text.t("settings.notificationRules.deviceOnly", { device: text.t(DEVICE_TITLES[only]) });
}

interface TargetInfo {
  name: string;
  agent?: NotificationRulesAgent | undefined;
}

function targetInfo(
  text: TextValue,
  server: NotificationRulesServer,
  scope: NotificationScope,
  id: string,
): TargetInfo {
  if (scope === "server") return { name: server.name };
  if (scope === "agent") {
    const agent = server.agents.find((candidate) => candidate.id === id);
    return agent
      ? { name: agent.name, agent }
      : { name: text.t("settings.notificationRules.unknownAgent"), agent: undefined };
  }
  const channel = server.channels.find((candidate) => candidate.id === id);
  return {
    name: channel ? `#${channel.name}` : text.t("settings.notificationRules.unknownChannel"),
  };
}

function TargetFace(props: {
  server: NotificationRulesServer;
  scope: NotificationScope;
  agent?: NotificationRulesAgent | undefined;
}) {
  return (
    <Show
      when={props.scope === "agent" ? props.agent : undefined}
      fallback={
        <Show
          when={props.scope === "server"}
          fallback={
            <span class="notification-rules-face notification-rules-channel-face" aria-hidden="true">
              <Hash />
            </span>
          }
        >
          <span class="notification-rules-face notification-rules-server-face" aria-hidden="true">
            <ServerMark server={props.server} />
          </span>
        </Show>
      }
    >
      {(agent) => (
        <span class="integrations-agent-face" data-size="sm" aria-hidden="true">
          <AgentAvatar agent={agent()} motion="idle" />
        </span>
      )}
    </Show>
  );
}

function ChoiceSelect<Choice extends string>(props: {
  label: string;
  options: readonly Choice[];
  value: Choice;
  name: (value: Choice) => string;
  disabled?: boolean | undefined;
  mount?: HTMLElement | undefined;
  onChange: (value: Choice) => void;
}) {
  return (
    <Select<Choice>
      class="settings-modal-select notification-rules-select"
      options={[...props.options]}
      optionTextValue={props.name}
      value={props.value}
      disabled={props.disabled === true}
      onChange={(value) => value !== null && props.onChange(value)}
      placement="bottom-end"
      itemComponent={(itemProps) => (
        <SelectItem item={itemProps.item}>{props.name(itemProps.item.rawValue)}</SelectItem>
      )}
    >
      <SelectTrigger size="sm" aria-label={props.label}>
        <SelectValue<Choice>>{(state) => props.name(state.selectedOption())}</SelectValue>
      </SelectTrigger>
      <SelectContent mount={props.mount} />
    </Select>
  );
}

function KindChoices(props: {
  kinds: readonly NotificationKind[];
  onChange: (kind: NotificationKind, on: boolean) => void;
}) {
  const { t } = useText();
  const id = createUniqueId();
  return (
    <div class="notification-rules-kinds">
      <For each={KIND_GROUPS}>
        {(group) => (
          <fieldset class="notification-rules-kind-group">
            <legend>{t(GROUP_TITLES[group])}</legend>
            <For each={kindsOf(group)}>
              {(kind) => (
                <label class="notification-rules-kind" for={`${id}-${kind}`}>
                  <Checkbox
                    id={`${id}-${kind}`}
                    checked={props.kinds.includes(kind)}
                    onChange={(event) => props.onChange(kind, event.currentTarget.checked)}
                  />
                  <span>{t(KIND_TITLES[kind])}</span>
                </label>
              )}
            </For>
          </fieldset>
        )}
      </For>
    </div>
  );
}

interface ExceptionTarget {
  key: string;
  serverId: string;
  scope: NotificationScope;
  id: string;
}

function targetKey(serverId: string, scope: NotificationScope, id: string): string {
  return `${serverId} ${scope}:${id}`;
}

export function NotificationRules(props: NotificationRulesProps) {
  const text = useText();
  const { t } = text;
  const { run } = createNotificationChange();
  const [choosesKinds, setChoosesKinds] = createSignal(false);
  const [showsAll, setShowsAll] = createSignal(false);
  const [openRule, setOpenRule] = createSignal<string | null>(null);
  const [kindsFor, setKindsFor] = createSignal<ExceptionTarget | null>(null);
  const [tick, setTick] = createSignal(0);
  const rows = new Map<string, HTMLElement>();
  let levels: HTMLDivElement | undefined;
  let handledFocus = 0;
  const now = () => {
    tick();
    return Date.now();
  };

  function changeDefaults(change: Partial<NotificationDefaults>): void {
    const current = props.defaults;
    if (!current) return;
    run(() => props.onSetDefaults({ ...current, ...change }));
  }

  function resume(): void {
    const current = props.defaults;
    if (!current) return;
    const { pausedUntil: _ended, ...rest } = current;
    run(() => props.onSetDefaults(rest));
  }

  const readyServers = () => props.servers.filter((server) => server.status === "ready" && server.rules !== null);
  const findServer = (serverId: string) => props.servers.find((server) => server.id === serverId);
  const canPause = () => readyServers().some((server) => server.keepsPause && !server.offline);
  const kinds = () => props.defaults?.kinds ?? [];
  const choice = (): NotificationChoice | "" => {
    if (!props.defaults) return "";
    return choosesKinds() ? "custom" : choiceForKinds(props.defaults.kinds);
  };
  const pausedUntil = () => (props.defaults ? notificationsPausedUntil({ defaults: props.defaults }, now()) : null);
  const serversWithoutPause = () => {
    const wanted = pausedUntil() !== null || props.defaults?.phoneOff === true;
    const time = now();
    return readyServers().filter(
      (server) =>
        !server.keepsPause &&
        !server.offline &&
        (wanted ||
          server.rules?.exceptions.some(({ mute }) => mute && (mute.until === null || mute.until > time)) === true),
    );
  };

  createEffect(
    () => {
      const time = now();
      const ends = readyServers().flatMap((server) =>
        (server.rules?.exceptions ?? []).flatMap((exception) => exception.mute?.until ?? []),
      );
      const paused = props.defaults?.pausedUntil;
      return Math.min(...[...ends, ...(paused === undefined ? [] : [paused])].filter((end) => end > time));
    },
    (end) => {
      if (!Number.isFinite(end)) return;
      const timer = setTimeout(() => setTick((count) => count + 1), Math.min(end - Date.now() + 1, 2_147_483_647));
      return () => clearTimeout(timer);
    },
  );

  function chooseLevel(value: string): void {
    if (!isChoice(value) || value === choice()) return;
    setChoosesKinds(value === "custom");
    if (value !== "custom") changeDefaults({ kinds: kindsForLevel(value) });
    else if (kinds().length === 0) changeDefaults({ kinds: [...NEEDS_ME_NOTIFICATION_KINDS] });
  }

  const exceptionRows = () =>
    readyServers().flatMap((server) => {
      const rules = server.rules;
      if (!rules) return [];
      const name = (exception: NotificationException) => targetInfo(text, server, exception.scope, exception.id).name;
      return rules.exceptions
        .filter((exception) => notificationExceptionShows(exception, now()))
        .sort(
          (left, right) =>
            SCOPE_ORDER.indexOf(left.scope) - SCOPE_ORDER.indexOf(right.scope) ||
            name(left).localeCompare(name(right), text.format.locale),
        )
        .map((exception) => ({
          key: targetKey(server.id, exception.scope, exception.id),
          server,
          rules,
          exception,
        }));
    });
  const shownRows = () => {
    const all = exceptionRows();
    return showsAll() || all.length <= SHOWN_EXCEPTIONS + 1 ? all : all.slice(0, SHOWN_EXCEPTIONS);
  };
  const hiddenRows = () => exceptionRows().length - shownRows().length;
  const unavailableServers = () => props.servers.filter((server) => server.status !== "ready");

  const addable = () => {
    const taken = new Set(exceptionRows().map((row) => row.key));
    return readyServers()
      .filter((server) => !server.offline)
      .flatMap((server) => [
        { server, scope: "server" as const, id: NOTIFICATION_SERVER_SCOPE_ID },
        ...server.agents.map((agent) => ({ server, scope: "agent" as const, id: agent.id })),
        ...server.channels.map((channel) => ({ server, scope: "channel" as const, id: channel.id })),
      ])
      .map((target) => ({ ...target, key: targetKey(target.server.id, target.scope, target.id) }))
      .filter((target) => !taken.has(target.key));
  };

  function saveException(
    target: Omit<ExceptionTarget, "key">,
    change: Parameters<typeof changeNotificationException>[3],
  ) {
    const rules = findServer(target.serverId)?.rules;
    if (!rules) return;
    const next = changeNotificationException(rules, target.scope, target.id, change);
    run(() =>
      notificationExceptionShows(next, now())
        ? props.onSetException(target.serverId, next)
        : props.onRemoveException(target.serverId, target.scope, target.id),
    );
  }

  function addException(target: ExceptionTarget): void {
    const rules = findServer(target.serverId)?.rules;
    if (!rules) return;
    const level = targetKinds(rules, target.scope, target.id).length === 0 ? "all" : "nothing";
    saveException(target, { level, kinds: [], mute: null });
    setShowsAll(true);
    requestAnimationFrame(() => {
      rows.get(target.key)?.scrollIntoView({ block: "nearest" });
      setOpenRule(target.key);
    });
  }

  createEffect(
    () => {
      const request = props.focusRequest;
      if (!request || request.nonce === handledFocus) return null;
      const server = findServer(request.serverId);
      if (server?.status === "loading") return null;
      const own = server?.rules ? serverException(server.rules) : undefined;
      return { request, hasException: own !== undefined && notificationExceptionShows(own, Date.now()) };
    },
    (focus) => {
      if (!focus) return;
      handledFocus = focus.request.nonce;
      if (focus.hasException) setShowsAll(true);
      requestAnimationFrame(() => {
        const key = targetKey(focus.request.serverId, "server", NOTIFICATION_SERVER_SCOPE_ID);
        const row = focus.hasException ? rows.get(key) : undefined;
        if (!row) {
          levels?.scrollIntoView({ block: "center" });
          spotlight(() => levels ?? null);
          return;
        }
        spotlight(() => rows.get(key) ?? null);
        row.scrollIntoView({ block: "center" });
        row.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
      });
    },
  );

  const phone = () => {
    const defaults = props.defaults;
    if (defaults?.phoneOff) return PHONE_NEVER;
    return defaults?.phoneOnlyWhenAway === false ? PHONE_ALWAYS : String(defaults?.awayAfterSeconds ?? 30);
  };
  const phoneOptions = () => [
    PHONE_ALWAYS,
    ...NOTIFICATION_AWAY_SECONDS.map(String),
    ...(canPause() || phone() === PHONE_NEVER ? [PHONE_NEVER] : []),
  ];
  const phoneName = (value: string) => {
    if (value === PHONE_ALWAYS) return t("settings.notificationRules.phoneAlways");
    if (value === PHONE_NEVER) return t("settings.notificationRules.phoneNever");
    const seconds = Number(value);
    return seconds < 60
      ? t("settings.notificationRules.phoneAfterSeconds", { count: seconds })
      : t("settings.notificationRules.phoneAfterMinutes", { count: seconds / 60 });
  };
  const phoneDetail = () => {
    if (phone() === PHONE_ALWAYS) return t("settings.notificationRules.phoneAlwaysDetail");
    if (phone() === PHONE_NEVER) return t("settings.notificationRules.phoneNeverDetail");
    return t("settings.notificationRules.phoneAwayDetail");
  };
  function choosePhone(value: string): void {
    if (value === phone()) return;
    if (value === PHONE_NEVER) changeDefaults({ phoneOff: true });
    else if (value === PHONE_ALWAYS) changeDefaults({ phoneOff: false, phoneOnlyWhenAway: false });
    else changeDefaults({ phoneOff: false, phoneOnlyWhenAway: true, awayAfterSeconds: Number(value) });
  }

  return (
    <div class="notification-rules">
      <Show when={pausedUntil()}>
        {(until) => (
          <Alert tone="neutral" class="notification-rules-paused">
            <AlertIcon>
              <BellOff aria-hidden="true" />
            </AlertIcon>
            <AlertContent>
              <AlertDescription>
                {t("settings.notificationRules.pausedDetail", {
                  state: notificationPauseText(until(), t, text.format),
                })}
              </AlertDescription>
            </AlertContent>
            <Button type="button" size="sm" variant="ghost" onClick={resume}>
              {t("server.pause.resume")}
            </Button>
          </Alert>
        )}
      </Show>
      <SettingsSection
        data-settings-row="settings.notificationRules.notifyAbout"
        title={t("settings.notificationRules.notifyAbout")}
        description={t("settings.notificationRules.notifyAboutDetail")}
        actions={
          <Show when={canPause() && pausedUntil() === null}>
            <DropdownMenu.Root placement="bottom-end" gutter={4} modal={false}>
              <DropdownMenu.Trigger class="ui-button ui-button-variant-ghost ui-button-size-sm">
                <BellOff aria-hidden="true" />
                {t("server.pause.pause")}
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal mount={props.menuMount ?? document.body}>
                <DropdownMenu.Content>
                  <For each={NOTIFICATION_PAUSES}>
                    {(pause) => (
                      <DropdownMenu.Item
                        onSelect={() => changeDefaults({ pausedUntil: notificationPauseEnd(pause, Date.now()) })}
                      >
                        <span>{t(NOTIFICATION_PAUSE_LABELS[pause])}</span>
                      </DropdownMenu.Item>
                    )}
                  </For>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </Show>
        }
      >
        <div class="notification-rules-stack">
          <div
            class="ui-item-group settings-modal-card"
            ref={(element) => {
              levels = element;
            }}
          >
            <RadioGroup.Root
              class="notification-rules-levels"
              aria-label={t("settings.notificationRules.notifyAbout")}
              value={choice()}
              disabled={!props.defaults}
              onChange={chooseLevel}
            >
              <For each={CHOICES}>
                {(item) => (
                  <RadioGroup.Item value={item} class="notification-rules-level">
                    <RadioGroup.ItemInput class="sr-only notification-rules-level-input" />
                    <MenuMark on={choice() === item} />
                    <span class="notification-rules-level-copy">
                      <RadioGroup.ItemLabel class="notification-rules-level-label">
                        {t(CHOICE_LABELS[item])}
                      </RadioGroup.ItemLabel>
                      <RadioGroup.ItemDescription class="notification-rules-detail">
                        {item === "custom" && choice() === "custom"
                          ? kindCount(text, kinds())
                          : t(CHOICE_DETAILS[item])}
                      </RadioGroup.ItemDescription>
                    </span>
                  </RadioGroup.Item>
                )}
              </For>
            </RadioGroup.Root>
            <Show when={choice() === "custom"}>
              <KindChoices
                kinds={kinds()}
                onChange={(kind, on) => {
                  setChoosesKinds(true);
                  changeDefaults({ kinds: withKind(kinds(), kind, on) });
                }}
              />
            </Show>
          </div>
          <Show when={props.onlyMyAgentsAvailable}>
            <ItemGroup class="settings-modal-card">
              <SwitchField
                checked={props.defaults?.onlyMyAgents === true}
                disabled={!props.defaults}
                onChange={(checked) => changeDefaults({ onlyMyAgents: checked })}
                label={t("settings.notificationRules.onlyMyAgents")}
                description={t("settings.notificationRules.onlyMyAgentsDetail")}
              />
            </ItemGroup>
          </Show>
          <Show when={serversWithoutPause().length > 0}>
            <p class="notification-rules-detail notification-rules-note">
              {t("settings.notificationRules.updateForPause", {
                servers: text.format.list(serversWithoutPause().map((server) => server.name)),
              })}
            </p>
          </Show>
        </div>
      </SettingsSection>

      <SettingsSection
        title={t("settings.notificationRules.exceptions")}
        description={t("settings.notificationRules.exceptionsDescription")}
      >
        <ItemGroup class="settings-modal-card">
          <For each={shownRows()} keyed={(row) => row.key}>
            {(row) => {
              const key = untrack(() => row().key);
              onCleanup(() => rows.delete(key));
              const info = () => targetInfo(text, row().server, row().exception.scope, row().exception.id);
              const target = (): ExceptionTarget => ({
                key,
                serverId: row().server.id,
                scope: row().exception.scope,
                id: row().exception.id,
              });
              const where = () =>
                row().exception.scope === "server" ? t("settings.notificationRules.kindServer") : row().server.name;
              const detail = () =>
                row().server.offline
                  ? t("settings.notificationRules.offline")
                  : [where(), onlyDevice(text, row().exception)].filter(Boolean).join(" · ");
              return (
                <Item
                  class="settings-modal-row notification-rules-row"
                  size="compact"
                  data-quiet={pausedUntil() !== null ? "" : undefined}
                  ref={(element) => {
                    rows.set(key, element);
                  }}
                >
                  <ItemMedia class="notification-rules-media">
                    <TargetFace server={row().server} scope={row().exception.scope} agent={info().agent} />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{info().name}</ItemTitle>
                    <ItemDescription class="notification-rules-summary">{detail()}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <RuleMenu
                      name={info().name}
                      state={exceptionState(text, row().rules, row().exception, now())}
                      exception={row().exception}
                      paused={notificationMuteActive(row().exception, now())}
                      disabled={row().server.offline}
                      open={openRule() === key}
                      onOpenChange={(open) => setOpenRule(open ? key : null)}
                      menuMount={props.menuMount}
                      onChange={(change) => saveException(target(), change)}
                      onChooseKinds={() => {
                        const exception = row().exception;
                        const shown = targetKinds(row().rules, exception.scope, exception.id);
                        saveException(target(), {
                          level: "custom",
                          kinds:
                            exception.level === "custom" || shown.length > 0 ? shown : [...NEEDS_ME_NOTIFICATION_KINDS],
                          mute: null,
                        });
                        setKindsFor(target());
                      }}
                    />
                    <IconButton
                      label={t("settings.notificationRules.removeFor", { name: info().name })}
                      variant="ghost"
                      size="icon-sm"
                      disabled={row().server.offline}
                      onClick={() => {
                        const { serverId, scope, id } = target();
                        run(() => props.onRemoveException(serverId, scope, id));
                      }}
                    >
                      <X />
                    </IconButton>
                  </ItemActions>
                </Item>
              );
            }}
          </For>
          <Show when={hiddenRows() > 0}>
            <Item class="settings-modal-row" size="compact">
              <Button type="button" size="sm" variant="ghost" onClick={() => setShowsAll(true)}>
                <ChevronDown aria-hidden="true" />
                {t("settings.notificationRules.showMore", { count: hiddenRows() })}
              </Button>
            </Item>
          </Show>
          <For each={unavailableServers()} keyed={(server) => server.id}>
            {(server) => (
              <Item class="settings-modal-row" size="compact">
                <ItemMedia class="notification-rules-media">
                  <TargetFace server={server()} scope="server" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{server().name}</ItemTitle>
                  <ItemDescription class="notification-rules-summary" aria-live="polite">
                    {server().offline
                      ? t("settings.notificationRules.offline")
                      : server().status === "loading"
                        ? t("common.loading")
                        : t("settings.notificationRules.loadFailed")}
                  </ItemDescription>
                </ItemContent>
                <Show when={!server().offline && server().status === "failed" && props.onRetry}>
                  {(retry) => (
                    <ItemActions>
                      <Button type="button" size="sm" variant="ghost" onClick={() => retry()(server().id)}>
                        {t("common.retry")}
                      </Button>
                    </ItemActions>
                  )}
                </Show>
              </Item>
            )}
          </For>
          <Show when={addable().length > 0}>
            <SearchPicker
              options={addable()}
              optionKey={(target) => target.key}
              optionName={(target) => targetInfo(text, target.server, target.scope, target.id).name}
              onChange={(target) =>
                addException({ key: target.key, serverId: target.server.id, scope: target.scope, id: target.id })
              }
              label={t("settings.notificationRules.addException")}
              searchLabel={t("settings.notificationRules.searchTargets")}
              emptyText={() => t("common.noMatches")}
              menuClass="notification-rules-picker"
              leading={(target) => (
                <TargetFace
                  server={target.server}
                  scope={target.scope}
                  agent={targetInfo(text, target.server, target.scope, target.id).agent}
                />
              )}
              trailing={(target) => (
                <span class="ui-menu-trailing">
                  {target.scope === "server" ? t("settings.notificationRules.kindServer") : target.server.name}
                </span>
              )}
              triggerClass="notification-matrix-add"
              triggerLabel={t("settings.notificationRules.addException")}
            >
              <span class="notification-matrix-add-icon">
                <Plus aria-hidden="true" />
              </span>
              <span>{t("settings.notificationRules.addException")}</span>
            </SearchPicker>
          </Show>
        </ItemGroup>
      </SettingsSection>

      <SettingsSection
        data-settings-row="settings.notificationRules.phoneTitle"
        title={t("settings.notificationRules.phoneTitle")}
        description={t("settings.notificationRules.phoneDetail")}
      >
        <ItemGroup class="settings-modal-card">
          <Item class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.notificationRules.phoneSend")}</ItemTitle>
              <ItemDescription class="notification-rules-summary">{phoneDetail()}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <ChoiceSelect
                label={t("settings.notificationRules.phoneSend")}
                options={phoneOptions()}
                value={phone()}
                name={phoneName}
                disabled={!props.defaults}
                mount={props.menuMount}
                onChange={choosePhone}
              />
            </ItemActions>
          </Item>
        </ItemGroup>
      </SettingsSection>

      <Show
        when={(() => {
          const target = kindsFor();
          const server = target ? findServer(target.serverId) : undefined;
          const exception = target && server?.rules && findNotificationException(server.rules, target.scope, target.id);
          return target && server && !server.offline && exception ? { target, server, exception } : undefined;
        })()}
      >
        {(shown) => (
          <KindsDialog
            name={targetInfo(text, shown().server, shown().target.scope, shown().target.id).name}
            kinds={shown().exception.kinds}
            onChange={(kind, on) =>
              saveException(shown().target, { level: "custom", kinds: withKind(shown().exception.kinds, kind, on) })
            }
            onClose={() => {
              const key = shown().target.key;
              setKindsFor(null);
              requestAnimationFrame(() => rows.get(key)?.querySelector<HTMLElement>("button")?.focus());
            }}
          />
        )}
      </Show>
    </div>
  );
}

function RuleMenu(props: {
  name: string;
  state: string;
  exception: NotificationException;
  paused: boolean;
  disabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  menuMount: HTMLElement | undefined;
  onChange: (change: Parameters<typeof changeNotificationException>[3]) => void;
  onChooseKinds: () => void;
}) {
  const { t } = useText();
  const checked = () => (props.paused ? "" : props.exception.level);
  return (
    <DropdownMenu.Root
      open={props.open}
      onOpenChange={props.onOpenChange}
      placement="bottom-end"
      gutter={4}
      modal={false}
    >
      <DropdownMenu.Trigger
        class="ui-select-trigger notification-rules-trigger"
        data-size="sm"
        disabled={props.disabled}
        aria-label={`${t("settings.notificationRules.levelsOf", { name: props.name })}: ${props.state}`}
      >
        <span class="ui-select-value">{props.state}</span>
        <span class="ui-select-trigger-icon" aria-hidden="true">
          <ChevronsUpDown />
        </span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal mount={props.menuMount ?? document.body}>
        <DropdownMenu.Content>
          <Show when={props.paused}>
            <DropdownMenu.Item onSelect={() => props.onChange({ mute: null })}>
              <Bell class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("server.pause.resumeNow")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
          </Show>
          <DropdownMenu.RadioGroup
            value={checked()}
            onChange={(value: string) => {
              const level = LEVEL_CHOICES.find((candidate) => candidate === value);
              if (level && level !== checked()) props.onChange({ level, kinds: [], mute: null });
            }}
          >
            <For each={LEVEL_CHOICES}>
              {(level) => (
                <DropdownMenu.RadioItem closeOnSelect value={level}>
                  <MenuMark on={checked() === level} />
                  <span>{t(CHOICE_LABELS[level])}</span>
                </DropdownMenu.RadioItem>
              )}
            </For>
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Item onSelect={() => props.onChooseKinds()}>
            <MenuMark on={checked() === "custom"} />
            <span>{t(CHOICE_LABELS.custom)}…</span>
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
          <For each={NOTIFICATION_PAUSES}>
            {(pause) => (
              <DropdownMenu.Item
                onSelect={() =>
                  props.onChange({ mute: { until: notificationPauseEnd(pause, Date.now()), silent: true } })
                }
              >
                <span>{t(NOTIFICATION_PAUSE_LABELS[pause])}</span>
              </DropdownMenu.Item>
            )}
          </For>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function KindsDialog(props: {
  name: string;
  kinds: readonly NotificationKind[];
  onChange: (kind: NotificationKind, on: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useText();
  return (
    <Dialog.Root open onOpenChange={(open) => !open && props.onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay>
          <Dialog.Content as="section" class="custom-provider-dialog notification-rules-dialog">
            <header class="custom-provider-header">
              <span class="notification-rules-dialog-heading">
                <Dialog.Title as="h2" class="notification-rules-dialog-title">
                  {props.name}
                </Dialog.Title>
                <Dialog.Description as="span" class="notification-rules-detail">
                  {t("settings.notificationRules.chooseKindsDetail")}
                </Dialog.Description>
              </span>
            </header>
            <KindChoices kinds={props.kinds} onChange={props.onChange} />
            <footer class="notification-rules-dialog-footer">
              <Button type="button" onClick={() => props.onClose()}>
                {t("common.done")}
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
