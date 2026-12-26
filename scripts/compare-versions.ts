import { compareReleaseVersions, parseReleaseVersion } from "../packages/contracts/src/release-version";

export function compareVersions(left: string, right: string): number {
  const a = parseReleaseVersion(left);
  const b = parseReleaseVersion(right);
  if (!a || !b) throw new Error(`Not a release version: ${a ? right : left}.`);
  return compareReleaseVersions(a, b);
}
