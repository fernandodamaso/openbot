import { isNewerRelease } from "@openbot/contracts/release-version";
import changelogSource from "../../../../CHANGELOG.md?raw";
import {
  CHANGELOG_PLATFORMS,
  type ChangelogPlatform,
  type ChangelogRelease,
  type ChangelogView,
  parseChangelog,
  releaseMonth,
} from "./changelog";
import { MOBILE_CHANGELOG_RELEASES } from "./mobile-changelog-releases";

const NEWEST_RELEASES = 20;

const CHANGELOG_RELEASES: Readonly<Record<ChangelogPlatform, readonly ChangelogRelease[]>> = {
  desktop: parseChangelog(changelogSource),
  mobile: MOBILE_CHANGELOG_RELEASES,
};

export const CHANGELOG_UPDATED_AT = CHANGELOG_RELEASES.desktop.find((release) => release.date)?.date ?? "";

function releasesOfMonth(releases: readonly ChangelogRelease[], month: string): ChangelogRelease[] {
  return releases.filter((release) => release.date !== "" && releaseMonth(release) === month);
}

function shownReleases(
  platform: ChangelogPlatform,
  publishedDesktopVersion: string | null,
): readonly ChangelogRelease[] {
  const all = CHANGELOG_RELEASES[platform];
  if (platform === "mobile" || publishedDesktopVersion === null) return all;
  return all.filter((release) => !isNewerRelease(release.version, publishedDesktopVersion));
}

export function changelogMonthUpdates(): { month: string; updatedAt: string }[] {
  const updates = new Map<string, string>();
  for (const release of CHANGELOG_RELEASES.desktop) {
    const month = releaseMonth(release);
    if (month && release.date > (updates.get(month) ?? "")) updates.set(month, release.date);
  }
  return [...updates].map(([month, updatedAt]) => ({ month, updatedAt }));
}

export function changelogView(
  platform: ChangelogPlatform,
  month: string | null,
  publishedDesktopVersion: string | null,
): ChangelogView | null {
  const all = shownReleases(platform, publishedDesktopVersion);
  const releases = month === null ? all.slice(0, NEWEST_RELEASES) : releasesOfMonth(all, month);
  if (releases.length === 0) return null;
  const newest = all[0];
  const newestIsPublished = platform === "mobile" || newest?.version === publishedDesktopVersion;
  return {
    platform,
    month,
    monthPlatforms:
      month === null
        ? []
        : CHANGELOG_PLATFORMS.filter(
            (candidate) => releasesOfMonth(shownReleases(candidate, publishedDesktopVersion), month).length > 0,
          ),
    latestAnchor: newest && newestIsPublished ? newest.anchor : null,
    index: all.map(({ version, date, stores, anchor }) => ({ version, date, stores, anchor })),
    releases,
  };
}
