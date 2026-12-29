import {
  MESSAGE_ATTACHMENTS_CAPABILITY,
  splitMessageAttachments,
} from "@openbot/contracts/team-protocol/message-attachments-v1";
import { sourceText } from "@openbot/i18n/source";

const NAMED_HIDDEN_FILES = 5;

function hiddenFilesNote(names: readonly string[]): string {
  const more = names.length > NAMED_HIDDEN_FILES ? ", …" : "";
  return sourceText("error.attachment.hiddenFiles", {
    total: names.length,
    names: `${names.slice(0, NAMED_HIDDEN_FILES).join(", ")}${more}`,
  });
}

export function messageAttachmentsForPeer<T>(value: T, capabilities: ReadonlySet<string>): T {
  return splitMessageAttachments(value, capabilities.has(MESSAGE_ATTACHMENTS_CAPABILITY) ? null : hiddenFilesNote);
}
