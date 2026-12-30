import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AgentEvent, ConversationMessage, ConversationPage, OpenBotDesktopApi } from "@openbot/contracts/ipc";
import { translateFor } from "@openbot/i18n";
import { type Browser, chromium, type Locator, type Page } from "playwright-core";
import { argument } from "./script-arguments";

const OUT = resolve(import.meta.dirname, "../.openbot-build/chat-scroll-streaming-e2e");
const SCROLL = ".conversation-scroll";
const AGENT_COMPOSER = ".composer [contenteditable='true']";
const REPLY = '[data-chat-search-message="reading-history-reply"]';

interface StoryCase {
  id: string;
  anchor?: string;
}

const STORIES: StoryCase[] = [
  { id: "conversation-conversation--streaming-while-reading-history", anchor: REPLY },
  { id: "conversation-conversation--streaming-while-reading-long-history", anchor: REPLY },
  {
    id: "conversation-conversation--reply-burst-while-reading-history",
  },
  {
    id: "conversation-conversation--reply-burst-while-reading-long-history",
  },
  { id: "conversation-channel--streaming-while-reading-history", anchor: REPLY },
  { id: "conversation-channel--streaming-while-reading-long-history", anchor: REPLY },
  { id: "conversation-channel--reply-burst-while-reading-history" },
  { id: "conversation-channel--reply-burst-while-reading-long-history" },
];
const LIVE_CALL_STORIES = [
  "conversation-conversation--gpt-live-voice-call",
  "conversation-conversation--gemini-live-voice-call",
];
const DESKTOP_LIVE_STORY = "app--server-rail-view";
const WEB_LIVE_STORY = "web-workspace--long-conversation";
const LIVE_WAIT_MS = 5_000;
const LIVE_OPEN_WAIT_MS = 30_000;
const LIVE_CHECK_MS = 25_000;
const english = translateFor("en");
const GROWTH = 400;
const TOLERANCE = 2;
const storybook = argument("storybook");
assert.ok(storybook, "Pass --storybook=<url> with the URL that `bun run storybook:static` reports.");
const filters = argument("stories")?.split(",");

interface Position {
  scrollTop: number;
  scrollHeight: number;
  distanceFromBottom: number;
  anchorTop: number;
}

interface HoldResult {
  before: Position;
  after: Position;
  scrollTopMoved: number;
  anchorMoved: number;
}

interface FocusedRowResult {
  index: number;
  keptWhileFollowing: boolean;
  keptAfterWindowBlur: boolean;
  removedAfterFocusMoves: boolean;
}

interface StoryResult {
  follows?: Position;
  followsAfterSidewaysSwipe?: Position;
  staysAtBottom?: Awaited<ReturnType<typeof measureFollowing>>;
  shortScrollUp?: HoldResult;
  longScrollUp?: HoldResult;
  followsAgain?: Position;
  arrowKeyScrollUp?: HoldResult;
  followsBeforeRailJump?: Position;
  railJump?: HoldResult;
  newMessageCounts?: number[];
  followsAfterJump?: Position;
  followsAfterSend?: Position;
  followsAfterFocusReturn?: Position;
  focusAbove?: HoldResult;
  liveCall?: LiveCallStep[];
  focusedRow?: FocusedRowResult;
  error?: string;
}

interface LiveCallStep {
  name: string;
  distanceFromBottom: number;
  scrollTopMoved: number;
}

interface LiveRead {
  agentId: string;
  kind: "latest" | "older" | "around";
  limit: number | null;
  fromHost: boolean;
}

interface LiveSource {
  agentId: string;
  older: ConversationPage | null;
  latest: ConversationPage | null;
  host: ConversationPage | null;
  around: ConversationPage | null;
  fails: boolean;
  newest: number;
  olderLags: boolean;
  reads: LiveRead[];
  emit: (event: AgentEvent) => void;
}

interface LiveBench {
  agentIds: { open: string; other: string };
  agentNames: { open: string; other: string };
  answer:
    | ((read: {
        agentId: string;
        before?: string;
        around?: string;
        fromHost: boolean;
      }) => Promise<ConversationPage> | null)
    | null;
  emit: (event: AgentEvent) => void;
  idle: () => Promise<void>;
}

declare global {
  var liveSource: LiveSource;
  var liveBench: LiveBench;
  interface Window {
    openbot: OpenBotDesktopApi;
  }
}

interface LiveCheck {
  name: string;
  passed: boolean;
  detail?: unknown;
  error?: string;
}

interface Report {
  stories: Record<string, StoryResult>;
  liveText: Record<string, LiveCheck[]>;
  passed: boolean;
}

const report: Report = { stories: {}, liveText: {}, passed: false };

function position(page: Page, story: StoryCase, anchorIndex?: string): Promise<Position> {
  return page.evaluate(
    ({ scrollSelector, anchor, index }) => {
      const scroll = document.querySelector<HTMLElement>(scrollSelector);
      if (!scroll) throw new Error("The conversation is missing.");
      const row = anchor
        ? document.querySelector<HTMLElement>(anchor)
        : index !== undefined
          ? scroll.querySelector<HTMLElement>(`[data-index="${index}"]`)
          : null;
      return {
        scrollTop: scroll.scrollTop,
        scrollHeight: scroll.scrollHeight,
        distanceFromBottom: scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight,
        anchorTop: row ? row.getBoundingClientRect().top - scroll.getBoundingClientRect().top : Number.NaN,
      };
    },
    { scrollSelector: SCROLL, anchor: story.anchor, index: anchorIndex },
  );
}

