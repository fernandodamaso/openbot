import type { HostedSiteSummary, HostedSitesDesktopApi } from "@openbot/contracts/ipc";
import { LIVE_CREDIT_CAP_MAX } from "@openbot/contracts/live-apps";
import type { StudioSharedSiteStatus } from "@openbot/contracts/studio-explore";
import { createEffect, createStore } from "solid-js";
import { currentText } from "../../../text";
import type { ExploreShareHost, RemixGame, ShareGame } from "../../game-studio/ShareGameDialog";
import { siteSlotPurchase } from "../../game-studio/site-slot-purchase";

const isSameHost = (first: string, second: string) => new URL(first).host === new URL(second).host;

export type HostedSiteDeleteResult = "succeeded" | "failed";

export type SettingsHostedSitesApi = Pick<HostedSitesDesktopApi, "list" | "delete"> &
  Partial<Pick<HostedSitesDesktopApi, "setLiveCreditCap" | "buySiteSlots">>;

export interface HostedSiteApps {
  statuses: () => Promise<readonly StudioSharedSiteStatus[]>;
  share: ShareGame;
  remix?: RemixGame | undefined;
  exploreHost: ExploreShareHost;
}

interface HostedSitesStoreProps {
  open: boolean;
  serverId: string;
  hostedSitesApi?: SettingsHostedSitesApi | undefined;
  apps?: HostedSiteApps | undefined;
  trackDelete?: (() => (result: HostedSiteDeleteResult) => void) | undefined;
}

interface HostedSitesPanel {
  busy: boolean;
  buyingSlot: boolean;
  error: string | null;
  sites: HostedSiteSummary[];
  appStatuses: StudioSharedSiteStatus[];
  limit: number | null;
  used: number;
  pendingDelete: HostedSiteSummary | null;
  deleteError: string | null;
}

