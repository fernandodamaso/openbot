import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { DashboardCard } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { z } from "zod";
import { type AgentDashboard, dashboardToolSchema, runDashboardTool } from "../src/backend/agent/dashboard-tools";
import { DashboardRefresher, dashboardCommandEnvironment } from "../src/backend/dashboard-refresher";
import { DASHBOARD_FILE, DashboardStore } from "../src/backend/dashboard-store";
import { runCauseEffect } from "../src/backend/effect-boundary";

const OUT = resolve(import.meta.dirname, "../.openbot-build/dashboard-number-forms-e2e");
const { values: options } = parseArgs({
  options: { "user-data": { type: "string" }, "agent-id": { type: "string", default: "agent-number-forms" } },
});
const agentId = options["agent-id"];
const scratch = await mkdtemp(join(tmpdir(), "openbot-dashboard-number-forms-"));
const userData = options["user-data"] ?? join(scratch, "user-data");
const workspace = join(scratch, "workspace");
mkdirSync(workspace, { recursive: true });

const store = new DashboardStore(join(userData, DASHBOARD_FILE));
await runCauseEffect(store.initialize());
const refresher = new DashboardRefresher({
  store,
  context: () => Effect.succeed({ cwd: workspace, env: dashboardCommandEnvironment(process.env.PATH ?? null) }),
});
const dashboard: AgentDashboard = {
  getSnapshot: () => store.getSnapshot(),
  mutate: (change) => store.mutate(change),
  removeAgent: (id) => store.removeAgent(id),
  runRefresh: (cardId) => refresher.runNow(cardId),
};

const listedCardSchema = z.object({
  cardId: z.string(),
  title: z.string().optional(),
  kind: z.string().optional(),
  preview: z.string().optional(),
  cols: z.number().optional(),
  rows: z.number().optional(),
  madeByYou: z.boolean().optional(),
  tab: z.string().optional(),
  change: z.object({ text: z.string(), direction: z.string(), tone: z.string() }).optional(),
  trend: z.array(z.number()).optional(),
  sparkline: dashboardToolSchema.shape.sparkline,
  progress: z.object({ shape: z.string() }).optional(),
  numbers: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  text: z.string().optional(),
  refresh: z.object({ command: z.string().optional(), lastRunFailed: z.string().optional() }).optional(),
});
const toolResultSchema = z.object({
  cardId: z.string().optional(),
  cols: z.number().optional(),
  rows: z.number().optional(),
  error: z.string().optional(),
  firstUpdate: z.string().optional(),
  firstUpdateFailed: z.string().optional(),
  notShown: z.string().optional(),
  schemaError: z.array(z.string()).optional(),
  card: listedCardSchema.optional(),
  cards: z.array(listedCardSchema).optional(),
  tabs: z.array(z.string()).optional(),
});
type ToolResult = z.infer<typeof toolResultSchema>;

let nextId = 0;
const steps: Array<{ step: string; success: boolean; result: ToolResult }> = [];

async function call(step: string, input: z.input<typeof dashboardToolSchema>) {
  const parsed = dashboardToolSchema.safeParse(input);
  if (!parsed.success) {
    const result: ToolResult = { schemaError: parsed.error.issues.map((issue) => issue.path.join(".")) };
    steps.push({ step, success: false, result });
    return { success: false, result };
  }
  const response = await runCauseEffect(
    runDashboardTool(dashboard, agentId, parsed.data, () => `number-forms-${++nextId}`),
  );
  const result = toolResultSchema.parse(JSON.parse(response.contentItems[0]?.text ?? "{}"));
  steps.push({ step, success: response.success, result });
  return { success: response.success, result };
}

function card(cardId: string | undefined): DashboardCard {
  const found = store.getSnapshot().cards.find((candidate) => candidate.id === cardId);
  assert.ok(found, `card ${cardId} exists`);
  return found;
}

function storedVersion(path: string): number {
  return z.object({ version: z.number() }).parse(JSON.parse(readFileSync(path, "utf8"))).version;
}

function shellJson(value: unknown): string {
  return `printf '%s' '${JSON.stringify(value)}'`;
}

function printing(content: unknown) {
  return { command: shellJson(content), everySeconds: 3600 };
}

