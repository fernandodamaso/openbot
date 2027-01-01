import { createHmac } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { redactText } from "@openbot/logging";
import { Schema } from "effect";
import { compareVersions } from "./compare-versions";
import { publishedReleases, REPOSITORY, type Release, readGitHub, rolloutPercentage } from "./github-releases";
import { connectClickHouse, credentials, type QueryResult, runQuery } from "./openpanel-sql";
import { sendDiscord } from "./release-discord";
import { OUTSIDE_CAUSES } from "./release-regression-report";
import { isAutomaticStep, nextRolloutStep } from "./rollout-steps";
import { readScriptArguments } from "./script-arguments";

const USAGE = `Usage:
  bun scripts/release-health.ts <version | latest> [options]
Says if a staged desktop release can go to the next rollout step: GO, HOLD or WAIT.
Exit codes: 0 GO, 1 HOLD, 3 WAIT, 2 the check failed.
Options:
  --quiet            print one line with no data (for public CI logs)
  --discord          post GO, HOLD or a failed check to RELEASE_REGRESSION_WEBHOOK_URL
  --state <file>     with --discord: post the same decision or a repeated failure only once
  --raise <file>     add tag=, from= and to= to the file when the next step is automatic
  --max-age <hours>  stop with code 0 when <version> is older than this (for the scheduled run)`;

const VERSION = /^v?(\d+\.\d+\.\d+)$/u;
const HOUR_MS = 3_600_000;

const SLOT_HOURS = 2;
const SLOTS = 3;
const FIRST_STEP_FOLLOW_HOURS = 4;
const LATER_STEP_FOLLOW_HOURS = 2;
const MIN_HOURS_ALONE = SLOT_HOURS + FIRST_STEP_FOLLOW_HOURS;
const SETTLE_MINUTES = 10;
const BASELINE_RELEASES = 5;
const MIN_COMPUTERS = 1000;
const MIN_TURN_COMPUTERS = 300;
const MIN_BAD = 5;
const TOTAL_LIMIT = { ratio: 1.5, z: 2.33 };
const PART_LIMIT = { ratio: 2, z: 3.09 };
const BROKEN_UPDATE = { share: 0.5, installs: 20 };
const RESTART_MINUTES = 15;
const KNOWN_DAYS = 7;
const WINDOW_GONE_GENERATION = 33;

const DESKTOP = ["darwin", "win32", "linux"] as const;
const GROUPS = ["desktop", ...DESKTOP, "server"] as const;
type Group = (typeof GROUPS)[number];

interface Signal {
  readonly label: string;
  readonly bad: string;
  readonly of: string;
  readonly servers: boolean;
  readonly minRise: number;
  readonly shareWithoutBaseline?: number;
}

const SIGNALS: readonly Signal[] = [
  {
    label: "update installs with no new start",
    bad: "lost",
    of: "installs",
    servers: false,
    minRise: 0.1,
  },
  {
    label: "first starts that did not finish",
    bad: "unfinished",
    of: "computers",
    servers: false,
    minRise: 0.02,
  },
  {
    label: "computers with a failed turn",
    bad: "failed",
    of: "turn_computers",
    servers: true,
    minRise: 0.003,
  },
  {
    label: "computers with a crash",
    bad: "crashed",
    of: "computers",
    servers: true,
    minRise: 0.003,
  },
  {
    label: "computers with a window crash",
    bad: "window_gone",
    of: "window_computers",
    servers: false,
    minRise: 0.003,
    shareWithoutBaseline: 0.01,
  },
];

interface Step {
  readonly startedAt: string;
  readonly followHours: number;
}

interface Cohort {
  readonly version: string;
  readonly from: number;
  readonly followHours: number;
}

interface Row {
  readonly group: Group;
  readonly signal: string;
  readonly before: number | null;
  readonly now: number | null;
  readonly n: number;
  readonly z: number | null;
  readonly hold: boolean;
}

interface BugReport {
  readonly number: number;
  readonly title: string;
  readonly regression: boolean;
}

