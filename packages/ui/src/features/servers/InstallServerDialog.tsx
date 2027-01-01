import { AppLogo } from "@openbot/brand";
import { installServerCommand, type ServerClaim } from "@openbot/contracts/hosted-servers";
import type { RunnerSshProgress, RunnerUnknownHost } from "@openbot/contracts/ipc";
import { Button, Check, CircleAlert, Dialog, Heading, IconButton, Input, LoaderCircle, Text, X } from "@openbot/ui";
import { createSignal, Match, onCleanup, onSettled, Show, Switch } from "solid-js";
import { useText } from "../../text";
import { CodeBlock } from "../conversation/CodeBlock";
import { CopyStateIcons } from "../conversation/CopyStateIcons";
import { SSH_STAGE_TEXT } from "./ssh-stage-text";

export type InstallServerStep = "making" | "waiting" | "starting" | "connected" | "expired" | "failed";

export interface InstallServerOverSsh {
  progress: RunnerSshProgress | null;
  error: unknown;
  unknown: RunnerUnknownHost | null;
  install: (address: string, trust: string | null) => void;
  cancel: () => void;
}

export interface InstallServerDialogProps {
  ssh?: InstallServerOverSsh | undefined;
  step: InstallServerStep;
  claim: ServerClaim | null;
  serverName: string | null;
  error: unknown;
  onNewCommand: () => void;
  onSetUpWithAgent?: (() => void) | undefined;
  onOpenServer: () => void;
  onClose: () => void;
}

