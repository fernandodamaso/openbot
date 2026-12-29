import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type {
  CreateLocalSkillInput,
  InstalledSkill,
  LocalSkillRevisionInput,
  MarketplaceSkillDetail,
  ReviseLocalSkillInput,
  SetEnabledSkillInput,
  SkillConversationEvent,
  UninstallSkillInput,
} from "@openbot/contracts/ipc";
import { GITHUB_SKILL_ID_MAX_LENGTH, isFolderSkill, isSkillEnabled } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Result } from "effect";
import { z } from "zod";
import { capHeadTailText } from "../model-text-limit";
import type { ToolApprovalDecision } from "./attention-registry";
import { isNearId } from "./near-id";
import { ToolOperationFailed, toolStep } from "./tool-operation";

const sourcePath = z.string().min(1).max(INPUT_LIMITS.path);
const LOCAL_SKILL_ID = /^local-skill-[\da-f-]{36}$/u;
const skillId = z.string().trim().regex(LOCAL_SKILL_ID);
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const createSkillSchema = z.object({ sourcePath }).strict();
const reviseSkillSchema = z.object({ skillId, expectedRevision: revision, sourcePath }).strict();
export const readSkillSchema = z.object({ skillId, revision: revision.optional() }).strict();
const targetAgentId = z
  .string()
  .trim()
  .min(1)
  .max(INPUT_LIMITS.identifier)
  .describe("Id from list_agents. Omit for your own.")
  .optional();
const installedSkillId = z.string().trim().min(1).max(GITHUB_SKILL_ID_MAX_LENGTH);
const readSkillToolSchema = z.object({ skillId: installedSkillId, revision: revision.optional() }).strict();
export const installLocalSkillSchema = z.object({ agentId: targetAgentId, skillId, revision }).strict();
const setSkillEnabledSchema = z
  .object({ agentId: targetAgentId, skillId: installedSkillId, enabled: z.boolean() })
  .strict();
const uninstallSkillSchema = z.object({ agentId: targetAgentId, skillId: installedSkillId }).strict();

export interface UnreadableLocalSkill {
  skillId: string;
  error: string;
}

export interface LocalSkillListing {
  skills: MarketplaceSkillDetail[];
  unreadable: UnreadableLocalSkill[];
}

export interface LocalSkillEdits {
  name: string;
  files: string[];
  fingerprint: string;
}

export interface SkillEditsQuestion {
  agentId: string;
  name: string;
  files: readonly string[];
  fingerprint: string;
  replaceWith: number | null;
}

export type AskAboutSkillEdits = (
  question: SkillEditsQuestion,
) => Effect.Effect<ToolApprovalDecision, ToolOperationFailed>;

export interface StaleOwnFolders {
  older: string[];
  changed: string[];
}

interface SkillToolCaller {
  callerId?: string;
}

export interface LocalSkillTools {
  readonly managedSkillSlugs: ReadonlySet<string>;
  create(input: CreateLocalSkillInput & SkillToolCaller): Effect.Effect<MarketplaceSkillDetail, ToolOperationFailed>;
  revise(input: ReviseLocalSkillInput & SkillToolCaller): Effect.Effect<MarketplaceSkillDetail, ToolOperationFailed>;
  staleOwnFolders(
    input: LocalSkillRevisionInput & { agentId: string; revision: number },
  ): Effect.Effect<StaleOwnFolders>;
  separateFolders(input: { agentId: string; skillId: string }): Effect.Effect<string[]>;
  instructionsFile(input: { agentId: string; skill: InstalledSkill }): Effect.Effect<string | undefined>;
  list(): Effect.Effect<LocalSkillListing, ToolOperationFailed>;
  get(
    input: LocalSkillRevisionInput & SkillToolCaller,
  ): Effect.Effect<MarketplaceSkillDetail & { archivePath: string; separateFolders: string[] }, ToolOperationFailed>;
  install(
    input: LocalSkillRevisionInput & SkillToolCaller & { agentId: string; revision: number; replaceModified?: boolean },
  ): Effect.Effect<InstalledSkill, ToolOperationFailed>;
  edits(input: LocalSkillRevisionInput & { agentId: string }): Effect.Effect<LocalSkillEdits, ToolOperationFailed>;
  listInstalled(agentId: string): Effect.Effect<InstalledSkill[], ToolOperationFailed>;
  setEnabled(input: SetEnabledSkillInput): Effect.Effect<InstalledSkill, ToolOperationFailed>;
  uninstall(input: UninstallSkillInput): Effect.Effect<void, ToolOperationFailed>;
}

