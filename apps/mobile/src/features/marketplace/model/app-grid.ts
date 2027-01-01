import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColumnWidth } from "@/shared/components/adaptive-split";

export const GRID_INSET = 10;
const TILE_MIN_WIDTH = 116;
const TILE_COLUMNS = 4;
const PHONE_ROWS = 3;
const WIDE_ROWS = 2;
export const FOLDER_INSET = 16;
export const FOLDER_GAP = 12;
const FOLDER_COLUMNS = 3;
const FOLDER_MIN_WIDTH = 148;

export function useAppGrid() {
  const insets = useSafeAreaInsets();
  const width = useColumnWidth() - insets.left - insets.right;
  const columns = Math.max(TILE_COLUMNS, Math.floor((width - 2 * GRID_INSET) / TILE_MIN_WIDTH));
  const folderSpace = width - 2 * FOLDER_INSET + FOLDER_GAP;
  const folderColumns = Math.max(FOLDER_COLUMNS, Math.floor(folderSpace / (FOLDER_MIN_WIDTH + FOLDER_GAP)));
  return {
    tileWidth: Math.floor((width - 2 * GRID_INSET) / columns),
    limit: columns * (columns === TILE_COLUMNS ? PHONE_ROWS : WIDE_ROWS),
    folderColumns,
    folderSize: Math.floor(folderSpace / folderColumns) - FOLDER_GAP,
  };
}
