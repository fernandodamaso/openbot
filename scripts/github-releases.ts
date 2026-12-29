import { Schema } from "effect";
import { compareVersions } from "./compare-versions";
import { readStagingPercentage, readUpdateManifest } from "./update-rollout";

export const REPOSITORY = "openbot-hub/openbot";
const API = `https://api.github.com/repos/${REPOSITORY}`;
const NETWORK_TIMEOUT_MS = 30_000;

export interface Release {
  readonly version: string;
  readonly publishedAt: string;
  readonly percentageSetAt: string;
}

const decodeReleases = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        tag_name: Schema.String,
        published_at: Schema.NullOr(Schema.String),
        draft: Schema.Boolean,
        prerelease: Schema.Boolean,
        assets: Schema.Array(Schema.Struct({ name: Schema.String, updated_at: Schema.String })),
      }),
    ),
  ),
);

const decodeRuns = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ workflow_runs: Schema.Array(Schema.Struct({ id: Schema.Number, display_title: Schema.String })) }),
  ),
);

const decodeJobs = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      jobs: Schema.Array(Schema.Struct({ name: Schema.String, conclusion: Schema.NullOr(Schema.String) })),
    }),
  ),
);

export async function readGitHub(url: string, what: string): Promise<string> {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const api = url.startsWith("https://api.github.com/");
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        "User-Agent": "openbot-release-health",
        ...(api ? { Accept: "application/vnd.github+json" } : {}),
        ...(api && token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
    });
  } catch {
    throw new Error(`Cannot reach GitHub to read ${what}.`);
  }
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status} for ${what}.`);
  return response.text();
}

export async function publishedReleases(): Promise<Release[]> {
  return parseReleases(await readGitHub(`${API}/releases?per_page=50`, "the releases"));
}

export function parseReleases(text: string): Release[] {
  return decodeReleases(text)
    .flatMap((item) => {
      if (item.draft || item.prerelease) return [];
      const version = /^v(\d+\.\d+\.\d+)$/u.exec(item.tag_name)?.[1];
      const published = Date.parse(item.published_at ?? "");
      if (!version || Number.isNaN(published)) return [];
      const uploaded = Date.parse(item.assets.find((asset) => asset.name === "latest.yml")?.updated_at ?? "");
      const percentageSet = uploaded > published ? uploaded : published;
      return [
        {
          version,
          publishedAt: new Date(published).toISOString(),
          percentageSetAt: new Date(percentageSet).toISOString(),
        },
      ];
    })
    .sort((a, b) => compareVersions(b.version, a.version));
}

export async function rolloutPercentage(version: string): Promise<number> {
  const url = `https://github.com/${REPOSITORY}/releases/download/v${version}/latest.yml`;
  return readStagingPercentage(readUpdateManifest(await readGitHub(url, "the update manifest")));
}

export async function rolloutRunTitles(): Promise<string[]> {
  const url = `${API}/actions/workflows/release-rollout.yml/runs?status=success&per_page=100`;
  return decodeRuns(await readGitHub(url, "the rollout runs")).workflow_runs.map((run) => run.display_title);
}

export async function publishJobNames(version: string): Promise<string[]> {
  const url = `${API}/actions/workflows/release.yml/runs?event=push&branch=v${version}&per_page=20`;
  const { workflow_runs: runs } = decodeRuns(await readGitHub(url, "the release runs"));
  const names = await Promise.all(
    runs.map(async (run) =>
      startedJobNames(
        await readGitHub(`${API}/actions/runs/${run.id}/jobs?filter=all&per_page=100`, "the release jobs"),
      ),
    ),
  );
  return names.flat();
}

export function startedJobNames(text: string): string[] {
  return decodeJobs(text).jobs.flatMap((job) =>
    job.conclusion === "success" || job.conclusion === "failure" ? [job.name] : [],
  );
}