const buttoned = await call("add a text card with buttons", {
  action: "add",
  title: "Needs you",
  text: "- Q4 brief [Approve](action:approve-brief)",
  buttons: [{ label: "Approve  all", message: "Approve all.", primary: true }],
  refresh: { command: "printf '%s' '- Q4 brief is late [Approve](action:approve-brief)'", everySeconds: 3600 },
});
assert.equal(buttoned.result.firstUpdate, "done");
const buttonedId = buttoned.result.cardId;
assert.deepEqual(card(buttonedId).buttons, [
  { label: "Approve all", message: "Approve all.", place: "bottom", primary: true },
]);
assert.deepEqual(card(buttonedId).body, { kind: "text", text: "- Q4 brief is late [Approve](action:approve-brief)" });
await call("move the button", {
  action: "update",
  cardId: buttonedId,
  buttons: [{ label: "Approve all", message: "Approve all.", place: "top" }],
});
await runCauseEffect(refresher.runNow(buttonedId ?? ""));
await call("change only the title", { action: "update", cardId: buttonedId, title: "Needs you today" });
assert.deepEqual(card(buttonedId).buttons, [{ label: "Approve all", message: "Approve all.", place: "top" }]);
assert.equal(storedVersion(join(userData, DASHBOARD_FILE)), 4);
const buttonStore = new DashboardStore(join(userData, DASHBOARD_FILE));
await runCauseEffect(buttonStore.initialize());
assert.deepEqual(buttonStore.getSnapshot(), store.getSnapshot());
for (const [step, buttons] of [
  ["refuse four buttons", ["A", "B", "C", "D"].map((label) => ({ label, message: label }))],
  ["refuse two buttons with one label", ["A", "A"].map((label) => ({ label, message: label }))],
  ["refuse a blank message", [{ label: "A", message: " " }]],
] as const) {
  const refused = await call(step, { action: "update", cardId: buttonedId, buttons: [...buttons] });
  assert.equal(refused.success, false);
}
await call("remove the buttons", { action: "update", cardId: buttonedId, buttons: [] });
assert.equal(card(buttonedId).buttons, undefined);
assert.equal(storedVersion(join(userData, DASHBOARD_FILE)), 1);
await call("remove the card with buttons", { action: "remove", cardId: buttonedId });

const missingRefresh = await call("refuse a card with no refresh command", {
  action: "add",
  title: "Runs this week",
  number: "412",
});
assert.equal(missingRefresh.success, false);
assert.match(missingRefresh.result.error ?? "", /^add needs refresh\./);
assert.equal(store.getSnapshot().cards.length, 0);

const change = await call("add number with change", {
  action: "add",
  title: "Runs this week",
  request: "How many runs this week?",
  number: "412",
  caption: "vs last week",
  change: { text: "18%", direction: "up", tone: "good" },
  refresh: printing({ number: "412", caption: "vs last week", change: { text: "18%", direction: "up", tone: "good" } }),
});
assert.equal(change.success, true);
assert.equal(change.result.firstUpdate, "done");
assert.deepEqual(card(change.result.cardId).body, {
  kind: "stat",
  value: "412",
  caption: "vs last week",
  change: { text: "18%", direction: "up", tone: "good" },
});
assert.deepEqual([card(change.result.cardId).cols, card(change.result.cardId).rows], [1, 1]);

const trend = await call("add number with trend", {
  action: "add",
  title: "Replies per day",
  number: "27",
  caption: "Last 8 days",
  change: { text: "4 fewer", direction: "down", tone: "bad" },
  trend: [18, 22, 31, 29, 35, 33, 31, 27],
  refresh: printing({
    number: "27",
    caption: "Last 8 days",
    change: { text: "4 fewer", direction: "down", tone: "bad" },
    trend: [18, 22, 31, 29, 35, 33, 31, 27],
  }),
});
assert.equal(trend.success, true);
assert.deepEqual([card(trend.result.cardId).cols, card(trend.result.cardId).rows], [2, 1]);

