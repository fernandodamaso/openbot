import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { AGENT_MEMORY_CONTEXT_BUDGET_BYTES, essentialMemoryBytes } from "@openbot/contracts/agent-memory-context";
import {
  type AgentMemory,
  type AgentMemorySelection,
  type AgentMemorySelectionChange,
  type AgentMemorySelectionState,
  type ArchivedAgentMemory,
  DEFAULT_AGENT_MEMORY_LIMIT,
  type MemoryEntry,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Schema } from "effect";
import { initializeAgentMemorySelection } from "./agent-memory-selection";
import { databaseRow, databaseRows, requiredNumberColumn, requiredStringColumn } from "./database/database-rows";
import { cachedStatement } from "./database/statement-cache";
import {
  MemoryStore,
  type MemoryTables,
  memoryFromRow,
  memorySitesForHost,
  type SaveMemoryInput,
} from "./memory-store";
import type { OpenBotDatabase } from "./openbot-database";

const UNSPACED_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

function unindexedTermMatcher(term: string): { term: string; pattern: RegExp } {
  const unspaced = UNSPACED_SCRIPT.source;
  const edge = `${unspaced}|[^\\p{L}\\p{N}\\p{M}]`;
  const touchingUnspacedText = `(?<=${unspaced})${term}(?=${edge}|$)|(?<=${edge}|^)${term}(?=${unspaced})`;
  return { term, pattern: new RegExp(UNSPACED_SCRIPT.test(term) ? term : touchingUnspacedText, "iu") };
}

export class AgentMemorySelectionError extends Schema.TaggedError<AgentMemorySelectionError>()(
  "AgentMemorySelectionError",
  {
    code: Schema.Literals(["budget", "conflict", "user-controlled", "query", "missing", "full"]),
    message: Schema.String,
  },
) {}

export interface SaveAutomaticMemoryInput {
  agentId: string;
  memoryId?: string;
  text: string;
  sourceTurnId: string;
  site?: string;
}

interface RetrievedAgentMemory extends AgentMemory {
  inclusion: AgentMemorySelection["inclusion"];
  userControlled: boolean;
  revision: number;
  archived?: true;
}

export interface AgentMemorySearchResult {
  memories: RetrievedAgentMemory[];
  hasMore: boolean;
}

export interface AgentMemoryListPage extends AgentMemorySearchResult {
  nextCursor: string | null;
}

function selectionFromRow(row: DynamicRecord): AgentMemorySelection {
  const inclusion = requiredStringColumn(row, "inclusion");
  if (inclusion !== "essential" && inclusion !== "searchable") throw new Error("Invalid memory inclusion.");
  return {
    memoryId: requiredStringColumn(row, "memory_id"),
    inclusion,
    userControlled: requiredNumberColumn(row, "user_controlled") === 1,
    revision: requiredNumberColumn(row, "revision"),
  };
}

const SELECTION_COLUMNS_SQL = `COALESCE(s.inclusion, 'searchable') AS inclusion,
  COALESCE(s.user_controlled, 0) AS user_controlled, COALESCE(s.revision, 0) AS revision`;

const RETRIEVED_MEMORY_SQL = `SELECT m.memory_id, m.text, m.origin, m.source_turn_id, m.created_at, m.updated_at, m.site,
  m.archived_at, ${SELECTION_COLUMNS_SQL}
  FROM projection_agent_memories m LEFT JOIN agent_memory_selections s USING(memory_id)
  WHERE m.agent_id = ?`;

function retrievedMemory(agentId: string, row: DynamicRecord | null): RetrievedAgentMemory {
  if (!row) throw new AgentMemorySelectionError({ code: "missing", message: sourceText("error.backend.memoryGone") });
  const { inclusion, userControlled, revision } = selectionFromRow(row);
  return { ...memoryFromRow(row), agentId, inclusion, userControlled, revision };
}

