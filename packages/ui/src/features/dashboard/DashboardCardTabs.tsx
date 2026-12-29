import { dashboardTabView } from "@openbot/contracts/dashboard-page-document";
import {
  DASHBOARD_LIMITS,
  type DashboardCard,
  type DashboardCardTab,
  type DashboardPageSummary,
} from "@openbot/contracts/ipc";
import {
  ArrowDown,
  ArrowUp,
  Button,
  buttonVariants,
  Check,
  ChevronRight,
  DropdownMenu,
  Ellipsis,
  FolderInput,
  Input,
  LayoutDashboard,
  PencilLine,
  Plus,
  RefreshCw,
  Trash2,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { DashboardPageGlyph } from "./DashboardPageIcon";
import { DashboardSearchBar } from "./DashboardSearch";
import { playIconMotion } from "./dashboard-motion";

const OVERVIEW_VALUE = "";

export interface DashboardCardTabsControl {
  tabs: readonly DashboardCardTab[];
  onAdd: (name: string, cardId?: string) => string;
  onRename: (tabId: string, name: string) => void;
  onMove: (tabId: string, beforeTabId: string | null) => void;
  onRemove: (tabId: string) => void;
  onPlace: (cardId: string, tabId: string | null) => void;
}

export interface DashboardSideProps {
  control: DashboardCardTabsControl;
  cards: readonly DashboardCard[];
  pages: readonly DashboardPageSummary[];
  mainPageId: string | null;
  activeView: string;
  renaming: string | null;
  onRenaming: (tabId: string | null) => void;
  dropTab: string | null;
  canChangeTab: (tabId: string) => boolean;
  onSelect: (view: string) => void;
  onNewTab: () => void;
  onSearch: () => void;
}

export function dashboardTabUnder(element: Element | null): string | undefined {
  return element?.closest<HTMLElement>("[data-dashboard-tab]")?.dataset.dashboardTab;
}

export function dashboardTabOf(value: string): string | null {
  return value === OVERVIEW_VALUE ? null : value;
}

function showsOverview(props: Pick<DashboardSideProps, "cards" | "control">): boolean {
  return props.cards.length > 0 || props.control.tabs.length > 0;
}

function TabNameField(props: {
  tab: DashboardCardTab;
  class?: string | undefined;
  onDone: (name: string | null) => void;
}) {
  const { t } = useText();
  const [name, setName] = createSignal(untrack(() => props.tab.name));
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    const next = name().trim();
    props.onDone(save && next !== "" && next !== props.tab.name ? next : null);
  };
  return (
    <Input
      size="sm"
      dir="auto"
      class={props.class ?? ""}
      aria-label={t("dashboard.cardTabs.name")}
      maxlength={DASHBOARD_LIMITS.tabName}
      value={name()}
      onValueChange={setName}
      ref={(element) =>
        requestAnimationFrame(() => {
          element.focus();
          element.select();
        })
      }
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") finish(true);
        else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(false);
        }
      }}
    />
  );
}

function TabMenuItems(props: { side: DashboardSideProps; tab: DashboardCardTab }) {
  const { t } = useText();
  const tabs = () => props.side.control.tabs;
  const index = () => tabs().findIndex((tab) => tab.id === props.tab.id);
  const last = () => index() === tabs().length - 1;
  return (
    <>
      <DropdownMenu.Item onSelectAfterClose={() => props.side.onRenaming(props.tab.id)}>
        <PencilLine class="size-4" aria-hidden="true" />
        <span>{t("common.rename")}</span>
      </DropdownMenu.Item>
      <DropdownMenu.Item
        disabled={index() <= 0}
        onSelect={() => props.side.control.onMove(props.tab.id, tabs()[index() - 1]?.id ?? null)}
      >
        <ArrowUp class="size-4" aria-hidden="true" />
        <span>{t("dashboard.cardTabs.moveUp")}</span>
      </DropdownMenu.Item>
      <DropdownMenu.Item
        disabled={last()}
        onSelect={() => props.side.control.onMove(props.tab.id, tabs()[index() + 2]?.id ?? null)}
      >
        <ArrowDown class="size-4" aria-hidden="true" />
        <span>{t("dashboard.cardTabs.moveDown")}</span>
      </DropdownMenu.Item>
      <DropdownMenu.Separator />
      <DropdownMenu.Item class="ui-action-menu-danger" onSelect={() => props.side.control.onRemove(props.tab.id)}>
        <Trash2 class="size-4" aria-hidden="true" />
        <span>{t("common.delete")}</span>
      </DropdownMenu.Item>
    </>
  );
}

