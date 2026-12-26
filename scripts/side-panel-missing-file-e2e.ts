import type { Page } from "playwright-core";
import { checkPlaygroundStory, selectAgent, WAIT_MS } from "./playground-story-check";

const OWNER = "Chief";
const OTHER = "Research";
const FILE = "brief.md";
const MISSING_TEXT = `Nothing exists at ${FILE} in the agent workspace.`;
const ATTACHMENT = "AGENTS.md";
const OTHER_ERROR = "The disk is not connected.";
const FILE_TAB = ".conversation-panel .side-panel-file-tab";
const BANNER = ".composer-stack-card[data-open=true] .composer-notice[role=alert]";

async function removeFile(page: Page): Promise<void> {
  await page.evaluate(
    ([file, text]) => {
      const agent = window.openbot.agent;
      const preview = agent.previewWorkspaceFile.bind(agent);
      const list = agent.listWorkspaceDirectory.bind(agent);
      document.documentElement.dataset.e2eMissingReads = "0";
      const missing = (path: string) => path === file && document.documentElement.dataset.e2eFileBack === undefined;
      agent.previewWorkspaceFile = (input) => (missing(input.path) ? Promise.reject(new Error(text)) : preview(input));
      agent.listWorkspaceDirectory = (input) => {
        if (!missing(input.path)) return list(input);
        document.documentElement.dataset.e2eMissingReads = String(
          Number(document.documentElement.dataset.e2eMissingReads ?? "0") + 1,
        );
        return Promise.reject(new Error(text));
      };
    },
    [FILE, MISSING_TEXT] as const,
  );
}

async function bringFileBack(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.dataset.e2eFileBack = "";
  });
}

async function failAttachmentOpen(page: Page, message: string): Promise<void> {
  await page.evaluate((text) => {
    window.openbot.agent.openAttachment = () => Promise.reject(new Error(text));
  }, message);
}

function missingReads(page: Page): Promise<number> {
  return page.evaluate(() => Number(document.documentElement.dataset.e2eMissingReads ?? "0"));
}

async function readsReach(page: Page, count: number): Promise<number> {
  await page
    .waitForFunction((want) => Number(document.documentElement.dataset.e2eMissingReads ?? "0") >= want, count, {
      timeout: WAIT_MS,
    })
    .catch(() => undefined);
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
  return missingReads(page);
}

async function bannerTexts(page: Page): Promise<string[]> {
  return (await page.locator(BANNER).allInnerTexts()).map((text) => text.trim());
}

await checkPlaygroundStory(
  {
    name: "side-panel-missing-file-e2e",
    storybookCommand: "bun run storybook",
    viewport: { width: 1700, height: 900 },
  },
  async ({ page, check, shot }) => {
    await selectAgent(page, OWNER);

    await page.locator(".side-panel-toggle").click();
    await page.getByRole("button", { name: "Open Files" }).click();
    await page.getByRole("button", { name: "Workspace folder" }).click();
    await page.locator(".conversation-panel").getByText(FILE, { exact: true }).first().click();
    const tab = page.locator(FILE_TAB).filter({ hasText: FILE });
    await tab.waitFor({ timeout: WAIT_MS });
    await page.locator(`${FILE_TAB}[data-selected="true"]`).filter({ hasText: FILE }).waitFor({ timeout: WAIT_MS });
    check("setup: the workspace file opens in a side panel tab", (await tab.count()) === 1);

    await removeFile(page);
    await selectAgent(page, OTHER);
    await selectAgent(page, OWNER);
    const restoreReads = await readsReach(page, 1);
    check("agent switch: the app reads the saved tab again", restoreReads >= 1, { restoreReads });
    const afterRestore = await bannerTexts(page);
    check(
      "agent switch: a saved tab whose file is missing shows no chat error",
      !afterRestore.some((text) => text.includes(FILE)),
      afterRestore,
    );
    check("agent switch: the missing tab stays in the side panel", (await tab.count()) === 1);
    await shot("after-agent-switch");

    await tab.locator(".side-panel-tab-select").click();
    await page
      .locator(BANNER)
      .filter({ hasText: FILE })
      .first()
      .waitFor({ timeout: WAIT_MS })
      .catch(() => undefined);
    const afterClick = await bannerTexts(page);
    check(
      "tab click: a missing file still shows the chat error",
      afterClick.some((text) => text.includes(FILE)),
      afterClick,
    );
    await shot("after-tab-click");

    const openFile = page.locator(".conversation-panel").getByRole("button", { name: "Open externally", exact: true });
    await bringFileBack(page);
    const filesTab = page.locator(".conversation-panel").getByRole("tab", { name: "Files", exact: true });
    await filesTab.click({ timeout: WAIT_MS });
    await page.locator('.side-panel-tab-close[title="Close Files"]').click({ timeout: WAIT_MS });
    await openFile.waitFor({ timeout: WAIT_MS });
    const afterReturn = await bannerTexts(page);
    check(
      "automatic open: the error of a missing file goes away when the file opens",
      !afterReturn.some((text) => text.includes(FILE)),
      afterReturn,
    );
    await shot("after-file-return");

    await failAttachmentOpen(page, OTHER_ERROR);
    await page.getByRole("button", { name: `Open ${ATTACHMENT}`, exact: true }).click();
    await page.locator(BANNER).first().waitFor({ timeout: WAIT_MS });
    const otherError = await bannerTexts(page);
    await selectAgent(page, OTHER);
    await selectAgent(page, OWNER);
    await openFile.waitFor({ timeout: WAIT_MS });
    const afterOther = await bannerTexts(page);
    check(
      "automatic open: an error that is not about opening a file stays",
      otherError.length > 0 && JSON.stringify(afterOther) === JSON.stringify(otherError),
      { otherError, afterOther },
    );
  },
);
