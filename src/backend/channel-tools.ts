import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { z } from "zod";
import { channelHistoryScopeShape } from "./channel-history-scope";
import { CHANNEL_REPLY_CHARACTERS, CHANNEL_REPLY_LIMIT } from "./channel-replies";
import {
  advertisedRoutineScheduleZodSchema,
  routineInstructionZodSchema,
  routineLimitPolicyZodSchema,
  routineMissedPolicyUpdateZodSchema,
  routineMissedPolicyZodSchema,
  routineScheduleZodSchema,
} from "./routine-tool-schema";

const handoff = {
  recipientAgentId: z.string(),
  task: z.string().min(1).max(INPUT_LIMITS.messageText),
  expectedResult: z.string().min(1).max(INPUT_LIMITS.messageText),
  sourceMessageIds: z.array(z.string()).min(1),
  resources: z
    .array(z.string())
    .describe('Optional locks: "browser" or "workspace:<abs path>" to serialize overlapping tasks.')
    .optional(),
  dependencies: z.array(z.string()).optional(),
};

const PERSON_ONLY = "This channel only; person-started tasks only.";

export const CHANNEL_TOOL_DEFINITIONS: readonly {
  name: string;
  description: string;
  shape: z.ZodRawShape;
  advertisedSchema?: z.ZodType;
}[] = [
  {
    name: "channel_history",
    description:
      "Read earlier channel messages newest-first (filter via after/before/taskIds/excludeTaskIds; page via olderCursor as beforeSequence). Read-only.",
    shape: {
      beforeSequence: z.number().int().min(0).optional(),
      attachmentId: z.string().optional(),
      messageId: z.string().optional(),
      offset: z.number().int().min(0).optional(),
      ...channelHistoryScopeShape,
    },
  },
  {
    name: "channel_assign",
    description:
      "Delegate a channel subtask to another member (you remain owner and integrate results; end turn to wait). Channel tasks only.",
    shape: { ...handoff, replacesTaskIds: z.array(z.string()).optional() },
  },
  {
    name: "channel_transfer",
    description: "Transfer this whole channel task to another member and end your turn.",
    shape: handoff,
  },
  {
    name: "channel_result",
    description: "Publish final task result once in the shared chat and end your turn.",
    shape: { text: z.string().min(1).max(INPUT_LIMITS.messageText) },
  },
  {
    name: "channel_reply",
    description: `Short reply to another channel member to ask/clarify/correct (grants 1 turn; end turn to wait; max ${CHANNEL_REPLY_LIMIT} per request; no ack-only replies).`,
    shape: {
      messageId: z.string().min(1).max(INPUT_LIMITS.identifier),
      text: z.string().min(1).max(CHANNEL_REPLY_CHARACTERS),
    },
  },
  {
    name: "channel_cancel",
    description: `Cancel another channel run you own by taskId (stops queued/running subtasks). ${PERSON_ONLY}`,
    shape: { taskId: z.string().min(1).max(INPUT_LIMITS.identifier) },
  },
  {
    name: "channel_remember",
    description: `Save one durable channel fact (<= ${INPUT_LIMITS.agentMemoryText} chars; immediate).`,
    shape: {
      text: z.string().min(1).max(INPUT_LIMITS.agentMemoryText),
      forgetMemoryIds: z
        .array(z.string().min(1).max(INPUT_LIMITS.identifier))
        .max(INPUT_LIMITS.channelMemories)
        .optional(),
    },
  },
  {
    name: "channel_forget_memory",
    description: "Delete one saved channel memory by memoryId when asked.",
    shape: { memoryId: z.string().max(INPUT_LIMITS.agentMemoryText).optional() },
  },
  {
    name: "channel_add_member",
    description: `Add an agent (id from list_agents) to this channel when asked. ${PERSON_ONLY}`,
    shape: { agentId: z.string().min(1).max(INPUT_LIMITS.identifier) },
  },
  {
    name: "channel_remove_member",
    description: `Remove another agent from this channel when asked (stops its open tasks). ${PERSON_ONLY}`,
    shape: { agentId: z.string().min(1).max(INPUT_LIMITS.identifier) },
  },
  {
    name: "channel_set_instructions",
    description: `Replace channel instructions (empty clears). ${PERSON_ONLY}`,
    shape: { instructions: z.string().max(INPUT_LIMITS.agentDescription) },
  },
  {
    name: "channel_list_routines",
    description: `List this channel's scheduled routines before changing/deleting. ${PERSON_ONLY}`,
    shape: {},
  },
  {
    name: "channel_create_routine",
    description: `Create an active scheduled routine for this channel (server timezone by default; >=3 min). ${PERSON_ONLY}`,
    shape: {
      name: z.string().min(1).max(INPUT_LIMITS.routineName),
      instruction: routineInstructionZodSchema,
      schedule: routineScheduleZodSchema,
      active: z.boolean().optional(),
      timezone: z.string().min(1).max(128).describe("IANA timezone.").optional(),
      limitPolicy: routineLimitPolicyZodSchema.optional(),
      missedPolicy: routineMissedPolicyZodSchema.optional(),
    },
    advertisedSchema: z.strictObject({
      name: z.string(),
      instruction: z.string().describe("Self-contained task."),
      schedule: advertisedRoutineScheduleZodSchema,
      active: z.boolean().optional(),
      timezone: z.string().optional().describe("IANA timezone."),
      limitPolicy: routineLimitPolicyZodSchema.optional(),
      missedPolicy: routineMissedPolicyZodSchema.optional(),
    }),
  },
  {
    name: "channel_update_routine",
    description: `Update, pause, or resume a channel routine (omitted fields stay). ${PERSON_ONLY}`,
    shape: {
      routineId: z.string().min(1).max(INPUT_LIMITS.identifier),
      name: z.string().min(1).max(INPUT_LIMITS.routineName).optional(),
      instruction: routineInstructionZodSchema.describe("New text").optional(),
      schedule: routineScheduleZodSchema.optional(),
      active: z.boolean().optional(),
      limitPolicy: routineLimitPolicyZodSchema.optional(),
      missedPolicy: routineMissedPolicyUpdateZodSchema.optional(),
    },
    advertisedSchema: z.strictObject({
      routineId: z.string(),
      name: z.string().optional(),
      instruction: z.string().optional(),
      schedule: advertisedRoutineScheduleZodSchema.optional(),
      active: z.boolean().optional(),
      limitPolicy: routineLimitPolicyZodSchema.optional(),
      missedPolicy: routineMissedPolicyUpdateZodSchema.optional(),
    }),
  },
  {
    name: "channel_delete_routine",
    description: `Delete a channel routine. ${PERSON_ONLY}`,
    shape: { routineId: z.string().min(1).max(INPUT_LIMITS.identifier) },
  },
];
