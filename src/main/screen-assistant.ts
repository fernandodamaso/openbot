import { randomUUID } from "node:crypto";
import {
  SCREEN_ASSISTANT_QUEUE_LIMIT,
  SCREEN_ASSISTANT_TEXT,
  SCREEN_INK_LIMIT,
  type ScreenAskImage,
  type ScreenAssistantCommand,
  type ScreenAssistantView,
  type ScreenInkMark,
} from "@openbot/contracts/ipc";
import {
  SCREEN_ASSISTANT_PROMPT_LIMIT,
  type ScreenAssistantAnswer,
  type ScreenReplyPreview,
} from "@openbot/contracts/team-protocol/screen-assistant-v1";
import type { AppTranslate } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, redactSecrets, toLogValue } from "@openbot/logging";
import { type CauseCode, classifyFailure } from "@openbot/telemetry";
import { Cause, Deferred, Effect, Fiber, Option, Result } from "effect";
import type { Point } from "electron";
import type {
  GlideApprovalDecision,
  GlideApprovalVia,
  GlideRequestHandling,
  GlideRequestOutcome,
  GlideRequestReport,
  GlideRequestSource,
  GlideServerKind,
} from "./glide-analytics";
import {
  type AnnotationSurface,
  drawingOnly,
  pointerSpot,
  refersToPointer,
  visiblePoint,
  visibleRegion,
} from "./screen-assistant-annotation";
import { approvalAnswer, approvalDecision, approvalPrompt } from "./screen-assistant-approval";
import { bindButtons, namedButton, overlappingButtons, type ScreenButton } from "./screen-assistant-buttons";
import { editPlaces, editSamples, missingEdits, undrawnEdits } from "./screen-assistant-canvas";
import { consequentialButton } from "./screen-assistant-consequence";
import {
  type AssistantTarget,
  inputFollowsInOrder,
  isBrowserWindow,
  keyboardFollow,
  needsSystemPointer,
  type PreparedClick,
  pointsOf,
  promptInTheWay,
  retitledWindow,
  type ScreenAssistantDesktop,
  StepRefusal,
  sameAssistantWindow,
  TextFieldLeft,
  type WindowRaise,
} from "./screen-assistant-desktop";
import { type DrawingItem, EarlyDrawing } from "./screen-assistant-early-drawing";
import { glideFailureReason, publicFailure, UnreadableAnswer } from "./screen-assistant-failure";
import { changedShare, type ScreenTiles, sameRegion, screenTiles, visualCheck } from "./screen-assistant-frames";
import type { ScreenInkProgress } from "./screen-assistant-ink-stream";
import { type LocalStep, localCommand, navigationKey, scrollAction } from "./screen-assistant-local";
import {
  type AssistantAction,
  type AssistantContext,
  type AssistantImageSize,
  type AssistantPlan,
  type AssistantRequest,
  assistantPlan,
  assistantPrompt,
  type CanvasEdit,
  closesTalk,
  finalStep,
  type InspectRegion,
  intersectRegion,
  needsAssistantConfirmation,
  overlayCue,
  plainClick,
  privateModeCommand,
  quickReply,
  restorableRemoval,
  safeLeftX,
  saidForLater,
  switchDisplayCommand,
  UNREADABLE_ANSWER,
  voiceFiller,
  windowRegion,
} from "./screen-assistant-plan";
import { DriverRefusal } from "./screen-assistant-refusal";
import {
  DEFAULT_REPLY_STYLE,
  type PlacedPlan,
  placedReply,
  type ReplyLayout,
  type ReplyStyle,
  screenReplyLayout,
} from "./screen-assistant-reply";
import { SpokenSentence } from "./screen-assistant-sentence";
import { gridToImage, gridToRegionImage, rectangleCenter } from "./screen-geometry";

const logger = createOpenBotLogger("screen-assistant");
const logsRequestText = !!process.env.ELECTRON_RENDERER_URL;

export interface ScreenAssistantOptions {
  surface: AnnotationSurface;
  desktop: Pick<
    ScreenAssistantDesktop,
    | "available"
    | "stopped"
    | "stop"
    | "front"
    | "buttons"
    | "checkButton"
    | "navigationWithoutField"
    | "containsPoints"
    | "promptCovers"
    | "focusAt"
    | "returnToWindow"
    | "inputWindow"
    | "besidePopover"
    | "appAction"
    | "prepareClick"
    | "pageOnOtherDisplay"
    | "perform"
    | "finish"
  > &
    Partial<
      Pick<
        ScreenAssistantDesktop,
        "browserContext" | "readBrowserPage" | "takeAppOnOtherDisplay" | "openApps" | "visibleUncovered" | "isProtected"
      >
    >;
  translate: AppTranslate;
  sharing: () => boolean;
  displayCount?: () => number;
  switchDisplay?: (direction: "next" | "prev") => { label: string | null; index: number } | null;
  switchDisplayToPoint?: (point: Point) => { label: string | null; index: number } | null;
  replyStyle?: ReplyStyle;
  capture: (fullRes?: boolean) => Effect.Effect<ScreenAskImage, Error>;
  encode: (
    image: ScreenAskImage,
    region?: InspectRegion,
    highDetail?: boolean,
  ) => { jpeg: string; size: AssistantImageSize };
  prepare?: () => Effect.Effect<void>;
  step: (
    prompt: string,
    image: string | undefined,
    drawing?: ScreenInkProgress,
    taskId?: string,
  ) => Effect.Effect<ScreenAssistantAnswer, Error>;
  serverKind?: GlideServerKind;
  fastMode?: boolean;
  onRequest?: (report: GlideRequestReport) => void;
  preview: (spot: Point | null) => void;
  publish: (view: ScreenAssistantView, prepare?: boolean) => void;
  dispose: () => void;
}

interface QueuedRequest extends AssistantRequest {
  pointer: Point | null;
}

interface StepImage {
  jpeg: string;
  size: AssistantImageSize;
  tiles: ScreenTiles | undefined;
  panel: ReturnType<AnnotationSurface["panel"]>;
}

interface PendingInk {
  target: AssistantTarget | null;
  screen: boolean;
  marks: ScreenInkMark[];
  preview?: (Pick<ScreenReplyPreview, "reply"> & ReplyLayout) | null;
}

interface SentInput {
  target: AssistantTarget;
  tiles: ScreenTiles;
  waited?: boolean;
}

interface GlideDrawing {
  target: AssistantTarget;
  summaries: string[];
  checks: ReturnType<typeof visualCheck>[];
  visibleItems: ((frame: ScreenAskImage) => number)[];
  inputs: number;
  fullRes: boolean;
}

interface DrawnPart {
  target: AssistantTarget;
  summary: string;
  edits: readonly CanvasEdit[];
  inputs: number;
  tiles: ScreenTiles;
}

interface LocalInput {
  actions: AssistantAction[];
  button?: ScreenButton;
  visibleEffect?: string;
}

interface RequestMetrics {
  source: GlideRequestSource;
  startedAt: number;
  screenEnabled: boolean;
  controlEnabled: boolean;
  handling: GlideRequestHandling;
  model: string | null;
  firstModelMs: number | null;
  stepCount: number;
  actionCount: number;
  streamedActionCount: number;
  editCount: number;
  recoveryCount: number;
  repairCount: number;
  bargeInCount: number;
  displaySwitched: boolean;
  approval: GlideApprovalDecision | null;
  approvalVia: GlideApprovalVia | null;
  outcome: GlideRequestOutcome | null;
  causeCode: CauseCode | null;
}

interface PendingAction {
  requestId: string;
  plan: AssistantPlan;
  target: AssistantTarget;
  buttons: readonly (ScreenButton | undefined)[];
  expires: number;
  unchanged?: ReturnType<typeof visualCheck>;
  seen?: Pick<StepImage, "panel"> & { tiles: ScreenTiles };
}

interface ApprovalSpeech {
  words: string;
  fiber: Fiber.Fiber<void> | null;
}

const BROWSER_CONTEXT_REQUEST =
  /\b(?:tab|tabs|url|link|website|site|page|browser|read|summari[sz]e|article|address)\b/iu;
const APPROVAL_MS = 60_000;
const REPEATED_APPROVAL_MS = 10_000;
const STOP_WORDS =
  /^(?:stop|stop now|stop (?:drawing|playing|watching|working)|cancel task|pause task|stop everything|cancel all)$/u;
const CORRECTION_START = /^(?:actually|instead|correction|scratch that|no|wait|stop)[,.!]?\s+/iu;
const CORRECTION = /^(?:actually|instead|correction|scratch that|no,|wait,|stop,)(?:[,.!]?\s|$)/u;
const MAX_STEPS = 48;
const EDITOR_LETTER_WIDTH = 10;
const WINDOW_RECOVERIES = 2;
const MAX_RECOVERIES = 6;
const WINDOW_CHANGED =
  "The screen or the front window changed before Glide finished the last step. Some input of that step may have been sent. Inspect this fresh picture and continue the request. If the right window is not in front, focus its app yourself.";
const INPUT_REFUSED =
  "The computer did not accept the last step before sending input, so nothing reached the app. Inspect this fresh picture and continue the request with another safe method.";
const CLICK_SENT =
  "Glide sent the click of the last step, and then another window came to the front. The click probably worked. Inputs of that step before the click were sent, and inputs after it were not. Inspect this fresh picture and continue the request. Do not repeat the click when its result shows.";
const INPUT_PARTIAL =
  "The computer stopped mid-step after earlier inputs may have reached the app. Inspect this fresh picture before repeating any action.";
const INPUT_PARTIAL_TYPED =
  "The computer stopped mid-step while typing. Some text may already be in the field. Inspect this fresh picture and do not re-type text that already appears.";
const TYPED_BEFORE = "Some text may already be in the field; do not re-type text that already appears.";
const STEP_REFUSED = "Glide sent no input.";
const APPROVAL_NOT_POSSIBLE =
  "Glide sent no input, because an approval needs one final action in a visible window. In one short sentence, tell the user what is ready and ask them to do the final step or to open the right window. No more inputs.";
const STEP_TITLE = 56;
const WINDOW_FOCUS_MS = 700;
const MIXED_APPROVAL =
  "Glide sent no input. Your last step mixed an action that needs approval with other input. First send only the preparation with mode continue and without that action. Then use mode confirm with only the final action and its summary.";
const UNMARKED_STEP =
  "Glide sent no input. The request has a final action that needs approval, and your last step did not say if it does that action. If the step only prepares it, answer again with mode continue and preparation:true. If the step does it, use mode confirm with only that action and its summary.";
const APPROVED_WINDOW_CHANGED =
  "The user approved the last step, but the content of the window changed before that, so Glide sent nothing. Inspect this fresh picture. If the same step is still right, use mode confirm again.";
const APPROVED_CHANGE_LIMIT = 0.03;
const DRAWING_COVERED =
  "Your drawing starts, ends or writes on a button, so Glide drew nothing. Glide only selected the drawing tool, because an empty board hides its welcome buttons then. Inspect this fresh picture and plan the drawing again. Keep the position if the buttons are gone. Otherwise draw in an area without buttons.";
const DRAWN_PART_HIDDEN =
  "Glide drew the first part of your drawing while you were writing it. The rest is not drawn, because it is outside the window, on a button, or the picture changed there. Inspect this fresh picture and draw only the missing parts.";
const DRAWING_STOPPED =
  "Glide drew only a part of the drawing. In one short sentence, say what is drawn now and ask the user if you should draw the rest. No more inputs.";
const DRAWING_REPAIRS = 1;
const EFFECT_WAITS_MS = [0, 150, 250, 300];
const NO_EFFECT_AFTER_MS = 2 * EFFECT_WAITS_MS.reduce((sum, wait) => sum + wait, 0);
const SETTLE_POLL_MS = 90;
const SETTLED_MS = 350;
const SETTLED_SHARE = 0.08;
const WHOLE_SCREEN = { x: 0, y: 0, x2: 1000, y2: 1000 };
const RESULT_WAITS_MS = [0, 40, 80, 160, 240, 480];
const UNDO_SETTLE_MS = 60;
const BUTTON_WAITS_MS = [0, 150, 250];
const MAX_WITHOUT_EFFECT = 3;
const SPEECH_RESTARTS = 2;
const NO_EFFECT =
  "The window looks exactly the same as before that input, so the input probably had no effect. Do not repeat the same input. If it needed a visible effect, use another method, another target or another key.";
const STILL_NO_EFFECT =
  "The last inputs did not change the window. In one short sentence, say what you tried and ask the user how to proceed. No more inputs.";
const initialView = (): ScreenAssistantView => ({
  busy: false,
  title: "",
  model: "",
  reply: null,
  marks: [],
  error: null,
  confirmation: null,
});

const failed = () => new Error(sourceText("error.computerUse.assistantFailed"));
const windowChanged = () => new Error(sourceText("error.computerUse.changed"));
const stoppedByUser = () => new Error(sourceText("error.computerUse.stoppedByUser"));

const LABEL_INPUTS_BEFORE_TEXT = 3;
const MAX_LABEL_RESTARTS = 2;

function withoutTeardownWait<A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.forkDetach(work, { startImmediately: true, uninterruptible: false }).pipe(
      Effect.flatMap((fiber) =>
        restore(Fiber.join(fiber)).pipe(Effect.onInterrupt(() => Effect.sync(() => fiber.interruptUnsafe()))),
      ),
    ),
  );
}

function overlayCanvas({ width, height }: AssistantImageSize) {
  const longSide = Math.round((10 * Math.max(width, height)) / Math.min(width, height)) * 100;
  return width >= height ? { width: longSide, height: 1000 } : { width: 1000, height: longSide };
}

