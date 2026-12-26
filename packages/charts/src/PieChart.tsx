import { useText } from "@openbot/ui/text";
import { pie } from "d3-shape";
import { createMemo, For, Show } from "solid-js";
import { useChartFormat } from "./chart-format";
import { ChartLegendList, type LegendListItem } from "./chart-legend-list";
import { createEnterClock, createSpring, REVEAL_EASE, type SpringPhysics, tweenAt } from "./chart-motion";
import { ariaFlag, ChartDataTable, ChartSkeleton, ChartTooltip, plotStyle } from "./chart-parts";
import { createElementSize } from "./chart-size";
import type { ChartRow, ChartValueFormat } from "./chart-types";
import { RadialCenter } from "./radial-center";
import { angleFraction, arcPath, degreesToRadians, pointerAngle, polar } from "./radial-geometry";
import { createRadialHover, createRadialTooltip, type RadialTooltipTarget } from "./radial-hover";
import { cellAmount, cellLabel, entityColor } from "./radial-rows";
import "./radial-charts.css";

export type PieChartProps = Readonly<{
  data: readonly ChartRow[];
  label: string;
  value: string;
  title: string;
  labelHeader?: string;
  valueLabel?: string;
  innerRadius?: number;
  centerUnit?: string | undefined;
  legend?: boolean;
  height?: number;
  animate?: boolean;
  loading?: boolean;
  formatValue?: ChartValueFormat;
}>;

type PieEntry = Readonly<{ key: string; label: string; amount: number; color: string }>;

type PieSlice = PieEntry & Readonly<{ index: number; start: number; end: number; share: number; mid: number }>;

type PieFrame = Readonly<{ width: number; height: number; cx: number; cy: number; inner: number; outer: number }>;

const DEFAULT_HEIGHT = 280;
const START_ANGLE = -90;
const END_ANGLE = 270;
const HOVER_OFFSET = 10;
const MAX_INNER = 0.95;
const CENTER_INSET = 16;
const MIN_CENTER = 40;
const MIN_SWEEP = 0.01;
const ENTER_DELAY = 100;
const ENTER_STAGGER = 80;
const ENTER_DURATION = 1100;
const SLICE_SPRING: SpringPhysics = { stiffness: 400, damping: 25 };

