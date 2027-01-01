import { useText } from "@openbot/ui/text";
import { For, Show } from "solid-js";
import { DirectedText } from "./ui-blocks/DirectedText";

export interface ApprovalDetail {
  name?: string | undefined;
  value: string;
}

export function ApprovalDetails(props: {
  label: string;
  heading?: string | undefined;
  rows?: readonly ApprovalDetail[] | undefined;
  code?: string | undefined;
}) {
  return (
    <section class="approval-details" aria-label={props.label}>
      <Show when={props.heading}>
        {(heading) => (
          <p class="approval-details-heading">
            <DirectedText text={heading()} />
          </p>
        )}
      </Show>
      <Show when={props.rows?.length}>
        <dl class="approval-details-rows">
          <For each={props.rows}>
            {(row) => (
              <div class="approval-details-row" data-unnamed={row.name ? undefined : ""}>
                <dt class={row.name ? undefined : "sr-only"}>
                  <DirectedText text={row.name ?? props.label} />
                </dt>
                <dd>
                  <DirectedText text={row.value} />
                </dd>
              </div>
            )}
          </For>
        </dl>
      </Show>
      <Show when={props.code}>{(code) => <code class="approval-details-code">{code()}</code>}</Show>
    </section>
  );
}

export function ApprovalScopeNote(props: { text: string }) {
  const { t } = useText();
  return (
    <p class="approval-scope-note">
      <strong>{t("prompt.approval.alwaysAllow")}</strong> · <DirectedText text={props.text} />
    </p>
  );
}
