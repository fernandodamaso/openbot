import { compareVersions } from "./compare-versions";
import { publishedReleases, publishJobNames, rolloutPercentage, rolloutRunTitles } from "./github-releases";
import { firstPercentageAfter } from "./rollout-steps";
import { readScriptArguments } from "./script-arguments";
import { parseStagingPercentage } from "./update-rollout";

const USAGE = `Usage:
  bun scripts/first-rollout-percentage.ts <x.y.z>
Prints the share of installs that a new release goes to at first. RELEASE_STAGING_PERCENTAGE sets it.
Without that value it is 10, or the highest share, at most 50, of the paused release before it.`;

async function firstPercentage(version: string): Promise<number> {
  const fixed = process.env.RELEASE_STAGING_PERCENTAGE;
  if (fixed) return parseStagingPercentage(fixed);
  const releases = await publishedReleases();
  const previous = releases.find((release) => compareVersions(release.version, version) < 0);
  if (!previous) throw new Error(`No published GitHub Release comes before ${version}.`);
  const percentage = await rolloutPercentage(previous.version);
  if (percentage > 0) return firstPercentageAfter({ version: previous.version, percentage }, []);
  const [jobs, runs] = await Promise.all([publishJobNames(previous.version), rolloutRunTitles()]);
  return firstPercentageAfter({ version: previous.version, percentage }, [...jobs, ...runs]);
}

const parsed = readScriptArguments({ usage: USAGE, maxPositionals: 1, options: {} });
if (parsed) {
  const version = parsed.positionals[0] ?? "";
  if (!/^\d+\.\d+\.\d+$/u.test(version)) {
    process.stderr.write(`${USAGE}\n`);
    process.exit(2);
  }
  process.stdout.write(`${await firstPercentage(version)}\n`);
}
