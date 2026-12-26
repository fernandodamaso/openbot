import { useText } from "@openbot/ui/text";
import { scaleRadial } from "d3-scale";
import { createMemo, For, Show } from "solid-js";
import { useChartFormat } from "./chart-format";
import { createEnterClock, tweenAt } from "./chart-motion";
import {
  ariaFlag,
  ChartDataTable,
  ChartHeader,
  ChartSkeleton,
  ChartTooltip,
  createRowTitle,
  plotStyle,
  showLegend,
  type TooltipRow,
} from "./chart-parts";
import { estimateLabelWidth } from "./chart-scales";
import { createSeriesState, type ShownSeries } from "./chart-series";
import { createElementSize } from "./chart-size";
import type { ChartFrameProps } from "./chart-types";
import { RadialCenter } from "./radial-center";
import {
  angleFraction,
  arcBounds,
  arcPath,
  circlePath,
  degreesToRadians,
  fitArc,
  outwardTransform,
  type Point,
  pointerAngle,
  polar,
  RISE_EASE,
} from "./radial-geometry";
import { createRadialHover, createRadialTooltip, type RadialTooltipTarget } from "./radial-hover";
import { cellAmount } from "./radial-rows";
import "./radial-charts.css";

export type RadialBarChartProps = Omit<ChartFrameProps, "aspectRatio">;

type RadialSegment = Readonly<{
  key: string;
  row: number;
  series: string;
  color: string;
  d: string;
}>;

type RadialLabel = Readonly<{ key: string; row: number; text: string; transform: string }>;

type RadialFrame = Readonly<{
  width: number;
  height: number;
  cx: number;
  cy: number;
  inner: number;
  outer: number;
}>;

const DEFAULT_HEIGHT = 340;
const BAR_LABEL_ROOM = 30;
const BAR_INNER = 0.49;
const BIN_PAD = 0.18;
const CATEGORY_OFFSET = 8;
const CATEGORY_GAP = 10;
const VALUE_TICKS = 3;
const CENTER_INSET = 16;
const MIN_CENTER = 48;
const RISE_SPREAD = 600;
const RISE_DURATION = 600;
const FULL_TURN = degreesToRadians(360);

