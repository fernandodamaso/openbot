import type { AttachmentSummary, ConversationMessage } from "@openbot/contracts/ipc";
import { AttachmentCards } from "@openbot/ui/features/conversation/AttachmentCards";
import { MarkdownMessageText } from "@openbot/ui/features/conversation/MarkdownMessageText";
import { type RichMessageTextProps, safeBrowserUrl } from "@openbot/ui/features/conversation/RichMessageText";
import { Show } from "solid-js";
import { UserMessageText } from "./UserMessageText";
import type { Workspace } from "./workspace";

export function openLink(url: string) {
  const safe = safeBrowserUrl(url);
  if (safe) window.open(safe, "_blank", "noopener");
}

export function ChatMessageBody(props: {
  message: ConversationMessage;
  own: boolean;
  agentText: boolean;
  agents: RichMessageTextProps["agents"];
  media: Workspace["media"];
  onSelectAgent: (agentId: string) => void;
  onSave: (attachment: AttachmentSummary) => void;
}) {
  function openAttachment(attachment: AttachmentSummary) {
    const url = props.media.url(attachment.id);
    if (url) window.open(url, "_blank", "noopener");
    else props.onSave(attachment);
  }

  return (
    <>
      <Show when={props.message.attachments?.length ? props.message.attachments : undefined}>
        {(files) => (
          <div class={props.own ? "ch-files ch-files-user" : "ch-files"}>
            <AttachmentCards
              attachments={files()}
              mediaSource={props.media}
              onPreview={openAttachment}
              onAction={(attachment) => props.onSave(attachment)}
            />
          </div>
        )}
      </Show>
      <Show when={props.message.text.trim()}>
        <Show
          when={!props.own}
          fallback={
            <div class="ch-bubble ch-user">
              <UserMessageText
                body={props.message.text}
                agents={props.agents}
                attachments={props.message.attachments}
                onSelectAgent={(agentId) => props.onSelectAgent(agentId)}
                onOpenLink={openLink}
                onOpenAttachment={openAttachment}
              />
            </div>
          }
        >
          <div class="ch-bubble ch-agent message-markdown">
            <MarkdownMessageText
              body={props.message.text}
              agentText={props.agentText}
              streaming={props.message.status === "streaming"}
              agents={props.agents}
              attachments={props.message.attachments}
              onSelectAgent={(agentId) => props.onSelectAgent(agentId)}
              onOpenLink={openLink}
            />
          </div>
        </Show>
      </Show>
    </>
  );
}
