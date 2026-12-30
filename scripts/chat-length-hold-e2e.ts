import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { argument } from "./script-arguments";
import { updateStoryArgs } from "./storybook-args";

const out = resolve(import.meta.dirname, "../.openbot-build/chat-length-hold-e2e");
const storybook = argument("storybook");
assert.ok(storybook, "Pass --storybook=<url> with the URL that bun run storybook:static reports.");
const CHAT = "conversation-conversation--thinking";
const THREAD = "conversation-agent-thread-steps--steps-become-answer";
const CHANNEL = "conversation-channel--one-worker";
const THREAD_QUESTION = "conversation-conversation--question-in-thread";
const ROOM_LIMIT = 240;
const CHAT_AREA = ".conversation-scroll";
const THREAD_AREA = ".agent-thread-scroll";
const FRAME_WAIT_MS = 700;
const TURN_STEP_WAIT_MS = 300;
const PAGES_AT_ONCE = 5;
const CARD_WAIT_MS = 1_200;
const LATE_RECORD_MS = 2_500;
const ROOM_CLOSES_WITHIN_MS = 10_000;
const READER_WAIT_MS = 3_000;

const paragraph =
  "The release plan names an owner for each step, and the owner writes the date and the open risks in the shared list before the review starts.";
const paragraphs = (count: number) => Array.from({ length: count }, () => paragraph).join("\n\n");
const chatHistory = (length: number) => [
  ...Array.from({ length }, (_, index) => ({
    id: `history-${index}`,
    author: index % 2 === 0 ? "you" : "agent",
    kind: "text",
    time: "10:00",
    body: index % 2 === 0 ? `Question ${index}` : paragraphs(3),
  })),
  { id: "ask", author: "you", kind: "text", time: "10:01", body: "Check the plan and tell me the risks." },
];
const history = chatHistory(30);
const longHistory = chatHistory(160);

interface Frame {
  steps: number;
  notes: string[];
  answer: string | null;
  written?: number;
}
const working = (steps: number, notes: string[] = []): Frame => ({ steps, notes, answer: null });
const answered = (steps: number, answer: string, notes: string[] = []): Frame => ({ steps, notes, answer });
const TURN: Frame[] = [
  working(2),
  working(12),
  answered(12, paragraph),
  working(13, [paragraph]),
  answered(13, paragraph, [paragraph]),
  working(14, [paragraph, paragraph]),
  answered(14, paragraphs(3), [paragraph, paragraph]),
];

function chatMessages(turn: string, frame: Frame, loaded = history) {
  const steps = Array.from({ length: frame.steps }, (_, index) => `Reading part ${index + 1}`);
  const thinking = {
    id: `thinking:${turn}`,
    turnId: turn,
    author: "agent",
    kind: "thinking",
    itemType: "commentary",
    time: "10:01",
    body: "",
    items: [...steps, ...frame.notes],
    itemIds: [
      ...steps.map((_, index) => `rs_${index}`),
      ...frame.notes.map((_, index) => `${turn}:narration:${index}`),
    ],
    streaming: frame.answer === null,
    itemStreaming: [
      ...steps.map(() => false),
      ...frame.notes.map((_, index) => frame.written !== undefined && index >= frame.written),
    ],
  };
  return [...loaded, thinking, ...answerMessages(turn, frame)];
}
function answerMessages(turn: string, frame: Frame) {
  if (frame.answer === null) return [];
  const id = `${turn}:assistant`;
  return [{ id, turnId: turn, author: "agent", kind: "text", time: "10:02", body: frame.answer, streaming: true }];
}

interface Sample {
  top: number | null;
  below: number;
  room: number;
}
interface Recorder {
  samples: Sample[];
  stop(): void;
}
declare global {
  interface Window {
    __chatRecorder?: Recorder;
  }
}

function record(page: Page, anchor: string, area = CHAT_AREA): Promise<void> {
  return page.evaluate(
    ({ anchorId, area }) => {
      const scroll = document.querySelector<HTMLElement>(area);
      if (!scroll) throw new Error("The conversation is missing.");
      window.__chatRecorder?.stop();
      const clock = document.createElement("div");
      clock.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;pointer-events:none";
      document.body.append(clock);
      const samples: Sample[] = [];
      const observer = new ResizeObserver(() => {
        const row = scroll.querySelector<HTMLElement>(
          anchorId.startsWith(":") ? anchorId : `[data-chat-search-message="${anchorId}"], #${anchorId}`,
        );
        const tail =
          scroll.querySelector<HTMLElement>(".agent-activity-slot") ??
          scroll.querySelector<HTMLElement>(".agent-thread-body") ??
          scroll.querySelector<HTMLElement>(".virtual-chat-list-static");
        samples.push({
          top: row ? Math.round(row.getBoundingClientRect().top) : null,
          below: Math.round(scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop),
          room: Number.parseInt(tail?.style.marginBottom ?? "", 10) || 0,
        });
      });
      observer.observe(clock);
      let frame = 0;
      const tick = () => {
        clock.style.width = clock.style.width === "1px" ? "2px" : "1px";
        frame = requestAnimationFrame(tick);
      };
      tick();
      window.__chatRecorder = {
        samples,
        stop() {
          cancelAnimationFrame(frame);
          observer.disconnect();
          clock.remove();
        },
      };
    },
    { anchorId: anchor, area },
  );
}
async function latestSample(page: Page): Promise<Sample> {
  const sample = await page.evaluate(() => window.__chatRecorder?.samples.at(-1));
  assert.ok(sample, "No frames were recorded.");
  return sample;
}
async function recorded(page: Page): Promise<Sample[]> {
  const samples = await page.evaluate(() => {
    window.__chatRecorder?.stop();
    return window.__chatRecorder?.samples ?? [];
  });
  report.frames.push(samples.map(({ top, below, room }) => `${top}/${below}/${room}`).join(" "));
  return samples;
}
function movedDown(samples: Sample[]): number {
  let total = 0;
  samples.forEach((sample, index) => {
    const previous = samples[index - 1]?.top;
    if (sample.top !== null && previous !== null && previous !== undefined) total += Math.max(0, sample.top - previous);
  });
  return total;
}
const last = (samples: Sample[]): Sample => {
  const sample = samples.at(-1);
  assert.ok(sample, "No frames were recorded.");
  return sample;
};

interface Check {
  name: string;
  passed: boolean;
  details: string;
}
const report: { passed: boolean; checks: Check[]; frames: string[] } = { passed: false, checks: [], frames: [] };
function check<Details>(name: string, passed: boolean, details: Details): void {
  const result = { name, passed, details: JSON.stringify(details) };
  report.checks.push(result);
  process.stdout.write(`${passed ? "PASS" : "FAIL"} ${name} ${result.details}
`);
}

async function openStory(page: Page, story: string, area = CHAT_AREA, stepsOpen = true): Promise<void> {
  await page.addInitScript((shown) => localStorage.setItem("openbot:show-agent-steps", shown), String(stepsOpen));
  await page.goto(`${storybook}/iframe.html?id=${story}&viewMode=story`, { waitUntil: "domcontentloaded" });
  await page.locator(area).waitFor();
}

async function scrollToLatest(page: Page, area = CHAT_AREA): Promise<void> {
  const scroll = page.locator(area);
  await scroll.hover();
  do {
    await page.mouse.wheel(0, 20_000);
    await page.waitForTimeout(FRAME_WAIT_MS);
  } while (await scroll.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop > 1));
}