export function PageMarks(props: { page: DashboardPageSummary; mainPageId: string | null }) {
  const { t } = useText();
  return (
    <>
      <Show when={props.page.nextRefreshAt}>
        <RefreshCw class="dashboard-switcher-live" aria-label={t("dashboard.switcher.live")} />
      </Show>
      <Show when={props.page.id === props.mainPageId}>
        <span class="dashboard-switcher-badge">{t("dashboard.switcher.main")}</span>
      </Show>
    </>
  );
}

function SideRow(props: {
  title: string;
  icon: JSX.Element;
  current: boolean;
  tab?: string | undefined;
  count?: number | undefined;
  dropping?: boolean | undefined;
  onSelect: () => void;
  onRename?: (() => void) | undefined;
  actions?: JSX.Element;
  marks?: JSX.Element;
}) {
  const { format } = useText();
  const current = () => (props.current ? "page" : undefined);
  const counted = () => (props.count === undefined ? undefined : "");
  const drop = () => (props.dropping ? "into" : undefined);
  let row: HTMLDivElement | undefined;
  let shown = untrack(() => props.current);
  createEffect(
    () => props.current,
    (selected) => {
      if (selected && !shown && row) playIconMotion(row);
      shown = selected;
    },
  );
  return (
    <div
      ref={row}
      class="library-row"
      onPointerEnter={(event) => playIconMotion(event.currentTarget)}
      data-dashboard-tab={props.tab}
      data-count={counted()}
      data-drop={drop()}
    >
      <Button
        variant="ghost"
        class="library-row-main"
        aria-current={current()}
        title={props.title}
        onClick={() => props.onSelect()}
        onDblClick={() => props.onRename?.()}
        onKeyDown={(event) => {
          if (event.key !== "F2" || !props.onRename) return;
          event.preventDefault();
          props.onRename();
        }}
      >
        <span class="library-row-icon">{props.icon}</span>
        <span class="library-truncate" dir="auto">
          {props.title}
        </span>
        {props.marks}
      </Button>
      <Show when={props.count !== undefined}>
        <span class="library-row-count" aria-hidden="true">
          {format.number(props.count ?? 0)}
        </span>
      </Show>
      <Show when={props.actions}>
        <span class="library-row-actions">{props.actions}</span>
      </Show>
    </div>
  );
}

function CardTabRow(props: { side: DashboardSideProps; tab: DashboardCardTab }) {
  const { t } = useText();
  const count = () => props.side.cards.filter((card) => card.tabId === props.tab.id).length;
  const changeable = () => props.side.canChangeTab(props.tab.id);
  const rename = () => (changeable() ? () => props.side.onRenaming(props.tab.id) : undefined);
  const finish = (name: string | null) => {
    if (name !== null) props.side.control.onRename(props.tab.id, name);
    props.side.onRenaming(null);
  };
  return (
    <Show
      when={props.side.renaming !== props.tab.id}
      fallback={
        <div class="library-row">
          <div class="library-row-edit">
            <span class="library-row-icon">
              <LayoutDashboard aria-hidden="true" />
            </span>
            <TabNameField tab={props.tab} class="library-row-input" onDone={finish} />
          </div>
        </div>
      }
    >
      <SideRow
        title={props.tab.name}
        icon={<LayoutDashboard aria-hidden="true" />}
        tab={props.tab.id}
        count={count()}
        dropping={props.side.dropTab === props.tab.id}
        current={props.side.activeView === dashboardTabView(props.tab.id)}
        onSelect={() => props.side.onSelect(dashboardTabView(props.tab.id))}
        onRename={rename()}
        actions={
          <Show when={changeable()}>
            <DropdownMenu.Root placement="bottom-end" gutter={4}>
              <DropdownMenu.Trigger
                class={buttonVariants({ variant: "ghost", size: "icon-xs", class: "library-row-action" })}
                aria-label={t("dashboard.card.options", { title: props.tab.name })}
              >
                <Ellipsis aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content aria-label={t("dashboard.card.options", { title: props.tab.name })}>
                  <TabMenuItems side={props.side} tab={props.tab} />
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </Show>
        }
      />
    </Show>
  );
}

