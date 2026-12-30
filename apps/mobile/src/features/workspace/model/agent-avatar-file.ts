import type { AvatarMood } from "@openbot/brand/bloub-avatar-motion";
import { type Directory, File } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { nameHash, PLUSH_STYLE, renderPlushPicture } from "@/features/agents/model/plush/plush-picture";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import { savedAgentAvatar } from "./agent-avatar-cache";
import type { MobileAgent } from "./workspace-types";

export type AvatarFileAgent = Pick<
  MobileAgent,
  "serverId" | "id" | "avatarUrl" | "avatarSeed" | "avatarHue" | "avatarColor"
>;

interface AvatarFile {
  name: string;
  write: (file: File, wanted: () => boolean) => Promise<void> | null;
}

let renders: Promise<unknown> = Promise.resolve();

function afterOtherRenders(render: () => Promise<void>): Promise<void> {
  const turn = renders.then(() => new Promise((resolve) => setTimeout(resolve, 0))).then(render);
  renders = turn.catch(() => undefined);
  return turn;
}

const AVATAR_FILE_CACHE_LIMIT = 4_000;
const avatarFiles = new Map<string, AvatarFile>();

export function agentAvatarFile(agent: AvatarFileAgent, pixels: number, mood: AvatarMood = "idle"): AvatarFile {
  const photo = agent.avatarUrl ? savedAgentAvatar(agent.serverId, agent.id, agent.avatarUrl) : null;
  const key = photo ?? `${agent.avatarSeed}|${agent.avatarHue}|${agent.avatarColor}|${mood}|${pixels}`;
  const known = avatarFiles.get(key);
  if (known) return known;
  if (avatarFiles.size >= AVATAR_FILE_CACHE_LIMIT) avatarFiles.clear();
  const file = describeAvatarFile(agent, photo, pixels, mood);
  avatarFiles.set(key, file);
  return file;
}

function describeAvatarFile(
  agent: AvatarFileAgent,
  photo: string | null,
  pixels: number,
  mood: AvatarMood,
): AvatarFile {
  if (photo) {
    const source = new File(photo);
    return {
      name: `${nameHash(photo)}${source.extension}`,
      write: (file, wanted) => {
        if (!wanted()) return null;
        return Promise.resolve().then(async () => {
          if (!wanted()) return;
          await source.copy(file, { overwrite: true });
          if (!wanted()) await FileSystem.deleteAsync(file.uri, { idempotent: true }).catch(() => undefined);
        });
      },
    };
  }
  return {
    name: `${nameHash(`${PLUSH_STYLE}|${agent.avatarSeed}|${agent.avatarHue}${agent.avatarColor ? `|${agent.avatarColor}` : ""}${mood === "idle" ? "" : `|${mood}`}`)}.png`,
    write: (file, wanted) =>
      afterOtherRenders(async () => {
        if (!wanted()) return;
        const before = await FileSystem.getInfoAsync(file.uri);
        if (before.exists) return;
        const data = await renderPlushPicture({
          seed: agent.avatarSeed,
          hue: agent.avatarHue,
          color: agent.avatarColor,
          mood,
          pixels,
          saturation: 1,
        });
        if (!wanted()) return;
        const after = await FileSystem.getInfoAsync(file.uri);
        if (!after.exists) {
          await file.write(data, { encoding: "base64" });
          if (!wanted()) await FileSystem.deleteAsync(file.uri, { idempotent: true }).catch(() => undefined);
        }
      }),
  };
}

const wantedNames = new Map<string, ReadonlySet<string>>();
const writing = new Map<string, { generation: number; task: Promise<unknown> }>();
const listings = new Map<string, Set<Promise<void>>>();
const clearGenerations = new Map<string, number>();
const activityEpochs = new Map<string, number>();

function clearGeneration(uri: string): number {
  return clearGenerations.get(uri) ?? 0;
}

function nextActivityEpoch(uri: string): number {
  const next = (activityEpochs.get(uri) ?? 0) + 1;
  activityEpochs.set(uri, next);
  return next;
}