function topRowIndex(page: Page): Promise<string | undefined> {
  return page.evaluate((scrollSelector) => {
    const scroll = document.querySelector<HTMLElement>(scrollSelector);
    if (!scroll) throw new Error("The conversation is missing.");
    const top = scroll.getBoundingClientRect().top;
    const rows = [...scroll.querySelectorAll<HTMLElement>("[data-index]")];
    return rows.find((row) => row.getBoundingClientRect().bottom > top)?.dataset.index;
  }, SCROLL);
}

async function waitForGrowth(page: Page, story: StoryCase): Promise<void> {
  const from = (await position(page, story)).scrollHeight;
  await page.waitForFunction(
    ([scrollSelector, height, growth]) =>
      (document.querySelector(scrollSelector)?.scrollHeight ?? 0) >= height + growth,
    [SCROLL, from, GROWTH] as const,
  );
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined)))),
  );
}

async function scrollWith(page: Page, up: boolean, input: () => Promise<void>): Promise<void> {
  const from = await page.locator(SCROLL).evaluate((scroll) => scroll.scrollTop);
  await input();
  await page.waitForFunction(
    ({ scrollSelector, towardTop, from }) => {
      const scroll = document.querySelector<HTMLElement>(scrollSelector);
      if (!scroll) throw new Error("The conversation is missing.");
      return towardTop ? scroll.scrollTop < from : scroll.scrollTop > from;
    },
    { scrollSelector: SCROLL, towardTop: up, from },
  );
}

function wheel(page: Page, deltaY: number): Promise<void> {
  return scrollWith(page, deltaY < 0, () => page.mouse.wheel(0, deltaY));
}

async function longScrollUp(page: Page): Promise<void> {
  for (let step = 0; step < 8; step += 1) await wheel(page, -40);
}

async function holds(page: Page, story: StoryCase, scrollUp: () => Promise<void>): Promise<HoldResult> {
  await scrollUp();
  const anchorIndex = story.anchor ? undefined : await topRowIndex(page);
  const before = await position(page, story, anchorIndex);
  await waitForGrowth(page, story);
  const after = await position(page, story, anchorIndex);
  return {
    before,
    after,
    scrollTopMoved: after.scrollTop - before.scrollTop,
    anchorMoved: after.anchorTop - before.anchorTop,
  };
}

function assertHolds(story: string, name: string, hold: HoldResult): void {
  assert.ok(hold.after.distanceFromBottom > 80, `${story}: the chat went back to the bottom after ${name}.`);
  assert.ok(Math.abs(hold.scrollTopMoved) <= TOLERANCE, `${story}: the chat moved after ${name}.`);
  assert.ok(Math.abs(hold.anchorMoved) <= TOLERANCE, `${story}: the content moved after ${name}.`);
}

async function assertFollows(page: Page, story: StoryCase, name: string): Promise<Position> {
  await waitForGrowth(page, story);
  const result = await position(page, story);
  assert.ok(result.distanceFromBottom <= 80, `${story.id}: the chat does not follow ${name}.`);
  return result;
}

async function measureFollowing(page: Page, story: StoryCase) {
  const observation = await page.evaluate(
    async ({ selector, minimum }) => {
      const area = document.querySelector(selector);
      if (!area) throw new Error("The conversation is missing.");
      const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
      const read = () => {
        const { scrollHeight, scrollTop, clientHeight } = area;
        const row = Array.from(area.querySelectorAll("[data-index]")).at(-1);
        return {
          scrollHeight,
          scrollTop,
          clientHeight,
          gap: scrollHeight - clientHeight - scrollTop,
          lastIndex: row?.getAttribute("data-index"),
          rowHeight: row?.getBoundingClientRect().height,
          attached: area.isConnected,
        };
      };
      const first = read();
      const started = performance.now();
      let before = first;
      const start = first.scrollHeight;
      let largestDrop: { before: typeof before; after: typeof before } | undefined;
      let lost = false;
      let maxRemaining = 0;
      let minScrollTopDelta = 0;
      let samples = 1;
      let maxPaintedGap = 0;
      const list = area.querySelector(".virtual-chat-list");
      if (!list) throw new Error("The message list is missing.");
      const paints = new ResizeObserver(() => {
        maxPaintedGap = Math.max(read().gap, maxPaintedGap);
      });
      paints.observe(list);
      while (samples <= 1800) {
        await frame();
        samples++;
        const after = read();
        if (before.gap > 80 && after.gap > 80) lost = true;
        maxRemaining = Math.max(after.gap, maxRemaining);
        const delta = after.scrollTop - before.scrollTop;
        if (delta < minScrollTopDelta) {
          minScrollTopDelta = delta;
          largestDrop = { before, after };
        }
        before = after;
        if (after.scrollHeight - start >= minimum) break;
      }
      paints.disconnect();
      const current = document.querySelector(selector);
      return {
        start,
        end: area.scrollHeight,
        first,
        last: before,
        elapsed: Math.round(performance.now() - started),
        visibility: document.visibilityState,
        sameArea: current === area,
        currentHeight: current?.scrollHeight,
        lost,
        samples,
        maxRemaining,
        maxPaintedGap,
        minScrollTopDelta,
        largestDrop,
      };
    },
    { selector: SCROLL, minimum: GROWTH },
  );
  const { start, end, samples, maxRemaining, maxPaintedGap, minScrollTopDelta, lost } = observation;
  assert(
    end - start >= GROWTH && samples > 1,
    `Expected ${story.id} to grow by at least ${GROWTH} px. ${JSON.stringify(observation)}`,
  );
  assert(!lost, `Two frames in ${story.id} were more than 80 pixels from the latest message.`);
  assert(
    minScrollTopDelta >= -TOLERANCE,
    `The chat moved up ${-minScrollTopDelta} px in ${story.id}. ${JSON.stringify(observation.largestDrop)}`,
  );
  assert(
    maxPaintedGap <= TOLERANCE,
    `New content in ${story.id} pushed the end of the chat ${maxPaintedGap} px below the view before the chat followed it.`,
  );
  await page.waitForFunction(
    ({ selector, limit }) => {
      const area = document.querySelector(selector);
      return area && area.scrollHeight - area.scrollTop <= area.clientHeight + limit;
    },
    { selector: SCROLL, limit: TOLERANCE },
  );
  return { maxRemaining, maxPaintedGap, minScrollTopDelta, samples };
}

