import type { MarketplaceAgentDetail, MarketplaceAgentSummary, MarketplaceSkillSummary } from "@openbot/contracts/ipc";
import {
  STORY_MARKETPLACE_AGENT_CONTENTS,
  STORY_MARKETPLACE_AGENTS,
  STORY_MARKETPLACE_SKILLS,
} from "@openbot/ui/features/marketplace/marketplace-story-fixtures";

const APP_ONLY_AGENTS = ["listing-api-designer", "listing-perf-hunter", "listing-lab-assistant"];
const SITE_AGENTS = STORY_MARKETPLACE_AGENTS.filter((agent) => !APP_ONLY_AGENTS.includes(agent.id)).map(
  (agent, index) => ({
    agent,
    siteId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  }),
);

export const PROTOTYPE_SKILLS: MarketplaceSkillSummary[] = STORY_MARKETPLACE_SKILLS.map((skill) => ({
  ...skill,
  installs: 0,
}));

export const PROTOTYPE_AGENTS: MarketplaceAgentSummary[] = SITE_AGENTS.map(({ agent, siteId }) => ({
  ...agent,
  id: siteId,
  installs: 0,
  featured: agent.featured || agent.id === "listing-contract-reader",
}));

const AGENT_CONTENTS: typeof STORY_MARKETPLACE_AGENT_CONTENTS = {
  ...Object.fromEntries(
    SITE_AGENTS.map(({ agent, siteId }) => [
      siteId,
      STORY_MARKETPLACE_AGENT_CONTENTS[agent.id] ?? { skills: [], routines: [] },
    ]),
  ),
  "00000000-0000-4000-8000-000000000012": {
    skills: [],
    routines: [
      {
        name: "Chase late invoices",
        instruction: "List the invoices more than seven days late and draft one reminder per client.",
        active: true,
        schedule: { kind: "weekly", weekday: 1, time: "09:00" },
      },
    ],
  },
};

export const PROTOTYPE_PENDING_AGENT: MarketplaceAgentSummary = {
  id: "00000000-0000-4000-8000-000000000012",
  category: "productivity",
  name: "Invoice Chaser",
  title: "Follows up on late invoices",
  description: "Finds the invoices past their due date and drafts a polite reminder for each client.",
  creatorName: "Ines Duarte",
  version: 1,
  installs: 0,
  featured: false,
  avatarSeed: "invoice-chaser",
  avatarHue: 150,
  avatarUrl: null,
  skillCount: 0,
  routineCount: 1,
  activeRoutineCount: 1,
  updatedAt: "2026-08-18T08:20:00.000Z",
};

export const PROTOTYPE_AGENT_DETAILS: Record<string, MarketplaceAgentDetail> = Object.fromEntries(
  [...PROTOTYPE_AGENTS, PROTOTYPE_PENDING_AGENT].map((agent) => [
    agent.id,
    {
      ...agent,
      versionId: `${agent.id}-v${agent.version}`,
      skills: AGENT_CONTENTS[agent.id]?.skills ?? [],
      routines: AGENT_CONTENTS[agent.id]?.routines ?? [],
    },
  ]),
);

export function isVerifiedAgent(agent: MarketplaceAgentSummary): boolean {
  return agent.creatorName === "OpenBot";
}
