import { randomUUID } from "node:crypto";
import { type AgentProviderId, isAgentProvider } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger } from "@openbot/logging";
import type { DatabaseCore } from "./database-core";
import { databaseRow, databaseRows, optionalStringColumn, requiredStringColumn } from "./database-rows";

export interface ProviderSession {
  id: string;
  threadId: string;
  provider: AgentProviderId;
  externalSessionId: string;
  model: string;
  effort: string;
  state: "active" | "inactive" | "failed";
  createdAt: string;
  updatedAt: string;
  resumeCursor: string | null;
}

export interface ProviderSessionsOptions {
  core: DatabaseCore;
}

const logger = createOpenBotLogger("provider-sessions");

export class ProviderSessions {
  readonly #core: DatabaseCore;
  readonly #reportedUnknownProviders = new Set<string>();

  constructor(options: ProviderSessionsOptions) {
    this.#core = options.core;
  }

  activeProviderSession(threadId: string, provider: AgentProviderId): ProviderSession | null {
    return decodeSessionRow(
      this.#core
        .statement(
          `SELECT id, thread_id, provider, external_session_id, model, effort, state,
                  created_at, updated_at, resume_cursor
           FROM projection_provider_sessions
           WHERE thread_id = ? AND provider = ? AND state = 'active'
           ORDER BY created_at DESC, last_event_sequence DESC LIMIT 1`,
        )
        .get(threadId, provider),
    );
  }

  activeProviderExternalSessionIds(threadIds: readonly string[]): {
    byThreadProvider: Map<string, string>;
    activeThreads: Set<string>;
  } {
    const byThreadProvider = new Map<string, string>();
    const activeThreads = new Set<string>();
    if (threadIds.length === 0) return { byThreadProvider, activeThreads };
    const rows = databaseRows(
      this.#core
        .statement(
          `SELECT thread_id, provider, external_session_id
           FROM projection_provider_sessions
           WHERE state = 'active' AND thread_id IN (SELECT value FROM json_each(?))
           ORDER BY created_at DESC, last_event_sequence DESC`,
        )
        .all(JSON.stringify(threadIds)),
    );
    for (const row of rows) {
      const threadId = requiredStringColumn(row, "thread_id");
      const provider = requiredStringColumn(row, "provider");
      if (!isAgentProvider(provider)) continue;
      activeThreads.add(threadId);
      const key = `${threadId}\0${provider}`;
      if (!byThreadProvider.has(key)) {
        byThreadProvider.set(key, requiredStringColumn(row, "external_session_id"));
      }
    }
    return { byThreadProvider, activeThreads };
  }

  listProviderSessions(threadId: string): ProviderSession[] {
    return databaseRows(
      this.#core
        .statement(
          `SELECT id, thread_id, provider, external_session_id, model, effort, state,
                  created_at, updated_at, resume_cursor
           FROM projection_provider_sessions
           WHERE thread_id = ?
           ORDER BY created_at, last_event_sequence`,
        )
        .all(threadId),
    ).flatMap((row) => {
      const session = this.#knownProviderRow(row);
      return session ? [session] : [];
    });
  }

  threadIdsNeedingHistoryBackfill(): Set<string> {
    const threadIds = new Set<string>();
    const rows = databaseRows(
      this.#core
        .statement(
          `SELECT DISTINCT session.thread_id
           FROM projection_provider_sessions AS session
           LEFT JOIN provider_history_imports AS import_state ON import_state.session_id = session.id
           WHERE session.state <> 'inactive'
              OR import_state.session_id IS NULL
              OR import_state.state <> 'complete'
              OR import_state.updated_at < session.updated_at`,
        )
        .all(),
    );
    for (const row of rows) threadIds.add(requiredStringColumn(row, "thread_id"));
    return threadIds;
  }

