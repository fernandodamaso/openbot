import type {
  AccountUsage,
  AgentStatus,
  AttachmentSummary,
  BrowserControlState,
  BrowserTab,
  ClientAgentModelOption,
  ClientAgentSummary,
  ConversationMessage,
  ConversationPlan,
  ConversationSnapshot,
  DirectConversationSnapshot,
  DirectThreadSummary,
  ForeignProviderId,
  HostedSiteSummary,
  HostStatus,
  InstalledSkill,
  MarketplaceAgentDetail,
  MarketplaceSkillDetail,
  McpServerConfig,
  QueueDelivery,
  RemoteDesktopSession,
  ServerAuditEntry,
  ServerSummary,
  TeamInviteSummary,
  TeamMemberSummary,
  TeamPresenceSnapshot,
  TeamSessionSummary,
  UpdateStatus,
} from "@openbot/contracts/ipc";
import {
  CONVERSATION_PLAN_ITEM_TYPE,
  conversationPlanText,
  isAgentStatus,
  isForeignProviderId,
  isKnownAgentProvider,
} from "@openbot/contracts/ipc";
import type { AgentProfile } from "@openbot/ui/data";
import type { AgentRuntimeSettings } from "@openbot/ui/features/conversation/AgentSettingsPanel";
import {
  STORY_MARKETPLACE_AGENT_CONTENTS,
  STORY_MARKETPLACE_AGENTS,
  STORY_MARKETPLACE_SKILLS,
  skillPreviewIcon,
} from "@openbot/ui/features/marketplace/marketplace-story-fixtures";
import type { MarketplacePluginDetail } from "@openbot/ui/features/settings/marketplace-plugins";

const STORY_NOW = "2026-08-19T10:00:00.000Z";

export const STORY_AGENT_SUMMARIES: ClientAgentSummary[] = [
  {
    id: "chief",
    provider: "codex",
    name: "Chief",
    title: "Chief of staff",
    description: "Coordinates projects, priorities, and next steps across the workspace.",
    notifications: true,
    model: "gpt-5.6-luna",
    reasoningEffort: "medium",
    access: "full",
    threadId: "thread-chief",
    workspacePath: "/mock/OpenBot/Agents/chief",
    preview: "I pulled together the latest project notes and next steps.",
    updatedAt: STORY_NOW,
    avatarSeed: "chief",
    avatarHue: 245,
    avatarUrl: null,
  },
  {
    id: "research",
    provider: "claude",
    name: "Research",
    title: "Research partner",
    description: "Finds reliable sources and turns them into concise, useful briefs.",
    notifications: true,
    model: "claude-sonnet-5",
    reasoningEffort: "high",
    access: "full",
    threadId: "thread-research",
    workspacePath: "/mock/OpenBot/Agents/research",
    preview: "Three useful sources are ready for your review.",
    updatedAt: "2026-08-18T16:32:00.000Z",
    avatarSeed: "research",
    avatarHue: 185,
    avatarUrl: null,
  },
  {
    id: "sales",
    provider: "codex",
    name: "Sales Outbound",
    title: "Outbound specialist",
    description: "Prepares thoughtful prospect research and personalized outreach.",
    notifications: true,
    model: "gpt-5.6-terra",
    reasoningEffort: "medium",
    access: "workspace",
    threadId: "thread-sales",
    workspacePath: "/mock/OpenBot/Agents/sales",
    preview: "The follow-up draft is ready to send.",
    updatedAt: "2026-08-17T09:20:00.000Z",
    avatarSeed: "sales-outbound",
    avatarHue: 280,
    avatarUrl: null,
  },
];

export const STORY_AGENTS: AgentProfile[] = STORY_AGENT_SUMMARIES.map((agent, index) => ({
  id: agent.id,
  provider: agent.provider,
  name: agent.name,
  title: agent.title,
  description: agent.description,
  notifications: agent.notifications,
  model: agent.model,
  reasoningEffort: agent.reasoningEffort,
  ...(agent.access === undefined ? {} : { access: agent.access }),
  ...(agent.computerUse === undefined ? {} : { computerUse: agent.computerUse }),
  threadId: agent.threadId,
  workspacePath: agent.workspacePath,
  avatarSeed: agent.avatarSeed,
  avatarHue: agent.avatarHue,
  avatarUrl: agent.avatarUrl,
  time: index === 0 ? "10:00" : index === 1 ? "Yesterday" : "Mon",
  preview: agent.preview,
}));

export function requireFixture<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`${name} is missing from the story fixtures.`);
  return value;
}

export const STORY_AGENT: AgentProfile = requireFixture(STORY_AGENTS[0], "Story agent");

export function storyRuntimeSettings(agent: AgentProfile): AgentRuntimeSettings {
  if (!isKnownAgentProvider(agent.provider)) throw new Error(`Story agent ${agent.id} has an unknown provider.`);
  return { provider: agent.provider, model: agent.model, reasoningEffort: agent.reasoningEffort };
}

