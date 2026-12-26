import type { JSX } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";
import { numericCell, useChartFormat } from "./chart-format";
import { createChartHover } from "./chart-hover";
import { createIntro, createSpring } from "./chart-motion";
import {
  ChartDataTable,
  ChartHeader,
  ChartTooltip,
  plotStyle,
  showLegend,
  sidePlacement,
  type TooltipRow,
  type TooltipState,
} from "./chart-parts";
import { buildValueAxis, estimateLabelWidth } from "./chart-scales";
import { createSeriesState } from "./chart-series";
import { createElementSize } from "./chart-size";
import type { ChartRow, ChartSeries, ChartValueFormat } from "./chart-types";
import "./matrix-charts.css";

const MARGIN_TOP = 12;
const MARGIN_RIGHT = 16;
const MARGIN_BOTTOM = 32;
const BARE_MARGIN = 8;
const LABEL_GAP = 12;
const X_LABEL_OFFSET = 10;
const AXIS_TITLE_ROOM = 20;
const POINT_RADIUS = 5;
const RANGE_PADDING = 10;
const ACTIVE_SCALE = 1.35;
const ENTER_SWEEP_MS = 1100;
const ENTER_MS = 500;

export type ScatterChartProps = Readonly<{
  data: readonly ChartRow[];
  x: string;
  y: string;
  series: readonly ChartSeries[];
  title: string;
  group?: string;
  xLabel?: string;
  yLabel?: string;
  height?: number;
  aspectRatio?: string;
  legend?: boolean;
  animate?: boolean;
  valueAxis?: boolean;
  formatValue?: ChartValueFormat;
}>;

type ScatterPoint = Readonly<{
  key: string;
  x: number;
  y: number;
}>;

type PlacedPoint = Readonly<{
  point: ScatterPoint;
  cx: number;
  cy: number;
  color: string;
  delay: number;
}>;

type Line = Readonly<{ x1: number; x2: number; y1: number; y2: number }>;

type Label = Readonly<{ text: string; style: JSX.CSSProperties }>;

