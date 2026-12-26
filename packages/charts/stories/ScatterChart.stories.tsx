import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ScatterChart } from "../src/ScatterChart";
import { ChartFrame } from "./ChartFrame";
import { agentRuns, agentSeries } from "./matrix-data";

const thousands = (value: number) => `${Math.round(value / 1000)}k`;

const meta = {
  title: "Charts/Scatter",
  component: ScatterChart,
  decorators: [(Story) => <ChartFrame>{<Story />}</ChartFrame>],
  argTypes: {
    data: { control: false },
    formatValue: { control: false },
  },
  args: {
    title: "Run duration and tokens per agent",
    data: agentRuns,
    x: "duration",
    y: "tokens",
    group: "agent",
    xLabel: "Duration",
    yLabel: "Tokens",
    series: agentSeries,
    formatValue: thousands,
  },
} satisfies Meta<typeof ScatterChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const SingleSeries: Story = {
  args: { series: [{ key: "coder", label: "Coder" }], legend: false },
};
