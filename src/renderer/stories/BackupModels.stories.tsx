import type { AgentBackupModels, AgentModelChoice } from "@openbot/contracts/ipc";
import type { BackupModelCalls } from "@openbot/team-client/backup-model-copies";
import {
  type BackupModelPicker,
  type BackupModelSource,
  BackupModelsPage,
  UsageLimitAskCard,
  usageLimitAskOptions,
} from "@openbot/ui/features/conversation/BackupModels";
import { createSignal } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENT_STATUS, STORY_MODELS, USAGE_RESETS_AT } from "./fixtures";
import { MANY_AGENTS } from "./marketplace-story-support";

const meta = {
  title: "Conversation/Backup models",
  parameters: { layout: "centered", a11y: { test: "error" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const OWN: AgentModelChoice = { provider: "claude", model: "claude-opus-5-5" };

const SOURCE: BackupModelSource = {
  modelOptions: STORY_MODELS,
  providers: STORY_AGENT_STATUS.providers,
  limited: (choice) => choice.provider === OWN.provider && choice.model === OWN.model,
};

const ORDER: AgentBackupModels = {
  automatic: false,
  order: [
    { provider: "codex", model: "gpt-6-luna", reasoningEffort: "high" },
    { provider: "claude", model: "claude-sonnet-5" },
    { provider: "claude", model: "claude-opus-5-5" },
  ],
};

const PICKER: BackupModelPicker = {
  agentStatus: STORY_AGENT_STATUS,
  modelOptions: STORY_MODELS,
  followedEffort: "medium",
};

const COPY_CALLS: BackupModelCalls = {
  read: async () => ({ backupModels: null, usageLimitReturn: null }),
  write: fn(async () => undefined),
};

const COPY_AGENTS = MANY_AGENTS.map((agent) => ({
  ...agent,
  provider: "claude" as const,
  model: "claude-sonnet-5",
}));

function Page(props: { value: AgentBackupModels | null; picker?: BackupModelPicker; copy?: boolean }) {
  const [value, setValue] = createSignal(props.value);
  return (
    <div class="agent-settings-page" style={{ width: "420px" }}>
      <BackupModelsPage
        agentName="Chief"
        ownModel="Claude Sonnet 5"
        own={{ provider: "claude", model: "claude-sonnet-5" }}
        value={value()}
        source={SOURCE}
        picker={props.picker}
        switchPercentEditable
        copy={props.copy ? { agentId: "chief", agents: COPY_AGENTS, calls: COPY_CALLS } : undefined}
        onChange={setValue}
      />
    </div>
  );
}

export const AskFirst: Story = { render: () => <Page value={null} /> };

export const SavedOrder: Story = { render: () => <Page value={ORDER} /> };

export const SavedOrderWithEffort: Story = { render: () => <Page value={ORDER} picker={PICKER} /> };

export const CopyToManyAgents: Story = { render: () => <Page value={ORDER} picker={PICKER} copy /> };

export const SwitchAtPercentLeft: Story = {
  render: () => <Page value={{ ...ORDER, automatic: true, switchAtPercentLeft: 5 }} picker={PICKER} />,
};

export const AskCard: Story = {
  render: () => (
    <div style={{ width: "640px" }}>
      <UsageLimitAskCard
        provider="claude"
        resetsAt={USAGE_RESETS_AT}
        options={usageLimitAskOptions(OWN, ORDER, SOURCE)}
        rememberable
        onSend={fn(async () => undefined)}
        onWait={fn()}
      />
    </div>
  ),
};
