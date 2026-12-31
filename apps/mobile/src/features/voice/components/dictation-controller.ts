import type { DictationEnd, DictationPhase } from "@/features/chat/model/voice-dictation";
import type { ComposerSendAnswer, DictationStage, DictationStart } from "../model/dictation";

const SENT_SHOWN_MS = 1_500;
const PROBLEM_SHOWN_MS = 4_000;
const DELIVERY_LIMIT_MS = 30_000;
const COMPOSER_SEND_WAIT_MS = 1_500;
const EMPTY_RESTART_LIMIT = 2;

interface DictationDelivery {
  watch: (listener: () => void) => () => void;
  ids: () => readonly string[];
  state: (id: string) => "pending" | "sent" | "failed";
}

interface DictationControllerInput {
  source: "composer" | "shortcut";
  restarts: boolean;
  recorder: () => {
    start: (base: string) => boolean;
    finish: (quiet?: boolean) => Promise<DictationEnd>;
    cancel: (quiet?: boolean) => void;
  };
  delivery: DictationDelivery;
  holdAudio: (active: boolean) => void;
  keepMicrophone: (active: boolean) => void;
  readDraft: () => string;
  writeDraft: (text: string) => void;
  keepWords: (text: string) => void;
  addMessage: (text: string) => string;
  sendFromComposer: () => ComposerSendAnswer;
  onStart: (result: DictationStart) => void;
  onStage: (stage: DictationStage) => void;
  onMuted: (muted: boolean) => void;
  close: () => void;
}

export type DictationController = ReturnType<typeof createDictationController>;

