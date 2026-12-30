import {
  AlarmClock,
  AudioLines,
  Blocks,
  BookOpen,
  BriefcaseBusiness,
  Calculator,
  CalendarDays,
  Car,
  ChartNoAxesColumnIncreasing,
  Cloud,
  CreditCard,
  Flame,
  Gamepad,
  Heart,
  Image,
  LayoutDashboard,
  Leaf,
  ListChecks,
  MapIcon,
  MessageSquareText,
  Moon,
  Palette,
  PawPrint,
  Puzzle,
  Rocket,
  ShieldCheck,
  Star,
  Store,
  Sun,
  Trophy,
  UsersRound,
} from "@openbot/ui";
import { Dynamic } from "@solidjs/web";
import { Show } from "solid-js";

const COLORS = ["sky", "coral", "rose", "teal", "violet", "mint"] as const;

const NAME_ICONS = [
  [ListChecks, "survey|poll|quiz|form|checklist|todo|to-do|task|habit|onboarding|matrix"],
  [MessageSquareText, "feedback|chat|message|review|guestbook|kiosk"],
  [Calculator, "calculator|calc|estimator|converter|roi|math"],
  [CreditCard, "budget|expense|invoice|pricing|price|money|payment|tip|wallet"],
  [ChartNoAxesColumnIncreasing, "chart|stats|analytics|report|tracker|score|scoreboard|metrics"],
  [LayoutDashboard, "dashboard|board|kanban|planner|retro"],
  [CalendarDays, "calendar|schedule|booking|event|birthday|week|trip"],
  [ShieldCheck, "phishing|security|password|audit"],
  [Rocket, "rocket|space|planet|spaceship|galaxy|asteroid|alien|launch"],
  [AlarmClock, "timer|clock|alarm|countdown|stopwatch|pomodoro|focus"],
  [Car, "car|race|racer|racing|drift|rally|touge|driving|truck"],
  [PawPrint, "fox|cat|dog|penguin|puffin|bird|frog|bear|bunny|rabbit|pet|animal|dragon|fish|monkey"],
  [Leaf, "farm|garden|plant|leaf|forest|tree|lily|flower"],
  [AudioLines, "music|sound|audio|piano|drum|beat|synth|song"],
  [Palette, "color|colour|paint|draw|drawing|art|design|contrast|fluid|pixel"],
  [Image, "photo|picture|gallery|image"],
  [BookOpen, "book|story|recipe|note|journal|diary|dictionary|vocabulary"],
  [MapIcon, "map|travel|canyon|island|route"],
  [Moon, "moon|night|celestial|sleep|dream"],
  [Sun, "sun|weather|summer|sunlit"],
  [Cloud, "cloud|sky|rain"],
  [Flame, "fire|flame|fitness|workout|calories"],
  [Heart, "love|heart|health|wedding|valentine"],
  [Store, "shop|store|cafe|restaurant|menu"],
  [Puzzle, "puzzle|merge|match|memory|sudoku|maze|word"],
  [Blocks, "block|brick|stack|tower|prism|cube"],
  [Trophy, "trophy|champion|tournament|league|football|soccer|tennis|golf"],
  [Gamepad, "game|jump|jumper|run|runner|tilt|arcade|quest|battle|shooter|snake|pong|flappy|hop|leap|dash"],
  [Star, "star|magic"],
  [UsersRound, "team|people|friend|family"],
  [BriefcaseBusiness, "work|office|business|crm|sales|client|customer"],
] as const;

const NAME_MATCHES = NAME_ICONS.map(([icon, words]) => ({ icon, words: new RegExp(`\\b(?:${words})s?\\b`, "iu") }));

function iconFor(name: string) {
  return NAME_MATCHES.find(({ words }) => words.test(name))?.icon;
}

function colorFor(id: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index += 1) hash = Math.imul(hash ^ id.charCodeAt(index), 0x01000193);
  hash ^= hash >>> 15;
  return COLORS[(hash >>> 0) % COLORS.length];
}

export function firstLetter(name: string) {
  return (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "").toLocaleUpperCase();
}

export function StudioAppIcon(props: { id: string; name: string }) {
  return (
    <span class="studio-app-icon" data-color={colorFor(props.id)} aria-hidden="true">
      <Show when={iconFor(props.name)} fallback={firstLetter(props.name)}>
        {(icon) => <Dynamic component={icon()} />}
      </Show>
    </span>
  );
}
