import { For, Show } from "solid-js";
import { LandingIcon } from "../../landing/LandingIcon";
import { AudienceAvatar } from "../AudienceAvatar";
import { type VisualOf, VisualStatus } from "./VisualParts";
import "./DraftsVisual.css";

export function DraftsVisual(props: { visual: VisualOf<"drafts"> }) {
  return (
    <div class="audience-visual-drafts">
      <div class="audience-visual-drafts-heading">
        <AudienceAvatar agent={props.visual.agent} size="medium" />
        {props.visual.heading}
      </div>
      <ol class="audience-visual-drafts-stack">
        <For each={props.visual.items}>
          {(item, index) => (
            <li
              class="audience-visual-drafts-card"
              style={{ "--audience-visual-depth": index(), "--audience-visual-step": (2 - index()) * 2 }}
            >
              <span class="audience-visual-drafts-subject">
                {item.subject}
                <span class="audience-visual-drafts-waiting">
                  <LandingIcon name="clock" class="audience-visual-icon" />
                  {item.waiting}
                </span>
              </span>
              <Show when={index() === 0}>
                <span class="audience-visual-drafts-text">{item.draft}</span>
                <span class="audience-visual-drafts-status">
                  <VisualStatus tone="draft" label={props.visual.status} />
                </span>
              </Show>
            </li>
          )}
        </For>
      </ol>
    </div>
  );
}