async function focusAbove(page: Page, preventScroll = false): Promise<void> {
  await page
    .locator(SCROLL)
    .first()
    .evaluate(async (area, stay) => {
      const ceiling = area.getBoundingClientRect().top - 200;
      const buttons = Array.from(area.querySelectorAll("button"));
      const target = buttons.findLast(
        (button) => button !== document.activeElement && button.getBoundingClientRect().bottom < ceiling,
      );
      if (!target) throw new Error("The test needs a button above the visible messages.");
      target.focus({ preventScroll: stay });
      for (let frame = 0; frame < 2; frame++) await new Promise<number>((resolve) => requestAnimationFrame(resolve));
    }, preventScroll);
}

async function railJump(page: Page): Promise<void> {
  await page
    .locator(SCROLL)
    .first()
    .evaluate(async (area) => {
      const sections = document.querySelectorAll<HTMLElement>(".chat-scroll-rail-link");
      const target = sections[sections.length - 5];
      if (!target) throw new Error("The test needs at least five sections on the rail.");
      target.click();
      let lastMovement = 0;
      let previous = area.scrollTop;
      for (let frame = 1; frame <= 1801; frame++) {
        await new Promise<number>((resolve) => requestAnimationFrame(resolve));
        const next = area.scrollTop;
        if (previous !== next) lastMovement = frame;
        if (frame - lastMovement >= 6) return;
        previous = next;
      }
      throw new Error("The chat continued to scroll after the rail jump.");
    });
}

async function newMessageCount(page: Page): Promise<number> {
  const label = await page.locator(".scroll-to-latest-count").textContent();
  return Number(label?.match(/\d+/)?.[0] ?? 0);
}

async function openStory(page: Page, story: StoryCase): Promise<void> {
  await page.goto(`${storybook}/iframe.html?id=${story.id}&viewMode=story`);
  const selector = `${SCROLL} ${story.anchor ?? '[data-chat-search-message^="reply-burst-"]'}`;
  const latest = page.locator(selector).last();
  await latest.waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const firstText = await latest.textContent();
  await page.waitForFunction(
    ({ selector, initial }) => {
      const replies = document.querySelectorAll(selector);
      const text = replies.item(replies.length - 1)?.textContent;
      return text && text !== initial;
    },
    { selector, initial: firstText },
  );
}

