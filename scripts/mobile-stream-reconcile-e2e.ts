import { setSystemTime } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import type {
  AgentEvent,
  ChannelMessage,
  ChannelTask,
  ConversationMessage,
  ConversationPage,
  QueueDelivery,
} from "@openbot/contracts/ipc";
import { routineConversationEventItemType } from "@openbot/contracts/ipc";
import type { LiveVoiceEvent } from "@openbot/contracts/team-protocol/live-voice-v1";
import { createOpenBotLogger } from "@openbot/logging";
import {
  channelProgressUpdateIds,
  projectChannelMessages,
  projectChatMessages,
} from "../apps/mobile/src/features/chat/model/chat-messages";
import { createSpokenWords } from "../apps/mobile/src/features/chat/model/gpt-live-words";
import { replyCatchUpStep } from "../apps/mobile/src/features/chat/model/reply-catch-up";
import { savedChatWorks } from "../apps/mobile/src/features/chat/model/reply-reveal";
import {
  chatStartsAfterMessage,
  queueStep,
  removedFromQueue,
  sentMessagePlace,
  sentMessageRow,
} from "../apps/mobile/src/features/chat/model/sent-messages";
import { createStreamRevealPool } from "../apps/mobile/src/features/chat/model/stream-reveal-pool";
import { runningTurnProof } from "../apps/mobile/src/features/chat/model/turn-thinking";
import { decodeConversationPage } from "../apps/mobile/src/features/workspace/model/conversation";
import { MobileConversationStore } from "../apps/mobile/src/features/workspace/model/conversation-store";
import { type QueryScope, queryKeys } from "../apps/mobile/src/features/workspace/model/query-keys";
import { applyTaskEvent, refreshAfterConnection } from "../apps/mobile/src/features/workspace/model/task-cache";
import { queryClient } from "../apps/mobile/src/shared/lib/query-client";
import { type E2eCheck, makeRecord } from "./e2e-report";

type Delta = Extract<AgentEvent, { type: "conversation-delta" }>;

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "mobile-stream-reconcile-e2e");
const AGENT = "agent-1";
const THREAD = "thread-1";
const NEW_THREAD = "thread-2";
const TURN = "turn-1";
const REPLY = "reply-1";
const CREATED_AT = "2026-11-27T10:00:00.000Z";
const REVEAL_STEP_MS = 32;
const REVEAL_BURST_LIMIT_MS = 900;
const CATCH_UP_LIMIT_MS = 450;

interface SentCopy {
  state: string;
  queue?: string;
  sentAt?: string;
}

interface SentCopyStoreOptions {
  storage: null;
  deliver(): Promise<{ messageId: string }>;
  describeError(error: unknown): string;
  reportFailure(): void;
  randomId(): string;
}

interface SentCopyStore {
  load(): Promise<void>;
  setOnline(serverIds: ReadonlySet<string>): void;
  subscribe(listener: () => void): () => void;
  snapshot(): { messages: readonly SentCopy[] };
  add(
    target: { kind: "agent"; serverId: string; agentId: string },
    input: { text: string; replyToMessageId: string | null; files: readonly [] },
  ): unknown;
  noteQueueStep(clientMessageId: string, queue: "waiting" | "left"): void;
}

const checks: E2eCheck[] = [];
const check = makeRecord(checks);

function createFrames() {
  let pending: (() => void) | null = null;
  return {
    schedule(flush: () => void) {
      pending = flush;
      return () => {
        if (pending === flush) pending = null;
      };
    },
    run() {
      const flush = pending;
      pending = null;
      flush?.();
    },
  };
}

const userMessage: ConversationMessage = {
  id: "user-1",
  turnId: TURN,
  author: "user",
  source: "user",
  text: "Tell me a story.",
  createdAt: CREATED_AT,
  status: "completed",
};

function toolMessage(): ConversationMessage {
  return {
    id: "tool-1",
    turnId: TURN,
    author: "assistant",
    source: "assistant",
    itemType: "tool",
    text: "Read notes.md",
    createdAt: CREATED_AT,
    status: "completed",
  };
}

function page(revision: number, messages: ConversationMessage[], threadId = THREAD): ConversationPage {
  return {
    agentId: AGENT,
    threadId,
    activeTurnId: TURN,
    revision,
    messages,
    references: {},
    pageInfo: { hasOlder: false, olderCursor: null },
  };
}

function delta(revision: number, text: string, threadId = THREAD): Delta {
  return {
    type: "conversation-delta",
    agentId: AGENT,
    threadId,
    turnId: TURN,
    messageId: REPLY,
    delta: text,
    createdAt: CREATED_AT,
    revision,
  };
}

function replyText(store: MobileConversationStore) {
  return store.get(AGENT)?.messages.find((message) => message.id === REPLY)?.text ?? "";
}

function replyMessage(text: string): ConversationMessage {
  return {
    id: REPLY,
    turnId: TURN,
    author: "assistant",
    source: "assistant",
    text,
    createdAt: CREATED_AT,
    status: "streaming",
  };
}

function words(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, index) => ({ revision: from + index, text: `w${from + index} ` }));
}

function invalidationLoads(store: MobileConversationStore, revision: number, start: () => void) {
  if (store.get(AGENT) && !store.holdsRevision(AGENT, revision) && store.invalidate(AGENT)) start();
}

async function streamWithInvalidation() {
  const frames = createFrames();
  const store = new MobileConversationStore(frames.schedule);
  store.applyPage(page(10, [userMessage]));
  const unsubscribe = store.subscribe(AGENT, () => {});
  const before = words(11, 15);
  for (const word of before) {
    store.enqueue(delta(word.revision, word.text));
    frames.run();
  }
  const fetched = Promise.withResolvers<ConversationPage>();
  let fetches = 0;
  let load: Promise<ConversationPage> | undefined;
  invalidationLoads(store, 16, () => {
    load = store.loadLatest(
      AGENT,
      () => {
        fetches += 1;
        return fetched.promise;
      },
      () => true,
      true,
    );
  });
  await Promise.resolve();
  const during = words(17, 25);
  const timeline: { revision: number; shownBeforePage: boolean; text: string }[] = [];
  let expected = before.map((word) => word.text).join("");
  for (const word of during) {
    store.enqueue(delta(word.revision, word.text));
    frames.run();
    expected += word.text;
    const text = replyText(store);
    timeline.push({ revision: word.revision, shownBeforePage: text === expected, text });
  }
  const pageText = [...before, ...words(17, 20)].map((word) => word.text).join("");
  fetched.resolve(page(20, [userMessage, toolMessage(), replyMessage(pageText)]));
  await load;
  const afterPage = replyText(store);
  const after = words(26, 28);
  for (const word of after) {
    store.enqueue(delta(word.revision, word.text));
    frames.run();
  }
  const entry = store.get(AGENT);
  const finalText = replyText(store);
  const fullText = [...before, ...during, ...after].map((word) => word.text).join("");
  const order = finalText
    .trim()
    .split(/\s+/u)
    .map((part) => Number(part.slice(1)));
  unsubscribe();
  check("stream: the invalidation starts one fetch", fetches === 1, { fetches });
  check(
    "stream: each delta shows while the fetch runs",
    timeline.every((item) => item.shownBeforePage),
    timeline,
  );
  check("stream: the page keeps the deltas that are newer than it", afterPage === expected, { afterPage, expected });
  check("stream: the text has each word once and in order", finalText === fullText, { finalText, fullText });
  check(
    "stream: the order of the words is strictly increasing",
    order.every((value, index) => index === 0 || value > (order[index - 1] ?? 0)),
    order,
  );
  check("stream: the tool message from the page is kept", Boolean(entry?.messages.some((m) => m.id === "tool-1")), {
    ids: entry?.messages.map((message) => message.id),
  });
  check("stream: the revision is the newest delta", entry?.revision === 28, { revision: entry?.revision });
  return { fetches, timeline, afterPage, finalText, order, revision: entry?.revision };
}

