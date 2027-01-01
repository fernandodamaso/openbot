import { type CustomServerPlan, optionalCustomServerPayment } from "@openbot/contracts/custom-server-plans";
import type { ServerNotificationLevel, TeamRole } from "@openbot/contracts/ipc";
import { LOCAL_SERVER_ID, SERVER_NOTIFICATION_LEVELS } from "@openbot/contracts/ipc";
import { readOrganizationName } from "@openbot/contracts/license";
import {
  type DynamicRecord,
  isBoolean,
  isDynamicRecord,
  isNumber,
  isOneOf,
  isString,
} from "@openbot/contracts/runtime-values";
import {
  CLIENT_COMPUTER_ACCESS,
  CLIENT_COMPUTER_LIMITS,
  type ClientComputerAccess,
  type ClientComputerUnattended,
  clientComputerName,
  decodeClientComputerUnattended,
} from "@openbot/contracts/team-protocol/client-computer-v1";
import {
  optionalServerAppearanceField,
  type ServerAppearance,
} from "@openbot/contracts/team-protocol/host-appearance-v1";

export interface StoredRemoteServer {
  id: string;
  name: string;
  apiUrl: string;
  fingerprint: string;
  publicKey?: string;
  username: string;
  encryptedToken: string;
  remoteDesktopAvailable: boolean;
  logoVersion?: string | null;
  appearance?: ServerAppearance | null;
  role: TeamRole;
  memberId?: string;
  transport?: "webrtc-v2";
  memberLimit?: number;
  organization?: string;
  licenseRaisesMemberLimit?: boolean;
  planRaisesMemberLimit?: boolean;
  hosted?: boolean;
  restartAvailable?: boolean;
  storageGb?: number;
  paymentRequired?: true;
  customPlan?: CustomServerPlan;
}

interface PreservedRemoteServer {
  beforeId: string | null;
  entry: DynamicRecord;
}

export interface StoredServerNotifications {
  level?: ServerNotificationLevel;
  mutedUntil?: number;
}

export interface StoredAccountServers {
  activeServerId: string;
  servers: StoredRemoteServer[];
  computerSharing: Record<string, ClientComputerAccess>;
  computerUnattended: Record<string, ClientComputerUnattended>;
}

export interface StoredRemoteServers {
  version: 3;
  accountId: string | null;
  otherAccounts: Record<string, StoredAccountServers>;
  activeServerId: string;
  servers: StoredRemoteServer[];
  hiddenHostIds: string[];
  mutedServerIds: string[];
  serverNotifications: Record<string, StoredServerNotifications>;
  browserEgressServerIds: string[];
  computerSharing: Record<string, ClientComputerAccess>;
  computerUnattended: Record<string, ClientComputerUnattended>;
  computerId: string | null;
  computerName: string | null;
  unreadableServers: PreservedRemoteServer[];
  unreadableActiveServerId: string | null;
}

function readComputerSharing(value: unknown): Record<string, ClientComputerAccess> {
  const sharing: Record<string, ClientComputerAccess> = {};
  if (!isDynamicRecord(value)) return sharing;
  for (const [serverId, access] of Object.entries(value))
    if (isOneOf(CLIENT_COMPUTER_ACCESS, access)) sharing[serverId] = access;
  return sharing;
}

function readComputerUnattended(value: unknown): Record<string, ClientComputerUnattended> {
  const unattended: Record<string, ClientComputerUnattended> = {};
  if (!isDynamicRecord(value)) return unattended;
  for (const [serverId, agents] of Object.entries(value)) {
    try {
      unattended[serverId] = decodeClientComputerUnattended(agents);
    } catch {}
  }
  return unattended;
}

function readOtherAccounts(value: unknown): Record<string, StoredAccountServers> {
  if (!isDynamicRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([accountId, entry]): [string, StoredAccountServers][] => {
      if (!isDynamicRecord(entry) || !isString(entry.activeServerId) || !Array.isArray(entry.servers)) return [];
      return [
        [
          accountId,
          {
            activeServerId: entry.activeServerId,
            servers: entry.servers.map(readStoredRemoteServer).filter((server) => server !== null),
            computerSharing: readComputerSharing(entry.computerSharing),
            computerUnattended: readComputerUnattended(entry.computerUnattended),
          },
        ],
      ];
    }),
  );
}

