import type { ChartSeries } from "../src/chart-types";
import type { GanttTask } from "../src/gantt-rows";

export const projectGroups: readonly ChartSeries[] = [
  { key: "research", label: "Research" },
  { key: "design", label: "Design" },
  { key: "build", label: "Build" },
  { key: "qa", label: "QA" },
  { key: "launch", label: "Launch" },
];

function day(offset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return date.toLocaleDateString("sv-SE");
}

export const projectPlan: readonly GanttTask[] = [
  {
    id: "competitors",
    name: "Competitor review",
    description: "Scout",
    group: "research",
    start: day(-14),
    end: day(-11),
  },
  {
    id: "interviews",
    name: "User interviews",
    description: "Scout",
    group: "research",
    start: day(-13),
    end: day(-6),
  },
  {
    id: "flows",
    name: "User flows",
    description: "Ada",
    group: "design",
    start: day(-5),
    end: day(0),
  },
  {
    id: "visual",
    name: "Visual design",
    description: "Ada",
    group: "design",
    start: day(-1),
    end: day(3),
  },
  {
    id: "schema",
    name: "API schema",
    description: "Atlas",
    group: "build",
    start: day(-8),
    end: day(-4),
  },
  {
    id: "backend",
    name: "Sync service",
    description: "Atlas",
    group: "build",
    start: day(-1),
    end: day(8),
  },
  {
    id: "frontend",
    name: "Settings screens",
    description: "Atlas",
    group: "build",
    start: day(6),
    end: day(14),
  },
  {
    id: "tests",
    name: "Integration tests",
    description: "Quill",
    group: "qa",
    start: day(9),
    end: day(15),
  },
  {
    id: "beta",
    name: "Beta with ten users",
    description: "Quill",
    group: "qa",
    start: day(15),
    end: day(17),
  },
  {
    id: "notes",
    name: "Release notes",
    description: "Echo",
    group: "launch",
    start: day(16),
    end: day(17),
  },
  {
    id: "launch",
    name: "Launch post",
    description: "Echo",
    group: "launch",
    start: day(20),
    end: day(21),
  },
];