async function waitForSlide(page: Page): Promise<void> {
  const scroll = page.locator(".conversation-scroll");
  const deadline = Date.now() + 5_000;
  while (
    Date.now() < deadline &&
    (await scroll.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop > 1))
  )
    await page.waitForTimeout(100);
}

async function checkChat(page: Page, style: "classic" | "natural"): Promise<void> {
  await openStory(page, CHAT);
  const set = <Args>(args: Args) => updateStoryArgs(page, CHAT, args);
  const show = async (turn: string, frame: Frame, loaded = history, wait = FRAME_WAIT_MS) => {
    await set({ activeTurnId: turn, messages: chatMessages(turn, frame, loaded) });
    const slot = page.locator(".agent-activity-slot");
    if (frame.answer === null) await slot.getByText(`Reading part ${frame.steps}`, { exact: true }).first().waitFor();
    else if (style === "classic") await slot.locator(".agent-activity-steps").waitFor({ state: "detached" });
    await page.waitForTimeout(wait);
  };
  const start = async (turn: string, frame: Frame, loaded = history) => {
    const ask = page.locator('[data-chat-search-message="ask"]');
    do {
      await set({ activeTurnId: null, responseStyle: style, messages: loaded, unreadCount: 0 });
      await page.waitForTimeout(FRAME_WAIT_MS);
    } while ((await ask.count()) === 0);
    await scrollToLatest(page);
    await show(turn, frame, loaded);
  };

  let samples: Sample[] = [];
  for (const loaded of [longHistory, history]) {
    const turn = `${style}-${loaded.length}`;
    await start(turn, working(2), loaded);
    await record(page, "ask");
    for (const frame of TURN) await show(turn, frame, loaded, TURN_STEP_WAIT_MS);
    await page.waitForTimeout(FRAME_WAIT_MS);
    samples = await recorded(page);
    check(
      `${style}, ${loaded.length} messages: the text stays while steps and answers replace each other`,
      movedDown(samples) <= 1,
      { movedDown: movedDown(samples), frames: samples.length },
    );
  }

  if (style === "natural") return;
  await start("hide", working(12));
  await record(page, "ask");
  await page.getByRole("button", { name: "Hide steps", exact: true }).last().click();
  await page.waitForTimeout(FRAME_WAIT_MS);
  samples = await recorded(page);
  check("Hide steps leaves no empty room", last(samples).room === 0 && last(samples).below <= 1, last(samples));

  await start("reader", working(12));
  await page.mouse.wheel(0, -600);
  await page.waitForTimeout(FRAME_WAIT_MS);
  await record(page, "history-29");
  for (const frame of TURN.slice(1)) await show("reader", frame);
  samples = await recorded(page);
  const tops = new Set(samples.map(({ top }) => top));
  check("A reader who scrolled up keeps the place", tops.size === 1 && !tops.has(null), { tops: [...tops] });

  await start("long", working(12));
  await show("long", answered(12, paragraphs(14)));
  await scrollToLatest(page);
  await record(page, "ask");
  await show("long", working(13, [paragraphs(14)]));
  samples = await recorded(page);
  const status = await page.locator(".agent-activity-label").last().boundingBox();
  const visible = status !== null && status.y > 0 && status.y < 820;
  check("The status stays on screen when a long text becomes a step", visible && last(samples).room <= ROOM_LIMIT, {
    statusTop: status?.y,
    room: last(samples).room,
  });

  await start("end", working(12));
  await show("end", answered(12, paragraph));
  await show("end", working(13, [paragraph]));
  await record(page, "ask");
  await set({ activeTurnId: null });
  await page.waitForTimeout(2_000);
  samples = await recorded(page);
  const steps = samples.map((sample, index) =>
    Math.abs((sample.top ?? 0) - (samples[index - 1]?.top ?? sample.top ?? 0)),
  );
  check(
    "The room closes after the turn",
    (samples[0]?.room ?? 0) > 0 && last(samples).room === 0 && last(samples).below <= 1,
    {
      before: samples[0],
      after: last(samples),
      largestStep: Math.max(...steps),
    },
  );
}

const question = {
  id: "scope",
  header: "Scope",
  question: "What should the next update focus on?",
  isSecret: false,
  options: ["Launch", "Research"].map((label) => ({ label, description: `Focus on ${label.toLowerCase()}.` })),
};
const confirm = {
  type: "confirm",
  title: "Approve the epic before I open it?",
  preview: [
    "| Issue | Delivery |",
    "| --- | --- |",
    ...Array.from({ length: 12 }, (_, i) => `| #${i} | Step ${i} |`),
  ].join("\n"),
  actions: [{ id: "open", label: "Open the epic", style: "primary" }],
};
const holdConfirm = {
  ...confirm,
  actions: [{ id: "open", label: "Open the epic", style: "danger" }],
  confirmHold: 800,
};

const turn = "cards";
async function openCardChat(page: Page) {
  await openStory(page, CHAT);
  const set = <Args>(args: Args) => updateStoryArgs(page, CHAT, { activeTurnId: turn, unreadCount: 0, ...args });
  const reply = answerMessages(turn, answered(0, paragraph));
  const open = async <Block>(requestId: string, spec?: Block) => {
    do {
      await set({ activeTurnId: null, messages: history, prompt: undefined, promptUiBlock: undefined });
      await page.waitForTimeout(CARD_WAIT_MS);
    } while ((await page.locator('[data-chat-search-message="ask"]').count()) === 0);
    await scrollToLatest(page);
    const prompt = {
      type: "prompt",
      requestId,
      agentId: "chief",
      threadId: "thread-chief",
      turnId: turn,
      questions: [question],
    };
    const promptUiBlock = spec && { version: 1, blockId: requestId, spec, state: { status: "pending" } };
    await set({ messages: [...history, ...reply], prompt, promptUiBlock });
    await page.waitForTimeout(CARD_WAIT_MS);
    await scrollToLatest(page);
  };
  const cardHeight = () =>
    page
      .locator(".conversation-live :is(.ui-block-card, .question-prompt-bubble)")
      .evaluate((card) => card.clientHeight);
  const statusVisible = async () => {
    const status = await page.locator(".agent-activity-label").last().boundingBox();
    return status !== null && status.y > 0 && status.y < 820;
  };
  return { set, reply, open, cardHeight, statusVisible };
}

async function checkCards(page: Page): Promise<void> {
  const { set, reply, open, cardHeight, statusVisible } = await openCardChat(page);
  await open("question");
  await record(page, "ask");
  await page.locator('input[type="radio"][value="Launch"]').click();
  await page.waitForTimeout(CARD_WAIT_MS);
  let samples = await recorded(page);
  check("An answered question card keeps the text in place", movedDown(samples) <= 1 && last(samples).room > 0, {
    movedDown: movedDown(samples),
    after: last(samples),
  });
  await record(page, "ask");
  await set({ activeTurnId: null, messages: [...history, ...reply], prompt: undefined });
  await page.waitForTimeout(2_000);
  samples = await recorded(page);
  check("The room of an answered card closes after the turn", last(samples).room === 0 && last(samples).below <= 1, {
    after: last(samples),
  });

  for (const [name, spec, press] of [
    ["clicked", confirm, 0],
    ["held", holdConfirm, 3_000],
  ] as const) {
    await open(name, spec);
    const before = await cardHeight();
    await record(page, "ask");
    const button = page.getByRole("button", { name: "Open the epic", exact: true });
    await button.click({ delay: press });
    await page.waitForTimeout(CARD_WAIT_MS);
    const lost = before - (await cardHeight());
    samples = await recorded(page);
    const expected = Math.max(0, lost - ROOM_LIMIT);
    check(
      `A large confirm card (${name}) moves the text only by the height over the limit`,
      lost > ROOM_LIMIT &&
        Math.abs(movedDown(samples) - expected) <= 16 &&
        last(samples).room === ROOM_LIMIT &&
        (await statusVisible()),
      { lost, movedDown: movedDown(samples), after: last(samples) },
    );
  }

  await open("preview", confirm);
  await page.getByRole("button", { name: "Show all", exact: true }).click();
  await page.waitForTimeout(CARD_WAIT_MS);
  await scrollToLatest(page);
  await record(page, "ask");
  await page.getByRole("button", { name: "Show less", exact: true }).click();
  await page.waitForTimeout(CARD_WAIT_MS);
  samples = await recorded(page);
  check("A smaller preview in an open card leaves no empty room", last(samples).room === 0, last(samples));
}

