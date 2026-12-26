import type { DisplayList, SheetInfo, Viewport } from "@betteroffice/xlsx";
import type { CellRange } from "@betteroffice/xlsx/headless";

const CELL_TILE = 4_096;
const PROBE_TILE = 16_384;
const SMALLEST_TILE = 64;
const EDGE_TOLERANCE = 2;

type CellTexts = Map<number, Map<number, string>>;
type TextCommand = Extract<DisplayList["commands"][number], { op: "text" }>;
type ClipRect = NonNullable<TextCommand["clip"]>;

interface ShownTracks {
  indices: number[];
  offsets: number[];
  whole: boolean[];
  next: number;
}

type RenderSpreadsheetFrame = (viewport: Viewport) => Promise<{ displayList: DisplayList }>;

function cellTextCommands(frame: DisplayList): (TextCommand & { clip: ClipRect })[] {
  return frame.commands.flatMap((command) =>
    command.op === "text" && !command.ghost && !command.chart && command.clip
      ? [{ ...command, clip: command.clip }]
      : [],
  );
}

function shownTracks(axis: "row" | "column", frame: DisplayList): ShownTracks | null {
  const grid = frame.grid;
  if (!grid) return null;
  const row = axis === "row";
  const offsets = row ? grid.rowOffsets : grid.colOffsets;
  const sizes = row ? grid.rowSizes : grid.colSizes;
  const named = row ? grid.rowIndices : grid.colIndices;
  const start = row ? grid.startRow : grid.startCol;
  const extent = row ? frame.height : frame.width;
  const divider = (row ? grid.dividerY : grid.dividerX) ?? 0;
  const indices: number[] = [];
  const whole: boolean[] = [];
  for (let position = 0; position < offsets.length - 1; position++) {
    const from = offsets[position] ?? 0;
    const to = offsets[position + 1] ?? from;
    indices.push(named?.[position] ?? start + position);
    whole.push(from >= 0 && to <= extent && to - from >= (sizes?.[position] ?? to - from) - 1);
  }
  const edge = offsets.findLast((offset) => offset > divider && offset < extent) ?? extent;
  const uncutEdge = cellTextCommands(frame).reduce((nearest, { clip }) => {
    const from = row ? clip.y : clip.x;
    const to = from + (row ? clip.h : clip.w);
    return from > divider && to > edge ? Math.min(nearest, from) : nearest;
  }, edge);
  return { indices, offsets, whole, next: Math.max(1, uncutEdge - divider) };
}

function trackStartingAt(offsets: readonly number[], position: number): number {
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((offsets[middle] ?? 0) < position - EDGE_TOLERANCE) low = middle + 1;
    else high = middle;
  }
  return Math.abs((offsets[low] ?? 0) - position) <= EDGE_TOLERANCE ? low : -1;
}

function overflowsFromAnotherCell(frame: DisplayList, columns: ShownTracks, clip: ClipRect): boolean {
  const inner = columns.offsets.find(
    (offset) => offset > clip.x + EDGE_TOLERANCE && offset < clip.x + clip.w - EDGE_TOLERANCE,
  );
  if (inner === undefined) return false;
  const middle = clip.y + clip.h / 2;
  return frame.commands.some(
    (command) =>
      command.op === "line" &&
      command.x1 === command.x2 &&
      Math.abs(command.x1 - inner) <= 1 &&
      Math.min(command.y1, command.y2) <= middle &&
      Math.max(command.y1, command.y2) >= middle,
  );
}

function columnOfText(frame: DisplayList, columns: ShownTracks, command: TextCommand & { clip: ClipRect }): number {
  const { align, clip, x } = command;
  if (align !== "right" && align !== "center") return trackStartingAt(columns.offsets, clip.x);
  if (x < clip.x || x > clip.x + clip.w) return -1;
  if (!overflowsFromAnotherCell(frame, columns, clip)) return trackStartingAt(columns.offsets, clip.x);
  return columns.offsets.findLastIndex((offset) => offset < x);
}

