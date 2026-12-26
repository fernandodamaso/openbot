import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const TRUSTED_BOTS = new Set(["infeld-ai[bot]", "dependabot[bot]", "openbotgit[bot]"]);
const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const TRUSTED_PERMISSIONS = new Set(["admin", "maintain", "write"]);
const LABEL_EXTERNAL = "external";
const LABEL_INVALID = "invalid";
const FORM_DIR = ".github/ISSUE_TEMPLATE";
const REPORT_PATH = ".openbot-build/contribution-policy/report.json";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const [command, numberArgument] = args.filter((arg) => !arg.startsWith("--"));

const repository =
  process.env.GITHUB_REPOSITORY || gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
const policyUrl = `https://github.com/${repository}/blob/main/CONTRIBUTING.md#what-you-can-send`;

interface Decision {
  readonly number: number;
  readonly author: string;
  readonly trusted: boolean;
  readonly result: "skipped" | "pass" | "closed";
  readonly reason: string;
}

const decisions: Decision[] = [];
const writes: string[] = [];

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function gh(ghArgs: readonly string[], input?: string): string {
  return execFileSync("gh", ghArgs, {
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  }).replace(/\n+$/, "");
}

function read(path: string, jq: string): string {
  return gh(["api", path, "--jq", jq]);
}

function column(values: readonly string[], index: number): string {
  const value = values[index];
  if (value === undefined) fail(`Unexpected value from GitHub: ${values.join("\t")}`);
  return value;
}

function write(description: string, ghArgs: readonly string[], input?: string): void {
  writes.push(description);
  if (!dryRun) gh(ghArgs, input);
}

function parseNumber(value: string | undefined): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) fail(`Expected an issue number, got "${value}".`);
  return number;
}

function isTrusted(login: string, association: string): boolean {
  if (TRUSTED_BOTS.has(login) || TRUSTED_ASSOCIATIONS.has(association)) return true;
  try {
    return TRUSTED_PERMISSIONS.has(read(`repos/${repository}/collaborators/${login}/permission`, ".permission"));
  } catch {
    return false;
  }
}

function addLabel(number: number, label: string, labels: readonly string[]): void {
  if (labels.includes(label)) return;
  write(`add label ${label} to #${number}`, [
    "api",
    "-X",
    "POST",
    `repos/${repository}/issues/${number}/labels`,
    "-f",
    `labels[]=${label}`,
  ]);
}

function comment(number: number, body: string): void {
  write(
    `comment on #${number}:\n${body}`,
    ["api", "-X", "POST", `repos/${repository}/issues/${number}/comments`, "-F", "body=@-"],
    body,
  );
}

interface FormField {
  readonly type: string;
  readonly label: string;
  readonly required: boolean;
  readonly requiredOptions: readonly string[];
}

interface Form {
  readonly file: string;
  readonly fields: readonly FormField[];
}

function loadForms(): Form[] {
  return readdirSync(FORM_DIR)
    .filter((file) => file.endsWith(".yml") && file !== "config.yml")
    .map((file) => {
      const fields: FormField[] = [];
      let current: { type: string; label: string; required: boolean; requiredOptions: string[] } | undefined;
      let option = "";
      const flush = (): void => {
        if (current !== undefined && current.type !== "markdown" && current.label !== "") fields.push(current);
      };
      for (const line of readFileSync(join(FORM_DIR, file), "utf8").split("\n")) {
        const type = /^ {2}- type: (\w+)/.exec(line);
        if (type) {
          flush();
          current = { type: column(type, 1), label: "", required: false, requiredOptions: [] };
          continue;
        }
        if (current === undefined) continue;
        const label = /^ {6}label: (.+)$/.exec(line);
        if (label) current.label = column(label, 1).replace(/^"(.*)"$/, "$1");
        if (/^ {6}required: true\s*$/.test(line)) current.required = true;
        const optionLabel = /^ {8}- label: (.+)$/.exec(line);
        if (optionLabel) option = column(optionLabel, 1).replace(/^"(.*)"$/, "$1");
        if (/^ {10}required: true\s*$/.test(line)) {
          current.required = true;
          current.requiredOptions.push(option);
        }
      }
      flush();
      return { file, fields };
    });
}

