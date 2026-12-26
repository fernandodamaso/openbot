import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useChartFormat } from "./chart-format";
import { createChartHover } from "./chart-hover";
import { createSpring } from "./chart-motion";
import {
  ariaFlag,
  ChartSkeleton,
  ChartTableFallback,
  ChartTooltip,
  plotStyle,
  sidePlacement,
  type TooltipRow,
  type TooltipState,
} from "./chart-parts";
import { createElementSize } from "./chart-size";
import type { ChartValueFormat } from "./chart-types";
import "./flow-charts.css";

const GAP = 4;
const SPREAD = 0.44;
const CURVE = 0.55;
const RING_SHRINK = 0.35;
const RING_MIN_OPACITY = 0.18;
const RING_OPACITY_RANGE = 0.65;
const HOVER_GROW = 0.12;
const STAGGER_MS = 120;
const LABEL_DELAY_MS = 250;
const LAYERS = 3;
const COLOR = "var(--chart-1)";
const DEFAULT_ASPECT = "2.2 / 1";

export type FunnelStage = Readonly<{
  label: string;
  value: number;
}>;

type FunnelConversion = "first" | "previous";

export type FunnelChartProps = Readonly<{
  data: readonly FunnelStage[];
  title: string;
  valueLabel?: string;
  height?: number;
  aspectRatio?: string;
  animate?: boolean;
  loading?: boolean;
  formatValue?: ChartValueFormat;
}>;

type Ring = Readonly<{ d: string; opacity: number }>;

type Segment = Readonly<{
  index: number;
  label: string;
  value: string;
  percent: string;
  box: JSX.CSSProperties;
  width: number;
  height: number;
  rings: readonly Ring[];
  enterStyle: JSX.CSSProperties;
  labelStyle: JSX.CSSProperties;
  centerX: number;
  centerY: number;
}>;

type Pointer = Readonly<{ x: number; y: number }>;

export function FunnelChart(props: FunnelChartProps) {
  const { t } = useText();
  const [size, measure] = createElementSize();
  const hover = createChartHover(() => ({ start: 0, end: props.data.length - 1 }));
  const [pointer, setPointer] = createSignal<Pointer | null>(null);
  const { formatValue: defaultFormatValue, formatPreciseShare, formatShare } = useChartFormat();
  const formatValue = (value: number) => (props.formatValue ?? defaultFormatValue)(value);
  const ready = () => size().width > 0 && size().height > 0 && props.data.length > 0;

  const segments = createMemo((): Segment[] => {
    const { width, height } = size();
    const stages = props.data;
    const count = stages.length;
    const first = Math.max(0, stages[0]?.value ?? 0);
    const segWidth = segmentLength(width, count);
    const share = (value: number) => (first > 0 ? Math.max(0, value) / first : 0);
    return stages.map((stage, index) => {
      const start = share(stage.value);
      const end = share(stages[Math.min(index + 1, count - 1)]?.value ?? 0);
      const left = (segWidth + GAP) * index;
      const rings = Array.from({ length: LAYERS }, (_, ring) => ({
        d: segmentPath(start, end, segWidth, height, 1 - (ring / LAYERS) * RING_SHRINK),
        opacity: RING_MIN_OPACITY + (ring / (LAYERS - 1)) * RING_OPACITY_RANGE,
      }));
      const delay = index * STAGGER_MS;
      return {
        index,
        label: stage.label,
        value: formatValue(stage.value),
        percent: formatShare(conversionShare(stages, index, "first")),
        box: { left: `${left}px`, top: "0px", width: `${segWidth}px`, height: `${height}px` },
        width: segWidth,
        height,
        rings,
        enterStyle: { "animation-delay": `${delay}ms`, "transform-origin": "left center" },
        labelStyle: { "animation-delay": `${delay + LABEL_DELAY_MS}ms` },
        centerX: left + segWidth / 2,
        centerY: height / 2,
      };
    });
  });

  const activeIndex = () => hover.hover.index;
  const isActive = () => activeIndex() !== null;
  const isDimmed = (index: number) => isActive() && activeIndex() !== index;

  const anchor = createMemo((): Pointer | null => {
    const index = activeIndex();
    if (index === null) return null;
    const own = pointer();
    if (own) return own;
    const segment = segments()[index];
    return segment ? { x: segment.centerX, y: segment.centerY } : null;
  });
  const shownAnchor = createMemo<Pointer | null>((previous) => anchor() ?? previous ?? null);
  const shownIndex = createMemo<number | null>((previous) => activeIndex() ?? previous ?? null);
  const tooltipX = createSpring(() => shownAnchor()?.x ?? 0, isActive);
  const tooltipY = createSpring(() => shownAnchor()?.y ?? 0, isActive);

  const tooltip = createMemo((): TooltipState => {
    const index = shownIndex();
    const stage = index === null ? undefined : props.data[index];
    const segment = index === null ? undefined : segments()[index];
    const rows: TooltipRow[] = [];
    if (stage && segment && index !== null) {
      rows.push({
        key: "value",
        label: props.valueLabel ?? t("chart.flow.value"),
        color: COLOR,
        value: segment.value,
      });
      rows.push({
        key: "first",
        label: t("chart.funnel.ofFirst"),

        value: formatPreciseShare(conversionShare(props.data, index, "first")),
      });
      if (index > 0) {
        rows.push({
          key: "previous",
          label: t("chart.funnel.fromPrevious"),

          value: formatPreciseShare(conversionShare(props.data, index, "previous")),
        });
      }
    }
    return {
      visible: isActive(),
      x: tooltipX(),
      y: tooltipY(),
      width: size().width,
      placement: sidePlacement(tooltipX(), size().width),
      title: stage?.label ?? "",
      rows,
    };
  });

  const grows = () => props.animate !== false;

  return (
    <figure class="openbot-chart openbot-chart-funnel" aria-busy={ariaFlag(props.loading === true)}>
      <div
        ref={measure}
        class="openbot-chart-plot openbot-chart-funnel-plot"
        style={plotStyle({
          height: props.height,
          aspectRatio: props.aspectRatio ?? DEFAULT_ASPECT,
        })}
        role="img"
        aria-label={props.title}
        tabindex="0"
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          setPointer({ x: event.clientX - bounds.left, y: event.clientY - bounds.top });
        }}
        onPointerLeave={() => {
          setPointer(null);
          hover.clear();
        }}
        onBlur={() => hover.clear()}
        onKeyDown={(event) => {
          setPointer(null);
          hover.onKeyDown(event);
        }}
      >
        <Show when={props.loading !== true} fallback={<ChartSkeleton kind="bars-vertical" />}>
          <Show when={ready()}>
            <For each={segments()} keyed={false}>
              {(segment) => (
                <div
                  class={[
                    "openbot-chart-funnel-segment",
                    { "is-dimmed": isDimmed(segment().index), "is-active": activeIndex() === segment().index },
                  ]}
                  style={segment().box}
                >
                  <div
                    class={["openbot-chart-funnel-shape", { "openbot-chart-funnel-enter": grows() }]}
                    style={segment().enterStyle}
                  >
                    <svg
                      class="openbot-chart-funnel-svg"
                      width={segment().width}
                      height={segment().height}
                      aria-hidden="true"
                    >
                      <For each={segment().rings} keyed={false}>
                        {(ring, ringIndex) => {
                          const scale = createSpring(
                            () => (activeIndex() === segment().index ? 1 + (ringIndex / (LAYERS - 1)) * HOVER_GROW : 1),
                            () => true,
                            { stiffness: 300 - ringIndex * 60, damping: 24 - ringIndex * 3 },
                          );
                          return (
                            <path
                              d={ring().d}
                              fill={COLOR}
                              opacity={ring().opacity}
                              transform={ringTransform(segment().height / 2, scale())}
                            />
                          );
                        }}
                      </For>
                    </svg>
                  </div>
                </div>
              )}
            </For>
            <For each={segments()} keyed={false}>
              {(segment) => (
                <div
                  class={["openbot-chart-funnel-cell", { "is-dimmed": isDimmed(segment().index) }]}
                  style={segment().box}
                  aria-hidden="true"
                  onPointerEnter={() => hover.select(segment().index, null)}
                  onPointerLeave={() => hover.clear()}
                >
                  <div
                    class={["openbot-chart-funnel-label", { "openbot-chart-funnel-label-intro": grows() }]}
                    style={segment().labelStyle}
                  >
                    <span class="openbot-chart-funnel-slot is-value">
                      <span class="openbot-chart-funnel-value">{segment().value}</span>
                    </span>
                    <span class="openbot-chart-funnel-slot is-percent">
                      <span class="openbot-chart-funnel-percent">{segment().percent}</span>
                    </span>
                    <span class="openbot-chart-funnel-slot is-name">
                      <span class="openbot-chart-funnel-name">{segment().label}</span>
                    </span>
                  </div>
                </div>
              )}
            </For>
            <ChartTooltip state={tooltip()} />
          </Show>
        </Show>
      </div>
      <ChartTableFallback>
        <FunnelDataTable {...props} />
      </ChartTableFallback>
    </figure>
  );
}

