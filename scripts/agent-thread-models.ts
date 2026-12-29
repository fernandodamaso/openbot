import { DEFAULT_PROVIDER_ACCOUNT_ID } from "@openbot/contracts/ipc";
import { ThreadModels } from "../src/backend/agent/thread-models";
import type { AgentStore } from "../src/backend/agent-store";

export function agentThreadModels(store: AgentStore): ThreadModels {
  return new ThreadModels({
    database: store.database,
    hooks: {
      agent: (agentId) => store.get(agentId),
      allowed: () => true,
      backupOrder: (agent) => agent.backupModels?.order ?? [],
      offeredAccount: (choice) => choice.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID,
      held: () => false,
      mayTryRefused: () => false,
      ready: () => true,
      account: (_agent, choice) => choice,
      effort: (_choice, wanted) => wanted,
      changed: () => undefined,
    },
  });
}
