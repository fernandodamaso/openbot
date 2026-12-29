import {
  type AgentTask,
  type ChannelSideThread,
  type ChannelSummary,
  type OpenRequestKind,
  type OpenRequestTime,
  openRequestId,
} from "@openbot/contracts/ipc";
import { plainTaskTitle } from "@openbot/team-client/agent-tasks";
import type { AgentProfile } from "@openbot/ui/data";
import { approvalWait, questionWait } from "@openbot/ui/features/sidebar/sidebar-agent-states";
import type {
  OpenAnswerDraft,
  SidebarOpenQuestion,
  SidebarOpenRequest,
} from "@openbot/ui/features/sidebar/sidebar-open-requests";
import { type Accessor, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { ThreadWaits } from "../agent-threads/conversation-threads";
import type { ConversationController } from "../conversation/conversation-controller-context";
import { promptRequestKey, typedPromptAnswersKey } from "../conversation/conversation-keys";

export type OpenRequestPlace = { kind: "channel"; channelId: string } | { kind: "thread"; taskId: string };

interface OpenRequestsInput {
  serverId: Accessor<string | undefined>;
  waits: Accessor<ThreadWaits>;
  agents: Accessor<readonly AgentProfile[]>;
  channels: Accessor<readonly Pick<ChannelSummary, "id" | "name" | "archived" | "threads">[]>;
  channelThreads: Accessor<readonly ChannelSideThread[]>;
  tasksOf: (agentId: string) => readonly AgentTask[];
  canAnswer: (agentId: string) => boolean;
  readTimes: (serverId: string) => Promise<OpenRequestTime[]>;
}

interface RequestOrigin {
  agentId: string;
  threadId?: string | undefined;
  requestId: string | number;
}

export function createOpenRequests(input: OpenRequestsInput) {
  const channelPlaces = createMemo(() => {
    const places = new Map<string, { channelId: string; name: string }>();
    const names = new Map<string, string>();
    for (const channel of input.channels()) {
      if (channel.archived) continue;
      names.set(channel.id, channel.name);
      for (const thread of channel.threads ?? [])
        places.set(threadKey(thread.agentId, thread.threadId), { channelId: channel.id, name: channel.name });
    }
    for (const side of input.channelThreads()) {
      const name = names.get(side.parentChannelId);
      if (side.archived || name === undefined) continue;
      for (const thread of side.threads)
        places.set(threadKey(thread.agentId, thread.threadId), { channelId: side.id, name });
    }
    return places;
  });
  const placeOf = (request: Pick<SidebarOpenRequest, "threadId"> & { agentId: string }) => {
    if (request.threadId === null) return undefined;
    const channel = channelPlaces().get(threadKey(request.agentId, request.threadId));
    if (channel) return { title: channel.name, target: { kind: "channel", channelId: channel.channelId } } as const;
    const task = input.tasksOf(request.agentId).find((entry) => entry.threadId === request.threadId);
    return task
      ? ({ title: plainTaskTitle(task.title) || task.title, target: { kind: "thread", taskId: task.id } } as const)
      : undefined;
  };
  const untimed = createMemo((): SidebarOpenRequest[] => {
    const agents = new Map(input.agents().map((agent) => [agent.id, agent]));
    const base = (kind: OpenRequestKind, request: RequestOrigin, detail: string | null) => {
      const agent = agents.get(request.agentId);
      if (!agent) return undefined;
      const threadId = request.threadId ?? null;
      const place = placeOf({ agentId: request.agentId, threadId });
      return {
        id: openRequestId(kind, request.agentId, request.requestId),
        agent,
        requestId: request.requestId,
        threadId,
        conversationId: place?.target.kind === "channel" ? place.target.channelId : request.agentId,
        place: place?.title ?? null,
        detail,
        askedAt: null,
        answerable: kind !== "takeover" && input.canAnswer(request.agentId),
      };
    };
    const { prompts, approvals, takeovers } = input.waits();
    return [
      ...prompts.flatMap((prompt) => {
        const shared = base("question", prompt, questionWait(prompt.questions).detail);
        return shared
          ? [{ ...shared, kind: "question" as const, turnId: prompt.turnId, questions: prompt.questions }]
          : [];
      }),
      ...approvals.flatMap((approval) => {
        const shared = base("approval", approval, approvalWait(approval).detail);
        return shared ? [{ ...shared, kind: "approval" as const, approval }] : [];
      }),
      ...takeovers.flatMap((takeover) => {
        const shared = base("takeover", takeover, null);
        return shared ? [{ ...shared, kind: "takeover" as const }] : [];
      }),
    ];
  });
  const times = createOpenRequestTimes(input, () => untimed().map((request) => request.id));
  const items = createMemo(() =>
    untimed()
      .map((request) => {
        const time = times()[request.id];
        return {
          ...request,
          askedAt: time?.askedAt ?? null,
          answerable: request.answerable && (request.kind !== "question" || (time !== undefined && !time.chatOnly)),
        };
      })
      .sort(longestWaitFirst),
  );
  return {
    items,
    placeOf: (request: SidebarOpenRequest): OpenRequestPlace | undefined =>
      placeOf({ agentId: request.agent.id, threadId: request.threadId })?.target,
  };
}

export type OpenAnswerDrafts = (request: SidebarOpenQuestion) => OpenAnswerDraft;

export function createOpenAnswerDrafts(
  serverId: Accessor<string | undefined>,
  answers: Pick<ConversationController, "typedPromptAnswers" | "keepTypedPromptAnswers">,
): OpenAnswerDrafts {
  return (request) => {
    const promptKey = promptRequestKey(request.turnId, request.requestId);
    if (promptKey === null) return { value: undefined, keep: () => {} };
    const key = typedPromptAnswersKey(serverId() ?? "local", request.conversationId, promptKey);
    return {
      value: answers.typedPromptAnswers[key],
      keep: (typed) => answers.keepTypedPromptAnswers(key, typed),
    };
  };
}

function createOpenRequestTimes(
  input: Pick<OpenRequestsInput, "serverId" | "readTimes">,
  ids: Accessor<string[]>,
): Accessor<Record<string, OpenRequestTime>> {
  const [times, setTimes] = createSignal<Record<string, OpenRequestTime>>({});
  let latest = 0;
  onCleanup(() => {
    latest += 1;
  });
  createEffect(ids, (open) => {
    setTimes((known) => {
      const kept = Object.entries(known).filter(([id]) => open.includes(id));
      return kept.length === Object.keys(known).length ? known : Object.fromEntries(kept);
    });
  });
  const wanted = createMemo(() => {
    const known = times();
    const missing = ids().filter((id) => known[id] === undefined);
    return missing.length > 0 ? JSON.stringify([input.serverId() ?? null, ...missing.sort()]) : undefined;
  });
  createEffect(
    () => ({ wanted: wanted(), serverId: input.serverId() }),
    (next) => {
      const read = ++latest;
      if (!next.wanted || !next.serverId) return;
      void input.readTimes(next.serverId).then(
        (listed) => {
          if (read === latest) setTimes(Object.fromEntries(listed.map((item) => [item.id, item])));
        },
        () => undefined,
      );
    },
  );
  return times;
}

function longestWaitFirst(left: SidebarOpenRequest, right: SidebarOpenRequest): number {
  if (left.askedAt === right.askedAt) return left.id.localeCompare(right.id);
  if (left.askedAt === null) return 1;
  if (right.askedAt === null) return -1;
  return left.askedAt.localeCompare(right.askedAt);
}

function threadKey(agentId: string, threadId: string): string {
  return `${agentId}\n${threadId}`;
}
