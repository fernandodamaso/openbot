import { Button } from "@openbot/ui";
import { createEffect, createMemo, For } from "solid-js";
import { type AvatarStyle, avatarStyleForSeed } from "../../bloub-avatar";
import { documentReducedMotion } from "../../document-rendering";
import { useText } from "../../text";
import { AgentAvatar } from "./AgentAvatar";
import { AvatarStyleTabs } from "./AvatarStyleTabs";
import { type AgentLook, FIRST_AGENT_STYLE_SEEDS, firstAgentFaceIndex, lookForSeed } from "./agent-name-avatar";

const POP_MS = 420;
const COLUMNS = 8;

interface AgentLookProps {
  look: AgentLook;
  awake: boolean;
}

export function AgentLookFigure(props: AgentLookProps & { paused: boolean; followPointer: boolean }) {
  let figure: HTMLSpanElement | undefined;

  const shownLook = createMemo(() => [props.look.avatarSeed, props.look.avatarHue, props.look.avatarColor].join("|"));
  const moves = createMemo(() => props.awake && !documentReducedMotion());
  const mood = () => (props.awake ? "idle" : "asleep");
  const followsPointer = () => props.awake && props.followPointer;

  createEffect(
    () => ({ look: shownLook(), moves: moves() }),
    ({ moves }) => {
      if (!moves) return;
      figure?.animate(
        [
          { transform: "scale(0.9, 0.74)" },
          { transform: "scale(0.97, 1.09)", offset: 0.38 },
          { transform: "scale(1.02, 0.98)", offset: 0.68 },
          { transform: "none" },
        ],
        { duration: POP_MS, easing: "ease-out" },
      );
    },
  );

  return (
    <div class="agent-look-stage" data-awake={props.awake ? "" : undefined}>
      <span ref={figure} class="agent-look-figure">
        <AgentAvatar
          seed={props.look.avatarSeed}
          hue={props.look.avatarHue}
          color={props.look.avatarColor ?? null}
          mood={mood()}
          motion="always"
          transition="cut"
          followPointer={followsPointer()}
          paused={props.paused}
        />
      </span>
    </div>
  );
}

export function AgentLookPicker(
  props: AgentLookProps & {
    disabled?: boolean | undefined;
    onPick: (seed: string) => void;
    onStyleChange: (style: AvatarStyle) => void;
  },
) {
  const { t } = useText();
  const style = createMemo(() => avatarStyleForSeed(props.look.avatarSeed));
  const seeds = () => FIRST_AGENT_STYLE_SEEDS[style()];
  const selectedIndex = createMemo(() => (props.awake ? firstAgentFaceIndex(props.look) : -1));

  return (
    <div class="first-agent-group">
      <div class="first-agent-row">
        <span class="first-agent-row-label">{t("agentSettings.avatar.style")}</span>
        <AvatarStyleTabs value={style()} disabled={props.disabled} onChange={props.onStyleChange} />
      </div>
      <fieldset class="agent-look-grid" aria-label={t("agent.setup.face")} disabled={props.disabled}>
        <span
          class="agent-look-ring"
          data-shown={selectedIndex() >= 0 ? "" : undefined}
          style={{
            "--agent-look-column": String(Math.max(0, selectedIndex()) % COLUMNS),
            "--agent-look-row": String(Math.floor(Math.max(0, selectedIndex()) / COLUMNS)),
          }}
          aria-hidden="true"
        />
        <For each={seeds()}>
          {(seed, index) => {
            const selected = () => index() === selectedIndex();
            return (
              <Button
                variant="ghost"
                type="button"
                class="agent-look-choice"
                aria-label={t("agent.setup.faceOption", { number: index() + 1 })}
                aria-pressed={selected() ? "true" : "false"}
                data-cuelume-tap="select"
                onClick={() => props.onPick(seed)}
              >
                <AgentAvatar seed={seed} hue={lookForSeed(seed).avatarHue} transition="cut" />
              </Button>
            );
          }}
        </For>
      </fieldset>
    </div>
  );
}
