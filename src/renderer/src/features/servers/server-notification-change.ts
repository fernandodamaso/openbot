import {
  type NotificationException,
  type NotificationRules,
  type ServerNotificationLevel,
  type ServerSummary,
  SHORTEST_SERVER_MUTE_MS,
} from "@openbot/contracts/ipc";
import {
  changedServerNotificationException,
  type ServerNotificationChange,
} from "@openbot/team-client/notification-rules";

export interface ServerNotificationWrites {
  readRules: () => Promise<NotificationRules | null>;
  setException: (exception: NotificationException) => Promise<unknown>;
  removeException: () => Promise<unknown>;
  setLevel: (level: ServerNotificationLevel) => Promise<unknown>;
  setMuted: (muted: boolean, durationMs?: number) => Promise<unknown>;
}

export async function changeServerNotifications(
  server: Pick<ServerSummary, "notificationsMuted">,
  change: ServerNotificationChange,
  writes: ServerNotificationWrites,
): Promise<void> {
  const now = Date.now();
  const rules = await writes.readRules();
  if (rules) {
    const next = changedServerNotificationException(rules, change, now);
    if (next) await writes.setException(next);
    else if (rules.exceptions.some((exception) => exception.scope === "server")) await writes.removeException();
  } else if (change.type === "level" && change.level !== "default") await writes.setLevel(change.level);
  if (change.type === "pause" && !rules?.pauses)
    await writes.setMuted(true, Math.max(change.until - now, SHORTEST_SERVER_MUTE_MS));
  else if (server.notificationsMuted) await writes.setMuted(false);
}
