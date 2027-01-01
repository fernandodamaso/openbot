import { lookForName } from "@openbot/ui/features/agents/agent-name-avatar";
import {
  createFirstAgentDraft,
  type FirstAgentDraft,
  FirstAgentSetup,
  type FirstAgentSetupProps,
} from "@openbot/ui/features/agents/FirstAgentSetup";
import { createEffect, createSignal } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENT_STATUS, STORY_MODELS } from "./fixtures";

const DEFAULT_FIRST_AGENT_DRAFT = createFirstAgentDraft("plush");

const NAMED_DRAFT: FirstAgentDraft = {
  ...DEFAULT_FIRST_AGENT_DRAFT,
  ...lookForName("Marta", "plush"),
  name: "Marta",
  purpose: "Compare trip options and make a plan for each day.",
};

function ControlledFirstAgentSetup(props: FirstAgentSetupProps) {
  const [draft, setDraft] = createSignal<FirstAgentDraft>({ ...props.value });

  createEffect(
    () => props.value,
    (value) => {
      setDraft({ ...value });
    },
  );

  return (
    <FirstAgentSetup
      {...props}
      value={draft()}
      onChange={(value) => {
        setDraft(value);
        props.onChange(value);
      }}
    />
  );
}

const args: FirstAgentSetupProps = {
  value: DEFAULT_FIRST_AGENT_DRAFT,
  submitting: false,
  modelOptions: STORY_MODELS,
  agentStatus: STORY_AGENT_STATUS,
  onManageProviders: fn(),
  onChange: fn(),
  onSubmit: fn(),
};

const meta = {
  title: "Setup/FirstAgentSetup",
  component: FirstAgentSetup,
  args,
  parameters: {
    layout: "fullscreen",
    viewport: {
      options: {
        firstAgentSmall: {
          name: "First agent — 700 × 720",
          styles: { width: "700px", height: "720px" },
        },
      },
    },
  },
  render: (storyArgs) => <ControlledFirstAgentSetup {...storyArgs} />,
} satisfies Meta<typeof FirstAgentSetup>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Named: Story = {
  args: { value: NAMED_DRAFT },
};

export const InDialog: Story = {
  args: { value: NAMED_DRAFT, dialog: true, mode: "additional", onCancel: fn() },
};

export const GlowStyle: Story = {
  args: {
    value: createFirstAgentDraft("glow"),
  },
};

export const Submitting: Story = {
  args: {
    value: NAMED_DRAFT,
    mode: "additional",
    submitting: true,
    onCancel: fn(),
  },
};

export const SmallWindow: Story = {
  globals: { viewport: { value: "firstAgentSmall", isRotated: false } },
};

export const LongPrompt: Story = {
  args: {
    value: {
      ...DEFAULT_FIRST_AGENT_DRAFT,
      purpose: Array.from(
        { length: 10 },
        (_, index) => `Task ${index + 1}: Help me organize my notes, errands, and plans for the week.`,
      ).join("\n"),
    },
  },
  globals: { viewport: { value: "firstAgentSmall", isRotated: false } },
};
