import { For } from "solid-js";
import { AudienceAvatar } from "../AudienceAvatar";
import { VisualFile, type VisualOf, VisualStatus } from "./VisualParts";
import "./RelayVisual.css";

export function RelayVisual(props: { visual: VisualOf<"relay"> }) {
  return (
    <div class="audience-visual-relay">
      <ol class="audience-visual-relay-steps">
        <For each={props.visual.tasks}>
          {(task, index) => (
            <li
              class="audience-visual-relay-step audience-visual-step"
              style={{ "--audience-visual-step": index() * 3 }}
            >
              <AudienceAvatar agent={task.agent} size="medium" />
              <span class="audience-visual-relay-copy">
                <span class="audience-visual-relay-title">{task.title}</span>
                <span class="audience-visual-relay-detail">{task.detail}</span>
              </span>
            </li>
          )}
        </For>
      </ol>
      <div
        class="audience-visual-relay-paper audience-visual-paper audience-visual-step"
        style={{ "--audience-visual-step": props.visual.tasks.length * 3 }}
      >
        <span class="audience-visual-relay-headline">{props.visual.title}</span>
        <span class="audience-visual-relay-text">{props.visual.text}</span>
        <span class="audience-visual-relay-result">
          <VisualFile name={props.visual.file} paper={true} />
          <VisualStatus tone="ready" label={props.visual.status} />
        </span>
      </div>
    </div>
  );
}
