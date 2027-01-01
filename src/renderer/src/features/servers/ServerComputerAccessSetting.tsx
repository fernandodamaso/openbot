import type { ComputerAccessSetting, OpenBotDesktopApi } from "@openbot/contracts/ipc";
import {
  CLIENT_COMPUTER_ACCESS,
  CLIENT_COMPUTER_LIMITS,
  type ClientComputerAccess,
  type ClientComputerUnattended,
} from "@openbot/contracts/team-protocol/client-computer-v1";
import {
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  Switch,
} from "@openbot/ui";
import { type VaultAgentChoice, VaultAgentsButton, VaultAgentsDialog } from "@openbot/ui/features/vault/VaultAgents";
import { useText } from "@openbot/ui/text";
import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js";
import { createSaveLock } from "./save-lock";
import { createSwitchChoice } from "./switch-choice";

type ServerComputerAccessCalls = Pick<OpenBotDesktopApi["agent"], "getComputerAccess" | "setComputerAccess">;

export interface ServerComputerAccessOptions {
  calls: ServerComputerAccessCalls;
  onServersChanged: OpenBotDesktopApi["servers"]["onEvent"];
  computerUse: boolean;
  unattended: boolean;
  listAgents: () => Promise<readonly VaultAgentChoice[]>;
}

const ACCESS_LABEL = {
  ask: "server.settings.computerAccessAsk",
  full: "server.settings.computerAccessFull",
} as const;

const UNATTENDED_MODES = ["none", "chosen", "all"] as const;

type UnattendedMode = (typeof UNATTENDED_MODES)[number];

const UNATTENDED_LABEL = {
  none: "server.settings.computerUnattendedNone",
  chosen: "server.settings.computerUnattendedChosen",
  all: "vault.agents.all",
} as const;

function unattendedMode(unattended: ClientComputerUnattended): UnattendedMode {
  if (unattended === "all") return "all";
  return unattended.length === 0 ? "none" : "chosen";
}

function sameUnattended(left: ClientComputerUnattended, right: ClientComputerUnattended): boolean {
  if (left === "all" || right === "all") return left === right;
  return left.length === right.length && left.every((agentId, index) => agentId === right[index]);
}

