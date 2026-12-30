import { CHAT_HTML_PREVIEW_POLICY } from "./chat-preview";
import { INPUT_LIMITS } from "./input-limits";
import { type AvatarColor, isAvatarColor } from "./ipc-agent-identity";
import { isBoundedString, isIdentifier } from "./ipc-bounded-values";
import { SIGNED_OUT_CHANNEL_MEMBER_ID } from "./ipc-chat-channels";
import { LIVE_PRACTICE_CLIENT } from "./live-app-client";
import { isLiveKey } from "./live-apps";
import { isBoolean, isDynamicRecord, isNumber, isOneOf } from "./runtime-values";
import { type StudioAnswerFields, type StudioAppPatch, studioAnswerFields, studioAppPatch } from "./studio-apps";

export const CHAT_VISUAL_MIN_HEIGHT = 80;
export const CHAT_VISUAL_MAX_HEIGHT = 2000;
export const CHAT_VISUAL_DEFAULT_HEIGHT = 240;

export const CHAT_VISUAL_THEME_FRAGMENT = "openbot-theme=";
const STANDALONE_FRAME = "openbot-standalone:";

export const CHAT_VISUAL_SIZE_CHANGED = "ui/notifications/size-changed";
export const CHAT_VISUAL_HOST_CONTEXT_CHANGED = "ui/notifications/host-context-changed";
export const CHAT_VISUAL_OPEN_LINK = "ui/open-link";
export const CHAT_VISUAL_OPEN_FILE = "openbot/open-file";
export const CHAT_VISUAL_COPY_TEXT = "openbot/copy-text";
export const CHAT_VISUAL_REQUEST_DISPLAY_MODE = "ui/request-display-mode";
export const CHAT_VISUAL_MESSAGE = "ui/message";
export const CHAT_VISUAL_UPDATE_MODEL_CONTEXT = "ui/update-model-context";
export const CHAT_VISUAL_OPEN_IMAGE = "openbot/notifications/open-image";
export const CHAT_VISUAL_KEY_DOWN = "openbot/notifications/keydown";
export const CHAT_VISUAL_SELECTION_CHANGED = "openbot/notifications/selection-changed";
export const CHAT_VISUAL_FOCUSED = "openbot/notifications/focused";
export const CHAT_VISUAL_BLANK = "openbot/notifications/blank";
export const CHAT_VISUAL_SAVE_DATA = "openbot/notifications/save-data";
export const CHAT_VISUAL_PAGE_ERROR = "openbot/notifications/page-error";
export const CHAT_VISUAL_PICK = "openbot/pick";
export const CHAT_VISUAL_PICKED = "openbot/notifications/picked";
export const CHAT_VISUAL_LIVE = "openbot/live";
export const CHAT_VISUAL_LIVE_ANSWER = "openbot/notifications/live-answer";
export const CHAT_VISUAL_LIVE_PEOPLE = "openbot/notifications/live-people";
const LIVE_TEXT_LIMIT = 4 * 1_024 * 1_024;

export type ChatVisualDisplayMode = "inline" | "fullscreen";
const DISPLAY_MODES: readonly ChatVisualDisplayMode[] = ["inline", "fullscreen"];

