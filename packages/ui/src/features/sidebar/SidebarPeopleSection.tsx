import { Button } from "@openbot/ui";
import { createMemo, For, Show } from "solid-js";
import { useText } from "../../text";
import { TeamPersonAvatar, teamMemberName } from "../team/TeamPersonAvatar";
import { SidebarAgentIndicator } from "./SidebarAgentIndicator";
import { SidebarNameTooltip } from "./SidebarNameTooltip";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { sidebarUnreadBadge } from "./sidebar-agent-states";
import { sidebarMessageTime } from "./sidebar-filtering";
import { createCollapsingBody, sectionDragStyle, useSidebarScope } from "./sidebar-scope";

export function SidebarPeopleSection(sectionProps: { sectionId: string }) {
  const {
    directThreadByMember,
    dragOffset,
    listFiltered,
    movePersonByKeyboard,
    props,
    sectionDragClasses,
    sectionIsCollapsed,
    shownPeople,
    sidebarClickIsSuppressed,
    startPersonDragging,
    stopSidebarDragging,
  } = useSidebarScope();
  const { t, format } = useText();
  const presence = (online: boolean) => (online ? t("sidebar.people.online") : t("sidebar.people.offline"));
  const sectionId = () => sectionProps.sectionId;
  const collapsed = () => sectionIsCollapsed(sectionId());
  const { bodyShown, finishCollapse } = createCollapsingBody(collapsed);
  const dragStyle = () => sectionDragStyle(dragOffset(sectionId()).y);
  return (
    <Show when={props.showPeople !== false && shownPeople().length > 0}>
      <section
        class={["sidebar-chat-group sidebar-section", sectionDragClasses(sectionId())]}
        style={dragStyle()}
        aria-label={t("sidebar.section.people")}
        data-section-id={sectionId()}
        onFocusIn={() => props.onPreloadDirectConversation?.()}
        onPointerEnter={() => props.onPreloadDirectConversation?.()}
      >
        <SidebarSectionHeader sectionId={sectionId()} name={t("sidebar.section.people")} />
        <div
          class="sidebar-section-collapse"
          data-collapsed={collapsed() ? "" : undefined}
          aria-hidden={collapsed() ? "true" : undefined}
          inert={collapsed() ? true : undefined}
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget && event.propertyName === "grid-template-rows") finishCollapse();
          }}
        >
          <div id={`sidebar-section-body-${sectionId()}`} class="sidebar-section-body">
            <Show when={bodyShown()}>
              <For each={shownPeople()}>
                {(member) => {
                  const thread = () => directThreadByMember().get(member.id);
                  const unreadLabel = () => {
                    const count = thread()?.unreadCount ?? 0;
                    return count > 0 ? `. ${t("sidebar.people.unread", { count })}` : "";
                  };
                  const unreadBadge = createMemo(() => sidebarUnreadBadge(thread()?.unreadCount ?? 0));
                  return (
                    /* biome-ignore lint/a11y/noStaticElementInteractions: Native drag belongs to the wrapper around the accessible button. */
                    <div
                      class={["sidebar-person-item", { "sidebar-drag-shifting": dragOffset(member.id).y !== 0 }]}
                      style={`--sidebar-drag-y: ${dragOffset(member.id).y}px;`}
                      data-person-id={member.id}
                      draggable={props.compact || listFiltered() ? "false" : "true"}
                      onDragStart={(event: DragEvent & { currentTarget: HTMLElement }) =>
                        startPersonDragging(event, member)
                      }
                      onDragEnd={stopSidebarDragging}
                    >
                      <SidebarNameTooltip
                        name={teamMemberName(member)}
                        preview={thread()?.lastMessage.text ?? presence(member.online)}
                      >
                        <Button
                          variant="ghost"
                          type="button"
                          class={[
                            "agent-row person-row",
                            { "agent-row-active": props.activeDirectMemberId === member.id },
                          ]}
                          aria-label={`${teamMemberName(member)}. ${thread()?.lastMessage.text ?? presence(member.online)}${unreadLabel()}`}
                          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                          aria-pressed={props.activeDirectMemberId === member.id ? "true" : "false"}
                          data-cuelume-tap="navigate"
                          data-cuelume-emphasis="normal"
                          onClick={(event: MouseEvent) => {
                            if (sidebarClickIsSuppressed(event)) return;
                            props.onPreloadDirectConversation?.();
                            props.onSelectPerson(member.id);
                          }}
                          onKeyDown={(event: KeyboardEvent) => {
                            if (!event.altKey || listFiltered()) return;
                            if (event.key === "ArrowUp") {
                              event.preventDefault();
                              movePersonByKeyboard(member.id, -1);
                            } else if (event.key === "ArrowDown") {
                              event.preventDefault();
                              movePersonByKeyboard(member.id, 1);
                            }
                          }}
                        >
                          <span class="agent-row-avatar">
                            <TeamPersonAvatar member={member} motion="hover" />
                            <SidebarAgentIndicator state={unreadBadge} />
                          </span>
                          <span class="agent-row-copy">
                            <span class="agent-row-heading">
                              <strong>{teamMemberName(member)}</strong>
                              <span>{thread() ? sidebarMessageTime(thread()?.updatedAt ?? "", format) : ""}</span>
                            </span>
                            <span class="agent-row-preview">
                              {thread()?.lastMessage.text ?? presence(member.online)}
                            </span>
                          </span>
                        </Button>
                      </SidebarNameTooltip>
                    </div>
                  );
                }}
              </For>
            </Show>
          </div>
        </div>
      </section>
    </Show>
  );
}
