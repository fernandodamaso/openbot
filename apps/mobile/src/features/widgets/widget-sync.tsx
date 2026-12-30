import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import { ROUTINE_MINIMUM_INTERVAL_MINUTES, type SidebarLayoutSnapshot, type SidebarPin } from "@openbot/contracts/ipc";
import { watchAgentsWithinLimit } from "@openbot/contracts/watch-protocol";
import { type UseQueryResult, useQueries, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useCSSVariable } from "uniwind";
import { useAppLock } from "@/features/app-lock/model/app-lock";
import { appLockEnabled } from "@/features/app-lock/model/app-lock-storage";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useShortcutAgent } from "@/features/shortcuts/model/shortcut-agent";
import { shortcutsSupported } from "@/features/shortcuts/shortcuts-native";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import {
  buildWatchSnapshot,
  orderServerSidebarItems,
  WATCH_SNAPSHOT_LIVE_KEYS,
} from "@/features/watch/model/watch-snapshot";
import { useMobileWorkspaceActions, useMobileWorkspaceSelector } from "@/features/workspace/context/workspace-store";
import {
  savedAgentAvatar,
  savedAgentAvatarCount,
  subscribeSavedAgentAvatars,
} from "@/features/workspace/model/agent-avatar-cache";
import { phoneSidebarPins } from "@/features/workspace/model/agent-pins";
import { isConnectionStop } from "@/features/workspace/model/connection-waits";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { showsOnline } from "@/features/workspace/model/server-status";
import type { MobileAgent, MobileServer, WorkspaceSyncProps } from "@/features/workspace/model/workspace-types";
import { currentText, type MobileText, useText } from "@/shared/lib/text";
import { useAppForeground } from "@/shared/lib/use-app-foreground";
import { CustomWidgetSync, resetCustomWidget } from "./custom-widget-sync";
import { resetWidgetLinks } from "./model/widget-links";
import { removeWidgetPictures, syncWidgetPictures, widgetPicture } from "./model/widget-pictures";
import {
  buildWidgetProps,
  selectFavoriteWidgetAgents,
  WIDGET_ROUTINE_LIMIT,
  type WidgetPropsSet,
} from "./model/widget-props";
import { widgetKit } from "./widget-kit";
import type { WidgetKit } from "./widget-kit.types";

const SEND_DELAY_MS = 600;
const PICTURE_DELAY_MS = 2_500;
const PICTURE_SYNC_DELAY_MS = 1_000;
const CONFIGURE_DELAY_MS = 1_000;
const ROUTINE_REFRESH_MS = 15 * 60_000;
const FOREGROUND_ROUTINE_MIN_AGE_MS = 5 * 60_000;
const ROUTINE_PAST_MS = 24 * 60 * 60_000;
const ROUTINE_AHEAD_MS = 7 * 24 * 60 * 60_000;
const ROUTINE_RUNS_PER_ROUTINE =
  WIDGET_ROUTINE_LIMIT + Math.ceil(ROUTINE_REFRESH_MS / (ROUTINE_MINIMUM_INTERVAL_MINUTES * 60_000));
const WIDGET_FALLBACK_ACCENT = "#0A84FF";

let currentSend: (() => void) | null = null;

export function flushWidgets(): void {
  currentSend?.();
}

const SEND_INTERVAL_MS = 5_000;
const FOREGROUND_SEND_INTERVAL_MS = 2 * 60_000;
const WIDGET_KINDS = ["needsYou", "favoriteAgents", "recentChats", "routines", "agentActions"] as const;

type WidgetKind = (typeof WIDGET_KINDS)[number];
type SentWidgets = Partial<Record<WidgetKind, { key: string; updated: string }>>;

function contentKey(props: WidgetPropsSet[WidgetKind]): string {
  return JSON.stringify(props, (key, value: unknown) => (key === "updated" ? undefined : value));
}

