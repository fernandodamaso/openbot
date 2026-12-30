import { translateFor } from "@openbot/i18n";
import type { Page } from "playwright-core";

const t = translateFor("en");

export async function openRailPage(page: Page, name: string): Promise<void> {
  const rail = page.getByRole("navigation", { name: t("app.rail.label"), exact: true });
  const more = rail.getByRole("button", { name: new RegExp(`^${RegExp.escape(t("app.rail.more"))}( ·|$)`) });
  await more.waitFor();
  const pinned = rail.getByRole("button", { name, exact: true });
  if (await pinned.isVisible()) return pinned.click();
  await more.click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}