export const LOCAL_SKILL_TOOL_DEFINITIONS = [
  {
    name: "create_skill",
    description:
      "Create a reusable local skill from a folder inside your workspace after the user asks to create a skill. Follow openbot-skill-creator. Saves to the shared local library and installs for you. Does not publish or execute scripts.",
    shape: createSkillSchema.shape,
  },
  {
    name: "revise_skill",
    description:
      "Revise a local skill from a workspace folder when requested. Set expectedRevision to the version read. Installs for you only. Never edit installed copies. Built-ins are read-only.",
    shape: reviseSkillSchema.shape,
  },
  {
    name: "list_local_skills",
    description: "List shared skills stored on this computer, including their current revisions.",
    shape: {},
  },
  {
    name: "read_local_skill",
    description: "Read a local skill's instructions, file list and revision before using or revising it.",
    shape: readSkillToolSchema.shape,
  },
  {
    name: "install_local_skill",
    description:
      "Install a selected local skill revision for yourself or another local agent when the user asks to add or update it. Omit agentId for yourself. Preserves disabled state. If its files were changed, the owner first approves a card.",
    shape: installLocalSkillSchema.shape,
  },
  {
    name: "set_skill_enabled",
    description:
      "Turn an installed skill on or off for yourself or another local agent. Omit agentId for yourself. Get the skillId from read_agent. Refuses to turn off a skill whose files were changed.",
    shape: setSkillEnabledSchema.shape,
  },
  {
    name: "uninstall_skill",
    description:
      "Remove an installed skill from yourself or another local agent when the user asks. Omit agentId for yourself. Get the skillId from read_agent. If its files were changed, the owner first approves a card. Cannot remove a workspace folder skill. The local library keeps the skill.",
    shape: uninstallSkillSchema.shape,
  },
];

function installedSkillRead(skill: InstalledSkill, file: string | undefined) {
  return {
    id: skill.skillId,
    name: skill.name,
    origin: skill.origin ?? "marketplace",
    enabled: isSkillEnabled(skill),
    state: skill.state,
    installedVersion: skill.installedVersion,
    ...(skill.problem ? { problem: skill.problem } : {}),
    ...(file ? { instructionsFile: file } : {}),
  };
}

function skillToolSummary(skill: MarketplaceSkillDetail) {
  return {
    id: skill.id,
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    version: skill.version,
    updatedAt: skill.updatedAt,
  };
}

const LISTED_SKILL_FILES = 200;
const SKILL_INSTRUCTIONS_MAX_CHARS = 32_000;

function staleOwnFolderNotice(revision: number, source: string, { older, changed }: StaleOwnFolders): string | null {
  const folders = [...older, ...changed];
  if (folders.length === 0) return null;
  const files = folders.length > 1 ? "have other files" : "has other files";
  const saved = `Revision ${revision} is saved but not applied: your own ${folders.join(" and ")} still ${files}, and you keep using them.`;
  if (changed.length === 0)
    return `${saved} They are an older revision. To apply revision ${revision}, replace all files there with the files of ${source}, then call install_local_skill with revision ${revision}.`;
  return `${saved} ${changed.join(" and ")} also has content that no saved revision has. If it is this skill, bring the changes of ${source} into it, but keep that content and do not call install_local_skill. If it is a different skill with the same name, do not change it. Tell the user what you did.`;
}

