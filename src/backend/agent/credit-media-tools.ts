import { createHash, randomUUID } from "node:crypto";
import {
  CREDIT_MEDIA_PROMPT_LIMIT,
  CREDIT_MEDIA_REFERENCE_LIMIT,
  type CreditMediaBalance,
  type CreditMediaGenerationKind,
  type CreditMediaInputRole,
  type CreditMediaJobRequest,
  type CreditMediaModel,
  type CreditMediaRequestProblem,
  creditMediaCost,
  creditMediaInputType,
  creditMediaRequestProblem,
  creditMediaSpendable,
} from "@openbot/contracts/credit-media";
import type { ImageSize } from "@openbot/contracts/image-size";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type ImageGenerationAspectRatio,
  type ImageGenerationInfo,
  imageAspectRatioOf,
  imagePixelSizeText,
  MEDIA_APPROVAL_MODEL_LIMIT,
  type MediaApprovalChoice,
  type MediaApprovalOffer,
  type VideoGenerationInfo,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Deferred, Effect, Exit, Fiber, Option, type Scope } from "effect";
import { z } from "zod";
import { imageSizeOfBytes } from "../image-size";
import type { DynamicToolResult } from "../protocol";
import type { CreditMediaInputRead, CreditMediaWorkflows } from "../workflows/credit-media";
import type {
  CreditAnswerVia,
  CreditsHoldAnswer,
  CreditsHoldFunds,
  CreditsHoldOffer,
  CreditsHoldWallet,
} from "./attention-registry";
import { generatedImageName, generatedVideoName } from "./image-generation";
import type { ImageFitter } from "./image-reader";
import { openBotToolFailure, openBotToolResult } from "./openbot-tool-result";

export const LIST_MEDIA_MODELS_TOOL = "list_media_models";
const GENERATE_IMAGE_TOOL = "generate_image";
const GENERATE_VIDEO_TOOL = "generate_video";

export const CREDIT_MEDIA_TOOL_NAMES: ReadonlySet<string> = new Set([
  LIST_MEDIA_MODELS_TOOL,
  GENERATE_IMAGE_TOOL,
  GENERATE_VIDEO_TOOL,
]);

export const DEFAULT_MEDIA_APPROVAL_CREDITS = 50;

const FIRST_FRAME_SETS_ASPECT: ReadonlySet<string> = new Set(["seedance-2.6", "seedance-2.5", "seedance-2.5-flash"]);

const UNFINISHED_JOB_MS = 60 * 60_000;

const CALL_AGAIN_LIMIT_MS = 20 * 60_000;

const localPath = z.string().trim().min(1).max(INPUT_LIMITS.path);
const modelId = z.string().trim().min(1).max(80);
const specValue = z.string().trim().min(1).max(16);
const prompt = z.string().max(CREDIT_MEDIA_PROMPT_LIMIT);

const listMediaModelsToolSchema = z.strictObject({
  kind: z.enum(["image", "video"]).optional(),
});

const generateImageToolSchema = z.strictObject({
  prompt: prompt.describe("What the image shows, in detail."),
  model: modelId.describe("An id from list_media_models. Omit for the default.").optional(),
  aspect: specValue.describe('Such as "16:9". Omit for the model default.').optional(),
  resolution: specValue.describe("Omit for the model default.").optional(),
  images: z
    .array(localPath)
    .max(CREDIT_MEDIA_REFERENCE_LIMIT)
    .describe("Local PNG, JPEG or WebP pictures to edit or use as references.")
    .optional(),
});

const generateVideoToolSchema = z.strictObject({
  prompt: prompt.describe("Subject, motion, camera and sound."),
  model: modelId.describe("An id from list_media_models. Omit for the default.").optional(),
  aspect: specValue.describe('Such as "16:9". Omit for the model default.').optional(),
  resolution: specValue.describe("Omit for the model default.").optional(),
  duration: z.number().int().min(1).max(600).describe("Seconds, from the model durations.").optional(),
  audio: z.boolean().describe("False for a silent video. Default true.").optional(),
  firstFrame: localPath.describe("A local picture for the first frame.").optional(),
  lastFrame: localPath.describe("A local picture for the last frame.").optional(),
  images: z.array(localPath).max(CREDIT_MEDIA_REFERENCE_LIMIT).describe("Local reference pictures.").optional(),
});

const PAID_RULE = "It spends OpenBot credits. Else do not ask: OpenBot asks above a price limit.";

const OWN_TOOL_RULE =
  "only if you have no such tool, the user asks for credits or a model yours lacks, or yours fails for balance, sign-in or usage limit and the user, asked once, agrees.";

export const CREDIT_MEDIA_TOOL_DEFINITIONS = [
  {
    name: LIST_MEDIA_MODELS_TOOL,
    description:
      "List the models of generate_image and generate_video with their options and prices, the default model of each kind, the credit balance, freeCredits (they pay only for models with takesFreeCredits), and askAboveCredits: the price above which OpenBot asks the user.",
    shape: listMediaModelsToolSchema.shape,
  },
  {
    name: GENERATE_IMAGE_TOOL,
    description: `Make one image from a prompt, or edit local pictures, and show it in the chat. Use it ${OWN_TOOL_RULE} ${PAID_RULE} Do not repeat the image. The result gives the saved file for images or firstFrame of a later call.`,
    shape: generateImageToolSchema.shape,
  },
  {
    name: GENERATE_VIDEO_TOOL,
    description: `Make one video from a prompt, frames or reference pictures, and show it in the chat. Use it ${OWN_TOOL_RULE} Use it before you draw frames yourself. It can take some minutes. ${PAID_RULE} Do not repeat the video.`,
    shape: generateVideoToolSchema.shape,
  },
];

export interface CreditMediaShown {
  bytes: Uint8Array;
  name: string;
  mimeType: string;
  itemType: "image_generation" | "video_generation";
  imageGeneration?: ImageGenerationInfo;
  videoGeneration?: VideoGenerationInfo;
}

export interface CreditMediaToolCall {
  agentId: string;
  threadId: string;
  turnId: string;
  tool: string;
  arguments: unknown;
  closeCard: () => void;
  readInputs: (paths: readonly string[]) => Effect.Effect<readonly Uint8Array[], CreditMediaToolInputFailed>;
  approve: (reason: string, offer: MediaApprovalOffer) => Effect.Effect<CreditMediaApproval>;
  hold: (reason: string, hold: CreditsHoldOffer) => Effect.Effect<CreditsHoldAnswer>;
  requesters: readonly string[];
  show: (media: CreditMediaShown) => Effect.Effect<string | null, unknown>;
  answerBefore?: CreditMediaAnswerBefore;
}

export interface CreditMediaAnswerBefore {
  at: number | null;
  timedOut?: AbortSignal | undefined;
  late: ((text: string) => void) | null;
}

export interface CreditAsksPerson {
  id: string;
  canAdminister: boolean;
}

interface CreditMediaApproval {
  accepted: boolean;
  choice: MediaApprovalChoice | null;
  via: CreditAnswerVia | null;
}

export type CreditMediaOutcome =
  | "generated"
  | "failed"
  | "not_saved"
  | "declined"
  | "skipped"
  | "muted"
  | "not_asked"
  | "short"
  | "invalid"
  | "input_failed"
  | "stopped"
  | "unavailable";

type CreditsHoldOutcome = "continued" | "own" | "enabled" | "skipped" | "muted" | "not_asked" | "stopped";

