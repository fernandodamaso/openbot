import { parseComparableTableNumber, parseInlineSparkline } from "@openbot/contracts/chat-chart";
import { markdownInlinePlainText } from "@openbot/contracts/markdown-preview-text";
import { Button, Input } from "@openbot/ui";
import { Dynamic, type JSX } from "@solidjs/web";
import type { Tokens } from "marked";
import { createMemo, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";
import { ScrollEdges } from "../../components/ScrollEdges";
import { firstTextDirection, plainTextDirectionOverride } from "../../content-direction";
import { useText } from "../../text";
import { CopyStateIcons } from "./CopyStateIcons";
import { useSparklineView } from "./chat-chart-view";

type DataTableFormat = "markdown" | "csv";
type SortDirection = "asc" | "desc";
type SortState = Readonly<{ column: number; direction: SortDirection }>;

const FILTER_MIN_ROWS = 6;

function compareCells(left: Tokens.TableCell | undefined, right: Tokens.TableCell | undefined, locale: string): number {
  const leftText = markdownInlinePlainText(left?.text ?? "");
  const rightText = markdownInlinePlainText(right?.text ?? "");
  const leftNum = parseComparableTableNumber(leftText);
  const rightNum = parseComparableTableNumber(rightText);
  if (leftNum !== null && rightNum !== null) return leftNum - rightNum;
  return leftText.localeCompare(rightText, locale, { numeric: true, sensitivity: "base" });
}

function SparklineCell(props: { text: string; title: string; syncId: string }) {
  const { format } = useText();
  const Sparkline = useSparklineView();
  const parsed = createMemo(() => parseInlineSparkline(props.text));
  const points = createMemo(() =>
    (parsed()?.values ?? []).map((value, index) => ({ label: String(index + 1), value })),
  );
  const tone = createMemo(() => {
    const values = parsed()?.values ?? [];
    if (values.length < 2) return "var(--openbot-chart-1)";
    const first = values[0] ?? 0;
    const last = values.at(-1) ?? 0;
    if (last > first) return "var(--openbot-chart-positive)";
    if (last < first) return "var(--openbot-chart-negative)";
    return "var(--openbot-chart-1)";
  });
  const formatValue = (value: number) => format.number(value, { maximumFractionDigits: 2 });
  return (
    <Show when={parsed() && Sparkline}>
      {(sparkline) => (
        <div class="message-data-table-sparkline">
          <Dynamic
            component={sparkline()}
            data={points()}
            title={props.title}
            variant={parsed()?.variant ?? "line"}
            color={tone()}
            formatValue={formatValue}
            syncId={props.syncId}
          />
        </div>
      )}
    </Show>
  );
}

export function DataTable(props: {
  table: Tokens.Table;
  wholeTable?: (() => Tokens.Table | undefined) | undefined;
  renderCell: (cell: Tokens.TableCell) => JSX.Element;
}) {
  const { t, locale } = useText();
  const Sparkline = useSparklineView();
  const tableId = createUniqueId();
  const [copied, setCopied] = createSignal<DataTableFormat | null>(null);
  const [sort, setSort] = createSignal<SortState | null>(null);
  const [query, setQuery] = createSignal("");
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    if (copiedTimer) clearTimeout(copiedTimer);
  });

  const filterable = () => props.table.rows.length >= FILTER_MIN_ROWS;
  const filteredRows = createMemo(() => {
    const term = query().trim().toLowerCase();
    if (!term) return props.table.rows;
    return props.table.rows.filter((row) =>
      row.some((cell) => markdownInlinePlainText(cell.text).toLowerCase().includes(term)),
    );
  });
  const displayedRows = createMemo(() => {
    const rows = filteredRows();
    const current = sort();
    if (!current) return rows;
    const factor = current.direction === "asc" ? 1 : -1;
    return [...rows].sort(
      (left, right) => compareCells(left[current.column], right[current.column], locale()) * factor,
    );
  });
  const displayedTable = createMemo<Tokens.Table>(() => ({ ...props.table, rows: displayedRows() }));

  const toggleSort = (column: number) => {
    setSort((current) => {
      if (!current || current.column !== column) return { column, direction: "asc" };
      if (current.direction === "asc") return { column, direction: "desc" };
      return null;
    });
  };

  const renderDataCell = (cell: Tokens.TableCell, column: number) => {
    if (cell.header) {
      const active = () => {
        const current = sort();
        return current?.column === column ? current.direction : undefined;
      };
      return (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          class="message-data-table-sort"
          data-sort={active()}
          onClick={() => toggleSort(column)}
        >
          <span>{props.renderCell(cell)}</span>
          <span class="message-data-table-sort-mark" aria-hidden="true">
            {active() === "asc" ? "↑" : active() === "desc" ? "↓" : "↕"}
          </span>
        </Button>
      );
    }
    if (Sparkline && parseInlineSparkline(cell.text)) {
      const columnTitle = markdownInlinePlainText(props.table.header[column]?.text ?? "");
      return <SparklineCell text={cell.text} title={columnTitle} syncId={`table-${tableId}-col-${column}`} />;
    }
    return props.renderCell(cell);
  };

  const copy = async (format: DataTableFormat) => {
    const whole = props.wholeTable?.();
    const text =
      format === "markdown"
        ? (whole ?? props.table).raw.replace(/^[ \t]+/gmu, "").trimEnd()
        : dataTableCsv(tableTexts(whole ?? displayedTable()));
    try {
      await navigator.clipboard.writeText(text);
      setCopied(format);
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setCopied(null), 1_500);
    } catch {
      setCopied(null);
    }
  };

  const copyButton = (format: DataTableFormat, label: string) => (
    <Button type="button" variant="ghost" size="xs" class="message-code-copy" onClick={() => void copy(format)}>
      <CopyStateIcons copied={copied() === format} />
      <span>{copied() === format ? t("common.copied") : label}</span>
    </Button>
  );

  return (
    <div class="message-data-table-frame">
      <ScrollEdges
        axis="x"
        class="message-table-frame"
        viewClass="message-data-table-scroll"
        label={t("chat.table.data")}
      >
        <table
          class="message-data-table"
          style={`--message-data-table-columns: ${props.table.header.length}`}
          dir={firstTextDirection([...props.table.header, ...props.table.rows.flat()].map((cell) => cell.text))}
        >
          <TableRows
            table={displayedTable()}
            renderCell={renderDataCell}
            headerSort={(column) => {
              const current = sort();
              if (!current || current.column !== column) return "none";
              return current.direction === "asc" ? "ascending" : "descending";
            }}
          />
        </table>
      </ScrollEdges>
      <div class="message-data-table-actions">
        <Show when={filterable()}>
          <div class="message-data-table-filter">
            <Input
              type="search"
              class="message-data-table-filter-input"
              value={query()}
              placeholder={t("chat.table.filterPlaceholder")}
              aria-label={t("chat.table.filterPlaceholder")}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
            <Show when={query().trim().length > 0}>
              <span class="message-data-table-filter-count" aria-live="polite">
                {t("chat.table.filterMatches", { shown: displayedRows().length, total: props.table.rows.length })}
              </span>
            </Show>
          </div>
        </Show>
        <div class="message-data-table-copy-actions">
          {copyButton("markdown", t("chat.table.copyMarkdown"))}
          {copyButton("csv", t("chat.table.copyCsv"))}
        </div>
      </div>
    </div>
  );
}