function SelectedPill(props: { side: DashboardSideProps }) {
  let pill: HTMLSpanElement | undefined;
  const place = (slides: boolean) => {
    const list = pill?.parentElement;
    if (!pill || !list) return;
    const row = list.querySelector<HTMLElement>('.library-row-main[aria-current="page"]');
    const box = row?.getBoundingClientRect();
    if (!box?.height) {
      pill.hidden = true;
      return;
    }
    const wasHidden = pill.hidden === true;
    pill.hidden = false;
    pill.toggleAttribute("data-still", wasHidden || !slides);
    pill.style.height = `${box.height}px`;
    pill.style.transform = `translateY(${box.top - list.getBoundingClientRect().top + list.scrollTop}px)`;
  };
  createEffect(
    () => [
      props.side.activeView,
      props.side.renaming,
      props.side.control.tabs.map((tab) => tab.id).join(" "),
      props.side.pages.map((page) => page.id).join(" "),
      showsOverview(props.side),
    ],
    () => place(true),
  );
  onSettled(() => {
    const list = pill?.parentElement;
    if (!list) return;
    const resize = new ResizeObserver(() => place(false));
    resize.observe(list);
    return () => resize.disconnect();
  });
  return <span ref={pill} class="dashboard-side-pill" aria-hidden="true" hidden />;
}

export function DashboardSideList(props: DashboardSideProps) {
  const { t } = useText();
  const overviewCount = () => props.cards.filter((card) => card.tabId === undefined).length;
  return (
    <nav class="library-side dashboard-side" aria-label={t("dashboard.page.title")}>
      <DashboardSearchBar onSearch={props.onSearch} onNewTab={props.onNewTab} />
      <div class="library-side-scroll">
        <SelectedPill side={props} />
        <section class="library-section" aria-label={t("dashboard.tabs.cards")}>
          <ul class="library-side-list">
            <Show when={showsOverview(props)}>
              <li>
                <SideRow
                  title={t("dashboard.cardTabs.overview")}
                  icon={<LayoutDashboard aria-hidden="true" />}
                  tab={OVERVIEW_VALUE}
                  count={overviewCount()}
                  dropping={props.dropTab === OVERVIEW_VALUE}
                  current={props.activeView === dashboardTabView(null)}
                  onSelect={() => props.onSelect(dashboardTabView(null))}
                />
              </li>
            </Show>
            <For each={props.control.tabs} keyed={(tab) => tab.id}>
              {(tab) => (
                <li>
                  <CardTabRow side={props} tab={tab()} />
                </li>
              )}
            </For>
          </ul>
        </section>
        <Show when={props.pages.length > 0}>
          <section class="library-section" aria-label={t("dashboard.cardTabs.pages")}>
            <header class="library-section-head">
              <h2 class="dashboard-side-title">{t("dashboard.cardTabs.pages")}</h2>
            </header>
            <ul class="library-side-list">
              <For each={props.pages} keyed={(page) => page.id}>
                {(page) => (
                  <li>
                    <SideRow
                      title={page().title}
                      icon={<DashboardPageGlyph icon={page().icon} />}
                      current={props.activeView === page().id}
                      onSelect={() => props.onSelect(page().id)}
                      marks={<PageMarks page={page()} mainPageId={props.mainPageId} />}
                    />
                  </li>
                )}
              </For>
            </ul>
          </section>
        </Show>
      </div>
    </nav>
  );
}

export function SwitcherItem(props: {
  title: string;
  icon: JSX.Element;
  open: boolean;
  onSelect: () => void;
  marks?: JSX.Element;
}) {
  return (
    <DropdownMenu.Item class="dashboard-switcher-item" onSelect={() => props.onSelect()}>
      <span class="dashboard-switcher-check" aria-hidden="true">
        <Show when={props.open}>
          <Check />
        </Show>
      </span>
      {props.icon}
      <span class="dashboard-switcher-name">{props.title}</span>
      {props.marks}
    </DropdownMenu.Item>
  );
}