export const STORY_MODELS: ClientAgentModelOption[] = [
  {
    provider: "codex",
    id: "gpt-6.3-astra",
    name: "GPT-6.3 Astra",
    description: "Most capable and intuitive model.",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"],
    fastServiceTier: "priority",
  },
  {
    provider: "codex",
    id: "gpt-6-luna",
    name: "GPT-6 Luna",
    description: "Fast and efficient for everyday agent work.",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
    fastServiceTier: "priority",
  },
  {
    provider: "codex",
    id: "gpt-5.6-luna",
    name: "GPT-5.6 Luna",
    description: "Fast and efficient for everyday agent work.",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    provider: "codex",
    id: "gpt-5.6-terra",
    name: "GPT-5.6 Terra",
    description: "Balanced speed and capability for involved tasks.",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["medium", "high"],
  },
  {
    provider: "codex",
    id: "gpt-5.6-sol",
    name: "GPT-5.6 Sol",
    description: "Most capable for complex, long-running work.",
    defaultReasoningEffort: "high",
    supportedReasoningEfforts: ["medium", "high", "xhigh"],
    fastServiceTier: "priority",
    ultrafastServiceTier: "ultrafast",
    cyberAccessPrograms: ["standard", "daybreakBlue", "daybreakRed"],
  },
  {
    provider: "claude",
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5",
    description: "",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["medium"],
  },
  {
    provider: "claude",
    id: "claude-opus-5-6",
    name: "Claude Opus 5.6",
    description: "Most capable Claude model for complex work.",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    provider: "claude",
    id: "claude-sonnet-5-6",
    name: "Claude Sonnet 5.6",
    description: "Balanced Claude model for general agent work.",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    provider: "claude",
    id: "claude-opus-5-5",
    name: "Claude Opus 5.5",
    description: "Most capable Claude model for complex work.",
    defaultReasoningEffort: "high",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    provider: "claude",
    id: "claude-fable-5",
    name: "Claude Fable 5",
    description: "Fast Claude model for everyday agent work.",
    defaultReasoningEffort: "high",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    provider: "claude",
    id: "claude-opus-5",
    name: "Claude Opus 5",
    description: "Most capable Claude model for complex work.",
    defaultReasoningEffort: "high",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    provider: "claude",
    id: "claude-sonnet-5",
    name: "Claude Sonnet 5",
    description: "Balanced Claude model for general agent work.",
    defaultReasoningEffort: "high",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    provider: "grok",
    id: "grok-4.7",
    name: "Grok 4.7",
    description: "Discovered from Grok CLI over ACP.",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    provider: "grok",
    id: "grok-4.6",
    name: "Grok 4.6",
    description: "Discovered from Grok CLI over ACP.",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    provider: "grok",
    id: "grok-code-fast-1",
    name: "Grok Code Fast 1",
    description: "Discovered from Grok CLI over ACP.",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    provider: "antigravity",
    id: "gemini-3.1-pro",
    name: "Gemini 3.1 Pro",
    description: "Discovered from the Antigravity CLI.",
    defaultReasoningEffort: "high",
    supportedReasoningEfforts: ["low", "high"],
  },
];

export const STORY_AGENT_STATUS: AgentStatus = {
  phase: "ready",
  cliVersion: "0.144.1",
  auth: { kind: "chatgpt", email: "person@example.com" },
  providers: [
    {
      id: "codex",
      state: "available",
      version: "0.144.1",
      message: null,
      email: "person@example.com",
    },
    {
      id: "claude",
      state: "available",
      version: "2.1.231",
      message: null,
      email: "person@example.com",
    },
    {
      id: "grok",
      state: "available",
      version: "0.1.0",
      message: null,
      email: null,
    },
  ],
  capabilities: { chat: "ready", browser: "ready", computerUse: "ready" },
  message: null,
  fullAccess: true,
};

export const STORY_FOREIGN_SERVER_ID = "team";

function requireForeignProvider(id: string): ForeignProviderId {
  if (!isForeignProviderId(id)) throw new Error(`${id} is a provider that this build knows.`);
  return id;
}

const STORY_FOREIGN_PROVIDER = requireForeignProvider("omp");

export const STORY_FOREIGN_AGENT: ClientAgentSummary = {
  ...requireFixture(STORY_AGENT_SUMMARIES[0], "Story agent summary"),
  id: "omp-helper",
  name: "Oh My Pi helper",
  title: "Coding agent",
  provider: STORY_FOREIGN_PROVIDER,
  model: "omp/default",
};

export const STORY_FOREIGN_MODEL: ClientAgentModelOption = {
  provider: STORY_FOREIGN_PROVIDER,
  id: "omp/default",
  name: "Default",
  description: "Served by the host's Oh My Pi.",
  defaultReasoningEffort: "medium",
  supportedReasoningEfforts: ["medium"],
};

export function withStoryForeignProvider(status: AgentStatus): AgentStatus {
  const value = {
    ...status,
    providers: [
      ...(status.providers ?? []),
      { id: "omp", displayName: "Oh My Pi", state: "available", version: "18.8.4", message: null, email: null },
    ],
  };
  if (!isAgentStatus(value)) throw new Error("The foreign story status is not valid.");
  return value;
}

export const STORY_USAGE: AccountUsage = {
  limits: [
    {
      id: "codex",
      primary: { usedPercent: 28, windowDurationMins: 300, resetsAt: 1_786_563_600 },
      secondary: { usedPercent: 41, windowDurationMins: 10_080, resetsAt: 1_787_040_000 },
    },
    {
      id: "claude",
      primary: { usedPercent: 91, windowDurationMins: 300, resetsAt: 1_786_563_600 },
      secondary: { usedPercent: 64, windowDurationMins: 10_080, resetsAt: 1_787_040_000 },
    },
    {
      id: "grok",
      primary: null,
      secondary: { usedPercent: 22, windowDurationMins: 10_080, resetsAt: 1_787_040_000 },
    },
    {
      id: "cursor",
      primary: { usedPercent: 37, windowDurationMins: 43_200, resetsAt: 1_788_220_800 },
      secondary: { usedPercent: 82, windowDurationMins: 43_200, resetsAt: 1_788_220_800 },
    },
  ],
};

export const STORY_ATTACHMENTS: AttachmentSummary[] = [
  {
    id: "attachment-start-types",
    name: "start-types.d.ts",
    size: 6_144,
    kind: "file",
    mimeType: "text/plain",
    previewKind: "text",
    previewUrl: null,
  },
  {
    id: "attachment-agents",
    name: "AGENTS.md",
    size: 2_048,
    kind: "file",
    mimeType: "text/plain",
    previewKind: "text",
    previewUrl: null,
  },
];

const STORY_PLAN: ConversationPlan = {
  explanation: null,
  steps: [
    { id: "0", text: "Read the latest release notes", status: "completed" },
    { id: "1", text: "Group the changes by launch milestone", status: "completed" },
    { id: "2", text: "Ask Research to check the sources", status: "completed" },
    { id: "3", text: "Write the draft plan", status: "completed" },
  ],
};

