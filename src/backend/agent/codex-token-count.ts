import { getRecord } from "../protocol";

export interface TokenCounter {
  tokenTotal?: number;
}

export function repeatsTokenCount(counter: TokenCounter, params: unknown): boolean {
  const total = getRecord(getRecord(params, "tokenUsage"), "total")?.totalTokens;
  if (typeof total !== "number") return false;
  const repeated = counter.tokenTotal === total;
  counter.tokenTotal = total;
  return repeated;
}
