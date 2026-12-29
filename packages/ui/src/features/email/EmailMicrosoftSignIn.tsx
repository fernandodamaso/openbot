import { needsMicrosoftSignIn } from "@openbot/contracts/ipc";
import { Button, CircleAlert, Dialog, IconButton, Input, Spinner, X } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createSignal, For, onCleanup, Show, untrack } from "solid-js";
import { McpSignInAddressForm } from "../settings/McpSignInPage";
import type { EmailModel, EmailSignInRelay } from "./email-model";
import type { EmailViewState } from "./email-state";

export function createMicrosoftSignIn(options: { model: () => EmailModel; address: () => string; onDone: () => void }) {
  const { t, errorMessage } = useText();
  const [signingIn, setSigningIn] = createSignal(false);
  const [relay, setRelay] = createSignal<EmailSignInRelay | null>(null);
  const [error, setError] = createSignal("");
  let run = 0;
  let stop: (() => void) | undefined;
  let connectedBefore = false;

  const cancel = () => {
    run += 1;
    stop?.();
    stop = undefined;
    setSigningIn(false);
    setRelay(null);
  };
  const connected = () =>
    options
      .model()
      .data.overview?.accounts.some(
        (account) =>
          account.address.toLowerCase() === options.address().toLowerCase() && !needsMicrosoftSignIn(account),
      ) === true;
  onCleanup(() => {
    run += 1;
    if (connectedBefore || !untrack(connected)) stop?.();
  });

  const start = async () => {
    const current = ++run;
    let reachable = false;
    connectedBefore = untrack(connected);
    setError("");
    setSigningIn(true);
    const failure = await options.model().signIn(options.address(), (next) => {
      const first = !reachable;
      reachable = true;
      if (current !== run) {
        if (first) next.cancel();
        return;
      }
      stop = next.cancel;
      setRelay(() => next);
    });
    if (current !== run) return;
    stop = undefined;
    setSigningIn(false);
    setRelay(null);
    if (failure === null) options.onDone();
    else setError(failure);
  };

  const open = async () => {
    setError("");
    try {
      await relay()?.open();
    } catch (cause) {
      setError(errorMessage(cause, t("error.mcp.relayEnded")));
    }
  };

  return { signingIn, relay, error, clearError: () => setError(""), start, cancel, open };
}

export type MicrosoftSignIn = ReturnType<typeof createMicrosoftSignIn>;

export function MicrosoftPasswordRow(props: { signIn: MicrosoftSignIn }) {
  const { t } = useText();
  const listening = () => props.signIn.relay()?.page?.listening ?? true;
  return (
    <div class="email-connect-field">
      <span>{t("email.connect.password")}</span>
      <div class="email-microsoft-row" role="status">
        <Show when={props.signIn.signingIn() && listening()}>
          <Spinner size="sm" />
        </Show>
        <span>{props.signIn.signingIn() && listening() ? t("email.signIn.waiting") : t("email.signIn.onPage")}</span>
        <Show when={props.signIn.relay()?.page}>
          <Button type="button" variant="link" size="xs" onClick={() => void props.signIn.open()}>
            {listening() ? t("email.signIn.openAgain") : t("email.signIn.open")}
          </Button>
        </Show>
      </div>
    </div>
  );
}

export function MicrosoftPasteAddress(props: { signIn: MicrosoftSignIn }) {
  return (
    <Show when={props.signIn.relay()?.page}>
      {(page) => (
        <PasteAddress listening={page().listening} onPaste={async (address) => props.signIn.relay()?.paste(address)} />
      )}
    </Show>
  );
}

function PasteAddress(props: { listening: boolean; onPaste: (address: string) => Promise<void> }) {
  const { t } = useText();
  const [asked, setAsked] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  return (
    <div class="email-microsoft-paste">
      <Show
        when={asked() || !props.listening}
        fallback={
          <Button type="button" variant="link" size="xs" class="email-connect-link" onClick={() => setAsked(true)}>
            {t("email.signIn.notBack")}
          </Button>
        }
      >
        <McpSignInAddressForm
          description={t(props.listening ? "mcp.signIn.relayPasteHint" : "mcp.signIn.relayPasteRequired")}
          error={error()}
          onError={setError}
          onPaste={props.onPaste}
        />
      </Show>
    </div>
  );
}

function SignInAgain(props: { model: EmailModel; address: string; onDone: () => void }) {
  const { t } = useText();
  const signIn = createMicrosoftSignIn({
    model: () => props.model,
    address: () => props.address,
    onDone: () => props.onDone(),
  });
  return (
    <>
      <div class="email-connect-form">
        <label class="email-connect-field">
          <span>{t("email.connect.address")}</span>
          <Input type="email" value={props.address} readonly />
        </label>
        <MicrosoftPasswordRow signIn={signIn} />
        <Show when={signIn.error()}>
          <p class="email-connect-error" role="alert">
            {signIn.error()}
          </p>
        </Show>
        <Show
          when={signIn.signingIn()}
          fallback={
            <Button type="button" onClick={() => void signIn.start()}>
              {t("email.connect.submit")}
            </Button>
          }
        >
          <Button type="button" variant="outline" onClick={signIn.cancel}>
            {t("email.connect.cancel")}
          </Button>
        </Show>
      </div>
      <MicrosoftPasteAddress signIn={signIn} />
    </>
  );
}

export function EmailSignInNotice(props: { view: EmailViewState }) {
  const { t } = useText();
  const [address, setAddress] = createSignal<string | null>(null);
  const ended = () => {
    const shown = props.view.allInboxes() ? null : props.view.scopeAccount()?.id;
    return props.view
      .accounts()
      .filter((account) => needsMicrosoftSignIn(account) && (shown === null || account.id === shown));
  };
  return (
    <>
      <For each={ended()} keyed={(account) => account.id}>
        {(account) => (
          <div class="email-sign-in-notice" role="status">
            <CircleAlert aria-hidden="true" />
            <span>{t("email.signIn.ended", { address: account().address })}</span>
            <Show when={props.view.model.canManage}>
              <Button type="button" size="sm" variant="outline" onClick={() => setAddress(account().address)}>
                {t("email.signIn.again")}
              </Button>
            </Show>
          </div>
        )}
      </For>
      <Show when={address()} keyed>
        {(open) => (
          <Dialog.Root
            open
            onOpenChange={(next) => {
              if (!next) setAddress(null);
            }}
          >
            <Dialog.Portal>
              <Dialog.Overlay class="ui-confirm-dialog-overlay">
                <Dialog.Content as="section" class="ui-dialog-content ui-confirm-dialog email-account-dialog">
                  <header class="email-account-dialog-head">
                    <IconButton label={t("common.close")} variant="ghost" onClick={() => setAddress(null)}>
                      <X aria-hidden="true" />
                    </IconButton>
                  </header>
                  <div class="email-connect">
                    <Dialog.Title as="h3">{t("email.signIn.again")}</Dialog.Title>
                    <SignInAgain model={props.view.model} address={open} onDone={() => setAddress(null)} />
                  </div>
                </Dialog.Content>
              </Dialog.Overlay>
            </Dialog.Portal>
          </Dialog.Root>
        )}
      </Show>
    </>
  );
}
