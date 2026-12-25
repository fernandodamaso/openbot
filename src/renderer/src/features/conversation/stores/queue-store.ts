import { agentSteersTurns } from "@openbot/contracts/agent-providers";
import { type QueueDelivery, type QueueWait, queueWaitCause, runningWaitCause } from "@openbot/contracts/ipc";
import { awaitingReplyEnded } from "@openbot/ui/features/conversation/AwaitingReplies";
import { agentActivityExitDuration } from "@openbot/ui/features/conversation/activity-timing";
import { type Accessor, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { agentAwaitingReplies } from "../../../awaiting-replies";
import { activeQueueDeliveries, presentQueueDeliveries, queuedDeliveriesInOrder } from "../../../queue-reconciliation";
import type { ConversationProps } from "../conversation-types";
import { currentConversationTarget } from "./composer-store";

export interface QueueStoreDeps {
  props: ConversationProps;
  hiddenAwaitingReplyIds: Accessor<ReadonlySet<string>>;
  startingDeliveryIds: Accessor<ReadonlySet<string>>;
}

export function busyMessagesSteer(props: ConversationProps): boolean {
  return (props.agent?.busyMessageMode ?? props.defaultBusyMessageMode) === "steer";
}

function hostOmitsSteerMark(props: ConversationProps): boolean {
  return (
    props.server?.kind === "remote" &&
    props.agent !== undefined &&
    agentSteersTurns(props.agent, props.modelOptions) &&
    busyMessagesSteer(props)
  );
}

export function createQueueStore(deps: QueueStoreDeps) {
  const activeDeliveries = createMemo(() => activeQueueDeliveries(deps.props.queue, deps.props.activeTurnId));
  const orderedQueuedDeliveries = createMemo(() => queuedDeliveriesInOrder(deps.props.queue));
  const presentedQueueDeliveries = createMemo(() => {
    const presented = presentQueueDeliveries({
      snapshot: deps.props.queue,
      activeTurnId: deps.props.activeTurnId,
      renderedMessageIds: new Set(deps.props.messages.map((message) => message.id)),
    });
    if (deps.props.queue?.hold) return presented;
    const starting = deps.startingDeliveryIds();
    return starting.size ? presented.filter((delivery) => !starting.has(delivery.id)) : presented;
  });
  const queueWait = createMemo((): QueueWait | null => {
    const cause = runningWaitCause(activeDeliveries());
    const turnWaits = queueWaitCause(deps.props.queue?.deliveries, deps.props.activeTurnId) !== null;
    return cause && { cause, marksUserMessages: turnWaits && hostOmitsSteerMark(deps.props) };
  });
  const awaitingReplies = createMemo(() => {
    const hidden = deps.hiddenAwaitingReplyIds();
    return agentAwaitingReplies({
      messages: deps.props.messages,
      queue: deps.props.queue?.agentId === deps.props.agent?.id ? deps.props.queue : undefined,
      agents: deps.props.agents,
      self: deps.props.agent,
      waits: deps.props.agentWaits,
      teammateThreads: deps.props.teammateThreads,
    }).filter((row) => !(hidden.has(row.id) && awaitingReplyEnded(row.state)));
  });
  const [renderedQueueDeliveries, setRenderedQueueDeliveries] = createSignal<QueueDelivery[]>([]);
  const queuePanelVisible = createMemo(() => renderedQueueDeliveries().length > 0);
  const queueOpen = createMemo(() => presentedQueueDeliveries().length > 0);
  let queueExitTimer: number | undefined;
  let renderedOwner: string | undefined;
  createEffect(
    () => {
      const target = currentConversationTarget(deps.props);
      return { deliveries: presentedQueueDeliveries(), owner: target && `${target.serverId}:${target.agentId}` };
    },
    ({ deliveries, owner }) => {
      const switched = owner !== renderedOwner;
      renderedOwner = owner;
      if (deliveries.length > 0 || switched) {
        if (queueExitTimer !== undefined) window.clearTimeout(queueExitTimer);
        queueExitTimer = undefined;
      }
      if (deliveries.length > 0) {
        setRenderedQueueDeliveries(deliveries);
        return;
      }
      if (untrack(renderedQueueDeliveries).length === 0) return;
      if (switched) {
        setRenderedQueueDeliveries([]);
        return;
      }
      if (queueExitTimer !== undefined) return;
      queueExitTimer = window.setTimeout(() => {
        queueExitTimer = undefined;
        if (untrack(presentedQueueDeliveries).length === 0) setRenderedQueueDeliveries([]);
      }, agentActivityExitDuration());
    },
  );
  onCleanup(() => {
    if (queueExitTimer !== undefined) window.clearTimeout(queueExitTimer);
  });

  return {
    activeDeliveries,
    awaitingReplies,
    orderedQueuedDeliveries,
    presentedQueueDeliveries,
    renderedQueueDeliveries,
    setRenderedQueueDeliveries,
    queuePanelVisible,
    queueOpen,
    queueWait,
  };
}
