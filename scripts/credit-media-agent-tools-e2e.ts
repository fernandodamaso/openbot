import { resolve } from "node:path";
import type {
  CreditMediaGenerationKind,
  CreditMediaJobRequest,
  CreditMediaModel,
} from "@openbot/contracts/credit-media";
import type { MediaApprovalChoice, MediaApprovalOffer } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Deferred, Effect, Exit, Fiber, Scope } from "effect";
import { z } from "zod";
import {
  AttentionRegistry,
  type CreditsHoldAnswer,
  type CreditsHoldOffer,
  type CreditsHoldWallet,
} from "../src/backend/agent/attention-registry";
import {
  CREDIT_MEDIA_TOOL_DEFINITIONS,
  type CreditAsksPerson,
  type CreditMediaAnswerBefore,
  type CreditMediaReport,
  type CreditMediaShown,
  CreditMediaToolInputFailed,
  CreditMediaTools,
  DEFAULT_MEDIA_APPROVAL_CREDITS,
  type StoppedMediaNotMade,
} from "../src/backend/agent/credit-media-tools";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { claudeAnswerBeforeMs, claudeTimeoutSignal, isClaudeMediaCall } from "../src/backend/claude-client";
import { OPENBOT_TOOL_DEFINITIONS } from "../src/backend/openbot-tools";
import type { DynamicToolResult, RequestId } from "../src/backend/protocol";
import {
  type CreditMediaGateway,
  CreditMediaGatewayFailed,
  type CreditMediaUpload,
  CreditMediaWorkflows,
} from "../src/backend/workflows/credit-media";
import { creditMediaModel } from "./credit-media-e2e-support";
import { type E2eCheck, finishChecks, makeRecord } from "./e2e-report";
import { idleAttentionOptions, writeProviderReport } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/credit-media-agent-tools-e2e");
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x07, 0x80, 0, 0, 0x04,
  0x38, 8, 6, 0, 0, 0,
]);
const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);

const checks: E2eCheck[] = [];
const check = makeRecord(checks);

const MODELS: CreditMediaModel[] = [
  creditMediaModel({
    id: "image-text",
    kind: "image",
    aspects: ["16:9", "1:1", "3:4"],
    defaultAspect: "1:1",
    resolutions: ["1K", "2K"],
    defaultResolution: "2K",
    prices: [
      { resolution: "1K", unit: "item", credits: 2, silentCredits: null },
      { resolution: "2K", unit: "item", credits: 3, silentCredits: null },
    ],
  }),
  creditMediaModel({ id: "image-edit", kind: "image", variant: "Edit", references: 4 }),
  creditMediaModel({
    id: "video-both",
    kind: "video",
    aspects: ["9:16", "16:9"],
    defaultAspect: "16:9",
    resolutions: ["720p", "1080p"],
    defaultResolution: "720p",
    durations: [4, 8],
    defaultDuration: 4,
    frames: 2,
    audio: true,
    prices: [
      { resolution: "720p", unit: "second", credits: 7, silentCredits: 3 },
      { resolution: "1080p", unit: "second", credits: 15.5, silentCredits: 8 },
    ],
  }),
  creditMediaModel({ id: "video-refs", kind: "video", durations: [5], defaultDuration: 5, references: 3 }),
];

const FREE_MODELS: CreditMediaModel[] = [
  creditMediaModel({
    id: "image-free",
    kind: "image",
    welcome: true,
    prices: [{ resolution: null, unit: "item", credits: 2, silentCredits: null }],
  }),
  creditMediaModel({
    id: "video-free",
    kind: "video",
    welcome: true,
    aspects: ["16:9"],
    defaultAspect: "16:9",
    resolutions: ["360p", "720p"],
    defaultResolution: "720p",
    durations: [4, 8],
    defaultDuration: 8,
    prices: [
      { resolution: "360p", unit: "second", credits: 1.2, silentCredits: null },
      { resolution: "720p", unit: "second", credits: 2.4, silentCredits: null },
    ],
  }),
];

let catalogModels = MODELS;
let walletWelcome: number | undefined;
const submits: { request: CreditMediaJobRequest; inputs: readonly CreditMediaUpload[] }[] = [];
const runningJobs = new Map<string, boolean>();
const failedJobs = new Set<string>();
let heldJob: Deferred.Deferred<string> | null = null;
let signedIn = true;
let walletBalance = 100;
let ownBalance: number | null = null;
const ownSubmits: string[] = [];
const walletGateway: CreditMediaGateway = {
  available: () => signedIn,
  catalog: () => Effect.sync(() => ({ models: catalogModels, unavailable: [] })),
  balance: () =>
    Effect.sync(() => ({
      wallet: "personal" as const,
      available: walletBalance,
      ...(walletWelcome === undefined ? {} : { welcome: walletWelcome }),
    })),
  submit: (request, inputs) =>
    Effect.sync(() => {
      submits.push({ request, inputs });
      const video = catalogModels.find((entry) => entry.id === request.model)?.kind === "video";
      const held = heldJob;
      heldJob = null;
      if (held) {
        runningJobs.set(request.jobId, false);
        Deferred.doneUnsafe(held, Effect.succeed(request.jobId));
      }
      return {
        jobId: request.jobId,
        model: request.model,
        status: held ? ("processing" as const) : ("completed" as const),
        credits: 7,
        pollAfterSeconds: 0,
        outputs: [
          { index: 0, mimeType: video ? "video/mp4" : "image/png", width: null, height: null, durationMs: null },
        ],
        failure: null,
        reason: null,
      };
    }),
  job: (jobId) => (ownSubmits.includes(jobId) ? jobNotFound() : jobLookup(jobId)),
  output: (jobId) =>
    Effect.sync(() => {
      const request = submits.find((entry) => entry.request.jobId === jobId)?.request;
      return catalogModels.find((entry) => entry.id === request?.model)?.kind === "video" ? MP4 : PNG;
    }),
};
function jobNotFound() {
  return Effect.fail(new CreditMediaGatewayFailed({ message: "Not found.", status: 404, code: "not_found" }));
}
function jobLookup(jobId: string) {
  if (failedJobs.has(jobId))
    return Effect.succeed({
      jobId,
      model: "video-both",
      status: "failed" as const,
      credits: 0,
      pollAfterSeconds: 0,
      outputs: [],
      failure: "failed" as const,
      reason: null,
    });
  const finished = runningJobs.get(jobId);
  if (finished === undefined) return jobNotFound();
  return Effect.succeed({
    jobId,
    model: "video-both",
    status: finished ? ("completed" as const) : ("processing" as const),
    credits: 7,
    pollAfterSeconds: 0,
    outputs: finished ? [{ index: 0, mimeType: "video/mp4", width: null, height: null, durationMs: null }] : [],
    failure: null,
    reason: null,
  });
}
const gateway: CreditMediaGateway = {
  ...walletGateway,
  personal: {
    ...walletGateway,
    available: () => ownBalance !== null,
    balance: () => Effect.sync(() => ({ wallet: "personal" as const, available: ownBalance ?? 0 })),
    job: jobLookup,
    submit: (request, inputs) => {
      ownSubmits.push(request.jobId);
      return walletGateway.submit(request, inputs);
    },
  },
};

let approvalCredits = DEFAULT_MEDIA_APPROVAL_CREDITS;
let defaultModels: Record<CreditMediaGenerationKind, readonly string[]> = { image: [], video: [] };
let agentsAllowed = true;
let askWhenBlocked = true;
const mutedMembers = new Set<string>();
const mutes: (CreditAsksPerson | null)[] = [];
const toolScope = Scope.makeUnsafe();
const reports: CreditMediaReport[] = [];
let nextReport: Deferred.Deferred<CreditMediaReport> | null = null;
const notMade: StoppedMediaNotMade[] = [];
let nextNotMade: Deferred.Deferred<StoppedMediaNotMade> | null = null;
const tools = new CreditMediaTools({
  media: () => activeWorkflows,
  scope: () => toolScope,
  agentsAllowed: () => agentsAllowed,
  enableAgents: () =>
    Effect.sync(() => {
      agentsAllowed = true;
    }),
  askWhenBlocked: () => askWhenBlocked,
  asksMuted: (personIds) => personIds.length > 0 && personIds.every((id) => mutedMembers.has(id)),
  muteAsks: (person) =>
    Effect.sync(() => {
      mutes.push(person);
      if (!person || person.canAdminister) askWhenBlocked = false;
      else mutedMembers.add(person.id);
    }),
  approvalCredits: () => approvalCredits,
  defaultModels: (kind) => defaultModels[kind],
  fitImage: (bytes) => ({
    dataUrl: `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`,
    width: 1920,
    height: 1080,
    sourceWidth: 1920,
    sourceHeight: 1080,
  }),
  report: (report) => {
    reports.push(report);
    if (nextReport) Deferred.doneUnsafe(nextReport, Effect.succeed(report));
  },
  stoppedNotMade: (job) => {
    notMade.push(job);
    if (nextNotMade) Deferred.doneUnsafe(nextNotMade, Effect.succeed(job));
  },
});
let creditsChanges = 0;
const workflows = new CreditMediaWorkflows({
  gateway,
  warn: () => undefined,
  creditsChanged: () => {
    creditsChanges += 1;
  },
});
let activeWorkflows = workflows;

const ToolData = z.looseObject({
  status: z.string().optional(),
  error: z.string().optional(),
  file: z.string().optional(),
  note: z.string().optional(),
  balance: z.number().nullable().optional(),
  askAboveCredits: z.number().optional(),
  defaultModels: z.object({ image: z.string().nullable(), video: z.string().nullable() }).optional(),
  models: z
    .array(
      z.looseObject({
        name: z.string(),
        firstFrame: z.boolean().optional(),
        firstFrameSetsAspect: z.boolean().optional(),
      }),
    )
    .optional(),
});

