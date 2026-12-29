import { Button, Plus, RefreshCw, TriangleAlert } from "@openbot/ui";
import { Show } from "solid-js";
import { useText } from "../../text";

export function WorkflowOpenFailed(props: {
  next: { id: string; title: string } | undefined;
  onRetry: () => void;
  onOpen: (workflowId: string) => void;
  onCreate: () => void;
}) {
  const { t } = useText();
  return (
    <main class="window-page workflows-notice">
      <div class="wfn-failed" role="alert">
        <TriangleAlert class="wfn-failed-icon" aria-hidden="true" />
        <p class="wfn-failed-title">{t("workflow.canvas.failed.title")}</p>
        <div class="wfn-failed-actions">
          <Button type="button" size="sm" variant="secondary" onClick={() => props.onRetry()}>
            <RefreshCw aria-hidden="true" />
            {t("common.tryAgain")}
          </Button>
          <Show
            when={props.next}
            fallback={
              <Button type="button" size="sm" variant="ghost" onClick={() => props.onCreate()}>
                <Plus aria-hidden="true" />
                {t("workflow.canvas.switcher.new")}
              </Button>
            }
          >
            {(next) => (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                class="wfn-failed-open"
                onClick={() => props.onOpen(next().id)}
              >
                <span class="wfn-failed-open-name">{t("workflow.canvas.failed.open", { name: next().title })}</span>
              </Button>
            )}
          </Show>
        </div>
      </div>
    </main>
  );
}
