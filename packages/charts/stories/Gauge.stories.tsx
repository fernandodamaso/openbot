import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Gauge } from "../src/Gauge";
import { ChartFrame } from "./ChartFrame";

const meta = {
  title: "Charts/Gauge",
  component: Gauge,
  decorators: [(Story) => <ChartFrame>{<Story />}</ChartFrame>],
  argTypes: {
    formatValue: { control: false },
  },
  args: {
    title: "Credits used this month",
    label: "of 2,000 credits",
    value: 1_460,
    min: 0,
    max: 2_000,
  },
} satisfies Meta<typeof Gauge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CreditsUsed: Story = {};

export const ContextWindow: Story = {
  args: {
    title: "Context window used",
    label: "of 200K tokens",
    value: 74_000,
    max: 200_000,
  },
};

export const Loading: Story = { args: { loading: true } };