function formSections(form: Form, body: string): Map<string, string> {
  const sections = new Map<string, string>();
  const labels = form.fields.map((field) => RegExp.escape(field.label)).join("|");
  const parts = body.replace(/\r\n/g, "\n").split(new RegExp(`^### (${labels})[ \\t]*$`, "mu"));
  for (let index = 1; index < parts.length; index += 2)
    sections.set(column(parts, index).trim(), column(parts, index + 1).trim());
  return sections;
}

function missingAnswers(form: Form, sections: ReadonlyMap<string, string>): string[] {
  return form.fields
    .filter((field) => field.required)
    .filter((field) => {
      const answer = sections.get(field.label);
      if (answer === undefined || answer === "" || answer === "_No response_") return true;
      if (field.type === "checkboxes") {
        const checked = new Set([...answer.matchAll(/^- \[[xX]\] (.+)$/gm)].map((match) => column(match, 1).trim()));
        return field.requiredOptions.some((option) => !checked.has(option));
      }
      return !/[\p{L}\p{N}].*[\p{L}\p{N}]/su.test(answer);
    })
    .map((field) => field.label);
}

function checkIssue(number: number): void {
  const row = read(
    `repos/${repository}/issues/${number}`,
    '[.user.login, .author_association, (.pull_request != null), (.labels | map(.name) | join(","))] | @tsv',
  ).split("\t");
  if (column(row, 2) === "true") fail(`#${number} is a pull request, not an issue.`);
  const author = column(row, 0);
  const association = column(row, 1);
  const labelList = column(row, 3).split(",");
  const record = (trusted: boolean, result: Decision["result"], reason: string): void => {
    decisions.push({ number, author, trusted, result, reason });
  };

  if (isTrusted(author, association)) {
    record(true, "skipped", "trusted author");
    return;
  }
  addLabel(number, LABEL_EXTERNAL, labelList);

  const body = read(`repos/${repository}/issues/${number}`, '.body // ""');
  const results = loadForms().map((form) => {
    const sections = formSections(form, body);
    return { form, sections, missing: missingAnswers(form, sections) };
  });
  const complete = results.find((result) => result.missing.length === 0);
  if (complete !== undefined) {
    record(false, "pass", `complete ${complete.form.file}`);
    return;
  }

  const best = results
    .map((result) => ({ ...result, present: result.sections.size }))
    .sort((left, right) => right.present - left.present)[0];
  const reason =
    best === undefined || best.present === 0
      ? "This issue was not created from an issue form."
      : `These required answers are missing or empty: ${best.missing.map((label) => `**${label}**`).join(", ")}.`;
  comment(
    number,
    [
      `@${author}, thank you for the report. ${reason}`,
      "",
      `We accept issues only from the [bug report or feature request forms](https://github.com/${repository}/issues/new/choose), with all required answers, so that we can act on them. Open a new issue from a form. For questions and open ideas, use [Discussions](https://github.com/${repository}/discussions). See [What you can send](${policyUrl}).`,
    ].join("\n"),
  );
  addLabel(number, LABEL_INVALID, labelList);
  write(`close #${number} as not planned`, [
    "api",
    "-X",
    "PATCH",
    `repos/${repository}/issues/${number}`,
    "-f",
    "state=closed",
    "-f",
    "state_reason=not_planned",
  ]);
  record(false, "closed", reason);
}

if (command !== "issue") fail("Usage: bun scripts/contribution-policy.ts issue <number> [--dry-run]");
checkIssue(parseNumber(numberArgument));

const report = { repository, command, dryRun, decisions, writes };
if (dryRun) {
  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
