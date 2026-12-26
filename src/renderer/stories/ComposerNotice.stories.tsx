import {
  ComposerSignInNotice,
  ComposerUpdateNotice,
  ComposerUsageLimitNotice,
} from "@openbot/ui/features/conversation/ComposerNotice";
import { createSignal, Show } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ComposerStack } from "./composer-stack-frame";
import { USAGE_RESETS_AT } from "./fixtures";

const meta = {
  title: "Conversation/Composer notice",
  component: ComposerSignInNotice,
  args: {
    provider: "codex",
    onSignIn: fn(),
  },
  parameters: { layout: "centered", a11y: { test: "error" } },
  render: (args) => (
    <ComposerStack>
      <ComposerSignInNotice {...args} />
    </ComposerStack>
  ),
} satisfies Meta<typeof ComposerSignInNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SignInRequired: Story = {};

export const ClaudeSignInRequired: Story = {
  args: { provider: "claude" },
};

export const SigningIn: Story = {
  args: { signingIn: true },
};

export const SigningInWithCodeFallback: Story = {
  args: { onSignInWithCode: fn() },
  render: (args) => {
    const [signingIn, setSigningIn] = createSignal(false);
    return (
      <ComposerStack>
        <ComposerSignInNotice {...args} signingIn={signingIn()} onSignIn={() => setSigningIn(true)} />
      </ComposerStack>
    );
  },
};

function LimitExample(props: Omit<Parameters<typeof ComposerUsageLimitNotice>[0], "onDismiss">) {
  const [visible, setVisible] = createSignal(true);
  return (
    <ComposerStack>
      <Show when={visible()}>
        <ComposerUsageLimitNotice {...props} onDismiss={() => setVisible(false)} />
      </Show>
    </ComposerStack>
  );
}

export const UsageLimitReached: Story = {
  render: () => <LimitExample provider="codex" resetsAt={USAGE_RESETS_AT} />,
};

export const UsageLimitOnCredits: Story = {
  render: () => <LimitExample provider="codex" resetsAt={USAGE_RESETS_AT} onCredits />,
};

export const UsageLimitWithoutReset: Story = {
  render: () => <LimitExample provider="claude" resetsAt={null} />,
};

export const UpdateRequired: Story = {
  render: () => (
    <ComposerStack>
      <ComposerUpdateNotice provider="codex" onUpdate={fn()} />
    </ComposerStack>
  ),
};

export const Updating: Story = {
  render: () => (
    <ComposerStack>
      <ComposerUpdateNotice provider="codex" onUpdate={fn()} updating />
    </ComposerStack>
  ),
};

export const ManualUpdateRequired: Story = {
  render: () => (
    <ComposerStack>
      <ComposerUpdateNotice provider="codex" />
    </ComposerStack>
  ),
};