const SITE_MEMORY_LIMIT = 5;
const USE_MARK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LAST_USED_SQL = "max(m.updated_at, COALESCE(m.last_used_at, m.updated_at))";
const SEARCH_ENVELOPE_BYTES = Buffer.byteLength(JSON.stringify({ memories: [], hasMore: false }), "utf8");
const FTS_ACTIVE_MEMORIES_SQL = `SELECT m.memory_id FROM agent_memory_search
  JOIN projection_agent_memories m ON m.rowid = agent_memory_search.rowid
  WHERE agent_memory_search MATCH ? AND m.agent_id = ? AND m.archived_at IS NULL
  ORDER BY bm25(agent_memory_search), m.updated_at DESC, m.memory_id LIMIT ?`;
const FTS_ARCHIVED_MEMORIES_SQL = `SELECT m.memory_id FROM agent_memory_search
  JOIN projection_agent_memories m ON m.rowid = agent_memory_search.rowid
  WHERE agent_memory_search MATCH ? AND m.agent_id = ? AND m.archived_at IS NOT NULL
  ORDER BY bm25(agent_memory_search), m.updated_at DESC, m.memory_id LIMIT ?`;

interface UnspacedMemoryCache {
  dataVersion: number;
  readonly byAgent: Map<string, boolean>;
}

const unspacedMemoryByDb = new WeakMap<DatabaseSync, UnspacedMemoryCache>();

function databaseDataVersion(db: DatabaseSync): number {
  const row = databaseRow(cachedStatement(db, "SELECT data_version FROM pragma_data_version").get());
  return row ? requiredNumberColumn(row, "data_version") : 0;
}

function agentMemoryTables(limit: () => number): MemoryTables {
  return {
    table: "projection_agent_memories",
    ownerColumn: "agent_id",
    ownerKey: "agentId",
    aggregateType: "agent-memory",
    limit,
    limitMessage: (current) => sourceText("error.backend.agentMemoryLimit", { limit: current }),
    siteColumn: true,
    archiveColumn: true,
  };
}

export class AgentMemoryStore extends MemoryStore {
  readonly #awaitingChange: (agentId: string) => ReadonlySet<string>;

  constructor(
    database: OpenBotDatabase,
    limit: () => number = () => DEFAULT_AGENT_MEMORY_LIMIT,
    awaitingChange: (agentId: string) => ReadonlySet<string> = () => new Set(),
  ) {
    super(database, agentMemoryTables(limit));
    this.#awaitingChange = awaitingChange;
  }

  override list(agentId: string): AgentMemory[] {
    return super.list(agentId).map((memory) => ({ ...memory, agentId }));
  }

  override get(agentId: string, memoryId: string): AgentMemory | null {
    const memory = super.get(agentId, memoryId);
    return memory && { ...memory, agentId };
  }

  override createManual(agentId: string, text: string, site?: string): AgentMemory {
    return { ...super.createManual(agentId, text, site), agentId };
  }

  override duplicate(sourceAgentId: string, targetAgentId: string): AgentMemory[] {
    const result = this.withMemoryTransaction(() => {
      const source = this.listSelections(sourceAgentId);
      const originals = this.list(sourceAgentId);
      const copied = super.duplicate(sourceAgentId, targetAgentId);
      for (const [index, memory] of copied.entries()) {
        const selection = source.find((entry) => entry.memoryId === originals[index]?.id);
        if (selection)
          this.database.connection
            .prepare("UPDATE agent_memory_selections SET inclusion = ?, user_controlled = ? WHERE memory_id = ?")
            .run(selection.inclusion, Number(selection.userControlled), memory.id);
      }
      this.#assertBudget(targetAgentId);
      for (const archived of this.listArchived(sourceAgentId)) {
        const selection = this.getSelection(sourceAgentId, archived.id);
        const copy = super.save(targetAgentId, {
          text: archived.text,
          origin: archived.origin,
          sourceTurnId: null,
          uncapped: true,
          site: archived.site ?? null,
        });
        if (selection)
          this.database.connection
            .prepare("UPDATE agent_memory_selections SET inclusion = ?, user_controlled = ? WHERE memory_id = ?")
            .run(selection.inclusion, Number(selection.userControlled), copy.id);
        this.#setArchived(targetAgentId, copy.id, archived.archivedAt);
      }
      return copied.map((memory) => ({ ...memory, agentId: targetAgentId }));
    });
    this.#invalidateUnspaced(targetAgentId);
    return result;
  }

