import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { AgentTask, AgentTasksSnapshot, QueueSnapshot } from "@openbot/contracts/ipc";
import { translateFor } from "@openbot/i18n";
import type { Locator } from "playwright-core";
import {
  argument,
  connectChannelE2e,
  interruptOwnChat,
  LONG_PROMPT,
  openAgent,
  readConcurrentAgent,
  SHORT_PROMPT,
  threadMenuButton,
  waitFor,
  writeReport,
} from "./channel-e2e-support";

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-threads-e2e");
mkdirSync(OUT, { recursive: true });
const UI_WAIT_MS = 15_000;
const english = translateFor("en");
const agentArgument = argument("agent");
assert.ok(agentArgument, "Pass --agent=<agent id> of an agent whose provider is signed in.");
const agentId: string = agentArgument;

interface Report {
  agentId: string;
  provider?: string;
  created?: { taskId: string; tabSelected: boolean; title: string };
  renamed?: { storageTitle: string | null };
  closedTab?: { state: string; reopened: boolean };
  archived?: { state: string };
  restored?: { state: string; tabSelected: boolean };
  archivedElsewhere?: { tabSelected: boolean };
  deleteWhileRunning?: { menuDisabled: boolean; refused: boolean; error: string };
  reload?: { tabSelected: boolean };
  undo?: { archivedDuringUndo: boolean; state: string };
  deleteAcrossReload?: { taskId: string; hiddenAfterReload: boolean };
  unsentDraft?: { typedDuringTurn: boolean; afterTurn: string; afterSwitch: string; afterReload: string };
  pageErrors: string[];
  screenshots: string[];
  passed: boolean;
}

const report: Report = { agentId, pageErrors: [], screenshots: [], passed: false };
const session = await connectChannelE2e("agent-threads-e2e");
const { page } = session;
page.on("pageerror", (error) => report.pageErrors.push(error.stack ?? error.message));
let threadId: string | null = null;
let deleted = false;

const tabs = () => page.getByRole("tablist", { name: english("conversation.threads.open") });
const tab = (title: string) => tabs().getByRole("tab", { name: new RegExp(`^${RegExp.escape(title)}`) });
const tabMenu = () => page.getByRole("menu", { name: english("conversation.threads.actions") });
const menuItem = (menu: Locator, name: string) => menu.getByRole("menuitem", { name, exact: true });
const button = (name: string) => page.getByRole("button", { name, exact: true });

function listTasks(): Promise<AgentTasksSnapshot> {
  return page.evaluate((id) => window.openbot.agent.listTasks(id), agentId);
}

function listQueue(): Promise<QueueSnapshot> {
  return page.evaluate((id) => window.openbot.agent.listQueue(id), agentId);
}

function ownChatRuns(snapshot: QueueSnapshot): boolean {
  return snapshot.deliveries.some(
    (delivery) => delivery.status === "queued" || delivery.status === "starting" || delivery.status === "running",
  );
}

async function readTask(): Promise<AgentTask | undefined> {
  return (await listTasks()).tasks.find((task) => task.id === threadId);
}

async function storageTitle(conversationId: string): Promise<string | null> {
  const usage = await page.evaluate(
    (id) => window.openbot.storage.getUsage({ scope: "agent", agentId: id }, "local"),
    agentId,
  );
  return usage?.conversations.find((conversation) => conversation.id === conversationId)?.title ?? null;
}

async function waitForTask(
  label: string,
  ready: (task: AgentTask | undefined) => boolean,
): Promise<AgentTask | undefined> {
  return waitFor(page, label, readTask, ready);
}

async function shot(label: string): Promise<void> {
  const path = resolve(OUT, `${label}.png`);
  await page.screenshot({ path });
  report.screenshots.push(path);
}

async function selected(title: string): Promise<boolean> {
  return (await tab(title).getAttribute("aria-selected")) === "true";
}

