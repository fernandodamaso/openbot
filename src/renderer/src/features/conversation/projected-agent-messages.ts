import type { ConversationMessage } from "@openbot/contracts/ipc";
import type { AgentMessage } from "@openbot/ui/data";
import { type Accessor, createMemo, mapArray } from "solid-js";
import { toAgentMessage, toAgentMessages } from "../../app-message-projection";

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
  const rows = mapArray(source, (message) => createMemo(() => convertOne(message())), {
    keyed: (message) => message.id,
  });
  return createMemo(() => {
    const current = source();
    const converted = rows();
    const convert = (message: ConversationMessage, index: number) => converted[index]?.() ?? convertOne(message);
    return toAgentMessages(current, resolvedOwnerAgentId(), convert, convert);
  });
}