const OPEN_CARD = ':is(.ui-block-card[data-status="pending"], .question-prompt-bubble:not([data-state="done"]))';
const READERS = [
  ["at the end", 0],
  ["scrolled up", -50],
] as const;
const LATE_TEXTS = ["Still waiting.", paragraph, paragraphs(2), "Still waiting.", paragraph];
function largestMove(samples: Sample[]): number {
  const start = samples[0]?.top ?? Number.NaN;
  return Math.max(...samples.map(({ top }) => (top === null ? Number.POSITIVE_INFINITY : Math.abs(top - start))));
}

async function checkHeldCard(page: Page, style: "classic" | "natural"): Promise<void> {
  const { set, reply, open } = await openCardChat(page);
  for (const [place, wheel] of READERS)
    for (const [name, spec] of [
      ["question", undefined],
      ["confirm", smallConfirm],
    ] as const) {
      await set({ responseStyle: style });
      await open(`${style} ${place} ${name}`, spec);
      const show = async (body: string) => {
        const late = { ...reply[0], id: `${turn}:late`, body };
        await updateStoryArgs(page, CHAT, { messages: [...history, ...reply, late] });
        await page.waitForTimeout(TURN_STEP_WAIT_MS);
      };
      await page.mouse.wheel(0, wheel);
      await page.waitForTimeout(FRAME_WAIT_MS);
      await record(page, OPEN_CARD);
      for (const body of LATE_TEXTS) await show(body);
      await page.waitForTimeout(FRAME_WAIT_MS);
      const samples = await recorded(page);
      check(
        `${style}, reader ${place}: an open ${name} card stays in place while the agent writes`,
        largestMove(samples) <= 1,
        {
          largestMove: largestMove(samples),
          after: last(samples),
        },
      );
    }
}

async function checkSecondCard(page: Page): Promise<void> {
  const { set, open } = await openCardChat(page);
  await open("first");
  await set({
    approval: {
      requestId: "second",
      agentId: "chief",
      threadId: "thread-chief",
      turnId: turn,
      kind: "command",
      command: "bun run publish",
      cwd: null,
      reason: null,
      grantRoot: null,
      permissions: null,
    },
  });
  await page.waitForTimeout(CARD_WAIT_MS);
  const view = await page.locator(CHAT_AREA).boundingBox();
  const second = await page.locator(".conversation-live .ui-block-card").last().boundingBox();
  check(
    "A second card that opens below a waiting card comes into view",
    view !== null && second !== null && second.y + second.height <= view.y + view.height,
    { view, second },
  );
}

async function checkHeldThreadCard(page: Page): Promise<void> {
  await openStory(page, THREAD_QUESTION, THREAD_AREA, false);
  for (const [place, wheel] of READERS) {
    const prompt = {
      type: "prompt",
      requestId: `thread ${place}`,
      agentId: "chief",
      threadId: "live-call-thread",
      turnId: threadTurn,
      questions: [question],
    };
    await showThread(page, { messages: threadHistory });
    await page.waitForTimeout(CARD_WAIT_MS);
    await showThread(page, { messages: threadHistory, prompt });
    await page.locator(`${THREAD_AREA} ${OPEN_CARD}`).waitFor();
    await page.waitForTimeout(CARD_WAIT_MS);
    await scrollToLatest(page, THREAD_AREA);
    await page.mouse.wheel(0, wheel);
    await page.waitForTimeout(FRAME_WAIT_MS);
    await record(page, OPEN_CARD, THREAD_AREA);
    for (const body of LATE_TEXTS) {
      await showThread(page, { messages: [...threadHistory, threadMessage("late", "assistant", body, {})], prompt });
      await page.waitForTimeout(TURN_STEP_WAIT_MS);
    }
    const samples = await recorded(page);
    check(
      `Side thread, reader ${place}: an open question card stays in place while the agent writes`,
      largestMove(samples) <= 1,
      { largestMove: largestMove(samples), after: last(samples) },
    );
  }
}

const smallConfirm = { ...confirm, preview: "One short sentence." };
const LATE_RECORDS = [
  ["small", smallConfirm, false, 0],
  ["large", confirm, false, 0],
  ["large, after a plain form", confirm, true, 0],
  ["large, held, after a plain form", holdConfirm, true, 1_100],
] as const;

async function checkLateRecord(
  page: Page,
  [name, spec, opensPlain, press]: (typeof LATE_RECORDS)[number],
): Promise<void> {
  const { set, open, cardHeight, statusVisible } = await openCardChat(page);
  const requestId = `late ${name}`;
  const narration = {
    id: `thinking:${turn}`,
    turnId: turn,
    author: "agent",
    kind: "thinking",
    itemType: "commentary",
    time: "10:01",
    body: "",
    items: [paragraphs(2)],
    itemIds: [`${turn}:narration:0`],
    itemCreatedAt: ["2026-08-19T10:01:00.000Z"],
    streaming: true,
  };
  const waiting = [...history, narration];
  const plain = { ...question, question: `${confirm.title}\n\n${paragraphs(6)}` };
  const prompt = {
    type: "prompt",
    requestId,
    agentId: "chief",
    threadId: "thread-chief",
    turnId: turn,
    questions: [plain],
  };
  const promptUiBlock = { version: 1, blockId: requestId, spec, state: { status: "pending" } };
  await open(requestId, spec);
  await set({ activeTurnId: null, messages: history, prompt: undefined, promptUiBlock: undefined });
  await page.waitForTimeout(2_000);
  if (opensPlain) {
    await set({ messages: waiting, prompt, promptUiBlock: undefined });
    await page.waitForTimeout(CARD_WAIT_MS);
  }
  await set({ messages: waiting, prompt, promptUiBlock });
  await page.waitForTimeout(CARD_WAIT_MS);
  await scrollToLatest(page);
  const roomBefore = await page
    .locator(".agent-activity-slot")
    .evaluate((slot) => Number.parseInt(slot instanceof HTMLElement ? slot.style.marginBottom : "", 10) || 0);
  const before = await cardHeight();
  await record(page, "ask");
  await page.getByRole("button", { name: "Open the epic", exact: true }).click({ delay: press });
  await page.waitForTimeout(150);
  const lost = before - (await cardHeight());
  await set({ messages: waiting, prompt: undefined, promptUiBlock: undefined });
  await page.waitForTimeout(LATE_RECORD_MS);
  const answeredRecord = {
    id: `question-prompt:${turn}:${requestId}`,
    turnId: turn,
    author: "agent",
    body: "",
    time: "10:02",
    createdAt: "2026-08-19T10:02:00.000Z",
    kind: "question",
    itemType: "question_prompt",
    questionPrompt: { requestId, questions: [plain], resolution: { status: "answered", responses: {} } },
    uiBlock: { ...promptUiBlock, state: { status: "answered", response: { actionId: "open" }, outcome: "Open" } },
  };
  await set({ messages: [...waiting, answeredRecord] });
  await page.waitForTimeout(800);
  const beforeNote = await latestSample(page);
  const rowsHeight = () => page.locator(CHAT_AREA).evaluate((element) => element.scrollHeight);
  const rowsBefore = (await rowsHeight()) - beforeNote.room;
  const note = {
    ...answerMessages(turn, answered(0, "Done."))[0],
    id: `${turn}:note`,
    streaming: false,
    createdAt: "2026-08-19T10:03:00.000Z",
  };
  await set({ messages: [...waiting, answeredRecord, note] });
  await page.waitForTimeout(FRAME_WAIT_MS);
  await waitForSlide(page);
  const samples = await recorded(page);
  const afterNote = last(samples);
  const noteHeight = (await rowsHeight()) - afterNote.room - rowsBefore;
  const expectedMove = Math.max(0, noteHeight - beforeNote.room);
  check(
    `New text after an answered card (${name}) uses the room before it moves the chat`,
    noteHeight > 0 &&
      Math.abs(afterNote.room - Math.max(0, beforeNote.room - noteHeight)) <= 1 &&
      Math.abs((beforeNote.top ?? Number.NaN) - (afterNote.top ?? Number.NaN) - expectedMove) <= 1,
    { noteHeight, expectedMove, beforeNote, afterNote },
  );
  check(
    `A late record of an answered card (${name}) moves the text only by the height over the limit`,
    movedDown(samples) <= Math.max(0, lost - ROOM_LIMIT) + 1 &&
      last(samples).top !== null &&
      beforeNote.room > 0 &&
      opensPlain === roomBefore > 0 &&
      (await statusVisible()),
    { lost, roomBefore, movedDown: movedDown(samples), after: last(samples) },
  );
  await roomCloses(page);
}

