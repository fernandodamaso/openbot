import { For } from "solid-js";
import { AudienceAvatar } from "../AudienceAvatar";
import { VisualFile, type VisualOf, VisualSchedule } from "./VisualParts";
import "./RoutineVisual.css";

export function RoutineVisual(props: { visual: VisualOf<"routine"> }) {
  return (
    <div class="audience-visual-routine">
      <div class="audience-visual-routine-plan audience-visual-step" style={{ "--audience-visual-step": 0 }}>
        <span class="audience-visual-routine-prompt">{props.visual.prompt}</span>
        <ol class="audience-visual-routine-week">
          <For each={props.visual.days}>
            {(day) => (
              <li class="audience-visual-routine-day" data-active={day.active ? "" : undefined}>
                {day.label}
              </li>
            )}
          </For>
        </ol>
        <VisualSchedule label={props.visual.schedule} />
      </div>
      <div
        class="audience-visual-routine-result audience-visual-paper audience-visual-step"
        style={{ "--audience-visual-step": 5 }}
      >
        <span class="audience-visual-routine-file">
          <VisualFile name={props.visual.result.file} paper={true} />
          <AudienceAvatar agent={props.visual.agent} size="medium" />
        </span>
        <span class="audience-visual-routine-title">{props.visual.result.title}</span>
        <span class="audience-visual-routine-text">{props.visual.result.text}</span>
      </div>
    </div>
  );
}
