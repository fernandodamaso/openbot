import {
  clampExploreAspectRatio,
  STUDIO_EXPLORE_CATEGORIES,
  type StudioExploreApp,
  type StudioExploreCategory,
  type StudioExploreSort,
} from "@openbot/contracts/studio-explore";
import {
  Button,
  Heading,
  IconButton,
  Input,
  LabelTooltip,
  LabelTooltipTrigger,
  Play,
  Plus,
  Search,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  SlidingTabs,
  Split,
  Text,
  X,
} from "@openbot/ui";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { useText } from "../../text";
import { STUDIO_EXPLORE_CATEGORY_LABEL, StudioExploreCover } from "./StudioExploreCover";
import { StudioExploreDrawer } from "./StudioExploreDrawer";

export type StudioExploreFilterCategory = "all" | StudioExploreCategory;

export interface StudioExploreProps {
  items: readonly StudioExploreApp[];
  category: StudioExploreFilterCategory;
  query: string;
  sort: StudioExploreSort;
  loading: boolean;
  loadingMore?: boolean | undefined;
  hasMore?: boolean | undefined;
  error?: string | null | undefined;
  remixingId?: string | null | undefined;
  canRemix?: boolean | undefined;
  allowLocalSites?: boolean | undefined;
  active?: boolean | undefined;
  onCategoryChange: (category: StudioExploreFilterCategory) => void;
  onQueryChange: (query: string) => void;
  onSortChange: (sort: StudioExploreSort) => void;
  onPlay?: ((app: StudioExploreApp) => void) | undefined;
  onRemix: (app: StudioExploreApp) => void;
  onLoadMore?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  onOpenExternal?: ((url: string) => void) | undefined;
  onNewApp?: (() => void) | undefined;
}

interface ExploreSortOption {
  id: StudioExploreSort;
  labelKey:
    | "app.gameStudio.exploreSortTrending"
    | "app.gameStudio.exploreSortRemixes"
    | "app.gameStudio.exploreSortNewest";
}

const CATEGORY_OPTIONS = [
  { id: "all" as const, labelKey: "app.gameStudio.exploreCategoryAll" as const },
  ...STUDIO_EXPLORE_CATEGORIES.map((id) => ({ id, labelKey: STUDIO_EXPLORE_CATEGORY_LABEL[id] })),
];

const SORT_OPTIONS: ExploreSortOption[] = [
  { id: "trending", labelKey: "app.gameStudio.exploreSortTrending" },
  { id: "remixes", labelKey: "app.gameStudio.exploreSortRemixes" },
  { id: "newest", labelKey: "app.gameStudio.exploreSortNewest" },
];

const LOAD_AHEAD_MARGIN = "600px 0px";

const SKELETON_ASPECTS: readonly number[] = [
  0.8, 0.75, 1.33, 1.0, 0.75, 1.6, 1.0, 0.8, 1.33, 0.75, 1.0, 0.8, 1.33, 1.0, 0.75,
];

function isFilterCategory(value: string): value is StudioExploreFilterCategory {
  return CATEGORY_OPTIONS.some((option) => option.id === value);
}

function masonryColumns(width: number) {
  if (width >= 1240) return 5;
  if (width >= 960) return 4;
  if (width >= 660) return 3;
  if (width >= 420) return 2;
  return 1;
}

function distributeMasonry<Item>(
  items: readonly Item[],
  columnCount: number,
  aspectOf: (item: Item) => number,
): Item[][] {
  const count = Math.max(1, columnCount);
  const columns: Item[][] = Array.from({ length: count }, () => []);
  const heights = Array.from({ length: count }, () => 0);
  for (const item of items) {
    let shortest = 0;
    for (let index = 1; index < count; index += 1) {
      if ((heights[index] ?? 0) < (heights[shortest] ?? 0)) shortest = index;
    }
    columns[shortest]?.push(item);
    heights[shortest] = (heights[shortest] ?? 0) + 1 / clampExploreAspectRatio(aspectOf(item));
  }
  return columns;
}

function selectSpotlightApps(items: readonly StudioExploreApp[]): StudioExploreApp[] {
  const ranked = items
    .filter((item) => item.spotlightRank !== null)
    .sort((left, right) => (left.spotlightRank ?? 0) - (right.spotlightRank ?? 0));
  const featured = items.filter((item) => item.spotlightRank === null && item.featured);
  return [...ranked, ...featured].slice(0, 2);
}

