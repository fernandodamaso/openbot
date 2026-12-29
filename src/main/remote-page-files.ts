import { randomUUID } from "node:crypto";
import { mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { decodeURIComponentSafely } from "@openbot/contracts/runtime-values";
import type { HostFileTarget } from "@openbot/contracts/team-protocol/file-ranges-v1";
import { Effect } from "effect";
import { PAGE_ASSET_EXTENSIONS, type RemotePageFiles } from "./file-preview-pages";
import { PermitGate } from "./permit-gate";

const PAGE_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  ...PAGE_ASSET_EXTENSIONS,
  ".ico",
  ".js",
  ".json",
  ".mjs",
  ".otf",
  ".ttf",
  ".woff",
  ".woff2",
]);
const PAGE_FILE_COUNT_LIMIT = 64;
const PAGE_BYTES_LIMIT = 50 * 1024 * 1024;
const PAGE_DOWNLOAD_SLOTS = 4;
const PAGE_FILE_BYTES_LIMIT = PAGE_BYTES_LIMIT / PAGE_DOWNLOAD_SLOTS;
const HTML_REFERENCE = /\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/giu;
const CSS_REFERENCE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"'()]+))\s*\)|@import\s+(?:"([^"]*)"|'([^']*)')/giu;

export type PageFileDownload = (siblingPath: string, maxBytes: number, signal?: AbortSignal) => Promise<Uint8Array>;

export function isHtmlPageName(name: string): boolean {
  return /\.html?$/iu.test(name);
}

export function remoteSiblingPath(pagePath: string, relativePath: string): string {
  const folderEnd = Math.max(pagePath.lastIndexOf("/"), pagePath.lastIndexOf("\\"));
  return `${pagePath.slice(0, folderEnd + 1)}${relativePath}`;
}

function remoteWorkspaceSiblingPath(pagePath: string, relativePath: string): string {
  const decodedPagePath = decodeURIComponentSafely(pagePath.trim());
  return remoteSiblingPath(decodedPagePath, relativePath).split("/").map(encodeURIComponent).join("/");
}

export function remotePageSibling(page: HostFileTarget, relativePath: string): HostFileTarget {
  if (page.kind === "shared") return { kind: "shared", path: remoteSiblingPath(page.path, relativePath) };
  return { ...page, path: remoteWorkspaceSiblingPath(page.path, relativePath), exactPath: true };
}

function pageFilePath(reference: string, from: string): string | undefined {
  const bare = reference.trim().split(/[?#]/u, 1)[0] ?? "";
  if (!bare || /^[a-z][a-z\d+.-]*:/iu.test(bare) || bare.startsWith("/") || bare.startsWith("\\")) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    return undefined;
  }
  if (/[\0\\:]/u.test(decoded)) return undefined;
  const path = posix.normalize(posix.join(from, decoded));
  if (path === ".." || path.startsWith("../") || posix.isAbsolute(path)) return undefined;
  if (path.split("/").some((segment) => !segment || segment.startsWith("."))) return undefined;
  return PAGE_FILE_EXTENSIONS.has(posix.extname(path).toLowerCase()) ? path : undefined;
}

function references(bytes: Uint8Array, pattern: RegExp, from: string): string[] {
  const text = new TextDecoder().decode(bytes);
  const paths = new Set<string>();
  for (const match of text.matchAll(pattern)) {
    const path = pageFilePath(match.slice(1).find((group) => group !== undefined) ?? "", from);
    if (path) paths.add(path);
  }
  return [...paths];
}

async function writePageFile(target: string, bytes: Uint8Array): Promise<boolean> {
  const incoming = `${target}.${randomUUID()}.part`;
  try {
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(incoming, bytes, { mode: 0o600 });
    await rename(incoming, target);
    return true;
  } catch {
    await rm(incoming, { force: true }).catch(() => undefined);
    return false;
  }
}

class PageFileSaver {
  readonly #slots = new PermitGate(PAGE_DOWNLOAD_SLOTS);
  #files = 0;
  #received = 0;

  constructor(
    private readonly folder: string,
    private readonly download: PageFileDownload,
    private readonly signal?: AbortSignal,
  ) {}

  async save(path: string): Promise<Uint8Array | null> {
    if (this.#files >= PAGE_FILE_COUNT_LIMIT) return null;
    this.#files += 1;
    return Effect.runPromise(this.#slots.withPermit(Effect.promise(() => this.#save(path))));
  }

  async #save(path: string): Promise<Uint8Array | null> {
    const maxBytes = Math.min(PAGE_FILE_BYTES_LIMIT, PAGE_BYTES_LIMIT - this.#received);
    if (maxBytes <= 0 || this.signal?.aborted) return null;
    const bytes = await this.download(path, maxBytes, this.signal).catch(() => null);
    if (!bytes) return null;
    this.#received += bytes.byteLength;
    if (bytes.byteLength > maxBytes || this.#received > PAGE_BYTES_LIMIT || this.signal?.aborted) return null;
    return (await writePageFile(join(this.folder, ...path.split("/")), bytes)) ? bytes : null;
  }
}

export async function remotePreviewFiles(
  folder: string,
  download: PageFileDownload,
): Promise<RemotePageFiles | undefined> {
  const realFolder = await mkdir(folder, { recursive: true, mode: 0o700 })
    .then(() => realpath(folder))
    .catch(() => null);
  if (realFolder === null) return undefined;
  const stopped = new AbortController();
  const saver = new PageFileSaver(realFolder, download, stopped.signal);
  const saves = new Map<string, Promise<boolean>>();
  return {
    folder: realFolder,
    prepare: (path) => {
      const save = saves.get(path) ?? saver.save(path).then((bytes) => bytes !== null);
      saves.set(path, save);
      return save;
    },
    stop: () => stopped.abort(),
  };
}

export async function writeRemotePage(
  folder: string,
  page: { name: string; bytes: Uint8Array },
  download: PageFileDownload,
): Promise<string> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const saver = new PageFileSaver(folder, download);
  const queue = [...references(page.bytes, HTML_REFERENCE, "."), ...references(page.bytes, CSS_REFERENCE, ".")];
  const seen = new Set<string>();
  const next = (): string | undefined => {
    while (queue.length > 0 && seen.size < PAGE_FILE_COUNT_LIMIT) {
      const path = queue.shift();
      if (path && !seen.has(path)) {
        seen.add(path);
        return path;
      }
    }
    return undefined;
  };
  const worker = async (): Promise<void> => {
    for (let path = next(); path !== undefined; path = next()) {
      const bytes = await saver.save(path);
      if (bytes && path.toLowerCase().endsWith(".css"))
        queue.push(...references(bytes, CSS_REFERENCE, posix.dirname(path)));
    }
  };
  await Promise.all(Array.from({ length: PAGE_DOWNLOAD_SLOTS }, worker));
  const pagePath = join(folder, page.name);
  await writeFile(pagePath, page.bytes, { mode: 0o600 });
  return pagePath;
}