async function checkStory(page: Page, story: StoryCase, result: StoryResult): Promise<void> {
  await openStory(page, story);
  const box = await page.locator(SCROLL).boundingBox();
  assert.ok(box, `${story.id}: the conversation has no box.`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  result.follows = await assertFollows(page, story, "new content at the bottom");

  await page.mouse.wheel(-60, -1);
  result.followsAfterSidewaysSwipe = await assertFollows(page, story, "new content after a sideways swipe");

  result.staysAtBottom = await measureFollowing(page, story);
  result.shortScrollUp = await holds(page, story, () => wheel(page, -40));
  result.longScrollUp = await holds(page, story, () => longScrollUp(page));
  await page.screenshot({ path: resolve(OUT, `${story.id.replace("conversation-", "")}.png`) });
  assertHolds(story.id, "a short scroll up", result.shortScrollUp);
  assertHolds(story.id, "a long scroll up", result.longScrollUp);

  await wheel(page, 100_000);
  result.followsAgain = await assertFollows(page, story, "new content again at the bottom");

  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  result.arrowKeyScrollUp = await holds(page, story, () =>
    scrollWith(page, true, () => page.keyboard.press("ArrowUp")),
  );
  assertHolds(story.id, "a scroll up with the arrow key", result.arrowKeyScrollUp);

  if (story.anchor) return;
  const firstCount = await newMessageCount(page);
  await waitForGrowth(page, story);
  result.newMessageCounts = [firstCount, await newMessageCount(page)];
  assert.ok(firstCount > 0, `${story.id}: the jump button does not count the new messages.`);
  assert.ok(
    (result.newMessageCounts[1] ?? 0) > firstCount,
    `${story.id}: the jump button does not count the messages that arrived later.`,
  );
  await page.locator(".scroll-to-latest-button").click();
  result.followsAfterJump = await assertFollows(page, story, "new content after the jump to the latest message");

  await longScrollUp(page);
  await page.locator(AGENT_COMPOSER).click();
  await page.keyboard.type("Thanks, keep going.");
  await page.keyboard.press("Enter");
  result.followsAfterSend = await assertFollows(page, story, "new content after a send");

  await focusAbove(page, true);
  result.followsAfterFocusReturn = await assertFollows(page, story, "new content after a focus return");

  result.focusAbove = await holds(page, story, () => focusAbove(page));
  assertHolds(story.id, "a focus move up", result.focusAbove);
}

async function addLiveCallRows(page: Page, ...rows: string[]): Promise<void> {
  const from = await page
    .locator(SCROLL)
    .first()
    .evaluate((scroll) => scroll.scrollHeight);
  await page.evaluate((detail) => document.dispatchEvent(new CustomEvent("story:live-call-rows", { detail })), rows);
  await page.waitForFunction(({ selector, height }) => (document.querySelector(selector)?.scrollHeight ?? 0) > height, {
    selector: SCROLL,
    height: from,
  });
  await page
    .locator(SCROLL)
    .first()
    .evaluate(async (scroll) => {
      let still = 0;
      for (let previous = Number.NaN; still < 12; ) {
        await new Promise<number>((done) => requestAnimationFrame(done));
        still = previous === scroll.scrollTop ? still + 1 : 0;
        previous = scroll.scrollTop;
      }
    });
}

async function showLiveCallThread(page: Page, open: boolean): Promise<void> {
  await page.evaluate((detail) => document.dispatchEvent(new CustomEvent("story:live-call-thread", { detail })), open);
  await page.waitForFunction(
    ({ selector, covered }) => document.querySelector(selector)?.classList.contains("conversation-covered") === covered,
    { selector: SCROLL, covered: open },
  );
}

async function checkLiveCall(page: Page, id: string, result: StoryResult): Promise<void> {
  const steps: LiveCallStep[] = [];
  result.liveCall = steps;
  const step = async (name: string, expected: "end" | "stays" | "reply start", ...rows: string[]) => {
    const before = await position(page, { id });
    await addLiveCallRows(page, ...rows);
    const after = await position(page, { id });
    const scrollTopMoved = after.scrollTop - before.scrollTop;
    steps.push({ name, distanceFromBottom: after.distanceFromBottom, scrollTopMoved });
    const atEnd = after.distanceFromBottom <= TOLERANCE;
    if (expected === "end") assert.ok(atEnd, `${id}: the chat is not at the end after ${name}.`);
    else assert.ok(!atEnd, `${id}: the chat went to the end after ${name}.`);
    if (expected === "stays") assert.ok(Math.abs(scrollTopMoved) <= TOLERANCE, `${id}: the chat moved after ${name}.`);
  };
  const toEnd = async () => {
    if ((await position(page, { id })).distanceFromBottom > TOLERANCE) await wheel(page, 100_000);
    await step("a short reply at the end", "end", "short-reply");
  };

  await page.goto(`${storybook}/iframe.html?id=${id}&viewMode=story`);
  const start = page.getByRole("button", { name: "Start voice conversation" });
  await start.waitFor();
  const box = await page.locator(SCROLL).boundingBox();
  assert.ok(box, `${id}: the conversation has no box.`);
  const overChat = () => page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await overChat();
  await toEnd();
  await step("a long reply with no call", "reply start", "long-reply");
  await step("a request with no call", "stays", "request");
  await start.click();
  await page.locator(".voice-pill-dock").waitFor();
  await overChat();

  await toEnd();
  await step("a long reply", "reply start", "long-reply");
  await step("a short reply with no request", "stays", "short-reply");
  await step("a message of another member", "stays", "member-message");
  await step("a routine", "stays", "routine");
  await step("a spoken request", "end", "request");
  await step("a short reply to the request", "end", "short-reply");
  await page.screenshot({ path: resolve(OUT, `${id.replace("conversation-", "")}.png`) });

  await step("a second long reply", "reply start", "long-reply");
  await wheel(page, 200);
  await wheel(page, -40);
  await step("a spoken request while reading the reply", "end", "request");

  await step("a third long reply", "reply start", "long-reply");
  await step("a spoken request with a long reply in one update", "reply start", "request", "long-reply");
  await step("a spoken request after that reply", "end", "request");

  await step("a long reply before a thread opens", "reply start", "long-reply");
  await showLiveCallThread(page, true);
  await addLiveCallRows(page, "request");
  await showLiveCallThread(page, false);
  await step("a short reply after a request with a thread open", "end", "short-reply");
  await step("the next spoken request", "end", "request");

  await step("a long reply before a visit to a thread", "reply start", "long-reply");
  await showLiveCallThread(page, true);
  await showLiveCallThread(page, false);
  await step("a short reply after the visit", "stays", "short-reply");
  await step("a spoken request after the visit", "end", "request");

  await showLiveCallThread(page, true);
  await addLiveCallRows(page, "request", "long-reply");
  await showLiveCallThread(page, false);
  await step("a spoken request after a long reply with a thread open", "end", "request");

  await step("a fourth long reply", "reply start", "long-reply");
  await longScrollUp(page);
  await step("a spoken request while reading older messages", "stays", "request");

  await toEnd();
  await longScrollUp(page);
  await step("a spoken request after a scroll up from the end", "stays", "request");
}

async function checkRailJump(page: Page, story: StoryCase, result: StoryResult): Promise<void> {
  await openStory(page, story);
  result.followsBeforeRailJump = await assertFollows(page, story, "new content before a rail jump");
  result.railJump = await holds(page, story, () => railJump(page));
  assertHolds(story.id, "a jump with the scroll rail", result.railJump);
}

function liveMessage(
  id: string,
  text: string,
  extra: Partial<Omit<ConversationMessage, "id" | "text">> = {},
): ConversationMessage {
  return {
    id,
    author: "assistant",
    source: "assistant",
    turnId: `turn-${id}`,
    text,
    createdAt: "2026-10-01T09:00:00.000Z",
    status: "completed",
    ...extra,
  };
}

interface LivePageInput {
  revision: number;
  messages: ConversationMessage[];
  references?: ConversationMessage[];
  streaming?: boolean;
}

class LiveChat {
  readonly #page: Page;
  readonly #agentId: string;
  readonly #threadId: string;
  readonly surface: "desktop" | "web";

  constructor(page: Page, agentId: string, surface: "desktop" | "web") {
    this.#page = page;
    this.#agentId = agentId;
    this.#threadId = `thread-${agentId}`;
    this.surface = surface;
  }

  pageOf({ revision, messages, references = [], streaming = false }: LivePageInput): ConversationPage {
    return {
      agentId: this.#agentId,
      threadId: this.#threadId,
      activeTurnId: streaming ? "turn-live" : null,
      revision,
      messages,
      references: Object.fromEntries(references.map((message) => [message.id, message])),
      pageInfo: { hasOlder: true, olderCursor: "older" },
    };
  }

  firstPage(): ConversationPage {
    return { ...this.pageOf({ revision: 1_000, messages: [] }), pageInfo: { hasOlder: false, olderCursor: null } };
  }

  set(
    answers: Partial<Pick<LiveSource, "older" | "latest" | "host" | "around" | "fails" | "newest" | "olderLags">>,
  ): Promise<void> {
    return this.#page.evaluate((next) => {
      Object.assign(globalThis.liveSource, next);
    }, answers);
  }

  reads(): Promise<LiveRead[]> {
    return this.#page.evaluate(() => globalThis.liveSource.reads.splice(0));
  }

  async frames(): Promise<void> {
    await this.#page.evaluate(async () => {
      for (let frame = 0; frame < 4; frame += 1)
        await new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done)));
    });
  }

  async delta(revision: number, delta: string, messageId = "live"): Promise<void> {
    await this.#page.evaluate((event) => globalThis.liveSource.emit(event), {
      type: "conversation-delta" as const,
      agentId: this.#agentId,
      threadId: this.#threadId,
      turnId: "turn-live",
      messageId,
      delta,
      createdAt: "2026-10-01T10:00:00.000Z",
      revision,
    });
    await this.frames();
  }

  async show(input: LivePageInput): Promise<void> {
    const page = this.pageOf(input);
    await this.set({ latest: page, newest: input.revision });
    const event: AgentEvent =
      this.surface === "desktop"
        ? { type: "conversation-page", page }
        : { type: "conversation-invalidated", agentId: this.#agentId, revision: input.revision };
    await this.#page.evaluate((sent) => globalThis.liveSource.emit(sent), event);
    await this.frames();
  }

  row(id: string): Locator {
    return this.#page.locator(`[data-chat-search-message="${id}"]`);
  }

  async shows(id: string, text: string, label: string): Promise<void> {
    await this.row(id)
      .filter({ hasText: text })
      .waitFor({ timeout: LIVE_WAIT_MS })
      .catch(async () => {
        const found = (await this.row(id).count()) > 0 ? await this.row(id).first().textContent() : null;
        throw new Error(`${label}: expected "${text}" in ${id}, found ${JSON.stringify(found)}.`);
      });
    const shown = (await this.row(id).first().textContent()) ?? "";
    assert.equal(shown.split(text).length, 2, `${label}: the text is doubled: ${shown}`);
  }

  async hides(id: string, label: string): Promise<void> {
    assert.equal(await this.row(id).count(), 0, `${label}: ${id} is shown.`);
  }

  async clickOriginal(): Promise<void> {
    await this.#page.getByRole("button", { name: english("chat.reply.showOriginal") }).click();
  }

  async openOriginal(): Promise<void> {
    await this.clickOriginal();
    await this.row("old").waitFor({ timeout: LIVE_WAIT_MS });
    const stay = this.#page.getByRole("button", { name: english("chat.reply.stay") });
    if (await stay.isVisible()) await stay.click();
  }

  async toast(text: string): Promise<void> {
    await this.#page.getByText(text, { exact: true }).first().waitFor({ timeout: LIVE_WAIT_MS });
  }

  chatText(text: string): Promise<number> {
    return this.#page.locator(SCROLL).getByText(text, { exact: true }).count();
  }

  async readsUntil(found: (read: LiveRead) => boolean): Promise<LiveRead[]> {
    const reads: LiveRead[] = [];
    const deadline = Date.now() + LIVE_WAIT_MS;
    while (!reads.some(found) && Date.now() < deadline) {
      await this.frames();
      reads.push(...(await this.reads()));
    }
    return reads;
  }

  async #select(which: "open" | "other"): Promise<void> {
    const name = await this.#page.evaluate((key) => globalThis.liveBench.agentNames[key], which);
    await this.#page
      .getByRole("button", { name: new RegExp(`^${name},`) })
      .first()
      .click();
    await this.#page.evaluate(() => globalThis.liveBench.idle());
    await this.frames();
  }

  selectOther(): Promise<void> {
    return this.#select("other");
  }

  selectOpen(): Promise<void> {
    return this.#select("open");
  }

  async markOpenUnread(): Promise<void> {
    const name = await this.#page.evaluate(() => globalThis.liveBench.agentNames.open);
    await this.#page
      .getByRole("button", { name: new RegExp(`^${name},`) })
      .first()
      .click({ button: "right" });
    await this.#page.getByRole("menuitem", { name: english("sidebar.agentMenu.more") }).click();
    await this.#page
      .getByRole("menuitem", { name: english("sidebar.agentMenu.markUnread") })
      .click({ timeout: LIVE_WAIT_MS });
    await this.#page.evaluate(() => globalThis.liveBench.idle());
  }

  async scrollToLatest(): Promise<void> {
    await this.#page
      .getByRole("button", { name: english("chat.newMessages.scrollToLatest") })
      .click({ timeout: LIVE_WAIT_MS });
    await this.frames();
  }
}

