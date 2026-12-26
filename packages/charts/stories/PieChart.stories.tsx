import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { PieChart } from "../src/PieChart";
import { ChartFrame } from "./ChartFrame";
import { tokensByAgent } from "./radial-data";

const meta = {
  title: "Charts/Pie",
  component: PieChart,
  decorators: [(Story) => <ChartFrame>{<Story />}</ChartFrame>],
  argTypes: {
    data: { control: false },
    formatValue: { control: false },
  },
  args: {
    title: "Tokens per agent this week",
    data: tokensByAgent,
    label: "agent",
    value: "tokens",
    labelHeader: "Agent",
    valueLabel: "Tokens",
  },
} satisfies Meta<typeof PieChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Pie: Story = {};

export const Donut: Story = {
  args: { innerRadius: 0.62 },
};

export const WithoutLegend: Story = {
  args: { legend: false, innerRadius: 0.55 },
};

export const Loading: Story = { args: { loading: true } };