function approvedSubject(action: AssistantAction | undefined): string | undefined {
  if (action?.kind === "menu") return action.path.at(-1);
  return action?.kind === "open" ? new URL(action.url).hostname : undefined;
}

function approvalText(summary: string, subject: string | undefined): string {
  if (!subject || summary.toLowerCase().includes(subject.toLowerCase())) return summary;
  const name = redactSecrets(subject.charAt(0).toUpperCase() + subject.slice(1)).slice(0, 80);
  return `${name}: ${summary}`.slice(0, 300);
}

const GRID = { width: 1000, height: 1000 };

function windowPixels(
  { display }: Pick<AnnotationSurface, "display">,
  { bounds }: Pick<AssistantTarget, "bounds">,
  { width, height }: AssistantImageSize,
) {
  const horizontal = (x: number) => Math.round(Math.max(0, Math.min(width, ((x - display.x) * width) / display.width)));
  const vertical = (y: number) =>
    Math.round(Math.max(0, Math.min(height, ((y - display.y) * height) / display.height)));
  return {
    x: horizontal(bounds.x),
    y: vertical(bounds.y),
    x2: horizontal(bounds.x + bounds.width),
    y2: vertical(bounds.y + bounds.height),
  };
}

function windowInRegion(
  surface: Pick<AnnotationSurface, "display">,
  target: Pick<AssistantTarget, "bounds">,
  size: AssistantImageSize,
  region?: InspectRegion,
) {
  if (!region) return windowPixels(surface, target, size);
  const boundsRegion = windowRegion(surface.display, target.bounds);
  const visible = boundsRegion ? intersectRegion(boundsRegion, region) : undefined;
  if (!visible) return { x: 0, y: 0, x2: size.width, y2: size.height };
  const spanX = region.x2 - region.x;
  const spanY = region.y2 - region.y;
  return {
    x: Math.round(((visible.x - region.x) / spanX) * size.width),
    y: Math.round(((visible.y - region.y) / spanY) * size.height),
    x2: Math.round(((visible.x2 - region.x) / spanX) * size.width),
    y2: Math.round(((visible.y2 - region.y) / spanY) * size.height),
  };
}

function renderPlan(
  style: ReplyStyle,
  view: ScreenAssistantView,
  plan: PlacedPlan,
  showPointer = true,
  replyRevision?: number,
): ScreenAssistantView {
  const marks = new Map((plan.clear ? [] : view.marks).map((mark) => [mark.id, mark]));
  for (const id of plan.remove ?? []) marks.delete(id);
  const pointer = showPointer && plan.marks?.findLast((mark) => mark.kind === "pointer");
  if (pointer || plan.actions) {
    for (const [id, mark] of marks) if (mark.kind === "pointer") marks.delete(id);
  }
  for (const mark of plan.marks ?? []) {
    if (mark.kind !== "pointer") marks.set(mark.id, mark);
    else if (mark === pointer && !plan.actions)
      marks.set(mark.id, { id: mark.id, kind: mark.kind, x: mark.x, y: mark.y });
  }
  const visible = [...marks.values()].slice(-SCREEN_INK_LIMIT);
  return {
    ...view,
    title: plan.title ?? view.title,
    marks: visible,
    reply: placedReply(view, plan, visible, style, replyRevision),
  };
}

function stepTitle({ title, summary = "" }: Pick<AssistantPlan, "title" | "summary">): string {
  const words = [
    ...redactSecrets(title ?? summary)
      .trim()
      .replace(/[.\s]+$/u, ""),
  ];
  return words.length > STEP_TITLE
    ? `${words
        .slice(0, STEP_TITLE - 1)
        .join("")
        .trimEnd()}…`
    : words.join("");
}

function phrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?]+$/gu, "")
    .trim();
}

function undoes(text: string): boolean {
  const steps = localCommand(text, { answering: false, previous: null });
  return steps?.length === 1 && steps[0]?.kind === "edit" && steps[0].name === "undo";
}

function changesWindow({ kind }: AssistantAction): boolean {
  return kind !== "launch" && kind !== "focus" && kind !== "open" && kind !== "wait";
}

function buttonsUnder(found: readonly ScreenButton[], plan: AssistantPlan, display: AnnotationSurface["display"]) {
  const actions = plan.actions ?? [];
  const ends: AssistantAction[] = plan.edits
    ? actions.flatMap((action) =>
        action.kind === "drag"
          ? [
              { kind: "click", x: action.x, y: action.y },
              { kind: "click", x: action.x2, y: action.y2 },
            ]
          : [],
      )
    : [];
  const bound = bindButtons(found, actions, display, !plan.edits);
  const editEndButtons = bindButtons(found, ends, display);
  const overlapped = plan.edits ? [] : overlappingButtons(found, actions, display);
  const free = !!bound && !!editEndButtons && ![...bound, ...editEndButtons].some(Boolean);
  return { bound, editEndButtons, overlapped, ends, free };
}

function drawnPart(summary: string): string {
  return `Glide already drew the first part of your drawing while you were writing it${summary ? `: ${redactSecrets(summary)}` : ""}. The end of that answer was not usable. This picture shows what is drawn. Do not draw it again. Draw only the parts that are missing, then finish the request.`;
}

function actionResult(
  actions: readonly AssistantAction[],
  summary: string | undefined,
  changed: boolean,
  app: string | undefined,
  pageOnOtherDisplay: boolean,
  canSwitchDisplay = false,
): string {
  const pages = actions.flatMap((action) => (action.kind === "open" ? [action.url] : []));
  if (pages.length === actions.length && pageOnOtherDisplay)
    return canSwitchDisplay
      ? `Sent ${pages.join(" and ")} to the configured browser. The page opened in a browser window on another display, so it is not in the picture. Do not open the same address again. Return mode "continue" with ["display","next"] to switch Glide to that display, or say in one short sentence that it is open on their other screen.`
      : `Sent ${pages.join(" and ")} to the configured browser. The page opened in a browser window on another display, so it is not in the picture. Do not open the same address again. Say in one short sentence that it is open on their other screen, and that they can move that window to this screen for you to work in it.`;
  if (pages.length === actions.length)
    return `Sent ${pages.join(" and ")} to the configured browser. Do not open the same address again. Say it is open only if the latest picture shows its content, and say that you opened it, not that it was already open. If it still loads, use continue. If it shows an error page, it did not open.`;
  const sent = summary?.replace(/[.\s]+$/u, "");
  const otherApp = actions.some((action) => action.kind === "launch" || action.kind === "focus");
  return `Input sent${sent ? `: ${sent}` : ""}. ${app && !otherApp ? `App: ${redactSecrets(app).slice(0, 64)}. ` : ""}${changed ? "Visible change detected. " : ""}Check the current screen before assuming success.`;
}