const OLD = liveMessage("old", "Old message from May.");
const ASK = liveMessage("ask", "Please check the release.", { author: "user", source: "user" });
const ANSWER = liveMessage("answer", "The release is ready.", { replyToMessageId: OLD.id });
const MISSED = liveMessage("missed", "The message that did not arrive.");
const streamed = (text: string) => liveMessage("live", text, { turnId: "turn-live", status: "streaming" });

async function openDesktopLiveChat(page: Page): Promise<LiveChat> {
  await page.addInitScript(() => {
    let api: OpenBotDesktopApi | undefined;
    const emitters = new Set<(event: AgentEvent) => void>();
    const source: LiveSource = {
      agentId: "chief",
      older: null,
      latest: null,
      host: null,
      around: null,
      fails: false,
      newest: 0,
      olderLags: false,
      reads: [],
      emit: (event) => {
        for (const emit of [...emitters]) emit(event);
      },
    };
    globalThis.liveSource = source;
    const prepare = (next: OpenBotDesktopApi) => {
      const { readConversationPage, onEvent, onScopedEvent } = next.agent;
      next.agent.readConversationPage = async (input, serverId) => {
        const anchor = input.anchor?.type ?? "latest";
        const kind = anchor === "before" ? "older" : anchor;
        source.reads.push({ agentId: input.agentId, kind, limit: input.limit ?? null, fromHost: false });
        const answer = source[kind];
        if (input.agentId !== source.agentId || !answer) return readConversationPage(input, serverId);
        if (source.fails) throw new Error("The host did not answer.");
        source.newest = Math.max(source.newest, answer.revision);
        return structuredClone(kind === "older" && !source.olderLags ? { ...answer, revision: source.newest } : answer);
      };
      next.agent.onEvent = (listener) => {
        emitters.add(listener);
        const stop = onEvent(listener);
        return () => {
          emitters.delete(listener);
          stop();
        };
      };
      next.agent.onScopedEvent = (listener) => {
        const emit = (event: AgentEvent) => listener({ serverId: "team", event });
        emitters.add(emit);
        const stop = onScopedEvent(listener);
        return () => {
          emitters.delete(emit);
          stop();
        };
      };
    };
    Object.defineProperty(window, "openbot", {
      configurable: true,
      get: () => api,
      set(next: OpenBotDesktopApi | undefined) {
        if (next && next !== api) prepare(next);
        api = next;
      },
    });
  });
  await page.goto(`${storybook}/iframe.html?id=${DESKTOP_LIVE_STORY}&viewMode=story`, { timeout: LIVE_OPEN_WAIT_MS });
  const chat = new LiveChat(page, "chief", "desktop");
  await page
    .getByRole("button", { name: /^OpenBot team/ })
    .first()
    .waitFor({ timeout: LIVE_OPEN_WAIT_MS });
  await chat.set({
    older: chat.firstPage(),
    latest: chat.pageOf({ revision: 1_000, messages: [ASK, ANSWER], references: [OLD] }),
  });
  await chat.reads();
  await page
    .getByRole("button", { name: /^OpenBot team/ })
    .first()
    .click();
  await chat.shows(ANSWER.id, ANSWER.text, "The chat opens");
  return chat;
}

