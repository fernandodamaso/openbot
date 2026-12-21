import type { DynamicRecord } from "@openbot/contracts/runtime-values";

interface PathCounters {
  bytesSent: number;
  bytesReceived: number;
  rttMs: number | null;
}

type ProbeResult = { delay: number } | { failure: "no-answer" | "send-stalled" };

export function pathCounters(pair: DynamicRecord | undefined): PathCounters | null {
  if (pair === undefined) return null;
  const seconds = Number(pair.currentRoundTripTime);
  const bytesSent = Number(pair.bytesSent);
  const bytesReceived = Number(pair.bytesReceived);
  return {
    bytesSent: Number.isNaN(bytesSent) ? 0 : bytesSent,
    bytesReceived: Number.isNaN(bytesReceived) ? 0 : bytesReceived,
    rttMs: Number.isFinite(seconds) ? seconds * 1000 : null,
  };
}

function replyBudget(fresh: boolean, latency: number | null) {
  if (fresh) return 10_000;
  if (latency === null) return 4_000;
  const estimate = 500 + latency * 3;
  return estimate < 1500 ? 1500 : Math.min(estimate, 4000);
}

export const PROBE_TICK_MS = 1000;

export function createPathProbe(
  initial: PathCounters | null,
  options: { started: number; buffered: number; payload: string; timeout: number; fresh: boolean },
) {
  const { started, timeout, fresh } = options;
  const allowance = replyBudget(fresh, initial?.rttMs ?? null);
  if (!initial) return { firstDelay: Math.min(timeout, allowance), observe: null };

  const length = new TextEncoder().encode(options.payload).length;
  const threshold = initial.bytesSent + options.buffered + length;
  const hardStop = started + Math.min(timeout, 12_000);
  const busyStop = started + Math.min(timeout, 60_000);
  let beforeLast: number | undefined;
  const initialReceived = initial.bytesReceived;
  let last = initial.bytesSent;
  let replyBy: number | undefined;

  function observe(reading: PathCounters, time: number): ProbeResult {
    const { bytesSent, bytesReceived } = reading;
    if (replyBy === undefined && bytesSent >= threshold) replyBy = Math.min(hardStop, time + allowance);
    let remaining: number;
    if (replyBy !== undefined) {
      remaining = (bytesReceived > initialReceived ? busyStop : replyBy) - time;
      if (remaining <= 0) return { failure: "no-answer" };
    } else {
      const stalled = beforeLast !== undefined && bytesSent < beforeLast + length;
      beforeLast = last;
      last = bytesSent;
      remaining = hardStop - time;
      if (stalled || remaining <= 0) return { failure: "send-stalled" };
    }
    return { delay: Math.min(PROBE_TICK_MS, remaining) };
  }

  return { firstDelay: Math.min(timeout, PROBE_TICK_MS), observe };
}
