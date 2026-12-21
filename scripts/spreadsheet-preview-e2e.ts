import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { checkArgument, checkWorktreeApp } from "./worktree-app-check";

const phase = checkArgument("phase");
assert(phase === "after" || phase === "before", "Specify the phase of the preview check.");
const source = "packages/contracts/src/spreadsheet-workbook.ts";
async function digest() {
  const file = await readFile(join(import.meta.dirname, "..", source));
  return createHash("sha256").update(file).digest("hex");
}
interface CellCheck {
  filename: string;
  id: string;
  expected: string;
  observed: string | null;
  passed: boolean;
}

const controls = { "time-only": "12:00:00", "plain-number": "60" };
const cases: CellCheck[] = [];
const screenshots: string[] = [];
const report = { cases, screenshots, source, sourceSha256: await digest(), sourceSha256After: "" };

await checkWorktreeApp(
  "spreadsheet-preview-e2e",
  report,
  async (page, output) => {
    const chat = page.getByRole("main", { name: "Conversation", exact: true });
    await chat.getByRole("heading", { name: "Chief", exact: true, level: 1 }).waitFor();
    const panel = page.getByRole("complementary", { name: "File preview", exact: true });
    assert.equal(await panel.count(), 0);

    async function checkSheet(title: string, values: Record<string, string>) {
      const base = `spreadsheet-${title.toLowerCase().replaceAll(" ", "-")}`;
      const filename = `${base}.xlsx`;
      await chat.getByRole("button", { exact: true, name: `Open attached file ${filename}` }).click();
      await panel.getByRole("heading", { exact: true, name: filename }).waitFor();
      const sheet = panel.getByRole("table", { exact: true, name: title });
      await sheet.waitFor();
      const cells = await sheet
        .getByRole("row")
        .evaluateAll((rows) =>
          rows.map((row) =>
            Array.from(row.querySelectorAll("td,[role=cell]"), (el) => (el instanceof HTMLElement ? el.innerText : "")),
          ),
        );
      for (const [id, expected] of Object.entries(values)) {
        const matches = cells.filter(([label]) => label === id);
        const observed = matches.length === 1 ? (matches[0]?.[1] ?? null) : null;
        cases.push({ filename, id, expected, observed, passed: expected === observed });
      }
      const name = `${base}.png`;
      await panel.screenshot({ path: join(output, name) });
      screenshots.push(name);
      await panel.getByRole("button", { exact: true, name: "Close file preview" }).click();
      await panel.waitFor({ state: "detached" });
    }

    try {
      await checkSheet("Dates 1904", { ...controls, "date-59": "1904-02-29", "date-0": "1904-01-01" });
      await checkSheet("Dates 1900", {
        ...controls,
        "date-59": "1900-02-28",
        "date-60": "1900-02-29",
        "date-61": "1900-03-01",
        "date-1": "1900-01-01",
        "modern-45292": "2024-01-01",
        "datetime-60.5": "1900-02-29 12:00:00",
        "datetime-1.5": "1900-01-01 12:00:00",
      });
      await checkSheet("Number formats", {
        "text-only": "Total",
        suffix: "2.50 kg",
        "prefix-and-percent": "Gain 12.5%",
        "spaced-prefix": "USD 1234.50",
        "negative-dollar-prefix": "-$1,234.50",
        "dollar-prefix": "$1,234.50",
      });
      assert.equal(cases.length, 19);
      assert.deepEqual(
        cases.filter((cell) => !cell.passed),
        [],
      );
    } finally {
      report.sourceSha256After = await digest();
      assert.equal(report.sourceSha256After, report.sourceSha256);
    }
  },
  phase,
);
