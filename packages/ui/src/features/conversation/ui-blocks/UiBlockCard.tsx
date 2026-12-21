import type { UiBlockState, UiBlockStatus } from "@openbot/contracts/ui-blocks";
import {
  Badge,
  Bubble,
  BubbleContent,
  Button,
  Check,
  CircleCheck,
  Clock3,
  LoaderCircle,
  Spinner,
  X,
} from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { children, createUniqueId, Match, Show, Switch, untrack } from "solid-js";
import { useText } from "../../../text";
import { cx } from "../../../utils";

export interface UiBlockCardProps extends Pick<UiBlockState, "status"> {
  title?: JSX.Element | undefined;
  subtitle?: JSX.Element | undefined;
  outcome?: string | undefined;
  icon?: JSX.Element | undefined;
  danger?: boolean | undefined;
  busy?: boolean | undefined;
  waiting?: boolean | undefined;
  waitingLabel?: string | undefined;
  outcomeBadge?: boolean | undefined;
  outcomeIcon?: JSX.Element | undefined;
  answerInBody?: boolean | undefined;
  error?: string | undefined;
  onSkip?: (() => void) | undefined;
  actions?: JSX.Element | undefined;
  inlineActions?: boolean | undefined;
  footerStart?: JSX.Element | undefined;
  class?: string | undefined;
  elementRef?: ((element: HTMLElement) => void) | undefined;
  children?: JSX.Element;
}

const outcomes = {
  answered: { key: "uiBlock.status.answered", icon: CircleCheck },
  expired: { key: "uiBlock.outcome.expired", icon: Clock3 },
  closed: { key: "uiBlock.outcome.closed", icon: X },
} as const;

function OutcomeLine(props: { status: Exclude<UiBlockStatus, "pending">; text: string }) {
  const Icon = outcomes[props.status].icon;
  const className = () => (props.status === "answered" ? "ui-block-outcome-check" : "");
  return (
    <p data-status={props.status} class="ui-block-outcome">
      <Icon class={className()} aria-hidden="true" />
      <span class="ui-block-outcome-text">{props.text}</span>
    </p>
  );
}

function slot(read: () => JSX.Element) {
  const content = children(read);
  const present = () => content.toArray().some((node) => Boolean(node) || node === 0);
  return { content, present };
}

export function UiBlockCard(props: UiBlockCardProps) {
  const { t } = useText();
  const heading = slot(() => props.title);
  const subtitle = slot(() => props.subtitle);
  const icon = slot(() => props.icon);
  const outcomeIcon = slot(() => props.outcomeIcon);
  const actions = slot(() => props.actions);
  const titleId = createUniqueId();
  const labelId = () => (heading.present() ? titleId : undefined);
  const outcomeText = () => {
    if (props.outcome?.trim()) return props.outcome;
    return props.status === "pending" ? "" : t(outcomes[props.status].key);
  };
  const footerOutcome = () => {
    if (props.status === "pending" || props.outcomeBadge) return;
    if (props.answerInBody && props.status === "answered") return;
    return props.status;
  };
  const pending = () => props.status === "pending";
  const waiting = () => props.waiting === true && pending() && props.busy !== true;
  const headerOutcome = () => props.outcomeBadge === true && !pending();
  const openedPending = untrack(() => props.status === "pending");
  const settled = () => openedPending && !pending();
  const badgeVariant = () => (props.status === "answered" ? ("success-light" as const) : ("outline" as const));
  return (
    <Bubble
      variant="muted"
      class={cx("ui-block-card", props.class)}
      data-status={props.status}
      data-danger={props.danger ? "" : undefined}
      data-inline-actions={props.inlineActions ? "" : undefined}
      data-settled={settled() ? "" : undefined}
      ref={(element: HTMLDivElement) => props.elementRef?.(element)}
    >
      <BubbleContent
        as="article"
        class="ui-block-content"
        aria-labelledby={labelId()}
        aria-busy={props.busy ? "true" : undefined}
      >
        <Show when={heading.present() || subtitle.present() || icon.present() || waiting() || headerOutcome()}>
          <header class="ui-block-header">
            {icon.content()}
            <div class="ui-block-heading">
              <Show when={heading.present()}>
                <h3 id={titleId} class="ui-block-title">
                  {heading.content()}
                </h3>
              </Show>
              <Show when={subtitle.present()}>
                <p class="ui-block-subtitle">{subtitle.content()}</p>
              </Show>
            </div>
            <Show when={waiting()}>
              <Badge variant="warning-light" class="ui-block-status conversation-interaction-status" role="status">
                <LoaderCircle class="conversation-interaction-spinner" data-icon="inline-start" aria-hidden="true" />
                {props.waitingLabel ?? t("uiBlock.status.waiting")}
              </Badge>
            </Show>
            <Show when={headerOutcome()}>
              <Badge variant={badgeVariant()} class="ui-block-status conversation-interaction-status" role="status">
                <Switch fallback={<X data-icon="inline-start" aria-hidden="true" />}>
                  <Match when={outcomeIcon.present()}>{outcomeIcon.content()}</Match>
                  <Match when={props.status === "answered"}>
                    <Check data-icon="inline-start" aria-hidden="true" />
                  </Match>
                  <Match when={props.status === "expired"}>
                    <Clock3 data-icon="inline-start" aria-hidden="true" />
                  </Match>
                </Switch>
                {outcomeText()}
              </Badge>
            </Show>
          </header>
        </Show>
        <div class="ui-block-body">{props.children}</div>
        <Show when={pending() && props.error}>
          <p class="ui-block-error" role="alert">
            {props.error}
          </p>
        </Show>
        <Show when={pending() && (actions.present() || props.onSkip)}>
          <footer class="ui-block-card-footer">
            {props.footerStart}
            <Show when={props.busy}>
              <span class="ui-block-sending" role="status">
                <Spinner size="sm" />
                {t("common.sending")}
              </span>
            </Show>
            <span class="ui-block-actions">
              <Show when={props.onSkip}>
                {(skip) => (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    class="ui-block-skip"
                    aria-describedby={labelId()}
                    disabled={props.busy === true}
                    onClick={() => skip()()}
                  >
                    {t("uiBlock.skip")}
                  </Button>
                )}
              </Show>
              {actions.content()}
            </span>
          </footer>
        </Show>
        <Show when={footerOutcome()} keyed>
          {(status) => <OutcomeLine status={status} text={outcomeText()} />}
        </Show>
      </BubbleContent>
    </Bubble>
  );
}