export const STORY_CONVERSATION_MESSAGES: ConversationMessage[] = [
  {
    id: "message-user-1",
    author: "user",
    source: "user",
    text: "Use @[Release notes](skill:skill-release-notes) to turn the latest notes into a short plan and tag @Research for the source check.",
    createdAt: "2026-08-19T09:42:00.000Z",
    status: "completed",
  },
  {
    id: "message-plan",
    author: "assistant",
    source: "assistant",
    itemType: CONVERSATION_PLAN_ITEM_TYPE,
    text: conversationPlanText(STORY_PLAN),
    plan: STORY_PLAN,
    createdAt: "2026-08-19T09:42:30.000Z",
    status: "completed",
  },
  {
    id: "message-agent-1",
    author: "assistant",
    source: "assistant",
    text: "Absolutely. I’ll structure the plan around the launch milestones and ask @Research to verify the supporting sources.\n\nThe first draft is ready here: https://openbot.run/docs",
    createdAt: "2026-08-19T09:43:00.000Z",
    status: "completed",
    attachments: STORY_ATTACHMENTS,
    reaction: "👍",
  },
  {
    id: "message-exchange",
    author: "system",
    source: "system",
    text: "",
    createdAt: "2026-08-19T09:44:00.000Z",
    status: "completed",
    exchange: {
      direction: "outgoing",
      messageId: "message-exchange",
      senderAgentId: "chief",
      recipientAgentIds: ["research", "sales"],
      replyToMessageId: null,
      deliveries: [
        {
          id: "delivery-research",
          recipientAgentId: "research",
          status: "completed",
          position: null,
          error: null,
        },
        {
          id: "delivery-sales",
          recipientAgentId: "sales",
          status: "running",
          position: 1,
          error: null,
        },
      ],
    },
  },
  {
    id: "message-agent-2",
    author: "assistant",
    source: "assistant",
    text: "I’ll keep the final plan concise, with owners and a clear next action for each milestone.",
    createdAt: "2026-08-19T09:45:00.000Z",
    status: "completed",
  },
];

export const STORY_QUEUES: Record<string, QueueDelivery[]> = {
  chief: [
    {
      id: "delivery-research-reply",
      messageId: "message-research-reply",
      recipientAgentId: "chief",
      sender: { kind: "agent", agentId: "research" },
      text: "All four sources check out. The pricing link now points to the new page.",
      attachments: [],
      replyToMessageId: "message-exchange",
      status: "queued",
      position: 1,
      turnId: null,
      error: null,
      createdAt: "2026-08-19T09:46:00.000Z",
      expectsReply: false,
    },
  ],
};

const STORY_TEAM_CONVERSATION_MESSAGES: ConversationMessage[] = [
  {
    id: "team-message-self",
    author: "user",
    source: "user",
    text: "Can you check the sources for the launch notes?",
    createdAt: "2026-08-19T10:00:00.000Z",
    status: "completed",
    senderMember: { id: "member-self", name: "Norbert" },
  },
  {
    id: "team-message-alice",
    author: "user",
    source: "user",
    text: "Please start with the pricing claims.",
    createdAt: "2026-08-19T10:01:00.000Z",
    status: "completed",
    senderMember: { id: "member-alice", name: "Alice Chen" },
  },
  {
    id: "team-message-jon",
    author: "user",
    source: "user",
    text: "And the benchmark table.",
    createdAt: "2026-08-19T10:02:00.000Z",
    status: "completed",
    senderMember: { id: "member-jon", name: "Jon Bell" },
  },
  {
    id: "team-message-agent",
    author: "assistant",
    source: "assistant",
    text: "I will check the pricing claims first, then the benchmark table.",
    createdAt: "2026-08-19T10:03:00.000Z",
    status: "completed",
    replyToMessageId: "team-message-alice",
  },
];

export const STORY_SNAPSHOTS: Record<string, ConversationSnapshot> = Object.fromEntries(
  STORY_AGENT_SUMMARIES.map((agent) => [
    agent.id,
    {
      agentId: agent.id,
      threadId: agent.threadId,
      activeTurnId: null,
      revision: 1,
      messages:
        agent.id === "chief"
          ? STORY_CONVERSATION_MESSAGES
          : agent.id === "research"
            ? STORY_TEAM_CONVERSATION_MESSAGES
            : [],
    },
  ]),
);

export const STORY_PRESENCE: TeamPresenceSnapshot = {
  serverId: "team",
  updatedAt: STORY_NOW,
  members: [
    {
      id: "member-self",
      username: "norbert",
      email: "person@example.com",
      name: "Norbert",
      role: "owner",
      createdAt: "2026-01-10T08:00:00.000Z",
      disabled: false,
      online: true,
      typingAgentId: null,
    },
    {
      id: "member-alice",
      username: "alice",
      email: "alice@example.com",
      name: "Alice Chen",
      role: "admin",
      createdAt: "2026-02-01T08:00:00.000Z",
      disabled: false,
      online: true,
      typingAgentId: "chief",
      licensed: true,
    },
    {
      id: "member-jon",
      username: "jon",
      email: "jon@example.com",
      name: "Jon Bell",
      role: "member",
      createdAt: "2026-03-15T08:00:00.000Z",
      disabled: false,
      online: false,
      typingAgentId: null,
    },
    {
      id: "member-maya",
      username: "maya",
      email: "maya@example.com",
      name: "Maya Singh",
      role: "member",
      createdAt: "2026-04-11T08:00:00.000Z",
      disabled: false,
      online: true,
      typingAgentId: null,
    },
  ],
};

const STORY_DIRECT_ALICE_THREAD: DirectThreadSummary = {
  threadId: "direct-alice",
  otherMemberId: "member-alice",
  lastMessage: {
    id: "direct-message-alice",
    threadId: "direct-alice",
    senderMemberId: "member-alice",
    recipientMemberId: "member-self",
    text: "The launch notes look good — can you review the last section?",
    createdAt: "2026-08-19T09:30:00.000Z",
    sequence: 2,
  },
  unreadCount: 2,
  updatedAt: "2026-08-19T09:30:00.000Z",
};

export const STORY_DIRECT_THREADS: DirectThreadSummary[] = [STORY_DIRECT_ALICE_THREAD];