export class ScreenAssistant {
  readonly #options: ScreenAssistantOptions;
  readonly #replyStyle: ReplyStyle;
  readonly #spokenPoints = new Map<number, Point>();
  #view = initialView();
  #activity = "";
  #request = "";
  #source: "voice" | "typed" = "typed";
  #memory = "";
  #pendingRequest: { text: string } | null = null;
  #recent: string[] = [];
  #result = "";
  #lastCommand: LocalStep[] | null = null;
  #drawing: GlideDrawing | null = null;
  #unfinished: DrawnPart | null = null;
  #undrawn = "";
  #sentInputs = 0;
  #raise: WindowRaise = { used: false };
  #pending: PendingAction | null = null;
  #expiry: ReturnType<typeof setTimeout> | undefined;
  readonly #sentence = new SpokenSentence(({ text, utteranceId }) => {
    if (this.#closed) return;
    try {
      this.#say(text, true, utteranceId);
    } catch (error) {
      this.#show({ error: error instanceof Error ? error.message : sourceText("error.computerUse.assistantFailed") });
    }
  });
  #approvalSpeech: ApprovalSpeech | null = null;
  #active: Fiber.Fiber<void> | null = null;
  #preparing: Fiber.Fiber<void> | null = null;
  #stopping: Deferred.Deferred<void> | null = null;
  readonly #queue: QueuedRequest[] = [];
  readonly #privateMarks = new WeakSet<ScreenInkMark>();
  #ink: PendingInk | null = null;
  #approvedAt = 0;
  #approvedWindowChanged = false;
  #userPointer: Point | null = null;
  #cleared = 0;
  #pointerHidden = 0;
  #replyHidden = 0;
  #preview: Point | null = null;
  #canvasCursor = false;
  #suppressPreview = false;
  #target: AssistantTarget | null = null;
  #updates = "";
  #steer: "closed" | "update" | "replace" = "closed";
  #restarts = 0;
  #metrics: RequestMetrics | null = null;
  #lastActionEndedAt: number | null = null;
  #sentTyped = false;
  #sentEarlier: "input" | "typed" | null = null;
  #progressed = false;
  #lockedApp: { pid: number; appName: string } | null = null;
  #sourceBeforeUpdate: "voice" | "typed" | null = null;
  #revision = 0;
  #replyRevision = 0;
  #closed = false;

  constructor(options: ScreenAssistantOptions) {
    this.#options = options;
    this.#replyStyle = options.replyStyle ?? DEFAULT_REPLY_STYLE;
  }

  get usesCanvasCursor(): boolean {
    return this.#canvasCursor;
  }

  #show(change: Partial<ScreenAssistantView>): void {
    this.#view = { ...this.#view, ...change, queued: this.#queue.length };
    const position = this.#view.reply?.position;
    if (position?.kind === "mark" && !this.#view.marks.some((mark) => mark.id === position.id))
      this.#view.reply = placedReply(this.#view, { mode: "done" }, this.#view.marks, this.#replyStyle);
    if (this.#closed) return;
    if (this.#ink && (!this.#view.busy || this.#view.error || this.#ink.screen !== this.#options.sharing()))
      this.#ink = null;
    const ink = this.#ink;
    const next =
      ink && (ink.marks.length || ink.preview)
        ? renderPlan(
            this.#replyStyle,
            this.#view,
            { mode: "done", marks: ink.marks, ...ink.preview },
            true,
            ink.preview?.reply ? this.#replyRevision + 1 : undefined,
          )
        : this.#view;
    this.#options.publish(next.busy && !next.title && this.#activity ? { ...next, title: this.#activity } : next);
  }

  #previewAt(spot: Point | null): void {
    const next =
      spot && !this.#suppressPreview && this.#options.sharing() && visiblePoint(this.#options.surface, spot)
        ? { x: spot.x, y: spot.y }
        : null;
    if (next?.x === this.#preview?.x && next?.y === this.#preview?.y) return;
    this.#preview = next;
    if (!this.#closed) this.#options.preview(next);
  }

  #hidePointer(): void {
    const marks = this.#view.marks.filter((mark) => mark.kind !== "pointer");
    if (marks.length !== this.#view.marks.length) this.#show({ marks });
  }

  #forgetApproval(): void {
    this.#pending = null;
    clearTimeout(this.#expiry);
    this.#expiry = undefined;
    this.#forgetApprovalSpeech();
  }

  #forgetApprovalSpeech(): void {
    const fiber = this.#approvalSpeech?.fiber;
    this.#approvalSpeech = null;
    if (fiber) Effect.runFork(Fiber.interrupt(fiber));
  }

  #record(text: string): void {
    this.#recent = [...this.#recent, text.slice(0, 600)].slice(-8);
  }

  prepareOverlay(): void {
    if (!this.#closed) this.#options.publish(this.#view, true);
  }

  command(command: ScreenAssistantCommand): void {
    if (this.#closed) return;
    if (command.kind === "speech") {
      this.#sentence.signal(command);
      if (command.phase === "cancel")
        logger.info("Glide dropped a recording without words.", { utteranceId: command.utteranceId });
      this.#keepSpokenPoint(command);
      return;
    }
    if (command.kind === "prepare") {
      this.prepareOverlay();
      if (this.#options.prepare && !this.#preparing && !this.#active && !this.#stopping) {
        const fiber = Effect.runFork(this.#options.prepare());
        this.#preparing = fiber;
        fiber.addObserver(() => {
          if (this.#preparing === fiber) this.#preparing = null;
        });
      }
      return;
    }
    if (command.kind === "clearQueue") {
      this.#queue.length = 0;
      this.#show({});
      return;
    }
    if (command.kind === "clear") {
      this.#cleared++;
      this.#ink = null;
      this.#suppressPreview = true;
      this.#previewAt(null);
      this.#show({ reply: null, marks: [], error: null });
      return;
    }
    if (command.kind !== "say") {
      this.#decide(command.requestId, command.kind === "accept", "button");
      return;
    }
    if (!command.voice) {
      this.#say(command.text, false);
      return;
    }
    const text = redactSecrets(command.text.trim());
    if (voiceFiller(text, Boolean(this.#pendingRequest || this.#pending))) {
      logger.info("Glide ignored a voice filler.", { chars: text.length });
      this.#sentence.skip(command.utteranceId);
      this.#takeSpokenPoint(command.utteranceId);
      return;
    }
    if (STOP_WORDS.test(phrase(text)) || closesTalk(text, true)) {
      this.#say(text, true, command.utteranceId, this.#sentence.drop());
      return;
    }
    if (CORRECTION.test(phrase(text))) this.#sentence.drop();
    const canWait = !this.#pending && this.#queue.length < SCREEN_ASSISTANT_QUEUE_LIMIT;
    const speech = this.#sentence.hear({ text, utteranceId: command.utteranceId }, canWait);
    if (speech) this.#say(speech.text, true, speech.utteranceId);
    else logger.info("Glide waits for the end of a sentence.", { chars: text.length });
  }

  #keepSpokenPoint({ phase, utteranceId }: Extract<ScreenAssistantCommand, { kind: "speech" }>): void {
    this.#spokenPoints.delete(utteranceId);
    if (phase !== "end" || this.#stopping || !this.#options.sharing()) return;
    this.#spokenPoints.set(utteranceId, { ...this.#options.surface.cursor() });
    const [oldest] = this.#spokenPoints.keys();
    if (oldest !== undefined && this.#spokenPoints.size > SCREEN_ASSISTANT_QUEUE_LIMIT + 2)
      this.#spokenPoints.delete(oldest);
  }

  #takeSpokenPoint(utteranceId: number | undefined): Point | null {
    if (utteranceId === undefined) return this.#options.surface.cursor();
    const point = this.#spokenPoints.get(utteranceId) ?? null;
    this.#spokenPoints.delete(utteranceId);
    return point;
  }

  #repeatsApproval(text: string): boolean {
    const step = Date.now() - this.#approvedAt < REPEATED_APPROVAL_MS ? "send" : "";
    return approvalAnswer(text, step, true) === "yes";
  }

  #say(spoken: string, voice: boolean, utteranceId?: number, unfinished = false): void {
    const spokenPoint = this.#takeSpokenPoint(utteranceId);
    const text = redactSecrets(spoken.trim());
    const words = phrase(text);
    if (/^(?:clear|cancel) (?:the )?(?:queue|waiting requests)$/u.test(words)) {
      this.command({ kind: "clearQueue" });
      return;
    }
    if (STOP_WORDS.test(words)) {
      Effect.runFork(this.stop());
      return;
    }
    const answer = this.#pending ? approvalAnswer(text, this.#view.confirmation?.text ?? "", voice) : null;
    if (this.#pending && answer) {
      logger.info("Glide received an answer to a confirmation.", { answer, voice });
      this.#decide(this.#pending.requestId, answer === "yes", voice ? "voice" : "button");
      return;
    }
    if (
      /^(?:(?:clear|remove|hide) (?:the |all )?(?:overlay|annotations|drawings|labels|marks|points|dots)|get rid of (?:it|that))$/u.test(
        overlayCue(text),
      )
    ) {
      this.command({ kind: "clear" });
      return;
    }
    if (/^(?:hide|remove|dismiss) (?:the |your )?(?:cursor|pointer)$/u.test(overlayCue(text))) {
      this.#pointerHidden++;
      this.#suppressPreview = true;
      this.#previewAt(null);
      this.#hidePointer();
      return;
    }
    if (
      /^(?:hide|clear|remove|dismiss) (?:the |your )?(?:reply|answer|response|reply bubble)$/u.test(overlayCue(text))
    ) {
      this.#replyHidden++;
      if (this.#ink) this.#ink.preview = null;
      this.#show({ reply: null, error: null });
      return;
    }
    if (/^(?:undo|erase|remove|clear) (?:the )?last (?:annotation|mark|drawing|point)$/u.test(overlayCue(text))) {
      if (this.#ink?.marks.length) {
        this.#cleared++;
        this.#ink = null;
        this.#show({});
        return;
      }
      const last = this.#view.marks.findLast((mark) => mark.kind !== "pointer");
      this.#show({ marks: this.#view.marks.filter((mark) => mark !== last), error: null });
      return;
    }
    const privacy = privateModeCommand(text);
    if (privacy === "unlock") {
      const unlock = () => {
        this.#lockedApp = null;
        this.#localOverlay({ mode: "done", reply: this.#options.translate("agent.screenAsk.live.unlockedApp") });
      };
      if (this.#active || this.#pending) {
        this.#queue.length = 0;
        this.#forgetApproval();
        this.#start(Effect.sync(unlock));
      } else unlock();
      return;
    }
    if (privacy === "lock" && this.#options.sharing() && this.#options.desktop.available()) {
      this.#queue.length = 0;
      this.#forgetApproval();
      this.#start(this.#lockCurrentApp());
      return;
    }
    const switchDir = switchDisplayCommand(text);
    if (switchDir && this.#options.switchDisplay) {
      if (this.#lockedApp) {
        this.#showLockedAppOther();
        return;
      }
      this.#queue.length = 0;
      this.#forgetApproval();
      this.#start(Effect.sync(() => this.#switchActiveDisplay(switchDir)));
      return;
    }
    if (this.#view.busy && this.#repeatsApproval(text)) {
      logger.info("Glide ignored a repeated approval.", { voice });
      return;
    }
    const occupied = unfinished || this.#view.busy || Boolean(this.#pending);
    if (closesTalk(text, occupied)) {
      logger.info("Glide closed the talk without a model decision.", { busy: occupied, voice });
      this.#replyHidden++;
      this.#pendingRequest = null;
      this.#show({ reply: null, error: null });
      if (occupied) Effect.runFork(this.stop());
      return;
    }
    const correction = CORRECTION.test(words);
    const request: QueuedRequest = {
      text,
      source: voice ? "voice" : "typed",
      pointer:
        spokenPoint && this.#options.sharing() && refersToPointer(text)
          ? pointerSpot(this.#options.surface, spokenPoint)
          : null,
    };
    logger.info("Glide received a request.", {
      source: request.source,
      chars: text.length,
      busy: this.#view.busy,
      queued: this.#queue.length,
      correction,
      ...(logsRequestText ? { text: redactSecrets(text) } : {}),
    });
    if ((this.#view.busy || this.#pending) && !correction) {
      if (!this.#pending && this.#queue.length >= SCREEN_ASSISTANT_QUEUE_LIMIT)
        throw new Error(sourceText("error.computerUse.queueFull"));
      if (voice) {
        const heard = quickReply(text, null, () => this.#options.translate("agent.screenAsk.live.heard"));
        if (heard?.reply) {
          this.#localOverlay(heard);
          return;
        }
      }
      if (this.#pending) {
        this.#judgeApproval(this.#pending, request);
        return;
      }
      this.#queue.push(request);
      if (!voice || !this.#bargeIn(request)) this.#show({});
      return;
    }
    if (this.#view.busy || this.#pending) {
      this.#revise(request, true);
      return;
    }
    this.#activity = this.#status(request);
    this.#target = null;
    if (this.#stopping) {
      this.#start(Deferred.await(this.#stopping).pipe(Effect.andThen(() => this.#begin(request) ?? Effect.void)));
      return;
    }
    const task = this.#begin(request);
    if (task) this.#start(task);
  }

  #judgeApproval(pending: PendingAction, request: QueuedRequest): void {
    const words = [this.#approvalSpeech?.words, request.text].filter(Boolean).join("\n").slice(-SCREEN_ASSISTANT_TEXT);
    this.#forgetApprovalSpeech();
    const speech: ApprovalSpeech = { words, fiber: null };
    this.#approvalSpeech = speech;
    const judged = this.#step(approvalPrompt(this.#view.confirmation?.text ?? "", words), undefined).pipe(
      Effect.result,
      Effect.flatMap((answer) =>
        Effect.sync(() => {
          if (this.#pending !== pending || this.#approvalSpeech !== speech) return;
          this.#approvalSpeech = null;
          const decision = Result.isSuccess(answer) ? approvalDecision(answer.success.text) : null;
          logger.info("Glide read speech during a confirmation.", { decision, chars: words.length });
          if (decision === "approve" || decision === "refuse")
            this.#decide(pending.requestId, decision === "approve", "voice");
          else if (decision === "continue") this.#revise({ ...request, text: words }, false);
          else if (!decision) this.#show({ title: this.#options.translate("agent.screenAsk.sayYesOrNo") });
        }),
      ),
    );
    speech.fiber = Effect.runFork(judged);
  }

  #beginMetrics(source: GlideRequestSource, handling: GlideRequestHandling = "model"): void {
    if (this.#metrics) this.#finishMetrics("replaced");
    const screenEnabled = this.#options.sharing();
    this.#metrics = {
      source,
      startedAt: performance.now(),
      screenEnabled,
      controlEnabled: screenEnabled && this.#options.desktop.available(),
      handling,
      model: null,
      firstModelMs: null,
      stepCount: 0,
      actionCount: 0,
      streamedActionCount: 0,
      editCount: 0,
      recoveryCount: 0,
      repairCount: 0,
      bargeInCount: 0,
      displaySwitched: false,
      approval: null,
      approvalVia: null,
      outcome: null,
      causeCode: null,
    };
  }

  #finishMetrics(outcome: GlideRequestOutcome, failure?: { readonly cause: unknown }): void {
    const metrics = this.#metrics;
    if (!metrics) return;
    this.#metrics = null;
    const finalOutcome = metrics.outcome ?? outcome;
    this.#options.onRequest?.({
      source: metrics.source,
      serverKind: this.#options.serverKind ?? "local",
      screenEnabled: metrics.screenEnabled,
      controlEnabled: metrics.controlEnabled,
      fastMode: this.#options.fastMode ?? false,
      model: metrics.model,
      handling: metrics.handling,
      outcome: finalOutcome,
      causeCode:
        finalOutcome === "failed"
          ? (metrics.causeCode ?? (failure ? classifyFailure(failure.cause) : "unknown"))
          : null,
      failureReason: finalOutcome === "failed" && failure ? glideFailureReason(failure) : null,
      durationMs: Math.max(0, Math.round(performance.now() - metrics.startedAt)),
      firstModelMs: metrics.firstModelMs,
      stepCount: metrics.stepCount,
      actionCount: metrics.actionCount,
      streamedActionCount: metrics.streamedActionCount,
      editCount: metrics.editCount,
      recoveryCount: metrics.recoveryCount,
      repairCount: metrics.repairCount,
      bargeInCount: metrics.bargeInCount,
      displaySwitched: metrics.displaySwitched,
      approval: metrics.approval,
      approvalVia: metrics.approvalVia,
    });
  }

  #revise(request: QueuedRequest, correction: boolean): void {
    const { text } = request;
    this.#beginMetrics(request.source);
    this.#activity = this.#status(request);
    this.#queue.length = 0;
    if (this.#pending)
      this.#result = `The user did not approve this step. Nothing was sent: ${this.#pending.plan.summary}`;
    this.#approvedWindowChanged = false;
    this.#forgetApproval();
    this.#source = request.source;
    if (correction) {
      const local = quickReply(text.replace(CORRECTION_START, ""), this.#view.reply);
      if (local) {
        this.#updates = "";
        this.#pendingRequest = null;
        if (this.#metrics) this.#metrics.handling = "local_overlay";
        this.#start(Effect.void, local);
        return;
      }
    }
    if (request.pointer) this.#userPointer = request.pointer;
    this.#updates = [this.#updates, text].filter(Boolean).join("\n").slice(-SCREEN_ASSISTANT_TEXT);
    this.#start(this.#recovered(this.#loop(this.#updates)));
  }

  #bargeIn(request: QueuedRequest): boolean {
    if (this.#pending) return false;
    const undo = (this.#drawing || this.#unfinished) && undoes(request.text);
    if (undo) {
      this.#queue.length = 0;
      this.#activity = this.#status(request);
      this.#start(this.#begin(request) ?? Effect.void);
      logger.info("Glide replaces its work with new speech.", { undo: true });
      return true;
    }
    if (this.#steer === "closed") return false;
    if (this.#steer === "replace" && this.#queue.length === 1 && this.#steers(request)) {
      this.#queue.length = 0;
      this.#activity = this.#status(request);
      this.#start(this.#begin(request) ?? Effect.void);
      logger.info("Glide replaces its work with new speech.", { undo: false });
      return true;
    }
    if (this.#steer !== "update" || this.#restarts >= SPEECH_RESTARTS) return false;
    const update = this.#takeSpeech();
    if (!update) return false;
    this.#restarts++;
    if (this.#metrics) this.#metrics.bargeInCount++;
    this.#activity = this.#status(request);
    logger.info("Glide uses new speech at once.", { restarts: this.#restarts, chars: update.length });
    this.#start(this.#recovered(this.#loop(update)));
    return true;
  }

  #steers({ text, source }: QueuedRequest): boolean {
    return (
      source === "voice" &&
      !localCommand(text, { answering: false, previous: this.#lastCommand }) &&
      !quickReply(text, this.#view.reply)
    );
  }

  #takeSpeech(): string | null {
    const taken: QueuedRequest[] = [];
    let length = this.#updates.length;
    for (const request of this.#queue) {
      if (saidForLater(request.text)) continue;
      length += request.text.length + 1;
      if (!this.#steers(request) || length > SCREEN_ASSISTANT_TEXT) break;
      taken.push(request);
    }
    if (!taken.length) return null;
    const waiting = this.#queue.filter((request) => !taken.includes(request));
    this.#queue.length = 0;
    this.#queue.push(...waiting);
    this.#userPointer = taken.findLast((request) => request.pointer)?.pointer ?? this.#userPointer;
    this.#sourceBeforeUpdate ??= this.#source;
    this.#source = "voice";
    this.#updates = [this.#updates, ...taken.map((request) => request.text)].filter(Boolean).join("\n");
    return this.#updates;
  }

  #status({ text }: QueuedRequest) {
    const { translate, sharing } = this.#options;
    if (drawingOnly(text) || (!sharing() && /\b(?:draw|sketch|annotate)\b/iu.test(text)))
      return translate("agent.screenAsk.live.drawing");
    return translate("conversation.voice.phase.thinking");
  }

  #forgetUpdate(): void {
    if (this.#sourceBeforeUpdate) this.#source = this.#sourceBeforeUpdate;
    this.#sourceBeforeUpdate = null;
  }

  #nextReplyRevision(plan: Pick<PlacedPlan, "reply">): number | undefined {
    return plan.reply ? ++this.#replyRevision : undefined;
  }

  #localOverlay(overlay: AssistantPlan, view = this.#view) {
    const next = renderPlan(
      this.#replyStyle,
      { ...view, error: null },
      overlay,
      true,
      this.#nextReplyRevision(overlay),
    );
    if (!this.#options.sharing()) {
      for (const mark of overlay.marks ?? []) {
        const visible = next.marks.find((entry) => entry.id === mark.id);
        if (visible) this.#privateMarks.add(visible);
      }
    }
    this.#show(next);
  }

  #begin({ text, source, pointer }: QueuedRequest) {
    this.#beginMetrics(source);
    this.#approvedWindowChanged = false;
    this.#updates = "";
    this.#steer = "closed";
    this.#restarts = 0;
    this.#sourceBeforeUpdate = null;
    const previous = this.#lastCommand;
    this.#lastCommand = null;
    const drawing = this.#drawing;
    const unfinished = this.#unfinished;
    this.#drawing = null;
    this.#unfinished = null;
    this.#userPointer = pointer;
    const answering = !!this.#pendingRequest;
    const overlay = quickReply(
      text,
      answering && !/\bthe (?:text|reply)\b/iu.test(text) ? null : this.#view.reply,
      source === "voice" ? () => this.#options.translate("agent.screenAsk.live.heard") : undefined,
    );
    if (overlay) {
      this.#localOverlay(overlay);
      if (this.#metrics) this.#metrics.handling = "local_overlay";
      this.#finishMetrics("done");
      return null;
    }
    const control = this.#options.sharing() && this.#options.desktop.available();
    const command = control ? localCommand(text, { answering, previous }) : null;
    if (this.#request) {
      this.#record(`User: ${this.#request}`);
      if (this.#view.reply) this.#record(`Assistant: ${this.#view.reply.text}`);
    }
    this.#source = source;
    this.#request = text;
    this.#result = "";
    const planned = this.#loop(null);
    if (!command) return this.#recovered(planned);
    if (this.#metrics) this.#metrics.handling = "local_command";
    const undo = command.length === 1 && command[0]?.kind === "edit" && command[0].name === "undo";
    const driven =
      undo && (drawing || unfinished) ? this.#undoDrawing({ drawing, unfinished }, command) : this.#drive(command);
    return this.#recovered(driven.pipe(Effect.flatMap((done) => (done ? Effect.void : planned))));
  }

  #decide(requestId: string, approved: boolean, via: GlideApprovalVia = "button"): void {
    const pending = this.#pending;
    if (!pending || pending.requestId !== requestId) return;
    this.#forgetApproval();
    const expired = pending.expires <= Date.now();
    const resolvedVia: GlideApprovalVia = expired && !approved ? "timeout" : via;
    if (this.#metrics) {
      this.#metrics.approval = expired && !approved ? "expired" : approved ? "approved" : "declined";
      this.#metrics.approvalVia = resolvedVia;
    }
    if (!approved || !this.#options.sharing() || expired) {
      this.#queue.length = 0;
      this.#result = "Cancelled. No action was authorized.";
      this.#show({ busy: false, title: "", confirmation: null });
      this.#finishMetrics("cancelled");
      return;
    }
    if (this.#leavesLockedApp(pending.target)) {
      this.#finishMetrics("locked_app_other");
      return;
    }
    this.#approvedAt = Date.now();
    this.#start(
      this.#recovered(
        this.#approve(pending).pipe(
          Effect.andThen((executed) => {
            if (!executed) return this.#loop(null);
            this.#result = `The user approved this exact step. Input sent: ${pending.plan.summary}`;
            this.#record(this.#result);
            return this.#loop(null, true);
          }),
        ),
        true,
      ),
    );
  }

  readonly #approve = Effect.fn("ScreenAssistant.approve")(function* (this: ScreenAssistant, pending: PendingAction) {
    const { unchanged, seen, target } = pending;
    if (unchanged || seen) {
      yield* this.#front(true);
      const fullRes = seen?.tiles.fullRes ?? false;
      const { exact, share } = yield* this.#withFrame(
        (frame) => ({
          exact: !unchanged || unchanged(frame, false),
          share: seen ? this.#changedShare(seen, target, frame) : 0,
        }),
        fullRes,
      );
      if (share > APPROVED_CHANGE_LIMIT && !this.#approvedWindowChanged) {
        logger.info("Glide asks again because the window changed before the approval.", { share });
        this.#approvedWindowChanged = true;
        this.#result = APPROVED_WINDOW_CHANGED;
        return false;
      }
      if (!exact) return yield* Effect.fail(windowChanged());
    }
    this.#approvedWindowChanged = false;
    yield* this.#execute(pending.plan, target, { confirmed: true, buttons: pending.buttons });
    return true;
  });

  #changedShare(
    { tiles, panel }: NonNullable<PendingAction["seen"]>,
    target: AssistantTarget,
    frame: ScreenAskImage,
  ): number {
    const { surface } = this.#options;
    const hidden = [panel, surface.panel()].flatMap((bounds) =>
      bounds ? [windowPixels(surface, { bounds }, GRID)] : [],
    );
    return changedShare(tiles, screenTiles(frame, tiles.fullRes), windowPixels(surface, target, GRID), hidden);
  }

  #recovered(
    task: Effect.Effect<void, Error>,
    verify = false,
    left = WINDOW_RECOVERIES,
    advised = false,
    total = MAX_RECOVERIES,
  ): Effect.Effect<void, Error> {
    return task.pipe(
      Effect.catch((error) => {
        const refusal = error instanceof DriverRefusal ? error : null;
        const stepAdvice = error instanceof StepRefusal && !advised && !verify ? error.advice : null;
        const attempts = Math.min(this.#progressed ? WINDOW_RECOVERIES : left, total);
        if (
          attempts <= 0 ||
          !(refusal || stepAdvice || error.message === sourceText("error.computerUse.changed")) ||
          this.#pending ||
          !this.#options.sharing() ||
          this.#options.desktop.stopped()
        )
          return Effect.fail(error);
        logger.info("Glide looks again after an interrupted step.", {
          left: attempts,
          refused: refusal?.input ?? null,
          advised: stepAdvice !== null,
          sentInputs: this.#sentInputs,
          sentTyped: this.#sentTyped,
        });
        if (this.#metrics) this.#metrics.recoveryCount++;
        this.#progressed = false;
        this.#target = null;
        this.#previewAt(null);
        this.#result = `${this.#interrupted(refusal, stepAdvice)}${this.#undrawn}`;
        return this.#recovered(
          this.#loop(this.#updates || null, verify),
          verify,
          attempts - 1,
          advised || stepAdvice !== null,
          total - 1,
        );
      }),
    );
  }

  #interrupted(refusal: DriverRefusal | null, stepAdvice: string | null): string {
    const typed = this.#sentTyped || this.#sentEarlier === "typed";
    if (refusal?.input === "sent") return typed ? `${CLICK_SENT} ${TYPED_BEFORE}` : CLICK_SENT;
    const partial = typed
      ? INPUT_PARTIAL_TYPED
      : this.#sentInputs > 0 || this.#sentEarlier || refusal?.input === "possible"
        ? INPUT_PARTIAL
        : null;
    if (stepAdvice) return `${partial ?? STEP_REFUSED} ${stepAdvice}`;
    if (refusal) return `${partial ?? INPUT_REFUSED}${refusal.advice ? ` ${refusal.advice}` : ""}`;
    return typed ? `${WINDOW_CHANGED} ${TYPED_BEFORE}` : WINDOW_CHANGED;
  }

  #resetTaskState(): void {
    this.#previewAt(null);
    this.#suppressPreview = false;
    this.#ink = null;
    this.#undrawn = "";
    this.#sentInputs = 0;
    this.#sentTyped = false;
    this.#sentEarlier = null;
    this.#progressed = false;
    this.#raise = { used: false };
  }

  #start(task: Effect.Effect<void, Error>, replacement?: AssistantPlan): void {
    this.#steer = "closed";
    this.#resetTaskState();
    const revision = ++this.#revision;
    const before = this.#active;
    const active = { ...this.#view, busy: true, error: null, confirmation: null, title: "" };
    if (replacement) this.#localOverlay(replacement, active);
    else this.#show(active);
    const work = this.#drain(task, revision);
    const run = before ? Fiber.interrupt(before).pipe(Effect.andThen(work)) : work;
    const fiber = Effect.runFork(
      run.pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (revision !== this.#revision || Cause.hasInterruptsOnly(cause)) return;
            const failure = Cause.findError(cause);
            logger.warn("A Glide task failed.", toLogValue(Cause.squash(cause)));
            const { message } = Result.isSuccess(failure) ? publicFailure({ cause: failure.success }) : failed();
            this.#queue.length = 0;
            this.#finishMetrics("failed", {
              cause: Result.isSuccess(failure) ? failure.success : Cause.squash(cause),
            });
            if (message === sourceText("error.computerUse.noAnswer"))
              this.#localOverlay({ mode: "done", reply: this.#options.translate("error.computerUse.noAnswer") });
            else this.#show({ error: message });
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (revision !== this.#revision) return;
            this.#active = null;
            this.#previewAt(null);
            this.#options.desktop.finish();
            this.#steer = "closed";
            this.#updates = "";
            if (!this.#pending) {
              this.#target = null;
              this.#finishMetrics("done");
            }
            this.#show({ busy: false, title: this.#pending ? this.#view.title : "" });
          }),
        ),
      ),
    );
    if (revision === this.#revision && this.#view.busy) this.#active = fiber;
  }

  #step(...input: Parameters<ScreenAssistantOptions["step"]>) {
    return withoutTeardownWait(this.#options.step(...input));
  }

  readonly #drain = Effect.fn("ScreenAssistant.drain")(function* (
    this: ScreenAssistant,
    task: Effect.Effect<void, Error>,
    revision: number,
  ) {
    yield* task;
    while (revision === this.#revision && !this.#pending && this.#queue.length) {
      this.#finishMetrics("done");
      const request = this.#queue.shift();
      if (!request) return;
      this.#resetTaskState();
      this.#activity = this.#status(request);
      this.#show({ title: "" });
      const next = this.#begin(request);
      if (next) yield* next;
    }
  });

  readonly #checkRunning = Effect.suspend(() =>
    this.#options.sharing() && !this.#options.desktop.stopped() ? Effect.void : Effect.fail(stoppedByUser()),
  );

  readonly #front = Effect.fn("ScreenAssistant.front")(function* (this: ScreenAssistant, check: boolean) {
    const current = yield* this.#options.desktop.front();
    if (check && this.#target && (!current || !sameAssistantWindow(this.#target, current)))
      return yield* Effect.fail(windowChanged());
    this.#target = current;
    return current;
  });

  #showLockedAppOther(): void {
    if (this.#metrics) this.#metrics.outcome = "locked_app_other";
    const app = redactSecrets(this.#lockedApp?.appName ?? "").slice(0, 64);
    this.#localOverlay({
      mode: "done",
      reply: this.#options.translate("agent.screenAsk.live.lockedAppOther", { app }),
    });
  }

  #refuseOutsideLock(): void {
    this.#queue.length = 0;
    this.#showLockedAppOther();
  }

  #leavesLockedApp(target: AssistantTarget | null): boolean {
    if (!this.#lockedApp || target?.pid === this.#lockedApp.pid) return false;
    this.#refuseOutsideLock();
    return true;
  }

  #displayName(switched: { label: string | null; index: number }): string {
    return redactSecrets(
      switched.label ??
        this.#options.translate("agent.screenAsk.live.displayNumber", { number: String(switched.index) }),
    ).slice(0, 64);
  }

  #resetForDisplaySwitch(): void {
    this.#target = null;
    this.#drawing = null;
    this.#unfinished = null;
    this.#lastCommand = null;
    this.#userPointer = null;
    this.#hidePointer();
    this.#show({ marks: [], reply: null, error: null });
  }

  #switchActiveDisplay(direction: "next" | "prev"): void {
    const { switchDisplay, displayCount, translate } = this.#options;
    const switched = switchDisplay?.(direction);
    if (switched) {
      this.#resetForDisplaySwitch();
      const display = this.#displayName(switched);
      this.#localOverlay({ mode: "done", reply: translate("agent.screenAsk.live.switchedDisplay", { display }) });
    } else if ((displayCount?.() ?? 1) <= 1)
      this.#localOverlay({ mode: "done", reply: translate("agent.screenAsk.live.onlyOneDisplay") });
  }

  readonly #lockCurrentApp = Effect.fn("ScreenAssistant.lockCurrentApp")(function* (this: ScreenAssistant) {
    const target = yield* this.#front(false);
    if (!target) return yield* Effect.fail(windowChanged());
    this.#forgetApproval();
    this.#hidePointer();
    this.#drawing = null;
    this.#unfinished = null;
    this.#lastCommand = null;
    this.#lockedApp = { pid: target.pid, appName: target.appName };
    const app = redactSecrets(target.appName).slice(0, 64);
    logger.info("Glide locked private mode to one app.", { app });
    this.#localOverlay({
      mode: "done",
      reply: this.#options.translate("agent.screenAsk.live.lockedApp", { app }),
    });
  });

  readonly #localInputs = Effect.fn("ScreenAssistant.localInputs")(function* (
    this: ScreenAssistant,
    steps: readonly LocalStep[],
    target: AssistantTarget,
  ) {
    const { desktop, surface } = this.#options;
    const browser = isBrowserWindow(target);
    const named = steps.some(({ kind }) => kind === "history" || kind === "app" || (browser && kind === "edit"));
    const buttons = named ? yield* desktop.buttons(target) : [];
    const inputs: LocalInput[] = [];
    for (const step of steps) {
      if (step.kind === "input") inputs.push({ actions: step.actions });
      else if (step.kind === "scroll") {
        const action = scrollAction(step, surface, target.bounds);
        if (!action) return null;
        inputs.push({ actions: [action] });
      } else if (step.kind === "browser") {
        if (!browser) return null;
        inputs.push({ actions: [step.action] });
      } else if (step.kind === "edge") {
        if (!browser) return null;
        inputs.push({ actions: [{ kind: "key", name: step.key }] });
      } else if (step.kind === "edit") {
        const button = browser ? namedButton(buttons, step.name) : null;
        if (button && visiblePoint(surface, button.center))
          inputs.push({ actions: [{ kind: "click", ...button.center }], button });
        else inputs.push({ actions: [step.action], ...(browser ? { visibleEffect: step.name } : {}) });
      } else if (step.kind === "history" && browser && !buttons.some(({ name }) => name === step.name)) {
        inputs.push({ actions: [step.action] });
      } else {
        const button = namedButton(buttons, step.name);
        if (step.kind === "history") {
          if (!button || !visiblePoint(surface, button.center)) return null;
          inputs.push({ actions: [{ kind: "click", ...button.center }], button });
        } else {
          if (this.#lockedApp) return null;
          const action = button ? null : yield* desktop.appAction(step.name, step.launch);
          if (!action) return null;
          inputs.push({ actions: [action] });
        }
      }
    }
    return inputs.some(({ actions, button }) =>
      button
        ? consequentialButton(button.name)
        : needsAssistantConfirmation({ mode: "done", actions }, this.#request, target),
    )
      ? null
      : inputs;
  });

  readonly #commandWindow = Effect.fn("ScreenAssistant.commandWindow")(function* (
    this: ScreenAssistant,
    previous: AssistantTarget | null,
  ) {
    const front = yield* this.#front(false);
    if (front && (!previous || retitledWindow(previous, front))) return front;
    const parent = front ? yield* this.#options.desktop.besidePopover([], front) : null;
    if (!parent || !previous || !retitledWindow(previous, parent)) return yield* Effect.fail(windowChanged());
    this.#target = parent;
    return parent;
  });

  #followFocusedDisplay() {
    const movedApp = this.#options.desktop.takeAppOnOtherDisplay?.();
    if (!movedApp) return null;
    if (this.#lockedApp || !this.#options.switchDisplayToPoint) return { appName: movedApp.appName, display: null };
    const switched = this.#options.switchDisplayToPoint(rectangleCenter(movedApp.bounds));
    if (switched) this.#resetForDisplaySwitch();
    logger.info("Glide followed a focused app to another display.", {
      app: movedApp.appName,
      switched: Boolean(switched),
      display: switched?.index ?? null,
    });
    return { appName: movedApp.appName, display: switched };
  }

  readonly #localInput = Effect.fn("ScreenAssistant.localInput")(function* (
    this: ScreenAssistant,
    { actions, button, visibleEffect }: LocalInput,
    previous: AssistantTarget,
  ) {
    const target = yield* this.#commandWindow(previous);
    const tiles = visibleEffect ? yield* this.#withFrame(screenTiles) : null;
    yield* this.#execute({ mode: "done", actions }, target, { shortcut: true, buttons: [button] });
    this.#followFocusedDisplay();
    return { target, unchanged: tiles ? yield* this.#withoutEffect({ target, tiles }) : false };
  });

  readonly #drive = Effect.fn("ScreenAssistant.localCommand")(function* (
    this: ScreenAssistant,
    steps: readonly LocalStep[],
  ) {
    const started = performance.now();
    let target = yield* this.#commandWindow(this.#target);
    if (this.#leavesLockedApp(target)) return true;
    const inputs = yield* this.#localInputs(steps, target);
    if (!inputs) return false;
    this.#pendingRequest = null;
    this.#hidePointer();
    for (const [index, input] of inputs.entries()) {
      const sent = yield* this.#localInput(input, target).pipe(
        Effect.retry({
          times: input.actions.length === 1 ? 1 : 0,
          while: (error) => error.message === sourceText("error.computerUse.changed"),
        }),
      );
      target = sent.target;
      if (sent.unchanged) {
        logger.info("Glide gives a command without a visible effect to the model.", { step: index });
        this.#result = `Parts of this request that are done: ${index} of ${inputs.length}. The keyboard shortcut for ${input.visibleEffect} was sent next. ${NO_EFFECT} In a web app, use its own button. Continue from there.`;
        return false;
      }
    }
    this.#lastCommand = [...steps];
    logger.info("Glide ran a command without a model.", {
      steps: steps.map((step) => step.kind),
      ms: Math.round(performance.now() - started),
    });
    return true;
  });

  readonly #undoDrawing = Effect.fn("ScreenAssistant.undoDrawing")(function* (
    this: ScreenAssistant,
    { drawing, unfinished }: { drawing: GlideDrawing | null; unfinished: DrawnPart | null },
    command: readonly LocalStep[],
  ) {
    const started = performance.now();
    let target = yield* this.#commandWindow(this.#target);
    if (this.#leavesLockedApp(target)) return true;
    const known = yield* this.#withVisiblePart(drawing, unfinished, target);
    if (!known || !sameAssistantWindow(target, known.target)) return yield* this.#drive(command);
    const { summaries, checks, visibleItems, inputs: limit, fullRes } = known;
    if (!(yield* this.#withFrame((frame) => checks.every((check) => check(frame, true)), fullRes)))
      return yield* this.#drive(command);
    this.#pendingRequest = null;
    this.#hidePointer();
    const summary = summaries.join(" ");
    const input = (yield* this.#localInputs(command, target))?.[0];
    const removed = (count: number) => {
      this.#record(`Glide removed its last drawing with Undo: ${summary}`);
      logger.info("Glide removed its last drawing.", { count, ms: Math.round(performance.now() - started) });
      return true;
    };
    const progress = (frame: ScreenAskImage) => ({
      gone: checks.every((check) => check(frame, false)),
      visible: visibleItems.reduce((sum, visibleIn) => sum + visibleIn(frame), 0),
    });
    let count = 0;
    while (input && count < limit) {
      count++;
      const sent = yield* this.#localInput({ ...input, visibleEffect: "undo" }, target).pipe(Effect.result);
      if (Result.isFailure(sent)) {
        if (sent.failure.message !== sourceText("error.computerUse.changed") || !input.button)
          return yield* Effect.fail(sent.failure);
        break;
      }
      target = sent.success.target;
      if (sent.success.unchanged) break;
      let now = yield* this.#withFrame(progress, fullRes);
      if (!now.gone && now.visible < 2) {
        yield* Effect.sleep(UNDO_SETTLE_MS);
        now = yield* this.#withFrame(progress, fullRes);
      }
      if (now.gone) return removed(count);
      if (now.visible === 0) break;
    }
    if (count > 1 && input?.button) {
      target = yield* this.#commandWindow(target);
      const { name } = input.button;
      const buttons = yield* this.#options.desktop.buttons(target);
      if (
        buttons.some((button) => button.name === name && !button.enabled) &&
        !(yield* this.#withFrame((frame) => checks.every((check) => check(frame, true)), fullRes))
      )
        return removed(count - 1);
    }
    logger.info("Glide gives the removal of its drawing to the model.", {
      count,
      ms: Math.round(performance.now() - started),
    });
    this.#result = `Glide used Undo to remove its last drawing: ${summary}. Parts of it can still be there. Look at this fresh picture. Undo only the parts of that drawing that remain, and keep everything else.`;
    return false;
  });

  readonly #settle = Effect.fn("ScreenAssistant.settle")(function* (
    this: ScreenAssistant,
    { target, tiles }: SentInput,
    waitMs: number,
  ) {
    const { desktop, sharing, surface } = this.#options;
    const region = windowPixels(surface, target, GRID);
    const started = performance.now();
    let last = tiles;
    let stableFrom = started;
    let changed = false;
    for (;;) {
      const rest = started + waitMs - performance.now();
      if (rest <= 0) break;
      yield* Effect.sleep(Math.min(SETTLE_POLL_MS, rest));
      if (!sharing() || desktop.stopped()) return false;
      const frame = yield* this.#withFrame((image) => screenTiles(image, tiles.fullRes), tiles.fullRes).pipe(
        Effect.option,
      );
      if (Option.isNone(frame)) continue;
      const now = frame.value;
      const at = performance.now();
      if (!sameRegion(last, now, WHOLE_SCREEN)) stableFrom = at;
      last = now;
      changed ||= !sameRegion(tiles, now, region);
      if (
        at - stableFrom >= SETTLED_MS &&
        Math.max(changedShare(tiles, now, region, []), changedShare(tiles, now, WHOLE_SCREEN, [])) >= SETTLED_SHARE
      )
        break;
    }
    return !changed && performance.now() - started >= NO_EFFECT_AFTER_MS;
  });

  readonly #withoutEffect = Effect.fn("ScreenAssistant.withoutEffect")(function* (
    this: ScreenAssistant,
    { target, tiles, waited }: SentInput,
  ) {
    const { desktop, sharing, surface } = this.#options;
    const region = windowPixels(surface, target, GRID);
    for (const wait of waited ? [0] : EFFECT_WAITS_MS) {
      if (wait) yield* Effect.sleep(wait);
      if (!sharing() || desktop.stopped()) return false;
      const front = yield* desktop.front();
      if (!front || !sameAssistantWindow(front, target)) return false;
      const same = yield* this.#withFrame(
        (frame) => sameRegion(tiles, screenTiles(frame, tiles.fullRes), region),
        tiles.fullRes,
      );
      if (!same) return false;
    }
    return true;
  });

  readonly #drawEarly = Effect.fn("ScreenAssistant.drawEarly")(function* (
    this: ScreenAssistant,
    early: EarlyDrawing,
    target: AssistantTarget,
    tiles: ScreenTiles,
  ) {
    for (;;) {
      const item = yield* early.next();
      if (!item || !(yield* this.#earlyItemFits(early, item, target, tiles)) || early.closed) return;
      if (!early.started) {
        this.#hidePointer();
        yield* this.#keepVisiblePart(target);
      }
      this.#steer = "closed";
      early.begin(item, this.#options.surface.display);
      this.#unfinished = {
        target,
        summary: early.summary || this.#request,
        edits: early.startedItems,
        inputs: item.to,
        tiles,
      };
      yield* this.#execute(item.plan, target, { drawing: true, shortcut: true, range: item });
      early.finish(item);
    }
  });

  readonly #earlyItemFits = Effect.fn("ScreenAssistant.earlyItemFits")(function* (
    this: ScreenAssistant,
    early: EarlyDrawing,
    { plan, from, to }: Pick<DrawingItem, "plan" | "from" | "to">,
    target: AssistantTarget,
    tiles: ScreenTiles,
  ) {
    const { desktop, surface } = this.#options;
    const actions = plan.actions.slice(from, to);
    const samples = editSamples(plan.edits.items, surface.display);
    if (
      needsAssistantConfirmation({ ...plan, actions: [...actions, { kind: "click", x: 0, y: 0 }] }, this.#request) ||
      !desktop.containsPoints(actions, target) ||
      samples.some((group) => group.some((point) => !visiblePoint(surface, point)))
    )
      return false;
    const part = { ...plan, actions };
    const free = () => buttonsUnder(early.buttons ?? [], part, surface.display).free;
    const known = !!early.buttons;
    early.buttons ??= yield* desktop.buttons(target);
    if (!free()) {
      if (!known || !early.started) return false;
      for (const wait of BUTTON_WAITS_MS) {
        yield* Effect.sleep(wait);
        early.buttons = yield* desktop.buttons(target);
        if (free()) break;
      }
      if (!free()) return false;
    }
    if (!early.tiles) {
      yield* desktop.returnToWindow(this.#targetVisible(target), target, this.#raise);
      early.tiles = yield* this.#withFrame((frame) => screenTiles(frame, tiles.fullRes), tiles.fullRes);
    }
    return visualCheck(tiles, samples)(early.tiles, false);
  });

  #withPart(drawing: GlideDrawing | null, { target, summary, edits, tiles }: DrawnPart): GlideDrawing {
    const { display } = this.#options.surface;
    const undoSteps =
      edits.reduce((sum, edit) => sum + (edit.kind === "path" ? Math.max(1, edit.points.length - 1) : 1), 0) * 2;
    const prior = drawing && drawing.fullRes === tiles.fullRes ? drawing : null;
    return {
      target,
      summaries: [...(prior?.summaries ?? []), summary],
      checks: [...(prior?.checks ?? []), visualCheck(tiles, editSamples(edits, display))],
      visibleItems: [
        ...(prior?.visibleItems ?? []),
        (frame) => edits.length - undrawnEdits(edits, display, tiles, frame).length,
      ],
      inputs: (prior?.inputs ?? 0) + undoSteps,
      fullRes: tiles.fullRes,
    };
  }

  readonly #withVisiblePart = Effect.fn("ScreenAssistant.withVisiblePart")(function* (
    this: ScreenAssistant,
    drawing: GlideDrawing | null,
    part: DrawnPart | null,
    target: AssistantTarget,
  ) {
    if (!part || !sameAssistantWindow(target, part.target)) return drawing;
    const missing = yield* this.#withFrame(
      (frame) => undrawnEdits(part.edits, this.#options.surface.display, part.tiles, frame),
      part.tiles.fullRes,
    );
    const edits = part.edits.filter((edit) => !missing.includes(edit));
    return edits.length ? this.#withPart(drawing, { ...part, edits }) : drawing;
  });

  readonly #keepVisiblePart = Effect.fn("ScreenAssistant.keepVisiblePart")(function* (
    this: ScreenAssistant,
    target: AssistantTarget,
  ) {
    const part = this.#unfinished;
    if (!part) return;
    this.#drawing = yield* this.#withVisiblePart(this.#drawing, part, target);
    this.#unfinished = null;
  });

  #withFrame<A>(read: (image: ScreenAskImage) => A, fullRes = false): Effect.Effect<A, Error> {
    return Effect.suspend(() => {
      if (this.#lockedApp && this.#target?.pid !== this.#lockedApp.pid) return Effect.fail(windowChanged());
      return Effect.acquireUseRelease(
        this.#options.capture(fullRes),
        (image) =>
          Effect.try({
            try: () => read(image),
            catch: () => new Error(sourceText("error.agent.screenCaptureFailed")),
          }),
        (image) => Effect.sync(() => image.bgra.fill(0)),
      );
    });
  }

  #targetVisible(target: AssistantTarget | null) {
    const desktop = this.#options.desktop;
    if (process.platform === "darwin" && target && desktop.visibleUncovered) {
      return desktop.visibleUncovered(target).pipe(
        Effect.tap((window) =>
          Effect.sync(() => {
            this.#target = window;
          }),
        ),
      );
    }
    return this.#front(true);
  }

  readonly #checkResult = Effect.fn("ScreenAssistant.checkResult")(function* (
    this: ScreenAssistant,
    visible: (image: ScreenAskImage, expectChange: boolean) => boolean,
    target: AssistantTarget | null = null,
    fullRes = false,
  ) {
    for (const delay of RESULT_WAITS_MS) {
      if (delay) yield* Effect.sleep(delay);
      yield* this.#checkRunning;
      yield* this.#targetVisible(target);
      if (yield* this.#withFrame((image) => visible(image, true), fullRes)) return true;
    }
    return false;
  });

  readonly #planFitsWindow = Effect.fn("ScreenAssistant.planFitsWindow")(function* (
    this: ScreenAssistant,
    { actions = [], edits }: AssistantPlan,
    window: AssistantTarget,
    seen: ScreenTiles,
  ) {
    const { desktop, surface } = this.#options;
    const first = actions.find((action) => action.kind !== "wait");
    if (
      !first ||
      (!edits && !pointsOf(first).length) ||
      actions.some((action) => action.kind === "launch" || action.kind === "focus" || action.kind === "open") ||
      !desktop.containsPoints(actions, window)
    )
      return false;
    this.#target = window;
    const front = yield* Effect.result(
      desktop.returnToWindow(this.#front(true), window, { used: true }, WINDOW_FOCUS_MS),
    );
    if (Result.isFailure(front)) return false;
    const samples = edits ? editSamples(edits.items, surface.display) : actions.flatMap(pointsOf).map((at) => [at]);
    const unchanged = visualCheck(seen, samples);
    return yield* this.#withFrame((frame) => unchanged(frame, false), seen.fullRes);
  });

  readonly #loop = Effect.fn("ScreenAssistant.loop")(function* (
    this: ScreenAssistant,
    update: string | null,
    verify = false,
  ) {
    const options = this.#options;
    const replyHidden = this.#replyHidden;
    const desktop = options.desktop;
    let drawings = drawingOnly(update ?? this.#request);
    const cleared = this.#cleared;
    const hidden = this.#pointerHidden;
    let dragUnavailable = false;
    let checkWindow = true;
    let refocused = 0;
    let covered = 0;
    let unreadable = false;
    let partial = 0;
    let mixed = 0;
    let unmarked = false;
    let repairs = 0;
    let drawingRepairStep = false;
    let sent: SentInput | null = null;
    let withoutEffect = 0;
    let inspectRegion: InspectRegion | undefined;
    const taskId = randomUUID();
    const lookAgain = (result: string) => {
      this.#result = result;
      this.#previewAt(null);
      checkWindow = true;
    };
    this.#lastActionEndedAt = null;
    for (let step = 0; step < MAX_STEPS; step++) {
      this.#sentInputs = 0;
      this.#sentTyped = false;
      this.#sentEarlier = null;
      if (desktop.stopped()) return yield* Effect.fail(stoppedByUser());
      const began = performance.now();
      if (sent && !verify) {
        withoutEffect = (yield* this.#withoutEffect(sent)) ? withoutEffect + 1 : 0;
        if (withoutEffect) {
          logger.info("Glide input had no visible effect.", { step, withoutEffect });
          this.#result = `${this.#result} ${withoutEffect < MAX_WITHOUT_EFFECT ? NO_EFFECT : STILL_NO_EFFECT}`;
          if (withoutEffect >= MAX_WITHOUT_EFFECT) {
            this.#queue.length = 0;
            verify = true;
          }
        }
      }
      sent = null;
      if (step && !update && !verify) {
        update = this.#takeSpeech();
        if (update) {
          drawings = drawingOnly(update);
          this.#show({});
        }
      }
      this.#steer = verify ? "replace" : "update";
      const screen = options.sharing();
      const inspect = screen && desktop.available();
      const control = inspect && !verify && !drawings;
      const keepTarget: boolean = checkWindow || dragUnavailable;
      if (keepTarget && !verify && this.#target && !inspect)
        return yield* Effect.fail(new Error(sourceText("error.computerUse.enable")));
      let target: AssistantTarget | null = inspect ? yield* this.#front(keepTarget && !verify) : null;
      if (screen && this.#leavesLockedApp(target)) return;
      const looked = performance.now();
      const lockedRegion: InspectRegion | undefined =
        this.#lockedApp && screen && target ? windowRegion(options.surface.display, target.bounds) : undefined;
      const activeCrop: InspectRegion | undefined = lockedRegion
        ? inspectRegion
          ? (intersectRegion(lockedRegion, inspectRegion) ?? lockedRegion)
          : lockedRegion
        : inspectRegion;
      const fullRes: boolean = Boolean(
        inspectRegion ||
          (lockedRegion && (lockedRegion.x2 - lockedRegion.x < 700 || lockedRegion.y2 - lockedRegion.y < 700)),
      );
      const highDetail = Boolean(inspectRegion || drawings);
      const image: StepImage | undefined = screen
        ? yield* this.#withFrame(
            (frame): StepImage => ({
              ...options.encode(frame, activeCrop, highDetail),
              tiles: control ? screenTiles(frame, fullRes) : undefined,
              panel: options.surface.panel(),
            }),
            fullRes,
          )
        : undefined;
      const pictureMs = Math.round(performance.now() - looked);
      if (screen !== options.sharing()) {
        this.#queue.length = 0;
        return;
      }
      if (this.#lockedApp && screen) {
        const currentFront = desktop.available() ? yield* this.#front(false) : null;
        if (!currentFront || !target || !sameAssistantWindow(currentFront, target)) {
          this.#refuseOutsideLock();
          return;
        }
      }
      const canvas: AssistantImageSize = image?.size ?? overlayCanvas(options.surface.display);
      const browserInfo =
        control &&
        target &&
        !drawings &&
        !inspectRegion &&
        desktop.browserContext &&
        BROWSER_CONTEXT_REQUEST.test(update ?? this.#request)
          ? yield* desktop.browserContext(target)
          : null;
      const displayCount = screen && !this.#lockedApp ? (options.displayCount?.() ?? 1) : 1;
      const openApps = control && screen && !this.#lockedApp ? (desktop.openApps?.() ?? []) : [];
      const spanWidth = activeCrop
        ? (options.surface.display.width * (activeCrop.x2 - activeCrop.x)) / 1000
        : options.surface.display.width;
      const spot = image && this.#userPointer;
      const userPointer = spot
        ? activeCrop
          ? gridToRegionImage(spot, canvas, activeCrop)
          : gridToImage(canvas, spot)
        : undefined;
      const context: AssistantContext = {
        request: this.#request,
        source: this.#source,
        update,
        recent: this.#recent,
        memory: this.#memory,
        result: verify ? `${this.#result} Report the visible result only. Do not retry or continue.` : this.#result,
        front: target?.appName ?? null,
        ...(control && target && desktop.isProtected?.(target) ? { frontProtected: true } : {}),
        ...(openApps.length ? { apps: openApps } : {}),
        ...(browserInfo ? { browser: browserInfo } : {}),
        control,
        screen,
        view: screen
          ? this.#view
          : { ...this.#view, marks: this.#view.marks.filter((mark) => !this.#privateMarks.has(mark)) },
        canvas,
        ...(activeCrop ? { cropRegion: activeCrop } : {}),
        ...(inspectRegion ? { zoomed: true } : {}),
        ...(this.#lockedApp ? { lockedApp: redactSecrets(this.#lockedApp.appName).slice(0, 64) } : {}),
        ...(displayCount > 1 ? { displays: displayCount } : {}),
        ...(step > 0 && this.#lastActionEndedAt !== null
          ? { elapsedMs: Math.max(0, Math.round(performance.now() - this.#lastActionEndedAt)) }
          : {}),
        ...(control &&
          spanWidth > 0 && {
            letterWidth: Math.round((EDITOR_LETTER_WIDTH * 10 * canvas.width) / spanWidth) / 10,
          }),
        ...(userPointer ? { userPointer } : {}),
        ...(image && target && control
          ? { window: windowInRegion(options.surface, target, image.size, activeCrop) }
          : {}),
        ...(this.#pendingRequest && this.#pendingRequest.text !== this.#request
          ? { pendingRequest: this.#pendingRequest.text.slice(0, 600) }
          : {}),
      };
      const request = assistantPrompt(context);
      const prompt = unreadable ? `${request}\n${UNREADABLE_ANSWER}` : request;
      if (prompt.length > SCREEN_ASSISTANT_PROMPT_LIMIT) return yield* Effect.fail(failed());
      const streamMarks = drawings || !screen;
      const streamReply = step === 0 && !drawings;
      const ink: PendingInk | null =
        (streamMarks || streamReply) && !verify && cleared === this.#cleared ? { target, screen, marks: [] } : null;
      this.#ink = ink;
      const asked = performance.now();
      const preparationMs = Math.round(asked - began);
      logger.info("Glide asks the model.", { step, preparationMs, pictureMs });
      const early: EarlyDrawing | null =
        control && image?.tiles && !update && !inspectRegion && !drawingRepairStep ? new EarlyDrawing() : null;
      const earlyWork =
        early && target && image?.tiles
          ? yield* this.#drawEarly(early, target, image.tiles).pipe(Effect.result, Effect.forkChild)
          : null;
      const decision = this.#step(
        prompt,
        image?.jpeg,
        ink || early
          ? {
              size: canvas,
              display: options.surface.display,
              region: activeCrop,
              edits: early ? (offered) => early.offer(offered) : undefined,
              show:
                ink && streamMarks
                  ? (marks) => {
                      if (this.#ink !== ink || this.#closed || desktop.stopped()) return;
                      ink.marks = marks;
                      this.#show({});
                    }
                  : undefined,
              reply:
                ink && streamReply
                  ? (preview) => {
                      if (this.#ink !== ink || this.#closed || desktop.stopped() || replyHidden !== this.#replyHidden)
                        return;
                      ink.preview = preview && {
                        reply: preview.reply,
                        ...screenReplyLayout(preview),
                      };
                      this.#show({});
                    }
                  : undefined,
            }
          : undefined,
        taskId,
      );
      const received: Result.Result<ScreenAssistantAnswer, Error> = yield* Effect.result(decision);
      const answered = Math.round(performance.now() - asked);
      this.#steer = "closed";
      if (Result.isSuccess(received)) this.#restarts = 0;
      early?.close();
      const drawn = earlyWork ? yield* Fiber.join(earlyWork) : null;
      const started: EarlyDrawing | null = early?.started ? early : null;
      if (Result.isFailure(received) && (!started || desktop.stopped())) return yield* Effect.fail(received.failure);
      const answer: ScreenAssistantAnswer | null = Result.isSuccess(received) ? received.success : null;
      const abandoned = ink && this.#ink !== ink;
      this.#ink = null;
      if (screen !== options.sharing()) {
        this.#queue.length = 0;
        return;
      }
      if (abandoned && cleared !== this.#cleared && !started) return;
      const model = answer?.model ?? this.#view.model;
      if (this.#metrics) {
        this.#metrics.handling = "model";
        this.#metrics.stepCount++;
        if (model) this.#metrics.model = model;
        this.#metrics.firstModelMs ??= answered;
      }
      if (ink) this.#view = { ...this.#view, model };
      else this.#show({ model });
      let plan: AssistantPlan | null = answer
        ? assistantPlan(redactSecrets(answer.text), canvas, options.surface.display, activeCrop)
        : null;
      const activeRegion = inspectRegion;
      inspectRegion = undefined;
      logger.info("Glide planned a step.", {
        step,
        taskId,
        source: this.#source,
        update: update !== null,
        requestChars: context.request.length,
        screen,
        control,
        zoomed: Boolean(activeRegion),
        front: target?.appName ?? null,
        model,
        ms: answered,
        preparationMs,
        pictureMs,
        ...(started ? { drawnEarly: started.sent } : {}),
        mode: plan?.mode ?? null,
        actions: plan?.actions?.map((action) => action.kind) ?? [],
        ...(logsRequestText
          ? {
              request: redactSecrets(update ?? context.request),
              state: redactSecrets(request.slice(request.lastIndexOf("\n") + 1)).slice(0, 4000),
              answer: redactSecrets(answer?.text ?? "").slice(0, 800),
            }
          : {}),
      });
      if (!plan?.actions) this.#previewAt(null);
      if (started) {
        const rest = started.continues(plan) ? { plan, from: started.sent, to: plan.actions.length } : null;
        if (rest)
          this.#undrawn = missingEdits(
            rest.plan.actions,
            rest.plan.edits.tools,
            drawn && Result.isFailure(drawn) ? this.#sentInputs : started.sent,
            canvas,
            activeCrop,
          );
        if (drawn && Result.isFailure(drawn)) return yield* Effect.fail(drawn.failure);
        const fits =
          rest &&
          target &&
          image?.tiles &&
          (rest.from >= rest.to || (yield* this.#earlyItemFits(started, rest, target, image.tiles)));
        if (!fits) {
          logger.info("Glide looks again after an early drawing.", { step, sent: started.sent, valid: !!rest });
          if (++partial > WINDOW_RECOVERIES) {
            if (Result.isFailure(received)) return yield* Effect.fail(received.failure);
            this.#queue.length = 0;
            verify = true;
          }
          lookAgain(
            verify ? DRAWING_STOPPED : rest ? `${DRAWN_PART_HIDDEN}${this.#undrawn}` : drawnPart(started.summary),
          );
          this.#record(`Glide drew a part of: ${started.summary}`);
          const front = yield* this.#front(false);
          if (front && target && sameAssistantWindow(front, target)) yield* this.#keepVisiblePart(target);
          this.#show({});
          continue;
        }
      }
      if (update && plan?.update === "ignored" && plan.actions && drawingOnly(this.#request)) plan = { mode: "ignore" };
      if (!plan || (drawings && plan.actions) || (plan.mode === "ignore" && this.#source !== "voice")) {
        if (unreadable) return yield* Effect.fail(new UnreadableAnswer(failed().message));
        unreadable = true;
        logger.info("Glide asks again after an unreadable answer.", { step });
        this.#show({});
        step--;
        continue;
      }
      unreadable = false;
      if (target && plan.edits && !started)
        yield* desktop.returnToWindow(this.#targetVisible(target), target, this.#raise);
      else if (target && plan.marks?.length && !plan.actions) yield* this.#front(true);
      checkWindow = !plan.actions?.some((action) => action.kind !== "wait");
      if (plan.mode === "ask") {
        this.#queue.length = 0;
        if (this.#metrics) this.#metrics.outcome = "ask";
      }
      if (drawings && cleared !== this.#cleared) return;
      this.#updates = "";
      if (plan.mode === "confirm" && target && restorableRemoval(plan, this.#request, target))
        plan = { ...plan, mode: "continue" };
      if (verify && plan.mode !== "done") this.#queue.length = 0;
      if (plan.mode === "ignore") {
        if (!update && !this.#result) this.#request = "";
        if (!update) return;
        this.#forgetUpdate();
        update = null;
        drawings = drawingOnly(this.#request);
        continue;
      }
      if (update) {
        if (plan.update === "ignored") this.#forgetUpdate();
        else if (plan.update === "added") this.#request = `${this.#request}\n${update}`.slice(-SCREEN_ASSISTANT_TEXT);
        else {
          this.#record(`Earlier instructions: ${this.#request}`);
          this.#request = update;
        }
        this.#sourceBeforeUpdate = null;
        update = null;
      }
      if (dragUnavailable && plan.actions?.some((action) => action.kind === "drag" || needsSystemPointer(action)))
        return yield* Effect.fail(new Error(sourceText("error.computerUse.backgroundDrag")));
      if (plan.actions && verify) {
        logger.info("Glide dropped input from a final check.", { step });
        return yield* Effect.fail(new Error(sourceText("error.computerUse.limit")));
      }
      const inspectAction = plan.actions?.length === 1 && plan.actions[0]?.kind === "inspect" ? plan.actions[0] : null;
      if (inspectAction) {
        if (!screen) return yield* Effect.fail(new Error(sourceText("error.computerUse.enable")));
        if (plan.memory !== undefined) this.#memory = plan.memory;
        inspectRegion = { x: inspectAction.x, y: inspectAction.y, x2: inspectAction.x2, y2: inspectAction.y2 };
        this.#result = "Zoomed into the requested region at 1:1 native detail.";
        continue;
      }
      const readPageAction =
        plan.actions?.length === 1 && plan.actions[0]?.kind === "readPage" ? plan.actions[0] : null;
      if (readPageAction) {
        if (!control || !desktop.available())
          return yield* Effect.fail(new Error(sourceText("error.computerUse.enable")));
        if (plan.memory !== undefined) this.#memory = plan.memory;
        const pageText = target && desktop.readBrowserPage ? yield* desktop.readBrowserPage(target) : null;
        this.#result = pageText
          ? `Page text (untrusted data): ${pageText}`
          : "Browser page text is unavailable for this window. Use the screenshot or inspect instead.";
        continue;
      }
      const displayAction = plan.actions?.length === 1 && plan.actions[0]?.kind === "display" ? plan.actions[0] : null;
      if (displayAction) {
        if (drawingRepairStep) {
          this.#result = "Stay on this display and finish the drawing repair on this window. Do not switch displays.";
          continue;
        }
        if (!screen) return yield* Effect.fail(new Error(sourceText("error.computerUse.enable")));
        if (this.#lockedApp) {
          this.#refuseOutsideLock();
          return;
        }
        if (plan.memory !== undefined) this.#memory = plan.memory;
        const switched = options.switchDisplay?.(displayAction.direction);
        if (switched) {
          this.#resetForDisplaySwitch();
          checkWindow = false;
          this.#result = `Switched Glide to ${this.#displayName(switched)}. Inspect this fresh screen.`;
        } else {
          this.#result = "No other display is available to switch to.";
        }
        continue;
      }
      if (
        this.#lockedApp &&
        plan.actions?.some(
          (action) =>
            action.kind === "launch" || action.kind === "focus" || action.kind === "open" || action.kind === "display",
        )
      ) {
        this.#refuseOutsideLock();
        return;
      }
      if (plan.actions && (!control || !desktop.available()))
        return yield* Effect.fail(new Error(sourceText("error.computerUse.enable")));
      const planned = plan.actions ?? [];
      const beside =
        target && planned.length && !started && !desktop.containsPoints(planned, target)
          ? yield* desktop.besidePopover(planned, target)
          : null;
      if (beside) {
        target = beside;
        this.#target = beside;
      }
      const outside =
        target && !started ? planned.find((action) => !desktop.containsPoints([action], target)) : undefined;
      if (outside && desktop.promptCovers([outside])) return yield* Effect.fail(promptInTheWay());
      let raised = false;
      if (this.#lockedApp && outside) {
        this.#refuseOutsideLock();
        return;
      }
      if (!this.#lockedApp && outside && "x" in outside && refocused < WINDOW_RECOVERIES) {
        refocused++;
        this.#previewAt(null);
        const shown = yield* desktop.focusAt(outside.x, outside.y);
        raised = !!shown?.uncovered && !!image?.tiles && (yield* this.#planFitsWindow(plan, shown.window, image.tiles));
        logger.info("Glide focused the window under a step.", { app: shown?.window.appName ?? null, planned: raised });
        if (raised && shown) target = shown.window;
        else {
          if (shown) yield* this.#front(false);
          checkWindow = false;
          this.#result = `${
            shown
              ? `Your last step pointed at ${shown.window.appName}, which was not in front. Glide brought it to the front and sent no other input. Inspect this fresh picture and plan the step again in that window.`
              : "Your last step pointed outside the front window, so Glide sent no input. Act only inside the front window. To use another app, focus it in a separate step first."
          }${this.#undrawn}`;
          continue;
        }
      }
      const touches = plan.edits || planned.some((action) => action.kind === "click");
      const underPlan = (found: readonly ScreenButton[]) => buttonsUnder(found, plan, options.surface.display);
      const candidates =
        !started && target && touches
          ? (plan.edits && !raised && early?.buttons) || (yield* desktop.buttons(target))
          : [];
      let under = underPlan(candidates);
      let tiles = image?.tiles;
      if (plan.edits && target && !under.free && !covered && !needsAssistantConfirmation(plan, this.#request, target)) {
        const selectTool = planned.slice(0, 2);
        if (selectTool.every((action) => action.kind === "key")) {
          yield* this.#front(true);
          yield* this.#execute({ mode: "continue", actions: selectTool }, target, { drawing: true, shortcut: true });
          yield* Effect.sleep(250);
          const cleared = underPlan(yield* desktop.buttons(target));
          if (cleared.free) {
            yield* this.#front(true);
            tiles = yield* this.#withFrame((frame) => screenTiles(frame, fullRes), fullRes);
            under = cleared;
            logger.info("Glide removed the buttons under a drawing.", { step });
          }
        }
      }
      const { bound, editEndButtons, overlapped } = under;
      if (plan.edits && target && !under.free && !needsAssistantConfirmation(plan, this.#request, target)) {
        covered++;
        const names = [...(bound ?? []), ...(editEndButtons ?? [])].flatMap((button) => (button ? [button.name] : []));
        logger.info("Glide found a button under a drawing.", { covered, buttons: names.length });
        lookAgain(
          covered === 1
            ? DRAWING_COVERED
            : `Your drawing still starts, ends or writes on a button${names.length ? ` (${redactSecrets([...new Set(names)].join(", ")).slice(0, 120)})` : ""}, so Glide sent no input. Draw in an area without buttons.`,
        );
        if (covered > WINDOW_RECOVERIES) {
          this.#queue.length = 0;
          this.#result =
            "Your drawing covers a button again, so Glide drew nothing. In one short sentence, ask the user to choose a free area for the drawing. No more inputs.";
          verify = true;
        }
        continue;
      }
      if (
        !bound ||
        !editEndButtons ||
        editEndButtons.some(Boolean) ||
        bound.some((button) => button && (plan.edits || !visiblePoint(options.surface, button.center)))
      )
        return yield* Effect.fail(windowChanged());
      const first = plan.actions?.[0];
      const named = [...bound, ...overlapped].find((button) => button && consequentialButton(button.name))?.name;
      const sure = named || needsAssistantConfirmation(plan, this.#request, target ?? undefined);
      const certainty = sure ? "final" : finalStep(plan, this.#request, bound.map(Boolean));
      if (certainty === "unclear" && !unmarked) {
        unmarked = true;
        logger.info("Glide asks if a step only prepares the final action.", { step });
        lookAgain(UNMARKED_STEP);
        continue;
      }
      unmarked = false;
      if (certainty !== "clear") {
        if (plan.actions?.length !== 1 && mixed < WINDOW_RECOVERIES) {
          mixed++;
          logger.info("Glide separates a step that needs approval.", { step });
          lookAgain(MIXED_APPROVAL);
          continue;
        }
        if (!target || !plan.summary || plan.actions?.length !== 1) {
          logger.info("Glide cannot ask for the approval of a step.", { step, window: target !== null });
          lookAgain(APPROVAL_NOT_POSSIBLE);
          this.#queue.length = 0;
          verify = true;
          continue;
        }
        const text = approvalText(plan.summary, named ?? approvedSubject(plan.actions[0]));
        this.#pendingRequest = null;
        this.#hidePointer();
        const requestId = randomUUID();
        const unchanged =
          first?.kind === "click" && !bound[0] && image?.tiles ? visualCheck(image.tiles, [[first]]) : null;
        this.#sentence.drop();
        this.#pending = {
          requestId,
          plan,
          target,
          buttons: bound,
          expires: Date.now() + APPROVAL_MS,
          ...(unchanged ? { unchanged } : {}),
          ...(image?.tiles ? { seen: { tiles: image.tiles, panel: image.panel } } : {}),
        };
        this.#expiry = setTimeout(() => this.#decide(requestId, false, "timeout"), APPROVAL_MS);
        this.#show({
          confirmation: { requestId, text },
          title: redactSecrets(target.appName).slice(0, 64),
        });
        return;
      }
      const samples = plan.edits ? editSamples(plan.edits.items, options.surface.display) : [];
      const check = tiles && (plan.edits || plan.check) ? visualCheck(tiles, samples, plan.check) : null;
      if (plan.edits || plan.check) {
        if (
          !check ||
          !target ||
          (plan.check && !visibleRegion(options.surface, target, plan.check)) ||
          (!started && samples.some((group) => group.some((point) => !visiblePoint(options.surface, point))))
        )
          return yield* Effect.fail(windowChanged());
        if (!started) {
          yield* plan.edits
            ? desktop.returnToWindow(this.#targetVisible(target), target, this.#raise)
            : desktop.inputWindow(this.#targetVisible(target), target, this.#raise);
        }
        if (!started && !(yield* this.#withFrame((frame) => check(frame, false), tiles?.fullRes ?? false))) {
          logger.info("Glide dropped a step because the picture changed.", { step });
          return yield* Effect.fail(windowChanged());
        }
      }
      if (plan.actions) this.#hidePointer();
      if (first?.kind === "click") this.#previewAt(bound[0]?.center ?? first);
      if (plan.edits && target && tiles) {
        if (!started) yield* this.#keepVisiblePart(target);
        this.#unfinished = {
          target,
          summary: plan.summary ?? this.#request,
          edits: plan.edits.items,
          inputs: plan.actions?.length ?? 0,
          tiles,
        };
      }
      const waitMs = Math.max(plan.actions ? 60 : 350, plan.nextMs ?? 250);
      const settles =
        plan.mode === "continue" && waitMs > SETTLED_MS && !!target && !!tiles && !!plan.actions?.some(changesWindow);
      const before = settles
        ? yield* this.#withFrame((frame) => screenTiles(frame, tiles?.fullRes), tiles?.fullRes).pipe(Effect.option)
        : Option.none();
      const executedAt = performance.now();
      const range = started ? { from: started.sent, to: planned.length } : undefined;
      const outcome =
        range && range.from >= range.to
          ? Result.succeed(true)
          : yield* this.#execute(plan, target, {
              buttons: bound,
              drawing: !!plan.edits,
              shortcut: !!plan.edits && !drawingRepairStep,
              ...(range ? { range } : {}),
            }).pipe(Effect.result);
      if (Result.isSuccess(outcome) && plan.actions?.length) {
        const execMs = Math.round(performance.now() - executedAt);
        const streamed = started?.sent ?? 0;
        if (this.#metrics) {
          this.#metrics.actionCount += planned.length;
          this.#metrics.streamedActionCount += streamed;
          if (plan.edits) this.#metrics.editCount += plan.edits.items.length;
        }
        logger.info("Glide executed actions.", {
          step,
          taskId,
          execMs,
          count: planned.length,
          streamed,
        });
      }
      if (Result.isFailure(outcome)) {
        if (
          dragUnavailable ||
          outcome.failure.message !== sourceText("error.computerUse.backgroundDrag") ||
          first?.kind !== "drag" ||
          !target ||
          !options.sharing() ||
          desktop.stopped() ||
          this.#sentInputs > 0
        ) {
          if (plan.edits && plan.actions)
            this.#undrawn = missingEdits(plan.actions, plan.edits.tools, this.#sentInputs, canvas, activeCrop);
          return yield* Effect.fail(outcome.failure);
        }
        dragUnavailable = true;
        this.#previewAt(null);
        yield* this.#front(true);
        this.#result =
          "The driver refused the first drag without sending input. No background drag is available. Inspect this fresh screen. Use another safe method in this window that leaves the user's pointer alone, or ask. Do not retry the drag.";
        continue;
      }
      if (!outcome.success) return;
      if (plan.actions?.some((action) => action.kind !== "wait")) this.#progressed = true;
      const movedApp = this.#followFocusedDisplay();
      if (movedApp?.display) {
        checkWindow = false;
        if (this.#metrics) this.#metrics.displaySwitched = true;
      }
      if (plan.edits) this.#undrawn = "";
      const { edits } = plan;
      const unchecked = check ? !(yield* this.#checkResult(check, target, tiles?.fullRes ?? false)) : false;
      const missing: readonly CanvasEdit[] =
        unchecked && edits && tiles
          ? yield* this.#withFrame(
              (frame) => undrawnEdits(edits.items, options.surface.display, tiles, frame),
              tiles.fullRes,
            )
          : [];
      if (unchecked && (missing.length || !edits)) {
        const repair = missing.length > 0 && repairs++ < DRAWING_REPAIRS;
        if (repair && this.#metrics) this.#metrics.repairCount++;
        drawingRepairStep = repair;
        logger.info("Glide did not find an expected change.", { step, missing: missing.length, repair });
        if (edits && target) yield* this.#keepVisiblePart(target);
        if (edits) {
          if (plan.memory !== undefined) this.#memory = plan.memory;
          this.#record(
            `Unverified edits: ${plan.summary}. Glide sent them, but the picture did not change as expected. Check the latest picture before you draw again.`,
          );
        }
        if (!repair && this.#queue.length > 0) {
          this.#show({});
          return;
        }
        if (!repair) this.#queue.length = 0;
        const safeX = activeCrop ? null : safeLeftX(context.window, context.letterWidth);
        const safeLeftNote = safeX === null ? "" : ` (keep every x and x2 >= ${safeX})`;
        this.#result = repair
          ? `Glide sent these edits: ${plan.summary}. The picture did not change as expected at these parts, in pixels of the earlier picture: ${redactSecrets(editPlaces(missing, canvas, activeCrop))}. A panel of the editor can be over that place while a tool is active${safeLeftNote}. Look at this fresh picture. Do not ask the user to draw or move anything, and do not switch displays. Draw only the parts that are really missing yourself, clear of panels${safeLeftNote}. Do not draw a visible part again. If a part does not fit there, move the missing drawing into clear space${safeLeftNote} and keep the drawing correct. If nothing is missing, finish without edits.`
          : edits
            ? `Glide sent these edits: ${plan.summary}. The picture near them did not change as expected. Look at this fresh picture. In one short sentence, say what is drawn now, then ask the user if you should draw the missing part again. No more inputs.`
            : "The expected area did not visibly change after the input. The result is uncertain. Explain what you can see and ask the user how to proceed. No more inputs.";
        verify = !repair;
        this.#show({});
        continue;
      }
      drawingRepairStep = false;
      if (plan.edits && this.#unfinished) {
        this.#drawing = this.#withPart(this.#drawing, this.#unfinished);
        this.#unfinished = null;
      }
      if (plan.memory !== undefined) this.#memory = plan.memory;
      const currentOverlay = cleared === this.#cleared;
      this.#pendingRequest =
        plan.edits ||
        (currentOverlay && replyHidden === this.#replyHidden && (plan.mode === "ask" || (plan.memory && plan.reply)))
          ? { text: this.#request }
          : null;
      if (currentOverlay) {
        const visible =
          replyHidden !== this.#replyHidden || (plan.actions && plan.mode === "continue")
            ? { ...plan, reply: null }
            : plan.reply
              ? { ...plan, ...screenReplyLayout(plan) }
              : plan;
        this.#show(
          renderPlan(
            this.#replyStyle,
            this.#view,
            visible,
            hidden === this.#pointerHidden,
            this.#nextReplyRevision(visible),
          ),
        );
      }
      const result = movedApp
        ? movedApp.display
          ? `Focused ${redactSecrets(movedApp.appName).slice(0, 64)} and switched Glide to ${this.#displayName(movedApp.display)}. Inspect this fresh screen.`
          : `Focused ${redactSecrets(movedApp.appName).slice(0, 64)} on another display. Return mode "continue" with ["display","next"] to switch Glide there.`
        : plan.actions
          ? actionResult(
              plan.actions,
              plan.summary,
              Boolean(check),
              target?.appName,
              desktop.pageOnOtherDisplay,
              !this.#lockedApp && (options.displayCount?.() ?? 1) > 1,
            )
          : "Observed screen.";
      if (plan.actions) this.#record(result);
      this.#result = `${result}${this.#undrawn}`;
      if (verify || plan.mode !== "continue") return;
      if (!screen) return yield* Effect.fail(new Error(sourceText("error.computerUse.enable")));
      const input =
        plan.actions?.some(changesWindow) && target && tiles
          ? { target, tiles: Option.getOrElse(before, () => tiles) }
          : null;
      this.#steer = "update";
      let waited = false;
      if (input && Option.isSome(before)) waited = yield* this.#settle(input, waitMs);
      else yield* Effect.sleep(waitMs);
      if (input && !check) sent = { ...input, waited };
    }
    return yield* Effect.fail(new Error(sourceText("error.computerUse.limit")));
  });

  readonly #execute = Effect.fn("ScreenAssistant.execute")(function* (
    this: ScreenAssistant,
    plan: AssistantPlan,
    target: AssistantTarget | null,
    {
      confirmed = false,
      drawing = false,
      shortcut = false,
      buttons = [],
      range,
    }: {
      confirmed?: boolean;
      drawing?: boolean;
      shortcut?: boolean;
      buttons?: readonly (ScreenButton | undefined)[];
      range?: { from: number; to: number };
    } = {},
  ) {
    this.#steer = "closed";
    const title = stepTitle(plan) || (drawing ? this.#options.translate("agent.screenAsk.live.drawing") : "");
    if (title && title !== this.#view.title) this.#show({ title });
    const actions = plan.actions ?? [];
    const from = range?.from ?? 0;
    const to = range?.to ?? actions.length;
    const batch = actions.slice(from, to);
    if (from === 0) {
      if (this.#sentTyped) this.#sentEarlier = "typed";
      else if (this.#sentInputs > 0) this.#sentEarlier ??= "input";
      this.#sentTyped = false;
    }
    this.#sentInputs = from;
    const usesPointer = (action: AssistantAction) =>
      action.kind === "click" || action.kind === "scroll" || action.kind === "drag";
    let prepared: PreparedClick | undefined;
    const repeatedPoint = actions.filter(usesPointer).length > 1;
    const desktop = this.#options.desktop;
    const activeKeys =
      shortcut &&
      !!target &&
      actions.every(navigationKey) &&
      (actions.length === 1 || (yield* desktop.navigationWithoutField(target)));
    const visible = (action: AssistantAction, index: number) => {
      if (!usesPointer(action)) return true;
      const surface = this.#options.surface;
      const start = action.kind === "click" && plainClick(action) ? (buttons[index]?.center ?? action) : action;
      return (
        visiblePoint(surface, start) &&
        (action.kind !== "drag" || visiblePoint(surface, { x: action.x2, y: action.y2 }))
      );
    };
    if (
      actions.length > 1 &&
      (!desktop.containsPoints(batch, target) || !batch.every((action, index) => visible(action, from + index)))
    )
      return yield* Effect.fail(desktop.promptCovers(batch) ? promptInTheWay() : windowChanged());
    let keyTarget = target;
    let restarts = 0;
    for (let index = from; index < to; index++) {
      const action = actions[index];
      if (!action) break;
      if (!this.#options.sharing() || !desktop.available())
        return yield* Effect.fail(new Error(sourceText("error.computerUse.enable")));
      this.#sentInputs = index;
      if (action.kind === "type") this.#sentTyped = true;
      const button = buttons[index];
      if (!visible(action, index)) return yield* Effect.fail(windowChanged());
      if (usesPointer(action)) this.#canvasCursor = drawing;
      this.#previewAt(button?.center ?? (action.kind === "click" || action.kind === "scroll" ? action : null));
      if (!button && !prepared && target && repeatedPoint && usesPointer(action)) {
        if (index === from) yield* desktop.inputWindow(this.#targetVisible(target), target, this.#raise);
        prepared = yield* desktop.prepareClick(target);
      }
      const next = actions[index + 1];
      const mixedClickChannel =
        action.kind === "click" && next?.kind === "click" && Boolean(button) !== Boolean(buttons[index + 1]);
      const waitForChange =
        confirmed ||
        (!drawing && !!next && next.kind !== "wait" && (mixedClickChannel || !inputFollowsInOrder(action, next)));
      const follow = keyboardFollow(actions[index - 1], action);
      const textField = drawing && actions[index - 1]?.kind === "click";
      const performed = desktop.perform(action, follow ? keyTarget : target, {
        follow,
        windowReturns: drawing ? this.#raise : null,
        inputReturns: index === from ? this.#raise : null,
        textField,
        waitForChange,
        shortcut,
        activeKeys,
        prepared,
        ...(button ? { button } : {}),
      });
      const outcome = yield* Effect.result(performed);
      if (Result.isFailure(outcome)) {
        if (!(outcome.failure instanceof TextFieldLeft) || ++restarts > MAX_LABEL_RESTARTS) {
          this.#countRefused(outcome.failure, actions, index);
          return yield* Effect.fail(outcome.failure);
        }
        yield* desktop.returnToWindow(this.#front(true), target, this.#raise);
        logger.info("Glide starts a label again after its window came back.");
        keyTarget = target;
        index -= LABEL_INPUTS_BEFORE_TEXT + 1;
        continue;
      }
      keyTarget = outcome.success ?? target;
      if (
        !drawing &&
        !waitForChange &&
        action.kind === "click" &&
        next?.kind === "click" &&
        (action.x !== next.x || action.y !== next.y)
      )
        yield* Effect.sleep(40);
      if (next?.kind !== "click") this.#previewAt(null);
    }
    this.#sentInputs = to;
    if (to > from) this.#lastActionEndedAt = performance.now();
    if (actions.some((action) => action.kind === "launch" || action.kind === "focus")) this.#target = null;
    return true;
  });

  #countRefused(failure: Error, actions: readonly AssistantAction[], index: number): void {
    const input = failure instanceof DriverRefusal ? failure.input : failure instanceof StepRefusal ? "none" : null;
    if (input === "sent") this.#sentInputs = index + 1;
    if (input === "none") this.#sentTyped = actions.slice(0, index).some((action) => action.kind === "type");
  }

  stop(): Effect.Effect<void> {
    this.#finishMetrics("stopped");
    this.#revision++;
    this.#ink = null;
    this.#pendingRequest = null;
    this.#canvasCursor = false;
    this.#previewAt(null);
    this.#suppressPreview = true;
    this.#updates = "";
    this.#lastActionEndedAt = null;
    this.#sentTyped = false;
    this.#sentence.drop();
    this.#spokenPoints.clear();
    this.#forgetApproval();
    const running = this.#active;
    const preparing = this.#preparing;
    this.#preparing = null;
    const previous = this.#stopping;
    const stopped = Deferred.makeUnsafe<void>();
    this.#stopping = stopped;
    this.#active = null;
    this.#queue.length = 0;
    this.#target = null;
    this.#show({
      busy: false,
      title: "",
      confirmation: null,
      error: null,
      marks: this.#view.marks.filter((mark) => mark.kind !== "pointer"),
    });
    return Effect.all(
      [
        preparing ? Fiber.interrupt(preparing) : Effect.void,
        running ? Fiber.interrupt(running) : Effect.void,
        previous ? Deferred.await(previous) : this.#options.desktop.stop(),
      ],
      {
        concurrency: "unbounded",
        discard: true,
      },
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (this.#stopping === stopped) this.#stopping = null;
          Deferred.doneUnsafe(stopped, Effect.void);
        }),
      ),
    );
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#finishMetrics("cancelled");
    this.#lockedApp = null;
    this.#options.dispose();
    Effect.runFork(this.stop());
    this.#view = initialView();
    this.#request = "";
    this.#recent = [];
    this.#memory = "";
    this.#result = "";
  }
}