function toolData(text: string) {
  try {
    const parsed = ToolData.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

interface CallOutcome {
  result: DynamicToolResult;
  data: z.infer<typeof ToolData> | null;
  text: string;
  error: string | undefined;
  approvals: string[];
  holds: (Omit<CreditsHoldOffer, "wallet"> & { reason: string })[];
  offers: MediaApprovalOffer[];
  shown: CreditMediaShown[];
  reads: string[][];
  submitted: (typeof submits)[number] | undefined;
  creditsChanges: number;
  reports: CreditMediaReport[];
}

function savedPath(media: CreditMediaShown) {
  return `/saved/generated/${media.name}`;
}

async function call(
  tool: string,
  args: unknown,
  options: {
    approve?: boolean;
    choice?: MediaApprovalChoice;
    unreadable?: string;
    picture?: Uint8Array;
    unsaved?: boolean;
    hold?: (wallet: CreditsHoldWallet) => CreditsHoldAnswer;
    requesters?: readonly string[];
  } = {},
): Promise<CallOutcome> {
  const approvals: string[] = [];
  const holds: CallOutcome["holds"] = [];
  const offers: MediaApprovalOffer[] = [];
  const shown: CreditMediaShown[] = [];
  const reads: string[][] = [];
  const before = submits.length;
  const changesBefore = creditsChanges;
  const reportsBefore = reports.length;
  const result = await Effect.runPromise(
    tools.handle({
      agentId: "agent-1",
      threadId: "thread-1",
      turnId: "turn-1",
      closeCard: () => undefined,
      tool,
      arguments: args,
      readInputs: (paths) =>
        Effect.suspend(() => {
          reads.push([...paths]);
          if (options.unreadable && paths.includes(options.unreadable))
            return Effect.fail(new CreditMediaToolInputFailed(`${options.unreadable} was not found.`));
          return Effect.succeed(paths.map(() => options.picture ?? PNG));
        }),
      approve: (reason, offer) =>
        Effect.sync(() => {
          approvals.push(reason);
          offers.push(offer);
          return { accepted: options.approve ?? true, choice: options.choice ?? null, via: "local" as const };
        }),
      hold: (reason, hold) =>
        Effect.sync(() => {
          const { wallet, ...offer } = hold;
          holds.push({ reason, ...offer });
          return options.hold?.(wallet) ?? { action: "skip" as const };
        }),
      requesters: options.requesters ?? ["member-1"],
      show: (media) =>
        options.unsaved
          ? Effect.fail(new Error("The disk is full."))
          : Effect.sync(() => {
              shown.push(media);
              return savedPath(media);
            }),
    }),
  );
  const first = result.contentItems[0];
  const text = first?.type === "inputText" ? first.text : "";
  const data = toolData(text);
  return {
    result,
    data,
    text,
    error: data?.error,
    approvals,
    holds,
    offers,
    shown,
    reads,
    submitted: submits.length > before ? submits.at(-1) : undefined,
    creditsChanges: creditsChanges - changesBefore,
    reports: reports.slice(reportsBefore),
  };
}

async function flow() {
  check(
    "the openbot namespace lists list_media_models, generate_image and generate_video",
    CREDIT_MEDIA_TOOL_DEFINITIONS.every((definition) =>
      OPENBOT_TOOL_DEFINITIONS.some((tool) => tool.name === definition.name),
    ),
  );

  check(
    "an agent whose own media tool has no balance may use credits only when the user agrees",
    CREDIT_MEDIA_TOOL_DEFINITIONS.filter((definition) => definition.name !== "list_media_models").every(
      ({ description }) =>
        description.includes("yours fails for balance, sign-in or usage limit and the user, asked once, agrees"),
    ),
  );

  const listed = await call("list_media_models", {});
  const listedModels = listed.data?.models ?? [];
  check(
    "list_media_models gives the models, the balance and the approval limit",
    listed.result.success &&
      listed.data?.balance === 100 &&
      listed.data?.askAboveCredits === 50 &&
      listedModels.length === MODELS.length &&
      listedModels[2]?.firstFrame === true &&
      listedModels[1]?.name === "image-edit · Edit",
    listed.data,
  );
  const videosOnly = await call("list_media_models", { kind: "video" });
  check("list_media_models filters by kind", videosOnly.data?.models?.length === 2, videosOnly.data);

  const image = await call("generate_image", { prompt: "A red boat" });
  check(
    "a cheap image runs with no approval on the first image model and its defaults",
    image.result.success &&
      image.approvals.length === 0 &&
      image.submitted?.request.model === "image-text" &&
      image.submitted.request.aspect === "1:1" &&
      image.submitted.request.resolution === "2K" &&
      image.submitted.request.count === 1,
    { data: image.data, request: image.submitted?.request },
  );
  check(
    "a finished generation tells the clients once that the credits changed, and a model list does not",
    image.creditsChanges === 1 && listed.creditsChanges === 0,
    { image: image.creditsChanges, listed: listed.creditsChanges },
  );
  check(
    "the image shows in the chat as an image generation, and the model sees it",
    image.shown.length === 1 &&
      image.shown[0]?.itemType === "image_generation" &&
      image.shown[0].mimeType === "image/png" &&
      image.shown[0].imageGeneration?.prompt === "A red boat" &&
      image.shown[0].imageGeneration.resolution === "1920 × 1080" &&
      image.shown[0].imageGeneration.aspectRatio === "landscape" &&
      image.data?.status === "shown" &&
      image.result.contentItems[1]?.type === "inputImage",
    { shown: image.shown.map(({ bytes: _bytes, ...rest }) => rest), data: image.data },
  );
  const imageReport = image.reports[0];
  check(
    "a made image gives one report with the agent, the media model, the cost and the charge",
    image.reports.length === 1 &&
      imageReport?.agentId === "agent-1" &&
      imageReport.turnId === "turn-1" &&
      imageReport.kind === "image" &&
      imageReport.outcome === "generated" &&
      typeof imageReport.model === "string" &&
      imageReport.cost !== null &&
      imageReport.charged !== null &&
      imageReport.hold === null,
    imageReport,
  );

  const reused = await call("generate_image", { prompt: "Make it blue", images: [image.data?.file ?? ""] });
  check(
    "the result gives the saved file, and the agent can pass it to a later call",
    image.shown[0] !== undefined &&
      image.data?.file === savedPath(image.shown[0]) &&
      reused.result.success &&
      reused.submitted?.request.model === "image-edit" &&
      JSON.stringify(reused.reads) === JSON.stringify([[savedPath(image.shown[0])]]),
    { shown: image.shown.map(({ bytes: _bytes, ...rest }) => rest), data: image.data },
  );

  const edit = await call("generate_image", { prompt: "Make it blue", images: ["/tmp/a.png", "/tmp/b.jpg"] });
  check(
    "an edit with pictures picks the first image model that takes references and uploads them with the type of their bytes",
    edit.result.success &&
      edit.submitted?.request.model === "image-edit" &&
      edit.submitted.inputs.length === 2 &&
      edit.submitted.inputs.every((input) => input.role === "reference") &&
      edit.submitted.inputs.every((input) => input.mimeType === "image/png") &&
      JSON.stringify(edit.reads) === JSON.stringify([["/tmp/a.png", "/tmp/b.jpg"]]),
    { request: edit.submitted?.request, roles: edit.submitted?.inputs.map((input) => input.role), reads: edit.reads },
  );

  const tooMany = await call("generate_image", {
    model: "image-text",
    prompt: "x",
    images: ["/tmp/a.png"],
  });
  check(
    "a model that takes no pictures refuses them before any read or charge",
    !tooMany.result.success &&
      tooMany.error === "image-text takes no reference pictures." &&
      tooMany.reads.length === 0 &&
      tooMany.submitted === undefined,
    tooMany.text,
  );

  const badAspect = await call("generate_image", { prompt: "x", aspect: "2:1" });
  check(
    "an aspect that the model does not have gives the aspects of the model",
    !badAspect.result.success && badAspect.error === "aspect must be one of: 16:9, 1:1, 3:4." && !badAspect.submitted,
    badAspect.text,
  );

  check(
    "a bad argument gives an invalid report",
    badAspect.reports.length === 1 && badAspect.reports[0]?.outcome === "invalid",
    badAspect.reports,
  );

  const declined = await call(
    "generate_video",
    { prompt: "Waves", duration: 8, firstFrame: "/tmp/first.png" },
    { approve: false },
  );
  check(
    "a video above the limit asks the user with the model and price, and a decline spends nothing",
    !declined.result.success &&
      declined.error === sourceText("error.agent.creditMediaDeclined") &&
      declined.approvals.length === 1 &&
      declined.approvals[0] === sourceText("status.agent.creditVideoApproval", { model: "video-both", credits: 56 }) &&
      declined.submitted === undefined &&
      declined.shown.length === 0 &&
      declined.creditsChanges === 0,
    { text: declined.text, approvals: declined.approvals },
  );

  const declinedReport = declined.reports[0];
  check(
    "a declined approval gives a declined report with the answer and where it came from",
    declined.reports.length === 1 &&
      declinedReport?.outcome === "declined" &&
      declinedReport.kind === "video" &&
      declinedReport.approval?.accepted === false &&
      declinedReport.approval.via === "local" &&
      declinedReport.references === 1 &&
      declinedReport.charged === null,
    declinedReport,
  );

  const video = await call("generate_video", {
    prompt: "Waves",
    duration: 8,
    firstFrame: "/tmp/first.png",
    lastFrame: "/tmp/last.png",
  });
  check(
    "an approved video sends both frames and shows as a video generation",
    video.result.success &&
      video.approvals.length === 1 &&
      video.submitted?.request.model === "video-both" &&
      video.submitted.request.duration === 8 &&
      video.submitted.request.audio === true &&
      JSON.stringify(video.submitted.inputs.map((input) => input.role)) === JSON.stringify(["first", "last"]) &&
      video.shown[0]?.itemType === "video_generation" &&
      video.shown[0].mimeType === "video/mp4" &&
      video.shown[0].videoGeneration?.durationSeconds === 8 &&
      video.shown[0].videoGeneration.aspectRatio === "landscape" &&
      video.data?.status === "shown" &&
      video.data.file === savedPath(video.shown[0]),
    { request: video.submitted?.request, data: video.data },
  );

  const silent = await call("generate_video", { prompt: "Quiet waves", duration: 8, audio: false });
  check(
    "a silent video uses the silent price and stays under the limit",
    silent.result.success && silent.approvals.length === 0 && silent.submitted?.request.audio === false,
    { request: silent.submitted?.request, approvals: silent.approvals },
  );

  const tooExpensive = await call("generate_video", { prompt: "Waves", duration: 8, resolution: "1080p" });
  check(
    "a price above the balance holds the call with the cost and the balance, and a skip charges nothing",
    !tooExpensive.result.success &&
      tooExpensive.holds.length === 1 &&
      tooExpensive.holds[0]?.reason === sourceText("status.agent.creditsHoldBalance", { credits: 124, balance: 100 }) &&
      tooExpensive.holds[0]?.call.kind === "video" &&
      tooExpensive.holds[0]?.call.cost === 124 &&
      tooExpensive.holds[0]?.balance === 100 &&
      tooExpensive.error?.startsWith("The user skipped this step.") === true &&
      tooExpensive.approvals.length === 0 &&
      tooExpensive.submitted === undefined,
    { text: tooExpensive.text, holds: tooExpensive.holds },
  );

  const skippedReport = tooExpensive.reports[0];
  check(
    "a skipped credits hold gives a skipped report with the balance reason",
    tooExpensive.reports.length === 1 &&
      skippedReport?.outcome === "skipped" &&
      skippedReport.hold?.reason === "balance" &&
      skippedReport.hold.answer === "skipped" &&
      skippedReport.resolution === "1080p" &&
      skippedReport.durationSeconds === 8 &&
      skippedReport.cost === 124,
    skippedReport,
  );

  const funded = await call(
    "generate_video",
    { prompt: "Waves", duration: 8, resolution: "1080p" },
    {
      hold: () => {
        walletBalance = 500;
        return { action: "continue" };
      },
    },
  );
  walletBalance = 100;
  check(
    "when credits arrive during the hold, the same call continues and runs",
    funded.result.success && funded.holds.length === 1 && funded.submitted?.request.resolution === "1080p",
    { text: funded.text, holds: funded.holds },
  );

  ownBalance = 500;
  const ownPaid = await call(
    "generate_video",
    { prompt: "Waves", duration: 8, resolution: "1080p" },
    { hold: () => ({ action: "continue", own: true }) },
  );
  ownBalance = null;
  check(
    "a hold offers the owner's own credits only when the personal wallet can pay, and an own answer runs the same call on the personal wallet",
    funded.holds[0]?.own === null &&
      ownPaid.result.success &&
      ownPaid.holds[0]?.own === 500 &&
      ownPaid.submitted !== undefined &&
      ownSubmits.includes(ownPaid.submitted.request.jobId) &&
      !ownSubmits.includes(funded.submitted?.request.jobId ?? "") &&
      ownPaid.reports[0]?.hold?.answer === "own",
    { text: ownPaid.text, holds: ownPaid.holds, report: ownPaid.reports[0] },
  );

  ownBalance = 500;
  const tide = { prompt: "Tide", duration: 8, resolution: "1080p" };
  const ownUnsaved = await call("generate_video", tide, {
    hold: () => ({ action: "continue", own: true }),
    unsaved: true,
  });
  const ownJob = ownUnsaved.submitted?.request.jobId ?? "";
  runningJobs.set(ownJob, true);
  const ownResumed = await call("generate_video", tide, { hold: () => ({ action: "skip" }) });
  ownBalance = null;
  check(
    "when an own-paid result is not saved, the same call again gets the same job from the personal wallet with no new hold or charge",
    ownUnsaved.reports[0]?.outcome === "not_saved" &&
      ownSubmits.includes(ownJob) &&
      ownResumed.result.success &&
      ownResumed.holds.length === 0 &&
      ownResumed.submitted === undefined &&
      ownResumed.shown.length === 1,
    { unsaved: ownUnsaved.text, resumed: ownResumed.text, holds: ownResumed.holds },
  );

  check(
    "a hold that continues gives a generated report with the continued answer",
    funded.reports.length === 1 &&
      funded.reports[0]?.outcome === "generated" &&
      funded.reports[0].hold?.answer === "continued",
    funded.reports[0],
  );

  const memberMute = await call(
    "generate_video",
    { prompt: "Waves", duration: 8, resolution: "1080p" },
    { hold: () => ({ action: "mute", responder: { owner: false, person: { id: "member-1", canAdminister: false } } }) },
  );
  const memberMuted = await call("generate_video", { prompt: "Waves", duration: 8, resolution: "1080p" });
  const otherMember = await call(
    "generate_video",
    { prompt: "Waves", duration: 8, resolution: "1080p" },
    { requesters: ["member-2"] },
  );
  check(
    "a member's mute stops the asks for that member only, and the agent is told to say once that it skipped",
    !memberMute.result.success &&
      memberMute.text.includes("not to ask about credits again") &&
      mutes.at(-1)?.id === "member-1" &&
      askWhenBlocked &&
      memberMuted.holds.length === 0 &&
      memberMuted.text.includes("did not ask") &&
      !memberMuted.submitted &&
      otherMember.holds.length === 1,
    { mute: memberMute.text, muted: memberMuted.text },
  );
  check(
    "a muted hold and a call that does not ask give the muted and not_asked reports",
    memberMute.reports[0]?.outcome === "muted" &&
      memberMute.reports[0].hold?.answer === "muted" &&
      memberMuted.reports[0]?.outcome === "not_asked" &&
      memberMuted.reports[0].hold?.answer === "not_asked",
    { mute: memberMute.reports, muted: memberMuted.reports },
  );
  mutedMembers.clear();

  const adminMute = await call(
    "generate_video",
    { prompt: "Waves", duration: 8, resolution: "1080p" },
    { hold: () => ({ action: "mute", responder: { owner: false, person: { id: "admin-1", canAdminister: true } } }) },
  );
  const serverMuted = await call(
    "generate_video",
    { prompt: "Waves", duration: 8, resolution: "1080p" },
    { requesters: ["member-2"] },
  );
  check(
    "an admin's mute turns off the server asks, so no member is asked",
    adminMute.holds.length === 1 && !askWhenBlocked && serverMuted.holds.length === 0 && !serverMuted.submitted,
    { mute: adminMute.text, muted: serverMuted.text },
  );
  askWhenBlocked = true;

  const lastOnly = await call("generate_video", { model: "video-refs", prompt: "x", lastFrame: "/tmp/last.png" });
  check(
    "a frame that the model cannot take is refused with the reason",
    !lastOnly.result.success && lastOnly.error === "video-refs takes no last frame." && !lastOnly.submitted,
    lastOnly.text,
  );

  const unreadable = await call(
    "generate_image",
    { prompt: "x", images: ["/tmp/missing.png"] },
    {
      unreadable: "/tmp/missing.png",
    },
  );
  check(
    "a picture that cannot be read stops before approval and charge",
    !unreadable.result.success &&
      unreadable.error === "/tmp/missing.png was not found." &&
      unreadable.approvals.length === 0 &&
      !unreadable.submitted,
    unreadable.text,
  );

  const strict = await call("generate_image", { prompt: "x", firstFrame: "/tmp/a.png" });
  check("generate_image refuses video fields", !strict.result.success && !strict.submitted, strict.text);

  approvalCredits = 0;
  const askAll = await call("generate_image", { prompt: "A cat" });
  check(
    "a limit of 0 asks for each paid image",
    askAll.result.success &&
      JSON.stringify(askAll.approvals) ===
        JSON.stringify([sourceText("status.agent.creditImageApproval", { model: "image-text", credits: 3 })]),
    askAll.approvals,
  );

  const offer = askAll.offers[0];
  check(
    "the approval offers the agent's model, its settings and the other image models",
    offer?.agentModel === "image-text" &&
      offer.choice.resolution === "2K" &&
      offer.models.map((entry) => entry.id).join() === "image-text,image-edit" &&
      offer.defaultModel === null,
    offer,
  );

  const chosen = await call(
    "generate_image",
    { prompt: "A dog" },
    { choice: { model: "image-text", aspect: "16:9", resolution: "1K", duration: null, audio: false } },
  );
  check(
    "the user's choice in the approval replaces the agent's settings",
    chosen.result.success &&
      chosen.submitted?.request.model === "image-text" &&
      chosen.submitted.request.aspect === "16:9" &&
      chosen.submitted.request.resolution === "1K",
    chosen.submitted?.request,
  );

  const otherModel = await call(
    "generate_image",
    { prompt: "A bird" },
    { choice: { model: "image-edit", aspect: "1:1", resolution: null, duration: null, audio: false } },
  );
  check(
    "the user can pick another model in the approval",
    otherModel.result.success && otherModel.submitted?.request.model === "image-edit",
    otherModel.submitted?.request,
  );
  check(
    "a result that the user changed in the approval names the change to the agent",
    chosen.data?.note?.includes("aspect from 1:1 to 16:9, resolution from 2K to 1K.") === true &&
      otherModel.data?.note?.includes("model from image-text to image-edit.") === true,
    { settings: chosen.data, model: otherModel.data },
  );

  const videoArgs = { prompt: "A lake", model: "video-both", resolution: "1080p", duration: 4, audio: false };
  const videoChoice = { model: "video-both", aspect: "16:9", resolution: "1080p", duration: 4, audio: false };
  const silentVideo = await call("generate_video", videoArgs, { choice: videoChoice });
  const soundVideo = await call("generate_video", videoArgs, { choice: { ...videoChoice, audio: true } });
  const allowedOnly = await call("generate_video", videoArgs);
  const noSoundSetting = await call("generate_video", videoArgs, {
    choice: { model: "video-refs", aspect: "1:1", resolution: null, duration: 5, audio: false },
  });
  check(
    "a silent video that the user moved to a model with no sound setting tells the agent that it can have sound",
    noSoundSetting.data?.note?.includes("video-refs has no sound setting, so the video can have sound.") === true,
    noSoundSetting.data,
  );
  check(
    "a changed sound setting is named, and an approval with no change has no note",
    soundVideo.data?.note?.includes("sound from off to on.") === true &&
      silentVideo.result.success &&
      silentVideo.data?.note === undefined &&
      allowedOnly.result.success &&
      allowedOnly.data?.note === undefined,
    { sound: soundVideo.data, same: silentVideo.data, allowed: allowedOnly.data },
  );

  defaultModels = { image: ["image-edit"], video: [] };
  const preferred = await call("generate_image", { prompt: "A tree" });
  const preferredList = await call("list_media_models", {});
  check(
    "list_media_models names the default model of each kind",
    preferredList.data?.defaultModels?.image === "image-edit" && preferredList.data.defaultModels.video === null,
    preferredList.data?.defaultModels,
  );
  check(
    "with no model from the agent, the server's default image model runs and the approval marks it",
    preferred.result.success &&
      preferred.submitted?.request.model === "image-edit" &&
      preferred.offers[0]?.defaultModel === "image-edit",
    { request: preferred.submitted?.request, offer: preferred.offers[0] },
  );
  const named = await call("generate_image", { prompt: "A tree", model: "image-text" });
  check(
    "a model that the agent names comes before the default model",
    named.result.success && named.submitted?.request.model === "image-text",
    named.submitted?.request,
  );
  defaultModels = { image: ["image-missing", "image-edit"], video: [] };
  const fallback = await call("generate_image", { prompt: "A tree" });
  const fallbackList = await call("list_media_models", {});
  check(
    "when the first preferred model is not in the catalog, the next preferred model runs and the list names it",
    fallback.result.success &&
      fallback.submitted?.request.model === "image-edit" &&
      fallbackList.data?.defaultModels?.image === "image-edit",
    { request: fallback.submitted?.request, defaults: fallbackList.data?.defaultModels },
  );
  defaultModels = { image: [], video: [] };
  approvalCredits = DEFAULT_MEDIA_APPROVAL_CREDITS;

  signedIn = false;
  const signedOut = await call("generate_image", { prompt: "x" });
  const signedOutList = await call("list_media_models", {});
  check(
    "with no account or server wallet, the tools tell the agent to sign in and charge nothing",
    !signedOut.result.success &&
      signedOut.error === sourceText("error.billing.mediaSignInRequired") &&
      !signedOutList.result.success &&
      !signedOut.submitted,
    signedOut.text,
  );
  signedIn = true;

  agentsAllowed = false;
  const offImage = await call("generate_image", { prompt: "A red boat" });
  const offVideo = await call("generate_video", { prompt: "A red boat" });
  const offList = await call("list_media_models", {});
  check(
    "when the server turns off agent use of credits, the call holds with that reason and a skip charges nothing",
    !offImage.result.success &&
      offImage.holds[0]?.reason === sourceText("status.agent.creditsHoldAgentsOff") &&
      offImage.holds[0]?.balance === null &&
      !offVideo.result.success &&
      offVideo.holds.length === 1 &&
      offList.result.success &&
      offImage.approvals.length === 0 &&
      !offImage.submitted &&
      !offVideo.submitted,
    { image: offImage.text, video: offVideo.text, list: offList.text },
  );
  const turnedOn = await call(
    "generate_image",
    { prompt: "A red boat" },
    {
      hold: (wallet) => {
        Effect.runSync(wallet.enableAgents());
        return { action: "continue" };
      },
    },
  );
  check(
    "when an admin turns agent use on from the hold, the same call runs",
    agentsAllowed && turnedOn.result.success && turnedOn.holds.length === 1 && Boolean(turnedOn.submitted),
    turnedOn.text,
  );
  check(
    "a hold for agent use gives the agents_off reason",
    turnedOn.reports[0]?.hold?.reason === "agents_off" && turnedOn.reports[0].outcome === "generated",
    turnedOn.reports,
  );
  const onAgain = await call("generate_image", { prompt: "A red boat" });
  check(
    "when the server turns it on again, an image runs with no hold",
    onAgain.result.success && onAgain.holds.length === 0 && Boolean(onAgain.submitted),
  );
}

async function stoppedCall() {
  const submitted = Deferred.makeUnsafe<string>();
  const delivered = Deferred.makeUnsafe<CreditMediaShown>();
  const before = submits.length;
  heldJob = submitted;
  const report = Deferred.makeUnsafe<CreditMediaReport>();
  nextReport = report;
  const running = Effect.runFork(
    tools.handle({
      agentId: "agent-1",
      threadId: "thread-1",
      turnId: "turn-2",
      closeCard: () => undefined,
      tool: "generate_video",
      arguments: { prompt: "Slow waves", duration: 4 },
      readInputs: (paths) => Effect.succeed(paths.map(() => PNG)),
      approve: () => Effect.succeed({ accepted: true, choice: null, via: "remote" as const }),
      hold: () => Effect.succeed({ action: "skip" as const }),
      requesters: ["member-1"],
      show: (media) => Deferred.succeed(delivered, media).pipe(Effect.as(savedPath(media))),
    }),
  );
  const jobId = await Effect.runPromise(Deferred.await(submitted));
  const stopped = await Effect.runPromise(Fiber.interrupt(running).pipe(Effect.andThen(Fiber.await(running))));
  const stopJobs = tools.showStop("thread-1", "turn-2");
  const otherJobs = [tools.showStop("thread-1", "turn-1"), tools.showStop("thread-2", "turn-2")].flat();
  runningJobs.set(jobId, true);
  const shown = await Effect.runPromise(Deferred.await(delivered));
  const stoppedReport = await Effect.runPromise(Deferred.await(report));
  nextReport = null;
  check(
    "a stopped call with a paid job reports once, when the job is shown",
    stoppedReport.turnId === "turn-2" &&
      stoppedReport.outcome === "generated" &&
      stoppedReport.approval === null &&
      stoppedReport.charged !== null &&
      reports.filter((item) => item.turnId === "turn-2").length === 1,
    stoppedReport,
  );
  check(
    "a stopped call keeps waiting for a paid job and shows the result in the chat",
    Exit.hasInterrupts(stopped) && shown.itemType === "video_generation" && submits.length === before + 1,
    { jobId, interrupted: Exit.hasInterrupts(stopped), shown: shown.name },
  );
  check(
    "a stop names the running paid job and its price, only for its own turn and chat",
    stopJobs.length === 1 &&
      stopJobs[0]?.kind === "video" &&
      stopJobs[0].cost === 28 &&
      !stopJobs[0].agentKnows &&
      otherJobs.length === 0 &&
      notMade.length === 0,
    { stopJobs, otherJobs, notMade },
  );
}

async function stoppedJobNotMade() {
  const submitted = Deferred.makeUnsafe<string>();
  heldJob = submitted;
  const told = Deferred.makeUnsafe<StoppedMediaNotMade>();
  nextNotMade = told;
  const shown: CreditMediaShown[] = [];
  const running = Effect.runFork(tools.handle(stoppableCall("turn-3", shown)));
  const jobId = await Effect.runPromise(Deferred.await(submitted));
  await Effect.runPromise(Fiber.interrupt(running));
  tools.showStop("thread-1", "turn-3");
  failedJobs.add(jobId);
  const failed = await Effect.runPromise(Deferred.await(told));
  nextNotMade = null;
  check(
    "a paid job that fails after the stop is told once, with no credits used",
    failed.turnId === "turn-3" && !failed.creditsUsed && notMade.length === 1 && shown.length === 0,
    notMade,
  );
}

async function oneOfTwoStoppedJobsNotMade() {
  const jobIds: string[] = [];
  const shown: CreditMediaShown[] = [];
  const calls = [];
  for (const prompt of ["First waves", "Second waves"]) {
    const submitted = Deferred.makeUnsafe<string>();
    heldJob = submitted;
    const call = { ...stoppableCall("turn-4", shown), arguments: { prompt, duration: 4 } };
    calls.push(Effect.runFork(tools.handle(call)));
    jobIds.push(await Effect.runPromise(Deferred.await(submitted)));
  }
  for (const running of calls) await Effect.runPromise(Fiber.interrupt(running));
  const stopped = tools.showStop("thread-1", "turn-4");
  const outcomes: StoppedMediaNotMade[] = [];
  for (const jobId of jobIds) {
    const told = Deferred.makeUnsafe<StoppedMediaNotMade>();
    nextNotMade = told;
    failedJobs.add(jobId);
    outcomes.push(await Effect.runPromise(Deferred.await(told)));
  }
  nextNotMade = null;
  check(
    "when one of two stopped jobs fails, the other job stays in the stop line until it fails too",
    stopped.length === 2 && outcomes[0]?.others.length === 1 && outcomes[1]?.others.length === 0,
    { stopped, outcomes },
  );
}

function stoppableCall(turnId: string, shown: CreditMediaShown[]) {
  return {
    agentId: "agent-1",
    threadId: "thread-1",
    turnId,
    tool: "generate_video",
    arguments: { prompt: `Slow waves of ${turnId}`, duration: 4 },
    closeCard: () => undefined,
    readInputs: (paths: readonly string[]) => Effect.succeed(paths.map(() => PNG)),
    approve: () => Effect.succeed({ accepted: true, choice: null, via: "remote" as const }),
    hold: () => Effect.succeed({ action: "skip" as const }),
    requesters: ["member-1"],
    show: (media: CreditMediaShown) =>
      Effect.sync(() => {
        shown.push(media);
        return savedPath(media);
      }),
  };
}

function answerBeforeCall(
  turnId: string,
  answerBefore: CreditMediaAnswerBefore,
  shown: CreditMediaShown[],
  {
    threadId = "thread-1",
    prompt = "Slow waves",
    approved = Effect.succeed(null),
  }: { threadId?: string; prompt?: string; approved?: Effect.Effect<MediaApprovalChoice | null> } = {},
) {
  return tools.handle({
    agentId: "agent-1",
    threadId,
    turnId,
    closeCard: () => undefined,
    tool: "generate_video",
    arguments: { prompt, duration: 4 },
    readInputs: (paths) => Effect.succeed(paths.map(() => PNG)),
    approve: () => approved.pipe(Effect.map((choice) => ({ accepted: true, choice, via: "local" as const }))),
    hold: () => Effect.succeed({ action: "skip" as const }),
    requesters: ["member-1"],
    show: (media) =>
      Effect.sync(() => {
        shown.push(media);
        return savedPath(media);
      }),
    answerBefore,
  });
}

async function answeredBeforeProviderLimit() {
  const lateResults: string[] = [];
  const fastShown: CreditMediaShown[] = [];
  const fast = await Effect.runPromise(
    answerBeforeCall("turn-3", { at: Date.now() + 60_000, late: (text) => lateResults.push(text) }, fastShown),
  );
  const fastText = fast.contentItems[0]?.type === "inputText" ? fast.contentItems[0].text : "";
  check(
    "a job that ends before the provider limit answers in the same call and sends no late result",
    fast.success && toolData(fastText)?.status === "shown" && fastShown.length === 1 && lateResults.length === 0,
    { text: fastText, late: lateResults },
  );

  const submitted = Deferred.makeUnsafe<string>();
  const late = Deferred.makeUnsafe<string>();
  const shown: CreditMediaShown[] = [];
  const before = submits.length;
  heldJob = submitted;
  const early = await Effect.runPromise(
    answerBeforeCall(
      "turn-4",
      { at: Date.now(), late: (text) => Deferred.doneUnsafe(late, Effect.succeed(text)) },
      shown,
    ),
  );
  const earlyText = early.contentItems[0]?.type === "inputText" ? early.contentItems[0].text : "";
  const jobId = await Effect.runPromise(Deferred.await(submitted));
  check(
    "a slow job answers before the provider limit and tells the agent not to call again",
    early.success &&
      toolData(earlyText)?.status === "making" &&
      earlyText.includes("Do not call") &&
      shown.length === 0,
    { text: earlyText },
  );
  runningJobs.set(jobId, true);
  const lateText = await Effect.runPromise(Deferred.await(late));
  const file = shown[0] ? savedPath(shown[0]) : "";
  check(
    "the slow job shows in the chat once, and its late result is plain text that gives the agent the saved file",
    shown.length === 1 &&
      shown[0]?.itemType === "video_generation" &&
      lateText ===
        `${sourceText("status.agent.creditVideoLateShown")} ${sourceText("status.agent.creditMediaLateFile", { file })}` &&
      submits.length === before + 1,
    { lateText, shown: shown.map((item) => item.name), submits: submits.length - before },
  );
}

const JOINED_TEXT = "No second video was started or charged";

async function parallelTakesStayApart() {
  const submitted = Deferred.makeUnsafe<string>();
  const shown: CreditMediaShown[] = [];
  const before = submits.length;
  heldJob = submitted;
  const takes = ["turn-10", "turn-11", "turn-12"].map((turnId) =>
    Effect.runPromise(answerBeforeCall(turnId, { at: Date.now() + 60_000, late: () => undefined }, shown)),
  );
  runningJobs.set(await Effect.runPromise(Deferred.await(submitted)), true);
  const results = await Promise.all(takes);
  check(
    "equal calls that run at the same time make one file each, as the agent asked for several takes",
    submits.length === before + 3 && shown.length === 3 && !JSON.stringify(results).includes(JOINED_TEXT),
    { submits: submits.length - before, shown: shown.length },
  );
}

async function nextCallWaitsForSlowJob() {
  const submitted = Deferred.makeUnsafe<string>();
  const shown: CreditMediaShown[] = [];
  const before = submits.length;
  const options = { prompt: "Slow snow" };
  heldJob = submitted;
  const first = await Effect.runPromise(answerBeforeCall("turn-13", { at: Date.now(), late: null }, shown, options));
  const jobId = await Effect.runPromise(Deferred.await(submitted));
  const next = Effect.runPromise(answerBeforeCall("turn-13", { at: Date.now() + 60_000, late: null }, shown, options));
  runningJobs.set(jobId, true);
  const result = await next;
  check(
    "in a chat with no late note, a slow job asks for the same call again, and that call gets the file of the one job",
    JSON.stringify(first).includes("Call generate_video again") &&
      JSON.stringify(result).includes("shown") &&
      submits.length === before + 1 &&
      shown.length === 1,
    { first, submits: submits.length - before, shown: shown.length },
  );
}

const cardClient = new CodexAppServerClient("/nonexistent/codex");
const openCards = new Set<RequestId>();
const cardRegistry = new AttentionRegistry({
  ...idleAttentionOptions,
  conversation: {
    agentForThread: () => "agent-1",
    publicThreadId: (_agentId, threadId) => threadId,
    ensureSnapshot: () => {
      throw new Error("The cards need no chat.");
    },
    emitConversation: () => undefined,
  },
  emit: (event) => {
    if (event.type === "approval") openCards.add(event.approval.requestId);
    if (event.type === "agent-input-resolved") openCards.delete(event.requestId);
  },
});
let nextCard = 1;

function cardCalls(turnId: string, prompt: string) {
  const cards: RequestId[] = [];
  const shown: CreditMediaShown[] = [];
  const call = (waitMs: number, args = { prompt, duration: 4 }, stop?: AbortSignal) => {
    const id = `card-${nextCard++}`;
    const request = {
      id,
      method: "item/tool/call",
      params: {
        threadId: "thread-1",
        turnId,
        callId: id,
        namespace: "openbot",
        tool: "generate_video",
        arguments: args,
      },
    };
    const card = (reason: string) => {
      cards.push(id);
      return {
        requestId: id,
        agentId: "agent-1",
        threadId: "thread-1",
        turnId,
        kind: "permissions" as const,
        command: null,
        cwd: null,
        reason,
        grantRoot: null,
        permissions: null,
      };
    };
    return Effect.runPromise(
      tools.handle({
        agentId: "agent-1",
        threadId: "thread-1",
        turnId,
        tool: "generate_video",
        arguments: args,
        closeCard: () => cardRegistry.closeCard(id),
        readInputs: (paths) => Effect.succeed(paths.map(() => PNG)),
        approve: (reason, offer) =>
          cardRegistry.awaitMediaApproval(cardClient, request, card(reason), offer).pipe(
            Effect.map(({ decision, choice, via }) => ({
              accepted: decision === "accept",
              choice: choice ?? null,
              via: decision === "cancel" ? null : via,
            })),
          ),
        hold: (reason, hold) => cardRegistry.awaitCreditsHold(cardClient, request, card(reason), hold),
        requesters: ["member-1"],
        show: (media) =>
          Effect.sync(() => {
            shown.push(media);
            return savedPath(media);
          }),
        answerBefore: { at: Date.now() + waitMs, late: null },
      }),
      stop ? { signal: stop } : undefined,
    ).then((result) => JSON.stringify(result));
  };
  const answer = (decision: "accept" | "decline") => {
    const requestId = cards.at(-1);
    if (requestId === undefined) throw new Error("No card showed.");
    return Effect.runPromise(cardRegistry.respondToApproval({ requestId, decision }));
  };
  const isOpen = () => cards.some((id) => openCards.has(id));
  return { cards, shown, call, answer, isOpen };
}

async function cardsOutliveTheCall() {
  const before = submits.length;
  approvalCredits = 0;
  const slow = cardCalls("turn-20", "Slow card");
  const other = cardCalls("turn-20", "Other card");
  const waits = await Promise.all([slow.call(20), other.call(20)]);
  waits.push(await slow.call(20, { duration: 4, prompt: "Slow card" }));
  const stayedOpen = slow.isOpen() && other.isOpen();
  await slow.answer("accept");
  await other.answer("decline");
  const ends = await Promise.all([slow.call(60_000), other.call(60_000)]);
  approvalCredits = DEFAULT_MEDIA_APPROVAL_CREDITS;
  check(
    "a price card stays open for the same call, and an answer between two calls counts: one card and one paid job each",
    waits.every((text) => text.includes("The card stays open")) &&
      stayedOpen &&
      ends[0]?.includes("shown") === true &&
      ends[1]?.includes(sourceText("error.agent.creditMediaDeclined")) === true &&
      slow.cards.length === 1 &&
      other.cards.length === 1 &&
      submits.length === before + 1,
    { waits, stayedOpen, ends, submits: submits.length - before },
  );

  walletBalance = 1;
  const empty = cardCalls("turn-21", "Empty wallet");
  const waiting = await empty.call(20);
  walletBalance = 100;
  await empty.answer("accept");
  const paid = await empty.call(60_000);
  walletBalance = 1;
  const skipped = cardCalls("turn-22", "Skipped wallet");
  await skipped.call(20);
  await skipped.answer("decline");
  const skip = await skipped.call(60_000);
  walletBalance = 100;
  check(
    "a credits card stays open while the user adds credits, and the same call then gets the file or the skip",
    waiting.includes("The card stays open") &&
      paid.includes("shown") &&
      skip.includes("The user skipped this step") &&
      empty.cards.length === 1 &&
      skipped.cards.length === 1 &&
      submits.length === before + 2,
    { waiting, paid, skip, submits: submits.length - before },
  );
}

async function secondCardWaitsForTheNextCall() {
  const before = submits.length;
  const clock = Date.now;
  approvalCredits = 0;
  walletBalance = 1;
  const calls = cardCalls("turn-24", "Two cards");
  await calls.call(20);
  Date.now = () => clock() + 19 * 60_000;
  walletBalance = 100;
  await calls.answer("accept");
  await Effect.runPromise(Effect.yieldNow);
  const cardsBetweenCalls = calls.cards.length;
  Date.now = () => clock() + 21 * 60_000;
  const waiting = await calls.call(20);
  const next = calls.call(60_000);
  await calls.answer("accept");
  const paid = await next;
  Date.now = clock;
  approvalCredits = DEFAULT_MEDIA_APPROVAL_CREDITS;
  check(
    "a price card after a credits card waits for the next call and gets its own 20 minutes",
    cardsBetweenCalls === 1 &&
      calls.cards.length === 2 &&
      waiting.includes("The card stays open") &&
      paid.includes("shown") &&
      submits.length === before + 1,
    { cardsBetweenCalls, waiting, paid, submits: submits.length - before },
  );
}

async function endedWaitClosesItsCard() {
  const before = submits.length;
  const clock = Date.now;
  const ended = [];
  for (const [kind, credits, balance] of [
    ["price", 0, 100],
    ["credits", DEFAULT_MEDIA_APPROVAL_CREDITS, 1],
  ] as const) {
    approvalCredits = credits;
    walletBalance = balance;
    const calls = cardCalls(`turn-23-${kind}`, "Nobody home");
    const waiting = await calls.call(20);
    const openBefore = calls.isOpen();
    Date.now = () => clock() + 21 * 60_000;
    const text = await calls.call(20);
    Date.now = clock;
    walletBalance = 100;
    const late = await calls.answer("accept").then(
      () => "accepted",
      () => "refused",
    );
    ended.push({ kind, waiting, openBefore, text, openAfter: calls.isOpen(), late });
  }
  approvalCredits = 0;
  const stopped = cardCalls("turn-25", "Stopped call");
  await stopped.call(20);
  const stop = new AbortController();
  const joined = stopped.call(60_000, undefined, stop.signal).catch(() => "interrupted");
  stop.abort();
  const stoppedCall = await joined;
  approvalCredits = DEFAULT_MEDIA_APPROVAL_CREDITS;
  check(
    "a price or credits card with no answer for 20 minutes closes with a clear text, and a late answer is refused and spends nothing",
    ended.every(
      ({ waiting, openBefore, text, openAfter, late }) =>
        waiting.includes("The card stays open") &&
        openBefore &&
        text.includes("Nobody answered in 20 minutes") &&
        !openAfter &&
        late === "refused",
    ) && submits.length === before,
    { ended, submits: submits.length - before },
  );
  check(
    "when the provider stops the next call, the card of the first call closes",
    stoppedCall === "interrupted" && !stopped.isOpen() && submits.length === before,
    { stoppedCall, open: stopped.isOpen() },
  );
}

async function retryJoinsRunningJob() {
  const submitted = Deferred.makeUnsafe<string>();
  const firstLate = Deferred.makeUnsafe<string>();
  const lateResults: string[] = [];
  const late = (text: string) => {
    lateResults.push(text);
    Deferred.doneUnsafe(firstLate, Effect.succeed(text));
  };
  const shown: CreditMediaShown[] = [];
  const otherShown: CreditMediaShown[] = [];
  const prompt = "Slow tide";
  const before = submits.length;
  heldJob = submitted;
  const first = await Effect.runPromise(answerBeforeCall("turn-5", { at: Date.now(), late }, shown, { prompt }));
  const jobId = await Effect.runPromise(Deferred.await(submitted));
  const otherSubmitted = Deferred.makeUnsafe<string>();
  heldJob = otherSubmitted;
  const otherCall = Effect.runPromise(
    answerBeforeCall("turn-6", { at: Date.now() + 60_000, late }, otherShown, { prompt, threadId: "thread-2" }),
  );
  runningJobs.set(await Effect.runPromise(Deferred.await(otherSubmitted)), true);
  const other = await otherCall;
  const retry = await Effect.runPromise(answerBeforeCall("turn-7", { at: Date.now(), late }, shown, { prompt }));
  const statusOf = (result: DynamicToolResult) =>
    toolData(result.contentItems[0]?.type === "inputText" ? result.contentItems[0].text : "")?.status;
  check(
    "a retry of a running paid job in the same chat joins it, also after the same request ran in another chat, and starts no second job",
    statusOf(first) === "making" && statusOf(retry) === "making" && submits.length === before + 2,
    { first: statusOf(first), retry: statusOf(retry), submits: submits.length - before },
  );
  check(
    "only the joined answer says that it is the earlier job and how to get another take",
    !JSON.stringify(first).includes(JOINED_TEXT) && JSON.stringify(retry).includes(JOINED_TEXT),
    { first, retry },
  );
  check(
    "the same request from another chat does not join the running job",
    statusOf(other) === "shown" && otherShown.length === 1,
    { other: statusOf(other), shown: otherShown.length },
  );
  runningJobs.set(jobId, true);
  await Effect.runPromise(Deferred.await(firstLate));
  await Effect.runPromise(Effect.yieldNow);
  check(
    "a joined job shows in the chat once and sends one late result",
    shown.length === 1 && lateResults.length === 1,
    { shown: shown.length, late: lateResults },
  );
}

async function answerCardsOfCallAndRetry(
  prompt: string,
  order: readonly (0 | 1)[],
  choices: readonly [MediaApprovalChoice | null, MediaApprovalChoice | null],
) {
  const submitted = Deferred.makeUnsafe<string>();
  const lateResults: string[] = [];
  const firstLate = Deferred.makeUnsafe<void>();
  const late = (text: string) => {
    lateResults.push(text);
    Deferred.doneUnsafe(firstLate, Effect.void);
  };
  const shown: CreditMediaShown[] = [];
  const before = submits.length;
  approvalCredits = 0;
  heldJob = submitted;
  const startAtCard = async (turnId: string, at: number) => {
    const waits = Deferred.makeUnsafe<void>();
    const card = Deferred.makeUnsafe<MediaApprovalChoice | null>();
    const approved = Effect.suspend(() => {
      Deferred.doneUnsafe(waits, Effect.void);
      return Deferred.await(card);
    });
    const result = Effect.runPromise(answerBeforeCall(turnId, { at, late }, shown, { prompt, approved }));
    await Effect.runPromise(Deferred.await(waits));
    return { card, result };
  };
  const calls = [
    await startAtCard(`${prompt}-first`, Date.now()),
    await startAtCard(`${prompt}-retry`, Date.now() + 60_000),
  ] as const;
  for (const index of order) Deferred.doneUnsafe(calls[index].card, Effect.succeed(choices[index]));
  runningJobs.set(await Effect.runPromise(Deferred.await(submitted)), true);
  const answers = await Promise.all(calls.map(({ result }) => result));
  await Effect.runPromise(Deferred.await(firstLate));
  approvalCredits = DEFAULT_MEDIA_APPROVAL_CREDITS;
  return {
    submits: submits.length - before,
    shown: shown.length,
    late: lateResults.length,
    lateResults,
    answers: answers.map(({ contentItems: [item] }) => (item?.type === "inputText" ? item.text : "")),
    resolutions: submits.slice(before).map(({ request }) => request.resolution),
  };
}

async function retryAtCards() {
  const inOrder = await answerCardsOfCallAndRetry("Slow dunes", [0, 1], [null, null]);
  const retryFirst = await answerCardsOfCallAndRetry("Slow clouds", [1, 0], [null, null]);
  check(
    "a call and its retry that both wait at a card start one paid job, in each order of the answers",
    [inOrder, retryFirst].every((run) => run.submits === 1 && run.shown === 1 && run.late === 1),
    { inOrder, retryFirst },
  );
  const choice = { model: "video-both", aspect: "16:9", duration: 4, audio: true };
  const picked = await answerCardsOfCallAndRetry(
    "Slow rain",
    [0, 1],
    [
      { ...choice, resolution: "720p" },
      { ...choice, resolution: "1080p" },
    ],
  );
  check(
    "a card that the user answers with other settings makes the video with those settings",
    picked.submits === 2 && picked.shown === 2 && picked.resolutions.join() === "720p,1080p",
    picked,
  );
  const changed = await answerCardsOfCallAndRetry(
    "Slow leaves",
    [0, 1],
    [
      { ...choice, resolution: "1080p" },
      { ...choice, resolution: "1080p" },
    ],
  );
  const change = "resolution from 720p to 1080p.";
  check(
    "a slow job that the user changed in the approval names the change in the early answer, not in the late chat message",
    changed.answers[0]?.includes('"making"') === true &&
      changed.answers[0].includes(change) &&
      changed.lateResults.length === 1 &&
      changed.lateResults[0]?.includes("approval card") === false,
    changed,
  );
}

async function unknownLimit() {
  const submitted = Deferred.makeUnsafe<string>();
  const firstLate = Deferred.makeUnsafe<void>();
  const lateResults: string[] = [];
  const late = (text: string) => {
    lateResults.push(text);
    Deferred.doneUnsafe(firstLate, Effect.void);
  };
  const shown: CreditMediaShown[] = [];
  const prompt = "Slow fog";
  const before = submits.length;
  heldJob = submitted;
  const provider = new AbortController();
  const first = Effect.runPromise(
    answerBeforeCall("turn-15", { at: null, timedOut: claudeTimeoutSignal(provider.signal), late }, shown, { prompt }),
  );
  const jobId = await Effect.runPromise(Deferred.await(submitted));
  provider.abort("SdkError: Request timed out");
  await first;
  const retryCall = new AbortController();
  const retry = Effect.runPromise(
    answerBeforeCall("turn-16", { at: null, timedOut: claudeTimeoutSignal(retryCall.signal), late }, shown, { prompt }),
  );
  runningJobs.set(jobId, true);
  const joined = await retry;
  await Effect.runPromise(Deferred.await(firstLate));
  check(
    "when the provider times out with no known limit, the result comes as one late note and a retry joins the paid job",
    submits.length === before + 1 &&
      shown.length === 1 &&
      lateResults.length === 1 &&
      JSON.stringify(joined).includes(JOINED_TEXT),
    { submits: submits.length - before, shown: shown.length, late: lateResults },
  );

  const waitSubmitted = Deferred.makeUnsafe<string>();
  heldJob = waitSubmitted;
  const waitShown: CreditMediaShown[] = [];
  const stopped = new AbortController();
  const waiting = Effect.runPromise(
    answerBeforeCall("turn-17", { at: null, timedOut: claudeTimeoutSignal(stopped.signal), late }, waitShown),
  );
  const waitJob = await Effect.runPromise(Deferred.await(waitSubmitted));
  stopped.abort("AbortError: remote-cancel");
  runningJobs.set(waitJob, true);
  const waited = await waiting;
  check(
    "with no limit, and after a stop by the user, a slow call keeps its result in the same call and sends no late note",
    JSON.stringify(waited).includes("shown") && waitShown.length === 1 && lateResults.length === 1,
    { waited, late: lateResults },
  );
}

function claudeMediaLimit() {
  const params = (tool: string, args: unknown, namespace = "openbot") => ({
    threadId: "thread-1",
    turnId: "turn-1",
    callId: "call-1",
    namespace,
    tool,
    arguments: args,
  });
  const media = [
    params("generate_video", { prompt: "Waves" }),
    params("tool_call", { name: "openbot.generate_image", arguments: { prompt: "Kite" } }),
  ].map(isClaudeMediaCall);
  const others = [params("ask_ui", {}), params("request_takeover", {}, "openbot_browser")].map(isClaudeMediaCall);
  check(
    "Claude Code media calls, direct or deferred, are known, and other tools are not media calls",
    media.every(Boolean) && !others.some(Boolean),
    { media, others },
  );
  const limits = { minute: "60000", number: 120_000, short: "10000", huge: "99999999999" };
  const answers = Object.fromEntries(
    Object.entries(limits).map(([name, limit]) => [name, claudeAnswerBeforeMs(limit)]),
  );
  const none = [undefined, "", "soon", "0", "-5"].map(claudeAnswerBeforeMs);
  check(
    "the answer comes before the tool limit that the user set for Claude Code, and there is no early answer without one",
    answers.minute === 45_000 &&
      answers.number === 105_000 &&
      answers.short === 5_000 &&
      (answers.huge ?? Number.POSITIVE_INFINITY) < 2 ** 31 &&
      none.every((value) => value === undefined),
    { answers, none },
  );
}

async function freeCreditsOfGroupedHolds() {
  const hold = (id: number, paidOnlyModel: string | null, turnId: string) => {
    const offer: CreditsHoldOffer = {
      call: { kind: "video", cost: 4, paidOnlyModel },
      balance: 0,
      freeCredits: 4.7,
      own: null,
      wallet: {
        agentsAllowed: () => true,
        enableAgents: () => Effect.void,
        funds: () => Effect.succeed({ balance: 1, freeCredits: 3 }),
        own: () => Effect.succeed(null),
      },
    };
    const request = { id, method: "item/tool/call", params: {} };
    const approval = {
      requestId: id,
      agentId: "agent-1",
      threadId: "thread-1",
      turnId,
      kind: "permissions" as const,
      command: null,
      cwd: null,
      reason: null,
      grantRoot: null,
      permissions: null,
    };
    return Effect.runFork(cardRegistry.awaitCreditsHold(cardClient, request, approval, offer));
  };
  const read = (id: number) => cardRegistry.pendingCreditsHold("agent-1", id, true, true)?.free;
  const fibers = [hold(9101, "Wan 3.0", "turn-free-1")];
  await Effect.runPromise(Effect.yieldNow);
  const one = read(9101);
  fibers.push(
    hold(9102, "MAGI-2", "turn-free-1"),
    hold(9103, "Wan 3.0", "turn-free-2"),
    hold(9104, null, "turn-free-2"),
  );
  await Effect.runPromise(Effect.yieldNow);
  const two = read(9101);
  const mixed = read(9103);
  const still = await Effect.runPromise(
    cardRegistry.respondToCreditsHold({ agentId: "agent-1", requestId: 9101, action: "continue" }),
  );
  const other = read(9102);
  for (const requestId of [9101, 9103])
    await Effect.runPromise(cardRegistry.respondToCreditsHold({ agentId: "agent-1", requestId, action: "skip" }));
  await Promise.all(fibers.map((fiber) => Effect.runPromise(Fiber.join(fiber))));
  check(
    "a credits card names the paid-only model of one call, no model for different ones, nothing when a call takes free credits, and reads the free credits again with the balance",
    JSON.stringify([one, two, mixed, still?.free, still?.balance, other]) ===
      JSON.stringify([
        { credits: 4.7, model: "Wan 3.0" },
        { credits: 4.7, model: null },
        undefined,
        { credits: 3, model: null },
        1,
        { credits: 3, model: null },
      ]),
    { one, two, mixed, still, other },
  );
}

async function freeFlow() {
  catalogModels = [...MODELS, ...FREE_MODELS];
  activeWorkflows = new CreditMediaWorkflows({ gateway, warn: () => undefined, creditsChanged: () => undefined });
  defaultModels = { image: [], video: [] };
  approvalCredits = DEFAULT_MEDIA_APPROVAL_CREDITS;
  agentsAllowed = true;
  askWhenBlocked = true;
  walletBalance = 10;
  walletWelcome = 10;

  const image = await call("generate_image", { prompt: "A green kite" });
  check(
    "with no model and too few paid credits, an image uses a model that takes free credits and says so",
    image.result.success &&
      image.holds.length === 0 &&
      image.approvals.length === 0 &&
      image.submitted?.request.model === "image-free" &&
      image.data?.note?.includes("image-text") === true &&
      image.reports[0]?.outcome === "generated" &&
      image.reports[0]?.model === "image-free" &&
      image.reports[0]?.agentModel === "image-text",
    { data: image.data, request: image.submitted?.request, reports: image.reports },
  );

  approvalCredits = 0;
  const asked = await call("generate_image", { prompt: "A green kite" });
  approvalCredits = DEFAULT_MEDIA_APPROVAL_CREDITS;
  const freeOffer = asked.offers[0];
  check(
    "the approval of a free-credit job sends the payer's paid and free credits and marks the free models, so the picker can lock the paid-only ones",
    asked.result.success &&
      freeOffer?.agentModel === "image-free" &&
      JSON.stringify(freeOffer.balance) === JSON.stringify({ available: 10, welcome: 10 }) &&
      freeOffer.models.find((entry) => entry.id === "image-free")?.welcome === true &&
      freeOffer.models.some((entry) => entry.id === "image-text" && entry.welcome !== true),
    freeOffer,
  );

  const video = await call("generate_video", { prompt: "A slow river" });
  check(
    "with no model, a video takes the longest free setting that fits the free credits",
    video.result.success &&
      video.holds.length === 0 &&
      video.submitted?.request.model === "video-free" &&
      video.submitted.request.resolution === "360p" &&
      video.submitted.request.duration === 8 &&
      video.reports[0]?.cost === 9.6,
    { data: video.data, request: video.submitted?.request, reports: video.reports },
  );

  defaultModels = { image: [], video: ["video-free"] };
  const lowered = await call("generate_video", { prompt: "A slow river" });
  defaultModels = { image: [], video: [] };
  check(
    "a default free model above the free credits keeps the model at lower settings and the note names the settings, not the paid balance",
    lowered.result.success &&
      lowered.submitted?.request.model === "video-free" &&
      lowered.submitted.request.resolution === "360p" &&
      lowered.data?.note?.includes("360p, 8 s") === true &&
      lowered.data.note.includes("paid balance") === false,
    { data: lowered.data, request: lowered.submitted?.request },
  );

  const named = await call("generate_image", { prompt: "A green kite", model: "image-text" });
  check(
    "a named paid model above the paid balance names the free model and its settings, asks nothing and spends nothing",
    !named.result.success &&
      named.holds.length === 0 &&
      named.submitted === undefined &&
      named.error?.includes('model "image-free"') === true &&
      named.error.includes("Nothing was spent.") &&
      named.reports[0]?.outcome === "short" &&
      named.reports[0]?.hold === null,
    { text: named.text, reports: named.reports },
  );

  const namedFree = await call("generate_video", { prompt: "A slow river", model: "video-free" });
  check(
    "a named free model above the free credits offers lower settings and does not call the free credits a paid balance",
    !namedFree.result.success &&
      namedFree.submitted === undefined &&
      namedFree.error?.includes('model "video-free"') === true &&
      namedFree.error.includes("free credits are") &&
      namedFree.error.includes("paid balance") === false,
    { text: namedFree.text },
  );

  const fixedVideo = { prompt: "A slow river", model: "video-both", duration: 4, resolution: "720p", audio: false };
  walletBalance = 4.7;
  walletWelcome = 4.7;
  const paidOnly = await call("generate_video", fixedVideo);
  const paidOnlyMuted = await call(
    "generate_video",
    { ...fixedVideo, prompt: "A fast river" },
    { hold: () => ({ action: "mute", responder: { owner: false, person: { id: "member-1", canAdminister: false } } }) },
  );
  mutedMembers.clear();
  agentsAllowed = false;
  const paidOnlyTurnedOn = await call(
    "generate_video",
    { ...fixedVideo, prompt: "A calm river" },
    {
      hold: () => {
        agentsAllowed = true;
        return { action: "skip" };
      },
    },
  );
  mutedMembers.add("member-1");
  const paidOnlyNotAsked = await call("generate_video", { ...fixedVideo, prompt: "A wide river" });
  mutedMembers.clear();
  const freeReason = "The 4.7 free credits do not pay for video-both";
  check(
    "when no free setting fits a paid-only model, the hold and the skipped, muted and not-asked results, also after agents were turned on from the card, say that the free credits do not pay for it",
    paidOnly.holds[0]?.balance === 0 &&
      paidOnly.holds[0].freeCredits === 4.7 &&
      paidOnly.holds[0].call.paidOnlyModel === "video-both" &&
      paidOnly.holds[0].reason ===
        sourceText("status.agent.creditsHoldPaidOnly", { credits: 12, balance: 0, free: 4.7, model: "video-both" }) &&
      [paidOnly, paidOnlyMuted, paidOnlyTurnedOn, paidOnlyNotAsked].every(
        ({ error, submitted }) =>
          error?.includes(freeReason) === true && error.includes("Do not try again") && submitted === undefined,
      ) &&
      paidOnlyNotAsked.holds.length === 0,
    { holds: paidOnly.holds, texts: [paidOnly.text, paidOnlyMuted.text, paidOnlyTurnedOn.text, paidOnlyNotAsked.text] },
  );

  walletBalance = 1;
  walletWelcome = 1;
  const freeShort = await call("generate_video", { prompt: "A slow river", model: "video-free" });
  check(
    "a model that takes free credits, with too few of them, holds with no word about free credits",
    freeShort.holds[0]?.balance === 1 &&
      freeShort.holds[0].call.paidOnlyModel === null &&
      freeShort.holds[0].reason === sourceText("status.agent.creditsHoldBalance", { credits: 19.2, balance: 1 }) &&
      freeShort.error?.includes("free credits") === false,
    { holds: freeShort.holds, text: freeShort.text },
  );
  await freeCreditsOfGroupedHolds();

  walletBalance = 100;
  const paid = await call("generate_image", { prompt: "A green kite" });
  check(
    "with enough paid credits, the default paid model stays and the result has no note",
    paid.result.success && paid.submitted?.request.model === "image-text" && paid.data?.note === undefined,
    { data: paid.data, request: paid.submitted?.request },
  );

  walletBalance = 2;
  walletWelcome = undefined;
  const noFree = await call("generate_image", { prompt: "A green kite" });
  check(
    "with no free credits, a short balance holds the call as before",
    !noFree.result.success && noFree.holds.length === 1 && noFree.submitted === undefined,
    { text: noFree.text, holds: noFree.holds },
  );
}

function pngOf(width: number, height: number) {
  const bytes = new Uint8Array(PNG);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function turnedJpegOf(storedWidth: number, storedHeight: number) {
  const exif = [...Buffer.from("Exif\0\0MM\0*", "latin1"), 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0];
  const frame = [8, storedHeight >> 8, storedHeight & 0xff, storedWidth >> 8, storedWidth & 0xff, 3];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2, ...exif, 0xff, 0xc0, 0, 8, ...frame, 0, 0]);
}

async function firstFrameShapeFlow() {
  const follows = creditMediaModel({
    id: "seedance-2.6",
    kind: "video",
    aspects: ["16:9", "9:16", "adaptive"],
    defaultAspect: "16:9",
    resolutions: ["720p"],
    defaultResolution: "720p",
    durations: [7, 8],
    defaultDuration: 7,
    frames: 2,
    audio: true,
    prices: [{ resolution: "720p", unit: "second", credits: 7, silentCredits: null }],
  });
  const open = (models: CreditMediaModel[]) => {
    catalogModels = models;
    activeWorkflows = new CreditMediaWorkflows({ gateway, warn: () => undefined, creditsChanged: () => undefined });
  };
  open([...MODELS, follows]);
  walletBalance = 1_000;
  walletWelcome = undefined;
  approvalCredits = DEFAULT_MEDIA_APPROVAL_CREDITS;
  const picture = pngOf(1024, 1536);
  const args = { prompt: "A walk", model: "seedance-2.6", aspect: "9:16", duration: 7, firstFrame: "/tmp/first.png" };

  const listed = await call("list_media_models", { kind: "video" });
  check(
    "list_media_models marks the model whose first frame sets the shape",
    JSON.stringify(listed.data?.models?.map((model) => model.firstFrameSetsAspect ?? null)) ===
      JSON.stringify([null, null, true]),
    listed.data?.models,
  );

  const refused = await call("generate_video", args, { picture });
  check(
    "a 9:16 video from a 1024 × 1536 first frame is refused before the card and the charge, with the reason",
    !refused.result.success &&
      refused.submitted === undefined &&
      refused.approvals.length === 0 &&
      refused.creditsChanges === 0 &&
      refused.error?.startsWith("Nothing was spent. seedance-2.6 takes the shape") === true &&
      refused.error.includes("1024 × 1536, not 9:16") &&
      refused.reports[0]?.outcome === "invalid",
    { text: refused.text, submitted: refused.submitted, reports: refused.reports },
  );

  const allowed = {
    cropped: await call("generate_video", args, { picture: pngOf(864, 1536) }),
    nearlySame: await call("generate_video", args, { picture: pngOf(768, 1344) }),
    turnedPhoto: await call("generate_video", args, { picture: turnedJpegOf(1920, 1080) }),
    unknownSize: await call("generate_video", args, { picture: new Uint8Array(MP4) }),
    noAspect: await call("generate_video", { ...args, aspect: undefined }, { picture }),
    adaptive: await call("generate_video", { ...args, aspect: "adaptive" }, { picture }),
    noFrame: await call("generate_video", { ...args, firstFrame: undefined }),
    otherModel: await call("generate_video", { ...args, model: "video-both", duration: 4 }, { picture }),
  };
  const stopped = Object.entries(allowed).filter(
    ([name, run]) => run.submitted === undefined && name !== "unknownSize",
  );
  check(
    "a matching or turned picture, no aspect, adaptive, no first frame and another model still make the video",
    stopped.length === 0,
    stopped.map(([name, run]) => [name, run.text]),
  );
  check(
    "a picture with an unknown size is not refused for its shape",
    allowed.unknownSize.error?.includes("takes the shape") !== true,
    allowed.unknownSize.text,
  );

  const card = { model: "seedance-2.6", aspect: "16:9", resolution: "720p", duration: 8, audio: true };
  const noAspectArgs = { ...args, aspect: undefined, duration: 8 };
  const cardKept = await call("generate_video", noAspectArgs, { picture, choice: card });
  const cardChanged = await call("generate_video", noAspectArgs, { picture, choice: { ...card, aspect: "9:16" } });
  const cardModel = await call(
    "generate_video",
    { ...args, model: "video-both", duration: 8 },
    { picture, choice: { ...card, aspect: "9:16" } },
  );
  check(
    "a shape or model that the user picks on the card gets the same check, and a kept default shape does not",
    cardKept.submitted !== undefined &&
      [cardChanged, cardModel].every(
        (run) =>
          run.approvals.length === 1 &&
          run.submitted === undefined &&
          run.error?.includes("1024 × 1536, not 9:16") === true &&
          run.error.includes("The user changed this on the approval card:"),
      ) &&
      cardModel.error?.includes("model from video-both to seedance-2.6") === true,
    { kept: cardKept.text, changed: cardChanged.text, model: cardModel.text },
  );

  open([...MODELS, follows, { ...follows, id: "video-two-three", aspects: ["2:3", "16:9"], defaultAspect: "2:3" }]);
  const cardFallback = await call(
    "generate_video",
    { ...args, model: "video-two-three", aspect: "2:3", duration: 8 },
    { picture, choice: card },
  );
  check(
    "a default shape that replaces the agent's shape after a model change on the card is not refused",
    cardFallback.approvals.length === 1 && cardFallback.submitted?.request.model === "seedance-2.6",
    { text: cardFallback.text, request: cardFallback.submitted?.request },
  );
}

let passed = false;
try {
  await flow();
  await stoppedCall();
  await stoppedJobNotMade();
  await oneOfTwoStoppedJobsNotMade();
  await answeredBeforeProviderLimit();
  await retryJoinsRunningJob();
  await nextCallWaitsForSlowJob();
  await cardsOutliveTheCall();
  await secondCardWaitsForTheNextCall();
  await endedWaitClosesItsCard();
  await parallelTakesStayApart();
  await retryAtCards();
  await unknownLimit();
  claudeMediaLimit();
  await freeFlow();
  await firstFrameShapeFlow();
  passed = checks.every((item) => item.passed);
} finally {
  await Effect.runPromise(Scope.close(toolScope, Exit.void));
  await writeProviderReport(OUT, { passed, checks });
}
finishChecks(OUT, checks, passed);