export interface CreditMediaReport {
  agentId: string;
  turnId: string;
  kind: CreditMediaGenerationKind;
  outcome: CreditMediaOutcome;
  agentModel: string | null;
  model: string | null;
  modelSource: "agent" | "default" | null;
  cost: number | null;
  charged: number | null;
  resolution: string | null;
  durationSeconds: number | null;
  audio: boolean | null;
  references: number;
  hold: { reason: "balance" | "agents_off"; answer: CreditsHoldOutcome | null; via: CreditAnswerVia | null } | null;
  approval: { accepted: boolean; via: CreditAnswerVia | null; modelChanged: boolean } | null;
  durationMs: number;
}

export interface StoppedMediaJob {
  kind: CreditMediaGenerationKind;
  cost: number;
  agentKnows: boolean;
}

export interface StoppedMediaNotMade {
  agentId: string;
  threadId: string;
  turnId: string;
  others: readonly StoppedMediaJob[];
  creditsUsed: boolean;
  reason: string;
}

interface MediaStop {
  jobs: Map<RunningJob, StoppedMediaJob>;
  missing: Pick<StoppedMediaNotMade, "creditsUsed" | "reason">[];
}

interface CallWindow {
  startedAt: number;
  limitAt: number | null;
}

interface CreditMediaRun {
  facts: Omit<CreditMediaReport, "durationMs">;
  window: CallWindow;
  delivering: boolean;
}

export class CreditMediaToolInputFailed extends Error {}

export interface CreditMediaToolsOptions {
  media: () => CreditMediaWorkflows | null;
  approvalCredits: () => number;
  agentsAllowed: () => boolean;
  enableAgents: () => Effect.Effect<void, unknown>;
  askWhenBlocked: () => boolean;
  asksMuted: (personIds: readonly string[]) => boolean;
  muteAsks: (person: CreditAsksPerson | null) => Effect.Effect<void, unknown>;
  defaultModels: (kind: CreditMediaGenerationKind) => readonly string[];
  fitImage: ImageFitter | null;
  scope: () => Scope.Scope;
  report?: (report: CreditMediaReport) => void;
  stoppedNotMade?: (job: StoppedMediaNotMade) => void;
}

interface Inputs {
  first: string | null;
  last: string | null;
  references: readonly string[];
}

type JobArguments = {
  prompt: string;
  model?: string | undefined;
  aspect?: string | undefined;
  resolution?: string | undefined;
  duration?: number | undefined;
  audio?: boolean | undefined;
};

interface PlannedJob {
  model: CreditMediaModel;
  job: Omit<CreditMediaJobRequest, "jobId">;
  inputs: Inputs;
  cost: number;
  note: string | null;
}

const STILL_MAKING_NOTE =
  "It is still being made. It shows in the chat when it is ready, and its result arrives as the user's next message. Do not call the tool again for it. End your turn unless other work does not need it. When another agent asked you for it, send that agent the file with send_message after it is ready.";

function callAgainResult({ run, current, asking, startedAt }: WaitingCall): DynamicToolResult {
  const { kind } = run.facts;
  const again = `Call ${current.tool} again now with the same arguments`;
  return openBotToolResult({
    status: "waiting",
    waitedSeconds: Math.round((Date.now() - startedAt) / 1000),
    next: asking
      ? `The user has not answered the card yet. The card stays open, and nothing was spent. ${again} to keep waiting for the answer; that call does not show a new card. Do not end your turn: the card closes when the turn ends.`
      : `The ${kind} is not ready yet. ${again} to wait for it; that call does not start or charge a second ${kind}.`,
  });
}

function waitEndedResult({ run, current }: WaitingCall): DynamicToolResult {
  const { kind } = run.facts;
  if (run.delivering)
    return openBotToolResult({
      status: "making",
      next: `The ${kind} is still being made. It shows in the chat when it is ready. Do not call ${current.tool} again for it.`,
    });
  return openBotToolFailure(
    `Nobody answered in ${CALL_AGAIN_LIMIT_MS / 60_000} minutes, so OpenBot stopped this step. The ${kind} was not made, and nothing was spent. Do not call ${current.tool} again in this turn. Tell the user this in one short sentence, and that they can ask for it again.`,
  );
}

const lateResultSchema = z.object({ file: z.string().optional(), error: z.string().optional() });