export const STORY_DIRECT_SNAPSHOTS: Record<string, DirectConversationSnapshot> = {
  "member-alice": {
    threadId: "direct-alice",
    otherMemberId: "member-alice",
    revision: 1,
    readState: {
      unreadCount: 1,
      firstUnreadMessageId: "direct-message-alice",
      throughSequence: 1,
    },
    messages: [
      {
        id: "direct-message-hello",
        threadId: "direct-alice",
        senderMemberId: "member-self",
        recipientMemberId: "member-alice",
        text: "I’m reviewing the launch notes now.",
        createdAt: "2026-08-19T09:21:00.000Z",
        sequence: 1,
      },
      STORY_DIRECT_ALICE_THREAD.lastMessage,
    ],
  },
};

export const STORY_SERVERS: [ServerSummary, ...ServerSummary[]] = [
  {
    id: "local",
    name: "Local",
    logoUrl: null,
    notificationsMuted: false,
    notificationsMutedUntil: null,
    notificationLevel: "all",
    kind: "local",
    state: "online",
    apiUrl: null,
    remoteDesktopAvailable: false,
    role: null,
    active: true,
  },
  {
    id: "team",
    name: "OpenBot team",
    logoUrl: null,
    notificationsMuted: false,
    notificationsMutedUntil: null,
    notificationLevel: "all",
    kind: "remote",
    state: "online",
    apiUrl: "https://team.example.com",
    remoteDesktopAvailable: true,
    role: "owner",
    memberId: "member-self",
    active: false,
  },
  {
    id: "6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f",
    name: "Research server",
    logoUrl: null,
    notificationsMuted: false,
    notificationsMutedUntil: null,
    notificationLevel: "all",
    kind: "remote",
    state: "offline",
    apiUrl: null,
    remoteDesktopAvailable: false,
    role: "owner",
    active: false,
    hostedSleep: "sleeping",
    hostedIssue: null,
    hostedStart: null,
  },
];

export const STORY_BROWSER_TABS: BrowserTab[] = [
  {
    id: "browser-tab-docs",
    title: "OpenBot documentation",
    url: "https://openbot.run/docs",
    loading: false,
    ownerThreadId: "thread-chief",
    ownerAgentId: "chief",
    environment: {
      viewport: { mode: "custom", width: 390, height: 844, deviceScaleFactor: 3, preset: "mobile" },
      colorScheme: "dark",
      reducedMotion: false,
    },
    recording: true,
    diagnosticErrorCount: 2,
  },
];

export const STORY_BROWSER_CONTROL: BrowserControlState = {
  sessions: [
    {
      id: "browser-session-1",
      threadId: "thread-chief",
      turnId: "turn-1",
      callId: "call-1",
      tabId: "browser-tab-docs",
      action: "snapshot",
      detailAction: "select-option",
      phase: "waiting",
      startedAt: STORY_NOW,
    },
  ],
};

export const STORY_HOST_STATUS: HostStatus = {
  phase: "online",
  configured: true,
  enabledOnLaunch: true,
  serverId: "team",
  serverName: "OpenBot team",
  logoUrl: null,
  appearance: null,
  apiUrl: "https://team.example.com",
  apiOnline: true,
  remoteDesktopReady: true,
  remoteDesktopScreenRecordingDenied: false,
  remoteDesktopNeedsX11Session: false,
  remoteDesktopUnattended: true,
  remoteDesktopActiveSessions: 1,
  remoteDesktopMaxSessions: 4,
  message: null,
};

export const STORY_TEAM_MEMBERS: TeamMemberSummary[] = STORY_PRESENCE.members.map((member) => ({
  id: member.id,
  username: member.username,
  email: member.email,
  name: member.name,
  role: member.role,
  createdAt: member.createdAt,
  disabled: member.disabled,
  ...(member.licensed ? { licensed: true } : {}),
  ...(member.guest ? { guest: true } : {}),
}));

const ALICE = { id: "member-alice", name: "Alice Chen" };
const NORBERT = { id: "member-self", name: "Norbert" };
const JON = { id: "member-jon", name: "Jon Bell" };
const MAYA = { id: "member-maya", name: "Maya Singh" };
const LEGAL = { id: "role-legal", name: "Legal team" };
const FINANCE = { id: "role-finance", name: "Finance" };
const RESEARCH = { id: "research", name: "Research" };
const SALES = { id: "sales", name: "Sales Outbound" };

export const STORY_SERVER_AUDIT_ENTRIES: ServerAuditEntry[] = [
  {
    id: "audit-14",
    at: "2026-11-02T14:05:00.000Z",
    actor: NORBERT,
    change: { kind: "role-renamed", roleId: LEGAL.id, from: "Legal team", to: "Legal" },
  },
  {
    id: "audit-13",
    at: "2026-11-02T10:16:00.000Z",
    actor: ALICE,
    change: { kind: "agent-level", role: null, agent: SALES, from: "manage", to: "view" },
  },
  {
    id: "audit-12",
    at: "2026-11-02T10:15:00.000Z",
    actor: ALICE,
    change: { kind: "agent-level", role: null, agent: RESEARCH, from: "manage", to: "none" },
  },
  {
    id: "audit-11",
    at: "2026-11-02T10:02:00.000Z",
    actor: NORBERT,
    change: { kind: "member-role", member: ALICE, from: "member", to: "admin" },
  },
  {
    id: "audit-10",
    at: "2026-10-31T16:40:00.000Z",
    actor: NORBERT,
    change: { kind: "role-deleted", role: { id: "role-contractors", name: "Contractors" } },
  },
  {
    id: "audit-09",
    at: "2026-10-31T16:20:00.000Z",
    actor: NORBERT,
    change: { kind: "member-removed", member: { id: "member-sam", name: "Sam Ortiz" } },
  },
  {
    id: "audit-08",
    at: "2026-10-31T11:07:00.000Z",
    actor: ALICE,
    change: { kind: "role-member", role: FINANCE, member: MAYA, added: true },
  },
  {
    id: "audit-07",
    at: "2026-10-31T11:07:00.000Z",
    actor: ALICE,
    change: { kind: "role-member", role: FINANCE, member: JON, added: true },
  },
  {
    id: "audit-06",
    at: "2026-10-31T11:06:00.000Z",
    actor: ALICE,
    change: { kind: "agent-level", role: FINANCE, agent: SALES, from: "none", to: "manage" },
  },
  {
    id: "audit-05",
    at: "2026-10-31T11:05:00.000Z",
    actor: ALICE,
    change: { kind: "role-created", role: FINANCE },
  },
  {
    id: "audit-04",
    at: "2026-10-30T09:42:00.000Z",
    actor: NORBERT,
    change: { kind: "role-member", role: LEGAL, member: JON, added: true },
  },
  {
    id: "audit-03",
    at: "2026-10-30T09:41:00.000Z",
    actor: NORBERT,
    change: { kind: "agent-level", role: LEGAL, agent: RESEARCH, from: "none", to: "chat" },
  },
  {
    id: "audit-02",
    at: "2026-10-30T09:40:00.000Z",
    actor: NORBERT,
    change: { kind: "role-created", role: LEGAL },
  },
  {
    id: "audit-01",
    at: "2026-10-30T09:12:00.000Z",
    actor: null,
    change: { kind: "member-joined", member: MAYA, role: "member" },
  },
];

