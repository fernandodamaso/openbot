const LEVEL_SAMPLES = 20;
const LASTING_RANK = 6;
const LASTING_HEADROOM_DB = 8;
const LEVEL_FALL_DB = 0.05;

export function createSpeechLevel() {
  let levels: number[] = [];
  let peakDb = Number.NEGATIVE_INFINITY;
  let lastingDb = Number.NEGATIVE_INFINITY;
  let peakLasted = false;
  let voiceDb = Number.NEGATIVE_INFINITY;

  const turnLoudestDb = () => (peakLasted ? Math.min(peakDb, lastingDb + LASTING_HEADROOM_DB) : peakDb);

  return {
    turnLoudestDb,
    keepVoice(db: number): void {
      voiceDb = Math.max(voiceDb, db);
    },
    startTurn(loudSamples: number): void {
      levels = loudSamples > 0 ? levels.slice(-loudSamples) : [];
      peakDb = Math.max(...levels);
      lastingDb = Number.NEGATIVE_INFINITY;
      peakLasted = false;
    },
    hear(db: number): void {
      voiceDb -= LEVEL_FALL_DB;
      peakDb = Math.max(db, peakDb - LEVEL_FALL_DB);
      levels = [...levels, db].slice(-LEVEL_SAMPLES);
      const rankedDb = levels.toSorted((a, b) => b - a)[LASTING_RANK - 1] ?? Number.NEGATIVE_INFINITY;
      lastingDb = Math.max(rankedDb, lastingDb - LEVEL_FALL_DB);
      peakLasted ||= lastingDb + LASTING_HEADROOM_DB >= peakDb;
    },
    earlierVoiceDb: () => voiceDb,
  };
}

export type SpeechLevel = ReturnType<typeof createSpeechLevel>;
