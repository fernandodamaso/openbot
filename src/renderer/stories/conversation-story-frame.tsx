import type { AgentMessage } from "@openbot/ui/data";
import { ChatMessageRow } from "@openbot/ui/features/conversation/ChatMessageRow";
import type { JSX } from "@solidjs/web";
import { fn } from "storybook/test";
import { requireFixture, STORY_AGENTS } from "./fixtures";

const chief = requireFixture(STORY_AGENTS[0], "Story agent 0");

export function ConversationStoryFrame(props: { children: JSX.Element }) {
  return (
    <main class="conversation-panel" aria-label="Conversation" style={{ height: "100dvh" }}>
      <section class="conversation-scroll" aria-label="Messages">
        <div class="virtual-chat-list virtual-chat-list-static">{props.children}</div>
      </section>
    </main>
  );
}

export function StoryMessageRow(props: { message: AgentMessage }) {
  return (
    <div class="virtual-chat-row">
      <ChatMessageRow
        message={props.message}
        author={
          props.message.author === "you"
            ? { kind: "you", name: "You" }
            : { kind: "agent", name: chief.name, agent: chief }
        }
        agents={STORY_AGENTS}
        onSelectAgent={fn()}
        onOpenLink={fn()}
        onPreview={fn()}
        onAttachmentAction={fn()}
      />
    </div>
  );
}