function lateResult(result: DynamicToolResult) {
  const first = result.contentItems[0];
  if (first?.type !== "inputText") return {};
  try {
    const parsed = lateResultSchema.safeParse(JSON.parse(first.text));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

function lateText(kind: CreditMediaGenerationKind, result: DynamicToolResult): string {
  const data = lateResult(result);
  if (!result.success)
    return sourceText("status.agent.creditMediaLateFailed", {
      reason: data.error ?? sourceText("error.agent.creditMediaNotSaved"),
    });
  const shown = sourceText(
    kind === "image" ? "status.agent.creditImageLateShown" : "status.agent.creditVideoLateShown",
  );
  return data.file !== undefined
    ? `${shown} ${sourceText("status.agent.creditMediaLateFile", { file: data.file })}`
    : shown;
}

interface Blocked extends CreditsHoldFunds {
  reason: "balance" | "agentsOff";
}

const NOT_AGAIN = "Nothing was spent. Do not try again with credits in this turn.";

function blockedText(blocked: Blocked, cost: number): string {
  return blocked.reason === "agentsOff"
    ? "Agents on this server cannot use credits."
    : `This costs ${cost} credits, and the balance is ${blocked.balance ?? 0}.`;
}

function unusableFreeText(freeCredits: number, model: CreditMediaModel): string {
  if (freeCredits <= 0 || model.welcome === true) return "";
  return ` The ${freeCredits} free credits do not pay for ${model.id}, only for models with takesFreeCredits in ${LIST_MEDIA_MODELS_TOOL}.`;
}

function fundsFor(media: CreditMediaWorkflows, model: CreditMediaModel) {
  return media.balance().pipe(
    Effect.map(
      (balance): CreditsHoldFunds => ({
        balance: balance ? creditMediaSpendable(balance, model.welcome === true) : null,
        freeCredits: balance?.welcome ?? 0,
      }),
    ),
  );
}

function spendableFor(media: CreditMediaWorkflows, model: CreditMediaModel) {
  return fundsFor(media, model).pipe(Effect.map(({ balance }) => balance));
}

function ownSpendable(media: CreditMediaWorkflows, model: CreditMediaModel) {
  return media.own?.available() ? spendableFor(media.own, model) : Effect.succeed(null);
}

function modelName(model: CreditMediaModel): string {
  return model.variant ? `${model.name} · ${model.variant}` : model.name;
}

function listedModel(model: CreditMediaModel) {
  return {
    id: model.id,
    kind: model.kind,
    name: modelName(model),
    maker: model.maker,
    aspects: model.aspects,
    defaultAspect: model.defaultAspect,
    resolutions: model.resolutions,
    defaultResolution: model.defaultResolution,
    ...(model.kind === "video"
      ? {
          durations: model.durations,
          defaultDuration: model.defaultDuration,
          firstFrame: model.frames >= 1,
          lastFrame: model.frames >= 2,
          audio: model.audio,
          ...(FIRST_FRAME_SETS_ASPECT.has(model.id) ? { firstFrameSetsAspect: true } : {}),
        }
      : {}),
    referencePictures: model.references,
    promptRequired: model.promptRequired,
    ...(model.welcome ? { takesFreeCredits: true } : {}),
    prices: model.prices.map((price) => ({
      resolution: price.resolution,
      per: price.unit,
      credits: price.credits,
      ...(price.silentCredits === null ? {} : { silentCredits: price.silentCredits }),
    })),
  };
}

function takesInputs(model: CreditMediaModel, inputs: Inputs): boolean {
  const frames = model.kind === "video" ? model.frames : 0;
  if (inputs.first !== null && frames < 1) return false;
  if (inputs.last !== null && frames < 2) return false;
  return inputs.references.length <= model.references;
}

function inputProblem(model: CreditMediaModel, inputs: Inputs): string | null {
  const frames = model.kind === "video" ? model.frames : 0;
  if (inputs.first !== null && frames < 1) return `${model.id} takes no first frame.`;
  if (inputs.last !== null && frames < 2) return `${model.id} takes no last frame.`;
  if (inputs.last !== null && inputs.first === null) return "Give firstFrame with lastFrame.";
  if (inputs.references.length > model.references)
    return model.references === 0
      ? `${model.id} takes no reference pictures.`
      : `${model.id} takes at most ${model.references} reference pictures.`;
  return null;
}

function requestProblemText(model: CreditMediaModel, problem: CreditMediaRequestProblem): string {
  switch (problem) {
    case "aspect":
      return `aspect must be one of: ${model.aspects.join(", ")}.`;
    case "resolution":
      return `resolution must be one of: ${model.resolutions.join(", ")}.`;
    case "duration":
      return `duration must be one of: ${model.durations.join(", ")} seconds.`;
    case "prompt":
      return "prompt is required for this model.";
    case "audio":
      return `${model.id} makes no sound.`;
    case "count":
    case "model":
      return `${model.id} cannot make this request.`;
  }
}

function aspectSize(aspect: string | null): ImageSize | null {
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(aspect ?? "");
  const width = Number(match?.[1] ?? 0);
  const height = Number(match?.[2] ?? 0);
  return width > 0 && height > 0 ? { width, height } : null;
}

function aspectRatioOf(aspect: string | null, fallback: ImageGenerationAspectRatio): ImageGenerationAspectRatio {
  const size = aspectSize(aspect);
  return size ? imageAspectRatioOf(size) : fallback;
}

const SAME_SHAPE_TOLERANCE = 1.05;

function isSameShape(one: ImageSize, other: ImageSize): boolean {
  const change = (one.width * other.height) / (one.height * other.width);
  return Math.max(change, 1 / change) <= SAME_SHAPE_TOLERANCE;
}

function firstFrameShapeProblem(
  { model, job }: PlannedJob,
  roles: readonly InputRole[],
  files: readonly Uint8Array[],
): string | null {
  if (!FIRST_FRAME_SETS_ASPECT.has(model.id)) return null;
  const frame = files[roles.findIndex(({ role }) => role === "first")];
  const picture = frame ? imageSizeOfBytes(frame) : null;
  const asked = aspectSize(job.aspect);
  if (!picture || !asked || isSameShape(picture, asked)) return null;
  return `Nothing was spent. ${model.id} takes the shape of the video from firstFrame, which is ${imagePixelSizeText(picture)}, not ${job.aspect}. Crop or extend that picture to ${job.aspect} and call ${GENERATE_VIDEO_TOOL} again, omit aspect to keep the shape of the picture, or use a model without firstFrameSetsAspect in ${LIST_MEDIA_MODELS_TOOL}.`;
}

function choseAspect(args: JobArguments, offered: PlannedJob, chosen: PlannedJob): boolean {
  if (chosen.job.aspect === offered.job.aspect) return args.aspect !== undefined;
  return chosen.model.id === offered.model.id || chosen.job.aspect !== chosen.model.defaultAspect;
}

function extensionOf(mimeType: string): string {
  return (
    mimeType
      .split("/")[1]
      ?.replace(/[^a-z0-9]/giu, "")
      .slice(0, 8) || "bin"
  );
}

function chosenModel(
  ofKind: readonly CreditMediaModel[],
  requested: string | undefined,
  defaultModels: readonly string[],
  inputs: Inputs,
): CreditMediaModel | undefined {
  if (requested !== undefined) return ofKind.find((candidate) => candidate.id === requested);
  for (const id of defaultModels) {
    const preferred = ofKind.find((candidate) => candidate.id === id);
    if (preferred && takesInputs(preferred, inputs)) return preferred;
  }
  return ofKind.find((candidate) => takesInputs(candidate, inputs));
}

function plannedJob(
  models: readonly CreditMediaModel[],
  kind: CreditMediaGenerationKind,
  args: JobArguments,
  inputs: Inputs,
  defaultModels: readonly string[],
): PlannedJob | string {
  const ofKind = models.filter((model) => model.kind === kind);
  if (ofKind.length === 0) return `No ${kind} model is available now. Try again later.`;
  const model = chosenModel(ofKind, args.model, defaultModels, inputs);
  if (!model)
    return args.model === undefined
      ? `No ${kind} model takes these pictures. Call ${LIST_MEDIA_MODELS_TOOL}.`
      : `${args.model} is not a ${kind} model. Call ${LIST_MEDIA_MODELS_TOOL} for the model ids.`;
  const problem = inputProblem(model, inputs);
  if (problem) return problem;
  const job: Omit<CreditMediaJobRequest, "jobId"> = {
    model: model.id,
    prompt: args.prompt,
    aspect: args.aspect ?? model.defaultAspect ?? model.aspects[0] ?? null,
    resolution: args.resolution ?? model.defaultResolution ?? model.resolutions[0] ?? null,
    duration: kind === "video" ? (args.duration ?? model.defaultDuration ?? model.durations[0] ?? null) : null,
    count: 1,
    audio: model.audio && args.audio !== false,
  };
  const requestProblem = creditMediaRequestProblem(model, { ...job, jobId: "" });
  if (requestProblem) return requestProblemText(model, requestProblem);
  const cost = creditMediaCost(model, job);
  if (cost === null) return `${model.id} has no price for this request. Choose another resolution or model.`;
  return { model, job, inputs, cost, note: null };
}

function settingChoices(model: CreditMediaModel, args: JobArguments): JobArguments[] {
  const resolutions: (string | undefined)[] =
    args.resolution === undefined && model.resolutions.length > 0 ? [...model.resolutions] : [args.resolution];
  const durations: (number | undefined)[] =
    model.kind === "video" && args.duration === undefined && model.durations.length > 0
      ? [...model.durations]
      : [args.duration];
  return resolutions.flatMap((resolution) =>
    durations.map((duration) => ({ ...args, model: model.id, resolution, duration })),
  );
}

function freeFit(
  models: readonly CreditMediaModel[],
  kind: CreditMediaGenerationKind,
  args: JobArguments,
  inputs: Inputs,
  credits: number,
): PlannedJob | null {
  const free = models.filter((model) => model.kind === kind && model.welcome === true && takesInputs(model, inputs));
  const fits = (planned: PlannedJob | string): planned is PlannedJob =>
    typeof planned !== "string" && planned.cost <= credits;
  const asked = free
    .map((model) => plannedJob(models, kind, { ...args, model: model.id }, inputs, []))
    .filter(fits)
    .sort((a, b) => a.cost - b.cost);
  if (asked[0]) return asked[0];
  const reduced = free
    .flatMap((model) => settingChoices(model, args).map((choice) => plannedJob(models, kind, choice, inputs, [])))
    .filter(fits)
    .sort((a, b) => (b.job.duration ?? 0) - (a.job.duration ?? 0) || b.cost - a.cost);
  return reduced[0] ?? null;
}

function freeOfferText(tool: string, short: PlannedJob, spendable: number, free: PlannedJob): string {
  const settings = [
    `model "${free.model.id}"`,
    ...(free.job.resolution === null ? [] : [`resolution "${free.job.resolution}"`]),
    ...(free.job.duration === null ? [] : [`duration ${free.job.duration}`]),
  ].join(", ");
  const balance =
    short.model.welcome === true
      ? `the free credits are ${spendable}, too few for these settings`
      : `the paid balance is ${spendable}`;
  const next =
    free.model.id === short.model.id
      ? `It fits at lower settings: call ${tool} again with ${settings} (${free.cost} credits).`
      : `${listedModel(free.model).name} takes free credits: call ${tool} again with ${settings} (${free.cost} credits).`;
  return `Nothing was spent. ${short.model.id} costs ${short.cost} credits, and ${balance}. ${next} When the user named ${short.model.id}, ask the user first; they add paid credits in Settings > Credits.`;
}

function settingsText(planned: PlannedJob): string {
  return [
    ...(planned.job.resolution === null ? [] : [planned.job.resolution]),
    ...(planned.job.duration === null ? [] : [`${planned.job.duration} s`]),
  ].join(", ");
}

function freeNoteText(asked: PlannedJob, free: PlannedJob): string {
  const askedName = listedModel(asked.model).name;
  const freeName = listedModel(free.model).name;
  const settings = settingsText(free);
  const used = settings === "" ? freeName : `${freeName} at ${settings}`;
  if (asked.model.welcome !== true)
    return `The paid balance was too low for ${askedName}, so OpenBot used ${used}, which takes free credits.`;
  if (free.model.id === asked.model.id)
    return `The free credits were too few for ${askedName} at the asked settings, so OpenBot used ${used}.`;
  return `The free credits were too few for ${askedName}, so OpenBot used ${used}, which also takes free credits.`;
}

const CARD_SETTINGS = ["model", "aspect", "resolution", "duration"] as const;

function cardChangeText(offered: PlannedJob, chosen: PlannedJob): string | null {
  const changes = CARD_SETTINGS.flatMap((setting) => {
    const from = offered.job[setting];
    const to = chosen.job[setting];
    return from === null || to === null || from === to ? [] : [`${setting} from ${from} to ${to}`];
  });
  if (offered.model.audio && chosen.model.audio && offered.job.audio !== chosen.job.audio)
    changes.push(chosen.job.audio ? "sound from off to on" : "sound from on to off");
  if (changes.length === 0) return null;
  const silenceLost = offered.model.audio && !offered.job.audio && !chosen.model.audio;
  const sound = silenceLost ? ` ${chosen.model.id} has no sound setting, so the video can have sound.` : "";
  return `The user changed this on the approval card: ${changes.join(", ")}.${sound} This is the user's choice, so do not make the first version again unless the user asks.`;
}

function noteOf(planned: PlannedJob): { note?: string } {
  return planned.note === null ? {} : { note: planned.note };
}

function choiceOf(planned: PlannedJob): MediaApprovalChoice {
  return {
    model: planned.model.id,
    aspect: planned.job.aspect,
    resolution: planned.job.resolution,
    duration: planned.job.duration,
    audio: planned.job.audio,
  };
}

function approvalOffer(
  models: readonly CreditMediaModel[],
  kind: CreditMediaGenerationKind,
  planned: PlannedJob,
  defaultModels: readonly string[],
  balance: CreditMediaBalance | null,
): MediaApprovalOffer {
  const others = models.filter(
    (model) => model.kind === kind && model.id !== planned.model.id && inputProblem(model, planned.inputs) === null,
  );
  const offered = [planned.model, ...others].slice(0, MEDIA_APPROVAL_MODEL_LIMIT);
  return {
    kind,
    prompt: planned.job.prompt,
    agentModel: planned.model.id,
    choice: choiceOf(planned),
    defaultModel: defaultModels.find((id) => offered.some((model) => model.id === id)) ?? null,
    canSetDefault: true,
    models: offered,
    ...(balance ? { balance: { available: balance.available, welcome: balance.welcome ?? 0 } } : {}),
  };
}

function argumentsOf(prompt: string, choice: MediaApprovalChoice): JobArguments {
  return {
    prompt,
    model: choice.model,
    ...(choice.aspect === null ? {} : { aspect: choice.aspect }),
    ...(choice.resolution === null ? {} : { resolution: choice.resolution }),
    ...(choice.duration === null ? {} : { duration: choice.duration }),
    audio: choice.audio,
  };
}

interface InputRole {
  role: CreditMediaInputRole;
  path: string;
}

interface UnfinishedJob {
  jobId: string;
  planned: PlannedJob;
  roles: readonly InputRole[];
  digest: string;
  at: number;
  paidBy: CreditMediaWorkflows;
}

type Delivery = Pick<UnfinishedJob, "jobId" | "planned" | "roles"> & { files: readonly Uint8Array[]; key: string };

interface RunningJob {
  threadId: string;
  turnIds: Set<string>;
  kind: CreditMediaGenerationKind;
  window: CallWindow;
  key: string;
  digest: string;
  planned: PlannedJob;
  fiber: Fiber.Fiber<DynamicToolResult>;
  retries: number;
  lateNoted: boolean;
  stops: Map<string, MediaStop>;
}

function stoppedMediaJob({ kind, planned, lateNoted }: RunningJob): StoppedMediaJob {
  return { kind, cost: planned.cost, agentKnows: lateNoted };
}

interface WaitingCall {
  key: string;
  current: CreditMediaToolCall;
  limit: CreditMediaAnswerBefore;
  run: CreditMediaRun;
  startedAt: number;
  asking: boolean;
  nextCall: Deferred.Deferred<void> | null;
}

interface StartedCall extends WaitingCall {
  fiber: Fiber.Fiber<DynamicToolResult>;
}

function waitingKey({ agentId, threadId, turnId, tool, arguments: args }: CreditMediaToolCall): string {
  const parsed = (tool === GENERATE_IMAGE_TOOL ? generateImageToolSchema : generateVideoToolSchema).safeParse(args);
  return JSON.stringify([agentId, threadId, turnId, tool, parsed.success ? parsed.data : args]);
}

function rejoinableCall(waiting: WaitingCall): CreditMediaToolCall {
  const ask = <A>(show: (call: CreditMediaToolCall) => Effect.Effect<A>) =>
    Effect.suspend(() => (waiting.nextCall ? Deferred.await(waiting.nextCall) : Effect.void)).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          waiting.startedAt = Date.now();
          waiting.asking = true;
          const { current } = waiting;
          return show(current).pipe(Effect.onInterrupt(() => Effect.sync(() => current.closeCard())));
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          waiting.startedAt = Date.now();
          waiting.asking = false;
        }),
      ),
    );
  return {
    ...waiting.current,
    approve: (reason, offer) => ask((call) => call.approve(reason, offer)),
    hold: (reason, hold) => ask((call) => call.hold(reason, hold)),
    get answerBefore() {
      return waiting.limit;
    },
  };
}

