import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { RadialBarChart } from "../src/RadialBarChart";
import { ChartFrame } from "./ChartFrame";
import { runsByHour, runsByWeekday } from "./radial-data";

const meta = {
  title: "Charts/Radial bar",
  component: RadialBarChart,
  decorators: [(Story) => <ChartFrame>{<Story />}</ChartFrame>],
  argTypes: {
    data: { control: false },
    formatValue: { control: false },
    formatX: { control: false },
  },
  args: {
    title: "Runs per hour of day",
    data: runsByHour,
    x: "hour",
    xLabel: "Hour",
    series: [
      { key: "succeeded", label: "Succeeded" },
      { key: "failed", label: "Failed" },
    ],
  },
} satisfies Meta<typeof RadialBarChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const HourlyBars: Story = {};

export const WeekdayBars: Story = {
  args: {
    title: "Runs per weekday",
    data: runsByWeekday,
    x: "day",
    xLabel: "Day",
    series: [
      { key: "chats", label: "Chats" },
      { key: "routines", label: "Routines" },
      { key: "channels", label: "Channels" },
    ],
  },
};

export const Loading: Story = { args: { loading: true } };
