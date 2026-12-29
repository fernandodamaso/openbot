import type {
  Routine,
  RoutineModelChoice,
  RoutineResultDelivery,
  RoutineResultDestination,
  RoutineRun,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { useText } from "@openbot/ui/text";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { AgentRoutinesSettings } from "../src/features/conversation/AgentRoutinesSettings";
import AgentSettingsPanel from "../src/features/conversation/AgentSettingsPanel";
import { desktopEventRoutinesApi } from "../src/features/conversation/routine-webhooks-api";
import { agentRoutinesPort, eventRoutinesPort } from "../src/features/conversation/routines-port";
import type { MockOpenBotOptions } from "../src/preview/mock-openbot";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS, storyRuntimeSettings } from "./fixtures";
import { useStoredLayoutValue } from "./stored-layout-value";
import { useMockOpenBot } from "./use-mock-openbot";

const morningBrief: Routine = {
  id: "routine-morning-brief",
  agentId: "chief",
  name: "Morning brief",
  instruction: "Summarize the important market and product changes since yesterday.",
  active: true,
  timezone: "Europe/Warsaw",
  trigger: {
    id: "trigger-weekdays",
    routineId: "routine-morning-brief",
    schedule: { kind: "weekdays", time: "07:00" },
    nextRunAt: "2026-08-26T05:00:00.000Z",
    createdAt: "2026-08-25T09:00:00.000Z",
    updatedAt: "2026-08-25T09:00:00.000Z",
  },
  createdAt: "2026-08-25T09:00:00.000Z",
  updatedAt: "2026-08-25T09:00:00.000Z",
};

const weeklyPlanning: Routine = {
  id: "routine-weekly-planning",
  agentId: "chief",
  name: "Weekly planning",
  instruction: "Review open work and prepare the priorities for next week.",
  active: false,
  timezone: "Europe/Warsaw",
  trigger: {
    id: "trigger-weekly-planning",
    routineId: "routine-weekly-planning",
    schedule: { kind: "weekly", weekday: 5, time: "16:00" },
    nextRunAt: "2026-08-28T14:00:00.000Z",
    createdAt: "2026-08-25T09:00:00.000Z",
    updatedAt: "2026-08-25T09:00:00.000Z",
  },
  createdAt: "2026-08-25T09:00:00.000Z",
  updatedAt: "2026-08-25T09:00:00.000Z",
};

const storyRoutines = [morningBrief, weeklyPlanning];

const fullPanelRuns: RoutineRun[] = [
  storyRun("run-today", "succeeded", "scheduled", 0),
  storyRun("run-manual", "needs-attention", "manual", 4),
  storyRun("run-yesterday", "failed", "scheduled", 28),
];

function RoutinesStory(props: {
  routines?: Routine[];
  runs?: RoutineRun[];
  localHost?: boolean;
  queuedRunWaits?: boolean;
  results?: Pick<MockOpenBotOptions, "routineResultOptions" | "routineResultDestinations" | "routineResultDeliveries">;
}) {
  const { t } = useText();
  const mock = useMockOpenBot({ routines: { chief: props.routines ?? storyRoutines }, ...props.results });
  if (props.runs) mock.api.agent.listRoutineRuns = async () => structuredClone(props.runs ?? []);
  return (
    <main style={{ width: "380px", height: "720px", overflow: "auto", background: "var(--openbot-bg-canvas)" }}>
      <AgentRoutinesSettings
        port={agentRoutinesPort("chief", { localHost: props.localHost, api: mock.api.agent })}
        onCountChange={fn()}
        onBack={fn()}
        onClose={fn()}
        queuedRunNote={props.queuedRunWaits ? () => t("conversation.threads.hold.oneTurn") : undefined}
      />
    </main>
  );
}

function RoutineModelStory(props: { model: RoutineModelChoice | null }) {
  const mock = useMockOpenBot({
    routines: { chief: storyRoutines },
    routineModels: props.model ? { [morningBrief.id]: props.model } : {},
  });
  return (
    <main style={{ width: "380px", height: "720px", overflow: "auto", background: "var(--openbot-bg-canvas)" }}>
      <AgentRoutinesSettings
        port={agentRoutinesPort("chief", { localHost: true, api: mock.api.agent })}
        modelPicker={{
          agent: storyRuntimeSettings(STORY_AGENT),
          agentStatus: STORY_AGENT_STATUS,
          modelOptions: STORY_MODELS,
        }}
        selectionRequest={{ nonce: 1, routineId: morningBrief.id, routineName: morningBrief.name }}
        onCountChange={fn()}
        onBack={fn()}
        onClose={fn()}
      />
    </main>
  );
}

