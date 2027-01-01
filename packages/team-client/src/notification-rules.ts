import type {
  AgentEvent,
  AgentNotificationLevelsSnapshot,
  NotificationDefaults,
  NotificationDevice,
  NotificationException,
  NotificationKind,
  NotificationMute,
  NotificationRuleLevel,
  NotificationRules,
  NotificationScope,
  ServerNotificationChoice,
  ServerNotificationLevel,
  ServerSummary,
} from "@openbot/contracts/ipc";
import {
  ALL_NOTIFICATION_DEVICES,
  DEFAULT_NOTIFICATION_AWAY_SECONDS,
  MUTE_EXEMPT_NOTIFICATION_KINDS,
  NEEDS_ME_NOTIFICATION_KINDS,
  NOTIFICATION_KINDS,
  NOTIFICATION_SERVER_SCOPE_ID,
  notificationScopeKey,
} from "@openbot/contracts/ipc";

export interface NotificationTarget {
  kind: NotificationKind;
  agentId: string | null;
  channelId: string | null;
}

const UPDATE_KINDS: readonly NotificationKind[] = ["reply", "failed", "workflow", "channel", "thread"];

export function kindsForLevel(level: ServerNotificationLevel): NotificationKind[] {
  if (level === "all") return [...NOTIFICATION_KINDS];
  if (level === "needs-me") return [...NEEDS_ME_NOTIFICATION_KINDS];
  return [];
}

export function levelForKinds(kinds: readonly NotificationKind[]): ServerNotificationLevel {
  if (kinds.some((kind) => UPDATE_KINDS.includes(kind))) return "all";
  if (kinds.some((kind) => NEEDS_ME_NOTIFICATION_KINDS.includes(kind))) return "needs-me";
  return "nothing";
}

export type NotificationChoice = Exclude<NotificationRuleLevel, "default">;

export function choiceForKinds(kinds: readonly NotificationKind[]): NotificationChoice {
  const same = (level: ServerNotificationLevel) => {
    const wanted = kindsForLevel(level);
    return wanted.length === kinds.length && wanted.every((kind) => kinds.includes(kind));
  };
  return (["all", "needs-me", "nothing"] as const).find(same) ?? "custom";
}

export function defaultNotificationDefaults(): NotificationDefaults {
  return {
    kinds: [...NOTIFICATION_KINDS],
    phoneOnlyWhenAway: true,
    awayAfterSeconds: DEFAULT_NOTIFICATION_AWAY_SECONDS,
    updatedAt: 0,
  };
}

export function notificationException(
  scope: NotificationScope,
  id: string,
  level: NotificationRuleLevel,
  kinds: readonly NotificationKind[] = [],
): NotificationException {
  return { scope, id, level, kinds: [...kinds], devices: { ...ALL_NOTIFICATION_DEVICES }, mute: null };
}

export function notificationRulesFromLegacy(levels: AgentNotificationLevelsSnapshot | null): NotificationRules {
  const exceptions: NotificationException[] = [];
  if (levels?.server && levels.server !== "all")
    exceptions.push(notificationException("server", NOTIFICATION_SERVER_SCOPE_ID, levels.server));
  for (const entry of levels?.agents ?? []) exceptions.push(notificationException("agent", entry.agentId, entry.level));
  return { saved: false, defaults: defaultNotificationDefaults(), exceptions };
}

export function findNotificationException(
  rules: Pick<NotificationRules, "exceptions">,
  scope: NotificationScope,
  id: string,
): NotificationException | undefined {
  return rules.exceptions.find((exception) => exception.scope === scope && exception.id === id);
}

function exceptionChain(rules: NotificationRules, target: Omit<NotificationTarget, "kind">): NotificationException[] {
  const chain: NotificationException[] = [];
  const channel = target.channelId ? findNotificationException(rules, "channel", target.channelId) : undefined;
  const agent = target.agentId ? findNotificationException(rules, "agent", target.agentId) : undefined;
  const server = findNotificationException(rules, "server", NOTIFICATION_SERVER_SCOPE_ID);
  if (channel) chain.push(channel);
  if (agent) chain.push(agent);
  if (server) chain.push(server);
  return chain;
}

function exceptionKinds(exception: NotificationException): NotificationKind[] | null {
  switch (exception.level) {
    case "default":
      return null;
    case "custom":
      return exception.kinds;
    default:
      return kindsForLevel(exception.level);
  }
}

export function notificationMuteActive(exception: Pick<NotificationException, "mute">, now: number): boolean {
  return exception.mute !== null && (exception.mute.until === null || exception.mute.until > now);
}

