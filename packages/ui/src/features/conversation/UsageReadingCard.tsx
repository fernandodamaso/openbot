import { ProviderLogo } from "@openbot/brand";
import type { AgentProviderStatus, UsageReading } from "@openbot/contracts/ipc";
import { ChartArea } from "@openbot/ui";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { useText } from "../../text";
import { AccountUsageWindowList } from "../account/AccountUsageDetails";
import {
  accountUsageProviderRows,
  accountUsageRowKey,
  accountUsageUnreadText,
  joinSharedAccountRows,
} from "../account/account-usage-view";
import { UiBlockCard } from "./ui-blocks/UiBlockCard";

const CLOCK_INTERVAL_MS = 30_000;

export function UsageReadingCard(props: {
  usage: UsageReading;
  providers: readonly AgentProviderStatus[] | undefined;
}) {
  const text = useText();
  const { t } = text;
  const [now, setNow] = createSignal(Date.now());
  onSettled(() => {
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  });
  const rows = createMemo(() => {
    const read = new Set(props.usage.limits.map((limit) => `${limit.id}\n${limit.accountId ?? ""}`));
    return joinSharedAccountRows(
      accountUsageProviderRows(props.usage, props.providers, text).filter((row) =>
        read.has(`${row.provider}\n${row.accountId ?? ""}`),
      ),
      { kind: "saved" },
    );
  });
  return (
    <UiBlockCard
      class="usage-reading-card"
      status="pending"
      report
      icon={<ChartArea aria-hidden="true" />}
      title={t("account.usage.title")}
    >
      <ul class="account-usage-providers">
        <For each={rows()} keyed={accountUsageRowKey}>
          {(row) => (
            <li class="account-usage-provider">
              <ProviderLogo provider={row().provider} class="account-usage-provider-logo" />
              <strong class="account-usage-provider-name" title={row().name}>
                {row().name}
              </strong>
              <Show when={row().sameAccountAs}>
                {(other) => (
                  <span class="account-usage-provider-meta usage-reading-same-account">
                    {t("account.usage.sameAccount", { name: other() })}
                  </span>
                )}
              </Show>
              <Show
                when={row().windows.length > 0}
                fallback={
                  <span class="account-usage-provider-meta usage-reading-unread">
                    {accountUsageUnreadText(row(), t)}
                  </span>
                }
              >
                <AccountUsageWindowList windows={row().windows} now={now()} />
              </Show>
            </li>
          )}
        </For>
      </ul>
      <Show when={props.usage.accountsLeftOut}>
        <p class="usage-reading-left-out">{t("account.usage.accountsLeftOut")}</p>
      </Show>
    </UiBlockCard>
  );
}