const bar = await call("add number with bar", {
  action: "add",
  title: "Spend this month",
  number: "$84.20",
  caption: "Of a $120 budget",
  progress: { value: 84.2, max: 120 },
  refresh: printing({
    number: "$84.20",
    caption: "Of a $120 budget",
    progress: { value: 84.2, max: 120, shape: "bar" },
  }),
});
assert.equal(bar.success, true);
const barBody = card(bar.result.cardId).body;
assert.ok(barBody.kind === "stat");
assert.deepEqual(barBody.progress, {
  value: 84.2,
  max: 120,
  shape: "bar",
});

const ring = await call("add number with ring", {
  action: "add",
  title: "Tasks done",
  number: "68%",
  caption: "34 of 50",
  progress: { value: 34, max: 50, shape: "ring" },
  refresh: printing({ number: "68%", caption: "34 of 50", progress: { value: 34, max: 50, shape: "ring" } }),
});
assert.equal(ring.success, true);

const numbers = await call("add numbers row", {
  action: "add",
  title: "Pipeline",
  numbers: [
    { value: "42", label: "Leads" },
    { value: "17", label: "Calls" },
    { value: "6", label: "Deals" },
    { value: "$18.4k", label: "Won" },
  ],
  refresh: printing({
    numbers: [
      { value: "42", label: "Leads" },
      { value: "17", label: "Calls" },
      { value: "6", label: "Deals" },
      { value: "$18.4k", label: "Won" },
    ],
  }),
});
assert.equal(numbers.success, true);
assert.equal(card(numbers.result.cardId).body.kind, "numbers");
assert.deepEqual([card(numbers.result.cardId).cols, card(numbers.result.cardId).rows], [2, 1]);

const tooSmall = await call("resize numbers row to 1x1", {
  action: "resize",
  cardId: numbers.result.cardId,
  cols: 1,
  rows: 1,
});
assert.equal(tooSmall.success, false);
assert.deepEqual([tooSmall.result.cols, tooSmall.result.rows], [2, 1]);

const tall = await call("resize numbers row to 1x2", {
  action: "resize",
  cardId: numbers.result.cardId,
  cols: 1,
  rows: 2,
});
assert.equal(tall.success, true);

const both = await call("refuse trend with progress", {
  action: "add",
  title: "Both",
  number: "1",
  trend: [1, 2],
  progress: { value: 1, max: 2 },
});
assert.equal(both.success, false);
assert.equal(both.result.error, "Give trend or progress, not both.");

const orphan = await call("refuse change with no number", {
  action: "add",
  title: "Orphan",
  text: "x",
  change: { text: "1", direction: "up", tone: "good" },
});
assert.equal(orphan.success, false);
assert.equal(orphan.result.error, "Give caption, change, trend and progress only with number.");

const single = await call("refuse numbers with one item", {
  action: "add",
  title: "Single",
  numbers: [{ value: "1", label: "One" }],
});
assert.equal(single.success, false);
assert.deepEqual(single.result.schemaError, ["numbers"]);

const listed = await call("list", { action: "list" });
const byId = (id: string | undefined) => listed.result.cards?.find((entry) => entry.cardId === id);
assert.equal(byId(trend.result.cardId)?.trend, undefined);
assert.equal(byId(trend.result.cardId)?.refresh, undefined);
assert.ok((byId(change.result.cardId)?.preview?.length ?? 0) > 0);
assert.ok((byId(change.result.cardId)?.preview?.length ?? 0) <= 200);
assert.deepEqual(
  (await call("list change card", { action: "list", cardId: change.result.cardId })).result.card?.change,
  {
    text: "18%",
    direction: "up",
    tone: "good",
  },
);
assert.equal(
  (await call("list trend card", { action: "list", cardId: trend.result.cardId })).result.card?.trend?.length,
  8,
);
assert.equal(
  (await call("list ring card", { action: "list", cardId: ring.result.cardId })).result.card?.progress?.shape,
  "ring",
);
assert.equal(
  (await call("list numbers card", { action: "list", cardId: numbers.result.cardId })).result.card?.numbers?.length,
  4,
);

const refreshedStat = await call("refresh number from JSON", {
  action: "add",
  title: "Open tickets",
  number: "0",
  refresh: printing({
    number: "7",
    caption: "Since Monday",
    change: { text: "2 more", direction: "up", tone: "bad" },
    trend: [3, 4, 5, 7],
  }),
});
assert.equal(refreshedStat.success, true);
assert.equal(refreshedStat.result.firstUpdate, "done");
assert.deepEqual(card(refreshedStat.result.cardId).body, {
  kind: "stat",
  value: "7",
  caption: "Since Monday",
  change: { text: "2 more", direction: "up", tone: "bad" },
  trend: [3, 4, 5, 7],
});

