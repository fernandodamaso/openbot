import type { CentralAuthState } from "@openbot/contracts/ipc";
import { ArrowLeft, Button, Dialog } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, Loading, Show } from "solid-js";
import { AccountLogin } from "../../lazy-views";
import { usePlatform } from "../../platform";
import { useServerSwitch } from "../servers/server-switch";
import { useServers } from "../servers/servers-context";
import { useAuth } from "./account-context";

const SUCCESS_SHOWN_MS = 600;
const WORKSPACE_READY_LIMIT_MS = 2_500;

export function AddAccountScreen() {
  const { t } = useText();
  const platform = usePlatform();
  const auth = useAuth();
  const { servers, serversMatchAccount } = useServers();
  const { workspaceReady } = useServerSwitch();
  const shownState = createMemo<CentralAuthState | null>((previous = null) => auth.addingAccount() ?? previous);
  const signedIn = () => shownState()?.status === "signed_in";
  const [workspaceAwaited, setWorkspaceAwaited] = createSignal(false);
  const [successShown, setSuccessShown] = createSignal(false);
  const workspaceShown = () => workspaceReady() && serversMatchAccount() && servers().some((server) => server.active);

  createEffect(
    () => auth.addingAccount()?.status ?? null,
    (status, previousStatus) => {
      setWorkspaceAwaited(status === null && previousStatus === "signed_in");
    },
  );
  createEffect(workspaceAwaited, (awaited) => {
    setSuccessShown(false);
    if (!awaited) return;
    const success = setTimeout(() => setSuccessShown(true), SUCCESS_SHOWN_MS);
    const limit = setTimeout(() => setWorkspaceAwaited(false), WORKSPACE_READY_LIMIT_MS);
    return () => {
      clearTimeout(success);
      clearTimeout(limit);
    };
  });
  createEffect(
    () => workspaceAwaited() && ((successShown() && workspaceShown()) || !auth.signedInAccount()),
    (finished) => {
      if (finished) setWorkspaceAwaited(false);
    },
  );

  const open = () => auth.addingAccount() !== null || workspaceAwaited();
  const [mounted, setMounted] = createSignal(false);
  let content: HTMLElement | undefined;
  createEffect(open, (shown) => {
    if (shown) {
      setMounted(true);
      return;
    }
    let reopened = false;
    void Promise.allSettled((content?.getAnimations() ?? []).map((animation) => animation.finished)).then(() => {
      if (!reopened) setMounted(false);
    });
    return () => {
      reopened = true;
    };
  });
  const cancel = () => {
    if (!signedIn()) void auth.cancelAddingAccount();
  };

  return (
    <Show when={mounted()}>
      <Dialog.Root
        forceMount
        open={open()}
        onOpenChange={(next) => {
          if (!next) cancel();
        }}
      >
        <Dialog.Portal>
          <Dialog.Content
            ref={content}
            class="add-account-screen"
            aria-label={t("account.switch.add")}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              const input = content?.querySelector("input");
              (input ?? content)?.focus();
            }}
          >
            <Show when={shownState()}>
              {(state) => (
                <Loading fallback={<div class="initial-setup-screen" role="status" aria-label={t("app.loading")} />}>
                  <AccountLogin
                    variant={platform.appInfo()?.variant ?? "production"}
                    state={state()}
                    onRetry={auth.retryCentralAccount}
                    onRequestEmailCode={auth.requestEmailCode}
                    onVerifyEmailCode={auth.verifyEmailCode}
                    onReset={auth.startAddingAccount}
                    initialEmail={auth.addingEmail()}
                    onOpenCompanySignIn={auth.openCompanySignIn}
                    onOpenHumanCheck={() => auth.openHumanCheck()}
                  />
                </Loading>
              )}
            </Show>
            <Show when={!signedIn()}>
              <Button type="button" variant="ghost" size="sm" class="add-account-back" onClick={cancel}>
                <ArrowLeft aria-hidden="true" />
                {t("common.back")}
              </Button>
            </Show>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </Show>
  );
}
