import {
  STUDIO_EXPLORE_DEFAULT_LIMIT,
  STUDIO_EXPLORE_QUERY_LIMIT,
  type StudioExploreApp,
  type StudioExploreListInput,
  type StudioExploreListResult,
  type StudioExploreRecordRemixInput,
  type StudioExploreRecordRemixResult,
  type StudioExploreSort,
} from "@openbot/contracts/studio-explore";
import { StudioExplore, type StudioExploreFilterCategory } from "@openbot/ui/features/game-studio/StudioExplore";
import { useText } from "@openbot/ui/text";
import { createEffect, createSignal, createStore, onCleanup, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { createScopeGuard } from "../../scope-lifetime";

const SEARCH_DEBOUNCE_MS = 220;

export function GameStudioExplorePanel(props: {
  active: boolean;
  refreshVersion: number;
  canRemix: boolean;
  allowLocalSites: boolean;
  list: (input: StudioExploreListInput) => Promise<StudioExploreListResult>;
  recordRemix?: ((input: StudioExploreRecordRemixInput) => Promise<StudioExploreRecordRemixResult>) | undefined;
  onOpen: () => void;
  onPlay: (app: StudioExploreApp) => void;
  onRemixApp: (app: StudioExploreApp) => Promise<boolean>;
  onOpenExternal: (url: string) => void;
  onNewApp: () => void;
}) {
  const { t } = useText();
  const mounted = createScopeGuard();
  const [state, setState] = createStore<{
    items: StudioExploreApp[];
    nextCursor: string | null;
    loading: boolean;
    loadingMore: boolean;
    error: string | null;
    category: StudioExploreFilterCategory;
    query: string;
    debouncedQuery: string;
    sort: StudioExploreSort;
    remixingId: string | null;
  }>({
    items: [],
    nextCursor: null,
    loading: true,
    loadingMore: false,
    error: null,
    category: "all",
    query: "",
    debouncedQuery: "",
    sort: "trending",
    remixingId: null,
  });
  const [retryCount, setRetryCount] = createSignal(0);

  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    if (searchTimer !== undefined) clearTimeout(searchTimer);
  });

  function changeQuery(value: string) {
    setState((draft) => {
      draft.query = value;
    });
    if (searchTimer !== undefined) clearTimeout(searchTimer);
    if (!value.trim()) {
      setState((draft) => {
        draft.debouncedQuery = "";
      });
      return;
    }
    searchTimer = setTimeout(() => {
      searchTimer = undefined;
      if (!mounted()) return;
      setState((draft) => {
        draft.debouncedQuery = value.trim().slice(0, STUDIO_EXPLORE_QUERY_LIMIT);
      });
    }, SEARCH_DEBOUNCE_MS);
  }

  function changeCategory(category: StudioExploreFilterCategory) {
    setState((draft) => {
      draft.category = category;
    });
  }

  function changeSort(sort: StudioExploreSort) {
    setState((draft) => {
      draft.sort = sort;
    });
  }

  let requestSequence = 0;
  let lastLoadedKey: string | null = null;
  let openKey: string | null = null;
  let moreFailed = false;

  async function loadPage(cursor: string | undefined, append: boolean, requestKey: string) {
    const sequence = ++requestSequence;
    openKey = requestKey;
    moreFailed = false;
    setState((draft) => {
      if (append) draft.loadingMore = true;
      else draft.loading = true;
      draft.error = null;
    });
    const input: StudioExploreListInput = {
      ...(state.debouncedQuery ? { query: state.debouncedQuery } : {}),
      ...(state.category !== "all" ? { category: state.category } : {}),
      sort: state.sort,
      ...(cursor ? { cursor } : {}),
      limit: STUDIO_EXPLORE_DEFAULT_LIMIT,
    };
    try {
      const result = await props.list(input);
      if (!mounted() || sequence !== requestSequence) return;
      lastLoadedKey = requestKey;
      setState((draft) => {
        if (append) {
          const seen = new Set(draft.items.map((item) => item.id));
          draft.items = [...draft.items, ...result.items.filter((item) => !seen.has(item.id))];
        } else {
          draft.items = result.items;
        }
        draft.nextCursor = result.nextCursor;
        draft.loading = false;
        draft.loadingMore = false;
        draft.error = null;
      });
    } catch {
      if (!mounted() || sequence !== requestSequence) return;
      const message = t("app.gameStudio.exploreLoadFailed");
      moreFailed = append;
      setState((draft) => {
        draft.loading = false;
        draft.loadingMore = false;
        draft.error = message;
      });
    }
  }

  createEffect(
    () => props.active,
    (active) => {
      if (active) untrack(() => props.onOpen());
    },
  );

  createEffect(
    () => ({
      active: props.active,
      key: `${state.debouncedQuery}\0${state.category}\0${state.sort}\0${props.refreshVersion}\0${retryCount()}`,
    }),
    ({ active, key }) => {
      if (!active) return;
      if (key === lastLoadedKey) {
        if (openKey !== key) keepLoadedPage(key);
        return;
      }
      void untrack(() => loadPage(undefined, false, key));
    },
  );

  function keepLoadedPage(key: string) {
    requestSequence += 1;
    openKey = key;
    moreFailed = false;
    setState((draft) => {
      draft.loading = false;
      draft.loadingMore = false;
      draft.error = null;
    });
  }

  function retry() {
    if (moreFailed) loadMore();
    else setRetryCount((count) => count + 1);
  }

  function loadMore() {
    if (state.loading || state.loadingMore || !state.nextCursor) return;
    if (lastLoadedKey === null || openKey !== lastLoadedKey) return;
    void loadPage(state.nextCursor, true, lastLoadedKey);
  }

  async function remix(app: StudioExploreApp) {
    if (state.remixingId !== null) return;
    if (!props.canRemix) {
      actionToast.warning(t("app.gameStudio.exploreRemixUnavailable"));
      return;
    }
    if (!app.allowsRemix) {
      actionToast.warning(t("app.gameStudio.exploreRemixOff"));
      return;
    }
    const record = props.recordRemix;
    setState((draft) => {
      draft.remixingId = app.id;
    });
    try {
      const copied = await props.onRemixApp(app);
      if (!copied) return;
      if (mounted())
        setState((draft) => {
          const target = draft.items.find((item) => item.id === app.id);
          if (target) target.remixes += 1;
        });
      if (record) {
        void record({ appId: app.id, receiptId: crypto.randomUUID() })
          .then((result) => {
            if (!mounted() || !result.ok || result.remixes === undefined) return;
            const latest = result.remixes;
            setState((draft) => {
              const target = draft.items.find((item) => item.id === app.id);
              if (target) target.remixes = latest;
            });
          })
          .catch(() => undefined);
      }
    } finally {
      if (mounted()) {
        setState((draft) => {
          if (draft.remixingId === app.id) draft.remixingId = null;
        });
      }
    }
  }

  return (
    <StudioExplore
      active={props.active}
      items={state.items}
      category={state.category}
      query={state.query}
      sort={state.sort}
      loading={state.loading}
      loadingMore={state.loadingMore}
      hasMore={state.nextCursor !== null}
      error={state.error}
      remixingId={state.remixingId}
      canRemix={props.canRemix}
      allowLocalSites={props.allowLocalSites}
      onCategoryChange={changeCategory}
      onQueryChange={changeQuery}
      onSortChange={changeSort}
      onPlay={props.onPlay}
      onRemix={(app) => void remix(app)}
      onLoadMore={loadMore}
      onRetry={retry}
      onOpenExternal={props.onOpenExternal}
      onNewApp={props.onNewApp}
    />
  );
}