export function DashboardViewsMenu(props: { side: DashboardSideProps; openViews: readonly string[] }) {
  const { t } = useText();
  const open = (view: string) => props.openViews.includes(view);
  const glyph = () => <LayoutDashboard class="dashboard-switcher-icon" aria-hidden="true" />;
  return (
    <DropdownMenu.Content class="dashboard-switcher-menu dashboard-views-menu" aria-label={t("dashboard.page.title")}>
      <Show when={showsOverview(props.side)}>
        <SwitcherItem
          title={t("dashboard.cardTabs.overview")}
          icon={glyph()}
          open={open(dashboardTabView(null))}
          onSelect={() => props.side.onSelect(dashboardTabView(null))}
        />
      </Show>
      <For each={props.side.control.tabs} keyed={(tab) => tab.id}>
        {(tab) => (
          <SwitcherItem
            title={tab().name}
            icon={glyph()}
            open={open(dashboardTabView(tab().id))}
            onSelect={() => props.side.onSelect(dashboardTabView(tab().id))}
          />
        )}
      </For>
      <Show when={props.side.pages.length > 0}>
        <DropdownMenu.Separator />
        <For each={props.side.pages} keyed={(page) => page.id}>
          {(page) => (
            <SwitcherItem
              title={page().title}
              icon={<DashboardPageGlyph icon={page().icon} class="dashboard-switcher-icon" />}
              open={open(page().id)}
              onSelect={() => props.side.onSelect(page().id)}
              marks={<PageMarks page={page()} mainPageId={props.side.mainPageId} />}
            />
          )}
        </For>
      </Show>
      <DropdownMenu.Separator />
      <DropdownMenu.Item onSelectAfterClose={() => props.side.onNewTab()}>
        <Plus class="size-4" aria-hidden="true" />
        <span>{t("dashboard.cardTabs.new")}</span>
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  );
}

export function MoveToTabMenu(props: {
  card: DashboardCard;
  tabs: readonly DashboardCardTab[];
  onPlace: (tabId: string | null) => void;
  onNewTab: () => void;
}) {
  const { t } = useText();
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger>
        <FolderInput class="size-4" aria-hidden="true" />
        <span>{t("dashboard.cardTabs.move")}</span>
        <ChevronRight class="ui-menu-trailing size-4" aria-hidden="true" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent class="ui-action-menu dashboard-tab-menu" aria-label={t("dashboard.cardTabs.move")}>
          <Show when={props.tabs.length > 0}>
            <DropdownMenu.RadioGroup value={props.card.tabId ?? OVERVIEW_VALUE}>
              <DropdownMenu.RadioItem closeOnSelect value={OVERVIEW_VALUE} onSelect={() => props.onPlace(null)}>
                <span>{t("dashboard.cardTabs.overview")}</span>
              </DropdownMenu.RadioItem>
              <For each={props.tabs} keyed={(tab) => tab.id}>
                {(tab) => (
                  <DropdownMenu.RadioItem closeOnSelect value={tab().id} onSelect={() => props.onPlace(tab().id)}>
                    <span dir="auto">{tab().name}</span>
                  </DropdownMenu.RadioItem>
                )}
              </For>
            </DropdownMenu.RadioGroup>
            <DropdownMenu.Separator />
          </Show>
          <DropdownMenu.Item onSelectAfterClose={() => props.onNewTab()}>
            <Plus class="size-4" aria-hidden="true" />
            <span>{t("dashboard.cardTabs.new")}</span>
          </DropdownMenu.Item>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

export function DashboardTabEmpty() {
  const { t } = useText();
  return (
    <div class="dashboard-empty">
      <span class="dashboard-empty-icon">
        <LayoutDashboard aria-hidden="true" />
      </span>
      <h2 class="dashboard-empty-title">{t("dashboard.cardTabs.emptyTitle")}</h2>
      <p class="dashboard-empty-text">{t("dashboard.cardTabs.emptyText")}</p>
    </div>
  );
}