function WebhookRoutineStory() {
  useMockOpenBot({ routines: { chief: [] } });
  const owner = { kind: "agent", id: "chief" } as const;
  const api = desktopEventRoutinesApi("story-server", false, true);
  const seeded = api.saveRoutine({
    owner,
    name: "Deploy review",
    instruction: "Check the new production deployment and report regressions.",
    active: true,
    timezone: "Europe/Warsaw",
    trigger: {
      kind: "webhook",
      eventType: "deployment.created",
      filters: [{ pointer: "/deployment/environment", value: "production" }],
    },
  });
  const port = eventRoutinesPort(
    owner,
    {
      ...api,
      listRoutines: async (input) => {
        await seeded;
        return api.listRoutines(input);
      },
      listActivity: async () => [
        {
          kind: "received",
          id: "received-story",
          deliveryId: "request-story",
          eventType: "deployment.created",
          status: "ignored",
          reason: "filter",
          runId: null,
          occurredAt: new Date(Date.now() - 90 * 60_000).toISOString(),
        },
      ],
    },
    agentRoutinesPort("chief"),
  );
  return (
    <main style={{ width: "380px", height: "720px", overflow: "auto", background: "var(--openbot-bg-canvas)" }}>
      <AgentRoutinesSettings port={port} onCountChange={fn()} onBack={fn()} onClose={fn()} />
    </main>
  );
}

function FullSettingsPanelStory() {
  const mock = useMockOpenBot({ routines: { chief: storyRoutines } });
  mock.api.agent.listRoutineRuns = async (input) =>
    input.routineId === morningBrief.id ? structuredClone(fullPanelRuns) : [];
  useStoredLayoutValue("openbot:side-panel-width", "380");

  return (
    <main class="agent-memories-story-stage">
      <AgentSettingsPanel
        onOpenUsage={fn()}
        agent={STORY_AGENT}
        runtimeSettings={storyRuntimeSettings(STORY_AGENT)}
        agentStatus={STORY_AGENT_STATUS}
        modelOptions={STORY_MODELS}
        working={false}
        maxWidth={() => 640}
        onClose={fn()}
        onWidthChange={fn()}
        onUpdateAgent={async (agentId, updates) => {
          await mock.api.agent.updateAgent({ agentId, ...updates });
        }}
        onUpdateRuntimeSettings={async (agentId, _settings, updates) => {
          await mock.api.agent.updateAgent({ agentId, ...updates });
          return true;
        }}
        onSetAgentAvatar={async (agentId, image) => {
          await mock.api.agent.setAvatar({ agentId, image });
        }}
      />
    </main>
  );
}

const meta = {
  title: "Settings/Agent Routines",
  component: AgentRoutinesSettings,
  parameters: { layout: "centered", a11y: { test: "error" } },
} satisfies Meta<typeof AgentRoutinesSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

export const RoutineList: Story = {
  render: () => <RoutinesStory />,
};

export const EmptyDraft: Story = {
  render: () => <RoutinesStory routines={[]} />,
};

const runStatuses: RoutineRun["status"][] = [
  "queued",
  "running",
  "needs-attention",
  "succeeded",
  "failed",
  "interrupted",
  "cancelled",
];

export const RunHistoryStatuses: Story = {
  render: () => (
    <RoutinesStory
      queuedRunWaits
      runs={runStatuses.map((status, index) => ({
        ...storyRun(`run-${status}`, status, index === 0 ? "manual" : "scheduled", index),
        error: status === "failed" ? sourceText("error.provider.routineNoReport", { provider: "ChatGPT" }) : null,
        ...(status === "succeeded" ? { quiet: true } : {}),
      }))}
    />
  ),
};

export const LinkedAgentFailed: Story = {
  render: () => (
    <RoutinesStory
      localHost
      routines={[morningBrief]}
      runs={[
        {
          ...storyRun("run-linked-reason", "succeeded", "scheduled", 1),
          linkedFailure: { agentId: "agent-mail", agentName: "Mail", error: "The mail server refused the sign-in." },
        },
        {
          ...storyRun("run-linked-unfinished", "succeeded", "scheduled", 25),
          linkedFailure: { agentId: "agent-mail", agentName: "Mail", error: null },
        },
        storyRun("run-linked-done", "succeeded", "scheduled", 49),
      ]}
    />
  ),
};

export const LinkedAgentNotStarted: Story = {
  render: () => (
    <RoutinesStory
      localHost
      routines={[morningBrief]}
      runs={[
        {
          ...storyRun("run-skip-one", "succeeded", "scheduled", 1),
          linkedSkip: {
            agentId: "agent-mail",
            agentName: "Mail",
            error: sourceText("error.backend.routineFlowNoReport"),
            more: 0,
          },
        },
        {
          ...storyRun("run-skip-two", "succeeded", "scheduled", 25),
          linkedSkip: {
            agentId: "agent-mail",
            agentName: "Mail",
            error: sourceText("error.backend.routineFlowEarlierAgentEnded"),
            more: 1,
          },
        },
        { ...storyRun("run-skip-quiet", "succeeded", "scheduled", 49), quiet: true },
      ]}
    />
  ),
};

