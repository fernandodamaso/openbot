import { Check, Minus } from "@openbot/ui";
import { Show } from "solid-js";

export function MenuMark(props: { on: boolean; mixed?: boolean }) {
  return (
    <span class="ui-menu-check" data-checked={props.on || props.mixed ? "" : undefined} aria-hidden="true">
      <Show when={props.mixed} fallback={<Show when={props.on}>{<Check />}</Show>}>
        <Minus />
      </Show>
    </span>
  );
}
