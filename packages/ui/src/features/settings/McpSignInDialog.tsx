import { MCP_SIGN_IN_TIMEOUT_MS } from "@openbot/contracts/ipc";
import { Alert, AlertDescription, Button, Copy, ExternalLink, Text } from "@openbot/ui";
import { createSignal, onSettled, Show } from "solid-js";
import { useText } from "../../text";
import { createConnectRun, type McpConnectBaseProps, McpConnectShell } from "./McpConnectShell";
import { McpSignInAddressForm, McpSignInPageNote } from "./McpSignInPage";

export type McpSignInLinkStage = "preparing" | "ready" | "finishing";

export interface McpSignInLinkSource {
  stage: McpSignInLinkStage;
  copy: () => Promise<void>;
}

export interface McpSignInDialogProps extends McpConnectBaseProps {
  hostName?: string | undefined;
  onCancelSignIn?: (() => void) | undefined;
  link?: McpSignInLinkSource | undefined;
  onPasteSignInAddress?: ((address: string) => Promise<void>) | undefined;
  onConnectAgain?: (() => Promise<void>) | undefined;
}

export function McpSignInDialog(props: McpSignInDialogProps) {
  const { t } = useText();
  const { state, busy, attempt } = createConnectRun(props);
  const link = () => (busy() && !props.hostName ? props.link : undefined);
  const waitingLabel = () => {
    const stage = link()?.stage;
    if (stage === "preparing") return t("mcp.signIn.preparing");
    if (stage === "finishing") return t("common.connecting");
    return t("mcp.signIn.waiting");
  };
  const connectAgain = () => (state.phase === "failed" ? props.onConnectAgain : undefined);
  const failedLabel = () => (connectAgain() ? t("mcp.signIn.connectAgain") : t("common.tryAgain"));
  const connect = () => {
    const again = connectAgain();
    void attempt(async () => {
      await again?.();
      return props.subject.config;
    });
  };
  onSettled(() => {
    connect();
  });

  return (
    <McpConnectShell
      {...props}
      state={state}
      busy={busy}
      onCancelBusy={props.onCancelSignIn}
      description={t("mcp.signIn.description", { name: props.subject.name })}
      onSubmit={connect}
      action={
        <Button type="submit" size="sm" loading={busy()} loadingLabel={waitingLabel()}>
          <Show when={state.phase !== "failed" && !props.hostName}>
            <ExternalLink size={14} aria-hidden="true" />
          </Show>
          {state.phase === "failed" ? failedLabel() : t("mcp.signIn.continue", { name: props.subject.name })}
        </Button>
      }
    >
      <Show when={link()}>
        {(source) => <McpSignInLinkCopy link={source()} onPaste={props.onPasteSignInAddress} />}
      </Show>
      <Show when={props.hostName}>{(host) => <McpSignInPageNote hostName={host()} />}</Show>
    </McpConnectShell>
  );
}

export function McpSignInLinkCopy(props: {
  link: McpSignInLinkSource;
  onPaste?: ((address: string) => Promise<void>) | undefined;
  waitingNote?: boolean | undefined;
}) {
  const { t, errorMessage } = useText();
  const [copied, setCopied] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [pasteError, setPasteError] = createSignal<string | null>(null);
  const [pasteOpen, setPasteOpen] = createSignal(false);
  const ready = () => props.link.stage === "ready";
  const copy = async () => {
    if (!ready()) return;
    setError(null);
    try {
      await props.link.copy();
      setCopied(true);
    } catch (cause) {
      setCopied(false);
      setError(errorMessage(cause, t("error.mcp.signInLinkNotReady")));
    }
  };
  return (
    <>
      <p class="mcp-connect-privacy mcp-sign-in-page-note">
        <Text as="span" tone="muted">
          <Show when={props.waitingNote !== false}>
            {t("mcp.panel.signInWaiting", { count: MCP_SIGN_IN_TIMEOUT_MS / 60_000 })}{" "}
          </Show>
          {t("mcp.signIn.copyHint")}
        </Text>
      </p>
      <Button
        type="button"
        variant="outline"
        class="mcp-sign-in-copy"
        aria-disabled={ready() ? undefined : "true"}
        data-disabled={ready() ? undefined : ""}
        data-cuelume-tap={ready() ? "" : undefined}
        onClick={() => void copy()}
      >
        <Copy size={14} aria-hidden="true" />
        {copied() ? t("common.copied") : t("mcp.signIn.copyLink")}
      </Button>
      <Show when={error()}>
        {(message) => (
          <Alert tone="danger" report={false} role="alert">
            <AlertDescription>{message()}</AlertDescription>
          </Alert>
        )}
      </Show>
      <Show when={props.onPaste}>
        {(paste) => (
          <>
            <Button
              type="button"
              variant="link"
              size="sm"
              class="mcp-sign-in-other-device"
              aria-expanded={pasteOpen() ? "true" : "false"}
              onClick={() => {
                setPasteError(null);
                setPasteOpen((open) => !open);
              }}
            >
              {t("mcp.signIn.otherDevice")}
            </Button>
            <Show when={pasteOpen()}>
              <McpSignInAddressForm
                description={t("mcp.signIn.pasteHint")}
                error={pasteError()}
                onError={setPasteError}
                onPaste={paste()}
              />
            </Show>
          </>
        )}
      </Show>
    </>
  );
}