const formatRemaining = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export function InstallServerDialog(props: InstallServerDialogProps) {
  const { t, errorMessage } = useText();
  const [now, setNow] = createSignal(Date.now());
  onSettled(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  });
  const remaining = () => formatRemaining((props.claim?.expiresAt ?? 0) - now());
  const command = () => (props.claim ? installServerCommand(props.claim.claim) : "");
  const serverName = () => props.serverName ?? "";
  const canCopy = () => props.step === "waiting";
  const expired = () => props.step === "expired";
  const installs = () => Boolean(props.ssh?.progress);

  return (
    <Dialog.Root open={true} onOpenChange={(open) => !open && props.onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay class="join-server-backdrop" data-motion="open">
          <Dialog.Content as="section" class="join-server-dialog t-modal is-open install-server-dialog">
            <Dialog.Title class="sr-only">{t("server.install.title")}</Dialog.Title>
            <Dialog.Description class="sr-only">{t("server.install.description")}</Dialog.Description>
            <IconButton
              class="join-server-close"
              label={t("common.close")}
              tooltip={t("common.close")}
              variant="ghost"
              onClick={props.onClose}
            >
              <X />
            </IconButton>
            <div class="join-server-content">
              <div class="install-server-page">
                <header class="join-server-header join-server-header-entry">
                  <AppLogo variant="production" class="join-server-entry-logo" />
                  <Heading as="h2" size="lg">
                    {t("server.install.title")}
                  </Heading>
                  <Text tone="muted">{t("server.install.description")}</Text>
                </header>

                <Show when={props.step !== "connected" && props.ssh}>{(ssh) => <InstallOverSsh ssh={ssh()} />}</Show>

                <Switch>
                  <Match when={installs() && props.step !== "connected"}>{null}</Match>
                  <Match when={props.step === "making"}>
                    <div class="install-server-placeholder" role="status">
                      <LoaderCircle class="install-server-spin" aria-hidden="true" />
                      <Text tone="muted">{t("server.install.making")}</Text>
                    </div>
                  </Match>
                  <Match when={props.step === "failed"}>
                    <div class="install-server-placeholder" role="alert">
                      <CircleAlert class="install-server-danger" aria-hidden="true" />
                      <Text tone="danger">{errorMessage(props.error, t("server.install.failed"))}</Text>
                      <Button variant="secondary" size="sm" onClick={props.onNewCommand}>
                        {t("common.tryAgain")}
                      </Button>
                    </div>
                  </Match>
                  <Match when={true}>
                    <div class="install-server-block" data-expired={expired() ? "" : undefined}>
                      <CodeBlock
                        block={{ type: "code", code: command(), language: "sh" }}
                        actions={
                          <Show when={canCopy()}>
                            <CopyForAgentButton command={command()} />
                          </Show>
                        }
                      />
                      <Show when={props.step === "waiting"}>
                        <div class="install-server-code-row">
                          <Text variant="caption" tone="muted">
                            {t("server.install.expiresIn", { time: remaining() })}
                          </Text>
                          <Button variant="ghost" size="sm" onClick={props.onNewCommand}>
                            {t("server.install.newCommand")}
                          </Button>
                        </div>
                      </Show>
                    </div>
                    <div class="install-server-status" aria-live="polite">
                      <Switch>
                        <Match when={props.step === "waiting"}>
                          <LoaderCircle class="install-server-spin" aria-hidden="true" />
                          <Text tone="muted">{t("server.install.waiting")}</Text>
                        </Match>
                        <Match when={props.step === "starting"}>
                          <LoaderCircle class="install-server-spin" aria-hidden="true" />
                          <Text>{t("server.install.starting", { name: serverName() })}</Text>
                        </Match>
                        <Match when={props.step === "connected"}>
                          <Check class="install-server-ok" aria-hidden="true" />
                          <Text>{t("server.install.connected", { name: serverName() })}</Text>
                        </Match>
                        <Match when={expired()}>
                          <CircleAlert class="install-server-warning" aria-hidden="true" />
                          <Text tone="warning">{t("server.install.expired")}</Text>
                        </Match>
                      </Switch>
                    </div>
                  </Match>
                </Switch>

                <footer class="join-server-actions">
                  <Show when={props.step === "waiting" && !installs() && props.onSetUpWithAgent}>
                    {(setUp) => (
                      <Button variant="secondary" size="lg" fullWidth onClick={() => setUp()()}>
                        {t("server.install.setUpWithAgent")}
                      </Button>
                    )}
                  </Show>
                  <Show
                    when={expired() && !installs()}
                    fallback={
                      <Button size="lg" fullWidth disabled={props.step !== "connected"} onClick={props.onOpenServer}>
                        {t("server.hosted.open")}
                      </Button>
                    }
                  >
                    <Button size="lg" fullWidth onClick={props.onNewCommand}>
                      {t("server.install.newCommand")}
                    </Button>
                  </Show>
                </footer>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function InstallOverSsh(props: { ssh: InstallServerOverSsh }) {
  const { t, errorMessage } = useText();
  const [address, setAddress] = createSignal("");
  const [asked, setAsked] = createSignal("");
  const busy = () => props.ssh.progress !== null;
  const unknown = () => (address().trim() === asked() ? props.ssh.unknown : null);
  const failed = () => props.ssh.error !== null && !busy();
  const stage = () => t(SSH_STAGE_TEXT[props.ssh.progress?.stage ?? "checking"]);
  const install = (event: SubmitEvent) => {
    event.preventDefault();
    setAsked(address().trim());
    if (!busy() && address().trim() !== "") props.ssh.install(address().trim(), unknown()?.fingerprint ?? null);
  };
  return (
    <form class="install-server-block" onSubmit={install}>
      <div class="install-server-code-row">
        <Input
          aria-label={t("server.install.sshAddress")}
          placeholder={t("server.install.sshPlaceholder")}
          value={address()}
          disabled={busy()}
          autocomplete="off"
          spellcheck={false}
          onInput={(event) => setAddress(event.currentTarget.value)}
        />
        <Show
          when={busy()}
          fallback={
            <Button type="submit" disabled={address().trim() === ""}>
              {t(unknown() ? "server.settings.sharingTrust" : "server.install.sshInstall")}
            </Button>
          }
        >
          <Button type="button" variant="secondary" onClick={props.ssh.cancel}>
            {t("common.cancel")}
          </Button>
        </Show>
      </div>
      <div class="install-server-status" aria-live="polite">
        <Show
          when={busy()}
          fallback={
            <Show
              when={failed()}
              fallback={
                <Show
                  when={unknown()}
                  fallback={
                    <Text variant="caption" tone="muted">
                      {t("server.install.sshHint")}
                    </Text>
                  }
                >
                  {(host) => (
                    <Text>
                      {t(host().changed ? "server.settings.sharingChangedHost" : "server.settings.sharingUnknownHost", {
                        address: asked(),
                        fingerprint: host().fingerprint,
                      })}
                    </Text>
                  )}
                </Show>
              }
            >
              <Text tone="danger">{errorMessage(props.ssh.error, t("server.install.sshFailed"))}</Text>
            </Show>
          }
        >
          <LoaderCircle class="install-server-spin" aria-hidden="true" />
          <Text>{stage()}</Text>
        </Show>
      </div>
      <Show when={props.ssh.progress?.detail}>
        {(detail) => (
          <Text variant="caption" tone="muted">
            {detail()}
          </Text>
        )}
      </Show>
    </form>
  );
}

function CopyForAgentButton(props: { command: string }) {
  const { t } = useText();
  const [copied, setCopied] = createSignal(false);
  let reset: number | undefined;
  onCleanup(() => window.clearTimeout(reset));
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(t("server.install.agentPrompt", { command: props.command }));
    } catch {
      setCopied(false);
      return;
    }
    setCopied(true);
    window.clearTimeout(reset);
    reset = window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <Button type="button" variant="ghost" size="xs" class="message-code-copy" onClick={() => void copy()}>
      <CopyStateIcons copied={copied()} />
      <span>{copied() ? t("common.copied") : t("server.install.copyForAgent")}</span>
    </Button>
  );
}
