import type { AgentProviderId } from "../agent-providers";
import { type AgentModelId, isAgentModel } from "../ipc-agent-identity";
import { integerInRange, isBoundedString, isIdentifier } from "../ipc-bounded-values";
import { type DynamicRecord, isDynamicRecord, isValueArray } from "../runtime-values";
import { isScreenInkMark, isScreenReplyPosition, SCREEN_INK_LIMIT, type ScreenReplyPosition } from "../screen-ink-v1";
import { adminRoute, empty, fields, identifier, type OptionalRouteCodec, string } from "./admin-wire";

export const GLIDE_CAPABILITY = "glide-v1";
export const GLIDE_SPEED_CAPABILITY = "glide-speed-v1";
export const SCREEN_ASSISTANT_ROUTE = "/v1/screen-assistant/step";
export const SCREEN_ASSISTANT_PREPARE_ROUTE = "/v1/screen-assistant/prepare";
export const SCREEN_ASSISTANT_INK_ROUTE = "/v1/screen-assistant/ink";
export const SCREEN_ASSISTANT_CANCEL_ROUTE = "/v1/screen-assistant/cancel";
export const SCREEN_ASSISTANT_PROMPT_LIMIT = 32_000;
export const SCREEN_ASSISTANT_IMAGE_LIMIT = 740_000;
export const SCREEN_ASSISTANT_REPLY_LIMIT = 20_000;
export const SCREEN_ASSISTANT_EDIT_LIMIT = 12;
export const GLIDE_STATE_MARKER = "\n<<<GLIDE_STATE>>>\n";

export type ScreenAssistantPreparation = {
  model?: AgentModelId;
  fastMode?: boolean;
  ultrafast?: boolean;
};

export type ScreenAssistantStep = ScreenAssistantPreparation & {
  prompt: string;
  image?: string;
  taskId?: string;
};

export interface ScreenAssistantAnswer {
  model: string;
  text: string;
}

export interface ScreenAssistantInkEvent {
  type: "screen-assistant-ink";
  requestId: string;
  sequence: number;
  text: string;
}

export interface ScreenReplyPreview {
  reply: string;
  replyPosition?: ScreenReplyPosition;
}

export const SCREEN_ASSISTANT_PROVIDERS = [
  "codex",
  "claude",
  "antigravity",
] as const satisfies readonly AgentProviderId[];

export function isScreenAssistantProvider(provider: string): provider is (typeof SCREEN_ASSISTANT_PROVIDERS)[number] {
  return SCREEN_ASSISTANT_PROVIDERS.some((id) => id === provider);
}

export type ScreenAssistantPreviewEvent =
  | ScreenAssistantInkEvent
  | {
      type: "screen-assistant-reply";
      requestId: string;
      sequence: number;
      preview: ScreenReplyPreview | null;
    };

const answer = fields({ model: identifier, text: string(SCREEN_ASSISTANT_REPLY_LIMIT) });

export const SCREEN_ASSISTANT_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [SCREEN_ASSISTANT_PREPARE_ROUTE, adminRoute(parseScreenAssistantPreparation, empty)],
  [SCREEN_ASSISTANT_INK_ROUTE, adminRoute(parseScreenAssistantInk, answer)],
  [SCREEN_ASSISTANT_ROUTE, adminRoute(parseScreenAssistantRequest, answer)],
  [SCREEN_ASSISTANT_CANCEL_ROUTE, adminRoute(parseScreenAssistantCancel, empty)],
]);

function requestIdentifier(value: DynamicRecord, keys: number): string {
  if (Object.keys(value).length !== keys || !isIdentifier(value.requestId) || !value.requestId.trim())
    throw new Error("Invalid screen assistant request.");
  return value.requestId;
}

export function parseScreenAssistantCancel(value: unknown) {
  if (!isDynamicRecord(value)) throw new Error("Invalid screen assistant request.");
  return { requestId: requestIdentifier(value, 1) };
}

export function parseScreenAssistantRequest(value: unknown) {
  if (!isDynamicRecord(value)) throw new Error("Invalid screen assistant request.");
  return { requestId: requestIdentifier(value, 2), step: parseScreenAssistantStep(value.step) };
}

export function parseScreenAssistantInk(value: unknown) {
  if (!isDynamicRecord(value) || !integerInRange(value.width, 1, 16_384) || !integerInRange(value.height, 1, 16_384))
    throw new Error("Invalid screen assistant drawing request.");
  const { width, height } = value;
  return { requestId: requestIdentifier(value, 4), width, height, step: parseScreenAssistantStep(value.step) };
}

const EDIT_MODES = new Set<unknown>(["done", "continue"]);

function isEditsPreview(value: DynamicRecord): boolean {
  const { mode, summary, edits } = value;
  return (
    Object.keys(value).length === 3 &&
    EDIT_MODES.has(mode) &&
    isBoundedString(summary, 300) &&
    Boolean(summary.trim()) &&
    isDynamicRecord(edits) &&
    Object.keys(edits).length === 2 &&
    isDynamicRecord(edits.tools) &&
    isValueArray(edits.items) &&
    edits.items.length > 0 &&
    edits.items.length <= SCREEN_ASSISTANT_EDIT_LIMIT
  );
}

