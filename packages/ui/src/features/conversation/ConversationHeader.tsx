import type { AvatarMood } from "@openbot/brand/bloub-avatar-motion";
import { Badge, Button, badgeVariants, Clock3, Lock, Popover, Spinner } from "@openbot/ui";
import { ProviderModelPicker } from "@openbot/ui/components/ProviderModelPicker";
import type { AgentProfile } from "@openbot/ui/data";
import { AgentAvatar } from "@openbot/ui/features/agents/AgentAvatar";
import { agentAccessLockLabel } from "@openbot/ui/features/agents/agent-access";
import { RemoteDesktopIcon } from "@openbot/ui/features/conversation/ConversationIcons";
import { PinnedMessages, type PinnedMessagesProps } from "@openbot/ui/features/conversation/PinnedMessages";
import { TabShape } from "@openbot/ui/features/conversation/TabShape";
import { MainTabPicture, mainTabWaitLabel } from "@openbot/ui/features/conversation/threads/MainTabPicture";
import type { SidebarWaitReason } from "@openbot/ui/features/sidebar/sidebar-types";
import { useText } from "@openbot/ui/text";
import type { ComponentProps, JSX } from "@solidjs/web";
import { createEffect, createSignal, onSettled, Show } from "solid-js";
import { modelPickerFit } from "./model-picker-fit";

export interface ConversationHeaderProps {
  agent: AgentProfile | null | undefined;
  mood?: AvatarMood | undefined;
  title?: JSX.Element | undefined;
  modelPicker: ComponentProps<typeof ProviderModelPicker>;
  pendingModel?: ConversationHeaderPendingModel | undefined;
  switchingModel?: boolean | undefined;
  onSettingsIntent: () => void;
  onOpenSettings: () => void;
  onOpenChat?: (() => void) | undefined;
  remoteControl?: ConversationHeaderRemoteControl | undefined;
  pinnedMessages?: PinnedMessagesProps | undefined;
  threads?: JSX.Element | undefined;
  titleSelected?: boolean | undefined;
  titleWaitsFor?: SidebarWaitReason | undefined;
}

export interface ConversationHeaderPendingModel {
  running: string;
  next: string;
  waitsFor?: "otherWork" | "backgroundWork" | undefined;
  onKeepRunning?: (() => void) | undefined;
}

function PendingModelBadge(props: { change: ConversationHeaderPendingModel }) {
  const { t } = useText();
  const detail = () => t("conversation.header.modelNextTurnDetail", props.change);
  return (
    <Badge variant="info-light" class="conversation-model-pending" role="status" title={detail()}>
      <Clock3 aria-hidden="true" />
      {t("conversation.header.modelNextTurn")}
      <span class="sr-only">{detail()}</span>
    </Badge>
  );
}

const MODEL_WAIT_TEXT = {
  otherWork: {
    label: "conversation.header.modelAfterWork",
    detail: "conversation.header.modelAfterWorkDetail",
  },
  backgroundWork: {
    label: "conversation.header.modelAfterBackground",
    detail: "conversation.header.modelAfterBackgroundDetail",
  },
} as const;