export interface Report {
  readonly generatedAt: string;
  readonly release: Release;
  readonly baseline: readonly string[];
  readonly percentage: number;
  readonly step: Step;
  readonly held: boolean;
  readonly groupHours: number;
  readonly rows: readonly Row[];
  readonly bugReports: readonly BugReport[];
  readonly verdict: "GO" | "HOLD" | "WAIT";
  readonly reasons: readonly string[];
  readonly nextAt: string | null;
}

const EXIT_CODES = { GO: 0, HOLD: 1, WAIT: 3 } as const satisfies Record<Report["verdict"], number>;

const decodeIssues = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      items: Schema.Array(
        Schema.Struct({
          number: Schema.Number,
          title: Schema.String,
          body: Schema.NullOr(Schema.String),
          labels: Schema.Array(Schema.Struct({ name: Schema.String })),
        }),
      ),
    }),
  ),
);

function pickBaseline(releases: readonly Release[], release: Release): Release[] {
  return releases
    .filter((candidate, index) => {
      if (compareVersions(candidate.version, release.version) >= 0) return false;
      const follower = releases[index - 1];
      if (!follower) return true;
      const aloneHours = (Date.parse(follower.publishedAt) - Date.parse(candidate.publishedAt)) / HOUR_MS;
      return aloneHours >= MIN_HOURS_ALONE;
    })
    .slice(0, BASELINE_RELEASES);
}

export function stepOf(release: Release, percentage: number): Step {
  const raised = percentage > 0 && release.percentageSetAt > release.publishedAt;
  return raised
    ? { startedAt: release.percentageSetAt, followHours: LATER_STEP_FOLLOW_HOURS }
    : { startedAt: release.publishedAt, followHours: FIRST_STEP_FOLLOW_HOURS };
}

async function bugReports(release: Release): Promise<BugReport[]> {
  const search = `repo:${REPOSITORY} is:issue label:from-app in:body "${release.version}" created:>=${release.publishedAt.slice(0, 10)}`;
  const text = await readGitHub(
    `https://api.github.com/search/issues?per_page=100&q=${encodeURIComponent(search)}`,
    "the bug reports",
  );
  const versionSection = new RegExp(
    `### OpenBot version\\s+v?${release.version.replaceAll(".", "\\.")}(?![\\d.])`,
    "u",
  );
  return decodeIssues(text)
    .items.filter((issue) => versionSection.test(issue.body ?? ""))
    .map((issue) => ({
      number: issue.number,
      title: issue.title,
      regression: issue.labels.some((label) => label.name === "regression"),
    }))
    .sort((a, b) => Number(b.regression) - Number(a.regression) || b.number - a.number);
}

const environment = "properties['environment'] = 'production'";

function at(milliseconds: number): string {
  return `toDateTime('${new Date(milliseconds).toISOString().slice(0, 19).replace("T", " ")}', 'UTC')`;
}

function slot(column: string, from: number): string {
  return `intDiv(dateDiff('second', ${at(from)}, ${column}), ${SLOT_HOURS * 3600})`;
}