async function openWebLiveChat(page: Page): Promise<LiveChat> {
  await page.goto(`${storybook}/iframe.html?id=${WEB_LIVE_STORY}&viewMode=story`, { timeout: LIVE_OPEN_WAIT_MS });
  await page.waitForFunction("(globalThis.liveBench = globalThis.openbotWebBench) !== undefined", undefined, {
    timeout: LIVE_OPEN_WAIT_MS,
  });
  await page.getByText("Question 158:").first().waitFor({ timeout: LIVE_OPEN_WAIT_MS });
  const agentId = await page.evaluate(async () => {
    const bench = globalThis.liveBench;
    await bench.idle();
    const source: LiveSource = {
      agentId: bench.agentIds.open,
      older: null,
      latest: null,
      host: null,
      around: null,
      fails: false,
      newest: 0,
      olderLags: false,
      reads: [],
      emit: bench.emit,
    };
    globalThis.liveSource = source;
    bench.answer = ({ agentId, before, around, fromHost }) => {
      if (agentId !== source.agentId) return null;
      const kind = around ? "around" : before ? "older" : "latest";
      source.reads.push({ agentId, kind, limit: null, fromHost });
      if (source.fails) return Promise.reject(new Error("The host did not answer."));
      const answer = kind === "latest" && fromHost ? (source.host ?? source.latest) : source[kind];
      if (!answer) return null;
      source.newest = Math.max(source.newest, answer.revision);
      const revision = kind === "older" && !source.olderLags ? source.newest : answer.revision;
      return Promise.resolve(structuredClone({ ...answer, revision }));
    };
    return source.agentId;
  });
  const chat = new LiveChat(page, agentId, "web");
  await chat.set({ older: chat.firstPage() });
  await chat.show({ revision: 1_000, messages: [ASK, ANSWER], references: [OLD] });
  await chat.shows(ANSWER.id, ANSWER.text, "The chat opens");
  return chat;
}

