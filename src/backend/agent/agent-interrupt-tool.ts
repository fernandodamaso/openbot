import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { type AgentSummary, latestTurnAnswer } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Result } from "effect";
import { z } from "zod";
import type { AgentStore } from "../agent-store";
import type { ChannelService } from "../channel-service";
import type { DeliveryContext, MailboxStore } from "../mailbox-store";
import type { DynamicToolCallParams } from "../protocol";
import type { ConversationRuntime } from "./conversation-runtime";
import type { AgentStop } from "./developer-instructions";
import type { DrainScheduler } from "./drain-scheduler";
import type { MailboxSync } from "./mailbox-sync";
import { openBotToolFailure, openBotToolResult } from "./openbot-tool-result";
import { profileToolErrorMessage } from "./profile-tools";
import { ToolOperationFailed, toolStep, toToolOperationFailed } from "./tool-operation";
import { unknownAgentMessage } from "./unknown-agent";

const STARTING_TURN_WAIT_MS = 30_000;
const MAIN_CHAT = "main";

export const interruptAgentToolSchema = z.strictObject({
  agentId: z.string().trim().min(1).max(INPUT_LIMITS.identifier),
  reason: z.string().trim().min(1).max(2_000).optional(),
});

export interface AgentInterruptHooks {
  listAgents(): AgentSummary[];
  interrupt(
    agentId: string,
    turnId: string,
    mayStop: () => boolean,
    stop: AgentStop,
  ): Effect.Effect<boolean, ToolOperationFailed>;
  stopThread(
    agentId: string,
    threadId: string,
    turnId: string,
    mayStop: () => boolean,
    stop: AgentStop,
  ): Effect.Effect<boolean, ToolOperationFailed>;
  threadRecord(threadId: string): { taskId: string; title: string } | null;
  threadOfLink(linkId: string): string | null;
  redact(text: string): string;
}

interface StoppedThread {
  title: string;
  lastAnswer: string | null;
}

export interface AgentInterruptToolOptions {
  store: AgentStore;
  mailbox: MailboxStore;
  mailboxSync: MailboxSync;
  conversation: ConversationRuntime;
  channels: ChannelService;
  drain: DrainScheduler;
  hooks: AgentInterruptHooks;
}

export class AgentInterruptTool {
  readonly #store: AgentStore;
  readonly #mailbox: MailboxStore;
  readonly #mailboxSync: MailboxSync;
  readonly #conversation: ConversationRuntime;
  readonly #channels: ChannelService;
  readonly #drain: DrainScheduler;
  readonly #hooks: AgentInterruptHooks;

  constructor(options: AgentInterruptToolOptions) {
    this.#store = options.store;
    this.#mailbox = options.mailbox;
    this.#mailboxSync = options.mailboxSync;
    this.#conversation = options.conversation;
    this.#channels = options.channels;
    this.#drain = options.drain;
    this.#hooks = options.hooks;
  }

