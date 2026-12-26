import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { BarChart } from "../src/BarChart";
import { CandlestickChart } from "../src/CandlestickChart";
import { ComposedChart } from "../src/ComposedChart";
import { FunnelChart } from "../src/FunnelChart";
import { GanttChart } from "../src/GanttChart";
import { Gauge } from "../src/Gauge";
import { HeatmapChart } from "../src/HeatmapChart";
import { PieChart } from "../src/PieChart";
import { RadarChart } from "../src/RadarChart";
import { RadialBarChart } from "../src/RadialBarChart";
import { RingChart } from "../src/RingChart";
import { SankeyChart } from "../src/SankeyChart";
import { ScatterChart } from "../src/ScatterChart";
import { Sparkline } from "../src/Sparkline";
import { TrendChart } from "../src/TrendChart";
import { ChartCard } from "./ChartFrame";
import "./chart-stories.css";
import { agentTokens, nearPriceMonth } from "./compact-data";
import { onboardingFunnel, tokenFlow } from "./flow-data";
import { projectGroups, projectPlan } from "./gantt-data";
import { agentRuns, agentScores, agentSeries, recentRuns, scoreSeries } from "./matrix-data";
import { creditBudgets, runsByHour, tokensByAgent } from "./radial-data";
import { dailyUsage, monthlyRuns, toolCalls, usd, weeklyRevenue } from "./sample-data";
import { routineRunsAverage } from "./trend-data";

const nearUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 3 });
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

const providers = [
  { key: "claude", label: "Claude" },
  { key: "codex", label: "Codex" },
  { key: "gemini", label: "Gemini" },
];

const runs = [
  { key: "routines", label: "Routines" },
  { key: "chats", label: "Chats" },
  { key: "channels", label: "Channels" },
];

function Overview() {
  return (
    <div class="openbot-chart-story">
      <div class="openbot-chart-story-grid">
        <ChartCard title="Tokens per day">
          <TrendChart variant="line" title="Tokens per day by provider" data={dailyUsage} x="day" series={providers} />
        </ChartCard>
        <ChartCard title="Weekly revenue">
          <TrendChart
            variant="area"
            title="Weekly revenue"
            data={weeklyRevenue}
            x="week"
            series={[{ key: "revenue", label: "Revenue" }]}
            formatValue={(value) => usd.format(value)}
          />
        </ChartCard>
        <ChartCard title="Runs per month">
          <BarChart title="Runs per month" data={monthlyRuns} x="month" series={runs} />
        </ChartCard>
        <ChartCard title="Runs per month, stacked">
          <BarChart title="Runs per month, stacked" data={monthlyRuns} x="month" series={runs} stacked />
        </ChartCard>
        <ChartCard title="Tool calls this week">
          <BarChart
            title="Tool calls this week"
            data={toolCalls}
            x="tool"
            orientation="horizontal"
            series={[{ key: "calls", label: "Calls" }]}
          />
        </ChartCard>
        <ChartCard title="Routine runs with a three-month average">
          <ComposedChart
            title="Routine runs per month with a three-month average"
            data={routineRunsAverage}
            x="month"
            xLabel="Month"
            series={[
              { key: "runs", label: "Runs", kind: "bar" },
              { key: "failed", label: "Failed runs", kind: "bar" },
              { key: "average", label: "Three-month average", kind: "line" },
            ]}
          />
        </ChartCard>
        <ChartCard title="Tokens per agent">
          <PieChart
            title="Tokens per agent this week"
            data={tokensByAgent}
            label="agent"
            value="tokens"
            labelHeader="Agent"
            valueLabel="Tokens"
            innerRadius={0.62}
          />
        </ChartCard>
        <ChartCard title="Credit budgets">
          <RingChart
            title="Credits used against each agent budget"
            data={creditBudgets}
            label="agent"
            value="used"
            max="budget"
            labelHeader="Agent"
            valueLabel="Credits used"
            maxLabel="Budget"
          />
        </ChartCard>
        <ChartCard title="Runs per hour of day">
          <RadialBarChart
            title="Runs per hour of day"
            data={runsByHour}
            x="hour"
            xLabel="Hour"
            series={[
              { key: "succeeded", label: "Succeeded" },
              { key: "failed", label: "Failed" },
            ]}
          />
        </ChartCard>
        <ChartCard title="Credits this month">
          <Gauge title="Credits used this month" label="of 2,000 credits" value={1_460} min={0} max={2_000} />
        </ChartCard>
        <ChartCard title="Onboarding">
          <FunnelChart title="New user onboarding" data={onboardingFunnel} valueLabel="Users" />
        </ChartCard>
        <ChartCard title="Token flow">
          <SankeyChart
            title="Tokens from providers to agents to tools"
            data={tokenFlow}
            valueLabel="Tokens"
            formatValue={(value) => compact.format(value)}
          />
        </ChartCard>
        <ChartCard title="Agent runs per day">
          <HeatmapChart
            title="Agent runs per day, last quarter"
            data={recentRuns}
            x="day"
            xLabel="Day"
            value="runs"
            valueLabel="Runs"
          />
        </ChartCard>
        <ChartCard title="Run duration and tokens">
          <ScatterChart
            title="Run duration and tokens per agent"
            data={agentRuns}
            x="duration"
            y="tokens"
            group="agent"
            xLabel="Duration"
            yLabel="Tokens"
            series={agentSeries}
            formatValue={(value) => compact.format(value)}
          />
        </ChartCard>
        <ChartCard title="Agent scores">
          <RadarChart
            title="Agent scores"
            data={agentScores}
            x="metric"
            xLabel="Metric"
            series={scoreSeries}
            max={100}
          />
        </ChartCard>
        <ChartCard title="Tokens per day for Research Scout">
          <div class="openbot-chart-story-spark">
            <Sparkline
              title="Tokens per day for Research Scout"
              label="Tokens"
              data={agentTokens}
              x="day"
              xLabel="Day"
              value="tokens"
              variant="area"
            />
          </div>
        </ChartCard>
        <ChartCard title="NEAR price, last 30 days">
          <CandlestickChart
            title="NEAR price in the agent wallet, last 30 days"
            data={nearPriceMonth}
            x="day"
            xLabel="Day"
            volume="volume"
            formatValue={(value) => nearUsd.format(value)}
          />
        </ChartCard>
        <ChartCard title="Settings sync project plan" wide>
          <GanttChart
            title="Settings sync project plan"
            tasks={projectPlan}
            groups={projectGroups}
            scale="week"
            revealed
          />
        </ChartCard>
      </div>
    </div>
  );
}

const meta = {
  title: "Charts/Overview",
  component: Overview,
} satisfies Meta<typeof Overview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllCharts: Story = {};