function requestKey(call: CreditMediaToolCall, args: JobArguments, inputs: Inputs): string {
  return JSON.stringify([call.agentId, call.tool, args, inputs]);
}

function runningKey(call: CreditMediaToolCall, key: string): string {
  return JSON.stringify([call.threadId, key]);
}

function callWindow({ answerBefore }: CreditMediaToolCall): CallWindow {
  const window: CallWindow = { startedAt: Date.now(), limitAt: answerBefore?.at ?? null };
  const end = () => {
    window.limitAt = Math.min(window.limitAt ?? Number.POSITIVE_INFINITY, Date.now());
  };
  if (answerBefore?.timedOut?.aborted) end();
  else answerBefore?.timedOut?.addEventListener("abort", end, { once: true });
  return window;
}

function limitReached({ at, timedOut }: CreditMediaAnswerBefore): Effect.Effect<void> {
  return Effect.callback((resume) => {
    const end = () => resume(Effect.void);
    if (timedOut?.aborted) return end();
    const timer = at === null ? undefined : setTimeout(end, Math.max(0, at - Date.now()));
    timedOut?.addEventListener("abort", end, { once: true });
    return Effect.sync(() => {
      clearTimeout(timer);
      timedOut?.removeEventListener("abort", end);
    });
  });
}

