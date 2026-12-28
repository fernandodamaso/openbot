import {
  HOST_AGENT_LIMIT_MAX,
  HOST_AGENT_TASK_LIMIT_MAX,
  HOST_TURN_LIMIT_MAX,
  type HostTurnLimit,
  type HostTurnLimits,
  type HostTurnLimitsInput,
} from "@openbot/contracts/ipc";
import { AGENT_LIST_LIMIT_WITHOUT_LARGE_LISTS } from "@openbot/contracts/team-protocol/large-agent-lists-v1";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { choicesWithSaved, HostChoicePage, HostSettingLinkRow } from "@/features/servers/components/host-setting-pages";
import { useHostSetting } from "@/features/servers/model/use-host-setting";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { useText } from "@/shared/lib/text";
import { Gauge, Layers, UsersRound } from "@/shared/ui/icons";

type TurnLimitChoice = "default" | HostTurnLimit;
type AgentTaskLimitChoice = "default" | number;
type AgentLimitChoice = "default" | number;

const TURN_LIMIT_CHOICES: readonly TurnLimitChoice[] = [
  "default",
  "unlimited",
  1,
  2,
  4,
  8,
  16,
  32,
  64,
  HOST_TURN_LIMIT_MAX,
];

const AGENT_TASK_LIMIT_CHOICES: readonly AgentTaskLimitChoice[] = [
  "default",
  1,
  2,
  4,
  8,
  16,
  32,
  HOST_AGENT_TASK_LIMIT_MAX,
];

const AGENT_LIMIT_CHOICES: readonly AgentLimitChoice[] = [
  "default",
  1,
  2,
  3,
  5,
  10,
  15,
  25,
  50,
  150,
  200,
  300,
  400,
  HOST_AGENT_LIMIT_MAX,
];

function useServerTurnLimits(serverId: string) {
  const { t, format } = useText();
  const { loadServerTurnLimits, setServerTurnLimits } = useMobileWorkspaceActions();
  const setting = useHostSetting(
    queryKeys.serverTurnLimits(useQueryScope(), serverId),
    () => loadServerTurnLimits(serverId),
    t("mobile.server.settings.turnLimitsLoadFailed"),
    t("mobile.server.settings.turnLimitsSaveFailed"),
  );
  const current = setting.value;

  function save(limits: HostTurnLimits, change: Partial<HostTurnLimitsInput>) {
    const input: HostTurnLimitsInput = {
      turnLimit: limits.turnLimit,
      agentTaskLimit: limits.agentTaskLimit,
      ...change,
    };
    if (input.turnLimit === limits.turnLimit && input.agentTaskLimit === limits.agentTaskLimit) return;
    setting.save(() => setServerTurnLimits(input, serverId));
  }

  const turnLimitLabel = (choice: TurnLimitChoice) => {
    if (choice === "unlimited") return t("mobile.server.settings.turnLimitUnlimited");
    if (choice !== "default") return format.number(choice);
    const automatic = current?.automaticTurnLimit ?? null;
    return automatic === null
      ? t("mobile.server.settings.turnLimitAutomaticUnlimited")
      : t("mobile.server.settings.turnLimitAutomatic", { count: automatic });
  };
  const turnLimit: TurnLimitChoice | undefined = current ? (current.turnLimit ?? "default") : undefined;
  const agentTaskLimit: AgentTaskLimitChoice | undefined = current ? (current.agentTaskLimit ?? "default") : undefined;
  const turnLimitShortLabel = (choice: TurnLimitChoice) =>
    choice === "default" && (current?.automaticTurnLimit ?? null) === null
      ? t("mobile.server.settings.turnLimitAutomaticShort")
      : turnLimitLabel(choice);
  const agentTaskLimitLabel = (choice: AgentTaskLimitChoice) =>
    choice === "default"
      ? t("mobile.server.settings.agentTaskLimitDefault", { count: current?.defaultAgentTaskLimit ?? 0 })
      : format.number(choice);
  return {
    ...setting,
    turnLimit,
    agentTaskLimit,
    turnLimitLabel,
    turnLimitShortLabel,
    agentTaskLimitLabel,
    setTurnLimit: (choice: TurnLimitChoice) => {
      if (current) save(current, { turnLimit: choice === "default" ? null : choice });
    },
    setAgentTaskLimit: (choice: AgentTaskLimitChoice) => {
      if (current) save(current, { agentTaskLimit: choice === "default" ? null : choice });
    },
  };
}

