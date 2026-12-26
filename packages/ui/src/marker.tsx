import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";
import { cx } from "./utils";

export function Marker(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const others = omit(props, "class");
  return <div data-slot="marker" class={cx("ui-marker", props.class)} {...others} />;
}

export function MarkerIcon(props: JSX.HTMLAttributes<HTMLSpanElement>): JSX.Element {
  const others = omit(props, "class");
  return <span data-slot="marker-icon" class={cx("ui-marker-icon", props.class)} {...others} />;
}

export function MarkerContent(props: JSX.HTMLAttributes<HTMLSpanElement>): JSX.Element {
  const others = omit(props, "class");
  return <span data-slot="marker-content" class={cx("ui-marker-content", props.class)} {...others} />;
}
