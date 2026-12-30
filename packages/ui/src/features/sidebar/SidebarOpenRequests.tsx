import { ArrowUpRight, Button, ChevronDown, ChevronRight, Popover } from "@openbot/ui";
import { createScrollFades } from "@openbot/ui/components/createScrollFades";
import { QuestionPromptBubble } from "@openbot/ui/components/QuestionPromptBubble";
import { createEffect, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { CardAgent } from "../conversation/CardAgent";
import { ApprovalCard } from "../conversation/ConversationPrompts";
import { createClock, relativeTime } from "../dashboard/dashboard-time";
import { SidebarWaitIcon } from "./SidebarAgentIndicator";
import { SIDEBAR_WAIT_TITLE } from "./sidebar-filtering";
import type { SidebarOpenRequest, SidebarOpenRequests as SidebarOpenRequestsModel } from "./sidebar-open-requests";

export function SidebarOpenRequests(props: { model: SidebarOpenRequestsModel; title: string }) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  return (
    <Popover.Root open={open()} onOpenChange={setOpen} placement="right-start" gutter={14}>
      <Popover.Trigger
        as={Button}
        variant="ghost"
        size="xs"
        class="sidebar-open-requests-trigger"
        aria-label={t("sidebar.openRequests.label", { count: props.model.items.length })}
      >
        <span>{props.title}</span>
        <span class="sidebar-waiting-group-count" aria-hidden="true">
          {props.model.items.length}
        </span>
        <ChevronRight class="sidebar-open-requests-trigger-icon" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content class="ui-action-menu sidebar-open-requests" aria-label={t("sidebar.openRequests.title")}>
          <OpenRequestList model={props.model} onClose={() => setOpen(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function OpenRequestList(props: { model: SidebarOpenRequestsModel; onClose: () => void }) {
  const now = createClock();
  const fades = createScrollFades();
  onSettled(() => fades.stop);
  const [expandedId, setExpandedId] = createSignal<string | null>(
    untrack(() => {
      const [only, second] = props.model.items;
      return only?.answerable && !second ? only.id : null;
    }),
  );
  createEffect(expandedId, () => {
    fades.measure();
  });
  return (
    <ul class={["sidebar-open-requests-list", fades.classes()]} ref={fades.bind} onScroll={fades.measure}>
      <For each={props.model.items} keyed={(request) => request.id}>
        {(request) => (
          <OpenRequestRow
            model={props.model}
            request={request()}
            now={now()}
            expanded={request().answerable && expandedId() === request().id}
            onToggle={() => setExpandedId((current) => (current === request().id ? null : request().id))}
            onOpen={() => {
              props.onClose();
              props.model.onOpen(request());
            }}
          />
        )}
      </For>
    </ul>
  );
}

function OpenRequestRow(props: {
  model: SidebarOpenRequestsModel;
  request: SidebarOpenRequest;
  now: number;
  expanded: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const { format, sourceText, t } = useText();
  const age = () => (props.request.askedAt ? relativeTime(props.request.askedAt, props.now, format.locale) : undefined);
  const detail = () =>
    props.request.detail ? sourceText(props.request.detail) : t(SIDEBAR_WAIT_TITLE[props.request.kind]);
  const question = () => (props.request.kind === "question" ? props.request : undefined);
  const approval = () => (props.request.kind === "approval" ? props.request : undefined);
  return (
    <li class="sidebar-open-request" data-expanded={props.expanded ? "" : undefined}>
      <div class="sidebar-open-request-head">
        <Button
          variant="ghost"
          size="sm"
          class="sidebar-open-request-row"
          aria-expanded={props.request.answerable ? (props.expanded ? "true" : "false") : undefined}
          onClick={() => (props.request.answerable ? props.onToggle() : props.onOpen())}
        >
          <AgentAvatar agent={props.request.agent} motion="idle" mood="waiting" />
          <span class="sidebar-open-request-copy">
            <span class="sidebar-open-request-heading">
              <strong dir="auto">{props.request.agent.name}</strong>
              <Show when={props.request.place}>
                {(place) => (
                  <span class="sidebar-open-request-place" dir="auto">
                    {place()}
                  </span>
                )}
              </Show>
              <Show when={age()}>{(shown) => <span class="sidebar-open-request-age">{shown()}</span>}</Show>
            </span>
            <span class="sidebar-open-request-detail">
              <SidebarWaitIcon reason={props.request.kind} />
              <span dir="auto">{detail()}</span>
            </span>
          </span>
          <Show when={props.request.answerable}>
            <ChevronDown class="sidebar-open-request-chevron" aria-hidden="true" />
          </Show>
        </Button>
        <Show when={props.request.answerable}>
          <Button
            variant="ghost"
            size="icon-sm"
            class="sidebar-open-request-jump"
            aria-label={t("island.action.openChat")}
            onClick={() => props.onOpen()}
          >
            <ArrowUpRight aria-hidden="true" />
          </Button>
        </Show>
      </div>
      <Show when={props.expanded}>
        <CardAgent agent={props.request.agent}>
          <div class="sidebar-open-request-card">
            <Show when={question()}>
              {(current) => {
                const draft = untrack(() => props.model.answerDraft(current()));
                return (
                  <QuestionPromptBubble
                    questions={current().questions}
                    ignoresEarlyClicks
                    sendShortcut={props.model.sendShortcut}
                    drafts={draft.value}
                    onDraftsChange={draft.keep}
                    onSubmit={(answers) => props.model.onAnswer(current(), answers)}
                    onOpenLink={props.model.onOpenLink}
                  />
                );
              }}
            </Show>
            <Show when={approval()}>
              {(current) => (
                <ApprovalCard
                  approval={current().approval}
                  agentName={props.request.agent.name}
                  media={props.model.media}
                  wholeApproval={props.model.wholeApproval}
                  onApprove={() => props.model.onRespond(current(), "accept")}
                  onReject={() => props.model.onRespond(current(), "decline")}
                />
              )}
            </Show>
          </div>
        </CardAgent>
      </Show>
    </li>
  );
}
