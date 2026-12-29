export const TURN_SILENCE_NOTICE_MS = 2 * 60_000;

export interface TurnSilence {
  readonly since: number;
  readonly noticeAfterMs: number;
  readonly service?: string;
}

export function turnSilenceSince(since: number, stallLimitMs: number): TurnSilence {
  return { since, noticeAfterMs: Math.max(TURN_SILENCE_NOTICE_MS, Math.round(stallLimitMs / 3)) };
}
