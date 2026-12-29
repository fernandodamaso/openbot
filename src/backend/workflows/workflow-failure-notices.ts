import { isBoolean, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { OpenBotDatabase } from "../openbot-database";

const NOTICE_GAP_MS = 24 * 60 * 60_000;

interface FailureNotice {
  noticedAt: string;
  streakOpen: boolean;
}

const noticeKey = (workflowId: string) => `workflow-failure-notice:${workflowId}`;

export class WorkflowFailureNotices {
  constructor(private readonly database: OpenBotDatabase) {}

  claim(workflowId: string, now: Date): boolean {
    const saved = this.#saved(workflowId);
    if (saved?.streakOpen) return false;
    const sinceLast = saved ? now.getTime() - Date.parse(saved.noticedAt) : null;
    if (sinceLast !== null && sinceLast >= 0 && sinceLast < NOTICE_GAP_MS) return false;
    this.#save(workflowId, { noticedAt: now.toISOString(), streakOpen: true });
    return true;
  }

  endStreak(workflowId: string): void {
    const saved = this.#saved(workflowId);
    if (saved?.streakOpen) this.#save(workflowId, { ...saved, streakOpen: false });
  }

  forget(workflowId: string): void {
    if (this.#saved(workflowId)) this.database.deleteEventsAndReceipt(noticeKey(workflowId));
  }

  #saved(workflowId: string): FailureNotice | null {
    const value = this.database.commandResult(noticeKey(workflowId));
    if (!isDynamicRecord(value) || !isString(value.noticedAt) || !isBoolean(value.streakOpen)) return null;
    return { noticedAt: value.noticedAt, streakOpen: value.streakOpen };
  }

  #save(workflowId: string, notice: FailureNotice): void {
    const key = noticeKey(workflowId);
    this.database.deleteEventsAndReceipt(key);
    this.database.dispatch(
      key,
      [
        {
          aggregateType: "workflow-failure-notice",
          aggregateId: workflowId,
          eventType: "workflow.failure-notice",
          payload: { ...notice },
        },
      ],
      () => ({ ...notice }),
    );
  }
}
