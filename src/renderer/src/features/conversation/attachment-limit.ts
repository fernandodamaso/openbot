import type { ServerSummary } from "@openbot/contracts/ipc";
import {
  MESSAGE_ATTACHMENTS_CAPABILITY,
  messageAttachmentLimit,
} from "@openbot/contracts/team-protocol/message-attachments-v1";

export function serverAttachmentLimit(server: ServerSummary | null | undefined) {
  const capabilities =
    server?.kind === "remote" && server.state === "online" && !server.capabilitiesPending
      ? server.compatibility?.capabilities
      : undefined;
  return messageAttachmentLimit(!capabilities || capabilities.includes(MESSAGE_ATTACHMENTS_CAPABILITY));
}