export function RadialBarChart(props: RadialBarChartProps) {
  const { t } = useText();
  const [size, measure] = createElementSize();
  const series = createSeriesState(() => props.series);
  const rowTitle = createRowTitle(props);
  const { axisValueFormat, formatValue: defaultFormatValue } = useChartFormat();
  const format = (value: number) => (props.formatValue ?? defaultFormatValue)(value);
  const animate = () => props.animate !== false;

  const amounts = createMemo(() =>
    props.data.map((row) => series.visible().map((entry) => cellAmount(row[entry.key]))),
  );
  const totals = createMemo(() => amounts().map((values) => values.reduce((sum, value) => sum + value, 0)));
  const grandTotal = createMemo(() => totals().reduce((sum, value) => sum + value, 0));
  const maximum = () => Math.max(0, ...totals());

  const frame = createMemo((): RadialFrame => {
    const { width, height } = size();
    const fit = fitArc(
      Math.max(0, width - BAR_LABEL_ROOM * 2),
      Math.max(0, height - BAR_LABEL_ROOM * 2),
      arcBounds(0, FULL_TURN, BAR_INNER),
      1,
    );
    return {
      width,
      height,
      cx: fit.cx + BAR_LABEL_ROOM,
      cy: fit.cy + BAR_LABEL_ROOM,
      inner: fit.radius * BAR_INNER,
      outer: fit.radius,
    };
  });

  const ready = () => size().width > 0 && props.loading !== true;
  const elapsed = createEnterClock(ready, () => RISE_SPREAD + RISE_DURATION, animate);

  const binAngle = () => FULL_TURN / Math.max(1, props.data.length);
  const valueScale = createMemo(() =>
    scaleRadial()
      .domain([0, maximum() || 1])
      .range([frame().inner, frame().outer])
      .nice(VALUE_TICKS),
  );

  const barSegments = createMemo((): RadialSegment[] => {
    const scale = valueScale();
    const shown = series.visible();
    const count = Math.max(1, props.data.length);
    return amounts().flatMap((values, row) => {
      const rise = tweenAt(elapsed(), (row / count) * RISE_SPREAD, RISE_DURATION, RISE_EASE);
      const from = row * binAngle();
      let stacked = 0;
      return values.flatMap((value, slot) => {
        const entry = shown[slot];
        if (!entry || value <= 0) return [];
        const base = stacked;
        stacked += value;
        return [
          {
            key: `${row}-${entry.key}`,
            row,
            series: entry.key,
            color: entry.color,
            d: arcPath({
              inner: scale(base * rise),
              outer: scale(stacked * rise),
              start: from,
              end: from + binAngle(),
              pad: binAngle() * BIN_PAD,
              padRadius: frame().inner,
            }),
          },
        ];
      });
    });
  });

  const gridRings = createMemo(() => {
    const scale = valueScale();
    const ticks = scale.ticks(VALUE_TICKS).filter((tick) => tick > 0);
    const tickFormat = axisValueFormat(ticks);
    const backward: Point = { x: -1, y: 0 };
    return ticks.map((tick) => {
      const radius = scale(tick);
      const at = polar(0, radius);
      return {
        key: `${tick}`,
        d: circlePath(radius),
        text: tickFormat(tick),
        transform: outwardTransform(frame().cx + at.x - 4, frame().cy + at.y, backward),
      };
    });
  });

  const categoryLabels = createMemo((): RadialLabel[] => {
    const view = frame();
    const count = props.data.length;
    if (count === 0) return [];
    const titles = props.data.map((row) => rowTitle(row));
    const radius = view.outer + CATEGORY_OFFSET;
    const room = binAngle() * radius;
    const every = Math.max(1, Math.ceil((estimateLabelWidth(titles) + CATEGORY_GAP) / Math.max(1, room)));
    return titles.flatMap((text, row) => {
      if (row % every !== 0) return [];
      const mid = (row + 0.5) * binAngle();
      const at = polar(mid, radius);
      return [
        {
          key: `${row}`,
          row,
          text,
          transform: outwardTransform(view.cx + at.x, view.cy + at.y, polar(mid, 1)),
        },
      ];
    });
  });

  const hover = createRadialHover(() => props.data.length);

  const hitRow = (x: number, y: number): number | null => {
    const view = frame();
    const dx = x - view.cx;
    const dy = y - view.cy;
    const distance = Math.hypot(dx, dy);
    if (distance < view.inner * 0.8 || distance > view.outer + BAR_LABEL_ROOM) return null;
    const fraction = angleFraction(pointerAngle(dx, dy), 0, FULL_TURN);
    if (fraction === null) return null;
    return Math.min(props.data.length - 1, Math.floor(fraction * props.data.length));
  };

  const anchorFor = (row: number): Point => {
    const view = frame();
    const at = polar((row + 0.5) * binAngle(), valueScale()(totals()[row] ?? 0));
    return { x: view.cx + at.x, y: view.cy + at.y };
  };

  const tooltipTarget = (): RadialTooltipTarget | null => {
    const row = hover.own();
    if (row === null) return null;
    const source = props.data[row];
    if (!source) return null;
    const values = amounts()[row] ?? [];
    const anchor = hover.pointer() ?? anchorFor(row);
    return {
      title: rowTitle(source),
      x: anchor.x,
      y: anchor.y,
      rows: series.visible().map(
        (entry: ShownSeries, slot): TooltipRow => ({
          key: entry.key,
          label: entry.label,
          color: entry.color,
          value: format(values[slot] ?? 0),
        }),
      ),
    };
  };
  const tooltip = createRadialTooltip(tooltipTarget, frame, animate);

  const isFaded = (row: number) => hover.active() !== null && hover.active() !== row;
  const segmentClass = (segment: RadialSegment) => [
    "openbot-chart-radial-segment",
    { "is-faded": isFaded(segment.row), "is-dimmed": series.isDimmed(segment.series) },
  ];

  const centerValue = () => {
    const row = hover.active();
    return format(row === null ? grandTotal() : (totals()[row] ?? 0));
  };
  const centerLabel = () => {
    const row = hover.active();
    const source = row === null ? undefined : props.data[row];
    return source ? rowTitle(source) : t("chart.radial.total");
  };
  const centerSize = () => frame().inner * 2 - CENTER_INSET;

  return (
    <figure class="openbot-chart openbot-chart-radial" aria-busy={ariaFlag(props.loading === true)}>
      <ChartHeader legend={showLegend(props)} series={series} />
      <div
        ref={measure}
        class="openbot-chart-plot"
        style={plotStyle({ height: props.height ?? DEFAULT_HEIGHT })}
        role="img"
        aria-label={props.title}
        tabindex="0"
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - bounds.left;
          const y = event.clientY - bounds.top;
          hover.point(hitRow(x, y), { x, y });
        }}
        onPointerLeave={() => hover.clear()}
        onBlur={() => hover.clear()}
        onKeyDown={(event) => hover.keyDown(event)}
      >
        <Show when={props.loading !== true} fallback={<ChartSkeleton kind="ring" />}>
          <Show when={frame().outer > frame().inner}>
            <svg class="openbot-chart-svg" width={frame().width} height={frame().height} aria-hidden="true">
              <g transform={`translate(${frame().cx},${frame().cy})`}>
                <Show when={props.valueAxis !== false}>
                  <For each={gridRings()} keyed={false}>
                    {(ring) => <path class="openbot-chart-radial-grid" d={ring().d} />}
                  </For>
                </Show>
                <For each={barSegments()} keyed={false}>
                  {(segment) => <path class={segmentClass(segment())} d={segment().d} fill={segment().color} />}
                </For>
              </g>
            </svg>
            <div class="openbot-chart-labels" aria-hidden="true">
              <Show when={props.valueAxis !== false}>
                <For each={gridRings()} keyed={false}>
                  {(ring) => (
                    <span class="openbot-chart-radial-label" style={{ transform: ring().transform }}>
                      {ring().text}
                    </span>
                  )}
                </For>
              </Show>
              <For each={categoryLabels()} keyed={false}>
                {(label) => (
                  <span
                    class={[
                      "openbot-chart-radial-label",
                      { "is-active": hover.active() === label().row, "is-faded": isFaded(label().row) },
                    ]}
                    style={{ transform: label().transform }}
                  >
                    {label().text}
                  </span>
                )}
              </For>
              <Show when={centerSize() >= MIN_CENTER}>
                <RadialCenter
                  x={frame().cx}
                  y={frame().cy}
                  width={centerSize()}
                  value={centerValue()}
                  label={centerLabel()}
                />
              </Show>
            </div>
            <ChartTooltip state={tooltip()} />
          </Show>
        </Show>
      </div>
      <ChartDataTable {...props} />
    </figure>
  );
}
