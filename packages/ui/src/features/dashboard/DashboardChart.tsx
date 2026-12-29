import type { ChatChartSpec } from "@openbot/contracts/chat-chart";
import { ChartArea, IconButton, Table2 } from "@openbot/ui";
import { type ChatChartFit, useChatChartView } from "@openbot/ui/features/conversation/chat-chart-view";
import { useText } from "@openbot/ui/text";
import { Dynamic } from "@solidjs/web";
import { createMemo, createSignal, onSettled, Show } from "solid-js";
import { observeOnScreen } from "../../on-screen";
import { CHART_TABLE_PAGE_SIZE, ChartSpecTable } from "../conversation/ChartSpecTable";

export function DashboardChartToggle(props: { showTable: boolean; onToggle: () => void; inCard?: boolean }) {
  const { t } = useText();
  return (
    <IconButton
      variant="ghost"
      size="icon-xs"
      class={["dashboard-table-toggle", { "dashboard-card-action": props.inCard }]}
      data-comment-ui=""
      label={props.showTable ? t("dashboard.doc.chart") : t("chat.table.data")}
      onClick={props.onToggle}
    >
      <Show when={props.showTable} fallback={<Table2 aria-hidden="true" />}>
        <ChartArea aria-hidden="true" />
      </Show>
    </IconButton>
  );
}

export function DashboardChart(props: {
  spec: ChatChartSpec | null;
  title: string;
  fit: ChatChartFit;
  showTable: boolean;
  inCard?: boolean;
}) {
  const { t } = useText();
  const view = useChatChartView();
  const [seen, setSeen] = createSignal(typeof IntersectionObserver === "undefined");
  let placeholder: HTMLDivElement | undefined;
  onSettled(() => {
    if (!placeholder) return;
    const stop = observeOnScreen(placeholder, (visible) => {
      if (!visible) return;
      stop();
      setSeen(true);
    });
    return stop;
  });
  const chart = () => {
    const spec = props.spec;
    return spec && view ? { spec, view } : null;
  };
  const scrolls = () => props.inCard && (props.spec?.type === "heatmap" || props.spec?.type === "gantt");
  const table = () => props.showTable && props.spec;
  const chartFit = createMemo(() => ({
    ...props.fit,
    externalTable:
      props.spec?.views?.some((view) => view.rows.length > CHART_TABLE_PAGE_SIZE) ??
      (props.spec?.rows.length ?? 0) > CHART_TABLE_PAGE_SIZE,
  }));
  return (
    <div class={["dashboard-chart-view", { "openbot-chart-fit": props.inCard }]} data-table={table() ? "" : undefined}>
      <Show
        when={seen()}
        fallback={<div ref={placeholder} style={{ height: `${props.fit.height}px` }} aria-busy="true" />}
      >
        <Show
          when={chart()}
          fallback={<p class="dashboard-card-unavailable">{t("dashboard.card.chartUnavailable")}</p>}
        >
          {(ready) => {
            const draw = () => (
              <Dynamic component={ready().view} spec={ready().spec} title={props.title} fit={chartFit()} />
            );
            return (
              <Show when={scrolls()} fallback={draw()}>
                <section class="dashboard-card-scroll" tabindex="0" aria-label={props.title}>
                  {draw()}
                </section>
              </Show>
            );
          }}
        </Show>
      </Show>
      <Show when={table()}>{(spec) => <ChartSpecTable spec={spec()} surface="dashboard" />}</Show>
    </div>
  );
}
