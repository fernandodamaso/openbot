import { SHARED_LINK_RENEW_MS, type StudioShareInput, type StudioShareResult } from "@openbot/contracts/game-studio";
import { HOSTED_SITE_EXTRA_SLOT_CREDITS } from "@openbot/contracts/hosted-sites";
import type {
  StudioExploreCategory,
  StudioExploreHostInput,
  StudioExploreHostProblem,
  StudioExploreHostResult,
} from "@openbot/contracts/studio-explore";
import { Button, ConfirmDialog, SwitchField, toast } from "@openbot/ui";
import { createSignal, createStore, For, onCleanup, Show, untrack } from "solid-js";
import { useText } from "../../text";
import { type CoverDraft, ShareExploreDetails } from "./ShareExploreDetails";
import {
  isLimitReached,
  nextSiteTier,
  SiteCopyAction,
  SiteFold,
  SiteLinkField,
  SiteModal,
  SiteModalHeader,
  type SiteState,
  SiteTierField,
  useSiteTierName,
} from "./SiteModal";
import { siteSlotPurchase } from "./site-slot-purchase";

export type ShareGame = (kind: StudioShareInput["kind"], id: string) => Promise<StudioShareResult>;
export type RemixGame = (id: string, allow: boolean | null) => Promise<boolean | null>;
export type ExploreShareHost = (input: StudioExploreHostInput) => Promise<StudioExploreHostResult>;
export type CaptureStudioCover = () => Promise<CoverDraft | null>;

const PROBLEM_TEXT = {
  empty: "app.gameStudio.shareEmpty",
  busy: "app.gameStudio.busyVersion",
  large: "app.gameStudio.shareLarge",
  secret: "app.gameStudio.shareSecret",
  limit: "app.gameStudio.shareLimit",
  signIn: "app.gameStudio.shareSignIn",
  failed: "app.gameStudio.shareFailed",
  description: "app.gameStudio.shareDescriptionRequired",
  cover: "app.gameStudio.shareCoverInvalid",
  credits: "app.gameStudio.shareNotEnoughCredits",
} as const satisfies Record<StudioExploreHostProblem, string>;

type SharedLink = Extract<StudioShareResult, { kind: "shared" }>;
type PublishedExplore = Extract<StudioExploreHostResult, { kind: "published" }>;
type ShareProject = { id: string; name: string };
type ShareWork = "status" | "share" | "settings" | "slot" | null;
type Usage = { live?: boolean | undefined; liveCreditCap?: number | undefined; liveCreditsUsed?: number | undefined };

interface ShareState {
  link: SharedLink | null;
  problem: StudioExploreHostProblem | null;
  work: ShareWork;
  remix: boolean | null;
  live: boolean;
  cap: number;
  used: number;
  exploreAvailable: boolean;
  exploreOn: boolean;
  published: PublishedExplore | null;
  description: string;
  category: StudioExploreCategory;
  cover: CoverDraft | null;
  capturing: boolean;
  slotMaxed: boolean;
  sharedOthers: ShareProject[];
}

