import type { ComputerUseState, MacPermissionId } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import {
  Alert,
  AlertActions,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  Badge,
  Button,
  CircleCheck,
  Info,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Monitor,
  MousePointer2,
  RefreshCw,
  RotateCcw,
  SettingsSection,
  Skeleton,
  SwitchField,
  TriangleAlert,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { Dynamic } from "@solidjs/web";
import { createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import "./computer-use.css";
import { desktopAnalytics } from "../../analytics";
import { computerUsePort } from "./computer-use-port";

export interface ComputerUseSetupProps {
  variant: "settings" | "compact";
  canChangeBrowserProfileAccess?: boolean;
  onRestartWhenIdle: () => Promise<void>;
}

const PERMISSION_DETAILS: Record<
  MacPermissionId,
  { title: AppTextKey; description: AppTextKey; stillMissing: AppTextKey; icon: typeof Monitor }
> = {
  "screen-recording": {
    title: "computerUse.permission.screenRecording.title",
    description: "computerUse.permission.screenRecording.description",
    stillMissing: "computerUse.permission.screenRecording.stillMissing",
    icon: Monitor,
  },
  accessibility: {
    title: "computerUse.permission.accessibility.title",
    description: "computerUse.permission.accessibility.description",
    stillMissing: "computerUse.permission.accessibility.stillMissing",
    icon: MousePointer2,
  },
};

export function ComputerUseSetup(props: ComputerUseSetupProps) {
  const { t, errorMessage } = useText();
  const [state, setState] = createSignal<ComputerUseState | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [savingAccess, setSavingAccess] = createSignal(false);
  const [accessError, setAccessError] = createSignal(false);
  const [busyPermission, setBusyPermission] = createSignal<MacPermissionId | null>(null);
  const [resettingPermission, setResettingPermission] = createSignal<MacPermissionId | null>(null);
  const [restarting, setRestarting] = createSignal(false);
  const [restartError, setRestartError] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [openError, setOpenError] = createSignal<string | null>(null);
  const [grantAttempts, setGrantAttempts] = createSignal<ReadonlySet<MacPermissionId>>(new Set());
  const [stillMissing, setStillMissing] = createSignal<ReadonlySet<MacPermissionId>>(new Set());
  let disposed = false;
  let pushedState: ComputerUseState | null = null;

  const newestState = (answer: ComputerUseState, pushedBefore: ComputerUseState | null) =>
    pushedState !== null && pushedState !== pushedBefore ? pushedState : answer;

  const permissions = () => state()?.permissions ?? [];

  async function loadState(): Promise<void> {
    if (loading() || savingAccess()) return;
    setLoading(true);
    setError(null);
    setOpenError(null);
    const pushedBefore = pushedState;
    try {
      const next = newestState(await computerUsePort().computerUse.getState(), pushedBefore);
      if (disposed) return;
      setState(next);
      markStillMissing(next);
    } catch (cause) {
      if (!disposed) setError(errorMessage(cause, t("computerUse.error.check")));
    } finally {
      if (!disposed) setLoading(false);
    }
  }

  async function changeBrowserProfileAccess(enabled: boolean): Promise<void> {
    if (savingAccess() || loading() || busyPermission()) return;
    setSavingAccess(true);
    setAccessError(false);
    const pushedBefore = pushedState;
    try {
      const next = newestState(await computerUsePort().computerUse.setBrowserProfileAccess(enabled), pushedBefore);
      if (!disposed) setState(next);
    } catch {
      if (!disposed) setAccessError(true);
    } finally {
      if (!disposed) setSavingAccess(false);
    }
  }

  function markStillMissing(next: ComputerUseState): void {
    const attempts = grantAttempts();
    const missing =
      next.status === "permissions-required"
        ? next.permissions.filter((permission) => !permission.granted && attempts.has(permission.id))
        : [];
    setStillMissing(new Set(missing.map((permission) => permission.id)));
  }

  async function openPermission(permission: MacPermissionId): Promise<void> {
    if (busyPermission() || savingAccess()) return;
    if (!permissions().some((entry) => entry.id === permission && entry.granted)) {
      setGrantAttempts((attempts) => new Set(attempts).add(permission));
    }
    setBusyPermission(permission);
    setError(null);
    setOpenError(null);
    desktopAnalytics.track("computer_use_action", { action: "permission_opened", permission });
    const pushedBefore = pushedState;
    try {
      const next = newestState(await computerUsePort().computerUse.openPermissionPane(permission), pushedBefore);
      if (!disposed) setState(next);
    } catch (cause) {
      if (!disposed) setOpenError(errorMessage(cause, t("computerUse.error.openSettings")));
    } finally {
      if (!disposed) setBusyPermission(null);
    }
  }

  async function resetPermission(permission: MacPermissionId): Promise<void> {
    if (busyPermission() || resettingPermission() || savingAccess()) return;
    setResettingPermission(permission);
    setError(null);
    setOpenError(null);
    const pushedBefore = pushedState;
    try {
      const next = newestState(await computerUsePort().computerUse.resetPermission(permission), pushedBefore);
      if (!disposed) setState(next);
    } catch (cause) {
      if (!disposed) setOpenError(errorMessage(cause, t("computerUse.help.resetFailed")));
    } finally {
      if (!disposed) setResettingPermission(null);
    }
  }

  async function restart(): Promise<void> {
    if (restarting()) return;
    setRestarting(true);
    setRestartError(null);
    try {
      await props.onRestartWhenIdle();
    } catch (cause) {
      if (!disposed) setRestartError(errorMessage(cause, t("update.idleRestart.requestFailed")));
    } finally {
      if (!disposed) setRestarting(false);
    }
  }

  const recheckOnReturn = () => {
    if (showPermissions()) void loadState();
  };
  window.addEventListener("focus", recheckOnReturn);
  const stopStateUpdates = computerUsePort().computerUse.onStateChanged((next) => {
    pushedState = next;
    if (disposed) return;
    setError(null);
    setOpenError(null);
    setState(next);
  });

  onSettled(() => void loadState());
  onCleanup(() => {
    disposed = true;
    window.removeEventListener("focus", recheckOnReturn);
    stopStateUpdates();
  });

  const showPermissions = () => {
    const status = state()?.status;
    return (
      (status === "permissions-required" || status === "restart-required" || status === "ready") &&
      permissions().length > 0
    );
  };

  const unavailable = () => {
    const status = state()?.status;
    return status === "unsupported" || status === "driver-missing" || status === "error";
  };

  const recheckButton = () => (
    <Show when={showPermissions()}>
      <Button type="button" variant="outline" size="sm" loading={loading()} onClick={() => void loadState()}>
        <RefreshCw aria-hidden="true" />
        {t("computerUse.checkAgain")}
      </Button>
    </Show>
  );

  const recheck = () => (
    <Show when={showPermissions()}>
      <div class="computer-use-recheck">{recheckButton()}</div>
    </Show>
  );

  const content = () => (
    <>
      <Show when={loading() && state() === null}>
        <ItemGroup class="computer-use-card computer-use-loading" aria-label={t("computerUse.checking")}>
          <For each={[0, 1]}>
            {() => (
              <Item class="computer-use-row">
                <ItemMedia>
                  <Skeleton class="computer-use-skeleton-icon" />
                </ItemMedia>
                <ItemContent>
                  <Skeleton class="computer-use-skeleton-title" />
                  <Skeleton class="computer-use-skeleton-description" />
                </ItemContent>
              </Item>
            )}
          </For>
        </ItemGroup>
      </Show>

      <Show when={unavailable() || (!loading() && error() !== null)}>
        <Alert tone="warning" class="computer-use-alert" role="status">
          <AlertIcon>
            <TriangleAlert />
          </AlertIcon>
          <AlertContent>
            <AlertTitle>{t("computerUse.unavailable.title")}</AlertTitle>
            <AlertDescription>
              {errorMessage(state()?.message ?? error(), t("computerUse.error.startDriver"))}
            </AlertDescription>
          </AlertContent>
          <AlertActions>
            <Button type="button" variant="outline" size="sm" loading={loading()} onClick={() => void loadState()}>
              <RefreshCw aria-hidden="true" />
              {t("common.tryAgain")}
            </Button>
          </AlertActions>
        </Alert>
      </Show>

      <Show when={state()?.status === "restart-required"}>
        <Alert tone="warning" class="computer-use-alert" role="status">
          <AlertIcon>
            <TriangleAlert />
          </AlertIcon>
          <AlertContent>
            <AlertTitle>{t("computerUse.restartRequired.title")}</AlertTitle>
            <AlertDescription>
              {restartError() ??
                `${t("computerUse.restartRequired.description")} ${t("computerUse.permission.accessibility.newName")}`}
            </AlertDescription>
          </AlertContent>
          <AlertActions>
            <Button type="button" variant="outline" size="sm" loading={restarting()} onClick={() => void restart()}>
              <RefreshCw aria-hidden="true" />
              {t("computerUse.restartRequired.action")}
            </Button>
          </AlertActions>
        </Alert>
      </Show>

      <Show when={showPermissions()}>
        <Show
          when={props.variant === "settings"}
          fallback={
            <PermissionGroup
              busy={busyPermission()}
              resetting={resettingPermission()}
              permissions={permissions()}
              stillMissing={stillMissing()}
              onOpen={openPermission}
              onReset={resetPermission}
            />
          }
        >
          <SettingsSection
            data-settings-row="computerUse.permissions.title"
            title={t("computerUse.permissions.title")}
            description={t("computerUse.permissions.description")}
          >
            <PermissionGroup
              busy={busyPermission()}
              resetting={resettingPermission()}
              permissions={permissions()}
              stillMissing={stillMissing()}
              onOpen={openPermission}
              onReset={resetPermission}
            />
            {recheck()}
          </SettingsSection>
        </Show>
      </Show>

      <Show when={state()?.status === "ready" && permissions().length === 0 && state()?.message}>
        {(limit) => (
          <Alert tone="warning" class="computer-use-alert" role="status">
            <AlertIcon>
              <TriangleAlert />
            </AlertIcon>
            <AlertContent>
              <AlertTitle>{t("computerUse.limited.title")}</AlertTitle>
              <AlertDescription>{errorMessage(limit(), t("status.computerUse.inputRefused"))}</AlertDescription>
            </AlertContent>
          </Alert>
        )}
      </Show>

      <Show when={state()?.status === "ready" && permissions().length === 0 && !state()?.message}>
        <Alert tone="success" class="computer-use-alert" role="status">
          <AlertIcon>
            <CircleCheck />
          </AlertIcon>
          <AlertContent>
            <AlertTitle>{t("computerUse.ready.title")}</AlertTitle>
            <AlertDescription>{t("computerUse.ready.description")}</AlertDescription>
          </AlertContent>
        </Alert>
      </Show>

      <Show when={props.canChangeBrowserProfileAccess && state() !== null}>
        <ItemGroup class="settings-modal-card computer-use-card">
          <SwitchField
            data-settings-row="computerUse.browserProfileAccess.title"
            checked={state()?.browserProfileAccess === true}
            disabled={savingAccess() || loading() || busyPermission() !== null}
            onChange={(enabled) => void changeBrowserProfileAccess(enabled)}
            label={t("computerUse.browserProfileAccess.title")}
            description={t("computerUse.browserProfileAccess.description")}
          />
        </ItemGroup>
        <Show when={accessError()}>
          <Alert tone="danger" class="computer-use-alert" role="alert">
            <AlertContent>
              <AlertDescription>{t("settings.preferences.saveFailed")}</AlertDescription>
            </AlertContent>
          </Alert>
        </Show>
      </Show>

      <Show when={openError() && showPermissions()}>
        <Alert tone="danger" class="computer-use-alert" role="alert">
          <AlertIcon>
            <Info />
          </AlertIcon>
          <AlertContent>
            <AlertTitle>{t("computerUse.openSettingsFailed.title")}</AlertTitle>
            <AlertDescription>{openError()}</AlertDescription>
          </AlertContent>
        </Alert>
      </Show>
    </>
  );

  return (
    <Show
      when={props.variant === "settings"}
      fallback={
        <section class="computer-use-compact" aria-labelledby="computer-use-compact-title">
          <header class="computer-use-compact-header">
            <div>
              <h2 id="computer-use-compact-title">{t("computerUse.compact.title")}</h2>
              <p>{t("computerUse.compact.description")}</p>
            </div>
            {recheckButton()}
          </header>
          {content()}
        </section>
      }
    >
      <div class="computer-use-settings">{content()}</div>
    </Show>
  );
}

function PermissionGroup(props: {
  busy: MacPermissionId | null;
  resetting: MacPermissionId | null;
  permissions: ComputerUseState["permissions"];
  stillMissing: ReadonlySet<MacPermissionId>;
  onOpen: (permission: MacPermissionId) => Promise<void>;
  onReset: (permission: MacPermissionId) => Promise<void>;
}) {
  return (
    <ItemGroup class="settings-modal-card computer-use-card computer-use-permission-list">
      <For each={props.permissions}>
        {(permission) => (
          <MacPermissionRow
            permission={permission}
            busy={props.busy === permission.id}
            resetting={props.resetting === permission.id}
            disabled={props.busy !== null || props.resetting !== null}
            stillMissing={props.stillMissing.has(permission.id)}
            onOpen={(id) => void props.onOpen(id)}
            onReset={(id) => void props.onReset(id)}
          />
        )}
      </For>
    </ItemGroup>
  );
}

export function MacPermissionRow(props: {
  permission: ComputerUseState["permissions"][number];
  busy: boolean;
  resetting?: boolean | undefined;
  disabled: boolean;
  stillMissing: boolean;
  onOpen: (permission: MacPermissionId) => void;
  onReset?: ((permission: MacPermissionId) => void) | undefined;
}) {
  const { t } = useText();
  const details = () => PERMISSION_DETAILS[props.permission.id];
  const stillMissing = () => (props.stillMissing ? t(details().stillMissing) : undefined);
  const newName = () =>
    props.permission.id === "accessibility" ? t("computerUse.permission.accessibility.newName") : undefined;
  const resetHandler = () => {
    const handler = props.onReset;
    return handler ? () => handler(props.permission.id) : undefined;
  };
  return (
    <PermissionRow
      icon={details().icon}
      title={t(details().title)}
      description={t(details().description)}
      stillMissing={stillMissing()}
      stillMissingDetail={newName()}
      granted={props.permission.granted}
      busy={props.busy}
      resetting={props.resetting}
      disabled={props.disabled}
      onOpen={() => props.onOpen(props.permission.id)}
      onReset={resetHandler()}
    />
  );
}

export function PermissionRow(props: {
  icon: typeof Monitor;
  title: string;
  description: string;
  stillMissing?: string | undefined;
  stillMissingDetail?: string | undefined;
  granted: boolean;
  busy: boolean;
  resetting?: boolean | undefined;
  disabled: boolean;
  onOpen: () => void;
  onReset?: (() => void) | undefined;
}) {
  const { t } = useText();
  const grantClass = () => (props.granted ? undefined : "computer-use-grant");
  const actionLabel = () =>
    t(props.granted ? "computerUse.manageLabel" : "computerUse.grantLabel", { permission: props.title });
  const action = () => (props.granted ? t("computerUse.manage") : t("computerUse.grant"));
  return (
    <Item class="settings-modal-row computer-use-row">
      <ItemMedia class="computer-use-permission-icon">
        <Dynamic component={props.icon} aria-hidden="true" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{props.title}</ItemTitle>
        <ItemDescription>{props.description}</ItemDescription>
        <Show when={!props.granted && props.stillMissing}>
          {(message) => (
            <>
              <ItemDescription class="computer-use-still-missing">{message()}</ItemDescription>
              <Show when={props.stillMissingDetail}>{(detail) => <ItemDescription>{detail()}</ItemDescription>}</Show>
            </>
          )}
        </Show>
      </ItemContent>
      <ItemActions>
        <Show when={props.granted}>
          <Badge variant="success-light">
            <CircleCheck aria-hidden="true" />
            {t("computerUse.granted")}
          </Badge>
        </Show>
        <Show when={!props.granted && Boolean(props.stillMissing && props.onReset)}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            loading={props.resetting}
            disabled={props.disabled}
            onClick={() => props.onReset?.()}
          >
            <RotateCcw aria-hidden="true" />
            {t("computerUse.help.resetEntry")}
          </Button>
        </Show>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class={grantClass()}
          loading={props.busy}
          loadingLabel={t("computerUse.opening")}
          disabled={props.disabled}
          aria-label={actionLabel()}
          onClick={() => props.onOpen()}
        >
          {action()}
        </Button>
      </ItemActions>
    </Item>
  );
}
