import type { Dirent } from "node:fs";
import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { AGENT_PROVIDER_DESCRIPTORS, agentProviderCliName } from "@openbot/contracts/agent-providers";
import { type AgentSummary, type InstalledSkill, SKILL_DESCRIPTION_MAX_LENGTH } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Option } from "effect";
import {
  HOME_SKILL_FOLDER,
  homeSkillTagId,
  listHomeSkills,
  SKILL_OWNERSHIP_MARKER,
  skillFolderNames,
} from "../backend/home-skills";
import { readSkillFrontmatter } from "../backend/skill-frontmatter";
import { archiveCall } from "./archive-effects";

const WORKSPACE_SKILL_FOLDERS = [
  ...new Set(AGENT_PROVIDER_DESCRIPTORS.flatMap((descriptor) => descriptor.skillFolders)),
];
export const MAX_LISTED_SKILLS = 10_000;
const MAX_SKILL_FILE_BYTES = 256 * 1024;

export const listFolderSkills = Effect.fn("SkillFolder.listFolderSkills")(function* (
  agent: Pick<AgentSummary, "provider" | "workspacePath">,
  exclude: ReadonlySet<string>,
  reads: readonly [string, ...string[]],
  providerHomeSkills: ReadonlySet<string> = new Set(),
): Effect.fn.Return<InstalledSkill[]> {
  const skills: InstalledSkill[] = [];
  for (const [slug, folders] of yield* skillFoldersEffect(agent.workspacePath, reads, exclude)) {
    const readable = folders.find((folder) => reads.includes(folder));
    const folder = readable ?? folders[0] ?? reads[0];
    const skill = yield* readFolderSkillEffect(agent.workspacePath, folder, slug);
    skills.push(
      readable || skill.problem || providerHomeSkills.has(slug)
        ? skill
        : {
            ...skill,
            problem: sourceText("error.skill.folderNotRead", {
              provider: agentProviderCliName(agent.provider),
              folder,
              target: reads[0],
            }),
          },
    );
  }
  return skills.sort((left, right) => left.name.localeCompare(right.name));
});

export const providerHomeSkillNames = Effect.fn("SkillFolder.providerHomeSkillNames")(function* (
  providerHome: string | null,
) {
  return providerHome === null ? new Set<string>() : yield* skillFolderNames(join(providerHome, "skills"));
});

export const listHomeFolderSkills = Effect.fn("SkillFolder.listHomeFolderSkills")(function* (
  exclude: ReadonlySet<string>,
  limit: number,
) {
  return (yield* listHomeSkills(limit))
    .filter((skill) => !exclude.has(skill.slug))
    .map(
      (skill): InstalledSkill => ({
        skillId: homeSkillTagId(skill.slug),
        slug: skill.slug,
        name: skill.slug,
        installedVersion: 1,
        availableVersion: 1,
        state: "installed",
        enabled: true,
        origin: "workspace",
        description: skill.description,
        location: `~/${HOME_SKILL_FOLDER}/${skill.slug}`,
      }),
    );
});

const skillFoldersEffect = Effect.fn("SkillFolder.skillFolders")(function* (
  root: string,
  reads: readonly string[],
  exclude: ReadonlySet<string>,
): Effect.fn.Return<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  const folders = [
    ...WORKSPACE_SKILL_FOLDERS.filter((folder) => reads.includes(folder)),
    ...reads.filter((folder) => !WORKSPACE_SKILL_FOLDERS.includes(folder)),
    ...WORKSPACE_SKILL_FOLDERS.filter((folder) => !reads.includes(folder)),
  ];
  for (const folder of folders) {
    const entries = yield* archiveCall(() => readdir(join(root, folder), { withFileTypes: true })).pipe(
      Effect.orElseSucceed((): Dirent[] => []),
    );
    const names = entries
      .map((entry) => entry.name)
      .filter((name) => !name.startsWith(".") && !name.includes(".openbot-") && !exclude.has(name))
      .sort();
    for (const name of names) {
      if (found.size >= MAX_LISTED_SKILLS && !found.has(name)) continue;
      const directory = join(root, folder, name);
      const info = yield* Effect.option(archiveCall(() => stat(directory)));
      if (Option.isNone(info) || !info.value.isDirectory()) continue;
      if (yield* pathExistsEffect(join(directory, SKILL_OWNERSHIP_MARKER))) continue;
      if (!(yield* pathExistsEffect(join(directory, "SKILL.md")))) continue;
      found.set(name, [...(found.get(name) ?? []), folder]);
    }
  }
  return found;
});

const readFolderSkillEffect = Effect.fn("SkillFolder.readFolderSkill")(function* (
  workspace: string,
  folder: string,
  slug: string,
): Effect.fn.Return<InstalledSkill> {
  const directory = join(workspace, folder, slug);
  const skill: InstalledSkill = {
    skillId: `workspace:${slug}`,
    slug,
    name: slug,
    installedVersion: 1,
    availableVersion: 1,
    state: "installed",
    enabled: true,
    origin: "workspace",
    location: `${folder}/${slug}`,
  };
  const file = join(directory, "SKILL.md");
  const info = yield* Effect.option(archiveCall(() => stat(file)));
  if (Option.isSome(info) && info.value.size > MAX_SKILL_FILE_BYTES)
    return { ...skill, problem: sourceText("error.skill.markdownTooLarge") };
  const text = yield* Effect.option(archiveCall(() => readFile(file, "utf8")));
  if (Option.isNone(info) || Option.isNone(text))
    return { ...skill, problem: sourceText("error.skill.markdownUnreadable") };
  const checked = readSkillFrontmatter(text.value, slug);
  if (checked.problem === undefined) return { ...skill, description: checked.description };
  return {
    ...skill,
    ...(checked.description === undefined ? {} : { description: checked.description }),
    problem:
      checked.problem === "descriptionLength"
        ? sourceText("error.skill.descriptionLength", { limit: SKILL_DESCRIPTION_MAX_LENGTH })
        : checked.problem === "nameMismatch"
          ? sourceText("error.skill.nameMismatch", { slug })
          : checked.problem === "frontmatterMissing"
            ? sourceText("error.skill.frontmatterMissing")
            : sourceText("error.skill.frontmatterInvalid"),
  };
});

const pathExistsEffect = (path: string) =>
  archiveCall(() => lstat(path)).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
