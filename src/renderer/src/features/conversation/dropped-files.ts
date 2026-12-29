import { composerCanTakeFocus } from "@openbot/ui/features/conversation/composer-focus";
import { usesTouchLayout } from "@openbot/ui/utils";

export function splitDroppedItems(transfer: DataTransfer | null): { files: File[]; folderNames: string[] } {
  const files: File[] = [];
  const folderNames: string[] = [];
  for (const item of transfer?.items ?? []) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (!file) continue;
    if (item.webkitGetAsEntry()?.isDirectory === true) folderNames.push(file.name);
    else files.push(file);
  }
  return { files, folderNames };
}

export function droppedFiles(transfer: DataTransfer | null): File[] {
  const { files, folderNames } = splitDroppedItems(transfer);
  return folderNames.length > 0 ? [] : files;
}

export function dropFocusesComposer(chat: HTMLElement | undefined): boolean {
  const editor = chat?.querySelector<HTMLElement>(".composer-editor-surface[contenteditable]:not([inert] *)");
  return !usesTouchLayout() && Boolean(editor && composerCanTakeFocus(editor));
}