function ExploreRemixAction(props: {
  app: StudioExploreApp;
  size: "sm" | "default";
  remixing: boolean;
  canRemix: boolean;
  onRemix: (app: StudioExploreApp) => void;
}) {
  const { t } = useText();
  const disabled = () => !props.canRemix || props.remixing;
  const label = () => (props.remixing ? t("app.gameStudio.exploreRemixing") : t("app.gameStudio.exploreRemix"));
  const ariaLabel = () => t("app.gameStudio.exploreRemixApp", { name: props.app.title });
  const tooltipDisabled = () => props.canRemix;

  return (
    <LabelTooltip content={t("app.gameStudio.exploreRemixUnavailable")} disabled={tooltipDisabled()}>
      <LabelTooltipTrigger as="span" class="studio-pin-remix-wrap">
        <Button
          type="button"
          size={props.size}
          class="studio-pin-action studio-pin-action-remix"
          aria-label={ariaLabel()}
          loading={props.remixing}
          loadingLabel={t("app.gameStudio.exploreRemixing")}
          disabled={disabled()}
          onClick={() => props.onRemix(props.app)}
        >
          <Split aria-hidden="true" />
          {label()}
        </Button>
      </LabelTooltipTrigger>
    </LabelTooltip>
  );
}

function SpotlightCard(props: {
  app: StudioExploreApp;
  remixing: boolean;
  canRemix: boolean;
  onInspect: (app: StudioExploreApp) => void;
  onRemix: (app: StudioExploreApp) => void;
}) {
  const { t, format } = useText();
  const playLabel = () => t("app.gameStudio.explorePlayApp", { name: props.app.title });
  const creatorName = () => props.app.creatorName.trim() || t("app.gameStudio.exploreCreatorFallback");
  const categoryLabel = () => t(STUDIO_EXPLORE_CATEGORY_LABEL[props.app.category]);
  const remixCountLabel = () => t("app.gameStudio.exploreRemixCount", { count: props.app.remixes });

  return (
    <article class="studio-spotlight-card" data-app={props.app.id}>
      <Button
        type="button"
        variant="ghost"
        class="studio-pin-hit"
        aria-label={playLabel()}
        onClick={() => props.onInspect(props.app)}
      />
      <StudioExploreCover app={props.app} />
      <div class="studio-spotlight-top">
        <span class="studio-spotlight-tag">
          {t("app.gameStudio.exploreFeatured")} · {categoryLabel()}
        </span>
        <span class="studio-pin-pill" title={remixCountLabel()}>
          <Split aria-hidden="true" />
          <span aria-hidden="true">{format.compact(props.app.remixes)}</span>
          <span class="sr-only">{remixCountLabel()}</span>
        </span>
      </div>
      <div class="studio-spotlight-scrim">
        <div class="studio-spotlight-copy">
          <h2 class="studio-spotlight-title" dir="auto">
            {props.app.title}
          </h2>
          <p class="studio-spotlight-sub" dir="auto">
            {creatorName()}
            <Show when={props.app.description.trim().length > 0}> · {props.app.description}</Show>
          </p>
        </div>
        <div class="studio-spotlight-actions">
          <Show when={props.app.allowsRemix}>
            <ExploreRemixAction
              app={props.app}
              size="default"
              remixing={props.remixing}
              canRemix={props.canRemix}
              onRemix={props.onRemix}
            />
          </Show>
          <IconButton
            type="button"
            variant="outline"
            class="studio-pin-action studio-pin-action-glass studio-pin-play-btn"
            label={playLabel()}
            onClick={() => props.onInspect(props.app)}
          >
            <Play aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </article>
  );
}