const roomNow = () => {
  const tail =
    document.querySelector<HTMLElement>(".agent-thread-scroll > .agent-thread-body") ??
    document.querySelector<HTMLElement>(".agent-thread-scroll .virtual-chat-list-static") ??
    document.querySelector<HTMLElement>(".agent-activity-slot");
  return Number.parseInt(tail?.style.marginBottom ?? "", 10) || 0;
};

async function roomCloses(page: Page): Promise<void> {
  await page.waitForFunction(`(${roomNow})() === 0`, undefined, { timeout: ROOM_CLOSES_WITHIN_MS });
  await page.waitForTimeout(FRAME_WAIT_MS);
}

const CLOSED_STEPS = [
  {
    name: "Chat",
    story: CHAT,
    area: CHAT_AREA,
    args: (frame: Frame) => ({
      activeTurnId: "closed",
      responseStyle: "classic",
      messages: chatMessages("closed", frame),
      unreadCount: 0,
    }),
  },
  {
    name: "Side thread",
    story: THREAD,
    area: THREAD_AREA,
    args: (frame: Frame) => ({
      messages: [...history, ...answerMessages("thread", frame)],
      steps: Array.from({ length: frame.steps }, (_, index) => ({
        id: `s-${index}`,
        kind: "thinking",
        text: `Reading part ${index + 1}`,
      })),
      answerId: frame.answer === null ? null : "thread:assistant",
      running: true,
      stepsOpen: false,
    }),
  },
  {
    name: "Channel",
    story: CHANNEL,
    area: CHAT_AREA,
    args: (frame: Frame) => ({ messages: [...history, ...answerMessages("channel", frame)], unreadCount: 0 }),
  },
] as const;

async function checkClosedSteps(page: Page, { name, story, area, args }: (typeof CLOSED_STEPS)[number]): Promise<void> {
  await openStory(page, story, area, false);
  const show = async (frame: Frame) => {
    await updateStoryArgs(page, story, args(frame));
    await page.waitForTimeout(FRAME_WAIT_MS);
  };
  const text = paragraphs(5);
  const gap = () =>
    page.locator(area).evaluate((scroll) => {
      const status = scroll.querySelector(".agent-activity-entry");
      return status ? Math.round(scroll.getBoundingClientRect().bottom - status.getBoundingClientRect().bottom) : null;
    });
  if (story === CHAT) await updateStoryArgs(page, CHAT, { activeTurnId: null, messages: history, unreadCount: 0 });
  do await show(working(2));
  while ((await page.locator('[data-chat-search-message="history-29"]').count()) === 0);
  await scrollToLatest(page, area);
  const usualGap = await gap();
  const rounds: { held: number; gap: number | null }[] = [];
  for (const steps of [3, 5]) {
    await show(answered(steps, text));
    await show(working(steps + 1, [text]));
    const held = await page.evaluate(roomNow);
    await roomCloses(page);
    rounds.push({ held, gap: await gap() });
  }
  check(
    `${name}: with closed steps, the empty room closes while the agent works`,
    usualGap !== null && rounds.every((round) => round.held > 0 && round.gap === usualGap),
    { usualGap, rounds },
  );

  await show(answered(7, text));
  await page.locator(area).hover();
  await updateStoryArgs(page, story, args(working(8, [text])));
  await page.waitForFunction(`(${roomNow})() > 0`);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(FRAME_WAIT_MS);
  await record(page, "ask", area);
  await page.waitForTimeout(READER_WAIT_MS);
  const samples = await recorded(page);
  const tops = new Set(samples.map(({ top }) => top));
  await scrollToLatest(page, area);
  await roomCloses(page);
  check(
    `${name}: the empty room moves no text for a reader who scrolled up, and closes at the end`,
    last(samples).room > 0 && tops.size === 1 && !tops.has(null) && (await gap()) === usualGap,
    { room: last(samples).room, tops: [...tops], gap: await gap() },
  );
}

async function checkLongReply(page: Page, { name, story, area, args }: (typeof CLOSED_STEPS)[number]): Promise<void> {
  await openStory(page, story, area, false);
  const show = async (count: number, streaming: boolean) => {
    const shown = args(answered(2, `${paragraphs(count)}\n\n`));
    const messages = shown.messages.map((message) =>
      message.id.endsWith(":assistant") ? { ...message, streaming } : message,
    );
    await updateStoryArgs(page, story, {
      ...shown,
      messages,
      ...(streaming ? {} : { activeTurnId: null, running: false }),
    });
    await page.waitForTimeout(FRAME_WAIT_MS * 2);
  };
  const reply = page.locator(`${area} [data-chat-search-message$=":assistant"]`);
  const drawn = async () => (await reply.innerText()).split(paragraph).length - 1;
  const drawnUpTo = async (count: number) => {
    const deadline = Date.now() + ROOM_CLOSES_WITHIN_MS;
    while (Date.now() < deadline && (await drawn()) !== count) await page.waitForTimeout(100);
    return drawn();
  };
  const press = (button: string) => reply.getByRole("button", { name: button, exact: true }).click();
  if (story === CHAT) await updateStoryArgs(page, CHAT, { activeTurnId: null, messages: history, unreadCount: 0 });
  do await show(100, true);
  while ((await reply.count()) === 0);
  const short = await drawnUpTo(100);
  await show(200, true);
  const held = await drawn();
  await show(400, true);
  const grown = await drawn();
  const working = await page.locator(`${area} .agent-activity-entry`).isVisible();
  await show(400, false);
  const ended = await drawn();
  await press("Show full message");
  const opened = await drawnUpTo(400);
  await press("Show less");
  const folded = await drawnUpTo(held);
  await show(420, true);
  await press("Show full message");
  const openedLive = await drawnUpTo(420);
  await show(440, true);
  const grownOpen = await drawnUpTo(440);
  await show(440, false);
  const endedOpen = await drawnUpTo(440);
  check(
    `${name}: a very long reply stops at its start while the agent writes, and opens in full on request`,
    short === 100 &&
      held > 100 &&
      held < 200 &&
      [grown, ended, folded].every((count) => count === held) &&
      working &&
      opened === 400 &&
      openedLive === 420 &&
      grownOpen === 440 &&
      endedOpen === 440,
    { short, held, grown, working, ended, opened, folded, openedLive, grownOpen, endedOpen },
  );
}

