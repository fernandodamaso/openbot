import { For, Show } from "solid-js";
import { DirectedText } from "./DirectedText";

export interface OptionAnswer {
  number?: number | undefined;
  text: string;
  meta?: string | undefined;
}

export function OptionAnswers(props: { rows: readonly OptionAnswer[] }) {
  return (
    <ul class="ui-block-answers">
      <For each={props.rows}>
        {(row) => (
          <li class="ui-block-answer">
            <span class="ui-block-mark" aria-hidden="true">
              {row.number}
            </span>
            <span class="ui-block-option-text">
              <span class="ui-block-option-label">
                <DirectedText text={row.text} />
              </span>
              <Show when={row.meta}>
                {(meta) => (
                  <span class="ui-block-option-meta">
                    <DirectedText text={meta()} />
                  </span>
                )}
              </Show>
            </span>
          </li>
        )}
      </For>
    </ul>
  );
}
