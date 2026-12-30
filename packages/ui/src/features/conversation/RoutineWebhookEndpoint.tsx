import type { NotionWebhookVerificationState, VerifyNotionWebhookAction } from "@openbot/contracts/ipc-events";
import { webhookUrlWithToken } from "@openbot/contracts/signal-protocol/webhook-route";
import {
  Bot,
  Button,
  ChevronDown,
  ChevronRight,
  ConfirmDialog,
  CopyButton,
  DropdownMenu,
  Ellipsis,
  Field,
  Input,
  KeyRound,
  RefreshCw,
  Text,
  Webhook,
} from "@openbot/ui";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { useText } from "../../text";
import { createNotionWebhookVerification } from "./notion-webhook-verification";

export interface RoutineWebhookUrlFieldProps {
  url: string | null;
  connected: boolean | null;
  onCopy?: (() => void) | undefined;
}

export function RoutineWebhookUrlField(props: RoutineWebhookUrlFieldProps) {
  const { t } = useText();
  return (
    <div class="routine-webhook-field">
      <span class="routine-webhook-label">{t("routine.webhook.url")}</span>
      <Show
        when={props.url}
        fallback={
          <Text variant="caption" tone="muted" role="status" class="routine-webhook-value">
            {t(props.connected === false ? "routine.webhook.urlPendingOffline" : "routine.webhook.urlPending")}
          </Text>
        }
      >
        {(url) => (
          <>
            <code class="routine-webhook-value" title={url()}>
              {url().replace(/^https:\/\//, "")}
            </code>
            <CopyButton
              value={url()}
              label={t("routine.webhook.copyUrl")}
              copiedLabel={t("common.copied")}
              iconOnly
              onCopy={() => props.onCopy?.()}
            />
          </>
        )}
      </Show>
    </div>
  );
}

export interface RoutineWebhookAgentSecret {
  routineId: string;
  agentName: string;
  give: () => Promise<void>;
}

export function routineWebhookSecretUrl(
  url: string | null | undefined,
  urlToken: string | null | undefined,
): string | null {
  return url && urlToken ? webhookUrlWithToken(url, urlToken) : null;
}

export interface RoutineWebhookSecretFieldProps {
  secret: string | null;
  secretUrl?: string | null | undefined;
  onSecretDismiss: () => void;
  onRegenerateSecret: () => Promise<void>;
  onUseSenderSecret?: ((secret: string) => Promise<void>) | undefined;
  onVerifyNotionWebhook?: ((action: VerifyNotionWebhookAction) => Promise<NotionWebhookVerificationState>) | undefined;
  agentSecret?: RoutineWebhookAgentSecret | undefined;
  secretUnreadable?: boolean | undefined;
  onCopy?: (() => void) | undefined;
}

export function RoutineWebhookSecretField(props: RoutineWebhookSecretFieldProps) {
  const { t, errorMessage } = useText();
  const [confirm, setConfirm] = createSignal<{ pending: boolean; error: string | null } | null>(null);
  const [sender, setSender] = createSignal<{ value: string; pending: boolean; error: string | null } | null>(null);
  const notionVerify = createNotionWebhookVerification({
    verify: () => props.onVerifyNotionWebhook,
    errorMessage: (cause) => errorMessage(cause, t("routine.webhook.notionFailed")),
    onReady: () => props.onCopy?.(),
  });
  const notion = () => {
    const current = notionVerify.state();
    return current.phase === "idle" ? null : current;
  };
  const [agent, setAgent] = createSignal<{ pending: boolean; error: string | null; given: boolean }>({
    pending: false,
    error: null,
    given: false,
  });
  const [agentConfirm, setAgentConfirm] = createSignal(false);
  const agentRoutine = createMemo(() => props.agentSecret?.routineId);
  createEffect(agentRoutine, () => {
    setAgent({ pending: false, error: null, given: false });
    setAgentConfirm(false);
  });
  createEffect(
    () => props.secret,
    (secret) => {
      if (secret !== null) setAgentConfirm(false);
    },
  );

  async function giveToAgent(): Promise<void> {
    const action = props.agentSecret;
    if (!action || agent().pending) return;
    const sameRoutine = () => props.agentSecret?.routineId === action.routineId;
    setAgent({ pending: true, error: null, given: false });
    try {
      await action.give();
      if (!sameRoutine()) return;
      setAgent({ pending: false, error: null, given: true });
      setAgentConfirm(false);
    } catch (cause) {
      if (!sameRoutine()) return;
      setAgent({
        pending: false,
        error: errorMessage(cause, t("routine.webhook.giveSecretFailed", { name: action.agentName })),
        given: false,
      });
    }
  }

  async function saveSenderSecret(): Promise<void> {
    const current = sender();
    const action = props.onUseSenderSecret;
    if (!current || current.pending || !action) return;
    const value = current.value.trim();
    if (!value) {
      setSender({ ...current, error: t("error.backend.webhookSenderSecretInvalid") });
      return;
    }
    setSender({ ...current, pending: true, error: null });
    try {
      await action(value);
      setSender(null);
    } catch (cause) {
      setSender({ ...current, pending: false, error: errorMessage(cause, t("routine.webhook.senderSecretFailed")) });
    }
  }

  function startNotionVerification(): void {
    void notionVerify.start();
  }

  function closeNotionVerification(): void {
    notionVerify.cancel();
  }

  async function regenerate(): Promise<void> {
    if (confirm()?.pending) return;
    setConfirm({ pending: true, error: null });
    try {
      await props.onRegenerateSecret();
      setConfirm(null);
    } catch (cause) {
      setConfirm({ pending: false, error: errorMessage(cause, t("routine.webhook.regenerateFailed")) });
    }
  }

  return (
    <>
      <Show
        when={props.secret}
        fallback={
          <div class="routine-webhook-field">
            <span class="routine-webhook-label">{t("routine.webhook.secretTitle")}</span>
            <span class="routine-webhook-actions">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => setConfirm({ pending: false, error: null })}
              >
                <RefreshCw aria-hidden="true" />
                {t("routine.webhook.newSecret")}
              </Button>
              <Show when={props.agentSecret || props.onUseSenderSecret || props.onVerifyNotionWebhook}>
                <DropdownMenu.Root placement="bottom-end" modal={false}>
                  <DropdownMenu.Trigger
                    as={Button}
                    size="icon-sm"
                    variant="ghost"
                    class="ui-icon-button"
                    aria-label={t("routine.webhook.moreSecretActions")}
                  >
                    <Ellipsis aria-hidden="true" />
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content aria-label={t("routine.webhook.moreSecretActions")}>
                      <Show when={props.agentSecret}>
                        {(action) => (
                          <DropdownMenu.Item
                            onSelectAfterClose={() => {
                              setAgent({ pending: false, error: null, given: false });
                              setAgentConfirm(true);
                            }}
                          >
                            <Bot aria-hidden="true" />
                            <span>{t("routine.webhook.giveSecret", { name: action().agentName })}</span>
                          </DropdownMenu.Item>
                        )}
                      </Show>
                      <Show when={props.onUseSenderSecret}>
                        <DropdownMenu.Item
                          onSelectAfterClose={() => setSender({ value: "", pending: false, error: null })}
                        >
                          <KeyRound aria-hidden="true" />
                          <span>{t("routine.webhook.useSenderSecret")}</span>
                        </DropdownMenu.Item>
                      </Show>
                      <Show when={props.onVerifyNotionWebhook}>
                        <DropdownMenu.Item onSelectAfterClose={() => void startNotionVerification()}>
                          <Webhook aria-hidden="true" />
                          <span>{t("routine.webhook.verifyNotion")}</span>
                        </DropdownMenu.Item>
                      </Show>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </Show>
            </span>
          </div>
        }
      >
        {(secret) => (
          <RoutineWebhookNewSecret
            secret={secret()}
            secretUrl={props.secretUrl}
            onDismiss={props.onSecretDismiss}
            onCopy={props.onCopy}
          />
        )}
      </Show>
      <Show when={props.secretUnreadable && !props.secret && !agent().given}>
        <Text as="p" variant="caption" tone="warning" role="status" class="routine-webhook-note">
          {t("routine.webhook.secretUnreadable")}
        </Text>
      </Show>
      <Show when={!props.secret && agent().given ? props.agentSecret : undefined}>
        {(action) => (
          <Text variant="caption" tone="success" role="status" class="routine-webhook-note">
            {t("routine.webhook.secretGiven", { name: action().agentName })}
          </Text>
        )}
      </Show>

      <ConfirmDialog
        open={confirm() !== null}
        tone="default"
        icon={<RefreshCw />}
        title={t("routine.webhook.regenerateTitle")}
        description={t("routine.webhook.regenerateDescription")}
        confirmLabel={t("routine.webhook.regenerateConfirm")}
        cancelLabel={t("common.cancel")}
        pending={confirm()?.pending ?? false}
        error={confirm()?.error ?? undefined}
        initialFocus="cancel"
        onCancel={() => setConfirm(null)}
        onConfirm={regenerate}
      />
      <ConfirmDialog
        open={agentConfirm()}
        tone="default"
        icon={<Bot />}
        title={t("routine.webhook.giveSecretTitle", { name: props.agentSecret?.agentName ?? "" })}
        description={t("routine.webhook.giveSecretDescription", { name: props.agentSecret?.agentName ?? "" })}
        confirmLabel={t("routine.webhook.giveSecretConfirm")}
        cancelLabel={t("common.cancel")}
        pending={agent().pending}
        error={agent().error ?? undefined}
        initialFocus="cancel"
        onCancel={() => setAgentConfirm(false)}
        onConfirm={giveToAgent}
      />
      <ConfirmDialog
        open={sender() !== null}
        tone="default"
        icon={<KeyRound />}
        title={t("routine.webhook.senderSecretTitle")}
        description={t("routine.webhook.senderSecretDescription")}
        confirmLabel={t("routine.webhook.senderSecretConfirm")}
        cancelLabel={t("common.cancel")}
        pending={sender()?.pending ?? false}
        error={sender()?.error ?? undefined}
        initialFocus="field"
        onCancel={() => setSender(null)}
        onConfirm={saveSenderSecret}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void saveSenderSecret();
          }}
        >
          <Field label={t("routine.webhook.senderSecretLabel")}>
            <Input
              type="password"
              size="sm"
              autocomplete="off"
              spellcheck={false}
              disabled={sender()?.pending ?? false}
              value={sender()?.value ?? ""}
              onInput={(event) => {
                const current = sender();
                if (current) setSender({ ...current, value: event.currentTarget.value });
              }}
            />
          </Field>
        </form>
      </ConfirmDialog>
      <ConfirmDialog
        open={notion() !== null}
        tone="default"
        icon={<Webhook />}
        title={t("routine.webhook.notionTitle")}
        description={
          notion()?.phase === "ready"
            ? t("routine.webhook.notionReady")
            : notion()?.phase === "expired"
              ? t("routine.webhook.notionExpired")
              : t("routine.webhook.notionWaiting")
        }
        confirmLabel={notion()?.phase === "expired" ? t("routine.webhook.notionRetry") : t("common.done")}
        cancelLabel={t("common.cancel")}
        pending={notion()?.phase === "starting"}
        error={notion()?.error ?? undefined}
        initialFocus="cancel"
        onCancel={closeNotionVerification}
        onConfirm={() => {
          if (notion()?.phase === "expired") void startNotionVerification();
          else closeNotionVerification();
        }}
      >
        <Show
          when={(() => {
            const state = notion();
            return state?.phase === "ready" ? state.token : null;
          })()}
        >
          {(token) => (
            <div class="routine-webhook-new-secret">
              <span class="routine-webhook-label">{t("routine.webhook.notionToken")}</span>
              <div class="routine-webhook-secret-box">
                <code class="routine-webhook-secret" dir="ltr">
                  {token()}
                </code>
                <CopyButton
                  value={token()}
                  size="xs"
                  variant="default"
                  aria-label={t("routine.webhook.notionCopyToken")}
                  onCopy={() => props.onCopy?.()}
                />
              </div>
            </div>
          )}
        </Show>
      </ConfirmDialog>
    </>
  );
}

