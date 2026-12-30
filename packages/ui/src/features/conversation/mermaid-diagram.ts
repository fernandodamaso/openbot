import { CHAT_MERMAID_FONT_FAMILY, mermaidImageUrl } from "@openbot/contracts/chat-preview";
import type { DocumentColorScheme } from "../../document-color-scheme";

type Mermaid = typeof import("mermaid")["default"];

let mermaid: Promise<Mermaid> | undefined;

function loadMermaid(): Promise<Mermaid> {
  mermaid ??= import("mermaid").then(
    ({ default: api }) => {
      initializeMermaid(api, "dark");
      return api;
    },
    (error: unknown) => {
      mermaid = undefined;
      throw error;
    },
  );
  return mermaid;
}

function initializeMermaid(api: Mermaid, scheme: DocumentColorScheme): void {
  api.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: scheme === "light" ? "neutral" : "dark",
    themeVariables: { dropShadow: "none" },
    fontFamily: CHAT_MERMAID_FONT_FAMILY,
    htmlLabels: false,
    suppressErrorRendering: true,
  });
}

export type MermaidDiagram =
  | { status: "ready"; url: string }
  | { status: "unavailable" }
  | { status: "invalid"; message: string };

const DIAGRAM_CACHE_LIMIT = 100;
const DIAGRAM_CACHE_BYTES = 4 * 1024 * 1024;
const diagramCache = new Map<string, { diagram: Promise<MermaidDiagram>; size: { bytes: number } }>();
let diagramCacheBytes = 0;
let diagramCount = 0;
let drawing: Promise<unknown> = Promise.resolve();

function deleteDiagramCacheEntry(key: string): void {
  const entry = diagramCache.get(key);
  if (!entry) return;
  diagramCache.delete(key);
  diagramCacheBytes -= entry.size.bytes;
}

function evictDiagramCache(protectedKey?: string): void {
  for (const oldest of diagramCache.keys()) {
    if (diagramCache.size <= DIAGRAM_CACHE_LIMIT && diagramCacheBytes <= DIAGRAM_CACHE_BYTES) break;
    if (oldest === protectedKey) continue;
    deleteDiagramCacheEntry(oldest);
  }
}

function diagramResultBytes(result: MermaidDiagram): number {
  if (result.status === "ready") return result.url.length * 2;
  if (result.status === "invalid") return result.message.length * 2;
  return 0;
}

export function mermaidDiagram(source: string, scheme: DocumentColorScheme): Promise<MermaidDiagram> {
  const key = `${scheme}\n${source}`;
  const cached = diagramCache.get(key);
  if (cached) {
    diagramCache.delete(key);
    diagramCache.set(key, cached);
    return cached.diagram;
  }
  diagramCount += 1;
  const id = `openbot-mermaid-${diagramCount}`;
  const size = { bytes: 0 };
  const diagram = drawing.then(() => drawDiagram(id, key, source, scheme, size));
  drawing = diagram;
  diagramCache.set(key, { diagram, size });
  evictDiagramCache(key);
  return diagram;
}

async function drawDiagram(
  id: string,
  key: string,
  source: string,
  scheme: DocumentColorScheme,
  size: { bytes: number },
): Promise<MermaidDiagram> {
  let api: Mermaid;
  try {
    api = await loadMermaid();
  } catch {
    if (diagramCache.get(key)?.size === size) deleteDiagramCacheEntry(key);
    return { status: "unavailable" };
  }
  let result: MermaidDiagram;
  try {
    initializeMermaid(api, scheme);
    const { svg } = await api.render(id, source);
    result = { status: "ready", url: mermaidImageUrl(svg) };
  } catch (error) {
    result = { status: "invalid", message: mermaidErrorMessage(error) };
  }
  if (diagramCache.get(key)?.size === size) {
    const bytes = diagramResultBytes(result);
    if (bytes > DIAGRAM_CACHE_BYTES) {
      deleteDiagramCacheEntry(key);
    } else {
      size.bytes = bytes;
      diagramCacheBytes += bytes;
      evictDiagramCache(key);
    }
  }
  return result;
}

function mermaidErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return message.trim().split("\n").slice(0, 6).join("\n");
}