export function notificationsPausedUntil(rules: Pick<NotificationRules, "defaults">, now: number): number | null {
  const until = rules.defaults.pausedUntil;
  return until !== undefined && until > now ? until : null;
}

export function notificationTargetMuted(
  rules: NotificationRules,
  target: Omit<NotificationTarget, "kind">,
  now: number,
): boolean {
  if (notificationsPausedUntil(rules, now) !== null) return true;
  return exceptionChain(rules, target).some((exception) => notificationMuteActive(exception, now));
}

export function effectiveNotificationKinds(
  rules: NotificationRules,
  target: Omit<NotificationTarget, "kind">,
): NotificationKind[] {
  for (const exception of exceptionChain(rules, target)) {
    const kinds = exceptionKinds(exception);
    if (kinds) return kinds;
  }
  return rules.defaults.kinds;
}

export function otherMembersAgentMuted(rules: NotificationRules, agentId: string | null): boolean {
  return (
    rules.defaults.onlyMyAgents === true && agentId !== null && (rules.otherMembersAgentIds?.includes(agentId) ?? false)
  );
}

export function notificationAllowed(
  rules: NotificationRules,
  target: NotificationTarget,
  device: NotificationDevice,
  now: number,
): boolean {
  if (target.kind !== "channel" && otherMembersAgentMuted(rules, target.agentId)) return false;
  if (notificationsPausedUntil(rules, now) !== null) return false;
  if (device === "phone" && rules.defaults.phoneOff) return false;
  const chain = exceptionChain(rules, target);
  if (chain.some((exception) => !exception.devices[device])) return false;
  const exempt = MUTE_EXEMPT_NOTIFICATION_KINDS.includes(target.kind);
  if (chain.some((exception) => notificationMuteActive(exception, now) && (!exempt || exception.mute?.silent)))
    return false;
  return effectiveNotificationKinds(rules, target).includes(target.kind);
}

export function notificationRulesAllowMutableKind(
  rules: NotificationRules,
  agentId: string | null,
  device: NotificationDevice,
  now: number,
): boolean {
  return NOTIFICATION_KINDS.some(
    (kind) =>
      !MUTE_EXEMPT_NOTIFICATION_KINDS.includes(kind) &&
      notificationAllowed(rules, { kind, agentId, channelId: null }, device, now),
  );
}

export function notificationRulesAllow(
  rules: NotificationRules,
  target: NotificationTarget,
  device: NotificationDevice,
  now: number,
  hiddenAgent = false,
): boolean {
  if (!notificationAllowed(rules, target, device, now)) return false;
  if (!hiddenAgent || target.agentId === null) return true;
  const own = findNotificationException(rules, "agent", target.agentId);
  return (own !== undefined && own.level !== "default") || NEEDS_ME_NOTIFICATION_KINDS.includes(target.kind);
}

function legacyLevelOf(exception: NotificationException): ServerNotificationLevel | null {
  const kinds = exceptionKinds(exception);
  return kinds ? levelForKinds(kinds) : null;
}

export function legacyLevelsFromNotificationRules(rules: NotificationRules): AgentNotificationLevelsSnapshot {
  const server = findNotificationException(rules, "server", NOTIFICATION_SERVER_SCOPE_ID);
  return {
    server: (server && legacyLevelOf(server)) ?? levelForKinds(rules.defaults.kinds),
    agents: rules.exceptions.flatMap((exception) => {
      if (exception.scope !== "agent") return [];
      const level = legacyLevelOf(exception);
      return level ? [{ agentId: exception.id, level }] : [];
    }),
  };
}

function withoutDefaultException(exceptions: NotificationException[], updated: NotificationException) {
  const others = exceptions.filter((exception) => notificationScopeKey(exception) !== notificationScopeKey(updated));
  const plain =
    updated.level === "default" && updated.mute === null && updated.devices.computer && updated.devices.phone;
  return plain ? others : [...others, updated];
}

export function applyLegacyNotificationLevel(
  rules: NotificationRules,
  scope: Extract<NotificationScope, "server" | "agent">,
  id: string,
  level: ServerNotificationLevel | null,
): NotificationRules {
  const current = findNotificationException(rules, scope, id) ?? notificationException(scope, id, "default");
  const updated: NotificationException = { ...current, level: level ?? "default", kinds: [] };
  return { ...rules, saved: true, exceptions: withoutDefaultException(rules.exceptions, updated) };
}

export function putNotificationException(
  rules: NotificationRules,
  exception: NotificationException,
): NotificationRules {
  const others = rules.exceptions.filter((entry) => notificationScopeKey(entry) !== notificationScopeKey(exception));
  return { ...rules, saved: true, exceptions: [...others, exception] };
}

