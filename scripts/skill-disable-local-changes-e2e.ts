import assert from "node:assert/strict";
import { chmod, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { failure, type SkillContext, skillScenarios } from "./local-skill-fixture";

const AGENT_ID = "agent-24486";
const AGENTS_COPY = ".agents/skills";
const CLAUDE_COPY = ".claude/skills";
const ORIGINAL = skillMarkdown("Revision 1.");

function skillMarkdown(body: string): string {
  return `---\nname: Demo Skill\ndescription: First.\n---\n\n${body}\n`;
}

function copyPath(context: SkillContext, copy: string, file = "SKILL.md"): string {
  return join(context.workspace, copy, context.slug, file);
}

async function readCopy(context: SkillContext, copy: string, file = "SKILL.md"): Promise<string> {
  return readFile(copyPath(context, copy, file), "utf8");
}

async function setEnabled(context: SkillContext, enabled: boolean): Promise<string | null> {
  return failure(context.service.setEnabled({ agentId: AGENT_ID, skillId: context.skillId, enabled }));
}

async function skillState(context: SkillContext): Promise<string> {
  const [skill] = await Effect.runPromise(context.service.listInstalled(AGENT_ID));
  assert.ok(skill, "The agent has the skill.");
  return `${skill.enabled ? "on" : "off"}:${skill.state}`;
}

async function roundTrip(context: SkillContext): Promise<Record<string, string | null>> {
  const disable = await setEnabled(context, false);
  assert.equal(disable, null);
  const off = await skillState(context);
  const enable = await setEnabled(context, true);
  assert.equal(enable, null);
  const on = await skillState(context);
  return { disable, off, enable, on };
}

const { report, scenario } = skillScenarios(AGENT_ID, "openbot-skill-24486-", ORIGINAL);

await scenario("A A skill with no changes turns off and on", async (context) => {
  const result = await roundTrip(context);
  assert.equal(result.off, "off:installed");
  assert.equal(result.on, "on:installed");
  assert.equal(await readCopy(context, CLAUDE_COPY), ORIGINAL);
  return result;
});

await scenario("B The same change in both copies turns off and comes back", async (context) => {
  const edited = skillMarkdown("Edited in both copies.");
  for (const copy of [AGENTS_COPY, CLAUDE_COPY]) await writeFile(copyPath(context, copy), edited);
  const result = await roundTrip(context);
  assert.equal(result.off, "off:modified");
  assert.equal(result.on, "on:modified");
  for (const copy of [AGENTS_COPY, CLAUDE_COPY]) assert.equal(await readCopy(context, copy), edited);
  return result;
});

await scenario("C A change only in the Codex copy turns off and comes back", async (context) => {
  const edited = skillMarkdown("Edited by Codex.");
  await writeFile(copyPath(context, AGENTS_COPY), edited);
  const result = await roundTrip(context);
  assert.equal(result.on, "on:modified");
  for (const copy of [AGENTS_COPY, CLAUDE_COPY]) assert.equal(await readCopy(context, copy), edited);
  return result;
});

await scenario("D A change only in the Claude copy turns off and comes back", async (context) => {
  const edited = skillMarkdown("Edited by Claude.");
  await writeFile(copyPath(context, CLAUDE_COPY), edited);
  await writeFile(copyPath(context, CLAUDE_COPY, "run.sh"), "#!/bin/sh\necho run\n");
  await chmod(copyPath(context, CLAUDE_COPY, "run.sh"), 0o755);
  const result = await roundTrip(context);
  assert.equal(result.on, "on:modified");
  for (const copy of [AGENTS_COPY, CLAUDE_COPY]) {
    assert.equal(await readCopy(context, copy), edited);
    assert.ok((await stat(copyPath(context, copy, "run.sh"))).mode & 0o100, "The script stays executable.");
  }
  return { ...result, executable: "kept" };
});

await scenario("E Different changes in the two copies refuse and keep both", async (context) => {
  const codexEdit = skillMarkdown("Edited by Codex.");
  const claudeEdit = skillMarkdown("Edited by Claude.");
  await writeFile(copyPath(context, AGENTS_COPY), codexEdit);
  await writeFile(copyPath(context, CLAUDE_COPY), claudeEdit);
  const disable = await setEnabled(context, false);
  assert.equal(disable, sourceText("error.skill.disableDifferentChanges"));
  const state = await skillState(context);
  assert.equal(state, "on:modified");
  assert.equal(await readCopy(context, AGENTS_COPY), codexEdit);
  assert.equal(await readCopy(context, CLAUDE_COPY), claudeEdit);
  return { disable, state };
});

await scenario("F A changed copy with a symbolic link refuses and stays", async (context) => {
  await symlink("SKILL.md", copyPath(context, CLAUDE_COPY, "link.md"));
  const disable = await setEnabled(context, false);
  assert.equal(disable, sourceText("error.skill.symlinks"));
  const state = await skillState(context);
  assert.equal(state, "on:modified");
  assert.equal(await readCopy(context, CLAUDE_COPY, "link.md"), ORIGINAL);
  return { disable, state };
});

await scenario("G A copy with a missing file next to a changed copy refuses and keeps both", async (context) => {
  const edited = skillMarkdown("Edited by Claude.");
  await writeFile(copyPath(context, CLAUDE_COPY), edited);
  await rm(copyPath(context, AGENTS_COPY));
  const disable = await setEnabled(context, false);
  assert.equal(disable, sourceText("error.skill.disableNeedsRepair"));
  const state = await skillState(context);
  assert.equal(state, "on:modified");
  assert.equal(await readCopy(context, CLAUDE_COPY), edited);
  return { disable, state };
});

await scenario(
  "H The same change with an executable file in one copy turns off and keeps the mode",
  async (context) => {
    const edited = skillMarkdown("Edited in both copies.");
    for (const copy of [AGENTS_COPY, CLAUDE_COPY]) {
      await writeFile(copyPath(context, copy), edited);
      await writeFile(copyPath(context, copy, "run.sh"), "#!/bin/sh\necho run\n");
    }
    await chmod(copyPath(context, CLAUDE_COPY, "run.sh"), 0o755);
    const result = await roundTrip(context);
    assert.equal(result.on, "on:modified");
    for (const copy of [AGENTS_COPY, CLAUDE_COPY]) {
      assert.equal(await readCopy(context, copy), edited);
      assert.ok((await stat(copyPath(context, copy, "run.sh"))).mode & 0o100, "The script stays executable.");
    }
    return { ...result, executable: "kept" };
  },
);

await scenario("I A failed lock write puts the changed copy back and keeps the skill on", async (context) => {
  const edited = skillMarkdown("Edited by Claude.");
  await writeFile(copyPath(context, CLAUDE_COPY), edited);
  const openbotFolder = join(context.workspace, ".openbot");
  await mkdir(join(openbotFolder, "skills-disabled"), { recursive: true });
  await mkdir(join(openbotFolder, "skills-removing"), { recursive: true });
  await chmod(openbotFolder, 0o500);
  const disable = await setEnabled(context, false).finally(() => chmod(openbotFolder, 0o700));
  assert.ok(disable, "The lock write fails.");
  const state = await skillState(context);
  assert.equal(state, "on:modified");
  assert.equal(await readCopy(context, CLAUDE_COPY), edited);
  const retry = await roundTrip(context);
  for (const copy of [AGENTS_COPY, CLAUDE_COPY]) assert.equal(await readCopy(context, copy), edited);
  return { state, ...retry };
});

await scenario("J A provider folder that cannot move puts everything back and keeps the skill on", async (context) => {
  const edited = skillMarkdown("Edited by Claude.");
  await writeFile(copyPath(context, CLAUDE_COPY), edited);
  const codexSkills = join(context.workspace, AGENTS_COPY);
  await chmod(codexSkills, 0o500);
  const disable = await setEnabled(context, false).finally(() => chmod(codexSkills, 0o700));
  assert.ok(disable, "The provider folder cannot move.");
  const state = await skillState(context);
  assert.equal(state, "on:modified");
  assert.equal(await readCopy(context, CLAUDE_COPY), edited);
  assert.equal(await readCopy(context, AGENTS_COPY), ORIGINAL);
  const retry = await roundTrip(context);
  for (const copy of [AGENTS_COPY, CLAUDE_COPY]) assert.equal(await readCopy(context, copy), edited);
  return { state, ...retry };
});

await scenario("K A linked set-aside folder refuses before any file moves", async (context) => {
  const edited = skillMarkdown("Edited by Claude.");
  await writeFile(copyPath(context, CLAUDE_COPY), edited);
  const outside = join(dirname(context.workspace), "outside");
  await mkdir(outside, { recursive: true });
  await symlink(outside, join(context.workspace, ".openbot", "skills-removing"));
  const disable = await setEnabled(context, false);
  assert.equal(disable, sourceText("error.skill.installPathSymlink"));
  const state = await skillState(context);
  assert.equal(state, "on:modified");
  assert.equal(await readCopy(context, CLAUDE_COPY), edited);
  assert.equal(await readCopy(context, AGENTS_COPY), ORIGINAL);
  return { disable, state };
});

await mkdir(".openbot-build", { recursive: true });
await writeFile(".openbot-build/skill-disable-local-changes-e2e.json", `${JSON.stringify(report, null, 2)}\n`);
if (report.some((entry) => !entry.passed)) process.exitCode = 1;
