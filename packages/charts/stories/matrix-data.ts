import type { ChartRow } from "../src/chart-types";

const DAY_COUNT = 365;
const FIRST_DAY = new Date(2025, 11, 1);

function unit(seed: number): number {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43_758.5453;
  return value - Math.floor(value);
}

function isoDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export const dailyRuns: readonly ChartRow[] = Array.from({ length: DAY_COUNT }, (_, index) => {
  const date = new Date(FIRST_DAY.getFullYear(), FIRST_DAY.getMonth(), FIRST_DAY.getDate() + index);
  const weekend = date.getDay() === 0 || date.getDay() === 6;
  const growth = 0.45 + (index / DAY_COUNT) * 0.9;
  const quiet = unit(index + 3) < (weekend ? 0.45 : 0.08);
  const burst = unit(index + 101) > 0.94 ? 2.2 : 1;
  const runs = quiet ? 0 : Math.round((weekend ? 4 : 14) * growth * burst * (0.4 + unit(index + 47)));
  return { day: isoDay(date), runs };
});

export const recentRuns: readonly ChartRow[] = dailyRuns.slice(-91);

const agents = [
  { key: "research", label: "Research", runs: 26, duration: 95, tokens: 52 },
  { key: "support", label: "Support", runs: 30, duration: 28, tokens: 14 },
  { key: "coder", label: "Coder", runs: 22, duration: 210, tokens: 118 },
  { key: "ops", label: "Ops", runs: 18, duration: 55, tokens: 30 },
];

export const agentRuns: readonly ChartRow[] = agents.flatMap((agent, agentIndex) =>
  Array.from({ length: agent.runs }, (_, run) => {
    const seed = agentIndex * 100 + run;
    const duration = Math.round(agent.duration * (0.35 + unit(seed + 7) * 1.3));
    const tokens = Math.round(agent.tokens * (0.4 + (duration / agent.duration) * 0.55 + unit(seed + 13) * 0.35));
    return {
      agent: agent.key,
      duration,
      tokens: tokens * 1000,
    };
  }),
);

export const agentSeries = agents.map(({ key, label }) => ({ key, label }));

export const agentScores: readonly ChartRow[] = [
  { metric: "Speed", research: 62, support: 91, coder: 48 },
  { metric: "Cost", research: 70, support: 88, coder: 41 },
  { metric: "Success rate", research: 84, support: 76, coder: 93 },
  { metric: "Tool use", research: 78, support: 52, coder: 95 },
  { metric: "Context use", research: 90, support: 45, coder: 72 },
];

export const scoreSeries = agentSeries.slice(0, 3);

export const weeklyTokens: readonly ChartRow[] = [
  { metric: "Monday", tokens: 182 },
  { metric: "Tuesday", tokens: 240 },
  { metric: "Wednesday", tokens: 215 },
  { metric: "Thursday", tokens: 268 },
  { metric: "Friday", tokens: 230 },
  { metric: "Saturday", tokens: 74 },
  { metric: "Sunday", tokens: 58 },
];