async function newerPageDropsOldDeltas() {
  const frames = createFrames();
  const store = new MobileConversationStore(frames.schedule);
  store.applyPage(page(10, [userMessage]));
  const unsubscribe = store.subscribe(AGENT, () => {});
  const fetched = Promise.withResolvers<ConversationPage>();
  const load = store.loadLatest(
    AGENT,
    () => fetched.promise,
    () => true,
    true,
  );
  await Promise.resolve();
  for (const word of words(11, 13)) {
    store.enqueue(delta(word.revision, word.text));
    frames.run();
  }
  for (const word of words(14, 15)) store.enqueue(delta(word.revision, word.text));
  const pageText = words(11, 15)
    .map((word) => word.text)
    .join("");
  fetched.resolve(page(15, [userMessage, replyMessage(pageText)]));
  await load;
  frames.run();
  const text = replyText(store);
  unsubscribe();
  check("newer page: deltas at or below the page revision are dropped", text === pageText, { text, pageText });
  return { text, revision: store.get(AGENT)?.revision };
}

async function threadSwitchDuringLoad() {
  const frames = createFrames();
  const store = new MobileConversationStore(frames.schedule);
  store.applyPage(page(10, [userMessage]));
  const unsubscribe = store.subscribe(AGENT, () => {});
  const fetched = Promise.withResolvers<ConversationPage>();
  const load = store.loadLatest(
    AGENT,
    () => fetched.promise,
    () => true,
    true,
  );
  await Promise.resolve();
  const streamed = words(11, 15);
  for (const word of streamed) {
    store.enqueue(delta(word.revision, word.text, NEW_THREAD));
    frames.run();
  }
  fetched.resolve(page(10, [userMessage], NEW_THREAD));
  await load;
  const entry = store.get(AGENT);
  const text = replyText(store);
  const expected = streamed.map((word) => word.text).join("");
  unsubscribe();
  check("thread switch: the page of the new thread keeps the deltas of that thread", text === expected, {
    text,
    expected,
    threadId: entry?.threadId,
  });
  check("thread switch: the revision is the newest delta", entry?.revision === 15, { revision: entry?.revision });
  return { text, threadId: entry?.threadId, revision: entry?.revision };
}

function readStateInvalidation() {
  const frames = createFrames();
  const store = new MobileConversationStore(frames.schedule);
  store.applyPage(page(10, [userMessage]));
  const unsubscribe = store.subscribe(AGENT, () => {});
  for (const word of words(11, 14)) store.enqueue(delta(word.revision, word.text));
  let loads = 0;
  invalidationLoads(store, 14, () => {
    loads += 1;
  });
  frames.run();
  invalidationLoads(store, 14, () => {
    loads += 1;
  });
  invalidationLoads(store, 15, () => {
    loads += 1;
  });
  unsubscribe();
  check("read state: an invalidation that a queued delta holds starts no fetch", loads === 1, {
    loads,
    expected: "only revision 15 fetches",
  });
  return { loads };
}

async function revealBurst() {
  const pool = createStreamRevealPool();
  const started: number[] = [];
  let skipped = 0;
  const done = Promise.withResolvers<void>();
  const total = 40;
  const begin = performance.now();
  for (let index = 0; index < total; index += 1) {
    pool.add({
      start: (finish) => {
        started.push(performance.now() - begin);
        setTimeout(finish, 150);
        if (started.length === total) done.resolve();
      },
      skip: () => {
        skipped += 1;
      },
    });
  }
  await Promise.race([done.promise, new Promise((wait) => setTimeout(wait, 5_000))]);
  pool.clear();
  const lastStartMs = Math.round(started.at(-1) ?? Number.POSITIVE_INFINITY);
  check("reveal: a burst of 40 words skips no waiting word", started.length === total, {
    started: started.length,
    skippedBeforeStart: total - started.length,
  });
  check("reveal: a burst of 40 words starts within the limit", lastStartMs <= REVEAL_BURST_LIMIT_MS, {
    lastStartMs,
    limitMs: REVEAL_BURST_LIMIT_MS,
  });
  const slow = createStreamRevealPool();
  const slowStarts: number[] = [];
  const slowDone = Promise.withResolvers<void>();
  const slowBegin = performance.now();
  for (let index = 0; index < 3; index += 1) {
    slow.add({
      start: (finish) => {
        slowStarts.push(performance.now() - slowBegin);
        finish();
        if (slowStarts.length === 3) slowDone.resolve();
      },
      skip: () => {},
    });
  }
  await slowDone.promise;
  slow.clear();
  const gaps = slowStarts.slice(1).map((value, index) => Math.round(value - (slowStarts[index] ?? 0)));
  check(
    "reveal: a short queue keeps one word per step",
    gaps.every((gap) => gap >= REVEAL_STEP_MS - 8),
    { gaps },
  );
  return { startedMs: started.map(Math.round), skipped, slowGapsMs: gaps };
}

function catchUp() {
  const rows = [5, 40, 200, 2_000].map((remaining) => {
    const step = replyCatchUpStep(remaining);
    const steps = Math.ceil(remaining / step);
    return { remaining, step, steps, durationMs: steps * REVEAL_STEP_MS };
  });
  check(
    "playback: the catch-up at the end of a reply is bounded",
    rows.every((row) => row.durationMs <= CATCH_UP_LIMIT_MS),
    rows,
  );
  check(
    "playback: the catch-up uses more than one frame for a long tail",
    rows.filter((row) => row.remaining >= 40).every((row) => row.steps > 1),
    rows,
  );
  return rows;
}

async function commentaryDeltaDuringLoad() {
  const frames = createFrames();
  const store = new MobileConversationStore(frames.schedule);
  store.applyPage(page(1, [userMessage]));
  const unsubscribe = store.subscribe(AGENT, () => {});
  const fetchPage = Promise.withResolvers<ConversationPage>();
  const load = store.loadLatest(
    AGENT,
    () => fetchPage.promise,
    () => true,
    true,
  );
  store.enqueue({
    type: "conversation-delta",
    agentId: AGENT,
    threadId: THREAD,
    turnId: TURN,
    messageId: `${TURN}:reasoning`,
    delta: "Checking the steps first.",
    createdAt: CREATED_AT,
    revision: 2,
    itemType: "commentary",
  });
  frames.run();
  const duringLoad = store.get(AGENT)?.messages.find((item) => item.id === `${TURN}:reasoning`);
  check("commentary delta: keeps itemType while the page loads", duringLoad?.itemType === "commentary", {
    duringLoad,
  });
  fetchPage.resolve(
    page(2, [
      userMessage,
      {
        id: `${TURN}:reasoning`,
        turnId: TURN,
        author: "assistant",
        source: "assistant",
        itemType: "commentary",
        text: "Checking the steps first.",
        createdAt: CREATED_AT,
        status: "streaming",
      },
    ]),
  );
  await load;
  unsubscribe();
  return { itemTypeDuringLoad: duringLoad?.itemType ?? null };
}

