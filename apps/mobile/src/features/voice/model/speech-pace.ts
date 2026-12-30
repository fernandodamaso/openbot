import type { SpeechFeed } from "../../chat/model/live-conversation";

const CHARACTERS_PER_SECOND = 15;
const SHORTEST_PART = 40;
const LONGEST_PART = 180;
const OPENING_MINIMUM = 12;
const OPENING_MAXIMUM = 60;
const PHONE_MARGIN_SECONDS = 0.25;
const WATCH_MARGIN_SECONDS = 0.9;
const FAST_SHARE = 0.6;
const EASING = 0.3;
const FASTEST = 0.25;
const SLOWEST = 8;

export type SpeechEngine = "supertonic" | "elevenlabs" | "voice-server";

const MAKING = {
  supertonic: { start: 0.32, character: 0.0091, slowness: 3 },
  elevenlabs: { start: 0.5, character: 0, slowness: 1 },
  "voice-server": { start: 0.4, character: 0.005, slowness: 1 },
} as const satisfies Record<SpeechEngine, { start: number; character: number; slowness: number }>;

const learned = new Map<SpeechEngine, number>();

const clock = () => performance.now() / 1_000;

export type SpeechStep = { part: string } | { waitSeconds: number | null } | "end";

export function createSpeechPace(engine: SpeechEngine, onWatch = false, now: () => number = clock) {
  const making = MAKING[engine];
  const margin = onWatch ? WATCH_MARGIN_SECONDS : PHONE_MARGIN_SECONDS;
  let slowness = learned.get(engine) ?? making.slowness;
  let playsUntil = 0;
  let asked: { at: number; seconds: number } | null = null;
  const reference = (length: number) => making.start + making.character * length;
  const makingSeconds = (length: number) => slowness * reference(length);
  const left = () => Math.max(0, playsUntil - now());
  const hurryAt = () => makingSeconds(SHORTEST_PART) + margin;

  return {
    left,
    openingLength(): number {
      const needed = Math.ceil(CHARACTERS_PER_SECOND * hurryAt());
      return Math.min(OPENING_MAXIMUM, Math.max(OPENING_MINIMUM, needed));
    },
    partLength(): number {
      if (making.character === 0) return left() > hurryAt() ? LONGEST_PART : SHORTEST_PART;
      const fits = ((left() - margin) / slowness - making.start) / making.character;
      return Math.min(LONGEST_PART, Math.max(SHORTEST_PART, Math.floor(fits)));
    },
    hurryIn: () => left() - hurryAt() - margin,
    isTight: (length: number) => left() < makingSeconds(length) + margin,
    ask(length: number, fast: boolean): void {
      asked = { at: now(), seconds: reference(length) * (fast ? FAST_SHARE : 1) };
    },
    made(): void {
      if (!asked) return;
      const measured = Math.min(SLOWEST, Math.max(FASTEST, (now() - asked.at) / asked.seconds));
      slowness = measured > slowness ? measured : slowness + (measured - slowness) * EASING;
      learned.set(engine, slowness);
      asked = null;
    },
    queue(seconds: number): void {
      playsUntil = Math.max(now(), playsUntil) + seconds;
    },
    plays(seconds: number): void {
      playsUntil = now() + seconds;
    },
  };
}

export type SpeechPace = ReturnType<typeof createSpeechPace>;

export function nextSpeechStep(feed: SpeechFeed, pace: SpeechPace, complete: boolean): SpeechStep {
  const hurryIn = pace.hurryIn();
  const length = feed.opened ? pace.partLength() : pace.openingLength();
  const part = feed.next(length, hurryIn <= 0);
  if (part) return { part };
  if (complete) return "end";
  return { waitSeconds: hurryIn > 0 ? hurryIn : null };
}