function computersSql({ version, from, followHours }: Cohort): string {
  const joinedBefore = from + SLOTS * SLOT_HOURS * HOUR_MS;
  const sameHost = "(later.host = '' OR later.host = joined.host)";
  const beforeEnd = `${sameHost} AND later.created_at < joined.started_at + INTERVAL ${followHours} HOUR`;
  const followed = `later.created_at >= joined.started_at AND ${beforeEnd}`;
  const updated = `name = 'system_startup' AND properties['app_version'] = '${version}'
        AND (properties['start_kind'] = 'updated'
          OR (properties['host_kind'] = 'server' AND properties['start_kind'] = 'unknown'))`;
  const otherVersion = `name = 'system_startup' AND properties['app_version'] != '${version}'`;
  const crashed = `name = 'system_unclean_exit' AND properties['app_version'] = '${version}'
        AND properties['previous_app_version'] = '${version}' AND properties['phase'] = 'running'
        AND properties['os_restarted'] != 'true' AND properties['ended_asleep'] != 'true'`;
  const crashedAtStart = `${crashed} AND properties['uptime_class'] = 'lt1m'`;
  const causes = OUTSIDE_CAUSES.map((cause) => `'${cause}'`).join(", ");
  return `SELECT '${version}' AS version, grp, slot, count() AS computers,
  countIf(ready = 0 AND grp != 'server') AS unfinished, countIf(turns > 0) AS turn_computers,
  countIf(failures > 0) AS failed, countIf(crashes > 0) AS crashed, countIf(windows > 0) AS window_gone,
  countIf(generation >= ${WINDOW_GONE_GENERATION}) AS window_computers
FROM (
  WITH joined AS (
    SELECT profile_id, properties['host_kind'] AS host,
      minIf(created_at, (${updated}) OR (${crashedAtStart})) AS started_at,
      if(host = 'server', 'server', argMax(properties['platform'], created_at)) AS grp,
      countIf(${updated} AND properties['workspace_ready_ms'] != '') > 0 AS ready,
      maxIf(toUInt32OrZero(properties['event_schema_version']), properties['app_version'] = '${version}') AS generation
    FROM events
    WHERE name IN ('system_startup', 'system_unclean_exit') AND ${environment}
      AND created_at >= ${at(from - KNOWN_DAYS * 24 * HOUR_MS)} AND created_at < ${at(joinedBefore)}
    GROUP BY profile_id, host
    HAVING started_at >= ${at(from)} AND (countIf(${updated} AND properties['start_kind'] = 'updated') > 0
      OR (countIf(${otherVersion}) > 0 AND minIf(created_at, ${otherVersion}) < started_at))
  ),
  later AS (
    SELECT profile_id, created_at, properties['host_kind'] AS host,
      name = 'system_turn_completed' AND properties['origin'] != 'routine' AS turn,
      turn AND properties['status'] = 'failed'
        AND properties['cause_code'] NOT IN (${causes}) AS failure,
      ${crashed} AS crash,
      name = 'system_window_gone' AS window
    FROM events
    WHERE name IN ('system_turn_completed', 'system_unclean_exit', 'system_window_gone') AND ${environment}
      AND properties['app_version'] = '${version}'
      AND created_at >= ${at(from)} AND created_at < ${at(joinedBefore + followHours * HOUR_MS)}
  )
  SELECT joined.profile_id AS profile_id, any(joined.grp) AS grp, any(joined.ready) AS ready,
    any(joined.generation) AS generation, ${slot("any(joined.started_at)", from)} AS slot,
    countIf(later.turn AND ${followed}) AS turns, countIf(later.failure AND ${followed}) AS failures,
    countIf(later.crash AND ${followed}) AS crashes, countIf(later.window AND ${beforeEnd}) AS windows
  FROM joined LEFT JOIN later ON joined.profile_id = later.profile_id
  GROUP BY joined.profile_id, joined.host
)
GROUP BY grp, slot`;
}

function installsSql({ version, from, followHours }: Cohort): string {
  const installedBefore = from + SLOTS * SLOT_HOURS * HOUR_MS;
  return `SELECT '${version}' AS version, grp, slot, count() AS installs, countIf(arrived = 0) AS lost
FROM (
  SELECT installs.profile_id, any(installs.grp) AS grp, ${slot("any(installs.installed_at)", from)} AS slot,
    max(starts.started_at >= installs.installed_at
      AND starts.started_at < installs.installed_at + INTERVAL ${followHours} HOUR
      AND starts.version != installs.from_version) AS arrived
  FROM (
    SELECT profile_id, any(properties['platform']) AS grp, min(created_at) AS installed_at,
      argMin(properties['app_version'], created_at) AS from_version
    FROM events
    WHERE name = 'update_action' AND ${environment} AND properties['action'] IN ('install', 'automatic_install')
      AND properties['result'] = 'succeeded' AND properties['app_version'] != '${version}'
      AND created_at >= ${at(from)} AND created_at < ${at(installedBefore)}
      AND created_at < now() - INTERVAL ${RESTART_MINUTES} MINUTE
    GROUP BY profile_id
  ) AS installs
  LEFT JOIN (
    SELECT profile_id, properties['app_version'] AS version, created_at AS started_at
    FROM events
    WHERE name = 'system_startup' AND ${environment}
      AND created_at >= ${at(from)} AND created_at < ${at(installedBefore + followHours * HOUR_MS)}
  ) AS starts ON installs.profile_id = starts.profile_id
  GROUP BY installs.profile_id
)
GROUP BY grp, slot`;
}

