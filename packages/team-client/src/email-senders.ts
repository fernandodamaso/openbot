import type { EmailPerson } from "@openbot/contracts/ipc";

export interface EmailSender {
  address: string;
  name: string;
  count: number;
}

export function sendersOf(threads: readonly { from: EmailPerson }[]): EmailSender[] {
  const entries = new Map<string, EmailSender>();
  for (const thread of threads) {
    const address = thread.from.address.toLowerCase();
    const entry = entries.get(address);
    if (entry) entry.count += 1;
    else entries.set(address, { address, name: thread.from.name.trim() || thread.from.address, count: 1 });
  }
  return [...entries.values()].sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
}