export const CHAT_VISUAL_CONTEXT_LIMIT = 2_000;
const IMAGE_SOURCE_LIMIT = 8 * 1_024 * 1_024;
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/iu;
const KEY_LIMIT = 32;
export const CHAT_VISUAL_NOTE_LIMIT = 600;
const CONTENT_BLOCK_LIMIT = 32;
const NOT_FILE_LINK = /^(?:[a-z][a-z\d+.-]*:|[/\\?#~]|$)|[\0\r\n]/iu;
const LINK_SPACE = /[\t\n\r]/gu;

export const CHAT_VISUAL_ITEM_TYPE_PREFIX = "visual-reply:";
export const CHAT_VISUAL_HTML_LIMIT = 512_000;
export const CHAT_VISUAL_PAGE_LIMIT = 8 * 1_024 * 1_024;
export const CHAT_VISUAL_FRAME_SANDBOX = "allow-scripts allow-forms";
export const CHAT_VISUAL_TITLE_LIMIT = 200;

export function chatVisualItemType(height?: number): string {
  return `${CHAT_VISUAL_ITEM_TYPE_PREFIX}${height !== undefined && Number.isFinite(height) ? clampHeight(height) : ""}`;
}

export function isChatVisualMimeType(mimeType: string): boolean {
  return (mimeType.split(";", 1)[0] ?? "").trim().toLowerCase() === "text/html";
}

export function chatVisualReply<Attachment extends { mimeType: string }>(message: {
  itemType?: string | null | undefined;
  attachments?: readonly Attachment[] | null | undefined;
}): { attachment: Attachment; height?: number } | null {
  if (!message.itemType?.startsWith(CHAT_VISUAL_ITEM_TYPE_PREFIX)) return null;
  const attachment = message.attachments?.length === 1 ? message.attachments[0] : undefined;
  if (!attachment || !isChatVisualMimeType(attachment.mimeType)) return null;
  const height = message.itemType.slice(CHAT_VISUAL_ITEM_TYPE_PREFIX.length);
  return /^\d{1,4}$/u.test(height) ? { attachment, height: clampHeight(Number(height)) } : { attachment };
}

export const CHAT_BACKDROP_ITEM_TYPE = "window-backdrop";

export function chatBackdropPage<Attachment extends { mimeType: string }>(message: {
  itemType?: string | null | undefined;
  attachments?: readonly Attachment[] | null | undefined;
}): Attachment | null {
  if (message.itemType !== CHAT_BACKDROP_ITEM_TYPE) return null;
  const attachment = message.attachments?.length === 1 ? message.attachments[0] : undefined;
  return attachment && isChatVisualMimeType(attachment.mimeType) ? attachment : null;
}

export interface ChatBackdropBubbles {
  yours?: AvatarColor;
  agents?: AvatarColor;
}

const BUBBLES_META_NAME = "openbot-bubbles";
const BUBBLES_META_PATTERN = /<meta\b[^>]*\bname\s*=\s*["']openbot-bubbles["'][^>]*>/iu;
const META_CONTENT_PATTERN = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/iu;
const DOCTYPE_PATTERN = /^\s*<!doctype\b[^>]*>/iu;

export function chatBackdropBubbles(html: string): ChatBackdropBubbles | null {
  const tag = BUBBLES_META_PATTERN.exec(html)?.[0];
  const content = tag ? META_CONTENT_PATTERN.exec(tag) : null;
  const value = content?.[1] ?? content?.[2];
  if (value === undefined) return null;
  const bubbles: ChatBackdropBubbles = {};
  for (const part of value.split(";")) {
    const [key, color] = part.split("=", 2).map((text) => text.trim().toLowerCase());
    if (!isAvatarColor(color)) continue;
    if (key === "yours") bubbles.yours = color;
    else if (key === "agents") bubbles.agents = color;
  }
  return bubbles.yours === undefined && bubbles.agents === undefined ? null : bubbles;
}

export function withChatBackdropBubbles(html: string, bubbles: ChatBackdropBubbles): string {
  const parts = [
    bubbles.yours === undefined ? undefined : `yours=${bubbles.yours}`,
    bubbles.agents === undefined ? undefined : `agents=${bubbles.agents}`,
  ].filter((part) => part !== undefined);
  const page = html.replace(BUBBLES_META_PATTERN, "");
  if (parts.length === 0) return page;
  return withLeadingMeta(page, `<meta name="${BUBBLES_META_NAME}" content="${parts.join("; ")}">`);
}

function withLeadingMeta(page: string, tag: string): string {
  const doctype = DOCTYPE_PATTERN.exec(page)?.[0];
  return doctype === undefined ? `${tag}${page}` : `${doctype}${tag}${page.slice(doctype.length)}`;
}

const REQUESTERS_META_NAME = "openbot-backdrop-for";
const REQUESTERS_META_SOURCE = String.raw`<meta\b[^>]*\bname\s*=\s*["']openbot-backdrop-for["'][^>]*>`;
const REQUESTER_ID_PATTERN = /^[\w.:@-]+$/u;

function isRequesterId(value: string): boolean {
  return isIdentifier(value) && REQUESTER_ID_PATTERN.test(value);
}

export function isAgentBackdropScene(html: string): boolean {
  return new RegExp(REQUESTERS_META_SOURCE, "iu").test(html);
}

export function chatBackdropRequesters(html: string): string[] {
  const tag = new RegExp(REQUESTERS_META_SOURCE, "iu").exec(html)?.[0];
  const content = tag ? META_CONTENT_PATTERN.exec(tag) : null;
  const ids = (content?.[1] ?? content?.[2] ?? "").split(/\s+/u).filter(isRequesterId);
  return ids.length > 0 ? ids : [SIGNED_OUT_CHANNEL_MEMBER_ID];
}

export function withChatBackdropRequesters(html: string, ids: readonly string[]): string {
  const tags = new RegExp(REQUESTERS_META_SOURCE, "giu");
  let page = html;
  for (let next = page.replace(tags, ""); next !== page; next = page.replace(tags, "")) page = next;
  const content = ids.filter(isRequesterId).join(" ") || SIGNED_OUT_CHANNEL_MEMBER_ID;
  return withLeadingMeta(page, `<meta name="${REQUESTERS_META_NAME}" content="${content}">`);
}

export type ChatVisualTheme = Record<`--${string}`, string>;

export type ChatVisualAppearance = "dark" | "light";

const APP_THEMES: Record<ChatVisualAppearance, ChatVisualTheme> = {
  dark: {
    "--background": "#1a1a1a",
    "--foreground": "#ffffff",
    "--muted-foreground": "#979797",
    "--muted": "#212121",
    "--card": "#212121",
    "--card-foreground": "#ffffff",
    "--border": "rgba(255, 255, 255, 0.045)",
    "--accent": "#42a0ff",
    "--destructive": "#ff6069",
    "--success": "#31cf76",
  },
  light: {
    "--background": "#f5f5f7",
    "--foreground": "#141414",
    "--muted-foreground": "rgba(20, 20, 20, 0.64)",
    "--muted": "#ffffff",
    "--card": "#ffffff",
    "--card-foreground": "#141414",
    "--border": "rgba(20, 20, 20, 0.16)",
    "--accent": "#5b52df",
    "--destructive": "#b02a2f",
    "--success": "#1e6f3b",
  },
};

export const CHART_THEME_COLORS = {
  dark: {
    "--chart-1": "#6d6aff",
    "--chart-2": "#f8c735",
    "--chart-3": "#b67aee",
    "--chart-4": "#86a2a9",
    "--chart-5": "#eeeeef",
    "--chart-6": "#23bcb5",
    "--chart-7": "#ee78ab",
    "--chart-8": "#ed8e51",
    "--chart-positive": "#22ca94",
    "--chart-negative": "#f77179",
    "--chart-other": "#6a6a6a",
  },
  light: {
    "--chart-1": "#5752e8",
    "--chart-2": "#ad7300",
    "--chart-3": "#803ca5",
    "--chart-4": "#54717b",
    "--chart-5": "#25262a",
    "--chart-6": "#087c76",
    "--chart-7": "#b33870",
    "--chart-8": "#c55019",
    "--chart-positive": "#007a5c",
    "--chart-negative": "#c73648",
    "--chart-other": "#8e8e93",
  },
} as const;

const SHARED_APP_THEME: ChatVisualTheme = {
  "--radius": "12px",
  "--font-sans": '"Inter Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  "--font-mono": 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace',
};

export function chatVisualAppTheme(appearance: ChatVisualAppearance): ChatVisualTheme {
  return { ...APP_THEMES[appearance], ...CHART_THEME_COLORS[appearance], ...SHARED_APP_THEME };
}

export interface ChatVisualKey {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  modifierAltGraph?: boolean;
}

export interface ChatVisualRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export type ChatVisualMessage =
  | { type: "size"; height: number }
  | { type: "open-link"; id: number | string; url: string }
  | { type: "open-file"; id: number | string; path: string }
  | { type: "display-mode"; id: number | string; mode: ChatVisualDisplayMode }
  | { type: "message"; id: number | string; text: string }
  | { type: "context"; id: number | string; text: string }
  | { type: "copy-text"; id: number | string; text: string }
  | { type: "refused"; id: number | string }
  | { type: "open-image"; src: string; name: string }
  | { type: "key"; key: ChatVisualKey }
  | { type: "selection"; text: string; rect: ChatVisualRect }
  | { type: "focused" }
  | { type: "blank"; blank: boolean }
  | { type: "save"; patch: StudioAppPatch }
  | { type: "page-error"; text: string }
  | { type: "picked"; text: string }
  | { type: "live"; text: string }
  | { type: "live-answer"; form: string; fields: StudioAnswerFields }
  | { type: "live-people" };

export function chatVisualFrameHeight(reported?: number, requested?: number): number {
  const limit = requested !== undefined && Number.isFinite(requested) ? clampHeight(requested) : undefined;
  const height = reported !== undefined && Number.isFinite(reported) ? clampHeight(reported) : undefined;
  if (height === undefined) return limit ?? CHAT_VISUAL_DEFAULT_HEIGHT;
  return limit === undefined ? height : Math.min(limit, height);
}

function clampHeight(height: number): number {
  return Math.min(CHAT_VISUAL_MAX_HEIGHT, Math.max(CHAT_VISUAL_MIN_HEIGHT, Math.ceil(height)));
}

export function chatVisualFrameUrl(src: string, theme: ChatVisualTheme): string {
  const base = src.split("#", 1)[0] ?? src;
  return `${base}#${CHAT_VISUAL_THEME_FRAGMENT}${encodeURIComponent(JSON.stringify(theme))}`;
}

export interface ChatVisualSeed {
  saved: Record<string, string>;
  live?: { role: "host" | "guest" } | undefined;
}

export const LIVE_GUEST_LEFT = '{"do":"gone"}';

export function chatVisualLiveMessage(text: string) {
  return { jsonrpc: "2.0", method: CHAT_VISUAL_LIVE, params: { text } } as const;
}

export function chatVisualStandaloneUrl(src: string): string {
  return `${src}${src.includes("?") ? "&" : "?"}${CHAT_VISUAL_STANDALONE_PARAMETER}=1`;
}

export function chatVisualStandaloneFrame(seed: ChatVisualSeed = { saved: {} }): string {
  return `${STANDALONE_FRAME}${JSON.stringify(seed)}`;
}

export function chatVisualPickMessage(x: number, y: number) {
  return { jsonrpc: "2.0", method: CHAT_VISUAL_PICK, params: { x, y } } as const;
}

export function chatVisualThemeMessage(theme: ChatVisualTheme) {
  return {
    jsonrpc: "2.0",
    method: CHAT_VISUAL_HOST_CONTEXT_CHANGED,
    params: { theme: "dark", styles: { variables: theme } },
  } as const;
}

export function chatVisualDisplayModeMessage(mode: ChatVisualDisplayMode) {
  return {
    jsonrpc: "2.0",
    method: CHAT_VISUAL_HOST_CONTEXT_CHANGED,
    params: { displayMode: mode, availableDisplayModes: DISPLAY_MODES },
  } as const;
}

export interface ChatVisualReplyResult {
  mode?: ChatVisualDisplayMode;
}

export function chatVisualReplyMessage(id: number | string, result: ChatVisualReplyResult | null) {
  return result
    ? ({ jsonrpc: "2.0", id, result } as const)
    : ({ jsonrpc: "2.0", id, error: { code: -32000, message: "Refused" } } as const);
}

export function parseChatVisualMessage(data: unknown): ChatVisualMessage | null {
  if (!isDynamicRecord(data) || data.jsonrpc !== "2.0" || !isDynamicRecord(data.params)) return null;
  const params = data.params;
  switch (data.method) {
    case CHAT_VISUAL_SIZE_CHANGED: {
      const height = params.height;
      return isNumber(height) && Number.isFinite(height) && height >= 0 ? { type: "size", height } : null;
    }
    case CHAT_VISUAL_OPEN_LINK: {
      const id = requestId(data.id);
      const url = isBoundedString(params.url, INPUT_LIMITS.browserUrl) ? webUrl(params.url) : null;
      return url && id !== null ? { type: "open-link", id, url } : refused(id);
    }
    case CHAT_VISUAL_OPEN_FILE: {
      const id = requestId(data.id);
      const path = isBoundedString(params.path, INPUT_LIMITS.path) ? params.path : "";
      return id !== null && !NOT_FILE_LINK.test(path) ? { type: "open-file", id, path } : refused(id);
    }
    case CHAT_VISUAL_REQUEST_DISPLAY_MODE: {
      const id = requestId(data.id);
      return id !== null && isOneOf(DISPLAY_MODES, params.mode)
        ? { type: "display-mode", id, mode: params.mode }
        : refused(id);
    }
    case CHAT_VISUAL_MESSAGE: {
      const id = requestId(data.id);
      const text = params.role === "user" ? contentText(params.content, INPUT_LIMITS.messageText) : null;
      return id !== null && text ? { type: "message", id, text } : refused(id);
    }
    case CHAT_VISUAL_UPDATE_MODEL_CONTEXT: {
      const id = requestId(data.id);
      const text = contentText(params.content, CHAT_VISUAL_CONTEXT_LIMIT);
      return id !== null && text !== null ? { type: "context", id, text } : refused(id);
    }
    case CHAT_VISUAL_COPY_TEXT: {
      const id = requestId(data.id);
      const text = isBoundedString(params.text, INPUT_LIMITS.messageText) ? params.text : "";
      return id !== null && text ? { type: "copy-text", id, text } : refused(id);
    }
    case CHAT_VISUAL_OPEN_IMAGE: {
      const src = isBoundedString(params.src, IMAGE_SOURCE_LIMIT) ? imageUrl(params.src) : null;
      const name = params.name === undefined ? "" : params.name;
      return src && isBoundedString(name, CHAT_VISUAL_TITLE_LIMIT) ? { type: "open-image", src, name } : null;
    }
    case CHAT_VISUAL_KEY_DOWN: {
      const { key, code, metaKey, ctrlKey, shiftKey, altKey, modifierAltGraph } = params;
      if (!isBoundedString(key, KEY_LIMIT) || !key || !isBoundedString(code, KEY_LIMIT)) return null;
      if (!isBoolean(metaKey) || !isBoolean(ctrlKey) || !isBoolean(shiftKey) || !isBoolean(altKey)) return null;
      if (modifierAltGraph !== undefined && !isBoolean(modifierAltGraph)) return null;
      if (!metaKey && !ctrlKey && key !== "Escape") return null;
      return {
        type: "key",
        key: { key, code, metaKey, ctrlKey, shiftKey, altKey, modifierAltGraph: modifierAltGraph === true },
      };
    }
    case CHAT_VISUAL_FOCUSED:
      return { type: "focused" };
    case CHAT_VISUAL_BLANK:
      return isBoolean(params.blank) ? { type: "blank", blank: params.blank } : null;
    case CHAT_VISUAL_SAVE_DATA: {
      const patch = studioAppPatch(params);
      return patch && { type: "save", patch };
    }
    case CHAT_VISUAL_PAGE_ERROR:
      return pageNote("page-error", params.text);
    case CHAT_VISUAL_PICKED:
      return pageNote("picked", params.text);
    case CHAT_VISUAL_LIVE:
      return isBoundedString(params.text, LIVE_TEXT_LIMIT) ? { type: "live", text: params.text } : null;
    case CHAT_VISUAL_LIVE_ANSWER: {
      const fields = studioAnswerFields(params.fields);
      return fields && isLiveKey(params.form) ? { type: "live-answer", form: params.form, fields } : null;
    }
    case CHAT_VISUAL_LIVE_PEOPLE:
      return { type: "live-people" };
    case CHAT_VISUAL_SELECTION_CHANGED: {
      const { text, top, left, bottom, right } = params;
      if (!isBoundedString(text, CHAT_VISUAL_CONTEXT_LIMIT)) return null;
      if (!isEdge(top) || !isEdge(left) || !isEdge(bottom) || !isEdge(right)) return null;
      return { type: "selection", text: text.trim(), rect: { top, left, bottom, right } };
    }
    default:
      return null;
  }
}

function pageNote(type: "page-error" | "picked", value: unknown): ChatVisualMessage | null {
  const text = isBoundedString(value, CHAT_VISUAL_NOTE_LIMIT) ? value.trim() : "";
  return text ? { type, text } : null;
}

function isEdge(value: unknown): value is number {
  return isNumber(value) && Number.isFinite(value);
}

function refused(id: number | string | null): ChatVisualMessage | null {
  return id === null ? null : { type: "refused", id };
}

function requestId(id: unknown): number | string | null {
  return (isNumber(id) && Number.isFinite(id)) || isBoundedString(id, INPUT_LIMITS.identifier) ? id : null;
}

function contentText(content: unknown, limit: number): string | null {
  if (!Array.isArray(content) || content.length > CONTENT_BLOCK_LIMIT) return null;
  const parts: string[] = [];
  for (const block of content) {
    if (!isDynamicRecord(block) || block.type !== "text" || !isBoundedString(block.text, limit)) return null;
    parts.push(block.text);
  }
  const text = parts.join("\n").trim();
  return text.length <= limit ? text : null;
}

function imageUrl(value: string): string | null {
  if (DATA_IMAGE.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function webUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

const BASE_STYLE = [
  ":root{color-scheme:dark;--background:transparent;--foreground:CanvasText;--muted-foreground:GrayText;",
  "--border:rgba(127,127,127,.3);--card:rgba(127,127,127,.12);--radius:12px;",
  "--font-sans:system-ui,sans-serif;--font-mono:ui-monospace,monospace;scrollbar-width:none}",
  "::-webkit-scrollbar{display:none}",
  "body{margin:0;color:var(--foreground);font:14px/1.5 var(--font-sans)}",
  "img:not(a img,button img,label img){cursor:zoom-in}",
  ":where([popover]){max-height:100%}",
].join("");

const STORAGE_STAND_IN_QUOTA = 5 * 1_024 * 1_024;
const storageStandIn = (kept: string) => `((kept)=>{
for(const name of ["localStorage","sessionStorage"]){
try{if(window[name])continue;}catch{}
const keep=name==="localStorage"?kept:undefined;
const items=new Map(Object.entries(keep?keep.items:{}));
let used=0;
for(const [key,value] of items)used+=key.length+value.length;
const write=(key,value)=>{
key=String(key);value=String(value);
const next=used-(items.has(key)?key.length+items.get(key).length:0)+key.length+value.length;
if(next>${STORAGE_STAND_IN_QUOTA})throw new DOMException("The quota has been exceeded.","QuotaExceededError");
used=next;items.set(key,value);if(keep)keep.changed(key,value);
};
const forget=(key)=>{key=String(key);if(!items.has(key))return;used-=key.length+items.get(key).length;items.delete(key);if(keep)keep.changed(key,null);};
const methods=Object.create(typeof Storage==="function"?Storage.prototype:Object.prototype,{
getItem:{value:(key)=>{key=String(key);return items.has(key)?items.get(key):null;}},
setItem:{value:write},
removeItem:{value:forget},
clear:{value:()=>{items.clear();used=0;if(keep)keep.changed(null,null);}},
key:{value:(index)=>{const keys=[...items.keys()];index=Math.trunc(Number(index))||0;return index>=0&&index<keys.length?keys[index]:null;}},
length:{get:()=>items.size}
});
const own=(key)=>typeof key==="string"&&!(key in methods);
const storage=new Proxy(Object.create(methods),{
get:(target,key)=>own(key)?items.get(key):Reflect.get(target,key),
set:(target,key,value)=>{if(typeof key!=="string")return Reflect.set(target,key,value);write(key,value);return true;},
defineProperty:(target,key,descriptor)=>{if(typeof key!=="string")return Reflect.defineProperty(target,key,descriptor);write(key,descriptor.value);return true;},
has:(target,key)=>(own(key)&&items.has(key))||key in target,
deleteProperty:(target,key)=>{if(own(key))forget(key);return true;},
ownKeys:()=>[...items.keys()],
getOwnPropertyDescriptor:(target,key)=>own(key)&&items.has(key)?{value:items.get(key),writable:true,enumerable:true,configurable:true}:undefined
});
try{Object.defineProperty(window,name,{configurable:true,enumerable:true,get:()=>storage});}catch{}
if(keep)keep.current=()=>Object.fromEntries(items);
}
})(${kept});`;
export const CHAT_VISUAL_STORAGE_STAND_IN = storageStandIn("undefined");

const SAVE_INTERVAL = 200;
const PAGE_ERRORS = 5;
const STANDALONE_PAGE = `
let cleared=false,changes=new Map(),saveTimer=0,savedAt=0;
const save=()=>{
clearTimeout(saveTimer);saveTimer=0;
if(!cleared&&!changes.size)return;
const params={clear:cleared,set:Object.create(null),remove:[]};
for(const [key,value] of changes){if(value===null)params.remove.push(key);else params.set[key]=value;}
cleared=false;changes=new Map();savedAt=performance.now();
send({method:"${CHAT_VISUAL_SAVE_DATA}",params});
};
const kept={items:seed.saved||{},changed:(key,value)=>{
if(key===null){cleared=true;changes.clear();}else changes.set(key,value);
if(saveTimer)return;
const wait=savedAt?${SAVE_INTERVAL}-(performance.now()-savedAt):0;
if(wait>0)saveTimer=setTimeout(save,wait);else{saveTimer=-1;queueMicrotask(save);}
}};
${storageStandIn("kept")}
const keepSeed=()=>{window.name=marker+JSON.stringify(Object.assign({},seed,{saved:kept.current?kept.current():kept.items}));};
addEventListener("beforeunload",keepSeed);
addEventListener("blur",save);
addEventListener("pagehide",()=>{keepSeed();save();});
const reported=new Set();
const report=(value)=>{
const text=String(value||"").trim().slice(0,${CHAT_VISUAL_NOTE_LIMIT});
if(!text||text==="Script error."||text.startsWith("ResizeObserver loop")||reported.size>=${PAGE_ERRORS}||reported.has(text))return;
reported.add(text);
send({method:"${CHAT_VISUAL_PAGE_ERROR}",params:{text}});
};
const stackLine=(error)=>{const line=error&&typeof error.stack==="string"?error.stack.split("\\n").find((item)=>/:\\d+:\\d+/.test(item)):"";const place=line&&/(\\d+:\\d+)\\)?\\s*$/.exec(line);return place?" (line "+place[1]+")":"";};
addEventListener("error",(event)=>{if(event.message)report(event.message+(event.lineno?" (line "+event.lineno+":"+event.colno+")":stackLine(event.error)));});
addEventListener("unhandledrejection",(event)=>{const reason=event.reason;if(reason&&reason.name==="AbortError"||reason&&reason.name==="NotAllowedError")return;report((reason&&reason.message?reason.name+": "+reason.message:String(reason))+stackLine(reason));});
const nativeError=console.error;
let engineError="",engineTimer=0;
console.error=(...values)=>{
nativeError.apply(console,values);
const text=typeof values[0]==="string"?values.join(" "):"";
if(/^(?:USER )?(?:SCRIPT )?ERROR: /.test(text)&&/SCRIPT|USER/.test(text)){
report(engineError);engineError=text;
}else if(engineError&&/^\\s+(?:at|GDScript)/.test(text))engineError+="\\n"+text.trim();
else return;
clearTimeout(engineTimer);
engineTimer=setTimeout(()=>{report(engineError);engineError="";},50);
};
const describe=(x,y)=>{
const element=document.elementFromPoint(x,y);
if(!element)return "";
const box=element.getBoundingClientRect(),part=(value,from,size)=>Math.round(100*(value-from)/Math.max(1,size))+"%";
const own=element.closest("button,a,input,select,textarea,label,[role],h1,h2,h3,li,p,img,canvas,svg")||element;
const tag=own.tagName.toLowerCase(),name=(own.getAttribute("aria-label")||own.getAttribute("alt")||own.getAttribute("placeholder")||own.innerText||"").replace(/\\s+/g," ").trim().slice(0,120);
const id=own.id?"#"+own.id:"",classes=typeof own.className==="string"&&own.className.trim()?"."+own.className.trim().split(/\\s+/).slice(0,3).join("."):"";
const canvas=element.tagName==="CANVAS",place=canvas?part(x,box.left,box.width)+" from the left, "+part(y,box.top,box.height)+" from the top":part(x,0,innerWidth)+" from the left, "+part(y,0,innerHeight)+" from the top of the window";
return (canvas?place:(name?'"'+name+'" ':"")+"("+tag+id+classes+", "+place+")").slice(0,${CHAT_VISUAL_NOTE_LIMIT});
};
addEventListener("message",(event)=>{
const data=event.data;
if(event.source!==parentWindow||!data||data.method!=="${CHAT_VISUAL_PICK}"||!data.params)return;
send({method:"${CHAT_VISUAL_PICKED}",params:{text:describe(Number(data.params.x),Number(data.params.y))}});
});
`;
const STANDALONE_LIVE = `
const live=seed&&seed.live||null;
const livePeople=()=>send({method:"${CHAT_VISUAL_LIVE_PEOPLE}",params:{}});
const liveRelay=live&&{
send:(message)=>send({method:"${CHAT_VISUAL_LIVE}",params:{text:JSON.stringify(message)}}),
receive:(run)=>addEventListener("message",(event)=>{
const data=event.data;
if(event.source!==parentWindow||!data||data.method!=="${CHAT_VISUAL_LIVE}"||!data.params)return;
run(JSON.parse(data.params.text));
})
};
(${LIVE_PRACTICE_CLIENT})({practice:{role:live?live.role:"host",relay:liveRelay,answered:(answer)=>{if(live)send({method:"${CHAT_VISUAL_LIVE_ANSWER}",params:answer});}}});
if(live&&live.role==="host"){
const godot=window.openbotGodot;
let told=false;
const tell=()=>{if(!told){told=true;livePeople();}};
try{Object.defineProperty(window,"openbotGodot",{configurable:true,get:()=>{tell();return godot;}});}catch{}
addEventListener("DOMContentLoaded",()=>{
const code=[...document.scripts].filter((script)=>script.id!=="openbot-visual-bootstrap").map((script)=>script.text).join("\\n");
if(/\\bopenbot\\b/.test(code)&&/\\b(?:joinRoom|shared)\\b/.test(code))tell();
});
}
`;
const OPENED_BY_USER_MS = 1_000;
const BLANK_WAIT_MS = 1_000;
const BLANK_RECHECK_MS = 500;
const DRAWN_ELEMENTS =
  "details,img,video,audio,iframe,embed,object,input,textarea,select,button,progress,meter,path,rect,circle,ellipse,line,polyline,polygon,image,use";
const BLANK_PAGE = `
let blocked=false,blank=false,blankTimer=0;
const shadows=new WeakMap(),usedCanvases=new WeakSet(),attachShadow=Element.prototype.attachShadow,canvas=HTMLCanvasElement.prototype;
Element.prototype.attachShadow=function(init){const shadow=attachShadow.call(this,init);shadows.set(this,shadow);return shadow;};
for(const name of ["getContext","transferControlToOffscreen"]){
const native=canvas[name];
canvas[name]=function(...values){usedCanvases.add(this);return native.apply(this,values);};
}
const isColor=(color)=>color!=="none"&&!/^rgba\\([^)]*, 0\\)|\\/ 0\\)/.test(color);
const isPainted=(style,image,color)=>style.borderImageSource!=="none"||image&&style.backgroundImage!=="none"||color&&isColor(style.backgroundColor)||style.boxShadow.split(/, (?=[a-z])/).some(isColor)||style.outlineStyle!=="none"&&parseFloat(style.outlineWidth)>0||["Top","Right","Bottom","Left"].some((side)=>parseFloat(style["border"+side+"Width"])>0&&isColor(style["border"+side+"Color"]));
const fillsPage=(width,height)=>width>=innerWidth&&height>=innerHeight;
const hasText=(node)=>[...node.childNodes].some((child)=>child.nodeType===Node.TEXT_NODE&&child.data.trim());
const pseudoDrawn=(element,name)=>{
const style=getComputedStyle(element,name);
if(["none","normal"].includes(style.content)||style.display==="none"||style.visibility!=="visible")return false;
if(!/^"\\s*"$/.test(style.content))return true;
const length=(...names)=>names.reduce((sum,key)=>sum+(parseFloat(style[key])||0),0),width=length("width","paddingLeft","paddingRight","borderLeftWidth","borderRightWidth"),height=length("height","paddingTop","paddingBottom","borderTopWidth","borderBottomWidth"),sized=width>0&&height>0;
return isPainted(style,sized,sized&&!fillsPage(width,height));
};
const isDrawn=(element,cut)=>{
const style=getComputedStyle(element),loose=style.display==="contents";
const box=element.getBoundingClientRect(),sized=box.width>0&&box.height>0,page=document.documentElement,isPage=element===page||element===document.body;
if(isPage&&element.checkVisibility()&&page.checkVisibility({opacityProperty:true})&&style.backgroundImage!=="none"&&(style.backgroundImage.includes("url(")||page.getBoundingClientRect().height>0))return true;
if(!loose&&(!element.checkVisibility()||style.opacity==="0"))return false;
const tiny=!isPage&&box.width<2&&box.height<2,moved=["absolute","fixed"].includes(style.position);
if(!loose&&(moved&&style.clip==="rect(0px, 0px, 0px, 0px)"||style.clipPath==="inset(50%)"||tiny&&(style.clip!=="auto"||style.clipPath!=="none")))return false;
const hidden=cut&&!moved,clipped=!isPage&&!loose&&(style.overflowX!=="visible"&&box.width<2||style.overflowY!=="visible"&&box.height<2);
if(!hidden&&style.visibility==="visible"&&(isPage||!sized||box.right+scrollX>0&&box.bottom+scrollY>0)){
if(!clipped&&hasText(element)||pseudoDrawn(element,"::before")||pseudoDrawn(element,"::after"))return true;
if(style.display==="list-item"&&(style.listStyleType!=="none"||style.listStyleImage!=="none"))return true;
if(box.width+box.height>0&&!(tiny&&clipped)&&(element.matches("${DRAWN_ELEMENTS}")||usedCanvases.has(element)||style.content!=="normal"))return true;
if(isPainted(style,sized&&!isPage,sized&&!isPage&&!(box.left<=0&&box.top<=0&&fillsPage(box.right,box.bottom))))return true;
}
const shadow=shadows.get(element)||element.shadowRoot,cutInside=hidden||clipped;
return !!shadow&&(!cutInside&&hasText(shadow)||[...shadow.children].some((child)=>isDrawn(child,cutInside)))||[...element.children].some((child)=>isDrawn(child,cutInside));
};
const checkBlank=()=>{
blankTimer=0;
const page=document.documentElement,now=!page||!isDrawn(page,false);
if(now!==blank){blank=now;send({method:"${CHAT_VISUAL_BLANK}",params:{blank}});}
if(blank)scheduleBlank();
};
const scheduleBlank=()=>{if(!blankTimer)blankTimer=setTimeout(checkBlank,blank?${BLANK_RECHECK_MS}:${BLANK_WAIT_MS});};
const watchBlank=()=>{
scheduleBlank();
new MutationObserver(scheduleBlank).observe(document,{childList:true,subtree:true,attributes:true,characterData:true});
};
const pageBlocked=()=>{
if(blocked)return;
blocked=true;
if(document.readyState==="complete")watchBlank();else addEventListener("load",watchBlank,{once:true});
};
addEventListener("error",(event)=>{if(event.target instanceof HTMLScriptElement||event.error&&event.error.name==="SecurityError")pageBlocked();},true);
addEventListener("unhandledrejection",(event)=>{if(event.reason&&event.reason.name==="SecurityError")pageBlocked();});
`;
const bootstrap = (standalone: boolean) => `(()=>{
const parentWindow=window.parent,root=document.documentElement;
const send=(message)=>parentWindow.postMessage(Object.assign({jsonrpc:"2.0"},message),"*");
const standaloneFrame=window.name.startsWith("${STANDALONE_FRAME}");
let seed=null;
if(standaloneFrame){
const marker="${STANDALONE_FRAME}";
seed={};
try{seed=JSON.parse(window.name.slice(marker.length))||{};}catch{}
window.name=marker;
${STANDALONE_PAGE}
}else{
${CHAT_VISUAL_STORAGE_STAND_IN}
${BLANK_PAGE}
}
${standalone ? STANDALONE_LIVE : ""}
const marker="#${CHAT_VISUAL_THEME_FRAGMENT}";
if(standaloneFrame)document.getElementById("openbot-visual-base")?.remove();
const baseStyle=document.getElementById("openbot-visual-base"),baseSheet=baseStyle?.sheet;
let themeRule;
const themeDeclarations=()=>{if(!themeRule&&baseSheet){try{themeRule=baseSheet.cssRules[baseSheet.insertRule(":root{}",baseSheet.cssRules.length)];}catch{}}return themeRule&&themeRule.style;};
const apply=(theme)=>{if(!theme||typeof theme!=="object")return;const declarations=themeDeclarations();if(!declarations)return;for(const [name,value] of Object.entries(theme)){if(name.startsWith("--")&&typeof value==="string")declarations.setProperty(name,value);}};
if(location.hash.startsWith(marker)){
try{apply(JSON.parse(decodeURIComponent(location.hash.slice(marker.length))));}catch{}
try{history.replaceState(null,"",location.href.split("#")[0]);}catch{}
}
let nextId=1,displayMode="inline";
const pending=new Map();
const request=(method,params)=>new Promise((resolve,reject)=>{const id=nextId++;pending.set(id,{resolve,reject});send({id,method,params});});
addEventListener("message",(event)=>{
const data=event.data;
if(event.source!==parentWindow||!data||data.jsonrpc!=="2.0")return;
if(data.method==="${CHAT_VISUAL_HOST_CONTEXT_CHANGED}"){
const params=data.params||{};
apply(params.styles&&params.styles.variables);
if(params.displayMode==="inline"||params.displayMode==="fullscreen")displayMode=params.displayMode;
return;
}
const waiting=data.method===undefined&&pending.get(data.id);
if(!waiting)return;
pending.delete(data.id);
if(data.error)waiting.reject(new Error(String(data.error.message||"Refused")));else waiting.resolve(data.result);
});
const text=(value)=>value===undefined||value===null||value===""?[]:[{type:"text",text:String(value)}];
window.openbotPage=Object.freeze({
sendMessage:(value)=>request("${CHAT_VISUAL_MESSAGE}",{role:"user",content:text(value)}),
setContext:(value)=>request("${CHAT_VISUAL_UPDATE_MODEL_CONTEXT}",{content:text(value)}),
copyText:(value)=>request("${CHAT_VISUAL_COPY_TEXT}",{text:value===undefined||value===null?"":String(value)}),
requestFullscreen:()=>request("${CHAT_VISUAL_REQUEST_DISPLAY_MODE}",{mode:"fullscreen"}),
exitFullscreen:()=>request("${CHAT_VISUAL_REQUEST_DISPLAY_MODE}",{mode:"inline"}),
get displayMode(){return displayMode;}
});
let lastHeight=-1;
const openedBoxes=new Map();
const isOpen=(box)=>box.isConnected&&box.matches(":popover-open,dialog[open]");
const openedHeight=()=>{
let height=0;
for(const [box,needed] of openedBoxes){
if(isOpen(box))height=Math.max(height,needed);
else openedBoxes.delete(box);
}
return height;
};
let heightBeforeOpen=0;
const rootHeight=()=>Math.ceil(root.getBoundingClientRect().height);
const report=()=>{
let height=rootHeight();
const opened=Math.min(${CHAT_VISUAL_MAX_HEIGHT},Math.ceil(openedHeight()));
if(opened)height=Math.max(height,opened);
else if(heightBeforeOpen){
const stretched=height>=lastHeight&&height>heightBeforeOpen&&innerHeight>Math.max(heightBeforeOpen,${CHAT_VISUAL_MIN_HEIGHT});
if(stretched)height=heightBeforeOpen;
else heightBeforeOpen=0;
}
if(height===lastHeight)return;
lastHeight=height;
send({method:"${CHAT_VISUAL_SIZE_CHANGED}",params:{height}});
};
new ResizeObserver(report).observe(root);
addEventListener("resize",()=>{if(heightBeforeOpen)report();});
addEventListener("DOMContentLoaded",report);
addEventListener("load",report);
const neededHeight=(box)=>{
const top=Math.max(0,box.getBoundingClientRect().top),shown=box.offsetHeight;
if(!getComputedStyle(box).maxHeight.includes("%"))return top+shown;
const ownLimit=box.style.maxHeight;
box.style.maxHeight="none";
const full=box.offsetHeight;
box.style.maxHeight=ownLimit;
return full>shown?full+Math.max(top,innerHeight-shown):top+shown;
};
let usedAt=-Infinity;
for(const type of ["click","keydown","pointerdown"])addEventListener(type,(event)=>{if(event.isTrusted)usedAt=event.timeStamp;},true);
const removals=new MutationObserver(report);
document.addEventListener("toggle",(event)=>{
const box=event.target;
if(!(box instanceof HTMLElement)||(box.popover!=="auto"&&box.localName!=="dialog"))return;
const opened=event.newState==="open",byUser=event.timeStamp-usedAt<${OPENED_BY_USER_MS};
if(!opened)openedBoxes.delete(box);
requestAnimationFrame(()=>setTimeout(()=>{
if(opened&&byUser&&isOpen(box)){
if(!heightBeforeOpen)heightBeforeOpen=rootHeight();
openedBoxes.set(box,neededHeight(box));
}
report();
if(openedBoxes.size)removals.observe(root,{childList:true,subtree:true});
else removals.disconnect();
}));
},true);
addEventListener("focus",(event)=>{if(event.isTrusted)send({method:"${CHAT_VISUAL_FOCUSED}",params:{}});});
const fields=new Set(["INPUT","TEXTAREA","SELECT"]);
addEventListener("keydown",(event)=>{
if(!event.isTrusted||event.isComposing||event.keyCode===229||event.key==="Process"||event.repeat)return;
const escape=event.key==="Escape"&&displayMode==="fullscreen";
if(!escape&&!event.metaKey&&!event.ctrlKey)return;
const target=event.composedPath()[0];
if(!escape&&target instanceof Element&&(fields.has(target.tagName)||target.isContentEditable))return;
const late=(next)=>{
removeEventListener("keydown",late);
if(next!==event||event.defaultPrevented)return;
send({method:"${CHAT_VISUAL_KEY_DOWN}",params:{key:event.key,code:event.code,metaKey:event.metaKey,ctrlKey:event.ctrlKey,shiftKey:event.shiftKey,altKey:event.altKey,modifierAltGraph:event.getModifierState("AltGraph")}});
};
addEventListener("keydown",late);
setTimeout(()=>removeEventListener("keydown",late));
},true);
if(baseStyle)document.addEventListener("click",(event)=>{
if(!event.isTrusted||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||!(event.target instanceof Element))return;
const image=event.target.closest("img");
if(!image||image.closest("a[href],button,label"))return;
setTimeout(()=>{
const src=image.currentSrc||image.src;
if(!event.defaultPrevented&&src)send({method:"${CHAT_VISUAL_OPEN_IMAGE}",params:{src,name:image.alt||image.title||""}});
});
});
const framed=parentWindow!==window,nativeOpen=window.open;
const resolved=(address)=>{try{return new URL(address,document.baseURI);}catch{return null;}};
const pageFolder=location.protocol==="openbot-visual:"?location.pathname.split("/").slice(2,-1).map((name)=>name+"/").join(""):"";
const isWeb=(url)=>url!==null&&(url.protocol==="http:"||url.protocol==="https:");
const sendAddress=(url,path)=>{
if(isWeb(url))send({id:nextId++,method:"${CHAT_VISUAL_OPEN_LINK}",params:{url:url.href}});
else if(!${NOT_FILE_LINK}.test(path))send({id:nextId++,method:"${CHAT_VISUAL_OPEN_FILE}",params:{path:pageFolder+path}});
};
const jump=(fragment)=>{
const target=document.getElementById(decodeURIComponent(fragment.slice(1)));
if(target)target.scrollIntoView();
else if(fragment.length>1)location.replace(location.href.split("#")[0]+fragment);
};
document.addEventListener("click",(event)=>{
if(event.button!==0||!(event.target instanceof Element))return;
const link=event.target.closest("a[href],area[href]");
if(!link)return;
const href=(link.getAttribute("href")||"").replace(${LINK_SPACE},"").trim();
if(href.startsWith("#")){
event.preventDefault();
jump(href);
return;
}
if(!event.isTrusted)return;
const url=resolved(href);
if(url&&url.hash&&url.href.split("#")[0]===location.href.split("#")[0]){
event.preventDefault();
jump(url.hash);
return;
}
if(!isWeb(url)&&${NOT_FILE_LINK}.test(href))return;
let sent=false,popup="",restoreTarget=null;
const sendLink=()=>{
if(sent)return;
sent=true;
sendAddress(url,href);
};
const open=()=>{
if(event.defaultPrevented)return;
event.preventDefault();
sendLink();
};
const late=(next)=>{if(next===event)open();};
const takePopup=(address)=>{popup=String(address||"");return null;};
const blockNavigation=()=>{
if(restoreTarget||event.defaultPrevented)return;
const target=link.getAttribute("target");
restoreTarget=()=>{if(target===null)link.removeAttribute("target");else link.setAttribute("target",target);};
link.setAttribute("target","_blank");
};
addEventListener("click",late);
if(framed){
for(const name of ["stopPropagation","stopImmediatePropagation"])event[name]=()=>{Event.prototype[name].call(event);queueMicrotask(blockNavigation);};
Object.defineProperty(event,"cancelBubble",{configurable:true,get:()=>Reflect.get(Event.prototype,"cancelBubble",event),set:(stop)=>{if(stop)event.stopPropagation();}});
if(window.open===nativeOpen)window.open=takePopup;
addEventListener("beforeunload",sendLink);
}
setTimeout(()=>{
removeEventListener("click",late);
removeEventListener("beforeunload",sendLink);
if(window.open===takePopup)window.open=nativeOpen;
if(restoreTarget)restoreTarget();
if(!framed)return;
open();
if(sent||!popup)return;
const popupUrl=resolved(popup);
if(url&&popupUrl&&popupUrl.href===url.href)sendLink();
else sendAddress(popupUrl,popup);
});
},true);
let selected="",reported="",selectionFrame=0;
const reportSelection=()=>{
selectionFrame=0;
const selection=getSelection();
let value="",box={top:0,left:0,bottom:0,right:0};
if(selection&&selection.rangeCount>0&&!selection.isCollapsed){
value=selection.toString().replace(/\u00a0/g," ").trim().slice(0,${CHAT_VISUAL_CONTEXT_LIMIT});
const rect=selection.getRangeAt(0).getBoundingClientRect();
if(value)box={top:rect.top,left:rect.left,bottom:rect.bottom,right:rect.right};
}
const report=value&&[value,box.top,box.left,box.bottom,box.right].join("|");
if(report===reported)return;
reported=report;
selected=value;
send({method:"${CHAT_VISUAL_SELECTION_CHANGED}",params:Object.assign({text:value},box)});
};
const scheduleSelection=()=>{if(!selectionFrame)selectionFrame=requestAnimationFrame(reportSelection);};
document.addEventListener("selectionchange",scheduleSelection);
addEventListener("scroll",()=>{if(selected)scheduleSelection();},true);
addEventListener("resize",()=>{if(selected)scheduleSelection();});
const unasked=new WeakSet(),chosen=new WeakSet(),resumed=new WeakSet(),held=new Set(),shown=new WeakMap();
const away=(media)=>{const own=media instanceof HTMLVideoElement?shown.get(media):null;return document.hidden||(own==null?shown.get(root):own)===false;};
const rest=()=>{
for(const media of held)if(!media.isConnected)held.delete(media);
for(const media of document.querySelectorAll("video,audio")){
if(!unasked.has(media))continue;
if(away(media)){if(!media.paused){held.add(media);media.pause();}}
else if(held.delete(media)&&media.paused){resumed.add(media);media.play().catch(()=>resumed.delete(media));}
}
};
const watcher=new IntersectionObserver((entries)=>{for(const entry of entries){const box=entry.boundingClientRect;shown.set(entry.target,box.width||box.height?entry.isIntersecting:null);}rest();});
watcher.observe(root);
document.addEventListener("play",(event)=>{
const media=event.target;
if(!(media instanceof HTMLMediaElement)||resumed.delete(media)||chosen.has(media))return;
if(navigator.userActivation&&navigator.userActivation.isActive){chosen.add(media);unasked.delete(media);held.delete(media);return;}
if(!unasked.has(media)){unasked.add(media);if(media instanceof HTMLVideoElement)watcher.observe(media);}
if(away(media)){held.add(media);media.pause();}
},true);
document.addEventListener("visibilitychange",rest);
})();`;

export interface ChatVisualDocumentOptions {
  theme?: ChatVisualTheme;
  appearance?: ChatVisualAppearance;
  bootstrap?: boolean;
  standalone?: boolean;
  head?: string;
}

function themeStyle({ theme = {}, appearance }: ChatVisualDocumentOptions): string {
  const declarations = Object.entries(theme)
    .filter(([name, value]) => /^--[\w-]+$/u.test(name) && !/[<>{};]/u.test(value))
    .map(([name, value]) => `${name}:${value};`);
  if (appearance) declarations.unshift(`color-scheme:${appearance};`);
  return declarations.length ? `:root{${declarations.join("")}}` : "";
}

function preamble(options: ChatVisualDocumentOptions): string {
  return [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    options.standalone ? "" : `<style id="openbot-visual-base">${BASE_STYLE}${themeStyle(options)}</style>`,
    options.head ?? "",
    options.bootstrap === false
      ? ""
      : `<script id="openbot-visual-bootstrap">${bootstrap(options.standalone === true)}</script>`,
  ].join("");
}

export function chatVisualDocument(html: string, options: ChatVisualDocumentOptions = {}): string {
  const head = preamble(options);
  const opening = /<(?:!--|script\b|style\b|template\b|textarea\b|title\b)/iu.exec(html)?.index ?? html.length;
  const doctype = /<!doctype\b[^>]*>/iu.exec(html);
  const standards = doctype && doctype.index < opening ? "" : "<!doctype html>";
  for (const tag of [/<head\b[^>]*>/iu, /<html\b[^>]*>/iu, /<!doctype\b[^>]*>/iu]) {
    const match = tag.exec(html);
    if (match && match.index < opening) {
      const end = match.index + match[0].length;
      const inserted = tag.source.startsWith("<head") ? head : `<head>${head}</head>`;
      return `${standards}${html.slice(0, end)}${inserted}${html.slice(end)}`;
    }
  }
  return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`;
}

export const CHAT_VISUAL_STATIC_SANDBOX = "";

export const CHAT_VISUAL_STATIC_PARAMETER = "static";

export const CHAT_VISUAL_STANDALONE_PARAMETER = "standalone";

export const CHAT_VISUAL_STATIC_APPEARANCE_PARAMETER = "appearance";

export const CHAT_BACKDROP_MOTION_MESSAGE = "openbot-backdrop-motion";

export const CHAT_BACKDROP_PAUSE_PARAMETER = "backdrop";

export const CHAT_BACKDROP_REST_FRAGMENT = "openbot-backdrop-rest";

export const CHAT_BACKDROP_LIVE_FRAGMENT = "openbot-backdrop-live";

export const CHAT_BACKDROP_STATIC_PAUSE_STYLE =
  "<style>:root,:root::before,:root::after,:root *,:root *::before,:root *::after{animation-play-state:paused!important;transition:none!important}</style>";

export const CHAT_BACKDROP_STATIC_REST_STYLE = `<style id="${CHAT_BACKDROP_REST_FRAGMENT}">:root:has(#${CHAT_BACKDROP_REST_FRAGMENT}:target),:root:has(#${CHAT_BACKDROP_REST_FRAGMENT}:target)::before,:root:has(#${CHAT_BACKDROP_REST_FRAGMENT}:target)::after,:root:has(#${CHAT_BACKDROP_REST_FRAGMENT}:target) *,:root:has(#${CHAT_BACKDROP_REST_FRAGMENT}:target) *::before,:root:has(#${CHAT_BACKDROP_REST_FRAGMENT}:target) *::after{animation-play-state:paused!important}</style>`;

export const CHAT_BACKDROP_SCRIPTED_PAUSE_BRIDGE = `<style>:root[data-openbot-ambient-motion-paused],:root[data-openbot-ambient-motion-paused]::before,:root[data-openbot-ambient-motion-paused]::after,:root[data-openbot-ambient-motion-paused] *,:root[data-openbot-ambient-motion-paused] *::before,:root[data-openbot-ambient-motion-paused] *::after{animation-play-state:paused!important}</style><script>(()=>{const parentWindow=window.parent;let paused=false,nextId=1;const nativeRaf=window.requestAnimationFrame.bind(window),nativeCancel=window.cancelAnimationFrame.bind(window),queued=new Map(),active=new Map(),pausedAnims=new Set();const schedule=(id,cb)=>{const nativeId=nativeRaf((time)=>{active.delete(id);if(paused){queued.set(id,cb);return;}cb(time);});active.set(id,nativeId);};window.requestAnimationFrame=(cb)=>{if(typeof cb!=="function")return nativeRaf(cb);const id=nextId++;if(paused)queued.set(id,cb);else schedule(id,cb);return id;};window.cancelAnimationFrame=(id)=>{if(queued.delete(id))return;const nativeId=active.get(id);if(nativeId!==undefined){active.delete(id);nativeCancel(nativeId);}};const setPaused=(next)=>{if(paused===next)return;paused=next;document.documentElement.toggleAttribute("data-openbot-ambient-motion-paused",paused);if(paused){for(const anim of document.getAnimations()){if(anim.playState==="running"){anim.pause();pausedAnims.add(anim);}}}else{for(const anim of pausedAnims){if(anim.playState==="paused")anim.play();}pausedAnims.clear();const pending=[...queued.entries()];queued.clear();for(const [id,cb] of pending)schedule(id,cb);}};window.addEventListener("message",(event)=>{if(event.source!==parentWindow||!event.data||event.data.type!=="${CHAT_BACKDROP_MOTION_MESSAGE}")return;setPaused(event.data.paused===true);});})();</script>`;

export function chatVisualStaticFrameUrl(src: string, appearance: ChatVisualAppearance): string {
  const base = src.split("#", 1)[0] ?? src;
  return `${base}${base.includes("?") ? "&" : "?"}${CHAT_VISUAL_STATIC_PARAMETER}=1&${CHAT_VISUAL_STATIC_APPEARANCE_PARAMETER}=${appearance}`;
}

export function chatBackdropFrameUrl(src: string, theme: ChatVisualTheme): string {
  const base = src.split("#", 1)[0] ?? src;
  const withBridge = `${base}${base.includes("?") ? "&" : "?"}${CHAT_BACKDROP_PAUSE_PARAMETER}=bridge`;
  return chatVisualFrameUrl(withBridge, theme);
}

export function chatBackdropStaticFrameUrl(src: string, appearance: ChatVisualAppearance, still: boolean): string {
  const url = chatVisualStaticFrameUrl(src, appearance);
  return `${url}&${CHAT_BACKDROP_PAUSE_PARAMETER}=${still ? "still" : "rest"}`;
}

const RESOURCE_HINT =
  /<link\b[^>]*\brel\s*=\s*["']?[^"'>]*\b(?:dns-prefetch|preconnect|prefetch|prerender|preload|modulepreload)\b[^>]*>/giu;

export const CHAT_VISUAL_NO_DNS_PREFETCH = '<meta http-equiv="x-dns-prefetch-control" content="off">';

export function withoutResourceHints(html: string): string {
  return html.replace(RESOURCE_HINT, "");
}

export function chatVisualStaticDocument(html: string, options: ChatVisualDocumentOptions = {}): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${CHAT_HTML_PREVIEW_POLICY}">${CHAT_VISUAL_NO_DNS_PREFETCH}${chatVisualDocument(withoutResourceHints(html), { ...options, bootstrap: false })}`;
}
