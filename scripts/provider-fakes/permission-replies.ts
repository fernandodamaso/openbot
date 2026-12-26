import { existsSync } from "node:fs";
import { join } from "node:path";

export async function waitForFlag(name: string): Promise<void> {
  const flag = join(process.env.FAKE_FLAGS ?? "", name);
  while (!existsSync(flag)) await new Promise((settle) => setTimeout(settle, 20));
}

export function outcomeOf(reply: unknown): string {
  if (typeof reply !== "object" || reply === null) return "none";
  if ("error" in reply) return "error";
  const outcome = "outcome" in reply ? reply.outcome : null;
  if (typeof outcome !== "object" || outcome === null) return "none";
  return "optionId" in outcome && typeof outcome.optionId === "string" ? outcome.optionId : "cancelled";
}