async function refreshSavedHistory() {
  const store = new MobileConversationStore(createFrames().schedule);
  const first = { ...userMessage, id: "first" };
  const last = { ...userMessage, id: "last" };
  const next = { ...userMessage, id: "next" };
  const older = { ...userMessage, id: "older" };
  const ids = () =>
    store
      .get(AGENT)
      ?.messages.map((message) => message.id)
      .join(",");
  store.restore({ ...page(1, [first, last]), references: { first } });
  const leave = store.subscribe(AGENT, () => {});
  await store.loadLatest(
    AGENT,
    async () => page(2, [last]),
    () => true,
  );
  check(
    "a complete refresh removes the first deleted message and its reference",
    ids() === "last" && !store.cachedPage(AGENT)?.references.first,
  );
  const partial = (revision: number, olderCount: number) =>
    decodeConversationPage({
      ...page(revision, [next]),
      pageInfo: { hasOlder: true, olderCount, olderCursor: `cursor-${revision}` },
    });
  store.applyPage(partial(3, 2));
  await store.loadOlder(
    AGENT,
    async () => page(3, [first, last]),
    () => true,
  );
  store.applyPage(partial(4, 2));
  check("a refresh keeps the loaded prefix when the host still has it", ids() === "first,last,next");
  store.applyPage(partial(5, 1));
  check("a smaller count discards an obsolete prefix", ids() === "next");
  store.applyAround(page(5, [older]));
  const cached = store.cachedPage(AGENT);
  const restart = new MobileConversationStore(createFrames().schedule);
  if (cached) restart.restore(decodeConversationPage(cached));
  check(
    "a restart while reading an older message keeps the recent page",
    restart.get(AGENT)?.messages[0]?.id === next.id,
  );
  const incoming = { ...userMessage, id: "incoming" };
  store.applyPage({ ...partial(6, 1), messages: [next, incoming], references: { next } });
  check("a new recent page does not move the reader", ids() === "older");
  store.applyPage(page(5, [last]));
  check(
    "a late response does not replace newer saved history",
    store.cachedPage(AGENT)?.revision === 6 && ids() === "older",
  );
  store.removeMessage(AGENT, next.id);
  const updated = store.cachedPage(AGENT);
  check(
    "a deletion also updates the saved page while the reader is elsewhere",
    updated?.messages.length === 1 && updated.messages[0]?.id === incoming.id && !updated.references.next,
  );
  leave();
  check("leaving the older message restores the new page", ids() === "incoming");
  const previous = new MobileConversationStore(createFrames().schedule);
  const saved = Array.from({ length: 50 }, (_, index) => ({ ...userMessage, id: String(index + 51) }));
  previous.restore({ ...page(7, saved), pageInfo: { hasOlder: true, olderCursor: "51" } });
  await previous.loadLatest(
    AGENT,
    async () => ({ ...page(8, saved.slice(-24)), pageInfo: { hasOlder: true, olderCursor: "77", olderCount: 75 } }),
    () => true,
  );
  check(
    "a shorter refresh cannot restore a deleted row from a cache without counts",
    previous.cachedPage(AGENT)?.messages[0]?.id === "77",
  );
  const long = new MobileConversationStore(createFrames().schedule);
  const closeLong = long.subscribe(AGENT, () => {});
  const recent = Array.from({ length: 40 }, (_, index) => ({ ...userMessage, id: `recent-${index}` }));
  const past = Array.from({ length: 40 }, (_, index) => ({ ...userMessage, id: `past-${index}` }));
  const [quoted, oldQuoted] = ["quoted", "old-quoted"].map((id) => ({ ...userMessage, id }));
  if (!quoted || !oldQuoted) throw new Error("The replied messages are missing.");
  long.applyPage(
    decodeConversationPage({
      ...page(1, [{ ...userMessage, id: "reply", replyToMessageId: quoted.id }, ...recent]),
      references: { quoted },
      pageInfo: { hasOlder: true, olderCount: 41, olderCursor: "older" },
    }),
  );
  await long.loadOlder(
    AGENT,
    async () => ({
      ...page(1, [{ ...userMessage, id: "old-reply", replyToMessageId: oldQuoted.id }, ...past]),
      references: { "old-quoted": oldQuoted },
    }),
    () => true,
  );
  const openReferences = Object.keys(long.get(AGENT)?.references ?? {}).sort();
  closeLong();
  const closedReferences = Object.keys(long.get(AGENT)?.references ?? {});
  check(
    "a closed long chat keeps only the replied messages that its kept rows show",
    openReferences.join(",") === "old-quoted,quoted" &&
      closedReferences.join(",") === "quoted" &&
      long.get(AGENT)?.messages.length === 41,
    { openReferences, closedReferences },
  );
}

async function failedLoads() {
  const seen: { saved: boolean; live: string; shown: string | null; reads: number }[] = [];
  const newest = (store: MobileConversationStore) => store.get(AGENT)?.messages.at(-1)?.id ?? null;
  const row = (id: string): ConversationMessage => ({ ...userMessage, id });
  for (const saved of [true, false]) {
    for (const live of ["during", "after", "never"]) {
      const store = new MobileConversationStore(createFrames().schedule);
      if (saved) store.restore(page(10, [row("old")]));
      const unsubscribe = store.subscribe(AGENT, () => {});
      const http = Promise.withResolvers<ConversationPage>();
      let livePage: ConversationPage | null = null;
      let reads = 0;
      const readLive = async () => livePage;
      const load = () =>
        store
          .loadLatest(
            AGENT,
            async () => {
              if (livePage) return livePage;
              reads += 1;
              await http.promise;
              throw new Error("The desktop request timed out.");
            },
            () => true,
            true,
            false,
            readLive,
          )
          .then(
            () => true,
            () => false,
          );
      const liveChange = async (next: ConversationPage) => {
        livePage = next;
        return store.acceptsLiveChange(AGENT) ? load() : false;
      };
      const first = load();
      await Promise.resolve();
      const during = live === "during" ? liveChange(page(20, [row("old"), row("new")])) : null;
      http.resolve(page(0, []));
      const loaded = await first;
      await during;
      if (live === "after") await liveChange(page(20, [row("old"), row("new")]));
      const shown = newest(store);
      seen.push({ saved, live, shown, reads });
      const expected = live === "never" ? (saved ? "old" : null) : "new";
      check(
        `failed load: saved copy ${saved}, live update ${live}`,
        shown === expected && reads === 1 && loaded === (live === "during"),
        { shown, expected, reads, loaded },
      );
      unsubscribe();
    }
  }
  return seen;
}

async function failedLoadReadsLiveAfterAJoin() {
  const store = new MobileConversationStore(createFrames().schedule);
  store.restore(page(10, [userMessage]));
  const unsubscribe = store.subscribe(AGENT, () => {});
  const firstLive = Promise.withResolvers<ConversationPage>();
  let httpReads = 0;
  let liveReads = 0;
  const load = store.loadLatest(
    AGENT,
    async () => {
      httpReads += 1;
      throw new Error("The desktop request timed out.");
    },
    () => true,
    true,
    false,
    async () => {
      liveReads += 1;
      return liveReads === 1 ? firstLive.promise : page(30, [userMessage, replyMessage("newer")]);
    },
  );
  while (liveReads === 0) await Promise.resolve();
  const joined = store.loadLatest(
    AGENT,
    async () => page(30, []),
    () => true,
    true,
  );
  firstLive.resolve(page(20, [userMessage, replyMessage("new")]));
  await Promise.allSettled([load, joined]);
  const text = replyText(store);
  check(
    "failed load: a live change that joins after the failure reads the live log, not the desktop",
    text === "newer" && httpReads === 1 && liveReads === 2,
    { text, httpReads, liveReads },
  );
  unsubscribe();
}

async function failedLoadKeepsDeltas() {
  const frames = createFrames();
  const store = new MobileConversationStore(frames.schedule);
  const unsubscribe = store.subscribe(AGENT, () => {});
  const http = Promise.withResolvers<ConversationPage>();
  const load = store.loadLatest(
    AGENT,
    async () => {
      await http.promise;
      throw new Error("The desktop request timed out.");
    },
    () => true,
    true,
    false,
    async () => page(12, [userMessage, replyMessage("w11 w12 ")]),
  );
  await Promise.resolve();
  for (const word of words(11, 14)) store.enqueue(delta(word.revision, word.text));
  http.resolve(page(0, []));
  await load;
  frames.run();
  const text = replyText(store);
  check("failed load: the live page keeps the deltas that are newer than it", text === "w11 w12 w13 w14 ", { text });
  unsubscribe();
}

async function failedLoadOfAnEndedConnection() {
  const store = new MobileConversationStore(createFrames().schedule);
  store.restore(page(10, [userMessage]));
  const unsubscribe = store.subscribe(AGENT, () => {});
  let current = true;
  let liveReads = 0;
  const failed = await store
    .loadLatest(
      AGENT,
      async () => {
        current = false;
        throw new Error("The server disconnected.");
      },
      () => current,
      true,
      false,
      async () => {
        liveReads += 1;
        return page(20, [userMessage, replyMessage("new")]);
      },
    )
    .then(
      () => false,
      () => true,
    );
  check("failed load: an ended connection applies no live page", failed && liveReads === 0 && !replyText(store), {
    failed,
    liveReads,
  });
  const closed = new MobileConversationStore(createFrames().schedule);
  check("live change: a closed chat with no saved copy starts no load", !closed.acceptsLiveChange(AGENT));
  unsubscribe();
}

