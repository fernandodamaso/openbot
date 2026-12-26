import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { TrendChart } from "../src/TrendChart";
import { ChartFrame } from "./ChartFrame";
import { dailyUsage, quarterlyMargin, usd, weeklyRevenue } from "./sample-data";
import { forecastFrom, tokenForecast, weeklyNet } from "./trend-data";

const meta = {
  title: "Charts/Area",
  component: TrendChart,
  decorators: [(Story) => <ChartFrame>{<Story />}</ChartFrame>],
  argTypes: {
    data: { control: false },
    formatValue: { control: false },
    formatX: { control: false },
  },
  args: {
    variant: "area",
    title: "Weekly revenue",
    data: weeklyRevenue,
    x: "week",
    xLabel: "Week",
    series: [{ key: "revenue", label: "Revenue" }],
    formatValue: (value: number) => usd.format(value),
  },
} satisfies Meta<typeof TrendChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SingleSeries: Story = {};

export const MultipleSeries: Story = {
  args: {
    title: "Tokens per day by provider",
    data: dailyUsage,
    x: "day",
    xLabel: "Day",
    series: [
      { key: "claude", label: "Claude" },
      { key: "codex", label: "Codex" },
    ],
    formatValue: (value: number) => value.toLocaleString("en-US"),
  },
};

export const SharpEdges: Story = { args: { fadeEdges: false } };

export const NegativeValues: Story = {
  args: {
    title: "Operating margin per quarter",
    data: quarterlyMargin,
    x: "quarter",
    xLabel: "Quarter",
    curve: "linear",
    series: [{ key: "margin", label: "Margin" }],
    formatValue: (value: number) => `${value}%`,
  },
};

export const Tall: Story = { args: { height: 420 } };

export const Brush: Story = { args: { ...MultipleSeries.args, brush: true } };

export const Loading: Story = { args: { loading: true } };

export const ProfitLoss: Story = {
  args: {
    title: "Net credits per week",
    data: weeklyNet,
    x: "week",
    xLabel: "Week",
    series: [{ key: "net", label: "Net credits" }],
    formatValue: (value: number) => `${value.toLocaleString("en-US")} credits`,
    profitLoss: true,
  },
};

export const Forecast: Story = {
  args: {
    title: "Tokens per day with forecast",
    data: tokenForecast,
    x: "day",
    xLabel: "Day",
    series: [{ key: "tokens", label: "Tokens" }],
    formatValue: (value: number) => value.toLocaleString("en-US"),
    forecast: { from: forecastFrom, label: "Projected" },
  },
};