export function screenAssistantEditsText(answer: string): string {
  let data: unknown;
  try {
    data = JSON.parse(answer);
    if (!isDynamicRecord(data)) return "";
    const preview = { mode: data.mode, summary: data.summary, edits: data.edits };
    if (!isEditsPreview(preview)) return "";
    const text = JSON.stringify(preview);
    return text.length <= SCREEN_ASSISTANT_REPLY_LIMIT ? text : "";
  } catch {
    return "";
  }
}

function isDrawingText(text: unknown): text is string {
  if (text === "") return true;
  if (!isBoundedString(text, SCREEN_ASSISTANT_REPLY_LIMIT)) return false;
  let data: unknown;
  try {
    data = JSON.parse(text);
    if (!isDynamicRecord(data)) return false;
    if (Object.hasOwn(data, "edits")) return isEditsPreview(data);
    if (
      Object.keys(data).length !== 2 ||
      data.mode !== "done" ||
      !isValueArray(data.marks) ||
      !data.marks.length ||
      data.marks.length > SCREEN_INK_LIMIT
    )
      return false;
    const ids = new Set<string>();
    for (const mark of data.marks) {
      if (!isScreenInkMark(mark) || mark.kind === "pointer" || ids.has(mark.id)) return false;
      ids.add(mark.id);
    }
    return true;
  } catch {
    return false;
  }
}

export function screenAssistantInkEvent(value: unknown): ScreenAssistantInkEvent | null {
  if (!isDynamicRecord(value) || value.type !== "screen-assistant-ink") return null;
  const { requestId, sequence, text } = value;
  if (
    Object.keys(value).length !== 4 ||
    !isIdentifier(requestId) ||
    !requestId.trim() ||
    !integerInRange(sequence, 1, Number.MAX_SAFE_INTEGER) ||
    !isDrawingText(text)
  )
    throw new Error("Invalid screen assistant drawing event.");
  return { type: value.type, requestId, sequence, text };
}

function isReplyPreview(value: unknown): value is ScreenReplyPreview {
  return (
    isDynamicRecord(value) &&
    isBoundedString(value.reply, 2000) &&
    !!value.reply.trim() &&
    (Object.hasOwn(value, "replyPosition")
      ? Object.keys(value).length === 2 && isScreenReplyPosition(value.replyPosition)
      : Object.keys(value).length === 1)
  );
}

export function screenAssistantPreviewEvent(value: unknown): ScreenAssistantPreviewEvent | null {
  if (!isDynamicRecord(value) || value.type !== "screen-assistant-reply") return screenAssistantInkEvent(value);
  const { requestId, sequence, preview } = value;
  if (
    Object.keys(value).length !== 4 ||
    !isIdentifier(requestId) ||
    !requestId.trim() ||
    !integerInRange(sequence, 1, Number.MAX_SAFE_INTEGER) ||
    (preview !== null && !isReplyPreview(preview))
  )
    throw new Error("Invalid screen assistant reply event.");
  return { type: value.type, requestId, sequence, preview };
}

const PREPARATION_KEYS = new Set(["model", "fastMode", "ultrafast"]);
const STEP_KEYS = new Set([...PREPARATION_KEYS, "prompt", "image", "taskId"]);

function isModelChoice(value: DynamicRecord): boolean {
  return (
    (value.model === undefined || isAgentModel(value.model)) &&
    (value.fastMode === undefined || typeof value.fastMode === "boolean") &&
    (value.ultrafast === undefined || typeof value.ultrafast === "boolean")
  );
}

function modelChoice(value: DynamicRecord): ScreenAssistantPreparation {
  return {
    ...(isAgentModel(value.model) ? { model: value.model } : {}),
    ...(typeof value.fastMode === "boolean" ? { fastMode: value.fastMode } : {}),
    ...(typeof value.ultrafast === "boolean" ? { ultrafast: value.ultrafast } : {}),
  };
}

export function parseScreenAssistantPreparation(value: unknown): ScreenAssistantPreparation {
  if (!isDynamicRecord(value) || Object.keys(value).some((key) => !PREPARATION_KEYS.has(key)) || !isModelChoice(value))
    throw new Error("Invalid screen assistant preparation.");
  return modelChoice(value);
}

export function parseScreenAssistantStep(value: unknown): ScreenAssistantStep {
  if (
    !isDynamicRecord(value) ||
    Object.keys(value).some((key) => !STEP_KEYS.has(key)) ||
    !isModelChoice(value) ||
    !isBoundedString(value.prompt, SCREEN_ASSISTANT_PROMPT_LIMIT) ||
    !value.prompt.trim() ||
    (value.taskId !== undefined && (!isIdentifier(value.taskId) || !value.taskId.trim())) ||
    (value.image !== undefined &&
      (!isBoundedString(value.image, SCREEN_ASSISTANT_IMAGE_LIMIT) ||
        !/^\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(value.image) ||
        value.image.length % 4 !== 0))
  )
    throw new Error("Invalid screen assistant step.");
  return {
    prompt: value.prompt,
    ...(value.image ? { image: value.image } : {}),
    ...(value.taskId ? { taskId: value.taskId } : {}),
    ...modelChoice(value),
  };
}

export function decodeScreenAssistantAnswer(value: unknown): ScreenAssistantAnswer {
  if (
    !isDynamicRecord(value) ||
    Object.keys(value).length !== 2 ||
    !isIdentifier(value.model) ||
    !isBoundedString(value.text, SCREEN_ASSISTANT_REPLY_LIMIT) ||
    !value.text.trim()
  )
    throw new Error("Invalid screen assistant response.");
  return { model: value.model, text: value.text };
}
