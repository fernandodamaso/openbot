import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { CopyButton } from "./button";
import { useText } from "./text";

export interface ErrorReferenceProps {
  reference: string | null | undefined;
}

export function ErrorReference(props: ErrorReferenceProps): JSX.Element {
  const { t } = useText();
  return (
    <Show when={props.reference}>
      {(reference) => (
        <span class="ui-error-reference">
          <span class="ui-error-reference-code">{t("error.reference.label", { code: reference() })}</span>
          <CopyButton
            value={reference()}
            iconOnly
            size="icon-xs"
            label={t("error.reference.copy")}
            copiedLabel={t("error.reference.copied")}
          />
        </span>
      )}
    </Show>
  );
}
