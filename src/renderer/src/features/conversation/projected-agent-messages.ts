import type { ConversationMessage } from "@openbot/contracts/ipc";
import type { AgentMessage } from "@openbot/ui/data";
import {
  type Accessor,
  createEffect,
  createMemo,
  createStore,
  mapArray,
  onCleanup,
  reconcile,
  untrack,
} from "solid-js";
import {
  isCommentaryConversationMessage,
  isHiddenConversationMessage,
  toAgentMessage,
  toThinkingAgentMessage,
} from "../../app-message-projection";

type ProjectedEntry =
  | { kind: "message"; id: string; message: ConversationMessage }
  | { kind: "thinking"; id: string; key: string; messages: ConversationMessage[] };

function sameProjectedEntries(left: readonly ProjectedEntry[], right: readonly ProjectedEntry[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

export function createProjectedAgentMessages(
  source: Accessor<readonly ConversationMessage[]>,
  ownerAgentId: Accessor<string | undefined>,
  transform?: Accessor<((message: AgentMessage) => AgentMessage) | undefined>,
): Accessor<AgentMessage[]> {
  const resolvedOwnerAgentId = createMemo(() => ownerAgentId());
  const resolvedTransform = createMemo(() => transform?.());
  const convertOne = (message: ConversationMessage) => {
    const row = toAgentMessage(message, resolvedOwnerAgentId());
    const map = resolvedTransform();
    return map ? map(row) : row;
  };
  const convertEntry = (entry: ProjectedEntry): AgentMessage =>
    entry.kind === "message"
      ? convertOne(entry.message)
      : toThinkingAgentMessage(entry.key, entry.messages, convertOne);
  const structure = createMemo<ProjectedEntry[]>(
    (previous) => {
      const current = source();
      const previousById = new Map<string, ProjectedEntry>();
      if (previous) {
        for (const entry of previous) previousById.set(entry.id, entry);
      }
      const entries: ProjectedEntry[] = [];
      const thinkingByKey = new Map<
        string,
        { id: string; key: string; messages: ConversationMessage[]; index: number }
      >();
      for (const message of current) {
        if (isHiddenConversationMessage(message)) continue;
        if (!isCommentaryConversationMessage(message)) {
          const prior = previousById.get(message.id);
          entries.push(
            prior && prior.kind === "message" && prior.message === message
              ? prior
              : { kind: "message", id: message.id, message },
          );
          continue;
        }
        const key = message.turnId ?? message.id;
        const existing = thinkingByKey.get(key);
        if (existing) {
          existing.messages.push(message);
          continue;
        }
        const id = `thinking:${key}`;
        const group = { id, key, messages: [message], index: entries.length };
        thinkingByKey.set(key, group);
        entries.push({ kind: "thinking", id, key, messages: group.messages });
      }
      for (const group of thinkingByKey.values()) {
        const prior = previousById.get(group.id);
        if (
          prior &&
          prior.kind === "thinking" &&
          prior.messages.length === group.messages.length &&
          prior.messages.every((item, index) => item === group.messages[index])
        ) {
          entries[group.index] = prior;
        }
      }
      return entries;
    },
    { equals: sameProjectedEntries },
  );

  const indexById = new Map<string, number>();
  const computedById = new Map<string, Accessor<AgentMessage>>();
  const committedById = new Map<string, AgentMessage>();

  const syncRow = (id: string, nextRow: AgentMessage) => {
    const index = indexById.get(id);
    if (index === undefined || committedById.get(id) === nextRow) return;
    committedById.set(id, nextRow);
    setMessages((draft) => {
      const target = draft[index];
      if (target && target.id === id) reconcile(nextRow)(target);
    });
  };

  const rowMemos = mapArray(
    structure,
    (entry) => {
      const id = untrack(entry).id;
      const computed = createMemo(() => convertEntry(entry()));
      computedById.set(id, computed);
      onCleanup(() => {
        computedById.delete(id);
      });
      createEffect(
        () => computed(),
        (nextRow) => {
          syncRow(id, nextRow);
        },
        { defer: true },
      );
      return id;
    },
    { keyed: (entry) => entry.id },
  );

  const projectStructure = (draft: AgentMessage[]): AgentMessage[] | undefined => {
    rowMemos();
    const entries = structure();
    const nextRows: AgentMessage[] = [];
    const nextIndexById = new Map<string, number>();
    const nextCommittedById = new Map<string, AgentMessage>();
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (!entry) continue;
      const memo = computedById.get(entry.id);
      const row = memo ? untrack(memo) : untrack(() => convertEntry(entry));
      nextRows.push(row);
      nextIndexById.set(entry.id, index);
      nextCommittedById.set(entry.id, row);
    }
    const previousLength = indexById.size;
    let appendedOnly = nextRows.length > previousLength && draft.length === previousLength;
    if (appendedOnly) {
      for (let index = 0; index < previousLength; index += 1) {
        const row = nextRows[index];
        if (!row || indexById.get(row.id) !== index || committedById.get(row.id) !== row) {
          appendedOnly = false;
          break;
        }
      }
    }
    indexById.clear();
    for (const [id, index] of nextIndexById) indexById.set(id, index);
    committedById.clear();
    for (const [id, row] of nextCommittedById) committedById.set(id, row);
    if (appendedOnly) {
      draft.push(...nextRows.slice(previousLength));
      return;
    }
    return nextRows;
  };

  const [messages, setMessages] = createStore<AgentMessage[]>(projectStructure, [], { key: "id" });

  return () => messages;
}