const refreshedNumbers = await call("refresh numbers from JSON", {
  action: "add",
  title: "Inbox",
  numbers: [
    { value: "0", label: "Unread" },
    { value: "0", label: "Flagged" },
  ],
  refresh: printing({
    numbers: [
      { value: "128", label: "Unread" },
      { value: "9", label: "Flagged" },
    ],
  }),
});
assert.equal(refreshedNumbers.success, true);
assert.deepEqual(card(refreshedNumbers.result.cardId).body, {
  kind: "numbers",
  items: [
    { value: "128", label: "Unread" },
    { value: "9", label: "Flagged" },
  ],
});

assert.equal(refreshedNumbers.result.notShown, undefined);

const inboxId = refreshedNumbers.result.cardId;
const inboxItems = [
  { value: "131", label: "Unread" },
  { value: "8", label: "Flagged" },
];
const captioned = await call("update numbers and name the fields that the card does not show", {
  action: "update",
  cardId: inboxId,
  refresh: printing({ kind: "numbers", numbers: inboxItems, caption: "Since Monday", updatedAt: 5 }),
});
assert.equal(captioned.result.firstUpdate, "done");
assert.match(captioned.result.notShown ?? "", /does not show these fields of the output: caption, updatedAt\./);
assert.deepEqual(card(inboxId).body, { kind: "numbers", items: inboxItems });
assert.equal(card(inboxId).refresh?.failure, undefined);
const secretField = `sk-proj-${"a1B2".repeat(12)}`;
const manyFields = await call("mask and limit the fields that the card does not show", {
  action: "update",
  cardId: inboxId,
  refresh: printing({ numbers: inboxItems, [secretField]: 1, ["b".repeat(90)]: 1, c: 1, d: 1, e: 1, f: 1, g: 1 }),
});
assert.equal(manyFields.result.firstUpdate, "done");
assert.ok(!manyFields.result.notShown?.includes("a1B2"));
assert.ok(!manyFields.result.notShown?.includes("b".repeat(41)));
assert.match(manyFields.result.notShown ?? "", /, c, d, e and 2 more\./);
const numbersRule = /numbers: 2 to 4 items, each with only a value and a label\. It shows no caption or other field\./;
for (const [step, numbers] of [
  ["one item", inboxItems.slice(0, 1)],
  ["five items", Array.from({ length: 5 }, () => inboxItems[0])],
  ["an item with a caption", inboxItems.map((item) => ({ ...item, caption: "Since Monday" }))],
] satisfies [string, unknown][]) {
  const unfit = await call(`keep the numbers and give the rule for ${step}`, {
    action: "update",
    cardId: inboxId,
    refresh: printing({ numbers }),
  });
  assert.match(unfit.result.firstUpdateFailed ?? "", numbersRule);
  assert.deepEqual(card(inboxId).body, { kind: "numbers", items: inboxItems });
  const failedNumbers = await call(`list the failed numbers for ${step}`, { action: "list", cardId: inboxId });
  assert.match(failedNumbers.result.card?.refresh?.lastRunFailed ?? "", numbersRule);
}
await call("show the numbers again", { action: "update", cardId: inboxId, refresh: printing({ numbers: inboxItems }) });
const misspelled = await call("refuse a misspelled field of a number card", {
  action: "add",
  title: "Misspelled",
  number: "0",
  refresh: printing({ number: "7", captoin: "Since Monday" }),
});
assert.ok(misspelled.result.firstUpdateFailed);
await call("remove the misspelled card", { action: "remove", cardId: misspelled.result.cardId });

const plainLines = await call("refresh number from plain lines", {
  action: "add",
  title: "Leads found",
  number: "0",
  refresh: { command: "printf '1,240\\nSince Monday\\n'", everySeconds: 3600 },
});
assert.equal(plainLines.success, true);
assert.deepEqual(card(plainLines.result.cardId).body, { kind: "stat", value: "1,240", caption: "Since Monday" });