function separateFoldersNotice(
  slug: string,
  folders: readonly string[],
  when: "installed" | "on install",
): { notice?: string } {
  if (folders.length === 0) return {};
  const names = folders.join(", ");
  const place =
    "each as a skill of its own next to the main skill folder (.agents/skills/<folder> and .claude/skills/<folder> while the skill is on)";
  const moved =
    when === "installed"
      ? `No file is missing. OpenBot installed these folders of skills/ ${place}. Folders: ${names}.`
      : `An install puts these folders of skills/ ${place}. Folders: ${names}.`;
  return {
    notice: `${moved} In the installed SKILL.md, a link to skills/<folder>/ does not work. If the skill has such links, correct them in the source folder and use revise_skill; never edit the installed copy. Link to ../<folder>/, or rename the folder so that its name does not start with "${slug}-": it then stays in the main skill folder.`,
  };
}

function skillToolDetail(skill: MarketplaceSkillDetail) {
  return {
    ...skillToolSummary(skill),
    files: skill.files.slice(0, LISTED_SKILL_FILES),
    ...(skill.files.length > LISTED_SKILL_FILES ? { moreFiles: skill.files.length - LISTED_SKILL_FILES } : {}),
    instructions: capHeadTailText(skill.instructions, SKILL_INSTRUCTIONS_MAX_CHARS),
    ...(skill.examplePrompt ? { examplePrompt: skill.examplePrompt } : {}),
  };
}

const skillEditsFailure = (message: string) => new ToolOperationFailed({ cause: new Error(message) });

const withSkillEdits = Effect.fn("SkillTools.withEdits")(function* <A>(input: {
  api: LocalSkillTools;
  target: { agentId: string; skillId: string; revision?: number };
  refusal: string;
  ask: AskAboutSkillEdits | undefined;
  run: (discardEdits: boolean) => Effect.Effect<A, ToolOperationFailed>;
}): Effect.fn.Return<A, ToolOperationFailed> {
  const { api, target, refusal, ask, run } = input;
  const first = yield* Effect.result(run(false));
  if (Result.isSuccess(first)) return first.success;
  const { cause } = first.failure;
  if (!(cause instanceof Error) || cause.message !== refusal) return yield* first.failure;
  if (!ask)
    return yield* skillEditsFailure(
      "This skill has local changes, and only the owner can discard them. Do not retry in this turn and do not change the installed files. Tell the user to ask for this in your OpenBot chat, or to open Skills in the agent's settings and select Update or Uninstall there.",
    );
  const shown = yield* api.edits(target);
  if (shown.files.length === 0) return yield* first.failure;
  const decision = yield* ask({
    agentId: target.agentId,
    name: shown.name,
    files: shown.files,
    fingerprint: shown.fingerprint,
    replaceWith: target.revision ?? null,
  });
  if (decision === "cancel")
    return yield* skillEditsFailure("Nobody answered the card, so the installed skill and its local changes stay.");
  if (decision !== "accept")
    return yield* skillEditsFailure(
      "The user selected Keep my edits, so the installed skill and its local changes stay. Do not replace or remove it another way, and do not ask again for this request.",
    );
  const current = yield* api.edits(target);
  if (current.fingerprint !== shown.fingerprint)
    return yield* skillEditsFailure(
      "The installed skill changed while the card was open, so nothing was replaced or removed. Call this tool again once: the user then sees a new card.",
    );
  return yield* run(true);
});

const LIBRARY_SKILL_TOOLS: ReadonlySet<string> = new Set(["read_local_skill", "revise_skill", "install_local_skill"]);
const INSTALLED_SKILL_TOOLS: ReadonlySet<string> = new Set(["set_skill_enabled", "uninstall_skill"]);

