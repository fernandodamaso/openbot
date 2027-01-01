import { type BillingPortalRequest, type BillingServerPlan, serverStorageGb } from "@openbot/contracts/billing";
import {
  Alert,
  AlertActions,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Badge,
  Button,
  buttonVariants,
  CreditCard,
  DropdownMenu,
  Ellipsis,
  HardDrive,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  OctagonX,
  PlushLoader,
  RotateCcw,
  ServerPlushLogo,
  Spinner,
  Text,
  TriangleAlert,
} from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { createSignal, For, Match, Show, Switch } from "solid-js";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { useText } from "../../text";
import { SettingsHostedServersTab } from "../settings/SettingsHostedServersTab";
import type { SettingsHostedServersStore } from "../settings/stores/hosted-servers-store";
import { BillingManagedServer } from "./BillingManagedServer";
import { BillingStorageDialog } from "./BillingStorageDialog";
import { PLAN_NAMES, paymentFailed, STATUS_BADGE } from "./billing-labels";
import { type BillingStore, billingActionKey } from "./billing-store";
import { formatPlanPrice } from "./money";

export interface BillingPanelProps {
  store: BillingStore;
  hostedServers?: SettingsHostedServersStore | undefined;
  onAddServer?: (() => void) | undefined;
  available: boolean;
  license?: JSX.Element;
  credits?: JSX.Element;
}

export function BillingPanel(props: BillingPanelProps): JSX.Element {
  const { t } = useText();
  const billing = () => props.store.state.billing;
  const unavailable = () => !props.available || billing()?.available === false;
  const managing = () => props.store.state.pending === "manage";
  const managedServers = () =>
    props.hostedServers?.state.lifecycleAvailable
      ? props.hostedServers.state.servers.filter((server) =>
          billing()?.servers.some(
            (plan) =>
              plan.serverId === server.serverId &&
              plan.currentPeriodEnd !== null &&
              (plan.status === "active" || plan.status === "trialing"),
          ),
        )
      : [];
  const managedIds = () => managedServers().map((server) => server.serverId);

  return (
    <div class="billing-panel" aria-busy={props.store.state.loading ? "true" : undefined}>
      {props.license}
      {props.credits}
      <Show when={!unavailable() && billing()}>
        <Show when={props.store.state.error}>
          {(message) => (
            <LoadErrorAlert
              message={message()}
              loading={props.store.state.loading}
              onRetry={() => void props.store.load()}
            />
          )}
        </Show>
        <Show when={props.store.state.actionError}>
          {(message) => (
            <Alert tone="danger" role="alert">
              <AlertIcon>
                <TriangleAlert aria-hidden="true" />
              </AlertIcon>
              <AlertContent>
                <AlertDescription>{message()}</AlertDescription>
              </AlertContent>
            </Alert>
          )}
        </Show>
      </Show>
      <Switch>
        <Match when={unavailable()}>
          <Text tone="muted">{t("billing.unavailable")}</Text>
        </Match>
        <Match when={!billing() && props.store.state.error}>
          {(message) => (
            <LoadErrorAlert
              message={message()}
              loading={props.store.state.loading}
              onRetry={() => void props.store.load()}
            />
          )}
        </Match>
        <Match when={billing()}>
          {(state) => (
            <>
              <Show when={state().servers.some(paymentFailed)}>
                <Alert tone="warning">
                  <AlertIcon>
                    <TriangleAlert aria-hidden="true" />
                  </AlertIcon>
                  <AlertContent>
                    <AlertDescription>{t("billing.paymentFailed")}</AlertDescription>
                  </AlertContent>
                  <AlertActions>
                    <Button
                      type="button"
                      size="sm"
                      disabled={props.store.state.pending !== null}
                      onClick={() => void props.store.openPortal({ flow: "manage" })}
                    >
                      {t("billing.action.updatePayment")}
                    </Button>
                  </AlertActions>
                </Alert>
              </Show>
              <div class="billing-plans" data-settings-row="billing.servers.title">
                <div class="billing-toolbar">
                  <Text variant="caption" tone="muted">
                    {t("billing.servers.title")}
                  </Text>
                  <Show when={state().hasCustomer}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={props.store.state.pending !== null}
                      aria-busy={managing() ? "true" : undefined}
                      onClick={() => void props.store.openPortal({ flow: "manage" })}
                    >
                      <CreditCard aria-hidden="true" />
                      {managing() ? t("billing.opening") : t("billing.manage")}
                    </Button>
                  </Show>
                </div>
                <Show when={props.onAddServer}>
                  {(add) => (
                    <Button variant="outline" onClick={() => add()()}>
                      {t("settings.hostedServers.add")}
                    </Button>
                  )}
                </Show>
                <For each={managedServers()} keyed={(server) => server.serverId}>
                  {(server) => {
                    const plan = () => state().servers.find((entry) => entry.serverId === server().serverId);
                    return (
                      <Show when={plan()}>
                        {(current) => (
                          <Show when={props.hostedServers}>
                            {(hosting) => (
                              <BillingManagedServer
                                server={server()}
                                plan={current()}
                                paidThrough={current().currentPeriodEnd ?? 0}
                                billing={props.store}
                                hosting={hosting()}
                              />
                            )}
                          </Show>
                        )}
                      </Show>
                    );
                  }}
                </For>
                <Show
                  when={state().servers.some((server) => !server.serverId || !managedIds().includes(server.serverId))}
                  fallback={
                    <Show when={state().servers.length === 0}>
                      <div class="billing-empty">
                        <Text tone="muted">{t("billing.empty")}</Text>
                      </div>
                    </Show>
                  }
                >
                  <ItemGroup class="billing-servers" role="list">
                    <For
                      each={state().servers.filter(
                        (server) => !server.serverId || !managedIds().includes(server.serverId),
                      )}
                    >
                      {(server) => <BillingServerRow server={server} store={props.store} />}
                    </For>
                  </ItemGroup>
                </Show>
              </div>
            </>
          )}
        </Match>
        <Match when>
          <div class="billing-loading">
            <PlushLoader size={48} label={t("billing.loading")} />
          </div>
        </Match>
      </Switch>
      <Show when={props.hostedServers}>
        {(hosting) => (
          <Show
            when={
              !hosting().state.loaded ||
              hosting().state.error ||
              (hosting().state.available && hosting().state.servers.length === 0) ||
              hosting().state.servers.some((server) => !managedIds().includes(server.serverId))
            }
          >
            <SettingsHostedServersTab store={hosting()} excludedServerIds={managedIds()} />
          </Show>
        )}
      </Show>
    </div>
  );
}

