import { classifyFailure } from "@openbot/telemetry";
import { Button, ConfirmDialog, RefreshCw, TriangleAlert } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { Errored, Loading, type ParentProps, Show, untrack } from "solid-js";
import { reportNotification } from "./error-reports";

export function LatePage(
  props: ParentProps<{ onClose?: (() => void) | undefined; fallback?: JSX.Element | undefined }>,
) {
  return (
    <Errored
      fallback={(error, reset) => {
        reportLoadFailure(untrack(error));
        return <LatePageFailed onRetry={reset} onClose={props.onClose} />;
      }}
    >
      <Loading fallback={props.fallback}>{props.children}</Loading>
    </Errored>
  );
}

export function LateWindow(props: ParentProps<{ open?: boolean | undefined; onClose: () => void }>) {
  return (
    <Errored
      fallback={(error, reset) => {
        reportLoadFailure(untrack(error));
        return <LateWindowFailed open={props.open !== false} onRetry={reset} onClose={props.onClose} />;
      }}
    >
      <Loading>{props.children}</Loading>
    </Errored>
  );
}

function LatePageFailed(props: { onRetry: () => void; onClose: (() => void) | undefined }) {
  const { t } = useText();
  return (
    <div class="settings-panel-load-failed late-page-failed" role="alert">
      <TriangleAlert class="settings-panel-load-failed-icon" aria-hidden="true" />
      <p class="settings-panel-load-failed-title">{t("app.screen.loadFailed")}</p>
      <p class="late-page-failed-hint">{t(loadFailedHintKey())}</p>
      <div class="late-page-failed-actions">
        <Button type="button" size="sm" variant="secondary" onClick={() => props.onRetry()}>
          <RefreshCw class="settings-panel-load-failed-button-icon" aria-hidden="true" />
          {t("common.tryAgain")}
        </Button>
        <Show when={props.onClose}>
          {(close) => (
            <Button type="button" size="sm" variant="ghost" onClick={() => close()()}>
              {t("common.close")}
            </Button>
          )}
        </Show>
      </div>
    </div>
  );
}

function LateWindowFailed(props: { open: boolean; onRetry: () => void; onClose: () => void }) {
  const { t } = useText();
  return (
    <ConfirmDialog
      open={props.open}
      tone="default"
      icon={<TriangleAlert aria-hidden="true" />}
      title={t("app.screen.loadFailed")}
      description={t(loadFailedHintKey())}
      confirmIcon={<RefreshCw aria-hidden="true" />}
      confirmLabel={t("common.tryAgain")}
      cancelLabel={t("common.close")}
      onConfirm={() => props.onRetry()}
      onCancel={() => props.onClose()}
    />
  );
}

function loadFailedHintKey() {
  return "openbot" in window ? "app.screen.loadFailedHint" : "app.screen.loadFailedHintWeb";
}

function reportLoadFailure(error: unknown): void {
  reportNotification({
    operation: "other",
    source: "system",
    severity: "error",
    presentation: "alert",
    cause_code: classifyFailure(error),
  });
}
