import type { ChannelMessage } from "@openbot/contracts/ipc";

export function withoutReplacedNoteCopies(entries: readonly ChannelMessage[]): readonly ChannelMessage[] {
  const isReplaceable = (entry: ChannelMessage) => entry.superseded && entry.message.itemType === "commentary";
  if (!entries.some(isReplaceable)) return entries;
  const newestCopies = new Map(entries.map((entry) => [entry.message.id, entry]));
  const kept = entries.filter((entry) => !isReplaceable(entry) || newestCopies.get(entry.message.id) === entry);
  return kept.length === entries.length ? entries : kept;
}
