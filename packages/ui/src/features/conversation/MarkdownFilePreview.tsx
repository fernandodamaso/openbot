import { Show } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";
import { MarkdownMessageText } from "./MarkdownMessageText";

export interface MarkdownFilePreviewProps {
  body: string;
  agents: AgentProfile[];
  truncated?: boolean;
  selectionQuoteId?: string | undefined;
  onOpenLink: (url: string) => void;
  onOpenSharedFile: (path: string, asWritten?: string, cutPath?: string) => void;
  onOpenWorkspaceFile?: ((path: string) => void) | undefined;
  remoteContent?: boolean | undefined;
}

const TRUNCATED_AFTER = 1_000_000;

export function MarkdownFilePreview(props: MarkdownFilePreviewProps) {
  const { t, format } = useText();

  return (
    <div class="markdown-file-preview file-preview-markdown">
      <article class="message-markdown" data-selection-file-quote={props.selectionQuoteId}>
        <MarkdownMessageText
          document
          body={props.body}
          agents={props.agents}
          attachments={[]}
          citations={[]}
          showCitationFooter={false}
          onSelectAgent={() => undefined}
          onOpenLink={props.onOpenLink}
          onOpenSharedFile={props.onOpenSharedFile}
          onOpenWorkspaceFile={props.onOpenWorkspaceFile}
          remoteContent={props.remoteContent}
        />
      </article>
      <Show when={props.truncated}>
        <p class="file-preview-truncated">{t("preview.truncated", { limit: format.number(TRUNCATED_AFTER) })}</p>
      </Show>
    </div>
  );
}
