import { For, Show } from "solid-js";
import { AudienceAvatar } from "../AudienceAvatar";
import { VisualFile, type VisualOf } from "./VisualParts";
import "./ThreadVisual.css";

export function ThreadVisual(props: { visual: VisualOf<"thread"> }) {
  return (
    <div class="audience-visual-thread">
      <div class="audience-visual-thread-bar">
        <span class="audience-visual-thread-hash">#</span>
        {props.visual.channel}
      </div>
      <ul class="audience-visual-thread-messages">
        <For each={props.visual.messages}>
          {(message, index) => (
            <li class="audience-visual-step" style={{ "--audience-visual-step": index() * 3 }}>
              <AudienceAvatar agent={message.from} size="large" />
              <span class="audience-visual-thread-copy">
                <span class="audience-visual-thread-name">
                  {message.from.name}
                  <span class="audience-visual-thread-time">{message.time}</span>
                </span>
                <span class="audience-visual-thread-text">{message.text}</span>
                <Show when={message.file}>{(file) => <VisualFile name={file()} paper={true} />}</Show>
              </span>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}
