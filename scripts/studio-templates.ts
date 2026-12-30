import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isStudioExploreCategory,
  STUDIO_EXPLORE_COVER_MAX_BYTES,
  STUDIO_EXPLORE_DESCRIPTION_LIMIT,
  STUDIO_EXPLORE_TITLE_LIMIT,
  type StudioExploreCategory,
} from "@openbot/contracts/studio-explore";
import { Schema } from "effect";

const STUDIO_TEMPLATES_REPOSITORY = "https://github.com/openbot-hub/studio-templates.git";
export const STUDIO_TEMPLATES_COMMIT = "ff7074b7019cbd06decfd8f480cf054274f2a4ba";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cache = join(projectRoot, ".openbot-build", "studio-templates.git");

const TemplateList = Schema.Array(
  Schema.Struct({
    slug: Schema.String,
    title: Schema.String,
    description: Schema.String,
    category: Schema.String,
    coverAspectRatio: Schema.Finite,
    featured: Schema.Boolean,
    spotlightRank: Schema.NullOr(Schema.Finite),
    daysAgo: Schema.Finite,
  }),
);
const decodeTemplateList = Schema.decodeUnknownSync(Schema.fromJsonString(TemplateList));

type TemplateEntry = Omit<(typeof TemplateList.Type)[number], "category"> & { category: StudioExploreCategory };

export interface StudioTemplate extends TemplateEntry {
  html: Buffer;
  cover: Buffer;
}

function git(args: string[]): Buffer {
  return execFileSync("git", ["--git-dir", cache, ...args], {
    maxBuffer: 64 * 1_048_576,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function fetchPinnedCommit(): Promise<void> {
  await mkdir(cache, { recursive: true });
  git(["init", "--quiet", "--bare"]);
  const present = git(["rev-list", "--ignore-missing", "--no-walk", STUDIO_TEMPLATES_COMMIT]).toString().trim();
  if (present !== STUDIO_TEMPLATES_COMMIT) {
    git(["fetch", "--quiet", "--depth", "1", STUDIO_TEMPLATES_REPOSITORY, STUDIO_TEMPLATES_COMMIT]);
  }
}

export async function loadStudioTemplates(directory?: string): Promise<StudioTemplate[]> {
  if (directory === undefined) await fetchPinnedCommit();
  const read = (path: string): Promise<Buffer> =>
    directory === undefined
      ? Promise.resolve(git(["cat-file", "blob", `${STUDIO_TEMPLATES_COMMIT}:${path}`]))
      : readFile(join(directory, path));

  const slugs = new Set<string>();
  const templates: StudioTemplate[] = [];
  for (const entry of decodeTemplateList((await read("templates.json")).toString("utf8"))) {
    const { slug, category } = entry;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slugs.has(slug)) {
      throw new Error(`The template slug ${JSON.stringify(slug)} is not valid or occurs two times.`);
    }
    slugs.add(slug);
    if (!isStudioExploreCategory(category)) throw new Error(`${slug}: the category ${category} is not known.`);
    if (!entry.title || entry.title.length > STUDIO_EXPLORE_TITLE_LIMIT) {
      throw new Error(`${slug}: the title must have 1 to ${STUDIO_EXPLORE_TITLE_LIMIT} characters.`);
    }
    if (!entry.description || entry.description.length > STUDIO_EXPLORE_DESCRIPTION_LIMIT) {
      throw new Error(`${slug}: the description must have 1 to ${STUDIO_EXPLORE_DESCRIPTION_LIMIT} characters.`);
    }
    const cover = await read(`covers/${slug}.webp`);
    if (cover.byteLength > STUDIO_EXPLORE_COVER_MAX_BYTES) throw new Error(`${slug}: the cover is too large.`);
    templates.push({ ...entry, category, html: await read(`apps/${slug}.html`), cover });
  }
  if (templates.length === 0) throw new Error("The template list is empty.");
  return templates;
}