function FunnelDataTable(props: FunnelChartProps) {
  const { t } = useText();
  const { formatValue: defaultFormatValue, formatPreciseShare } = useChartFormat();
  const formatValue = (value: number) => (props.formatValue ?? defaultFormatValue)(value);
  return (
    <div class="openbot-chart-sr-only">
      <table>
        <caption>{props.title}</caption>
        <thead>
          <tr>
            <th scope="col">{t("chart.funnel.stage")}</th>
            <th scope="col">{props.valueLabel ?? t("chart.flow.value")}</th>
            <th scope="col">{t("chart.funnel.ofFirst")}</th>
            <th scope="col">{t("chart.funnel.fromPrevious")}</th>
          </tr>
        </thead>
        <tbody>
          <For each={props.data} keyed={false}>
            {(stage, index) => (
              <tr>
                <th scope="row">{stage().label}</th>
                <td>{formatValue(stage().value)}</td>
                <td>{formatPreciseShare(conversionShare(props.data, index, "first"))}</td>
                <td>{formatPreciseShare(conversionShare(props.data, index, "previous"))}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

function conversionShare(stages: readonly FunnelStage[], index: number, base: FunnelConversion): number {
  const value = stages[index]?.value ?? 0;
  const reference = base === "first" ? stages[0]?.value : stages[Math.max(0, index - 1)]?.value;
  return reference !== undefined && reference > 0 ? value / reference : 0;
}

function segmentLength(length: number, count: number): number {
  return Math.max(0, (length - GAP * (count - 1)) / Math.max(1, count));
}

function ringTransform(center: number, scale: number): string {
  if (scale === 1) return "";
  return `translate(0 ${center}) scale(1 ${scale}) translate(0 ${-center})`;
}

function segmentPath(start: number, end: number, width: number, height: number, layerScale: number): string {
  const middle = height / 2;
  const left = start * height * SPREAD * layerScale;
  const right = end * height * SPREAD * layerScale;
  const control = width * CURVE;
  return [
    `M 0 ${middle - left}`,
    `C ${control} ${middle - left}, ${width - control} ${middle - right}, ${width} ${middle - right}`,
    `L ${width} ${middle + right}`,
    `C ${width - control} ${middle + right}, ${control} ${middle + left}, 0 ${middle + left}`,
    "Z",
  ].join(" ");
}