  override delete(agentId: string, memoryId: string, expectedUpdatedAt?: string | null): boolean {
    const deleted = super.delete(agentId, memoryId, expectedUpdatedAt);
    if (deleted) this.#invalidateUnspaced(agentId);
    return deleted;
  }

  override clear(agentId: string): number {
    const cleared = super.clear(agentId);
    if (cleared > 0) this.#invalidateUnspaced(agentId);
    return cleared;
  }

  listArchived(agentId: string): ArchivedAgentMemory[] {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT memory_id, text, origin, source_turn_id, created_at, updated_at, site, archived_at
           FROM projection_agent_memories
           WHERE agent_id = ? AND archived_at IS NOT NULL
           ORDER BY archived_at DESC, memory_id`,
      ).all(agentId),
    ).map((row) => ({ ...memoryFromRow(row), agentId, archivedAt: requiredStringColumn(row, "archived_at") }));
  }

  createArchived(agentId: string, text: string): MemoryEntry | null {
    const created = this.withMemoryTransaction(() => {
      if (this.findByNormalizedText(agentId, text.trim())) return null;
      const memory = super.save(agentId, { text, origin: "manual", sourceTurnId: null, uncapped: true });
      this.#setArchived(agentId, memory.id, new Date().toISOString());
      return memory;
    });
    if (created) this.#noteSavedUnspaced(agentId, created.text);
    return created;
  }

  isArchived(agentId: string, memoryId: string): boolean {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        "SELECT archived_at FROM projection_agent_memories WHERE agent_id = ? AND memory_id = ?",
      ).get(agentId, memoryId),
    );
    return typeof row?.archived_at === "string";
  }

  archive(agentId: string, memoryId: string): boolean {
    return this.withMemoryTransaction(() => {
      if (!this.get(agentId, memoryId) || this.isArchived(agentId, memoryId)) return false;
      this.#setArchived(agentId, memoryId, new Date().toISOString());
      return true;
    });
  }

  restore(agentId: string, memoryId: string, keep: ReadonlySet<string> = new Set()): "restored" | "missing" | "full" {
    return this.withMemoryTransaction(() => {
      if (!this.isArchived(agentId, memoryId)) return "missing";
      if (!this.#makeRoom(agentId, new Set([...keep, memoryId]))) return "full";
      this.#setActive(agentId, memoryId);
      return "restored";
    });
  }

  archiveCandidateCount(agentId: string): number {
    return this.#archiveCandidates(agentId).length;
  }

  markUsed(agentId: string, memoryIds: readonly string[]): void {
    if (memoryIds.length === 0) return;
    const uniqueIds = [...new Set(memoryIds)];
    const now = new Date();
    const stale = new Date(now.getTime() - USE_MARK_INTERVAL_MS).toISOString();
    cachedStatement(
      this.database.connection,
      `UPDATE projection_agent_memories SET last_used_at = ?
         WHERE agent_id = ? AND memory_id IN (SELECT value FROM json_each(?))
           AND (last_used_at IS NULL OR last_used_at < ?)`,
    ).run(now.toISOString(), agentId, JSON.stringify(uniqueIds), stale);
  }

  #archiveCandidates(agentId: string): string[] {
    return databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT m.memory_id FROM projection_agent_memories m JOIN agent_memory_selections s USING(memory_id)
           WHERE m.agent_id = ? AND m.archived_at IS NULL AND m.origin = 'automatic'
             AND s.inclusion = 'searchable' AND s.user_controlled = 0
           ORDER BY ${LAST_USED_SQL}, m.memory_id`,
      ).all(agentId),
    ).map((row) => requiredStringColumn(row, "memory_id"));
  }

  #makeRoom(agentId: string, keep: ReadonlySet<string>): boolean {
    const excess = this.count(agentId) - this.limit() + 1;
    if (excess <= 0) return true;
    const awaitingChange = this.#awaitingChange(agentId);
    const candidates = this.#archiveCandidates(agentId).filter((memoryId) => !keep.has(memoryId));
    const victims = [
      ...candidates.filter((memoryId) => !awaitingChange.has(memoryId)),
      ...candidates.filter((memoryId) => awaitingChange.has(memoryId)),
    ].slice(0, excess);
    if (victims.length < excess) return false;
    const archivedAt = new Date().toISOString();
    for (const memoryId of victims) this.#setArchived(agentId, memoryId, archivedAt);
    return true;
  }

  #setArchived(agentId: string, memoryId: string, archivedAt: string): void {
    this.database.dispatch(
      `agent-memory:archive:${randomUUID()}`,
      [
        {
          aggregateType: "agent-memory",
          aggregateId: memoryId,
          eventType: "agent-memory.archived",
          payload: { agentId, memoryId, archivedAt },
        },
      ],
      (db, sequences) => {
        cachedStatement(
          db,
          `UPDATE projection_agent_memories SET archived_at = ?, last_event_sequence = ?
             WHERE agent_id = ? AND memory_id = ?`,
        ).run(archivedAt, sequences[0] ?? 0, agentId, memoryId);
        cachedStatement(db, "UPDATE agent_memory_selections SET revision = revision + 1 WHERE memory_id = ?").run(
          memoryId,
        );
        return null;
      },
    );
  }

  #setActive(agentId: string, memoryId: string, enforceBudget = true): void {
    const restoredAt = new Date().toISOString();
    this.database.dispatch(
      `agent-memory:restore:${randomUUID()}`,
      [
        {
          aggregateType: "agent-memory",
          aggregateId: memoryId,
          eventType: "agent-memory.restored",
          payload: { agentId, memoryId, restoredAt },
        },
      ],
      (db, sequences) => {
        cachedStatement(
          db,
          `UPDATE projection_agent_memories SET archived_at = NULL, last_used_at = ?, last_event_sequence = ?
             WHERE agent_id = ? AND memory_id = ?`,
        ).run(restoredAt, sequences[0] ?? 0, agentId, memoryId);
        return null;
      },
    );
    if (enforceBudget && this.selectionState(agentId).usedBytes > AGENT_MEMORY_CONTEXT_BUDGET_BYTES)
      this.database.connection
        .prepare(
          `UPDATE agent_memory_selections SET inclusion = 'searchable', user_controlled = 0, revision = revision + 1
           WHERE memory_id = ?`,
        )
        .run(memoryId);
    else
      cachedStatement(
        this.database.connection,
        "UPDATE agent_memory_selections SET revision = revision + 1 WHERE memory_id = ?",
      ).run(memoryId);
  }

  override updateManual(agentId: string, memoryId: string, text: string): AgentMemory {
    return { ...super.updateManual(agentId, memoryId, text), agentId };
  }

  saveAutomatic(input: SaveAutomaticMemoryInput): AgentMemory {
    return { ...this.saveAutomaticEntry(input.agentId, input), agentId: input.agentId };
  }

  forHost(agentId: string, hostname: string): AgentMemory[] {
    const sites = memorySitesForHost(hostname);
    if (sites.length === 0) return [];
    const memories = databaseRows(
      cachedStatement(
        this.database.connection,
        `SELECT m.memory_id, m.text, m.origin, m.source_turn_id, m.created_at, m.updated_at, m.site
         FROM projection_agent_memories m
         LEFT JOIN agent_memory_selections s ON s.memory_id = m.memory_id
         WHERE m.agent_id = ? AND m.site IN (SELECT value FROM json_each(?))
           AND m.archived_at IS NULL AND COALESCE(s.inclusion, 'searchable') <> 'essential'
         ORDER BY m.updated_at DESC, m.memory_id LIMIT ?`,
      ).all(agentId, JSON.stringify(sites), SITE_MEMORY_LIMIT),
    ).map((row) => ({ ...memoryFromRow(row), agentId }));
    this.markUsed(
      agentId,
      memories.map((memory) => memory.id),
    );
    return memories;
  }

  withMemoryTransaction<T>(operation: () => T): T {
    const output: { value?: { result: T } } = {};
    this.database.dispatch(`agent-memory:batch:${randomUUID()}`, [], () => {
      output.value = { result: operation() };
      return null;
    });
    if (!output.value) throw new Error("Memory transaction did not run.");
    return output.value.result;
  }

  listSelections(agentId: string): AgentMemorySelection[] {
    return databaseRows(
      this.database.connection
        .prepare(
          `SELECT m.memory_id, ${SELECTION_COLUMNS_SQL} FROM projection_agent_memories m
       LEFT JOIN agent_memory_selections s USING(memory_id)
       WHERE m.agent_id = ? AND m.archived_at IS NULL ORDER BY m.memory_id`,
        )
        .all(agentId),
    ).map(selectionFromRow);
  }

  getSelection(agentId: string, memoryId: string): AgentMemorySelection | null {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        `SELECT m.memory_id, ${SELECTION_COLUMNS_SQL} FROM projection_agent_memories m
       LEFT JOIN agent_memory_selections s USING(memory_id) WHERE m.memory_id = ? AND m.agent_id = ?`,
      ).get(memoryId, agentId),
    );
    return row ? selectionFromRow(row) : null;
  }

  selectionState(agentId: string): AgentMemorySelectionState {
    const selections = this.listSelections(agentId);
    const essentialIds = new Set(
      selections.filter((selection) => selection.inclusion === "essential").map((selection) => selection.memoryId),
    );
    return {
      selections,
      usedBytes: essentialMemoryBytes(this.list(agentId).filter((memory) => essentialIds.has(memory.id))),
      budgetBytes: AGENT_MEMORY_CONTEXT_BUDGET_BYTES,
    };
  }

  setInclusions(
    agentId: string,
    changes: readonly AgentMemorySelectionChange[],
    actor: "user" | "agent",
  ): AgentMemorySelectionState {
    this.restoreMissingSelections(agentId);
    return this.withMemoryTransaction(() => {
      const ids = new Set<string>();
      if (changes.length > 25)
        throw new AgentMemorySelectionError({
          code: "conflict",
          message: sourceText("error.backend.memorySelectionConflict"),
        });
      const updates: AgentMemorySelection[] = [];
      for (const change of changes) {
        const current = this.getSelection(agentId, change.memoryId);
        if (
          !current ||
          this.isArchived(agentId, change.memoryId) ||
          current.revision !== change.expectedRevision ||
          ids.has(change.memoryId)
        ) {
          throw new AgentMemorySelectionError({
            code: "conflict",
            message: sourceText("error.backend.memorySelectionConflict"),
          });
        }
        ids.add(change.memoryId);
        if (actor === "agent" && (current.userControlled || change.inclusion === "automatic")) {
          throw new AgentMemorySelectionError({
            code: "user-controlled",
            message: sourceText("error.backend.memorySelectionUserControlled"),
          });
        }
        updates.push({
          memoryId: change.memoryId,
          inclusion: change.inclusion === "automatic" ? current.inclusion : change.inclusion,
          userControlled: actor === "user" && change.inclusion !== "automatic",
          revision: current.revision + 1,
        });
      }
      const updated = new Map(updates.map((entry) => [entry.memoryId, entry]));
      const essentialIds = new Set(
        this.listSelections(agentId)
          .map((entry) => updated.get(entry.memoryId) ?? entry)
          .filter((entry) => entry.inclusion === "essential")
          .map((entry) => entry.memoryId),
      );
      if (
        essentialMemoryBytes(this.list(agentId).filter((memory) => essentialIds.has(memory.id))) >
        AGENT_MEMORY_CONTEXT_BUDGET_BYTES
      ) {
        throw new AgentMemorySelectionError({
          code: "budget",
          message: sourceText("error.backend.memoryEssentialBudget"),
        });
      }
      for (const selection of updates) {
        this.database.connection
          .prepare(
            "UPDATE agent_memory_selections SET inclusion = ?, user_controlled = ?, revision = ? WHERE memory_id = ?",
          )
          .run(selection.inclusion, Number(selection.userControlled), selection.revision, selection.memoryId);
      }
      return this.selectionState(agentId);
    });
  }

  restoreMissingSelections(agentId: string): void {
    const missing = `SELECT m.memory_id FROM projection_agent_memories m
       LEFT JOIN agent_memory_selections s USING(memory_id) WHERE m.agent_id = ? AND s.memory_id IS NULL`;
    if (!cachedStatement(this.database.connection, missing).get(agentId)) return;
    this.withMemoryTransaction(() => {
      this.database.connection.exec("REINDEX agent_memory_selections");
      this.database.connection.prepare(`INSERT INTO agent_memory_selections(memory_id) ${missing}`).run(agentId);
    });
  }

  initializeSelection(agentId: string): void {
    this.withMemoryTransaction(() => {
      initializeAgentMemorySelection(this.database.connection, agentId);
      this.#assertBudget(agentId);
    });
  }

  restoreSelection(agentId: string, selections: readonly Omit<AgentMemorySelection, "revision">[]): void {
    this.withMemoryTransaction(() => {
      const restore = this.database.connection.prepare(
        `INSERT INTO agent_memory_selections(memory_id, inclusion, user_controlled) VALUES (?, ?, ?)
         ON CONFLICT(memory_id) DO UPDATE SET inclusion = excluded.inclusion,
           user_controlled = excluded.user_controlled, revision = revision + 1`,
      );
      for (const selection of selections)
        restore.run(selection.memoryId, selection.inclusion, Number(selection.userControlled));
      initializeAgentMemorySelection(
        this.database.connection,
        agentId,
        new Set(selections.map((selection) => selection.memoryId)),
      );
      this.#assertBudget(agentId);
    });
  }

  search(agentId: string, query: string, limit = 5): AgentMemorySearchResult {
    const terms = query.match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
    if (query.length > 256 || terms.length === 0 || !Number.isInteger(limit) || limit < 1 || limit > 10) {
      throw new AgentMemorySelectionError({ code: "query", message: sourceText("error.backend.memorySearchQuery") });
    }
    const expression = [
      ...new Set(
        terms.flatMap((term) => {
          const letters = [...term];
          return letters.length < 6
            ? [`"${term}"`]
            : [`"${term}"`, `"${letters.slice(0, Math.max(4, letters.length - 3)).join("")}"*`];
        }),
      ),
    ].join(" OR ");
    const needsUnspacedScan = UNSPACED_SCRIPT.test(query) || this.#hasUnspacedMemory(agentId);
    const unindexed = needsUnspacedScan ? [...new Set(terms)].map(unindexedTermMatcher) : null;
    const active = this.#matchingIds(agentId, expression, unindexed, false, limit + 1);
    const ids =
      active.length > limit
        ? active
        : [...active, ...this.#matchingIds(agentId, expression, unindexed, true, limit + 1 - active.length)];
    const selectedIds = ids.slice(0, limit);
    const result: AgentMemorySearchResult = { memories: [], hasMore: ids.length > limit };
    if (selectedIds.length === 0) return result;
    const rowsById = new Map<string, DynamicRecord>();
    for (const row of databaseRows(
      cachedStatement(
        this.database.connection,
        `${RETRIEVED_MEMORY_SQL} AND m.memory_id IN (SELECT value FROM json_each(?))`,
      ).all(agentId, JSON.stringify(selectedIds)),
    )) {
      rowsById.set(requiredStringColumn(row, "memory_id"), row);
    }
    let itemsBytes = 0;
    for (const id of selectedIds) {
      const row = rowsById.get(id) ?? null;
      const memory = {
        ...retrievedMemory(agentId, row),
        ...(typeof row?.archived_at === "string" ? { archived: true as const } : {}),
      };
      const nextItemsBytes =
        itemsBytes + Buffer.byteLength(JSON.stringify(memory), "utf8") + (result.memories.length > 0 ? 1 : 0);
      if (SEARCH_ENVELOPE_BYTES + nextItemsBytes > AGENT_MEMORY_CONTEXT_BUDGET_BYTES) {
        result.hasMore = true;
        break;
      }
      itemsBytes = nextItemsBytes;
      result.memories.push(memory);
    }
    return result;
  }

  #unspacedCache(): Map<string, boolean> {
    const db = this.database.connection;
    const dataVersion = databaseDataVersion(db);
    let entry = unspacedMemoryByDb.get(db);
    if (!entry) {
      entry = { dataVersion, byAgent: new Map() };
      unspacedMemoryByDb.set(db, entry);
    } else if (entry.dataVersion !== dataVersion) {
      entry.dataVersion = dataVersion;
      entry.byAgent.clear();
    }
    return entry.byAgent;
  }

  #invalidateUnspaced(agentId: string): void {
    unspacedMemoryByDb.get(this.database.connection)?.byAgent.delete(agentId);
  }

  #noteSavedUnspaced(agentId: string, text: string): void {
    const db = this.database.connection;
    const entry = unspacedMemoryByDb.get(db);
    if (!entry) return;
    if (db.isTransaction) {
      entry.byAgent.delete(agentId);
      return;
    }
    if (UNSPACED_SCRIPT.test(text)) entry.byAgent.set(agentId, true);
    else if (entry.byAgent.get(agentId) === true) entry.byAgent.delete(agentId);
  }

  #hasUnspacedMemory(agentId: string): boolean {
    const db = this.database.connection;
    const cache = db.isTransaction ? null : this.#unspacedCache();
    const known = cache?.get(agentId);
    if (known !== undefined) return known;
    const statement = cachedStatement(db, "SELECT text FROM projection_agent_memories WHERE agent_id = ?");
    let found = false;
    const iterator = statement.iterate(agentId);
    try {
      for (const value of iterator) {
        const row = databaseRow(value);
        if (row && UNSPACED_SCRIPT.test(requiredStringColumn(row, "text"))) {
          found = true;
          break;
        }
      }
    } finally {
      iterator.return?.();
    }
    cache?.set(agentId, found);
    return found;
  }

  #matchingIds(
    agentId: string,
    expression: string,
    unindexed: readonly { term: string; pattern: RegExp }[] | null,
    archived: boolean,
    limit: number,
  ): string[] {
    const indexed = databaseRows(
      cachedStatement(this.database.connection, archived ? FTS_ARCHIVED_MEMORIES_SQL : FTS_ACTIVE_MEMORIES_SQL).all(
        expression,
        agentId,
        limit,
      ),
    ).map((row) => requiredStringColumn(row, "memory_id"));
    if (indexed.length >= limit || unindexed === null) return indexed;
    const state = archived ? "m.archived_at IS NOT NULL" : "m.archived_at IS NULL";
    return [
      ...new Set([
        ...indexed,
        ...databaseRows(
          cachedStatement(
            this.database.connection,
            `SELECT m.memory_id, m.text FROM projection_agent_memories m
       WHERE m.agent_id = ? AND ${state} AND (${unindexed.map(() => "m.text LIKE ?").join(" OR ")})
       ORDER BY m.updated_at DESC, m.memory_id`,
          ).all(agentId, ...unindexed.map(({ term }) => `%${term}%`)),
        )
          .filter((row) => unindexed.some(({ pattern }) => pattern.test(requiredStringColumn(row, "text"))))
          .map((row) => requiredStringColumn(row, "memory_id")),
      ]),
    ].slice(0, limit);
  }

  listPage(agentId: string, after: string | null = null): AgentMemoryListPage {
    const rows = databaseRows(
      cachedStatement(
        this.database.connection,
        `${RETRIEVED_MEMORY_SQL} AND m.archived_at IS NULL AND (? IS NULL OR m.memory_id > ?)
       ORDER BY m.memory_id LIMIT 26`,
      ).all(agentId, after, after),
    );
    const result: AgentMemoryListPage = { memories: [], hasMore: rows.length > 25, nextCursor: null };
    let itemsBytes = 0;
    for (const row of rows.slice(0, 25)) {
      const memory = retrievedMemory(agentId, row);
      itemsBytes += Buffer.byteLength(JSON.stringify(memory)) + Number(result.memories.length > 0);
      const envelopeBytes = Buffer.byteLength(JSON.stringify({ memories: [], hasMore: true, nextCursor: memory.id }));
      if (itemsBytes + envelopeBytes > AGENT_MEMORY_CONTEXT_BUDGET_BYTES) {
        result.hasMore = true;
        break;
      }
      result.memories.push(memory);
    }
    result.nextCursor = result.hasMore ? (result.memories.at(-1)?.id ?? null) : null;
    return result;
  }

  protected override save(agentId: string, input: SaveMemoryInput): MemoryEntry {
    this.restoreMissingSelections(agentId);
    const saved = this.withMemoryTransaction(() => {
      const existing = input.memoryId ? this.findByNormalizedText(agentId, input.text.trim()) : null;
      const duplicate = existing && existing.id !== input.memoryId ? existing : null;
      const mergeSelection =
        input.memoryId && duplicate ? this.#mergedSelection(agentId, input.memoryId, duplicate.id) : null;
      this.#prepareRoom(agentId, input);
      if (!duplicate && input.memoryId && this.getSelection(agentId, input.memoryId)?.inclusion === "essential") {
        const selections = new Set(
          this.listSelections(agentId)
            .filter((entry) => entry.inclusion === "essential")
            .map((entry) => entry.memoryId),
        );
        const proposed = this.list(agentId)
          .filter((memory) => selections.has(memory.id))
          .map((memory) =>
            memory.id === input.memoryId ? { ...memory, text: input.text.trim(), origin: input.origin } : memory,
          );
        if (essentialMemoryBytes(proposed) > AGENT_MEMORY_CONTEXT_BUDGET_BYTES) {
          throw new AgentMemorySelectionError({
            code: "budget",
            message: sourceText("error.backend.memoryEssentialBudget"),
          });
        }
      }
      const memory = super.save(agentId, input);
      if (mergeSelection) {
        this.database.connection
          .prepare(
            `UPDATE agent_memory_selections SET inclusion = ?, user_controlled = ?, revision = revision + 1
           WHERE memory_id = ?`,
          )
          .run(mergeSelection.inclusion, Number(mergeSelection.userControlled), memory.id);
        this.#assertBudget(agentId);
      }
      return memory;
    });
    this.#noteSavedUnspaced(agentId, saved.text);
    return saved;
  }

  #prepareRoom(agentId: string, input: SaveMemoryInput): void {
    const twin = this.findByNormalizedText(agentId, input.text.trim());
    if (twin && twin.id !== input.memoryId && this.isArchived(agentId, twin.id)) {
      if (input.memoryId && !this.isArchived(agentId, input.memoryId)) this.#setActive(agentId, twin.id, false);
      else if (this.restore(agentId, twin.id) === "full") throw new Error(this.tables.limitMessage(this.limit()));
      return;
    }
    if (input.memoryId && this.isArchived(agentId, input.memoryId)) {
      if (this.restore(agentId, input.memoryId) === "full") throw new Error(this.tables.limitMessage(this.limit()));
      return;
    }
    if (!input.memoryId && !twin && !input.uncapped) this.#makeRoom(agentId, new Set());
  }

  #mergedSelection(agentId: string, sourceId: string, targetId: string): AgentMemorySelection {
    const source = this.getSelection(agentId, sourceId);
    const target = this.getSelection(agentId, targetId);
    if (!source || !target)
      throw new AgentMemorySelectionError({ code: "missing", message: sourceText("error.backend.memoryGone") });
    if (source.userControlled && target.userControlled && source.inclusion !== target.inclusion) {
      throw new AgentMemorySelectionError({
        code: "conflict",
        message: sourceText("error.backend.memorySelectionConflict"),
      });
    }
    if (target.userControlled) return target;
    if (source.userControlled) return { ...source, memoryId: targetId };
    return { ...target, inclusion: source.inclusion === "essential" ? "essential" : target.inclusion };
  }

  #assertBudget(agentId: string): void {
    if (this.selectionState(agentId).usedBytes > AGENT_MEMORY_CONTEXT_BUDGET_BYTES) {
      throw new AgentMemorySelectionError({
        code: "budget",
        message: sourceText("error.backend.memoryEssentialBudget"),
      });
    }
  }
}
