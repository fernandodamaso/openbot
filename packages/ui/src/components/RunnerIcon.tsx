import { HOME_COMPUTER, type RunnerIconName, type RunnerLook } from "@openbot/contracts/ipc";
import {
  Bot,
  Brain,
  BriefcaseBusiness,
  Building,
  Cloud,
  Cpu,
  Crown,
  Flame,
  FlaskConical,
  Gamepad,
  Globe2,
  HardDrive,
  Laptop,
  Monitor,
  Moon,
  Network,
  Server,
  SquareTerminal,
  Star,
  Store,
} from "@openbot/ui";
import { Show } from "solid-js";

const RUNNER_GLYPHS = {
  laptop: Laptop,
  desktop: Monitor,
  server: Server,
  chip: Cpu,
  drive: HardDrive,
  network: Network,
  cloud: Cloud,
  globe: Globe2,
  terminal: SquareTerminal,
  building: Building,
  briefcase: BriefcaseBusiness,
  store: Store,
  gamepad: Gamepad,
  lab: FlaskConical,
  brain: Brain,
  bot: Bot,
  flame: Flame,
  star: Star,
  crown: Crown,
  moon: Moon,
} as const satisfies Record<RunnerIconName, typeof Laptop>;

function isIconName(icon: string): icon is RunnerIconName {
  return Object.hasOwn(RUNNER_GLYPHS, icon);
}

export function shownRunnerIcon(id: string, icon: RunnerLook["icon"] | undefined): NonNullable<RunnerLook["icon"]> {
  return icon ?? (id === HOME_COMPUTER ? "laptop" : "server");
}

export function RunnerIcon(props: { icon: NonNullable<RunnerLook["icon"]> }) {
  return (
    <span class="runner-icon" aria-hidden="true">
      <Show when={props.icon} keyed>
        {(icon) => {
          if (!isIconName(icon)) return <img src={icon} alt="" draggable={false} />;
          const Glyph = RUNNER_GLYPHS[icon];
          return <Glyph />;
        }}
      </Show>
    </span>
  );
}