function WorkHoldsModel(props: {
  change: ConversationHeaderPendingModel;
  work: NonNullable<ConversationHeaderPendingModel["waitsFor"]>;
}) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  const keep = () => {
    setOpen(false);
    props.change.onKeepRunning?.();
  };
  return (
    <Popover.Root open={open()} onOpenChange={setOpen} placement="bottom-end" gutter={6}>
      <Popover.Trigger
        class={`${badgeVariants({ variant: "info-light" })} conversation-model-pending conversation-model-wait-trigger`}
      >
        <Clock3 aria-hidden="true" />
        {t(MODEL_WAIT_TEXT[props.work].label)}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content class="ui-popover-menu-surface conversation-model-wait">
          <Popover.Description class="conversation-model-wait-detail">
            {t(MODEL_WAIT_TEXT[props.work].detail, { running: props.change.running, next: props.change.next })}
          </Popover.Description>
          <Show when={props.change.onKeepRunning}>
            <Button variant="outline" size="sm" type="button" onClick={keep}>
              {t("conversation.header.modelKeepRunning", props.change)}
            </Button>
          </Show>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export interface ConversationHeaderRemoteControl {
  enabled: boolean;
  active: boolean;
  visible: boolean;
  onOpen: (trigger: HTMLButtonElement) => void;
}

const AGENT_TITLE_MIN_EM = 4;

function AgentTitle(props: { title: string }) {
  let room: HTMLSpanElement | undefined;
  let title: HTMLSpanElement | undefined;
  let schedule: (() => void) | undefined;
  createEffect(
    () => props.title,
    () => schedule?.(),
  );
  onSettled(() => {
    const header = room?.closest(".conversation-header");
    if (!room || !header) return;
    let frame = 0;
    schedule = () => {
      if (frame === 0)
        frame = requestAnimationFrame(() => {
          frame = 0;
          measure();
        });
    };
    const observer = new ResizeObserver(schedule);
    const observed = new Set<Element>();
    const syncObserved = () => {
      for (const part of observed) {
        if (!part.isConnected) {
          observer.unobserve(part);
          observed.delete(part);
        }
      }
      for (const part of header.querySelectorAll(
        ".conversation-title, .conversation-heading-group, .conversation-header-actions, .agent-threads-header",
      )) {
        if (observed.has(part)) continue;
        observer.observe(part);
        observed.add(part);
      }
    };
    const measure = () => {
      if (!room) return;
      syncObserved();
      room.removeAttribute("data-hidden");
      const style = getComputedStyle(room);
      if (style.display === "none") return;
      const minimum = AGENT_TITLE_MIN_EM * (Number.parseFloat(style.fontSize) || 12);
      const cut = title ? title.scrollWidth > title.clientWidth : false;
      room.toggleAttribute("data-hidden", cut && room.getBoundingClientRect().width < minimum);
    };
    observer.observe(room);
    observer.observe(header);
    observed.add(room);
    observed.add(header);
    measure();
    return () => {
      schedule = undefined;
      observer.disconnect();
      observed.clear();
      cancelAnimationFrame(frame);
    };
  });
  return (
    <span ref={room} class="conversation-agent-title-room">
      <span ref={title} class="conversation-agent-title" dir="auto">
        {props.title}
      </span>
    </span>
  );
}

function fitHeaderPicker(header: HTMLElement) {
  const parts = () =>
    header.querySelectorAll<HTMLElement>(
      ":scope > .conversation-heading-group, :scope > .conversation-header-actions, :scope > .conversation-header-actions > *",
    );
  const overflows = () => {
    for (const part of parts()) {
      if (part.scrollWidth - part.clientWidth > 1) return true;
    }
    return false;
  };
  let frame = 0;
  const schedule = () => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      measure();
    });
  };
  const picker = modelPickerFit(header, overflows, schedule);
  const observed = new Set<Element>();
  const observer = new ResizeObserver(schedule);
  const syncObserved = () => {
    for (const part of observed) {
      if (!part.isConnected) {
        observer.unobserve(part);
        observed.delete(part);
      }
    }
    for (const part of parts()) {
      if (observed.has(part)) continue;
      observer.observe(part);
      observed.add(part);
    }
    const row = header.querySelector(":scope > .conversation-heading-group > .agent-threads-header");
    if (row && !observed.has(row)) {
      observer.observe(row);
      observed.add(row);
    }
  };
  const measure = () => {
    if (frame !== 0) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    syncObserved();
    if (header.querySelector('.agent-threads-tabs, .agent-threads-header:not([data-mode="tabs"])')) return;
    if (header.querySelector(".provider-model-trigger")) picker.fit();
    else delete header.dataset.modelFit;
  };
  observer.observe(header);
  observed.add(header);
  measure();
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    observed.clear();
    picker.stop();
  };
}

