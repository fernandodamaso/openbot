import { AVATAR_MIME_TYPES, avatarFileExtension } from "@openbot/contracts/avatar-images";
import { Directory, File, Paths } from "expo-file-system";
import { AppState } from "react-native";

const capacity = 20 * 1024 ** 2;
const suffixes = AVATAR_MIME_TYPES.map((mime) => ({ mime, suffix: `.${avatarFileExtension(mime)}` }));
const index = new Map<string, { url: string; uri: string | null; checked: number }>();
let ledger: { files: Map<string, { file: File; size: number }>; bytes: number } | null = null;
let timesInBackground = 0;

function invalidatePictures() {
  index.clear();
  ledger = null;
}

AppState.addEventListener("change", (status) => {
  if (status === "background") timesInBackground += 1;
});

function safeName(raw: string) {
  return raw.replace(/^\.+|[^\w.-]/gu, "_");
}

function pictureDirectory(...parts: string[]) {
  return new Directory(Paths.cache, "agent-avatars-v1", ...parts.map(safeName));
}

function readLedger() {
  const pending = [pictureDirectory()];
  const items: { file: File; size: number; time: number }[] = [];
  while (pending.length) {
    const folder = pending.pop();
    if (!folder) break;
    for (const child of folder.list()) {
      if (child instanceof Directory) pending.push(child);
      else items.push({ file: child, size: child.size, time: child.modificationTime ?? 0 });
    }
  }
  items.sort((a, b) => a.time - b.time);
  return {
    files: new Map(items.map(({ file, size }) => [file.uri, { file, size }])),
    bytes: items.reduce((total, item) => total + item.size, 0),
  };
}

function accountForWrite(written: File, replaced: readonly string[]) {
  if (ledger) {
    for (const uri of [...replaced, written.uri]) {
      ledger.bytes -= ledger.files.get(uri)?.size ?? 0;
      ledger.files.delete(uri);
    }
    const { size } = written;
    ledger.files.set(written.uri, { file: written, size });
    ledger.bytes += size;
  } else ledger = readLedger();
  if (ledger.bytes <= capacity) return;
  index.clear();
  for (const [uri, { file, size }] of ledger.files) {
    if (file.exists) file.delete();
    ledger.files.delete(uri);
    ledger.bytes -= size;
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
  if (cached?.url === url && cached.checked === timesInBackground) return cached.uri;
  try {
    if (cached?.url === url && cached.uri && new File(cached.uri).exists) {
      cached.checked = timesInBackground;
      return cached.uri;
    }
    const version = readVersion(url);
    if (!version) return null;
    const directory = pictureDirectory(...parts);
    let uri: string | null = null;
    for (const { suffix } of suffixes) {
      const candidate = new File(directory, version + suffix);
      if (!candidate.exists) continue;
      uri = candidate.uri;
      break;
    }
    index.set(key, { url, uri, checked: timesInBackground });
    return uri;
  } catch {
    return null;
  }
}

function persist(parts: string[], url: string, data: string) {
  const format = suffixes.find(({ mime }) => data.startsWith(`data:${mime};base64,`));
  if (!format) return data;
  const content = data.slice(data.indexOf(",") + 1);
  if (!content) return data;
  try {
    const version = readVersion(url);
    if (!version) return data;
    const directory = pictureDirectory(...parts);
    directory.create({ idempotent: true, intermediates: true });
    const destination = new File(directory, version + format.suffix);
    const staging = new File(directory, `${destination.name}.tmp`);
    staging.writeSync(content, { encoding: "base64" });
    staging.moveSync(destination, { overwrite: true });
    const replaced: string[] = [];
    for (const old of directory.list()) {
      if (!(old instanceof File) || old.name === destination.name) continue;
      replaced.push(old.uri);
      old.delete();
    }
    accountForWrite(destination, replaced);
    index.set(JSON.stringify(parts), { url, uri: destination.uri, checked: timesInBackground });
    return destination.uri;
  } catch {
    invalidatePictures();
    return data;
  }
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
  const uri = persist([server, agent], url, data);
  if (uri !== data && savedAgentAvatarNotice === null)
    savedAgentAvatarNotice = setTimeout(noticeSavedAgentAvatars, SAVED_NOTICE_DELAY_MS);
  return uri;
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
  invalidatePictures();
  try {
    const directory = pictureDirectory(...parts);
    if (directory.exists) directory.delete();
  } catch {}
}

export const deleteServerAvatars = (server: string) => removePictures(server);
export const deleteAgentAvatars = () => removePictures();