const knownSkills = Effect.fn("SkillTools.known")(function* (
  api: LocalSkillTools,
  tool: string,
  target: () => string,
): Effect.fn.Return<{ id: string; name: string }[], ToolOperationFailed> {
  if (LIBRARY_SKILL_TOOLS.has(tool)) return (yield* api.list()).skills;
  if (!INSTALLED_SKILL_TOOLS.has(tool)) return [];
  const installed = yield* api.listInstalled(yield* toolStep(target));
  return installed.map((skill) => ({ id: skill.skillId, name: skill.name }));
});

const nameNearSkill = Effect.fn("SkillTools.nameNear")(function* (
  api: LocalSkillTools,
  tool: string,
  args: unknown,
  targetAgent: (agentId: string | undefined) => string,
  failure: ToolOperationFailed,
): Effect.fn.Return<never, ToolOperationFailed> {
  if (!isDynamicRecord(args) || typeof args.skillId !== "string") return yield* failure;
  const { agentId } = args;
  const id = args.skillId.trim();
  const target = () => targetAgent(typeof agentId === "string" ? agentId : undefined);
  const known = yield* knownSkills(api, tool, target).pipe(Effect.orElseSucceed(() => []));
  if (known.some((skill) => skill.id === id)) return yield* failure;
  const [near, ...others] = known.filter((skill) => LOCAL_SKILL_ID.test(skill.id) && isNearId(id, skill.id));
  if (!near || others.length > 0) return yield* failure;
  return yield* new ToolOperationFailed({
    cause: new Error(sourceText("error.skill.localIdNear", { id, name: JSON.stringify(near.name), nearId: near.id })),
  });
});

export const runLocalSkillTool = (
  api: LocalSkillTools,
  agentId: string,
  tool: string,
  args: unknown,
  targetAgent: (agentId: string | undefined) => string,
  onChanged?: (event: SkillConversationEvent) => void,
  askAboutEdits?: AskAboutSkillEdits,
) =>
  runSkillTool(api, agentId, tool, args, targetAgent, onChanged, askAboutEdits).pipe(
    Effect.catch((failure) => nameNearSkill(api, tool, args, targetAgent, failure)),
  );

