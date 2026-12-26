import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { FunnelChart } from "../src/FunnelChart";
import { ChartFrame } from "./ChartFrame";
import { invitationFunnel, onboardingFunnel } from "./flow-data";

const meta = {
  title: "Charts/Funnel",
  component: FunnelChart,
  decorators: [(Story) => <ChartFrame>{<Story />}</ChartFrame>],
  argTypes: {
    data: { control: false },
    formatValue: { control: false },
  },
  args: {
    title: "New user onboarding",
    data: onboardingFunnel,
    valueLabel: "Users",
  },
} satisfies Meta<typeof FunnelChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Horizontal: Story = {};

export const Invitations: Story = {
  args: {
    title: "Server invitations",
    data: invitationFunnel,
    valueLabel: "Members",
  },
};

export const Loading: Story = {
  args: { loading: true },
};
