import { File, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { useEffect, useSyncExternalStore } from "react";
import { createListeners } from "@/shared/lib/listeners";

export const WAVEFORM_BARS = 48;
const SAVED_LIMIT = 200;
const SAVE_DELAY_MS = 1_000;
const STORAGE_NAME = "chat-audio-waveforms-v1.json";

export interface WaveformJob {
  id: string;
}

export interface WaveformResult {
  id: string;
  peaks: number[] | null;
}

export type Waveform = readonly number[] | "failed" | undefined;

const waveforms = new Map<string, readonly number[] | "failed">();
const sources = new Map<string, { uri: string; generation: number }>();
const { subscribe, notify: emit } = createListeners();
let jobs: readonly WaveformJob[] = [];
let loadStarted = false;
let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
let writeQueue: Promise<void> = Promise.resolve();

function storage() {
  return new File(Paths.cache, STORAGE_NAME);
}

function enqueueWrite(work: () => Promise<void>): void {
  writeQueue = writeQueue.then(work, work).catch(() => undefined);
}

function isPeaks(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === WAVEFORM_BARS &&
    value.every((peak) => typeof peak === "number" && peak >= 0 && peak <= 1)
  );
}

function decodeSaved(value: unknown): [string, number[]][] {
  if (!Array.isArray(value)) return [];
  return value.slice(-SAVED_LIMIT).flatMap((entry): [string, number[]][] => {
    if (!Array.isArray(entry)) return [];
    const [key, peaks] = entry;
    return typeof key === "string" && key.length <= 300 && isPeaks(peaks) ? [[key, peaks]] : [];
  });
}

function ensureLoaded() {
  if (loadStarted) return;
  loadStarted = true;
  const expected = generation;
  void writeQueue
    .then(async () => {
      if (generation !== expected) return;
      const file = storage();
      if (file.exists) {
        const text = await file.text();
        if (generation !== expected) return;
        for (const [key, peaks] of decodeSaved(JSON.parse(text))) {
          if (!waveforms.has(key)) waveforms.set(key, peaks);
        }
      }
    })
    .catch(() => {
      if (generation === expected) waveforms.clear();
    })
    .finally(() => {
      if (generation === expected) {
        loaded = true;
        emit();
      }
    });
}

function scheduleSave() {
  if (saveTimer !== null) return;
  const expected = generation;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (generation !== expected) return;
    const entries = [...waveforms].filter(([, peaks]) => peaks !== "failed").slice(-SAVED_LIMIT);
    const serialized = JSON.stringify(entries);
    enqueueWrite(async () => {
      if (generation !== expected) return;
      await storage().write(serialized);
    });
  }, SAVE_DELAY_MS);
}

export function deleteAudioWaveforms(): void {
  generation += 1;
  loadStarted = true;
  loaded = true;
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  waveforms.clear();
  sources.clear();
  jobs = [];
  emit();
  const uri = storage().uri;
  enqueueWrite(() => FileSystem.deleteAsync(uri, { idempotent: true }));
}

export function useWaveformJobs(): readonly WaveformJob[] {
  return useSyncExternalStore(subscribe, () => jobs);
}

export async function readWaveformSource(id: string): Promise<string> {
  const source = sources.get(id);
  if (!source || source.generation !== generation) return "";
  try {
    return await new File(source.uri).base64();
  } catch {
    return "";
  }
}

export function receiveWaveformResult(result: WaveformResult) {
  const source = sources.get(result.id);
  if (!source || source.generation !== generation) {
    if (jobs.some((job) => job.id === result.id)) {
      jobs = jobs.filter((job) => job.id !== result.id);
      emit();
    }
    return;
  }
  sources.delete(result.id);
  jobs = jobs.filter((job) => job.id !== result.id);
  if (result.peaks && isPeaks(result.peaks)) {
    waveforms.delete(result.id);
    waveforms.set(result.id, result.peaks);
    scheduleSave();
  } else waveforms.set(result.id, "failed");
  emit();
}

export function useAudioWaveform(key: string, uri: string | null): Waveform {
  const waveform = useSyncExternalStore(subscribe, () => waveforms.get(key));
  const ready = useSyncExternalStore(subscribe, () => loaded);
  useEffect(() => {
    ensureLoaded();
    if (!ready || !uri || waveforms.has(key) || sources.has(key)) return;
    sources.set(key, { uri, generation });
    jobs = [...jobs, { id: key }];
    emit();
  }, [key, uri, ready]);
  return waveform;
}
