import {
  type AgentBackupModelSettings,
  type AgentBackupModels,
  type AgentModelChoice,
  type AgentPendingRuntime,
  type AgentUsageLimitReturn,
  agentBackupModelFields,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  type HostProviderAccounts,
} from "@openbot/contracts/ipc";

const REQUESTS_AT_ONCE = 4;

interface OwnModel {
  provider?: string | undefined;
  model?: string | undefined;
  providerAccountId?: string | undefined;
}

export interface BackupModelCopyAgent extends OwnModel {
  id: string;
  name: string;
  pendingRuntime?: AgentPendingRuntime | undefined;
}

export interface BackupModelCopySource {
  agentId: string;
  own: AgentModelChoice;
  backupModels: AgentBackupModels;
}

export interface BackupModelCalls {
  accounts?: (() => Promise<Pick<HostProviderAccounts, "agents"> | null>) | undefined;
  read: (agentId: string) => Promise<AgentBackupModelSettings | null>;
  write: (agentId: string, backupModels: AgentBackupModels | null) => Promise<unknown>;
}

export interface BackupModelCopy<Agent> {
  agent: Agent;
  backupModels: AgentBackupModels | null;
}

export interface BackupModelCopyFailure<Agent> {
  copy: BackupModelCopy<Agent>;
  error: unknown;
}

function sameModel(left: OwnModel, right: OwnModel): boolean {
  return left.provider === right.provider && left.model === right.model;
}

function sameChoice(left: OwnModel, right: OwnModel): boolean {
  return (
    sameModel(left, right) &&
    (left.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID) === (right.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID)
  );
}

export function agentOwnModel<Model extends OwnModel>(
  agent: Model & { pendingRuntime?: AgentPendingRuntime | undefined },
  returnTo: AgentUsageLimitReturn | null | undefined,
): Model | AgentPendingRuntime | AgentUsageLimitReturn {
  const next = agent.pendingRuntime ?? agent;
  return returnTo && sameChoice(next, agent) ? returnTo : next;
}

async function withAccounts<Agent extends BackupModelCopyAgent>(
  agents: readonly Agent[],
  accounts: BackupModelCalls["accounts"],
): Promise<readonly Agent[]> {
  const host = await accounts?.();
  if (!host) return agents;
  const accountIds = new Map(host.agents.map(({ agentId, accountId }) => [agentId, accountId]));
  return agents.map((agent) => ({ ...agent, providerAccountId: accountIds.get(agent.id) }));
}

function withoutOwnModel(models: AgentBackupModels, own: OwnModel): AgentBackupModels | null {
  const order = models.order.filter((choice) => !sameChoice(choice, own));
  return models.automatic || order.length > 0 ? agentBackupModelFields({ ...models, order }) : null;
}

function sameBackupModels(left: AgentBackupModels | null, right: AgentBackupModels | null): boolean {
  const saved = (models: AgentBackupModels | null) => JSON.stringify(models && agentBackupModelFields(models));
  return saved(left) === saved(right);
}

async function forEachAtOnce<Item>(items: readonly Item[], run: (item: Item) => Promise<void>): Promise<void> {
  const waiting = [...items];
  const runWaiting = async () => {
    for (let item = waiting.shift(); item !== undefined; item = waiting.shift()) await run(item);
  };
  await Promise.all(Array.from({ length: REQUESTS_AT_ONCE }, runWaiting));
}

export async function readBackupModelCopies<Agent extends BackupModelCopyAgent>(
  source: BackupModelCopySource,
  agents: readonly Agent[],
  { read, accounts }: Pick<BackupModelCalls, "read" | "accounts">,
): Promise<{ copies: BackupModelCopy<Agent>[]; unread: Agent[] }> {
  const others = await withAccounts(
    agents.filter((agent) => agent.id !== source.agentId),
    accounts,
  );
  const settings = new Map<string, AgentBackupModelSettings | null>();
  await forEachAtOnce(others, async (agent) => {
    settings.set(agent.id, await read(agent.id).catch(() => null));
  });
  const copies: BackupModelCopy<Agent>[] = [];
  const unread: Agent[] = [];
  for (const agent of others) {
    const saved = settings.get(agent.id);
    if (!saved) {
      unread.push(agent);
      continue;
    }
    const own = agentOwnModel(agent, saved.usageLimitReturn);
    if (!sameModel(own, source.own)) continue;
    const backupModels = withoutOwnModel(source.backupModels, own);
    if (!sameBackupModels(saved.backupModels, backupModels)) copies.push({ agent, backupModels });
  }
  return { copies, unread };
}

export async function writeBackupModelCopies<Agent extends BackupModelCopyAgent>(
  copies: readonly BackupModelCopy<Agent>[],
  write: BackupModelCalls["write"],
): Promise<BackupModelCopyFailure<Agent>[]> {
  const errors = new Map<string, unknown>();
  await forEachAtOnce(copies, async ({ agent, backupModels }) => {
    try {
      await write(agent.id, backupModels && agentBackupModelFields(backupModels));
    } catch (error) {
      errors.set(agent.id, error);
    }
  });
  return copies.flatMap((copy) => (errors.has(copy.agent.id) ? [{ copy, error: errors.get(copy.agent.id) }] : []));
}
