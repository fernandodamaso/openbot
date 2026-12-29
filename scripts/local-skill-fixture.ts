import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Result } from "effect";
import { CentralAuthManager } from "../src/main/central-auth-manager";
import { LocalSkillLibrary } from "../src/main/local-skill-library";
import { localSkillTools } from "../src/main/local-skill-tools";
import { createNewAgentSkillsStore } from "../src/main/new-agent-skills-store";
import { SkillMarketplaceService } from "../src/main/skill-marketplace-service";
import { agentSummary } from "./channel-service-e2e-support";

type ScenarioResult = Record<string, string | null>;

export type SkillContext = Awaited<ReturnType<typeof createSkillContext>>;

export async function failure<A, E extends { cause: unknown }>(effect: Effect.Effect<A, E>): Promise<string | null> {
  const result = await Effect.runPromise(Effect.result(effect));
  if (Result.isSuccess(result)) return null;
  const cause = result.failure.cause;
  return cause instanceof Error ? cause.message : String(cause);
}

async function createSkillContext(root: string, agentId: string, skillText: string) {
  const workspace = join(root, "workspace");
  await mkdir(join(workspace, "source"), { recursive: true });
  const agent = agentSummary({ id: agentId, name: "Skill Agent", model: "gpt-5", workspacePath: workspace });
  const list = [agent];
  const agents = () => list;
  const addAgent = async (id: string) => {
    const workspacePath = join(root, id);
    await mkdir(workspacePath);
    list.push({ ...agent, id, workspacePath });
  };
  const newAgentSkills = createNewAgentSkillsStore(join(root, "new-agent-skills.json"));
  const library = new LocalSkillLibrary(join(root, "library"), agents);
  const auth = new CentralAuthManager({
    apiUrl: "https://example.invalid",
    storagePath: join(root, "auth.json"),
    canPersist: () => false,
    encrypt: (value) => Buffer.from(value),
    decrypt: (value) => value.toString("utf8"),
  });
  let pendingEdit: { target: string; edit: () => Promise<void> } | undefined;
  const editBeforeBackup = (target: string, edit: () => Promise<void>) => {
    pendingEdit = { target, edit };
  };
  const heldFolders = new Set<string>();
  const service = new SkillMarketplaceService(
    auth,
    agents,
    () => Effect.void,
    library,
    undefined,
    undefined,
    undefined,
    undefined,
    newAgentSkills,
    undefined,
    async (from, to) => {
      if (pendingEdit?.target === from) {
        const { edit } = pendingEdit;
        pendingEdit = undefined;
        await edit();
      }
      if (heldFolders.has(from)) throw Object.assign(new Error("The folder is in use."), { code: "EPERM" });
      await rename(from, to);
    },
  );
  const tools = localSkillTools(service);
  await writeFile(join(workspace, "source/SKILL.md"), skillText);
  const { id: skillId, slug } = await Effect.runPromise(tools.create({ agentId, sourcePath: "source" }));
  const editIsPending = () => pendingEdit !== undefined;
  return {
    workspace,
    library,
    service,
    tools,
    skillId,
    slug,
    newAgentSkills,
    addAgent,
    agents,
    editBeforeBackup,
    editIsPending,
    heldFolders,
  };
}

export function skillScenarios(agentId: string, tempPrefix: string, skillText: string) {
  const report: Array<{ name: string; passed: boolean; result?: ScenarioResult; error?: string }> = [];
  const scenario = async (name: string, run: (context: SkillContext) => Promise<ScenarioResult>) => {
    const root = await mkdtemp(join(tmpdir(), tempPrefix));
    try {
      const context = await createSkillContext(root, agentId, skillText);
      const result = await run(context);
      assert.equal(context.editIsPending(), false, "The update reached the edited folder.");
      report.push({ name, passed: true, result });
    } catch (error) {
      report.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
  return { report, scenario };
}