function notificationCopies() {
  const reply: ConversationMessage = {
    ...replyMessage("Once upon a time there was a fox."),
    status: "completed",
  };
  const saved = (activeTurnId: string | null, messages: ConversationMessage[]) => {
    const store = new MobileConversationStore(createFrames().schedule);
    store.restore(decodeConversationPage({ ...page(1, messages), activeTurnId }));
    return store;
  };
  const notify = (store: MobileConversationStore, truncated: boolean) =>
    store.applyPushPreview({
      agentId: AGENT,
      threadId: THREAD,
      messageId: REPLY,
      text: "Once upon a time…",
      createdAt: CREATED_AT,
      ...(truncated ? { truncated } : {}),
    });
  const shown = (store: MobileConversationStore) => {
    const conversation = store.get(AGENT);
    const rows = projectChatMessages(conversation?.messages ?? []);
    const last = rows.at(-1);
    return {
      works: savedChatWorks(rows, conversation?.activeTurnId ?? null),
      body: last?.kind === "message" ? last.body : null,
      streaming: last?.kind === "message" && last.streaming,
    };
  };

  for (const activeTurnId of [null, TURN]) {
    const store = saved(activeTurnId, [userMessage]);
    notify(store, true);
    const copy = shown(store);
    const name = activeTurnId ? "a chat saved during the turn" : "a saved chat";
    check(`notification copy: a shortened reply in ${name} shows no work`, !copy.works, copy);
    check(`notification copy: a shortened reply in ${name} stays incomplete`, copy.streaming, copy);
    check(
      `notification copy: the saved page of ${name} does not keep the copy`,
      store.cachedPage(AGENT)?.messages.length === 1,
    );
    store.applyPage({ ...page(2, [userMessage, reply]), activeTurnId: null });
    const loaded = shown(store);
    check(
      `notification copy: the full reply replaces the copy in ${name}`,
      loaded.body === reply.text && !loaded.streaming && !loaded.works,
      loaded,
    );
  }
  const whole = saved(null, [userMessage]);
  notify(whole, false);
  check("notification copy: a whole reply is complete", !shown(whole).works && !shown(whole).streaming);
  check(
    "a chat saved during a reply still shows work",
    shown(saved(TURN, [userMessage, { ...reply, status: "streaming" }])).works,
  );
  check("a chat saved before the first word still shows work", shown(saved(TURN, [userMessage])).works);
}

async function oldCopyIsNotLive() {
  const store = new MobileConversationStore(createFrames().schedule);
  store.restore(page(10, [userMessage]));
  const proof = (connected: boolean, liveTurnId: string | null = null) =>
    runningTurnProof({
      connected,
      latestPage: store.latestPageState(AGENT),
      turnId: store.get(AGENT)?.activeTurnId ?? null,
      liveTurnId,
    });
  let shown = proof(true);
  const unsubscribe = store.subscribe(AGENT, () => {
    shown = proof(true);
  });
  check("old copy: not live while the phone is offline", proof(false, TURN) === "offline");
  check("old copy: not live before the first load", proof(true) === "unconfirmed");
  const failing = Promise.withResolvers<void>();
  const failed = store.loadLatest(
    AGENT,
    async () => {
      await failing.promise;
      throw new Error("The desktop request timed out.");
    },
    () => true,
  );
  check("old copy: the panel hears that a load started", shown === "checking", shown);
  check("old copy: a saved live turn does not confirm it during a load", proof(true, TURN) === "checking");
  failing.resolve();
  await failed.catch(() => undefined);
  check("old copy: a failed load says so and is not live", shown === "failed", shown);
  check("old copy: live when the host says that the turn runs", proof(true, TURN) === "confirmed");
  const same = page(10, [userMessage]);
  await store.loadLatest(
    AGENT,
    async () => same,
    () => true,
  );
  check("old copy: the panel hears that an unchanged page is current", shown === "confirmed", shown);
  const refresh = Promise.withResolvers<ConversationPage>();
  const refreshed = store.loadLatest(
    AGENT,
    () => refresh.promise,
    () => true,
    true,
  );
  check("a refresh of a current chat keeps it live", shown === "confirmed", shown);
  refresh.resolve(same);
  await refreshed;
  store.cancelRequests();
  check("old copy: the panel hears that the app left the screen", shown === "unconfirmed", shown);
  await store.loadLatest(
    AGENT,
    async () => ({ ...page(20, [userMessage, replyMessage("Done.")]), activeTurnId: null }),
    () => true,
  );
  check("old copy: an ended turn is not active after a load", store.get(AGENT)?.activeTurnId === null);
  store.applyAround({ ...page(5, [{ ...userMessage, id: "older" }]), pageInfo: { hasOlder: true, olderCursor: "c" } });
  await store.loadLatest(
    AGENT,
    async () => ({
      ...page(30, [{ ...userMessage, id: "newer" }]),
      activeTurnId: null,
      pageInfo: { hasOlder: true, olderCursor: "d" },
    }),
    () => true,
  );
  check(
    "a chat open at an older message does not call its old turn live",
    store.get(AGENT)?.activeTurnId === TURN && shown === "unconfirmed",
    shown,
  );
  unsubscribe();
}

function liveCall(messages: ConversationMessage[] = [userMessage]) {
  const store = new MobileConversationStore(createFrames().schedule);
  let revision = 1;
  const show = () => store.applyPage({ ...page(revision++, messages), activeTurnId: null });
  show();
  const listeners = new Set<(event: LiveVoiceEvent) => void>();
  const emit = (event: LiveVoiceEvent) => {
    for (const listener of listeners) listener(event);
  };
  const kept: string[] = [];
  let stops = 0;
  const tracker = createSpokenWords({
    chat: { read: () => store.get(AGENT), watch: (listener) => store.subscribe(AGENT, listener) },
    sessionId: "call-1",
    agentName: () => "Nova",
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    keep: (words) => kept.push(words),
  });
  const transcript = (role: "user" | "assistant", text: string, final: boolean) =>
    emit({ type: "live-voice", kind: "transcript", sessionId: "call-1", role, text, final });
  return {
    kept,
    tracker,
    stops: () => stops,
    says: (text: string, final = true) => transcript("user", text, final),
    voiceSays: (text: string) => transcript("assistant", text, true),
    hostEnds: () => emit({ type: "live-voice", kind: "ended", sessionId: "call-1", error: "Stopped" }),
    showsInChat: (text: string) => {
      messages = [...messages, { ...userMessage, id: `spoken-${revision}`, text }];
      show();
    },
    loadsOlder: (text: string) => {
      messages = [{ ...userMessage, id: `older-${revision}`, text }, ...messages];
      show();
    },
    ends: (wait = true) =>
      tracker.finish(
        () => {
          stops += 1;
        },
        wait,
        () => {},
      ),
  };
}

