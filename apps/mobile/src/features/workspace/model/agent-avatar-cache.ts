import { AVATAR_MIME_TYPES, avatarFileExtension } from "@openbot/contracts/avatar-images";
import { Directory, File, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { AppState } from "react-native";

const capacity = 20 * 1024 ** 2;
const suffixes = AVATAR_MIME_TYPES.map((mime) => ({ mime, suffix: `.${avatarFileExtension(mime)}` }));
const index = new Map<string, { url: string; uri: string | null }>();
const diskIndex = new Map<string, string>();
let diskIndexWarmed = false;
let diskIndexWarming: Promise<void> | null = null;
let ledger: { files: Map<string, { uri: string; size: number }>; bytes: number } | null = null;
let globalGeneration = 0;
const serverGenerations = new Map<string, number>();
let writeQueue: Promise<unknown> = Promise.resolve();
let wasInBackground = false;

function serverGenerationKey(server: string): string {
  return safeName(server);
}

function serverGeneration(serverKey: string): number {
  return serverGenerations.get(serverKey) ?? 0;
}

function isStale(serverKey: string, globalGen: number, serverGen: number): boolean {
  return globalGeneration !== globalGen || serverGeneration(serverKey) !== serverGen;
}

function invalidatePictures() {
  index.clear();
  diskIndex.clear();
  diskIndexWarmed = false;
  ledger = null;
}

function safeName(raw: string) {
  return raw.replace(/^\.+|[^\w.-]/gu, "_");
}

function pictureDirectory(...parts: string[]) {
  return new Directory(Paths.cache, "agent-avatars-v1", ...parts.map(safeName));
}

function diskKey(parts: readonly string[], version: string): string {
  return `${parts.map(safeName).join("/")}/${version}`;
}

function versionWithoutSuffix(fileName: string): string | null {
  for (const { suffix } of suffixes) {
    if (fileName.endsWith(suffix)) return fileName.slice(0, -suffix.length);
  }
  return null;
}

function removeFromLedger(uri: string): void {
  if (!ledger) return;
  const existing = ledger.files.get(uri);
  if (existing && ledger.files.delete(uri)) {
    ledger.bytes = Math.max(0, ledger.bytes - existing.size);
  }
}

async function readLedgerAsync(globalGen: number) {
  const root = pictureDirectory();
  const rootInfo = await FileSystem.getInfoAsync(root.uri);
  if (!rootInfo.exists || globalGeneration !== globalGen) {
    return { files: new Map<string, { uri: string; size: number }>(), bytes: 0 };
  }
  const scannedServerGens = new Map<string, number>();
  const pending: { dir: Directory; relParts: string[]; serverKey: string | null }[] = [
    { dir: root, relParts: [], serverKey: null },
  ];
  const items: { uri: string; size: number; time: number; key: string | null; serverKey: string | null }[] = [];
  while (pending.length) {
    const current = pending.pop();
    if (!current || globalGeneration !== globalGen) break;
    if (current.serverKey !== null) {
      const capturedGen = scannedServerGens.get(current.serverKey);
      if (capturedGen !== undefined && serverGeneration(current.serverKey) !== capturedGen) continue;
    }
    let names: string[];
    try {
      names = await FileSystem.readDirectoryAsync(current.dir.uri);
    } catch {
      continue;
    }
    for (const name of names) {
      if (globalGeneration !== globalGen) break;
      const itemServerKey = current.serverKey ?? name;
      if (current.serverKey === null && !scannedServerGens.has(itemServerKey)) {
        scannedServerGens.set(itemServerKey, serverGeneration(itemServerKey));
      }
      const capturedGen = scannedServerGens.get(itemServerKey);
      if (capturedGen !== undefined && serverGeneration(itemServerKey) !== capturedGen) continue;
      const childFile = new File(current.dir, name);
      const info = await FileSystem.getInfoAsync(childFile.uri);
      if (!info.exists) continue;
      if (capturedGen !== undefined && serverGeneration(itemServerKey) !== capturedGen) continue;
      if (info.isDirectory) {
        pending.push({
          dir: new Directory(current.dir, name),
          relParts: [...current.relParts, name],
          serverKey: itemServerKey,
        });
      } else {
        const version = versionWithoutSuffix(name);
        items.push({
          uri: childFile.uri,
          size: info.size,
          time: info.modificationTime,
          key: version && current.relParts.length > 0 ? `${current.relParts.join("/")}/${version}` : null,
          serverKey: current.serverKey,
        });
      }
    }
  }
  const freshItems = items.filter((item) => {
    if (globalGeneration !== globalGen) return false;
    if (item.serverKey === null) return true;
    const capturedGen = scannedServerGens.get(item.serverKey);
    return capturedGen === undefined || serverGeneration(item.serverKey) === capturedGen;
  });
  freshItems.sort((a, b) => a.time - b.time);
  if (globalGeneration === globalGen) {
    for (const item of freshItems) {
      if (item.key && !diskIndex.has(item.key)) diskIndex.set(item.key, item.uri);
    }
    diskIndexWarmed = true;
  }
  return {
    files: new Map(freshItems.map(({ uri, size }) => [uri, { uri, size }])),
    bytes: freshItems.reduce((total, item) => total + item.size, 0),
  };
}

function warmDiskIndexAsync(): Promise<void> {
  if (diskIndexWarmed) return Promise.resolve();
  if (diskIndexWarming) return diskIndexWarming;
  const globalGen = globalGeneration;
  const run = readLedgerAsync(globalGen)
    .then((scanned) => {
      if (globalGeneration === globalGen && !ledger) ledger = scanned;
    })
    .catch(() => undefined)
    .finally(() => {
      if (diskIndexWarming === run) diskIndexWarming = null;
    });
  diskIndexWarming = run;
  return run;
}

async function reconcileAfterBackgroundAsync(): Promise<void> {
  const globalGen = globalGeneration;
  try {
    const rootInfo = await FileSystem.getInfoAsync(pictureDirectory().uri);
    if (globalGeneration !== globalGen) return;
    if (!rootInfo.exists) {
      invalidatePictures();
      return;
    }
    const checked = new Map<string, boolean>();
    const verifyExists = async (uri: string): Promise<boolean> => {
      const known = checked.get(uri);
      if (known !== undefined) return known;
      const info = await FileSystem.getInfoAsync(uri);
      const exists = info.exists && !info.isDirectory;
      checked.set(uri, exists);
      return exists;
    };
    for (const [key, entry] of [...index.entries()]) {
      if (globalGeneration !== globalGen) return;
      if (!entry.uri) continue;
      const exists = await verifyExists(entry.uri);
      if (globalGeneration !== globalGen) return;
      if (!exists) {
        if (index.get(key)?.uri === entry.uri) index.delete(key);
        removeFromLedger(entry.uri);
      }
    }
    for (const [dKey, dUri] of [...diskIndex.entries()]) {
      if (globalGeneration !== globalGen) return;
      const exists = await verifyExists(dUri);
      if (globalGeneration !== globalGen) return;
      if (!exists) {
        if (diskIndex.get(dKey) === dUri) diskIndex.delete(dKey);
        for (const [key, entry] of [...index.entries()]) {
          if (entry.uri === dUri) index.delete(key);
        }
        removeFromLedger(dUri);
      }
    }
  } catch {}
}

AppState.addEventListener("change", (status) => {
  if (status === "background") {
    wasInBackground = true;
  } else if (status === "active" && wasInBackground) {
    wasInBackground = false;
    void reconcileAfterBackgroundAsync();
  }
});

async function accountForWriteAsync(
  written: File,
  replaced: readonly string[],
  serverKey: string,
  globalGen: number,
  serverGen: number,
) {
  if (isStale(serverKey, globalGen, serverGen)) return;
  const info = await FileSystem.getInfoAsync(written.uri);
  if (isStale(serverKey, globalGen, serverGen) || !info.exists || info.isDirectory) return;
  if (ledger) {
    for (const uri of [...replaced, written.uri]) removeFromLedger(uri);
    ledger.files.set(written.uri, { uri: written.uri, size: info.size });
    ledger.bytes += info.size;
  } else {
    const scanned = await readLedgerAsync(globalGen);
    if (globalGeneration !== globalGen) return;
    if (!ledger) ledger = scanned;
    if (!isStale(serverKey, globalGen, serverGen) && !ledger.files.has(written.uri)) {
      ledger.files.set(written.uri, { uri: written.uri, size: info.size });
      ledger.bytes += info.size;
    }
  }
  if (globalGeneration !== globalGen || !ledger || ledger.bytes <= capacity) return;
  for (const [uri, { size }] of [...ledger.files.entries()]) {
    if (globalGeneration !== globalGen || !ledger) return;
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
    if (globalGeneration !== globalGen || !ledger) return;
    if (ledger.files.delete(uri)) {
      ledger.bytes = Math.max(0, ledger.bytes - size);
    }
    for (const [k, entry] of [...index.entries()]) if (entry.uri === uri) index.delete(k);
    for (const [dk, dUri] of [...diskIndex.entries()]) if (dUri === uri) diskIndex.delete(dk);
    if (ledger.bytes <= capacity) break;
  }
}

function readVersion(url: string) {
  const value = new URL(url).searchParams.get("v");
  return value ? safeName(value) : null;
}

function readCached(parts: string[], url: string) {
  const key = JSON.stringify(parts);
  const cached = index.get(key);
  if (cached?.url === url) return cached.uri;
  try {
    const version = readVersion(url);
    if (!version) return null;
    const dKey = diskKey(parts, version);
    const knownUri = diskIndex.get(dKey);
    if (knownUri) {
      index.set(key, { url, uri: knownUri });
      return knownUri;
    }
    if (diskIndexWarmed) {
      index.set(key, { url, uri: null });
      return null;
    }
    void warmDiskIndexAsync();
    const directory = pictureDirectory(...parts);
    let uri: string | null = null;
    for (const { suffix } of suffixes) {
      const candidate = new File(directory, version + suffix);
      if (!candidate.exists) continue;
      uri = candidate.uri;
      diskIndex.set(dKey, uri);
      break;
    }
    index.set(key, { url, uri });
    return uri;
  } catch {
    return null;
  }
}

function persist(parts: string[], url: string, data: string, notifyAgentSaved = false) {
  const format = suffixes.find(({ mime }) => data.startsWith(`data:${mime};base64,`));
  if (!format) return data;
  const content = data.slice(data.indexOf(",") + 1);
  if (!content) return data;
  let version: string | null;
  try {
    version = readVersion(url);
  } catch {
    return data;
  }
  if (!version) return data;
  const key = JSON.stringify(parts);
  const serverKey = serverGenerationKey(parts[0] ?? "");
  const directory = pictureDirectory(...parts);
  const destination = new File(directory, version + format.suffix);
  const existing = index.get(key);
  if (existing?.url === url && existing.uri === destination.uri) return destination.uri;
  const globalGen = globalGeneration;
  const serverGen = serverGeneration(serverKey);
  const dKey = diskKey(parts, version);
  const task = writeQueue
    .then(async () => {
      if (isStale(serverKey, globalGen, serverGen)) return;
      await FileSystem.makeDirectoryAsync(directory.uri, { intermediates: true });
      if (isStale(serverKey, globalGen, serverGen)) return;
      const staging = new File(directory, `${destination.name}.tmp`);
      try {
        await staging.write(content, { encoding: "base64" });
        if (isStale(serverKey, globalGen, serverGen)) {
          await FileSystem.deleteAsync(staging.uri, { idempotent: true }).catch(() => undefined);
          return;
        }
        await staging.move(destination, { overwrite: true });
      } catch (error) {
        await FileSystem.deleteAsync(staging.uri, { idempotent: true }).catch(() => undefined);
        throw error;
      }
      if (isStale(serverKey, globalGen, serverGen)) {
        await FileSystem.deleteAsync(destination.uri, { idempotent: true }).catch(() => undefined);
        return;
      }
      const replaced: string[] = [];
      const names = await FileSystem.readDirectoryAsync(directory.uri).catch((): string[] => []);
      for (const name of names) {
        if (name === destination.name) continue;
        const old = new File(directory, name);
        replaced.push(old.uri);
        await FileSystem.deleteAsync(old.uri, { idempotent: true }).catch(() => undefined);
      }
      await accountForWriteAsync(destination, replaced, serverKey, globalGen, serverGen);
      if (isStale(serverKey, globalGen, serverGen)) {
        await FileSystem.deleteAsync(destination.uri, { idempotent: true }).catch(() => undefined);
        return;
      }
      index.set(key, { url, uri: destination.uri });
      diskIndex.set(dKey, destination.uri);
      if (notifyAgentSaved && savedAgentAvatarNotice === null) {
        savedAgentAvatarNotice = setTimeout(noticeSavedAgentAvatars, SAVED_NOTICE_DELAY_MS);
      }
    })
    .catch(() => {
      if (!isStale(serverKey, globalGen, serverGen)) invalidatePictures();
    });
  writeQueue = task;
  return data;
}

export function savedChannelImage(server: string, channel: string, url: string) {
  return readCached([server, "_channels", channel], url);
}

export function saveChannelImage(server: string, channel: string, url: string, data: string) {
  return persist([server, "_channels", channel], url, data);
}

export function savedAgentAvatar(server: string, agent: string, url: string) {
  return readCached([server, agent], url);
}

function saveAgentAvatar(server: string, agent: string, url: string, data: string) {
  return persist([server, agent], url, data, true);
}

export function avatarForQuery(server: string | undefined, agent: string | undefined, url: string | null | undefined) {
  if (!server || !agent || !url) return undefined;
  return () => savedAgentAvatar(server, agent, url) ?? undefined;
}

export function saveUploadedAvatar(
  server: string,
  agent: string,
  url: string,
  image: { mimeType: string; base64: string },
) {
  return saveAgentAvatar(server, agent, url, `data:${image.mimeType};base64,${image.base64}`);
}

const SAVED_NOTICE_DELAY_MS = 1_000;
let savedAgentAvatars = 0;
let savedAgentAvatarNotice: ReturnType<typeof setTimeout> | null = null;
const savedAgentAvatarListeners = new Set<() => void>();

function noticeSavedAgentAvatars() {
  savedAgentAvatarNotice = null;
  savedAgentAvatars += 1;
  for (const listener of savedAgentAvatarListeners) listener();
}

export function subscribeSavedAgentAvatars(listener: () => void): () => void {
  savedAgentAvatarListeners.add(listener);
  return () => savedAgentAvatarListeners.delete(listener);
}

export function savedAgentAvatarCount() {
  return savedAgentAvatars;
}

export async function agentAvatarDataUrl(location: string) {
  if (location.startsWith("data:")) return location;
  const source = new File(location);
  const format = suffixes.find(({ suffix }) => source.name.endsWith(suffix));
  if (format === undefined) throw new Error("The agent avatar has an unknown type.");
  const encoded = await source.base64();
  return `data:${format.mime};base64,${encoded}`;
}

function removePictures(...parts: string[]) {
  const server = parts[0];
  const serverKey = server !== undefined ? serverGenerationKey(server) : undefined;
  if (parts.length === 0) {
    globalGeneration += 1;
    serverGenerations.clear();
    invalidatePictures();
  } else if (server !== undefined && serverKey !== undefined) {
    serverGenerations.set(serverKey, serverGeneration(serverKey) + 1);
    const keyPrefix = `[${JSON.stringify(server)},`;
    const diskPrefix = `${serverKey}/`;
    const dirUri = pictureDirectory(...parts).uri;
    const dirPrefix = dirUri.endsWith("/") ? dirUri : `${dirUri}/`;
    for (const key of [...index.keys()]) {
      if (key.startsWith(keyPrefix)) index.delete(key);
    }
    for (const dKey of [...diskIndex.keys()]) {
      if (dKey.startsWith(diskPrefix)) diskIndex.delete(dKey);
    }
    if (ledger) {
      for (const uri of [...ledger.files.keys()]) {
        if (uri.startsWith(dirPrefix)) removeFromLedger(uri);
      }
    }
  }
  const directory = pictureDirectory(...parts);
  try {
    if (directory.exists) directory.delete();
  } catch {}
  const targetGlobalGen = globalGeneration;
  const targetServerGen = serverKey !== undefined ? serverGeneration(serverKey) : 0;
  writeQueue = writeQueue.then(async () => {
    const unchanged =
      globalGeneration === targetGlobalGen &&
      (serverKey === undefined || serverGeneration(serverKey) === targetServerGen);
    if (!unchanged) return;
    await FileSystem.deleteAsync(directory.uri, { idempotent: true }).catch(() => undefined);
  });
}

export const deleteServerAvatars = (server: string) => removePictures(server);
export const deleteAgentAvatars = () => removePictures();