  #knownProviderRow(row: DynamicRecord): ProviderSession | null {
    if (isAgentProvider(requiredStringColumn(row, "provider"))) return sessionRow(row);
    const id = requiredStringColumn(row, "id");
    if (!this.#reportedUnknownProviders.has(id)) {
      this.#reportedUnknownProviders.add(id);
      logger.warn("A provider session names a provider that OpenBot does not know, so OpenBot skips it.", {
        providerSessionId: id,
      });
    }
    return null;
  }

  listProviderSessionIds(externalSessionId?: string): string[] {
    return databaseRows(
      this.#core.connection
        .prepare("SELECT id FROM projection_provider_sessions WHERE ? IS NULL OR external_session_id = ?")
        .all(externalSessionId ?? null, externalSessionId ?? null),
    ).map((row) => requiredStringColumn(row, "id"));
  }

  listExternalSessionIds(): string[] {
    return databaseRows(
      this.#core.connection.prepare("SELECT DISTINCT external_session_id FROM projection_provider_sessions").all(),
    ).map((row) => requiredStringColumn(row, "external_session_id"));
  }

  agentOwnedProviderSessions(agentId: string): Array<Pick<ProviderSession, "provider" | "externalSessionId">> {
    return databaseRows(
      this.#core.connection
        .prepare(
          `SELECT session.provider, session.external_session_id
           FROM projection_provider_sessions session
           JOIN projection_threads thread ON thread.thread_id = session.thread_id
           WHERE thread.agent_id = ?`,
        )
        .all(agentId),
    ).flatMap((row) => {
      const provider = requiredStringColumn(row, "provider");
      return isAgentProvider(provider)
        ? [{ provider, externalSessionId: requiredStringColumn(row, "external_session_id") }]
        : [];
    });
  }

  activeProviderSessionThreads(agentId: string): string[] {
    return databaseRows(
      this.#core.connection
        .prepare(
          `SELECT DISTINCT session.thread_id
           FROM projection_provider_sessions session
           JOIN projection_threads thread ON thread.thread_id = session.thread_id
           WHERE thread.agent_id = ? AND session.state = 'active'`,
        )
        .all(agentId),
    ).map((row) => requiredStringColumn(row, "thread_id"));
  }

  bindProviderSession(input: {
    threadId: string;
    provider: AgentProviderId;
    externalSessionId: string;
    model: string;
    effort: string;
    resumeCursor?: string | null;
  }): ProviderSession {
    if (!isAgentProvider(input.provider)) throw new Error("Unknown provider for a provider session.");
    const now = new Date().toISOString();
    const session: ProviderSession = {
      id: randomUUID(),
      threadId: input.threadId,
      provider: input.provider,
      externalSessionId: input.externalSessionId,
      model: input.model,
      effort: input.effort,
      state: "active",
      createdAt: now,
      updatedAt: now,
      resumeCursor: input.resumeCursor ?? input.externalSessionId,
    };
    return this.#core.dispatch(
      `provider-session:bind:${input.threadId}:${input.provider}:${input.externalSessionId}`,
      [
        {
          aggregateType: "thread",
          aggregateId: input.threadId,
          eventType: "provider-session.bound",
          payload: session,
        },
      ],
      (db, sequences) => {
        db.prepare(
          `UPDATE projection_provider_sessions SET state = 'inactive', updated_at = ?
           WHERE thread_id = ? AND state = 'active'`,
        ).run(now, input.threadId);
        db.prepare(`
          INSERT INTO projection_provider_sessions (
            id, thread_id, provider, external_session_id, model, effort, state,
            created_at, updated_at, resume_cursor, last_event_sequence
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          session.id,
          session.threadId,
          session.provider,
          session.externalSessionId,
          session.model,
          session.effort,
          session.state,
          session.createdAt,
          session.updatedAt,
          session.resumeCursor,
          sequences[0] ?? 0,
        );
        return session;
      },
    );
  }

  deactivateProviderSessions(threadId: string): void {
    const active = this.listProviderSessions(threadId).filter((session) => session.state === "active");
    if (active.length === 0) return;
    this.#core.dispatch(
      `provider-session:deactivate:${threadId}:${randomUUID()}`,
      [
        {
          aggregateType: "thread",
          aggregateId: threadId,
          eventType: "provider-session.deactivated",
          payload: { sessionIds: active.map((session) => session.id) },
        },
      ],
      (db, sequences) => {
        db.prepare(
          `UPDATE projection_provider_sessions
           SET state = 'inactive', updated_at = ?, last_event_sequence = ?
           WHERE thread_id = ? AND state = 'active'`,
        ).run(new Date().toISOString(), sequences[0] ?? 0, threadId);
        return null;
      },
    );
  }

  updateProviderSessionConfig(sessionId: string, threadId: string, model: string, effort: string): void {
    const stored = this.listProviderSessions(threadId).find((session) => session.id === sessionId);
    if (stored?.model === model && stored.effort === effort) return;
    this.#core.dispatch(
      `provider-session:config:${sessionId}:${randomUUID()}`,
      [
        {
          aggregateType: "thread",
          aggregateId: threadId,
          eventType: "provider-session.config-updated",
          payload: { sessionId, model, effort },
        },
      ],
      (db, sequences) => {
        db.prepare(
          `UPDATE projection_provider_sessions
           SET model = ?, effort = ?, updated_at = ?, last_event_sequence = ? WHERE id = ?`,
        ).run(model, effort, new Date().toISOString(), sequences[0] ?? 0, sessionId);
        return null;
      },
    );
  }
}

function decodeSessionRow(value: unknown): ProviderSession | null {
  const row = databaseRow(value);
  return row ? sessionRow(row) : null;
}

function sessionRow(row: DynamicRecord): ProviderSession {
  const provider = requiredStringColumn(row, "provider");
  const state = requiredStringColumn(row, "state");
  if (!isAgentProvider(provider)) throw new Error("Invalid provider column.");
  if (state !== "active" && state !== "inactive" && state !== "failed") {
    throw new Error("Invalid provider session state column.");
  }
  return {
    id: requiredStringColumn(row, "id"),
    threadId: requiredStringColumn(row, "thread_id"),
    provider,
    externalSessionId: requiredStringColumn(row, "external_session_id"),
    model: requiredStringColumn(row, "model"),
    effort: requiredStringColumn(row, "effort"),
    state,
    createdAt: requiredStringColumn(row, "created_at"),
    updatedAt: requiredStringColumn(row, "updated_at"),
    resumeCursor: optionalStringColumn(row, "resume_cursor"),
  };
}