const jsonNumbers = await call("refresh numbers given as JSON numbers", {
  action: "add",
  title: "Open issues",
  number: "0",
  refresh: printing({ number: 12, caption: "On GitHub" }),
});
assert.equal(jsonNumbers.result.firstUpdate, "done");
assert.deepEqual(card(jsonNumbers.result.cardId).body, { kind: "stat", value: "12", caption: "On GitHub" });

const otherJson = await call("keep other JSON output as the value", {
  action: "add",
  title: "Health",
  number: "?",
  refresh: printing({ status: "ok" }),
});
assert.equal(otherJson.result.firstUpdate, "done");
assert.deepEqual(card(otherJson.result.cardId).body, { kind: "stat", value: '{"status":"ok"}' });
await call("remove health card", { action: "remove", cardId: otherJson.result.cardId });

const badJson = await call("refuse refresh JSON that does not fit", {
  action: "add",
  title: "Broken",
  numbers: [
    { value: "1", label: "A" },
    { value: "2", label: "B" },
  ],
  refresh: printing({ numbers: [{ value: "1" }] }),
});
assert.equal(badJson.success, true);
assert.notEqual(badJson.result.firstUpdate, "done");
assert.deepEqual(card(badJson.result.cardId).body, {
  kind: "numbers",
  items: [
    { value: "1", label: "A" },
    { value: "2", label: "B" },
  ],
});
await call("remove broken card", { action: "remove", cardId: badJson.result.cardId });

const taskList = join(workspace, "tasks.txt");
const textCardRule =
  /text card takes Markdown, not JSON. It needs at least one line and at most 64 KiB, and shows only the first 2,000 characters.*"No open tasks".*exit with an error/;
writeFileSync(taskList, "- Pay invoice\n- Call Ana\n");
const tasks = await call("add a text card from a list", {
  action: "add",
  title: "Open tasks",
  text: "Loading",
  refresh: { command: "cat tasks.txt", everySeconds: 3600 },
});
const tasksId = tasks.result.cardId;
assert.ok(tasksId);
assert.equal(tasks.result.firstUpdate, "done");
const shownTasks = { kind: "text", text: "- Pay invoice\n- Call Ana" };
assert.deepEqual(card(tasksId).body, shownTasks);
for (const [step, output] of [
  ["an empty list", ""],
  ["blank lines", "\n  \n"],
  ["more than 64 KiB", "x".repeat(64 * 1024 + 1)],
] satisfies [string, string][]) {
  writeFileSync(taskList, output);
  const unfit = await call(`tell the agent the text card rule for ${step}`, {
    action: "update",
    cardId: tasksId,
    refresh: { command: "cat tasks.txt", everySeconds: 3600 },
  });
  assert.match(unfit.result.firstUpdateFailed ?? "", textCardRule);
  assert.deepEqual(card(tasksId).body, shownTasks);
  const failedTasks = await call(`list the failed update for ${step}`, { action: "list", cardId: tasksId });
  assert.match(failedTasks.result.card?.refresh?.lastRunFailed ?? "", textCardRule);
}
writeFileSync(taskList, "x".repeat(5_000));
const longTasks = await call("show the first 2,000 characters of a long list", {
  action: "update",
  cardId: tasksId,
  refresh: { command: "cat tasks.txt", everySeconds: 3600 },
});
assert.equal(longTasks.result.firstUpdate, "done");
assert.deepEqual(card(tasksId).body, { kind: "text", text: "x".repeat(2_000) });
writeFileSync(taskList, "");
const emptyTasks = {
  command: "tasks=$(cat tasks.txt) || exit 1; echo \"$tasks\" | grep . || echo 'No open tasks'",
  everySeconds: 3600,
};
const noTasks = await call("show the line that the agent chose for an empty list", {
  action: "update",
  cardId: tasksId,
  refresh: emptyTasks,
});
assert.equal(noTasks.result.firstUpdate, "done");
assert.deepEqual(card(tasksId).body, { kind: "text", text: "No open tasks" });
assert.equal(card(tasksId).refresh?.failure, undefined);
rmSync(taskList);
const unreadTasks = await call("keep the last content when the source cannot be read", {
  action: "update",
  cardId: tasksId,
  refresh: emptyTasks,
});
assert.match(unreadTasks.result.firstUpdateFailed ?? "", /exited with an error/);
assert.deepEqual(card(tasksId).body, { kind: "text", text: "No open tasks" });
assert.equal(card(tasksId).refresh?.failure, "exit");
await call("remove the tasks card", { action: "remove", cardId: tasksId });

