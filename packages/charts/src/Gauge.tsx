import { useText } from "@openbot/ui/text";
import { createMemo, For, Show } from "solid-js";
import { useChartFormat } from "./chart-format";
import { createIntro, createSpring, type SpringPhysics } from "./chart-motion";
import { ariaFlag, ChartDataTable, ChartSkeleton, ChartTooltip, plotStyle } from "./chart-parts";
import { createElementSize } from "./chart-size";
import type { ChartRow, ChartValueFormat } from "./chart-types";
import { RadialCenter } from "./radial-center";
import {
  angleFraction,
  arcBounds,
  arcPath,
  clamp01,
  degreesToRadians,
  fitArc,
  outwardTransform,
  type Point,
  pointerAngle,
  polar,
} from "./radial-geometry";
import { createRadialHover, createRadialTooltip, type RadialTooltipTarget } from "./radial-hover";
import "./radial-charts.css";

export type GaugeProps = Readonly<{
  value: number;
  min?: number;
  max?: number;
  title: string;
  label?: string;
  height?: number;
  animate?: boolean;
  loading?: boolean;
  formatValue?: ChartValueFormat;
}>;

type GaugeFrame = Readonly<{
  width: number;
  height: number;
  cx: number;
  cy: number;
  radius: number;
  inner: number;
}>;

type GaugeMark = Readonly<{ key: string; d: string; opacity: number }>;

type GaugePart = Readonly<{ label: string; amount: number; share: number; from: number; to: number; color?: string }>;

const USED_PART = 0;
const REMAINING_PART = 1;
const HIT_SLACK = 6;

const DEFAULT_HEIGHT = 240;
const NOTCHES = 40;
const START = degreesToRadians(-135);
const END = degreesToRadians(135);
const SPAN = END - START;
const CENTER_ROOM = 0.3;
const PADDING = 8;
const RANGE_ROOM = 22;
const NOTCH_DEPTH = 1 / 3;
const CENTER_DROP = 0.08;
const CENTER_WIDTH = 1.3;
const RANGE_OFFSET = 6;
const FILL_DELAY = 120;
const PERCENT = 100;
const FILL_SPRING: SpringPhysics = { stiffness: 49, damping: 14 };
const NOTCH_GAPS = SPAN * 0.25;
const NOTCH = (SPAN - NOTCH_GAPS) / NOTCHES;
const NOTCH_GAP = NOTCH_GAPS / (NOTCHES - 1);
const NOTCH_ANGLES = Array.from({ length: NOTCHES }, (_, index) => {
  const from = START + index * (NOTCH + NOTCH_GAP);
  return { from, to: from + NOTCH };
});

