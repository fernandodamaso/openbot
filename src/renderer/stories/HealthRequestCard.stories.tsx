import { HealthRequestCard } from "@openbot/ui/features/conversation/HealthRequestCard";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const meta = {
  title: "Conversation/HealthRequestCard",
  component: HealthRequestCard,
  args: {
    title: "Read your sleep and steps",
    status: "pending",
    request: {
      action: "read",
      types: ["sleep", "steps"],
      start: "2026-12-24T00:00:00Z",
      end: "2026-12-31T00:00:00Z",
      interval: "day",
    },
    onDecline: fn(),
  },
  decorators: [
    (Story) => (
      <main class="foundation-story">
        <Story />
      </main>
    ),
  ],
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof HealthRequestCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Read: Story = {};
export const Write: Story = {
  args: {
    title: "Save your water",
    request: { action: "write", entries: [{ type: "water", value: 500, start: "2026-12-31T09:00:00Z" }] },
  },
};
export const Declined: Story = { args: { status: "closed" } };
