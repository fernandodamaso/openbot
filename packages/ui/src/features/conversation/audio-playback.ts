let playingAudio: HTMLAudioElement | null = null;

export function pauseOtherAudio(audio: HTMLAudioElement): void {
  if (playingAudio === audio) return;
  playingAudio?.pause();
  playingAudio = audio;
  audio.addEventListener(
    "pause",
    () => {
      if (playingAudio === audio) playingAudio = null;
    },
    { once: true },
  );
}
