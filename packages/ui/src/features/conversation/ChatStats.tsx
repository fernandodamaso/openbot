import { type DashboardStatTile, parseDashboardStats, parseStreamingDashboardStats } from "@openbot/contracts/ipc";
import { Button } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { Dynamic } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";
import { useSparklineView } from "./chat-chart-view";

function toneColor(tone: DashboardStatTile["tone"]) {
  if (tone === "good") return "var(--openbot-chart-positive)";
  if (tone === "bad") return "var(--openbot-chart-negative)";
  return "var(--openbot-chart-1)";
}

function statQuote(tile: DashboardStatTile): string {
  const parts = [tile.label, tile.value].filter(Boolean).join(": ");
  return tile.note ? `${parts} (${tile.note})` : parts;
}

function ChatStatTile(props: {
  tile: DashboardStatTile;
  syncId?: string | undefined;
  onQuote?: ((text: string) => void) | undefined;
}) {
  const { format } = useText();
  const Sparkline = useSparklineView();
  const [hovered, setHovered] = createSignal<number | null>(null);
  const points = createMemo(() =>
    (props.tile.trend ?? []).map((value, index) => ({ label: String(index + 1), value })),
  );
  const formatValue = (value: number) => format.number(value, { maximumFractionDigits: 2 });
  const hoveredValue = () => {
    const index = hovered();
    if (index === null) return undefined;
    const value = props.tile.trend?.[index];
    return value === undefined ? undefined : formatValue(value);
  };
  const head = () => (
    <>
      <Show when={props.tile.label}>
        <span class="message-stat-label">{props.tile.label}</span>
      </Show>
      <span class="message-stat-value">{hoveredValue() ?? props.tile.value}</span>
      <Show when={props.tile.note}>{(note) => <span class="message-stat-note">{note()}</span>}</Show>
    </>
  );
  return (
    <div class="message-stat-card" data-tone={props.tile.tone} data-interactive={props.onQuote ? "" : undefined}>
      <Show when={props.onQuote} fallback={<div class="message-stat-head">{head()}</div>}>
        {(onQuote) => (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            class="message-stat-head message-stat-head-button"
            onClick={() => onQuote()(statQuote(props.tile))}
          >
            {head()}
          </Button>
        )}
      </Show>
      <Show when={points().length >= 2 && Sparkline}>
        {(sparkline) => (
          <div class="message-stat-sparkline">
            <Dynamic
              component={sparkline()}
              data={points()}
              title={props.tile.label || props.tile.value}
              variant="line"
              color={toneColor(props.tile.tone)}
              formatValue={formatValue}
              onHoverChange={setHovered}
              syncId={props.syncId}
            />
          </div>
        )}
      </Show>
    </div>
  );
}

export function parsedChatStats(code: string, streaming: boolean): DashboardStatTile[] {
  return streaming ? parseStreamingDashboardStats(code) : parseDashboardStats(code);
}

export function ChatStats(props: {
  tiles: readonly DashboardStatTile[];
  onQuote?: ((text: string) => void) | undefined;
}) {
  const syncGroup = createUniqueId();
  const sharedTrendLength = createMemo(() => {
    const lengths = props.tiles.flatMap((tile) => (tile.trend && tile.trend.length >= 2 ? [tile.trend.length] : []));
    return lengths.length > 1 && lengths.every((length) => length === lengths[0]) ? lengths[0] : null;
  });
  return (
    <div class="message-stats-grid">
      <For each={props.tiles} keyed={false}>
        {(tile) => (
          <ChatStatTile
            tile={tile()}
            syncId={sharedTrendLength() !== null ? `stats-${syncGroup}` : undefined}
            onQuote={props.onQuote}
          />
        )}
      </For>
    </div>
  );
}
