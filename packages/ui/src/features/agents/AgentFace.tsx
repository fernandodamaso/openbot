import { For, Show } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";
import { AgentAvatar } from "./AgentAvatar";

type FaceAgent = Pick<AgentProfile, "avatarSeed" | "avatarHue" | "avatarColor" | "avatarUrl">;

const FACES = 4;

export function AgentFace(props: { agent: FaceAgent; size: "sm" | "md" }) {
  return (
    <span class="integrations-agent-face" data-size={props.size}>
      <AgentAvatar agent={props.agent} motion="idle" />
    </span>
  );
}

export function AgentFaces(props: { agents: readonly FaceAgent[]; label?: string | undefined }) {
  const { format } = useText();
  return (
    <Show when={props.agents.length > 0}>
      <span
        class="integrations-face-stack"
        role="img"
        aria-label={props.label}
        aria-hidden={props.label ? undefined : "true"}
      >
        <For each={props.agents.slice(0, FACES)}>{(agent) => <AgentFace agent={agent} size="sm" />}</For>
        <Show when={props.agents.length > FACES}>
          <span class="integrations-face-more" aria-hidden="true">
            {`+${format.number(props.agents.length - FACES)}`}
          </span>
        </Show>
      </span>
    </Show>
  );
}
