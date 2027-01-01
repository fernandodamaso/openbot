import { withTransaction } from "../database/sqlite-transaction";
import type { OpenBotDatabase } from "../openbot-database";

const OUTSIDE_WORK_AGGREGATE = "outside-work";

export type OutsideWorkSubject = "routine" | "routine-run" | "channel-routine" | "workflow" | "workflow-run";

export interface OutsideWorkAccess {
  outsideWork?: boolean | undefined;
}

const PAUSE_FIELDS: ReadonlySet<string> = new Set(["agentId", "channelId", "routineId", "active"]);

export function onlyPausesRoutine(change: { active?: unknown }): boolean {
  return (
    change.active === false &&
    Object.entries(change).every(([field, value]) => value === undefined || PAUSE_FIELDS.has(field))
  );
}

export class OutsideWorkMarks {
  readonly #database: OpenBotDatabase;

  constructor(database: OpenBotDatabase) {
    this.#database = database;
  }

  mark(subject: OutsideWorkSubject, id: string): void {
    const aggregateId = `${subject}:${id}`;
    this.#database.dispatch(
      `${OUTSIDE_WORK_AGGREGATE}:${aggregateId}`,
      [
        {
          aggregateType: OUTSIDE_WORK_AGGREGATE,
          aggregateId,
          eventType: "outside-work.marked",
          payload: { subject, id },
        },
      ],
      () => null,
    );
  }

  save<T>(
    subject: OutsideWorkSubject,
    outsideWork: boolean | undefined,
    save: () => T,
    savedId: (saved: T) => string | null,
  ): T {
    if (!outsideWork) return save();
    return withTransaction(this.#database.connection, () => {
      const saved = save();
      const id = savedId(saved);
      if (id !== null) this.mark(subject, id);
      return saved;
    });
  }

  has(subject: OutsideWorkSubject, id: string): boolean {
    return this.#database.hasAggregateEvents(OUTSIDE_WORK_AGGREGATE, `${subject}:${id}`);
  }
}
