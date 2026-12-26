import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { HeatmapChart } from "../src/HeatmapChart";
import { ChartFrame } from "./ChartFrame";
import { dailyRuns, recentRuns } from "./matrix-data";

const meta = {
  title: "Charts/Heatmap",
  component: HeatmapChart,
  decorators: [(Story) => <ChartFrame>{<Story />}</ChartFrame>],
  argTypes: {
    data: { control: false },
    formatValue: { control: false },
  },
  args: {
    title: "Agent runs per day",
    data: dailyRuns,
    x: "day",
    xLabel: "Day",
    value: "runs",
    valueLabel: "Runs",
  },
} satisfies Meta<typeof HeatmapChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const LastQuarter: Story = {
  args: { title: "Agent runs in the last 13 weeks", data: recentRuns },
};
