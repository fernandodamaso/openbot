import { Check, ContextMenu, Folder } from "@openbot/ui";
import { Show } from "solid-js";
import { useSidebarScope } from "./sidebar-scope";

export function SidebarFolderItem(itemProps: { sectionId: string; checked?: boolean; onSelect: () => void }) {
  const { customSectionById, sectionLabel, sectionParent } = useSidebarScope();
  const parentPath = () => {
    const parentId = sectionParent(itemProps.sectionId);
    return parentId === null ? undefined : sectionLabel(parentId);
  };
  const fullPath = () => (parentPath() === undefined ? undefined : sectionLabel(itemProps.sectionId));
  return (
    <ContextMenu.Item title={fullPath()} onSelect={() => itemProps.onSelect()}>
      <Show when={itemProps.checked} fallback={<Folder class="agent-context-icon size-4" aria-hidden="true" />}>
        <Check class="agent-context-icon size-4" aria-hidden="true" />
      </Show>
      <Show when={parentPath()} fallback={<span>{sectionLabel(itemProps.sectionId)}</span>}>
        {(path) => (
          <span class="sidebar-folder-path" dir="auto">
            <span>{path()}</span>
            <span>{` / ${customSectionById().get(itemProps.sectionId)?.name ?? ""}`}</span>
          </span>
        )}
      </Show>
    </ContextMenu.Item>
  );
}
