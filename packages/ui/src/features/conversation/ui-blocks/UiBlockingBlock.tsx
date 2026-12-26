import type { UiBlockSpec } from "@openbot/contracts/ui-blocks";
import { Match, Switch } from "solid-js";
import { UiChoiceBlock } from "./UiChoiceBlock";
import { UiConfirmBlock, type UiConfirmBlockProps } from "./UiConfirmBlock";
import { UiFormBlock } from "./UiFormBlock";

export interface UiBlockingBlockProps extends Omit<UiConfirmBlockProps, "spec" | "onDraftChange"> {
  spec: UiBlockSpec;
  onPreviewDraftChange?: UiConfirmBlockProps["onDraftChange"];
}

export function UiBlockingBlock(props: UiBlockingBlockProps) {
  const form = () => props.spec.type === "form" && props.spec;
  const confirmation = () => props.spec.type === "confirm" && props.spec;
  const selection = () => (props.spec.type === "quick_replies" || props.spec.type === "choice") && props.spec;

  return (
    <Switch>
      <Match when={form()}>{(spec) => <UiFormBlock {...props} spec={spec()} />}</Match>
      <Match when={selection()}>{(spec) => <UiChoiceBlock {...props} spec={spec()} />}</Match>
      <Match when={confirmation()}>
        {(spec) => <UiConfirmBlock {...props} spec={spec()} onDraftChange={props.onPreviewDraftChange} />}
      </Match>
    </Switch>
  );
}