export const MissedRuns: Story = {
  render: () => (
    <RoutinesStory
      localHost
      routines={[
        {
          ...morningBrief,
          missedPolicy: "run-once",
          trigger: { ...morningBrief.trigger, schedule: { kind: "hourly", minute: 0 } },
        },
        weeklyPlanning,
      ]}
      runs={[
        { ...storyRun("run-late", "succeeded", "scheduled", 1), createdAt: hoursAgo(0.5) },
        {
          ...storyRun("run-skipped", "cancelled", "scheduled", 5),
          deliveryId: null,
          missed: { count: 4, until: hoursAgo(2) },
        },
        {
          ...storyRun("run-skipped-yesterday", "cancelled", "scheduled", 30),
          deliveryId: null,
          missed: { count: 1, until: null },
        },
      ]}
    />
  ),
};

const newsChannel: RoutineResultDestination = {
  connectionId: "connection-slack",
  platform: "slack",
  connectionName: "Acme",
  placeId: "C-news",
  placeName: "news",
};

function storyDelivery(
  runId: string,
  status: RoutineResultDelivery["status"],
  reason: RoutineResultDelivery["reason"],
  hours: number,
): RoutineResultDelivery {
  return {
    runId,
    status,
    reason,
    attempts: 1,
    destination: newsChannel,
    updatedAt: hoursAgo(hours),
    sentAt: status === "sent" ? hoursAgo(hours) : null,
  };
}

export const ResultDestination: Story = {
  render: () => (
    <RoutinesStory
      localHost
      runs={[
        storyRun("run-sent", "succeeded", "scheduled", 0),
        storyRun("run-expired", "succeeded", "scheduled", 24),
        storyRun("run-restart", "succeeded", "scheduled", 48),
      ]}
      results={{
        routineResultOptions: [
          {
            connectionId: "connection-slack",
            platform: "slack",
            connectionName: "Acme",
            places: [
              { id: "C-general", name: "general" },
              { id: "C-news", name: "news" },
            ],
            placesFailed: false,
          },
        ],
        routineResultDestinations: { [morningBrief.id]: newsChannel },
        routineResultDeliveries: {
          [morningBrief.id]: [
            storyDelivery("run-sent", "sent", null, 0),
            storyDelivery("run-expired", "failed", "expired", 0),
            storyDelivery("run-restart", "uncertain", "restart", 48),
          ],
        },
      }}
    />
  ),
};

export const CheckScript: Story = {
  render: () => (
    <RoutinesStory
      localHost
      routines={[{ ...morningBrief, checkScript: "check-new-mail.sh" }, weeklyPlanning]}
      runs={[storyRun("run-today", "succeeded", "scheduled", 0)]}
    />
  ),
};

export const ModelOfAgent: Story = {
  render: () => <RoutineModelStory model={null} />,
};

export const OwnModel: Story = {
  render: () => <RoutineModelStory model={{ provider: "claude", model: "claude-opus-5-5", reasoningEffort: "high" }} />,
};

export const EndTimes: Story = {
  render: () => (
    <RoutinesStory
      localHost
      routines={[
        { ...morningBrief, endsAt: "2026-08-29T15:00:00.000Z" },
        { ...weeklyPlanning, ended: { at: "2026-08-27T09:30:00.000Z", reason: "done" } },
        {
          ...weeklyPlanning,
          id: "routine-release-watch",
          name: "Release watch",
          endsAt: "2026-08-26T18:00:00.000Z",
          ended: { at: "2026-08-26T18:00:00.000Z", reason: "cutoff" },
        },
      ]}
    />
  ),
};

export const WebhookRoutine: Story = {
  render: () => <WebhookRoutineStory />,
};

export const FullSidePanel: Story = {
  render: () => <FullSettingsPanelStory />,
  parameters: { layout: "fullscreen" },
};

function hoursAgo(hours: number): string {
  const hour = new Date();
  hour.setMinutes(0, 0, 0);
  return new Date(hour.getTime() - hours * 3_600_000).toISOString();
}

function storyRun(id: string, status: RoutineRun["status"], kind: RoutineRun["kind"], hours: number): RoutineRun {
  const scheduledFor = hoursAgo(hours);
  return {
    id,
    routineId: morningBrief.id,
    agentId: morningBrief.agentId,
    triggerId: kind === "manual" ? null : morningBrief.trigger.id,
    kind,
    scheduledFor,
    routineName: morningBrief.name,
    instruction: morningBrief.instruction,
    deliveryId: `delivery-${id}`,
    status,
    error: status === "failed" ? "The agent could not complete this run." : null,
    createdAt: scheduledFor,
    updatedAt: scheduledFor,
  };
}
