import { randomUUID } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";
import {
  type ChatVisualDocumentOptions,
  chatVisualStandaloneUrl,
  isChatVisualMimeType,
} from "@openbot/contracts/chat-visual";
import { ATTACHMENT_LIMITS, PAGE_FILE_LIMIT } from "@openbot/contracts/input-limits";
import { isFilePreviewPageUrl } from "@openbot/contracts/ipc";
import { runCauseEffect } from "../backend/effect-boundary";
import { isPathInside } from "../backend/path-containment";
import {
  attachmentDocumentHeaders,
  backdropPauseHead,
  chatVisualResponse,
  isBackdropBridgeUrl,
  isStandaloneChatVisual,
  staticChatVisualOptions,
} from "./chat-visual-protocol";
import { inlineContentDisposition } from "./content-disposition";
import { fileResponse } from "./file-response";
import { rendererOrigin } from "./trusted-renderer";

const PAGE_ASSET_TYPES: Readonly<Record<string, string>> = {
  ".aac": "audio/aac",
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".flac": "audio/flac",
  ".gif": "image/gif",
  ".htm": "text/html",
  ".html": "text/html",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".m4a": "audio/mp4",
  ".m4v": "video/mp4",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".oga": "audio/ogg",
  ".ogg": "audio/ogg",
  ".ogv": "video/ogg",
  ".opus": "audio/ogg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webp": "image/webp",
};

export const PAGE_ASSET_EXTENSIONS: ReadonlySet<string> = new Set(
  Object.entries(PAGE_ASSET_TYPES).flatMap(([extension, type]) => (isChatVisualMimeType(type) ? [] : [extension])),
);

const STANDALONE_QUERY = new URL(chatVisualStandaloneUrl("openbot-visual://preview/")).search;

export interface RemotePageFiles {
  folder: string;
  prepare: (path: string) => Promise<boolean>;
  stop: () => void;
}

interface PageView {
  standalone: boolean;
  staticOptions: ChatVisualDocumentOptions | null;
  pauseHead?: string;
}

interface FilePreviewPage {
  bytes: Uint8Array;
  pdf: boolean;
  folder?: string;
  name?: string;
  remoteFiles?: RemotePageFiles;
  shownAs?: PageView;
}

function isPdfMimeType(mimeType: string): boolean {
  return (mimeType.split(";", 1)[0] ?? "").trim().toLowerCase() === "application/pdf";
}

function pageByteLimit(mimeType: string): number {
  if (isPdfMimeType(mimeType)) return ATTACHMENT_LIMITS.fileBytes;
  return isChatVisualMimeType(mimeType) ? PAGE_FILE_LIMIT : -1;
}

function pdfResponse(bytes: Uint8Array, name = ""): Response {
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": inlineContentDisposition(name),
    },
  });
}

function pageResponse(bytes: Uint8Array, view: PageView, base?: string): Response {
  const head = `${base ?? ""}${view.pauseHead ?? ""}`;
  return chatVisualResponse(bytes, { standalone: view.standalone, ...(head ? { head } : {}) }, view.staticOptions);
}

function shownOnlyByOpenBot(response: Response): Response {
  response.headers.append("Content-Security-Policy", `frame-ancestors ${rendererOrigin()}`);
  return response;
}

function pageAssetType(path: string): string | undefined {
  if (/[\0\\:]/u.test(path) || path.split("/").some((segment) => !segment || segment.startsWith("."))) return undefined;
  return PAGE_ASSET_TYPES[extname(path).toLowerCase()];
}

function knowsPreviewQuery(url: URL): boolean {
  return staticChatVisualOptions(url) !== null || url.search === STANDALONE_QUERY || isBackdropBridgeUrl(url);
}

function rendererPages(generation: number) {
  return { generation, entries: new Map<string, FilePreviewPage>() };
}

export class FilePreviewPages {
  #renderer = rendererPages(0);

  constructor(private readonly capacity = 8) {}

  get generation() {
    return this.#renderer.generation;
  }

