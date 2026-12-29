import { DASHBOARD_LIMITS, type DashboardCard, type DashboardCardButton } from "@openbot/contracts/ipc";
import { Button, Check, LayoutDashboard, Popover, Textarea } from "@openbot/ui";
import type { AgentPickerAgent } from "@openbot/ui/features/agents/AgentPicker";
import { AgentSearchSelect } from "@openbot/ui/features/agents/AgentSearchSelect";
import { ReferenceChip } from "@openbot/ui/reference-chip";
import { useText } from "@openbot/ui/text";
import { createSignal, For, Show } from "solid-js";

export type SendDashboardCardMessage = (agentId: string, text: string) => Promise<boolean>;

export interface DashboardCardDraft {
  card: DashboardCard;
  key: string;
  text: string;
  choice?: { label: string; action: string } | undefined;
  anchor: HTMLElement;
}

export interface DashboardCardActions {
  open: (draft: DashboardCardDraft) => void;
  sent: (card: DashboardCard, key: string) => boolean;
}

function sentKey(card: DashboardCard, key: string): string {
  return [card.id, key].join("\n");
}

function buttonKey({ label, message }: DashboardCardButton): string {
  return ["button:", label, message].join("\n");
}

export function DashboardCardButtons(props: {
  card: DashboardCard;
  buttons: readonly DashboardCardButton[];
  place: DashboardCardButton["place"];
  actions: DashboardCardActions;
}) {
  return (
    <div class="dashboard-card-buttons" data-place={props.place}>
      <For each={props.buttons.slice(0, DASHBOARD_LIMITS.buttons)} keyed={(button) => button.label}>
        {(button) => (
          <Button
            size="xs"
            variant={button().primary ? "default" : "outline"}
            title={button().label}
            onClick={(event) =>
              props.actions.open({
                card: props.card,
                key: buttonKey(button()),
                text: button().message,
                anchor: event.currentTarget,
              })
            }
          >
            <Show when={props.actions.sent(props.card, buttonKey(button()))}>
              <Check aria-hidden="true" />
            </Show>
            <span class="dashboard-card-button-label">{button().label}</span>
          </Button>
        )}
      </For>
    </div>
  );
}

export function createDashboardCardMessage() {
  const [draft, setDraft] = createSignal<DashboardCardDraft | null>(null);
  const [opened, setOpened] = createSignal(false);
  const [agentId, setAgentId] = createSignal("");
  const [text, setText] = createSignal("");
  const [sending, setSending] = createSignal(false);
  const [sentKeys, setSentKeys] = createSignal<ReadonlySet<string>>(new Set());
  const actions: DashboardCardActions = {
    open: (next) => {
      if (sending()) return;
      setDraft(next);
      setAgentId(next.card.agentId);
      setText(next.text);
      setOpened(true);
    },
    sent: (card, key) => sentKeys().has(sentKey(card, key)),
  };
  return {
    actions,
    draft,
    opened,
    setOpened,
    agentId,
    setAgentId,
    text,
    setText,
    sending,
    setSending,
    markSent: ({ card, key }: DashboardCardDraft) => setSentKeys((keys) => new Set([...keys, sentKey(card, key)])),
  };
}

export function DashboardCardMessagePopover(props: {
  message: ReturnType<typeof createDashboardCardMessage>;
  agents: readonly AgentPickerAgent[];
  agentName: (agentId: string) => string | undefined;
  onSend: SendDashboardCardMessage;
}) {
  const { t } = useText();
  let input: HTMLTextAreaElement | undefined;
  let place: { x: number; y: number; width: number; height: number } | undefined;
  const anchorRect = (anchor?: HTMLElement) => {
    if (anchor?.isConnected) {
      const { x, y, width, height } = anchor.getBoundingClientRect();
      place = { x, y, width, height };
    }
    return place;
  };
  const label = () =>
    t("dashboard.doc.ask.label", {
      agent: props.agentName(props.message.agentId()) ?? t("dashboard.doc.agentFallback"),
    });
  const send = async () => {
    const draft = props.message.draft();
    const request = props.message.text().trim();
    if (!draft || request === "" || props.message.sending()) return;
    const { card, choice } = draft;
    const parts = [t("dashboard.card.message.prompt", { title: card.title, id: card.id, request })];
    if (choice) parts.push(t("dashboard.doc.prompt.choice", { choice: choice.label, action: choice.action }));
    props.message.setSending(true);
    const sent = await props.onSend(props.message.agentId(), parts.join("\n\n")).catch(() => false);
    props.message.setSending(false);
    if (!sent) {
      props.message.setOpened(true);
      return;
    }
    props.message.markSent(draft);
    if (!props.message.opened()) return;
    props.message.setOpened(false);
    draft.anchor.focus({ preventScroll: true });
  };
  return (
    <Popover.Root
      open={props.message.opened()}
      onOpenChange={props.message.setOpened}
      anchorRef={() => props.message.draft()?.anchor}
      getAnchorRect={anchorRect}
      placement="bottom-start"
      gutter={6}
      overflowPadding={16}
    >
      <Popover.Portal>
        <Popover.Content
          class="ui-popover-menu-surface dashboard-card-message"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            input?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            props.message.draft()?.anchor.focus({ preventScroll: true });
          }}
        >
          <Popover.Title class="sr-only">{props.message.draft()?.card.title}</Popover.Title>
          <Show when={props.agents.length > 0}>
            <AgentSearchSelect
              agents={props.agents}
              agentId={props.message.agentId()}
              label={label()}
              variant="outline"
              class="dashboard-card-message-agent"
              onChange={props.message.setAgentId}
            />
          </Show>
          <Textarea
            ref={(element: HTMLTextAreaElement) => {
              input = element;
            }}
            aria-label={label()}
            rows={3}
            value={props.message.text()}
            onValueChange={props.message.setText}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
              event.preventDefault();
              void send();
            }}
          />
          <div class="dashboard-card-message-footer">
            <Show when={props.message.draft()}>
              {(draft) => (
                <ReferenceChip
                  kind="dashboard"
                  name={draft().card.title}
                  icon={<LayoutDashboard aria-hidden="true" />}
                />
              )}
            </Show>
            <Button
              size="sm"
              disabled={props.message.text().trim() === ""}
              loading={props.message.sending()}
              onClick={() => void send()}
            >
              {t("dashboard.doc.ask.send")}
            </Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
