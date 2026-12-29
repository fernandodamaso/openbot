import { File, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { createListeners } from "@/shared/lib/listeners";
import type { ImageDimensions } from "./image-dimensions";

interface DimensionStorage {
  read(): Promise<string | null> | string | null;
  write(text: string): Promise<void> | void;
  remove?: () => Promise<void> | void;
}

const STORAGE_NAME = "chat-image-dimensions-v1.json";
const LIMIT = 500;
const SAVE_DELAY_MS = 1_000;
const DRAFT_PREFIX = "mobile-draft-attachment-";

function isDimension(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 100_000;
}

function decodeSavedSizes(value: unknown): [string, ImageDimensions][] {
  if (!Array.isArray(value)) return [];
  return value.slice(-LIMIT).flatMap((entry): [string, ImageDimensions][] => {
    if (!Array.isArray(entry)) return [];
    const [id, width, height] = entry;
    return typeof id === "string" && id.length <= 200 && isDimension(width) && isDimension(height)
      ? [[id, { width, height }]]
      : [];
  });
}

function createImageDimensionCache(storage: DimensionStorage) {
  const sizes = new Map<string, ImageDimensions>();
  const { subscribe, notify } = createListeners();
  let loadStarted = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let writeQueue: Promise<void> = Promise.resolve();

  function enqueueWrite(work: () => Promise<void>): void {
    writeQueue = writeQueue.then(work, work).catch(() => undefined);
  }

  function startLoad() {
    if (loadStarted) return;
    loadStarted = true;
    const expected = generation;
    void writeQueue
      .then(() => (generation === expected ? storage.read() : null))
      .then((text) => {
        if (generation !== expected || !text) return;
        let changed = false;
        for (const [id, size] of decodeSavedSizes(JSON.parse(text))) {
          if (!sizes.has(id)) {
            sizes.set(id, size);
            changed = true;
          }
        }
        if (changed) notify();
      })
      .catch(() => undefined);
  }

  function save(expected: number) {
    saveTimer = null;
    if (generation !== expected) return;
    const entries = [...sizes]
      .filter(([id]) => !id.startsWith(DRAFT_PREFIX))
      .map(([id, size]) => [id, size.width, size.height]);
    const serialized = JSON.stringify(entries);
    enqueueWrite(async () => {
      if (generation !== expected) return;
      await storage.write(serialized);
    });
  }

  return {
    subscribe,
    get(id: string): ImageDimensions | null {
      startLoad();
      return sizes.get(id) ?? null;
    },
    remember(id: string, size: ImageDimensions) {
      startLoad();
      const known = sizes.get(id);
      if (known?.width === size.width && known.height === size.height) return;
      sizes.delete(id);
      sizes.set(id, size);
      if (sizes.size > LIMIT) {
        const oldest = sizes.keys().next().value;
        if (oldest !== undefined) sizes.delete(oldest);
      }
      notify();
      if (id.startsWith(DRAFT_PREFIX) || saveTimer !== null) return;
      const expected = generation;
      saveTimer = setTimeout(() => save(expected), SAVE_DELAY_MS);
    },
    clear() {
      generation += 1;
      loadStarted = true;
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      sizes.clear();
      notify();
      const remove = storage.remove;
      if (remove) enqueueWrite(async () => remove());
    },
  };
}

function dimensionFile() {
  return new File(Paths.cache, STORAGE_NAME);
}

export const chatImageDimensionCache = createImageDimensionCache({
  read: async () => {
    const file = dimensionFile();
    if (!file.exists) return null;
    return file.text();
  },
  write: async (text) => {
    await dimensionFile().write(text);
  },
  remove: async () => {
    await FileSystem.deleteAsync(dimensionFile().uri, { idempotent: true });
  },
});

export function deleteImageDimensionCache(): void {
  chatImageDimensionCache.clear();
}
