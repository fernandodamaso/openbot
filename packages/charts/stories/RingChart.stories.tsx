import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { RingChart } from "../src/RingChart";
import { ChartFrame } from "./ChartFrame";
import { creditBudgets } from "./radial-data";

const meta = {
  title: "Charts/Ring",
  component: RingChart,
  decorators: [(Story) => <ChartFrame>{<Story />}</ChartFrame>],
  argTypes: {
    data: { control: false },
    formatValue: { control: false },
  },
  args: {
    title: "Credits used against each agent budget",
    data: creditBudgets,
    label: "agent",
    value: "used",
    max: "budget",
    labelHeader: "Agent",
    valueLabel: "Credits used",
    maxLabel: "Budget",
  },
} satisfies Meta<typeof RingChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Budgets: Story = {};

export const WithoutLegend: Story = { args: { legend: false } };

export const Loading: Story = { args: { loading: true } };