function liveCallKeepsUnsentWords() {
  const cutOff = liveCall();
  cutOff.says("I think the first plan ", false);
  cutOff.says("is better because", false);
  cutOff.ends();
  const waited = cutOff.kept.length === 0;
  cutOff.hostEnds();
  check(
    "live voice: a call that stops in a long answer keeps the words",
    waited && cutOff.kept.join("|") === "I think the first plan is better because" && cutOff.stops() === 0,
    cutOff.kept,
  );

  const late = liveCall();
  late.says("Please call", false);
  late.ends();
  late.says("Please call Marta at five.");
  check(
    "live voice: the last transcript arrives before the call stops",
    late.kept.join("|") === "Please call Marta at five." && late.stops() === 1,
    late.kept,
  );

  const sent = liveCall();
  sent.says("Book a table for two.");
  sent.tracker.requestStarted();
  sent.ends();
  const waitsForChat = sent.stops() === 0;
  sent.showsInChat("Book a table for two.");
  check(
    "live voice: a request that shows in the chat is not kept",
    waitsForChat && sent.kept.length === 0 && sent.stops() === 1,
    sent.kept,
  );

  const dropped = liveCall();
  dropped.says("Send the report to Anna.");
  dropped.tracker.requestStarted();
  dropped.ends(false);
  check(
    "live voice: a request that does not show in the chat is kept",
    dropped.kept.join("|") === "Send the report to Anna.",
    dropped.kept,
  );

  const partly = liveCall();
  partly.says("Book a table. Also", false);
  partly.tracker.requestStarted();
  partly.showsInChat("Book a table.");
  partly.says("Book a table. Also book the small room.");
  partly.says("And tell Marta.");
  partly.tracker.requestStarted();
  partly.showsInChat("And tell Marta.");
  partly.ends();
  check(
    "live voice: only the words after a sent request are kept",
    partly.kept.join("|") === "Also book the small room.",
    partly.kept,
  );

  const clarified = liveCall();
  clarified.says("I need a table on Monday.");
  clarified.voiceSays("For how many?");
  clarified.says("Four.");
  clarified.tracker.requestStarted();
  clarified.showsInChat("Four.");
  clarified.ends();
  check(
    "live voice: a line before a clarifying question goes to the agent with the request",
    clarified.kept.length === 0 && clarified.stops() === 1,
    clarified.kept,
  );

  const longLine = "The first plan costs less. ".repeat(60).trim();
  const clipped = liveCall();
  clipped.says(longLine);
  clipped.voiceSays("When do you want to start?");
  clipped.says("On Monday.");
  clipped.tracker.requestStarted();
  clipped.showsInChat("On Monday.");
  clipped.ends();
  check(
    "live voice: a long line that the host shortens for the agent is kept",
    clipped.kept.join("|") === longLine,
    clipped.kept.length,
  );

  const limited = liveCall();
  limited.says("I need a table on Monday.");
  limited.voiceSays("Tell me more.");
  const details = Array.from({ length: 5 }, (_, index) => `Detail ${index} ${"and one more thing ".repeat(46).trim()}`);
  for (const detail of details) limited.says(detail);
  limited.tracker.requestStarted();
  limited.showsInChat(details.join("\n"));
  limited.ends();
  const chatty = liveCall();
  chatty.says("I need a table on Monday.");
  for (let index = 0; index < 20; index += 1) chatty.voiceSays("Mm-hm.");
  chatty.says("Four.");
  chatty.tracker.requestStarted();
  chatty.showsInChat("Four.");
  chatty.ends();
  const overlapped = liveCall();
  overlapped.says("I need a table", false);
  for (const detail of details) overlapped.voiceSays(detail);
  overlapped.says("I need a table on Monday.");
  overlapped.says("Four.");
  overlapped.tracker.requestStarted();
  overlapped.showsInChat("Four.");
  overlapped.ends();
  check(
    "live voice: a line that is over the limits of the host is kept",
    [limited, chatty, overlapped].every(({ kept }) => kept.join("|") === "I need a table on Monday."),
    { limited: limited.kept, chatty: chatty.kept, overlapped: overlapped.kept },
  );

  const typed = liveCall();
  typed.says("I think the first plan is better.");
  typed.says("Yes.");
  typed.showsInChat("Yes.");
  typed.ends();
  check(
    "live voice: a typed message does not drop the lines before it",
    typed.kept.join("|") === "I think the first plan is better.",
    typed.kept,
  );

  const older = liveCall();
  older.says("Book a table for two.");
  older.loadsOlder("Book a table for two.");
  older.ends();
  check(
    "live voice: an older message with the same words does not count as sent",
    older.kept.join("|") === "Book a table for two.",
    older.kept,
  );

  const answered = liveCall();
  answered.says("Can you send the report to Anna?");
  answered.voiceSays("Sure.");
  answered.says("I want the blue one, and I will pay on Monday.");
  answered.voiceSays("Sure.");
  answered.says("Okay, bye Nova.");
  answered.ends();
  check(
    "live voice: lines that the voice answered stay, a goodbye is left out",
    answered.kept.join("|") === "Can you send the report to Anna? I want the blue one, and I will pay on Monday.",
    answered.kept,
  );
}

const rowsOf = (from: number, to: number): ConversationMessage[] =>
  Array.from({ length: to - from + 1 }, (_, index) => ({
    ...userMessage,
    id: `m${from + index}`,
    text: `Message ${from + index}`,
  }));

function windowPage(revision: number, from: number, to: number): ConversationPage {
  return {
    ...page(revision, rowsOf(from, to)),
    pageInfo: { hasOlder: from > 1, olderCursor: from > 1 ? `m${from}` : null },
  };
}

async function missedMessagesAfterAReconnect() {
  const frames = createFrames();
  const store = new MobileConversationStore(frames.schedule);
  const leave = store.subscribe(AGENT, () => {});
  await store.loadLatest(
    AGENT,
    async () => windowPage(10, 1, 5),
    () => true,
  );
  store.markStale();
  for (const word of words(14, 15)) store.enqueue(delta(word.revision, word.text));
  frames.run();
  const hidesTheGap = store.holdsRevision(AGENT, 13, THREAD);
  await store.loadLatest(
    AGENT,
    async () => windowPage(13, 3, 12),
    () => true,
  );
  const ids = store.get(AGENT)?.messages.map((message) => message.id) ?? [];
  const text = replyText(store);
  leave();
  check("missed messages: live text after a reconnect does not hide an earlier change", !hidesTheGap);
  check("missed messages: a page older than the live text still adds them", ids.includes("m12") && ids.includes("m1"), {
    ids,
  });
  check("missed messages: the live text stays one time below the page", text === "w14 w15 " && ids.at(-1) === REPLY, {
    text,
    ids,
  });
}

async function busyChatSettles() {
  const store = new MobileConversationStore(createFrames().schedule);
  const leave = store.subscribe(AGENT, () => {});
  let reads = 0;
  const read = async () => {
    reads += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return windowPage(reads, 1, reads);
  };
  let settled = false;
  const load = store
    .loadLatest(AGENT, read, () => true)
    .then(() => {
      settled = true;
    });
  let shownWhileBusy = false;
  for (let event = 0; event < 120; event += 1) {
    void store.loadLatest(AGENT, read, () => true, true);
    await new Promise((resolve) => setTimeout(resolve, 5));
    shownWhileBusy ||= settled && store.isUpToDate(AGENT);
  }
  const busyReads = reads;
  await load;
  const last = await store.loadLatest(AGENT, read, () => true, true);
  leave();
  check("busy chat: a load ends while changes continue", shownWhileBusy, { busyReads });
  check("busy chat: changes do not start a read each", busyReads <= 6, { busyReads });
  check("busy chat: the last change is read", store.get(AGENT)?.revision === last.revision, { reads });
}

async function pagesForwardFromAnOldWindow() {
  const store = new MobileConversationStore(createFrames().schedule);
  const leave = store.subscribe(AGENT, () => {});
  const ids = () => store.get(AGENT)?.messages.map((message) => message.id) ?? [];
  const around = async (messageId: string) => {
    const at = Number(messageId.slice(1));
    return windowPage(40, Math.max(1, at - 5), Math.min(40, at + 10));
  };
  store.applyAround(windowPage(40, 5, 14));
  await store.loadLatest(
    AGENT,
    async () => windowPage(38, 31, 40),
    () => true,
  );
  check(
    "old window: the newest page does not move the reader",
    ids().at(-1) === "m14" && store.get(AGENT)?.detached === true,
    {
      ids: ids(),
    },
  );
  const steps: string[] = [];
  for (let step = 0; step < 6 && store.get(AGENT)?.detached; step += 1)
    steps.push(await store.loadNewer(AGENT, around, () => true));
  const expected = rowsOf(5, 40).map((message) => message.id);
  check(
    "old window: reading forward reaches the newest message with no gap and no double",
    isDeepStrictEqual(ids(), expected) && !store.get(AGENT)?.detached && store.isUpToDate(AGENT),
    { steps, ids: ids() },
  );
  store.applyAround(windowPage(40, 1, 3));
  const atOnce = store.showLatest(AGENT);
  check("old window: the arrow shows the saved newest page with no request", atOnce && ids().at(-1) === "m40", {
    atOnce,
    ids: ids(),
  });
  leave();
  const closed = new MobileConversationStore(createFrames().schedule);
  closed.restore(windowPage(9, 1, 5));
  const close = closed.subscribe(AGENT, () => {});
  closed.applyAround(windowPage(40, 3, 14));
  const window = closed.get(AGENT)?.messages.map((message) => message.id);
  const outdatedShown = closed.showLatest(AGENT);
  check(
    "old window: an unread window continues a saved chat, and the arrow does not show an outdated page",
    isDeepStrictEqual(
      window,
      rowsOf(1, 14).map((message) => message.id),
    ) && !outdatedShown,
    { window, outdatedShown },
  );
  close();
  check(
    "old window: a chat closed in the window keeps its saved page",
    closed.cachedPage(AGENT)?.messages.length === 5,
  );
}

