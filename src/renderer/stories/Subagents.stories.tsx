import type { ConversationSubagent, ConversationSubagentStep } from "@openbot/contracts/ipc";
import type { AgentMessage as RendererAgentMessage } from "@openbot/ui/data";
import { SubagentGroup, SubagentPanel } from "@openbot/ui/features/conversation/Subagents";
import { createSignal, onSettled, untrack } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { StoryConversation } from "./conversation-story-support";

const STARTED = Date.now();

function at(secondsAgo: number): string {
  return new Date(STARTED - secondsAgo * 1_000).toISOString();
}

function steps(id: string, items: [ConversationSubagentStep["kind"], string][]): ConversationSubagentStep[] {
  return items.map(([kind, text], index) => ({ id: `${id}:${index}`, kind, text }));
}

const PRICING = steps("pricing", [
  ["thinking", "The pricing page probably reads its limits from a shared plan table. I find that first."],
  ["search", "agentLimit"],
  ["read", "apps/auth-api/src/components/pricing/PricingPage.tsx"],
  ["read", "packages/contracts/src/plans.ts"],
  ["thinking", "The page shows “5 agents” for Pro, but the contract allows 10. The page has its own copy."],
  ["search", "5 agents"],
  ["read", "apps/auth-api/src/components/pricing/plan-copy.ts"],
  [
    "text",
    "Two differences. Pro: the page says 5 agents, the contract allows 10 (plan-copy.ts:18). Team: the page says 20 agents, the contract allows 25 (plan-copy.ts:31).",
  ],
]);

const COMPETITORS = steps("competitors", [
  ["thinking", "Prices change often, so I use the pricing pages and not news articles."],
  ["web", "AI agent app team plan price per seat"],
  ["web", "https://example.com/pricing"],
  ["edit", "competitor-prices.md"],
  ["text", "I found public prices for 3 of the 5 apps. Two apps ask you to contact sales."],
]);

const NOTES = steps("notes", [
  ["thinking", "The notes come from changelog.d, one file per pull request."],
  ["command", "git log v0.41.0..HEAD --oneline"],
  ["read", "changelog.d"],
  ["edit", "release-notes-0.42.md"],
  ["text", "The draft has 12 entries in 3 groups: New, Better and Fixed."],
]);

const STAGING = steps("staging", [
  ["thinking", "The staging Worker writes its logs to Cloudflare. I read them with Wrangler."],
  ["command", "wrangler tail openbot-staging --format=json"],
]);

function subagent(
  id: string,
  title: string,
  all: ConversationSubagentStep[],
  shown: number,
  status: ConversationSubagent["status"],
  options: {
    agentType?: string;
    provider?: ConversationSubagent["provider"];
    startedSecondsAgo: number;
    endedSecondsAgo?: number;
    error?: string;
  },
): ConversationSubagent {
  return {
    id,
    title,
    ...(options.provider ? { provider: options.provider } : {}),
    agentType: options.agentType ?? "general-purpose",
    prompt: `${title}. Give the file and line of each finding. Do not change files.`,
    status,
    startedAt: at(options.startedSecondsAgo),
    endedAt: status === "running" ? null : at(options.endedSecondsAgo ?? 0),
    steps: all.slice(0, shown),
    error: options.error ?? null,
  };
}

const RUNNING: ConversationSubagent[] = [
  subagent("pricing", "Check pricing copy", PRICING, 3, "running", {
    agentType: "Explore",
    provider: "claude",
    startedSecondsAgo: 48,
  }),
  subagent("competitors", "Compare competitor plans", COMPETITORS, 2, "running", {
    provider: "antigravity",
    startedSecondsAgo: 46,
  }),
  subagent("notes", "Verify release notes", NOTES, NOTES.length, "completed", {
    provider: "codex",
    startedSecondsAgo: 130,
    endedSecondsAgo: 31,
  }),
];

const FINISHED: ConversationSubagent[] = [
  subagent("pricing", "Check pricing copy", PRICING, PRICING.length, "completed", {
    agentType: "Explore",
    provider: "claude",
    startedSecondsAgo: 160,
    endedSecondsAgo: 70,
  }),
  subagent("notes", "Verify release notes", NOTES, NOTES.length, "completed", {
    provider: "codex",
    startedSecondsAgo: 130,
    endedSecondsAgo: 31,
  }),
  subagent("staging", "Check staging logs", STAGING, STAGING.length, "failed", {
    provider: "acp",
    startedSecondsAgo: 120,
    endedSecondsAgo: 90,
    error: "The token has no access to openbot-staging (403).",
  }),
  subagent("competitors", "Compare competitor plans", COMPETITORS, 2, "stopped", {
    provider: "antigravity",
    startedSecondsAgo: 110,
    endedSecondsAgo: 60,
  }),
];

