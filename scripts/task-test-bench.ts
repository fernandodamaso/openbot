import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import type { OpenBotToolResponse } from "../src/backend/agent/openbot-tool-result";
import { AgentStore } from "../src/backend/agent-store";
import { AgentTasks } from "../src/backend/agent-tasks/agent-tasks";
import { AgentThreadStore } from "../src/backend/agent-threads/agent-thread-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { agentThreadModels } from "./agent-thread-models";

type TaskHooks = ConstructorParameters<typeof AgentTasks>[0]["hooks"];

export function toolValue(response: OpenBotToolResponse | null): DynamicRecord {
  assert.ok(response?.success, "The task tool succeeds.");
  const item = response.contentItems[0];
  assert.ok(item && item.type === "inputText", "The tool answers with text.");
  const value = JSON.parse(item.text);
  assert.ok(isDynamicRecord(value), "The tool answers with a JSON object.");
  return value;
}

export async function taskTestBench(prefix: string, hooks: Partial<TaskHooks> = {}) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const database = new OpenBotDatabase(join(root, "state"));
  const store = new AgentStore(join(root, "state"), join(root, "home"), database);
  const mailbox = new MailboxStore(join(root, "state"), store.sharedRoot, database);
  const conversation = new ConversationRuntime(
    store,
    () => {},
    () => store.list(),
  );
  const threads = new AgentThreadStore(database);
  const answers = new Map<string, string>();
  const reportWork: Promise<void>[] = [];
  const tasksWith = (taskMailbox: MailboxStore) =>
    new AgentTasks({
      store: threads,
      mailbox: taskMailbox,
      conversation,
      models: agentThreadModels(store),
      hooks: {
        emit: () => {},
        agent: (agentId) => store.list().find((agent) => agent.id === agentId),
        defaultTaskLimit: () => 4,
        hold: () => null,
        queued: () => {},
        messagedTask: () => {},
        reportShown: () => Effect.void,
        turnActive: () => false,
        backgroundWork: () => false,
        waitsForUser: () => false,
        activeRoutineIds: () => new Set<string>(),
        archived: () => Effect.void,
        turnAnswer: (_agentId, _threadId, turnId) => answers.get(turnId) ?? null,
        closeTask: () => Effect.void,
        fork: (work) => {
          reportWork.push(Effect.runPromise(work));
        },
        ...hooks,
      },
    });
  const tasks = tasksWith(mailbox);
  return { root, database, store, mailbox, conversation, threads, answers, reportWork, tasks, tasksWith };
}
