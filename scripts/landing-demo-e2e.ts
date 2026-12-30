import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AudienceSlug } from "@openbot/contracts/landing-preview-messages";
import { createOpenBotLogger } from "@openbot/logging";
import { type Browser, chromium, type FrameLocator, type Locator, type Page } from "playwright-core";
import { freePort } from "./free-port";

const logger = createOpenBotLogger("landing-demo-e2e");

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build/landing-demo");
const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const browserExecutable = option("browser-executable");
const givenOrigin = option("origin");

const TIME_ZONE = "Europe/Warsaw";
const IFRAME = 'iframe[title="Interactive OpenBot application preview"]';
const AGENTS = ["Atlas", "Scout", "Forge", "Pulse"] as const;
const QUESTION = "Which channels should the launch use?";
const AUTO_ANSWER = "Blog and changelog";
const SCENE_PROMPTS: Record<string, string> = {
  Scout: "Could anything steal our news on Friday?",
  Forge: "Show me the launch banner before it ships.",
  Pulse: "How did people react to the teaser?",
};
const SCENE_ANSWERS: Record<string, string> = {
  Scout: "Only one event is close, and it does not clash.",
  Forge: "Here is the banner from PR #418:",
  Pulse: "The teaser is doing well. Most replies ask about offline mode.",
};
const CHANNEL_LAST_LINE = "Nobody else launches on Friday morning. I will post here if that changes.";
const SCENE_ENDINGS: Record<string, string> = {
  Scout: "I will check again on Thursday evening and tell Atlas if anything moves.",
  Forge: "Approve the PR and I will merge it on Friday at 9:45.",
  Pulse: "I suggest that the X thread answers the offline question in the first post.",
};
const TYPED_MESSAGE = "Watch the replies about pricing too.";
const TYPED_REPLY = "Good call. I will watch the reactions to this and tell you if anything changes before Friday.";
const SCENE_TIMEOUT_MS = 40_000;
const AUTO_ANSWER_MS = 3_000;
const AUDIENCE_IFRAME = 'iframe[title="The OpenBot app"]';

const DEMO_ANSWER = "This is a demo. Download OpenBot to try it with your own work.";
const PRIVATE_TEXT = /norbert|alice|maya/iu;

interface AudienceCase {
  slug: Exclude<AudienceSlug, "founders">;
  roles: Record<(typeof AGENTS)[number], string>;
  request: string;
  question: string;
  picked: readonly string[];
  notPicked: readonly string[];
  ending: string;
  file: string;
  fileHeading: string;
  messages: Record<"Scout" | "Forge" | "Pulse", string>;
}