interface RoutineWebhookNewSecretProps {
  secret: string;
  secretUrl: string | null | undefined;
  onDismiss: () => void;
  onCopy: (() => void) | undefined;
}

function RoutineWebhookNewSecret(props: RoutineWebhookNewSecretProps) {
  const { t } = useText();
  const [urlOpen, setUrlOpen] = createSignal(false);
  return (
    <div class="routine-webhook-new-secret">
      <div class="routine-webhook-new-secret-row">
        <span class="routine-webhook-label">{t("routine.webhook.secretTitle")}</span>
        <Text variant="caption" tone="warning" role="status">
          {t("routine.webhook.secretOnce")}
        </Text>
      </div>
      <div class="routine-webhook-secret-box">
        <code class="routine-webhook-secret" dir="ltr">
          {props.secret}
        </code>
        <CopyButton
          value={props.secret}
          size="xs"
          variant="default"
          aria-label={t("routine.webhook.copySecret")}
          onCopy={() => props.onCopy?.()}
        />
      </div>
      <Text variant="caption" tone="muted">
        {t("routine.webhook.secretKeyRule")}
      </Text>
      <div class="routine-webhook-new-secret-row">
        <Show when={props.secretUrl}>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            class="routine-webhook-disclosure"
            aria-expanded={urlOpen() ? "true" : "false"}
            onClick={() => setUrlOpen((open) => !open)}
          >
            <Show
              when={urlOpen()}
              fallback={<ChevronRight class="routine-webhook-disclosure-icon" aria-hidden="true" />}
            >
              <ChevronDown class="routine-webhook-disclosure-icon" aria-hidden="true" />
            </Show>
            {t("routine.webhook.senderCannotSign")}
          </Button>
        </Show>
        <Button type="button" size="xs" variant="secondary" onClick={() => props.onDismiss()}>
          {t("common.done")}
        </Button>
      </div>
      <Show when={urlOpen() ? props.secretUrl : null}>
        {(secretUrl) => (
          <>
            <span class="routine-webhook-label">{t("routine.webhook.secretUrl")}</span>
            <div class="routine-webhook-secret-box">
              <code class="routine-webhook-secret routine-webhook-secret-url" dir="ltr" title={secretUrl()}>
                {secretUrl().replace(/^https:\/\//, "")}
              </code>
              <CopyButton
                value={secretUrl()}
                size="xs"
                variant="secondary"
                aria-label={t("routine.webhook.copySecretUrl")}
                onCopy={() => props.onCopy?.()}
              />
            </div>
            <Text variant="caption" tone="muted">
              {t("routine.webhook.secretUrlHint")}
            </Text>
          </>
        )}
      </Show>
    </div>
  );
}

export interface RoutineWebhookEndpointProps {
  url: string | null;
  connected: boolean | null;
  secret: string | null;
  urlToken?: string | undefined;
  onSecretDismiss: () => void;
  onRegenerateSecret: () => Promise<void>;
  onUseSenderSecret?: ((secret: string) => Promise<void>) | undefined;
  onVerifyNotionWebhook?: ((action: VerifyNotionWebhookAction) => Promise<NotionWebhookVerificationState>) | undefined;
  agentSecret?: RoutineWebhookAgentSecret | undefined;
  secretUnreadable?: boolean | undefined;
}

export function RoutineWebhookEndpoint(props: RoutineWebhookEndpointProps) {
  const { t } = useText();
  return (
    <>
      <RoutineWebhookUrlField url={props.url} connected={props.connected} />
      <Show when={props.url && props.connected === false}>
        <Text variant="caption" tone="warning" class="routine-webhook-note">
          {t("routine.webhook.relayOffline")}
        </Text>
      </Show>
      <RoutineWebhookSecretField
        secret={props.secret}
        secretUrl={routineWebhookSecretUrl(props.url, props.urlToken)}
        onSecretDismiss={props.onSecretDismiss}
        onRegenerateSecret={props.onRegenerateSecret}
        onUseSenderSecret={props.onUseSenderSecret}
        onVerifyNotionWebhook={props.onVerifyNotionWebhook}
        agentSecret={props.agentSecret}
        secretUnreadable={props.secretUnreadable}
      />
    </>
  );
}