function readComputerId(value: unknown): string | null {
  return isString(value) && /^[A-Za-z0-9-]+$/u.test(value) && value.length <= CLIENT_COMPUTER_LIMITS.computerId
    ? value
    : null;
}

function readComputerName(value: unknown): string | null {
  try {
    return clientComputerName(value);
  } catch {
    return null;
  }
}

export function emptyStoredRemoteServers(): StoredRemoteServers {
  return {
    version: 3,
    accountId: null,
    otherAccounts: {},
    activeServerId: LOCAL_SERVER_ID,
    servers: [],
    hiddenHostIds: [],
    mutedServerIds: [],
    serverNotifications: {},
    browserEgressServerIds: [],
    computerSharing: {},
    computerUnattended: {},
    computerId: null,
    computerName: null,
    unreadableServers: [],
    unreadableActiveServerId: null,
  };
}

export function readStoredRemoteServers(value: unknown): StoredRemoteServers | null {
  if (!isDynamicRecord(value) || !isString(value.activeServerId) || !Array.isArray(value.servers)) return null;
  if (value.version !== 1 && value.version !== 2 && value.version !== 3) return null;
  const servers: StoredRemoteServer[] = [];
  const unreadableServers: PreservedRemoteServer[] = [];
  let following: string | null = null;
  for (const serverValue of [...value.servers].reverse()) {
    const server = readStoredRemoteServer(serverValue);
    if (server) {
      servers.unshift(server);
      following = server.id;
    } else if (isDynamicRecord(serverValue)) {
      unreadableServers.unshift({ beforeId: following, entry: serverValue });
    }
  }
  const hiddenHostIds = Array.isArray(value.hiddenHostIds)
    ? value.hiddenHostIds.filter((hostId): hostId is string => isString(hostId))
    : [];
  const selectable =
    value.activeServerId === LOCAL_SERVER_ID || servers.some((server) => server.id === value.activeServerId);
  const preservedActive = unreadableServers.some((preserved) => preserved.entry.id === value.activeServerId);
  return {
    version: 3,
    accountId: isString(value.accountId) ? value.accountId : null,
    otherAccounts: readOtherAccounts(value.otherAccounts),
    activeServerId: selectable ? value.activeServerId : LOCAL_SERVER_ID,
    servers,
    hiddenHostIds,
    mutedServerIds: Array.isArray(value.mutedServerIds) ? value.mutedServerIds.filter(isString) : [],
    serverNotifications: readServerNotifications(value.serverNotifications),
    browserEgressServerIds: Array.isArray(value.browserEgressServerIds)
      ? value.browserEgressServerIds.filter(isString)
      : [],
    computerSharing: readComputerSharing(value.computerSharing),
    computerUnattended: readComputerUnattended(value.computerUnattended),
    computerId: readComputerId(value.computerId),
    computerName: readComputerName(value.computerName),
    unreadableServers,
    unreadableActiveServerId: !selectable && preservedActive ? value.activeServerId : null,
  };
}

export function serializeStoredRemoteServers(state: StoredRemoteServers): {
  version: 3;
  activeServerId: string;
  servers: (StoredRemoteServer | DynamicRecord)[];
  hiddenHostIds: string[];
  mutedServerIds: string[];
  serverNotifications: Record<string, StoredServerNotifications>;
  browserEgressServerIds: string[];
  computerSharing: Record<string, ClientComputerAccess>;
  computerUnattended: Record<string, ClientComputerUnattended>;
  computerId?: string;
  computerName?: string;
  accountId?: string;
  otherAccounts?: Record<string, StoredAccountServers>;
} {
  const readableIds = new Set(state.servers.map((server) => server.id));
  const claims = new Map<string, PreservedRemoteServer>();
  for (const preserved of state.unreadableServers) {
    const id = idOf(preserved.entry);
    if (id !== null && readableIds.has(id) && !claims.has(id)) claims.set(id, preserved);
  }
  const written = new Set<PreservedRemoteServer>(claims.values());
  const servers: (StoredRemoteServer | DynamicRecord)[] = [];
  for (const server of state.servers) {
    for (const preserved of state.unreadableServers) {
      if (preserved.beforeId !== server.id || written.has(preserved)) continue;
      written.add(preserved);
      servers.push(preserved.entry);
    }
    const claim = claims.get(server.id);
    servers.push(claim ? claim.entry : server);
  }
  for (const preserved of state.unreadableServers) {
    if (!written.has(preserved)) servers.push(preserved.entry);
  }
  return {
    version: state.version,
    activeServerId: state.unreadableActiveServerId ?? state.activeServerId,
    servers,
    hiddenHostIds: state.hiddenHostIds,
    mutedServerIds: state.mutedServerIds,
    serverNotifications: state.serverNotifications,
    browserEgressServerIds: state.browserEgressServerIds,
    computerSharing: state.computerSharing,
    computerUnattended: state.computerUnattended,
    ...(state.computerId === null ? {} : { computerId: state.computerId }),
    ...(state.computerName === null ? {} : { computerName: state.computerName }),
    ...(state.accountId === null ? {} : { accountId: state.accountId }),
    ...(Object.keys(state.otherAccounts).length === 0 ? {} : { otherAccounts: state.otherAccounts }),
  };
}