export function createSettingsHostedSitesStore(props: HostedSitesStoreProps, isActive: () => boolean) {
  const [hosting, setHosting] = createStore<HostedSitesPanel>({
    busy: false,
    buyingSlot: false,
    error: null,
    sites: [],
    appStatuses: [],
    limit: null,
    used: 0,
    pendingDelete: null,
    deleteError: null,
  });
  let reloadRequested = false;
  let loadPromise: Promise<void> | null = null;

  function load(): Promise<void> {
    reloadRequested = true;
    if (loadPromise) return loadPromise;
    loadPromise = Promise.resolve().then(async () => {
      try {
        while (reloadRequested) {
          reloadRequested = false;
          setHosting((state) => {
            state.error = null;
          });
          const { serverId } = props;
          try {
            const api = props.hostedSitesApi;
            if (api) {
              const [list, appStatuses] = await Promise.all([
                api.list(serverId),
                props.apps ? props.apps.statuses().catch(() => null) : [],
              ]);
              if (serverId !== props.serverId) {
                reloadRequested = true;
                continue;
              }
              setHosting((state) => {
                state.sites = list.sites;
                if (appStatuses) state.appStatuses = [...appStatuses];
                state.limit = list.limit;
                state.used = list.used;
              });
            }
          } catch (error) {
            if (serverId !== props.serverId) {
              reloadRequested = true;
              continue;
            }
            setHosting((state) => {
              const text = currentText();
              state.error = text.errorMessage(error, text.t("settings.hostedSites.loadFailed"));
            });
          }
        }
      } finally {
        loadPromise = null;
      }
    });
    return loadPromise;
  }

  let shownServerId: string | null = null;
  function resetForServer(): void {
    shownServerId = null;
    setHosting((state) => {
      state.error = null;
      state.sites = [];
      state.appStatuses = [];
      state.limit = null;
      state.used = 0;
      state.pendingDelete = null;
      state.deleteError = null;
      state.buyingSlot = false;
    });
  }

  createEffect(
    () => (props.open && isActive() ? props.serverId : null),
    (serverId) => {
      if (serverId === null) return;
      if (serverId !== shownServerId) {
        resetForServer();
        shownServerId = serverId;
      }
      void load();
    },
  );

  function requestDelete(site: HostedSiteSummary): void {
    if (!props.hostedSitesApi || hosting.busy) return;
    setHosting((state) => {
      state.pendingDelete = site;
      state.deleteError = null;
    });
  }

  function cancelDelete(): void {
    if (hosting.busy) return;
    setHosting((state) => {
      state.pendingDelete = null;
      state.deleteError = null;
    });
  }

  async function confirmDelete(): Promise<void> {
    const site = hosting.pendingDelete;
    if (!props.hostedSitesApi || !site || hosting.busy) return;
    const track = props.trackDelete?.();
    const { serverId } = props;
    const siteId = site.id;
    setHosting((state) => {
      state.busy = true;
      state.error = null;
      state.deleteError = null;
    });
    try {
      try {
        await props.hostedSitesApi.delete({ siteId }, serverId);
      } catch (error) {
        track?.("failed");
        if (serverId !== props.serverId) return;
        setHosting((state) => {
          const text = currentText();
          state.deleteError = text.errorMessage(error, text.t("settings.hostedSites.deleteFailed"));
        });
        return;
      }
      track?.("succeeded");
      if (serverId !== props.serverId) return;
      setHosting((state) => {
        state.pendingDelete = null;
        state.sites = state.sites.filter(({ id }) => id !== siteId);
        state.appStatuses = state.appStatuses.filter((status) => !isSameHost(status.url, site.url));
      });
      await load();
    } finally {
      setHosting((state) => {
        state.busy = false;
      });
    }
  }

  async function setLiveCreditCap(siteId: string, cap: number): Promise<void> {
    const update = props.hostedSitesApi?.setLiveCreditCap;
    if (!update || !hosting.sites.some((site) => site.id === siteId)) return;
    const { serverId } = props;
    const clamped = Math.max(0, Math.min(LIVE_CREDIT_CAP_MAX, Math.trunc(cap)));
    setHosting((state) => {
      state.error = null;
    });
    try {
      const updated = await update({ siteId, liveCreditCap: clamped }, serverId);
      setHosting((state) => {
        const index = state.sites.findIndex((site) => site.id === siteId);
        if (index >= 0) state.sites[index] = updated;
      });
    } catch (error) {
      if (serverId === props.serverId)
        setHosting((state) => {
          const text = currentText();
          state.error = text.errorMessage(error, text.t("settings.hostedSites.limitSaveFailed"));
        });
    }
  }

  async function buySiteSlot(): Promise<boolean> {
    const buy = props.hostedSitesApi?.buySiteSlots;
    if (!buy || hosting.buyingSlot) return false;
    const { serverId } = props;
    const purchase = siteSlotPurchase({ slots: 1 });
    setHosting((state) => {
      state.buyingSlot = true;
      state.error = null;
    });
    try {
      await buy({ slots: 1, requestId: purchase.id }, serverId);
      if (serverId === props.serverId) await load();
      return true;
    } catch (error) {
      purchase.failed();
      if (serverId === props.serverId)
        setHosting((state) => {
          const text = currentText();
          state.error = text.errorMessage(error, text.t("settings.hostedSites.slotBuyFailed"));
        });
      return false;
    } finally {
      if (serverId === props.serverId)
        setHosting((state) => {
          state.buyingSlot = false;
        });
    }
  }

  const appOf = (site: HostedSiteSummary) => hosting.appStatuses.find((status) => isSameHost(status.url, site.url));

  function managedApp(site: HostedSiteSummary): { status: StudioSharedSiteStatus; apps: HostedSiteApps } | undefined {
    const status = appOf(site);
    return status && props.apps ? { status, apps: props.apps } : undefined;
  }

  const canManageLimits = () => Boolean(props.hostedSitesApi?.setLiveCreditCap);
  const canBuySlots = () => Boolean(props.hostedSitesApi?.buySiteSlots);

  return {
    requestDelete,
    cancelDelete,
    confirmDelete,
    setLiveCreditCap,
    buySiteSlot,
    appOf,
    managedApp,
    canManageLimits,
    canBuySlots,
    load,
    resetForServer,
    state: hosting,
  };
}

export type SettingsHostedSitesStore = ReturnType<typeof createSettingsHostedSitesStore>;
