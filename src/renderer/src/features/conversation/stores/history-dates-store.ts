import type { ConversationHistoryDate } from "@openbot/contracts/ipc";
import type { HistoryDates } from "@openbot/ui/features/conversation/ChatScrollRail";
import { createEffect, createMemo, createSignal, untrack } from "solid-js";
import type { ConversationProps } from "../conversation-types";

const READ_DELAY_MS = 300;

export function createHistoryDatesStore(props: ConversationProps) {
  const [known, setKnown] = createSignal<{ agentId: string; dates: readonly ConversationHistoryDate[] }>();
  const unloaded = () => Boolean(props.unloadedHistory || props.discontinuous);
  const wanted = createMemo(() => (props.onReadHistoryDates && unloaded() ? props.agent?.id : undefined));

  createEffect(
    () => ({ agentId: wanted(), read: props.onReadHistoryDates, discontinuous: props.discontinuous }),
    ({ agentId, read }) => {
      if (!agentId || !read) return;
      let current = true;
      const timer = setTimeout(() => {
        const messageId = untrack(() => props.messages[0]?.itemIds?.[0] ?? props.messages[0]?.id);
        if (!messageId) return;
        void read(agentId, messageId)
          .then((dates) => {
            if (current && dates) setKnown({ agentId, dates });
          })
          .catch(() => undefined);
      }, READ_DELAY_MS);
      return () => {
        current = false;
        clearTimeout(timer);
      };
    },
  );

  const loadedFrom = createMemo(() => props.messages.find((message) => message.createdAt)?.createdAt);
  const loadedTo = createMemo(() => props.messages.findLast((message) => message.createdAt)?.createdAt);

  return createMemo<HistoryDates | undefined>(() => {
    const dates = known();
    const from = loadedFrom();
    const to = loadedTo();
    if (!dates || dates.agentId !== wanted() || !from || !to) return undefined;
    const oldest = props.unloadedHistory?.oldestAt;
    const stored = oldest ? dates.dates.filter(({ at }) => Date.parse(at) >= Date.parse(oldest)) : dates.dates;
    return {
      older: stored.filter(({ at }) => Date.parse(at) < Date.parse(from)),
      newer: props.discontinuous ? stored.filter(({ at }) => Date.parse(at) > Date.parse(to)) : [],
    };
  });
}