function collectCellTexts(frame: DisplayList, rows: ShownTracks, columns: ShownTracks, texts: CellTexts): void {
  const seen: CellTexts = new Map();
  for (const command of cellTextCommands(frame)) {
    const rowPosition = trackStartingAt(rows.offsets, command.clip.y);
    const columnPosition = columnOfText(frame, columns, command);
    if (!rows.whole[rowPosition] || !columns.whole[columnPosition]) continue;
    const row = rows.indices[rowPosition];
    const column = columns.indices[columnPosition];
    if (row === undefined || column === undefined) continue;
    const cells = seen.get(row) ?? new Map<number, string>();
    cells.set(column, (cells.get(column) ?? "") + command.text);
    seen.set(row, cells);
  }
  for (const [row, cells] of seen) {
    const known = texts.get(row) ?? new Map<number, string>();
    for (const [column, text] of cells) known.set(column, text);
    texts.set(row, known);
  }
}

function addShown(tracks: ShownTracks, first: number, last: number, shown: Set<number>): void {
  tracks.indices.forEach((index, position) => {
    if (tracks.whole[position] && index >= first && index <= last) shown.add(index);
  });
}

function reaches(tracks: ShownTracks, last: number): boolean {
  return tracks.indices.some((index, position) => index >= last && tracks.whole[position] === true);
}

function tabSeparated(texts: CellTexts, rows: readonly number[], columns: readonly number[]): string {
  return rows.map((row) => columns.map((column) => texts.get(row)?.get(column) ?? "").join("\t")).join("\n");
}

function ascending(values: Iterable<number>): number[] {
  return [...values].sort((left, right) => left - right);
}

export function shownSelectionText(frame: DisplayList | null, range: CellRange): string | null {
  if (!frame || frame.truncated) return null;
  const rows = shownTracks("row", frame);
  const columns = shownTracks("column", frame);
  if (!rows || !columns) return null;
  const shownRows = new Set<number>();
  const shownColumns = new Set<number>();
  addShown(rows, range.top, range.bottom, shownRows);
  addShown(columns, range.left, range.right, shownColumns);
  if (shownRows.size !== range.bottom - range.top + 1 || shownColumns.size !== range.right - range.left + 1)
    return null;
  const texts: CellTexts = new Map();
  collectCellTexts(frame, rows, columns, texts);
  return tabSeparated(texts, ascending(shownRows), ascending(shownColumns));
}

export async function readSelectionText(
  render: RenderSpreadsheetFrame,
  content: Pick<SheetInfo, "contentWidth" | "contentHeight">,
  range: CellRange,
): Promise<string> {
  const texts: CellTexts = new Map();
  const shownRows = new Set<number>();
  const shownColumns = new Set<number>();
  let y = 0;
  let height = CELL_TILE;
  while (y < content.contentHeight) {
    const probe = shownTracks("row", (await render({ x: 0, y, width: 1, height: PROBE_TILE })).displayList);
    if (!probe) break;
    if (!probe.indices.some((row) => row >= range.top && row <= range.bottom)) {
      if (reaches(probe, range.bottom)) break;
      y += probe.next;
      continue;
    }
    let nextRow = Number.POSITIVE_INFINITY;
    let finished = false;
    let cut = false;
    let x = 0;
    while (x < content.contentWidth) {
      const frame = (await render({ x, y, width: CELL_TILE, height })).displayList;
      const rows = shownTracks("row", frame);
      const columns = shownTracks("column", frame);
      cut = frame.truncated === true;
      if (cut || !rows || !columns) break;
      collectCellTexts(frame, rows, columns, texts);
      addShown(rows, range.top, range.bottom, shownRows);
      addShown(columns, range.left, range.right, shownColumns);
      nextRow = Math.min(nextRow, rows.next);
      finished = reaches(rows, range.bottom);
      if (reaches(columns, range.right)) break;
      x += columns.next;
    }
    if (cut) {
      if (height <= SMALLEST_TILE) throw new Error("The spreadsheet frame is too large to copy.");
      height /= 2;
      continue;
    }
    if (finished || !Number.isFinite(nextRow)) break;
    y += nextRow;
  }
  const rows = ascending(shownRows);
  const columns = ascending(shownColumns);
  const filled = (row: number | undefined, column: number | undefined) =>
    row !== undefined && column !== undefined && (texts.get(row)?.get(column) ?? "") !== "";
  while (rows.length > 0 && !columns.some((column) => filled(rows.at(-1), column))) rows.pop();
  while (columns.length > 0 && !rows.some((row) => filled(row, columns.at(-1)))) columns.pop();
  return tabSeparated(texts, rows, columns);
}