async function unreadPlaceStays() {
  const store = new MobileConversationStore(createFrames().schedule);
  store.restore(windowPage(9, 1, 20));
  const leave = store.subscribe(AGENT, () => {});
  store.keepPlace(AGENT, "m18");
  await store.loadLatest(
    AGENT,
    async () => windowPage(90, 60, 90),
    () => true,
  );
  const shown = store.get(AGENT)?.messages.at(-1)?.id;
  check("unread place: the newest page does not replace the rows at the unread message", shown === "m20", { shown });
  check(
    "unread place: the newest page is ready for the arrow",
    store.showLatest(AGENT) && store.get(AGENT)?.messages.at(-1)?.id === "m90",
  );
  leave();
  const warmed = new MobileConversationStore(createFrames().schedule);
  await warmed.loadLatest(
    AGENT,
    async () => windowPage(90, 60, 90),
    () => true,
  );
  const lacksUnread = warmed.lacksMessage(AGENT, "m18");
  warmed.saveUnreadPage(windowPage(90, 10, 30), "m18");
  const kept = warmed.get(AGENT)?.messages.at(-1)?.id;
  const readsAgain = warmed.lacksMessage(AGENT, "m18");
  warmed.openAtUnread(AGENT, "m18");
  const opened = warmed.get(AGENT);
  warmed.subscribe(AGENT, () => {})();
  const afterLeave = warmed.get(AGENT)?.messages.at(-1)?.id;
  warmed.openAtUnread(AGENT, "m18");
  check(
    "unread place: the second visit also opens at the unread message with no request",
    afterLeave === "m90" && warmed.get(AGENT)?.messages[0]?.id === "m10",
    { afterLeave },
  );
  check(
    "unread place: a preloaded chat opens at the unread message with no request",
    lacksUnread && kept === "m90" && !readsAgain && opened?.messages[0]?.id === "m10" && opened.detached,
    { lacksUnread, kept, readsAgain, first: opened?.messages[0]?.id },
  );
}

async function windowEdges() {
  const behind = new MobileConversationStore(createFrames().schedule);
  const leaveBehind = behind.subscribe(AGENT, () => {});
  await behind.loadLatest(
    AGENT,
    async () => windowPage(200, 60, 90),
    () => true,
  );
  behind.applyAround(windowPage(210, 10, 30));
  check(
    "window edges: an old window does not hide a change that the newest page lacks",
    !behind.holdsRevision(AGENT, 205, THREAD) && behind.holdsRevision(AGENT, 200, THREAD),
  );
  leaveBehind();

  const left = new MobileConversationStore(createFrames().schedule);
  left.restore(windowPage(9, 1, 20));
  const leave = left.subscribe(AGENT, () => {});
  left.keepPlace(AGENT, "m18");
  const answer = Promise.withResolvers<ConversationPage>();
  const load = left.loadLatest(
    AGENT,
    () => answer.promise,
    () => true,
  );
  await Promise.resolve();
  leave();
  answer.resolve(windowPage(90, 60, 90));
  await load;
  const reopened = left.get(AGENT);
  check(
    "window edges: a chat closed during its first load opens at the newest message",
    reopened?.detached === false && reopened.messages.at(-1)?.id === "m90",
    { last: reopened?.messages.at(-1)?.id, detached: reopened?.detached },
  );

  const shortened = new MobileConversationStore(createFrames().schedule);
  const leaveShortened = shortened.subscribe(AGENT, () => {});
  shortened.applyAround(windowPage(40, 5, 14));
  const step = await shortened.loadNewer(
    AGENT,
    async (messageId) => {
      const found = windowPage(41, 8, 24);
      const messages = found.messages.filter((message) => message.id !== "m14");
      return { ...found, messages: messageId === "m14" ? [] : messages };
    },
    () => true,
  );
  const rows = shortened.get(AGENT)?.messages.map((message) => message.id);
  check(
    "window edges: a deleted last row does not end the way forward",
    step === "loaded" && rows?.at(-1) === "m24" && !rows.includes("m14") && new Set(rows).size === rows.length,
    { step, rows },
  );
  leaveShortened();

  const quoted = new MobileConversationStore(createFrames().schedule);
  const leaveQuoted = quoted.subscribe(AGENT, () => {});
  quoted.applyAround(windowPage(40, 1, 5));
  let reads = 0;
  const read = async () => {
    reads += 1;
    return windowPage(40 + reads, 60, 90);
  };
  const arrow = quoted.loadLatest(AGENT, read, () => true, false, true);
  while (reads === 0) await Promise.resolve();
  const change = quoted.loadLatest(AGENT, read, () => true, true);
  await arrow;
  quoted.applyAround(windowPage(41, 1, 5));
  await change;
  check(
    "window edges: a change after the arrow does not leave a message that the user opened next",
    reads === 2 && quoted.get(AGENT)?.messages.at(-1)?.id === "m5",
    { reads, last: quoted.get(AGENT)?.messages.at(-1)?.id },
  );
  leaveQuoted();
}

async function unreadPageBelowLiveText() {
  for (const inPage of [false, true]) {
    const frames = createFrames();
    const store = new MobileConversationStore(frames.schedule);
    store.restore(windowPage(9, 1, 20));
    const leave = store.subscribe(AGENT, () => {});
    for (const word of words(41, 42)) store.enqueue(delta(word.revision, word.text));
    frames.run();
    const found = windowPage(41, 15, 30);
    store.applyAround(inPage ? { ...found, messages: [...found.messages, replyMessage("w41 ")] } : found);
    const ids = store.get(AGENT)?.messages.map((message) => message.id) ?? [];
    const expected = rowsOf(1, 30).map((message) => message.id);
    check(
      `unread place: a reply that runs does not hide the first unread message, reply in the page ${inPage}`,
      isDeepStrictEqual(ids, inPage ? [...expected, REPLY] : expected) &&
        store.get(AGENT)?.detached === true &&
        (!inPage || replyText(store) === "w41 w42 "),
      { ids, text: replyText(store) },
    );
    leave();
  }
  const apart = new MobileConversationStore(createFrames().schedule);
  apart.restore(windowPage(9, 1, 20));
  const leaveApart = apart.subscribe(AGENT, () => {});
  for (const word of words(41, 42)) apart.enqueue(delta(word.revision, word.text));
  const far = windowPage(41, 60, 70);
  apart.applyAround({ ...far, messages: [...far.messages, replyMessage("w41 ")] });
  check(
    "unread place: a running reply in both parts does not join messages that are apart",
    apart.get(AGENT)?.messages[0]?.id === "m60" && replyText(apart) === "w41 w42 ",
    { ids: apart.get(AGENT)?.messages.map((message) => message.id) },
  );
  leaveApart();
  const placedFrames = createFrames();
  const placed = new MobileConversationStore(placedFrames.schedule);
  placed.restore(windowPage(9, 1, 20));
  const leavePlaced = placed.subscribe(AGENT, () => {});
  for (const word of words(91, 92)) placed.enqueue(delta(word.revision, word.text));
  placedFrames.run();
  check("unread place: the running reply shows below the saved rows", replyText(placed) === "w91 w92 ");
  placed.keepPlace(AGENT, "m18");
  for (const revision of [91, 93]) {
    const newest = windowPage(revision, 60, 90);
    placed.applyPage({ ...newest, messages: [...newest.messages, replyMessage("w91 ")] });
  }
  const placedIds = placed.get(AGENT)?.messages.map((message) => message.id) ?? [];
  const anchors: string[] = [];
  await placed.loadNewer(
    AGENT,
    async (messageId) => {
      anchors.push(messageId);
      return windowPage(93, 15, 40);
    },
    () => true,
  );
  check(
    "unread place: a running reply and a second newest page do not move the reader or skip messages",
    placedIds.at(0) === "m1" &&
      placedIds.at(-1) === "m20" &&
      anchors.join() === "m20" &&
      placed.get(AGENT)?.messages.at(-1)?.id === "m40",
    { last: placedIds.at(-1), first: placedIds.at(0), anchors, end: placed.get(AGENT)?.messages.at(-1)?.id },
  );
  check(
    "unread place: the arrow shows the newest page with the running reply",
    placed.showLatest(AGENT) && placed.get(AGENT)?.messages.at(-1)?.id === REPLY,
  );
  leavePlaced();
  const attached = new MobileConversationStore(createFrames().schedule);
  attached.applyPage(windowPage(9, 1, 20));
  check("old window: a chat at its newest page still reads again when the user asks", !attached.showLatest(AGENT));
}