function MasonryPin(props: {
  app: StudioExploreApp;
  selected: boolean;
  remixing: boolean;
  canRemix: boolean;
  onInspect: (app: StudioExploreApp) => void;
  onRemix: (app: StudioExploreApp) => void;
}) {
  const { t, format } = useText();
  const playLabel = () => t("app.gameStudio.explorePlayApp", { name: props.app.title });
  const remixCountLabel = () => t("app.gameStudio.exploreRemixCount", { count: props.app.remixes });
  const aspectStyle = () => ({ "aspect-ratio": String(clampExploreAspectRatio(props.app.coverAspectRatio)) });

  return (
    <article class="studio-pin" data-app={props.app.id} data-selected={props.selected ? "" : undefined}>
      <div class="studio-pin-frame" style={aspectStyle()}>
        <Button
          type="button"
          variant="ghost"
          class="studio-pin-hit"
          aria-label={playLabel()}
          onClick={() => props.onInspect(props.app)}
        />
        <StudioExploreCover app={props.app} />
        <Show when={props.selected}>
          <span class="studio-pin-playing">
            <span class="studio-pin-playing-dot" aria-hidden="true" />
            {t("app.gameStudio.explorePlaying")}
          </span>
        </Show>
        <div class="studio-pin-overlay">
          <div class="studio-pin-overlay-top">
            <span class="studio-pin-pill" title={remixCountLabel()}>
              <Split aria-hidden="true" />
              <span aria-hidden="true">{format.compact(props.app.remixes)}</span>
              <span class="sr-only">{remixCountLabel()}</span>
            </span>
          </div>
          <div class="studio-pin-overlay-bottom">
            <h3 class="studio-pin-overlay-title" dir="auto">
              {props.app.title}
            </h3>
            <div class="studio-pin-cta-row">
              <Show when={props.app.allowsRemix}>
                <ExploreRemixAction
                  app={props.app}
                  size="sm"
                  remixing={props.remixing}
                  canRemix={props.canRemix}
                  onRemix={props.onRemix}
                />
              </Show>
              <IconButton
                type="button"
                variant="outline"
                size="icon-sm"
                class="studio-pin-action studio-pin-action-glass studio-pin-play-btn"
                label={playLabel()}
                onClick={() => props.onInspect(props.app)}
              >
                <Play aria-hidden="true" />
              </IconButton>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

function ExploreSkeletonWall(props: { columns: number }) {
  const { t } = useText();
  const skeletonColumns = createMemo(() => {
    const items = SKELETON_ASPECTS.map((aspect, index) => ({ id: `sk-${index}`, aspect }));
    return distributeMasonry(items, props.columns, (item) => item.aspect);
  });

  return (
    <div class="studio-explore-skeleton" role="status" aria-label={t("app.gameStudio.exploreLoading")}>
      <div class="studio-explore-spotlight" aria-hidden="true">
        <Skeleton class="studio-spotlight-skeleton" />
        <Skeleton class="studio-spotlight-skeleton" />
      </div>
      <div class="studio-explore-masonry" data-columns={String(props.columns)} aria-hidden="true">
        <For each={skeletonColumns()}>
          {(column) => (
            <div class="studio-explore-masonry-col">
              <For each={column} keyed={(item) => item.id}>
                {(item) => <Skeleton class="studio-pin-skeleton" style={{ "aspect-ratio": String(item().aspect) }} />}
              </For>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

export function StudioExplore(props: StudioExploreProps) {
  const { t } = useText();
  const [inspectedId, setInspectedId] = createSignal<string | null>(null);
  const [wallElement, setWallElement] = createSignal<HTMLElement | null>(null);
  const [scrollElement, setScrollElement] = createSignal<HTMLElement | null>(null);
  const [footerElement, setFooterElement] = createSignal<HTMLElement | null>(null);
  const [columnCount, setColumnCount] = createSignal(5);

  createEffect(wallElement, (element) => {
    if (!element) return;
    if (element.clientWidth > 0) setColumnCount(masonryColumns(element.clientWidth));
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && entry.contentRect.width > 0) setColumnCount(masonryColumns(entry.contentRect.width));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  });

  const inspectedApp = createMemo<StudioExploreApp | null>((previous) => {
    const id = inspectedId();
    if (!id) return null;
    return props.items.find((item) => item.id === id) ?? (previous?.id === id ? previous : null);
  });
  const openedId = createMemo(() => inspectedApp()?.id);
  const drawerOpen = () => inspectedApp() !== null;
  const currentSort = createMemo(() => SORT_OPTIONS.find((option) => option.id === props.sort) ?? SORT_OPTIONS[0]);
  const columnIndices = createMemo(() => Array.from({ length: columnCount() }, (_, index) => index));
  const canRemix = () => props.canRemix !== false;

  const spotlightApps = createMemo(() => selectSpotlightApps(props.items));
  const showSpotlight = createMemo(
    () =>
      !props.loading &&
      props.category === "all" &&
      props.query.trim() === "" &&
      props.sort === "trending" &&
      !inspectedApp() &&
      spotlightApps().length > 0,
  );
  const spotlightIds = createMemo(() => new Set(spotlightApps().map((item) => item.id)));
  const masonryItems = createMemo(() =>
    showSpotlight() ? props.items.filter((item) => !spotlightIds().has(item.id)) : props.items,
  );
  const distributedColumns = createMemo(() =>
    distributeMasonry(masonryItems(), columnCount(), (item) => item.coverAspectRatio),
  );

  const isFiltered = () => props.category !== "all" || props.query.trim().length > 0;
  const isInitialLoading = () => props.loading && props.items.length === 0;
  const isEmptyError = () => !props.loading && Boolean(props.error) && props.items.length === 0;
  const hasInlineError = () => Boolean(props.error) && props.items.length > 0;
  const isEmptyCatalog = () => !props.loading && !props.error && props.items.length === 0 && !isFiltered();
  const isEmptyFiltered = () => !props.loading && !props.error && props.items.length === 0 && isFiltered();
  const showLoadMore = () => Boolean(props.hasMore && props.onLoadMore && props.items.length > 0);
  const loadingMore = () => Boolean(props.loadingMore);
  const drawerRemixing = () => {
    const current = inspectedApp();
    return Boolean(current && props.remixingId === current.id);
  };

  function play(app: StudioExploreApp) {
    if (inspectedId() === app.id) return;
    setInspectedId(app.id);
    props.onPlay?.(app);
  }

  createEffect(
    () => props.active === false,
    (left) => {
      if (left) setInspectedId(null);
    },
  );

  let focusFrame = 0;
  onCleanup(() => cancelAnimationFrame(focusFrame));

  function focusApp(id: string) {
    cancelAnimationFrame(focusFrame);
    focusFrame = requestAnimationFrame(() => {
      focusFrame = requestAnimationFrame(() => {
        wallElement()
          ?.querySelector<HTMLElement>(`[data-app="${CSS.escape(id)}"] .studio-pin-hit`)
          ?.focus();
      });
    });
  }

  function closeDrawer(ownedFocus: boolean) {
    const id = inspectedId();
    setInspectedId(null);
    if (id && ownedFocus) focusApp(id);
  }

  createEffect(
    () => ({
      footer: footerElement(),
      root: scrollElement(),
      ready: showLoadMore() && !props.loading && !loadingMore() && !props.error,
    }),
    ({ footer, root, ready }) => {
      if (!footer || !root || !ready || typeof IntersectionObserver === "undefined") return;
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) props.onLoadMore?.();
        },
        { root, rootMargin: LOAD_AHEAD_MARGIN },
      );
      observer.observe(footer);
      return () => observer.disconnect();
    },
  );

  function clearFilters() {
    if (props.query.length > 0) props.onQueryChange("");
    if (props.category !== "all") props.onCategoryChange("all");
  }

  return (
    <section
      class="studio-explore-shell"
      data-drawer-open={drawerOpen() ? "" : undefined}
      aria-label={t("app.gameStudio.exploreWall")}
    >
      <div class="studio-explore-wall">
        <div class="studio-explore-toolbar">
          <SlidingTabs.Root
            value={props.category}
            onChange={(value) => {
              if (isFilterCategory(value) && value !== props.category) props.onCategoryChange(value);
            }}
          >
            <SlidingTabs.List aria-label={t("app.gameStudio.exploreCategoryLabel")}>
              <For each={CATEGORY_OPTIONS}>
                {(option) => <SlidingTabs.Trigger value={option.id}>{t(option.labelKey)}</SlidingTabs.Trigger>}
              </For>
            </SlidingTabs.List>
          </SlidingTabs.Root>

          <div class="studio-explore-controls">
            <div class="studio-explore-search-box" data-has-query={props.query.length > 0 ? "" : undefined}>
              <Search aria-hidden="true" />
              <Input
                type="search"
                size="md"
                aria-label={t("app.gameStudio.exploreSearchLabel")}
                placeholder={t("app.gameStudio.exploreSearch")}
                value={props.query}
                onValueChange={props.onQueryChange}
              />
              <Show when={props.query.length > 0}>
                <IconButton
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  class="studio-explore-search-clear"
                  label={t("workflow.runs.searchClear")}
                  onClick={() => props.onQueryChange("")}
                >
                  <X aria-hidden="true" />
                </IconButton>
              </Show>
            </div>

            <Select<ExploreSortOption>
              options={SORT_OPTIONS}
              optionValue="id"
              optionTextValue={(option) => t(option.labelKey)}
              value={currentSort() ?? null}
              onChange={(next) => {
                if (next && next.id !== props.sort) props.onSortChange(next.id);
              }}
              itemComponent={(item) => <SelectItem item={item.item}>{t(item.item.rawValue.labelKey)}</SelectItem>}
              class="studio-explore-sort"
            >
              <SelectTrigger size="md" aria-label={t("app.gameStudio.exploreSortLabel")}>
                <SelectValue<ExploreSortOption>>{(state) => t(state.selectedOption().labelKey)}</SelectValue>
              </SelectTrigger>
              <SelectContent />
            </Select>
          </div>
        </div>

        <div ref={setScrollElement} class="studio-explore-scroll">
          <Show when={hasInlineError()}>
            <div class="studio-explore-error-strip" role="alert">
              <Text as="p" variant="body-sm" tone="secondary">
                {props.error || t("app.gameStudio.exploreLoadFailed")}
              </Text>
              <Show when={props.onRetry}>
                <Button type="button" variant="outline" size="xs" onClick={() => props.onRetry?.()}>
                  {t("common.retry")}
                </Button>
              </Show>
            </div>
          </Show>

          <div ref={setWallElement} class="studio-explore-content">
            <Show when={isInitialLoading()}>
              <ExploreSkeletonWall columns={columnCount()} />
            </Show>

            <Show when={isEmptyError()}>
              <div class="studio-explore-empty" role="alert">
                <Text as="p" variant="body-sm" tone="secondary">
                  {props.error || t("app.gameStudio.exploreLoadFailed")}
                </Text>
                <Show when={props.onRetry}>
                  <Button type="button" variant="outline" size="sm" onClick={() => props.onRetry?.()}>
                    {t("common.retry")}
                  </Button>
                </Show>
              </div>
            </Show>

            <Show when={isEmptyCatalog()}>
              <div class="studio-explore-empty" role="status">
                <Heading as="h2" size="sm">
                  {t("app.gameStudio.exploreEmptyTitle")}
                </Heading>
                <Text as="p" variant="body-sm" tone="muted">
                  {t("app.gameStudio.exploreEmptyBody")}
                </Text>
                <Show when={props.onNewApp}>
                  <Button type="button" size="sm" onClick={() => props.onNewApp?.()}>
                    <Plus aria-hidden="true" />
                    {t("app.gameStudio.newProject")}
                  </Button>
                </Show>
              </div>
            </Show>

            <Show when={isEmptyFiltered()}>
              <div class="studio-explore-empty" role="status">
                <Heading as="h2" size="sm">
                  {t("app.gameStudio.exploreNoMatchesTitle")}
                </Heading>
                <Text as="p" variant="body-sm" tone="muted">
                  {t("app.gameStudio.exploreNoMatchesBody")}
                </Text>
                <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                  {t("app.gameStudio.exploreClearFilters")}
                </Button>
              </div>
            </Show>

            <Show when={showSpotlight()}>
              <section class="studio-explore-spotlight" aria-label={t("app.gameStudio.exploreSpotlight")}>
                <For each={spotlightApps()} keyed={(item) => item.id}>
                  {(item) => (
                    <SpotlightCard
                      app={item()}
                      remixing={props.remixingId === item().id}
                      canRemix={canRemix()}
                      onInspect={play}
                      onRemix={props.onRemix}
                    />
                  )}
                </For>
              </section>
            </Show>

            <Show when={!isInitialLoading() && masonryItems().length > 0}>
              <div class="studio-explore-masonry" data-columns={String(columnCount())}>
                <For each={columnIndices()}>
                  {(colIndex) => (
                    <div class="studio-explore-masonry-col">
                      <For each={distributedColumns()[colIndex] ?? []} keyed={(app) => app.id}>
                        {(app) => (
                          <MasonryPin
                            app={app()}
                            selected={inspectedId() === app().id}
                            remixing={props.remixingId === app().id}
                            canRemix={canRemix()}
                            onInspect={play}
                            onRemix={props.onRemix}
                          />
                        )}
                      </For>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            <Show when={showLoadMore()}>
              <div ref={setFooterElement} class="studio-explore-footer">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={loadingMore()}
                  disabled={loadingMore()}
                  onClick={() => props.onLoadMore?.()}
                >
                  {t("app.gameStudio.exploreLoadMore")}
                </Button>
              </div>
            </Show>
          </div>
        </div>
      </div>

      <Show when={openedId()} keyed>
        {(_id) => (
          <Show when={inspectedApp()}>
            {(app) => (
              <StudioExploreDrawer
                app={app()}
                remixing={drawerRemixing()}
                canRemix={canRemix()}
                allowLocalSites={props.allowLocalSites}
                onClose={closeDrawer}
                onRemix={props.onRemix}
                onOpenExternal={props.onOpenExternal}
              />
            )}
          </Show>
        )}
      </Show>
    </section>
  );
}
