import { coordinatorText } from "@openbot/contracts/coordinator-text";
import type { ChannelSummary } from "@openbot/contracts/ipc";
import { Badge, buttonVariants, ContextMenu } from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, Show } from "solid-js";
import { useText } from "../../text";
import { ChannelAvatar, showsGlowChannel } from "../channels/ChannelAvatar";
import { SidebarAgentIndicator, SidebarWaitChip, SidebarWaitTooltip } from "./SidebarAgentIndicator";
import { SidebarAgentThreads } from "./SidebarAgentThreads";
import { SidebarChannelContextMenu, SidebarDeletedChannelContextMenu } from "./SidebarChannelContextMenu";
import { SidebarFolderPinMark } from "./SidebarFolderPinItem";
import { SidebarNameTooltip } from "./SidebarNameTooltip";
import { sidebarChannelBadge } from "./sidebar-agent-states";
import { sidebarAgentStateLabel, sidebarMessageTime } from "./sidebar-filtering";
import { useSidebarScope } from "./sidebar-scope";

export function SidebarChannelRow(rowProps: { channel: ChannelSummary; waiting?: boolean }) {
  const {
    dragOffset,
    draggedChatId,
    endChatDragging,
    chatIsFolderPinned,
    chatsDraggable,
    props,
    sidebarClickIsSuppressed,
    startChatDragging,
  } = useSidebarScope();
  const { t, format, sourceText } = useText();
  const active = () => props.activeChannelId === rowProps.channel.id;
  const channelWait = () => props.channelWaits?.[rowProps.channel.id];
  const badgeState = createMemo(() => sidebarChannelBadge(rowProps.channel, channelWait()));
  const wait = () => (rowProps.waiting ? channelWait() : undefined);
  const stateLabel = () => {
    const current = channelWait();
    return current ? sidebarAgentStateLabel(current, t, format, sourceText) : "";
  };
  const waitLabel = () => (stateLabel() ? `. ${stateLabel()}` : "");
  const folderPin = () => ({ kind: "channel" as const, id: rowProps.channel.id });
  const folderPinLabel = () =>
    !rowProps.waiting && !rowProps.channel.archived && chatIsFolderPinned(folderPin())
      ? `. ${t("sidebar.pinnedInFolder")}`
      : "";
  const draggable = () => !rowProps.channel.archived && chatsDraggable() && !props.compact && !rowProps.waiting;
  const [menuOpen, setMenuOpen] = createSignal(false);
  const [menuMounted, setMenuMounted] = createSignal(false);
  const handleMenuOpenChange = (open: boolean) => {
    if (open && !menuMounted()) setMenuMounted(true);
    setMenuOpen(open);
  };
  const [rowElement, setRowElement] = createSignal<HTMLElement>();
  const [threadCardOpen, setThreadCardOpen] = createSignal(false);
  const coverOpen = () => menuOpen() || threadCardOpen();
  let dragFromThreads = false;
  const threads = () => (props.compact || rowProps.channel.archived ? undefined : props.channelThreads);
  const title = () => rowProps.channel.title.trim();
  const previewPending = () => props.channelPreviewsPending === true && !rowProps.channel.lastMessage;
  const time = () =>
    previewPending() ? "" : sidebarMessageTime(rowProps.channel.lastMessage?.at ?? rowProps.channel.createdAt, format);
  const lastMessageText = () => {
    const message = rowProps.channel.lastMessage;
    if (!message) return undefined;
    return coordinatorText(message.author, message.text, sourceText);
  };
  const preview = () => {
    const waitDetail = wait()?.detail;
    return (
      (waitDetail && sourceText(waitDetail)) ||
      (lastMessageText() ?? (previewPending() ? "" : t("sidebar.channel.noMessages")))
    );
  };
  const spokenPreview = () =>
    rowProps.channel.activeTasks > 0 ? t("sidebar.channel.workingPreview", { preview: preview() }) : preview();
  const labelPreview = () => (wait()?.detail && rowProps.channel.activeTasks === 0 ? "" : `. ${spokenPreview()}`);
  const unreadLabel = () =>
    rowProps.channel.unreadCount > 0 ? `. ${t("sidebar.channel.unread", { count: rowProps.channel.unreadCount })}` : "";
  const row = (): JSX.Element => (
    <ContextMenu.Root modal={false} onOpenChange={handleMenuOpenChange}>
      <ContextMenu.Trigger
        as="button"
        type="button"
        ref={setRowElement}
        class={[
          buttonVariants({ variant: "ghost" }),
          "agent-row channel-row",
          {
            "agent-row-active": active(),
            "sidebar-agent-row-dragging": draggedChatId() === rowProps.channel.id,
          },
        ]}
        aria-label={`${rowProps.channel.name}${title() ? `, ${title()}` : ""}${folderPinLabel()}${labelPreview()}${waitLabel()}${unreadLabel()}`}
        aria-pressed={active() ? "true" : "false"}
        data-cuelume-navigate=""
        onClick={(event: MouseEvent) => {
          if (!sidebarClickIsSuppressed(event)) props.onSelectChannel?.(rowProps.channel.id);
        }}
      >
        <span class="agent-row-avatar">
          <ChannelAvatar
            members={rowProps.channel.members}
            agents={props.agents}
            layout="cluster"
            icon={rowProps.channel.icon}
            imageUrl={rowProps.channel.imageUrl}
          />
          <SidebarAgentIndicator state={badgeState} glow={showsGlowChannel(rowProps.channel, props.agents)} small />
        </span>
        <span class="agent-row-copy">
          <span class="agent-row-heading">
            <span class="agent-row-title">
              <span class="agent-row-name">
                <strong dir="auto">{rowProps.channel.name}</strong>
                <Show when={!rowProps.waiting && !rowProps.channel.archived}>
                  <SidebarFolderPinMark item={folderPin()} />
                </Show>
              </span>
              <Show when={title()}>
                {(label) => (
                  <Badge class="agent-role-badge" title={label()}>
                    <span dir="auto">{label()}</span>
                  </Badge>
                )}
              </Show>
            </span>
            <Show when={wait()} fallback={<span class="agent-row-time">{time()}</span>}>
              {(current) => <SidebarWaitChip reason={current().reason} />}
            </Show>
          </span>
          <span class="agent-row-preview" dir="auto">
            {preview()}
          </span>
        </span>
      </ContextMenu.Trigger>
      <Show when={menuMounted()}>
        <Show
          when={!rowProps.channel.archived}
          fallback={
            <Show when={props.onRestoreChannel}>
              <SidebarDeletedChannelContextMenu channel={rowProps.channel} />
            </Show>
          }
        >
          <SidebarChannelContextMenu channel={rowProps.channel} pinned={false} />
        </Show>
      </Show>
    </ContextMenu.Root>
  );
  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: Native drag belongs to the wrapper around the accessible button. */
    <div
      class={[
        "sidebar-agent-item",
        {
          "sidebar-agent-item-dragging": draggedChatId() === rowProps.channel.id,
          "sidebar-drag-shifting": dragOffset(rowProps.channel.id).y !== 0,
        },
      ]}
      style={`--sidebar-drag-y: ${dragOffset(rowProps.channel.id).y}px;`}
      data-chat-id={rowProps.waiting ? undefined : rowProps.channel.id}
      draggable={draggable() ? "true" : "false"}
      onPointerDown={(event: PointerEvent) => {
        dragFromThreads = event.target instanceof Element && event.target.closest(".sidebar-threads") !== null;
      }}
      onDragStart={(event: DragEvent & { currentTarget: HTMLElement }) => {
        if (dragFromThreads) {
          event.preventDefault();
          return;
        }
        startChatDragging(event, rowProps.channel.id);
      }}
      onDragEnd={endChatDragging}
    >
      <Show
        when={wait()}
        fallback={
          <SidebarNameTooltip
            name={rowProps.channel.name}
            title={title()}
            preview={preview()}
            detail={stateLabel()}
            menuOpen={coverOpen()}
          >
            {row()}
          </SidebarNameTooltip>
        }
      >
        {(current) => (
          <SidebarWaitTooltip
            wait={current()}
            menuOpen={coverOpen()}
            name={props.compact ? rowProps.channel.name : undefined}
          >
            {row()}
          </SidebarWaitTooltip>
        )}
      </Show>
      <Show when={threads()}>
        {(model) => (
          <SidebarAgentThreads
            model={model()}
            agentId={rowProps.channel.id}
            agentName={rowProps.channel.name}
            row={rowElement()}
            menuOpen={menuOpen()}
            onCardChange={setThreadCardOpen}
          />
        )}
      </Show>
    </div>
  );
}