function tableTexts(table: Tokens.Table): string[][] {
  return [table.header, ...table.rows].map((row) => row.map((cell) => markdownInlinePlainText(cell.text)));
}

export function TableRows(props: {
  table: Tokens.Table;
  renderCell: (cell: Tokens.TableCell, column: number) => JSX.Element;
  cellDirection?: (cell: Tokens.TableCell) => "rtl" | undefined;
  headerSort?: (column: number) => "ascending" | "descending" | "none";
}) {
  const direction = (cell: Tokens.TableCell) =>
    props.cellDirection ? props.cellDirection(cell) : plainTextDirectionOverride(cell.text);
  return (
    <>
      <thead>
        <tr>
          <For each={props.table.header}>
            {(cell, index) => (
              <th scope="col" data-align={cell.align} dir={direction(cell)} aria-sort={props.headerSort?.(index())}>
                {props.renderCell(cell, index())}
              </th>
            )}
          </For>
        </tr>
      </thead>
      <tbody>
        <For each={props.table.rows}>
          {(row) => (
            <tr>
              <For each={row}>
                {(cell, index) => (
                  <td data-align={cell.align} dir={direction(cell)}>
                    {props.renderCell(cell, index())}
                  </td>
                )}
              </For>
            </tr>
          )}
        </For>
      </tbody>
    </>
  );
}

function dataTableCsv(rows: readonly (readonly string[])[]): string {
  return rows
    .map((cells) => cells.map((cell) => (/[",\r\n]/u.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(","))
    .join("\n");
}