interface CutBlock {
  name: string;
  source: string;
  body: (source: string) => string;
  button: string;
  copy?: string;
}
const longLines = (line: (index: number) => string) =>
  Array.from({ length: 900 }, (_, index) => line(index)).join("\n");
const CUT_BLOCKS: CutBlock[] = [
  {
    name: "code block",
    source: longLines((index) => `value_${index} = compute(${index}, "the plan")`),
    body: (source: string) => `Run this:\n\n\`\`\`python\n${source}\n\`\`\`\n\nThat is all.`,
    button: "Copy code",
  },
  {
    name: "table",
    source: `| Name | Note |\n| --- | --- |\n${longLines((index) => `| row ${index} | text for row ${index} |`)}`,
    body: (source: string) => `The list:\n\n${source}\n\nThat is all.`,
    button: "Copy as Markdown",
  },
  {
    name: "table as CSV",
    source: `| Name | Note | Text |\n| --- | --- | --- |\n${longLines((index) => `| row ${index} | ${["-", "> 90%", "1. Setup"][index % 3]} | text for row ${index} |`)}`,
    body: (source: string) => `The list:\n\n${source}\n\nThat is all.`,
    button: "Copy as CSV",
    copy: `Name,Note,Text\n${longLines((index) => `row ${index},${["-", "> 90%", "1. Setup"][index % 3]},text for row ${index}`)}`,
  },
  {
    name: "Markdown block with a closed inner block",
    source: `# Guide\n\n\`\`\`js\nrun();\n\`\`\`\n\n${longLines((index) => `Line ${index} of the guide text.`)}`,
    body: (source: string) => `Save this:\n\n\`\`\`markdown\n${source}\n\`\`\`\n\nThat is all.`,
    button: "Copy code",
  },
];

async function checkCutBlock(page: Page, { name, source, body, button, copy = source }: CutBlock): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => document.body.setAttribute("data-copied", text) },
    });
  });
  await openStory(page, CHAT);
  const reply = page.locator('[data-chat-search-message="cut:assistant"]');
  const show = async (streaming: boolean) => {
    const [message] = answerMessages("cut", answered(0, body(source)));
    await updateStoryArgs(page, CHAT, {
      activeTurnId: streaming ? "cut" : null,
      responseStyle: "classic",
      messages: [{ ...message, streaming }],
      unreadCount: 0,
    });
    await page.waitForTimeout(FRAME_WAIT_MS);
  };
  await show(true);
  await reply.getByRole("button", { name: "Show full message", exact: true }).waitFor();
  await show(false);
  await reply.getByRole("button", { name: button, exact: true }).click();
  await page.waitForFunction(() => document.body.hasAttribute("data-copied"));
  const copied = (await page.locator("body").getAttribute("data-copied")) ?? "";
  const held = await reply.getByRole("button", { name: "Show full message", exact: true }).isVisible();
  check(`A ${name} that a very long reply cuts copies in full`, held && copied.trimEnd() === copy, {
    held,
    expected: copy.length,
    copied: copied.length,
  });
}

async function checkPages(page: Page): Promise<void> {
  await openStory(page, CHAT);
  const slot = page.locator(".agent-activity-slot");
  const show = async (loaded: typeof history, steps: number) => {
    const turn = "page";
    await updateStoryArgs(page, CHAT, {
      activeTurnId: turn,
      responseStyle: "classic",
      messages: [...loaded, ...chatMessages(turn, working(steps)).slice(history.length)],
      unreadCount: 0,
    });
    await slot.getByText(`Reading part ${steps}`, { exact: true }).first().waitFor();
    await page.waitForTimeout(FRAME_WAIT_MS);
  };
  await show(history, 12);
  await scrollToLatest(page);
  await page.waitForTimeout(FRAME_WAIT_MS);
  await record(page, "ask");
  await show(history.slice(-9), 13);
  await waitForSlide(page);
  let samples = await recorded(page);
  check("A shorter page of messages leaves no empty room", last(samples).room === 0 && last(samples).below <= 1, {
    after: last(samples),
  });

  await page.setViewportSize({ width: 480, height: 820 });
  await show(longHistory, 12);
  await scrollToLatest(page);
  await page.waitForTimeout(FRAME_WAIT_MS);
  await record(page, "ask");
  for (const width of [600, 780, 940, 1100]) {
    await page.setViewportSize({ width, height: 820 });
    await page.waitForTimeout(FRAME_WAIT_MS);
  }
  await page.waitForTimeout(FRAME_WAIT_MS);
  samples = await recorded(page);
  check(
    "A wider window leaves no empty room in a long chat",
    samples.every(({ room }) => room === 0),
    {
      largestRoom: Math.max(...samples.map(({ room }) => room)),
      after: last(samples),
    },
  );
}

async function checkThread(page: Page): Promise<void> {
  await openStory(page, THREAD);
  const set = (frame: Frame) =>
    updateStoryArgs(page, THREAD, {
      messages: [...history, ...answerMessages("thread", frame)],
      steps: [
        ...Array.from({ length: frame.steps }, (_, index) => ({
          id: `s-${index}`,
          kind: "thinking",
          text: `Reading part ${index + 1}`,
        })),
        ...frame.notes.map((text, index) => ({ id: `n-${index}`, kind: "thinking", text })),
      ],
      answerId: frame.answer === null ? null : "thread:assistant",
      running: true,
    });
  const steps = page.locator(".virtual-chat-row-activity .agent-activity-steps");
  do {
    await set(working(2));
    await page.waitForTimeout(FRAME_WAIT_MS);
  } while ((await page.locator('[data-chat-search-message="history-29"]').count()) === 0);
  await page.waitForTimeout(FRAME_WAIT_MS);
  await record(page, "ask");
  for (const frame of TURN) {
    await set(frame);
    await steps.waitFor({ state: frame.answer === null ? "attached" : "detached" });
    await page.waitForTimeout(TURN_STEP_WAIT_MS);
  }
  await page.waitForTimeout(FRAME_WAIT_MS);
  const samples = await recorded(page);
  const seen = samples.some(({ top }) => top !== null);
  check("Side thread: the text stays while steps and answers replace each other", movedDown(samples) <= 1 && seen, {
    movedDown: movedDown(samples),
    frames: samples.length,
    seen,
  });

  const approval = {
    requestId: "thread-approval",
    agentId: "chief",
    threadId: "thread-steps",
    turnId: "thread-steps-turn",
    kind: "command",
    command: "bun run release:notes",
    cwd: null,
    reason: null,
    grantRoot: null,
    permissions: null,
  };
  await updateStoryArgs(page, THREAD, { running: false, steps: [], answerId: "thread:assistant" });
  await page.waitForTimeout(2_000);
  await updateStoryArgs(page, THREAD, { approval, running: true });
  await page.waitForTimeout(CARD_WAIT_MS);
  await scrollToLatest(page);
  await record(page, "ask");
  await page
    .locator('.ui-block-card[data-status="pending"]')
    .getByRole("button", { name: "Allow", exact: true })
    .click();
  await updateStoryArgs(page, THREAD, { approval: undefined });
  await page.waitForTimeout(CARD_WAIT_MS);
  const answeredSamples = await recorded(page);
  check(
    "Side thread: an answered approval card keeps the text in place",
    movedDown(answeredSamples) <= 1 && last(answeredSamples).room > 0 && last(answeredSamples).top !== null,
    { movedDown: movedDown(answeredSamples), after: last(answeredSamples) },
  );
}

