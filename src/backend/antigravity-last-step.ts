import { existsSync } from "node:fs";
import { join } from "node:path";
import { createOpenBotLogger } from "@openbot/logging";
import { CONVERSATION_ID, readOnly } from "./antigravity-subagent-usage";
import { isRecord } from "./protocol";

const logger = createOpenBotLogger("antigravity-last-step");
const NO_SUCH_TABLE_OR_COLUMN = 1;
const NOT_A_DATABASE = 26;
const unreadableRoots = new Set<string>();

function hasOtherFormat(error: unknown): boolean {
  if (!isRecord(error) || typeof error.errcode !== "number") return false;
  const code = error.errcode & 0xff;
  return code === NO_SUCH_TABLE_OR_COLUMN || code === NOT_A_DATABASE;
}

export function readAntigravityLastStep(root: string, sessionId: string): string | null | undefined {
  if (!CONVERSATION_ID.test(sessionId)) return undefined;
  const folder = join(root, "conversations");
  const file = join(folder, `${sessionId}.db`);
  if (!existsSync(file)) return existsSync(folder) && !existsSync(join(folder, `${sessionId}.pb`)) ? null : undefined;
  try {
    const step = readOnly(file, (database) => database.prepare("SELECT max(idx) AS last FROM steps").get());
    return `step ${step?.last ?? "none"}`;
  } catch (error) {
    if (!hasOtherFormat(error)) throw error;
    if (!unreadableRoots.has(root)) logger.warn("The last step of a Gemini chat could not be read.", { error });
    unreadableRoots.add(root);
    return undefined;
  }
}