export function PieChart(props: PieChartProps) {
  const { t } = useText();
  const [size, measure] = createElementSize();
  const { formatValue: defaultFormatValue, formatShare, formatX } = useChartFormat();
  const format = (value: number) => (props.formatValue ?? defaultFormatValue)(value);
  const animate = () => props.animate !== false;

  const slices = createMemo((): PieSlice[] => {
    const entries = props.data.map((row, index): PieEntry => {
      const label = cellLabel(row[props.label], formatX);
      return {
        key: `${index}`,
        label,
        amount: cellAmount(row[props.value]),
        color: entityColor(label, index),
      };
    });
    const total = entries.reduce((sum, entry) => sum + entry.amount, 0);
    const layout = pie<PieEntry>()
      .value((entry) => entry.amount)
      .sort(null)
      .startAngle(degreesToRadians(START_ANGLE))
      .endAngle(degreesToRadians(END_ANGLE))(entries);
    return layout.map((arc, index) => ({
      ...arc.data,
      index,
      start: arc.startAngle,
      end: arc.endAngle,
      share: total > 0 ? arc.data.amount / total : 0,
      mid: (arc.startAngle + arc.endAngle) / 2,
    }));
  });
  const total = createMemo(() => slices().reduce((sum, slice) => sum + slice.amount, 0));

  const frame = createMemo((): PieFrame => {
    const { width, height } = size();
    const outer = Math.max(0, Math.min(width, height) / 2 - HOVER_OFFSET);
    const fraction = Math.min(MAX_INNER, Math.max(0, props.innerRadius ?? 0));
    return { width, height, cx: width / 2, cy: height / 2, inner: outer * fraction, outer };
  });

  const ready = () => frame().outer > 0 && props.loading !== true;
  const elapsed = createEnterClock(
    ready,
    () => ENTER_DELAY + ENTER_STAGGER * props.data.length + ENTER_DURATION,
    animate,
  );
  const sweep = (index: number) => tweenAt(elapsed(), ENTER_DELAY + ENTER_STAGGER * index, ENTER_DURATION, REVEAL_EASE);

  const hover = createRadialHover(() => slices().length);
  const activeSlice = () => {
    const index = hover.active();
    return index === null ? undefined : slices()[index];
  };

  const hitSlice = (x: number, y: number): number | null => {
    const view = frame();
    const dx = x - view.cx;
    const dy = y - view.cy;
    const distance = Math.hypot(dx, dy);
    if (distance < view.inner || distance > view.outer + HOVER_OFFSET) return null;
    const angle = pointerAngle(dx, dy);
    const found = slices().find((slice) => slice.amount > 0 && angleFraction(angle, slice.start, slice.end) !== null);
    return found?.index ?? null;
  };

  const tooltipTarget = (): RadialTooltipTarget | null => {
    const index = hover.own();
    if (index === null) return null;
    const slice = slices()[index];
    if (!slice) return null;
    const view = frame();
    const anchor = hover.pointer() ?? offsetPoint(view, polar(slice.mid, (view.inner + view.outer) / 2));
    return {
      title: slice.label,
      x: anchor.x,
      y: anchor.y,
      rows: [
        { key: "value", label: props.valueLabel ?? props.value, color: slice.color, value: format(slice.amount) },
        { key: "share", label: t("chart.radial.share"), value: formatShare(slice.share) },
      ],
    };
  };
  const tooltip = createRadialTooltip(tooltipTarget, frame, animate);

  const centerFormat = (value: number) => (props.centerUnit ? defaultFormatValue(value) : format(value));
  const centerValue = () => centerFormat(activeSlice()?.amount ?? total());
  const centerLabel = () => activeSlice()?.label ?? t("chart.radial.total");
  const centerSize = () => frame().inner * 2 - CENTER_INSET;

  const legendItems = createMemo((): LegendListItem[] => {
    const shareIsValue = slices().every((slice) => format(slice.amount) === formatShare(slice.share));
    return slices().map((slice) => ({
      key: slice.key,
      label: slice.label,
      color: slice.color,
      value: format(slice.amount),
      ...(shareIsValue ? {} : { share: formatShare(slice.share) }),
      progress: slice.share,
    }));
  });

  return (
    <figure class="openbot-chart openbot-chart-radial" aria-busy={ariaFlag(props.loading === true)}>
      <div class="openbot-chart-radial-body">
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
            hover.point(hitSlice(x, y), { x, y });
          }}
          onPointerLeave={() => hover.clear()}
          onBlur={() => hover.clear()}
          onKeyDown={(event) => hover.keyDown(event)}
        >
          <Show when={props.loading !== true} fallback={<ChartSkeleton kind="ring" />}>
            <Show when={frame().outer > 0}>
              <svg class="openbot-chart-svg" width={frame().width} height={frame().height} aria-hidden="true">
                <g transform={`translate(${frame().cx},${frame().cy})`}>
                  <For each={slices()} keyed={false}>
                    {(slice, index) => (
                      <PieSliceMark
                        slice={slice()}
                        inner={frame().inner}
                        outer={frame().outer}
                        sweep={sweep(index)}
                        hovered={hover.active() === index}
                        faded={hover.active() !== null && hover.active() !== index}
                        animate={animate()}
                      />
                    )}
                  </For>
                </g>
              </svg>
              <Show when={frame().inner > 0 && centerSize() >= MIN_CENTER}>
                <div class="openbot-chart-labels" aria-hidden="true">
                  <RadialCenter
                    x={frame().cx}
                    y={frame().cy}
                    width={centerSize()}
                    value={centerValue()}
                    unit={props.centerUnit}
                    label={centerLabel()}
                  />
                </div>
              </Show>
              <ChartTooltip state={tooltip()} />
            </Show>
          </Show>
        </div>
        <Show when={(props.legend ?? true) && props.loading !== true}>
          <ChartLegendList
            items={legendItems()}
            active={hover.active()}
            onActive={hover.link}
            maxHeight={props.height}
          />
        </Show>
      </div>
      <ChartDataTable
        data={props.data}
        x={props.label}
        xLabel={props.labelHeader ?? props.label}
        series={[{ key: props.value, label: props.valueLabel ?? props.value }]}
        title={props.title}
        formatValue={format}
      />
    </figure>
  );
}

function PieSliceMark(props: {
  slice: PieSlice;
  inner: number;
  outer: number;
  sweep: number;
  hovered: boolean;
  faded: boolean;
  animate: boolean;
}) {
  const lift = createSpring(
    () => (props.hovered ? HOVER_OFFSET : 0),
    () => props.animate,
    SLICE_SPRING,
  );
  const path = () => {
    const end = props.slice.start + (props.slice.end - props.slice.start) * props.sweep;
    if (end <= props.slice.start + MIN_SWEEP) return "";
    return arcPath({
      inner: props.inner,
      outer: props.outer,
      start: props.slice.start,
      end,
    });
  };
  const shift = () => {
    const offset = polar(props.slice.mid, lift());
    return `translate(${offset.x},${offset.y})`;
  };
  return (
    <path
      class={["openbot-chart-pie-slice", { "is-faded": props.faded }]}
      d={path()}
      fill={props.slice.color}
      transform={shift()}
    />
  );
}

function offsetPoint(view: PieFrame, point: { x: number; y: number }): { x: number; y: number } {
  return { x: view.cx + point.x, y: view.cy + point.y };
}