export function ScatterChart(props: ScatterChartProps) {
  const [size, measure] = createElementSize();
  const series = createSeriesState(() => props.series);
  const showValueAxis = () => props.valueAxis !== false;
  const { axisValueFormat, formatValue: defaultFormatValue } = useChartFormat();
  const formatY = (value: number) => (props.formatValue ?? defaultFormatValue)(value);

  const allPoints = createMemo((): ScatterPoint[] => {
    const fallback = props.series[0]?.key ?? "";
    return props.data.flatMap((row) => {
      const x = numericCell(row[props.x]);
      const y = numericCell(row[props.y]);
      if (x === null || y === null) return [];
      const key = props.group === undefined ? fallback : String(row[props.group] ?? "");
      return [{ key, x, y }];
    });
  });

  const points = createMemo(() => {
    const shown = new Set(series.visible().map((entry) => entry.key));
    return allPoints()
      .filter((point) => shown.has(point.key))
      .sort((left, right) => left.x - right.x || left.y - right.y);
  });

  const colorOf = createMemo(() => new Map(series.all().map((entry) => [entry.key, entry.color])));
  const labelOf = createMemo(() => new Map(series.all().map((entry) => [entry.key, entry.label])));

  const layout = createMemo(() => {
    const { width, height } = size();
    const ys = points().map((point) => point.y);
    const xs = points().map((point) => point.x);
    const top = MARGIN_TOP + (props.yLabel === undefined ? 0 : AXIS_TITLE_ROOM);
    const bottom = Math.max(top, height - MARGIN_BOTTOM - (props.xLabel === undefined ? 0 : AXIS_TITLE_ROOM));
    const probe = buildValueAxis(ys, [bottom, top], true).ticks;
    const left = showValueAxis()
      ? Math.ceil(estimateLabelWidth(probe.map(axisValueFormat(probe)))) + LABEL_GAP
      : BARE_MARGIN;
    const right = Math.max(left, width - MARGIN_RIGHT);
    const inner = right - left;
    const padding = Math.min(inner / 2, POINT_RADIUS + RANGE_PADDING);
    const xAxis = buildValueAxis(xs, [left + padding, right - padding], false);
    const yAxis = buildValueAxis(ys, [bottom, top], true);
    const wholeTicks = xAxis.ticks.filter((tick) => Number.isInteger(tick));
    const xTickValues =
      xs.every((value) => Number.isInteger(value)) && wholeTicks.length > 1 ? wholeTicks : xAxis.ticks;
    const formatXTick = axisValueFormat(xTickValues);
    const formatYTick = axisValueFormat(yAxis.ticks);
    return {
      width,
      height,
      left,
      right,
      top,
      bottom,
      x: xAxis.scale,
      y: yAxis.scale,
      xTicks: xTickValues.map((tick) => ({ position: xAxis.scale(tick), label: formatXTick(tick) })),
      yTicks: showValueAxis()
        ? yAxis.ticks.map((tick) => ({ position: yAxis.scale(tick), label: formatYTick(tick) }))
        : [],
    };
  });

  const placed = createMemo((): PlacedPoint[] => {
    const frame = layout();
    const inner = Math.max(1, frame.right - frame.left);
    return points().map((point) => {
      const cx = frame.x(point.x);
      return {
        point,
        cx,
        cy: frame.y(point.y),
        color: colorOf().get(point.key) ?? "var(--chart-other)",
        delay: (Math.max(0, cx - frame.left) / inner) * ENTER_SWEEP_MS,
      };
    });
  });

  const gridLines = createMemo((): Line[] => {
    const frame = layout();
    return frame.yTicks.map((tick) => ({ x1: frame.left, x2: frame.right, y1: tick.position, y2: tick.position }));
  });

  const tickLabels = createMemo((): Label[] => {
    const frame = layout();
    const yLabels = frame.yTicks.map((tick) => ({
      text: tick.label,
      style: { left: `${frame.left - LABEL_GAP}px`, top: `${tick.position}px`, transform: "translate(-100%, -50%)" },
    }));
    const xLabels = frame.xTicks.map((tick) => ({
      text: tick.label,
      style: { left: `${tick.position}px`, top: `${frame.bottom + X_LABEL_OFFSET}px`, transform: "translateX(-50%)" },
    }));
    return [...yLabels, ...xLabels];
  });

  const axisTitles = createMemo((): Label[] => {
    const frame = layout();
    const titles: Label[] = [];
    if (props.yLabel !== undefined) titles.push({ text: props.yLabel, style: { left: "0px", top: "0px" } });
    if (props.xLabel !== undefined) {
      titles.push({
        text: props.xLabel,
        style: { left: `${frame.right}px`, top: `${frame.height}px`, transform: "translate(-100%, -100%)" },
      });
    }
    return titles;
  });

  const hover = createChartHover(() => ({ start: 0, end: placed().length - 1 }));
  const active = createMemo(() => {
    const index = hover.hover.index;
    return index === null ? undefined : placed()[index];
  });
  const shown = createMemo<PlacedPoint | undefined>((previous) => active() ?? previous);
  const isActive = () => active() !== undefined;
  const tooltipX = createSpring(() => shown()?.cx ?? 0, isActive);
  const tooltipY = createSpring(() => shown()?.cy ?? 0, isActive);

  const tooltip = createMemo((): TooltipState => {
    const current = shown();
    return {
      visible: isActive(),
      x: tooltipX(),
      y: tooltipY(),
      width: layout().width,
      placement: sidePlacement(current?.cx ?? 0, layout().width),
      title: current ? pointTitle(current.point) : "",
      rows: current ? pointRows(current) : [],
    };
  });

  const pointTitle = (point: ScatterPoint) => labelOf().get(point.key) ?? point.key;

  const pointRows = (current: PlacedPoint): TooltipRow[] => [
    { key: "x", label: props.xLabel ?? props.x, color: current.color, value: defaultFormatValue(current.point.x) },
    { key: "y", label: props.yLabel ?? props.y, value: formatY(current.point.y) },
  ];

  const nearest = (pointerX: number, pointerY: number) => {
    let best: number | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    placed().forEach((entry, index) => {
      const distance = (entry.cx - pointerX) ** 2 + (entry.cy - pointerY) ** 2;
      if (distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    });
    return best;
  };

  const intro = createIntro(() => layout().right > layout().left, ENTER_SWEEP_MS + ENTER_MS);
  const enters = () => props.animate !== false && intro();

  const tableSeries = (): ChartSeries[] => [
    { key: props.x, label: props.xLabel ?? props.x },
    { key: props.y, label: props.yLabel ?? props.y },
  ];
  const tableKey = () => props.group ?? props.x;

  return (
    <figure class="openbot-chart openbot-chart-scatter">
      <ChartHeader legend={showLegend(props)} series={series} />
      <div
        ref={measure}
        class="openbot-chart-plot"
        style={plotStyle(props)}
        role="img"
        aria-label={props.title}
        tabindex="0"
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          hover.select(nearest(event.clientX - bounds.left, event.clientY - bounds.top), null);
        }}
        onPointerLeave={() => hover.clear()}
        onBlur={() => hover.clear()}
        onKeyDown={(event) => hover.onKeyDown(event)}
      >
        <Show when={layout().right > layout().left && layout().bottom > layout().top}>
          <svg class="openbot-chart-svg" width={layout().width} height={layout().height} aria-hidden="true">
            <For each={gridLines()} keyed={false}>
              {(line) => (
                <line class="openbot-chart-grid-line" x1={line().x1} x2={line().x2} y1={line().y1} y2={line().y2} />
              )}
            </For>
            <g class={["openbot-chart-scatter-points", { "is-hovering": isActive() }]}>
              <For each={placed()} keyed={false}>
                {(entry) => (
                  <circle
                    class={[
                      "openbot-chart-scatter-point",
                      {
                        "openbot-chart-scatter-enter": enters(),
                        "is-dimmed": series.isDimmed(entry().point.key),
                      },
                    ]}
                    cx={entry().cx}
                    cy={entry().cy}
                    r={POINT_RADIUS}
                    fill={entry().color}
                    style={{ "animation-delay": `${Math.round(entry().delay)}ms` }}
                  />
                )}
              </For>
            </g>
            <Show when={active()}>
              {(entry) => (
                <circle
                  class="openbot-chart-scatter-active"
                  cx={entry().cx}
                  cy={entry().cy}
                  r={POINT_RADIUS * ACTIVE_SCALE}
                  fill={entry().color}
                />
              )}
            </Show>
          </svg>
          <div class="openbot-chart-labels" aria-hidden="true">
            <For each={tickLabels()} keyed={false}>
              {(label) => (
                <span class="openbot-chart-tick" style={label().style}>
                  {label().text}
                </span>
              )}
            </For>
            <For each={axisTitles()} keyed={false}>
              {(label) => (
                <span class="openbot-chart-scatter-axis-title" style={label().style}>
                  {label().text}
                </span>
              )}
            </For>
          </div>
          <ChartTooltip state={tooltip()} />
        </Show>
      </div>
      <ChartDataTable
        data={props.data}
        x={tableKey()}
        xLabel={tableKey()}
        series={tableSeries()}
        title={props.title}
        formatValue={props.formatValue}
      />
    </figure>
  );
}
