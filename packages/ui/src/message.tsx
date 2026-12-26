import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";
import { cx } from "./utils";

export function MessageGroup(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const others = omit(props, "class");
  return <div data-slot="message-group" class={cx("ui-message-group", props.class)} {...others} />;
}

export interface MessageProps extends JSX.HTMLAttributes<HTMLDivElement> {
  align?: "start" | "end";
}

export function Message(props: MessageProps): JSX.Element {
  const others = omit(props, "align", "class");
  return (
    <div data-slot="message" data-align={props.align ?? "start"} class={cx("ui-message", props.class)} {...others} />
  );
}

export function MessageAvatar(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const others = omit(props, "class");
  return <div data-slot="message-avatar" class={cx("ui-message-avatar", props.class)} {...others} />;
}

export function MessageContent(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const others = omit(props, "class");
  return <div data-slot="message-content" class={cx("ui-message-content", props.class)} {...others} />;
}

export function MessageHeader(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const others = omit(props, "class");
  return <div data-slot="message-header" class={cx("ui-message-header", props.class)} {...others} />;
}

export function MessageFooter(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const others = omit(props, "class");
  return <div data-slot="message-footer" class={cx("ui-message-footer", props.class)} {...others} />;
}