function changedWidgets(
  set: WidgetPropsSet,
  sent: SentWidgets,
  held: readonly WidgetKind[],
): { parts: Partial<WidgetPropsSet>; next: SentWidgets } {
  const keys = WIDGET_KINDS.filter((kind) => !held.includes(kind)).map((kind) => ({
    kind,
    key: contentKey(set[kind]),
    updated: set[kind].updated,
  }));
  if (keys.every(({ kind, key }) => sent[kind]?.key === key)) return { parts: {}, next: sent };
  const parts: Partial<WidgetPropsSet> = {};
  const next: SentWidgets = { ...sent };
  for (const { kind, key, updated } of keys) {
    const previous = sent[kind];
    if (previous?.key === key && previous.updated === updated) continue;
    Object.assign(parts, { [kind]: set[kind] });
    next[kind] = { key, updated };
  }
  return { parts, next };
}

function sendWidgets(kit: WidgetKit, set: Partial<WidgetPropsSet>, now: number): boolean {
  try {
    kit.update(set, now);
    return true;
  } catch (error) {
    supportLog.add("warn", "app", `Widgets not updated: ${supportLogValue(error)}`);
    return false;
  }
}

function keepsRoutines(query: UseQueryResult): boolean {
  if (!query.isError || query.isFetching || isConnectionStop(query.error)) return true;
  return Date.now() - query.dataUpdatedAt < ROUTINE_REFRESH_MS;
}

type AgentOption = { name: string; value: string };

function sameAgentOptions(left: readonly AgentOption[] | null, right: readonly AgentOption[]): boolean {
  if (!left || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (!a || !b || a.name !== b.name || a.value !== b.value) return false;
  }
  return true;
}

function agentPicturesSignature(agents: readonly MobileAgent[]): string {
  return agents
    .map((agent) => {
      const savedPhoto = agent.avatarUrl ? (savedAgentAvatar(agent.serverId, agent.id, agent.avatarUrl) ?? "") : "";
      return `${agent.serverId}\u0000${agent.id}\u0000${savedPhoto}\u0000${agent.avatarSeed}\u0000${agent.avatarHue ?? ""}\u0000${agent.avatarColor ?? ""}`;
    })
    .join("\u0001");
}

function favoriteAgentInputsSignature(servers: readonly MobileServer[], agents: readonly MobileAgent[]): string {
  const serverPart = servers.map((server) => `${server.id}\u0000${server.name}`).join("\u0001");
  const agentPart = agents.map((agent) => `${agent.serverId}\u0000${agent.id}\u0000${agent.name}`).join("\u0001");
  return `${serverPart}\u0002${agentPart}`;
}

function firstAgentOption(t: MobileText["t"]): AgentOption {
  return { name: t("mobile.widget.agents.first"), value: "first" };
}

function favoriteAgentOptions(
  servers: readonly MobileServer[],
  agents: readonly MobileAgent[],
  preferences: WorkspaceSyncProps["preferences"],
  sidebarByServer: Record<string, { layout: SidebarLayoutSnapshot | null; error: string | null }>,
  folderPinsByServer: Readonly<Record<string, readonly SidebarPin[]>>,
  text: MobileText,
): AgentOption[] {
  const listed: { serverId: string; state: "idle"; pinned: boolean; name: string; server: string; key: string }[] = [];
  for (const server of servers) {
    const current = preferences[server.id];
    const placed = orderServerSidebarItems({
      serverId: server.id,
      agents,
      hidden: current?.hidden ?? [],
      pins: current ? phoneSidebarPins(current) : [],
      folderPins: folderPinsByServer[server.id] ?? [],
      layout: sidebarByServer[server.id]?.layout ?? null,
      t: text.t,
    });
    for (const { agent, pinned } of placed.agents) {
      listed.push({
        serverId: server.id,
        state: "idle",
        pinned,
        name: agent.name,
        server: server.name,
        key: `${server.id}/${agent.id}`,
      });
    }
  }
  const favorites = selectFavoriteWidgetAgents(watchAgentsWithinLimit(listed));
  const multiServer = servers.length > 1;
  return [
    firstAgentOption(text.t),
    ...favorites.map((agent) => ({
      name: multiServer ? `${agent.name} · ${agent.server}` : agent.name,
      value: agent.key,
    })),
  ];
}

function configureAgents(kit: WidgetKit, options: AgentOption[]): void {
  try {
    kit.configure({ agents: options });
  } catch (error) {
    supportLog.add("warn", "app", `Widget options not saved: ${supportLogValue(error)}`);
  }
}

