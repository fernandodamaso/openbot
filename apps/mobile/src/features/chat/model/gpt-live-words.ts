import type { ConversationMessage } from "@openbot/contracts/ipc";
import type { LiveVoiceEvent } from "@openbot/contracts/team-protocol/live-voice-v1";
import { voiceCallEnding } from "@openbot/contracts/voice-call-ending";

const LAST_WORDS_WAIT_MS = 2_000;
const HOST_LINE_LIMIT = 980;
const HOST_CALL_LIMIT = 4_000;
const HOST_CALL_LINES = 20;
const SPEAKER_LENGTH = 20;

const WORD = /[\p{L}\p{M}\p{N}]+/gu;

interface SpokenWordsPage {
  messages: readonly Pick<ConversationMessage, "id" | "author" | "text">[];
  detached?: unknown;
}

export interface SpokenWordsChat {
  read: () => SpokenWordsPage | undefined;
  watch: (listener: () => void) => () => void;
}

interface SpokenLine {
  text: string;
  request: "none" | "started" | "leftOut";
  heardBefore: HeardTotal;
}

interface HeardTotal {
  lines: number;
  length: number;
}

interface SentMessage {
  words: readonly string[];
  matched: number;
}

export interface SpokenWords {
  requestStarted: () => void;
  finish: (stop: () => void, wait: boolean, finished: () => void) => void;
  finishNow: () => void;
}

function wordsOf(text: string): string[] {
  return (text.match(WORD) ?? []).map((word) => word.toLocaleLowerCase());
}

function withoutFirstWords(text: string, count: number): string {
  const next = [...text.matchAll(WORD)][count];
  return next ? text.slice(next.index) : "";
}

function withLine(total: HeardTotal, text: string): HeardTotal {
  return {
    lines: total.lines + 1,
    length: total.length + Math.min(text.length, HOST_LINE_LIMIT) + SPEAKER_LENGTH,
  };
}

function givenWithRequest({ text, request, heardBefore }: SpokenLine, heard: HeardTotal): boolean {
  return (
    request === "started" &&
    text.length <= HOST_LINE_LIMIT &&
    heard.lines - heardBefore.lines <= HOST_CALL_LINES &&
    heard.length - heardBefore.length <= HOST_CALL_LIMIT
  );
}

function matchSentWords(
  said: readonly string[],
  sent: readonly SentMessage[],
): { count: number; startsMessage: boolean } | null {
  for (const message of sent) {
    for (let start = message.matched; start < message.words.length; start += 1) {
      const length = Math.min(said.length, message.words.length - start);
      if (length < said.length && start !== message.matched) break;
      if (!said.slice(0, length).every((word, index) => word === message.words[start + index])) continue;
      message.matched = start + length;
      return { count: length, startsMessage: start === 0 };
    }
  }
  return null;
}

export function createSpokenWords({
  chat,
  sessionId,
  agentName,
  listen,
  keep,
}: {
  chat: SpokenWordsChat;
  sessionId: string;
  agentName: () => string;
  listen: (listener: (event: LiveVoiceEvent) => void) => () => void;
  keep: (words: string) => void;
}): SpokenWords {
  let lines: SpokenLine[] = [];
  let openLine: SpokenLine | null = null;
  let seenMessages: Set<string> | null = null;
  const sent: SentMessage[] = [];
  let heard: HeardTotal = { lines: 0, length: 0 };
  let hostEnded = false;
  let finishing: { stop: () => void; finished: () => void; timer: ReturnType<typeof setTimeout> } | null = null;
  let finished = false;

  function readSentMessages(): void {
    const page = chat.read();
    if (!page || page.detached) return;
    if (!seenMessages) {
      seenMessages = new Set(page.messages.map(({ id }) => id));
      return;
    }
    const seen = seenMessages;
    const firstSeen = page.messages.findIndex(({ id }) => seen.has(id));
    for (const [index, { id, author, text }] of page.messages.entries()) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (author === "user" && index > firstSeen) sent.push({ words: wordsOf(text), matched: 0 });
    }
  }

  function dropSentLines(): void {
    readSentMessages();
    let unsent: SpokenLine[] = [];
    for (const line of lines) {
      let rest = line;
      let said = wordsOf(rest.text);
      while (said.length > 0) {
        const match = matchSentWords(said, sent);
        if (!match) break;
        if (match.startsMessage)
          unsent = unsent
            .filter((earlier) => !givenWithRequest(earlier, heard))
            .map((earlier) => ({ ...earlier, request: "leftOut" }));
        rest = { ...rest, text: withoutFirstWords(rest.text, match.count), request: "leftOut" };
        said = wordsOf(rest.text);
      }
      if (said.length > 0) unsent.push(rest);
    }
    lines = unsent;
  }

  function closeLine(): void {
    if (!openLine) return;
    const text = openLine.text.trim();
    lines.push({ ...openLine, text });
    heard = withLine(heard, text);
    openLine = null;
  }

  function onEvent(event: LiveVoiceEvent): void {
    if (event.sessionId !== sessionId) return;
    if (event.kind === "ended") hostEnded = true;
    else if (event.role === "assistant") {
      if (event.final) heard = withLine(heard, event.text);
    } else {
      openLine = {
        text: event.final ? event.text : (openLine?.text ?? "") + event.text,
        request: openLine?.request ?? "none",
        heardBefore: openLine?.heardBefore ?? heard,
      };
      if (event.final) {
        closeLine();
        dropSentLines();
      }
    }
    finishWhenSettled();
  }

  function finishWhenSettled(): void {
    if (!finishing) return;
    const hearing = openLine !== null && !hostEnded;
    if (!hearing && ![...lines, openLine].some((line) => line?.request === "started")) finishNow();
  }

  function finishNow(): void {
    if (finished || !finishing) return;
    finished = true;
    clearTimeout(finishing.timer);
    closeLine();
    dropSentLines();
    stopListening();
    stopWatching();
    const unsent = lines.map(({ text }) => text).filter((text) => !voiceCallEnding(text, agentName()));
    if (!hostEnded) finishing.stop();
    if (unsent.length > 0) keep(unsent.join(" "));
    finishing.finished();
  }

  readSentMessages();
  const stopListening = listen(onEvent);
  const stopWatching = chat.watch(() => {
    if (!seenMessages || lines.length > 0 || openLine) dropSentLines();
    finishWhenSettled();
  });

  return {
    requestStarted() {
      for (const line of [...lines, openLine]) if (line?.request === "none") line.request = "started";
    },
    finish(stop, wait, onFinished) {
      if (finishing) return;
      finishing = { stop, finished: onFinished, timer: setTimeout(finishNow, LAST_WORDS_WAIT_MS) };
      dropSentLines();
      if (wait) finishWhenSettled();
      else finishNow();
    },
    finishNow,
  };
}
