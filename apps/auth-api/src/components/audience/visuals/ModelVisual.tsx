import { ProviderLogo } from "@openbot/brand";
import { For } from "solid-js";
import { LandingIcon, type LandingIconName } from "../../landing/LandingIcon";
import { AudienceAvatar } from "../AudienceAvatar";
import type { VisualOf } from "./VisualParts";
import "./ModelVisual.css";

const KEEP_ICONS: readonly LandingIconName[] = ["user-check", "folder", "contact"];

export function ModelVisual(props: { visual: VisualOf<"model"> }) {
  return (
    <div class="audience-visual-model">
      <AudienceAvatar agent={props.visual.agent} size="hero" />
      <span class="audience-visual-model-name">
        {props.visual.agent.name}
        <span>{props.visual.role}</span>
      </span>
      <div class="audience-visual-model-switch">
        <span class="audience-visual-model-thumb" />
        <span class="audience-visual-model-plan">
          <ProviderLogo provider={props.visual.from.provider} class="audience-visual-model-logo" />
          {props.visual.from.name}
        </span>
        <span class="audience-visual-model-plan" data-active="">
          <ProviderLogo provider={props.visual.to.provider} class="audience-visual-model-logo" />
          {props.visual.to.name}
        </span>
      </div>
      <ul class="audience-visual-model-keeps">
        <For each={props.visual.keeps}>
          {(keep, index) => (
            <li class="audience-visual-step" style={{ "--audience-visual-step": index() + 6 }}>
              <LandingIcon name={KEEP_ICONS[index()] ?? "check"} class="audience-visual-icon" />
              {keep}
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}
