import { supportLog } from "@/features/support/model/support-log";

const MICROPHONE_START_LIMIT_MS = 10_000;
const MICROPHONE_RETRY_MS = 500;
const MICROPHONE_RETRY_LIMIT_MS = 4_000;

export class MicrophoneStartTimeout extends Error {}

export function microphoneRefused(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ERR_CAPTURE";
}

export async function retryMicrophoneStart(
  start: () => Promise<void>,
  wanted: () => boolean,
  startedAt: number,
): Promise<void> {
  const lastTryAt = startedAt + MICROPHONE_RETRY_LIMIT_MS - MICROPHONE_RETRY_MS;
  for (let tries = 1; ; tries += 1) {
    try {
      await start();
      if (tries > 1) supportLog.add("info", "app", `Voice: the microphone started on try ${tries}`);
      return;
    } catch (error) {
      if (!wanted() || !microphoneRefused(error)) throw error;
      if (performance.now() > lastTryAt) {
        supportLog.add("warn", "app", `Voice: the microphone was refused ${tries} times`);
        throw error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, MICROPHONE_RETRY_MS));
    if (!wanted()) return;
  }
}

export async function withMicrophoneStartLimit(starting: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      supportLog.add("warn", "app", `Voice: the microphone did not start in ${MICROPHONE_START_LIMIT_MS} ms`);
      reject(new MicrophoneStartTimeout("The microphone did not start."));
    }, MICROPHONE_START_LIMIT_MS);
  });
  try {
    await Promise.race([starting, limit]);
  } finally {
    clearTimeout(timer);
  }
}
