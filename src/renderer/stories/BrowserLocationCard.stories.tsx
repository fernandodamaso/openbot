import { BrowserLocationCard } from "@openbot/ui/features/conversation/ConversationPrompts";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const meta = {
  title: "Conversation/BrowserLocationCard",
  component: BrowserLocationCard,
  args: {
    request: { id: "location", origin: "https://example.com", permission: "geolocation" },
    pending: false,
    onAnswer: fn(),
  },
  decorators: [
    (Story) => (
      <main class="foundation-story">
        <Story />
      </main>
    ),
  ],
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof BrowserLocationCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Waiting: Story = {};
export const Sending: Story = { args: { pending: true } };