export const STORY_INVITES: TeamInviteSummary[] = [
  {
    id: "invite-1",
    role: "member",
    expiresAt: "2026-08-29T10:00:00.000Z",
    usedAt: null,
    email: "new-person@example.com",
    permanent: false,
    useCount: 0,
  },
];

export const STORY_SESSIONS: TeamSessionSummary[] = [
  {
    id: "session-1",
    memberId: "member-alice",
    username: "alice",
    createdAt: "2026-08-18T10:00:00.000Z",
    expiresAt: "2026-09-18T10:00:00.000Z",
  },
];

export const STORY_REMOTE_DESKTOP_SESSION: RemoteDesktopSession = {
  id: "remote-desktop-1",
  serverId: "team",
  viewerUrl: "https://team.example.com/v1/remote-screen/sessions/remote-desktop-1/viewer",
  viewerGrant: "story-viewer-grant",
  displays: [{ id: "display-1", label: "Main display", width: 1920, height: 1080, primary: true }],
  selectedDisplayId: "display-1",
  phase: "connected",
  transport: "p2p",
  errorCode: null,
  message: null,
  createdAt: STORY_NOW,
  grantExpiresAt: "2026-08-19T10:01:00.000Z",
};

export const STORY_UPDATE_STATUS: UpdateStatus = {
  phase: "available",
  currentVersion: "0.1.11",
  availableVersion: "0.2.0",
  progress: null,
  checkedAt: STORY_NOW,
  message: null,
  errorCode: null,
};

export const STORY_APP_INFO = {
  name: "OpenBot",
  version: "0.1.11",
  platform: "darwin" as const,
  variant: "production" as const,
};

const STORY_SKILL_INSTRUCTIONS: Record<string, string> = {
  "skill-release-notes":
    "Read the commits in the given range. Group them by what a reader would notice, not by\ndirectory. Drop anything a user cannot see. Write one line per change in the past tense.",
  "skill-sql-review":
    "Read the migration and the queries in the same change. For each query the migration touches,\nreport the plan before and after and name the index that would keep it fast.",
  "skill-design-audit":
    "Compare every colour, spacing and radius in the screen against the design tokens. List each\nvalue that is not a token, with the token that is closest to it.",
  "skill-inbox-triage":
    "Sort the inbox into reply today, reply this week, and no reply needed. Say in one line why\neach message landed where it did.",
  "skill-source-check":
    "Open every citation. Quote the sentence that supports the claim, or say the source does not\nsupport it.",
  "skill-nightly-backup":
    "Copy the workspace to the configured volume. Report the files added, changed and removed\nsince the previous run, and the total time taken.",
};

export const STORY_MARKETPLACE_SKILL_DETAILS: Record<string, MarketplaceSkillDetail> = Object.fromEntries(
  STORY_MARKETPLACE_SKILLS.map((skill) => [
    skill.id,
    {
      ...skill,
      versionId: `${skill.id}-v${skill.version}`,
      bundleSha256: `${skill.slug.replaceAll("-", "")}00112233445566778899aabbccddeeff00112233445566778899aabbcc`.slice(
        0,
        64,
      ),
      files: ["SKILL.md", "README.md", `scripts/${skill.slug}.ts`],
      instructions: STORY_SKILL_INSTRUCTIONS[skill.id] ?? "",
      ...(skill.id === "skill-release-notes"
        ? {
            examplePrompt:
              "Turn the latest commits into release notes. Group the changes and explain what users can do now.",
          }
        : {}),
    },
  ]),
);

export const STORY_INSTALLED_SKILLS: Record<string, InstalledSkill[]> = {
  chief: [
    {
      skillId: "openbot-skill-creator",
      slug: "openbot-skill-creator",
      name: "openbot-skill-creator",
      description: "Create or revise a reusable local OpenBot skill.",
      installedVersion: 1,
      availableVersion: 1,
      state: "installed",
      enabled: true,
      origin: "managed",
    },
    {
      skillId: "openbot-site-hosting",
      slug: "openbot-site-hosting",
      name: "openbot-site-hosting",
      installedVersion: 1,
      availableVersion: 1,
      state: "installed",
      enabled: true,
      origin: "managed",
    },
    {
      skillId: "skill-release-notes",
      slug: "release-notes",
      name: "Release notes",
      installedVersion: 4,
      availableVersion: 4,
      state: "installed",
      enabled: true,
      origin: "marketplace",
      description: "Turns a range of commits into a changelog a reader outside the team can follow.",
    },
    {
      skillId: "skill-inbox-triage",
      slug: "inbox-triage",
      name: "Inbox triage",
      installedVersion: 1,
      availableVersion: 1,
      state: "modified",
      enabled: true,
      origin: "marketplace",
      description: "Sorts a morning inbox into what needs a reply today and what can wait.",
    },
    {
      skillId: "skill-source-check",
      slug: "source-check",
      name: "Source check",
      installedVersion: 2,
      availableVersion: 3,
      state: "update-available",
      enabled: false,
      origin: "marketplace",
      description: "Follows every citation in a draft and flags the ones that do not say what is claimed.",
    },
  ],
  research: [
    {
      skillId: "skill-source-check",
      slug: "source-check",
      name: "Source check",
      installedVersion: 2,
      availableVersion: 3,
      state: "update-available",
      description: "Follows every citation in a draft and flags the ones that do not say what is claimed.",
    },
  ],
};

