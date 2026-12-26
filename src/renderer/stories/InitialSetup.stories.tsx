import type { AgentStatus } from "@openbot/contracts/ipc";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { InitialSetup } from "../src/features/onboarding/InitialSetup";
import { STORY_AGENT_STATUS, STORY_CUSTOM_PROVIDERS } from "./fixtures";
import { MockedOnboardingApi } from "./onboarding-fixture";
import { createFakeConnection } from "./provider-connection-fixture";

type InitialSetupArgs = Parameters<typeof InitialSetup>[0];

const openCodeInstalledAgentStatus: AgentStatus = {
  ...STORY_AGENT_STATUS,
  providers: [
    ...(STORY_AGENT_STATUS.providers ?? []),
    { id: "opencode", state: "sign-in-required", version: "1.18.27", message: null },
  ],
};

const args: InitialSetupArgs = {
  state: { completed: false, preferredProvider: "codex", preferredModel: null },
  agentStatus: openCodeInstalledAgentStatus,
  accountEmail: "ada@example.com",
  onSave: fn(async () => undefined),
  onPreviewInvite: fn(async () => {
    throw new Error("Not available in this story.");
  }),
  onJoinRemote: fn(async () => undefined),
  onRestartWhenIdle: fn(async () => undefined),
  connection: createFakeConnection({ browser: fn(async () => undefined), alternative: [] }),
  onAddCustomProvider: fn(async () => "restarted" as const),
  onDeleteCustomProvider: fn(async () => "restarted" as const),
  customProviders: STORY_CUSTOM_PROVIDERS.slice(0, 1),
};

const meta = {
  title: "Setup/InitialSetup",
  component: InitialSetup,
  args,
  parameters: { layout: "fullscreen" },
  render: (storyArgs) => (
    <MockedOnboardingApi>
      <InitialSetup {...storyArgs} />
    </MockedOnboardingApi>
  ),
} satisfies Meta<typeof InitialSetup>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FirstRun: Story = {};
