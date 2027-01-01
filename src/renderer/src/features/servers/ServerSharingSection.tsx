import {
  HOME_COMPUTER,
  type OpenBotDesktopApi,
  type RunnerConnection,
  type RunnerLook,
  type RunnerSshAdded,
  type RunnerSshHost,
  type RunnerSshProgress,
  type RunnerSshRoute,
  type RunnerSummary,
  type SaveRunnerLookInput,
} from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  FlaskConical,
  Heading,
  IconButton,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Plus,
  Server,
  SettingsSection,
  Text,
  X,
} from "@openbot/ui";
import { RunnerIcon, shownRunnerIcon } from "@openbot/ui/components/RunnerIcon";
import { RunnerLookEditor } from "@openbot/ui/features/servers/RunnerLookEditor";
import { RunnerMap, type RunnerMapComputer } from "@openbot/ui/features/servers/RunnerMap";
import { SshAddressField } from "@openbot/ui/features/servers/SshAddressField";
import { SSH_STAGE_TEXT } from "@openbot/ui/features/servers/ssh-stage-text";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createStore, For, onCleanup, Show, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import type { ServerSettingsSectionHost } from "./server-settings-section";

const READ_AGAIN_MS = 500;

export type ServerRunnerCalls = Pick<
  OpenBotDesktopApi["runners"],
  | "add"
  | "addOverSsh"
  | "cancelAddOverSsh"
  | "retrySsh"
  | "list"
  | "looks"
  | "onChanged"
  | "onSshProgress"
  | "remove"
  | "saveLook"
  | "sshHosts"
  | "sshRoutes"
>;

type MissingOpenBot = Exclude<RunnerSshAdded, { state: "added" }> & { address: string };

const CONNECTION_TEXT: Readonly<Record<RunnerConnection, AppTextKey>> = {
  ssh: "server.settings.sharingOverSsh",
  direct: "server.settings.sharingDirect",
  relay: "server.settings.sharingRelayed",
};

interface SharingState {
  routes: RunnerSshRoute[];
  computers: RunnerSummary[];
  looks: RunnerLook[];
  adding: boolean;
  hosts: RunnerSshHost[];
  host: string;
  port: string;
  user: string;
  progress: RunnerSshProgress | null;
  problem: string | null;
  missing: MissingOpenBot | null;
  removing: string | null;
  hovered: string | null;
}

const newState = (): SharingState => ({
  routes: [],
  computers: [],
  looks: [],
  adding: false,
  hosts: [],
  host: "",
  port: "",
  user: "",
  progress: null,
  problem: null,
  missing: null,
  removing: null,
  hovered: null,
});

export interface ServerSharingSection {
  available: () => boolean;
  Panel: () => JSX.Element;
  resetForServer(): void;
}

type SshFields = Pick<SharingState, "host" | "port" | "user">;

function sshFields(text: string): SshFields {
  const address = text
    .trim()
    .replace(/^ssh(?::\/\/|\s+)/u, "")
    .replace(/\/$/u, "");
  const at = address.lastIndexOf("@");
  const place = address.slice(at + 1);
  const [, host = place, port = ""] = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/u.exec(place) ?? [];
  return { host, port, user: at > 0 ? address.slice(0, at) : "" };
}

function pickedFields({ name, detail }: RunnerSshHost): SshFields {
  return { ...sshFields(detail ?? name), host: name };
}

function sshAddress(fields: SshFields): string {
  const written = sshFields(fields.host);
  const user = fields.user.trim() || written.user;
  const port = fields.port.trim() || written.port;
  const host =
    port !== "" && written.host.includes(":") && !written.host.startsWith("[") ? `[${written.host}]` : written.host;
  return `${user === "" ? "" : `${user}@`}${host}${port === "" ? "" : `:${port}`}`;
}