export function clearAvatarFolder(folder: Directory): void {
  const uri = folder.uri;
  clearGenerations.set(uri, clearGeneration(uri) + 1);
  const targetEpoch = nextActivityEpoch(uri);
  wantedNames.delete(uri);
  const inFlightListings = [...(listings.get(uri) ?? [])];
  const prefix = uri.endsWith("/") ? uri : `${uri}/`;
  const inFlightWrites = [...writing].filter(([fileUri]) => fileUri.startsWith(prefix)).map(([, entry]) => entry.task);
  try {
    if (folder.exists) folder.delete();
  } finally {
    if (inFlightListings.length > 0 || inFlightWrites.length > 0) {
      void Promise.allSettled([...inFlightListings, ...inFlightWrites]).then(() => {
        if ((activityEpochs.get(uri) ?? 0) !== targetEpoch) return;
        return FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      });
    }
  }
}

export function syncAvatarFolder(
  folder: Directory,
  named: ReadonlySet<string>,
  agents: readonly AvatarFileAgent[],
  pixels: number,
  label: string,
  moods: readonly AvatarMood[] = ["idle"],
): void {
  const uri = folder.uri;
  const generation = clearGeneration(uri);
  nextActivityEpoch(uri);
  wantedNames.set(uri, named);
  const fail = (error: unknown) => supportLog.add("warn", "app", `${label} not saved: ${supportLogValue(error)}`);
  const listing = Promise.resolve()
    .then(async () => {
      if (clearGeneration(uri) !== generation) return;
      await FileSystem.makeDirectoryAsync(uri, { intermediates: true });
      if (clearGeneration(uri) !== generation) {
        if (!wantedNames.has(uri)) {
          await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
        }
        return;
      }
      const names = await FileSystem.readDirectoryAsync(uri);
      if (clearGeneration(uri) !== generation) return;
      const present = new Set(names);
      writeMissingAvatars(folder, present, agents, pixels, moods, generation, fail);
      const wanted = wantedNames.get(uri);
      if (!wanted || clearGeneration(uri) !== generation) return;
      const stale = names.filter((name) => !wanted.has(name));
      if (stale.length > 0) {
        await Promise.allSettled(
          stale.map((name) => FileSystem.deleteAsync(new File(folder, name).uri, { idempotent: true })),
        );
      }
    })
    .catch(fail)
    .finally(() => {
      const active = listings.get(uri);
      if (!active) return;
      active.delete(listing);
      if (active.size === 0) listings.delete(uri);
    });
  const active = listings.get(uri);
  if (active) active.add(listing);
  else listings.set(uri, new Set([listing]));
}

function writeMissingAvatars(
  folder: Directory,
  present: ReadonlySet<string>,
  agents: readonly AvatarFileAgent[],
  pixels: number,
  moods: readonly AvatarMood[],
  generation: number,
  fail: (error: unknown) => void,
): void {
  const uri = folder.uri;
  const named = wantedNames.get(uri);
  for (const agent of agents)
    for (const mood of moods) {
      if (clearGeneration(uri) !== generation) return;
      const source = agentAvatarFile(agent, pixels, mood);
      if (!named?.has(source.name) || present.has(source.name)) continue;
      const file = new File(folder, source.name);
      const current = writing.get(file.uri);
      if (current && current.generation === generation) continue;
      const wanted = () => clearGeneration(uri) === generation && wantedNames.get(uri)?.has(source.name) === true;
      try {
        const written = current
          ? current.task.catch(() => undefined).then(() => (wanted() ? source.write(file, wanted) : null))
          : source.write(file, wanted);
        if (!written) continue;
        const entry = { generation, task: Promise.resolve<unknown>(undefined) };
        entry.task = written.catch(fail).finally(() => {
          if (writing.get(file.uri) === entry) writing.delete(file.uri);
        });
        writing.set(file.uri, entry);
      } catch (error) {
        fail(error);
      }
    }
}

export async function avatarFolderWritten(folder: Directory): Promise<void> {
  const active = listings.get(folder.uri);
  if (active) await Promise.allSettled([...active]);
  const prefix = folder.uri.endsWith("/") ? folder.uri : `${folder.uri}/`;
  await Promise.allSettled([...writing].filter(([uri]) => uri.startsWith(prefix)).map(([, entry]) => entry.task));
}