const meta = {
  title: "Conversation/Subagents",
  component: SubagentGroup,
  render: (args) => {
    const [selected, setSelected] = createSignal<string | null>(untrack(() => args.selectedId ?? null));
    return (
      <main style={{ width: "min(760px, 100vw)", padding: "var(--openbot-space-4)" }}>
        <SubagentGroup
          {...args}
          selectedId={selected()}
          onOpen={(id) => setSelected((current) => (current === id ? null : id))}
        />
      </main>
    );
  },
  args: { subagents: RUNNING, onOpen: () => undefined },
  parameters: { layout: "centered", a11y: { test: "error" } },
} satisfies Meta<typeof SubagentGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Running: Story = {};

export const Finished: Story = { args: { subagents: FINISHED } };

export const Selected: Story = { args: { selectedId: "pricing" } };

export const Panel: Story = {
  render: () => (
    <div style={{ position: "relative", width: "420px", height: "640px", display: "flex" }}>
      <SubagentPanel subagent={RUNNING[0]} agentName="Chief" onClosePanel={() => undefined} />
    </div>
  ),
};

export const PanelFailed: Story = {
  render: () => (
    <div style={{ position: "relative", width: "420px", height: "640px", display: "flex" }}>
      <SubagentPanel subagent={FINISHED[2]} agentName="Chief" onClosePanel={() => undefined} />
    </div>
  ),
};

const SCROLLED_MESSAGES: RendererAgentMessage[] = [
  {
    id: "dock-user-1",
    author: "you",
    body: "Review the release before I tag it. Check code, docs, and launch claims.",
    time: "18:40",
    kind: "text",
  },
  {
    id: "dock-agent-1",
    author: "agent",
    body: "Starting three workers in parallel to check pricing copy, competitor plans, and release notes.",
    time: "18:40",
    kind: "text",
  },
  {
    id: "dock-subagents",
    author: "agent",
    body: "",
    time: "18:40",
    kind: "subagents",
    subagents: RUNNING,
  },
  ...Array.from(
    { length: 24 },
    (_, index): RendererAgentMessage => ({
      id: `dock-follow-${index + 1}`,
      author: index % 2 === 0 ? "you" : "agent",
      body:
        index % 2 === 0
          ? `Follow-up check ${index + 1}: keep the worker card updated while we review the checklist.`
          : `Confirmed item ${index + 1}. The release checklist stays open while the background workers finish their checks.`,
      time: `18:${String(35 + index).padStart(2, "0")}`,
      kind: "text",
    }),
  ),
];

export const SingleSubagentRunning: Story = {
  args: { subagents: RUNNING.slice(0, 1) },
};

export const SingleSubagentFinished: Story = {
  args: { subagents: FINISHED.slice(0, 1) },
};

export const ScrolledDock: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <StoryConversation messages={SCROLLED_MESSAGES} />,
};

const SCROLLED_SINGLE_MESSAGES: RendererAgentMessage[] = SCROLLED_MESSAGES.map((message) =>
  message.id === "dock-subagents" ? { ...message, subagents: RUNNING.slice(0, 1) } : message,
);

export const ScrolledSingleDock: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <StoryConversation messages={SCROLLED_SINGLE_MESSAGES} />,
};

export const Live: Story = {
  render: () => {
    const [tick, setTick] = createSignal(0);
    const last = PRICING.length + 6;
    onSettled(() => {
      const timer = window.setInterval(() => setTick((value) => (value >= last ? 0 : value + 1)), 900);
      return () => window.clearInterval(timer);
    });
    const subagents = (): ConversationSubagent[] => {
      const step = tick();
      const pricingDone = step >= PRICING.length;
      const competitorsDone = step >= COMPETITORS.length + 1;
      return [
        subagent(
          "pricing",
          "Check pricing copy",
          PRICING,
          Math.min(step + 1, PRICING.length),
          pricingDone ? "completed" : "running",
          { agentType: "Explore", provider: "claude", startedSecondsAgo: 20 },
        ),
        subagent(
          "competitors",
          "Compare competitor plans",
          COMPETITORS,
          Math.min(step, COMPETITORS.length),
          competitorsDone ? "completed" : "running",
          { provider: "antigravity", startedSecondsAgo: 18 },
        ),
      ];
    };
    const [selected, setSelected] = createSignal<string | null>(null);
    return (
      <main style={{ width: "min(760px, 100vw)", padding: "var(--openbot-space-4)" }}>
        <SubagentGroup
          subagents={subagents()}
          selectedId={selected()}
          onOpen={(id) => setSelected((current) => (current === id ? null : id))}
        />
      </main>
    );
  },
};