export const STORY_MCP_SERVERS: McpServerConfig[] = [
  {
    id: "mcp-sqlite",
    name: "Local SQLite",
    transport: "stdio",
    enabled: true,
    command: "openai-dev-mcp",
    args: ["serve-sqlite", "--database", "./openbot.db"],
    env: [{ key: "SQLITE_READONLY", value: "1" }],
    envPassthrough: ["HOME"],
    workingDirectory: "~/code",
    url: "",
    headers: [],
  },
  {
    id: "mcp-linear",
    name: "Linear",
    transport: "http",
    enabled: true,
    command: "",
    args: [],
    env: [],
    envPassthrough: [],
    workingDirectory: "",
    url: "https://mcp.linear.app/mcp",
    headers: [{ key: "Authorization", value: "Bearer ***" }],
  },
  {
    id: "mcp-figma",
    name: "Figma",
    transport: "http",
    enabled: false,
    command: "",
    args: [],
    env: [],
    envPassthrough: [],
    workingDirectory: "",
    url: "https://mcp.figma.com/mcp",
    headers: [],
  },
  {
    id: "mcp-playwright",
    name: "Playwright",
    transport: "stdio",
    enabled: true,
    command: "bunx @playwright/mcp",
    args: [],
    env: [],
    envPassthrough: [],
    workingDirectory: "",
    url: "",
    headers: [],
  },
];

export const STORY_MARKETPLACE_AGENT_DETAILS: Record<string, MarketplaceAgentDetail> = Object.fromEntries(
  STORY_MARKETPLACE_AGENTS.map((agent) => [
    agent.id,
    {
      ...agent,
      versionId: `${agent.id}-v${agent.version}`,
      skills: STORY_MARKETPLACE_AGENT_CONTENTS[agent.id]?.skills ?? [],
      routines: STORY_MARKETPLACE_AGENT_CONTENTS[agent.id]?.routines ?? [],
    },
  ]),
);

const STORY_MARKETPLACE_PLUGIN_AAVE: MarketplacePluginDetail = {
  id: "plugin-aave",
  slug: "aave",
  name: "Aave",
  tagline: "Aave data and transactions",
  description:
    "Aave helps users explore live Aave V3 and V4 markets, review wallet positions and DAO governance, " +
    "simulate lending actions, and prepare non-custodial transactions. Every transaction is returned " +
    "unsigned: the plugin reads the markets and writes the call, and the wallet stays with the user.",
  category: "data-analytics",
  creatorName: "Avara",
  creatorAvatarUrl: null,
  iconUrl: skillPreviewIcon("👻", "#6b5ce7"),
  version: "1.0.0",
  installs: 2_410,
  featured: true,
  updatedAt: "2026-09-02T11:30:00.000Z",
  shareUrl: "https://openbot.run/plugins/aave",
  prompts: [
    { id: "prompt-stablecoin-yield", text: "Where can I earn the most on stablecoins across Aave right now?" },
    { id: "prompt-usdc-rates", text: "Which pays more for USDC right now, Aave V3 or V4 on Ethereum?" },
    {
      id: "prompt-health-factor",
      text: "What's the health factor of 0x0a42b2f3a0d54157dbd7cc346335a4f1909fc02c, and how far from liquidation?",
    },
  ],
  apps: [
    {
      id: "app-aave-mcp",
      name: "Aave",
      description:
        "Live V3 and V4 markets, wallet positions, DAO governance, and prepared transactions, over one MCP server.",
      iconUrl: skillPreviewIcon("👻", "#6b5ce7"),
      server: { name: "aave", transport: "http", url: "https://mcp.aave.com/mcp" },
    },
  ],
  skills: [
    {
      id: "plugin-skill-account-activity",
      versionId: "plugin-skill-account-activity-v1",
      slug: "account-activity",
      description:
        "An Aave account's history — past supplies, borrows, repays, withdrawals and collateral changes, and how net worth moved with them.",
    },
    {
      id: "plugin-skill-deleverage",
      versionId: "plugin-skill-deleverage-v1",
      slug: "deleverage",
      description:
        'Reduce the risk on an Aave position — "reduce my risk", "unwind", "get my health factor up", "I\'m close to liquidation".',
    },
    {
      id: "plugin-skill-safe-transactions",
      versionId: "plugin-skill-safe-transactions-v1",
      slug: "safe-transactions",
      description:
        "Prepare an Aave state change — supply, borrow, withdraw, repay, or any other prepare_* action — when asked to act rather than to read.",
    },
    {
      id: "plugin-skill-tx-confirmation",
      versionId: "plugin-skill-tx-confirmation-v1",
      slug: "tx-confirmation",
      description:
        'Confirm what an Aave transaction did after the user signed it — "did it go through", "was my supply counted".',
    },
    {
      id: "plugin-skill-yield-analysis",
      versionId: "plugin-skill-yield-analysis-v1",
      slug: "yield-analysis",
      description:
        "Compare Aave yields and rates — best APY for an asset, rates across chains or between V3 and V4, APY history.",
    },
  ],
  websiteUrl: "https://aave.com",
  privacyPolicyUrl: "https://aave.com/privacy",
  termsUrl: "https://aave.com/terms",
};

