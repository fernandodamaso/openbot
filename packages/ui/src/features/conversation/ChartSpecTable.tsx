import {
  type ChatChartCell,
  type ChatChartSpec,
  chatChartReferenceText,
  chatChartRowNote,
  chatChartViewSpec,
} from "@openbot/contracts/chat-chart";
import { ChevronLeft, ChevronRight, IconButton } from "@openbot/ui";
import { createMemo, createSignal, For, Show } from "solid-js";
import { ChartViewTabs } from "../../chart-view-tabs";
import { ScrollEdges } from "../../components/ScrollEdges";
import { useText } from "../../text";

export const CHART_TABLE_PAGE_SIZE = 50;

export function ChartSpecTable(props: { spec: ChatChartSpec; surface?: "preview" | "dashboard" }) {
  const { t, format } = useText();
  const [viewIndex, setViewIndex] = createSignal(0);
  const [offset, setOffset] = createSignal(0);
  const dashboard = () => props.surface === "dashboard";
  const views = () => props.spec.views;
  const activeViewIndex = () => {
    const list = views();
    if (!list || list.length === 0) return 0;
    return Math.min(viewIndex(), list.length - 1);
  };
  const activeSpec = createMemo(() => chatChartViewSpec(props.spec, activeViewIndex()));
  const activeRows = () => activeSpec().rows;
  const count = () => activeRows().length;
  const start = () => (offset() < count() ? offset() : 0);
  const end = () => Math.min(start() + CHART_TABLE_PAGE_SIZE, count());
  const rows = createMemo(() => activeRows().slice(start(), end()));
  const align = createMemo(() =>
    props.spec.columns.map((_, index) =>
      activeRows().every((row) => typeof row[index] !== "string") ? "right" : undefined,
    ),
  );
  const number = (value: number) => format.number(value, { maximumSignificantDigits: 15 });
  const references = createMemo(() => chatChartReferenceText(activeSpec(), number));
  const cellLabel = (cell: ChatChartCell, row: number, column: number) => {
    const value = typeof cell === "number" ? number(cell) : (cell ?? "");
    if (column !== 0) return value;
    const note = chatChartRowNote(activeSpec(), start() + row, t("chart.forecast.label"));
    return note ? `${value} · ${note}` : value;
  };
  let scroll: HTMLElement | undefined;
  const page = (step: number) => {
    setOffset(Math.max(0, start() + step * CHART_TABLE_PAGE_SIZE));
    if (scroll) scroll.scrollTop = 0;
  };
  const table = () => (
    <table
      class="message-data-table"
      style={dashboard() ? undefined : `--message-data-table-columns: ${props.spec.columns.length}`}
      aria-label={props.spec.title || t("chat.table.data")}
    >
      <thead>
        <tr>
          <For each={props.spec.columns} keyed={false}>
            {(column, index) => (
              <th scope="col" data-align={align()[index]} dir="auto">
                {column()}
              </th>
            )}
          </For>
        </tr>
      </thead>
      <tbody>
        <For each={rows()} keyed={false}>
          {(row, rowIndex) => (
            <tr>
              <For each={row()} keyed={false}>
                {(cell, column) => (
                  <td data-align={align()[column]} dir="auto">
                    {cellLabel(cell(), rowIndex, column)}
                  </td>
                )}
              </For>
            </tr>
          )}
        </For>
      </tbody>
    </table>
  );
  const controls = () => (
    <>
      <IconButton
        variant="ghost"
        size="icon-xs"
        label={t("dashboard.table.previous")}
        disabled={start() === 0}
        onClick={() => page(-1)}
      >
        <ChevronLeft aria-hidden="true" />
      </IconButton>
      <IconButton
        variant="ghost"
        size="icon-xs"
        label={t("dashboard.table.next")}
        disabled={end() >= count()}
        onClick={() => page(1)}
      >
        <ChevronRight aria-hidden="true" />
      </IconButton>
    </>
  );
  return (
    <div class={dashboard() ? "dashboard-chart-table" : "message-preview-table"}>
      <ChartViewTabs
        views={views()}
        selected={activeViewIndex()}
        label={props.spec.title || t("chat.table.data")}
        onSelect={(index) => {
          setViewIndex(index);
          setOffset(0);
          if (scroll) scroll.scrollTop = 0;
        }}
      />
      <Show when={references()}>
        {(text) => <p class={dashboard() ? undefined : "message-preview-table-ref"}>{text()}</p>}
      </Show>
      <Show
        when={dashboard()}
        fallback={
          <ScrollEdges
            axis="x"
            class="message-table-frame"
            viewClass="message-data-table-scroll"
            label={t("chat.table.data")}
          >
            {table()}
          </ScrollEdges>
        }
      >
        <section ref={scroll} tabindex="0" aria-label={t("chat.table.data")}>
          {table()}
        </section>
      </Show>
      <Show when={count() > CHART_TABLE_PAGE_SIZE}>
        <div
          class={dashboard() ? "dashboard-chart-pages" : "message-preview-table-pages"}
          data-comment-ui={dashboard() ? "" : undefined}
        >
          <span aria-live="polite">
            {t("dashboard.table.range", {
              first: format.number(start() + 1),
              last: format.number(end()),
              total: format.number(count()),
            })}
          </span>
          <Show when={dashboard()} fallback={<div class="message-preview-table-page-buttons">{controls()}</div>}>
            {controls()}
          </Show>
        </div>
      </Show>
    </div>
  );
}
