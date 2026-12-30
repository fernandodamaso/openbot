import { Badge, SlidingTabs } from "@openbot/ui";
import { createEffect, createSignal, For, type ParentProps, Show } from "solid-js";
import { useText } from "../../text";
import { prefersReducedMotion } from "../../utils";
import { useSidebarScope } from "./sidebar-scope";
import { SIDEBAR_ALL_TAB_ID, SIDEBAR_UNREAD_TAB_ID, type SidebarTab } from "./sidebar-tabs";

const TAB_SCROLL_MARGIN = 16;

function revealSelectedTab(scroller: HTMLElement) {
  const selected = scroller.querySelector<HTMLElement>('[aria-selected="true"]');
  if (!selected) return;
  const view = scroller.getBoundingClientRect();
  const tab = selected.getBoundingClientRect();
  const left = tab.left - view.left - TAB_SCROLL_MARGIN;
  const right = tab.right - view.right + TAB_SCROLL_MARGIN;
  const behavior = prefersReducedMotion() || selected.matches(":focus-visible") ? "instant" : "smooth";
  if (left < 0) scroller.scrollBy({ left, behavior });
  else if (right > 0) scroller.scrollBy({ left: right, behavior });
}

function scrollTabsWithWheel(event: WheelEvent) {
  const scroller = event.currentTarget;
  if (!(scroller instanceof HTMLElement) || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  if (scroller.scrollWidth <= scroller.clientWidth) return;
  event.preventDefault();
  scroller.scrollLeft += scroller.matches(":dir(rtl)") ? -event.deltaY : event.deltaY;
}

function SidebarTabTrigger(props: { tab: SidebarTab }) {
  const { sidebarTabs, props: sidebar } = useSidebarScope();
  const { t } = useText();
  const unread = () => sidebarTabs.tabUnreadCount(props.tab);
  const name = () => {
    if (props.tab.id === SIDEBAR_ALL_TAB_ID) return t("sidebar.tabs.all");
    if (props.tab.id === SIDEBAR_UNREAD_TAB_ID) return t("sidebar.filter.unread");
    return props.tab.folder?.name ?? t("sidebar.section.unassigned");
  };
  return (
    <SlidingTabs.Trigger value={props.tab.id} class="sidebar-tab" tabindex={sidebar.compact ? -1 : undefined}>
      <span class="sidebar-tab-name">{name()}</span>
      <Show when={unread() > 0}>
        <Badge variant="secondary" class="sidebar-tab-count" aria-hidden="true">
          {unread()}
        </Badge>
        <span class="sr-only">{t("sidebar.folder.unread", { count: unread() })}</span>
      </Show>
    </SlidingTabs.Trigger>
  );
}

function SidebarTabStrip() {
  const { props, sidebarTabs } = useSidebarScope();
  const { t } = useText();
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const [hiddenStart, setHiddenStart] = createSignal(false);
  const [hiddenEnd, setHiddenEnd] = createSignal(false);
  const measureEdges = () => {
    const element = scroller();
    if (!element) return;
    const overflow = element.scrollWidth - element.clientWidth;
    const offset = Math.abs(element.scrollLeft);
    setHiddenStart(offset > 1);
    setHiddenEnd(offset < overflow - 1);
  };
  createEffect(scroller, (element) => {
    if (!element) return;
    const observer = new ResizeObserver(measureEdges);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => {
      observer.disconnect();
    };
  });
  createEffect(
    () => [scroller(), sidebarTabs.activeTab()?.id, sidebarTabs.tabs().length] as const,
    ([element]) => {
      if (!element) return;
      const frame = requestAnimationFrame(() => {
        revealSelectedTab(element);
      });
      return () => {
        cancelAnimationFrame(frame);
      };
    },
  );
  return (
    <div class="sidebar-tabs" aria-hidden={props.compact ? "true" : undefined}>
      <div
        ref={setScroller}
        class={[
          "sidebar-tabs-scroll",
          { "sidebar-tabs-hidden-start": hiddenStart() },
          { "sidebar-tabs-hidden-end": hiddenEnd() },
        ]}
        onScroll={measureEdges}
        onWheel={scrollTabsWithWheel}
      >
        <SlidingTabs.List class="sidebar-tabs-list" aria-label={t("sidebar.tabs.label")}>
          <For each={sidebarTabs.tabs()}>{(tab) => <SidebarTabTrigger tab={tab} />}</For>
        </SlidingTabs.List>
      </div>
    </div>
  );
}

export function SidebarTabs(props: ParentProps) {
  const { sidebarTabs } = useSidebarScope();
  const activeTabId = () => sidebarTabs.activeTab()?.id ?? SIDEBAR_ALL_TAB_ID;
  return (
    <Show when={sidebarTabs.tabsShown()} fallback={props.children}>
      <SlidingTabs.Root class="sidebar-tabs-root" value={activeTabId()} onChange={sidebarTabs.selectTab}>
        <SidebarTabStrip />
        <SlidingTabs.Panel value={activeTabId()} class="sidebar-tab-panel">
          {props.children}
        </SlidingTabs.Panel>
      </SlidingTabs.Root>
    </Show>
  );
}