export function removeNotificationException(
  rules: NotificationRules,
  scope: NotificationScope,
  id: string,
): NotificationRules {
  return {
    ...rules,
    saved: true,
    exceptions: rules.exceptions.filter((entry) => entry.scope !== scope || entry.id !== id),
  };
}

export function notificationTargetOf(scope: NotificationScope, id: string): Omit<NotificationTarget, "kind"> {
  return { agentId: scope === "agent" ? id : null, channelId: scope === "channel" ? id : null };
}

export function changeNotificationException(
  rules: Pick<NotificationRules, "exceptions">,
  scope: NotificationScope,
  id: string,
  change: Partial<Pick<NotificationException, "level" | "kinds" | "mute">>,
): NotificationException {
  const current = findNotificationException(rules, scope, id) ?? notificationException(scope, id, "default");
  return { ...current, kinds: [...current.kinds], devices: { ...current.devices }, ...change };
}

export function notificationExceptionShows(exception: NotificationException, now: number): boolean {
  return (
    exception.level !== "default" ||
    !exception.devices.computer ||
    !exception.devices.phone ||
    notificationMuteActive(exception, now)
  );
}

const HOUR_MS = 60 * 60_000;
const MORNING_HOUR = 8;

export const NOTIFICATION_PAUSES = ["hour", "tomorrow"] as const;
export type NotificationPause = (typeof NOTIFICATION_PAUSES)[number];

export function notificationPauseEnd(pause: NotificationPause, now: number): number {
  if (pause === "hour") return now + HOUR_MS;
  const morning = new Date(now);
  morning.setDate(morning.getDate() + 1);
  morning.setHours(MORNING_HOUR, 0, 0, 0);
  return morning.getTime();
}

export type ServerNotificationChange =
  | { type: "level"; level: ServerNotificationLevel | "default" }
  | { type: "pause"; until: number }
  | { type: "resume" };

export function changedServerNotificationException(
  rules: Pick<NotificationRules, "exceptions">,
  change: ServerNotificationChange,
  now: number,
): NotificationException | null {
  if (change.type === "level" && change.level === "default") return null;
  const next = changeNotificationException(
    rules,
    "server",
    NOTIFICATION_SERVER_SCOPE_ID,
    change.type === "level"
      ? { level: change.level, kinds: [], mute: null }
      : { mute: change.type === "pause" ? { until: change.until, silent: true } : null },
  );
  return notificationExceptionShows(next, now) ? next : null;
}

export function serverNotificationChoice(rules: NotificationRules, now: number): ServerNotificationChoice {
  const server = findNotificationException(rules, "server", NOTIFICATION_SERVER_SCOPE_ID);
  const mute = server && notificationMuteActive(server, now) ? server.mute : null;
  return {
    own: server && server.level !== "default" ? server.level : null,
    fallback: choiceForKinds(rules.defaults.kinds),
    pause: mute ? { until: mute.until } : null,
  };
}

export function ownServerPause(
  server: Pick<
    ServerSummary,
    "everythingPausedUntil" | "notificationChoice" | "notificationsMuted" | "notificationsMutedUntil"
  >,
): { until: number | null } | null {
  if (server.notificationChoice?.pause) return server.notificationChoice.pause;
  const until = server.notificationsMutedUntil;
  if (!server.notificationsMuted || (until !== null && until === server.everythingPausedUntil)) return null;
  return { until };
}

export function silentServerMute(rules: NotificationRules, now: number): NotificationMute | null {
  const paused = notificationsPausedUntil(rules, now);
  const server = findNotificationException(rules, "server", NOTIFICATION_SERVER_SCOPE_ID);
  const mute = server?.mute?.silent && notificationMuteActive(server, now) ? server.mute : null;
  if (mute?.until === null) return { until: null };
  const until = Math.max(paused ?? 0, mute?.until ?? 0);
  return until > 0 ? { until } : null;
}

export function nextNotificationMuteEnd(rules: NotificationRules, now: number): number | null {
  const server = findNotificationException(rules, "server", NOTIFICATION_SERVER_SCOPE_ID);
  const ends = [notificationsPausedUntil(rules, now), server?.mute?.until ?? null].filter(
    (end): end is number => end !== null && end > now,
  );
  return ends.length > 0 ? Math.min(...ends) : null;
}