export function createDictationController(input: DictationControllerInput) {
  const composer = input.source === "composer";
  let stage: DictationStage = "recording";
  let phase: DictationPhase = "idle";
  let muted = false;
  let started = false;
  let heardMicrophone = false;
  let endExpected = false;
  let sendAfterStart = false;
  let captureError: string | null = null;
  let emptyRestarts = 0;
  let original = "";
  let segmentStart = "";
  let text = "";
  let closed = false;
  let closeWanted = false;
  let resumes = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unwatch: (() => void) | null = null;

  const setStage = (next: DictationStage) => {
    stage = next;
    input.onStage(next);
  };

  function stopWaiting(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    unwatch?.();
    unwatch = null;
  }

  function close(): void {
    if (closed) return;
    closed = true;
    stopWaiting();
    input.close();
  }

  function closeAfter(next: DictationStage, wait: number): void {
    if (closed) return;
    if (closeWanted) {
      close();
      return;
    }
    stopWaiting();
    setStage(next);
    const closeWhenIdle = () => {
      if (phase === "idle") close();
      else timer = setTimeout(closeWhenIdle, wait);
    };
    timer = setTimeout(closeWhenIdle, wait);
  }

  function listen(): void {
    endExpected = false;
    captureError = null;
    segmentStart = text;
    if (input.recorder().start(text)) return;
    if (!heardMicrophone) input.onStart("unavailable");
    leaveWords();
  }

  function leaveWords(): void {
    if (closed) return;
    if (composer) {
      close();
      return;
    }
    if (!text.trim()) {
      closeAfter("empty", PROBLEM_SHOWN_MS);
      return;
    }
    input.keepWords(text.trim());
    closeAfter("kept", PROBLEM_SHOWN_MS);
  }

  function finishRecording(): Promise<DictationEnd> {
    setStage("finishing");
    endExpected = true;
    input.keepMicrophone(false);
    return input.recorder().finish();
  }

  function follow(id: string): void {
    if (closeWanted) {
      close();
      return;
    }
    stopWaiting();
    setStage("sending");
    const check = () => {
      const state = input.delivery.state(id);
      if (state === "sent") closeAfter("sent", SENT_SHOWN_MS);
      else if (state === "failed") closeAfter("failed", PROBLEM_SHOWN_MS);
    };
    unwatch = input.delivery.watch(check);
    timer = setTimeout(() => closeAfter("waiting", PROBLEM_SHOWN_MS), DELIVERY_LIMIT_MS);
    check();
  }

  function followComposer(): void {
    if (closeWanted) {
      close();
      return;
    }
    const before = new Set(input.delivery.ids());
    setStage("sending");
    const check = () => {
      const id = input.delivery.ids().find((item) => !before.has(item));
      if (id !== undefined) follow(id);
    };
    unwatch = input.delivery.watch(check);
    timer = setTimeout(() => {
      if (input.readDraft().trim()) close();
      else if (text.trim()) closeAfter("sent", SENT_SHOWN_MS);
      else closeAfter("empty", PROBLEM_SHOWN_MS);
    }, COMPOSER_SEND_WAIT_MS);
  }

  async function deliver(): Promise<void> {
    const end = await finishRecording();
    if (closed) return;
    if (end === "incomplete") {
      leaveWords();
      return;
    }
    const words = text.trim();
    if (!words) {
      closeAfter("empty", PROBLEM_SHOWN_MS);
      return;
    }
    const id = input.addMessage(words);
    if (composer) input.writeDraft("");
    follow(id);
  }

  function send(): void {
    if (stage !== "recording" || closed) return;
    if (!started || (!muted && phase !== "listening")) {
      sendAfterStart = true;
      return;
    }
    sendAfterStart = false;
    const answer = composer ? input.sendFromComposer() : "absent";
    if (answer === "blocked") void finishRecording().then(() => closeAfter("kept", PROBLEM_SHOWN_MS));
    else if (answer === "absent") void deliver();
  }

  function recorderStopped(): void {
    if (endExpected || muted || closed || stage !== "recording") return;
    if (!heardMicrophone) {
      input.onStart("unavailable");
      close();
      return;
    }
    const heardWords = text !== segmentStart;
    emptyRestarts = heardWords ? 0 : emptyRestarts + 1;
    const recoverable = captureError === null ? heardWords : captureError === "interrupted";
    if (input.restarts && recoverable && emptyRestarts <= EMPTY_RESTART_LIMIT) listen();
    else leaveWords();
  }

  return {
    start(): void {
      if (started || closed) return;
      started = true;
      original = composer ? input.readDraft() : "";
      text = original;
      input.holdAudio(true);
      listen();
    },
    hear(draft: string): void {
      text = draft;
      if (composer || closed || stage === "kept" || stage === "empty") input.writeDraft(draft);
    },
    retryDraft(): string {
      const open = !closed && (stage === "recording" || stage === "finishing");
      return open && !composer ? text : input.readDraft();
    },
    captureEnded(error: string | null): void {
      captureError = error;
    },
    recorderPhase(next: DictationPhase): void {
      const previous = phase;
      phase = next;
      if (next === "listening") {
        heardMicrophone = true;
        input.keepMicrophone(true);
        input.onStart("listening");
        if (sendAfterStart) send();
      } else if (next === "idle" && previous !== "idle") recorderStopped();
    },
    toggleMute(): void {
      if (stage !== "recording" || closed || !heardMicrophone) return;
      muted = !muted;
      input.onMuted(muted);
      if (muted) {
        endExpected = true;
        void input.recorder().finish(true);
        return;
      }
      resumes += 1;
      const resume = resumes;
      void input
        .recorder()
        .finish(true)
        .then(() => {
          if (resume === resumes && !muted && !closed && stage === "recording") listen();
        });
    },
    send,
    async finishDraft(): Promise<string | null> {
      if (stage !== "recording") return null;
      const end = await finishRecording();
      if (closed) return null;
      if (end === "incomplete") {
        close();
        return null;
      }
      followComposer();
      return text;
    },
    async keep(): Promise<DictationEnd> {
      if (stage !== "recording") {
        if (stage === "finishing") closeWanted = true;
        else close();
        return "complete";
      }
      const end = await finishRecording();
      if (closed) return end;
      if (!composer && text.trim()) input.keepWords(text.trim());
      close();
      return end;
    },
    cancel(): void {
      if ((stage !== "recording" && stage !== "finishing") || closed) return;
      endExpected = true;
      input.keepMicrophone(false);
      input.recorder().cancel();
      if (composer) input.writeDraft(original);
      text = original;
      close();
    },
    abandon(result: DictationStart): void {
      input.onStart(result);
      close();
    },
    dispose(): void {
      closed = true;
      stopWaiting();
      input.keepMicrophone(false);
      input.holdAudio(false);
      input.onStart("stopped");
    },
  };
}
