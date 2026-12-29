import { isKnownAgentProvider } from "@openbot/contracts/agent-providers";
import {
  type AgentModelChoice,
  type AgentStatus,
  type ClientAgentModelOption,
  defaultProviderModel,
  sameAgentModelChoice,
  type UpdateAgentInput,
  workspaceAccessEnforced,
} from "@openbot/contracts/ipc";
import { type HeldModels, modelAfterOtherWork } from "@openbot/team-client/model-after-other-work";
import { toast } from "@openbot/ui";
import { findModelOption } from "@openbot/ui/components/provider-accounts";
import type { AgentProfile } from "@openbot/ui/data";
import {
  type BackupModelOption,
  type BackupModelSource,
  backupModelOptions,
  backupsSkippedForWorkspaceOnly,
  rememberedBackupModels,
  type UsageLimitAskCardProps,
  usageLimitAskOptions,
} from "@openbot/ui/features/conversation/BackupModels";
import type { QueueUsageLimitWait } from "@openbot/ui/features/conversation/QueuePanel";
import { currentText } from "@openbot/ui/text";
import { type Accessor, createEffect, createSignal, untrack } from "solid-js";
import { desktopAnalytics } from "../../analytics";
import { useTurns } from "../../turns";
import { useAgents } from "../agents/agents-context";
import { useServers } from "../servers/servers-context";

type UsageLimitAgent = Pick<
  AgentProfile,
  | "id"
  | "name"
  | "provider"
  | "model"
  | "providerAccountId"
  | "reasoningEffort"
  | "backupModels"
  | "usageLimitReturn"
  | "access"
  | "pendingRuntime"
>;

const CONTINUE_AFTER_SIGN_IN_MS = 30 * 60_000;

interface UsageLimitConnect {
  open: (trigger: HTMLElement) => void;
  heldAgent: Accessor<UsageLimitAgent | undefined>;
}

interface AwaitedSignIn {
  agentId: string;
  resetsAt: number | null;
  known: ReadonlySet<string>;
  since: number;
}

export interface UsageLimitAskSource {
  available: (agentId: string) => boolean;
  rememberable: Accessor<boolean>;
  usageLimits: Accessor<Record<string, number | null>>;
  waited: Accessor<Record<string, number | null>>;
  wait: (agentId: string, resetsAt: number | null) => void;
  connect?: Accessor<UsageLimitConnect | undefined> | undefined;
  modelOptions: Accessor<readonly ClientAgentModelOption[]>;
  providers: Accessor<AgentStatus["providers"]>;
  limited: (choice: AgentModelChoice) => boolean;
  heldModels: Accessor<HeldModels>;
  startsOnBackup: (agentId: string) => boolean;
  update: (agentId: string, updates: Omit<UpdateAgentInput, "agentId">) => Promise<void>;
}

function signInKey(option: BackupModelOption): string {
  return `${option.choice.provider}\u0000${option.choice.providerAccountId ?? ""}`;
}

function modelSource(
  source: Pick<UsageLimitAskSource, "modelOptions" | "providers" | "limited">,
  agent: UsageLimitAgent,
): BackupModelSource {
  return {
    modelOptions: source.modelOptions(),
    providers: source.providers(),
    limited: source.limited,
    workspaceOnly: workspaceAccessEnforced(agent),
  };
}

function movesToBackup(agent: UsageLimitAgent, options: readonly BackupModelOption[]): boolean {
  const backupModels = agent.backupModels;
  return (
    backupModels?.automatic === true &&
    backupModels.order.some((choice) => options.some((option) => sameAgentModelChoice(option.choice, choice)))
  );
}

export function usageLimitWaitFrom(
  source: Pick<
    UsageLimitAskSource,
    "usageLimits" | "waited" | "modelOptions" | "providers" | "limited" | "heldModels"
  > & {
    askAgain: (agentId: string) => void;
  },
) {
  return (agent: UsageLimitAgent | undefined, asked: boolean): QueueUsageLimitWait | undefined => {
    if (!agent || asked || !isKnownAgentProvider(agent.provider)) return undefined;
    const limits = source.usageLimits();
    if (!(agent.id in limits)) return undefined;
    const next = modelAfterOtherWork(agent, source.heldModels());
    if (next)
      return {
        resetsAt: limits[agent.id] ?? null,
        nextModel:
          findModelOption(source.modelOptions(), source.providers(), next.provider, next.model)?.name ?? next.model,
      };
    const own = { ...agent, provider: agent.provider };
    if (movesToBackup(agent, usageLimitAskOptions(own, agent.backupModels, modelSource(source, agent))))
      return undefined;
    const agentId = agent.id;
    return {
      resetsAt: limits[agentId] ?? null,
      ...(agentId in source.waited() ? { onChange: () => source.askAgain(agentId) } : {}),
    };
  };
}