export function withoutTimedNotificationPauses(rules: NotificationRules): NotificationRules {
  const { pausedUntil: _paused, phoneOff: _phoneOff, ...defaults } = rules.defaults;
  return {
    ...rules,
    defaults,
    exceptions: rules.exceptions.map((exception) =>
      exception.mute?.silent && exception.mute.until !== null ? { ...exception, mute: null } : exception,
    ),
  };
}

export function notificationDefaultsForHost(defaults: NotificationDefaults): NotificationDefaults {
  return { ...defaults, kinds: [...defaults.kinds], phoneOff: defaults.phoneOff === true };
}

export function notificationExceptionForHost(exception: NotificationException): NotificationException {
  return {
    ...exception,
    kinds: [...exception.kinds],
    devices: { ...exception.devices },
    mute: exception.mute && { until: exception.mute.until, silent: exception.mute.silent === true },
  };
}

export function newestNotificationDefaults(
  candidates: readonly (NotificationDefaults | null | undefined)[],
): NotificationDefaults | null {
  let newest: NotificationDefaults | null = null;
  for (const candidate of candidates) {
    if (candidate && (newest === null || candidate.updatedAt > newest.updatedAt)) newest = candidate;
  }
  return newest;
}

export interface NotificationDefaultsSource {
  defaults: NotificationDefaults | null | undefined;
  keepsOnlyMyAgents: boolean;
  keepsPause: boolean;
}

export function newestNotificationDefaultsOf(
  sources: readonly NotificationDefaultsSource[],
): NotificationDefaults | null {
  const newest = newestNotificationDefaults(sources.map((source) => source.defaults));
  if (!newest) return null;
  const {
    onlyMyAgents: _newestOnlyMyAgents,
    pausedUntil: _newestPausedUntil,
    phoneOff: _newestPhoneOff,
    ...shared
  } = newest;
  const keeping = newestNotificationDefaults(
    sources.filter((source) => source.keepsOnlyMyAgents).map((source) => source.defaults),
  );
  const pauses = sources.filter((source) => source.keepsPause).map((source) => source.defaults);
  const pausing = newestNotificationDefaults([
    ...pauses.filter((defaults) => defaults?.pausedUntil !== undefined || defaults?.phoneOff),
    ...pauses,
  ]);
  return {
    ...shared,
    ...(keeping?.onlyMyAgents ? { onlyMyAgents: true } : {}),
    ...(pausing?.pausedUntil === undefined ? {} : { pausedUntil: pausing.pausedUntil }),
    ...(pausing?.phoneOff ? { phoneOff: true } : {}),
  };
}

export function showsOnlyMyAgents(rules: NotificationRules | null | undefined): boolean {
  return (rules?.otherMembersAgentIds?.length ?? 0) > 0 || rules?.defaults.onlyMyAgents === true;
}

export function sameNotificationDefaults(left: NotificationDefaults, right: NotificationDefaults): boolean {
  return (
    left.phoneOnlyWhenAway === right.phoneOnlyWhenAway &&
    left.awayAfterSeconds === right.awayAfterSeconds &&
    left.kinds.length === right.kinds.length &&
    left.kinds.every((kind) => right.kinds.includes(kind))
  );
}

export function serverHasNotificationDefaults(
  own: NotificationDefaults,
  wanted: NotificationDefaults,
  keeps: { onlyMyAgents: boolean; pause: boolean },
): boolean {
  if (!sameNotificationDefaults(own, wanted)) return false;
  if (own.updatedAt > wanted.updatedAt) return true;
  if (keeps.onlyMyAgents && Boolean(own.onlyMyAgents) !== Boolean(wanted.onlyMyAgents)) return false;
  return !keeps.pause || (own.pausedUntil === wanted.pausedUntil && Boolean(own.phoneOff) === Boolean(wanted.phoneOff));
}

export function notificationKindForAgentEvent(
  event: AgentEvent,
  options: { sideThread?: boolean } = {},
): NotificationKind | null {
  switch (event.type) {
    case "prompt":
      return "input";
    case "approval":
      return "approval";
    case "browser-takeover-requested":
      return "browser";
    case "turn-completed":
      if (event.status === "failed") return "failed";
      if (event.status !== "completed") return null;
      return options.sideThread ? "thread" : "reply";
    case "subagent-failed":
      return "failed";
    case "routine-paused":
      return event.reason === "sign-in" ? "sign-in" : "failed";
    case "error":
      return event.agentId === undefined ? null : "failed";
    default:
      return null;
  }
}

export function notificationTargetForAgentEvent(event: AgentEvent, agentId: string | null): NotificationTarget | null {
  const kind = notificationKindForAgentEvent(event);
  return kind ? { kind, agentId, channelId: null } : null;
}
