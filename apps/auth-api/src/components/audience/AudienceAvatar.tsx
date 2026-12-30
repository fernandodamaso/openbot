import { createSignal, lazy, onSettled, Show } from "solid-js";
import type { LandingTeammate } from "../../lib/landing-content";
import { FACE_VIEWPORT_MARGIN, watchNearViewport } from "../content/watchNearViewport";
import "./AudienceAvatar.css";

const StillAvatar = lazy(async () => {
  const [{ AgentAvatar }, { bloubAvatarProfile }] = await Promise.all([
    import("@openbot/ui/features/agents/AgentAvatar"),
    import("@openbot/ui/bloub-avatar"),
  ]);
  return {
    default: (props: { agent: LandingTeammate }) => (
      <AgentAvatar
        seed={props.agent.avatarSeed}
        hue={props.agent.avatarHue}
        expression={bloubAvatarProfile(props.agent.avatarSeed, props.agent.avatarHue).expression}
        paused
        class="audience-face-art"
      />
    ),
  };
});

export function AudienceAvatar(props: { agent: LandingTeammate; size?: "small" | "medium" | "large" | "hero" }) {
  let face: HTMLSpanElement | undefined;
  const [near, setNear] = createSignal(false);
  onSettled(() => (face ? watchNearViewport(face, () => setNear(true), FACE_VIEWPORT_MARGIN) : undefined));
  return (
    <span ref={face} class="audience-face" data-size={props.size} aria-hidden="true">
      <Show when={near()}>
        <StillAvatar agent={props.agent} />
      </Show>
    </span>
  );
}
