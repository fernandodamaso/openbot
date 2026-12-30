const MICROPHONE_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  video: false,
};

function stopTracks(stream: MediaStream | undefined): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export function createLiveMicrophone(deps: {
  usable: () => boolean;
  use: (stream: MediaStream) => Promise<void>;
  lost: (error: unknown) => void;
}) {
  let current: MediaStream | undefined;
  let request = 0;
  let opening = false;
  let needed = false;
  let triedAfterEnd = false;
  let triedAfterSilence = false;

  function watch(stream: MediaStream): void {
    current = stream;
    for (const track of stream.getAudioTracks())
      track.addEventListener("ended", () => {
        if (current === stream) ended();
      });
    if (stream.getAudioTracks().some((track) => track.readyState === "ended")) ended();
  }

  function ended(): void {
    needed = true;
    if (!deps.usable()) return;
    if (triedAfterEnd) {
      deps.lost(new DOMException("The microphone stream ended.", "NotReadableError"));
      return;
    }
    triedAfterEnd = true;
    void reopen();
  }

  async function reopen(): Promise<void> {
    request += 1;
    const own = request;
    opening = true;
    needed = true;
    stopTracks(current);
    try {
      const stream = await navigator.mediaDevices.getUserMedia(MICROPHONE_CONSTRAINTS);
      if (own !== request || !deps.usable()) {
        stopTracks(stream);
        return;
      }
      needed = false;
      watch(stream);
      await deps.use(stream);
    } catch (error) {
      if (own !== request) return;
      needed = true;
      deps.lost(error);
    } finally {
      if (own === request) opening = false;
    }
  }

  function cancelOpening(): void {
    request += 1;
    opening = false;
  }

  return {
    async open(): Promise<MediaStream> {
      const stream = await navigator.mediaDevices.getUserMedia(MICROPHONE_CONSTRAINTS);
      watch(stream);
      return stream;
    },
    opening: () => opening,
    heard(): void {
      triedAfterEnd = false;
      triedAfterSilence = false;
      needed = false;
    },
    silent(): void {
      if (triedAfterSilence || !deps.usable()) return;
      triedAfterSilence = true;
      void reopen();
    },
    replaceAtUnmute(): void {
      needed = true;
    },
    pause: cancelOpening,
    resume(): boolean {
      const replace = needed || triedAfterSilence;
      triedAfterEnd = false;
      triedAfterSilence = false;
      if (!replace || !deps.usable()) return false;
      void reopen();
      return true;
    },
    release(): void {
      cancelOpening();
      needed = false;
      triedAfterEnd = false;
      triedAfterSilence = false;
      stopTracks(current);
      current = undefined;
    },
  };
}