const AUDIENCE_CASES: readonly AudienceCase[] = [
  {
    slug: "agencies",
    roles: { Atlas: "Account lead", Scout: "Research", Forge: "Reports", Pulse: "Content" },
    request: "Prepare Client A's October report with the team.",
    question: "What should the report open with?",
    picked: ["Leads"],
    notPicked: ["Traffic", "Next steps"],
    ending: "Client A's report is ready for your review. I have not sent anything to the client.",
    file: "client-a-october-report.md",
    fileHeading: "Client A: October report",
    messages: {
      Scout: "I found 6 sources for Client B's article.",
      Forge: "The October numbers for Client A are in one table.",
      Pulse: "Client B's article draft is ready.",
    },
  },
  {
    slug: "small-business",
    roles: { Atlas: "Office manager", Scout: "Inbox", Forge: "Quotes", Pulse: "Invoices" },
    request: "Which quotes are still waiting for an answer?",
    question: "Which follow-ups do you approve?",
    picked: ["Kitchen, 8 days", "Office, 12 days", "Garage, 15 days"],
    notPicked: [],
    ending: "Your approved follow-ups are ready to send. Nothing goes out without your OK.",
    file: "follow-ups.md",
    fileHeading: "Follow-ups",
    messages: {
      Scout: "4 emails need you today. 19 can wait.",
      Forge: "The kitchen quote is ready to check.",
      Pulse: "3 invoice reminders are ready to review.",
    },
  },
  {
    slug: "ai-consultants",
    roles: { Atlas: "Process lead", Scout: "Intake", Forge: "Quotes", Pulse: "Review" },
    request: "Test Client A's quote process with a sample request.",
    question: "Who should approve offers at Client A?",
    picked: ["Sales manager"],
    notPicked: ["Owner", "Office manager"],
    ending: "The test is done. Here is the process, with each role and the approval step.",
    file: "client-a-quote-process.md",
    fileHeading: "Client A: quote process",
    messages: {
      Scout: "I read each new request and list what is missing.",
      Forge: "I prepare the offer from the client's price list.",
      Pulse: "I check the offer and ask a person to approve it.",
    },
  },
  {
    slug: "claude-chatgpt",
    roles: { Atlas: "Team lead", Scout: "Research", Forge: "Files", Pulse: "Writing" },
    request: "I type the same prompt every morning: news, my notes, a short plan. Can the team do it?",
    question: "When should I prepare this?",
    picked: ["Every day at 8:00"],
    notPicked: ["Every day at 7:00", "Weekdays at 9:00"],
    ending: "Here is today's brief. I will prepare the next one at the time you picked.",
    file: "morning-brief.md",
    fileHeading: "Morning brief",
    messages: {
      Scout: "I found three articles worth your time.",
      Forge: "Your notes from yesterday are in one document.",
      Pulse: "The first draft is ready.",
    },
  },
];

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

function waitForSite(child: ChildProcess, address: string): Promise<void> {
  return new Promise((done, fail) => {
    let output = "";
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(address)) done();
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.once("exit", () => fail(new Error("The site's development server stopped before it listened.")));
  });
}

interface OpenedDemo {
  page: Page;
  app: FrameLocator;
  errors: string[];
}