async function checkLiveText(surface: "desktop" | "web", browser: Browser, checks: LiveCheck[]): Promise<void> {
  const check = async (name: string, run: (chat: LiveChat) => Promise<unknown>) => {
    const entry: LiveCheck = { name, passed: false };
    let deadline: ReturnType<typeof setTimeout> | undefined;
    checks.push(entry);
    const context = await browser.newContext({ viewport: { width: 1200, height: 860 } });
    context.setDefaultTimeout(LIVE_WAIT_MS);
    const chatPage = await context.newPage();
    try {
      const open = surface === "desktop" ? openDesktopLiveChat : openWebLiveChat;
      entry.detail = await Promise.race([
        open(chatPage).then(run),
        new Promise<never>((_, reject) => {
          deadline = setTimeout(() => reject(new Error(`No result in ${LIVE_CHECK_MS} ms.`)), LIVE_CHECK_MS);
        }),
      ]);
      entry.passed = true;
    } catch (cause) {
      entry.error = cause instanceof Error ? cause.message : String(cause);
      await chatPage.screenshot({ path: resolve(OUT, `live-${surface}-${checks.length}.png`) }).catch(() => undefined);
    } finally {
      clearTimeout(deadline);
      await context.close();
    }
  };
  const base = 1_000;

  await check("a page behind the live text adds a missed message and keeps the live text once", async (chat) => {
    await chat.delta(base + 10, "Reading ");
    await chat.delta(base + 20, "the notes. ");
    await chat.shows("live", "Reading the notes.", "The live text");
    await chat.show({ revision: base + 15, messages: [ASK, ANSWER, MISSED, streamed("Reading ")], streaming: true });
    await chat.shows(MISSED.id, MISSED.text, "The missed message");
    await chat.shows("live", "Reading the notes.", "The text after the page");
    await chat.delta(base + 12, "Reading ");
    await chat.delta(base + 30, "Done now. ");
    await chat.shows("live", "Reading the notes. Done now.", "The text after a late delta");
    await chat.show({ revision: base + 11, messages: [ASK, ANSWER, streamed("Reading ")], streaming: true });
    await chat.shows(MISSED.id, MISSED.text, "The missed message after an older page");
  });

  await check("older history loads while newer pages arrive", async (chat) => {
    const history = { ...chat.firstPage(), messages: [OLD] };
    await chat.set({ older: history, olderLags: true });
    await chat.delta(base + 10, "Reading the notes. ");
    await chat.show({ revision: base + 15, messages: [MISSED, streamed("Reading the notes. ")], streaming: true });
    await chat.shows(OLD.id, OLD.text, "The older history");
    await chat.shows("live", "Reading the notes.", "The live text");
  });

  await check("old messages show no new reply, and the latest page replaces them", async (chat) => {
    await chat.set({ around: chat.pageOf({ revision: base + 40, messages: [OLD] }) });
    await chat.openOriginal();
    await chat.delta(base + 50, "A new ");
    await chat.delta(base + 60, "reply. ");
    await chat.hides("live", "While old messages are shown");
    await chat.set({
      latest: chat.pageOf({ revision: base + 35, messages: [ASK, ANSWER, MISSED], references: [OLD] }),
    });
    await chat.scrollToLatest();
    await chat.shows(MISSED.id, MISSED.text, "The latest page");
    await chat.shows("live", "A new reply.", "The live text on the latest page");
    await chat.hides(OLD.id, "The latest page");
  });

  await check("a failed read of the latest page shows an error", async (chat) => {
    await chat.set({ around: chat.pageOf({ revision: base + 40, messages: [OLD] }) });
    await chat.openOriginal();
    await chat.set({ fails: true });
    await chat.scrollToLatest();
    const text = surface === "desktop" ? english("app.errorStatus.messageLoad") : "The host did not answer.";
    await chat.toast(text);
  });

  if (surface === "desktop") {
    await check("a quoted message that does not load leaves no error in the chat", async (chat) => {
      await chat.set({ around: chat.pageOf({ revision: base + 40, messages: [OLD] }), fails: true });
      await chat.clickOriginal();
      const text = english("app.errorStatus.messageLoad");
      await chat.toast(text);
      assert.equal(await chat.chatText(text), 0, "The error is in the chat.");
      await chat.set({ fails: false });
      await chat.openOriginal();
      assert.equal(await chat.chatText(text), 0, "The error is in the chat after the message loads.");
    });
    await check("the open chat asks for a synced page, and idle chats ask for a small page", async (chat) => {
      const reads = await chat.readsUntil((read) => read.agentId !== "chief");
      const open = reads.filter((read) => read.agentId === "chief" && read.kind === "latest");
      const idle = reads.filter((read) => read.agentId !== "chief" && read.kind === "latest");
      assert.ok(
        open.some((read) => (read.limit ?? 0) >= 50),
        `The open chat asked for ${JSON.stringify(open)}.`,
      );
      assert.ok(
        idle.every((read) => (read.limit ?? 0) < 50),
        `An idle chat asked for ${JSON.stringify(idle)}.`,
      );
      return { open, idle: idle.length };
    });
    return;
  }

  await check(
    "a synced page without the text that arrived while another chat was open is read again once",
    async (chat) => {
      await chat.selectOther();
      await chat.delta(base + 10, "Written while away. ");
      await chat.set({
        latest: chat.pageOf({ revision: base + 5, messages: [ASK, ANSWER] }),
        host: chat.pageOf({
          revision: base + 12,
          messages: [ASK, ANSWER, streamed("Written while away. ")],
          streaming: true,
        }),
      });
      await chat.reads();
      await chat.selectOpen();
      await chat.shows("live", "Written while away.", "The text of the closed chat");
      const reads = (await chat.reads()).filter((read) => read.kind === "latest");
      assert.deepEqual(
        reads.map((read) => read.fromHost),
        [false, true],
      );
      return reads;
    },
  );

  await check("a page that is too old ends the loading state", async (chat) => {
    await chat.selectOther();
    await chat.set({ latest: chat.pageOf({ revision: base - 5, messages: [ASK] }) });
    await chat.selectOpen();
    await chat.shows(ANSWER.id, ANSWER.text, "The newer page");
    await chat.reads();
    await chat.markOpenUnread();
    const reads = (await chat.reads()).filter((read) => read.kind === "latest");
    assert.deepEqual(reads, [], "The chat is still loading, so the action read the page again.");
  });
}