export function ConversationHeader(props: ConversationHeaderProps) {
  const { t } = useText();
  const titleTab = () => (props.titleSelected === undefined ? undefined : "");
  const titleSelected = () => (props.titleSelected ? "" : undefined);
  const titleAttention = () => (props.titleWaitsFor ? "waiting" : undefined);
  let header: HTMLElement | undefined;
  onSettled(() => (header ? fitHeaderPicker(header) : undefined));
  return (
    <header ref={header} class="window-drag conversation-header">
      <div class="conversation-heading-group">
        <Show when={props.agent} fallback={props.title}>
          {(agent) => (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              class="conversation-title no-drag"
              data-tab={titleTab()}
              data-selected={titleSelected()}
              data-attention={titleAttention()}
              aria-label={props.onOpenChat ? t("conversation.header.mainChat") : t("conversation.header.settings")}
              aria-description={mainTabWaitLabel(props.titleWaitsFor, t)}
              onPointerEnter={() => props.onOpenChat || props.onSettingsIntent()}
              onFocus={() => props.onOpenChat || props.onSettingsIntent()}
              onClick={() => (props.onOpenChat ?? props.onOpenSettings)()}
            >
              <MainTabPicture waitsFor={props.titleWaitsFor}>
                <AgentAvatar agent={agent()} mood={props.mood} />
              </MainTabPicture>
              <h1 class="conversation-title-heading conversation-agent-heading" dir="auto">
                <span class="conversation-agent-name">{agent().name}</span>
                <Show when={agent().title.trim()}>{(title) => <AgentTitle title={title()} />}</Show>
              </h1>
            </Button>
          )}
        </Show>
        <Show when={props.agent && agentAccessLockLabel(props.agent, t)}>
          {(label) => (
            <span class="conversation-access-lock" role="img" aria-label={label()} title={label()}>
              <Lock aria-hidden="true" />
            </span>
          )}
        </Show>
        {props.threads}
      </div>
      <div class="conversation-header-actions no-drag">
        <Show when={props.agent && props.switchingModel}>
          <Badge variant="info-light" class="conversation-model-pending" role="status">
            <Spinner size="sm" />
            {t("conversation.header.modelSwitching")}
          </Badge>
        </Show>
        <Show when={props.agent && props.pendingModel}>
          {(change) => (
            <Show when={change().waitsFor} fallback={<PendingModelBadge change={change()} />}>
              {(work) => <WorkHoldsModel change={change()} work={work()} />}
            </Show>
          )}
        </Show>
        <Show when={props.agent}>
          <ProviderModelPicker {...props.modelPicker} />
        </Show>
        <Show when={props.remoteControl}>
          {(control) => (
            <Button
              variant="ghost"
              type="button"
              class="header-panel-toggle remote-desktop-button"
              aria-label={t(control().active ? "conversation.header.resumeRemote" : "conversation.header.openRemote")}
              aria-expanded={control().visible ? "true" : "false"}
              disabled={!control().enabled}
              onClick={(event) => control().onOpen(event.currentTarget)}
              data-cuelume-tap="open"
            >
              <RemoteDesktopIcon />
              <Show when={control().active}>
                <span class="remote-desktop-button-dot" aria-hidden="true" />
              </Show>
            </Button>
          )}
        </Show>
        <Show when={props.pinnedMessages}>{(pins) => <PinnedMessages {...pins()} />}</Show>
      </div>
      <Show when={(props.agent || props.title) && titleTab() !== undefined}>
        <TabShape
          selected='.conversation-title[data-tab][data-selected], .agent-threads-tab[aria-selected="true"], .agent-threads-switcher'
          sized=".conversation-title, .agent-threads-tabs, .agent-threads-tab, .agent-threads-switcher"
          scroller=".agent-threads-tabs"
        />
      </Show>
    </header>
  );
}
