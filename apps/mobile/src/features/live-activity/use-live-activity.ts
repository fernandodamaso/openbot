import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import type { AgentEvent, AvatarColor, DynamicIslandAgentIdentity, TeamRealtimeEvent } from "@openbot/contracts/ipc";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  ANDROID_LIVE_ACTIVITY_PUSH_ROUTES,
  type AndroidLiveActivityPushRegistration,
} from "@openbot/contracts/team-protocol/live-activity-push-android-v1";
import {
  LIVE_ACTIVITY_PUSH_ROUTES,
  type LiveActivityPushRegistration,
} from "@openbot/contracts/team-protocol/live-activity-push-v1";
import type { TeamProtocolV2Json } from "@openbot/contracts/team-protocol/v2";
import type { MobileTextKey, MobileTranslate } from "@openbot/i18n/mobile";
import { redactText } from "@openbot/logging";
import { DynamicIslandCoordinator } from "@openbot/team-client/dynamic-island-coordinator";
import {
  type AgentLiveActivityProps,
  fitLiveActivityProps,
  LIVE_ACTIVITY_LIST_URL,
  LIVE_ACTIVITY_MOODS,
  type LiveActivityMood,
  liveActivityBloubFile,
  liveActivityBloubName,
  liveActivityFileName,
  liveActivityIslandText,
  liveActivityView,
} from "@openbot/team-client/live-activity-props";
import { encodeLiveActivityBytes } from "@openbot/team-client/live-activity-seal";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { shownReplyNotifications } from "@/features/push-notifications/use-notification-taps";
import { useLiveActivitiesPreference } from "@/features/settings/model/live-activities";
import {
  effectiveServerNotificationSetting,
  mutedAgentIds,
  useSyncedNotificationLevels,
} from "@/features/settings/model/notification-levels";
import {
  mutedUntil,
  showsInLiveActivity,
  usePushNotificationPreference,
} from "@/features/settings/model/push-notifications";
import { retryNotSent } from "@/features/workspace/model/connection-waits";
import type { LiveWorkspaceStore } from "@/features/workspace/model/live-workspace-store";
import type { OutsideTarget } from "@/features/workspace/model/outside-target";
import type { MobileAgent, MobileServer } from "@/features/workspace/model/workspace-types";
import { isAndroid } from "@/shared/lib/platform";
import { usePushEnvironment } from "@/shared/lib/push-environment";
import { showConfirmSheet } from "@/shared/lib/state-feedback";
import { currentLocale, currentText } from "@/shared/lib/text";
import { agentLiveActivity } from "./agent-live-activity";
import type { AgentLiveActivityNative } from "./agent-live-activity.types";
import {
  emptyLiveActivityDismissals,
  flushLiveActivityDismissals,
  type LiveActivityDismissals,
  type LiveActivityFailure,
  type LiveActivityUnread,
  loadLiveActivityDismissals,
  resetLiveActivityDismissals,
  sameLiveActivityFailure,
  saveLiveActivityDismissals,
  stillDismissedUnread,
  unreadAllDismissed,
  withNotifiedUnread,
  withoutUnread,
} from "./model/live-activity-dismissals";
import { useLiveActivityHost } from "./model/live-activity-host";
import { liveActivityHostKeys, loadLiveActivitySecret, resetLiveActivitySecret } from "./model/live-activity-keys";
import {
  type LiveActivityRequest,
  onLiveActivityAction,
  resetLiveActivityActions,
  setLiveActivityLinkKeys,
} from "./model/live-activity-link";
import { liveActivityRegistrationFile } from "./model/live-activity-registration-file";
import { emptyLiveActivityRegistrations, LiveActivityRemovals } from "./model/live-activity-removals";
import {
  LiveActivitySync,
  RESTART_AFTER_MS,
  renewedStaleDate,
  STALE_AFTER_BACKGROUND_MS,
} from "./model/live-activity-sync";

const PUBLISH_DELAY_MS = 1000;
const BACKGROUND_PUBLISH_INTERVAL_MS = 1000;
const BLOUBS_PER_PAUSE = 4;
const AVATAR_PRUNE_DELAY_MS = 60_000;
const PHOTO_RETRY_DELAY_MS = 30_000;
const AWAY_COLOR_MOOD: LiveActivityMood = "idle";
const PHOTO_EXTENSIONS = ["png", "jpg", "webp"] as const;
const MAX_TIMER_MS = 2_147_483_647;
const PUSH_ROUTES = isAndroid ? ANDROID_LIVE_ACTIVITY_PUSH_ROUTES : LIVE_ACTIVITY_PUSH_ROUTES;
const REQUEST_MODES: ReadonlySet<string> = new Set(["question", "approval", "takeover"]);
const NOT_SENT_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000];

type ConfirmingEvent = "any" | "runtime-snapshot";

type BloubAgent = Pick<DynamicIslandAgentIdentity, "avatarSeed" | "avatarHue" | "avatarColor">;

interface LiveActivityInput {
  servers: readonly Pick<MobileServer, "id" | "state">[];
  serversReady: boolean;
  activeServerId: string | null;
  agents: readonly MobileAgent[];
  preferences: Readonly<Record<string, { readonly hidden: readonly string[] }>>;
  liveState: LiveWorkspaceStore;
  foreground: boolean;
  post: (serverId: string, path: string, body: TeamProtocolV2Json) => Promise<void>;
  loadAgentAvatar: (agentId: string, avatarUrl: string, serverId: string) => Promise<string>;
  supportsPush: (serverId: string) => boolean;
  sideThreadOfTurn: (serverId: string, agentId: string, turnId: string) => string | null;
}