export function ServerTurnLimitRow({ serverId }: { serverId: string }) {
  const { t } = useText();
  const limits = useServerTurnLimits(serverId);
  return (
    <HostSettingLinkRow
      icon={Gauge}
      title={t("mobile.server.settings.turnLimit")}
      value={limits.turnLimit === undefined ? undefined : limits.turnLimitShortLabel(limits.turnLimit)}
      serverId={serverId}
      setting="turnLimit"
    />
  );
}

export function ServerTurnLimitPage({ serverId }: { serverId: string }) {
  const { t } = useText();
  const limits = useServerTurnLimits(serverId);
  return (
    <HostChoicePage<TurnLimitChoice>
      choices={choicesWithSaved(TURN_LIMIT_CHOICES, limits.turnLimit)}
      selected={limits.turnLimit}
      label={limits.turnLimitLabel}
      enabled={!limits.saving}
      footer={t("mobile.server.settings.turnLimitDescription")}
      failure={limits.failure}
      query={limits.query}
      loadFailed={limits.loadFailed}
      onChoose={limits.setTurnLimit}
    />
  );
}

export function ServerAgentTaskLimitRow({ serverId }: { serverId: string }) {
  const { t } = useText();
  const limits = useServerTurnLimits(serverId);
  return (
    <HostSettingLinkRow
      icon={Layers}
      title={t("mobile.server.settings.agentTaskLimit")}
      value={limits.agentTaskLimit === undefined ? undefined : limits.agentTaskLimitLabel(limits.agentTaskLimit)}
      serverId={serverId}
      setting="agentTaskLimit"
    />
  );
}

export function ServerAgentTaskLimitPage({ serverId }: { serverId: string }) {
  const { t } = useText();
  const limits = useServerTurnLimits(serverId);
  return (
    <HostChoicePage<AgentTaskLimitChoice>
      choices={choicesWithSaved(AGENT_TASK_LIMIT_CHOICES, limits.agentTaskLimit)}
      selected={limits.agentTaskLimit}
      label={limits.agentTaskLimitLabel}
      enabled={!limits.saving}
      footer={t("mobile.server.settings.agentTaskLimitDescription")}
      failure={limits.failure}
      query={limits.query}
      loadFailed={limits.loadFailed}
      onChoose={limits.setAgentTaskLimit}
    />
  );
}

function useServerAgentLimit(serverId: string) {
  const { t, format } = useText();
  const { loadServerAgentLimit, setServerAgentLimit } = useMobileWorkspaceActions();
  const setting = useHostSetting(
    queryKeys.serverAgentLimit(useQueryScope(), serverId),
    () => loadServerAgentLimit(serverId),
    t("mobile.server.settings.agentLimitLoadFailed"),
    t("mobile.server.settings.agentLimitSaveFailed"),
  );
  const current = setting.value;

  const selected: AgentLimitChoice | undefined = current ? (current.limit ?? "default") : undefined;
  const label = (choice: AgentLimitChoice) =>
    choice === "default"
      ? t("mobile.server.settings.agentLimitDefault", { count: current?.defaultLimit ?? 0 })
      : format.number(choice);
  const description = () => {
    const count = t("mobile.server.settings.agentLimitDescription", { count: current?.agentCount ?? 0 });
    if (!current || (current.limit ?? current.defaultLimit) <= AGENT_LIST_LIMIT_WITHOUT_LARGE_LISTS) return count;
    return `${count}\n${t("mobile.server.settings.agentLimitOldApps", { count: AGENT_LIST_LIMIT_WITHOUT_LARGE_LISTS })}`;
  };
  return {
    ...setting,
    selected,
    label,
    description,
    choose: (choice: AgentLimitChoice) => {
      const limit = choice === "default" ? null : choice;
      if (current && current.limit !== limit) setting.save(() => setServerAgentLimit({ limit }, serverId));
    },
  };
}

export function ServerAgentLimitRow({ serverId }: { serverId: string }) {
  const { t } = useText();
  const limit = useServerAgentLimit(serverId);
  return (
    <HostSettingLinkRow
      icon={UsersRound}
      title={t("mobile.server.settings.agentLimit")}
      value={limit.selected === undefined ? undefined : limit.label(limit.selected)}
      serverId={serverId}
      setting="agentLimit"
    />
  );
}

export function ServerAgentLimitPage({ serverId }: { serverId: string }) {
  const limit = useServerAgentLimit(serverId);
  return (
    <HostChoicePage<AgentLimitChoice>
      choices={choicesWithSaved(AGENT_LIMIT_CHOICES, limit.selected)}
      selected={limit.selected}
      label={limit.label}
      enabled={!limit.saving}
      footer={limit.description()}
      failure={limit.failure}
      query={limit.query}
      loadFailed={limit.loadFailed}
      onChoose={limit.choose}
    />
  );
}