async function checkThreadQueue(page: Page): Promise<void> {
  await openStory(page, THREAD);
  const approval = {
    requestId: "queue-approval",
    agentId: "chief",
    threadId: "thread-steps",
    turnId: "thread-steps-turn",
    kind: "command",
    command: "bun run publish",
    cwd: null,
    reason: null,
    grantRoot: null,
    permissions: null,
  };
  await updateStoryArgs(page, THREAD, { messages: history, approval });
  await page.waitForTimeout(CARD_WAIT_MS);
  await scrollToLatest(page, THREAD_AREA);
  const queued = ["First note", "Second note", "Third note"].map((text) => ({
    deliveryId: text,
    text,
    createdAt: "2026-08-19T10:01:00.000Z",
  }));
  for (const count of [1, 2, 3]) {
    await updateStoryArgs(page, THREAD, { queued: queued.slice(0, count) });
    await page.waitForTimeout(FRAME_WAIT_MS);
  }
  const view = await page.locator(THREAD_AREA).boundingBox();
  const sent = await page.locator(`${THREAD_AREA} .agent-thread-queued`).boundingBox();
  check(
    "Side thread: messages sent while a card waits come into view",
    view !== null && sent !== null && sent.y + sent.height <= view.y + view.height,
    { view, sent },
  );
}

async function checkOldThreadCard(page: Page): Promise<void> {
  await openStory(page, THREAD_QUESTION, THREAD_AREA, false);
  const suggestion = threadMessage("old-card", "system", "Suggested an app", {
    turnId: "earlier-7",
    source: "system",
    itemType: "marketplace-suggestion:notion",
  });
  await showThread(page, { messages: [...threadHistory, suggestion] });
  await page.locator(`${THREAD_AREA} ${OPEN_CARD}`).waitFor();
  await page.waitForTimeout(CARD_WAIT_MS);
  await scrollToLatest(page, THREAD_AREA);
  const below: number[] = [];
  for (const length of [1, 4, 9]) {
    const reply = threadMessage("reply", "assistant", paragraphs(length), {});
    await showThread(page, { messages: [...threadHistory, suggestion, reply] });
    await page.waitForTimeout(FRAME_WAIT_MS);
    below.push(
      await page
        .locator(THREAD_AREA)
        .evaluate((element) => Math.round(element.scrollHeight - element.clientHeight - element.scrollTop)),
    );
  }
  check(
    "Side thread: the chat follows a reply below an old card that has no answer",
    below.every((distance) => distance <= 1),
    { below },
  );
}

async function checkThreadDiagram(page: Page): Promise<void> {
  await openStory(page, THREAD);
  const diagram = ["```mermaid", "flowchart TD", ...[1, 2, 3, 4, 5].map((n) => `  A${n} --> A${n + 1}`), "```"].join(
    "\n",
  );
  const loaded = history.map((message) =>
    message.id === "history-29" ? { ...message, body: `${diagram}\n\n${paragraph}` } : message,
  );
  const show = (steps: number, answer: string | null, running: boolean) =>
    updateStoryArgs(page, THREAD, {
      messages: [...loaded, ...answerMessages("thread", { steps, notes: [], answer })],
      steps: Array.from({ length: steps }, (_, index) => ({
        id: `s-${index}`,
        kind: "thinking",
        text: `Part ${index}`,
      })),
      answerId: answer === null ? null : "thread:assistant",
      running,
    });
  await show(1, null, true);
  const drawn = await page.locator(`${THREAD_AREA} [data-preview-kind="mermaid"] img`).elementHandle();
  assert.ok(drawn, "The diagram is missing.");
  await page.waitForTimeout(CARD_WAIT_MS);
  await scrollToLatest(page, THREAD_AREA);
  await record(page, "ask", THREAD_AREA);
  await show(1, "Yes.", true);
  await page.waitForTimeout(FRAME_WAIT_MS);
  await show(1, "Yes. The plan is ready.", true);
  await show(1, "Yes. The plan is ready.", false);
  await page.waitForTimeout(CARD_WAIT_MS);
  const samples = await recorded(page);
  const keptDiagram = await drawn.evaluate((image) => image.isConnected);
  check(
    "Side thread: a turn end keeps a finished diagram and stays at the latest message",
    keptDiagram && last(samples).below <= 1,
    { keptDiagram, frames: samples.length, after: last(samples) },
  );
}

async function checkThreadReader(page: Page): Promise<void> {
  await openStory(page, THREAD, THREAD_AREA);
  const show = async (status: "running" | "completed") => {
    const subagents = {
      id: "subagents",
      turnId: "subagents",
      author: "agent",
      kind: "subagents",
      time: "10:00",
      body: "Subagents",
      subagents: Array.from({ length: 3 }, (_, index) => ({
        id: `subagent-${index}`,
        title: `Check part ${index + 1}`,
        agentType: null,
        prompt: null,
        status,
        startedAt: "2026-08-19T10:00:00.000Z",
        endedAt: status === "running" ? null : "2026-08-19T10:01:00.000Z",
        steps: [],
        error: null,
      })),
    };
    await updateStoryArgs(page, THREAD, {
      messages: [...history.slice(0, 10), subagents, ...history.slice(10)],
      steps: [],
      answerId: null,
      running: false,
    });
    await page.waitForTimeout(FRAME_WAIT_MS);
  };
  const list = page.locator(".subagents-group-header");
  const listBottom = () =>
    page.locator(".subagents-group").evaluate((group) => Math.round(group.getBoundingClientRect().bottom));
  for (const place of ["below the list", "near the end"]) {
    do {
      await show("running");
    } while ((await list.count()) === 0);
    await scrollToLatest(page, THREAD_AREA);
    if (place === "near the end") await page.mouse.wheel(0, -100);
    else
      while ((await listBottom()) < -300) {
        await page.mouse.wheel(0, -100);
        await page.waitForTimeout(100);
      }
    await page.waitForTimeout(FRAME_WAIT_MS);
    const read = await page.evaluate((area) => {
      const top = document.querySelector(area)?.getBoundingClientRect().top ?? 0;
      const messages = document.querySelectorAll<HTMLElement>(`${area} [data-chat-search-message]`);
      return [...messages].find((message) => message.getBoundingClientRect().top > top)?.dataset.chatSearchMessage;
    }, THREAD_AREA);
    assert.ok(read, "No message is in view.");
    await record(page, read, THREAD_AREA);
    await show("completed");
    const samples = await recorded(page);
    const tops = new Set(samples.map(({ top }) => top));
    const closed = (await list.getAttribute("aria-expanded")) === "false";
    check(
      `Side thread: a reader ${place} keeps the place when the subagent list closes`,
      closed && tops.size === 1 && !tops.has(null),
      { closed, tops: [...tops] },
    );
  }
}

