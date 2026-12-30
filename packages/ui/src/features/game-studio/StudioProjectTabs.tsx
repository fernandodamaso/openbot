import {
  Button,
  buttonVariants,
  ContextMenu,
  DomCollectionContext,
  Globe2,
  Pencil,
  PencilLine,
  Tabs,
  Trash2,
  useDomCollectionContext,
  X,
} from "@openbot/ui";
import { createEffect, createMemo, createSignal, For, flush, onSettled, Show } from "solid-js";
import { createPointerDrag } from "../../components/createPointerDrag";
import { createTabRow } from "../../components/createTabRow";
import { useText } from "../../text";
import { TabCloseMenu } from "../conversation/threads/TabCloseMenu";
import { StudioAppIcon } from "./StudioAppIcon";

type TabId = string | null;

export interface StudioTabsProps {
  projects: readonly { id: string; name: string }[];
  tabs: readonly TabId[];
  selected: TabId;
  current: string | undefined;
  mounted: readonly TabId[];
  sending: boolean;
  onExplore?: (() => void) | undefined;
  onSelect: (id: TabId) => void;
  onCloseTabs: (ids: readonly TabId[]) => void;
  onMoveTab: (id: TabId, target: TabId) => void;
  onRenameTab?: ((id: string) => void) | undefined;
  onDeleteTab?: ((id: string) => void) | undefined;
}

export const STUDIO_EXPLORE_TAB = "explore";

export const studioTabKey = (id: TabId) => (id === null ? "new" : `project-${id}`);

export const studioPanelId = (key: string) => `studio-panel-${key}`;

