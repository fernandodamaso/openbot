import { DASHBOARD_CARDS_VIEW, dashboardTabView } from "@openbot/contracts/dashboard-page-document";
import { DASHBOARD_LIMITS, DASHBOARD_PAGE_LIMITS, type DashboardPageSummary } from "@openbot/contracts/ipc";
import { buttonVariants, DropdownMenu, LayoutDashboard, Plus } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { For, Show } from "solid-js";
import { TabShape } from "../conversation/TabShape";
import { ThreadTabs } from "../conversation/threads/ThreadTabs";
import type { ThreadItem } from "../conversation/threads/thread-types";
import { type DashboardSideProps, DashboardViewsMenu, PageMarks, SwitcherItem } from "./DashboardCardTabs";
import { DashboardPageGlyph } from "./DashboardPageIcon";

export interface DashboardPageTabs {
  ids: readonly string[];
  onClose: (view: string) => void;
  onCloseOthers: (view: string) => void;
  onCloseLeft: (view: string) => void;
  onCloseRight: (view: string) => void;
  onMove: (view: string, index: number) => void;
}

export function DashboardTabs(props: {
  pages: readonly DashboardPageSummary[];
  mainPageId: string | null;
  activeView: string;
  cardsTitle: string | undefined;
  control: DashboardPageTabs | undefined;
  side: DashboardSideProps | undefined;
  renameTab: string | null;
  onRenameStarted: () => void;
  onSelect: (view: string) => void;
}) {
  const { t } = useText();
  const cardTab = (view: string) => props.side?.control.tabs.find((entry) => dashboardTabView(entry.id) === view);
  const renameView = () => (props.renameTab === null ? undefined : dashboardTabView(props.renameTab));
  const rename = () => {
    const control = props.side?.control;
    if (!control) return undefined;
    return (view: string, name: string) => {
      const target = cardTab(view);
      if (target) control.onRename(target.id, name);
    };
  };
  const remove = () => {
    const control = props.side?.control;
    if (!control) return undefined;
    return (view: string) => {
      const target = cardTab(view);
      if (target) control.onRemove(target.id);
    };
  };
  const tab = (view: string): ThreadItem | null => {
    if (view === DASHBOARD_CARDS_VIEW) {
      const title = props.cardsTitle;
      return title
        ? { id: view, kind: props.side ? "draft" : "side", title, updatedAt: "", status: { kind: "idle" } }
        : null;
    }
    const saved = cardTab(view);
    if (saved) {
      const kind = props.side?.canChangeTab(saved.id) ? "side" : "draft";
      return { id: view, kind, title: saved.name, updatedAt: "", status: { kind: "idle" } };
    }
    const page = props.pages.find((entry) => entry.id === view);
    return page
      ? {
          id: page.id,
          kind: props.side ? "draft" : "side",
          title: page.title,
          updatedAt: page.updatedAt,
          status: { kind: "idle" },
        }
      : null;
  };
  const tabs = () => {
    const ids = props.control?.ids ?? [];
    const views = ids.includes(props.activeView) ? ids : [...ids, props.activeView];
    return views.map(tab).filter((item): item is ThreadItem => item !== null);
  };
  const single = () => (tabs().length < 2 ? "" : undefined);
  return (
    <div class="dashboard-tab-row" data-single={single()}>
      <ThreadTabs
        threads={tabs()}
        tabs={tabs()}
        archived={[]}
        activeId={props.activeView}
        canStartNew={false}
        onOpen={props.onSelect}
        onNew={() => undefined}
        onClose={(view) => props.control?.onClose(view)}
        onCloseOthers={(view) => props.control?.onCloseOthers(view)}
        onCloseToTheLeft={(view) => props.control?.onCloseLeft(view)}
        onCloseToTheRight={(view) => props.control?.onCloseRight(view)}
        onMove={(view, index) => props.control?.onMove(view, index)}
        onRestore={props.onSelect}
        onRename={rename()}
        onDelete={remove()}
        renameRequest={renameView()}
        onRenameStarted={props.onRenameStarted}
        tabText={{
          list: t("dashboard.tabs.list"),
          actions: t("dashboard.tabs.actions"),
          name: t(props.side ? "dashboard.cardTabs.name" : "dashboard.tabs.name"),
          limit: props.side ? DASHBOARD_LIMITS.tabName : DASHBOARD_PAGE_LIMITS.title,
        }}
        tabIcon={(view) => <DashboardPageGlyph icon={props.pages.find((page) => page.id === view)?.icon} />}
      />
      <DashboardPagesMenu
        pages={props.pages}
        mainPageId={props.mainPageId}
        openViews={tabs().map((item) => item.id)}
        showCards={props.cardsTitle !== undefined}
        side={props.side}
        onSelect={props.onSelect}
      />
      <TabShape
        selected='.agent-threads-tab[aria-selected="true"]'
        sized=".agent-threads-tabs, .agent-threads-tab"
        scroller=".agent-threads-tabs"
      />
    </div>
  );
}

function DashboardPagesMenu(props: {
  pages: readonly DashboardPageSummary[];
  mainPageId: string | null;
  openViews: readonly string[];
  showCards: boolean;
  side: DashboardSideProps | undefined;
  onSelect: (view: string) => void;
}) {
  const { t } = useText();
  const ordered = () => {
    const pages = props.pages;
    const main = pages.find((page) => page.id === props.mainPageId);
    return main ? [main, ...pages.filter((page) => page !== main)] : pages;
  };
  const open = (view: string) => props.openViews.includes(view);
  return (
    <DropdownMenu.Root placement="bottom-start" gutter={4}>
      <DropdownMenu.Trigger
        class={buttonVariants({ variant: "ghost", size: "icon-sm", class: "agent-threads-icon-button no-drag" })}
        aria-label={t("dashboard.tabs.open")}
        title={t("dashboard.tabs.open")}
      >
        <Plus aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <Show
          when={props.side}
          fallback={
            <DropdownMenu.Content class="dashboard-switcher-menu" aria-label={t("dashboard.tabs.label")}>
              <For each={ordered()} keyed={(page) => page.id}>
                {(page) => (
                  <SwitcherItem
                    title={page().title}
                    icon={<DashboardPageGlyph icon={page().icon} class="dashboard-switcher-icon" />}
                    open={open(page().id)}
                    onSelect={() => props.onSelect(page().id)}
                    marks={<PageMarks page={page()} mainPageId={props.mainPageId} />}
                  />
                )}
              </For>
              <Show when={props.showCards}>
                <DropdownMenu.Separator />
                <SwitcherItem
                  title={t("dashboard.tabs.cards")}
                  icon={<LayoutDashboard class="dashboard-switcher-icon" aria-hidden="true" />}
                  open={open(DASHBOARD_CARDS_VIEW)}
                  onSelect={() => props.onSelect(DASHBOARD_CARDS_VIEW)}
                />
              </Show>
            </DropdownMenu.Content>
          }
        >
          {(side) => <DashboardViewsMenu side={side()} openViews={props.openViews} />}
        </Show>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
