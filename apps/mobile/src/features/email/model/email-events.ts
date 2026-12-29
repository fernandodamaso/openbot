import type { EmailSyncStatus } from "@openbot/contracts/ipc";
import type { RemoteTeamEvent } from "@openbot/team-client/remote-peer";
import { createGappedRuns } from "@/shared/lib/gapped-runs";
import { createListeners } from "@/shared/lib/listeners";

type EmailHostEvent =
  | { type: "changed" }
  | { type: "templates" }
  | { type: "resync" }
  | { type: "sync"; accounts: EmailSyncStatus[] };

const { subscribe, notify } = createListeners<[serverId: string, event: EmailHostEvent]>();

function emailHostEvent(event: RemoteTeamEvent): EmailHostEvent | null {
  if (event.type === "email-changed") return { type: "changed" };
  if (event.type === "email-templates-changed") return { type: "templates" };
  if (event.type === "email-sync-changed") return { type: "sync", accounts: event.accounts };
  if (event.type === "runtime-snapshot") return { type: "resync" };
  return null;
}

const RESYNC_GAP_MS = 30_000;
const resyncs = createGappedRuns(RESYNC_GAP_MS);

export function publishEmailEvent(serverId: string, event: RemoteTeamEvent): void {
  const emailEvent = emailHostEvent(event);
  if (!emailEvent) return;
  if (emailEvent.type === "resync") resyncs.run(serverId, () => notify(serverId, emailEvent));
  else notify(serverId, emailEvent);
}

export const expectEmailResync = resyncs.reset;

export const subscribeEmailEvents = subscribe;