function readRow(page: Page, index: number) {
  return page.evaluate((selector) => {
    const row = document.querySelector(selector);
    return { drawn: row !== null, focused: row?.contains(document.activeElement) ?? false };
  }, `${SCROLL} [data-index="${index}"]`);
}

async function checkFocusedRow(page: Page, story: StoryCase, result: StoryResult): Promise<void> {
  await openStory(page, story);
  const index = await page.evaluate((scrollSelector) => {
    const scroll = document.querySelector<HTMLElement>(scrollSelector);
    if (!scroll) throw new Error("The conversation is missing.");
    const { top, bottom } = scroll.getBoundingClientRect();
    const target = [...scroll.querySelectorAll<HTMLElement>("[data-index] button")].find((button) => {
      const box = button.getBoundingClientRect();
      return box.height > 0 && box.top > top && box.bottom < bottom;
    });
    if (!target) throw new Error("The test needs a button in a visible message.");
    target.focus({ preventScroll: true });
    return Number(target.closest<HTMLElement>("[data-index]")?.dataset.index);
  }, SCROLL);
  await page.waitForFunction(
    ({ scrollSelector, next }) => !document.querySelector(`${scrollSelector} [data-index="${next}"]`),
    { scrollSelector: SCROLL, next: index + 1 },
  );
  const following = await readRow(page, index);
  await page.evaluate(() => {
    document.activeElement?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    window.dispatchEvent(new FocusEvent("blur"));
  });
  await waitForGrowth(page, story);
  const returned = await readRow(page, index);
  await page.locator(AGENT_COMPOSER).focus();
  await waitForGrowth(page, story);
  const moved = await readRow(page, index);
  result.focusedRow = {
    index,
    keptWhileFollowing: following.focused,
    keptAfterWindowBlur: returned.focused,
    removedAfterFocusMoves: !moved.drawn,
  };
  assert.ok(following.focused, `${story.id}: new content removed the message that has the focus.`);
  assert.ok(returned.focused, `${story.id}: the focus was lost after the window lost its focus.`);
  assert.ok(!moved.drawn, `${story.id}: the message stays on the page after the focus moved away.`);
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--disable-smooth-scrolling", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
const smoothBrowser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 860 } });
  const smoothPage = await smoothBrowser.newPage({ viewport: { width: 1200, height: 860 } });
  for (const story of STORIES.filter(
    (candidate) => !filters || filters.some((filter) => candidate.id.includes(filter)),
  )) {
    const result: StoryResult = {};
    report.stories[story.id] = result;
    try {
      await checkStory(page, story, result);
      await checkRailJump(smoothPage, story, result);
      if (story.id.endsWith("reading-long-history")) await checkFocusedRow(page, story, result);
    } catch (cause) {
      result.error = cause instanceof Error ? cause.message : String(cause);
    }
  }
  for (const id of LIVE_CALL_STORIES.filter((id) => !filters || filters.some((filter) => id.includes(filter)))) {
    const result: StoryResult = {};
    report.stories[id] = result;
    try {
      await checkLiveCall(page, id, result);
    } catch (cause) {
      result.error = cause instanceof Error ? cause.message : String(cause);
    }
  }
  await Promise.all(
    (["desktop", "web"] as const).map(async (surface) => {
      const name = `live-text-${surface}`;
      if (filters && !filters.some((filter) => name.includes(filter))) return;
      const checks: LiveCheck[] = [];
      report.liveText[name] = checks;
      const liveBrowser = await chromium.launch({ channel: "chrome" });
      try {
        await checkLiveText(surface, liveBrowser, checks);
      } finally {
        await liveBrowser.close();
      }
    }),
  );
  assert.ok(
    Object.keys(report.stories).length + Object.keys(report.liveText).length > 0,
    "No story matched the filter.",
  );
  const failures = [
    ...Object.values(report.stories).flatMap((result) => (result.error ? [result.error] : [])),
    ...Object.values(report.liveText)
      .flat()
      .flatMap((check) => (check.passed ? [] : [`${check.name}: ${check.error}`])),
  ];
  report.passed = failures.length === 0;
  assert.equal(failures.length, 0, failures.join("\n"));
} finally {
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report)}\n`);
  await browser.close();
  await smoothBrowser.close();
}