async function openTabMenu(title: string): Promise<Locator> {
  await tab(title).click({ button: "right" });
  await tabMenu().waitFor({ timeout: UI_WAIT_MS });
  return tabMenu();
}

const agent = await readConcurrentAgent(page, agentId);
report.provider = agent.provider;
const title = `E2E thread ${crypto.randomUUID().slice(0, 4)}`;

try {
  await page.bringToFront();
  await openAgent(page, agent.name, UI_WAIT_MS);
  const before = new Set((await listTasks()).tasks.map((task) => task.id));

  await button(english("conversation.threads.new")).first().click();
  const draftComposer = page.getByRole("textbox", {
    name: english("conversation.threads.view.newPlaceholder", { name: agent.name }),
  });
  await draftComposer.waitFor({ timeout: UI_WAIT_MS });
  await draftComposer.fill(SHORT_PROMPT);
  await draftComposer.press("Enter");
  const started = await waitFor(page, "the thread starts", listTasks, (snapshot) =>
    snapshot.tasks.some((task) => !before.has(task.id)),
  );
  const task = started.tasks.find((candidate) => !before.has(candidate.id));
  assert.ok(task);
  threadId = task.id;
  await tab(task.title).waitFor({ timeout: UI_WAIT_MS });
  report.created = { taskId: task.id, tabSelected: await selected(task.title), title: task.title };
  assert.ok(report.created.tabSelected, "The new thread's tab is the open tab.");
  await waitForTask("the first turn ends", (current) => current?.state === "idle");
  await shot("1-created");

  await tabs().getByRole("tab", { selected: true }).dblclick();
  const field = page.getByRole("textbox", { name: english("conversation.threads.name") });
  await field.waitFor({ timeout: UI_WAIT_MS });
  await field.fill(title);
  await field.press("Enter");
  await waitForTask("the rename", (current) => current?.title === title);
  await tab(title).waitFor({ timeout: UI_WAIT_MS });
  report.renamed = { storageTitle: await storageTitle(task.threadId) };
  assert.equal(report.renamed.storageTitle, title, "Storage shows the new name of the thread.");

  await menuItem(await openTabMenu(title), english("conversation.threads.closeTab")).click();
  await tab(title).waitFor({ state: "detached", timeout: UI_WAIT_MS });
  await threadMenuButton(page).click();
  const listed = page.getByRole("menuitem", { name: new RegExp(RegExp.escape(title)) }).first();
  await listed.waitFor({ timeout: UI_WAIT_MS });
  const afterClose = await readTask();
  await listed.click();
  await tab(title).waitFor({ timeout: UI_WAIT_MS });
  report.closedTab = { state: afterClose?.state ?? "missing", reopened: await selected(title) };
  assert.notEqual(report.closedTab.state, "closed");

  await menuItem(await openTabMenu(title), english("conversation.threads.archive")).click();
  await tab(title).waitFor({ state: "detached", timeout: UI_WAIT_MS });
  const archived = await waitForTask("the archive", (current) => current?.state === "closed");
  await threadMenuButton(page).click();
  await page.getByRole("menuitem", { name: english("conversation.threads.archived") }).click();
  const archivedItem = page
    .getByRole("menu", { name: english("conversation.threads.archived"), exact: true })
    .getByRole("menuitem", { name: new RegExp(RegExp.escape(title)) });
  await archivedItem.waitFor({ timeout: UI_WAIT_MS });
  report.archived = { state: archived?.state ?? "missing" };
  await shot("4-archived-list");

  await archivedItem.click();
  const restored = await waitForTask("the restore", (current) => current?.state === "idle");
  await tab(title).waitFor({ timeout: UI_WAIT_MS });
  report.restored = { state: restored?.state ?? "missing", tabSelected: await selected(title) };
  assert.ok(report.restored.tabSelected);

  await page.evaluate((input) => window.openbot.agent.closeTask(input), { agentId, taskId: task.id });
  await tab(title).waitFor({ state: "detached", timeout: UI_WAIT_MS });
  const threadView = page.getByRole("region", { name: english("conversation.threads.view.label", { title }) });
  await threadView.waitFor({ state: "detached", timeout: UI_WAIT_MS });
  await page.evaluate((input) => window.openbot.agent.reopenTask(input), { agentId, taskId: task.id });
  await tab(title).waitFor({ timeout: UI_WAIT_MS });
  report.archivedElsewhere = {
    tabSelected: await selected(title),
  };
  assert.equal(report.archivedElsewhere.tabSelected, false, "A thread that opens again does not take the focus.");

  await page.evaluate((input) => window.openbot.agent.closeTask(input), { agentId, taskId: task.id });
  await tab(title).waitFor({ state: "detached", timeout: UI_WAIT_MS });
  await button(english("conversation.threads.new")).first().click();
  const draftTab = tab(english("conversation.threads.new"));
  await draftTab.waitFor({ timeout: UI_WAIT_MS });
  await menuItem(
    await openTabMenu(english("conversation.threads.new")),
    english("conversation.threads.closeTab"),
  ).click();
  await draftTab.waitFor({ state: "detached", timeout: UI_WAIT_MS });
  await page.evaluate((input) => window.openbot.agent.reopenTask(input), { agentId, taskId: task.id });
  await tab(title).waitFor({ timeout: UI_WAIT_MS });

  await tab(title).click();
  const composer = page.getByRole("textbox", {
    name: english("conversation.threads.view.placeholder", { name: agent.name }),
  });
  await composer.fill(LONG_PROMPT);
  await composer.press("Enter");
  await waitForTask("the long turn runs", (current) => current?.state === "running");
  const runningMenu = await openTabMenu(title);
  const deleteItem = menuItem(runningMenu, english("common.delete"));
  const menuDisabled = (await deleteItem.count()) === 0 || (await deleteItem.getAttribute("aria-disabled")) === "true";
  await page.keyboard.press("Escape");
  const refusal = await page.evaluate(
    (input) =>
      window.openbot.agent.deleteTask(input).then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      ),
    { agentId, taskId: task.id },
  );
  report.deleteWhileRunning = { menuDisabled, refused: refusal !== "", error: refusal };
  assert.ok(menuDisabled, "Delete is off while a turn runs.");
  assert.ok(report.deleteWhileRunning.refused, "The host refuses a delete while a turn runs.");
  await shot("7-running");
  await page.evaluate((input) => window.openbot.agent.stopTask(input), { agentId, taskId: task.id });
  await waitForTask("the turn stops", (current) => current?.state === "idle");

  await page.reload();
  await tab(title).waitFor({ timeout: UI_WAIT_MS * 2 });
  report.reload = { tabSelected: await selected(title) };

  await menuItem(await openTabMenu(title), english("common.delete")).click();
  await tab(title).waitFor({ state: "detached", timeout: UI_WAIT_MS });
  const toastText = page.getByText(english("conversation.threads.deleteUndo.title", { title }), { exact: true });
  await toastText.waitFor({ timeout: UI_WAIT_MS });
  const archivedDuringUndo = (await readTask())?.state === "closed";
  await shot("9-undo-toast");
  await button(english("conversation.threads.deleteUndo.action")).click();
  await tab(title).waitFor({ timeout: UI_WAIT_MS });
  await toastText.waitFor({ state: "detached", timeout: UI_WAIT_MS });
  const afterUndo = await waitForTask("the Undo restore", (current) => current?.state === "idle");
  report.undo = { archivedDuringUndo, state: afterUndo?.state ?? "missing" };
  assert.ok(archivedDuringUndo, "The delete archives the thread during its Undo time.");

  await menuItem(await openTabMenu(title), english("common.delete")).click();
  await toastText.waitFor({ timeout: UI_WAIT_MS });
  await waitForTask("the delete", (current) => current === undefined);
  deleted = true;
  await shot("10-deleted");

  const unsent = `Unsent ${crypto.randomUUID().slice(0, 4)}`;
  await page.evaluate((input) => window.openbot.agent.sendMessage({ ...input, clientMessageId: crypto.randomUUID() }), {
    agentId,
    text: LONG_PROMPT,
  });
  await button(english("conversation.threads.new")).first().click();
  const unsentComposer = page.getByRole("textbox", {
    name: english("conversation.threads.view.newPlaceholder", { name: agent.name }),
  });
  await unsentComposer.waitFor({ timeout: UI_WAIT_MS });
  await unsentComposer.fill(unsent);
  const typedDuringTurn = ownChatRuns(await listQueue());
  assert.ok(typedDuringTurn, "The agent's own chat runs a turn while the text is typed.");
  await waitFor(page, "the own chat's turn ends", listQueue, (snapshot) => !ownChatRuns(snapshot));
  const afterTurn = (await unsentComposer.innerText()).trim();
  await shot("11-unsent-after-turn");
  await button(english("conversation.header.mainChat")).click();
  await unsentComposer.waitFor({ state: "detached", timeout: UI_WAIT_MS });
  await tab(english("conversation.threads.new")).click();
  const afterSwitch = (await unsentComposer.innerText()).trim();
  await page.reload();
  await button(english("conversation.threads.new"))
    .first()
    .click({ timeout: UI_WAIT_MS * 2 });
  const afterReload = (await unsentComposer.innerText()).trim();
  report.unsentDraft = { typedDuringTurn, afterTurn, afterSwitch, afterReload };
  await unsentComposer.fill("");
  assert.equal(afterTurn, unsent, "The text stays when the own chat's turn ends.");
  assert.equal(afterSwitch, unsent, "The text stays after the agent's own chat opens.");
  assert.equal(afterReload, unsent, "The text stays after a reload.");

  const second = await page.evaluate(
    (input) => window.openbot.agent.startTask({ ...input, clientMessageId: crypto.randomUUID() }),
    { agentId, text: SHORT_PROMPT },
  );
  threadId = second.id;
  deleted = false;
  await waitForTask("the second thread's turn ends", (current) => current?.state === "idle");
  const secondTitle = `${title} second`;
  await page.evaluate((input) => window.openbot.agent.renameTask(input), {
    agentId,
    taskId: second.id,
    title: secondTitle,
  });
  await threadMenuButton(page).click();
  await page
    .getByRole("menuitem", { name: new RegExp(RegExp.escape(secondTitle)) })
    .first()
    .click();
  await tab(secondTitle).waitFor({ timeout: UI_WAIT_MS });
  await menuItem(await openTabMenu(secondTitle), english("common.delete")).click();
  await page
    .getByText(english("conversation.threads.deleteUndo.title", { title: secondTitle }), { exact: true })
    .waitFor({ timeout: UI_WAIT_MS });
  await waitForTask("the archive of the delete", (current) => current?.state === "closed");
  await page.reload();
  await threadMenuButton(page)
    .first()
    .waitFor({ timeout: UI_WAIT_MS * 2 });
  const hiddenAfterReload = (await tab(secondTitle).count()) === 0;
  assert.ok(hiddenAfterReload, "A deleted thread stays hidden after a reload.");
  await waitForTask("the delete after the reload", (current) => current === undefined);
  deleted = true;
  report.deleteAcrossReload = { taskId: second.id, hiddenAfterReload };
  report.passed = true;
} finally {
  await interruptOwnChat(page, agentId);
  if (threadId && !deleted) {
    const taskId = threadId;
    await page.evaluate((input) => window.openbot.agent.stopTask(input), { agentId, taskId }).catch(() => undefined);
    await waitForTask("the cleanup stop", (current) => current?.state !== "running").catch(() => undefined);
    await page.evaluate((input) => window.openbot.agent.deleteTask(input), { agentId, taskId }).catch(() => undefined);
  }
  writeReport("agent-threads-e2e", report);
  await session.close();
}

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (!report.passed) process.exitCode = 1;
