import { HOSTED_SITE_EXTRA_SLOT_CREDITS } from "@openbot/contracts/hosted-sites";
import type { HostedSiteSummary } from "@openbot/contracts/ipc";
import { Badge, Button, Card, ConfirmDialog, Item, ItemGroup, SettingsSection, Text, toast } from "@openbot/ui";
import { createSignal, For, Show, untrack } from "solid-js";
import { useText } from "../../text";
import { ShareGameDialog } from "../game-studio/ShareGameDialog";
import {
  isLimitReached,
  SiteAddress,
  SiteCopyAction,
  SiteDot,
  SiteLinkField,
  SiteModal,
  SiteModalHeader,
  type SiteState,
  SiteTierField,
  SiteUsage,
  useSiteTierName,
} from "../game-studio/SiteModal";
import type { SettingsHostedSitesStore } from "./stores/hosted-sites-store";

interface SettingsHostedSitesTabProps {
  store: SettingsHostedSitesStore;
  available: boolean;
  canDelete: boolean;
  onOpenSite: (url: string) => void;
  onSeePlans?: (() => void) | undefined;
}

export function SettingsHostedSitesTab(props: SettingsHostedSitesTabProps) {
  const { t, format } = useText();
  const tierName = useSiteTierName();
  const [managedId, setManagedId] = createSignal<string | null>(null);
  const sites = () => props.store.state.sites;
  const managed = () => sites().find((site) => site.id === managedId());
  const cap = (site: HostedSiteSummary) => site.liveCreditCap ?? 0;
  const used = (site: HostedSiteSummary) => site.liveCreditsUsed ?? 0;
  const reached = (site: HostedSiteSummary) => isLimitReached(cap(site), used(site));

  function siteState(site: HostedSiteSummary): SiteState {
    if (site.status !== "active") return "blocked";
    if (reached(site)) return "paused";
    return props.store.appOf(site)?.current === false ? "edits" : "live";
  }

  const stateNote = (site: HostedSiteSummary) =>
    siteState(site) === "paused" ? t("app.gameStudio.shareStatusPaused") : t("app.gameStudio.shareLive");

  const otherApps = (site: HostedSiteSummary) =>
    sites().flatMap((other) => {
      const app = other.id === site.id ? undefined : props.store.appOf(other);
      return app ? [{ id: app.agentId, name: other.title }] : [];
    });

  const canBuySlot = () => props.canDelete && props.store.canBuySlots();
  function plansOffer() {
    const { limit, used } = props.store.state;
    return !canBuySlot() && limit !== null && used >= limit ? props.onSeePlans : undefined;
  }

  async function buySlot() {
    if (await props.store.buySiteSlot()) toast.success(t("app.gameStudio.shareSlotAdded"));
  }

  return (
    <SettingsSection
      class="hosted-sites"
      title={
        props.available && props.store.state.limit !== null
          ? t("settings.hostedSites.usage", { used: props.store.state.used, count: props.store.state.limit })
          : t("settings.hostedSites.title")
      }
      actions={
        <Show
          when={props.available && canBuySlot()}
          fallback={
            <Show when={props.available && plansOffer()}>
              {(seePlans) => (
                <Button type="button" variant="secondary" size="sm" onClick={() => seePlans()()}>
                  {t("server.upsell.seePlans")}
                </Button>
              )}
            </Show>
          }
        >
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={props.store.state.buyingSlot}
            onClick={() => void buySlot()}
          >
            {t("app.gameStudio.shareSlotAction", { credits: format.number(HOSTED_SITE_EXTRA_SLOT_CREDITS) })}
          </Button>
        </Show>
      }
    >
      <Show when={props.available} fallback={<Text tone="muted">{t("settings.hostedSites.unavailable")}</Text>}>
        <Show when={props.store.state.error}>{(message) => <p class="settings-modal-error">{message()}</p>}</Show>
        <Show
          when={sites().length > 0}
          fallback={<Card class="settings-modal-card hosted-sites-empty">{t("settings.hostedSites.empty")}</Card>}
        >
          <ItemGroup class="settings-modal-card" surface="subtle">
            <For each={sites()} keyed={(site) => site.id}>
              {(site) => (
                <Item class="hosted-site">
                  <SiteDot state={siteState(site())} />
                  <div class="hosted-site-copy">
                    <span class="hosted-site-title">
                      <span>{site().title}</span>
                      <Show when={siteState(site()) === "edits"}>
                        <Badge variant="secondary">{t("settings.hostedSites.edits")}</Badge>
                      </Show>
                      <Show when={siteState(site()) === "paused"}>
                        <Badge variant="warning-light">{t("settings.hostedSites.paused")}</Badge>
                      </Show>
                      <Show when={siteState(site()) === "blocked"}>
                        <Badge variant="destructive-light">{t("settings.hostedSites.blocked")}</Badge>
                      </Show>
                      <Show when={site().serverId === null}>
                        <Badge variant="secondary">{t("settings.hostedSites.unlinked")}</Badge>
                      </Show>
                    </span>
                    <SiteAddress
                      url={site().url}
                      disabled={site().status !== "active"}
                      onOpen={() => props.onOpenSite(site().url)}
                    />
                  </div>
                  <Show when={site().liveCreditCap !== undefined && site().status === "active"}>
                    <div class="hosted-site-tier">
                      <span>{tierName(cap(site()))}</span>
                      <Show when={cap(site()) > 0}>
                        <SiteUsage cap={cap(site())} used={used(site())} />
                      </Show>
                    </div>
                  </Show>
                  <Show when={props.canDelete}>
                    <Show
                      when={site().status === "active"}
                      fallback={
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          aria-label={t("settings.hostedSites.deleteLabel", { hostname: site().hostname })}
                          disabled={props.store.state.busy}
                          onClick={() => props.store.requestDelete(site())}
                        >
                          {t("common.delete")}
                        </Button>
                      }
                    >
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        aria-haspopup="dialog"
                        aria-label={t("settings.hostedSites.manageLabel", { title: site().title })}
                        onClick={() => setManagedId(site().id)}
                      >
                        {t("settings.hostedSites.manage")}
                      </Button>
                    </Show>
                  </Show>
                </Item>
              )}
            </For>
          </ItemGroup>
        </Show>
        <Show when={managed()}>
          {(site) => {
            const siteId = untrack(() => site().id);
            return (
              <Show
                when={props.store.managedApp(site())}
                fallback={
                  <SiteModal
                    open={props.store.state.pendingDelete === null}
                    label={site().title}
                    onClose={() => setManagedId(null)}
                  >
                    <SiteModalHeader
                      title={site().title}
                      state={siteState(site())}
                      status={stateNote(site())}
                      onClose={() => setManagedId(null)}
                    />
                    <SiteLinkField url={site().url} copy={false} onOpen={() => props.onOpenSite(site().url)} />
                    <Show when={props.canDelete && props.store.canManageLimits()}>
                      <div class="site-rows">
                        <SiteTierField
                          cap={cap(site())}
                          used={used(site())}
                          onSave={(next) => props.store.setLiveCreditCap(siteId, next)}
                        />
                      </div>
                    </Show>
                    <Show when={props.store.state.error}>
                      {(message) => (
                        <p class="site-modal-error" role="alert">
                          {message()}
                        </p>
                      )}
                    </Show>
                    <div class="site-actions">
                      <Button
                        type="button"
                        variant="secondary"
                        class="site-stop"
                        onClick={() => props.store.requestDelete(site())}
                      >
                        {t("settings.hostedSites.delete")}
                      </Button>
                      <SiteCopyAction url={site().url} />
                    </div>
                  </SiteModal>
                }
              >
                {(managedApp) => (
                  <ShareGameDialog
                    project={{ id: managedApp().status.agentId, name: site().title }}
                    others={otherApps(site())}
                    onShare={managedApp().apps.share}
                    onRemix={managedApp().apps.remix}
                    onExploreHost={managedApp().apps.exploreHost}
                    canSpendCredits={props.canDelete}
                    onSharedChange={() => void props.store.load()}
                    onOpenSite={props.onOpenSite}
                    onClose={() => setManagedId(null)}
                  />
                )}
              </Show>
            );
          }}
        </Show>
        <ConfirmDialog
          open={props.store.state.pendingDelete !== null}
          title={t("settings.hostedSites.deleteTitle", { hostname: props.store.state.pendingDelete?.hostname ?? "" })}
          description={t("settings.hostedSites.deleteDescription")}
          confirmLabel={t("common.delete")}
          pendingLabel={t("settings.hostedSites.deleting")}
          pending={props.store.state.busy}
          error={props.store.state.deleteError ?? undefined}
          onCancel={props.store.cancelDelete}
          onConfirm={props.store.confirmDelete}
        />
      </Show>
    </SettingsSection>
  );
}