export function ShareGameDialog(props: {
  project: ShareProject;
  others: readonly ShareProject[];
  onShare: ShareGame;
  onSharedChange?: (() => void) | undefined;
  onRemix?: RemixGame | undefined;
  onExploreHost?: ExploreShareHost | undefined;
  canSpendCredits: boolean;
  onCaptureCover?: CaptureStudioCover | undefined;
  onOpenSite?: ((url: string) => void) | undefined;
  onClose: () => void;
}) {
  const { t, format } = useText();
  const tierName = useSiteTierName();
  const [stopping, setStopping] = createSignal<ShareProject | null>(null);
  const [stopPending, setStopPending] = createSignal(false);
  const [state, setState] = createStore<ShareState>({
    link: null,
    problem: null,
    work: "status",
    remix: null,
    live: false,
    cap: 0,
    used: 0,
    exploreAvailable: false,
    exploreOn: false,
    published: null,
    description: "",
    category: "games",
    cover: null,
    capturing: false,
    slotMaxed: false,
    sharedOthers: [],
  });
  let autoCaptured = false;
  let closed = false;
  onCleanup(() => {
    closed = true;
  });

  const { onShare, onRemix, onExploreHost, agentId } = untrack(() => ({
    onShare: props.onShare,
    onRemix: props.onRemix,
    onExploreHost: props.onExploreHost,
    agentId: props.project.id,
  }));
  const ask = (kind: StudioShareInput["kind"], id: string) =>
    onShare(kind, id).catch((): StudioShareResult => ({ kind: "refused", problem: "failed" }));
  const askExplore = (input: StudioExploreHostInput) =>
    onExploreHost
      ? onExploreHost(input).catch((): StudioExploreHostResult => ({ kind: "refused", problem: "failed" }))
      : Promise.resolve<StudioExploreHostResult>({ kind: "unavailable" });
  const saveRemix = async (allow: boolean | null) => (await onRemix?.(agentId, allow).catch(() => null)) ?? null;

  function begin(work: Exclude<ShareWork, null>) {
    setState((draft) => {
      draft.work = work;
      draft.problem = null;
    });
  }

  function finish() {
    setState((draft) => {
      draft.work = null;
    });
  }

  function refuse(problem: StudioExploreHostProblem) {
    setState((draft) => {
      draft.work = null;
      draft.problem = problem;
      draft.sharedOthers = [];
    });
    if (problem === "limit") void findSharedOthers();
  }

  const refuseResult = (result: StudioShareResult | StudioExploreHostResult) =>
    refuse(result.kind === "refused" ? result.problem : "failed");

  async function findSharedOthers() {
    for (const other of untrack(() => props.others)) {
      const result = await ask("status", other.id);
      if (closed || untrack(() => state.problem) !== "limit") return;
      if (result.kind !== "shared") continue;
      setState((draft) => {
        draft.sharedOthers.push({ id: other.id, name: other.name });
      });
    }
  }

  function applyUsage(draft: ShareState, usage: Usage) {
    if (usage.live !== undefined) draft.live = usage.live;
    if (usage.liveCreditCap !== undefined) draft.cap = usage.liveCreditCap;
    if (usage.liveCreditsUsed !== undefined) draft.used = usage.liveCreditsUsed;
  }

  function applyPublished(draft: ShareState, result: PublishedExplore) {
    draft.link = { kind: "shared", url: result.url, expiresAt: result.expiresAt, current: result.current };
    draft.published = result;
    draft.exploreOn = true;
    draft.description = result.description;
    draft.category = result.category;
    draft.cover = null;
    draft.remix = result.allowsRemix;
    applyUsage(draft, result);
  }

  async function readUsage() {
    const result = await askExplore({ kind: "status", agentId });
    if (closed || (result.kind !== "published" && result.kind !== "unlisted")) return;
    setState((draft) => applyUsage(draft, result));
  }

  async function readHostState() {
    const [shared, explore, remix] = await Promise.all([
      ask("status", agentId),
      askExplore({ kind: "status", agentId }),
      saveRemix(null),
    ]);
    if (closed) return;
    setState((draft) => {
      if (shared.kind === "shared") draft.link = shared;
      if (shared.kind === "private") draft.link = null;
      if (explore.kind === "published") draft.published = explore;
      if (explore.kind === "unlisted") draft.published = null;
      if (explore.kind === "published" || explore.kind === "unlisted") applyUsage(draft, explore);
      draft.remix = remix ?? draft.published?.allowsRemix ?? draft.remix;
    });
    props.onSharedChange?.();
  }

  async function shareLink(): Promise<boolean> {
    const result = await ask("share", agentId);
    if (result.kind === "shared") props.onSharedChange?.();
    if (closed) return result.kind === "shared";
    if (result.kind !== "shared") {
      refuseResult(result);
      return false;
    }
    setState((draft) => {
      draft.link = result;
      draft.work = null;
    });
    void readUsage();
    return true;
  }

  async function publishListing(listing: {
    description: string;
    category: StudioExploreCategory;
    allowsRemix: boolean;
    cover: CoverDraft | null;
  }): Promise<boolean> {
    const { cover } = listing;
    const result = await askExplore({
      kind: "publish",
      agentId,
      description: listing.description,
      category: listing.category,
      allowsRemix: listing.allowsRemix,
      ...(cover
        ? { coverBase64: cover.base64, coverMimeType: cover.mimeType, coverAspectRatio: cover.aspectRatio }
        : {}),
      keepCover: true,
    });
    if (closed || result.kind === "published") props.onSharedChange?.();
    if (closed) return result.kind === "published";
    if (result.kind !== "published") {
      await readHostState();
      if (!closed) refuseResult(result);
      return false;
    }
    setState((draft) => {
      applyPublished(draft, result);
      draft.work = null;
    });
    return true;
  }

  async function publish() {
    const updating = published();
    const description = state.description.trim();
    if (listed() && !description) {
      refuse("description");
      return;
    }
    begin("share");
    const done = listed()
      ? await publishListing({
          description,
          category: state.category,
          allowsRemix: allowsRemix(),
          cover: state.cover,
        })
      : await shareLink();
    if (done) toast.success(t(updating ? "app.gameStudio.shareUpdated" : "app.gameStudio.shareIsLive"));
  }

  async function changeRemix(allow: boolean) {
    const before = state.remix;
    const shared = state.link;
    const listing = state.published;
    setState((draft) => {
      draft.remix = allow;
    });
    if (!shared && !props.onRemix) return;
    begin("settings");
    if (listing && (shared?.current || !allow)) {
      const { description, category } = listing;
      const pending = untrack(() => ({
        description: state.description,
        category: state.category,
        cover: state.cover,
      }));
      await publishListing({ description, category, allowsRemix: allow, cover: null });
      if (closed) return;
      setState((draft) => {
        Object.assign(draft, pending);
      });
      return;
    }
    const saved = await saveRemix(allow);
    if (saved !== allow) {
      if (closed) return;
      refuse("failed");
      setState((draft) => {
        draft.remix = before;
      });
      return;
    }
    if (!shared || (!shared.current && allow)) {
      if (!closed) finish();
      return;
    }
    if (await shareLink()) return;
    const restored = await saveRemix(!allow);
    if (!closed && restored === !allow)
      setState((draft) => {
        draft.remix = !allow;
      });
  }

  async function changeExplore(on: boolean) {
    setState((draft) => {
      draft.exploreOn = on;
      draft.problem = null;
    });
    if (on) {
      if (!state.cover && !state.published?.coverUrl && !autoCaptured && props.onCaptureCover) {
        autoCaptured = true;
        void captureCover(false);
      }
      return;
    }
    if (!state.published) return;
    begin("settings");
    const result = await askExplore({ kind: "unpublish", agentId });
    if (result.kind === "unlisted") props.onSharedChange?.();
    if (closed) return;
    if (result.kind !== "unlisted") {
      refuseResult(result);
      setState((draft) => {
        draft.exploreOn = true;
      });
      return;
    }
    setState((draft) => {
      draft.published = null;
      draft.work = null;
    });
  }

  let chosenCovers = 0;

  async function captureCover(asked: boolean) {
    const capture = props.onCaptureCover;
    if (!capture || state.capturing) return;
    setState((draft) => {
      draft.capturing = true;
    });
    const chosenBefore = chosenCovers;
    const captured = await capture().catch(() => null);
    if (closed) return;
    const replaced = chosenBefore !== chosenCovers;
    const cover = replaced ? null : captured;
    setState((draft) => {
      draft.capturing = false;
      if (cover) draft.cover = cover;
      if (cover && draft.problem === "cover") draft.problem = null;
      if (!captured && asked && !replaced) draft.problem = "cover";
    });
  }

  function chooseCover(cover: CoverDraft | null) {
    if (closed) return;
    if (cover) chosenCovers += 1;
    setState((draft) => {
      draft.problem = cover ? null : "cover";
      if (cover) draft.cover = cover;
    });
  }

  async function saveCap(cap: number): Promise<void> {
    const result = await askExplore({ kind: "liveBudget", agentId, liveCreditCap: cap });
    if (result.kind === "liveBudget") props.onSharedChange?.();
    if (closed) return;
    if (result.kind !== "liveBudget") {
      setState((draft) => {
        draft.problem = result.kind === "refused" ? result.problem : "failed";
      });
      return;
    }
    setState((draft) => {
      applyUsage(draft, result);
      draft.problem = null;
    });
  }

  async function raiseCap(cap: number) {
    begin("settings");
    await saveCap(cap);
    if (!closed) finish();
  }

  async function buySlot() {
    begin("slot");
    const purchase = siteSlotPurchase({ slots: 1 });
    const result = await askExplore({ kind: "buySiteSlot", agentId, slots: 1, requestId: purchase.id });
    if (result.kind === "slotAdded") props.onSharedChange?.();
    else purchase.failed();
    if (closed) return;
    if (result.kind === "slotAdded") {
      toast.success(t("app.gameStudio.shareSlotAdded"));
      await publish();
      return;
    }
    if (result.kind === "refused" && result.problem === "limit")
      setState((draft) => {
        draft.slotMaxed = true;
      });
    refuseResult(result);
  }

  async function stop(project: ShareProject) {
    setStopPending(true);
    const result = await ask("stop", project.id);
    if (result.kind === "private") props.onSharedChange?.();
    if (closed) return;
    setStopPending(false);
    setStopping(null);
    if (result.kind !== "private") {
      refuseResult(result);
      return;
    }
    if (project.id !== agentId) {
      await publish();
      return;
    }
    props.onClose();
  }

  untrack(() => {
    void Promise.all([ask("status", agentId), askExplore({ kind: "status", agentId }), saveRemix(null)]).then(
      ([shared, explore, remix]) => {
        if (closed) return;
        setState((draft) => {
          draft.work = null;
          draft.remix = remix;
          if (shared.kind === "shared") draft.link = shared;
          draft.exploreAvailable = explore.kind === "published" || explore.kind === "unlisted";
          if (explore.kind === "unlisted") applyUsage(draft, explore);
          if (explore.kind === "published") {
            applyPublished(draft, explore);
            if (remix !== null) draft.remix = remix;
          }
        });
        if (shared.kind !== "shared" && shared.kind !== "private" && explore.kind !== "published") refuseResult(shared);
        else if (explore.kind === "refused") refuse(explore.problem);
      },
    );
  });

  const published = () => state.link !== null;
  const loading = () => state.work === "status";
  const busy = () => state.work !== null;
  const listed = () => state.exploreAvailable && state.exploreOn;
  const allowsRemix = () => state.remix ?? state.published?.allowsRemix ?? false;
  const ending = () => {
    const expiresAt = state.link?.expiresAt ?? 0;
    return expiresAt > 0 && expiresAt - Date.now() < SHARED_LINK_RENEW_MS;
  };
  const listingChanged = () => {
    if (!listed()) return false;
    const listing = state.published;
    if (!listing) return true;
    return (
      state.description.trim() !== listing.description.trim() ||
      state.category !== listing.category ||
      state.cover !== null
    );
  };
  const outdated = () => published() && (!state.link?.current || ending());
  const paused = () => published() && state.live && isLimitReached(state.cap, state.used);
  const showLimit = () => props.canSpendCredits && published() && state.live && state.exploreAvailable;
  const slotsFull = () => state.problem === "limit";
  const siteState = (): SiteState | undefined => {
    if (!published()) return undefined;
    if (paused()) return "paused";
    return outdated() ? "edits" : "live";
  };
  const statusText = () => {
    if (paused()) return t("app.gameStudio.shareStatusPaused");
    return t(state.link?.current === false ? "app.gameStudio.shareStatusEdits" : "app.gameStudio.shareLive");
  };
  const endingNote = () =>
    state.link?.current && !paused() && ending()
      ? t("app.gameStudio.shareEnding", { date: format.date(state.link.expiresAt, { dateStyle: "long" }) })
      : undefined;
  const title = () => {
    if (slotsFull()) return t("app.gameStudio.shareSlotsFull");
    return published() || loading()
      ? props.project.name
      : t("app.gameStudio.sharePublishTitle", { name: props.project.name });
  };
  const error = () => (state.problem && !slotsFull() ? t(PROBLEM_TEXT[state.problem]) : undefined);
  const canPublish = () => !published() || outdated() || listingChanged();
  const raiseTo = () =>
    props.canSpendCredits && paused() && !canPublish() ? nextSiteTier(state.cap, state.used) : null;
  const publishLabel = () => {
    if (!published()) return t("app.gameStudio.sharePublishAction");
    if (listed() && !state.published && !outdated()) return t("app.gameStudio.sharePublish");
    return t("app.gameStudio.shareUpdateSite");
  };
  const publishing = () => state.work === "share" || state.work === "slot";

  return (
    <>
      <SiteModal open={stopping() === null} label={title()} onClose={props.onClose}>
        <SiteModalHeader
          title={title()}
          state={slotsFull() ? undefined : siteState()}
          status={statusText()}
          note={slotsFull() ? undefined : endingNote()}
          onClose={props.onClose}
        />
        <Show
          when={!slotsFull()}
          fallback={
            <>
              <Show when={state.sharedOthers.length > 0}>
                <div class="site-rows">
                  <For each={state.sharedOthers}>
                    {(other) => (
                      <div class="site-row">
                        <span class="site-row-label">{other.name}</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={busy()}
                          aria-label={t("app.gameStudio.shareStopNamed", { name: other.name })}
                          onClick={() => setStopping({ id: other.id, name: other.name })}
                        >
                          {t("app.gameStudio.shareStopShort")}
                        </Button>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
              <Show
                when={props.canSpendCredits && state.exploreAvailable && !state.slotMaxed}
                fallback={<p class="site-modal-error">{t("app.gameStudio.shareLimit")}</p>}
              >
                <Button type="button" fullWidth loading={busy()} onClick={() => void buySlot()}>
                  {t("app.gameStudio.shareSlotAction", { credits: format.number(HOSTED_SITE_EXTRA_SLOT_CREDITS) })}
                </Button>
              </Show>
            </>
          }
        >
          <Show when={state.link}>
            {(link) => (
              <SiteLinkField
                url={link().url}
                copy={canPublish() || raiseTo() !== null}
                onOpen={props.onOpenSite ? () => props.onOpenSite?.(link().url) : undefined}
              />
            )}
          </Show>
          <Show when={!loading()}>
            <div class="site-rows">
              <Show when={state.exploreAvailable}>
                <SwitchField
                  class="site-row"
                  label={t("app.gameStudio.shareInExplore")}
                  checked={state.exploreOn}
                  disabled={busy()}
                  onChange={(on: boolean) => void changeExplore(on)}
                />
                <SiteFold open={listed()}>
                  <ShareExploreDetails
                    appId={props.project.id}
                    title={props.project.name}
                    coverUrl={state.cover?.previewUrl ?? state.published?.coverUrl ?? null}
                    description={state.description}
                    category={state.category}
                    disabled={busy()}
                    invalid={state.problem === "description"}
                    capturing={state.capturing}
                    onCapture={props.onCaptureCover ? () => void captureCover(true) : undefined}
                    onCover={chooseCover}
                    onDescription={(value) =>
                      setState((draft) => {
                        draft.description = value;
                        if (draft.problem === "description") draft.problem = null;
                      })
                    }
                    onCategory={(value) =>
                      setState((draft) => {
                        draft.category = value;
                      })
                    }
                  />
                </SiteFold>
              </Show>
              <Show when={state.remix !== null || state.exploreAvailable}>
                <SwitchField
                  class="site-row"
                  label={t("app.gameStudio.shareRemixes")}
                  checked={allowsRemix()}
                  disabled={busy() || state.capturing}
                  onChange={(allow: boolean) => void changeRemix(allow)}
                />
              </Show>
              <Show when={showLimit()}>
                <SiteTierField cap={state.cap} used={state.used} onSave={saveCap} />
              </Show>
            </div>
          </Show>
          <Show when={error()}>
            {(message) => (
              <p class="site-modal-error" role="alert">
                {message()}
              </p>
            )}
          </Show>
          <div class="site-actions">
            <Show when={published()}>
              <Button
                type="button"
                variant="secondary"
                class="site-stop"
                disabled={busy()}
                onClick={() => setStopping({ id: props.project.id, name: props.project.name })}
              >
                {t("app.gameStudio.shareStop")}
              </Button>
            </Show>
            <Show
              when={raiseTo()}
              fallback={
                <Show when={canPublish()} fallback={<SiteCopyAction url={state.link?.url ?? ""} />}>
                  <Button
                    type="button"
                    fullWidth
                    loading={loading() || publishing()}
                    disabled={busy() || (listed() && state.capturing)}
                    onClick={() => void publish()}
                  >
                    {publishLabel()}
                  </Button>
                </Show>
              }
            >
              {(cap) => (
                <Button type="button" fullWidth disabled={busy()} onClick={() => void raiseCap(cap())}>
                  {t("app.gameStudio.shareTierRaise", { tier: tierName(cap()), credits: format.number(cap()) })}
                </Button>
              )}
            </Show>
          </div>
        </Show>
      </SiteModal>
      <ConfirmDialog
        open={stopping() !== null}
        title={t("app.gameStudio.shareStopTitle", { name: stopping()?.name ?? "" })}
        description={t("app.gameStudio.shareStopHint")}
        confirmLabel={t("app.gameStudio.shareStop")}
        pending={stopPending()}
        onCancel={() => setStopping(null)}
        onConfirm={() => {
          const project = stopping();
          if (project) return stop(project);
        }}
      />
    </>
  );
}