export function createServerSharingSection(
  host: ServerSettingsSectionHost,
  visible: () => boolean,
): ServerSharingSection {
  const { t, sourceText, errorMessage } = useText();
  const { props, local, busy, run } = host;
  const [state, setState] = createStore<SharingState>(newState());
  let request = 0;
  let trusted: string | null = null;

  const available = () => Boolean(props.runner) && local();

  function cancel(): void {
    request += 1;
    if (untrack(() => state.progress) === null) return;
    void untrack(() => props.runner)?.cancelAddOverSsh();
    setState((draft) => {
      draft.progress = null;
    });
  }

  function resetForServer(): void {
    cancel();
    setState(newState);
  }
  onCleanup(cancel);

  createEffect(
    () => (props.open && visible() && available() ? { calls: props.runner, serverId: props.server.id } : null),
    (shown) => {
      const calls = shown?.calls;
      if (!shown || !calls) return;
      const { serverId } = shown;
      let current = true;
      let readTimer: number | undefined;
      const read = () => {
        readTimer = undefined;
        void calls.looks(serverId).then(
          (looks) => {
            if (!current) return;
            setState((draft) => {
              draft.looks = looks;
            });
          },
          () => undefined,
        );
        void Promise.all([calls.sshRoutes(), calls.list(serverId)]).then(
          ([routes, computers]) => {
            if (!current) return;
            setState((draft) => {
              draft.routes = routes;
              draft.computers = computers;
            });
          },
          () => undefined,
        );
      };
      read();
      const stop = calls.onChanged(() => {
        readTimer ??= window.setTimeout(read, READ_AGAIN_MS);
      });
      return () => {
        current = false;
        window.clearTimeout(readTimer);
        stop();
      };
    },
  );

  async function saveLook(look: SaveRunnerLookInput): Promise<void> {
    const looks = await props.runner?.saveLook(look);
    if (!looks) return;
    setState((draft) => {
      draft.looks = looks;
    });
  }

  function RetrySsh(retry: { route: RunnerSshRoute | undefined }) {
    return (
      <Show when={retry.route?.refused && retry.route.serverId}>
        {(serverId) => (
          <Button
            variant="secondary"
            size="sm"
            disabled={Boolean(busy())}
            onClick={() => void run("runner-ssh", async () => props.runner?.retrySsh(serverId()))}
          >
            {t("common.tryAgain")}
          </Button>
        )}
      </Show>
    );
  }

  async function connect(address: string, install: boolean, trust: string | null = null): Promise<void> {
    const calls = props.runner;
    const serverId = props.server.id;
    if (!calls || state.progress !== null) return;
    trusted = trust;
    const current = ++request;
    setState((draft) => {
      draft.problem = null;
      draft.missing = null;
      draft.progress = { stage: "checking", detail: null };
    });
    const stop = calls.onSshProgress((progress) => {
      if (current !== request) return;
      setState((draft) => {
        draft.progress = progress;
      });
    });
    try {
      const added = await calls.addOverSsh({ address, install, trust });
      if (current !== request) return;
      const routes = await calls.sshRoutes();
      const computers = await calls.list(serverId);
      if (current !== request) return;
      setState((draft) => {
        draft.progress = null;
        draft.routes = routes;
        draft.computers = computers;
        draft.adding = added.state !== "added";
        draft.missing = added.state === "added" ? null : { ...added, address };
      });
      if (added.state === "added")
        actionToast.success(t("server.settings.sharingAdded", { name: nameOf(added.serverId) }));
    } catch (error) {
      if (current !== request) return;
      setState((draft) => {
        draft.progress = null;
        draft.problem = errorMessage(error, t("server.settings.sharingFailed"));
      });
    } finally {
      stop();
    }
  }

  const lookOf = (serverId: string) => state.looks.find((look) => look.id === serverId);
  const nameOf = (serverId: string) =>
    lookOf(serverId)?.name ??
    lookOf(serverId)?.originalName ??
    state.computers.find((computer) => computer.id === serverId)?.name ??
    state.routes.find((route) => route.serverId === serverId)?.address ??
    "";

  function routeStatus(route: RunnerSshRoute): string {
    if (route.problem !== null) return sourceText(route.problem);
    return t(route.connected ? "server.settings.runnerSshConnected" : "server.settings.runnerSshConnecting", {
      address: route.address,
    });
  }

  function computerStatus(serverId: string): string {
    const route = state.routes.find((candidate) => candidate.serverId === serverId);
    const computer = state.computers.find((candidate) => candidate.id === serverId);
    const sshProblem = route && !route.connected ? routeStatus(route) : null;
    if (!computer?.online) return sshProblem ?? t("composer.runner.offline");
    if (!computer.supported) return t("composer.runner.update");
    if (!computer.enabled) return t("composer.runner.off");
    if (computer.providers.length === 0) return t("composer.runner.noProvider");
    const connection = computer.connection && t(CONNECTION_TEXT[computer.connection]);
    return [connection, sshProblem].filter(Boolean).join(" · ");
  }

  const computerIds = () => [
    ...new Set([
      ...state.computers.filter(({ added }) => added).map(({ id }) => id),
      ...state.routes.map(({ serverId }) => serverId),
    ]),
  ];

  function accountComputers(): RunnerSummary[] {
    const typed = state.host.trim().toLocaleLowerCase();
    return state.computers.filter(
      ({ added, online, supported, name }) => !added && online && supported && name.toLocaleLowerCase().includes(typed),
    );
  }

  async function addFromAccount({ id, name }: RunnerSummary): Promise<void> {
    const calls = props.runner;
    if (!calls || state.progress !== null) return;
    const serverId = props.server.id;
    const current = ++request;
    setState((draft) => {
      draft.problem = null;
      draft.missing = null;
      draft.progress = { stage: "connecting", detail: null };
    });
    try {
      await calls.add(id);
      const computers = await calls.list(serverId);
      if (current !== request) return;
      setState((draft) => {
        draft.progress = null;
        draft.computers = computers;
        draft.adding = false;
      });
      actionToast.success(t("server.settings.sharingAdded", { name }));
    } catch (error) {
      if (current !== request) return;
      setState((draft) => {
        draft.progress = null;
        draft.problem = errorMessage(error, t("server.settings.sharingFailed"));
      });
    }
  }

  async function remove(id: string): Promise<void> {
    const calls = props.runner;
    if (!calls) return;
    const serverId = props.server.id;
    await run("runner", async () => {
      await calls.remove(id);
      const [routes, computers, looks] = await Promise.all([
        calls.sshRoutes(),
        calls.list(serverId),
        calls.looks(serverId),
      ]);
      setState((draft) => {
        draft.routes = routes;
        draft.computers = computers;
        draft.looks = looks;
      });
    });
    setState((draft) => {
      draft.removing = null;
    });
  }

  function openDialog(): void {
    const calls = props.runner;
    if (!calls) return;
    setState((draft) => {
      draft.adding = true;
      draft.host = "";
      draft.port = "";
      draft.user = "";
      draft.problem = null;
      draft.missing = null;
    });
    void calls.sshHosts().then(
      (hosts) =>
        setState((draft) => {
          draft.hosts = hosts;
        }),
      () => undefined,
    );
  }

  function closeDialog(): void {
    cancel();
    setState((draft) => {
      draft.adding = false;
    });
  }

  function edit(fields: Partial<SshFields>): void {
    setState((draft) => {
      Object.assign(draft, fields);
      draft.problem = null;
      draft.missing = null;
    });
  }

  function addresses(): RunnerSshHost[] {
    const connected = new Set(state.routes.map(({ address }) => address));
    return state.hosts.filter((host) =>
      [host.name, host.detail, sshAddress(pickedFields(host))].every(
        (address) => address === null || !connected.has(address),
      ),
    );
  }

  function ComputerIcon(props: { id: string }) {
    return (
      <ItemMedia class="server-sharing-icon">
        <RunnerIcon icon={iconOf(props.id)} />
      </ItemMedia>
    );
  }

  function EditLook(props: { id: string }) {
    return <Show when={lookOf(props.id)}>{(look) => <RunnerLookEditor look={look()} onSave={saveLook} />}</Show>;
  }

  const iconOf = (id: string) => shownRunnerIcon(id, lookOf(id)?.icon);
  const onMap = (): RunnerMapComputer[] =>
    computerIds().map((id) => ({
      id,
      name: nameOf(id),
      icon: iconOf(id),
      connection: state.computers.find((computer) => computer.id === id)?.connection ?? null,
    }));

  function hover(id: string | null): void {
    setState((draft) => {
      draft.hovered = id;
    });
  }

  function Computers() {
    return (
      <SettingsSection
        title={t("server.settings.sharingComputers")}
        actions={
          <Button variant="secondary" size="sm" onClick={openDialog}>
            <Plus aria-hidden="true" />
            {t("server.settings.sharingAddComputer")}
          </Button>
        }
      >
        <Show when={computerIds().length > 0}>
          <RunnerMap
            home={{ id: HOME_COMPUTER, name: nameOf(HOME_COMPUTER), icon: iconOf(HOME_COMPUTER) }}
            computers={onMap()}
            hovered={state.hovered}
          />
        </Show>
        <ItemGroup class="settings-modal-card">
          <Show when={lookOf(HOME_COMPUTER)}>
            <Item>
              <ComputerIcon id={HOME_COMPUTER} />
              <ItemContent>
                <ItemTitle>{nameOf(HOME_COMPUTER)}</ItemTitle>
                <ItemDescription>{t("app.host.thisComputer")}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <EditLook id={HOME_COMPUTER} />
              </ItemActions>
            </Item>
          </Show>
          <For each={computerIds()}>
            {(serverId) => (
              <Item
                class="server-links-row"
                data-hovered={state.hovered === serverId ? "" : undefined}
                onPointerEnter={() => hover(serverId)}
                onPointerLeave={() => hover(null)}
              >
                <ComputerIcon id={serverId} />
                <ItemContent>
                  <ItemTitle>{nameOf(serverId)}</ItemTitle>
                  <ItemDescription>{computerStatus(serverId)}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <RetrySsh route={state.routes.find((route) => route.serverId === serverId)} />
                  <EditLook id={serverId} />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={Boolean(busy())}
                    aria-label={t("server.settings.sharingRemoveTitle", { name: nameOf(serverId) })}
                    onClick={() =>
                      setState((draft) => {
                        draft.removing = serverId;
                      })
                    }
                  >
                    {t("common.remove")}
                  </Button>
                </ItemActions>
              </Item>
            )}
          </For>
        </ItemGroup>
      </SettingsSection>
    );
  }

  function RemoveDialog() {
    const name = () => (state.removing === null ? "" : nameOf(state.removing));
    return (
      <ConfirmDialog
        open={state.removing !== null}
        onCancel={() =>
          setState((draft) => {
            draft.removing = null;
          })
        }
        onConfirm={() => (state.removing === null ? undefined : remove(state.removing))}
        title={t("server.settings.sharingRemoveTitle", { name: name() })}
        description={t("server.settings.sharingRemoveDescription", { name: name() })}
        confirmLabel={t("common.remove")}
      />
    );
  }

  function SshDialog() {
    let hostInput: HTMLInputElement | undefined;
    const working = () => state.progress !== null;
    const title = () => t("server.settings.sharingAddComputer");
    const stage = () => t(SSH_STAGE_TEXT[state.progress?.stage ?? "checking"]);
    const missingText = (missing: MissingOpenBot) => {
      const { address } = missing;
      if (missing.state === "unknownHost")
        return t(missing.changed ? "server.settings.sharingChangedHost" : "server.settings.sharingUnknownHost", {
          address,
          fingerprint: missing.fingerprint,
        });
      return t(
        missing.state === "signedOut" ? "server.settings.sharingSignedOut" : "server.settings.sharingNotInstalled",
        { address },
      );
    };
    const submitLabel = () => {
      if (state.missing === null) return t("server.settings.runnerSshConnect");
      if (state.missing.state === "unknownHost") return t("server.settings.sharingTrust");
      return t(
        state.missing.state === "signedOut" ? "server.settings.sharingSignIn" : "server.settings.sharingInstall",
      );
    };
    const submit = (event: SubmitEvent) => {
      event.preventDefault();
      const { missing } = state;
      if (missing?.state === "unknownHost") void connect(missing.address, false, missing.fingerprint);
      else if (missing) void connect(missing.address, true, trusted);
      else if (state.host.trim() !== "") void connect(sshAddress(state), false);
    };
    const paste = (event: ClipboardEvent) => {
      const fields = sshFields(event.clipboardData?.getData("text/plain") ?? "");
      if (fields.user === "" && fields.port === "") return;
      event.preventDefault();
      edit(fields);
    };
    return (
      <Dialog.Root open={state.adding} onOpenChange={(open) => !open && closeDialog()}>
        <Dialog.Portal>
          <Dialog.Overlay class="custom-provider-backdrop">
            <Dialog.Content
              as="section"
              class="custom-provider-dialog"
              aria-busy={working() ? "true" : undefined}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                hostInput?.focus();
              }}
            >
              <Dialog.Title class="sr-only">{title()}</Dialog.Title>
              <header class="custom-provider-header">
                <span class="custom-provider-mark" aria-hidden="true">
                  <Server />
                </span>
                <div class="custom-provider-title">
                  <Heading as="h2" size="md">
                    {title()}
                  </Heading>
                  <Text tone="secondary" variant="caption">
                    {t("server.settings.sharingSshHint")}
                  </Text>
                </div>
                <IconButton
                  class="custom-provider-close"
                  label={t("common.close")}
                  variant="ghost"
                  onClick={closeDialog}
                >
                  <X />
                </IconButton>
              </header>
              <form class="custom-provider-body" onSubmit={submit}>
                <div class="custom-provider-form">
                  <Field label={t("server.settings.sharingHost")}>
                    <SshAddressField
                      inputRef={(input) => {
                        hostInput = input;
                      }}
                      value={state.host}
                      hosts={addresses()}
                      disabled={working()}
                      onPaste={paste}
                      onPick={(host) => edit(pickedFields(host))}
                      onValueChange={(value) => edit({ host: value })}
                    />
                  </Field>
                  <Show when={!working() && state.missing === null && accountComputers().length > 0}>
                    <section class="server-sharing-hosts" aria-label={t("server.settings.sharingFromAccount")}>
                      <Text variant="caption" tone="muted">
                        {t("server.settings.sharingFromAccount")}
                      </Text>
                      <ul class="server-sharing-host-list">
                        <For each={accountComputers()}>
                          {(computer) => (
                            <li>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                fullWidth
                                onClick={() => void addFromAccount(computer)}
                              >
                                <span class="server-sharing-host-name">{computer.name}</span>
                              </Button>
                            </li>
                          )}
                        </For>
                      </ul>
                    </section>
                  </Show>
                  <div class="server-sharing-fields">
                    <Field label={t("server.settings.sharingUser")}>
                      <Input
                        value={state.user}
                        disabled={working()}
                        autocomplete="off"
                        spellcheck={false}
                        onValueChange={(value) => edit({ user: value })}
                      />
                    </Field>
                    <Field label={t("server.settings.sharingPort")}>
                      <Input
                        placeholder="22"
                        inputmode="numeric"
                        value={state.port}
                        disabled={working()}
                        autocomplete="off"
                        onValueChange={(value) => edit({ port: value })}
                      />
                    </Field>
                  </div>
                  <Show when={state.problem}>
                    {(problem) => (
                      <Alert tone="danger" role="alert">
                        <AlertContent>
                          <AlertDescription>{problem()}</AlertDescription>
                        </AlertContent>
                      </Alert>
                    )}
                  </Show>
                  <Show when={state.missing}>
                    {(missing) => (
                      <Alert role="status">
                        <AlertContent>
                          <AlertDescription>{missingText(missing())}</AlertDescription>
                        </AlertContent>
                      </Alert>
                    )}
                  </Show>
                  <Show when={state.progress?.detail}>
                    {(detail) => (
                      <Text class="server-sharing-detail" variant="caption" tone="muted">
                        {detail()}
                      </Text>
                    )}
                  </Show>
                </div>
                <footer class="custom-provider-actions">
                  <Button
                    type="submit"
                    loading={working()}
                    loadingLabel={stage()}
                    disabled={Boolean(busy()) || state.host.trim() === ""}
                  >
                    {submitLabel()}
                  </Button>
                </footer>
              </form>
            </Dialog.Content>
          </Dialog.Overlay>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  function Panel() {
    return (
      <>
        <Alert>
          <AlertIcon>
            <FlaskConical />
          </AlertIcon>
          <AlertContent>
            <AlertTitle>{t("server.settings.experimentalTitle")}</AlertTitle>
            <AlertDescription>{t("server.settings.sharingExperimental")}</AlertDescription>
          </AlertContent>
        </Alert>
        <Computers />
        <SshDialog />
        <RemoveDialog />
      </>
    );
  }

  return { available, Panel, resetForServer };
}