  readonly handle = Effect.fn("AgentInterruptTool.handle")(function* (
    this: AgentInterruptTool,
    params: DynamicToolCallParams,
    callerAgentId: string,
  ) {
    const { agentId, reason } = yield* toolStep(() => interruptAgentToolSchema.parse(params.arguments));
    if (agentId === callerAgentId) return openBotToolFailure(sourceText("error.backend.interruptSelf"));
    const agents = this.#hooks.listAgents();
    if (!agents.some((agent) => agent.id === agentId)) {
      const candidates = agents.filter((agent) => agent.id !== callerAgentId);
      return yield* new ToolOperationFailed({ cause: new Error(unknownAgentMessage(agentId, candidates)) });
    }

    const callerName = agents.find((agent) => agent.id === callerAgentId)?.name ?? callerAgentId;
    const stopFor = (deliveries: readonly DeliveryContext[]): AgentStop => ({
      agentId: callerAgentId,
      agentName: callerName,
      messageId: deliveries[0]?.delivery.messageId ?? null,
      reason: reason ?? null,
    });
    const chat = this.#chatOf(callerAgentId, params);
    let cancelledMessages = yield* toolStep(() => this.#cancelQueuedFrom(agentId, callerAgentId, chat));
    if (this.#startingThreadsOf(agentId, callerAgentId, chat).length > 0) {
      yield* this.#awaitStartingThreads(agentId, callerAgentId, chat);
      cancelledMessages += yield* toolStep(() => this.#cancelQueuedFrom(agentId, callerAgentId, chat));
    }
    const stoppedThreads = yield* this.#stopThreadsOf(agentId, callerAgentId, chat, stopFor);
    const threadStarting = this.#startingThreadsOf(agentId, callerAgentId, chat).length > 0;
    const threads = {
      ...(stoppedThreads.length > 0 ? { stoppedThreads } : {}),
      ...(threadStarting ? { starting: true } : {}),
    };
    if (this.#mailbox.startingDeliveryForAgent(agentId, null)) {
      const start = this.#drain.laneTaskFor(agentId, null);
      if (start) {
        yield* Effect.interruptible(Effect.ignore(start)).pipe(Effect.timeoutOption(STARTING_TURN_WAIT_MS));
        cancelledMessages += yield* toolStep(() => this.#cancelQueuedFrom(agentId, callerAgentId, chat));
      }
    }
    const stillStarting = () => {
      const state = { cancelledMessages, starting: true };
      if (cancelledMessages === 0 && stoppedThreads.length === 0)
        return openBotToolFailure(sourceText("error.backend.interruptStarting"), state);
      return openBotToolResult({
        ...state,
        ...threads,
        interruptedTurnId: null,
        note: sourceText("error.backend.interruptStartingCancelled"),
      });
    };
    if (this.#mailbox.startingDeliveryForAgent(agentId, null)) return stillStarting();

    const refuse = (message: string) =>
      stoppedThreads.length > 0
        ? openBotToolResult({ interruptedTurnId: null, cancelledMessages, ...threads, note: message })
        : openBotToolFailure(message, {
            ...(cancelledMessages > 0 ? { cancelledMessages } : {}),
            ...(threadStarting ? { starting: true } : {}),
          });

    const turnId = this.#activeTurnId(agentId);
    let deliveries: DeliveryContext[] = [];
    if (turnId) {
      deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
      const snapshot = this.#conversation.workingSnapshot(agentId);
      if (
        (snapshot?.activeTurnId === turnId && this.#conversation.isExecutionThread(snapshot.threadId)) ||
        deliveries.some((context) => this.#channels.store.assignmentForDelivery(context.delivery.id))
      ) {
        return refuse(sourceText("error.backend.useChannelTaskControlsWork"));
      }
      if (!ownedBy(deliveries, callerAgentId)) {
        return refuse(
          deliveries.some((context) => sentBy(context, callerAgentId))
            ? sourceText("error.backend.interruptSharedWork")
            : sourceText("error.backend.interruptOtherWork"),
        );
      }
      if (!this.#store.activeProviderSession(agentId) && !this.#conversation.hasRoutineSession(agentId)) {
        return refuse(sourceText("error.backend.interruptNoSession"));
      }
    }

    if (!turnId) {
      const runningTasks = this.#conversation.workingTaskSnapshots(agentId).length;
      if (this.#conversation.workingChannelSnapshots(agentId).length > 0) {
        return openBotToolResult({
          interruptedTurnId: null,
          cancelledMessages,
          ...threads,
          ...(runningTasks > 0 ? { runningTasks } : {}),
          runningChannelTask: true,
          note: "This agent still works on a channel task. This tool cannot stop it. Use the task controls in the channel.",
        });
      }
      if (threadStarting) return stillStarting();
      if (runningTasks === 0) return openBotToolResult({ interruptedTurnId: null, cancelledMessages, ...threads });
      return openBotToolResult({
        interruptedTurnId: null,
        cancelledMessages,
        ...threads,
        runningTasks,
        note: "This agent still runs tasks. This tool stops only threads that this chat started, while they work only on messages of this chat. The user can stop a task: in the agent's chat, open the running thread from its tab or from the thread menu in the chat header, then use Stop in the message box. For a routine run, use Stop in the menu of its routine card.",
      });
    }

    const mayStop = () => ownedBy(this.#mailbox.findDeliveriesByTurn(agentId, turnId), callerAgentId);
    const stop = yield* Effect.result(
      this.#hooks.interrupt(agentId, turnId, mayStop, stopFor(deliveries)).pipe(toToolOperationFailed),
    );
    if (Result.isFailure(stop)) {
      if (stoppedThreads.length === 0) return yield* stop.failure;
      return refuse(this.#hooks.redact(profileToolErrorMessage(stop.failure.cause)));
    }
    return openBotToolResult({ interruptedTurnId: stop.success ? turnId : null, cancelledMessages, ...threads });
  }, Effect.uninterruptible);

  #chatOf(callerAgentId: string, { threadId }: DynamicToolCallParams): string {
    const publicThreadId = this.#conversation.publicThreadId(callerAgentId, threadId);
    const taskId = this.#hooks.threadRecord(publicThreadId)?.taskId;
    if (taskId) return `task:${taskId}`;
    return this.#conversation.isExecutionThread(publicThreadId) ? this.#threadChat(publicThreadId) : MAIN_CHAT;
  }

  #askingChat(messageId: string): string {
    const { taskId, linkId } = this.#mailbox.askingChat(messageId);
    if (taskId) return `task:${taskId}`;
    const linkedThreadId = linkId === null ? null : this.#hooks.threadOfLink(linkId);
    return linkedThreadId ? this.#threadChat(linkedThreadId) : MAIN_CHAT;
  }

  #threadChat(threadId: string): string {
    return this.#store.ownsThread(threadId) ? MAIN_CHAT : `thread:${threadId}`;
  }

  #askedBy(deliveries: readonly DeliveryContext[], callerAgentId: string, chat: string): boolean {
    return (
      ownedBy(deliveries, callerAgentId) &&
      deliveries.every(({ delivery }) => this.#askingChat(delivery.messageId) === chat)
    );
  }

  #startingThreadsOf(agentId: string, callerAgentId: string, chat: string): string[] {
    const taskIds = this.#mailbox
      .startingDeliveriesForAgent(agentId)
      .filter((context) => this.#askedBy([context], callerAgentId, chat))
      .map(({ delivery }) => this.#mailbox.taskIdForDelivery(delivery.id));
    return [...new Set(taskIds)].filter(
      (taskId): taskId is string => taskId !== null && this.#mailbox.teammateStarter(agentId, taskId) === callerAgentId,
    );
  }

  readonly #awaitStartingThreads = Effect.fn("AgentInterruptTool.awaitStartingThreads")(function* (
    this: AgentInterruptTool,
    agentId: string,
    callerAgentId: string,
    chat: string,
  ) {
    const starts = this.#startingThreadsOf(agentId, callerAgentId, chat).flatMap((taskId) => {
      const start = this.#drain.laneTaskFor(agentId, taskId);
      return start ? [Effect.ignore(start)] : [];
    });
    yield* Effect.interruptible(Effect.all(starts, { concurrency: "unbounded", discard: true })).pipe(
      Effect.timeoutOption(STARTING_TURN_WAIT_MS),
    );
  });

  readonly #stopThreadsOf = Effect.fn("AgentInterruptTool.stopThreadsOf")(function* (
    this: AgentInterruptTool,
    agentId: string,
    callerAgentId: string,
    chat: string,
    stopFor: (deliveries: readonly DeliveryContext[]) => AgentStop,
  ) {
    const stopped = yield* Effect.forEach(
      this.#conversation.workingTaskSnapshots(agentId),
      ({ threadId, activeTurnId: turnId }) =>
        Effect.gen({ self: this }, function* () {
          const thread = threadId === null ? null : this.#hooks.threadRecord(threadId);
          if (threadId === null || !turnId || !thread) return [];
          if (this.#mailbox.teammateStarter(agentId, thread.taskId) !== callerAgentId) return [];
          const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
          if (!this.#askedBy(deliveries, callerAgentId, chat)) return [];
          const mayStop = () => this.#askedBy(this.#mailbox.findDeliveriesByTurn(agentId, turnId), callerAgentId, chat);
          const ended = yield* this.#hooks
            .stopThread(agentId, threadId, turnId, mayStop, stopFor(deliveries))
            .pipe(Effect.orElseSucceed(() => false));
          if (!ended) return [];
          const messages = this.#conversation.executionSnapshot(threadId)?.messages ?? [];
          const answer = latestTurnAnswer(messages, turnId)?.text.trim();
          const stoppedThread: StoppedThread = {
            title: this.#hooks.redact(thread.title),
            lastAnswer: answer ? this.#hooks.redact(answer) : null,
          };
          return [stoppedThread];
        }),
      { concurrency: "unbounded" },
    );
    return stopped.flat();
  });

  #activeTurnId(agentId: string): string | null {
    const snapshotTurnId = this.#conversation.workingSnapshot(agentId)?.activeTurnId;
    if (snapshotTurnId) return snapshotTurnId;
    return (
      this.#mailbox
        .unresolvedDeliveries()
        .find(
          ({ delivery }) =>
            delivery.recipientAgentId === agentId &&
            delivery.turnId &&
            this.#mailbox.laneIdForDelivery(delivery.id) === null,
        )?.delivery.turnId ?? null
    );
  }

  #cancelQueuedFrom(agentId: string, callerAgentId: string, chat: string): number {
    const deliveryIds = this.#mailbox.queuedRequestIdsFrom(
      agentId,
      callerAgentId,
      (messageId) => this.#askingChat(messageId) === chat,
    );
    try {
      for (const deliveryId of deliveryIds) {
        this.#mailbox.cancelNow(agentId, deliveryId);
        Effect.runFork(this.#drain.withdrawLimitWaitNotes(deliveryId, agentId));
        Effect.runFork(this.#drain.relayHeldAnswers(deliveryId));
      }
    } finally {
      if (deliveryIds.length > 0) this.#mailboxSync.emitQueue(agentId);
    }
    return deliveryIds.length;
  }
}

function ownedBy(deliveries: readonly DeliveryContext[], callerAgentId: string): boolean {
  return deliveries.length > 0 && deliveries.every((context) => sentBy(context, callerAgentId));
}

function sentBy({ delivery }: DeliveryContext, agentId: string): boolean {
  return delivery.sender.kind === "agent" && delivery.sender.agentId === agentId;
}