function startedAfterLimit(later: CallWindow, earlier: CallWindow): boolean {
  return earlier.limitAt !== null && earlier.limitAt <= later.startedAt;
}

function isRetryPair(one: CallWindow, other: CallWindow): boolean {
  return startedAfterLimit(one, other) || startedAfterLimit(other, one);
}

function isSameJob(one: PlannedJob, other: PlannedJob): boolean {
  return JSON.stringify([one.model.id, one.job]) === JSON.stringify([other.model.id, other.job]);
}

function joinedResult(kind: CreditMediaGenerationKind, result: DynamicToolResult): DynamicToolResult {
  if (!result.success) return result;
  const text = `This is the ${kind} of your earlier call with the same arguments. No second ${kind} was started or charged. When the user wants another take, call again with a changed prompt.`;
  return { ...result, contentItems: [...result.contentItems, { type: "inputText", text }] };
}

function inputsDigest(files: readonly Uint8Array[]): string {
  const hash = createHash("sha256");
  for (const file of files) hash.update(`${file.byteLength}:`).update(file);
  return hash.digest("hex");
}

function startRun(call: CreditMediaToolCall, kind: CreditMediaGenerationKind): CreditMediaRun {
  return {
    facts: {
      agentId: call.agentId,
      turnId: call.turnId,
      kind,
      outcome: "failed",
      agentModel: null,
      model: null,
      modelSource: null,
      cost: null,
      charged: null,
      resolution: null,
      durationSeconds: null,
      audio: null,
      references: 0,
      hold: null,
      approval: null,
    },
    window: callWindow(call),
    delivering: false,
  };
}

function notePlan(run: CreditMediaRun, planned: PlannedJob): void {
  run.facts.model = planned.model.id;
  run.facts.cost = planned.cost;
  run.facts.resolution = planned.job.resolution;
  run.facts.durationSeconds = planned.job.duration;
  run.facts.audio = run.facts.kind === "video" ? planned.job.audio : null;
}

function exitOutcome(exit: Exit.Exit<unknown, unknown>, outcome: CreditMediaOutcome): CreditMediaOutcome {
  if (Exit.isSuccess(exit)) return outcome;
  return Exit.hasInterrupts(exit) ? "stopped" : "failed";
}

function holdOutcome(answer: CreditsHoldAnswer): CreditsHoldOutcome {
  if (answer.stopped) return "stopped";
  if (answer.action === "skip") return "skipped";
  if (answer.action === "mute") return "muted";
  if (answer.own) return "own";
  return answer.enabled ? "enabled" : "continued";
}

function inputRoles(inputs: Inputs): InputRole[] {
  return [
    ...(inputs.first === null ? [] : [{ role: "first" as const, path: inputs.first }]),
    ...(inputs.last === null ? [] : [{ role: "last" as const, path: inputs.last }]),
    ...inputs.references.map((path) => ({ role: "reference" as const, path })),
  ];
}

export class CreditMediaTools {
  readonly #options: CreditMediaToolsOptions;
  readonly #unfinished = new Map<string, UnfinishedJob>();
  readonly #running = new Set<RunningJob>();
  readonly #waiting = new Set<StartedCall>();

  constructor(options: CreditMediaToolsOptions) {
    this.#options = options;
  }

  readonly handle = Effect.fn("CreditMediaTools.handle")(function* (this: CreditMediaTools, call: CreditMediaToolCall) {
    const media = this.#options.media();
    if (call.tool === LIST_MEDIA_MODELS_TOOL) {
      if (!media?.available()) return openBotToolFailure(sourceText("error.billing.mediaSignInRequired"));
      return yield* this.#list(media, call);
    }
    yield* this.#dropEndedCalls(call);
    const key = waitingKey(call);
    const earlier = [...this.#waiting].find((waiting) => waiting.nextCall && waiting.key === key);
    if (earlier) return yield* this.#untilLimit(this.#rejoin(earlier, call));
    const run = startRun(call, call.tool === GENERATE_IMAGE_TOOL ? "image" : "video");
    const limit = call.answerBefore;
    if (!limit || limit.at === null) return yield* this.#reported(media, call, run);
    const waiting: WaitingCall = {
      key,
      current: call,
      limit,
      run,
      startedAt: run.window.startedAt,
      asking: false,
      nextCall: null,
    };
    const fiber = yield* this.#reported(media, rejoinableCall(waiting), run).pipe(
      Effect.forkIn(this.#options.scope(), { startImmediately: true }),
    );
    const started: StartedCall = Object.assign(waiting, { fiber });
    this.#waiting.add(started);
    return yield* this.#untilLimit(started);
  }).bind(this);

  #reported(media: CreditMediaWorkflows | null, call: CreditMediaToolCall, run: CreditMediaRun) {
    return this.#generateTool(media, call, run).pipe(
      Effect.onExit((exit) => (run.delivering ? Effect.void : this.#report(run, exitOutcome(exit, run.facts.outcome)))),
    );
  }

  #dropEndedCalls({ threadId, turnId }: CreditMediaToolCall) {
    const ended = [...this.#waiting].filter(
      ({ current, startedAt, nextCall }) =>
        nextCall &&
        ((current.threadId === threadId && current.turnId !== turnId) || Date.now() - startedAt > UNFINISHED_JOB_MS),
    );
    for (const waiting of ended) this.#waiting.delete(waiting);
    return Effect.forEach(ended, ({ run, fiber }) => (run.delivering ? Effect.void : Fiber.interrupt(fiber)), {
      discard: true,
    });
  }

