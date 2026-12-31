import { avatarHeadColor, avatarStyleForSeed } from "@openbot/brand/bloub-avatar";
import type { AvatarMood } from "@openbot/brand/bloub-avatar-motion";
import type { AvatarColor, AvatarHue } from "@openbot/contracts/ipc";
import { ImageFormat, Skia } from "@shopify/react-native-skia";
import { Directory, File, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { focusEyes } from "./eyes-focus";
import { drawFlat, drawFlatEyes, flatGeometryKey, flatRestFrame, flatUnit } from "./flat-draw";
import { loadPlushArt } from "./plush-assets";
import { drawPlush } from "./plush-draw";
import { VIEW_BOX } from "./plush-felt";
import { plushGeometry, plushRestEyes, plushRestFrame } from "./plush-frames";

export const PLUSH_STYLE = "plush-4";
const FOLDER = "plush-avatars-v1";
const MAX_FILES = 400;
const EVICT_EVERY = 50;
const EXPORTED_AVATAR_SIZE = 44;

export type AvatarPart = "body" | "eyes";

export interface PlushPictureSpec {
  seed: string;
  hue: AvatarHue | null;
  color: AvatarColor | null;
  mood: AvatarMood;
  thinkingDots?: boolean;
  size?: number;
  pixels: number;
  saturation: number;
  part?: AvatarPart;
}

export function nameHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function pictureGeometry({ seed, mood, thinkingDots, size = EXPORTED_AVATAR_SIZE }: PlushPictureSpec) {
  return plushGeometry(seed, mood, thinkingDots, size);
}

export function plushPictureName(spec: PlushPictureSpec): string {
  const key =
    avatarStyleForSeed(spec.seed) === "flat" ? flatGeometryKey(spec.seed, spec.mood) : pictureGeometry(spec).key;
  const color = avatarHeadColor(spec.seed, spec.hue, spec.color);
  return `${nameHash(`${PLUSH_STYLE}|${key}|${color}|${spec.pixels}|${spec.saturation}${spec.part ? `|${spec.part}` : ""}`)}.png`;
}

export async function renderPlushPicture(spec: PlushPictureSpec): Promise<string> {
  const color = avatarHeadColor(spec.seed, spec.hue, spec.color);
  const isFlat = avatarStyleForSeed(spec.seed) === "flat";
  const geometry = isFlat ? null : pictureGeometry(spec);
  const art = geometry ? await loadPlushArt(geometry.shape, color, spec.pixels) : null;
  const surface = Skia.Surface.Make(spec.pixels, spec.pixels);
  if (!surface) throw new Error("The plush surface is unavailable.");
  let snapshot: ReturnType<typeof surface.makeImageSnapshot> | null = null;
  try {
    const canvas = surface.getCanvas();
    const { pixels, saturation, part } = spec;
    if (isFlat) {
      const frame = flatRestFrame(spec.seed, spec.mood);
      if (part === "eyes") {
        focusEyes(canvas, frame.eyes, pixels, flatUnit(pixels));
        drawFlatEyes(canvas, frame, pixels);
      } else {
        drawFlat(canvas, part === "body" ? { ...frame, eyes: [] } : frame, color, pixels, saturation);
      }
    } else if (geometry && art) {
      const frame = plushRestFrame(geometry);
      if (part === "eyes") focusEyes(canvas, plushRestEyes(geometry), pixels, pixels / VIEW_BOX);
      drawPlush(canvas, part === "body" ? { ...frame, eyes: [] } : frame, art, pixels, saturation, part !== "eyes");
    }
    surface.flush();
    snapshot = surface.makeImageSnapshot();
    return snapshot.encodeToBase64(ImageFormat.PNG);
  } finally {
    snapshot?.dispose();
    surface.dispose();
  }
}

const folder = () => new Directory(Paths.cache, FOLDER);
const saved = new Map<string, string>();
const drawnThisRun = new Set<string>();
const pending = new Map<string, Promise<string | null>>();
let queue: Promise<unknown> = Promise.resolve();
let writtenSinceEvict: number | null = null;

async function evict(directory: Directory): Promise<void> {
  writtenSinceEvict = 0;
  const names = await FileSystem.readDirectoryAsync(directory.uri);
  if (names.length <= MAX_FILES) return;
  const entries = await Promise.all(
    names.map(async (name) => {
      const file = new File(directory, name);
      const info = await FileSystem.getInfoAsync(file.uri);
      return info.exists && !info.isDirectory ? { name, uri: file.uri, modified: info.modificationTime } : null;
    }),
  );
  const files = entries.flatMap((entry) => (entry ? [entry] : []));
  if (files.length <= MAX_FILES) return;
  files.sort((a, b) => a.modified - b.modified);
  for (const file of files.slice(0, files.length - MAX_FILES)) {
    saved.delete(file.name);
    await FileSystem.deleteAsync(file.uri, { idempotent: true }).catch(() => undefined);
  }
}

const hasContent = (file: File) => file.exists && file.size > 0;

export function discardFailedPlushPicture(spec: PlushPictureSpec) {
  const name = plushPictureName(spec);
  saved.delete(name);
  try {
    const file = new File(folder(), name);
    if (drawnThisRun.has(name) && hasContent(file)) return;
    if (file.exists) file.delete();
  } catch {}
}

async function writePicture(directory: Directory, name: string, data: string): Promise<File> {
  const file = new File(directory, name);
  const staging = new File(directory, `${name}.tmp`);
  try {
    await staging.write(data, { encoding: "base64" });
    await staging.move(file, { overwrite: true });
  } catch (error) {
    await FileSystem.deleteAsync(staging.uri, { idempotent: true }).catch(() => undefined);
    throw error;
  }
  drawnThisRun.add(name);
  return file;
}

export function savedPlushPicture(spec: PlushPictureSpec): string | null {
  const name = plushPictureName(spec);
  const known = saved.get(name);
  if (known) return known;
  try {
    const file = new File(folder(), name);
    if (!hasContent(file)) return null;
    saved.set(name, file.uri);
    return file.uri;
  } catch {
    return null;
  }
}

const nextIdle = () => new Promise<void>((resolve) => requestIdleCallback(() => resolve()));

export function loadPlushPicture(spec: PlushPictureSpec): Promise<string | null> {
  const name = plushPictureName(spec);
  const known = savedPlushPicture(spec);
  if (known) return Promise.resolve(known);
  const current = pending.get(name);
  if (current) return current;
  const loading = queue
    .then(nextIdle)
    .then(async () => {
      const data = await renderPlushPicture(spec);
      const directory = folder();
      await FileSystem.makeDirectoryAsync(directory.uri, { intermediates: true });
      if (writtenSinceEvict === null || writtenSinceEvict >= EVICT_EVERY) await evict(directory);
      writtenSinceEvict = (writtenSinceEvict ?? 0) + 1;
      const file = await writePicture(directory, name, data);
      saved.set(name, file.uri);
      return file.uri;
    })
    .catch(() => null)
    .finally(() => pending.delete(name));
  queue = loading;
  pending.set(name, loading);
  return loading;
}
