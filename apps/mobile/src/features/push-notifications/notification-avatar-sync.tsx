import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MobileAgent, MobileServer } from "@/features/workspace/model/workspace-types";
import { useDebouncedFlush } from "@/shared/lib/use-debounced-flush";
import {
  type NotificationAvatar,
  notificationAvatarName,
  notificationAvatarsSupported,
  readNotificationAvatars,
  syncNotificationAvatarFiles,
  writeNotificationAvatars,
} from "./notification-avatars";

const WRITE_DELAY_MS = 500;
const AVATAR_DELAY_MS = 2_500;

interface NotificationAvatarSyncProps {
  servers: readonly MobileServer[];
  serversReady: boolean;
  agents: readonly MobileAgent[];
}

export function NotificationAvatarSync({ servers, serversReady, agents }: NotificationAvatarSyncProps): null {
  const [saved, setSaved] = useState<NotificationAvatar[] | null>(null);
  const avatarsSynced = useRef(false);

  useEffect(() => {
    if (!notificationAvatarsSupported) return;
    let cancelled = false;
    void readNotificationAvatars().then((loaded) => {
      if (!cancelled) setSaved(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const index = useMemo((): NotificationAvatar[] | null => {
    if (!notificationAvatarsSupported || !serversReady || saved === null) return null;
    return servers.flatMap((server) => {
      const loaded = agents.filter((agent) => agent.serverId === server.id);
      return server.state === "online" || loaded.length > 0
        ? loaded.map((agent) => ({ serverId: agent.serverId, id: agent.id, avatar: notificationAvatarName(agent) }))
        : saved.filter((agent) => agent.serverId === server.id);
    });
  }, [serversReady, servers, agents, saved]);

  const writeIndex = useCallback((nextIndex: NotificationAvatar[]) => {
    void writeNotificationAvatars(nextIndex);
  }, []);

  useDebouncedFlush(index, WRITE_DELAY_MS, writeIndex, notificationAvatarsSupported);

  const avatarPayload = useMemo(() => (index ? { index, agents } : null), [index, agents]);
  const writeAvatars = useCallback((next: { index: NotificationAvatar[]; agents: readonly MobileAgent[] }) => {
    avatarsSynced.current = true;
    syncNotificationAvatarFiles(next.index, next.agents);
  }, []);

  useDebouncedFlush(
    avatarPayload,
    avatarsSynced.current ? WRITE_DELAY_MS : AVATAR_DELAY_MS,
    writeAvatars,
    notificationAvatarsSupported,
  );

  return null;
}
