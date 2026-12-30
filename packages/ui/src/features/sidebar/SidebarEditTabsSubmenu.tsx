import { ChevronRight, DropdownMenu, Folder, Inbox, SlidersHorizontal } from "@openbot/ui";
import { For, Show } from "solid-js";
import { MenuMark } from "../../components/MenuMark";
import { useText } from "../../text";
import { SIDEBAR_NO_LIST_FILTER, sidebarFolderTreeIds } from "./sidebar-list-filter";
import { useSidebarScope } from "./sidebar-scope";
import { SIDEBAR_UNREAD_TAB_ID, sidebarFolderTabId } from "./sidebar-tabs";

export function SidebarEditTabsSubmenu() {
  const { filterFolders, listFilterCount, sidebarTabs } = useSidebarScope();
  const { t } = useText();
  const chosen = (id: string) => sidebarTabs.chosenTabIds().includes(id);
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger>
        <SlidersHorizontal class="agent-context-icon size-4" aria-hidden="true" />
        <span>{t("sidebar.tabs.edit")}</span>
        <ChevronRight class="sidebar-filter-sub-chevron size-4" aria-hidden="true" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent class="ui-action-menu sidebar-filter-menu-content" aria-label={t("sidebar.tabs.edit")}>
          <DropdownMenu.CheckboxItem
            checked={chosen(SIDEBAR_UNREAD_TAB_ID)}
            closeOnSelect={false}
            onChange={() => sidebarTabs.toggleTab(SIDEBAR_UNREAD_TAB_ID)}
          >
            <MenuMark on={chosen(SIDEBAR_UNREAD_TAB_ID)} />
            <Inbox class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("sidebar.filter.unread")}</span>
          </DropdownMenu.CheckboxItem>
          <Show when={filterFolders().length > 0}>
            <DropdownMenu.Separator />
            <For each={filterFolders()}>
              {(folder) => (
                <DropdownMenu.CheckboxItem
                  checked={chosen(sidebarFolderTabId(folder.id))}
                  closeOnSelect={false}
                  onChange={() => sidebarTabs.toggleTab(sidebarFolderTabId(folder.id))}
                >
                  <MenuMark on={chosen(sidebarFolderTabId(folder.id))} />
                  <Folder class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{folder.name ?? t("sidebar.section.unassigned")}</span>
                  <span class="ui-menu-trailing">
                    {listFilterCount({ ...SIDEBAR_NO_LIST_FILTER, folders: sidebarFolderTreeIds(folder) })}
                  </span>
                </DropdownMenu.CheckboxItem>
              )}
            </For>
          </Show>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}
