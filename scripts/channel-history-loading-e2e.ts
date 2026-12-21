import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { translateFor } from "@openbot/i18n";
import { type ChannelE2e, connectChannelE2e, writeReport } from "./channel-e2e-support";

const command = "channel-history-loading-e2e";
const directory = resolve(import.meta.dirname, "../.openbot-build", command);
const report = { firstOpenShowsLoading: false, backShowsCachedMessage: false, backShowsLoading: false, passed: false };

async function joinServer({ page }: ChannelE2e) {
  const selected = await page.evaluate(async () => {
    const servers = window.openbot.servers;
    for (const candidate of await servers.list()) {
      if (candidate.kind !== "remote") continue;
      if (!candidate.active) await servers.select(candidate.id);
      localStorage.removeItem("openbot:selected-channel:v1");
      return true;
    }
    return false;
  });
  assert.ok(selected, "The test client must be on the joined dev server.");
  await page.reload();
}

async function observeHistory({ page }: ChannelE2e) {
  const t = translateFor("en");
  const wait = { timeout: 30_000 };
  const nav = page.getByRole("navigation", { name: t("sidebar.nav.label") });
  const chat = page.getByRole("main", { name: t("conversation.view.label") });
  const articles = chat.getByRole("article");
  const cached = articles.filter({ hasText: "Add the rollback owner to the release note." });
  const status = chat.getByRole("status").filter({ hasText: t("conversation.direct.loading") });
  const select = (name: RegExp) => nav.getByRole("button", { name }).first().click(wait);
  const research = async () => {
    await select(/^Research[,.]/);
    await chat.getByRole("heading", { name: /^Research /, level: 1 }).waitFor(wait);
    await articles.first().waitFor(wait);
  };
  await research();
  for (const visit of ["first-open", "switch-back"]) {
    if (visit === "switch-back") {
      await research();
      await cached.waitFor({ ...wait, state: "hidden" });
    }
    await select(/^Launch room[,.]/);
    if (visit === "first-open") report.firstOpenShowsLoading = await status.isVisible();
    else {
      report.backShowsCachedMessage = await cached.isVisible();
      report.backShowsLoading = await status.isVisible();
    }
    await chat.screenshot({ path: resolve(directory, `${visit}.png`) });
    await cached.waitFor(wait);
    await status.waitFor({ ...wait, state: "hidden" });
  }
  assert.equal(report.firstOpenShowsLoading, true, "Show a loading status while the first channel page is pending.");
  assert.equal(report.backShowsCachedMessage, true, "Show channel history when switching back from an agent chat.");
  assert.equal(report.backShowsLoading, false, "Keep the cached page on screen while the host refreshes it.");
}

const client = await connectChannelE2e(command, "test-client");
try {
  await mkdir(directory, { recursive: true });
  await joinServer(client);
  await observeHistory(client);
  report.passed = true;
} finally {
  try {
    writeReport(command, report);
  } finally {
    await client.close();
  }
}
