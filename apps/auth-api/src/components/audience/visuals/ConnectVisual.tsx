import { ProviderLogo } from "@openbot/brand";
import { For, Show } from "solid-js";
import { LandingIcon } from "../../landing/LandingIcon";
import { AudienceAvatar } from "../AudienceAvatar";
import type { VisualOf } from "./VisualParts";
import "./ConnectVisual.css";

export function ConnectVisual(props: { visual: VisualOf<"connect"> }) {
  return (
    <div class="audience-visual-connect">
      <svg class="audience-visual-connect-paint" aria-hidden="true">
        <linearGradient id="audience-visual-gemini" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#439ddf" />
          <stop offset="0.52" stop-color="#4f87ed" />
          <stop offset="0.78" stop-color="#9476c5" />
          <stop offset="1" stop-color="#d6645d" />
        </linearGradient>
      </svg>
      <span class="audience-visual-connect-heading">{props.visual.heading}</span>
      <ul class="audience-visual-connect-rows">
        <For each={props.visual.plans}>
          {(plan, index) => (
            <li class="audience-visual-step" style={{ "--audience-visual-step": index() + 2 }}>
              <ProviderLogo provider={plan.provider} class="audience-visual-connect-logo" />
              <span class="audience-visual-connect-name">{plan.name}</span>
              <span class="audience-visual-connect-status" data-connected={plan.connected ? "" : undefined}>
                <Show when={plan.connected}>
                  <LandingIcon name="check" class="audience-visual-icon" />
                </Show>
                {plan.status}
              </span>
            </li>
          )}
        </For>
      </ul>
      <span class="audience-visual-connect-heading">{props.visual.team}</span>
      <ul class="audience-visual-connect-rows">
        <For each={props.visual.agents}>
          {(entry, index) => (
            <li class="audience-visual-step" style={{ "--audience-visual-step": index() + 6 }}>
              <AudienceAvatar agent={entry.agent} size="small" />
              <span class="audience-visual-connect-name">{entry.agent.name}</span>
              <span class="audience-visual-connect-plan">{entry.plan}</span>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}