const revenue = await call("add the original revenue card", {
  action: "add",
  title: "Revenue",
  number: "$7,800",
  refresh: printing({ number: "$7,800" }),
});
const revenueId = revenue.result.cardId;
assert.ok(revenueId);
const original = card(revenueId);
assert.ok(original.body.kind === "stat");
const readings = { number: "$7,800", trend: [6400, 7100, 7800] };
const dated = { labels: ["Apr 12", "Apr 13", "Apr 14"], unit: "$", variant: "area", decimals: 0 } satisfies z.input<
  typeof dashboardToolSchema.shape.sparkline
>;
const update = { action: "update", cardId: revenueId, ...readings } as const;
for (const [step, invalid] of [
  ["missing trend", { trend: undefined, sparkline: dated }],
  ["empty settings", { sparkline: {} }],
  ["missing label", { sparkline: { labels: ["12", "13"] } }],
  ["blank label", { sparkline: { labels: ["12", "  ", "14"] } }],
  ["negative decimals", { sparkline: { decimals: -1 } }],
] satisfies [string, Partial<z.input<typeof dashboardToolSchema>>][]) {
  const refused = await call(`refuse ${step}`, { ...update, ...invalid });
  assert.equal(refused.success, false);
  assert.deepEqual(card(revenueId), original);
}
const enhanced = await call("add a sparkline to the same revenue card", { ...update, sparkline: dated });
assert.ok(enhanced.success);
assert.equal(card(revenueId).cols, original.cols);
assert.equal(card(revenueId).rows, original.rows);
const detailed = await call("read the dated trend", { action: "list", cardId: revenueId });
assert.deepEqual(detailed.result.card?.sparkline, dated);
assert.deepEqual(detailed.result.card?.trend, readings.trend);
assert.equal(storedVersion(join(userData, DASHBOARD_FILE)), 3);
const updated = {
  number: "$8,100",
  trend: [7100, 7800, 8100],
  sparkline: { ...dated, labels: ["Apr 13", "Apr 14", "Apr 15"], variant: "bar" },
};
const refreshed = await call("update the dates, readings and style together", {
  action: "update",
  cardId: revenueId,
  refresh: printing(updated),
});
assert.equal(refreshed.result.firstUpdate, "done");
const refreshedBody = { kind: "stat", value: updated.number, trend: updated.trend, sparkline: updated.sparkline };
assert.deepEqual(card(revenueId).body, refreshedBody);
const refusedRefresh = await call("retain the readings after a truncated refresh", {
  action: "update",
  cardId: revenueId,
  refresh: printing({ ...updated, trend: [1, 2] }),
});
assert.notEqual(refusedRefresh.result.firstUpdate, "done");
assert.deepEqual(card(revenueId).body, refreshedBody);
await runCauseEffect(store.flush());
const reloaded = new DashboardStore(join(userData, DASHBOARD_FILE));
await runCauseEffect(reloaded.initialize());
assert.deepEqual(reloaded.getSnapshot(), store.getSnapshot());
await call("remove the sparkline and restore the old number format", {
  action: "update",
  cardId: revenueId,
  number: original.body.value,
  refresh: null,
});
assert.deepEqual(card(revenueId).body, original.body);
await call("remove the test revenue card", { action: "remove", cardId: revenueId });

