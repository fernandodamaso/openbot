import { type DynamicRecord, isDynamicRecord } from "../runtime-values";

export const TEAM_PROMPT_TEAMMATE_ASKED_CAPABILITY = "prompt-teammate-asked-v1";

function promptsOf(value: unknown): DynamicRecord[] {
  if (!isDynamicRecord(value)) return [];
  if (value.type === "prompt") return [value];
  const snapshot = value.type === "runtime-snapshot" ? value.snapshot : value;
  if (!isDynamicRecord(snapshot) || !Array.isArray(snapshot.pendingPrompts)) return [];
  return snapshot.pendingPrompts.filter(isDynamicRecord);
}

function promptKey(prompt: DynamicRecord): string {
  return JSON.stringify([prompt.agentId ?? prompt.botId, prompt.threadId, prompt.turnId, prompt.requestId]);
}

export function addPromptTeammateMarks(target: unknown, source: unknown): void {
  const asked = new Set(
    promptsOf(source)
      .filter((prompt) => prompt.teammateAsked === true)
      .map(promptKey),
  );
  if (asked.size === 0) return;
  for (const prompt of promptsOf(target))
    if (asked.has(promptKey(prompt))) Object.assign(prompt, { teammateAsked: true });
}