export function usageLimitAskFrom(source: UsageLimitAskSource) {
  const [awaitedSignIn, setAwaitedSignIn] = createSignal<AwaitedSignIn | null>(null);
  const askFor = (agent: UsageLimitAgent | undefined, inChannel = false): UsageLimitAskCardProps | undefined => {
    if (!agent || !source.available(agent.id) || !isKnownAgentProvider(agent.provider)) return undefined;
    const provider = agent.provider;
    const limits = source.usageLimits();
    if (!(agent.id in limits) || source.startsOnBackup(agent.id)) return undefined;
    if (modelAfterOtherWork(agent, source.heldModels())) return undefined;
    const resetsAt = limits[agent.id] ?? null;
    const waited = source.waited();
    if (waited[agent.id] === resetsAt && agent.id in waited) return undefined;
    const choices = modelSource(source, agent);
    const options = usageLimitAskOptions({ ...agent, provider }, agent.backupModels, choices);
    const workspaceOnlyNote = backupsSkippedForWorkspaceOnly({ ...agent, provider }, agent.backupModels, choices);
    const connect = options.length === 0 && !workspaceOnlyNote && !inChannel ? source.connect?.() : undefined;
    if (options.length === 0 && !workspaceOnlyNote && !connect) return undefined;
    const backupModels = agent.backupModels;
    if (movesToBackup(agent, options)) return undefined;
    const agentId = agent.id;
    const agentEffort = agent.usageLimitReturn?.reasoningEffort ?? agent.reasoningEffort;
    const modelOf = (choiceProvider: string, model: string, accountId: string | null | undefined) =>
      source.modelOptions().find((option) => option.provider === choiceProvider && option.id === model) ??
      source
        .providers()
        ?.find((row) => row.id === choiceProvider)
        ?.accounts?.find((account) => account.id === accountId)
        ?.models?.find((option) => option.id === model);
    return {
      provider,
      model: modelOf(provider, agent.model, agent.providerAccountId)?.name,
      agentName: inChannel ? agent.name : undefined,
      resetsAt,
      options,
      rememberable: source.rememberable(),
      ...(workspaceOnlyNote ? { workspaceOnlyNote } : {}),
      onSend: async (option, remember) => {
        const model = modelOf(option.choice.provider, option.choice.model, option.choice.providerAccountId);
        const reasoningEffort = option.choice.reasoningEffort ?? agentEffort;
        await source.update(agentId, {
          provider: option.choice.provider,
          model: option.choice.model,
          providerAccountId: option.choice.providerAccountId ?? null,
          reasoningEffort:
            model && !model.supportedReasoningEfforts.includes(reasoningEffort)
              ? model.defaultReasoningEffort
              : reasoningEffort,
          leaveUsageLimit: true,
          ...(remember ? { backupModels: rememberedBackupModels(option.choice, backupModels) } : {}),
        });
        desktopAnalytics.track("usage_limit_action", {
          action: "model_switched",
          from_provider: provider,
          to_provider: option.choice.provider,
          to_model: option.choice.model,
        });
      },
      ...(connect
        ? {
            onConnect: (trigger: HTMLElement) => {
              const known = backupModelOptions(choices, []).filter((option) => option.state !== "unavailable");
              setAwaitedSignIn({ agentId, resetsAt, known: new Set(known.map(signInKey)), since: Date.now() });
              connect.open(trigger);
            },
          }
        : {}),
      onWait: () => {
        setAwaitedSignIn(null);
        desktopAnalytics.track("usage_limit_action", { action: "waited", from_provider: provider });
        source.wait(agentId, resetsAt);
      },
    };
  };
  if (source.connect)
    createEffect(
      () => {
        const awaited = awaitedSignIn();
        const agent = source.connect?.()?.heldAgent();
        if (!awaited || agent?.id !== awaited.agentId) return null;
        const ask = askFor(agent);
        if (!ask || ask.resetsAt !== awaited.resetsAt) return null;
        const added = ask.options.filter((option) => !awaited.known.has(signInKey(option)));
        const provider = added[0]?.choice.provider;
        const option =
          added.find((candidate) => provider && candidate.choice.model === defaultProviderModel(provider)) ?? added[0];
        return option ? { awaited, ask, option } : null;
      },
      (ready) => {
        if (!ready || untrack(awaitedSignIn) !== ready.awaited) return;
        setAwaitedSignIn(null);
        if (Date.now() - ready.awaited.since > CONTINUE_AFTER_SIGN_IN_MS) return;
        const { t, errorMessage } = currentText();
        void ready.ask.onSend(ready.option, false).then(
          () => {
            const waits = modelAfterOtherWork(source.connect?.()?.heldAgent(), source.heldModels());
            const { model } = ready.option;
            toast.success(
              waits
                ? t("conversation.header.modelAfterWorkDetail", { next: model })
                : t("chat.usageLimit.continued", { model }),
            );
          },
          (error) => toast.error(errorMessage(error, t("chat.usageLimit.failed"))),
        );
      },
    );
  return askFor;
}

export function useUsageLimitAsk() {
  const { agentStatus, modelOptions, updateAgent } = useAgents();
  const {
    usageLimits,
    usageLimitedModels,
    heldModels,
    agentsWaitingForBackup,
    waitedUsageLimits,
    setWaitedUsageLimits,
  } = useTurns();
  const { activeServer } = useServers();
  return usageLimitAskFrom({
    available: () => activeServer()?.kind === "local",
    rememberable: () => true,
    usageLimits,
    waited: waitedUsageLimits,
    wait: (agentId, resetsAt) => setWaitedUsageLimits((current) => ({ ...current, [agentId]: resetsAt })),
    modelOptions,
    providers: () => agentStatus().providers,
    limited: (choice) => usageLimitedModels().some((held) => sameAgentModelChoice(held, choice)),
    heldModels,
    startsOnBackup: (agentId) => agentsWaitingForBackup().includes(agentId),
    update: async (agentId, updates) => {
      await updateAgent(agentId, updates);
    },
  });
}

export function trackUsageLimitShown(shown: () => { agentId: string; ask: UsageLimitAskCardProps } | undefined) {
  const tracked = new Set<string>();
  createEffect(
    () => {
      const value = shown();
      return value ? { key: `${value.agentId}:${value.ask.resetsAt ?? ""}`, provider: value.ask.provider } : null;
    },
    (value) => {
      if (!value || tracked.has(value.key)) return;
      tracked.add(value.key);
      desktopAnalytics.track("usage_limit_action", { action: "shown", from_provider: value.provider });
    },
  );
}