async function openDemo(
  browser: Browser,
  origin: string,
  viewport: { width: number; height: number },
  reducedMotion: "reduce" | "no-preference",
  path = "/",
  iframe = IFRAME,
): Promise<OpenedDemo> {
  const context = await browser.newContext({ viewport, timezoneId: TIME_ZONE, reducedMotion, colorScheme: "dark" });
  await context.addCookies([{ name: "openbot_consent", value: "v=1&analytics=0&marketing=0", url: origin }]);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${origin}${path}`);
  await page.locator(".landing-app-preview").scrollIntoViewIfNeeded();
  await page.locator('.landing-app-preview[data-preview-state="shown"]').waitFor({ timeout: SCENE_TIMEOUT_MS });
  const app = page.frameLocator(iframe);
  assert.equal(await app.locator(".app-loading").count(), 0, "A loading screen covers the shown demo.");
  return { page, app, errors };
}

const contextMeter = (app: FrameLocator) => app.locator('[aria-label^="Context "]').first();
const modelLabel = async (app: FrameLocator) =>
  (await app.getByRole("button", { name: /^Agent model: / }).getAttribute("aria-label")) ??
  (await app.getByRole("button", { name: /^Agent model: / }).textContent()) ??
  "";
const agentRow = (app: FrameLocator, name: string) =>
  app.getByRole("navigation", { name: "Chat list" }).getByRole("button", { name: new RegExp(`^${name}, `) });
const chatList = (app: FrameLocator) => app.getByRole("navigation", { name: "Chat list" });
const CHANNEL_ROW = /^launch, Friday launch\. /u;
const SECTIONS = ["Launch", "Research"] as const;
const launchPlan = (app: FrameLocator) =>
  app.getByRole("article", { name: "Message from Atlas" }).filter({
    has: app.getByRole("heading", { name: "Friday's launch plan" }),
  });

async function checkRoster(app: FrameLocator): Promise<string[]> {
  const rows = chatList(app).getByRole("button");
  await rows.first().waitFor();
  const names = (await rows.allTextContents()).map((text) => text.trim());
  for (const agent of AGENTS) assert.equal(await agentRow(app, agent).count(), 1, `${agent}: ${names}`);
  assert.equal(await chatList(app).getByRole("button", { name: CHANNEL_ROW }).count(), 1, names.join(" | "));
  for (const section of SECTIONS) {
    assert.equal(await chatList(app).getByRole("region", { name: section }).count(), 1, section);
  }
  assert.equal(await chatList(app).getByRole("region", { name: "People" }).count(), 0, names.join(" | "));
  assert.equal(await app.getByText("Oh My Pi").count(), 0);
  assert.equal(await app.getByText("New update available").count(), 0);
  assert.equal(await app.getByText(/^Your time zone is now/u).count(), 0);
  return names;
}

const conversation = (app: FrameLocator) => app.getByLabel("Conversation", { exact: true });
const answersSent = (app: FrameLocator) => app.getByRole("region", { name: "Answers sent" });
const questionChoices = (app: FrameLocator, name: string) =>
  app.getByRole("group", { name }).or(app.getByRole("radiogroup", { name }));
const previewShot = async (page: Page, name: string) => {
  await page.locator(".landing-app-preview").screenshot({ path: resolve(OUT, name) });
  return name;
};

async function openAgent(app: FrameLocator, agent: string): Promise<void> {
  await agentRow(app, agent).click();
  await app.getByRole("heading", { name: agent, level: 1 }).waitFor();
}

async function checkDemoAnswer(app: FrameLocator, agent: string): Promise<void> {
  const composer = app.getByRole("textbox", { name: `Message ${agent}` });
  await composer.fill("Can you do this for my company?");
  await composer.press("Enter");
  await conversation(app).getByText(DEMO_ANSWER).waitFor({ timeout: SCENE_TIMEOUT_MS });
  await app.getByRole("button", { name: "Send message" }).waitFor({ timeout: SCENE_TIMEOUT_MS });
}

async function checkAudienceSidebar(app: FrameLocator, slug: AudienceSlug): Promise<void> {
  for (const agent of AGENTS) assert.equal(await agentRow(app, agent).count(), 1, `${slug}: ${agent}`);
  assert.equal(await chatList(app).getByRole("button", { name: CHANNEL_ROW }).count(), 0, slug);
  const text = await app.locator("body").innerText();
  assert.doesNotMatch(text, PRIVATE_TEXT, slug);
  if (slug !== "founders") assert.doesNotMatch(text, /launch|PR #/iu, slug);
}

async function checkAudienceScene(browser: Browser, origin: string, scene: AudienceCase): Promise<string[]> {
  const viewport = { width: 1440, height: 900 };
  const path = `/for/${scene.slug}`;
  const screenshots: string[] = [];

  const played = await openDemo(browser, origin, viewport, "no-preference", path, AUDIENCE_IFRAME);
  const { app, page } = played;
  await questionChoices(app, scene.question).waitFor({ timeout: SCENE_TIMEOUT_MS });
  screenshots.push(await previewShot(page, `audience-${scene.slug}-question.png`));
  await conversation(app).getByText(scene.ending).waitFor({ timeout: SCENE_TIMEOUT_MS });
  await app.getByRole("button", { name: "Send message" }).waitFor({ timeout: SCENE_TIMEOUT_MS });
  for (const answer of scene.picked) await answersSent(app).getByText(answer).waitFor();
  for (const answer of scene.notPicked) assert.equal(await answersSent(app).getByText(answer).count(), 0, answer);
  await conversation(app).getByText(scene.file).first().waitFor();
  await checkAudienceSidebar(app, scene.slug);
  await conversation(app).getByText(scene.file).first().click();
  await app.getByRole("heading", { name: scene.fileHeading, level: 1 }).waitFor();
  screenshots.push(await previewShot(page, `audience-${scene.slug}-end.png`));

  for (const agent of ["Scout", "Forge", "Pulse"] as const) {
    await openAgent(app, agent);
    await conversation(app).getByText(scene.messages[agent]).waitFor();
    assert.equal(await conversation(app).getByRole("article").count(), 1, `${scene.slug}: ${agent}`);
  }
  await checkDemoAnswer(app, "Pulse");
  screenshots.push(await previewShot(page, `audience-${scene.slug}-typed.png`));
  for (const agent of AGENTS) {
    await openAgent(app, agent);
    await app.getByText(scene.roles[agent], { exact: true }).first().waitFor();
  }
  await checkDemoAnswer(app, "Pulse");
  assert.equal(await app.getByText(/Mock reply/u).count(), 0, scene.slug);
  assert.deepEqual(played.errors, [], scene.slug);
  await page.context().close();

  const still = await openDemo(browser, origin, viewport, "reduce", path, AUDIENCE_IFRAME);
  await conversation(still.app).getByText(scene.request).waitFor({ timeout: SCENE_TIMEOUT_MS });
  await conversation(still.app).getByText(scene.ending).waitFor({ timeout: SCENE_TIMEOUT_MS });
  assert.equal(await still.app.getByRole("button", { name: "Stop agent" }).count(), 0, scene.slug);
  assert.deepEqual(still.errors, [], scene.slug);
  await still.page.context().close();
  return screenshots;
}

interface VisitorAnswer {
  slug: "agencies" | "small-business";
  question: string;
  answer: (app: FrameLocator, choices: Locator, page: Page) => Promise<void>;
  ending: string;
  file: string;
  fileHeading: string;
  content: RegExp[];
}

const VISITOR_ANSWERS: readonly VisitorAnswer[] = [
  {
    slug: "agencies",
    question: "What should the report open with?",
    answer: (_app, choices) => choices.locator('input[value="Traffic"]').press("Space"),
    ending: "Client A's report is ready for your review.",
    file: "client-a-october-report.md",
    fileHeading: "Client A: October report",
    content: [/October report\s+Traffic\s/u],
  },
  {
    slug: "small-business",
    question: "Which follow-ups do you approve?",
    answer: async (app, choices, page) => {
      await choices.locator('input[value="Kitchen, 8 days"]').press("Space");
      await page.waitForTimeout(AUTO_ANSWER_MS + 1_000);
      await app.getByRole("button", { name: "Done", exact: true }).click();
    },
    ending: "Your approved follow-ups are ready to send.",
    file: "follow-ups.md",
    fileHeading: "Follow-ups",
    content: [/Kitchen, 8 days\s+Ready to send/u, /Office, 12 days\s+Draft/u, /Garage, 15 days\s+Draft/u],
  },
  {
    slug: "small-business",
    question: "Which follow-ups do you approve?",
    answer: async (app, choices, page) => {
      await choices.locator('input[value="Kitchen, 8 days"]').press("2");
      await page.waitForTimeout(AUTO_ANSWER_MS + 1_000);
      await app.getByRole("button", { name: "Done", exact: true }).click();
    },
    ending: "Your approved follow-ups are ready to send.",
    file: "follow-ups.md",
    fileHeading: "Follow-ups",
    content: [/Kitchen, 8 days\s+Draft/u, /Office, 12 days\s+Ready to send/u, /Garage, 15 days\s+Draft/u],
  },
  {
    slug: "small-business",
    question: "Which follow-ups do you approve?",
    answer: (app) => app.getByRole("button", { name: "Skip", exact: true }).press("Enter"),
    ending: "The follow-ups stay as drafts.",
    file: "follow-ups.md",
    fileHeading: "Follow-ups",
    content: [/Kitchen, 8 days\s+Draft/u, /Office, 12 days\s+Draft/u, /Garage, 15 days\s+Draft/u],
  },
];

async function checkVisitorAnswer(browser: Browser, origin: string, visitor: VisitorAnswer): Promise<void> {
  const viewport = { width: 1440, height: 900 };
  const path = `/for/${visitor.slug}`;
  const { app, page, errors } = await openDemo(browser, origin, viewport, "no-preference", path, AUDIENCE_IFRAME);
  const choices = questionChoices(app, visitor.question);
  await choices.waitFor({ timeout: SCENE_TIMEOUT_MS });
  await visitor.answer(app, choices, page);
  await conversation(app).getByText(visitor.ending).waitFor({ timeout: SCENE_TIMEOUT_MS });
  await conversation(app).getByText(visitor.file).first().click({ timeout: SCENE_TIMEOUT_MS });
  await app.getByRole("heading", { name: visitor.fileHeading, level: 1 }).waitFor();
  const text = await app.locator("body").innerText();
  for (const expected of visitor.content) assert.match(text, expected, visitor.slug);
  assert.deepEqual(errors, []);
  await page.context().close();
}

async function checkFoundersScene(browser: Browser, origin: string): Promise<string[]> {
  const viewport = { width: 1440, height: 900 };
  const { app, page, errors } = await openDemo(
    browser,
    origin,
    viewport,
    "no-preference",
    "/for/founders",
    AUDIENCE_IFRAME,
  );
  await launchPlan(app)
    .getByRole("group", { name: /^Reactions: / })
    .waitFor({ timeout: SCENE_TIMEOUT_MS });
  await answersSent(app).getByText(AUTO_ANSWER).waitFor();
  await checkAudienceSidebar(app, "founders");
  const screenshot = await previewShot(page, "audience-founders-end.png");
  await openAgent(app, "Scout");
  await conversation(app)
    .getByText(SCENE_ANSWERS.Scout ?? "")
    .waitFor({ timeout: SCENE_TIMEOUT_MS });
  await app.getByRole("button", { name: "Send message" }).waitFor({ timeout: SCENE_TIMEOUT_MS });
  await checkDemoAnswer(app, "Scout");
  assert.deepEqual(errors, []);
  await page.context().close();
  return [screenshot];
}

async function checkPageKeepsItsPlace(browser: Browser, origin: string): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  const page = await context.newPage();
  await page.goto(`${origin}/for/agencies`);
  await page.locator(`${AUDIENCE_IFRAME}[src]`).waitFor({ timeout: SCENE_TIMEOUT_MS });
  const end = await page.evaluate(() => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    return window.scrollY;
  });
  const app = page.frameLocator(AUDIENCE_IFRAME);
  await app.getByRole("tab", { selected: true }).first().waitFor({ timeout: SCENE_TIMEOUT_MS });
  await page.waitForTimeout(1_500);
  const position = await page.evaluate(() => window.scrollY);
  assert.ok(position >= end, `The demo moved the page from ${end} to ${position}.`);
  await context.close();
}

const port = givenOrigin ? 0 : await freePort();
const origin = givenOrigin ?? `http://127.0.0.1:${port}`;
const site = givenOrigin
  ? null
  : spawn(
      process.execPath,
      [
        resolve(ROOT, "scripts/run-development.ts"),
        "api",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--strictPort",
      ],
      { cwd: ROOT, env: { ...process.env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] },
    );
let siteOutput = "";
site?.stdout?.on("data", (chunk: Buffer) => {
  siteOutput += chunk.toString();
});
site?.stderr?.on("data", (chunk: Buffer) => {
  siteOutput += chunk.toString();
});

try {
  if (site) await waitForSite(site, origin);
  const browser = await chromium.launch(
    browserExecutable ? { executablePath: browserExecutable } : { channel: "chrome" },
  );
  try {
    const desktop = await openDemo(browser, origin, { width: 1440, height: 900 }, "no-preference");
    const { app } = desktop;
    const roster = await checkRoster(app);
    const contextBefore = (await contextMeter(app).getAttribute("aria-label")) ?? "";

    const choices = app.getByRole("group", { name: QUESTION });
    await choices.waitFor({ timeout: SCENE_TIMEOUT_MS });
    await desktop.page.locator(".landing-app-preview").screenshot({ path: resolve(OUT, "desktop-question.png") });
    for (const channel of ["LinkedIn", "Product Hunt"]) {
      const choice = choices.locator(`input[value="${channel}"]`);
      await choice.press("Space");
      assert.equal(await choice.isChecked(), true, channel);
    }
    await app.getByRole("button", { name: "Done", exact: true }).press("Enter");
    const sent = app.getByRole("region", { name: "Answers sent" });
    for (const channel of ["LinkedIn", "Product Hunt"]) await sent.getByText(channel).waitFor();

    const plan = launchPlan(app);
    await plan.waitFor({ timeout: SCENE_TIMEOUT_MS });
    const reactions = plan.getByRole("group", { name: /^Reactions: / });
    await reactions.waitFor({ timeout: SCENE_TIMEOUT_MS });
    const reactionLabel = (await reactions.getAttribute("aria-label")) ?? "";
    const channels = await plan.getByRole("row").allTextContents();
    assert.ok(
      channels.some((row) => row.startsWith("LinkedIn")),
      channels.join(" | "),
    );
    assert.ok(
      channels.some((row) => row.startsWith("Product Hunt") && row.includes("—")),
      channels.join(" | "),
    );
    assert.ok(!channels.some((row) => row.startsWith("Newsletter")), channels.join(" | "));
    await app.getByRole("button", { name: "Send message" }).waitFor();
    await app.locator(`[aria-label^="Context "]:not([aria-label="${contextBefore}"])`).waitFor();
    const contextAfter = (await contextMeter(app).getAttribute("aria-label")) ?? "";
    const unread: Record<string, boolean> = {};
    for (const agent of AGENTS.slice(1)) {
      unread[agent] = (await agentRow(app, agent).getAttribute("aria-label"))?.includes("1 new reply") === true;
    }
    assert.deepEqual(unread, { Scout: true, Forge: true, Pulse: true });
    const models: Record<string, string> = { Atlas: await modelLabel(app) };
    assert.ok(models.Atlas?.includes("Claude Opus 5.6"), models.Atlas);
    await desktop.page.locator(".landing-app-preview").screenshot({ path: resolve(OUT, "desktop-autoplay-end.png") });

    for (const agent of AGENTS.slice(1)) {
      await agentRow(app, agent).click();
      await app.getByRole("heading", { name: agent, level: 1 }).waitFor();
      const prompt = SCENE_PROMPTS[agent];
      const answer = SCENE_ANSWERS[agent];
      assert.ok(prompt && answer);
      await app.getByRole("article", { name: "Message from You" }).filter({ hasText: prompt }).waitFor();
      await app.getByLabel("Conversation", { exact: true }).getByText(answer).waitFor({ timeout: SCENE_TIMEOUT_MS });
      models[agent] = await modelLabel(app);
      await desktop.page
        .locator(".landing-app-preview")
        .screenshot({ path: resolve(OUT, `desktop-${agent.toLowerCase()}.png`) });
    }
    assert.equal(new Set(Object.values(models)).size, AGENTS.length, JSON.stringify(models));

    await app.getByRole("button", { name: "Send message" }).waitFor();
    const composer = app.getByRole("textbox", { name: "Message Pulse" });
    await composer.fill(TYPED_MESSAGE);
    await composer.press("Enter");
    await app.getByLabel("Conversation", { exact: true }).getByText(TYPED_REPLY).waitFor({ timeout: SCENE_TIMEOUT_MS });
    await app.getByRole("button", { name: "Send message" }).waitFor();
    assert.equal(await app.getByText(/Mock reply/u).count(), 0);
    await desktop.page.locator(".landing-app-preview").screenshot({ path: resolve(OUT, "desktop-typed-reply.png") });

    const leftUnread: Record<string, string> = {};
    for (const agent of ["Scout", "Forge"]) {
      leftUnread[agent] =
        (await agentRow(app, agent).getAttribute("aria-label"))?.match(/\d+ new repl(y|ies)/u)?.[0] ?? "none";
      await agentRow(app, agent).click();
      await app.getByRole("heading", { name: agent, level: 1 }).waitFor();
      const ending = SCENE_ENDINGS[agent];
      assert.ok(ending);
      await app.getByLabel("Conversation", { exact: true }).getByText(ending).waitFor();
      assert.equal(await app.getByLabel("Conversation", { exact: true }).getByText(ending).count(), 1, agent);
      assert.equal(await app.getByRole("button", { name: "Stop agent" }).count(), 0, agent);
    }

    await chatList(app).getByRole("button", { name: CHANNEL_ROW }).click();
    await app.getByLabel("Conversation", { exact: true }).getByText(CHANNEL_LAST_LINE).waitFor();
    await desktop.page.locator(".landing-app-preview").screenshot({ path: resolve(OUT, "desktop-channel.png") });
    assert.deepEqual(desktop.errors, []);
    await desktop.page.context().close();

    const early = await openDemo(browser, origin, { width: 1440, height: 900 }, "no-preference");
    await early.app.getByRole("button", { name: /^Friday's launch, split across the team\./u }).waitFor({
      timeout: SCENE_TIMEOUT_MS,
    });
    await agentRow(early.app, "Scout").click();
    await early.app.getByRole("heading", { name: "Scout", level: 1 }).waitFor();
    await chatList(early.app)
      .getByRole("button", { name: /^Atlas, .*new repl/u })
      .waitFor();
    await early.app
      .getByLabel("Conversation", { exact: true })
      .getByText(SCENE_ANSWERS.Scout ?? "")
      .waitFor({ timeout: SCENE_TIMEOUT_MS });
    await agentRow(early.app, "Atlas").click();
    await launchPlan(early.app)
      .getByRole("group", { name: /^Reactions: / })
      .waitFor();
    await early.app.getByRole("region", { name: "Answers sent" }).getByText(AUTO_ANSWER).waitFor();
    assert.equal(await early.app.getByRole("button", { name: "Done", exact: true }).count(), 0);
    assert.equal(await early.app.getByRole("button", { name: "Stop agent" }).count(), 0);
    await early.page.locator(".landing-app-preview").screenshot({ path: resolve(OUT, "desktop-left-mid-scene.png") });
    for (let opening = 1; opening <= 2; opening += 1) {
      await early.app
        .getByRole("navigation", { name: "Pages" })
        .getByRole("button", { name: "Settings", exact: true })
        .click();
      await early.app.getByRole("heading", { name: "General", exact: true, level: 2 }).waitFor();
      if (opening === 1)
        await early.page.locator(".landing-app-preview").screenshot({ path: resolve(OUT, "desktop-settings.png") });
      await early.app.getByRole("button", { name: "Close", exact: true }).first().click();
      await early.app.getByRole("heading", { name: "Atlas", level: 1 }).waitFor();
    }
    assert.deepEqual(early.errors, []);
    await early.page.context().close();

    const below = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
    const belowPage = await below.newPage();
    await belowPage.goto(`${origin}/#teams`);
    await belowPage.waitForFunction(() => {
      const top = document.querySelector("#teams")?.getBoundingClientRect().top;
      return document.readyState === "complete" && top !== undefined && top >= 0 && top < window.innerHeight;
    });
    assert.equal(
      await belowPage.locator(IFRAME).getAttribute("src"),
      null,
      "The demo loads before it is near the screen.",
    );
    await belowPage.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await belowPage.locator('.landing-app-preview[data-preview-state="shown"]').waitFor({ timeout: SCENE_TIMEOUT_MS });
    await below.close();

    const mobile = await openDemo(browser, origin, { width: 390, height: 844 }, "no-preference");
    await mobile.app
      .getByRole("region", { name: "Answers sent" })
      .getByText(AUTO_ANSWER)
      .waitFor({ timeout: SCENE_TIMEOUT_MS });
    await launchPlan(mobile.app)
      .getByRole("group", { name: /^Reactions: / })
      .waitFor({ timeout: SCENE_TIMEOUT_MS });
    await mobile.page.locator(".landing-app-preview").screenshot({ path: resolve(OUT, "mobile-autoplay-end.png") });
    await mobile.page.screenshot({ path: resolve(OUT, "mobile-page.png") });
    await mobile.app
      .getByRole("navigation", { name: "Pages" })
      .getByRole("button", { name: "Agents", exact: true })
      .click();
    const mobileAgents: { agent: string; x: number; y: number }[] = [];
    for (const agent of AGENTS) {
      const row = agentRow(mobile.app, agent);
      await row.waitFor();
      const box = await row.boundingBox();
      assert.ok(box && box.width > 0, `${agent} is not in the phone agent list.`);
      mobileAgents.push({ agent, x: Math.round(box.x), y: Math.round(box.y) });
    }
    await mobile.page.locator(".landing-app-preview").screenshot({ path: resolve(OUT, "mobile-agents.png") });
    assert.deepEqual(mobile.errors, []);
    await mobile.page.context().close();

    const still = await openDemo(browser, origin, { width: 1440, height: 900 }, "reduce");
    const stillRoster = await checkRoster(still.app);
    const stillPlan = launchPlan(still.app);
    await stillPlan.getByRole("group", { name: /^Reactions: / }).waitFor();
    await still.app.getByRole("region", { name: "Answers sent" }).getByText(AUTO_ANSWER).waitFor();
    assert.equal(await still.app.getByRole("button", { name: "Done", exact: true }).count(), 0);
    assert.equal(await still.app.getByRole("button", { name: "Stop agent" }).count(), 0);
    await still.page.locator(".landing-app-preview").screenshot({ path: resolve(OUT, "desktop-reduced-motion.png") });
    assert.deepEqual(still.errors, []);
    await still.page.context().close();

    await checkPageKeepsItsPlace(browser, origin);
    const audienceScreenshots = Object.fromEntries(
      await Promise.all([
        checkFoundersScene(browser, origin).then((names) => ["founders", names]),
        ...AUDIENCE_CASES.map((scene) =>
          checkAudienceScene(browser, origin, scene).then((names) => [scene.slug, names]),
        ),
      ]),
    );
    await Promise.all(VISITOR_ANSWERS.map((visitor) => checkVisitorAnswer(browser, origin, visitor)));

    const report = {
      ok: true,
      timeZone: TIME_ZONE,
      roster,
      reducedMotionRoster: stillRoster,
      models,
      visitorAnswer: "LinkedIn, Product Hunt",
      launchPlanRows: channels,
      reactions: reactionLabel,
      context: { before: contextBefore, after: contextAfter },
      unread,
      unreadAfterLeavingMidStream: leftUnread,
      mobileAgents,
      audienceScreenshots,
      screenshots: [
        "desktop-question.png",
        "desktop-autoplay-end.png",
        "desktop-scout.png",
        "desktop-forge.png",
        "desktop-pulse.png",
        "desktop-typed-reply.png",
        "desktop-channel.png",
        "desktop-left-mid-scene.png",
        "desktop-settings.png",
        "mobile-autoplay-end.png",
        "mobile-page.png",
        "mobile-agents.png",
        "desktop-reduced-motion.png",
      ],
    };
    assert.notEqual(contextAfter, contextBefore);
    writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    logger.info(`Passed. Report: ${resolve(OUT, "report.json")}`);
  } finally {
    await browser.close();
  }
} catch (error) {
  if (site) writeFileSync(resolve(OUT, "site-output.log"), siteOutput);
  throw error;
} finally {
  if (site) {
    const exited = new Promise<void>((done) =>
      site.exitCode === null && site.signalCode === null ? site.once("exit", () => done()) : done(),
    );
    site.kill("SIGTERM");
    await exited;
  }
}
