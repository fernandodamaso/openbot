import type { Channel } from "@openbot/contracts/ipc";
import { onSettled } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import AgentSettingsPanel from "../src/features/conversation/AgentSettingsPanel";
import { THREAD_OPTIONS } from "./agent-threads-fixtures";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_AGENTS, STORY_MODELS, storyRuntimeSettings } from "./fixtures";
import { createAppDom, openChat, PrototypeApp } from "./prototype-support";
import { useMockOpenBot } from "./use-mock-openbot";
import "./agent-threads-story.css";

const CHANNEL_ID = "project-falcon";

function ChannelPanelStory(props: { members: Channel["members"] }) {
  const app = createAppDom();
  onSettled(() => {
    const root = app.dom.root;
    if (!root) return;
    const observer = new MutationObserver(() => {
      if (!openChat(root, CHANNEL_ID)) return;
      const title = root.querySelector<HTMLElement>(".conversation-header .channel-title");
      if (!title) return;
      observer.disconnect();
      title.click();
    });
    observer.observe(root, { subtree: true, childList: true });
    return () => observer.disconnect();
  });
  return (
    <div class="agent-threads-story" ref={app.attach}>
      <PrototypeApp
        options={{
          ...THREAD_OPTIONS,
          channels: [
            {
              channel: {
                id: CHANNEL_ID,
                name: "Project Falcon",
                title: "",
                instructions: "",
                members: props.members,
                leadAgentId: props.members[0]?.agentId ?? null,
                archived: false,
                revision: 1,
                createdAt: "2026-08-18T08:00:00.000Z",
              },
              messages: [],
            },
          ],
        }}
      />
    </div>
  );
}

function AgentPanelStory() {
  useMockOpenBot();
  return (
    <main class="conversation-panel agent-memories-story-stage" style="--settings-panel-width: 296px">
      <AgentSettingsPanel
        onOpenUsage={fn()}
        agent={STORY_AGENT}
        runtimeSettings={storyRuntimeSettings(STORY_AGENT)}
        agentStatus={STORY_AGENT_STATUS}
        modelOptions={STORY_MODELS}
        working={false}
        maxWidth={() => 640}
        onClose={fn()}
        onWidthChange={fn()}
        onUpdateAgent={async () => {}}
        onUpdateRuntimeSettings={async () => true}
        onSetAgentAvatar={async () => {}}
      />
    </main>
  );
}

const meta = {
  title: "Settings/Channel Settings",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const ChannelSettings: Story = {
  render: () => <ChannelPanelStory members={STORY_AGENTS.slice(0, 4).map((agent) => ({ agentId: agent.id }))} />,
};

export const ChannelSettingsWithoutMembers: Story = {
  render: () => <ChannelPanelStory members={[]} />,
};

export const AgentSettingsForComparison: Story = {
  render: () => <AgentPanelStory />,
};
