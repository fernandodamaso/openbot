import type { EmailThreadSummary } from "@openbot/contracts/ipc";
import type { EmailListSource } from "./email-tag-order";

type EmailRow = Pick<EmailThreadSummary, "accountId" | "folderPath" | "refs"> & { key: string };

export interface EmailSourceRefresh<Row extends EmailRow> {
  source: EmailListSource;
  loadedTo: number | null;
  rows: readonly Row[];
  next: number | null;
}

function newestUid(row: EmailRow): number {
  return Math.max(...row.refs.map((ref) => ref.uid));
}

export function startSourceRefresh<Row extends EmailRow>(
  source: EmailListSource,
  firstPage: readonly Row[],
  next: number | null,
): EmailSourceRefresh<Row> {
  return { source, loadedTo: source.next, rows: firstPage, next };
}

export function addOlderPage<Row extends EmailRow>(
  refresh: EmailSourceRefresh<Row>,
  page: readonly Row[],
  next: number | null,
): EmailSourceRefresh<Row> {
  const { loadedTo } = refresh;
  if (next !== null && refresh.next !== null && next >= refresh.next)
    throw new Error("The next email page has no older mail.");
  if (next === null || loadedTo === null || next > loadedTo)
    return { ...refresh, rows: [...refresh.rows, ...page], next };
  const loaded = page.filter((row) => newestUid(row) >= loadedTo);
  return { ...refresh, rows: [...refresh.rows, ...loaded], next: loadedTo };
}

export function refreshedRows<Row extends EmailRow>(
  current: readonly Row[],
  { source, loadedTo, rows, next }: EmailSourceRefresh<Row>,
): { rows: Row[]; next: number | null; checked: boolean } {
  if (next === null) return { rows: [...rows], next, checked: true };
  const read = new Set(rows.map((row) => row.key));
  const older = current.filter(
    (row) =>
      row.accountId === source.accountId &&
      row.folderPath === source.folderPath &&
      !read.has(row.key) &&
      newestUid(row) < next,
  );
  const checked = !older.some((row) => loadedTo === null || newestUid(row) >= loadedTo);
  return { rows: [...rows, ...older], next: checked ? next : loadedTo, checked };
}
