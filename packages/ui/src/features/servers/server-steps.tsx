import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { CircleCheck, CircleDot, TriangleAlert } from "../../icons";
import { Spinner } from "../../surface";

export type StepStatus = "done" | "active" | "failed" | "pending";

function StepIcon(props: { status: StepStatus }): JSX.Element {
  return (
    <Show when={props.status !== "active"} fallback={<Spinner />}>
      <Show when={props.status !== "done"} fallback={<CircleCheck />}>
        <Show when={props.status === "failed"} fallback={<CircleDot />}>
          <TriangleAlert />
        </Show>
      </Show>
    </Show>
  );
}

export function StepRow(props: {
  status: StepStatus;
  label: string;
  detail: string;
  children?: JSX.Element;
}): JSX.Element {
  return (
    <li
      class="restart-server-step"
      data-status={props.status}
      aria-current={props.status === "active" ? "step" : undefined}
    >
      <span class="restart-server-step-icon" aria-hidden="true">
        <StepIcon status={props.status} />
      </span>
      <span class="restart-server-step-text">
        <span class="restart-server-step-label">{props.label}</span>
        <span class="restart-server-step-detail">{props.detail}</span>
        {props.children}
      </span>
    </li>
  );
}

export function formatElapsed(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
