import { For } from "solid-js";
import { AudienceAvatar } from "../AudienceAvatar";
import { VisualFile, type VisualOf, VisualStatus } from "./VisualParts";
import "./ImportVisual.css";

export function ImportVisual(props: { visual: VisualOf<"import"> }) {
  return (
    <div class="audience-visual-import">
      <span class="audience-visual-import-heading">{props.visual.heading}</span>
      <ul class="audience-visual-import-agents">
        <For each={props.visual.agents}>
          {(entry, index) => (
            <li
              class="audience-visual-import-agent"
              style={{ "--audience-visual-lean": index() - (props.visual.agents.length - 1) / 2 }}
            >
              <span class="audience-visual-import-card" style={{ "--audience-visual-step": index() }}>
                <AudienceAvatar agent={entry.agent} size="large" />
                <span class="audience-visual-import-name">{entry.agent.name}</span>
                <span class="audience-visual-import-role">{entry.role}</span>
              </span>
            </li>
          )}
        </For>
      </ul>
      <div class="audience-visual-import-pocket">
        <span class="audience-visual-import-zipper" />
        <VisualFile name={props.visual.file} />
        <VisualStatus tone="ready" label={props.visual.status} />
      </div>
    </div>
  );
}
