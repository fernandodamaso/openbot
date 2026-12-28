import { createDismissalStore } from "./dismissal-store";

const { dismissals, read, save } = createDismissalStore("openbot:awaiting-reply-dismissals:v1", 200);

function dismissalEntry(serverId: string, rowId: string): string {
  return `${serverId}/${rowId}`;
}

export function dismissedAwaitingReplyIds(serverId: string): ReadonlySet<string> {
  const prefix = dismissalEntry(serverId, "");
  return new Set(
    dismissals()
      .filter((entry) => entry.startsWith(prefix))
      .map((entry) => entry.slice(prefix.length)),
  );
}

export function dismissAwaitingReplyRows(serverId: string, rowIds: readonly string[]): void {
  const added = rowIds.map((rowId) => dismissalEntry(serverId, rowId));
  if (added.length === 0) return;
  const known = new Set([...read(), ...dismissals()]);
  save([...known].filter((entry) => !added.includes(entry)).concat(added));
}