export function ServerComputerAccessSetting(
  props: ServerComputerAccessOptions & {
    serverId: string;
    disabled: boolean;
    menuMount: HTMLElement | undefined;
    run: (key: string, action: () => Promise<void>) => Promise<boolean>;
  },
) {
  const { t, errorMessage } = useText();
  const [setting, setSetting] = createSignal<ComputerAccessSetting | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const sharingChoice = createSwitchChoice(() => props.serverId);
  const detailsLock = createSaveLock(() => props.serverId);
  const [agents, setAgents] = createSignal<readonly VaultAgentChoice[] | null>(null);
  const [agentsFailed, setAgentsFailed] = createSignal(false);
  const [choosing, setChoosing] = createSignal(false);
  const newest = new Map<string, ComputerAccessSetting>();
  let generation = 0;
  let chooseAfterMenu = false;

  function keep(serverId: string, next: ComputerAccessSetting | null): void {
    if (next) newest.set(serverId, next);
    if (untrack(() => props.serverId) === serverId) setSetting(next);
  }

  createEffect(
    () => props.serverId,
    (serverId) => {
      const current = ++generation;
      setSetting(null);
      setLoadError(null);
      untrack(() => props.calls)
        .getComputerAccess(serverId)
        .then(
          (next) => {
            if (current === generation) keep(serverId, next);
          },
          (error: unknown) => {
            if (current === generation)
              setLoadError(errorMessage(error, t("server.settings.computerAccessLoadFailed")));
          },
        );
    },
  );

  createEffect(
    () => (props.unattended && setting()?.sharing ? props.serverId : null),
    (serverId) => {
      setAgents(null);
      setChoosing(false);
      if (serverId !== null) loadAgents(serverId);
    },
  );

  function loadAgents(serverId: string): void {
    setAgentsFailed(false);
    const isCurrent = () => untrack(() => props.serverId) === serverId;
    untrack(() => props.listAgents)().then(
      (next) => {
        if (isCurrent()) setAgents(next);
      },
      () => {
        if (!isCurrent()) return;
        chooseAfterMenu = false;
        setChoosing(false);
        setAgentsFailed(true);
      },
    );
  }

  function sameSetting(left: ComputerAccessSetting | null, right: ComputerAccessSetting): boolean {
    return (
      left?.sharing === right.sharing &&
      left.access === right.access &&
      left.name === right.name &&
      sameUnattended(left.unattended, right.unattended)
    );
  }

  function refresh(): void {
    const current = generation;
    const serverId = props.serverId;
    props.calls.getComputerAccess(serverId).then(
      (next) => {
        if (current === generation && next && !sameSetting(setting(), next)) keep(serverId, next);
      },
      () => undefined,
    );
  }

  onCleanup(untrack(() => props.onServersChanged(refresh)));

  function save(change: Partial<ComputerAccessSetting>): Promise<boolean> {
    const serverId = props.serverId;
    const calls = props.calls;
    generation += 1;
    return props.run("computerAccess", async () => {
      const current = newest.get(serverId);
      if (!current) return;
      const next = { ...current, ...change };
      await calls.setComputerAccess(next, serverId);
      keep(serverId, next);
      keep(serverId, await calls.getComputerAccess(serverId));
    });
  }

  function rename(current: ComputerAccessSetting, input: HTMLInputElement): void {
    const name = input.value.trim();
    if (name === current.name) return;
    input.value = name || current.name;
    detailsLock.hold(save({ name }));
  }

  function saveUnattended(unattended: ClientComputerUnattended): void {
    detailsLock.hold(save({ unattended }));
  }

  function chooseMode(mode: UnattendedMode | null, current: ComputerAccessSetting): void {
    if (mode !== "chosen") setChoosing(false);
    if (mode === null || mode === unattendedMode(current.unattended)) return;
    if (mode !== "chosen") {
      saveUnattended(mode === "all" ? "all" : []);
      return;
    }
    loadAgents(props.serverId);
    chooseAfterMenu = true;
  }

  function menuClosed(): void {
    if (!chooseAfterMenu) return;
    chooseAfterMenu = false;
    setChoosing(true);
  }

  function chooseAgents(scope: readonly string[] | null, among: readonly VaultAgentChoice[]): void {
    saveUnattended(scope === null ? among.map(({ id }) => id) : [...scope]);
  }

  const mode = (current: ComputerAccessSetting): UnattendedMode =>
    choosing() ? "chosen" : unattendedMode(current.unattended);
  const chosenAgents = (current: ComputerAccessSetting) =>
    !choosing() && current.unattended !== "all" && current.unattended.length > 0 ? current.unattended : null;
  const accessDescription = () => {
    const current = setting();
    const unattended = props.unattended && current?.sharing === true && unattendedMode(current.unattended) !== "none";
    if (props.computerUse)
      return unattended
        ? t("server.settings.computerAccessComputerUseUnattendedDescription")
        : t("server.settings.computerAccessComputerUseDescription");
    return unattended
      ? t("server.settings.computerAccessUnattendedDescription")
      : t("server.settings.computerAccessDescription");
  };
  const modeLabel = (choice: UnattendedMode | null) => (choice === null ? "" : t(UNATTENDED_LABEL[choice]));
  const label = (access: ClientComputerAccess | null) => (access === null ? "" : t(ACCESS_LABEL[access]));

  return (
    <Show when={setting() !== null || loadError() !== null}>
      <SettingsSection title={t("server.settings.computerAccessTitle")}>
        <ItemGroup class="settings-modal-card">
          <Item>
            <ItemContent>
              <ItemTitle id="server-settings-computer-access-label">{t("server.settings.computerAccess")}</ItemTitle>
              <ItemDescription>{loadError() ?? accessDescription()}</ItemDescription>
            </ItemContent>
            <Show when={setting()}>
              {(current) => (
                <ItemActions>
                  <Switch
                    checked={sharingChoice.shown(current().sharing)}
                    disabled={props.disabled}
                    onChange={(sharing) => sharingChoice.choose(sharing, () => save({ sharing }))}
                    aria-labelledby="server-settings-computer-access-label"
                  />
                </ItemActions>
              )}
            </Show>
          </Item>
          <Show when={setting()?.sharing ? setting() : null}>
            {(current) => (
              <Item>
                <ItemContent>
                  <ItemTitle id="server-settings-computer-access-mode-label">
                    {t("server.settings.computerAccessMode")}
                  </ItemTitle>
                  <ItemDescription>
                    {current().access === "full"
                      ? t("server.settings.computerAccessFullDescription")
                      : t("server.settings.computerAccessAskDescription")}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Select<ClientComputerAccess>
                    class="settings-modal-select"
                    options={[...CLIENT_COMPUTER_ACCESS]}
                    value={current().access}
                    disabled={props.disabled || detailsLock.locked()}
                    placement="bottom-end"
                    onChange={(access) => {
                      if (access !== null && access !== current().access) detailsLock.hold(save({ access }));
                    }}
                    itemComponent={(item) => <SelectItem item={item.item}>{label(item.item.rawValue)}</SelectItem>}
                  >
                    <SelectTrigger size="sm" aria-labelledby="server-settings-computer-access-mode-label">
                      <SelectValue<ClientComputerAccess>>
                        {(state) => label(state.selectedOption() ?? null)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent mount={props.menuMount} />
                  </Select>
                </ItemActions>
              </Item>
            )}
          </Show>
          <Show when={props.unattended && setting()?.sharing ? setting() : null}>
            {(current) => (
              <Item>
                <ItemContent>
                  <ItemTitle id="server-settings-computer-unattended-label">
                    {t("server.settings.computerUnattended")}
                  </ItemTitle>
                  <ItemDescription>
                    {unattendedMode(current().unattended) === "none"
                      ? t("server.settings.computerUnattendedNoneDescription")
                      : t("server.settings.computerUnattendedOnDescription")}
                  </ItemDescription>
                  <Show when={unattendedMode(current().unattended) !== "none" && current().access === "ask"}>
                    <ItemDescription>{t("server.settings.computerUnattendedAskNote")}</ItemDescription>
                  </Show>
                  <Show when={agentsFailed()}>
                    <ItemDescription role="alert">{t("server.routineFeed.agentsLoadFailed")}</ItemDescription>
                  </Show>
                </ItemContent>
                <ItemActions>
                  <Show when={agents()}>
                    {(among) => (
                      <Show when={chosenAgents(current())}>
                        {(scope) => (
                          <VaultAgentsButton
                            title={t("server.settings.computerUnattended")}
                            name={current().name}
                            agents={among()}
                            scope={scope()}
                            onChange={(next) => chooseAgents(next, among())}
                          />
                        )}
                      </Show>
                    )}
                  </Show>
                  <Select<UnattendedMode>
                    class="settings-modal-select"
                    options={[...UNATTENDED_MODES]}
                    value={mode(current())}
                    disabled={props.disabled || detailsLock.locked()}
                    placement="bottom-end"
                    onChange={(next) => chooseMode(next, current())}
                    itemComponent={(item) => <SelectItem item={item.item}>{modeLabel(item.item.rawValue)}</SelectItem>}
                  >
                    <SelectTrigger size="sm" aria-labelledby="server-settings-computer-unattended-label">
                      <SelectValue<UnattendedMode>>{(state) => modeLabel(state.selectedOption() ?? null)}</SelectValue>
                    </SelectTrigger>
                    <SelectContent mount={props.menuMount} onCloseAutoFocus={menuClosed} />
                  </Select>
                  <Show when={choosing() && agents()}>
                    {(among) => (
                      <VaultAgentsDialog
                        title={t("server.settings.computerUnattended")}
                        name={current().name}
                        agents={among()}
                        scope={[]}
                        onSave={(next) => chooseAgents(next, among())}
                        onClose={() => setChoosing(false)}
                      />
                    )}
                  </Show>
                </ItemActions>
              </Item>
            )}
          </Show>
          <Show when={setting()?.sharing ? setting() : null}>
            {(current) => (
              <Item>
                <ItemContent>
                  <ItemTitle id="server-settings-computer-name-label">{t("server.settings.computerName")}</ItemTitle>
                  <ItemDescription id="server-settings-computer-name-description">
                    {t("server.settings.computerNameDescription")}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Input
                    size="sm"
                    maxlength={CLIENT_COMPUTER_LIMITS.name}
                    value={current().name}
                    disabled={props.disabled || detailsLock.locked()}
                    aria-labelledby="server-settings-computer-name-label"
                    aria-describedby="server-settings-computer-name-description"
                    data-own-save="done"
                    onBlur={(event) => rename(current(), event.currentTarget)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" || event.isComposing) return;
                      event.preventDefault();
                      rename(current(), event.currentTarget);
                    }}
                  />
                </ItemActions>
              </Item>
            )}
          </Show>
        </ItemGroup>
      </SettingsSection>
    </Show>
  );
}
