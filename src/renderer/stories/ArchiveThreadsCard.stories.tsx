import { ArchiveThreadsCard } from "@openbot/ui/features/conversation/ArchiveThreadsCard";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const meta = {
  title: "Conversation/ArchiveThreadsCard",
  component: ArchiveThreadsCard,
  args: {
    title: "Archive 5 old threads?",
    status: "pending",
    archivedCount: 0,
    threads: ["Router login", "Kitchen shelf", "Trip to Gdynia", "Tax papers", "Old invoice"].map((title, index) => ({
      id: `${index}`,
      title,
      updatedAt: `2026-11-0${index + 1}T09:00:00Z`,
    })),
    onArchive: fn(),
    onCancel: fn(),
    onUndo: fn(),
  },
  decorators: [
    (Story) => (
      <main class="foundation-story">
        <Story />
      </main>
    ),
  ],
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof ArchiveThreadsCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Waiting: Story = {};
export const Archived: Story = { args: { status: "answered", archivedCount: 5 } };
export const Cancelled: Story = { args: { status: "closed" } };