export function useLiveActivity({
  servers,
  serversReady,
  activeServerId,
  agents,
  preferences,
  liveState,
  foreground,
  post,
  loadAgentAvatar,
  supportsPush,
  sideThreadOfTurn,
}: LiveActivityInput): (serverId: string, event: AgentEvent | TeamRealtimeEvent) => void {
  const live = useMemo(() => {
    const native = agentLiveActivity();
    return native
      ? { native, coordinator: new DynamicIslandCoordinator(() => liveActivityIslandText(currentText().t)) }
      : null;
  }, []);
  const sync = useRef<LiveActivitySync<AgentLiveActivityProps> | null>(null);
  const [pushToken, setPushToken] = useState<string | null>(null);
  const environment = usePushEnvironment();
  const [activityStartedAt, setActivityStartedAt] = useState<number | null>(null);
  const [secret, setSecret] = useState<Uint8Array | null>(null);
  const secretRef = useRef(secret);
  secretRef.current = secret;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const received = useRef(false);
  const unconfirmed = useRef(new Map<string, ConfirmingEvent>());
  const [waitingServers, setWaitingServers] = useState<ReadonlyMap<string, ConfirmingEvent>>(() => new Map());
  const showUnconfirmed = useCallback(() => setWaitingServers(new Map(unconfirmed.current)), []);
  const serverIds = useMemo(() => servers.map((server) => server.id), [servers]);
  const serverOrder = useRef<string[]>([]);
  serverOrder.current = activeServerId
    ? [activeServerId, ...serverIds.filter((id) => id !== activeServerId)]
    : [...serverIds];
  const [hidden, setHidden] = useState<ReadonlySet<string> | null>(null);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const foregroundRef = useRef(foreground);
  foregroundRef.current = foreground;
  const pushServerRef = useRef<string | null>(null);
  const staleDate = useRef<Date | undefined>(undefined);
  const lastPublish = useRef<{ mode: string | null; at: number }>({ mode: null, at: 0 });
  const [resumed, setResumed] = useState(foreground);
  useEffect(() => setResumed(foreground), [foreground]);
  const avatars = useRef(new Map<string, string | null>());
  const [photos, setPhotos] = useState<Readonly<Record<string, string>>>({});
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const listedAgents = useMemo(
    () => agents.filter((agent) => !preferences[agent.serverId]?.hidden.includes(agent.id)),
    [agents, preferences],
  );
  const listedAgentsRef = useRef(listedAgents);
  listedAgentsRef.current = listedAgents;
  const loadAvatarRef = useRef(loadAgentAvatar);
  loadAvatarRef.current = loadAgentAvatar;
  const loadPhotoRef = useRef<(serverId: string, agentId: string, avatarUrl: string) => void>(() => undefined);
  const postRef = useRef(post);
  postRef.current = post;
  const sideThreadOfTurnRef = useRef(sideThreadOfTurn);
  sideThreadOfTurnRef.current = sideThreadOfTurn;
  const [request, setRequest] = useState<LiveActivityRequest | null>(null);
  const disposed = useRef(false);
  const registered = useRef<{ serverId: string; key: string } | null>(null);
  const hostRegistered = useRef<string | null>(null);
  const registrationQueue = useRef<Promise<void>>(Promise.resolve());
  const enqueueRegistration = useCallback((run: () => Promise<void>) => {
    registrationQueue.current = registrationQueue.current.then(run).catch(() => undefined);
    return registrationQueue.current;
  }, []);

  const dismissals = useRef<LiveActivityDismissals>(emptyLiveActivityDismissals());
  const dismissalsReady = useRef(false);
  const pendingDismissalUpdates = useRef<Array<(current: LiveActivityDismissals) => LiveActivityDismissals>>([]);
  const shownFailures = useRef(new WeakMap<AgentLiveActivityProps, LiveActivityFailure>());
  const shownUnread = useRef(new WeakMap<AgentLiveActivityProps, LiveActivityUnread[]>());
  const savedDismissals = useCallback(() => dismissals.current, []);
  const [unacknowledged, setUnacknowledged] = useState<readonly LiveActivityFailure[]>([]);
  const mutateDismissals = useCallback((transform: (current: LiveActivityDismissals) => LiveActivityDismissals) => {
    if (!dismissalsReady.current) {
      pendingDismissalUpdates.current.push(transform);
      return;
    }
    const next = transform(dismissals.current);
    if (next === dismissals.current) return;
    dismissals.current = next;
    saveLiveActivityDismissals(next);
    setUnacknowledged(next.dismissed);
  }, []);
  const hideDismissedFailures = useCallback(() => {
    if (!live) return;
    for (const failure of savedDismissals().dismissed) {
      live.coordinator.resolveAction({ type: "dismiss-failure", ...failure });
    }
  }, [live, savedDismissals]);

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    void loadLiveActivityDismissals().then((loaded) => {
      if (cancelled || disposed.current) return;
      let current = loaded;
      const queued = pendingDismissalUpdates.current;
      pendingDismissalUpdates.current = [];
      let changed = false;
      for (const transform of queued) {
        const next = transform(current);
        if (next !== current) {
          current = next;
          changed = true;
        }
      }
      dismissals.current = current;
      dismissalsReady.current = true;
      if (changed) saveLiveActivityDismissals(current);
      setUnacknowledged(current.dismissed);
      hideDismissedFailures();
      applyUnreadRef.current();
      publishRef.current();
    });
    return () => {
      cancelled = true;
    };
  }, [live, hideDismissedFailures]);

  useEffect(() => {
    if (!live) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") flushLiveActivityDismissals();
    });
    return () => {
      subscription.remove();
    };
  }, [live]);

  const syncFor = useCallback(
    (native: AgentLiveActivityNative) => {
      sync.current ??= new LiveActivitySync(native.starter, {
        pushToken: (token, startedAt) => {
          if (disposed.current) return;
          setPushToken(token);
          setActivityStartedAt(startedAt);
        },
        change: (action) => mobileAnalytics.track("live_activity_action", { action }),
        shown: (props, startedAt) => {
          if (disposed.current) return;
          const failure = props ? shownFailures.current.get(props) : undefined;
          const pushServer = pushServerRef.current;
          const otherServerPushes = !foregroundRef.current && pushServer !== null && pushServer !== failure?.serverId;
          const shown = failure && startedAt !== null && !otherServerPushes ? { failure, startedAt } : null;
          const unread = props ? shownUnread.current.get(props) : undefined;
          const shownUnreadNow = unread && startedAt !== null ? { unread, startedAt } : null;
          mutateDismissals((saved) =>
            JSON.stringify([shown, shownUnreadNow]) === JSON.stringify([saved.shown, saved.shownUnread])
              ? saved
              : { ...saved, shown, shownUnread: shownUnreadNow },
          );
        },
        dismissed: (startedAt) => {
          if (disposed.current) return;
          const now = Date.now();
          let swipedFailure = false;
          mutateDismissals((saved) => {
            const swipedAt = (shownAt: number) =>
              (startedAt === null || startedAt === shownAt) && now - shownAt < RESTART_AFTER_MS;
            const shown = saved.shown;
            const swiped = shown !== null && swipedAt(shown.startedAt);
            const unread = saved.shownUnread;
            const swipedUnread = unread !== null && swipedAt(unread.startedAt);
            if (!swiped && !swipedUnread) return saved;
            swipedFailure = swiped;
            const known = swiped && saved.dismissed.some((failure) => sameLiveActivityFailure(failure, shown.failure));
            return {
              ...saved,
              shown: swiped ? null : saved.shown,
              dismissed: swiped && !known ? [...saved.dismissed, shown.failure] : saved.dismissed,
              shownUnread: swipedUnread ? null : saved.shownUnread,
              dismissedUnread: swipedUnread ? unread.unread : saved.dismissedUnread,
            };
          });
          if (swipedFailure) hideDismissedFailures();
          void Promise.resolve().then(() => publishRef.current());
        },
      });
      return sync.current;
    },
    [mutateDismissals, hideDismissedFailures],
  );

  const keptAvatars = useRef(0);
  const drawingAvatars = useRef(0);
  const avatarsListed = useRef(false);
  const agentsKnownRef = useRef(false);
  agentsKnownRef.current = serversReady && (agents.length > 0 || servers.length === 0);
  const agentAvatars = useRef<{ agents: readonly MobileAgent[]; files: ReadonlySet<string> } | null>(null);
  const keepAvatars = useCallback(() => {
    if (!avatarsListed.current || drawingAvatars.current > 0 || !agentsKnownRef.current) return;
    keptAvatars.current = avatars.current.size;
    if (agentAvatars.current?.agents !== agentsRef.current)
      agentAvatars.current = { agents: agentsRef.current, files: agentAvatarFiles(agentsRef.current) };
    const kept = new Set(agentAvatars.current.files);
    for (const file of avatars.current.values()) if (file !== null) kept.add(file);
    live?.native.removeAvatars(kept);
  }, [live]);

  useEffect(() => {
    const timer = setTimeout(() => {
      avatarsListed.current = true;
      keepAvatars();
    }, AVATAR_PRUNE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [keepAvatars]);

  const publishRef = useRef<() => void>(() => undefined);
  const drawBloub = useCallback(
    async (agent: BloubAgent, mood: LiveActivityMood) => {
      if (!live) return;
      const color = agent.avatarColor ?? null;
      const file = liveActivityBloubFile(agent.avatarSeed, agent.avatarHue, mood, color);
      if (avatars.current.has(file)) return;
      avatars.current.set(file, null);
      if (await live.native.hasAvatar(file)) {
        if (disposed.current) return;
        avatars.current.set(file, file);
        publishRef.current();
        return;
      }
      let written: string | null = null;
      try {
        const dataUrl = await live.native.renderBloub(agent.avatarSeed, agent.avatarHue, mood, color);
        if (disposed.current) return;
        const base = liveActivityBloubName(agent.avatarSeed, agent.avatarHue, mood, color);
        written = live.native.saveAvatar(base, dataUrl);
      } catch {}
      avatars.current.set(file, written);
      if (written) publishRef.current();
    },
    [live],
  );

  const bloubFile = useCallback(
    (agent: BloubAgent, mood: LiveActivityMood): string => {
      const file = liveActivityBloubFile(agent.avatarSeed, agent.avatarHue, mood, agent.avatarColor ?? null);
      const saved = avatars.current.get(file);
      if (saved !== undefined) return saved ?? "";
      void drawBloub(agent, mood);
      return avatars.current.get(file) ?? "";
    },
    [drawBloub],
  );

  const drawAwayFace = useCallback(
    (agent: BloubAgent) => {
      const file = awayFaceFile(agent);
      if (!file) return;
      void drawBloub(agent, AWAY_COLOR_MOOD).then(() => {
        const written = avatars.current.get(file);
        if (written) setPhotos((current) => (current[file] === written ? current : { ...current, [file]: written }));
      });
    },
    [drawBloub],
  );

  const unreadReplies = useCallback(
    (agents: readonly MobileAgent[] = listedAgentsRef.current): LiveActivityUnread[] => {
      const { unreadAgentIds, unreadCounts, firstUnreadMessageIds } = liveState.get();
      const unread = new Set(unreadAgentIds);
      return agents
        .filter((agent) => unread.has(agent.id))
        .map((agent) => ({
          serverId: agent.serverId,
          agentId: agent.id,
          count: Math.max(1, unreadCounts[agent.id] ?? 1),
          firstMessageId: firstUnreadMessageIds[agent.id] ?? null,
        }));
    },
    [liveState],
  );
  const applyUnread = useCallback(
    (agents?: readonly MobileAgent[]) => {
      if (!live) return;
      const shown = withoutUnread(unreadReplies(agents), savedDismissals().notifiedUnread);
      live.coordinator.retainServers(serverIds);
      for (const serverId of serverIds) {
        live.coordinator.replaceUnreadReplies(
          serverId,
          Object.fromEntries(
            shown.filter((entry) => entry.serverId === serverId).map((entry) => [entry.agentId, entry.count]),
          ),
        );
      }
    },
    [live, serverIds, unreadReplies, savedDismissals],
  );
  const applyUnreadRef = useRef(applyUnread);
  applyUnreadRef.current = applyUnread;
  const notificationCheck = useRef({ last: 0, force: false });

  const publish = useCallback(
    (force = false, notificationsChecked = false) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (!live || !received.current || disposed.current) return;
      const preference = useLiveActivitiesPreference.getState();
      if (!preference.ready) return;
      if (!preference.enabled) {
        void syncFor(live.native).show(null);
        return;
      }
      const hiddenServers = hiddenRef.current;
      if (!hiddenServers) return;
      const phoneSecret = secretRef.current;
      if (!phoneSecret) return;
      if (!dismissalsReady.current) return;
      if (!force && hostOwnsShownActivity()) return;
      const shownOrder = serverOrder.current.filter((serverId) => !hiddenServers.has(serverId));
      const presentation = live.coordinator.presentation(shownOrder);
      if (REQUEST_MODES.has(presentation.mode) && unconfirmed.current.has(presentation.serverId)) return;
      if (isAndroid && presentation.mode === "message" && !notificationsChecked) {
        checkNotifications();
        return;
      }
      const { unreadCounts, firstUnreadMessageIds } = liveState.get();
      const unread = new Set(
        withoutUnread(unreadReplies(), savedDismissals().notifiedUnread).map((entry) => entry.agentId),
      );
      const mutedByServer = new Map(
        shownOrder.map((serverId) => [serverId, live.coordinator.mutedAgentIds(serverId)] as const),
      );
      const unreadAgents = listedAgentsRef.current
        .filter((agent) => unread.has(agent.id) && mutedByServer.get(agent.serverId)?.has(agent.id) === false)
        .map((agent) => ({
          id: agent.id,
          serverId: agent.serverId,
          name: agent.name,
          avatarSeed: agent.avatarSeed,
          avatarHue: agent.avatarHue,
          avatarUrl: agent.avatarUrl ?? null,
          count: Math.max(1, unreadCounts[agent.id] ?? 1),
        }));
      const unreadNow = unreadAgents.map((agent) => ({
        serverId: agent.serverId,
        agentId: agent.id,
        count: agent.count,
        firstMessageId: firstUnreadMessageIds[agent.id] ?? null,
      }));
      const activitySync = syncFor(live.native);
      const savedSwipes = savedDismissals();
      const dismissedUnread = stillDismissedUnread(savedSwipes.dismissedUnread, unreadNow);
      if (JSON.stringify(dismissedUnread) !== JSON.stringify(savedSwipes.dismissedUnread)) {
        mutateDismissals((saved) => ({ ...saved, dismissedUnread }));
      }
      const cardShown = live.native.starter.getInstances().some((activity) => activity.isActive());
      if (presentation.mode === "message" && !cardShown && unreadAllDismissed(dismissedUnread, unreadNow)) {
        void activitySync.show(null);
        return;
      }
      const props = liveActivityView(presentation, {
        t: currentText().t,
        agentColor: (agent) =>
          avatarHeadColor(agent.avatarSeed, agent.avatarHue, agentAvatarColor(presentation.serverId, agent)),
        avatar,
        unreadAgents,
        actionKey: liveActivityHostKeys(phoneSecret, presentation.serverId).keys.action,
        threadId: live.coordinator.requestThreadId(presentation) ?? workingThread(),
        redact: redactText,
        planStep: (agentId, turnId) => live.coordinator.planStep(presentation.serverId, agentId, turnId),
      });
      if (avatars.current.size !== keptAvatars.current) keepAvatars();
      const mode = props?.mode ?? null;
      const wait = lastPublish.current.at + BACKGROUND_PUBLISH_INTERVAL_MS - Date.now();
      if (!force && !foregroundRef.current && mode === lastPublish.current.mode && wait > 0) {
        timer.current = setTimeout(() => publish(), wait);
        return;
      }
      lastPublish.current = { mode, at: Date.now() };
      const fitted = props && fitLiveActivityProps(props);
      if (fitted && presentation.mode === "failed") {
        shownFailures.current.set(fitted, {
          serverId: presentation.serverId,
          agentId: presentation.item.agent.id,
          turnId: presentation.item.turnId,
        });
      }
      if (fitted && presentation.mode === "message") shownUnread.current.set(fitted, unreadNow);
      if (isAndroid && staleDate.current) staleDate.current = renewedStaleDate(staleDate.current);
      void activitySync.show(fitted, foregroundRef.current ? undefined : staleDate.current);

      function checkNotifications(): void {
        const check = notificationCheck.current;
        check.force ||= force;
        check.last += 1;
        const id = check.last;
        void shownReplyNotifications()
          .catch(() => [])
          .then((notifications) => {
            if (disposed.current || id !== check.last) return;
            const forced = check.force;
            check.force = false;
            const saved = savedDismissals();
            const current = unreadReplies();
            const known = stillDismissedUnread(saved.notifiedUnread, current);
            const notified = agentsRef.current.filter((agent) =>
              notifications.some((notification) => notifiesMainChat(notification, agent)),
            );
            const notifiedUnread = withNotifiedUnread(known, current, new Set(notified.map((agent) => agent.id)));
            if (JSON.stringify(notifiedUnread) !== JSON.stringify(saved.notifiedUnread)) {
              mutateDismissals((latest) => ({ ...latest, notifiedUnread }));
            }
            applyUnreadRef.current();
            publish(forced, true);
          });
      }

      function hostOwnsShownActivity(): boolean {
        if (!isAndroid || foregroundRef.current || !live) return false;
        const hostServer = hostRegistered.current;
        if (hostServer === null || hostServer !== pushServerRef.current) return false;
        return live.native.starter.getInstances().length > 0;
      }

      function workingThread(): string | null {
        const working = live?.coordinator.workingTurn(presentation);
        return working ? sideThreadOfTurnRef.current(presentation.serverId, working.agentId, working.turnId) : null;
      }

      function agentAvatarColor(serverId: string, shown: DynamicIslandAgentIdentity): AvatarColor | null {
        const known = agentsRef.current.find((agent) => agent.serverId === serverId && agent.id === shown.id);
        return known?.avatarColor ?? shown.avatarColor ?? null;
      }

      function avatar(serverId: string, agent: DynamicIslandAgentIdentity, mood: LiveActivityMood): string {
        if (!live) return "";
        const colored = { ...agent, avatarColor: agentAvatarColor(serverId, agent) };
        if (!agent.avatarUrl) {
          drawAwayFace(colored);
          return bloubFile(colored, mood);
        }
        const name = photoName(serverId, agent.id, agent.avatarUrl);
        const saved = avatars.current.get(name);
        if (saved) return saved;
        if (saved === undefined) loadPhotoRef.current(serverId, agent.id, agent.avatarUrl);
        return bloubFile(colored, mood);
      }
    },
    [live, liveState, syncFor, bloubFile, drawAwayFace, keepAvatars, savedDismissals, mutateDismissals, unreadReplies],
  );
  publishRef.current = () => {
    if (!foregroundRef.current) publish();
    else timer.current ??= setTimeout(publish, PUBLISH_DELAY_MS);
  };

  const loadPhoto = useCallback(
    (serverId: string, agentId: string, avatarUrl: string) => {
      if (!live) return;
      const name = photoName(serverId, agentId, avatarUrl);
      if (avatars.current.has(name)) return;
      avatars.current.set(name, null);
      const { native } = live;
      const readPhoto = async () => {
        if (avatarVersion(avatarUrl))
          for (const file of photoFiles(name)) if (await native.hasAvatar(file)) return file;
        const dataUrl = await loadAvatarRef.current(agentId, avatarUrl, serverId);
        return disposed.current ? null : native.saveAvatar(name, dataUrl);
      };
      void readPhoto()
        .then((file) => {
          if (disposed.current) return;
          avatars.current.set(name, file);
          keepAvatars();
          if (!file) return;
          setPhotos((current) => ({ ...current, [name]: file }));
          if (!foregroundRef.current) publish();
          else timer.current ??= setTimeout(publish, PUBLISH_DELAY_MS);
        })
        .catch(() => {
          setTimeout(() => {
            if (avatars.current.get(name) === null) avatars.current.delete(name);
          }, PHOTO_RETRY_DELAY_MS);
        });
    },
    [live, keepAvatars, publish],
  );
  loadPhotoRef.current = loadPhoto;

  const schedule = useCallback(() => {
    if (!foregroundRef.current) publish();
    else timer.current ??= setTimeout(publish, PUBLISH_DELAY_MS);
  }, [publish]);

  const applyTeamEvent = useCallback(
    (serverId: string, event: AgentEvent | TeamRealtimeEvent) => {
      if (!live) return;
      const waiting = unconfirmed.current.get(serverId);
      const confirms = waiting === "any" || (waiting !== undefined && event.type === waiting);
      if (confirms) {
        unconfirmed.current.delete(serverId);
        showUnconfirmed();
      }
      if (!isAgentEvent(event)) {
        if (confirms) schedule();
        return;
      }
      received.current = true;
      live.coordinator.applyEvent({ serverId, event }, serverId);
      hideDismissedFailures();
      if (event.type === "conversation-delta" && !confirms) timer.current ??= setTimeout(publish, PUBLISH_DELAY_MS);
      else schedule();
    },
    [live, publish, schedule, hideDismissedFailures, showUnconfirmed],
  );

  const serverStates = useRef(new Map<string, MobileServer["state"]>());
  useEffect(() => {
    const previous = serverStates.current;
    serverStates.current = new Map(servers.map((server) => [server.id, server.state]));
    let changed = false;
    for (const serverId of unconfirmed.current.keys()) {
      if (serverStates.current.has(serverId)) continue;
      unconfirmed.current.delete(serverId);
      changed = true;
    }
    for (const server of servers) {
      if (server.state === "online" || previous.get(server.id) !== "online") continue;
      unconfirmed.current.set(server.id, "runtime-snapshot");
      changed = true;
    }
    if (changed) showUnconfirmed();
  }, [servers, showUnconfirmed]);

  const acknowledging = useRef(new Set<string>());
  useEffect(() => {
    if (!live || !foreground) return;
    for (const failure of unacknowledged) {
      const key = JSON.stringify([failure.serverId, failure.agentId, failure.turnId]);
      const server = servers.find((candidate) => candidate.id === failure.serverId);
      if (server?.state !== "online" || acknowledging.current.has(key)) continue;
      acknowledging.current.add(key);
      void post(failure.serverId, TEAM_API_ROUTES.agent.failuresAcknowledge(failure.agentId), {
        turnId: failure.turnId,
      })
        .then(
          () => {
            if (disposed.current) return;
            mutateDismissals((saved) => ({
              ...saved,
              dismissed: saved.dismissed.filter((other) => !sameLiveActivityFailure(other, failure)),
            }));
          },
          () => undefined,
        )
        .finally(() => acknowledging.current.delete(key));
    }
  }, [live, foreground, unacknowledged, servers, post, mutateDismissals]);

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    void loadLiveActivitySecret().then(
      (phoneSecret) => {
        if (cancelled || disposed.current) return;
        setSecret(phoneSecret);
        setLiveActivityLinkKeys((serverId) => liveActivityHostKeys(phoneSecret, serverId).keys.action);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [live]);

  useEffect(() => {
    if (secret) publish();
  }, [secret, publish]);

  useEffect(() => {
    if (!live || !secret) return;
    const { t } = currentText();
    const keys = activeServerId ? liveActivityHostKeys(secret, activeServerId).keys : null;
    live.native.setSealKeys(
      keys && { seal: encodeLiveActivityBytes(keys.seal), tag: encodeLiveActivityBytes(keys.tag) },
      unreadableProps(t),
    );
  }, [live, secret, activeServerId]);

  useEffect(() => {
    if (!live) return;
    applyUnread(listedAgents);
    schedule();
    let shown = liveState.get();
    return liveState.subscribe(() => {
      const next = liveState.get();
      const unchanged =
        next.unreadAgentIds === shown.unreadAgentIds &&
        next.unreadCounts === shown.unreadCounts &&
        next.firstUnreadMessageIds === shown.firstUnreadMessageIds;
      if (unchanged) return;
      shown = next;
      applyUnread(listedAgents);
      schedule();
    });
  }, [live, liveState, listedAgents, applyUnread, schedule]);

  useEffect(() => (live ? onLiveActivityAction(setRequest) : undefined), [live]);

  useEffect(() => {
    if (!live || !request || !foreground || !resumed) return;
    const { action, command } = request;
    const server = servers.find((candidate) => candidate.id === action.serverId);
    if (server && (server.state !== "online" || waitingServers.get(server.id) === "runtime-snapshot")) return;
    setRequest(null);
    if (!server) return;
    const closed = () =>
      (action.type === "respond-approval" || action.type === "answer-prompt") &&
      !unconfirmed.current.has(action.serverId) &&
      live.coordinator.requestClosed(action);
    if (closed()) return;
    const perform = () => {
      if (closed()) return;
      void retryNotSent(
        () => (closed() ? Promise.resolve() : performAction(action, post)),
        NOT_SENT_RETRY_DELAYS_MS,
        () => !disposed.current && foregroundRef.current,
      ).then(
        () => {
          if (disposed.current) return;
          live.coordinator.resolveAction(action);
          schedule();
        },
        (error: unknown) => {
          if (disposed.current) return;
          const { t, errorMessage } = currentText();
          const [title, fallback] = ACTION_FAILURES[action.type];
          showFailureAlert(error, "other", t(title), errorMessage(error, t(fallback)));
        },
      );
    };
    if (action.type !== "respond-approval" || action.decision !== "accept") {
      perform();
      return;
    }
    const { t } = currentText();
    if (!command) {
      showFailureAlert(
        undefined,
        "other",
        t("mobile.liveActivity.error.decision"),
        t("mobile.liveActivity.requestChanged"),
      );
      return;
    }
    showConfirmSheet(t("mobile.liveActivity.confirm.title"), command, [
      { text: t("mobile.liveActivity.confirm.cancel"), style: "cancel" },
      { text: t("mobile.liveActivity.confirm.approve"), onPress: perform },
    ]);
  }, [live, request, servers, waitingServers, post, schedule, foreground, resumed]);

  const [enabled, setEnabled] = useState(() => {
    const preference = useLiveActivitiesPreference.getState();
    return preference.ready && preference.enabled;
  });
  useEffect(
    () =>
      useLiveActivitiesPreference.subscribe((state, previous) => {
        if (state.ready !== previous.ready || state.enabled !== previous.enabled) {
          setEnabled(state.ready && state.enabled);
          publish();
        }
      }),
    [publish],
  );

  useEffect(() => {
    if (!live) return;
    const apply = () => {
      const synced = useSyncedNotificationLevels.getState().servers;
      for (const serverId of serverIds) live.coordinator.setQuietAgentIds(serverId, mutedAgentIds(synced[serverId]));
      publish();
    };
    apply();
    return useSyncedNotificationLevels.subscribe((state, previous) => {
      if (state.servers !== previous.servers) apply();
    });
  }, [live, serverIds, publish]);

  useEffect(() => {
    let muteEnd: ReturnType<typeof setTimeout> | null = null;
    const apply = () => {
      if (muteEnd) clearTimeout(muteEnd);
      muteEnd = null;
      const preference = usePushNotificationPreference.getState();
      const synced = useSyncedNotificationLevels.getState().servers;
      let next: ReadonlySet<string> | null = null;
      if (preference.ready) {
        const now = Date.now();
        const settings = serverIds.map(
          (serverId) => [serverId, effectiveServerNotificationSetting(preference, synced[serverId], serverId)] as const,
        );
        next = new Set(
          settings.filter(([, setting]) => !showsInLiveActivity(setting, now)).map(([serverId]) => serverId),
        );
        const ends = settings.flatMap(([, setting]) => {
          const until = mutedUntil(setting, now);
          return until !== null && Number.isFinite(until) ? [until] : [];
        });
        if (ends.length > 0) muteEnd = setTimeout(apply, Math.min(Math.min(...ends) - now, MAX_TIMER_MS));
      }
      const current = hiddenRef.current;
      if (next === current || (next && current && sameServers(next, current))) return;
      hiddenRef.current = next;
      setHidden(next);
      publish();
    };
    apply();
    const unsubscribe = usePushNotificationPreference.subscribe((state, previous) => {
      if (state.ready !== previous.ready || state.servers !== previous.servers) apply();
    });
    const unsubscribeSynced = useSyncedNotificationLevels.subscribe((state, previous) => {
      if (state.servers !== previous.servers) apply();
    });
    return () => {
      unsubscribe();
      unsubscribeSynced();
      if (muteEnd) clearTimeout(muteEnd);
    };
  }, [serverIds, publish]);

  useEffect(() => {
    staleDate.current = foreground ? undefined : new Date(Date.now() + STALE_AFTER_BACKGROUND_MS);
    if (foreground) {
      for (const serverId of serverOrder.current) {
        if (!unconfirmed.current.has(serverId)) unconfirmed.current.set(serverId, "any");
      }
      showUnconfirmed();
      sync.current?.forget();
    }
    publish(!foreground);
  }, [foreground, publish, showUnconfirmed]);

  const pushServerId =
    live &&
    enabled &&
    pushToken &&
    secret &&
    activeServerId &&
    hidden &&
    !hidden.has(activeServerId) &&
    supportsPush(activeServerId)
      ? activeServerId
      : null;
  pushServerRef.current = pushServerId;
  const removals = useRef<LiveActivityRemovals | null>(null);
  useEffect(() => {
    if (!live) return;
    const created = new LiveActivityRemovals({
      storage: liveActivityRegistrationFile,
      ...(isAndroid ? { hostRegistrationLifetimeMs: Number.POSITIVE_INFINITY } : {}),
      remove: (serverId) =>
        new Promise<void>((resolve, reject) => {
          void enqueueRegistration(() => postRef.current(serverId, PUSH_ROUTES.remove, {}).then(resolve, reject));
        }),
    });
    removals.current = created;
    return () => {
      removals.current = null;
      created.dispose();
    };
  }, [live, enqueueRegistration]);
  const wasForeground = useRef(false);
  useEffect(() => {
    const current = removals.current;
    if (!current) return;
    const retryNow = foreground && !wasForeground.current;
    wasForeground.current = foreground;
    void current.observe({
      known: serversReady ? new Set(servers.map((server) => server.id)) : null,
      online: new Set(servers.filter((server) => server.state === "online").map((server) => server.id)),
      retryNow,
    });
  }, [servers, serversReady, foreground]);
  useEffect(() => {
    const removeWhenOff = (state: { ready: boolean; enabled: boolean }) => {
      if (state.ready && !state.enabled) void removals.current?.removeAll();
    };
    removeWhenOff(useLiveActivitiesPreference.getState());
    return useLiveActivitiesPreference.subscribe((state, previous) => {
      if (state.ready !== previous.ready || state.enabled !== previous.enabled) removeWhenOff(state);
    });
  }, []);
  useEffect(() => {
    if (!live || foreground || !pushServerId) return;
    mutateDismissals((saved) =>
      saved.shown && saved.shown.failure.serverId !== pushServerId ? { ...saved, shown: null } : saved,
    );
  }, [live, foreground, pushServerId, mutateDismissals]);
  useEffect(() => {
    useLiveActivityHost.setState({ serverId: pushServerId, startedAt: pushServerId ? activityStartedAt : null });
    return () => useLiveActivityHost.setState({ serverId: null, startedAt: null });
  }, [pushServerId, activityStartedAt]);
  const pushServerOnline = servers.some((server) => server.id === pushServerId && server.state === "online");
  useEffect(() => {
    if (!live) return;
    const previous = registered.current;
    if (previous && previous.serverId !== pushServerId) {
      registered.current = null;
      hostRegistered.current = null;
      void removals.current?.remove(previous.serverId);
    }
    if (!pushServerOnline && registered.current) registered.current = { ...registered.current, key: "" };
    if (!pushServerId || !pushServerOnline || !pushToken || !secret || !environment) return;
    let cancelled = false;
    const serverAgents = agentsRef.current.filter((agent) => agent.serverId === pushServerId);
    void (async () => {
      let drawn = 0;
      drawingAvatars.current += 1;
      try {
        for (const agent of serverAgents) {
          if (agent.avatarUrl) loadPhotoRef.current(pushServerId, agent.id, agent.avatarUrl);
          else drawAwayFace(agent);
          for (const mood of LIVE_ACTIVITY_MOODS) {
            if (avatars.current.has(liveActivityBloubFile(agent.avatarSeed, agent.avatarHue, mood))) continue;
            await drawBloub({ avatarSeed: agent.avatarSeed, avatarHue: agent.avatarHue }, mood);
            drawn += 1;
            if (drawn % BLOUBS_PER_PAUSE === 0) await new Promise((resolve) => setTimeout(resolve, 0));
            if (cancelled) return;
          }
        }
      } finally {
        drawingAvatars.current -= 1;
      }
      avatarsListed.current = true;
      keepAvatars();
      const common: AndroidLiveActivityPushRegistration = {
        serverId: pushServerId,
        token: pushToken,
        secret: encodeLiveActivityBytes(liveActivityHostKeys(secret, pushServerId).secret),
        locale: currentLocale(),
        away: !foreground,
        photos: serverAgents.flatMap((agent) => {
          const awayFace = awayFaceFile(agent);
          const file = agent.avatarUrl
            ? photos[photoName(pushServerId, agent.id, agent.avatarUrl)]
            : awayFace
              ? photos[awayFace]
              : undefined;
          return file ? [{ agentId: agent.id, file }] : [];
        }),
      };
      const registration: AndroidLiveActivityPushRegistration | LiveActivityPushRegistration = isAndroid
        ? common
        : { ...common, environment };
      const key = JSON.stringify(registration);
      await enqueueRegistration(async () => {
        if (cancelled || disposed.current || registered.current?.key === key) return;
        registered.current = { serverId: pushServerId, key: "" };
        removals.current?.register(pushServerId);
        try {
          await post(pushServerId, PUSH_ROUTES.register, { ...registration });
        } catch {
          return;
        }
        if (!cancelled && registered.current?.serverId === pushServerId) {
          registered.current = { serverId: pushServerId, key };
          hostRegistered.current = pushServerId;
          removals.current?.register(pushServerId);
        }
      });
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [
    live,
    pushServerId,
    pushServerOnline,
    pushToken,
    secret,
    environment,
    foreground,
    photos,
    post,
    drawBloub,
    drawAwayFace,
    keepAvatars,
    enqueueRegistration,
  ]);

  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      sync.current?.dispose();
      sync.current = null;
      resetLiveActivityActions();
      registered.current = null;
      hostRegistered.current = null;
    };
  }, []);

  return applyTeamEvent;
}

export function resetLiveActivity(): void {
  resetLiveActivityActions();
  void resetLiveActivitySecret().catch(() => undefined);
  const native = agentLiveActivity();
  if (!native) return;
  liveActivityRegistrationFile.save(emptyLiveActivityRegistrations());
  native.setSealKeys(null, unreadableProps(currentText().t));
  native.removeAvatars(new Set());
  const ignore = () => undefined;
  void new LiveActivitySync(native.starter, {
    pushToken: ignore,
    change: (action) => mobileAnalytics.track("live_activity_action", { action }),
    shown: ignore,
    dismissed: ignore,
  }).show(null);
  native.removeSavedState?.();
  resetLiveActivityDismissals();
}

function notifiesMainChat({ serverId, agentId, threadId }: OutsideTarget, agent: MobileAgent): boolean {
  if (agentId !== agent.id || (serverId !== null && serverId !== agent.serverId)) return false;
  return threadId === null || threadId === agent.threadId;
}

function unreadableProps(t: MobileTranslate): AgentLiveActivityProps {
  return {
    mode: "working",
    label: t("mobile.liveActivity.stale.label"),
    symbol: "sparkles",
    tint: "#8E8E93",
    title: t("mobile.liveActivity.appName"),
    detail: t("mobile.liveActivity.stale.detail"),
    compact: "",
    compactTint: "#8E8E93",
    footer: "",
    detailLines: 2,
    detailMarkdown: false,
    rows: [],
    avatar: "",
    tapUrl: LIVE_ACTIVITY_LIST_URL,
    buttons: [],
    agents: [],
    agentCount: 0,
    listUrl: LIVE_ACTIVITY_LIST_URL,
    moreLabel: "",
    appName: t("mobile.liveActivity.appName"),
    staleLabel: t("mobile.liveActivity.stale.label"),
    staleDetail: t("mobile.liveActivity.stale.detail"),
  };
}

const ACTION_FAILURES: Record<LiveActivityRequest["action"]["type"], readonly [MobileTextKey, MobileTextKey]> = {
  "open-failure": ["mobile.liveActivity.error.clearFailure", "mobile.liveActivity.error.clearFailureFallback"],
  "answer-prompt": ["mobile.liveActivity.error.answer", "mobile.liveActivity.error.answerFallback"],
  "respond-approval": ["mobile.liveActivity.error.decision", "mobile.liveActivity.error.decisionFallback"],
};

function performAction(
  action: LiveActivityRequest["action"],
  post: (serverId: string, path: string, body: TeamProtocolV2Json) => Promise<void>,
): Promise<void> {
  switch (action.type) {
    case "open-failure":
      return post(action.serverId, TEAM_API_ROUTES.agent.failuresAcknowledge(action.agentId), {
        turnId: action.turnId,
      });
    case "answer-prompt":
      return post(action.serverId, TEAM_API_ROUTES.respond.prompt, {
        requestId: action.requestId,
        answers: action.answers,
      });
    case "respond-approval":
      return post(action.serverId, TEAM_API_ROUTES.respond.approval, {
        requestId: action.requestId,
        decision: action.decision,
      });
  }
}

function awayFaceFile(agent: BloubAgent): string | null {
  return agent.avatarColor
    ? liveActivityBloubFile(agent.avatarSeed, agent.avatarHue, AWAY_COLOR_MOOD, agent.avatarColor)
    : null;
}

function photoName(serverId: string, agentId: string, avatarUrl: string): string {
  return liveActivityFileName([serverId, agentId, avatarVersion(avatarUrl)]);
}

function photoFiles(name: string): string[] {
  return PHOTO_EXTENSIONS.map((extension) => `avatar-${name}.${extension}`);
}

function agentAvatarFiles(agents: readonly MobileAgent[]): ReadonlySet<string> {
  const files = new Set<string>();
  for (const { id, serverId, avatarSeed, avatarHue, avatarColor, avatarUrl } of agents) {
    if (avatarUrl) for (const file of photoFiles(photoName(serverId, id, avatarUrl))) files.add(file);
    for (const mood of LIVE_ACTIVITY_MOODS) {
      files.add(liveActivityBloubFile(avatarSeed, avatarHue, mood));
      if (avatarColor) files.add(liveActivityBloubFile(avatarSeed, avatarHue, mood, avatarColor));
    }
  }
  return files;
}

function avatarVersion(avatarUrl: string): string {
  try {
    return new URL(avatarUrl).searchParams.get("v") ?? "";
  } catch {
    return "";
  }
}

function sameServers(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((serverId) => right.has(serverId));
}

function isAgentEvent(event: AgentEvent | TeamRealtimeEvent): event is AgentEvent {
  return (
    event.type !== "team-identity" &&
    event.type !== "team-presence" &&
    event.type !== "team-direct-message" &&
    event.type !== "team-direct-typing"
  );
}