const subagentCard = (turnId: string, count: number) => ({
  id: `${turnId}:subagents`,
  turnId,
  author: "agent",
  kind: "subagents",
  time: "10:01",
  body: "Subagents",
  subagents: Array.from({ length: count }, (_, index) => ({
    id: `subagent-${index}`,
    title: `Check part ${index + 1}`,
    agentType: null,
    prompt: null,
    status: "running",
    startedAt: "2026-08-19T10:00:00.000Z",
    endedAt: null,
    steps: [],
    error: null,
  })),
});
const notesOf = (count: number) => Array.from({ length: count }, (_, index) => `${paragraph} ${index}`);
const cardAnchor = ":is(.subagents-group[data-running])";

async function checkRunningSubagents(page: Page, length: number): Promise<void> {
  await openStory(page, CHAT);
  const turnId = `subagents-${length}`;
  const loaded = chatHistory(length);
  const show = async (notes: string[], subagents: number, answer: string | null = null, written = notes.length) => {
    const working = chatMessages(turnId, { steps: 2, notes, answer: null, written }, loaded);
    const reply = answer === null ? [] : answerMessages(turnId, answered(2, answer));
    await updateStoryArgs(page, CHAT, {
      activeTurnId: turnId,
      responseStyle: "natural",
      unreadCount: 0,
      messages: [
        ...working,
        subagentCard(turnId, subagents),
        ...reply.map((message) => ({ ...message, streaming: false })),
      ],
    });
    await page.waitForTimeout(FRAME_WAIT_MS);
  };
  const running = page.locator(".subagents-group[data-running]");
  const noteAnchor = ":is(.virtual-chat-row:has(+ .virtual-chat-row [data-running]) [data-chat-search-message])";
  do {
    await show(notesOf(1), 2);
  } while ((await running.count()) === 0);
  await scrollToLatest(page);
  await roomCloses(page);
  await record(page, cardAnchor);
  for (const count of [2, 3, 4]) await show(notesOf(count), 2);
  const samples = await recorded(page);
  const tops = samples.flatMap(({ top }) => (top === null ? [] : [top]));
  const shownNotes = await page
    .locator(".virtual-chat-row")
    .getByText(new RegExp(`^${paragraph} [0-3]$`))
    .count();
  check(
    `${length} messages: the running subagents card stays in place when the agent writes`,
    shownNotes === 4 && tops.length > 0 && Math.max(...tops) - Math.min(...tops) <= 1,
    { shownNotes, tops: [...new Set(tops)], frames: tops.length },
  );
  const cardTop = async () => Math.round((await running.boundingBox())?.y ?? 0);
  const noteTop = async () => Math.round((await page.locator(noteAnchor).boundingBox())?.y ?? 0);
  const gap = (await cardTop()) - (await noteTop());
  const distances: number[] = [];
  for (const answer of [null, paragraph]) {
    await record(page, cardAnchor);
    await show(notesOf(4), 4, answer);
    const card = await recorded(page);
    distances.push(movedDown(card));
    distances.push(Math.abs((await cardTop()) - (await noteTop()) - gap));
  }
  check(
    `${length} messages: the running subagents card goes up with the text when it grows or an answer comes below it`,
    distances.every((distance) => distance <= 1),
    { distances },
  );

  await show(notesOf(4), 4);
  await record(page, cardAnchor);
  const streamed = page.locator(".agent-activity-slot").getByText(/ [4-6]$/);
  for (const count of [5, 6, 7]) {
    await show(notesOf(count), 4, null, count - 1);
    await streamed.waitFor();
    await show(notesOf(count), 4);
    await streamed.waitFor({ state: "detached" });
  }
  await page.waitForTimeout(FRAME_WAIT_MS);
  const streaming = await recorded(page);
  check(
    `${length} messages: the running subagents card does not go down when a message leaves the open steps`,
    movedDown(streaming) <= 1,
    { movedDown: movedDown(streaming), after: last(streaming) },
  );
  await page.getByRole("button", { name: "Hide steps", exact: true }).last().click();
  await page.waitForTimeout(FRAME_WAIT_MS);
  const hidden = await page.evaluate(roomNow);
  await show(notesOf(8), 4, null, 7);
  await show(notesOf(8), 4);
  const later = await page.evaluate(roomNow);
  check(
    `${length} messages: Hide steps leaves no empty room below the running subagents card`,
    last(streaming).room > 0 && hidden === 0 && later === 0,
    { before: last(streaming).room, hidden, later },
  );
}

async function checkThreadSubagents(page: Page): Promise<void> {
  await openStory(page, THREAD, THREAD_AREA);
  const turnId = "thread-subagents";
  const streamed = page.locator(`${THREAD_AREA} .agent-activity-steps`).getByText(/ [1-3]$/);
  const show = async (written: number, streaming: number) => {
    const note = (body: string, index: number) => ({
      id: `${turnId}:narration:${index}`,
      turnId,
      author: "agent",
      kind: "text",
      itemType: "commentary",
      time: "10:01",
      body,
    });
    const text = notesOf(streaming).slice(written);
    await updateStoryArgs(page, THREAD, {
      messages: [...history, ...notesOf(written).map(note), subagentCard(turnId, 3)],
      steps: [
        { id: "read", kind: "progress", text: "Reading" },
        ...text.map((body) => ({ id: "stream", kind: "thinking", text: body })),
      ],
      answerId: null,
      running: true,
    });
    await page.waitForTimeout(FRAME_WAIT_MS);
  };
  do {
    await show(1, 1);
  } while ((await page.locator(cardAnchor).count()) === 0);
  await scrollToLatest(page, THREAD_AREA);
  await record(page, cardAnchor, THREAD_AREA);
  for (const written of [1, 2, 3]) {
    await show(written, written + 1);
    await streamed.waitFor();
    await show(written + 1, written + 1);
    await streamed.waitFor({ state: "detached" });
  }
  await page.waitForTimeout(FRAME_WAIT_MS);
  const samples = await recorded(page);
  check(
    "Side thread: the running subagents card does not go down when a message leaves the open steps",
    movedDown(samples) <= 1,
    { movedDown: movedDown(samples), after: last(samples) },
  );
  await page.getByRole("button", { name: "Hide steps", exact: true }).last().click();
  await page.waitForTimeout(FRAME_WAIT_MS);
  const hidden = await page.evaluate(roomNow);
  check(
    "Side thread: Hide steps leaves no empty room below the running subagents card",
    last(samples).room > 0 && hidden === 0,
    { before: last(samples).room, hidden },
  );
}

const threadTurn = "thread-turn";
const threadMessage = <Fields>(id: string, author: string, text: string, fields: Fields) => ({
  id,
  turnId: threadTurn,
  author,
  text,
  status: "completed",
  createdAt: "2026-08-19T10:00:00.000Z",
  attachments: [],
  ...fields,
});
const threadHistory = Array.from({ length: 12 }, (_, index) =>
  index % 2 === 0
    ? threadMessage(`thread-${index}`, "user", `Question ${index}`, { turnId: `earlier-${index}` })
    : threadMessage(`thread-${index}`, "assistant", paragraphs(3), { turnId: `earlier-${index}` }),
);
const showThread = <Step>(page: Page, detail: Step) =>
  page.evaluate((shown) => {
    document.dispatchEvent(new CustomEvent("story:thread-question", { detail: shown }));
  }, detail);