const untabbed = await call("list cards with no tabs", { action: "list" });
assert.equal(untabbed.result.tabs, undefined);
assert.ok(untabbed.result.cards?.every((listed) => listed.tab === undefined));
const grouped = await call("add a card in a new tab", {
  action: "add",
  title: "Uptime",
  number: "99.98%",
  tab: "Servers",
  refresh: printing({ number: "99.98%" }),
});
const groupedId = grouped.result.cardId;
const serversTab = store.getSnapshot().tabs?.[0];
assert.equal(serversTab?.name, "Servers");
assert.equal(card(groupedId).tabId, serversTab?.id);
const second = await call("use the same tab with other letter case", {
  action: "add",
  title: "Disk",
  number: "412 GB",
  tab: "servers",
  refresh: printing({ number: "412 GB" }),
});
assert.equal(store.getSnapshot().tabs?.length, 1);
assert.equal(card(second.result.cardId).tabId, serversTab?.id);
const listedTabs = await call("list the tabs", { action: "list" });
assert.deepEqual(listedTabs.result.tabs, ["Overview", "Servers"]);
assert.equal(listedTabs.result.cards?.find((listed) => listed.cardId === groupedId)?.tab, "Servers");
const parallel = await Promise.all(
  ["Plays", "Follows"].map((title) =>
    call(`add ${title} to the same new tab at the same time`, {
      action: "add",
      title,
      number: "1",
      tab: "Podcast",
      refresh: printing({ number: "1" }),
    }),
  ),
);
const podcastTabs = store.getSnapshot().tabs?.filter((tab) => tab.name === "Podcast") ?? [];
assert.equal(podcastTabs.length, 1);
for (const { result } of parallel) {
  assert.equal(card(result.cardId).tabId, podcastTabs[0]?.id);
  await call("remove a parallel card", { action: "remove", cardId: result.cardId });
}
await runCauseEffect(store.mutate({ type: "remove-tab", tabId: podcastTabs[0]?.id ?? "" }));
const updatedAt = card(groupedId).updatedAt;
await call("move the card to Overview", { action: "update", cardId: groupedId, tab: "Overview" });
assert.equal(card(groupedId).tabId, undefined);
assert.equal(card(groupedId).updatedAt, updatedAt);
const blankTab = await call("refuse a blank tab", { action: "update", cardId: groupedId, tab: " " });
assert.equal(blankTab.success, false);
const misplaced = await call("refuse tab with move", { action: "move", cardId: groupedId, tab: "Servers" });
assert.equal(misplaced.success, false);
await runCauseEffect(refresher.runNow(second.result.cardId ?? ""));
assert.equal(card(second.result.cardId).tabId, serversTab?.id);
await runCauseEffect(store.flush());
assert.equal(storedVersion(join(userData, DASHBOARD_FILE)), 5);
const tabStore = new DashboardStore(join(userData, DASHBOARD_FILE));
await runCauseEffect(tabStore.initialize());
assert.deepEqual(tabStore.getSnapshot(), store.getSnapshot());
await runCauseEffect(tabStore.removeAgent(agentId));
assert.deepEqual(tabStore.getSnapshot().tabs, store.getSnapshot().tabs);
await runCauseEffect(store.mutate({ type: "remove-tab", tabId: serversTab?.id ?? "" }));
assert.equal(card(second.result.cardId).tabId, undefined);
assert.deepEqual(store.getSnapshot().tabs, []);
steps.push({ step: "a deleted tab keeps its cards", success: true, result: {} });
await call("remove the uptime card", { action: "remove", cardId: groupedId });
await call("remove the disk card", { action: "remove", cardId: second.result.cardId });

await runCauseEffect(refresher.dispose());
await runCauseEffect(store.flush());
assert.equal(storedVersion(join(userData, DASHBOARD_FILE)), 2);

const plainStore = new DashboardStore(join(scratch, "plain", DASHBOARD_FILE));
await runCauseEffect(plainStore.initialize());
await runCauseEffect(
  plainStore.mutate({
    type: "add",
    card: { id: "plain-1", agentId, title: "Plain", body: { kind: "stat", value: "1" } },
  }),
);
await runCauseEffect(plainStore.flush());
assert.equal(storedVersion(join(scratch, "plain", DASHBOARD_FILE)), 1);
steps.push({ step: "store writes version 1 with no number forms", success: true, result: {} });

mkdirSync(OUT, { recursive: true });
const report = {
  userData: options["user-data"] ? userData : "temporary",
  agentId,
  cards: store.getSnapshot().cards.map(({ id, title, cols, rows, body }) => ({ id, title, cols, rows, body })),
  steps,
};
writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
await rm(scratch, { recursive: true, force: true });
process.stdout.write(
  `dashboard number forms e2e: ${steps.length} steps passed, report in ${join(OUT, "report.json")}\n`,
);
process.exit(0);