type ResultRow = QueryResult["data"][number];

function numberIn(row: ResultRow, column: string): number {
  const parsed = Number(row[column] ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

type Count = (versions: readonly string[], group: Group, column: string, slots: number) => number;

function counter(data: readonly ResultRow[]): Count {
  return (versions, group, column, slots) =>
    data
      .filter((row) => versions.includes(String(row.version)) && numberIn(row, "slot") < slots)
      .filter((row) => (group === "desktop" ? DESKTOP.some((name) => name === row.grp) : row.grp === group))
      .reduce((total, row) => total + numberIn(row, column), 0);
}

function riseZ(before: number, beforeN: number, now: number, nowN: number): number {
  const pooled = (before * beforeN + now * nowN) / (beforeN + nowN);
  const error = Math.sqrt(pooled * (1 - pooled) * (1 / beforeN + 1 / nowN));
  return error === 0 ? 0 : (now - before) / error;
}

function judge(count: Count, release: string, baseline: readonly string[], slots: number): Row[] {
  return SIGNALS.flatMap((signal) =>
    GROUPS.filter((group) => group !== "server" || signal.servers).map((group): Row => {
      const beforeN = count(baseline, group, signal.of, slots);
      const before = beforeN > 0 ? count(baseline, group, signal.bad, slots) / beforeN : null;
      const n = count([release], group, signal.of, slots);
      const bad = count([release], group, signal.bad, slots);
      const row = { group, signal: signal.label, before, now: n > 0 ? bad / n : null, n };
      if (row.now === null || bad < MIN_BAD) return { ...row, z: null, hold: false };
      if (before === null) return { ...row, z: null, hold: row.now >= (signal.shareWithoutBaseline ?? 1) };
      const z = riseZ(before, beforeN, row.now, n);
      const limit = group === "desktop" ? TOTAL_LIMIT : PART_LIMIT;
      return {
        ...row,
        z,
        hold: row.now >= before * limit.ratio && row.now - before >= signal.minRise && z >= limit.z,
      };
    }),
  );
}

type Decision = Pick<Report, "verdict" | "reasons" | "nextAt" | "rows" | "groupHours">;

export function decide(count: Count, version: string, step: Step, baseline: readonly string[], now: number): Decision {
  const startedAt = Date.parse(step.startedAt);
  const readyAt = (slots: number) =>
    startedAt + (slots * SLOT_HOURS + step.followHours) * HOUR_MS + SETTLE_MINUTES * 60_000;
  const only = [version];
  const enough = (slots: number) =>
    count(only, "desktop", "computers", slots) >= MIN_COMPUTERS &&
    count(only, "desktop", "turn_computers", slots) >= MIN_TURN_COMPUTERS;
  const complete = Array.from({ length: SLOTS }, (_, index) => index + 1).filter((slots) => readyAt(slots) <= now);
  const chosen = complete.find(enough);
  const slots = chosen ?? Math.max(1, complete.length);
  const rows = judge(count, version, baseline, slots);
  const groupHours = slots * SLOT_HOURS;
  if (chosen !== undefined) {
    const reasons = rows
      .filter((row) => row.hold)
      .map((row) => `${row.signal} (${row.group}): ${share(row.before)} → ${share(row.now)}, n ${row.n}`);
    return { rows, groupHours, nextAt: null, verdict: reasons.length > 0 ? "HOLD" : "GO", reasons };
  }
  const decision = { rows: rows.map((row) => ({ ...row, z: null, hold: false })), groupHours, nextAt: null };
  const installs = count(only, "desktop", "installs", SLOTS);
  const lost = count(only, "desktop", "lost", SLOTS);
  const oldestInstallsAnswered = now >= startedAt + 2 * HOUR_MS;
  if (oldestInstallsAnswered && installs >= BROKEN_UPDATE.installs && lost / installs > BROKEN_UPDATE.share) {
    const reason = `${lost} of ${installs} update installs had no start of another version`;
    return { ...decision, verdict: "HOLD", reasons: [reason] };
  }
  if (complete.length === SLOTS) {
    const computers = count(only, "desktop", "computers", SLOTS);
    const reason = `only ${computers} desktop computers started the release in the ${SLOTS * SLOT_HOURS} h of this step, fewer than ${MIN_COMPUTERS}, or fewer than ${MIN_TURN_COMPUTERS} of them had a turn`;
    return { ...decision, verdict: "HOLD", reasons: [reason] };
  }
  return {
    ...decision,
    verdict: "WAIT",
    reasons: [],
    nextAt: new Date(readyAt(complete.length + 1)).toISOString(),
  };
}

async function readCounts(cohorts: readonly Cohort[]): Promise<Count> {
  const { user, password } = await credentials();
  const connection = await connectClickHouse();
  try {
    const data: ResultRow[] = [];
    for (const cohortSql of [computersSql, installsSql]) {
      const sql = cohorts.map(cohortSql).join("\nUNION ALL\n");
      data.push(...(await runQuery(connection, { user, password, sql, showIdentifiers: false })).data);
    }
    return counter(data);
  } finally {
    await connection.close();
  }
}

async function buildReport(
  releases: readonly Release[],
  release: Release,
  now: number,
  heldStep: string,
): Promise<Report> {
  const baseline = pickBaseline(releases, release);
  if (baseline.length === 0) throw new Error(`No published GitHub Release comes before ${release.version}.`);
  const percentage = await rolloutPercentage(release.version);
  const step = stepOf(release, percentage);
  const { followHours } = step;
  const [reports, count] = await Promise.all([
    bugReports(release),
    readCounts([
      { version: release.version, from: Date.parse(step.startedAt), followHours },
      ...baseline.map((item) => ({ version: item.version, from: Date.parse(item.publishedAt), followHours })),
    ]),
  ]);
  const versions = baseline.map((item) => item.version);
  return {
    generatedAt: new Date(now).toISOString(),
    release,
    baseline: versions,
    percentage,
    step,
    held: heldStep === step.startedAt,
    bugReports: reports,
    ...decide(count, release.version, step, versions, now),
  };
}

function share(amount: number | null): string {
  return amount === null ? "-" : `${(amount * 100).toFixed(2)}%`;
}

function rolloutCommand(version: string, percentage: number): string {
  return `gh workflow run release-rollout.yml --ref main -f tag=v${version} -f percentage=${percentage}`;
}

type Rollout = Pick<Report, "verdict" | "percentage" | "held">;

export function automaticRaise({ verdict, percentage, held }: Rollout): number | null {
  const next = nextRolloutStep(percentage);
  return verdict === "GO" && !held && next !== null && isAutomaticStep(next) ? next : null;
}

function nextStep(report: Report): string {
  const { verdict, release, percentage, nextAt, held } = report;
  if (verdict === "WAIT") return `Not enough data yet. The next decision is at ${nextAt}.`;
  const pause = `To pause the release:\n${rolloutCommand(release.version, 0)}`;
  if (verdict === "HOLD") return `The release stays at ${percentage}%. Find the cause. ${pause}`;
  if (percentage === 0) return "The release is paused. Raise it only when the reason for the pause is gone.";
  const next = nextRolloutStep(percentage);
  if (next === null) return "The release is already at 100%.";
  const raise = automaticRaise(report);
  if (raise !== null) {
    return `The scheduled check raises the release from ${percentage}% to ${raise}%. No action is necessary. ${pause}`;
  }
  const reason = held ? "This step had a HOLD before, so a person decides." : "A person decides this step.";
  return `${reason} To release to ${next}% of the installs:\n${rolloutCommand(release.version, next)}`;
}

function bugReportLines(reports: readonly BugReport[], limit: number): string[] {
  return reports.slice(0, limit).map((report) => {
    const title = redactText(report.title)
      .replaceAll(/[[\]()`*_~|<>]/gu, " ")
      .slice(0, 100);
    return `${report.regression ? "regression " : ""}#${report.number} ${title}`;
  });
}

function table(report: Report): string[] {
  const header = ["", "signal", "group", "before", report.release.version, "z", "n"];
  const rows = report.rows.map((row) => [
    row.hold ? "!" : "",
    row.signal,
    row.group,
    share(row.before),
    share(row.now),
    row.z === null ? "-" : row.z.toFixed(1),
    String(row.n),
  ]);
  const widths = header.map((name, index) => Math.max(name.length, ...rows.map((row) => row[index]?.length ?? 0)));
  return [header, ...rows].map((cells) =>
    cells
      .map((cell, index) => (index >= 3 ? cell.padStart(widths[index] ?? 0) : cell.padEnd(widths[index] ?? 0)))
      .join("  ")
      .trimEnd(),
  );
}

function fullText(report: Report): string {
  const reports = bugReportLines(report.bugReports, 20);
  return [
    `${report.verdict}: ${report.release.version}, now at ${report.percentage}%`,
    ...report.reasons.map((reason) => `- ${reason}`),
    nextStep(report),
    "",
    `Computers that updated in the first ${report.groupHours} h of this step (from ${report.step.startedAt}), each followed for ${report.step.followHours} h, against ${report.baseline.join(", ")}.`,
    ...table(report),
    "",
    `In-app bug reports that name ${report.release.version}: ${report.bugReports.length}`,
    ...reports,
  ].join("\n");
}

async function writeReport(report: Report): Promise<string> {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const path = join(root, ".openbot-build", "release-health", "report.json");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`);
  return path;
}

const postDecision = (title: string, description: string, color: number) =>
  sendDiscord([{ title, description: description.slice(0, 4000), color }]);

const RED = 0xed4245;
const GREEN = 0x57f287;
const FAILED = "failed";

function discordText(report: Report): string {
  const [step, command] = nextStep(report).split("\n");
  const reports = bugReportLines(report.bugReports, 10);
  return [
    ...report.reasons.map((reason) => `- ${reason}`),
    step,
    ...(command ? [`\`\`\`\n${command}\n\`\`\``] : []),
    reports.length > 0
      ? `Read these in-app bug reports of ${report.release.version} first (${report.bugReports.length}):`
      : `No in-app bug report names ${report.release.version}.`,
    ...reports.map((line) => `- ${line}`),
  ].join("\n");
}

function fingerprint(report: Report): string {
  const reasons = report.reasons.map((reason) => reason.replaceAll(/\d+/gu, ""));
  return createHmac("sha256", process.env.RELEASE_REGRESSION_WEBHOOK_URL ?? "")
    .update([report.release.version, report.step.startedAt, report.verdict, ...reasons].join("\n"))
    .digest("hex");
}

interface PostedState {
  readonly decision: string;
  readonly failed: boolean;
  readonly heldStep: string;
}

async function readState(path: string | undefined): Promise<PostedState> {
  const text = path ? await readFile(path, "utf8").catch(() => "") : "";
  const [decision = "", failed, heldStep = ""] = text.split("\n");
  return { decision, failed: failed === FAILED, heldStep };
}

async function writeState(path: string | undefined, { decision, failed, heldStep }: PostedState): Promise<void> {
  if (!path) return;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${decision}\n${failed ? FAILED : ""}\n${heldStep}\n`);
}

async function postFailureOnce(detail: string, statePath: string | undefined): Promise<void> {
  const state = await readState(statePath);
  if (state.failed) return;
  await postDecision("🔴 Release health check failed", detail, RED);
  await writeState(statePath, { ...state, failed: true });
}

export async function postOnce(report: Report, statePath: string | undefined): Promise<boolean> {
  const state = await readState(statePath);
  const { version } = report.release;
  const next = nextRolloutStep(report.percentage);
  const raise = automaticRaise(report);
  const actionable = (report.verdict === "HOLD" && report.percentage > 0) || (report.verdict === "GO" && next !== null);
  const current = actionable ? fingerprint(report) : state.decision;
  const send = actionable && current !== state.decision;
  if (raise !== null && !send) {
    const detail = `${version} is still at ${report.percentage}%: the raise to ${raise}% did not work. Each check tries again. Read the last run of release-rollout.yml.`;
    await postFailureOnce(detail, statePath);
    return !state.failed;
  }
  if (send && report.verdict === "HOLD") await postDecision(`🔴 HOLD: ${version}`, discordText(report), RED);
  if (send && report.verdict === "GO") {
    const title =
      raise === null
        ? `🟢 GO: ${version} can go to ${next}%`
        : `🟢 GO: ${version} goes from ${report.percentage}% to ${raise}%`;
    await postDecision(title, discordText(report), GREEN);
  }
  const heldStep = report.verdict === "HOLD" ? report.step.startedAt : state.heldStep;
  await writeState(statePath, { decision: current, failed: false, heldStep });
  return send;
}

export async function requestRaise(report: Report, path: string | undefined): Promise<void> {
  const raise = automaticRaise(report);
  if (path && raise !== null)
    await appendFile(path, `tag=v${report.release.version}\nfrom=${report.percentage}\nto=${raise}\n`);
}

async function main(): Promise<void> {
  const parsed = readScriptArguments({
    usage: USAGE,
    maxPositionals: 1,
    options: {
      quiet: { type: "boolean" },
      discord: { type: "boolean" },
      state: { type: "string" },
      raise: { type: "string" },
      "max-age": { type: "string" },
    },
  });
  if (!parsed) return;
  const quiet = parsed.values.quiet === true;
  const discord = parsed.values.discord === true;
  const positional = parsed.positionals[0];
  const wanted = positional === "latest" ? "latest" : VERSION.exec(positional ?? "")?.[1];
  const maxAge = Number(parsed.values["max-age"] ?? Number.POSITIVE_INFINITY);
  if (!wanted || !(maxAge > 0)) {
    process.stderr.write(`Give a version such as 0.67.0, or latest, and a positive --max-age.\n\n${USAGE}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    const now = Date.now();
    const releases = await publishedReleases();
    const release = wanted === "latest" ? releases[0] : releases.find((item) => item.version === wanted);
    if (!release) throw new Error(`No published GitHub Release has the version ${wanted}.`);
    if (now - Date.parse(release.publishedAt) > maxAge * HOUR_MS) {
      process.stdout.write(`The release is older than ${maxAge} h; nothing to check.\n`);
      return;
    }
    const { heldStep } = await readState(parsed.values.state);
    const report = await buildReport(releases, release, now, heldStep);
    const path = await writeReport(report);
    const sent = discord && (await postOnce(report, parsed.values.state));
    await requestRaise(report, parsed.values.raise);
    process.stdout.write(
      quiet
        ? `Release health: ${report.verdict}${sent ? "; sent to Discord" : ""}.\n`
        : `${fullText(report)}\n\n${path}\n`,
    );
    process.exitCode = EXIT_CODES[report.verdict];
  } catch (error) {
    const detail = redactText(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
    process.stderr.write(quiet ? "The release health check failed.\n" : `${detail}\n`);
    if (discord) {
      await postFailureOnce(detail, parsed.values.state).catch(() => {
        process.stderr.write("The failure could not be sent to Discord.\n");
      });
    }
  }
}

if (import.meta.main) await main();
