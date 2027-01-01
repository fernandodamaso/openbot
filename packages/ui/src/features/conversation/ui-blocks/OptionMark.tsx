import { Check } from "@openbot/ui";
import { Show } from "solid-js";
import { optionLetter } from "./ui-block-support";

export function OptionMark(props: { index: number; checked: boolean; multiple?: boolean | undefined }) {
  return (
    <span
      class={["ui-block-mark", props.multiple ? "ui-block-box" : "ui-block-letter"]}
      data-checked={props.checked ? "" : undefined}
      aria-hidden="true"
    >
      <Show when={props.multiple} fallback={optionLetter(props.index)}>
        <Check />
      </Show>
    </span>
  );
}
