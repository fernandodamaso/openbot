import { type AccountUsageLimit, canAdministerServer, DEFAULT_PROVIDER_ACCOUNT_ID } from "@openbot/contracts/ipc";
import { USAGE_CREDITS_CAPABILITY, USAGE_CREDITS_ROUTES } from "@openbot/contracts/team-protocol/usage-credits-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAgents, TeamApiProviderAccounts } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson } from "./request-helpers";

interface InFlightCreditsRead {
  readonly providerAccounts: Pick<TeamApiProviderAccounts, "usage"> | undefined;
  readonly promise: Promise<ReturnType<typeof creditsOf>>;
}

const inFlightCredits = new WeakMap<Pick<TeamApiAgents, "getUsage">, Map<string, InFlightCreditsRead>>();

function readCreditsCoalesced(
  agents: Pick<TeamApiAgents, "getUsage">,
  providerAccounts: Pick<TeamApiProviderAccounts, "usage"> | undefined,
  includeOthers: boolean,
): Promise<ReturnType<typeof creditsOf>> {
  const key = includeOthers ? "admin" : "member";
  let byScope = inFlightCredits.get(agents);
  const existing = byScope?.get(key);
  if (existing && (!includeOthers || existing.providerAccounts === providerAccounts)) return existing.promise;
  if (!byScope) {
    byScope = new Map();
    inFlightCredits.set(agents, byScope);
  }
  const activeScope = byScope;
  const promise = (async () => {
    const [ownUsage, accountUsage] = await Promise.all([
      runCauseEffect(agents.getUsage()),
      includeOthers && providerAccounts ? runCauseEffect(providerAccounts.usage()) : Promise.resolve(null),
    ]);
    const signIns = ownUsage.limits.filter((limit) => limit.accountId === undefined);
    const others = accountUsage ? accountUsage.limits.filter((limit) => limit.accountId !== undefined) : [];
    return [...signIns, ...others].flatMap(creditsOf);
  })().finally(() => {
    if (activeScope.get(key)?.promise === promise) activeScope.delete(key);
  });
  activeScope.set(key, { providerAccounts, promise });
  return promise;
}

export async function routeUsageCredits(
  context: TeamApiRequestContext,
  agents: Pick<TeamApiAgents, "getUsage">,
  providerAccounts: Pick<TeamApiProviderAccounts, "usage"> | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || url.pathname !== USAGE_CREDITS_ROUTES.list) return "unmatched";
  if (!capabilities.has(USAGE_CREDITS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.providersUnsupported"));
  await readJson(request);
  const includeOthers = Boolean(providerAccounts && canAdministerServer(member.role));
  const accounts = await readCreditsCoalesced(agents, providerAccounts, includeOthers);
  return json(200, { accounts });
}

function creditsOf(limit: AccountUsageLimit) {
  return limit.creditsAvailable === undefined
    ? []
    : [
        {
          provider: limit.id,
          accountId: limit.accountId ?? DEFAULT_PROVIDER_ACCOUNT_ID,
          available: limit.creditsAvailable,
        },
      ];
}
