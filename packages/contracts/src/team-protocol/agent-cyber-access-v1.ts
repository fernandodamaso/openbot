import { isAgentProvider } from "../agent-providers";
import {
  type HostProviderAccountCyberAccess,
  type HostProviderAccounts,
  isAccountModelAccessPrograms,
  isProviderAccountId,
  MAX_PROVIDER_ACCOUNTS,
} from "../ipc-agent-status";
import { isDynamicRecord } from "../runtime-values";
import {
  adminRoute,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";
import { PROVIDER_ACCOUNT_MODELS_LIMIT } from "./provider-account-models-v1";
import { providerAccountId } from "./provider-accounts-v1";

export const AGENT_CYBER_ACCESS_CAPABILITY = "agent-cyber-access-v1";

export const AGENT_CYBER_ACCESS_ROUTES = {
  models: "/v1/agent-cyber-access/models",
  accountModels: "/v1/agent-cyber-access/account-models",
  settings: "/v1/agent-cyber-access",
  update: "/v1/agent-cyber-access/update",
} as const;

const PROVIDER_LIMIT = 64;
const program = oneOf("standard", "daybreakBlue", "daybreakRed");
const cyberModel = fields({
  provider: identifier,
  id: string(160),
  cyberAccessPrograms: list(program, 3),
});
const accountModel = fields({ id: string(160) }, { cyberAccessPrograms: list(program, 3) });
const account = fields({ accountId: providerAccountId, models: list(accountModel, PROVIDER_ACCOUNT_MODELS_LIMIT) });
const provider = fields({ provider: string(PROVIDER_LIMIT), accounts: list(account, MAX_PROVIDER_ACCOUNTS) });
const settings = fields({ cyberAccessProgram: nullable(program) });

export const AGENT_CYBER_ACCESS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [AGENT_CYBER_ACCESS_ROUTES.models, adminRoute(empty, fields({ models: list(cyberModel, 1_000) }))],
  [AGENT_CYBER_ACCESS_ROUTES.accountModels, adminRoute(empty, fields({ providers: list(provider, PROVIDER_LIMIT) }))],
  [AGENT_CYBER_ACCESS_ROUTES.settings, adminRoute(fields({ agentId: identifier }), settings)],
  [
    AGENT_CYBER_ACCESS_ROUTES.update,
    adminRoute(fields({ agentId: identifier, cyberAccessProgram: program }), settings),
  ],
]);

export function withHostProviderAccountCyberAccess(
  accounts: HostProviderAccounts,
  cyberAccess: HostProviderAccountCyberAccess,
): HostProviderAccounts {
  const byAccount = new Map(
    cyberAccess.flatMap((row) =>
      row.accounts.map((entry) => [`${row.provider}\n${entry.accountId}`, entry.models] as const),
    ),
  );
  return {
    ...accounts,
    providers: accounts.providers.map((row) => ({
      ...row,
      accounts: row.accounts.map((entry) => {
        const modelAccessPrograms = byAccount.get(`${row.provider}\n${entry.id}`);
        if (!modelAccessPrograms?.length) return entry;
        const byModel = new Map(
          modelAccessPrograms.flatMap((model) =>
            model.cyberAccessPrograms?.length ? [[model.id, model.cyberAccessPrograms] as const] : [],
          ),
        );
        const models = entry.models?.map((model) => {
          const cyberAccessPrograms = byModel.get(model.id);
          return cyberAccessPrograms ? { ...model, cyberAccessPrograms } : model;
        });
        return {
          ...entry,
          modelAccessPrograms,
          ...(models ? { models } : {}),
        };
      }),
    })),
  };
}

export function decodeHostProviderAccountCyberAccess(value: unknown): HostProviderAccountCyberAccess {
  const invalid = () => new Error("Invalid provider account Daybreak programs.");
  if (!isDynamicRecord(value) || !Array.isArray(value.providers)) throw invalid();
  return value.providers.flatMap((row: unknown) => {
    if (!isDynamicRecord(row) || !Array.isArray(row.accounts) || row.accounts.length > MAX_PROVIDER_ACCOUNTS)
      throw invalid();
    const accounts = row.accounts.map((entry: unknown) => {
      if (!isDynamicRecord(entry) || !isProviderAccountId(entry.accountId) || !Array.isArray(entry.models))
        throw invalid();
      return { accountId: entry.accountId, models: entry.models.filter(isAccountModelAccessPrograms) };
    });
    return isAgentProvider(row.provider) ? [{ provider: row.provider, accounts }] : [];
  });
}
