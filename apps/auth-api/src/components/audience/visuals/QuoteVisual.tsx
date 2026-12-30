import { For } from "solid-js";
import { LandingIcon } from "../../landing/LandingIcon";
import { AudienceAvatar } from "../AudienceAvatar";
import { VisualFile, type VisualOf } from "./VisualParts";
import "./QuoteVisual.css";

export function QuoteVisual(props: { visual: VisualOf<"quote"> }) {
  return (
    <div class="audience-visual-quote">
      <div class="audience-visual-quote-request audience-visual-step" style={{ "--audience-visual-step": 0 }}>
        <span class="audience-visual-quote-bubble">{props.visual.request}</span>
        <VisualFile name={props.visual.priceList} />
      </div>
      <div class="audience-visual-quote-reply">
        <AudienceAvatar agent={props.visual.agent} size="large" />
        <div class="audience-visual-quote-card">
          <div class="audience-visual-quote-paper audience-visual-paper">
            <span class="audience-visual-quote-file">{props.visual.file}</span>
            <ul class="audience-visual-quote-lines">
              <For each={props.visual.lines}>
                {(line, index) => (
                  <li class="audience-visual-step" style={{ "--audience-visual-step": index() + 4 }}>
                    <span>{line.text}</span>
                    <span class="audience-visual-quote-quantity">{line.quantity}</span>
                  </li>
                )}
              </For>
            </ul>
          </div>
          <div class="audience-visual-quote-approval">
            <span class="audience-visual-quote-wait">
              <LandingIcon name="user-check" class="audience-visual-icon" />
              {props.visual.status}
            </span>
            <span class="audience-visual-quote-approve">{props.visual.action}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
