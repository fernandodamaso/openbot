import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { GanttChart } from "../src/GanttChart";
import { ChartFrame } from "./ChartFrame";
import { projectGroups, projectPlan } from "./gantt-data";

const meta = {
  title: "Charts/Gantt",
  component: GanttChart,
  decorators: [(Story) => <ChartFrame>{<Story />}</ChartFrame>],
  argTypes: {
    tasks: { control: false },
    groups: { control: false },
    scale: { control: "inline-radio", options: ["day", "week", "month"] },
  },
  args: {
    title: "Settings sync project plan",
    tasks: projectPlan,
    groups: projectGroups,
    scale: "week",
  },
} satisfies Meta<typeof GanttChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ProjectPlan: Story = { args: { revealed: true } };

export const DayScale: Story = { args: { scale: "day", revealed: true } };

export const MonthScale: Story = { args: { scale: "month", revealed: true } };

export const Static: Story = { args: { revealed: true, animate: false } };

export const Loading: Story = { args: { loading: true } };
