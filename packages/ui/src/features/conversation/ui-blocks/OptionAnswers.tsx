import { For, Show } from "solid-js";
import { DirectedText } from "./DirectedText";
import { createOptionHints } from "./option-hints";
import { optionLetter } from "./ui-block-support";

export interface OptionAnswer {
  text: string;
  meta?: string | undefined;
}

export function OptionAnswers(props: { rows: readonly OptionAnswer[] }) {
  const hintsRef = createOptionHints(() => props.rows);
  return (
    <ul ref={hintsRef} class="ui-block-answers">
      <For each={props.rows}>
        {(row, index) => (
          <li class="ui-block-answer">
            <span class="ui-block-mark" aria-hidden="true">
              {optionLetter(index())}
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
