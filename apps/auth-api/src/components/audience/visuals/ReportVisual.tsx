import { For, Show } from "solid-js";
import { AudienceAvatar } from "../AudienceAvatar";
import { VisualFile, type VisualOf, VisualSchedule, VisualStatus } from "./VisualParts";
import "./ReportVisual.css";

export function ReportVisual(props: { visual: VisualOf<"report"> }) {
  return (
    <div class="audience-visual-report">
      <div class="audience-visual-report-side">
        <div class="audience-visual-report-source audience-visual-step" style={{ "--audience-visual-step": 0 }}>
          <VisualFile name={props.visual.source} />
          <ul class="audience-visual-report-rows">
            <For each={props.visual.rows}>
              {(row) => (
                <li>
                  <span>{row.label}</span>
                  <span
                    class="audience-visual-report-bar"
                    style={{ "--audience-visual-share": `${row.share * 100}%` }}
                  />
                </li>
              )}
            </For>
          </ul>
        </div>
        <div class="audience-visual-report-agent audience-visual-step" style={{ "--audience-visual-step": 1 }}>
          <AudienceAvatar agent={props.visual.agent} size="large" />
          <VisualSchedule label={props.visual.schedule} />
        </div>
      </div>
      <div class="audience-visual-report-sheet audience-visual-paper">
        <span class="audience-visual-report-author">
          <AudienceAvatar agent={props.visual.agent} size="large" />
        </span>
        <span class="audience-visual-report-file">{props.visual.file}</span>
        <span class="audience-visual-report-title">{props.visual.title}</span>
        <For each={props.visual.sections}>
          {(section, index) => (
            <div
              class="audience-visual-report-section audience-visual-step"
              style={{ "--audience-visual-step": index() + 4 }}
            >
              <Show when={index() === 0}>
                <svg
                  class="audience-visual-report-chart"
                  viewBox="0 0 240 44"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path d="M0 43.5H240" data-line="base" />
                  <path d="M0 31C24 31 30 24 52 25S86 33 108 27S140 12 164 15S206 8 238 4" data-line="up" />
                  <path d="M0 36C40 37 66 33 104 35S180 32 238 34" data-line="flat" />
                </svg>
              </Show>
              <Show when={index() === 0}>
                <span class="audience-visual-report-legend">
                  <span data-line="up">{props.visual.legend[0]}</span>
                  <span data-line="flat">{props.visual.legend[1]}</span>
                </span>
              </Show>
              <span class="audience-visual-report-heading">{section.title}</span>
              <span class="audience-visual-report-text">{section.text}</span>
            </div>
          )}
        </For>
      </div>
      <div class="audience-visual-report-status audience-visual-pop" style={{ "--audience-visual-step": 8 }}>
        <VisualStatus tone="waiting" label={props.visual.status} />
      </div>
    </div>
  );
}
