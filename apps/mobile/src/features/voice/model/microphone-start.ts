import { supportLog } from "@/features/support/model/support-log";

const MICROPHONE_START_LIMIT_MS = 10_000;

export class MicrophoneStartTimeout extends Error {}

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