export const STORY_MARKETPLACE_PLUGINS: MarketplacePluginDetail[] = [
  STORY_MARKETPLACE_PLUGIN_AAVE,
  {
    id: "plugin-linear",
    slug: "linear",
    name: "Linear",
    tagline: "Issues, cycles and project status",
    description:
      "Read and write Linear from a conversation: find the issues assigned to a team, open one with the " +
      "right labels and estimate, move it through a cycle, and answer what is left before a project ships.",
    category: "productivity",
    creatorName: "Linear",
    creatorAvatarUrl: null,
    iconUrl: skillPreviewIcon("📐", "#2f2f46"),
    version: "2.3.1",
    installs: 5_180,
    featured: true,
    updatedAt: "2026-08-28T09:10:00.000Z",
    shareUrl: "https://openbot.run/plugins/linear",
    prompts: [
      { id: "prompt-linear-cycle", text: "What is still open in the current cycle, and who is it on?" },
      { id: "prompt-linear-file", text: "File a bug for the crash I just described, on the Desktop team." },
      { id: "prompt-linear-project", text: "Is the Billing project on track for its target date?" },
    ],
    apps: [
      {
        id: "app-linear-mcp",
        name: "Linear",
        description: "Issues, projects, cycles and comments, over the Linear MCP server.",
        iconUrl: skillPreviewIcon("📐", "#2f2f46"),
        server: {
          name: "linear",
          transport: "http",
          url: "https://mcp.linear.app/mcp",
          auth: [
            { id: "oauth", kind: "link", label: "Sign in" },
            {
              id: "api-key",
              kind: "key",
              label: "API key",
              fields: [
                {
                  id: "token",
                  label: "API key",
                  header: "Authorization",
                  prefix: "Bearer ",
                  placeholder: "lin_api_…",
                  hint: "Settings · Security & access · Personal API keys.",
                },
              ],
              docsUrl: "https://linear.app/settings/api",
              docsLabel: "Get an API key",
            },
          ],
        },
      },
    ],
    skills: [
      {
        id: "plugin-skill-issue-triage",
        versionId: "plugin-skill-issue-triage-v1",
        slug: "issue-triage",
        description: "Turn a described problem into an issue with the right team, labels, priority and estimate.",
      },
      {
        id: "plugin-skill-cycle-review",
        versionId: "plugin-skill-cycle-review-v1",
        slug: "cycle-review",
        description: "Summarise a cycle — what shipped, what slipped, and what is unassigned with days left.",
      },
    ],
    websiteUrl: "https://linear.app",
    privacyPolicyUrl: "https://linear.app/privacy",
    termsUrl: "https://linear.app/terms",
  },
  {
    id: "plugin-figma",
    slug: "figma",
    name: "Figma",
    tagline: "Frames, variables and design comments",
    description:
      "Read a Figma file the way a developer reads it: the frames in a page, the variables a component " +
      "binds to, and the comments still waiting for an answer. Nothing in the file is changed.",
    category: "design",
    creatorName: "Figma",
    creatorAvatarUrl: null,
    iconUrl: skillPreviewIcon("🎨", "#d4452c"),
    version: "0.9.4",
    installs: 3_060,
    featured: false,
    updatedAt: "2026-09-08T16:45:00.000Z",
    shareUrl: "https://openbot.run/plugins/figma",
    prompts: [
      { id: "prompt-figma-frames", text: "What frames are on the Settings page of this file?" },
      { id: "prompt-figma-tokens", text: "Which colour variables does the button component bind to?" },
    ],
    apps: [
      {
        id: "app-figma-mcp",
        name: "Figma",
        description:
          "Design context, metadata, variables and screenshots, over the MCP server in the Figma desktop app. " +
          "Read-only for now.",
        iconUrl: skillPreviewIcon("🎨", "#d4452c"),
        server: {
          name: "figma-desktop",
          transport: "http",
          url: "http://127.0.0.1:3845/mcp",
          auth: [
            {
              id: "figma-desktop",
              kind: "local",
              label: "Figma desktop app",
              steps: [
                "Open the Figma desktop app and sign in. The server needs a Dev or Full seat on a paid plan.",
                "Open a design file from a team project, not from Drafts.",
                'Press ⌘K (Ctrl+K on Windows), search for "MCP", and turn on "Enable desktop MCP server".',
                "Keep Figma open while agents use it.",
              ],
              note:
                "The local server can only read designs: layout, code context, variables and screenshots. " +
                "It cannot draw or edit yet. We are working on write support.",
              docsUrl: "https://developers.figma.com/docs/figma-mcp-server/local-server-installation/",
            },
          ],
        },
      },
    ],
    skills: [
      {
        id: "plugin-skill-design-handoff",
        versionId: "plugin-skill-design-handoff-v1",
        slug: "design-handoff",
        description: "Describe a frame for implementation — its layers, spacing, and the variables it uses.",
      },
    ],
    websiteUrl: "https://figma.com",
    privacyPolicyUrl: "https://figma.com/privacy",
    termsUrl: null,
  },
  {
    id: "plugin-resend",
    slug: "resend",
    name: "Resend",
    tagline: "Transactional email",
    description:
      "Resend lets agents send transactional email and check delivery through one API. An API key from " +
      "the Resend dashboard is passed to the local server as one environment variable.",
    category: "automation",
    creatorName: "Resend",
    creatorAvatarUrl: null,
    iconUrl: skillPreviewIcon("✉️", "#1f1f1f"),
    version: "1.0.0",
    installs: 1_420,
    featured: false,
    updatedAt: "2026-09-30T10:20:00.000Z",
    shareUrl: "https://openbot.run/plugins/resend",
    prompts: [
      { id: "prompt-resend-send", text: "Send the launch announcement draft to the beta list." },
      { id: "prompt-resend-status", text: "Did the invoice email reach the customer?" },
    ],
    apps: [
      {
        id: "app-resend-mcp",
        name: "Resend",
        description: "Email sending and delivery checks, over a local MCP server with a Resend API key.",
        iconUrl: skillPreviewIcon("✉️", "#1f1f1f"),
        server: {
          name: "resend",
          transport: "stdio",
          command: "npx",
          args: ["-y", "resend-mcp"],
          auth: [
            {
              id: "resend-key",
              kind: "key",
              label: "API key",
              fields: [
                {
                  id: "token",
                  label: "API key",
                  env: "RESEND_API_KEY",
                  prefix: "",
                  hint: "Resend dashboard → API keys",
                },
              ],
              docsUrl: "https://resend.com/docs/dashboard/api-keys/introduction",
              docsLabel: "Get a key",
            },
          ],
        },
      },
    ],
    skills: [],
    websiteUrl: "https://resend.com",
    privacyPolicyUrl: "https://resend.com/legal/privacy-policy",
    termsUrl: "https://resend.com/legal/terms",
  },
  {
    id: "plugin-notion",
    slug: "notion",
    name: "Notion",
    tagline: "Docs and knowledge base",
    description:
      "Notion lets agents read and write pages, search the workspace, and keep meeting notes and specs " +
      "where the team already works. Each user signs in to their own Notion account through the browser.",
    category: "productivity",
    creatorName: "Notion",
    creatorAvatarUrl: null,
    iconUrl: skillPreviewIcon("📓", "#3a3a3a"),
    version: "1.0.0",
    installs: 4_270,
    featured: false,
    updatedAt: "2026-10-02T13:05:00.000Z",
    shareUrl: "https://openbot.run/plugins/notion",
    prompts: [
      { id: "prompt-notion-spec", text: "Find the current launch spec and summarize the open questions." },
      { id: "prompt-notion-notes", text: "Turn these bullets into a structured meeting note in my team space." },
    ],
    apps: [
      {
        id: "app-notion-mcp",
        name: "Notion",
        description:
          "Page search, reading, writing, and workspace navigation, over Notion's MCP server with browser sign-in.",
        iconUrl: skillPreviewIcon("📓", "#3a3a3a"),
        server: {
          name: "notion",
          transport: "http",
          url: "https://mcp.notion.com/mcp",
          auth: [{ id: "notion-oauth", kind: "link", label: "Sign in" }],
        },
      },
    ],
    skills: [],
    websiteUrl: "https://www.notion.so",
    privacyPolicyUrl: "https://www.notion.so/privacy",
    termsUrl: "https://www.notion.so/terms",
  },
  {
    id: "plugin-changelog-writer",
    slug: "changelog-writer",
    name: "Changelog writer",
    tagline: "Release notes from merged work",
    description:
      "A plugin of skills only: no server to connect and nothing to authorise. It turns merged pull " +
      "requests into release notes in the voice a product already uses.",
    category: "documents",
    creatorName: "Marta Kowalczyk",
    creatorAvatarUrl: null,
    iconUrl: null,
    version: "1.2.0",
    installs: 640,
    featured: false,
    updatedAt: "2026-07-19T08:00:00.000Z",
    shareUrl: "https://openbot.run/plugins/changelog-writer",
    prompts: [{ id: "prompt-changelog", text: "Write the release notes for everything merged since the last tag." }],
    apps: [],
    skills: [
      {
        id: "plugin-skill-release-notes",
        versionId: "plugin-skill-release-notes-v1",
        slug: "release-notes",
        description: "Group merged work by what it changes for a reader, and write it in the product's own voice.",
      },
      {
        id: "plugin-skill-upgrade-notes",
        versionId: "plugin-skill-upgrade-notes-v1",
        slug: "upgrade-notes",
        description: "Call out the changes a reader must act on before upgrading, and what happens if they do not.",
      },
    ],
    websiteUrl: null,
    privacyPolicyUrl: null,
    termsUrl: null,
  },
];

