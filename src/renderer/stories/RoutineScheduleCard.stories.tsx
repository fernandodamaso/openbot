import type { AgentMessage } from "@openbot/ui/data";
import {
  RoutineScheduleCard,
  type RoutineScheduleCardProps,
} from "@openbot/ui/features/conversation/RoutineScheduleCard";
import { ROUTINE_WORKDAYS, type RoutineScheduleDraft } from "@openbot/ui/features/conversation/routine-schedule-draft";
import { createSignal } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ConversationStoryFrame, StoryMessageRow } from "./conversation-story-frame";

const STORY_TODAY = new Date(2026, 8, 24, 10, 0);

type CardArgs = Omit<RoutineScheduleCardProps, "onChange"> & { onChange: (schedule: RoutineScheduleDraft) => void };

function CardStage(props: CardArgs & { editable?: boolean }) {
  const [schedule, setSchedule] = createSignal(() => props.schedule);
  return (
    <RoutineScheduleCard
      {...props}
      schedule={schedule()}
      today={STORY_TODAY}
      onChange={
        props.editable === false
          ? undefined
          : (next) => {
              setSchedule(next);
              props.onChange(next);
            }
      }
    />
  );
}

const meta = {
  title: "Routines/Schedule card",
  render: (args) => (
    <main style={{ width: "min(560px, 100vw)", padding: "var(--openbot-space-4)" }}>
      <CardStage {...args} />
    </main>
  ),
  args: {
    routineName: "Morning brief",
    action: "created",
    schedule: { kind: "daily", days: ROUTINE_WORKDAYS, time: "07:30" },
    state: "idle",
    nextRunLabel: "Fri, Sep 25 at 7:30 AM",
    onChange: fn(),
    onOpenRoutine: fn(),
  },
  argTypes: {
    action: { control: "inline-radio", options: ["created", "updated"] },
    state: { control: "select", options: ["idle", "saving", "saved", "error"] },
  },
  parameters: { layout: "centered", a11y: { test: "error" } },
} satisfies Meta<CardArgs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Created: Story = {};

export const UpdatedEditing: Story = {
  args: {
    action: "updated",
    routineName: "Weekly planning",
    schedule: { kind: "weekly", weekday: 5, time: "16:00" },
    nextRunLabel: "Fri, Sep 25 at 4:00 PM",
  },
};

export const Saving: Story = { args: { state: "saving" } };

export const Saved: Story = { args: { action: "updated", state: "saved" } };

export const PausedByItsRun: Story = {
  args: {
    action: "updated",
    routineName: "Check buyer chats",
    schedule: { kind: "custom", expression: "0 8-22/2 * * *" },
    nextRunLabel: undefined,
    pausedLabel: "Paused by its 8:00 AM run",
  },
};

export const OtherTimeZone: Story = { args: { timeZoneLabel: "Warsaw time" } };

export const SaveError: Story = {
  args: { action: "updated", state: "error", errorText: "Could not save the schedule. Try again." },
};

export const ReadOnly: Story = {
  render: (args) => (
    <main style={{ width: "min(560px, 100vw)", padding: "var(--openbot-space-4)" }}>
      <CardStage {...args} editable={false} />
    </main>
  ),
};

const ask: AgentMessage = {
  id: "m1",
  author: "you",
  body: "Every weekday morning, send me a short brief of what changed.",
  time: "9:58 AM",
};
const reply: AgentMessage = {
  id: "m2",
  author: "agent",
  body: "Done. I set it for 7:30 AM. Move it from the card if that is too early.",
  time: "9:59 AM",
};

export const InConversation: Story = {
  parameters: { layout: "fullscreen" },
  render: (args) => (
    <ConversationStoryFrame>
      <StoryMessageRow message={ask} />
      <div class="virtual-chat-row">
        <CardStage {...args} />
      </div>
      <StoryMessageRow message={reply} />
    </ConversationStoryFrame>
  ),
};
