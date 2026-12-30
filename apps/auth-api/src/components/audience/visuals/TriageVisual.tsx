import { For, Show } from "solid-js";
import { AudienceAvatar } from "../AudienceAvatar";
import type { VisualOf } from "./VisualParts";
import "./TriageVisual.css";

export function TriageVisual(props: { visual: VisualOf<"triage"> }) {
  return (
    <div class="audience-visual-triage">
      <div class="audience-visual-triage-heading">
        <AudienceAvatar agent={props.visual.agent} size="medium" />
        {props.visual.heading}
      </div>
      <For each={props.visual.columns}>
        {(column, columnIndex) => (
          <div class="audience-visual-triage-column" data-lane={columnIndex() === 0 ? "today" : "later"}>
            <span class="audience-visual-triage-title">{column.title}</span>
            <ul class="audience-visual-triage-items">
              <For each={column.items}>
                {(item, index) => (
                  <li
                    class="audience-visual-triage-item"
                    style={{ "--audience-visual-step": index() * 2 + columnIndex() }}
                  >
                    {item.text}
                    <Show when={item.note}>
                      <span class="audience-visual-triage-note">{item.note}</span>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </div>
        )}
      </For>
    </div>
  );
}