function BillingServerRow(props: { server: BillingServerPlan; store: BillingStore }): JSX.Element {
  const text = useText();
  const { t, format } = text;
  const name = () => props.server.serverName ?? t("billing.server.unnamed");
  const storageGb = () => serverStorageGb(props.server);
  const badge = () => STATUS_BADGE[props.server.status];
  const price = () => formatPlanPrice(text, props.server);
  const periodEnd = () => {
    const end = props.server.currentPeriodEnd;
    if (end === null) return null;
    const date = format.date(end, { dateStyle: "long" });
    return props.server.cancelAtPeriodEnd ? t("billing.server.ends", { date }) : t("billing.server.renews", { date });
  };
  const opening = () =>
    props.store.state.pending === billingActionKey({ flow: "cancel", subscriptionId: props.server.subscriptionId });
  const open = (request: BillingPortalRequest) => void props.store.openPortal(request);
  const [addingStorage, setAddingStorage] = createSignal(false);

  return (
    <Item class="billing-server" role="listitem">
      <ItemMedia>
        <ServerPlushLogo class="billing-server-logo" seed={props.server.serverId ?? props.server.subscriptionId} />
      </ItemMedia>
      <ItemContent>
        <div class="billing-server-title">
          <ItemTitle>{name()}</ItemTitle>
          <Show when={badge()}>{(item) => <Badge variant={item().variant}>{t(item().text)}</Badge>}</Show>
        </div>
        <ItemDescription>
          {t("billing.server.summary", {
            plan: t(PLAN_NAMES[props.server.plan]),
            size: format.number(storageGb()),
          })}
        </ItemDescription>
        <Show when={periodEnd()}>{(line) => <ItemDescription>{line()}</ItemDescription>}</Show>
      </ItemContent>
      <ItemActions>
        <Text as="span" variant="label" class="billing-server-price">
          {price()}
        </Text>
        <Show when={opening()}>
          <Spinner size="sm" label={t("billing.opening")} />
        </Show>
        <DropdownMenu.Root placement="bottom-end" gutter={4}>
          <DropdownMenu.Trigger
            class={buttonVariants({ variant: "ghost", size: "icon-sm" })}
            aria-label={t("billing.action.menu", { server: name() })}
            disabled={props.store.state.pending !== null}
          >
            <Ellipsis aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content>
              <Show when={(props.server.storageUpgrades?.length ?? 0) > 0}>
                <DropdownMenu.Item onSelect={() => setAddingStorage(true)}>
                  <HardDrive aria-hidden="true" />
                  {t("billing.action.addStorage")}
                </DropdownMenu.Item>
              </Show>
              <Show when={paymentFailed(props.server)}>
                <DropdownMenu.Item onSelect={() => open({ flow: "manage" })}>
                  <CreditCard aria-hidden="true" />
                  {t("billing.action.updatePayment")}
                </DropdownMenu.Item>
              </Show>
              <Show
                when={!props.server.cancelAtPeriodEnd}
                fallback={
                  <DropdownMenu.Item onSelect={() => open({ flow: "manage" })}>
                    <RotateCcw aria-hidden="true" />
                    {t("billing.action.renew")}
                  </DropdownMenu.Item>
                }
              >
                <DropdownMenu.Separator />
                <DropdownMenu.Item
                  class="ui-action-menu-danger"
                  onSelect={() => open({ flow: "cancel", subscriptionId: props.server.subscriptionId })}
                >
                  <OctagonX aria-hidden="true" />
                  {t("billing.action.cancel")}
                </DropdownMenu.Item>
              </Show>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </ItemActions>
      <Show when={addingStorage()}>
        <BillingStorageDialog
          plan={props.server}
          serverName={name()}
          store={props.store}
          onClose={() => setAddingStorage(false)}
        />
      </Show>
    </Item>
  );
}
