import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { imageSizeFromBytes } from "@openbot/contracts/image-size";
import {
  type AgentModelOption,
  type AgentSummary,
  isLayeredVoiceProvider,
  LAYERED_VOICE_MODELS,
  SCREEN_INK_KINDS,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  isScreenAssistantProvider,
  type ScreenAssistantPreparation,
} from "@openbot/contracts/team-protocol/screen-assistant-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Result } from "effect";
import { causeHelpers } from "../effect-boundary";
import { makeToollessDirectory, ProfileGenerationFailed, removeToollessDirectory } from "./profile-generation";

const { io } = causeHelpers(ProfileGenerationFailed);
const string = { type: "string" };
const number = { type: "number" };
const integer = { type: "integer" };
const strings = { type: "array", items: string };
const position = { x: number, y: number };
const end = { x2: number, y2: number };
const object = (properties: DynamicRecord, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const kind = (...names: string[]) => ({ type: "string", enum: names });
const side = kind("above", "below", "left", "right");

const actionChoices = [
  object({ kind: kind("launch", "focus"), app: string }),
  object({ kind: kind("open"), url: string }, ["kind", "url"]),
  object({ kind: kind("type"), text: string }),
  object({ kind: kind("key"), name: string, modifiers: strings }, ["kind", "name"]),
  object(
    { kind: kind("click"), ...position, button: kind("left", "right", "middle"), count: integer, modifier: string },
    ["kind", "x", "y"],
  ),
  object({ kind: kind("drag"), ...position, ...end, ms: integer, modifier: string }, ["kind", "x", "y", "x2", "y2"]),
  object({ kind: kind("scroll"), ...position, direction: kind("up", "down", "left", "right"), amount: integer }),
  object({ kind: kind("menu"), path: strings }),
  object({ kind: kind("frame"), ...position, ...end }),
  object({ kind: kind("inspect"), ...position, ...end }),
  object({ kind: kind("tab"), id: integer }),
  object({ kind: kind("readPage") }),
  object({ kind: kind("display"), direction: kind("next", "prev") }),
  object({ kind: kind("wait"), ms: integer }),
];

const drawing = object(
  {
    id: string,
    kind: kind(...SCREEN_INK_KINDS),
    ...position,
    ...end,
    text: string,
    color: string,
    fill: string,
    size: integer,
    stroke: integer,
    checked: { type: "boolean" },
    points: { type: "array", items: { type: "array", items: number } },
  },
  ["id", "kind", "x", "y", "x2", "y2"],
);

const editChoices = [
  object({ kind: kind("path"), points: { type: "array", items: { type: "array", items: number } } }),
  object({ kind: kind("line", "arrow", "rectangle", "diamond", "ellipse"), ...position, ...end }),
  object({ kind: kind("label"), ...position, text: string }),
];

const pointer = object({ kind: kind("pointer"), id: string, ...position });
const shortRow = { type: "array", items: {} };

export const SCREEN_ASSISTANT_OUTPUT = object(
  {
    mode: kind("done", "ask", "continue", "confirm", "ignore", "approve", "refuse"),
    update: kind("ignored", "added", "replaced"),
    title: string,
    replyPosition: {
      anyOf: [
        object({ kind: kind("at"), ...position }),
        object({ kind: kind("near"), ...position, ...end, side }, ["kind", "x", "y"]),
        object({ kind: kind("mark"), id: string, side }, ["kind", "id"]),
      ],
    },
    reply: { type: ["string", "null"] },
    size: integer,
    color: string,
    clear: { type: "boolean" },
    marks: { type: "array", items: { anyOf: [drawing, pointer, shortRow] } },
    remove: strings,
    actions: { type: "array", items: { anyOf: [...actionChoices, shortRow] } },
    check: object({ ...position, ...end }),
    summary: string,
    undoable: { type: "boolean" },
    preparation: { type: "boolean" },
    memory: string,
    nextMs: integer,
    edits: object({
      tools: object(
        { line: string, arrow: string, text: string, rectangle: string, diamond: string, ellipse: string },
        [],
      ),
      items: { type: "array", items: { anyOf: [...editChoices, shortRow] } },
    }),
  },
  ["mode"],
);

export const MARK_RESPONSE_FORMAT =
  'Use marks:[{id,kind,x,y,x2,y2,text?,color?,fill?,size?,stroke?,checked?,points?}]. Reuse an id to change a drawing. Example: {"mode":"done","title":"Mark the exit","marks":[{"id":"exit","kind":"arrow","x":400,"y":500,"x2":800,"y2":300,"stroke":3}]}.';

export const EDIT_RESPONSE_FORMAT =
  'Use {kind:"path",points:[[x,y],[x,y],...]}, {kind:"line"|"arrow"|"rectangle"|"diamond"|"ellipse",x,y,x2,y2} or {kind:"label",x,y,text}.';

const shortEditFormat =
  'Use short arrays. Use [kind,points] for a path, [kind,x,y,text] for a label or [kind,x,y,x2,y2] for line, arrow, rectangle, diamond or ellipse. Examples: ["path",[[80,200],[230,200]]], ["label",80,240,"A"]. Keep edits.tools. Omit title. Keep summary short and specific, at the top level beside edits.';

const shortMarkFormat =
  'For drawings without app input, use short rows in marks: [id,kind,x,y,x2,y2,options?]. Use short string ids. Reuse an id to edit. Omit unused options. For labels and shapes with text, options may be just the text string. For checks, paths or styling use an object containing only the needed fields from {text,checked,points,color,fill,size,stroke}. Example: {"mode":"done","marks":[["a","box",80,200,300,280,"Start"],["b","arrow",300,240,470,240]]}. Omit title, memory and descriptions for simple drawings. With app actions use only regular mark objects with named fields.';

export function screenAssistantPrompt(provider: AgentSummary["provider"], prompt: string): string {
  if (!isScreenAssistantProvider(provider)) return prompt;
  if (prompt.startsWith(`${MARK_RESPONSE_FORMAT}\n`))
    return shortMarkFormat + prompt.slice(MARK_RESPONSE_FORMAT.length).replace(EDIT_RESPONSE_FORMAT, shortEditFormat);
  return prompt;
}

const AUTOMATIC_SCREEN_MODELS: readonly Pick<AgentModelOption, "provider" | "id">[] = [
  { provider: "claude", id: "claude-sonnet-5-6" },
  { provider: "codex", id: "gpt-6.3-astra" },
  { provider: "codex", id: "gpt-6.1-terra" },
  { provider: "antigravity", id: "gemini-4-hydrogen" },
  { provider: "antigravity", id: "gemini-4-carbon" },
  { provider: "antigravity", id: "gemini-4-neon" },
];

export function automaticScreenModel(
  models: readonly AgentModelOption[],
  providerAvailable: (provider: AgentSummary["provider"]) => boolean,
): AgentModelOption | undefined {
  for (const { provider, id } of AUTOMATIC_SCREEN_MODELS) {
    const listed = providerAvailable(provider)
      ? models.find((option) => option.provider === provider && option.id === id)
      : undefined;
    if (listed) return listed;
  }
  return undefined;
}

const logger = createOpenBotLogger("screen-assistant-model");

export function screenAssistantModel(
  { provider, model: fallback }: Pick<AgentSummary, "provider"> & Partial<Pick<AgentSummary, "model">>,
  models: readonly AgentModelOption[],
  choice: ScreenAssistantPreparation = {},
): AgentModelOption | null {
  if (!isScreenAssistantProvider(provider)) return null;
  const fast = choice.fastMode !== false;
  for (const id of [choice.model, fallback]) {
    const model = models.find((option) => option.provider === provider && option.id === id);
    if (!model) continue;
    const { fastServiceTier, ultrafastServiceTier, ...settings } = model;
    const chosenUltrafast = choice.ultrafast === true && id === choice.model;
    const serviceTier = (chosenUltrafast && ultrafastServiceTier) || fastServiceTier;
    return {
      ...settings,
      ...(provider === "codex" && fast && serviceTier ? { fastServiceTier: serviceTier } : {}),
      defaultReasoningEffort: model.supportedReasoningEfforts.includes("low") ? "low" : model.defaultReasoningEffort,
    };
  }
  return null;
}

export function voiceLayerModel(
  provider: AgentSummary["provider"],
  models: readonly AgentModelOption[],
): AgentModelOption | null {
  if (!isLayeredVoiceProvider(provider)) return null;
  return screenAssistantModel({ provider }, models, { model: LAYERED_VOICE_MODELS[provider] });
}

export function withAssistantImage<A, E>(
  image: string | undefined,
  generate: (paths: string[]) => Effect.Effect<A, E>,
) {
  if (image === undefined) return generate([]);
  const bytes = Buffer.from(image, "base64");
  const size = imageSizeFromBytes(bytes);
  if (!size || Math.max(size.width, size.height) > 1600 || bytes[0] !== 255 || bytes[1] !== 216) {
    bytes.fill(0);
    return Effect.fail(
      new ProfileGenerationFailed({ cause: new Error(sourceText("error.agent.screenCaptureFailed")) }),
    );
  }
  return Effect.acquireUseRelease(
    makeToollessDirectory(),
    (directory) => {
      const file = join(directory, "display.jpg");
      return io((signal) => writeFile(file, bytes, { mode: 0o600, flag: "wx", signal })).pipe(
        Effect.andThen(() => generate([file])),
      );
    },
    (directory) =>
      Effect.gen(function* () {
        const removed = yield* Effect.result(removeToollessDirectory(directory));
        if (Result.isFailure(removed))
          logger.warn("A temporary screen image folder was not removed.", toLogValue(removed.failure.cause));
      }),
  ).pipe(Effect.ensuring(Effect.sync(() => bytes.fill(0))));
}
