import { AGENT_PROVIDERS, AGENT_REASONING_EFFORTS, CONVERSATION_SUBAGENT_TITLE_LIMIT } from "@openbot/contracts/ipc";
import { z } from "zod";

export const DELEGATE_TASK_TOOL = "delegate_task";

const DELEGATE_TASK_ROLES = ["implementation", "research", "review", "design", "test", "general"] as const;
export type DelegateTaskRole = (typeof DELEGATE_TASK_ROLES)[number];

export const delegateTaskToolSchema = z.strictObject({
  task: z.string().trim().min(1).max(12_000),
  title: z.string().trim().min(1).max(CONVERSATION_SUBAGENT_TITLE_LIMIT).optional(),
  role: z.enum(DELEGATE_TASK_ROLES).optional(),
  provider: z.enum(AGENT_PROVIDERS).optional(),
  model: z.string().trim().min(1).max(160).optional(),
  reasoningEffort: z.enum(AGENT_REASONING_EFFORTS).optional(),
  tools: z.boolean().optional(),
});

export type DelegateTaskInput = z.infer<typeof delegateTaskToolSchema>;