  clear(): void {
    for (const page of this.#renderer.entries.values()) page.remoteFiles?.stop();
    this.#renderer = rendererPages(this.generation + 1);
  }

  release(address: string): void {
    this.#renderer.entries.get(address)?.remoteFiles?.stop();
    this.#renderer.entries.delete(address);
  }

  add(
    mimeType: string,
    bytes: Uint8Array,
    generation: number,
    folder?: string,
    name?: string,
    remoteFiles?: RemotePageFiles,
  ): string | undefined {
    const { entries } = this.#renderer;
    if (generation !== this.generation || entries.size >= this.capacity) return undefined;
    if (bytes.byteLength > pageByteLimit(mimeType)) return undefined;

    const url = new URL(randomUUID(), "openbot-visual://preview/");
    entries.set(url.href, {
      bytes: new Uint8Array(bytes),
      pdf: isPdfMimeType(mimeType),
      ...(folder ? { folder } : {}),
      ...(name ? { name } : {}),
      ...(remoteFiles ? { folder: remoteFiles.folder, remoteFiles } : {}),
    });
    return url.href;
  }

  #page(url: URL): FilePreviewPage | undefined {
    if (url.username || url.password || (url.search && !knowsPreviewQuery(url))) return undefined;

    const lookup = new URL(url.href);
    lookup.hash = "";
    lookup.search = "";
    return isFilePreviewPageUrl(lookup.href) ? this.#renderer.entries.get(lookup.href) : undefined;
  }

  async response(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const page = request.method === "GET" ? this.#page(url) : undefined;
    if (page?.pdf) return pdfResponse(page.bytes, page.name);
    if (page) {
      const base =
        page.folder && !/<base\b[^>]*\bhref\s*=/iu.test(new TextDecoder().decode(page.bytes))
          ? `<base href="${url.protocol}//${url.host}${url.pathname}/">`
          : undefined;
      const staticOptions = staticChatVisualOptions(url);
      const pauseHead = backdropPauseHead(url, staticOptions !== null);
      const view: PageView = {
        standalone: isStandaloneChatVisual(url),
        staticOptions,
        ...(pauseHead ? { pauseHead } : {}),
      };
      page.shownAs = view;
      return pageResponse(page.bytes, view, base);
    }
    const asset = request.method === "GET" ? await this.#asset(url, request.headers.get("Range")) : undefined;
    return asset ?? new Response("Not found", { status: 404 });
  }

  async #asset(url: URL, range: string | null): Promise<Response | undefined> {
    const match = /^\/([^/]+)\/(.+)$/u.exec(url.pathname);
    if (url.username || url.password || !match?.[1] || !match[2]) return undefined;
    const page = this.#renderer.entries.get(`${url.protocol}//${url.host}/${match[1]}`);
    const folder = page?.folder;
    if (!folder) return undefined;
    let path: string;
    try {
      path = decodeURIComponent(match[2]);
    } catch {
      return undefined;
    }
    const askedType = pageAssetType(path);
    if (!askedType) return undefined;
    if (page.remoteFiles && (isChatVisualMimeType(askedType) || !(await page.remoteFiles.prepare(path))))
      return undefined;
    try {
      const file = await realpath(join(folder, ...path.split("/")));
      const inside = relative(folder, file);
      const type = inside && isPathInside(folder, file) ? pageAssetType(inside.split(sep).join("/")) : undefined;
      if (!type) return undefined;
      if (isChatVisualMimeType(type)) {
        if (!page.shownAs || (await stat(file)).size > PAGE_FILE_LIMIT) return undefined;
        return shownOnlyByOpenBot(pageResponse(await readFile(file), page.shownAs));
      }
      return await runCauseEffect(
        fileResponse(
          file,
          {
            "Content-Type": type,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            ...attachmentDocumentHeaders(type),
          },
          range,
        ),
      );
    } catch {
      return undefined;
    }
  }
}

export const filePreviewPages = new FilePreviewPages();
