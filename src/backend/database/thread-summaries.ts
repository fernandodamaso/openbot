import { randomUUID } from "node:crypto";
import type { DatabaseCore } from "./database-core";
import { databaseRow, optionalStringColumn, requiredNumberColumn, requiredStringColumn } from "./database-rows";

export interface StoredThreadSummary {
  id: string;
  threadId: string;
  throughMessageId: string | null;
  text: string;
  estimatedTokens: number;
  createdAt: string;
}

export interface ThreadSummariesOptions {
  core: DatabaseCore;
}

export class ThreadSummaries {
  readonly #core: DatabaseCore;

  constructor(options: ThreadSummariesOptions) {
    this.#core = options.core;
  }

  saveThreadSummary(
    threadId: string,
    throughMessageId: string | null,
    text: string,
    estimatedTokens: number,
  ): StoredThreadSummary {
    const summary: StoredThreadSummary = {
      id: randomUUID(),
      threadId,
      throughMessageId,
      text,
      estimatedTokens,
      createdAt: new Date().toISOString(),
    };
    return this.#core.dispatch(
      `thread-summary:${summary.id}`,
      [
        {
          aggregateType: "thread",
          aggregateId: threadId,
          eventType: "thread.summary-created",
          payload: summary,
        },
      ],
      (db, sequences) => {
        db.prepare(`
          INSERT INTO projection_thread_summaries
            (summary_id, thread_id, through_message_id, summary_text, estimated_tokens, created_at, last_event_sequence)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(summary.id, threadId, throughMessageId, text, estimatedTokens, summary.createdAt, sequences[0] ?? 0);
        return summary;
      },
    );
  }

  latestThreadSummary(threadId: string): StoredThreadSummary | null {
    return decodeSummaryRow(
      this.#core.connection
        .prepare(
          `SELECT summary_id, thread_id, through_message_id, summary_text, estimated_tokens, created_at
           FROM projection_thread_summaries WHERE thread_id = ? ORDER BY created_at DESC LIMIT 1`,
        )
        .get(threadId),
    );
  }
}

function decodeSummaryRow(value: unknown): StoredThreadSummary | null {
  const row = databaseRow(value);
  if (!row) return null;
  return {
    id: requiredStringColumn(row, "summary_id"),
    threadId: requiredStringColumn(row, "thread_id"),
    throughMessageId: optionalStringColumn(row, "through_message_id"),
    text: requiredStringColumn(row, "summary_text"),
    estimatedTokens: requiredNumberColumn(row, "estimated_tokens"),
    createdAt: requiredStringColumn(row, "created_at"),
  };
}
