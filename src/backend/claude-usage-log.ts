import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AccountUsageReadFailedCause } from "@openbot/contracts/ipc";
import { classifyUserError } from "@openbot/user-errors";
import { Effect, Schedule } from "effect";

const LEFTOVER_AGE_MS = 10 * 60_000;
const CAUSE_POLL = "50 millis";
const CAUSE_POLLS = 10;
const USAGE_FAILURE = /^\S+ \[ERROR\] Failed to load usage data: (.+)$/mu;
const HTTP_FAILURE = /^Request failed with status code (\d{3})$/u;
const CONNECTION_FAILURE =
  /^Proxy connection ended|^socket hang up|^timeout of \d+ms exceeded|\bcertificate\b|\bE(?:NET|HOST)(?:UNREACH|DOWN)\b/iu;

function claudeUsageFailureCause(log: string): AccountUsageReadFailedCause | null {
  const failure = USAGE_FAILURE.exec(log)?.[1]?.trim();
  if (!failure) return null;
  const status = HTTP_FAILURE.exec(failure)?.[1];
  if (status) return status === "429" ? "rateLimited" : status === "401" || status === "403" ? "refused" : null;
  const kind = classifyUserError(failure);
  return kind === "network" || kind === "timeout" || CONNECTION_FAILURE.test(failure) ? "connection" : null;
}

async function removeLeftovers(parent: string): Promise<void> {
  for (const name of await readdir(parent)) {
    const folder = join(parent, name);
    const { mtimeMs } = await stat(folder);
    if (Date.now() - mtimeMs > LEFTOVER_AGE_MS) await rm(folder, { recursive: true, force: true });
  }
}

const createLog = (stateDirectory: string) =>
  Effect.tryPromise(async () => {
    const parent = join(stateDirectory, "claude-usage-log");
    await mkdir(parent, { recursive: true, mode: 0o700 });
    await removeLeftovers(parent).catch(() => undefined);
    const folder = await mkdtemp(join(parent, "read-"));
    const file = join(folder, "usage.log");
    await writeFile(file, "", { mode: 0o600 });
    return { folder, file };
  }).pipe(Effect.orElseSucceed(() => null));

export const openClaudeUsageLog = Effect.fn("ClaudeUsageLog.open")(function* (stateDirectory: string | undefined) {
  if (!stateDirectory) return null;
  const log = yield* Effect.acquireRelease(createLog(stateDirectory), (created) =>
    created
      ? Effect.tryPromise(() => rm(created.folder, { recursive: true, force: true, maxRetries: 3 })).pipe(Effect.ignore)
      : Effect.void,
  );
  if (!log) return null;
  const cause = Effect.tryPromise(() => readFile(log.file, "utf8")).pipe(
    Effect.map(claudeUsageFailureCause),
    Effect.repeat({ until: (found) => found !== null, schedule: Schedule.spaced(CAUSE_POLL), times: CAUSE_POLLS }),
    Effect.orElseSucceed(() => null),
  );
  return { file: log.file, cause };
});