const runSkillTool = Effect.fn("SkillTools.run")(function* (
  api: LocalSkillTools,
  agentId: string,
  tool: string,
  args: unknown,
  targetAgent: (agentId: string | undefined) => string,
  onChanged?: (event: SkillConversationEvent) => void,
  askAboutEdits?: AskAboutSkillEdits,
) {
  if (
    (tool === "read_local_skill" || tool === "revise_skill") &&
    isDynamicRecord(args) &&
    typeof args.skillId === "string" &&
    api.managedSkillSlugs.has(args.skillId)
  ) {
    return yield* new ToolOperationFailed({
      cause: new Error(sourceText("error.skill.managedReadOnly", { slug: args.skillId })),
    });
  }
  switch (tool) {
    case "create_skill": {
      const input = yield* toolStep(() => createSkillSchema.parse(args));
      const skill = yield* api.create({ agentId, callerId: agentId, ...input });
      onChanged?.({ action: "created", skillId: skill.id, revision: skill.version, skillName: skill.name });
      const folders = yield* api.separateFolders({ agentId, skillId: skill.id });
      return { ...skillToolDetail(skill), ...separateFoldersNotice(skill.slug, folders, "installed") };
    }
    case "revise_skill": {
      const input = yield* toolStep(() => reviseSkillSchema.parse(args));
      const skill = yield* api.revise({ agentId, callerId: agentId, ...input });
      onChanged?.({ action: "revised", skillId: skill.id, revision: skill.version, skillName: skill.name });
      const stale = yield* api.staleOwnFolders({ agentId, skillId: skill.id, revision: skill.version });
      const notice = staleOwnFolderNotice(skill.version, input.sourcePath, stale);
      if (notice) return { ...skillToolDetail(skill), notice };
      const folders = yield* api.separateFolders({ agentId, skillId: skill.id });
      return { ...skillToolDetail(skill), ...separateFoldersNotice(skill.slug, folders, "installed") };
    }
    case "read_local_skill": {
      const input = yield* toolStep(() => readSkillToolSchema.parse(args));
      if (!LOCAL_SKILL_ID.test(input.skillId)) {
        const installed = (yield* api.listInstalled(agentId)).find(
          (skill) =>
            skill.skillId === input.skillId &&
            (input.revision === undefined || input.revision === skill.installedVersion),
        );
        if (!installed) return yield* new ToolOperationFailed({ cause: new Error(sourceText("error.skill.notFound")) });
        return installedSkillRead(installed, yield* api.instructionsFile({ agentId, skill: installed }));
      }
      const skill = yield* api.get({
        callerId: agentId,
        skillId: input.skillId,
        ...(input.revision === undefined ? {} : { revision: input.revision }),
      });
      return {
        ...skillToolDetail(skill),
        archivePath: skill.archivePath,
        ...separateFoldersNotice(skill.slug, skill.separateFolders, "on install"),
      };
    }
    case "install_local_skill": {
      const input = yield* toolStep(() => installLocalSkillSchema.parse(args));
      const target = yield* toolStep(() => targetAgent(input.agentId));
      const skill = yield* withSkillEdits({
        api,
        target: { agentId: target, skillId: input.skillId, revision: input.revision },
        refusal: sourceText("error.skill.replaceModified"),
        ask: askAboutEdits,
        run: (replaceModified) => api.install({ ...input, agentId: target, callerId: agentId, replaceModified }),
      });
      onChanged?.({
        action: "installed",
        skillId: skill.skillId,
        revision: skill.installedVersion,
        skillName: skill.name,
      });
      const folders = yield* api.separateFolders({ agentId: target, skillId: skill.skillId });
      return { ...skill, ...separateFoldersNotice(skill.slug, folders, "installed") };
    }
    case "list_local_skills": {
      const { skills, unreadable } = yield* api.list();
      const listed = skills.map(skillToolSummary);
      return unreadable.length ? { skills: listed, unreadable } : listed;
    }
    case "set_skill_enabled": {
      const input = yield* toolStep(() => setSkillEnabledSchema.parse(args));
      const target = yield* toolStep(() => targetAgent(input.agentId));
      return yield* api.setEnabled({ ...input, agentId: target }).pipe(
        Effect.catch((failure) =>
          api.listInstalled(target).pipe(
            Effect.orElseSucceed((): InstalledSkill[] => []),
            Effect.flatMap((skills) => {
              const location = skills.find(
                (skill) => skill.skillId === input.skillId && isFolderSkill(skill),
              )?.location;
              return Effect.fail(
                location === undefined
                  ? failure
                  : new ToolOperationFailed({
                      cause: new Error(sourceText("error.skill.folderSkillToggle", { location })),
                    }),
              );
            }),
          ),
        ),
      );
    }
    case "uninstall_skill": {
      const input = yield* toolStep(() => uninstallSkillSchema.parse(args));
      const target = yield* toolStep(() => targetAgent(input.agentId));
      const installed = yield* api.listInstalled(target);
      if (!installed.some((skill) => skill.skillId === input.skillId && skill.origin !== "workspace")) {
        return yield* new ToolOperationFailed({ cause: new Error(sourceText("error.skill.notFound")) });
      }
      yield* withSkillEdits({
        api,
        target: { agentId: target, skillId: input.skillId },
        refusal: sourceText("error.skill.removeModified"),
        ask: askAboutEdits,
        run: (removeModified) => api.uninstall({ agentId: target, skillId: input.skillId, removeModified }),
      });
      return { agentId: target, skillId: input.skillId, removed: true };
    }
    default:
      return yield* new ToolOperationFailed({ cause: new Error("Unknown local skill tool.") });
  }
});
