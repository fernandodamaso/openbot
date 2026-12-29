import type { ChatChartSpec } from "@openbot/contracts/chat-chart";
import { dashboardActionSubject } from "@openbot/contracts/dashboard-page-document";
import {
  type DashboardCard,
  type DashboardCardButton,
  type DashboardCardTab,
  dashboardCardChart,
} from "@openbot/contracts/ipc";
import { useIsFocused } from "expo-router";
import { Button, Spinner, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { type AccessibilityActionInfo, View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import { MarkdownActionsContext } from "@/features/chat/components/chat-dashboard-links";
import { ChatMarkdown } from "@/features/chat/components/chat-markdown";
import { cardAgeText, useMinuteClock } from "@/features/dashboard/model/card-age";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { Check, Ellipsis, RefreshCw, TriangleAlert } from "@/shared/ui/icons";
import { DashboardChart, DashboardChartToggle } from "./dashboard-chart";
import { DashboardNumbers, DashboardStat } from "./dashboard-number";

const CHART_HEIGHT = 200;
const TALL_CHART_HEIGHT = 280;
const MENU_BUTTON_SIZE = 32;
const MARK_SIZE = 16;

export interface CardTitleAccessibility {
  actions: readonly AccessibilityActionInfo[];
  onAction: (actionName: string) => void;
}

export interface DashboardCardChoice {
  label: string;
  action: string;
}

export interface DashboardCardActions {
  agentName: string | undefined;
  canAct: boolean;
  onRefresh: ((card: DashboardCard) => Promise<boolean>) | undefined;
  onAskUpdate: (card: DashboardCard) => void;
  onMessage: (card: DashboardCard, request: string, choice?: DashboardCardChoice) => void;
  onRemove: (card: DashboardCard) => void;
  tabs: readonly DashboardCardTab[];
  onPlace: (card: DashboardCard, tabId: string | null) => void;
}

function chartHeight(card: DashboardCard) {
  return card.rows >= 3 ? TALL_CHART_HEIGHT : CHART_HEIGHT;
}

function CardRefresh({ card, title, actions }: { card: DashboardCard; title: string; actions: DashboardCardActions }) {
  const { t } = useText();
  const [muted] = useThemeColor(["muted"]);
  const danger = String(useCSSVariable("--openbot-danger-text"));
  const [state, setState] = useState<"idle" | "running" | "done">("idle");
  useEffect(() => {
    if (state !== "done") return;
    const timer = setTimeout(() => setState("idle"), 1800);
    return () => clearTimeout(timer);
  }, [state]);
  const failed = card.refresh?.failure !== undefined;
  const status = t(failed ? "dashboard.card.autoUpdateFailed" : "dashboard.card.autoUpdate");
  const icon = failed ? (
    <TriangleAlert color={danger} size={MARK_SIZE} />
  ) : (
    <RefreshCw color={String(muted)} size={MARK_SIZE} />
  );
  const refresh = actions.onRefresh;
  if (!actions.canAct || !refresh) {
    return card.refresh ? (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={status}
        style={{ height: MENU_BUTTON_SIZE }}
        className="justify-center"
      >
        {icon}
      </View>
    ) : null;
  }
  const press = async () => {
    if (state !== "idle") return;
    setState("running");
    setState((await refresh(card)) ? "done" : "idle");
  };
  return (
    <Button
      isIconOnly
      size="sm"
      variant="ghost"
      className="size-8"
      accessibilityLabel={`${t(state === "done" ? "common.refreshed" : "common.refresh")} · ${title}`}
      accessibilityHint={card.refresh ? status : undefined}
      accessibilityState={{ busy: state === "running" }}
      isDisabled={state !== "idle"}
      onPress={() => void press()}
    >
      {state === "running" ? (
        <Spinner size="sm" color={String(muted)} />
      ) : state === "done" ? (
        <Check color={String(muted)} size={MARK_SIZE} />
      ) : (
        icon
      )}
    </Button>
  );
}

const TAB_ACTION = "tab:";

function CardMenu({ card, actions }: { card: DashboardCard; actions: DashboardCardActions }) {
  const { t } = useText();
  const { theme } = useUniwind();
  const [muted] = useThemeColor(["muted"]);
  const menu = useMemo<MenuAction[]>(() => {
    const remove: MenuAction = {
      id: "remove",
      title: t("dashboard.card.remove"),
      image: "trash",
      attributes: { destructive: true },
    };
    const tabAction = (tabId: string, title: string): MenuAction => ({
      id: `${TAB_ACTION}${tabId}`,
      title,
      state: (card.tabId ?? "") === tabId ? "on" : "off",
    });
    const place: MenuAction[] =
      actions.tabs.length === 0
        ? []
        : [
            {
              id: "place",
              title: t("dashboard.cardTabs.move"),
              image: "folder",
              subactions: [
                tabAction("", t("dashboard.cardTabs.overview")),
                ...actions.tabs.map((tab) => tabAction(tab.id, tab.name)),
              ],
            },
          ];
    if (!actions.agentName) return [...place, remove];
    const askUpdate: MenuAction = {
      id: "askUpdate",
      title: t("dashboard.card.askUpdate", { agent: actions.agentName }),
      image: "arrow.clockwise",
    };
    return [...place, askUpdate, remove];
  }, [actions.agentName, actions.tabs, card.tabId, t]);
  return (
    <MenuView
      {...(isAndroid ? { colorScheme: theme === "dark" ? ("dark" as const) : ("light" as const) } : null)}
      actions={menu}
      onPressAction={({ nativeEvent }) => {
        const { event } = nativeEvent;
        if (event === "askUpdate") actions.onAskUpdate(card);
        else if (event === "remove") actions.onRemove(card);
        else if (event.startsWith(TAB_ACTION)) actions.onPlace(card, event.slice(TAB_ACTION.length) || null);
      }}
      style={{ width: MENU_BUTTON_SIZE, height: MENU_BUTTON_SIZE }}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={t("dashboard.card.options", { title: card.title })}
        className="items-center justify-center"
        style={{ width: MENU_BUTTON_SIZE, height: MENU_BUTTON_SIZE }}
      >
        <Ellipsis color={String(muted)} size={20} />
      </View>
    </MenuView>
  );
}

function cardSource(
  card: DashboardCard,
  agentName: string | undefined,
  t: ReturnType<typeof useText>["t"],
): string | null {
  if (agentName && card.request)
    return t("mobile.server.dashboard.source", { agent: agentName, request: card.request });
  return agentName ?? card.request ?? null;
}

function CardAge({ updatedAt }: { updatedAt: string }) {
  const text = useText();
  const now = useMinuteClock(useIsFocused());
  const age = cardAgeText(updatedAt, now, text);
  if (!age) return null;
  return (
    <Typography.Paragraph className="text-grouped-secondary" numberOfLines={1} style={typeScale.caption}>
      {age}
    </Typography.Paragraph>
  );
}

function CardHeader({
  card,
  title,
  actions,
  showSource,
  titleAccessibility,
  children,
}: {
  card: DashboardCard;
  title: string;
  actions: DashboardCardActions;
  showSource: boolean;
  children: ReactNode;
  titleAccessibility: CardTitleAccessibility | undefined;
}) {
  const { t } = useText();
  const source = showSource ? cardSource(card, actions.agentName, t) : null;
  const compact = actions.canAct && card.body.kind === "stat" && !card.body.trend;
  return (
    <View className={compact ? "-mr-2 flex-row items-start" : "flex-row items-start gap-2"}>
      <View className="min-w-0 flex-1">
        <Typography.Paragraph
          className="font-semibold"
          accessibilityRole="header"
          accessibilityActions={titleAccessibility?.actions}
          onAccessibilityAction={(event) => titleAccessibility?.onAction(event.nativeEvent.actionName)}
          style={typeScale.rowTitle}
        >
          {title}
        </Typography.Paragraph>
        {source ? (
          <Typography.Paragraph className="text-grouped-secondary" numberOfLines={1} style={typeScale.caption}>
            {source}
          </Typography.Paragraph>
        ) : null}
        <CardAge updatedAt={card.updatedAt} />
      </View>
      {children}
      <CardRefresh card={card} title={title} actions={actions} />
      {actions.canAct ? <CardMenu card={card} actions={actions} /> : null}
    </View>
  );
}

function CardText({ card, text, actions }: { card: DashboardCard; text: string; actions: DashboardCardActions }) {
  const { t } = useText();
  const [foreground] = useThemeColor(["foreground"]);
  const choices = {
    disabled: !actions.canAct,
    state: () => null,
    choose: (action: string, label: string) => {
      const part = dashboardActionSubject(text, action);
      const request = part === "" ? label : t("dashboard.doc.choice.row", { choice: label, part });
      actions.onMessage(card, request, { label, action });
    },
  };
  return (
    <MarkdownActionsContext value={choices}>
      <ChatMarkdown body={text} color={foreground} compact finished selectable={false} />
    </MarkdownActionsContext>
  );
}

function CardButtons({
  card,
  buttons,
  actions,
}: {
  card: DashboardCard;
  buttons: readonly DashboardCardButton[];
  actions: DashboardCardActions;
}) {
  return (
    <View className="flex-row flex-wrap gap-2">
      {buttons.map((button) => (
        <Button
          key={button.label}
          size="sm"
          variant={button.primary ? "primary" : "secondary"}
          onPress={() => actions.onMessage(card, button.message)}
        >
          <Button.Label numberOfLines={1}>{button.label}</Button.Label>
        </Button>
      ))}
    </View>
  );
}

function CardBody({
  card,
  chart,
  showTable,
  actions,
}: {
  card: DashboardCard;
  actions: DashboardCardActions;
  chart: ChatChartSpec | null;
  showTable: boolean;
}) {
  const body = card.body;
  switch (body.kind) {
    case "stat":
      return <DashboardStat key={card.updatedAt} stat={body} title={card.title} />;
    case "numbers":
      return <DashboardNumbers numbers={body} />;
    case "text":
      return <CardText card={card} text={body.text} actions={actions} />;
    case "chart":
      return (
        <DashboardChart
          source={body.source}
          spec={chart}
          title={chart?.title ?? card.title}
          height={chartHeight(card)}
          showTable={showTable}
        />
      );
  }
}

function CardFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View
      className="min-w-0 flex-1 gap-2 overflow-hidden rounded-grouped bg-grouped px-4 py-3"
      accessibilityLabel={title}
    >
      {children}
    </View>
  );
}

export function DashboardCardView({
  card,
  actions,
  titleAccessibility,
}: {
  card: DashboardCard;
  actions: DashboardCardActions;
  titleAccessibility?: CardTitleAccessibility;
}) {
  const chart = useMemo(() => dashboardCardChart(card), [card]);
  const [showTable, setShowTable] = useState(false);
  const title = chart?.title ?? card.title;
  return (
    <CardFrame title={title}>
      <CardHeader
        card={card}
        title={title}
        actions={actions}
        showSource={card.body.kind !== "stat" && card.body.kind !== "numbers"}
        titleAccessibility={titleAccessibility}
      >
        {chart ? (
          <DashboardChartToggle showTable={showTable} title={title} onToggle={() => setShowTable((shown) => !shown)} />
        ) : null}
      </CardHeader>
      <CardBody card={card} chart={chart} showTable={showTable} actions={actions} />
      {actions.canAct && card.buttons ? <CardButtons card={card} buttons={card.buttons} actions={actions} /> : null}
    </CardFrame>
  );
}
