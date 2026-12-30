const MICROPHONE_START_LIMIT_MS = 10_000;
const MICROPHONE_ACCESS_CHECK_MS = 1_000;

export class MicrophoneStartTimeout extends Error {}

export async function browserMicrophoneAllowed(): Promise<boolean> {
  const { state } = await navigator.permissions.query({ name: "microphone" });
  return state === "granted";
}

export async function openDictationMicrophone(microphoneAllowed: () => Promise<boolean>): Promise<MediaStream> {
  const opening = navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  const limit = startLimit(microphoneAllowed);
  try {
    return await Promise.race([opening, limit.reached]);
  } catch (error) {
    if (error instanceof MicrophoneStartTimeout) releaseWhenOpen(opening);
    throw error;
  } finally {
    limit.cancel();
  }
}

function startLimit(microphoneAllowed: () => Promise<boolean>) {
  const { promise: reached, reject } = Promise.withResolvers<never>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelled = false;
  const watch = async () => {
    const allowed = await microphoneAllowed().catch(() => false);
    if (cancelled) return;
    timer = allowed
      ? setTimeout(() => reject(new MicrophoneStartTimeout()), MICROPHONE_START_LIMIT_MS)
      : setTimeout(() => void watch(), MICROPHONE_ACCESS_CHECK_MS);
  };
  void watch();
  return {
    reached,
    cancel: () => {
      cancelled = true;
      clearTimeout(timer);
    },
  };
}

function releaseWhenOpen(opening: Promise<MediaStream>): void {
  opening.then(
    (stream) => {
      for (const track of stream.getTracks()) track.stop();
    },
    () => undefined,
  );
}