function readServerNotifications(value: unknown): Record<string, StoredServerNotifications> {
  if (!isDynamicRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([serverId, entry]): [string, StoredServerNotifications][] => {
      if (!isDynamicRecord(entry)) return [];
      const notifications: StoredServerNotifications = {};
      if (isOneOf(SERVER_NOTIFICATION_LEVELS, entry.level)) notifications.level = entry.level;
      if (typeof entry.mutedUntil === "number" && Number.isFinite(entry.mutedUntil)) {
        notifications.mutedUntil = entry.mutedUntil;
      }
      return notifications.level === undefined && notifications.mutedUntil === undefined
        ? []
        : [[serverId, notifications]];
    }),
  );
}

function idOf(entry: DynamicRecord): string | null {
  return isString(entry.id) ? entry.id : null;
}

function readStoredRemoteServer(value: unknown): StoredRemoteServer | null {
  if (
    !isDynamicRecord(value) ||
    !isString(value.id) ||
    !isString(value.name) ||
    !isString(value.apiUrl) ||
    !isString(value.fingerprint) ||
    !(value.publicKey === undefined || isString(value.publicKey)) ||
    !isString(value.username) ||
    !isString(value.encryptedToken) ||
    !(value.remoteDesktopAvailable === undefined || isBoolean(value.remoteDesktopAvailable)) ||
    !(value.logoVersion === undefined || value.logoVersion === null || isString(value.logoVersion)) ||
    !(value.transport === undefined || value.transport === "webrtc-v2") ||
    !(value.memberId === undefined || isString(value.memberId)) ||
    !isOneOf(["owner", "admin", "member"] as const, value.role)
  ) {
    return null;
  }
  const organization = readOrganizationName(value.organization);
  return {
    id: value.id,
    name: value.name,
    apiUrl: value.apiUrl,
    fingerprint: value.fingerprint,
    ...(value.publicKey === undefined ? {} : { publicKey: value.publicKey }),
    username: value.username,
    encryptedToken: value.encryptedToken,
    remoteDesktopAvailable: value.remoteDesktopAvailable ?? false,
    ...(value.logoVersion === undefined ? {} : { logoVersion: value.logoVersion }),
    role: value.role,
    ...(value.memberId === undefined ? {} : { memberId: value.memberId }),
    ...(value.transport === undefined ? {} : { transport: value.transport }),
    ...(isPositiveInteger(value.memberLimit) ? { memberLimit: value.memberLimit } : {}),
    ...(organization === null ? {} : { organization }),
    ...(isBoolean(value.licenseRaisesMemberLimit) ? { licenseRaisesMemberLimit: value.licenseRaisesMemberLimit } : {}),
    ...(isBoolean(value.planRaisesMemberLimit) ? { planRaisesMemberLimit: value.planRaisesMemberLimit } : {}),
    ...(isBoolean(value.hosted) ? { hosted: value.hosted } : {}),
    ...(isBoolean(value.restartAvailable) ? { restartAvailable: value.restartAvailable } : {}),
    ...(isPositiveInteger(value.storageGb) ? { storageGb: value.storageGb } : {}),
    ...optionalCustomServerPayment(value),
    ...optionalServerAppearanceField(value.appearance),
  };
}

function isPositiveInteger(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value) && value >= 1;
}
