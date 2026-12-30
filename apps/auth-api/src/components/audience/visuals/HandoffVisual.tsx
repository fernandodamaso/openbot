import { LandingIcon } from "../../landing/LandingIcon";
import { AudienceAvatar } from "../AudienceAvatar";
import type { VisualOf } from "./VisualParts";
import "./HandoffVisual.css";

export function HandoffVisual(props: { visual: VisualOf<"handoff"> }) {
  return (
    <div class="audience-visual-handoff">
      <div class="audience-visual-handoff-report audience-visual-step" style={{ "--audience-visual-step": 0 }}>
        <span class="audience-visual-handoff-name">
          <AudienceAvatar agent={props.visual.from.agent} size="medium" />
          {props.visual.from.title}
        </span>
        <span class="audience-visual-handoff-text">{props.visual.from.detail}</span>
      </div>
      <span
        class="audience-visual-handoff-elbow audience-visual-step"
        data-turn="out"
        style={{ "--audience-visual-step": 2 }}
      />
      <div class="audience-visual-handoff-task audience-visual-step" style={{ "--audience-visual-step": 4 }}>
        <span class="audience-visual-handoff-name">
          <AudienceAvatar agent={props.visual.to.agent} size="medium" />
          {props.visual.to.title}
        </span>
        <span class="audience-visual-handoff-text">{props.visual.to.detail}</span>
        <span class="audience-visual-handoff-diff">
          <span data-change="removed">{props.visual.to.removed}</span>
          <span data-change="added">{props.visual.to.added}</span>
        </span>
      </div>
      <span
        class="audience-visual-handoff-elbow audience-visual-step"
        data-turn="back"
        style={{ "--audience-visual-step": 6 }}
      />
      <div class="audience-visual-handoff-reply audience-visual-step" style={{ "--audience-visual-step": 8 }}>
        <span class="audience-visual-handoff-status">
          <LandingIcon name="contact" class="audience-visual-icon" />
          {props.visual.status}
        </span>
        {props.visual.reply}
      </div>
    </div>
  );
}