  #rejoin(waiting: StartedCall, call: CreditMediaToolCall): StartedCall {
    const { nextCall } = waiting;
    waiting.current = call;
    waiting.limit = call.answerBefore ?? { at: null, late: null };
    waiting.nextCall = null;
    if (nextCall) Deferred.doneUnsafe(nextCall, Effect.void);
    return waiting;
  }

  #untilLimit(waiting: StartedCall): Effect.Effect<DynamicToolResult> {
    const { fiber, run, limit } = waiting;
    const result = Fiber.join(fiber);
    return Effect.raceFirst(
      result.pipe(Effect.map(Option.some)),
      limitReached(limit).pipe(Effect.as(Option.none<DynamicToolResult>())),
    ).pipe(
      Effect.flatMap((ended) => {
        if (Option.isSome(ended)) return Effect.succeed(ended.value);
        if (run.delivering && limit.late) return result;
        if (Date.now() - waiting.startedAt >= CALL_AGAIN_LIMIT_MS)
          return (run.delivering ? Effect.void : Fiber.interrupt(fiber)).pipe(
            Effect.andThen(Effect.sync(() => waitEndedResult(waiting))),
          );
        waiting.nextCall = Deferred.makeUnsafe<void>();
        return Effect.succeed(callAgainResult(waiting));
      }),
      Effect.onInterrupt(() => Fiber.interrupt(fiber)),
      Effect.ensuring(
        Effect.sync(() => {
          if (!waiting.nextCall) this.#waiting.delete(waiting);
        }),
      ),
    );
  }

  #generateTool = Effect.fn("CreditMediaTools.generateTool")(function* (
    this: CreditMediaTools,
    media: CreditMediaWorkflows | null,
    call: CreditMediaToolCall,
    run: CreditMediaRun,
  ) {
    if (!media?.available()) {
      run.facts.outcome = "unavailable";
      return openBotToolFailure(sourceText("error.billing.mediaSignInRequired"));
    }
    if (run.facts.kind === "image") {
      const parsed = generateImageToolSchema.safeParse(call.arguments, { reportInput: true });
      if (!parsed.success) {
        run.facts.outcome = "invalid";
        return openBotToolFailure(z.prettifyError(parsed.error));
      }
      const { images, ...args } = parsed.data;
      return yield* this.#generate(media, call, run, args, { first: null, last: null, references: images ?? [] });
    }
    const parsed = generateVideoToolSchema.safeParse(call.arguments, { reportInput: true });
    if (!parsed.success) {
      run.facts.outcome = "invalid";
      return openBotToolFailure(z.prettifyError(parsed.error));
    }
    const { firstFrame, lastFrame, images, ...args } = parsed.data;
    return yield* this.#generate(media, call, run, args, {
      first: firstFrame ?? null,
      last: lastFrame ?? null,
      references: images ?? [],
    });
  });

  showStop(threadId: string, turnId: string): StoppedMediaJob[] {
    const running = [...this.#running].filter((job) => job.threadId === threadId && job.turnIds.has(turnId));
    const stop: MediaStop = { jobs: new Map(running.map((job) => [job, stoppedMediaJob(job)])), missing: [] };
    for (const job of running) job.stops.set(turnId, stop);
    return [...stop.jobs.values()];
  }

  #reportNotMade = Effect.fn("CreditMediaTools.reportNotMade")(function* (
    this: CreditMediaTools,
    media: CreditMediaWorkflows,
    { agentId, threadId }: CreditMediaToolCall,
    jobId: string,
    running: RunningJob,
  ) {
    const result = yield* Fiber.join(running.fiber);
    if (result.success || running.stops.size === 0) return;
    const open = yield* Effect.result(media.unfinished(jobId));
    const creditsUsed = open._tag === "Failure" || open.success;
    const reason = lateResult(result).error ?? sourceText("error.agent.creditMediaNotSaved");
    for (const [turnId, stop] of running.stops) {
      stop.jobs.delete(running);
      stop.missing.push({ creditsUsed, reason });
      const told = stop.missing.find((job) => job.creditsUsed) ?? { creditsUsed, reason };
      this.#options.stoppedNotMade?.({
        agentId,
        threadId,
        turnId,
        others: [...stop.jobs.values()],
        ...told,
      });
    }
  });

  #report(run: CreditMediaRun, outcome: CreditMediaOutcome) {
    const report = this.#options.report;
    if (!report) return Effect.void;
    return Effect.sync(() => report({ ...run.facts, outcome, durationMs: Date.now() - run.window.startedAt })).pipe(
      Effect.catchDefect(() => Effect.void),
    );
  }

  #defaultModelIn(models: readonly CreditMediaModel[], kind: CreditMediaGenerationKind): string | null {
    const preferred = this.#options.defaultModels(kind);
    const offered = preferred.find((id) => models.some((model) => model.kind === kind && model.id === id));
    return offered ?? preferred[0] ?? null;
  }

  #list = Effect.fn("CreditMediaTools.list")(function* (
    this: CreditMediaTools,
    media: CreditMediaWorkflows,
    call: CreditMediaToolCall,
  ) {
    const parsed = listMediaModelsToolSchema.safeParse(call.arguments ?? {}, { reportInput: true });
    if (!parsed.success) return openBotToolFailure(z.prettifyError(parsed.error));
    const kind = parsed.data.kind;
    const [models, balance] = yield* Effect.all([media.models(), media.balance()], { concurrency: "unbounded" });
    return openBotToolResult({
      balance: balance?.available ?? null,
      ...(balance ? { wallet: balance.wallet } : {}),
      ...(balance?.welcome ? { freeCredits: balance.welcome } : {}),
      agentsCanUseCredits: this.#options.agentsAllowed(),
      askAboveCredits: this.#options.approvalCredits(),
      defaultModels: { image: this.#defaultModelIn(models, "image"), video: this.#defaultModelIn(models, "video") },
      models: models.filter((model) => kind === undefined || model.kind === kind).map(listedModel),
    });
  });

  #generate = Effect.fn("CreditMediaTools.generate")(function* (
    this: CreditMediaTools,
    media: CreditMediaWorkflows,
    call: CreditMediaToolCall,
    run: CreditMediaRun,
    args: JobArguments,
    inputs: Inputs,
  ) {
    const kind = run.facts.kind;
    const roles = inputRoles(inputs);
    run.facts.references = roles.length;
    run.facts.modelSource = args.model === undefined ? "default" : "agent";
    const key = requestKey(call, args, inputs);
    const joined = yield* this.#join(call, run, key, roles);
    if (joined) return joined;
    const resumed = yield* this.#resume(call, run, key);
    if (resumed) return resumed;
    const models = yield* media.models();
    const defaultModels = this.#options.defaultModels(kind);
    const asked = plannedJob(models, kind, args, inputs, defaultModels);
    if (typeof asked === "string") {
      run.facts.outcome = "invalid";
      run.facts.agentModel = args.model ?? null;
      return openBotToolFailure(asked);
    }
    run.facts.agentModel = asked.model.id;
    notePlan(run, asked);
    const free = yield* this.#freeInstead(media, models, kind, args, asked);
    if (free && args.model !== undefined) {
      run.facts.outcome = "short";
      return openBotToolFailure(freeOfferText(call.tool, asked, free.spendable, free.planned));
    }
    const first = free ? { ...free.planned, note: freeNoteText(asked, free.planned) } : asked;
    if (free) notePlan(run, first);
    const held = yield* this.#holdUntilFunded(media, call, run, first.model, first.cost);
    if (typeof held === "string") return openBotToolFailure(held);
    const paying = held ?? media;
    const read = yield* Effect.result(call.readInputs(roles.map(({ path }) => path)));
    if (read._tag === "Failure") {
      run.facts.outcome = "input_failed";
      return openBotToolFailure(read.failure.message);
    }
    const files = read.success;
    const shapeProblem = args.aspect === undefined ? null : firstFrameShapeProblem(first, roles, files);
    if (shapeProblem) {
      run.facts.outcome = "invalid";
      return openBotToolFailure(shapeProblem);
    }
    let planned = first;
    if (first.cost > this.#options.approvalCredits()) {
      const name = listedModel(first.model).name;
      const reason =
        kind === "image"
          ? sourceText("status.agent.creditImageApproval", { model: name, credits: first.cost })
          : sourceText("status.agent.creditVideoApproval", { model: name, credits: first.cost });
      const balance = yield* paying.balance();
      const approval = yield* call.approve(reason, approvalOffer(models, kind, first, defaultModels, balance));
      run.facts.approval = {
        accepted: approval.accepted,
        via: approval.via,
        modelChanged: approval.choice !== null && approval.choice.model !== first.model.id,
      };
      if (!approval.accepted) {
        run.facts.outcome = approval.via === null ? "stopped" : "declined";
        return openBotToolFailure(sourceText("error.agent.creditMediaDeclined"));
      }
      if (approval.choice) {
        const chosen = plannedJob(models, kind, argumentsOf(args.prompt, approval.choice), inputs, defaultModels);
        if (typeof chosen === "string") {
          run.facts.outcome = "invalid";
          return openBotToolFailure(chosen);
        }
        notePlan(run, chosen);
        const chosenShapeProblem = choseAspect(args, first, chosen)
          ? firstFrameShapeProblem(chosen, roles, files)
          : null;
        if (chosenShapeProblem) {
          run.facts.outcome = "invalid";
          const change = cardChangeText(first, chosen);
          return openBotToolFailure(change ? `${chosenShapeProblem} ${change}` : chosenShapeProblem);
        }
        const chosenFunded = yield* this.#funded(paying, chosen);
        if (chosenFunded) {
          run.facts.outcome = "short";
          return openBotToolFailure(chosenFunded);
        }
        planned = { ...chosen, note: cardChangeText(first, chosen) ?? first.note };
      }
    }
    return yield* this.#delivered(paying, call, run, { jobId: randomUUID(), planned, roles, files, key });
  });

  #resume = Effect.fn("CreditMediaTools.resume")(function* (
    this: CreditMediaTools,
    call: CreditMediaToolCall,
    run: CreditMediaRun,
    key: string,
  ) {
    const earlier = this.#unfinished.get(key);
    if (!earlier || !this.#options.agentsAllowed()) return null;
    const paidBy = earlier.paidBy;
    const live =
      Date.now() - earlier.at <= UNFINISHED_JOB_MS ? yield* Effect.result(paidBy.unfinished(earlier.jobId)) : null;
    if (live?._tag === "Failure") {
      run.facts.outcome = "failed";
      return openBotToolFailure(live.failure.message);
    }
    this.#unfinished.delete(key);
    if (!live?.success) return null;
    const read = yield* Effect.result(call.readInputs(earlier.roles.map(({ path }) => path)));
    if (read._tag === "Failure" || inputsDigest(read.success) !== earlier.digest) return null;
    run.facts.agentModel = earlier.planned.model.id;
    notePlan(run, earlier.planned);
    return yield* this.#delivered(paidBy, call, run, { ...earlier, files: read.success, key });
  });

  #join = Effect.fn("CreditMediaTools.join")(function* (
    this: CreditMediaTools,
    call: CreditMediaToolCall,
    run: CreditMediaRun,
    key: string,
    roles: readonly InputRole[],
  ) {
    const jobKey = runningKey(call, key);
    const retried = [...this.#running].some((job) => job.key === jobKey && isRetryPair(run.window, job.window));
    if (!retried) return null;
    const read = yield* Effect.result(call.readInputs(roles.map(({ path }) => path)));
    if (read._tag === "Failure") return null;
    const running = this.#retriedJob(jobKey, inputsDigest(read.success), run.window, null);
    return running ? yield* this.#joinJob(call, run, running) : null;
  });

  #retriedJob(key: string, digest: string, window: CallWindow, planned: PlannedJob | null): RunningJob | null {
    const jobs = [...this.#running].filter(
      (job) =>
        job.key === key &&
        job.digest === digest &&
        isRetryPair(window, job.window) &&
        (planned === null || isSameJob(planned, job.planned)),
    );
    return jobs.sort((one, other) => one.retries - other.retries)[0] ?? null;
  }

  #joinJob(call: CreditMediaToolCall, run: CreditMediaRun, running: RunningJob) {
    run.delivering = true;
    running.retries += 1;
    running.turnIds.add(call.turnId);
    return this.#answer(call, run, running).pipe(Effect.map((result) => joinedResult(run.facts.kind, result)));
  }

  #delivered(media: CreditMediaWorkflows, call: CreditMediaToolCall, run: CreditMediaRun, delivery: Delivery) {
    const { roles, files } = delivery;
    const readInput: CreditMediaInputRead = (attachmentId) => {
      const index = Number(attachmentId);
      const bytes = files[index];
      const mimeType = roles[index] && bytes ? creditMediaInputType(bytes) : null;
      return Effect.succeed(bytes && mimeType ? { mimeType, bytes: Effect.succeed(bytes) } : null);
    };
    const key = runningKey(call, delivery.key);
    const digest = inputsDigest(files);
    const { window } = run;
    const { planned } = delivery;
    const start = Effect.suspend(() => {
      run.delivering = true;
      return this.#deliver(media, call, run, delivery, readInput);
    }).pipe(
      Effect.onExit((exit) => this.#report(run, exitOutcome(exit, run.facts.outcome))),
      Effect.forkIn(this.#options.scope(), { startImmediately: true }),
      Effect.flatMap((fiber) => {
        const running: RunningJob = {
          threadId: call.threadId,
          turnIds: new Set([call.turnId]),
          kind: run.facts.kind,
          window,
          key,
          digest,
          planned,
          fiber,
          retries: 0,
          lateNoted: false,
          stops: new Map(),
        };
        this.#running.add(running);
        fiber.addObserver(() => this.#running.delete(running));
        return this.#reportNotMade(media, call, delivery.jobId, running).pipe(
          Effect.forkIn(this.#options.scope(), { startImmediately: true }),
          Effect.andThen(this.#answer(call, run, running)),
        );
      }),
    );
    return Effect.suspend(() => {
      const running = this.#retriedJob(key, digest, window, planned);
      return running ? this.#joinJob(call, run, running) : start;
    });
  }

  #answer = Effect.fn("CreditMediaTools.answer")(function* (
    this: CreditMediaTools,
    call: CreditMediaToolCall,
    run: CreditMediaRun,
    running: RunningJob,
  ) {
    const delivery = running.fiber;
    const late = call.answerBefore?.late;
    if (!call.answerBefore || !late) return yield* Fiber.join(delivery);
    const early = yield* Effect.raceFirst(
      Fiber.join(delivery).pipe(Effect.map(Option.some)),
      limitReached(call.answerBefore).pipe(Effect.as(Option.none<DynamicToolResult>())),
    );
    if (Option.isSome(early)) return early.value;
    if (!running.lateNoted) {
      running.lateNoted = true;
      yield* Fiber.join(delivery).pipe(
        Effect.flatMap((result) => Effect.sync(() => late(lateText(run.facts.kind, result)))),
        Effect.ignore,
        Effect.forkIn(this.#options.scope(), { startImmediately: true }),
      );
    }
    return openBotToolResult({ status: "making", next: STILL_MAKING_NOTE, ...noteOf(running.planned) });
  });

  #remember(paidBy: CreditMediaWorkflows, job: Delivery) {
    const now = Date.now();
    for (const [key, earlier] of this.#unfinished)
      if (now - earlier.at > UNFINISHED_JOB_MS) this.#unfinished.delete(key);
    const { files, key, jobId, planned, roles } = job;
    this.#unfinished.set(key, { jobId, planned, roles, digest: inputsDigest(files), at: now, paidBy });
  }

  #deliver = Effect.fn("CreditMediaTools.deliver")(function* (
    this: CreditMediaTools,
    media: CreditMediaWorkflows,
    call: CreditMediaToolCall,
    run: CreditMediaRun,
    delivery: Delivery,
    readInput: CreditMediaInputRead,
  ) {
    const { jobId, planned, roles } = delivery;
    const kind = run.facts.kind;
    const made = yield* Effect.result(
      media.make(readInput, {
        jobId,
        model: planned.model,
        job: planned.job,
        images: roles.map(({ role }, index) => ({ role, attachmentId: String(index) })),
      }),
    );
    if (made._tag === "Failure") {
      run.facts.outcome = "failed";
      this.#remember(media, delivery);
      return openBotToolFailure(made.failure.message);
    }
    const { bytes, mimeType, credits } = made.success;
    run.facts.charged = credits;
    const extension = extensionOf(mimeType);
    const size = kind === "image" ? imageSizeOfBytes(bytes) : null;
    const shown = yield* Effect.result(
      call.show(
        kind === "image"
          ? {
              bytes,
              mimeType,
              name: generatedImageName(`image.${extension}`),
              itemType: "image_generation",
              imageGeneration: {
                prompt: planned.job.prompt,
                resolution: size ? imagePixelSizeText(size) : (planned.job.resolution ?? ""),
                aspectRatio: size ? imageAspectRatioOf(size) : aspectRatioOf(planned.job.aspect, "square"),
              },
            }
          : {
              bytes,
              mimeType,
              name: generatedVideoName(`video.${extension}`, planned.job.prompt),
              itemType: "video_generation",
              videoGeneration: {
                prompt: planned.job.prompt,
                aspectRatio: aspectRatioOf(planned.job.aspect, "landscape"),
                ...(planned.job.duration === null ? {} : { durationSeconds: planned.job.duration }),
                ...(planned.job.resolution === null ? {} : { resolution: planned.job.resolution }),
              },
            },
      ),
    );
    if (shown._tag === "Failure") {
      run.facts.outcome = "not_saved";
      this.#remember(media, delivery);
      return openBotToolFailure(sourceText("error.agent.creditMediaNotSaved"));
    }
    run.facts.outcome = "generated";
    const file = shown.success === null ? {} : { file: shown.success };
    if (kind === "image") return this.#imageResult(planned, credits, bytes, size, file);
    return openBotToolResult({
      status: "shown",
      model: planned.model.id,
      credits,
      duration: planned.job.duration,
      resolution: planned.job.resolution,
      ...file,
      ...noteOf(planned),
    });
  });

  #blocked = Effect.fn("CreditMediaTools.blocked")(function* (
    this: CreditMediaTools,
    media: CreditMediaWorkflows,
    model: CreditMediaModel,
    cost: number,
  ) {
    if (!this.#options.agentsAllowed()) return { reason: "agentsOff", balance: null, freeCredits: 0 } satisfies Blocked;
    const funds = yield* fundsFor(media, model);
    if (funds.balance === null || cost <= funds.balance) return null;
    return { reason: "balance", ...funds } satisfies Blocked;
  });

  #freeInstead = Effect.fn("CreditMediaTools.freeInstead")(function* (
    this: CreditMediaTools,
    media: CreditMediaWorkflows,
    models: readonly CreditMediaModel[],
    kind: CreditMediaGenerationKind,
    args: JobArguments,
    asked: PlannedJob,
  ) {
    if (!this.#options.agentsAllowed()) return null;
    const balance = yield* media.balance();
    if (!balance?.welcome) return null;
    const spendable = creditMediaSpendable(balance, asked.model.welcome === true);
    if (asked.cost <= spendable) return null;
    const planned = freeFit(models, kind, args, asked.inputs, creditMediaSpendable(balance, true));
    return planned ? { planned, spendable } : null;
  });

  #holdUntilFunded = Effect.fn("CreditMediaTools.holdUntilFunded")(function* (
    this: CreditMediaTools,
    media: CreditMediaWorkflows,
    call: CreditMediaToolCall,
    run: CreditMediaRun,
    model: CreditMediaModel,
    cost: number,
  ) {
    const kind = run.facts.kind;
    const blocked = yield* this.#blocked(media, model, cost);
    if (!blocked) return null;
    const hold: NonNullable<CreditMediaReport["hold"]> = {
      reason: blocked.reason === "agentsOff" ? "agents_off" : "balance",
      answer: null,
      via: null,
    };
    run.facts.hold = hold;
    const freeText = unusableFreeText(blocked.freeCredits, model);
    if (!this.#options.askWhenBlocked() || this.#options.asksMuted(call.requesters)) {
      hold.answer = "not_asked";
      run.facts.outcome = "not_asked";
      return `${blockedText(blocked, cost)}${freeText} The user turned off credit requests, so OpenBot did not ask. ${NOT_AGAIN} Tell the user once, in a few words, that you skipped this step.`;
    }
    const reason =
      blocked.reason === "agentsOff"
        ? sourceText("status.agent.creditsHoldAgentsOff")
        : freeText === ""
          ? sourceText("status.agent.creditsHoldBalance", { credits: cost, balance: blocked.balance ?? 0 })
          : sourceText("status.agent.creditsHoldPaidOnly", {
              credits: cost,
              balance: blocked.balance ?? 0,
              free: blocked.freeCredits,
              model: modelName(model),
            });
    const wallet: CreditsHoldWallet = {
      agentsAllowed: () => this.#options.agentsAllowed(),
      enableAgents: () => this.#options.enableAgents(),
      funds: () => fundsFor(media, model),
      own: () => ownSpendable(media, model),
    };
    const own = blocked.reason === "balance" ? yield* ownSpendable(media, model) : null;
    const answer = yield* call.hold(reason, {
      call: { kind, cost, paidOnlyModel: model.welcome === true ? null : modelName(model) },
      balance: blocked.balance,
      freeCredits: blocked.freeCredits,
      own,
      wallet,
    });
    hold.answer = holdOutcome(answer);
    hold.via = answer.via ?? null;
    if (answer.action === "continue") return answer.own ? media.own : null;
    run.facts.outcome = answer.stopped ? "stopped" : answer.action === "skip" ? "skipped" : "muted";
    const told =
      blocked.reason === "agentsOff" && this.#options.agentsAllowed()
        ? unusableFreeText((yield* fundsFor(media, model)).freeCredits, model)
        : freeText;
    if (answer.action === "skip") return `The user skipped this step.${told} ${NOT_AGAIN}`;
    const person = answer.responder?.person ?? null;
    yield* this.#options.muteAsks(person).pipe(Effect.ignore);
    return `The user skipped this step and asked OpenBot not to ask about credits again.${told} ${NOT_AGAIN}`;
  });

  #funded = Effect.fn("CreditMediaTools.funded")(function* (media: CreditMediaWorkflows, planned: PlannedJob) {
    const spendable = yield* spendableFor(media, planned.model);
    if (spendable === null || planned.cost <= spendable) return null;
    return `This costs ${planned.cost} credits, and the balance for this model is ${spendable}. Tell the user to add credits in Settings > Credits. Nothing was spent.`;
  });

  #imageResult(
    planned: PlannedJob,
    credits: number,
    bytes: Uint8Array,
    size: { width: number; height: number } | null,
    file: { file?: string },
  ): DynamicToolResult {
    const summary = {
      status: "shown",
      model: planned.model.id,
      credits,
      ...(size ?? {}),
      ...file,
      ...noteOf(planned),
    };
    const fitted = this.#options.fitImage?.(bytes);
    if (!fitted || typeof fitted === "string") return openBotToolResult(summary);
    return {
      success: true,
      contentItems: [
        { type: "inputText", text: JSON.stringify(summary) },
        { type: "inputImage", imageUrl: fitted.dataUrl },
      ],
    } satisfies DynamicToolResult;
  }
}
