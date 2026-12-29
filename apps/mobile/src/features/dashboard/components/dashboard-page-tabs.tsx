import { DASHBOARD_CARDS_VIEW, dashboardTabView } from "@openbot/contracts/dashboard-page-document";
import type { DashboardCardTab, DashboardPageSummary } from "@openbot/contracts/ipc";
import { Chip } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { type ComponentRef, type ReactNode, useRef } from "react";
import { ScrollView } from "react-native-gesture-handler";
import { useAppDrawer } from "@/features/servers/components/app-drawer-shell";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { LayoutDashboard, RefreshCw, Star } from "@/shared/ui/icons";
import { DashboardPageGlyph } from "./dashboard-page-glyph";

const EDGE = 20;
const ICON_SIZE = 16;
const MARK_SIZE = 12;

interface DashboardTab {
  view: string;
  title: string;
  marks: readonly ("main" | "live")[];
  icon: (color: string) => ReactNode;
}

function tabsOf(
  pages: readonly DashboardPageSummary[],
  mainPageId: string | null,
  cardsTitle: string | null,
  cardTabs: readonly DashboardCardTab[],
): DashboardTab[] {
  const pageTab = (page: DashboardPageSummary): DashboardTab => ({
    view: page.id,
    title: page.title,
    marks: [...(page.id === mainPageId ? (["main"] as const) : []), ...(page.nextRefreshAt ? (["live"] as const) : [])],
    icon: (color) => <DashboardPageGlyph icon={page.icon} color={color} size={ICON_SIZE} />,
  });
  const main = pages.filter((page) => page.id === mainPageId).map(pageTab);
  const others = pages.filter((page) => page.id !== mainPageId).map(pageTab);
  const cardTab = (view: string, title: string): DashboardTab => ({
    view,
    title,
    marks: [],
    icon: (color) => <LayoutDashboard color={color} size={ICON_SIZE} />,
  });
  const cards = cardsTitle ? [cardTab(DASHBOARD_CARDS_VIEW, cardsTitle)] : [];
  const named = cardTabs.map((tab) => cardTab(dashboardTabView(tab.id), tab.name));
  return [...main, ...cards, ...named, ...others];
}

export function DashboardPageTabs({
  pages,
  mainPageId,
  activeView,
  showCards,
  cardTabs,
  onSelect,
}: {
  pages: readonly DashboardPageSummary[];
  mainPageId: string | null;
  activeView: string;
  showCards: boolean;
  cardTabs: readonly DashboardCardTab[];
  onSelect: (view: string) => void;
}) {
  const { t } = useText();
  const { openingGesture } = useAppDrawer();
  const [foreground, background] = useThemeColor(["foreground", "background"]);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  if (pages.length === 0 && cardTabs.length === 0) return null;
  const grouped = cardTabs.length > 0;
  const cardsTitle = grouped ? t("dashboard.cardTabs.overview") : showCards ? t("dashboard.tabs.cards") : null;
  const tabs = tabsOf(pages, mainPageId, cardsTitle, cardTabs);
  const markLabel = { main: t("dashboard.switcher.main"), live: t("dashboard.switcher.live") };
  return (
    <ScrollView
      ref={scroll}
      horizontal
      block={openingGesture}
      showsHorizontalScrollIndicator={false}
      alwaysBounceVertical={false}
      directionalLockEnabled
      contentInsetAdjustmentBehavior="never"
      accessibilityLabel={t("dashboard.tabs.label")}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: EDGE, paddingBottom: 12 }}
    >
      {tabs.map((tab) => {
        const active = tab.view === activeView;
        const color = String(active ? background : foreground);
        return (
          <Chip
            key={tab.view}
            size="md"
            variant="secondary"
            color="default"
            style={active ? { backgroundColor: String(foreground) } : undefined}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={[tab.title, ...tab.marks.map((mark) => markLabel[mark])].join(", ")}
            onLayout={({ nativeEvent }) => {
              if (active) scroll.current?.scrollTo({ x: Math.max(0, nativeEvent.layout.x - EDGE), animated: false });
            }}
            onPress={() => {
              if (active) return;
              void haptics.selection();
              onSelect(tab.view);
            }}
          >
            {tab.icon(color)}
            <Chip.Label numberOfLines={1} style={{ color, maxWidth: 220 }}>
              {tab.title}
            </Chip.Label>
            {tab.marks.map((mark) =>
              mark === "main" ? (
                <Star key={mark} color={color} size={MARK_SIZE} />
              ) : (
                <RefreshCw key={mark} color={color} size={MARK_SIZE} />
              ),
            )}
          </Chip>
        );
      })}
    </ScrollView>
  );
}
