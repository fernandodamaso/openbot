import { For } from "solid-js";
import { AudienceAvatar } from "../AudienceAvatar";
import { type VisualOf, VisualSchedule, VisualStatus } from "./VisualParts";
import "./ChangelogVisual.css";

export function ChangelogVisual(props: { visual: VisualOf<"changelog"> }) {
  return (
    <div class="audience-visual-changelog">
      <div class="audience-visual-changelog-agent">
        <AudienceAvatar agent={props.visual.agent} size="medium" />
        <VisualSchedule label={props.visual.schedule} />
        <VisualStatus tone="ready" label={props.visual.status} />
      </div>
      <div class="audience-visual-changelog-paper">
        <span class="audience-visual-changelog-title">{props.visual.title}</span>
        <ul class="audience-visual-changelog-entries">
          <For each={props.visual.entries}>
            {(entry, index) => (
              <li
                class="audience-visual-changelog-entry audience-visual-step"
                style={{ "--audience-visual-step": index() * 2 + 4 }}
              >
                <span class="audience-visual-changelog-tag">{entry.tag}</span>
                <span class="audience-visual-changelog-copy">
                  <span class="audience-visual-changelog-text">{entry.text}</span>
                  <span class="audience-visual-changelog-detail">{entry.detail}</span>
                </span>
              </li>
            )}
          </For>
        </ul>
      </div>
    </div>
  );
}
