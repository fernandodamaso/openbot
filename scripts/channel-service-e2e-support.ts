import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { AgentSummary, ChannelTask } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { ChannelImages } from "../src/backend/channel-images";
import { ChannelService } from "../src/backend/channel-service";
import type { ChannelAssignment } from "../src/backend/channel-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import type { OpenBotDatabase } from "../src/backend/openbot-database";

type ChannelHooks = ConstructorParameters<typeof ChannelService>[3];

export const agentSummary = (fields: Partial<AgentSummary> & Pick<AgentSummary, "id">): AgentSummary => ({
  name: fields.id,
  title: "",
  description: "",
  notifications: false,
  provider: "codex",
  model: "gpt-5.5",
  reasoningEffort: "medium",
  threadId: null,
  workspacePath: "/workspace",
  preview: "",
  updatedAt: null,
  avatarSeed: fields.id,
  avatarHue: null,
  avatarUrl: null,
  ...fields,
});

export function channelTask(
  fields: Partial<ChannelTask> & Pick<ChannelTask, "channelId" | "ownerAgentId">,
): ChannelTask {
  const id = fields.id ?? randomUUID();
  return {
    id,
    parentTaskId: null,
    rootTaskId: id,
    requestMessageId: randomUUID(),
    instruction: "E2E task",
    attachmentDraftIds: [],
    expectedResult: "",
    sourceMessageIds: [],
    dependencies: [],
    resources: [],
    state: "running",
    revision: 0,
    assignmentCount: 0,
    error: null,
    ...fields,
  };
}

export const channelAssignment = (task: ChannelTask, fields: Partial<ChannelAssignment> = {}): ChannelAssignment => ({
  id: randomUUID(),
  channelId: task.channelId,
  taskId: task.id,
  agentId: task.ownerAgentId ?? "",
  taskRevision: task.revision,
  requestMessageId: task.requestMessageId,
  resources: [],
  deliveryId: null,
  turnId: null,
  state: "running",
  throughSequence: 0,
  summaryVersion: 0,
  awaitedTaskIds: [],
  pendingRevision: null,
  pendingOutcome: null,
  ...fields,
});

export const isActiveAssignment = ({ state }: ChannelAssignment): boolean =>
  state === "starting" || state === "running" || state === "queued";

export async function untilDefined<T>(read: () => T | undefined, what: string, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
    await new Promise((done) => setImmediate(done));
  }
}

export function createChannelService(
  database: OpenBotDatabase,
  directory: string,
  hooks: Pick<ChannelHooks, "agents"> & Partial<ChannelHooks>,
): { service: ChannelService; mailbox: MailboxStore } {
  const mailbox = new MailboxStore(directory, join(directory, "shared"), database);
  const service = new ChannelService(database, mailbox, new ChannelImages(join(directory, "channel-images")), {
    generate: () => Effect.die(new Error("No routing runs in this test.")),
    schedule: () => {},
    interrupt: () => Effect.void,
    busy: () => false,
    changed: () => {},
    error: (error) => {
      throw error;
    },
    ...hooks,
  });
  return { service, mailbox };
}
