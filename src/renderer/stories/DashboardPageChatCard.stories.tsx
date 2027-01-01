import { DashboardPageChatCard } from "@openbot/ui/features/dashboard/DashboardPageChatCard";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const meta = {
  title: "Conversation/DashboardPageChatCard",
  component: DashboardPageChatCard,
  args: {
    title: "Weekly sales",
    action: "created",
    onOpen: fn(),
  },
  decorators: [
    (Story) => (
      <main class="foundation-story">
        <Story />
      </main>
    ),
  ],
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof DashboardPageChatCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Created: Story = {};
export const WithoutPage: Story = { args: { onOpen: undefined } };
