import { SCREEN_ASSISTANT_TEXT, type ScreenAssistantCommand } from "@openbot/contracts/ipc";
import { refersToPointer } from "./screen-assistant-annotation";
import { unfinishedSentence, withoutTrailingFiller } from "./screen-assistant-plan";

interface HeardSpeech {
  text: string;
  utteranceId: number | undefined;
}

interface HeldSpeech extends HeardSpeech {
  parts: number;
}

const NEXT_WORDS_MS = 1_200;
const SPEAKING_MS = 20_000;
const MAX_PARTS = 4;

export class SpokenSentence {
  readonly #send: (speech: HeardSpeech) => void;
  #held: HeldSpeech | null = null;
  #speaking: number | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(send: (speech: HeardSpeech) => void) {
    this.#send = send;
  }

  signal({ phase, utteranceId }: Extract<ScreenAssistantCommand, { kind: "speech" }>): void {
    if (phase === "end") return;
    if (phase === "start") this.#speaking = utteranceId;
    else this.#finished(utteranceId);
    this.#wait();
  }

  skip(utteranceId: number | undefined): void {
    this.#finished(utteranceId);
    this.#wait();
  }

  hear(speech: HeardSpeech, canWait: boolean): HeardSpeech | null {
    this.#finished(speech.utteranceId);
    const joined = this.#join(speech);
    this.drop();
    if (!canWait || joined.parts >= MAX_PARTS || !unfinishedSentence(joined.text)) return joined;
    this.#held = joined;
    this.#wait();
    return null;
  }

  drop(): boolean {
    const held = this.#held !== null;
    this.#held = null;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    return held;
  }

  #finished(utteranceId: number | undefined): void {
    if (this.#speaking === utteranceId) this.#speaking = null;
  }

  #join({ text, utteranceId }: HeardSpeech): HeldSpeech {
    const held = this.#held;
    if (!held) return { text, utteranceId, parts: 1 };
    return {
      text: `${withoutTrailingFiller(held.text)} ${text}`.trim().slice(-SCREEN_ASSISTANT_TEXT),
      utteranceId: refersToPointer(held.text) ? held.utteranceId : utteranceId,
      parts: held.parts + 1,
    };
  }

  #wait(): void {
    clearTimeout(this.#timer);
    if (!this.#held) return;
    this.#timer = setTimeout(
      () => {
        const held = this.#held;
        this.drop();
        if (held) this.#send(held);
      },
      this.#speaking === null ? NEXT_WORDS_MS : SPEAKING_MS,
    );
  }
}
