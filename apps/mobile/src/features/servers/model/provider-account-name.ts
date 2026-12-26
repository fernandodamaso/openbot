import type { ProviderAccountStatus } from "@openbot/contracts/ipc";
import { CLAUDE_API_KEY_ACCOUNT_ID } from "@openbot/contracts/team-protocol/claude-api-key-v1";
import type { MobileText } from "@/shared/lib/text";

export function providerAccountName(
  t: MobileText["t"],
  account: ProviderAccountStatus,
  index: number,
  accounts: readonly ProviderAccountStatus[],
): string {
  return (
    account.label ||
    (accounts.some((other) => other !== account && sameEmail(other, account)) ? null : account.email) ||
    (usesKey(account) ? keyAccountName(t, account, accounts) : null) ||
    t("mobile.agent.runtime.accountNumbered", { number: index + 1 })
  );
}

function keyAccountName(
  t: MobileText["t"],
  account: ProviderAccountStatus,
  accounts: readonly ProviderAccountStatus[],
): string {
  const keyAccounts = accounts.filter(usesKey);
  return keyAccounts.length > 1
    ? t("mobile.agent.runtime.accountApiKeyNumbered", { number: keyAccounts.indexOf(account) + 1 })
    : t("mobile.agent.runtime.accountApiKey");
}

function usesKey(account: ProviderAccountStatus): boolean {
  return Boolean(account.usesApiKey) || account.id === CLAUDE_API_KEY_ACCOUNT_ID;
}

function sameEmail(first: ProviderAccountStatus, second: ProviderAccountStatus): boolean {
  const email = first.email?.trim().toLowerCase();
  return Boolean(email) && email === second.email?.trim().toLowerCase();
}
