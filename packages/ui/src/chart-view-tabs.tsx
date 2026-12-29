import type { ChatChartView } from "@openbot/contracts/chat-chart";
import { For, Show } from "solid-js";
import { Button } from "./button";

export function ChartViewTabs(props: {
  views: readonly ChatChartView[] | undefined;
  selected: number;
  label: string;
  onSelect: (index: number) => void;
}) {
  return (
    <Show when={(props.views?.length ?? 0) > 1}>
      <fieldset class="openbot-chart-views" aria-label={props.label}>
        <For each={props.views} keyed={false}>
          {(view, index) => (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              class={["openbot-chart-view-tab", { "is-selected": props.selected === index }]}
              aria-pressed={props.selected === index ? "true" : "false"}
              onClick={() => props.onSelect(index)}
            >
              {view().label}
            </Button>
          )}
        </For>
      </fieldset>
    </Show>
  );
}
