import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withCurrentAgentNames } from "@openbot/contracts/chat-tag-references";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  CHANNEL_PREVIEW_LIMIT,
  CHANNEL_ROUTING_EVENT_ITEM_TYPE_PREFIX,
  type Channel,
  type ChannelDraft,
  type ChannelMessage,
  type ChannelPage,
  type ChannelPreview,
  type ChannelRoutingConversationEventAction,
  type ChannelSideThread,
  type ChannelStoppedWork,
  type ChannelSummary,
  type ChannelTask,
  type ChannelThread,
  CONTEXT_RESET_ITEM_TYPE,
  decodeChannel,
  isChannelFolderPaths,
  isChannelMessage,
  isChannelTask,
  MARKETPLACE_SUGGESTION_ITEM_TYPE_PREFIX,
  MCP_SIGN_IN_ITEM_TYPE_PREFIX,
  parseChannelRoutingConversationEventItemType,
  SETTING_LINK_ITEM_TYPE_PREFIX,
  SIGNED_OUT_CHANNEL_MEMBER_ID,
  withBrowserMember,
} from "@openbot/contracts/ipc";
import { markdownPreviewText } from "@openbot/contracts/markdown-preview-text";
import { type DynamicRecord, isDynamicRecord, isString, isValueArray } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { changesModelContent } from "./channel-history";
import { deleteAggregateHistory, deleteReceiptsOf, deleteThreadAttachments } from "./database/database-core";
import {
  databaseRow,
  databaseRows,
  optionalNumberColumn,
  optionalStringColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "./database/database-rows";
import { currentConversationMessage } from "./database/legacy-conversation-message";
import { withTransaction } from "./database/sqlite-transaction";
import { cachedStatement } from "./database/statement-cache";
import type { OpenBotDatabase } from "./openbot-database";
import { revokeRoutineWebhooks } from "./webhook-route-store";

const SHOWN_MESSAGE_SQL =
  "(instr(message_json, '\"deleted\"') = 0 OR json_extract(message_json, '$.deleted') IS NOT 1)";
const EXPIRY_PAGE = 200;
const EXPIRY_PAGE_MILLISECONDS = 25;
const JSON_ESCAPED_CHARACTERS = /[^ !#-[\]-퟿-￿]/;

function verbatimJsonPart(value: string): string {
  return value
    .split(JSON_ESCAPED_CHARACTERS)
    .reduce((longest, part) => (part.length > longest.length ? part : longest), "");
}

const PREVIEW_MESSAGE_SQL = `${SHOWN_MESSAGE_SQL.replaceAll("message_json", "m.message_json")}
      AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') != 'plan'
      AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') != 'subagents'
      AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') != 'commentary'
      AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') NOT LIKE '${MARKETPLACE_SUGGESTION_ITEM_TYPE_PREFIX}%'`;

const CHANNEL_SUMMARY_SELECT = `SELECT c.channel_json AS channel_json,
  (SELECT m.message_json FROM projection_channel_messages AS m
    WHERE m.channel_id = c.channel_id
      AND ${PREVIEW_MESSAGE_SQL}
    ORDER BY m.sequence DESC, m.message_id DESC LIMIT 1) AS latest_json
  FROM projection_channels AS c`;

const LATEST_PREVIEW_WITHOUT_AGENTS_SQL = `SELECT m.message_json AS latest_json FROM projection_channel_messages AS m
  WHERE m.channel_id = ?
    AND ${PREVIEW_MESSAGE_SQL}
    AND NOT (json_extract(m.message_json, '$.author.kind') = 'agent'
      AND json_extract(m.message_json, '$.author.id') IN (SELECT value FROM json_each(?)))
  ORDER BY m.sequence DESC, m.message_id DESC LIMIT 1`;

const NO_HIDDEN_AGENTS: ReadonlySet<string> = new Set();

const PARENT_CHANNEL_SQL = "json_extract(channel_json, '$.parentChannelId')";
const LISTED_CHANNEL_SQL = "json_extract(c.channel_json, '$.parentChannelId') IS NULL";

const CHANNEL_SUMMARY_ROWS_SQL = `${CHANNEL_SUMMARY_SELECT} WHERE ${LISTED_CHANNEL_SQL} ORDER BY c.rowid`;

const SIDE_THREAD_ROWS_SQL = `${CHANNEL_SUMMARY_SELECT} WHERE NOT ${LISTED_CHANNEL_SQL} ORDER BY c.rowid`;

const SIDE_THREAD_ROWS_BY_ID_SQL = `${CHANNEL_SUMMARY_SELECT}
  WHERE c.channel_id IN (SELECT value FROM json_each(?)) AND NOT ${LISTED_CHANNEL_SQL} ORDER BY c.rowid`;

const CHANNEL_SUMMARY_ROWS_BY_ID_SQL = `${CHANNEL_SUMMARY_SELECT}
  WHERE c.channel_id IN (SELECT value FROM json_each(?)) AND ${LISTED_CHANNEL_SQL} ORDER BY c.rowid`;

const ACTIVE_TASK_STATES_SQL =
  "json_extract(task_json, '$.state') IN ('queued', 'waiting', 'running', 'paused', 'failed')";

const ACTIVE_TASKS_SQL = `SELECT rowid, task_json FROM projection_channel_tasks INDEXED BY channel_tasks_state
  WHERE ${ACTIVE_TASK_STATES_SQL} AND channel_id = ?
  ORDER BY rowid`;

const TASKS_BY_ID_SQL = `SELECT rowid, task_json FROM projection_channel_tasks
  WHERE task_id IN (SELECT value FROM json_each(?)) AND channel_id = ?
  ORDER BY rowid`;

const SEEN_DEPENDENCY_ASSIGNMENTS_SQL = `SELECT task_id, json_extract(assignment_json, '$.awaitedTaskIds') AS awaited_task_ids
  FROM projection_channel_assignments
  WHERE channel_id = ? AND task_id IN (SELECT value FROM json_each(?))
  ORDER BY rowid`;

const OLDER_EXTENT_FROM_START_SQL = `SELECT COUNT(*) AS older_count,
    (SELECT json_extract(message_json, '$.message.createdAt') FROM projection_channel_messages
     WHERE channel_id = ? AND ${SHOWN_MESSAGE_SQL} ORDER BY sequence LIMIT 1) AS oldest_at
  FROM projection_channel_messages WHERE channel_id = ? AND sequence < ? AND ${SHOWN_MESSAGE_SQL}`;

const TASK_COUNTS_COLUMNS_SQL = `COALESCE(SUM(json_extract(task_json, '$.state') = 'running'), 0) AS running,
    COALESCE(SUM(json_extract(task_json, '$.state') IN ('queued', 'waiting', 'running')), 0) AS open,
    json_group_array(json_object(
      'agentId', json_extract(task_json, '$.ownerAgentId'), 'at', json_extract(task_json, '$.unexpectedStop.at')
    )) FILTER (WHERE json_extract(task_json, '$.state') = 'paused'
      AND json_extract(task_json, '$.unexpectedStop.revision') = json_extract(task_json, '$.revision')) AS stopped,
    json_group_array(json_object(
      'agentId', json_extract(task_json, '$.ownerAgentId'), 'at', json_extract(task_json, '$.failure.at')
    )) FILTER (WHERE json_extract(task_json, '$.state') = 'failed'
      AND json_extract(task_json, '$.failure.revision') = json_extract(task_json, '$.revision')) AS failed`;

const TASK_COUNTS_SQL = `SELECT ${TASK_COUNTS_COLUMNS_SQL}
  FROM projection_channel_tasks INDEXED BY channel_tasks_state
  WHERE ${ACTIVE_TASK_STATES_SQL} AND channel_id = ?`;

const TASK_COUNTS_WITHOUT_AGENTS_SQL = `${TASK_COUNTS_SQL}
    AND COALESCE(json_extract(task_json, '$.ownerAgentId'), '') NOT IN (SELECT value FROM json_each(?))`;

const TASK_COUNTS_ALL_SQL = `SELECT channel_id, ${TASK_COUNTS_COLUMNS_SQL}
  FROM projection_channel_tasks INDEXED BY channel_tasks_state
  WHERE ${ACTIVE_TASK_STATES_SQL}
  GROUP BY channel_id`;

const CHANNEL_VERSIONS_SQL = `SELECT c.channel_id,
    COALESCE((SELECT MAX(s.sequence) FROM sync_message_changes AS s
      WHERE s.scope = 'channel' AND s.owner_id = c.channel_id), 0) AS msg_seq,
    COALESCE((SELECT MAX(e.sequence) FROM orchestration_events AS e
      WHERE e.aggregate_type = 'channel' AND e.aggregate_id = c.channel_id), 0) AS evt_seq,
    COALESCE((SELECT json_group_array(json_array(r.member_id, r.through_sequence) ORDER BY r.member_id)
      FROM projection_channel_reads AS r
      WHERE r.channel_id = c.channel_id), '[]') AS read_sig
  FROM projection_channels AS c`;

const ACTIVE_TASK_SIGNATURES_SQL = `SELECT channel_id,
    json_group_array(
      json_array(
        task_id,
        json_extract(task_json, '$.state'),
        json_extract(task_json, '$.revision'),
        json_extract(task_json, '$.ownerAgentId'),
        json_extract(task_json, '$.unexpectedStop.at'),
        json_extract(task_json, '$.unexpectedStop.revision'),
        json_extract(task_json, '$.failure.at'),
        json_extract(task_json, '$.failure.revision')
      )
      ORDER BY task_id
    ) AS task_sig
  FROM projection_channel_tasks INDEXED BY channel_tasks_state
  WHERE ${ACTIVE_TASK_STATES_SQL}
  GROUP BY channel_id`;

const TASK_COUNTS_ALL_WITHOUT_AGENTS_SQL = `SELECT channel_id, ${TASK_COUNTS_COLUMNS_SQL}
  FROM projection_channel_tasks INDEXED BY channel_tasks_state
  WHERE ${ACTIVE_TASK_STATES_SQL}
    AND COALESCE(json_extract(task_json, '$.ownerAgentId'), '') NOT IN (SELECT value FROM json_each(?))
  GROUP BY channel_id`;

interface TaskCounts {
  running: number;
  open: number;
  stoppedWork: ChannelStoppedWork[];
  failedWork: ChannelStoppedWork[];
}

const EMPTY_TASK_COUNTS: TaskCounts = {
  running: 0,
  open: 0,
  stoppedWork: [],
  failedWork: [],
};

function taskCountsFromRow(row: DynamicRecord | null | undefined): TaskCounts {
  if (!row) return EMPTY_TASK_COUNTS;
  const running = Number(row.running ?? 0);
  const open = Number(row.open ?? 0);
  const stoppedWork = stoppedWorkOf(row.stopped);
  const failedWork = stoppedWorkOf(row.failed);
  if (running === 0 && open === 0 && stoppedWork.length === 0 && failedWork.length === 0) return EMPTY_TASK_COUNTS;
  return { running, open, stoppedWork, failedWork };
}

function stoppedWorkOf(stopped: unknown): ChannelStoppedWork[] {
  if (!isString(stopped)) return [];
  const stops = JSON.parse(stopped);
  if (!isValueArray(stops)) return [];
  const newest = new Map<string, string>();
  for (const stop of stops) {
    if (!isDynamicRecord(stop) || !isString(stop.agentId) || !isString(stop.at)) continue;
    if (stop.at > (newest.get(stop.agentId) ?? "")) newest.set(stop.agentId, stop.at);
  }
  return Array.from(newest, ([agentId, at]) => ({ agentId, at }))
    .sort((left, right) => right.at.localeCompare(left.at))
    .slice(0, INPUT_LIMITS.hostAgents);
}

const CHANNEL_THREADS_SQL =
  "SELECT channel_id, agent_id, thread_id FROM projection_channel_contexts ORDER BY channel_id, agent_id";

const CHANNEL_THREADS_BY_ID_SQL = `SELECT channel_id, agent_id, thread_id FROM projection_channel_contexts
  WHERE channel_id IN (SELECT value FROM json_each(?)) ORDER BY channel_id, agent_id`;

const UNREAD_MESSAGE_FILTERS_SQL = `${SHOWN_MESSAGE_SQL.replaceAll("message_json", "m.message_json")}
    AND json_extract(m.message_json, '$.author.id') IS NOT ?
    AND json_extract(m.message_json, '$.author.id') IS NOT ?
    AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') != 'plan'
    AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') != 'subagents'
    AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') != 'channel-change'
    AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') != 'context-reset'
    AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') != 'commentary'
    AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') NOT LIKE ?
    AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') NOT LIKE ?
    AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') NOT LIKE ?
    AND COALESCE(json_extract(m.message_json, '$.message.itemType'), '') NOT LIKE ?`;

const UNREAD_HIDDEN_AGENTS_SQL = `AND NOT (json_extract(m.message_json, '$.author.kind') = 'agent'
      AND json_extract(m.message_json, '$.author.id') IN (SELECT value FROM json_each(?)))`;

const UNREAD_COUNT_SQL = `SELECT COUNT(*) AS unread FROM projection_channel_messages AS m
  WHERE m.channel_id = ?
    AND m.sequence > COALESCE(
      (SELECT r.through_sequence FROM projection_channel_reads AS r
        WHERE r.channel_id = ? AND r.member_id = ?), 0)
    AND ${UNREAD_MESSAGE_FILTERS_SQL}`;

const UNREAD_COUNT_WITHOUT_AGENTS_SQL = `${UNREAD_COUNT_SQL}
    ${UNREAD_HIDDEN_AGENTS_SQL}`;

const UNREAD_COUNTS_BATCH_SQL = `SELECT ch.value AS channel_id,
  (SELECT COUNT(*) FROM projection_channel_messages AS m
    WHERE m.channel_id = ch.value
      AND m.sequence > COALESCE(r.through_sequence, 0)
      AND ${UNREAD_MESSAGE_FILTERS_SQL}) AS unread
  FROM json_each(?) AS ch
  LEFT JOIN projection_channel_reads AS r
    ON r.channel_id = ch.value AND r.member_id = ?`;

const UNREAD_COUNTS_BATCH_WITHOUT_AGENTS_SQL = `SELECT ch.value AS channel_id,
  (SELECT COUNT(*) FROM projection_channel_messages AS m
    WHERE m.channel_id = ch.value
      AND m.sequence > COALESCE(r.through_sequence, 0)
      AND ${UNREAD_MESSAGE_FILTERS_SQL}
      ${UNREAD_HIDDEN_AGENTS_SQL}) AS unread
  FROM json_each(?) AS ch
  LEFT JOIN projection_channel_reads AS r
    ON r.channel_id = ch.value AND r.member_id = ?`;

const MESSAGES_AFTER_READ_SQL = `SELECT COUNT(*) AS messages FROM (
  SELECT 1 FROM projection_channel_messages
  WHERE channel_id = ?
    AND sequence > COALESCE(
      (SELECT through_sequence FROM projection_channel_reads WHERE channel_id = ? AND member_id = ?), 0)
    AND ${SHOWN_MESSAGE_SQL}
  LIMIT ?)`;

function deletedChannelMessage(entry: ChannelMessage): ChannelMessage & { deleted: true } {
  return {
    id: entry.id,
    channelId: entry.channelId,
    sequence: entry.sequence,
    author: entry.author,
    taskId: entry.taskId,
    superseded: entry.superseded,
    deleted: true,
    message: {
      id: entry.message.id,
      author: entry.message.author,
      text: "",
      createdAt: entry.message.createdAt,
      status: "completed",
    },
  };
}

export function scrubbedChannelEvent(payload: DynamicRecord, deletedIds: ReadonlySet<string>): DynamicRecord | null {
  if (!Array.isArray(payload.messages)) return null;
  let changed = false;
  const messages = payload.messages.map((item) => {
    const stored = repairedChannelMessage(item);
    if (!stored || !deletedIds.has(stored.id) || isDeletedChannelMessage(stored)) return item;
    changed = true;
    return deletedChannelMessage(stored);
  });
  return changed ? { ...payload, messages } : null;
}

function isDeletedChannelMessage(entry: ChannelMessage): boolean {
  return isDynamicRecord(entry) && entry.deleted === true;
}

export interface ChannelAssignment {
  id: string;
  channelId: string;
  taskId: string;
  agentId: string;
  taskRevision: number;
  requestMessageId: string | null;
  resources: string[];
  deliveryId: string | null;
  turnId: string | null;
  state: "queued" | "starting" | "running" | "completed" | "failed" | "interrupted";
  throughSequence: number;
  summaryVersion: number;
  awaitedTaskIds: string[];
  pendingRevision: number | null;
  pendingOutcome: string | null;
  refusedMessageIds?: string[];
}

export interface ChannelContext {
  threadId: string;
  sessionId: string | null;
  throughSequence: number;
  summaryVersion: number;
}

export interface ChannelHistorySummary {
  version: number;
  throughSequence: number;
  text: string;
}

interface MemberFolderSource {
  key: string;
  folders: readonly string[];
  agentIds: readonly string[];
}

const MEMBER_FOLDER_COLUMNS =
  "json_extract(channel_json, '$.folders') AS folders, json_extract(channel_json, '$.members') AS members, json_extract(channel_json, '$.archived') AS archived";

function memberFolderSource(
  folders: readonly string[] | undefined,
  agentIds: readonly string[],
  archived: boolean,
): MemberFolderSource | null {
  if (archived || !folders?.length) return null;
  return { key: JSON.stringify([folders, agentIds]), folders, agentIds };
}

function parsedJsonColumn<T>(value: DynamicRecord[string], parse: (decoded: unknown) => T, fallback: T): T {
  if (!isString(value)) return fallback;
  try {
    return parse(JSON.parse(value));
  } catch {
    return fallback;
  }
}

function repairedChannelMessage(decoded: unknown): ChannelMessage | undefined {
  if (isChannelMessage(decoded)) return decoded;
  if (!isDynamicRecord(decoded)) return undefined;
  const message = currentConversationMessage(decoded.message);
  const repaired = message ? { ...decoded, message } : decoded;
  return isChannelMessage(repaired) ? repaired : undefined;
}

function listedChannelMessage(value: DynamicRecord[string]): ChannelMessage | undefined {
  return parsedJsonColumn(value, repairedChannelMessage, undefined);
}

function threadChannel(thread: Channel, parent: Channel): Channel {
  const { id, name, archived, revision, createdAt } = thread;
  return {
    ...parent,
    id,
    name,
    archived: archived || parent.archived,
    revision,
    createdAt,
    parentChannelId: parent.id,
  };
}

const logger = createOpenBotLogger("channel-store");

interface StoredChannelMessage {
  sequence: number;
  message: ChannelMessage | undefined;
}

function readableChannelMessage(
  reported: Set<string>,
  unreadableChannels: Set<string>,
  channelId: string,
  row: DynamicRecord,
): ChannelMessage | undefined {
  const message = listedChannelMessage(row.message_json);
  const messageId = optionalStringColumn(row, "message_id");
  if (!message) {
    unreadableChannels.add(channelId);
    const key = `${channelId}:${messageId}`;
    if (!reported.has(key)) {
      reported.add(key);
      logger.warn("A stored channel message cannot be read. The channel does not show it.", { channelId, messageId });
    }
  }
  return message;
}

function shownMessages(rows: readonly StoredChannelMessage[]): ChannelMessage[] {
  return rows.flatMap((row) => (row.message ? [row.message] : []));
}

function storedFolders(value: DynamicRecord[string]): readonly string[] | undefined {
  return parsedJsonColumn(value, (decoded) => (isChannelFolderPaths(decoded) ? decoded : undefined), undefined);
}

function storedMemberAgentIds(value: DynamicRecord[string]): readonly string[] {
  return parsedJsonColumn(
    value,
    (decoded) =>
      Array.isArray(decoded)
        ? decoded.flatMap((member) => (isDynamicRecord(member) && isString(member.agentId) ? [member.agentId] : []))
        : [],
    [],
  );
}

function storedMemberFolderSource(row: DynamicRecord): MemberFolderSource | null {
  return memberFolderSource(
    storedFolders(row.folders),
    storedMemberAgentIds(row.members),
    row.archived === true || row.archived === 1,
  );
}

interface ChannelChange {
  channel: Channel;
  messages: ChannelMessage[];
  tasks: ChannelTask[];
  assignments: ChannelAssignment[];
}

interface ShownExtent {
  readonly sequence: number;
  readonly shownCount: number;
  readonly oldestAt: string | null;
}

const SHOWN_EXTENT_CACHE_LIMIT = 256;
const TASK_INDEX_CACHE_LIMIT = 256;

interface ChannelTaskMeta {
  requestMessageId: string;
  rootTaskId: string;
  retryOrError: boolean;
}

interface ChannelTaskIndex {
  byTaskId: Map<string, ChannelTaskMeta>;
  byRequestMessageId: Map<string, Set<string>>;
  byRootTaskId: Map<string, Set<string>>;
  retryOrErrorIds: Set<string>;
}

function addToIndexSet(map: Map<string, Set<string>>, key: string, taskId: string): void {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(taskId);
}

function removeFromIndexSet(map: Map<string, Set<string>>, key: string, taskId: string): void {
  const set = map.get(key);
  if (!set) return;
  set.delete(taskId);
  if (set.size === 0) map.delete(key);
}

function upsertTaskIndexEntry(
  index: ChannelTaskIndex,
  id: string,
  requestMessageId: string,
  rootTaskId: string,
  retryOrError: boolean,
): void {
  const previous = index.byTaskId.get(id);
  if (previous) {
    if (previous.requestMessageId !== requestMessageId) {
      removeFromIndexSet(index.byRequestMessageId, previous.requestMessageId, id);
      addToIndexSet(index.byRequestMessageId, requestMessageId, id);
    }
    if (previous.rootTaskId !== rootTaskId) {
      removeFromIndexSet(index.byRootTaskId, previous.rootTaskId, id);
      addToIndexSet(index.byRootTaskId, rootTaskId, id);
    }
    if (previous.retryOrError !== retryOrError) {
      if (retryOrError) index.retryOrErrorIds.add(id);
      else index.retryOrErrorIds.delete(id);
    }
    previous.requestMessageId = requestMessageId;
    previous.rootTaskId = rootTaskId;
    previous.retryOrError = retryOrError;
    return;
  }
  index.byTaskId.set(id, { requestMessageId, rootTaskId, retryOrError });
  addToIndexSet(index.byRequestMessageId, requestMessageId, id);
  addToIndexSet(index.byRootTaskId, rootTaskId, id);
  if (retryOrError) index.retryOrErrorIds.add(id);
}

function upsertTaskIndex(
  index: ChannelTaskIndex,
  task: Pick<ChannelTask, "id" | "requestMessageId" | "rootTaskId" | "retry" | "error">,
): void {
  upsertTaskIndexEntry(index, task.id, task.requestMessageId, task.rootTaskId, Boolean(task.retry || task.error));
}

function createEmptyTaskIndex(): ChannelTaskIndex {
  return {
    byTaskId: new Map(),
    byRequestMessageId: new Map(),
    byRootTaskId: new Map(),
    retryOrErrorIds: new Set(),
  };
}
const SEQUENCE_RANGE_SQL = `SELECT
  (SELECT MIN(sequence) FROM projection_channel_messages WHERE channel_id = ?) AS first_sequence,
  (SELECT MAX(sequence) FROM projection_channel_messages WHERE channel_id = ?) AS last_sequence`;
const NEWER_SHOWN_COUNT_SQL = `SELECT COUNT(*) AS newer_count FROM projection_channel_messages
  WHERE channel_id = ? AND sequence >= ? AND ${SHOWN_MESSAGE_SQL}`;
const CHANNEL_CHANGE_SEQUENCE_SQL =
  "SELECT MAX(sequence) AS sequence FROM sync_message_changes WHERE scope = 'channel' AND owner_id = ?";

export const CHANNEL_MESSAGES_OF_TURNS_SQL = `SELECT m.message_id, m.message_json
  FROM (SELECT DISTINCT value FROM json_each(?)) AS turns
  CROSS JOIN projection_channel_messages AS m
    ON m.channel_id = ? AND json_extract(m.message_json, '$.message.turnId') = turns.value
  WHERE m.sequence > ? AND ${SHOWN_MESSAGE_SQL.replaceAll("message_json", "m.message_json")}
  ORDER BY m.sequence, m.message_id`;

let lastWorkRevision = 0;

function nextWorkRevision() {
  lastWorkRevision += 1;
  return lastWorkRevision;
}

function decodeChannelTask(raw: string): ChannelTask {
  const value = JSON.parse(raw);
  if (!isChannelTask(value)) throw new Error("Invalid stored channel task.");
  return value;
}

export class ChannelStore {
  readonly #completedMessageChanges = new Map<string, number>();
  readonly #shownExtents = new Map<string, ShownExtent>();
  readonly #unreadCounts = new Map<string, Map<string, number>>();
  readonly #taskCounts = new Map<string, Map<string, TaskCounts>>();
  readonly #workRevisions = new Map<string, number>();
  readonly #turnAssignments = new Map<string, Map<string, ChannelAssignment | null>>();
  readonly #newestTasks = new Map<string, { messages: string; tasks: readonly ChannelTask[] }>();
  readonly #taskIndex = new Map<string, ChannelTaskIndex>();
  readonly #reportedUnreadable = new Set<string>();
  readonly #unreadableChannels = new Set<string>();
  readonly #validatedMessages = new Map<string, Map<string, number>>();
  #channelVersions = new Map<string, string>();
  #countsConnection: DatabaseSync | null = null;
  #countsDataVersion: unknown = null;
  #workEpoch = 0;

  #memberFolders: { connection: DatabaseSync; sources: ReadonlyMap<string, MemberFolderSource> } | null = null;

  constructor(
    readonly database: OpenBotDatabase,
    private readonly memberFoldersChanged: (agentIds: readonly string[]) => void = () => {},
    private readonly agentNames: () => ReadonlyMap<string, string> = () => new Map(),
  ) {}

  memberFolders(agentId: string, channelId?: string): readonly string[] {
    const sources = this.#memberFolderSources();
    const channel = channelId === undefined ? undefined : sources.get(this.parentId(channelId));
    const read = channelId === undefined ? [...sources.values()] : channel ? [channel] : [];
    return [...new Set(read.filter((source) => source.agentIds.includes(agentId)).flatMap((source) => source.folders))];
  }

  #memberFolderSources(): ReadonlyMap<string, MemberFolderSource> {
    const connection = this.database.connection;
    if (connection.isTransaction) return this.#readMemberFolders(connection);
    if (this.#memberFolders?.connection !== connection)
      this.#memberFolders = { connection, sources: this.#readMemberFolders(connection) };
    return this.#memberFolders.sources;
  }

  #readMemberFolders(connection: DatabaseSync): ReadonlyMap<string, MemberFolderSource> {
    const sources = new Map<string, MemberFolderSource>();
    const rows = databaseRows(
      connection
        .prepare(
          `SELECT channel_id, ${MEMBER_FOLDER_COLUMNS} FROM projection_channels WHERE json_array_length(channel_json, '$.folders') > 0 ORDER BY rowid`,
        )
        .all(),
    );
    for (const row of rows) {
      const source = storedMemberFolderSource(row);
      if (source) sources.set(requiredStringColumn(row, "channel_id"), source);
    }
    return sources;
  }

  #replaceMemberFolders(db: DatabaseSync, channelId: string, next: MemberFolderSource | null): void {
    const row = databaseRow(
      cachedStatement(db, `SELECT ${MEMBER_FOLDER_COLUMNS} FROM projection_channels WHERE channel_id = ?`).get(
        channelId,
      ),
    );
    const previous = row ? storedMemberFolderSource(row) : null;
    if (previous?.key === next?.key) return;
    this.#memberFolders = null;
    this.memberFoldersChanged([...new Set([...(previous?.agentIds ?? []), ...(next?.agentIds ?? [])])]);
  }

  #forgetCounts(channelId: string): void {
    this.#unreadCounts.delete(channelId);
    this.#taskCounts.delete(channelId);
  }

  #forgetWork(channelId: string): void {
    this.#workRevisions.set(channelId, nextWorkRevision());
    this.#turnAssignments.delete(channelId);
    this.#newestTasks.delete(channelId);
  }

  #invalidateChannelCaches(channelId: string): void {
    this.#forgetCounts(channelId);
    this.#forgetWork(channelId);
    this.#taskIndex.delete(channelId);
    this.#unreadableChannels.delete(channelId);
    this.#validatedMessages.delete(channelId);
  }

  #cachedChannelIds(): Set<string> {
    const ids = new Set<string>();
    for (const id of this.#unreadCounts.keys()) ids.add(id);
    for (const id of this.#taskCounts.keys()) ids.add(id);
    for (const id of this.#turnAssignments.keys()) ids.add(id);
    for (const id of this.#newestTasks.keys()) ids.add(id);
    for (const id of this.#taskIndex.keys()) ids.add(id);
    for (const id of this.#validatedMessages.keys()) ids.add(id);
    for (const id of this.#unreadableChannels) ids.add(id);
    for (const id of this.#workRevisions.keys()) ids.add(id);
    return ids;
  }

  #readChannelVersions(db: DatabaseSync): Map<string, string> {
    const taskSigs = new Map<string, string>();
    for (const row of databaseRows(cachedStatement(db, ACTIVE_TASK_SIGNATURES_SQL).all())) {
      taskSigs.set(requiredStringColumn(row, "channel_id"), requiredStringColumn(row, "task_sig"));
    }
    const versions = new Map<string, string>();
    for (const row of databaseRows(cachedStatement(db, CHANNEL_VERSIONS_SQL).all())) {
      const channelId = requiredStringColumn(row, "channel_id");
      const msgSeq = requiredNumberColumn(row, "msg_seq");
      const evtSeq = requiredNumberColumn(row, "evt_seq");
      const readSig = requiredStringColumn(row, "read_sig");
      const taskSig = taskSigs.get(channelId) ?? "[]";
      versions.set(channelId, JSON.stringify([msgSeq, evtSeq, readSig, taskSig]));
    }
    return versions;
  }

  #keepsCounts(): boolean {
    const db = this.database.connection;
    if (db.isTransaction) return false;
    const dataVersion = databaseRow(cachedStatement(db, "PRAGMA data_version").get())?.data_version;
    if (db !== this.#countsConnection) {
      this.#unreadCounts.clear();
      this.#taskCounts.clear();
      this.#workRevisions.clear();
      this.#turnAssignments.clear();
      this.#newestTasks.clear();
      this.#taskIndex.clear();
      this.#unreadableChannels.clear();
      this.#validatedMessages.clear();
      this.#workEpoch = nextWorkRevision();
      this.#channelVersions = this.#readChannelVersions(db);
      this.#countsConnection = db;
      this.#countsDataVersion = dataVersion;
    } else if (dataVersion !== this.#countsDataVersion) {
      const nextVersions = this.#readChannelVersions(db);
      for (const [channelId, previous] of this.#channelVersions) {
        if (nextVersions.get(channelId) !== previous) this.#invalidateChannelCaches(channelId);
      }
      for (const channelId of nextVersions.keys()) {
        if (!this.#channelVersions.has(channelId)) this.#invalidateChannelCaches(channelId);
      }
      for (const channelId of this.#cachedChannelIds()) {
        if (!nextVersions.has(channelId)) this.#invalidateChannelCaches(channelId);
      }
      this.#workRevisions.clear();
      this.#turnAssignments.clear();
      this.#newestTasks.clear();
      this.#taskIndex.clear();
      this.#workEpoch = nextWorkRevision();
      this.#channelVersions = nextVersions;
      this.#countsDataVersion = dataVersion;
    }
    return true;
  }

  workRevision(channelId: string): number | null {
    return this.#keepsCounts() ? (this.#workRevisions.get(channelId) ?? this.#workEpoch) : null;
  }

  messagesAfterRead(channelId: string, memberId: string, limit: number): number {
    const row = databaseRow(
      cachedStatement(this.database.connection, MESSAGES_AFTER_READ_SQL).get(channelId, channelId, memberId, limit),
    );
    return Number(row?.messages ?? 0);
  }

  #unreadCountsForChannels(
    channelIds: readonly string[],
    memberId: string,
    excludedId: string,
    hiddenAgentIdsJson: string | null,
    keep: boolean,
  ): ReadonlyMap<string, number> {
    const key =
      hiddenAgentIdsJson === null ? `${memberId}\n${excludedId}` : `${memberId}\n${excludedId}\n${hiddenAgentIdsJson}`;
    const results = new Map<string, number>();
    const missing: string[] = [];
    for (const channelId of channelIds) {
      const kept = keep ? this.#unreadCounts.get(channelId)?.get(key) : undefined;
      if (kept !== undefined) results.set(channelId, kept);
      else missing.push(channelId);
    }
    if (missing.length === 0) return results;
    if (missing.length === 1 && missing[0] !== undefined) {
      const channelId = missing[0];
      results.set(channelId, this.#unreadCount(channelId, memberId, excludedId, hiddenAgentIdsJson, keep));
      return results;
    }
    const filterParameters = [
      memberId,
      excludedId,
      `${CHANNEL_ROUTING_EVENT_ITEM_TYPE_PREFIX}%`,
      `${MCP_SIGN_IN_ITEM_TYPE_PREFIX}%`,
      `${SETTING_LINK_ITEM_TYPE_PREFIX}%`,
      `${MARKETPLACE_SUGGESTION_ITEM_TYPE_PREFIX}%`,
    ];
    const missingJson = JSON.stringify(missing);
    const connection = this.database.connection;
    const rows = databaseRows(
      hiddenAgentIdsJson === null
        ? cachedStatement(connection, UNREAD_COUNTS_BATCH_SQL).all(...filterParameters, missingJson, memberId)
        : cachedStatement(connection, UNREAD_COUNTS_BATCH_WITHOUT_AGENTS_SQL).all(
            ...filterParameters,
            hiddenAgentIdsJson,
            missingJson,
            memberId,
          ),
    );
    for (const row of rows) {
      const channelId = requiredStringColumn(row, "channel_id");
      const count = Number(row.unread ?? 0);
      results.set(channelId, count);
      if (keep) {
        const counts = this.#unreadCounts.get(channelId) ?? new Map<string, number>();
        counts.set(key, count);
        this.#unreadCounts.set(channelId, counts);
      }
    }
    return results;
  }

  #unreadCount(
    channelId: string,
    memberId: string,
    excludedId: string,
    hiddenAgentIdsJson: string | null,
    keep: boolean,
  ): number {
    const key =
      hiddenAgentIdsJson === null ? `${memberId}\n${excludedId}` : `${memberId}\n${excludedId}\n${hiddenAgentIdsJson}`;
    const kept = keep ? this.#unreadCounts.get(channelId)?.get(key) : undefined;
    if (kept !== undefined) return kept;
    const parameters = [
      channelId,
      channelId,
      memberId,
      memberId,
      excludedId,
      `${CHANNEL_ROUTING_EVENT_ITEM_TYPE_PREFIX}%`,
      `${MCP_SIGN_IN_ITEM_TYPE_PREFIX}%`,
      `${SETTING_LINK_ITEM_TYPE_PREFIX}%`,
      `${MARKETPLACE_SUGGESTION_ITEM_TYPE_PREFIX}%`,
    ];
    const connection = this.database.connection;
    const row = databaseRow(
      hiddenAgentIdsJson === null
        ? cachedStatement(connection, UNREAD_COUNT_SQL).get(...parameters)
        : cachedStatement(connection, UNREAD_COUNT_WITHOUT_AGENTS_SQL).get(...parameters, hiddenAgentIdsJson),
    );
    const count = Number(row?.unread ?? 0);
    if (keep) {
      const counts = this.#unreadCounts.get(channelId) ?? new Map<string, number>();
      counts.set(key, count);
      this.#unreadCounts.set(channelId, counts);
    }
    return count;
  }

  #taskCountsOf(channelId: string, hiddenAgentIdsJson: string | null, keep: boolean): TaskCounts {
    const key = hiddenAgentIdsJson ?? "";
    const kept = keep ? this.#taskCounts.get(channelId)?.get(key) : undefined;
    if (kept) return kept;
    const connection = this.database.connection;
    const row = databaseRow(
      hiddenAgentIdsJson === null
        ? cachedStatement(connection, TASK_COUNTS_SQL).get(channelId)
        : cachedStatement(connection, TASK_COUNTS_WITHOUT_AGENTS_SQL).get(channelId, hiddenAgentIdsJson),
    );
    const counts = taskCountsFromRow(row);
    if (keep) this.#taskCounts.set(channelId, (this.#taskCounts.get(channelId) ?? new Map()).set(key, counts));
    return counts;
  }

  #taskCountsForChannels(
    channelIds: readonly string[],
    hiddenAgentIdsJson: string | null,
    keep: boolean,
  ): ReadonlyMap<string, TaskCounts> {
    const key = hiddenAgentIdsJson ?? "";
    const results = new Map<string, TaskCounts>();
    const missing: string[] = [];
    for (const channelId of channelIds) {
      const kept = keep ? this.#taskCounts.get(channelId)?.get(key) : undefined;
      if (kept) results.set(channelId, kept);
      else missing.push(channelId);
    }
    if (missing.length === 0) return results;
    if (missing.length === 1 && missing[0] !== undefined) {
      const channelId = missing[0];
      results.set(channelId, this.#taskCountsOf(channelId, hiddenAgentIdsJson, keep));
      return results;
    }
    const connection = this.database.connection;
    const rows = databaseRows(
      hiddenAgentIdsJson === null
        ? cachedStatement(connection, TASK_COUNTS_ALL_SQL).all()
        : cachedStatement(connection, TASK_COUNTS_ALL_WITHOUT_AGENTS_SQL).all(hiddenAgentIdsJson),
    );
    const loaded = new Map<string, TaskCounts>();
    for (const row of rows) loaded.set(requiredStringColumn(row, "channel_id"), taskCountsFromRow(row));
    for (const channelId of missing) {
      const counts = loaded.get(channelId) ?? EMPTY_TASK_COUNTS;
      results.set(channelId, counts);
      if (keep) this.#taskCounts.set(channelId, (this.#taskCounts.get(channelId) ?? new Map()).set(key, counts));
    }
    return results;
  }

  completedMessageChanges(channelId: string): number {
    return this.#completedMessageChanges.get(channelId) ?? 0;
  }

  get(channelId: string): Channel {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        "SELECT channel_json FROM projection_channels WHERE channel_id = ?",
      ).get(channelId),
    );
    if (!row) throw new Error(sourceText("error.backend.channelNotFound"));
    return this.#withParentSettings(decodeChannel(JSON.parse(requiredStringColumn(row, "channel_json"))));
  }

  #withParentSettings(channel: Channel): Channel {
    if (!channel.parentChannelId || !this.exists(channel.parentChannelId)) return channel;
    return threadChannel(channel, this.get(channel.parentChannelId));
  }

  #ownSettings(channel: Channel): Channel {
    if (!channel.parentChannelId) return channel;
    const { id, name, parentChannelId, revision, createdAt } = channel;
    const parentArchived = this.exists(parentChannelId) && this.get(parentChannelId).archived;
    return {
      id,
      name,
      title: "",
      instructions: "",
      members: [],
      leadAgentId: null,
      archived: parentArchived ? this.#storedArchived(id) : channel.archived,
      revision,
      createdAt,
      parentChannelId,
    };
  }

  #storedArchived(channelId: string): boolean {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        "SELECT json_extract(channel_json, '$.archived') AS archived FROM projection_channels WHERE channel_id = ?",
      ).get(channelId),
    );
    return row?.archived === 1;
  }

  parentId(channelId: string): string {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        `SELECT ${PARENT_CHANNEL_SQL} AS parent_id FROM projection_channels WHERE channel_id = ?`,
      ).get(channelId),
    );
    return (row && optionalStringColumn(row, "parent_id")) ?? channelId;
  }

  channelName(channelId: string): string {
    return this.get(this.parentId(channelId)).name;
  }

  threadIds(channelId: string): string[] {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT channel_id FROM projection_channels WHERE ${PARENT_CHANNEL_SQL} = ? ORDER BY rowid`,
      ).all(channelId),
    ).map((row) => requiredStringColumn(row, "channel_id"));
  }

  listedIds(): string[] {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT channel_id FROM projection_channels WHERE ${PARENT_CHANNEL_SQL} IS NULL ORDER BY rowid`,
      ).all(),
    ).map((row) => requiredStringColumn(row, "channel_id"));
  }

  sideThreads(
    memberId: string,
    signedOutMessagesAreTheirs = false,
    hiddenAgentIds: ReadonlySet<string> = NO_HIDDEN_AGENTS,
    threadIds: readonly string[] | null = null,
  ): ChannelSideThread[] {
    const connection = this.database.connection;
    const wanted = threadIds === null ? null : JSON.stringify(threadIds);
    const rows = databaseRows(
      wanted === null
        ? cachedStatement(connection, SIDE_THREAD_ROWS_SQL).all()
        : cachedStatement(connection, SIDE_THREAD_ROWS_BY_ID_SQL).all(wanted),
    );
    if (rows.length === 0) return [];
    const excludedId = signedOutMessagesAreTheirs ? SIGNED_OUT_CHANNEL_MEMBER_ID : memberId;
    const hiddenAgentIdsJson = hiddenAgentIds.size === 0 ? null : JSON.stringify([...hiddenAgentIds].sort());
    const keepsCounts = this.#keepsCounts();
    const names = this.agentNames();
    const parents = new Map<string, Channel>();
    for (const parentRow of databaseRows(
      wanted === null
        ? cachedStatement(
            connection,
            `SELECT channel_json FROM projection_channels WHERE ${PARENT_CHANNEL_SQL} IS NULL ORDER BY rowid`,
          ).all()
        : cachedStatement(
            connection,
            `SELECT channel_json FROM projection_channels WHERE channel_id IN (
              SELECT ${PARENT_CHANNEL_SQL} FROM projection_channels
              WHERE channel_id IN (SELECT value FROM json_each(?)))`,
          ).all(wanted),
    )) {
      const parent = decodeChannel(JSON.parse(requiredStringColumn(parentRow, "channel_json")));
      parents.set(parent.id, parent);
    }
    const contextsByChannel = new Map<string, ChannelThread[]>();
    for (const contextRow of databaseRows(
      wanted === null
        ? cachedStatement(
            connection,
            `SELECT channel_id, agent_id, thread_id FROM projection_channel_contexts
              WHERE channel_id IN (SELECT channel_id FROM projection_channels WHERE ${PARENT_CHANNEL_SQL} IS NOT NULL)
              ORDER BY agent_id`,
          ).all()
        : cachedStatement(
            connection,
            `SELECT channel_id, agent_id, thread_id FROM projection_channel_contexts
              WHERE channel_id IN (SELECT value FROM json_each(?)) ORDER BY agent_id`,
          ).all(wanted),
    )) {
      const channelId = requiredStringColumn(contextRow, "channel_id");
      const list = contextsByChannel.get(channelId) ?? [];
      list.push({
        agentId: requiredStringColumn(contextRow, "agent_id"),
        threadId: requiredStringColumn(contextRow, "thread_id"),
      });
      contextsByChannel.set(channelId, list);
    }
    const entries = rows.flatMap((row) => {
      const thread = decodeChannel(JSON.parse(requiredStringColumn(row, "channel_json")));
      const parent = parents.get(thread.parentChannelId ?? "");
      if (!parent) return [];
      const channel = threadChannel(thread, parent);
      const parentChannelId = parent.id;
      const latest = listedChannelMessage(row.latest_json);
      return [{ channel, parentChannelId, latest, updatedAt: latest?.message.createdAt ?? channel.createdAt }];
    });
    const entryIds = entries.map(({ channel }) => channel.id);
    const taskCountsByChannel = this.#taskCountsForChannels(entryIds, hiddenAgentIdsJson, keepsCounts);
    const unreadCountsByChannel = this.#unreadCountsForChannels(
      entryIds,
      memberId,
      excludedId,
      hiddenAgentIdsJson,
      keepsCounts,
    );
    return entries.map(({ channel, parentChannelId, latest, updatedAt }) => {
      const tasks = taskCountsByChannel.get(channel.id) ?? EMPTY_TASK_COUNTS;
      return {
        id: channel.id,
        parentChannelId,
        title: channel.name,
        archived: channel.archived,
        createdAt: channel.createdAt,
        updatedAt,
        unreadCount: unreadCountsByChannel.get(channel.id) ?? 0,
        activeTasks: tasks.running,
        openTasks: tasks.open,
        ...(tasks.stoppedWork.length ? { stoppedWork: tasks.stoppedWork } : {}),
        ...(tasks.failedWork.length ? { failedWork: tasks.failedWork } : {}),
        lastMessage: latest ? channelPreview(latest, names) : null,
        threads: channel.archived
          ? []
          : (contextsByChannel.get(channel.id) ?? []).filter((context) =>
              channel.members.some((member) => member.agentId === context.agentId),
            ),
      };
    });
  }

  threadContexts(channelId: string): ChannelThread[] {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT contexts.agent_id AS agent_id, contexts.thread_id AS thread_id
          FROM projection_channels
          JOIN projection_channel_contexts AS contexts ON contexts.channel_id = projection_channels.channel_id
          WHERE ${PARENT_CHANNEL_SQL} = ? AND json_extract(channel_json, '$.archived') = 0
          ORDER BY projection_channels.rowid DESC, contexts.agent_id`,
      ).all(channelId),
    ).map((row) => ({
      agentId: requiredStringColumn(row, "agent_id"),
      threadId: requiredStringColumn(row, "thread_id"),
    }));
  }

  createThread(threadId: string, parent: Channel, title: string): Channel {
    return threadChannel(
      this.create(threadId, { name: title, title: "", instructions: "", members: [], leadAgentId: null }),
      parent,
    );
  }

  ids(): string[] {
    return databaseRows(
      this.database.connection.prepare("SELECT channel_id FROM projection_channels ORDER BY rowid").all(),
    ).map((row) => requiredStringColumn(row, "channel_id"));
  }

  archivedIds(): ReadonlySet<string> {
    return new Set(
      databaseRows(
        cachedStatement(
          this.database.connection,
          `SELECT channel_id FROM projection_channels
            WHERE json_extract(channel_json, '$.archived') = 1
              OR ${PARENT_CHANNEL_SQL} IN (
                SELECT channel_id FROM projection_channels WHERE json_extract(channel_json, '$.archived') = 1)`,
        ).all(),
      ).map((row) => requiredStringColumn(row, "channel_id")),
    );
  }

  list(
    memberId: string,
    signedOutMessagesAreTheirs = false,
    hiddenAgentIds: ReadonlySet<string> = NO_HIDDEN_AGENTS,
  ): ChannelSummary[] {
    const connection = this.database.connection;
    return this.#summaries(
      databaseRows(cachedStatement(connection, CHANNEL_SUMMARY_ROWS_SQL).all()),
      databaseRows(cachedStatement(connection, CHANNEL_THREADS_SQL).all()),
      memberId,
      signedOutMessagesAreTheirs,
      hiddenAgentIds,
    );
  }

  summaries(
    memberId: string,
    channelIds: readonly string[],
    hiddenAgentIds: ReadonlySet<string> = NO_HIDDEN_AGENTS,
  ): ChannelSummary[] {
    if (channelIds.length === 0) return [];
    const connection = this.database.connection;
    const ids = JSON.stringify(channelIds);
    return this.#summaries(
      databaseRows(cachedStatement(connection, CHANNEL_SUMMARY_ROWS_BY_ID_SQL).all(ids)),
      databaseRows(cachedStatement(connection, CHANNEL_THREADS_BY_ID_SQL).all(ids)),
      memberId,
      false,
      hiddenAgentIds,
    );
  }

  #summaries(
    rows: readonly DynamicRecord[],
    threadRows: readonly DynamicRecord[],
    memberId: string,
    signedOutMessagesAreTheirs: boolean,
    hiddenAgentIds: ReadonlySet<string>,
  ): ChannelSummary[] {
    const excludedId = signedOutMessagesAreTheirs ? SIGNED_OUT_CHANNEL_MEMBER_ID : memberId;
    const hiddenAgentIdsJson = hiddenAgentIds.size === 0 ? null : JSON.stringify([...hiddenAgentIds].sort());
    const keepsCounts = this.#keepsCounts();
    const names = this.agentNames();
    const threads = new Map<string, ChannelThread[]>();
    for (const row of threadRows) {
      const channelId = requiredStringColumn(row, "channel_id");
      const thread = {
        agentId: requiredStringColumn(row, "agent_id"),
        threadId: requiredStringColumn(row, "thread_id"),
      };
      const list = threads.get(channelId);
      if (list) list.push(thread);
      else threads.set(channelId, [thread]);
    }
    const decoded = rows.map((row) => ({
      channel: decodeChannel(JSON.parse(requiredStringColumn(row, "channel_json"))),
      latest: listedChannelMessage(row.latest_json),
    }));
    const channelIds = decoded.map(({ channel }) => channel.id);
    const taskCountsByChannel = this.#taskCountsForChannels(channelIds, hiddenAgentIdsJson, keepsCounts);
    const unreadCountsByChannel = this.#unreadCountsForChannels(
      channelIds,
      memberId,
      excludedId,
      hiddenAgentIdsJson,
      keepsCounts,
    );
    return decoded.map(({ channel, latest }) => {
      const tasks = taskCountsByChannel.get(channel.id) ?? EMPTY_TASK_COUNTS;
      return {
        ...channel,
        unreadCount: unreadCountsByChannel.get(channel.id) ?? 0,
        activeTasks: tasks.running,
        openTasks: tasks.open,
        ...(tasks.stoppedWork.length ? { stoppedWork: tasks.stoppedWork } : {}),
        ...(tasks.failedWork.length ? { failedWork: tasks.failedWork } : {}),
        lastMessage: latest ? channelPreview(latest, names) : null,
        threads: (threads.get(channel.id) ?? []).filter((thread) =>
          channel.members.some((item) => item.agentId === thread.agentId),
        ),
      };
    });
  }

  previewIsBy(channelId: string, agentId: string): boolean {
    const latest = this.latestPreviewWithoutAgents(channelId, NO_HIDDEN_AGENTS);
    return latest?.author !== undefined && authorAgentId(latest.author) === agentId;
  }

  latestPreviewWithoutAgents(channelId: string, agentIds: ReadonlySet<string>): ChannelPreview | null {
    const row = databaseRow(
      cachedStatement(this.database.connection, LATEST_PREVIEW_WITHOUT_AGENTS_SQL).get(
        channelId,
        JSON.stringify([...agentIds]),
      ),
    );
    const latest = row ? listedChannelMessage(row.latest_json) : undefined;
    return latest ? channelPreview(latest, this.agentNames()) : null;
  }

  create(channelId: string, draft: ChannelDraft): Channel {
    return { ...draft, id: channelId, archived: false, revision: 0, createdAt: new Date().toISOString() };
  }

  exists(channelId: string): boolean {
    return (
      cachedStatement(this.database.connection, "SELECT 1 FROM projection_channels WHERE channel_id = ?").get(
        channelId,
      ) !== undefined
    );
  }

  messages(channelId: string, before = Number.MAX_SAFE_INTEGER, limit?: number): ChannelMessage[] {
    let shown: ChannelMessage[] = [];
    let cursor = before;
    while (limit === undefined || shown.length < limit) {
      const wanted = limit === undefined ? undefined : limit - shown.length;
      const rows = this.#storedMessages(channelId, cursor, wanted);
      shown = [...shownMessages(rows), ...shown];
      const oldest = rows[0];
      if (!oldest || wanted === undefined || rows.length < wanted) break;
      cursor = oldest.sequence;
    }
    return shown;
  }

  #storedMessages(channelId: string, before: number, limit?: number): StoredChannelMessage[] {
    const rows = databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT message_id, sequence, message_json FROM projection_channel_messages WHERE channel_id = ? AND sequence < ? AND ${SHOWN_MESSAGE_SQL} ORDER BY sequence DESC, message_id DESC LIMIT ?`,
      ).all(channelId, before, limit ?? -1),
    );
    return rows.reverse().map((row) => ({
      sequence: requiredNumberColumn(row, "sequence"),
      message: readableChannelMessage(this.#reportedUnreadable, this.#unreadableChannels, channelId, row),
    }));
  }

  messagesAfter(channelId: string, sequence: number, limit?: number): ChannelMessage[] {
    return this.#messagesWhere(channelId, "sequence > ?", [sequence], limit);
  }

  messagesMentioning(channelId: string, afterSequence: number, values: readonly string[]): ChannelMessage[] {
    const [value, ...others] = values;
    if (value === undefined) return [];
    if (!others.length)
      return this.#messagesWhere(channelId, "sequence > ? AND instr(message_json, ?) > 0", [
        afterSequence,
        verbatimJsonPart(value),
      ]);
    return this.#messagesWhere(
      channelId,
      "sequence > ? AND EXISTS (SELECT 1 FROM json_each(?) WHERE instr(message_json, value) > 0)",
      [afterSequence, JSON.stringify(values.map(verbatimJsonPart))],
    );
  }

  messagesOfTurns(channelId: string, afterSequence: number, turnIds: readonly string[]): ChannelMessage[] {
    if (!turnIds.length) return [];
    return this.#readableMessages(
      channelId,
      databaseRows(
        cachedStatement(this.database.connection, CHANNEL_MESSAGES_OF_TURNS_SQL).all(
          JSON.stringify(turnIds),
          channelId,
          afterSequence,
        ),
      ),
    );
  }

  #readableMessages(channelId: string, rows: readonly DynamicRecord[]): ChannelMessage[] {
    return rows.flatMap((row) => {
      const message = readableChannelMessage(this.#reportedUnreadable, this.#unreadableChannels, channelId, row);
      return message ? [message] : [];
    });
  }

  #messagesWhere(
    channelId: string,
    condition: string,
    parameters: readonly (string | number)[],
    limit = -1,
  ): ChannelMessage[] {
    return this.#readableMessages(
      channelId,
      databaseRows(
        cachedStatement(
          this.database.connection,
          `SELECT message_id, message_json FROM projection_channel_messages WHERE channel_id = ? AND ${condition} AND ${SHOWN_MESSAGE_SQL} ORDER BY sequence, message_id LIMIT ?`,
        ).all(channelId, ...parameters, limit),
      ),
    );
  }

  runningSubagentCards(channelId: string): ChannelMessage[] {
    const ids = databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT message_id FROM projection_channel_messages
          WHERE channel_id = ? AND message_id IN (
            SELECT message_id FROM projection_channel_messages WHERE channel_id = ? AND instr(message_id, ':subagents') > 0
          ) AND instr(message_json, '"status":"running"') > 0`,
      ).all(channelId, channelId),
    ).map((row) => requiredStringColumn(row, "message_id"));
    return this.messagesById(channelId, ids);
  }

  message(channelId: string, messageId: string): ChannelMessage | null {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        `SELECT message_id, message_json FROM projection_channel_messages WHERE channel_id = ? AND message_id = ? AND ${SHOWN_MESSAGE_SQL}`,
      ).get(channelId, messageId),
    );
    return row
      ? (readableChannelMessage(this.#reportedUnreadable, this.#unreadableChannels, channelId, row) ?? null)
      : null;
  }

  alreadyStored(channelId: string, message: ChannelMessage): boolean {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        "SELECT sequence, message_json FROM projection_channel_messages WHERE channel_id = ? AND message_id = ?",
      ).get(channelId, message.id),
    );
    return row?.message_json === JSON.stringify({ ...message, sequence: row?.sequence });
  }

  messagesById(channelId: string, messageIds: readonly string[]): ChannelMessage[] {
    if (!messageIds.length) return [];
    return this.#readableMessages(
      channelId,
      databaseRows(
        cachedStatement(
          this.database.connection,
          `SELECT message_id, message_json FROM projection_channel_messages
          WHERE channel_id = ? AND message_id IN (SELECT value FROM json_each(?)) AND ${SHOWN_MESSAGE_SQL}`,
        ).all(channelId, JSON.stringify(messageIds)),
      ),
    );
  }

  task(channelId: string, taskId: string): ChannelTask | null {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        "SELECT task_json FROM projection_channel_tasks WHERE channel_id = ? AND task_id = ?",
      ).get(channelId, taskId),
    );
    if (!row) return null;
    const value = JSON.parse(requiredStringColumn(row, "task_json"));
    if (!isChannelTask(value)) throw new Error("Invalid stored channel task.");
    return value;
  }

  taskById(taskId: string): ChannelTask | null {
    const row = databaseRow(
      cachedStatement(this.database.connection, "SELECT task_json FROM projection_channel_tasks WHERE task_id = ?").get(
        taskId,
      ),
    );
    if (!row) return null;
    const value = JSON.parse(requiredStringColumn(row, "task_json"));
    if (!isChannelTask(value)) throw new Error("Invalid stored channel task.");
    return value;
  }

  tasks(channelId: string): ChannelTask[] {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        "SELECT task_json FROM projection_channel_tasks WHERE channel_id = ? ORDER BY rowid",
      ).all(channelId),
    ).map((row) => decodeChannelTask(requiredStringColumn(row, "task_json")));
  }

  tasksById(channelId: string, taskIds: readonly string[]): ChannelTask[] {
    if (!taskIds.length) return [];
    return databaseRows(
      cachedStatement(this.database.connection, TASKS_BY_ID_SQL).all(JSON.stringify(taskIds), channelId),
    ).map((row) => decodeChannelTask(requiredStringColumn(row, "task_json")));
  }

  tasksInStates(channelId: string, states: readonly ChannelTask["state"][]): ChannelTask[] {
    if (!states.length) return [];
    return databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT task_json FROM projection_channel_tasks INDEXED BY channel_tasks_state
          WHERE channel_id = ? AND json_extract(task_json, '$.state') IN (${states.map(() => "?").join(", ")})
          ORDER BY rowid`,
      ).all(channelId, ...states),
    ).map((row) => {
      const value = JSON.parse(requiredStringColumn(row, "task_json"));
      if (!isChannelTask(value)) throw new Error("Invalid stored channel task.");
      return value;
    });
  }

  assignments(channelId: string): ChannelAssignment[] {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        "SELECT assignment_json FROM projection_channel_assignments WHERE channel_id = ? ORDER BY rowid",
      ).all(channelId),
    ).map((row) => decodeAssignment(JSON.parse(requiredStringColumn(row, "assignment_json"))));
  }

  agentAssignments(channelId: string, agentId: string): ChannelAssignment[] {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT assignment_json FROM projection_channel_assignments
          WHERE channel_id = ? AND json_extract(assignment_json, '$.agentId') = ? ORDER BY rowid`,
      ).all(channelId, agentId),
    ).map((row) => decodeAssignment(JSON.parse(requiredStringColumn(row, "assignment_json"))));
  }

  turnAssignment(channelId: string, agentId: string, turnId: string): ChannelAssignment | null {
    const keeps = this.#keepsCounts();
    const key = JSON.stringify([agentId, turnId]);
    const known = keeps ? this.#turnAssignments.get(channelId)?.get(key) : undefined;
    if (known !== undefined) return known;
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        `SELECT assignment_json FROM projection_channel_assignments
          WHERE channel_id = ? AND json_extract(assignment_json, '$.turnId') = ?
            AND json_extract(assignment_json, '$.agentId') = ? ORDER BY rowid LIMIT 1`,
      ).get(channelId, turnId, agentId),
    );
    const assignment = row ? decodeAssignment(JSON.parse(requiredStringColumn(row, "assignment_json"))) : null;
    if (keeps) {
      const turns = this.#turnAssignments.get(channelId) ?? new Map<string, ChannelAssignment | null>();
      this.#turnAssignments.set(channelId, turns.set(key, assignment));
    }
    return assignment;
  }

  assignment(channelId: string, assignmentId: string): ChannelAssignment | null {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        "SELECT assignment_json FROM projection_channel_assignments WHERE channel_id = ? AND assignment_id = ?",
      ).get(channelId, assignmentId),
    );
    return row ? decodeAssignment(JSON.parse(requiredStringColumn(row, "assignment_json"))) : null;
  }

  assignmentsInStates(channelId: string, states: readonly ChannelAssignment["state"][]): ChannelAssignment[] {
    if (!states.length) return [];
    return databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT assignment_json FROM projection_channel_assignments INDEXED BY channel_assignments_state
          WHERE channel_id = ? AND json_extract(assignment_json, '$.state') IN (${states.map(() => "?").join(", ")})
          ORDER BY rowid`,
      ).all(channelId, ...states),
    ).map((row) => decodeAssignment(JSON.parse(requiredStringColumn(row, "assignment_json"))));
  }

  latestAgentTurnAssignment(channelId: string, agentId: string): ChannelAssignment | null {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        `SELECT assignment_json FROM projection_channel_assignments
          WHERE channel_id = ? AND json_extract(assignment_json, '$.agentId') = ?
            AND json_extract(assignment_json, '$.turnId') IS NOT NULL
          ORDER BY rowid DESC LIMIT 1`,
      ).get(channelId, agentId),
    );
    return row ? decodeAssignment(JSON.parse(requiredStringColumn(row, "assignment_json"))) : null;
  }

  allAssignmentsInStates(states: readonly ChannelAssignment["state"][]): ChannelAssignment[] {
    if (!states.length) return [];
    return databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT assignments.assignment_json AS assignment_json
           FROM projection_channel_assignments AS assignments INDEXED BY channel_assignments_state
           JOIN projection_channels AS channels ON channels.channel_id = assignments.channel_id
          WHERE json_extract(assignments.assignment_json, '$.state') IN (${states.map(() => "?").join(", ")})
          ORDER BY channels.rowid, assignments.rowid`,
      ).all(...states),
    ).map((row) => decodeAssignment(JSON.parse(requiredStringColumn(row, "assignment_json"))));
  }

  channelIdsWithTaskInState(states: readonly ChannelTask["state"][]): string[] {
    if (!states.length) return [];
    const placeholders = states.map(() => "?").join(", ");
    return cachedStatement(
      this.database.connection,
      `SELECT DISTINCT channel_id FROM projection_channel_tasks WHERE json_extract(task_json, '$.state') IN (${placeholders})`,
    )
      .all(...states)
      .map((row) => requiredStringColumn(row, "channel_id"));
  }

  hasAssignmentInState(states: readonly ChannelAssignment["state"][]): boolean {
    if (!states.length) return false;
    const placeholders = states.map(() => "?").join(", ");
    return (
      cachedStatement(
        this.database.connection,
        `SELECT 1 FROM projection_channel_assignments WHERE json_extract(assignment_json, '$.state') IN (${placeholders}) LIMIT 1`,
      ).get(...states) !== undefined
    );
  }

  hasAgentAssignmentInState(agentId: string, states: readonly ChannelAssignment["state"][]): boolean {
    if (!states.length) return false;
    const placeholders = states.map(() => "?").join(", ");
    return (
      cachedStatement(
        this.database.connection,
        `SELECT 1 FROM projection_channel_assignments
          WHERE json_extract(assignment_json, '$.agentId') = ?
            AND json_extract(assignment_json, '$.state') IN (${placeholders}) LIMIT 1`,
      ).get(agentId, ...states) !== undefined
    );
  }

  agentWork(
    agentId: string,
    states: readonly ChannelAssignment["state"][],
  ): Array<{ assignment: ChannelAssignment; channel: Channel }> {
    if (!states.length) return [];
    const placeholders = states.map(() => "?").join(", ");
    const ranking = states.map((_, index) => `WHEN ? THEN ${index}`).join(" ");
    return databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT assignments.assignment_json AS assignment_json, channels.channel_json AS channel_json
           FROM projection_channel_assignments AS assignments
           JOIN projection_channels AS channels ON channels.channel_id = assignments.channel_id
          WHERE json_extract(assignments.assignment_json, '$.agentId') = ?
            AND json_extract(assignments.assignment_json, '$.state') IN (${placeholders})
            AND COALESCE(json_extract(channels.channel_json, '$.archived'), 0) = 0
          ORDER BY CASE json_extract(assignments.assignment_json, '$.state') ${ranking} END,
                   assignments.rowid`,
      ).all(agentId, ...states, ...states),
    )
      .map((row) => ({
        assignment: decodeAssignment(JSON.parse(requiredStringColumn(row, "assignment_json"))),
        channel: this.#withParentSettings(decodeChannel(JSON.parse(requiredStringColumn(row, "channel_json")))),
      }))
      .filter(({ channel }) => !channel.archived);
  }

  assignmentForDelivery(deliveryId: string): ChannelAssignment | null {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        "SELECT assignment_json FROM projection_channel_assignments WHERE delivery_id = ?",
      ).get(deliveryId),
    );
    return row ? decodeAssignment(JSON.parse(requiredStringColumn(row, "assignment_json"))) : null;
  }

  page(channelId: string, before?: number, limit = 100): ChannelPage {
    const page = this.pageWithoutExtent(channelId, before, limit);
    return page.olderCursor === null ? page : { ...page, ...this.olderExtent(channelId, page.olderCursor) };
  }

  shownPage(channelId: string, before?: number): ChannelPage {
    const page = this.pageWithoutTasks(channelId, before);
    const tasks =
      before === undefined
        ? this.#newestPageTasks(channelId, page.messages)
        : this.#shownTasks(channelId, page.messages);
    const extent = page.olderCursor === null ? {} : this.olderExtent(channelId, page.olderCursor);
    return { ...page, tasks, ...extent };
  }

  #newestPageTasks(channelId: string, messages: readonly ChannelMessage[]): ChannelTask[] {
    const keeps = this.#keepsCounts();
    const key = JSON.stringify(messages.map((message) => [message.id, message.taskId]));
    const known = keeps ? this.#newestTasks.get(channelId) : undefined;
    if (known?.messages === key) return [...known.tasks];
    const tasks = this.withSeenDependencies(channelId, this.#shownTasks(channelId, messages));
    if (keeps) this.#newestTasks.set(channelId, { messages: key, tasks });
    return [...tasks];
  }

  #shownTasks(channelId: string, messages: readonly ChannelMessage[]): ChannelTask[] {
    const keeps = this.#keepsCounts();
    if (!keeps) return this.#buildTaskIndexAndShownTasks(channelId, messages, false);
    const cachedIndex = this.#taskIndex.get(channelId);
    if (cachedIndex) return this.#shownTasksFromIndex(channelId, messages, cachedIndex);
    return this.#buildTaskIndexAndShownTasks(channelId, messages, true);
  }

  #shownTasksFromIndex(channelId: string, messages: readonly ChannelMessage[], index: ChannelTaskIndex): ChannelTask[] {
    const connection = this.database.connection;
    const byRowid = new Map<number, ChannelTask>();
    const byId = new Map<string, ChannelTask>();
    const openRootIds = new Set<string>();
    const addRows = (rows: readonly DynamicRecord[]): void => {
      for (const row of rows) {
        const rowid = requiredNumberColumn(row, "rowid");
        if (byRowid.has(rowid)) continue;
        const task = decodeChannelTask(requiredStringColumn(row, "task_json"));
        byRowid.set(rowid, task);
        byId.set(task.id, task);
      }
    };
    addRows(databaseRows(cachedStatement(connection, ACTIVE_TASKS_SQL).all(channelId)));
    for (const task of byId.values()) openRootIds.add(task.rootTaskId);
    const wantedIds = new Set<string>();
    for (const message of messages) {
      if (message.taskId && !byId.has(message.taskId)) wantedIds.add(message.taskId);
      const linked = index.byRequestMessageId.get(message.id);
      if (linked) for (const id of linked) if (!byId.has(id)) wantedIds.add(id);
    }
    for (const rootId of openRootIds) {
      const members = index.byRootTaskId.get(rootId);
      if (members) for (const id of members) if (!byId.has(id)) wantedIds.add(id);
    }
    for (const id of index.retryOrErrorIds) {
      if (!byId.has(id)) wantedIds.add(id);
      const rootId = index.byTaskId.get(id)?.rootTaskId;
      if (rootId && !byId.has(rootId)) wantedIds.add(rootId);
    }
    if (wantedIds.size > 0) {
      addRows(
        databaseRows(cachedStatement(connection, TASKS_BY_ID_SQL).all(JSON.stringify([...wantedIds]), channelId)),
      );
    }
    return [...byRowid.entries()].sort(([left], [right]) => left - right).map(([, task]) => task);
  }

  #buildTaskIndexAndShownTasks(
    channelId: string,
    messages: readonly ChannelMessage[],
    storeIndex: boolean,
  ): ChannelTask[] {
    const rows = databaseRows(
      cachedStatement(
        this.database.connection,
        "SELECT task_json FROM projection_channel_tasks WHERE channel_id = ? ORDER BY rowid",
      ).all(channelId),
    );
    const index = storeIndex ? createEmptyTaskIndex() : null;
    const parsed: Array<{
      value: DynamicRecord;
      id: string;
      requestMessageId: string;
      rootTaskId: string;
      retryOrError: boolean;
    }> = [];
    const openRootIds = new Set<string>();
    const retryOrErrorRoots = new Set<string>();
    for (const row of rows) {
      const value = JSON.parse(requiredStringColumn(row, "task_json"));
      if (
        !isDynamicRecord(value) ||
        !isString(value.id) ||
        !isString(value.requestMessageId) ||
        !isString(value.rootTaskId) ||
        !isString(value.state)
      )
        throw new Error("Invalid stored channel task.");
      const retryOrError = Boolean(value.retry || value.error);
      parsed.push({
        value,
        id: value.id,
        requestMessageId: value.requestMessageId,
        rootTaskId: value.rootTaskId,
        retryOrError,
      });
      if (index) upsertTaskIndexEntry(index, value.id, value.requestMessageId, value.rootTaskId, retryOrError);
      if (value.state !== "completed" && value.state !== "cancelled") openRootIds.add(value.rootTaskId);
      if (retryOrError) retryOrErrorRoots.add(value.rootTaskId);
    }
    if (index) {
      if (this.#taskIndex.size >= TASK_INDEX_CACHE_LIMIT) this.#taskIndex.clear();
      this.#taskIndex.set(channelId, index);
    }
    const messageTaskIds = new Set(messages.flatMap((message) => (message.taskId ? [message.taskId] : [])));
    const messageIds = new Set(messages.map((message) => message.id));
    const shown: ChannelTask[] = [];
    for (const entry of parsed) {
      if (
        openRootIds.has(entry.rootTaskId) ||
        messageTaskIds.has(entry.id) ||
        messageIds.has(entry.requestMessageId) ||
        entry.retryOrError ||
        retryOrErrorRoots.has(entry.id)
      ) {
        if (!isChannelTask(entry.value)) throw new Error("Invalid stored channel task.");
        shown.push(entry.value);
      }
    }
    return shown;
  }

  pageWithoutExtent(channelId: string, before?: number, limit = 100): ChannelPage {
    return { ...this.pageWithoutTasks(channelId, before, limit), tasks: this.tasks(channelId) };
  }

  latestMetaWindow(
    channelId: string,
    limit = 100,
    hiddenAgentIds: ReadonlySet<string> = new Set(),
  ): {
    channel: Channel;
    tasks: ChannelTask[];
    olderCursor: number | null;
    throughSequence: number;
    messageBytes: number;
    messageRefs: readonly { id: string; taskId: string | null }[];
  } | null {
    if (!this.#keepsCounts() || this.#unreadableChannels.has(channelId)) return null;
    const rows = databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT m.message_id, m.sequence,
                LENGTH(CAST(m.message_json AS BLOB)) AS bytes,
                json_extract(m.message_json, '$.taskId') AS task_id,
                json_extract(m.message_json, '$.author.kind') AS author_kind,
                json_extract(m.message_json, '$.author.id') AS author_id,
                COALESCE(c.sequence, 0) AS change_sequence
         FROM projection_channel_messages AS m
         LEFT JOIN sync_message_changes AS c
           ON c.scope = 'channel' AND c.owner_id = m.channel_id AND c.message_id = m.message_id
         WHERE m.channel_id = ? AND ${SHOWN_MESSAGE_SQL.replaceAll("message_json", "m.message_json")}
         ORDER BY m.sequence DESC, m.message_id DESC
         LIMIT ?`,
      ).all(channelId, limit + 1),
    );
    let validated = this.#validatedMessages.get(channelId);
    if (!validated) {
      validated = new Map();
      this.#validatedMessages.set(channelId, validated);
    }
    const unvalidatedIds: string[] = [];
    const expectedChanges = new Map<string, number>();
    for (const row of rows) {
      const messageId = requiredStringColumn(row, "message_id");
      const changeSequence = requiredNumberColumn(row, "change_sequence");
      if (validated.get(messageId) !== changeSequence) {
        unvalidatedIds.push(messageId);
        expectedChanges.set(messageId, changeSequence);
      }
    }
    if (unvalidatedIds.length > 0) {
      const checkRows = databaseRows(
        cachedStatement(
          this.database.connection,
          `SELECT message_id, message_json
           FROM projection_channel_messages
           WHERE channel_id = ? AND message_id IN (SELECT value FROM json_each(?))`,
        ).all(channelId, JSON.stringify(unvalidatedIds)),
      );
      if (checkRows.length !== unvalidatedIds.length) return null;
      for (const row of checkRows) {
        if (!readableChannelMessage(this.#reportedUnreadable, this.#unreadableChannels, channelId, row)) return null;
        const messageId = requiredStringColumn(row, "message_id");
        const changeSequence = expectedChanges.get(messageId);
        if (changeSequence !== undefined) validated.set(messageId, changeSequence);
      }
    }
    if (validated.size > limit * 4) {
      const active = new Map<string, number>();
      for (const row of rows) {
        const messageId = requiredStringColumn(row, "message_id");
        const changeSequence = validated.get(messageId);
        if (changeSequence !== undefined) active.set(messageId, changeSequence);
      }
      this.#validatedMessages.set(channelId, active);
    }
    const hasOlder = rows.length > limit;
    const kept = hasOlder ? rows.slice(0, limit) : rows;
    let messageBytes = 0;
    const messageRefs: { id: string; taskId: string | null }[] = [];
    for (const row of kept) {
      if (
        hiddenAgentIds.size > 0 &&
        optionalStringColumn(row, "author_kind") === "agent" &&
        hiddenAgentIds.has(optionalStringColumn(row, "author_id") ?? "")
      )
        continue;
      messageBytes += requiredNumberColumn(row, "bytes");
      messageRefs.push({
        id: requiredStringColumn(row, "message_id"),
        taskId: optionalStringColumn(row, "task_id"),
      });
    }
    const oldest = kept[kept.length - 1];
    const newest = kept[0];
    return {
      channel: this.get(channelId),
      tasks: this.tasks(channelId),
      olderCursor: hasOlder && oldest ? requiredNumberColumn(oldest, "sequence") : null,
      throughSequence: newest ? requiredNumberColumn(newest, "sequence") : 0,
      messageBytes,
      messageRefs,
    };
  }

  pageWithoutTasks(channelId: string, before?: number, limit = 100): Omit<ChannelPage, "tasks"> {
    const messages = this.messages(channelId, before, limit + 1);
    const hasOlder = messages.length > limit;
    if (hasOlder) messages.shift();
    return {
      channel: this.get(channelId),
      messages,
      olderCursor: hasOlder ? (messages[0]?.sequence ?? null) : null,
      throughSequence: this.latestSequence(channelId),
    };
  }

  private latestSequence(channelId: string): number {
    return this.#storedMessages(channelId, Number.MAX_SAFE_INTEGER, 1)[0]?.sequence ?? 0;
  }

  private storedSequence(channelId: string): number {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        "SELECT MAX(sequence) AS sequence FROM projection_channel_messages WHERE channel_id = ?",
      ).get(channelId),
    );
    return row && typeof row.sequence === "number" ? row.sequence : 0;
  }

  withSeenDependencies(channelId: string, tasks: ChannelTask[]): ChannelTask[] {
    const waitingTasks = tasks.filter((task) => task.state === "waiting" && task.dependencies.length > 0);
    if (waitingTasks.length === 0) return tasks;
    const waitingIds = new Set<string>();
    const relevantIds = new Set<string>();
    for (const task of waitingTasks) {
      waitingIds.add(task.id);
      relevantIds.add(task.id);
      for (const id of task.dependencies) relevantIds.add(id);
    }
    const rows = databaseRows(
      cachedStatement(this.database.connection, SEEN_DEPENDENCY_ASSIGNMENTS_SQL).all(
        channelId,
        JSON.stringify([...relevantIds]),
      ),
    );
    const started = new Map<string, number>();
    const readAt = new Map<string, Map<string, number>>();
    rows.forEach((row, order) => {
      const taskId = requiredStringColumn(row, "task_id");
      started.set(taskId, order);
      if (!waitingIds.has(taskId)) return;
      const awaited = parsedJsonColumn(
        row.awaited_task_ids,
        (decoded) => (Array.isArray(decoded) && decoded.every(isString) ? decoded : []),
        [],
      );
      if (awaited.length === 0) return;
      const read = readAt.get(taskId) ?? new Map<string, number>();
      for (const id of awaited) read.set(id, order);
      readAt.set(taskId, read);
    });
    return tasks.map((task) => {
      if (task.state !== "waiting" || task.dependencies.length === 0) return task;
      const seenDependencies = task.dependencies.filter((id) => {
        const at = readAt.get(task.id)?.get(id);
        return at !== undefined && (started.get(id) ?? -1) < at;
      });
      return seenDependencies.length ? { ...task, seenDependencies } : task;
    });
  }

  olderExtent(channelId: string, before: number): { olderCount: number; oldestAt?: string } {
    const connection = this.database.connection;
    const sequenceRow = connection.isTransaction
      ? undefined
      : databaseRow(cachedStatement(connection, CHANNEL_CHANGE_SEQUENCE_SQL).get(channelId));
    const sequence = sequenceRow ? optionalNumberColumn(sequenceRow, "sequence") : null;
    if (sequence === null || !this.#nearerNewest(channelId, before)) {
      return this.#olderExtentFromStart(channelId, before);
    }
    const newerRow = databaseRow(cachedStatement(connection, NEWER_SHOWN_COUNT_SQL).get(channelId, before));
    const newer = newerRow ? requiredNumberColumn(newerRow, "newer_count") : 0;
    const known = this.#shownExtents.get(channelId);
    if (known && known.sequence === sequence) {
      return {
        olderCount: Math.max(known.shownCount - newer, 0),
        ...(known.oldestAt ? { oldestAt: known.oldestAt } : {}),
      };
    }
    const extent = this.#olderExtentFromStart(channelId, before);
    if (this.#shownExtents.size >= SHOWN_EXTENT_CACHE_LIMIT) this.#shownExtents.clear();
    this.#shownExtents.set(channelId, {
      sequence,
      shownCount: extent.olderCount + newer,
      oldestAt: extent.oldestAt ?? null,
    });
    return extent;
  }

  #olderExtentFromStart(channelId: string, before: number): { olderCount: number; oldestAt?: string } {
    const row = databaseRow(
      cachedStatement(this.database.connection, OLDER_EXTENT_FROM_START_SQL).get(channelId, channelId, before),
    );
    const oldestAt = row ? optionalStringColumn(row, "oldest_at") : null;
    return { olderCount: row ? requiredNumberColumn(row, "older_count") : 0, ...(oldestAt ? { oldestAt } : {}) };
  }

  #nearerNewest(channelId: string, before: number): boolean {
    const row = databaseRow(cachedStatement(this.database.connection, SEQUENCE_RANGE_SQL).get(channelId, channelId));
    const first = row ? optionalNumberColumn(row, "first_sequence") : null;
    const last = row ? optionalNumberColumn(row, "last_sequence") : null;
    return first !== null && last !== null && last - before < before - first;
  }

  commit(operationId: string, change: ChannelChange, written?: (db: DatabaseSync, sequence: number) => void): Channel {
    const commandId = `channels:${operationId}`;
    const previous = this.database.commandResult(commandId);
    if (previous !== undefined) return this.#withParentSettings(decodeChannel(previous));
    if (!change.tasks.every(isChannelTask)) throw new Error("Invalid channel task.");
    const channel = { ...withBrowserMember(change.channel), revision: change.channel.revision + 1 };
    const deleted = cachedStatement(
      this.database.connection,
      "SELECT 1 FROM projection_channel_messages WHERE channel_id = ? AND message_id = ? AND json_extract(message_json, '$.deleted') = 1",
    );
    const messages = change.messages.filter(
      (message) => isDeletedChannelMessage(message) || deleted.get(channel.id, message.id) === undefined,
    );
    const payload = { ...change, channel: this.#ownSettings(channel), messages };
    const committed = this.database.dispatch(
      commandId,
      [{ aggregateType: "channel", aggregateId: channel.id, eventType: "channel.changed", payload }],
      (db, sequences) => {
        this.#projectKeepingSummary(db, payload);
        const sequence = sequences[0];
        if (
          sequence !== undefined &&
          payload.messages.length === 0 &&
          payload.tasks.length === 0 &&
          payload.assignments.length === 0
        ) {
          cachedStatement(
            db,
            `DELETE FROM orchestration_events
             WHERE aggregate_type = 'channel'
               AND aggregate_id = ?
               AND event_type = 'channel.changed'
               AND sequence < ?
               AND sequence > (
                 SELECT MIN(sequence) FROM orchestration_events
                 WHERE aggregate_type = 'channel'
                   AND aggregate_id = ?
                   AND event_type = 'channel.changed'
               )
               AND json_array_length(payload_json, '$.messages') = 0
               AND json_array_length(payload_json, '$.tasks') = 0
               AND json_array_length(payload_json, '$.assignments') = 0`,
          ).run(channel.id, sequence, channel.id);
        }
        if (written && sequence !== undefined) written(db, sequence);
        return channel;
      },
    );
    if (payload.tasks.length > 0) {
      if (this.database.connection.isTransaction) {
        this.#taskIndex.delete(channel.id);
      } else {
        const index = this.#taskIndex.get(channel.id);
        if (index) for (const task of payload.tasks) upsertTaskIndex(index, task);
      }
    }
    return committed;
  }

  captureMessage(channel: Channel, message: ChannelMessage): Channel {
    const operationPrefix = `capture:${channel.id}:${JSON.stringify(message.id)}:`;
    const commandPrefix = `channels:${operationPrefix}`;
    return this.commit(
      `${operationPrefix}${randomUUID()}`,
      { channel, messages: [message], tasks: [], assignments: [] },
      (db, sequence) => {
        const match = "command_id > ? AND command_id < ?";
        const range = [commandPrefix, `${commandPrefix}\uffff`] as const;
        const superseded = databaseRows(
          cachedStatement(
            db,
            `DELETE FROM orchestration_events WHERE ${match} AND sequence < ?
               AND sequence > (SELECT MIN(sequence) FROM orchestration_events WHERE ${match})
             RETURNING command_id`,
          ).all(...range, sequence, ...range),
        ).map((row) => requiredStringColumn(row, "command_id"));
        deleteReceiptsOf(db, superseded);
      },
    );
  }

  deleteMessage(channel: Channel, entry: ChannelMessage): Channel {
    const deleted = deletedChannelMessage(entry);
    const updated = { ...channel, revision: channel.revision + 1 };
    const payload: ChannelChange = {
      channel: this.#ownSettings(updated),
      messages: [deleted],
      tasks: [],
      assignments: [],
    };
    return this.database.dispatch(
      `channels:message-deleted:${channel.id}:${entry.id}:${randomUUID()}`,
      [{ aggregateType: "channel", aggregateId: channel.id, eventType: "channel.changed", payload }],
      (db) => {
        this.#projectKeepingSummary(db, payload);
        const events = databaseRows(
          db
            .prepare(
              "SELECT sequence, payload_json FROM orchestration_events WHERE aggregate_type = 'channel' AND aggregate_id = ? AND event_type = 'channel.changed' AND instr(payload_json, ?) > 0",
            )
            .all(channel.id, JSON.stringify(entry.id)),
        );
        const update = db.prepare("UPDATE orchestration_events SET payload_json = ? WHERE sequence = ?");
        for (const event of events) {
          const value = JSON.parse(requiredStringColumn(event, "payload_json"));
          if (!isDynamicRecord(value) || !Array.isArray(value.messages)) continue;
          let changed = false;
          const messages = value.messages.map((item: unknown) => {
            const stored = repairedChannelMessage(item);
            if (!stored || stored.id !== entry.id || isDeletedChannelMessage(stored)) return item;
            changed = true;
            return { ...deleted, sequence: stored.sequence };
          });
          if (changed) update.run(JSON.stringify({ ...value, messages }), requiredNumberColumn(event, "sequence"));
        }
        return updated;
      },
    );
  }

  messagesBefore(
    channelId: string,
    before: string,
    after: number,
  ): { messages: Array<{ id: string; taskId: string | null }>; next: number | null } {
    const started = performance.now();
    const messages: Array<{ id: string; taskId: string | null }> = [];
    for (const value of this.database.connection
      .prepare(
        `SELECT sequence, message_id, json_extract(message_json, '$.taskId') AS task_id,
                ${SHOWN_MESSAGE_SQL} AND json_extract(message_json, '$.message.status') IS NOT 'streaming'
                  AND json_extract(message_json, '$.message.createdAt') < ? AS expired
         FROM projection_channel_messages WHERE channel_id = ? AND sequence > ? ORDER BY sequence`,
      )
      .iterate(before, channelId, after)) {
      const row = databaseRow(value);
      if (!row) continue;
      if (row.expired === 1)
        messages.push({ id: requiredStringColumn(row, "message_id"), taskId: optionalStringColumn(row, "task_id") });
      if (messages.length >= EXPIRY_PAGE || performance.now() - started >= EXPIRY_PAGE_MILLISECONDS)
        return { messages, next: requiredNumberColumn(row, "sequence") };
    }
    return { messages, next: null };
  }

  expireMessages(channelId: string, messageIds: readonly string[]): string[] {
    const read = this.database.connection.prepare(
      "SELECT message_json FROM projection_channel_messages WHERE channel_id = ? AND message_id = ?",
    );
    const removed = messageIds.flatMap((id) => {
      const row = databaseRow(read.get(channelId, id));
      const entry = row ? repairedChannelMessage(JSON.parse(requiredStringColumn(row, "message_json"))) : undefined;
      return entry ? [{ id, tombstone: JSON.stringify(deletedChannelMessage(entry)) }] : [];
    });
    if (removed.length === 0) return [];
    const channel = this.get(channelId);
    const updated = { ...channel, revision: channel.revision + 1 };
    const change: ChannelChange = {
      channel: this.#ownSettings(updated),
      messages: [],
      tasks: [],
      assignments: [],
    };
    this.database.dispatch(
      `channels:messages-expired:${channelId}:${randomUUID()}`,
      [{ aggregateType: "channel", aggregateId: channelId, eventType: "channel.changed", payload: change }],
      (db) => {
        this.project(db, change);
        const write = db.prepare(
          "UPDATE projection_channel_messages SET message_json = ? WHERE channel_id = ? AND message_id = ?",
        );
        for (const { id, tombstone } of removed) write.run(tombstone, channelId, id);
        return updated;
      },
    );
    return removed.map(({ id }) => id);
  }

  deleteHistory(channel: Channel): boolean {
    const throughSequence = this.storedSequence(channel.id);
    if (throughSequence === 0) return false;
    const updated = { ...channel, revision: channel.revision + 1 };
    const change: ChannelChange = {
      channel: this.#ownSettings(updated),
      messages: [],
      tasks: [],
      assignments: [],
    };
    const summary = { version: this.summary(channel.id).version + 1, throughSequence, text: "" };
    this.database.dispatch(
      `channels:history-deleted:${channel.id}:${randomUUID()}`,
      [
        { aggregateType: "channel", aggregateId: channel.id, eventType: "channel.changed", payload: change },
        { aggregateType: "channel", aggregateId: channel.id, eventType: "channel.summarized", payload: summary },
      ],
      (tx, sequences) => {
        this.project(tx, change);
        const ids = databaseRows(
          tx
            .prepare(`SELECT message_id FROM projection_channel_messages WHERE channel_id = ? AND ${SHOWN_MESSAGE_SQL}`)
            .all(channel.id),
        ).map((row) => requiredStringColumn(row, "message_id"));
        const readMessage = tx.prepare(
          "SELECT message_json FROM projection_channel_messages WHERE channel_id = ? AND message_id = ?",
        );
        const writeMessage = tx.prepare(
          "UPDATE projection_channel_messages SET message_json = ? WHERE channel_id = ? AND message_id = ?",
        );
        for (const id of ids) {
          const row = databaseRow(readMessage.get(channel.id, id));
          const entry = row ? repairedChannelMessage(JSON.parse(requiredStringColumn(row, "message_json"))) : undefined;
          if (entry) writeMessage.run(JSON.stringify(deletedChannelMessage(entry)), channel.id, id);
        }
        tx.prepare(
          "INSERT INTO projection_channel_summaries VALUES (?, ?, ?, ?) ON CONFLICT(channel_id) DO UPDATE SET version = excluded.version, through_sequence = excluded.through_sequence, text = excluded.text",
        ).run(channel.id, summary.version, summary.throughSequence, summary.text);
        const own = new Set(sequences);
        const events = databaseRows(
          tx
            .prepare(
              "SELECT sequence FROM orchestration_events WHERE aggregate_type = 'channel' AND aggregate_id = ? AND event_type IN ('channel.changed', 'channel.summarized')",
            )
            .all(channel.id),
        )
          .map((row) => requiredNumberColumn(row, "sequence"))
          .filter((sequence) => !own.has(sequence));
        const readEvent = tx.prepare("SELECT event_type, payload_json FROM orchestration_events WHERE sequence = ?");
        const writeEvent = tx.prepare("UPDATE orchestration_events SET payload_json = ? WHERE sequence = ?");
        for (const sequence of events) {
          const row = databaseRow(readEvent.get(sequence));
          const value = row ? JSON.parse(requiredStringColumn(row, "payload_json")) : null;
          if (!row || !isDynamicRecord(value)) continue;
          if (row.event_type === "channel.summarized") {
            if (isString(value.text) && value.text) writeEvent.run(JSON.stringify({ ...value, text: "" }), sequence);
            continue;
          }
          if (!Array.isArray(value.messages)) continue;
          let changed = false;
          const messages = value.messages.map((item: unknown) => {
            const stored = repairedChannelMessage(item);
            if (!stored || isDeletedChannelMessage(stored)) return item;
            changed = true;
            return deletedChannelMessage(stored);
          });
          if (changed) writeEvent.run(JSON.stringify({ ...value, messages }), sequence);
        }
        return updated;
      },
    );
    return true;
  }

  #projectKeepingSummary(db: DatabaseSync, change: ChannelChange): void {
    const changedSequence = this.project(db, change);
    if (changedSequence === null) return;
    const { version } = this.summary(change.channel.id);
    const kept = this.#summaryBefore(change.channel.id, changedSequence, version - 1);
    if (kept) this.saveSummary(change.channel.id, { ...kept, version });
  }

  #summaryBefore(channelId: string, changedSequence: number, newestVersion: number): ChannelHistorySummary | null {
    const contextReset = this.contextResetSequence(channelId);
    if (changedSequence <= contextReset) return null;
    const read = cachedStatement(
      this.database.connection,
      "SELECT json_extract(payload_json, '$.throughSequence') AS through_sequence, json_extract(payload_json, '$.text') AS text FROM orchestration_events WHERE command_id = ? AND event_type = 'channel.summarized'",
    );
    for (let version = newestVersion; version > 0; version--) {
      const row = databaseRow(read.get(summaryCommandId(channelId, version)));
      if (!row) return null;
      const throughSequence = requiredNumberColumn(row, "through_sequence");
      if (throughSequence >= changedSequence) continue;
      const text = requiredStringColumn(row, "text");
      return text && throughSequence > contextReset ? { version, throughSequence, text } : null;
    }
    return null;
  }

  #hasThroughSequenceAtOrAfter(db: DatabaseSync, channelId: string, sequence: number): boolean {
    return (
      cachedStatement(
        db,
        `SELECT 1 FROM projection_channel_summaries WHERE channel_id = ? AND through_sequence >= ?
         UNION ALL
         SELECT 1 FROM projection_channel_contexts WHERE channel_id = ? AND through_sequence >= ?
         LIMIT 1`,
      ).get(channelId, sequence, channelId, sequence) !== undefined
    );
  }

  private project(db: DatabaseSync, change: ChannelChange): number | null {
    let changedSequence: number | null = null;
    let summaryReset = false;
    this.#forgetCounts(change.channel.id);
    if (change.tasks.length || change.assignments.length) this.#forgetWork(change.channel.id);
    this.#replaceMemberFolders(
      db,
      change.channel.id,
      memberFolderSource(
        change.channel.folders,
        change.channel.members.map((member) => member.agentId),
        change.channel.archived === true,
      ),
    );
    cachedStatement(
      db,
      "INSERT INTO projection_channels VALUES (?, ?) ON CONFLICT(channel_id) DO UPDATE SET channel_json = excluded.channel_json",
    ).run(change.channel.id, JSON.stringify(change.channel));
    for (const message of change.messages) {
      const existing = databaseRow(
        cachedStatement(
          db,
          "SELECT sequence, message_json, json_extract(message_json, '$.message.status') AS status, json_extract(message_json, '$.deleted') AS deleted FROM projection_channel_messages WHERE channel_id = ? AND message_id = ?",
        ).get(change.channel.id, message.id),
      );
      if (existing?.deleted === 1 && !isDeletedChannelMessage(message)) continue;
      let assigned: number;
      if (existing) {
        assigned = requiredNumberColumn(existing, "sequence");
      } else {
        const last = databaseRow(
          cachedStatement(
            db,
            "SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM projection_channel_messages WHERE channel_id = ?",
          ).get(change.channel.id),
        );
        assigned = last ? requiredNumberColumn(last, "next") : 1;
      }
      cachedStatement(
        db,
        "INSERT INTO projection_channel_messages VALUES (?, ?, ?, ?) ON CONFLICT(channel_id, message_id) DO UPDATE SET message_json = excluded.message_json",
      ).run(change.channel.id, message.id, assigned, JSON.stringify({ ...message, sequence: assigned }));
      if (
        existing &&
        (existing.status !== "streaming" ||
          summaryReset ||
          this.#hasThroughSequenceAtOrAfter(db, change.channel.id, assigned))
      ) {
        const before = JSON.parse(requiredStringColumn(existing, "message_json"));
        if (!isChannelMessage(before) || changesModelContent(before, message)) {
          if (existing.status !== "streaming")
            this.#completedMessageChanges.set(change.channel.id, this.completedMessageChanges(change.channel.id) + 1);
          changedSequence = Math.min(changedSequence ?? assigned, assigned);
          const reset = cachedStatement(
            db,
            "UPDATE projection_channel_summaries SET version = version + 1, through_sequence = 0, text = '' WHERE channel_id = ? AND through_sequence >= ?",
          ).run(change.channel.id, assigned);
          summaryReset ||= Number(reset.changes) > 0;
          cachedStatement(
            db,
            "UPDATE projection_channel_contexts SET through_sequence = 0, summary_version = 0 WHERE channel_id = ? AND through_sequence >= ?",
          ).run(change.channel.id, assigned);
        }
      }
    }
    for (const task of change.tasks)
      cachedStatement(
        db,
        "INSERT INTO projection_channel_tasks VALUES (?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET task_json = excluded.task_json",
      ).run(task.id, change.channel.id, JSON.stringify(task));
    for (const assignment of change.assignments)
      cachedStatement(
        db,
        "INSERT INTO projection_channel_assignments VALUES (?, ?, ?, ?, ?) ON CONFLICT(assignment_id) DO UPDATE SET delivery_id = excluded.delivery_id, assignment_json = excluded.assignment_json",
      ).run(assignment.id, change.channel.id, assignment.taskId, assignment.deliveryId, JSON.stringify(assignment));
    return summaryReset ? changedSequence : null;
  }

  update(
    channel: Channel,
    changes: Partial<Omit<ChannelChange, "channel">> = {},
    operationId: string = randomUUID(),
  ): Channel {
    return this.commit(operationId, { channel, messages: [], tasks: [], assignments: [], ...changes });
  }

  context(channelId: string, agentId: string): ChannelContext {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        `SELECT contexts.*, threads.thread_id IS NOT NULL AS has_thread FROM projection_channel_contexts AS contexts
         LEFT JOIN projection_threads AS threads ON threads.thread_id = contexts.thread_id
         WHERE contexts.channel_id = ? AND contexts.agent_id = ?`,
      ).get(channelId, agentId),
    );
    if (row?.has_thread)
      return {
        threadId: requiredStringColumn(row, "thread_id"),
        sessionId: isString(row.session_id) ? row.session_id : null,
        throughSequence: requiredNumberColumn(row, "through_sequence"),
        summaryVersion: requiredNumberColumn(row, "summary_version"),
      };
    const commandId = `channel-context:${channelId}:${agentId}`;
    const saved = row ? { threadId: row.thread_id } : this.database.commandResult(commandId);
    let savedThreadId = isDynamicRecord(saved) && isString(saved.threadId) ? saved.threadId : null;
    if (
      savedThreadId &&
      this.database.connection.prepare("SELECT 1 FROM projection_agents WHERE thread_id = ?").get(savedThreadId)
    ) {
      this.database.deleteEventsAndReceipt(commandId);
      savedThreadId = null;
    }
    const threadId = savedThreadId ?? `openbot-thread-${randomUUID()}`;
    if (savedThreadId)
      logger.warn("The saved records of a channel conversation are missing. OpenBot restores them.", {
        channelId,
        agentId,
      });
    return this.database.dispatch(
      savedThreadId ? `channel-context-restored:${randomUUID()}` : commandId,
      savedThreadId
        ? []
        : [
            {
              aggregateType: "channel",
              aggregateId: channelId,
              eventType: "channel.context-created",
              payload: { agentId, threadId },
            },
          ],
      (db, sequences) => {
        const now = new Date().toISOString();
        db.prepare("INSERT OR IGNORE INTO projection_threads VALUES (?, ?, ?, NULL, ?, ?, ?)").run(
          threadId,
          agentId,
          this.get(channelId).name,
          now,
          now,
          sequences[0] ?? 0,
        );
        db.prepare(
          `INSERT INTO projection_channel_contexts(channel_id, agent_id, thread_id) VALUES (?, ?, ?)
           ON CONFLICT(channel_id, agent_id) DO UPDATE
           SET thread_id = excluded.thread_id, session_id = NULL, through_sequence = 0, summary_version = 0`,
        ).run(channelId, agentId, threadId);
        return { threadId, sessionId: null, throughSequence: 0, summaryVersion: 0 };
      },
    );
  }

  executionThreads(): Array<{ id: string; threadId: string; channelId: string }> {
    return databaseRows(
      this.database.connection.prepare("SELECT channel_id, agent_id, thread_id FROM projection_channel_contexts").all(),
    ).map((row) => ({
      id: requiredStringColumn(row, "agent_id"),
      threadId: requiredStringColumn(row, "thread_id"),
      channelId: requiredStringColumn(row, "channel_id"),
    }));
  }

  contextThreads(channelId: string): string[] {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        "SELECT thread_id FROM projection_channel_contexts WHERE channel_id = ? ORDER BY agent_id",
      ).all(channelId),
    ).map((row) => requiredStringColumn(row, "thread_id"));
  }

  contexts(channelId: string): Array<{ agentId: string; threadId: string }> {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        "SELECT agent_id, thread_id FROM projection_channel_contexts WHERE channel_id = ? ORDER BY agent_id",
      ).all(channelId),
    ).map((row) => ({
      agentId: requiredStringColumn(row, "agent_id"),
      threadId: requiredStringColumn(row, "thread_id"),
    }));
  }

  contextResetSequence(channelId: string): number {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        `SELECT MAX(sequence) AS sequence FROM projection_channel_messages
           WHERE channel_id = ? AND message_id >= 'context-reset-' AND message_id < 'context-reset.' AND ${SHOWN_MESSAGE_SQL}
           AND json_extract(message_json, '$.message.itemType') = ?
           AND json_extract(message_json, '$.message.author') = 'system'
           AND json_extract(message_json, '$.message.source') = 'system'`,
      ).get(channelId, CONTEXT_RESET_ITEM_TYPE),
    );
    return row && typeof row.sequence === "number" ? row.sequence : 0;
  }

  contextThreadsForAgent(agentId: string): string[] {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        "SELECT thread_id FROM projection_channel_contexts WHERE agent_id = ? ORDER BY channel_id",
      ).all(agentId),
    ).map((row) => requiredStringColumn(row, "thread_id"));
  }

  clearAgentContexts(agentId: string): void {
    const threadIds = this.contextThreadsForAgent(agentId);
    if (threadIds.length === 0) return;
    this.database.dispatch(
      `channel-agent-contexts-cleared:${agentId}:${randomUUID()}`,
      [
        {
          aggregateType: "channel-agent",
          aggregateId: agentId,
          eventType: "channel.agent-contexts-cleared",
          payload: { threadIds },
        },
      ],
      (db, sequences) => {
        const now = new Date().toISOString();
        for (const threadId of threadIds) {
          const context = databaseRow(
            db.prepare("SELECT channel_id FROM projection_channel_contexts WHERE thread_id = ?").get(threadId),
          );
          const thread = databaseRow(
            db.prepare("SELECT title, created_at FROM projection_threads WHERE thread_id = ?").get(threadId),
          );
          if (!context || !thread) continue;
          deleteAggregateHistory(db, "thread", [threadId]);
          deleteThreadAttachments(db, threadId);
          db.prepare("DELETE FROM projection_channel_contexts WHERE thread_id = ?").run(threadId);
          db.prepare("DELETE FROM projection_threads WHERE thread_id = ?").run(threadId);
          db.prepare("INSERT INTO projection_threads VALUES (?, ?, ?, NULL, ?, ?, ?)").run(
            threadId,
            agentId,
            requiredStringColumn(thread, "title"),
            requiredStringColumn(thread, "created_at"),
            now,
            sequences[0] ?? 0,
          );
          db.prepare("INSERT INTO projection_channel_contexts(channel_id, agent_id, thread_id) VALUES (?, ?, ?)").run(
            requiredStringColumn(context, "channel_id"),
            agentId,
            threadId,
          );
        }
        return null;
      },
    );
  }

  allContextThreads(): string[] {
    return databaseRows(
      this.database.connection.prepare("SELECT thread_id FROM projection_channel_contexts").all(),
    ).map((row) => requiredStringColumn(row, "thread_id"));
  }

  delete(channelId: string): void {
    if (!this.exists(channelId)) throw new Error(sourceText("error.backend.channelNotFound"));
    const threadIds = this.contextThreads(channelId);
    this.database.dispatch(
      `channel-delete:${randomUUID()}`,
      [
        {
          aggregateType: "channel",
          aggregateId: channelId,
          eventType: "channel.deleted",
          payload: { threadIds },
        },
      ],
      (db) => {
        this.#forgetCounts(channelId);
        this.#forgetWork(channelId);
        this.#taskIndex.delete(channelId);
        this.#completedMessageChanges.delete(channelId);
        this.#unreadableChannels.delete(channelId);
        this.#validatedMessages.delete(channelId);
        this.#replaceMemberFolders(db, channelId, null);
        const memoryIds = databaseRows(
          db.prepare("SELECT memory_id FROM projection_channel_memories WHERE channel_id = ?").all(channelId),
        ).map((row) => requiredStringColumn(row, "memory_id"));
        const routineIds = channelRoutineIds(db, channelId);
        revokeRoutineWebhooks(db, "channel", routineIds, { forget: true });
        deleteAggregateHistory(db, "channel", [channelId]);
        deleteAggregateHistory(db, "channel-memory", memoryIds);
        deleteAggregateHistory(db, "channel-routine", routineIds);
        deleteAggregateHistory(db, "channel-routine-run", routineIds);
        if (routineIds.length) {
          const placeholders = routineIds.map(() => "?").join(", ");
          db.prepare(`DELETE FROM projection_channel_routine_triggers WHERE routine_id IN (${placeholders})`).run(
            ...routineIds,
          );
        }

        for (const table of [
          "projection_channel_contexts",
          "projection_channel_summaries",
          "projection_channel_reads",
          "projection_channel_assignments",
          "projection_channel_tasks",
          "projection_channel_messages",
          "projection_channel_routine_runs",
          "projection_channel_routines",
          "projection_channel_memories",
        ]) {
          db.prepare(`DELETE FROM ${table} WHERE channel_id = ?`).run(channelId);
        }
        db.prepare("DELETE FROM projection_channels WHERE channel_id = ?").run(channelId);

        for (const threadId of threadIds) {
          deleteAggregateHistory(db, "thread", [threadId]);
          deleteThreadAttachments(db, threadId);
          db.prepare("DELETE FROM projection_threads WHERE thread_id = ?").run(threadId);
        }
        return null;
      },
    );
  }

  channelForThread(threadId: string): string | null {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        "SELECT channel_id FROM projection_channel_contexts WHERE thread_id = ?",
      ).get(threadId),
    );
    return row ? requiredStringColumn(row, "channel_id") : null;
  }

  acceptContext(
    channelId: string,
    agentId: string,
    sessionId: string,
    throughSequence: number,
    summaryVersion: number,
  ): void {
    const current = databaseRow(
      this.database.connection
        .prepare(
          "SELECT session_id, through_sequence, summary_version FROM projection_channel_contexts WHERE channel_id = ? AND agent_id = ?",
        )
        .get(channelId, agentId),
    );
    if (
      current &&
      current.session_id === sessionId &&
      current.through_sequence === throughSequence &&
      current.summary_version === summaryVersion
    )
      return;
    this.database.dispatch(
      `channel-context-accepted:${randomUUID()}`,
      [
        {
          aggregateType: "channel",
          aggregateId: channelId,
          eventType: "channel.context-accepted",
          payload: { agentId, sessionId, throughSequence, summaryVersion },
        },
      ],
      (db) => {
        db.prepare(
          "UPDATE projection_channel_contexts SET session_id = ?, through_sequence = ?, summary_version = ? WHERE channel_id = ? AND agent_id = ?",
        ).run(sessionId, throughSequence, summaryVersion, channelId, agentId);
      },
    );
  }

  resetContextsForSession(sessionId: string): void {
    const rows = databaseRows(
      this.database.connection
        .prepare(
          "SELECT channel_id, agent_id FROM projection_channel_contexts WHERE session_id = ? AND through_sequence > 0",
        )
        .all(sessionId),
    );
    for (const row of rows)
      this.acceptContext(
        requiredStringColumn(row, "channel_id"),
        requiredStringColumn(row, "agent_id"),
        sessionId,
        0,
        0,
      );
  }

  summary(channelId: string): ChannelHistorySummary {
    const row = databaseRow(
      this.database.connection
        .prepare("SELECT * FROM projection_channel_summaries WHERE channel_id = ?")
        .get(channelId),
    );
    return row
      ? {
          version: requiredNumberColumn(row, "version"),
          throughSequence: requiredNumberColumn(row, "through_sequence"),
          text: requiredStringColumn(row, "text"),
        }
      : { version: 0, throughSequence: 0, text: "" };
  }

  saveSummary(channelId: string, summary: ChannelHistorySummary): void {
    this.database.dispatch(
      summaryCommandId(channelId, summary.version),
      [{ aggregateType: "channel", aggregateId: channelId, eventType: "channel.summarized", payload: summary }],
      (db) => {
        db.prepare(
          "INSERT INTO projection_channel_summaries VALUES (?, ?, ?, ?) ON CONFLICT(channel_id) DO UPDATE SET version = excluded.version, through_sequence = excluded.through_sequence, text = excluded.text",
        ).run(channelId, summary.version, summary.throughSequence, summary.text);
      },
    );
  }

  adoptReads(sourceMemberId: string, targetMemberId: string): void {
    if (sourceMemberId === targetMemberId) return;
    const rows = databaseRows(
      this.database.connection
        .prepare("SELECT channel_id, through_sequence FROM projection_channel_reads WHERE member_id = ?")
        .all(sourceMemberId),
    );
    for (const row of rows) {
      const channelId = requiredStringColumn(row, "channel_id");
      if (this.#hasReadCursor(channelId, targetMemberId)) continue;
      const throughSequence = requiredNumberColumn(row, "through_sequence");
      this.markRead(channelId, targetMemberId, throughSequence, `adopt:${sourceMemberId}:${channelId}`);
    }
  }

  markRead(channelId: string, memberId: string, requestedSequence: number, operationId: string): Channel {
    const throughSequence = Math.min(requestedSequence, this.storedSequence(channelId));
    const current = databaseRow(
      this.database.connection
        .prepare("SELECT through_sequence FROM projection_channel_reads WHERE channel_id = ? AND member_id = ?")
        .get(channelId, memberId),
    );
    const channel = this.get(channelId);
    if (current && throughSequence <= requiredNumberColumn(current, "through_sequence")) return channel;
    const retryReadsReceipt = requestedSequence > throughSequence;
    const answer = this.database.dispatch<Channel | null>(
      `channel-read:${memberId}:${operationId}`,
      [
        {
          aggregateType: "channel",
          aggregateId: channelId,
          eventType: "channel.read",
          payload: { memberId, throughSequence },
        },
      ],
      (db) => {
        this.#unreadCounts.delete(channelId);
        db.prepare(
          "INSERT INTO projection_channel_reads VALUES (?, ?, ?) ON CONFLICT(channel_id, member_id) DO UPDATE SET through_sequence = MAX(through_sequence, excluded.through_sequence)",
        ).run(channelId, memberId, throughSequence);
        return retryReadsReceipt ? channel : null;
      },
    );
    return answer ?? channel;
  }

  rebuild(channelId: string): void {
    const db = this.database.connection;
    this.#forgetCounts(channelId);
    this.#forgetWork(channelId);
    this.#taskIndex.delete(channelId);
    this.#unreadableChannels.delete(channelId);
    this.#validatedMessages.delete(channelId);
    withTransaction(db, () => {
      const events = databaseRows(
        db
          .prepare(
            "SELECT event_type, payload_json, occurred_at, sequence FROM orchestration_events WHERE aggregate_type = 'channel' AND aggregate_id = ? ORDER BY sequence",
          )
          .all(channelId),
      );
      for (const table of ["assignments", "tasks", "messages", "summaries", "reads", "contexts", "memories"])
        db.prepare(`DELETE FROM projection_channel_${table} WHERE channel_id = ?`).run(channelId);
      db.prepare("DELETE FROM projection_channels WHERE channel_id = ?").run(channelId);
      for (const event of events) {
        const value = JSON.parse(requiredStringColumn(event, "payload_json"));
        if (!isDynamicRecord(value)) throw new Error("Invalid channel event.");
        switch (event.event_type) {
          case "channel.changed": {
            if (
              !Array.isArray(value.messages) ||
              !value.messages.every(isChannelMessage) ||
              !Array.isArray(value.tasks) ||
              !value.tasks.every(isChannelTask) ||
              !Array.isArray(value.assignments)
            )
              throw new Error("Invalid channel change event.");
            this.project(db, {
              channel: decodeChannel(value.channel),
              messages: value.messages,
              tasks: value.tasks,
              assignments: value.assignments.map(decodeAssignment),
            });
            break;
          }
          case "channel.context-created": {
            if (!isString(value.agentId) || !isString(value.threadId))
              throw new Error("Invalid channel context event.");
            const now = requiredStringColumn(event, "occurred_at");
            db.prepare("INSERT OR IGNORE INTO projection_threads VALUES (?, ?, ?, NULL, ?, ?, ?)").run(
              value.threadId,
              value.agentId,
              this.get(channelId).name,
              now,
              now,
              requiredNumberColumn(event, "sequence"),
            );
            db.prepare("INSERT INTO projection_channel_contexts(channel_id, agent_id, thread_id) VALUES (?, ?, ?)").run(
              channelId,
              value.agentId,
              value.threadId,
            );
            break;
          }
          case "channel.context-accepted": {
            if (
              !isString(value.agentId) ||
              !isString(value.sessionId) ||
              typeof value.throughSequence !== "number" ||
              typeof value.summaryVersion !== "number"
            )
              throw new Error("Invalid context acceptance event.");
            db.prepare(
              "UPDATE projection_channel_contexts SET session_id = ?, through_sequence = ?, summary_version = ? WHERE channel_id = ? AND agent_id = ?",
            ).run(value.sessionId, value.throughSequence, value.summaryVersion, channelId, value.agentId);
            break;
          }
          case "channel.summarized": {
            if (!isString(value.text) || typeof value.version !== "number" || typeof value.throughSequence !== "number")
              throw new Error("Invalid channel summary event.");
            db.prepare("INSERT OR REPLACE INTO projection_channel_summaries VALUES (?, ?, ?, ?)").run(
              channelId,
              value.version,
              value.throughSequence,
              value.text,
            );
            break;
          }
          case "channel.read": {
            if (!isString(value.memberId) || typeof value.throughSequence !== "number")
              throw new Error("Invalid channel read event.");
            db.prepare(
              "INSERT INTO projection_channel_reads VALUES (?, ?, ?) ON CONFLICT(channel_id, member_id) DO UPDATE SET through_sequence = MAX(through_sequence, excluded.through_sequence)",
            ).run(channelId, value.memberId, value.throughSequence);
            break;
          }
          default:
            throw new Error("Unknown channel event.");
        }
      }
    });
  }

  #hasReadCursor(channelId: string, memberId: string): boolean {
    return (
      this.database.connection
        .prepare("SELECT 1 FROM projection_channel_reads WHERE channel_id = ? AND member_id = ?")
        .get(channelId, memberId) !== undefined
    );
  }
}

function summaryCommandId(channelId: string, version: number): string {
  return `channel-summary:${channelId}:${version}`;
}

function channelRoutineIds(db: DatabaseSync, channelId: string): string[] {
  const ids = new Set<string>();
  for (const row of databaseRows(
    db
      .prepare(
        `SELECT DISTINCT aggregate_id FROM orchestration_events
         WHERE aggregate_type = 'channel-routine' AND json_extract(payload_json, '$.ownerId') = ?`,
      )
      .all(channelId),
  )) {
    ids.add(requiredStringColumn(row, "aggregate_id"));
  }
  for (const table of ["projection_channel_routines", "projection_channel_routine_runs"]) {
    for (const row of databaseRows(
      db.prepare(`SELECT DISTINCT routine_id FROM ${table} WHERE channel_id = ?`).all(channelId),
    )) {
      ids.add(requiredStringColumn(row, "routine_id"));
    }
  }
  return [...ids];
}

export const CHANNEL_HANDOFF_AUTHOR_PREFIX = "agent:";

function authorAgentId({ kind, id }: Pick<ChannelMessage["author"], "kind" | "id">): string | null {
  if (kind === "agent") return id;
  return kind === "member" && id.startsWith(CHANNEL_HANDOFF_AUTHOR_PREFIX)
    ? id.slice(CHANNEL_HANDOFF_AUTHOR_PREFIX.length)
    : null;
}

function channelPreview(entry: ChannelMessage, names: ReadonlyMap<string, string>): ChannelPreview {
  return {
    authorName: names.get(authorAgentId(entry.author) ?? "") ?? entry.author.name,
    author: { kind: entry.author.kind, id: entry.author.id },
    status: entry.message.status,
    text: previewText(entry, names),
    at: entry.message.createdAt,
  };
}

export function channelRoutingText(action: ChannelRoutingConversationEventAction, name: string): string {
  return action === "assigned"
    ? sourceText("status.agent.channelAssignedTo", { name })
    : sourceText("status.agent.channelContinuedWith", { name });
}

function previewText({ message }: ChannelMessage, names: ReadonlyMap<string, string>): string {
  const routing = parseChannelRoutingConversationEventItemType(message.itemType);
  const routedName = routing && names.get(routing.agentId);
  if (routing && routedName) return channelRoutingText(routing.action, routedName).slice(0, CHANNEL_PREVIEW_LIMIT);
  const source = withCurrentAgentNames(message.text.substring(0, 16 * CHANNEL_PREVIEW_LIMIT), (id) => names.get(id));
  const summary = markdownPreviewText(source).slice(0, CHANNEL_PREVIEW_LIMIT);
  if (summary) return summary;
  if (message.questionPrompt) return "Asked a question";
  return message.attachments?.length ? "Sent an attachment" : "Sent a message";
}

function decodeAssignment(value: unknown): ChannelAssignment {
  if (
    !isDynamicRecord(value) ||
    !isString(value.id) ||
    !isString(value.channelId) ||
    !isString(value.taskId) ||
    !isString(value.agentId) ||
    !(value.pendingRevision === null || typeof value.pendingRevision === "number") ||
    !(value.pendingOutcome === null || isString(value.pendingOutcome)) ||
    !Array.isArray(value.awaitedTaskIds) ||
    !value.awaitedTaskIds.every(isString) ||
    typeof value.taskRevision !== "number" ||
    typeof value.throughSequence !== "number" ||
    typeof value.summaryVersion !== "number" ||
    !(value.deliveryId === null || isString(value.deliveryId)) ||
    !(value.turnId === null || isString(value.turnId)) ||
    !(
      value.state === "queued" ||
      value.state === "starting" ||
      value.state === "running" ||
      value.state === "completed" ||
      value.state === "failed" ||
      value.state === "interrupted"
    )
  )
    throw new Error("Invalid stored channel assignment.");
  return {
    id: value.id,
    channelId: value.channelId,
    taskId: value.taskId,
    agentId: value.agentId,
    taskRevision: value.taskRevision,
    requestMessageId: typeof value.requestMessageId === "string" ? value.requestMessageId : null,
    resources: Array.isArray(value.resources) && value.resources.every(isString) ? value.resources : ["host"],
    awaitedTaskIds: value.awaitedTaskIds,
    pendingRevision: value.pendingRevision,
    pendingOutcome: value.pendingOutcome,
    throughSequence: value.throughSequence,
    summaryVersion: value.summaryVersion,
    deliveryId: value.deliveryId,
    turnId: value.turnId,
    state: value.state,
    ...(Array.isArray(value.refusedMessageIds) && value.refusedMessageIds.every(isString)
      ? { refusedMessageIds: value.refusedMessageIds }
      : {}),
  };
}