function answeredRequestAtAnOlderMessage() {
  const store = new MobileConversationStore(createFrames().schedule);
  const unsubscribe = store.subscribe(AGENT, () => {});
  const request = (status: "running" | "completed"): ConversationMessage => ({
    id: "outbox-request-1",
    author: "system",
    source: "system",
    text: "Check the report.",
    createdAt: CREATED_AT,
    status: "completed",
    exchange: {
      direction: "outgoing",
      messageId: "request-1",
      senderAgentId: AGENT,
      recipientAgentIds: ["teammate-1"],
      replyToMessageId: null,
      deliveries: [{ id: "delivery-1", recipientAgentId: "teammate-1", status, position: null, error: null }],
    },
  });
  const older = { ...userMessage, id: "older" };
  const newest = (revision: number, id: string): ConversationPage => ({
    ...page(revision, [{ ...userMessage, id }]),
    pageInfo: { hasOlder: true, olderCursor: id },
  });
  const status = () =>
    store
      .get(AGENT)
      ?.messages.flatMap((message) => message.exchange?.deliveries ?? [])
      .map((delivery) => delivery.status)
      .join();
  store.applyPage(newest(10, "newest"));
  store.applyAround(page(10, [older, request("running")]));
  check("older message: an open teammate request shows as working", status() === "running", status());
  store.applyPage(newest(11, "answer"));
  const reads = store.unsettledRowsBeforeLatest(AGENT);
  check("older message: a new recent page asks for the open request again", reads.join() === "outbox-request-1", reads);
  for (const id of reads) store.replaceMessage(page(11, [request("completed")]), id);
  check("older message: an answered teammate request shows as finished", status() === "completed", status());
  check(
    "older message: the reader stays at the older message",
    store.get(AGENT)?.detached === true && store.get(AGENT)?.messages[0]?.id === older.id,
  );
  check("older message: a finished request is not read again", store.unsettledRowsBeforeLatest(AGENT).length === 0);
  unsubscribe();
}

function closedCardAtAnOlderMessage() {
  const card = (resolution: "answered" | null): ConversationMessage => ({
    id: "question-prompt:turn-9:card-1",
    turnId: "turn-9",
    author: "assistant",
    source: "assistant",
    text: "Website",
    createdAt: CREATED_AT,
    status: "completed",
    itemType: "question_prompt",
    questionPrompt: {
      requestId: "card-1",
      questions: [{ id: "website", header: "Website", question: "Website", isSecret: false, options: null }],
      resolution: resolution ? { status: resolution, responses: {} } : null,
    },
  });
  const newest: ConversationPage = {
    ...page(10, [{ ...userMessage, id: "newest" }]),
    pageInfo: { hasOlder: true, olderCursor: "newest" },
  };
  const resolutionOf = (store: MobileConversationStore) =>
    store.get(AGENT)?.messages.find(({ id }) => id === card(null).id)?.questionPrompt?.resolution?.status ?? null;
  for (const place of ["older page", "loaded above the newest page"] as const) {
    const store = new MobileConversationStore(createFrames().schedule);
    const unsubscribe = store.subscribe(AGENT, () => {});
    store.applyPage(newest);
    if (place === "older page") store.applyAround(page(10, [card(null)]));
    else store.applyPage(page(10, [card(null)]), "newest");
    store.noteClosedQuestion(AGENT, "another-card");
    check(`closed card, ${place}: an open card is not read`, store.unsettledRowsBeforeLatest(AGENT).length === 0);
    store.noteClosedQuestion(AGENT, "card-1");
    for (const id of store.unsettledRowsBeforeLatest(AGENT)) store.replaceMessage(page(9, [card("answered")]), id);
    const reads = store.unsettledRowsBeforeLatest(AGENT);
    check(`closed card, ${place}: a read that came too late is done again`, reads.join() === card(null).id, reads);
    for (const id of reads) store.replaceMessage(page(11, [card("answered")]), id);
    check(`closed card, ${place}: the card shows its answer`, resolutionOf(store) === "answered", resolutionOf(store));
    check(
      `closed card, ${place}: an answered card is not read again`,
      store.unsettledRowsBeforeLatest(AGENT).length === 0,
    );
    unsubscribe();
  }
}

function sentDeliveryOf(status: QueueDelivery["status"], change: Partial<QueueDelivery> = {}): QueueDelivery {
  return {
    id: "sent-1",
    messageId: "message-1",
    recipientAgentId: AGENT,
    sender: { kind: "user" },
    text: "Check the build.",
    attachments: [],
    replyToMessageId: null,
    status,
    position: status === "queued" ? 1 : null,
    turnId: null,
    error: null,
    createdAt: CREATED_AT,
    ...change,
  };
}

function sentMessageStaysVisible() {
  const queueOf = (...deliveries: QueueDelivery[]) => ({ deliveries, loaded: true, changing: false });
  const sent = { messageId: "sent-1" };
  const waiting = { ...sent, queue: "waiting" as const };
  for (const status of ["starting", "running", "completed", "failed", "interrupted"] as const) {
    const queue = queueOf(sentDeliveryOf(status));
    check(
      `sent message: ${status} shows in the chat before the host copy arrives`,
      sentMessagePlace(sent, queue, true) === "chat" &&
        sentMessagePlace(waiting, queue, false) === "chat" &&
        queueStep(waiting, queue) === "left" &&
        !removedFromQueue(waiting, queue),
    );
  }
  const steered = queueOf(sentDeliveryOf("starting", { turnId: TURN }));
  check(
    "sent message: the queue card has it while it waits or the agent has not accepted a steer",
    [queueOf(sentDeliveryOf("queued")), steered].every(
      (queue) => sentMessagePlace(sent, queue, true) === "hidden" && queueStep(sent, queue) === "waiting",
    ),
  );
  check(
    "sent message: the card shows it until the queue lists it",
    sentMessagePlace(sent, queueOf(), true) === "pending-card" &&
      sentMessagePlace(waiting, { deliveries: undefined, loaded: false, changing: false }, false) === "pending-card",
  );
  check(
    "sent message: a message removed from the queue does not come back",
    [queueOf(sentDeliveryOf("cancelled")), queueOf()].every(
      (queue) => removedFromQueue(waiting, queue) && sentMessagePlace(waiting, queue, true) === "hidden",
    ),
  );
  check(
    "sent message: a delete that the host can still refuse keeps the copy",
    !removedFromQueue(waiting, { ...queueOf(), changing: true }),
  );
  const delivery = sentDeliveryOf("completed");
  const later = { ...userMessage, id: "later", createdAt: "2026-11-27T10:05:00.000Z" };
  check(
    "sent message: only a finished later row proves that the chat starts after it",
    chatStartsAfterMessage([later], delivery) &&
      !chatStartsAfterMessage([{ ...later, status: "streaming" }], delivery) &&
      !chatStartsAfterMessage([{ ...later, turnId: undefined }], delivery) &&
      !chatStartsAfterMessage([{ ...later, id: delivery.id }, later], delivery) &&
      !chatStartsAfterMessage([userMessage], delivery),
  );
  const row = { id: "outbox:c1", kind: "message" as const, author: "user" as const, body: "Old", streaming: false };
  const copy = { text: "Old", files: [], queue: "left" as const };
  check(
    "sent message: an edit in the queue shows its new text",
    sentMessageRow(row, copy, sentDeliveryOf("running", { text: "New" })).body === "New" &&
      sentMessageRow(row, copy, sentDeliveryOf("running", { text: "Old" })) === row,
  );
}

async function sentCopyWaitsAfterTheQueue() {
  const { OutboxStore }: { OutboxStore: new (options: SentCopyStoreOptions) => SentCopyStore } = await import(
    pathToFileURL(join(ROOT, "apps/mobile/src/features/chat/model/outbox-store.ts")).href
  );
  const store = new OutboxStore({
    storage: null,
    deliver: async () => ({ messageId: "sent-1" }),
    describeError: String,
    reportFailure: () => undefined,
    randomId: () => "c1",
  });
  const sent = new Promise<SentCopy>((ready) => {
    store.subscribe(() => {
      const message = store.snapshot().messages.find((item) => item.state === "sent");
      if (message) ready(message);
    });
  });
  await store.load();
  store.setOnline(new Set(["server-1"]));
  store.add(
    { kind: "agent", serverId: "server-1", agentId: AGENT },
    { text: "Check the build.", replyToMessageId: null, files: [] },
  );
  await sent;
  store.noteQueueStep("c1", "waiting");
  const leftAt = Date.now() + 10 * 60_000;
  setSystemTime(leftAt);
  store.noteQueueStep("c1", "left");
  setSystemTime();
  const left = store.snapshot().messages[0];
  check(
    "sent message: the wait for the host copy starts when the message leaves the queue",
    left?.queue === "left" && Date.parse(left.sentAt ?? "") >= leftAt,
  );
}

