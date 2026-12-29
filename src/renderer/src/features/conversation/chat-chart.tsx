import {
  type ChatChartViewProps,
  ChatChartViewProvider,
  type SparklineViewProps,
} from "@openbot/ui/features/conversation/chat-chart-view";
import type { JSX } from "@solidjs/web";
import { Loading, lazy, type ParentProps, Show, untrack } from "solid-js";

const ChatChart = lazy(() => import("@openbot/charts/chat-chart").then((module) => ({ default: module.ChatChart })));
const ArrivingChatChart = lazy(() =>
  import("@openbot/charts/arriving-chat-chart")
    .then((module) => ({ default: module.ArrivingChatChart }))
    .catch(() => import("@openbot/charts/chat-chart").then((module) => ({ default: module.ChatChart }))),
);
const Sparkline = lazy(() => import("@openbot/charts/sparkline").then((module) => ({ default: module.Sparkline })));

function LazySparkline(props: SparklineViewProps): JSX.Element {
  const crosshair = () => (props.variant === "bar" ? "none" : "dashed");
  return (
    <Loading>
      <Sparkline
        {...props}
        x="label"
        value="value"
        formatX={String}
        animate={false}
        dot={props.variant !== "bar"}
        crosshair={crosshair()}
        syncId={props.syncId}
        onHoverChange={props.onHoverChange}
      />
    </Loading>
  );
}

function LazyChatChart(props: ChatChartViewProps): JSX.Element {
  const arriving = untrack(() => props.streaming !== true && props.takeArrival?.() === true);
  return (
    <Loading>
      <Show
        when={arriving && props.streaming !== true}
        fallback={
          <ChatChart
            spec={props.spec}
            title={props.title}
            fit={props.fit}
            syncId={props.syncId}
            streaming={props.streaming}
            onSelectPoint={props.onSelectPoint}
          />
        }
      >
        <ArrivingChatChart
          spec={props.spec}
          title={props.title}
          fit={props.fit}
          syncId={props.syncId}
          onSelectPoint={props.onSelectPoint}
        />
      </Show>
    </Loading>
  );
}

export function ChatChartProvider(props: ParentProps): JSX.Element {
  return (
    <ChatChartViewProvider view={LazyChatChart} sparkline={LazySparkline}>
      {props.children}
    </ChatChartViewProvider>
  );
}