export function Gauge(props: GaugeProps) {
  const { t } = useText();
  const [size, measure] = createElementSize();
  const { formatValue: defaultFormatValue, formatShare } = useChartFormat();
  const format = (value: number) => (props.formatValue ?? defaultFormatValue)(value);
  const min = () => props.min ?? 0;
  const max = () => props.max ?? PERCENT;

  const toFraction = (value: number) => {
    const extent = max() - min();
    return extent > 0 ? clamp01((value - min()) / extent) : 0;
  };

  const frame = createMemo((): GaugeFrame => {
    const { width, height } = size();
    const bounds = arcBounds(START, END, CENTER_ROOM);
    const fit = fitArc(Math.max(0, width - PADDING * 2), Math.max(0, height - PADDING * 2 - RANGE_ROOM), bounds, 1);
    const radius = fit.radius;
    return {
      width,
      height,
      cx: fit.cx + PADDING,
      cy: fit.cy + PADDING,
      radius,
      inner: radius - radius * NOTCH_DEPTH,
    };
  });

  const ready = () => size().width > 0 && props.loading !== true;
  const intro = createIntro(ready, FILL_DELAY);
  const fraction = () => toFraction(props.value);
  const target = () => {
    if (props.animate !== false && intro()) return 0;
    return (Math.round(fraction() * NOTCHES) / NOTCHES) * PERCENT;
  };
  const progress = createSpring(target, () => props.animate !== false, FILL_SPRING);

  const tracks = createMemo((): string[] => {
    const view = frame();
    return NOTCH_ANGLES.map((angle) =>
      arcPath({ inner: view.inner, outer: view.radius, start: angle.from, end: angle.to }),
    );
  });

  const fills = createMemo((): GaugeMark[] => {
    const lit = (progress() / PERCENT) * NOTCHES;
    return tracks().flatMap((d, index) => {
      const opacity = clamp01(lit - index);
      return opacity > 0 ? [{ key: `${index}`, d, opacity }] : [];
    });
  });

  const rangeLabels = createMemo(() => {
    const view = frame();
    const below: Point = { x: 0, y: 1 };
    const middle = (view.inner + view.radius) / 2;
    return [
      { key: "min", angle: START, text: format(min()) },
      { key: "max", angle: END, text: format(max()) },
    ].map((entry) => {
      const at = polar(entry.angle, middle);
      return {
        key: entry.key,
        text: entry.text,
        transform: outwardTransform(view.cx + at.x, view.cy + at.y + RANGE_OFFSET, below),
      };
    });
  });

  const animate = () => props.animate !== false;
  const parts = createMemo((): GaugePart[] => [
    {
      label: props.label ?? t("chart.gauge.value"),
      amount: props.value,
      share: fraction(),
      from: 0,
      to: fraction(),
      color: "var(--chart-1)",
    },
    {
      label: t("chart.gauge.remaining"),
      amount: Math.max(0, max() - props.value),
      share: 1 - fraction(),
      from: fraction(),
      to: 1,
    },
  ]);
  const hover = createRadialHover(() => parts().length);
  const activePart = () => {
    const index = hover.active();
    return index === null ? undefined : parts()[index];
  };

  const hitPart = (x: number, y: number): number | null => {
    const view = frame();
    const dx = x - view.cx;
    const dy = y - view.cy;
    const distance = Math.hypot(dx, dy);
    if (distance < view.inner - HIT_SLACK || distance > view.radius + HIT_SLACK) return null;
    const at = angleFraction(pointerAngle(dx, dy), START, END);
    if (at === null) return null;
    return at < fraction() ? USED_PART : REMAINING_PART;
  };

  const tooltipTarget = (): RadialTooltipTarget | null => {
    const index = hover.own();
    if (index === null) return null;
    const part = parts()[index];
    if (!part) return null;
    const view = frame();
    const tip = polar(START + SPAN * ((part.from + part.to) / 2), (view.inner + view.radius) / 2);
    const anchor = hover.pointer() ?? { x: view.cx + tip.x, y: view.cy + tip.y };
    return {
      title: props.title,
      x: anchor.x,
      y: anchor.y,
      rows: [
        { key: "value", label: part.label, ...(part.color ? { color: part.color } : {}), value: format(part.amount) },
        { key: "share", label: t("chart.radial.share"), value: formatShare(part.share) },
        { key: "maximum", label: t("chart.gauge.maximum"), value: format(max()) },
      ],
    };
  };
  const tooltip = createRadialTooltip(tooltipTarget, frame, animate);

  const centerValue = () => {
    const part = activePart();
    return format(part ? part.amount : props.value);
  };
  const centerLabel = () => {
    const part = activePart();
    if (part && hover.active() === REMAINING_PART) return part.label;
    return props.label ?? "";
  };

  const centerY = () => {
    const view = frame();
    return view.cy + view.radius * CENTER_DROP;
  };

  const tableRows = createMemo((): ChartRow[] => [
    { item: props.label ?? props.title, amount: props.value },
    { item: t("chart.gauge.minimum"), amount: min() },
    { item: t("chart.gauge.maximum"), amount: max() },
  ]);

  return (
    <figure class="openbot-chart openbot-chart-radial" aria-busy={ariaFlag(props.loading === true)}>
      <div
        ref={measure}
        class="openbot-chart-plot"
        style={plotStyle({ height: props.height ?? DEFAULT_HEIGHT })}
        role="img"
        aria-label={`${props.title}: ${format(props.value)}`}
        tabindex="0"
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - bounds.left;
          const y = event.clientY - bounds.top;
          hover.point(hitPart(x, y), { x, y });
        }}
        onPointerLeave={() => hover.clear()}
        onBlur={() => hover.clear()}
        onKeyDown={(event) => hover.keyDown(event)}
      >
        <Show when={props.loading !== true} fallback={<ChartSkeleton kind="arc" />}>
          <Show when={frame().inner > 0}>
            <svg class="openbot-chart-svg" width={frame().width} height={frame().height} aria-hidden="true">
              <g transform={`translate(${frame().cx},${frame().cy})`}>
                <g class={["openbot-chart-gauge-part", { "is-faded": hover.active() === USED_PART }]}>
                  <For each={tracks()} keyed={false}>
                    {(track) => <path class="openbot-chart-gauge-track" d={track()} />}
                  </For>
                </g>
                <g class={["openbot-chart-gauge-part", { "is-faded": hover.active() === REMAINING_PART }]}>
                  <For each={fills()} keyed={false}>
                    {(fill) => (
                      <path
                        class="openbot-chart-gauge-fill"
                        d={fill().d}
                        fill="var(--chart-1)"
                        opacity={fill().opacity}
                      />
                    )}
                  </For>
                </g>
              </g>
            </svg>
            <div class="openbot-chart-labels" aria-hidden="true">
              <RadialCenter
                x={frame().cx}
                y={centerY()}
                width={frame().inner * CENTER_WIDTH}
                value={centerValue()}
                label={centerLabel()}
                gauge
              />
              <For each={rangeLabels()} keyed={false}>
                {(label) => (
                  <span class="openbot-chart-radial-label" style={{ transform: label().transform }}>
                    {label().text}
                  </span>
                )}
              </For>
            </div>
            <ChartTooltip state={tooltip()} />
          </Show>
        </Show>
      </div>
      <ChartDataTable
        data={tableRows()}
        x="item"
        xLabel={props.title}
        series={[{ key: "amount", label: t("chart.gauge.value") }]}
        title={props.title}
        formatValue={format}
      />
    </figure>
  );
}