async function checkThreadCards(page: Page): Promise<void> {
  await openStory(page, THREAD_QUESTION, THREAD_AREA, false);
  const suggestion = threadMessage("suggestion", "system", "Suggested an app", {
    turnId: "earlier-7",
    source: "system",
    itemType: "marketplace-suggestion:notion",
  });
  const loaded = [...threadHistory.slice(0, 8), suggestion, ...threadHistory.slice(8)];
  const text = threadMessage("note", "assistant", paragraphs(5), {});
  const worked = [
    ...loaded,
    { ...text, itemType: "commentary" },
    threadMessage("step", "assistant", "Reading", { itemType: "reasoning" }),
  ];
  const show = async <Step>(detail: Step) => {
    await showThread(page, detail);
    await page.waitForTimeout(FRAME_WAIT_MS);
  };
  const textBecomesStep = async () => {
    await show({ messages: [...loaded, text] });
    await show({ messages: worked });
    return page.evaluate(roomNow);
  };
  do await show({ messages: loaded });
  while ((await page.locator('[data-chat-search-message="thread-11"]').count()) === 0);
  await scrollToLatest(page, THREAD_AREA);
  const ignored = await page.locator(`${THREAD_AREA} .ui-block-card[data-status="pending"]`).count();
  const held = await textBecomesStep();
  await roomCloses(page);
  check("Side thread: an old card without an answer does not keep the empty room", ignored === 1 && held > 0, {
    ignored,
    held,
  });

  await textBecomesStep();
  const requestId = "waiting question";
  const questionPrompt = { requestId, questions: [question], resolution: null };
  await show({
    messages: [...worked, threadMessage("open", "assistant", "", { itemType: "question_prompt", questionPrompt })],
    prompt: {
      type: "prompt",
      requestId,
      agentId: "chief",
      threadId: "live-call-thread",
      turnId: threadTurn,
      questions: [question],
    },
  });
  await record(page, "thread-11", THREAD_AREA);
  await page.waitForTimeout(READER_WAIT_MS);
  const samples = await recorded(page);
  check(
    "Side thread: a card that waits for an answer does not move",
    movedDown(samples) <= 1 && last(samples).room > 0,
    {
      movedDown: movedDown(samples),
      after: last(samples),
    },
  );
}

async function checkThreadQuestion(page: Page): Promise<void> {
  await openStory(page, THREAD_QUESTION, THREAD_AREA);
  const turnId = threadTurn;
  const message = threadMessage;
  const loaded = threadHistory;
  const step = <Step>(detail: Step) => showThread(page, detail);
  const waitingCard = `${THREAD_AREA} :is(.ui-block-card[data-status="pending"], .question-prompt-bubble:not([data-state="done"]))`;
  for (const [name, spec] of [
    ["confirm card", confirm],
    ["question card", undefined],
  ] as const) {
    const requestId = `thread ${name}`;
    const prompt = {
      type: "prompt",
      requestId,
      agentId: "chief",
      threadId: "live-call-thread",
      turnId,
      questions: [question],
    };
    const promptUiBlock = spec && { version: 1, blockId: requestId, spec, state: { status: "pending" } };
    const questionPrompt = { requestId, questions: [question], resolution: null };
    const openRecord = message(`record ${name}`, "assistant", "", {
      itemType: "question_prompt",
      createdAt: "2026-08-19T10:01:00.000Z",
      questionPrompt,
      ...(promptUiBlock ? { uiBlock: promptUiBlock } : {}),
    });
    const closedRecord = {
      ...openRecord,
      questionPrompt: { ...questionPrompt, resolution: { status: "answered", responses: {} } },
      ...(promptUiBlock
        ? {
            uiBlock: {
              ...promptUiBlock,
              state: { status: "answered", response: { actionId: "open" }, outcome: "Open the epic" },
            },
          }
        : {}),
    };
    await step({ messages: loaded });
    await page.waitForTimeout(CARD_WAIT_MS);
    await step({ messages: [...loaded, openRecord], prompt, promptUiBlock });
    await page.locator(waitingCard).waitFor();
    await step({ messages: [...loaded, openRecord], prompt, promptUiBlock });
    await page.waitForTimeout(CARD_WAIT_MS);
    await scrollToLatest(page, THREAD_AREA);
    const before = await page.locator(waitingCard).evaluate((card) => card.clientHeight);
    await record(page, "thread-11", THREAD_AREA);
    await page
      .locator(waitingCard)
      .locator(spec ? "button:has-text('Open the epic')" : 'input[type="radio"][value="Launch"]')
      .click();
    await page.locator(waitingCard).waitFor({ state: "detached" });
    await page.evaluate((selector) => {
      const opened = new MutationObserver(() => {
        if (!document.querySelector(selector)) return;
        opened.disconnect();
        document.body.dataset.openedAgain = "";
      });
      delete document.body.dataset.openedAgain;
      opened.observe(document.body, { childList: true, subtree: true, attributes: true });
    }, waitingCard);
    await step({ messages: [...loaded, openRecord] });
    await page.waitForTimeout(700);
    await step({ messages: [...loaded, closedRecord] });
    await page.waitForTimeout(CARD_WAIT_MS);
    const samples = await recorded(page);
    const lost =
      before -
      (await page
        .locator(`${THREAD_AREA} :is(.ui-block-card, .question-prompt-bubble)`)
        .last()
        .evaluate((card) => card.clientHeight));
    const openedAgain = await page.evaluate(() => document.body.dataset.openedAgain !== undefined);
    check(
      `Side thread: an answered ${name} stays closed and keeps the text in place`,
      !openedAgain &&
        movedDown(samples) <= Math.max(0, lost - ROOM_LIMIT) + 1 &&
        last(samples).top !== null &&
        last(samples).room > 0,
      { openedAgain, lost, movedDown: movedDown(samples), after: last(samples) },
    );
  }
}

const browser = await chromium.launch({ channel: "chrome", args: ["--disable-smooth-scrolling"] });
try {
  const size = { viewport: { width: 1100, height: 820 } };
  const waiting: ((page: Page) => Promise<void>)[] = [
    (page) => checkChat(page, "classic"),
    (page) => checkChat(page, "natural"),
    checkThread,
    checkPages,
    checkCards,
    (page) => checkHeldCard(page, "classic"),
    (page) => checkHeldCard(page, "natural"),
    checkHeldThreadCard,
    checkSecondCard,
    checkThreadQueue,
    checkOldThreadCard,
    checkThreadQuestion,
    checkThreadReader,
    ...[history.length - 1, longHistory.length - 1].map(
      (length) => (page: Page) => checkRunningSubagents(page, length),
    ),
    checkThreadSubagents,
    checkThreadCards,
    checkThreadDiagram,
    ...CLOSED_STEPS.map((view) => (page: Page) => checkClosedSteps(page, view)),
    ...CLOSED_STEPS.map((view) => (page: Page) => checkLongReply(page, view)),
    ...CUT_BLOCKS.map((block) => (page: Page) => checkCutBlock(page, block)),
    ...LATE_RECORDS.map((record) => (page: Page) => checkLateRecord(page, record)),
  ];
  const runWaiting = async () => {
    for (let run = waiting.shift(); run; run = waiting.shift()) {
      const page = await browser.newPage(size);
      page.setDefaultTimeout(120_000);
      await run(page);
      await page.close();
    }
  };
  await Promise.all(Array.from({ length: PAGES_AT_ONCE }, runWaiting));
  report.passed = report.checks.length === 68 && report.checks.every(({ passed }) => passed);
} finally {
  await browser.close();
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
}
assert.ok(report.passed, "The chat moved. See report.json.");