export function resetWidgets(): void {
  resetWidgetLinks();
  const kit = widgetKit();
  if (!kit) return;
  removeWidgetPictures(kit.dir);
  resetCustomWidget(kit);
  configureAgents(kit, [firstAgentOption(currentText().t)]);
  const now = Date.now();
  sendWidgets(
    kit,
    buildWidgetProps({
      status: "signedOut",
      snapshot: null,
      shortcutAgent: null,
      shortcutAgentChoosable: shortcutsSupported,
      routines: [],
      picture: () => null,
      dir: kit.dir,
      now,
      text: currentText(),
      accent: WIDGET_FALLBACK_ACCENT,
    }),
    now,
  );
}

export function WidgetSync(props: WorkspaceSyncProps): ReactNode {
  const kit = widgetKit();
  const lockKnown = useAppLock((state) => state.status !== "loading");
  return kit && lockKnown ? (
    <>
      <WidgetKitSync kit={kit} {...props} />
      <CustomWidgetSync kit={kit} servers={props.servers} serversReady={props.serversReady} />
    </>
  ) : null;
}

function WidgetKitSync({
  kit,
  servers,
  serversReady,
  agents,
  preferences,
}: WorkspaceSyncProps & { kit: WidgetKit }): null {
  const text = useText();
  const accent = String(useCSSVariable("--openbot-accent"));
  const actions = useMobileWorkspaceActions();
  const liveState = actions.liveState;
  const sidebarByServer = useMobileWorkspaceSelector((current) => current.sidebarByServer);
  const folderPinsByServer = useMobileWorkspaceSelector((current) => current.folderPinsByServer);
  const locked = useAppLock((state) => state.status !== "ready" || appLockEnabled(state.config));
  const appLockOn = useAppLock((state) => appLockEnabled(state.config));
  const shortcutTarget = useShortcutAgent((state) => (shortcutsSupported ? state.target : null));
  const lastShortcutRef = useRef<MobileAgent | null>(null);
  const scope = useQueryScope();
  const queryClient = useQueryClient();
  const foreground = useAppForeground();
  const foregroundRef = useRef(foreground);
  foregroundRef.current = foreground;
  const keptRoutinesRef = useRef<
    {
      serverId: string;
      calendar: Awaited<ReturnType<typeof actions.loadRoutineCalendar>>;
      updatedAt: number;
      refreshing: boolean;
    }[]
  >([]);
  const routines = useQueries({
    queries:
      locked || !serversReady
        ? []
        : servers.map((server) => ({
            queryKey: queryKeys.widgetRoutines(scope, server.id),
            enabled: server.state === "online",
            gcTime: ROUTINE_REFRESH_MS,
            staleTime: ROUTINE_REFRESH_MS,
            refetchInterval: foreground ? ROUTINE_REFRESH_MS : false,
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
            retry: false,
            queryFn: async () => {
              const now = Date.now();
              const range = {
                from: new Date(now - ROUTINE_PAST_MS).toISOString(),
                to: new Date(now + ROUTINE_AHEAD_MS).toISOString(),
              };
              const calendar = await actions.loadRoutineCalendar(
                range,
                server.id,
                undefined,
                ROUTINE_RUNS_PER_ROUTINE,
                "widget",
              );
              return { serverId: server.id, calendar };
            },
          })),
    combine: (queries) => {
      const next = queries.flatMap((query) =>
        query.data && keepsRoutines(query)
          ? [{ ...query.data, updatedAt: query.dataUpdatedAt, refreshing: query.isFetching }]
          : [],
      );
      const previous = keptRoutinesRef.current;
      if (
        previous.length === next.length &&
        previous.every((item, index) => {
          const other = next[index];
          return (
            other !== undefined &&
            item.serverId === other.serverId &&
            item.calendar === other.calendar &&
            item.updatedAt === other.updatedAt &&
            item.refreshing === other.refreshing
          );
        })
      ) {
        return previous;
      }
      keptRoutinesRef.current = next;
      return next;
    },
  });
  const routinesLoadedAt = routines.map((item) => item.updatedAt).join();
  const routinesRef = useRef(routines);
  routinesRef.current = routines;
  const sentWidgets = useRef<SentWidgets>({});
  const sentAt = useRef(Date.now());
  const configuredOptions = useRef<AgentOption[] | null>(null);
  const lastFavoriteInputs = useRef<{
    locked: boolean;
    signature: string;
    preferences: WorkspaceSyncProps["preferences"];
    sidebarByServer: typeof sidebarByServer;
    folderPinsByServer: typeof folderPinsByServer;
    t: MobileText["t"];
  } | null>(null);
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendTimerAt = useRef(0);
  const pictureSendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedAvatarVersion = useSyncExternalStore(subscribeSavedAgentAvatars, savedAgentAvatarCount);

  const build = useCallback(
    (withPictures = true): WidgetPropsSet => {
      const now = Date.now();
      if (locked) {
        return buildWidgetProps({
          status: "locked",
          appLockOn,
          snapshot: null,
          shortcutAgent: null,
          shortcutAgentChoosable: shortcutsSupported,
          routines: [],
          picture: () => null,
          dir: kit.dir,
          now,
          text,
          accent,
        });
      }
      const snapshotAgents = actions.agentRecords.seeded() ? actions.agentRecords.all() : agents;
      const byKey = new Map(snapshotAgents.map((agent) => [`${agent.serverId}/${agent.id}`, agent]));
      const snapshot = buildWatchSnapshot({
        servers,
        agents: snapshotAgents,
        hidden: (serverId) => preferences[serverId]?.hidden ?? [],
        hiddenChannels: (serverId) => preferences[serverId]?.hiddenChannels ?? [],
        pins: (serverId) => {
          const current = preferences[serverId];
          return current ? phoneSidebarPins(current) : [];
        },
        folderPins: (serverId) => folderPinsByServer[serverId] ?? [],
        layout: (serverId) => sidebarByServer[serverId]?.layout ?? null,
        paused: false,
        live: liveState.get(),
        conversation: (agentId) => actions.conversationStore.get(agentId),
        avatar: () => undefined,
        faces: () => undefined,
        channels: (serverId) => {
          const state = actions.channelStore.get(serverId);
          return state.supported ? state.channels : [];
        },
        online: showsOnline,
        watchKey: () => undefined,
        serverPicture: () => undefined,
        account: undefined,
        text,
        accent,
      });
      const serverIds = new Set(servers.map((server) => server.id));
      const shortcutKey = shortcutTarget ? `${shortcutTarget.serverId}/${shortcutTarget.agentId}` : null;
      const shortcutServerLoaded = snapshotAgents.some((agent) => agent.serverId === shortcutTarget?.serverId);
      const shortcutServerKept = shortcutTarget ? serverIds.has(shortcutTarget.serverId) : false;
      const lastShortcut = shortcutServerLoaded || !shortcutServerKept ? null : lastShortcutRef.current;
      const shortcut = shortcutKey
        ? (byKey.get(shortcutKey) ??
          (lastShortcut && `${lastShortcut.serverId}/${lastShortcut.id}` === shortcutKey ? lastShortcut : undefined))
        : undefined;
      lastShortcutRef.current = shortcut ?? null;
      if (shortcutKey && shortcut) byKey.set(shortcutKey, shortcut);
      return buildWidgetProps({
        status: "ready",
        snapshot,
        shortcutAgent: shortcut
          ? {
              serverId: shortcut.serverId,
              agentId: shortcut.id,
              name: shortcut.name,
              color: avatarHeadColor(shortcut.avatarSeed, shortcut.avatarHue, shortcut.avatarColor),
            }
          : null,
        shortcutAgentChoosable: shortcutsSupported,
        routines: routines.flatMap((item) => {
          const server = servers.find((candidate) => candidate.id === item.serverId);
          return server && showsOnline(server)
            ? [
                {
                  ...item,
                  serverName: server.name,
                  channelName: (channelId: string) =>
                    actions.channelStore.get(server.id).channels.find((channel) => channel.id === channelId)?.name ??
                    null,
                },
              ]
            : [];
        }),
        picture: ({ serverId, agentId }) => {
          const agent = withPictures ? byKey.get(`${serverId}/${agentId}`) : undefined;
          return agent ? widgetPicture(kit.dir, agent) : null;
        },
        dir: kit.dir,
        now,
        text,
        accent,
      });
    },
    [
      locked,
      appLockOn,
      kit,
      agents,
      servers,
      preferences,
      sidebarByServer,
      folderPinsByServer,
      liveState,
      actions,
      text,
      accent,
      routines,
      shortcutTarget,
    ],
  );
  const buildRef = useRef(build);
  buildRef.current = build;

  const send = useCallback(
    (buildProps = buildRef.current) => {
      const set = buildProps();
      const now = Date.now();
      const routinesOutdated =
        set.routines.status === "ready" &&
        routinesRef.current.some((item) => item.refreshing && now - item.updatedAt > ROUTINE_REFRESH_MS);
      const { parts, next } = changedWidgets(set, sentWidgets.current, routinesOutdated ? ["routines"] : []);
      if (Object.keys(parts).length === 0) {
        if (foregroundRef.current) sentAt.current = now;
        return;
      }
      if (!sendWidgets(kit, parts, now)) return;
      sentWidgets.current = next;
      sentAt.current = now;
    },
    [kit],
  );

  const scheduleSend = useCallback(
    (delay = SEND_DELAY_MS) => {
      const interval = foregroundRef.current ? FOREGROUND_SEND_INTERVAL_MS : SEND_INTERVAL_MS;
      const wait = Math.max(delay, sentAt.current + interval - Date.now());
      const due = Date.now() + wait;
      if (sendTimer.current !== null && sendTimerAt.current <= due) return;
      if (sendTimer.current !== null) clearTimeout(sendTimer.current);
      sendTimerAt.current = due;
      sendTimer.current = setTimeout(() => {
        sendTimer.current = null;
        sendTimerAt.current = 0;
        send();
      }, wait);
    },
    [send],
  );

  const schedulePictureSend = useCallback(() => {
    if (pictureSendTimer.current !== null) clearTimeout(pictureSendTimer.current);
    const interval = foregroundRef.current ? FOREGROUND_SEND_INTERVAL_MS : SEND_INTERVAL_MS;
    const wait = Math.max(PICTURE_DELAY_MS, sentAt.current + interval - Date.now());
    pictureSendTimer.current = setTimeout(() => {
      pictureSendTimer.current = null;
      send();
    }, wait);
  }, [send]);

  useEffect(
    () => () => {
      if (sendTimer.current !== null) {
        clearTimeout(sendTimer.current);
        sendTimer.current = null;
        sendTimerAt.current = 0;
      }
      if (pictureSendTimer.current !== null) {
        clearTimeout(pictureSendTimer.current);
        pictureSendTimer.current = null;
      }
    },
    [],
  );

  const wasForeground = useRef(foreground);
  const pendingForegroundRefresh = useRef(false);
  useEffect(() => {
    if (!foreground) {
      pendingForegroundRefresh.current = false;
    } else if (!wasForeground.current) {
      pendingForegroundRefresh.current = true;
    }
    wasForeground.current = foreground;
    if (foreground && pendingForegroundRefresh.current && !locked && serversReady) {
      pendingForegroundRefresh.current = false;
      const prefix = queryKeys.widgetRoutines(scope, "").slice(0, -1);
      const now = Date.now();
      void queryClient.invalidateQueries({
        queryKey: prefix,
        predicate: (query) => now - query.state.dataUpdatedAt >= FOREGROUND_ROUTINE_MIN_AGE_MS,
      });
    }
  }, [foreground, locked, serversReady, queryClient, scope]);

  const sentInBackground = useRef<string | null>(null);
  useEffect(() => {
    if (foreground) sentInBackground.current = null;
    else if ((serversReady || locked) && sentInBackground.current !== routinesLoadedAt) {
      sentInBackground.current = routinesLoadedAt;
      send();
    }
  }, [foreground, serversReady, locked, send, routinesLoadedAt]);

  const sentLock = useRef<boolean | null>(null);
  useEffect(() => {
    if (!serversReady && !locked) return;
    const previous = sentLock.current;
    sentLock.current = locked;
    if (previous === locked || (previous === null && !locked)) return;
    send();
  }, [serversReady, locked, send]);

  useEffect(() => {
    if (!serversReady && !locked) return;
    currentSend = send;
    return () => {
      if (currentSend === send) currentSend = null;
    };
  }, [serversReady, locked, send]);

  const picturesSynced = useRef(false);
  const lastPictureSignature = useRef<string | null>(null);
  const pictureSignature = useMemo(() => {
    void savedAvatarVersion;
    return locked ? "" : agentPicturesSignature(agents);
  }, [locked, agents, savedAvatarVersion]);
  useEffect(() => {
    if (locked) {
      lastPictureSignature.current = null;
      if (pictureSendTimer.current !== null) {
        clearTimeout(pictureSendTimer.current);
        pictureSendTimer.current = null;
      }
      removeWidgetPictures(kit.dir);
      return;
    }
    if (!serversReady || (agents.length === 0 && servers.length > 0 && !picturesSynced.current)) return;
    if (lastPictureSignature.current === pictureSignature) return;
    const run = () => {
      lastPictureSignature.current = pictureSignature;
      syncWidgetPictures(kit.dir, agents);
      picturesSynced.current = true;
      schedulePictureSend();
    };
    if (!picturesSynced.current) {
      run();
      return;
    }
    const timer = setTimeout(run, PICTURE_SYNC_DELAY_MS);
    return () => clearTimeout(timer);
  }, [kit, agents, locked, serversReady, servers.length, pictureSignature, schedulePictureSend]);

  const serverIdsKey = useMemo(() => servers.map((server) => server.id).join("\n"), [servers]);
  useEffect(() => {
    if (!serversReady && !locked) return;
    const onStoreChange = () => scheduleSend(SEND_DELAY_MS);
    const serverIds = serverIdsKey ? serverIdsKey.split("\n") : [];
    const unsubscribe = liveState.subscribeKeys(WATCH_SNAPSHOT_LIVE_KEYS, onStoreChange);
    const unsubscribeAgents = actions.agentRecords.subscribeAll(onStoreChange);
    const channelUnsubscribes = serverIds.map((serverId) => actions.channelStore.subscribe(serverId, onStoreChange));
    return () => {
      unsubscribe();
      unsubscribeAgents();
      for (const stop of channelUnsubscribes) stop();
    };
  }, [serversReady, locked, liveState, serverIdsKey, actions, scheduleSend]);

  const favoriteSignature = useMemo(
    () => (locked ? "" : favoriteAgentInputsSignature(servers, agents)),
    [locked, servers, agents],
  );
  useEffect(() => {
    if (!serversReady && !locked) return;
    const previous = lastFavoriteInputs.current;
    if (
      previous &&
      previous.locked === locked &&
      previous.signature === favoriteSignature &&
      previous.preferences === preferences &&
      previous.sidebarByServer === sidebarByServer &&
      previous.folderPinsByServer === folderPinsByServer &&
      previous.t === text.t
    ) {
      return;
    }
    const apply = () => {
      lastFavoriteInputs.current = {
        locked,
        signature: favoriteSignature,
        preferences,
        sidebarByServer,
        folderPinsByServer,
        t: text.t,
      };
      const options = locked
        ? [firstAgentOption(text.t)]
        : favoriteAgentOptions(servers, agents, preferences, sidebarByServer, folderPinsByServer, text);
      if (!sameAgentOptions(configuredOptions.current, options)) {
        configuredOptions.current = options;
        configureAgents(kit, options);
      }
    };
    if (configuredOptions.current === null || locked) {
      apply();
      return;
    }
    const timer = setTimeout(apply, CONFIGURE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [
    serversReady,
    locked,
    favoriteSignature,
    servers,
    agents,
    preferences,
    sidebarByServer,
    folderPinsByServer,
    kit,
    text,
  ]);

  useEffect(() => {
    buildRef.current = build;
    if (!serversReady && !locked) return;
    scheduleSend(SEND_DELAY_MS);
  }, [serversReady, locked, build, scheduleSend]);

  return null;
}
