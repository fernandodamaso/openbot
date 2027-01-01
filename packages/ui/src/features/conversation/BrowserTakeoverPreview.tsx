import type { BrowserPreview } from "@openbot/contracts/ipc";
import { Skeleton } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { Show } from "solid-js";

export function BrowserTakeoverPreview(props: {
  preview: BrowserPreview | null;
  previewStatus: "idle" | "loading" | "ready" | "failed";
  page: { title: string; host: string };
}) {
  const { t } = useText();
  return (
    <Show
      when={props.previewStatus === "ready" ? props.preview : null}
      fallback={<Skeleton class="browser-takeover-preview-skeleton" />}
    >
      {(preview) => (
        <img
          src={preview().dataUrl}
          width={preview().width}
          height={preview().height}
          alt={t("browser.preview.image", { title: props.page.title })}
        />
      )}
    </Show>
  );
}