export const STORY_HOSTED_SITES: HostedSiteSummary[] = [
  {
    id: "site-launch-notes",
    hostname: "launch-notes.openbot.site",
    url: "https://launch-notes.openbot.site",
    title: "Launch notes",
    description: "The public changelog for the 0.2 release.",
    framework: "astro",
    status: "active",
    fileCount: 42,
    size: 3_145_728,
    expiresAt: null,
    updatedAt: "2026-08-18T18:30:00.000Z",
    serverId: "host-preview",
  },
  {
    id: "site-design-review",
    hostname: "design-review.openbot.site",
    url: "https://design-review.openbot.site",
    title: "Design review",
    description: "A one-page mockup shared with the design studio.",
    framework: "vanilla",
    status: "active",
    fileCount: 8,
    size: 512_000,
    expiresAt: null,
    updatedAt: "2026-08-14T12:00:00.000Z",
    serverId: null,
    liveCreditCap: 100,
    liveCreditsUsed: 12,
  },
  {
    id: "site-rocket",
    hostname: "rocket-timer-4f2a.openbot.site",
    url: "https://rocket-timer-4f2a.openbot.site",
    title: "Rocket timer",
    description: "A countdown to share with the team.",
    framework: "vanilla",
    status: "active",
    fileCount: 3,
    size: 256_000,
    expiresAt: null,
    updatedAt: "2026-08-12T09:00:00.000Z",
    serverId: "host-preview",
    liveCreditCap: 100,
    liveCreditsUsed: 12,
  },
  {
    id: "site-planning",
    hostname: "planning-poker-9c1e.openbot.site",
    url: "https://planning-poker-9c1e.openbot.site",
    title: "Planning poker",
    description: "A room to estimate work together.",
    framework: "vanilla",
    status: "active",
    fileCount: 3,
    size: 256_000,
    expiresAt: null,
    updatedAt: "2026-08-12T09:00:00.000Z",
    serverId: "host-preview",
    liveCreditCap: 25,
    liveCreditsUsed: 25,
  },
  {
    id: "site-old-form",
    hostname: "old-form.openbot.site",
    url: "https://old-form.openbot.site",
    title: "Old form",
    description: "A form that was blocked after a report.",
    framework: "vanilla",
    status: "blocked",
    fileCount: 3,
    size: 256_000,
    expiresAt: null,
    updatedAt: "2026-08-12T09:00:00.000Z",
    serverId: "host-preview",
  },
];

export const STORY_SHARED_SITES = [
  {
    agentId: "project-1",
    url: "https://rocket-timer-4f2a.openbot.site/",
    current: false,
    live: true,
    liveCreditCap: 100,
    liveCreditsUsed: 12,
  },
  {
    agentId: "project-0",
    url: "https://planning-poker-9c1e.openbot.site/",
    current: true,
    live: true,
    liveCreditCap: 25,
    liveCreditsUsed: 25,
  },
];