function streamedRowsMatchAFullPass() {
  const progress = { provider: () => "claude" as const };
  const localize = (text: string) => text;
  const note = (id: string, text: string, status: "streaming" | "completed"): ConversationMessage => ({
    ...replyMessage(text),
    id: `${TURN}:narration:${id}`,
    turnId: TURN,
    itemType: "commentary",
    status,
  });
  const answer = (text: string): ConversationMessage => ({
    ...replyMessage(text),
    id: "answer",
    turnId: TURN,
    status: "streaming",
  });
  const base = [userMessage, note("0", "Same words", "completed")];
  const steps = [
    [...base, note("1", "Reading", "streaming"), answer("Same")],
    [...base, note("1", "Reading files", "streaming"), answer("Same")],
    [...base, note("1", "Reading files", "streaming"), answer("Same words")],
    [...base, note("1", "Reading files", "streaming"), answer("Same words and more")],
    [...base, note("1", "Reading files", "completed"), answer("Same words and more")],
  ];
  const entries = (messages: ConversationMessage[]): ChannelMessage[] =>
    messages.map((message, index) => ({
      id: `entry-${message.id}`,
      channelId: "channel-1",
      sequence: index + 1,
      author:
        message.author === "user"
          ? { kind: "member", id: "member-1", name: "Member" }
          : { kind: "agent", id: AGENT, name: "Agent" },
      taskId: null,
      superseded: false,
      message,
    }));
  const tasks: ChannelTask[] = [];
  const project = (messages: ConversationMessage[], rows: ChannelMessage[]) => ({
    chat: projectChatMessages(messages, null, null, progress),
    channel: projectChannelMessages(rows, tasks, "member-1", localize, progress),
    updates: [...channelProgressUpdateIds(rows, progress)],
  });
  let previous: ChannelMessage[] = [];
  const kept = new Map<string, ConversationMessage>();
  const streamed = steps.map((step) => {
    const messages = step.map((message) => {
      const known = kept.get(message.id);
      if (known && isDeepStrictEqual(known, message)) return known;
      kept.set(message.id, message);
      return message;
    });
    previous = entries(messages).map((entry) => previous.find((item) => item.message === entry.message) ?? entry);
    return structuredClone(project(messages, previous));
  });
  const full = steps.map((step, index) => {
    const messages = structuredClone(step);
    return project(
      messages,
      entries(messages).map((entry) => ({ ...entry, channelId: `full-pass-${index}` })),
    );
  });
  steps.forEach((_, index) => {
    check(
      `streamed rows: update ${index + 1} of a channel gives the rows of a full pass`,
      isDeepStrictEqual(
        [streamed[index]?.channel, streamed[index]?.updates],
        [full[index]?.channel, full[index]?.updates],
      ),
      streamed[index]?.channel,
    );
  });
  const thinking = streamed[1]?.chat.find((row) => row.kind === "thinking");
  check(
    "streamed rows: a note delta changes its own step only",
    thinking?.kind === "thinking" &&
      isDeepStrictEqual(
        thinking.steps.map((item) => item.text),
        ["Same words", "Reading files"],
      ),
    thinking,
  );
}

function healthCardOfARoutineRun() {
  const starter = (id: string, change: Partial<ConversationMessage> = {}): ConversationMessage => ({
    ...userMessage,
    id,
    ...change,
  });
  const routine = (routineId: string) => ({
    routineId,
    runId: `run-${routineId}`,
    name: "Health",
    scheduledFor: CREATED_AT,
  });
  const card: ConversationMessage = {
    id: "health-card",
    turnId: TURN,
    author: "system",
    source: "system",
    text: "",
    createdAt: CREATED_AT,
    status: "completed",
    questionPrompt: {
      requestId: "health-request",
      questions: [{ id: "health", header: "Health", question: "Health", isSecret: true, options: null }],
      resolution: null,
    },
  };
  const routineOfCard = (...starters: ConversationMessage[]) => {
    const row = projectChatMessages([...starters, card], "member-1").find((item) => item.kind === "question");
    return row?.kind === "question" ? row.routineId : "no card";
  };
  const run = starter("run", { routine: routine("routine-1") });
  const otherMember = { id: "member-2", name: "Ada" };
  const lifecycle = starter("updated", {
    author: "system",
    source: "system",
    text: "Health",
    itemType: routineConversationEventItemType("updated", "routine-1"),
  });
  check("health card: a routine run names its routine", routineOfCard(run) === "routine-1", routineOfCard(run));
  check(
    "health card: an earlier message of another turn does not hide the routine",
    routineOfCard(starter("earlier", { turnId: "turn-0" }), run) === "routine-1",
  );
  check("health card: a person's message names no routine", routineOfCard(starter("own")) === undefined);
  check(
    "health card: a changed routine in another member's turn names no routine",
    routineOfCard(starter("other", { senderMember: otherMember }), lifecycle) === undefined,
  );
  check(
    "health card: another member's message in the run names no routine",
    routineOfCard(run, starter("joined", { senderMember: otherMember, steered: true })) === undefined,
  );
  check(
    "health card: the card of another run names no routine",
    routineOfCard(starter("own"), {
      ...starter("other-run", { author: "system", source: "system", routine: routine("routine-2") }),
      turnId: undefined,
    }) === undefined,
  );
  check(
    "health card: two routines in one turn name no routine",
    routineOfCard(run, starter("second-run", { routine: routine("routine-2") })) === undefined,
  );
}

async function closedRequestLeavesNeedsYou() {
  const scope: QueryScope = ["https://api.example.com", "user-1", 1];
  const serverId = "server-1";
  const queryKey = queryKeys.attentionQueue(scope, serverId);
  let open = ["1", "2", "3", "4", "5"];
  const shown = () => queryClient.fetchQuery({ queryKey, queryFn: async () => [...open] });
  const close = (kind: "prompt" | "approval", requestId: string) => {
    open = open.filter((id) => id !== requestId);
    applyTaskEvent(queryClient, scope, serverId, { type: "agent-input-resolved", kind, requestId, agentId: AGENT });
  };
  check("needs you: all open requests show", isDeepStrictEqual(await shown(), open));
  close("prompt", "1");
  check("needs you: a closed question leaves with 5 open requests", isDeepStrictEqual(await shown(), open));
  close("approval", "2");
  check("needs you: a closed approval leaves", isDeepStrictEqual(await shown(), open));
  open = ["4", "5"];
  check("needs you: a missed close keeps the old list", isDeepStrictEqual(await shown(), ["3", "4", "5"]));
  refreshAfterConnection(queryClient, scope, serverId);
  check("needs you: the next connection reads the list again", isDeepStrictEqual(await shown(), open));
  queryClient.clear();
}

async function run() {
  await mkdir(OUT, { recursive: true });
  notificationCopies();
  streamedRowsMatchAFullPass();
  liveCallKeepsUnsentWords();
  sentMessageStaysVisible();
  await sentCopyWaitsAfterTheQueue();
  await refreshSavedHistory();
  answeredRequestAtAnOlderMessage();
  await unreadPageBelowLiveText();
  closedCardAtAnOlderMessage();
  healthCardOfARoutineRun();
  await closedRequestLeavesNeedsYou();
  const failed = await failedLoads();
  await failedLoadReadsLiveAfterAJoin();
  await failedLoadKeepsDeltas();
  await failedLoadOfAnEndedConnection();
  await oldCopyIsNotLive();
  await Promise.all([
    missedMessagesAfterAReconnect(),
    busyChatSettles(),
    pagesForwardFromAnOldWindow(),
    unreadPlaceStays(),
    windowEdges(),
  ]);
  const stream = await streamWithInvalidation();
  const commentary = await commentaryDeltaDuringLoad();
  const newerPage = await newerPageDropsOldDeltas();
  const threadSwitch = await threadSwitchDuringLoad();
  const readState = readStateInvalidation();
  const reveal = await revealBurst();
  const catchUpRows = catchUp();
  const passed = checks.every((item) => item.passed);
  const report = {
    status: passed ? "passed" : "failed",
    failed,
    stream,
    commentary,
    newerPage,
    threadSwitch,
    readState,
    reveal,
    catchUp: catchUpRows,
    checks,
  };
  const reportPath = join(OUT, "report.json");
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  const logger = createOpenBotLogger("mobile-stream-reconcile-e2e");
  for (const item of checks) {
    if (item.passed) logger.info(`ok ${item.name}`);
    else logger.error(`FAIL ${item.name}`);
  }
  logger.info(`Report: ${reportPath}`);
  return passed ? 0 : 1;
}

process.exit(await run());