export function StudioProjectTabs(props: StudioTabsProps) {
  const { t } = useText();
  const tabCollection = useDomCollectionContext();
  let list: HTMLDivElement | undefined;
  let dragging: { id: TabId; x: number; top: number; delta: number; frame: number } | undefined;
  const [drop, setDrop] = createSignal<{ id: TabId; side: "start" | "end" }>();
  const names = createMemo(() => new Map(props.projects.map((project) => [project.id, project.name])));
  const selectedTab = () => list?.querySelector<HTMLElement>('.side-panel-tab-select[aria-selected="true"]');
  const reveal = () => selectedTab()?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
  let listWidth = 0;
  const tabRow = createTabRow({
    list: () => list,
    tabs: (element) => [...element.querySelectorAll<HTMLElement>(".studio-tab")],
    key: (tab) => tab.dataset.tabId ?? "",
    measured() {
      if (!list || list.clientWidth === listWidth) return;
      listWidth = list.clientWidth;
      reveal();
    },
  });
  const fadeStart = () => (tabRow.row.fadeStart ? "" : undefined);
  const fadeEnd = () => (tabRow.row.fadeEnd ? "" : undefined);
  onSettled(() => {
    if (!list) return;
    const unbind = tabRow.bind(list);
    return () => {
      cancelDrag();
      unbind();
    };
  });
  createEffect(
    () => [props.current, ...props.tabs],
    () => {
      tabRow.measure();
      const frame = requestAnimationFrame(reveal);
      return () => cancelAnimationFrame(frame);
    },
  );

  const hasApp = () => props.tabs.some((id) => id !== null);
  const canCloseNew = () => !props.sending && (hasApp() || props.current === STUDIO_EXPLORE_TAB);
  function close(ids: readonly TabId[]) {
    const closing = canCloseNew() ? ids : ids.filter((id) => id !== null);
    if (!closing.length) return;
    props.onCloseTabs(closing);
    requestAnimationFrame(() => {
      if (list?.isConnected && document.activeElement === document.body) selectedTab()?.focus();
    });
  }
  const order = () => [...(props.onExplore ? [STUDIO_EXPLORE_TAB] : []), ...props.tabs.map(studioTabKey)];
  const focusable = () => props.current ?? order()[0];
  const focus = (key: string) =>
    tabRow.tab(key)?.querySelector<HTMLElement>("[role=tab]")?.focus({ preventScroll: true });
  function select(id: TabId) {
    props.onSelect(id);
    focus(studioTabKey(id));
  }
  function selectKey(key: string | undefined) {
    if (key === undefined) return;
    if (key === STUDIO_EXPLORE_TAB) props.onExplore?.();
    else {
      const id = props.tabs.find((tab) => studioTabKey(tab) === key);
      if (id !== undefined) props.onSelect(id);
    }
    focus(key);
  }
  function selectByKey(event: KeyboardEvent, from: string) {
    const keys = order();
    if (event.key === "Enter" || event.key === " ") selectKey(from);
    else if (event.key === "Home") selectKey(keys[0]);
    else if (event.key === "End") selectKey(keys[keys.length - 1]);
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      selectKey(keys[(keys.indexOf(from) + step(event) + keys.length) % keys.length]);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
  const step = (event: KeyboardEvent) => (event.key === "ArrowRight" ? 1 : -1);
  function move(id: TabId, target: TabId) {
    if (!props.tabs.includes(id)) return;
    props.onMoveTab(id, target);
    props.onSelect(id);
    requestAnimationFrame(() => {
      if (list?.isConnected && props.selected === id) selectedTab()?.focus({ preventScroll: true });
    });
  }
  function findDrop(time: number): TabId | undefined {
    if (!dragging || !list) return;
    const x = dragging.x + dragging.delta;
    tabRow.scrollAtEdge(x, time);
    const { left, right } = list.getBoundingClientRect();
    const hit = document.elementFromPoint(Math.max(left + 1, Math.min(x, right - 1)), dragging.top);
    const key = hit?.closest<HTMLElement>(".studio-tab")?.dataset.tabId;
    const target = props.tabs.find((id) => studioTabKey(id) === key);
    if (target === undefined || target === dragging.id) {
      setDrop(undefined);
      return;
    }
    if (drop()?.id !== target) {
      setDrop({ id: target, side: props.tabs.indexOf(dragging.id) < props.tabs.indexOf(target) ? "end" : "start" });
    }
    return target;
  }
  function scrollDuringDrag(time: number) {
    if (!dragging) return;
    findDrop(time);
    dragging.frame = requestAnimationFrame(scrollDuringDrag);
  }
  function onDragKey(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    cancelDrag();
  }
  const pointer = createPointerDrag({
    axis: "x",
    rootClass: "studio-moving-tab",
    onStart: () => window.addEventListener("keydown", onDragKey, true),
    onMove: (delta) => {
      if (!dragging || (!dragging.frame && Math.abs(delta) < 5)) return;
      dragging.delta = delta;
      if (!dragging.frame) scrollDuringDrag(performance.now());
    },
    onEnd: (delta) => {
      window.removeEventListener("keydown", onDragKey, true);
      if (!dragging) return;
      if (dragging.frame) {
        cancelAnimationFrame(dragging.frame);
        dragging.delta = delta;
        const target = findDrop(performance.now());
        if (target !== undefined) move(dragging.id, target);
      }
      dragging = undefined;
      setDrop(undefined);
    },
  });
  function cancelDrag() {
    if (dragging) cancelAnimationFrame(dragging.frame);
    dragging = undefined;
    setDrop(undefined);
    pointer.cancel();
  }
  function startDrag(event: PointerEvent, id: TabId) {
    if (event.button !== 0 || !event.isPrimary || event.pointerType === "touch") return;
    dragging = { id, x: event.clientX, top: event.clientY, delta: 0, frame: 0 };
    pointer.begin(event);
  }
  const exploring = () => props.current === STUDIO_EXPLORE_TAB;
  const exploreMark = () => (exploring() ? "" : undefined);
  const exploreTabIndex = () => (focusable() === STUDIO_EXPLORE_TAB ? 0 : -1);
  const explorePanel = () => (exploring() ? studioPanelId(STUDIO_EXPLORE_TAB) : undefined);
  return (
    <Tabs.List
      ref={list}
      class="studio-tab-list panel-tab-row no-drag"
      dir="ltr"
      aria-label={t("app.gameStudio.projects")}
      data-fade-start={fadeStart()}
      data-fade-end={fadeEnd()}
      onFocusIn={() => flush()}
    >
      <Show when={props.onExplore}>
        <div
          role="presentation"
          class="side-panel-tab studio-tab studio-explore-tab"
          data-tab-id={STUDIO_EXPLORE_TAB}
          data-selected={exploreMark()}
        >
          <Tabs.Trigger
            as="button"
            value={STUDIO_EXPLORE_TAB}
            class={buttonVariants({ variant: "ghost", class: "side-panel-tab-select" })}
            tabindex={exploreTabIndex()}
            aria-controls={explorePanel()}
            onKeyDown={(event: KeyboardEvent) => {
              if (!event.ctrlKey && !event.metaKey && !event.isComposing) selectByKey(event, STUDIO_EXPLORE_TAB);
            }}
            onClick={() => selectKey(STUDIO_EXPLORE_TAB)}
          >
            <Globe2 class="studio-explore-icon" aria-hidden="true" />
            <span class="side-panel-tab-label">{t("app.gameStudio.explore")}</span>
          </Tabs.Trigger>
        </div>
      </Show>
      <For each={props.tabs}>
        {(id, index) => {
          const selectedMark = () => (props.current === key ? "" : undefined);
          const name = () =>
            id === null ? t("app.gameStudio.newProject") : (names().get(id) ?? t("app.gameStudio.myGame"));
          const title = () => t("browser.tab.closeNamed", { name: name() });
          const key = studioTabKey(id);
          const left = () => props.tabs.slice(0, index());
          const right = () => props.tabs.slice(index() + 1);
          const others = () => props.tabs.filter((other) => other !== id);
          const canClose = () => id !== null || canCloseNew();
          const tabIndex = () => (focusable() === key ? 0 : -1);
          const panel = () => (props.mounted.includes(id) ? studioPanelId(key) : undefined);
          const onKey = (event: KeyboardEvent) => {
            if (event.ctrlKey || event.metaKey || event.isComposing) return;
            if (event.key === "Delete" || event.key === "Backspace") {
              event.preventDefault();
              event.stopPropagation();
              close([id]);
            } else if (event.altKey && event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
              event.preventDefault();
              event.stopPropagation();
              const target = props.tabs[index() + step(event)];
              if (target !== undefined) move(id, target);
            } else selectByKey(event, key);
          };
          const dropSide = () => (drop()?.id === id ? drop()?.side : undefined);
          return (
            <ContextMenu.Root modal={false}>
              <ContextMenu.Trigger
                role="presentation"
                class="side-panel-tab studio-tab"
                data-tab-id={key}
                data-selected={selectedMark()}
                data-drop={dropSide()}
                onAuxClick={(event: MouseEvent) => {
                  if (event.button !== 1) return;
                  event.preventDefault();
                  close([id]);
                }}
              >
                <DomCollectionContext value={tabCollection}>
                  <Tabs.Trigger
                    as="button"
                    value={key}
                    class={buttonVariants({ variant: "ghost", class: "side-panel-tab-select" })}
                    title={name()}
                    aria-label={name()}
                    tabindex={tabIndex()}
                    aria-controls={panel()}
                    aria-keyshortcuts="Delete Backspace"
                    onPointerDown={(event: PointerEvent) => startDrag(event, id)}
                    onKeyDown={onKey}
                    onClick={() => select(id)}
                  >
                    <span class="side-panel-tab-label" dir="auto">
                      {name()}
                    </span>
                  </Tabs.Trigger>
                </DomCollectionContext>
                <Button
                  type="button"
                  variant="ghost"
                  class="side-panel-tab-close studio-tab-close"
                  title={title()}
                  tabindex={-1}
                  aria-hidden="true"
                  disabled={!canClose()}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => close([id])}
                >
                  <span class="side-panel-tab-icon">
                    <Show when={id === null} fallback={<StudioAppIcon id={id ?? ""} name={name()} />}>
                      <PencilLine aria-hidden="true" />
                    </Show>
                  </span>
                  <X class="side-panel-tab-x" aria-hidden="true" />
                </Button>
              </ContextMenu.Trigger>
              <ContextMenu.Portal>
                <ContextMenu.Content class="ui-action-menu studio-tab-menu" aria-label={name()}>
                  <Show when={id !== null && props.onRenameTab}>
                    <ContextMenu.Item onSelectAfterClose={() => id !== null && props.onRenameTab?.(id)}>
                      <Pencil class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("common.rename")}</span>
                    </ContextMenu.Item>
                  </Show>
                  <Show when={id !== null && props.onDeleteTab}>
                    <ContextMenu.Item
                      class="ui-action-menu-danger"
                      onSelectAfterClose={() => id !== null && props.onDeleteTab?.(id)}
                    >
                      <Trash2 class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("common.delete")}</span>
                    </ContextMenu.Item>
                  </Show>
                  <Show when={id !== null && (props.onRenameTab || props.onDeleteTab)}>
                    <ContextMenu.Separator />
                  </Show>
                  <TabCloseMenu
                    nested={false}
                    onClose={() => close([id])}
                    onCloseOthers={() => close(others())}
                    onCloseLeft={() => close(left())}
                    onCloseRight={() => close(right())}
                    hasOthers={others().length > 0}
                    hasLeft={index() > 0}
                    hasRight={index() < props.tabs.length - 1}
                  />
                </ContextMenu.Content>
              </ContextMenu.Portal>
            </ContextMenu.Root>
          );
        }}
      </For>
    </Tabs.List>
  );
}
