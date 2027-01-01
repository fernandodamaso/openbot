import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { playableMediaKind } from "@openbot/contracts/attachment-files";
import { rewriteAttachmentReferences } from "@openbot/contracts/attachment-references";
import type { ImageSize } from "@openbot/contracts/image-size";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type {
  AgentExchangeSummary,
  AgentRuntimeWorkItem,
  AgentTaskAwaitedReply,
  AttachmentDataInput,
  AttachmentSummary,
  ConversationMessage,
  ConversationMessageSender,
  ConversationReaction,
  ConversationReactionActor,
  ConversationSnapshot,
  DraftAttachment,
  MessageReaction,
  QueueDelivery,
  QueueDeliveryStatus,
  QueuedMessageReceipt,
  QueueRequestOutcome,
  QueueSnapshot,
  QueueSteerFallback,
} from "@openbot/contracts/ipc";
import {
  AGENT_EXCHANGE_ITEM_TYPE,
  AGENT_RUNTIME_ATTENTION_LIMIT,
  AGENT_RUNTIME_TEXT_LIMIT,
  AGENT_RUNTIME_WORKING_ITEMS_LIMIT,
  AGENT_TASK_AWAITED_STATES,
  AGENT_WELCOME_ITEM_TYPE,
  isConversationMessageSender,
  isMessageReaction,
  QUEUE_STEER_FALLBACKS,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isNumber, isOneOf, isString } from "@openbot/contracts/runtime-values";
import { QueueEditRejectedError } from "@openbot/contracts/team-protocol/queue-edit-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, redactText } from "@openbot/logging";
import { Effect, Result, Schema } from "effect";
import { onlyAcknowledgesRequest } from "./agent/plan-continuation";
import { answerTurnIds, earlierRunTurnIds } from "./agent/routine-run-answer";
import { isRoutineRunOutcome, type RoutineRunOutcome } from "./agent/routine-run-outcome";
import {
  AttachmentFiles,
  type ExportedAttachmentFile,
  type GeneratedAttachmentSource,
  type StoredAttachment,
  type StoredDraft,
  type StoredGeneratedAttachment,
  toAttachmentSummary,
} from "./attachment-files";
import { StoredStateFailure, storedIO, storedSync, toStoredStateFailure } from "./stored-state-effects";

export type { ExportedAttachmentFile, GeneratedAttachmentSource } from "./attachment-files";

import type { AgentThreadOrigin } from "./agent-threads/agent-thread-store";
import { isEmptyStoredFile, parseStoredJson } from "./atomic-json-file";
import { routineNameInLimit } from "./database/legacy-conversation-message";
import { type MailboxRowLookup, mailboxReactionRowKey } from "./database/mailbox-projection";
import { withTransaction } from "./database/sqlite-transaction";
import { type DeliveryTurnStarts, turnStartedAt } from "./delivery-turn-start";
import { MailboxDeliveryGate } from "./mailbox-delivery-gate";
import { runIdOrigins } from "./message-run-ids";
import type { OpenBotDatabase } from "./openbot-database";
import { isRecord } from "./protocol";
import { recordRestartActivity } from "./restart-activity";
import { isBareCompactCommand, isSlashCommand } from "./slash-command";

const logger = createOpenBotLogger("mailbox-store");
const MAX_ATTACHMENTS = INPUT_LIMITS.messageAttachments;
const FAILED_REQUEST_REASON_LIMIT = 2_000;
const BLOCKED_REQUEST_UNBLOCK =
  "Unblock: The model service blocked this request before the teammate answered. Do not send it again unchanged. Tell the user to change the words, or to choose a different model for the teammate. If an ordinary request was blocked by mistake, the user can contact the model provider.";
const FAILED_REQUEST_KEY_PREFIX = "failed-request:";
const LIMIT_WAIT_KEY_PREFIX = "limit-wait:";
const LIMIT_WAIT_NOTE_END = "Do not send the request again. This note needs no reply.";
export const AUTO_RESULT_KEY_PREFIX = "auto-result:";
export const MESSAGE_TASK_KEY_PREFIX = "message-task:";
export const CHANNEL_RETURN_KEY_PREFIX = "channel-request-result:";
export const TASK_REPORT_KEY_PREFIX = "task-report:";
export const SKIPPABLE_TASK_REPORT_KEY_PREFIX = "skippable-task-report:";
export const SHOWN_TASK_REPORT_KEY_PREFIX = "shown-task-report:";
const TASK_REPORT_KEY_PREFIXES = [
  TASK_REPORT_KEY_PREFIX,
  SKIPPABLE_TASK_REPORT_KEY_PREFIX,
  SHOWN_TASK_REPORT_KEY_PREFIX,
];
export const TEAMMATE_QUESTION_KEY_PREFIX = "teammate-question:";
const RESTARTED_RESULT_KEY_PREFIX = "restarted-result:";
const RESTARTED_TURN_KEY_PREFIX = "restarted-turn:";
const WELCOME_PENDING_STATUSES: ReadonlySet<QueueDeliveryStatus> = new Set(["queued", "starting", "running"]);
const KEPT_DRAFT_MAX_AGE_MS = 24 * 60 * 60_000;
export const KEPT_DRAFT_SWEEP_INTERVAL_MS = 60 * 60_000;
const INTERRUPT_NOTICE_END =
  "Do not resume that work unless I send you a new request. I do not need a result for it, and I do not need a reply to this notice.";
export interface MessagingOrigin {
  linkId: string;
  authorId: string;
  authorName: string;
  platformMessageId: string;
  mergedMessageIds?: string[];
  mentioned?: boolean;
  replyTo?: { authorName: string; text: string; sentAt: string };
}

export interface TurnTrace {
  origins: MessagingOrigin[];
  routineDeliveryIds: string[];
  untraced: boolean;
}

export interface TurnWork {
  deliveryId: string;
  agentId: string;
  sender: StoredMessage["sender"];
  senderMemberId: string | null;
  channelId: string | null;
  channelAnswerTaskId: string | null;
  outside: boolean;
  startedItself: boolean;
  sourceTurnId: string | null;
  continuesTurnId: string | null;
}

export interface MessagingMergeInput {
  agentId: string;
  deliveryId: string;
  joinText: (current: string) => string;
  sourcePaths: readonly string[];
  idempotencyKey: string;
  platformMessageId: string;
  mentioned: boolean;
}

export interface TeammateRequestSender {
  agentId: string;
  requesterIds: readonly string[];
  messagingReturn?: MessagingOrigin;
  senderTaskId?: string;
}

const ReminderReference = Schema.Struct({
  memberId: Schema.NonEmptyString,
  threadId: Schema.NonEmptyString,
  day: Schema.NonEmptyString,
  items: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString, updatedAt: Schema.NonEmptyString })),
});
export type ReminderReference = typeof ReminderReference.Type;
const isReminderReference = Schema.is(ReminderReference);

const WorkflowRunReport = Schema.Struct({
  workflowId: Schema.NonEmptyString,
  runId: Schema.NonEmptyString,
  number: Schema.Number,
  title: Schema.String,
  status: Schema.Literals(["done", "failed", "stopped"]),
  requestId: Schema.optionalKey(Schema.NonEmptyString),
});
export type WorkflowRunReport = typeof WorkflowRunReport.Type;
const isWorkflowRunReport = Schema.is(WorkflowRunReport);

type EndedQueueStatus = Extract<QueueDeliveryStatus, "cancelled" | "interrupted">;

const FAILED_HANDOFF_STATUSES: ReadonlySet<QueueDeliveryStatus> = new Set(["failed", "interrupted", "cancelled"]);

export interface MessageRemovalOptions {
  keepFiles?: boolean;
  threadId?: string;
}

type KeptFileOwner = (message: StoredMessage) => { ownerAgentId?: string | undefined; ownerThreadId: string | null };

function keptByAgent(agentId: string, threadId: string | null = null): KeptFileOwner {
  return ({ sender, channelId }) => ({
    ownerAgentId: sender.kind === "agent" ? sender.agentId : agentId,
    ownerThreadId: channelId === undefined ? null : threadId,
  });
}

function keptByChannel(contexts: ReadonlyMap<string, string>): KeptFileOwner {
  const [firstThread = null] = contexts.values();
  return ({ sender }) => {
    const ownerAgentId = sender.kind === "agent" ? sender.agentId : undefined;
    return { ownerAgentId, ownerThreadId: contexts.get(ownerAgentId ?? "") ?? firstThread };
  };
}

interface StoredMessage {
  channelId?: string | undefined;
  messaging?: MessagingOrigin;
  messagingReturn?: MessagingOrigin;
  taskId?: string;
  senderTaskId?: string;
  senderChannelId?: string;
  heldRequestIds?: string[];
  id: string;
  sender:
    | { kind: "user" }
    | { kind: "agent"; agentId: string }
    | { kind: "routine"; routineId: string; runId: string; routineName: string; scheduledFor: string };
  senderMember?: ConversationMessageSender;
  requesterIds?: string[];
  text: string;
  attachments: StoredAttachment[];
  voiceRecording?: StoredAttachment;
  replyToMessageId: string | null;
  requestTurnId?: string;
  startedByTurnId?: string;
  expectsReply?: false;
  welcome?: true;
  agentSetup?: true;
  reminder?: true;
  reminderRef?: ReminderReference;
  takeoverAnswer?: true;
  fromScript?: true;
  workflowRunReport?: WorkflowRunReport;
  createdAt: string;
}

export interface RoutineRunBrief {
  deliveryId: string;
  taskId: string;
  turnId: string;
}

type QueueEditOutcome = "save" | "cancel";

interface StoredFinishedEdit {
  action: QueueEditOutcome;
  saveHash?: string;
}

export interface UsageLimitContinuation {
  turnId: string;
  workSteps: string;
  previousTurnIds: string[];
  recapSent?: true;
  outcome?: RoutineRunOutcome;
  interimReplyId?: string;
}

interface PlanContinuationMarker {
  turnIds: string[];
  queued?: true;
}

interface AnsweredMessage {
  turnId: string;
  moved?: true;
}

interface DeliveryStartTimes {
  takenAt?: string;
  joinsRetriedTurnAt?: string;
}

interface RetriedTurn {
  turnId: string;
  alone?: true;
  steeredAt?: string;
}

interface UsageLimitState {
  resumeAfterUsageLimit?: UsageLimitContinuation;
}

function trackUsageLimitTurn(state: UsageLimitContinuation | undefined, turnId: string): UsageLimitState {
  if (!state) return {};
  const history = new Set(state.previousTurnIds);
  history.add(turnId);
  return { resumeAfterUsageLimit: { ...state, previousTurnIds: Array.from(history) } };
}

interface StoredDelivery extends UsageLimitState {
  editId?: string | undefined;
  finishedEditOutcomes?: Record<string, StoredFinishedEdit> | undefined;
  id: string;
  messageId: string;
  recipientAgentId: string;
  queueOrder: number;
  status: QueueDeliveryStatus;
  turnId: string | null;
  error: string | null;
  createdAt: string;
  steeredAt?: string;
  joinedAt?: string;
  takenAt?: string;
  startingAt?: string;
  steerFallback?: QueueSteerFallback;
  planContinuation?: PlanContinuationMarker;
  turnStarts?: DeliveryTurnStarts;
  waitReminders?: string[];
  waitClosed?: true;
  planWaits?: true;
  unreadReply?: true | undefined;
  retriedTurn?: RetriedTurn | undefined;
  answered?: AnsweredMessage | undefined;
}

export interface FailedTurnEvidence {
  readonly lines: readonly string[];
  readonly unblock: string;
}

export interface MessagingReturnRequest {
  agentId: string;
  lane: string | null;
  started: boolean;
  behindOtherWork: boolean;
}

export interface RemovedAgentWork {
  queueAgentIds: string[];
  tasks: Array<{ agentId: string; taskId: string }>;
}

export interface TaskWork {
  queuedMessages: Array<{ deliveryId: string; text: string; createdAt: string }>;
  queue: QueueDelivery[];
  queuedTakeoverAnswer: boolean;
  queuedContinuation: boolean;
  active: boolean;
}

function waitsForPlanContinuation(delivery: StoredDelivery): boolean {
  return delivery.status === "queued" && delivery.planContinuation?.queued === true;
}

function continuesAnsweredMessage(delivery: StoredDelivery): boolean {
  return delivery.status === "queued" && delivery.answered?.moved === true;
}

function waitsUnseen(delivery: StoredDelivery): boolean {
  return waitsForPlanContinuation(delivery) || continuesAnsweredMessage(delivery);
}

function waitsForFirstTurn(delivery: StoredDelivery): boolean {
  return delivery.status === "queued" && !delivery.planContinuation && !delivery.resumeAfterUsageLimit?.workSteps;
}

export interface ReportBriefs {
  turnOfReport(messageId: string): string | null;
  stoppedTurns: readonly string[];
}

function isActiveDelivery(delivery: StoredDelivery): boolean {
  return delivery.status === "queued" || delivery.status === "starting" || delivery.status === "running";
}

const HANDED_ON_STATUSES: ReadonlySet<string> = new Set(["completed", "failed"]);

type AgentRequest = StoredMessage & { sender: { kind: "agent"; agentId: string } };
type StartedDelivery = StoredDelivery & { turnId: string };
type SourceTurnIndex = { turnIds: Map<string, string | undefined>; messageIds: Map<string, string[]> };
type HandedOnCheck = (delivery: Pick<StoredDelivery, "recipientAgentId" | "messageId">) => boolean;
type HandedOnResult = { requestId: string; requesterId: string; heldTurnIds: string[] };

interface HandedOnEntry {
  agentId: string;
  requestId: string;
}

interface IdempotencyIndex {
  mark: IdempotencyMark;
  keysByMessageId: Map<string, string[]>;
  keysByPrefix: Map<string, Map<string, string>>;
}

interface DeliveriesByTurnIndex {
  source: StoredDelivery[];
  length: number;
  positions: Map<StoredDelivery, number>;
  byTurn: Map<string, StoredDelivery | StoredDelivery[]>;
  turnsOfDelivery: Map<StoredDelivery, string | string[]>;
}

interface ConversationIndexEntry {
  message: StoredMessage;
  ownMessage: boolean;
  counted: readonly StoredDelivery[];
}

interface ConversationStructure {
  messages: readonly StoredMessage[];
  messagesLength: number;
  deliveries: readonly StoredDelivery[];
  deliveriesLength: number;
  deliveriesByMessage: Map<string, StoredDelivery[]>;
  entriesByAgent: Map<string, ConversationIndexEntry[]>;
  entriesBuilt: boolean;
}

interface IdempotencyMark {
  source: StoredState["idempotency"];
  revision: number;
}

interface ThreadSenders {
  starterAgentId: string | null;
  memberIds: Set<string>;
}

interface KeptIndex<Item, Index> {
  source: readonly Item[];
  length: number;
  index: Index;
}

type AwaitedThreadRequest = AgentTaskAwaitedReply & { deliveryId: string; senderAgentId: string; taskId: string };

interface AwaitedThreadCandidate {
  request: AwaitedThreadRequest;
  completed: boolean;
}

type TaskRequestMessage = StoredMessage & { sender: { kind: "agent"; agentId: string }; senderTaskId: string };

interface TaskRequestDelivery {
  delivery: StoredDelivery;
  message: TaskRequestMessage;
}

interface KeptTaskRequestDeliveries {
  messages: StoredMessage[];
  messagesLength: number;
  deliveries: StoredDelivery[];
  deliveriesLength: number;
  requests: TaskRequestDelivery[];
  orphans: number;
}

interface OpenDeliveryIndex {
  source: StoredDelivery[];
  length: number;
  positions: Map<StoredDelivery, number>;
  openByAgent: Map<string, Set<StoredDelivery>>;
  failedByTurn: Map<string, Set<StoredDelivery>>;
  failedTurns: Map<StoredDelivery, string>;
  unreadReplies: Set<StoredDelivery>;
  unreadRepliesByAgent: Map<string, Set<StoredDelivery>>;
}

interface ConversationIndex {
  state: StoredState;
  messages: StoredMessage[];
  deliveries: StoredDelivery[];
  idempotency: StoredState["idempotency"];
  structure: ConversationStructure;
  positions: Map<string, number>;
  turnIds: ReadonlyMap<string, string | undefined>;
}

interface StoredState {
  version: 3;
  messages: StoredMessage[];
  deliveries: StoredDelivery[];
  drafts: StoredDraft[];
  generatedAttachments: StoredGeneratedAttachment[];
  pausedAgentIds: string[];
  idempotency: Record<string, string>;
  reactions: StoredReaction[];
}

interface StoredReaction {
  agentId: string;
  messageId: string;
  emoji: MessageReaction;
  actor: ConversationReactionActor;
  updatedAt: string;
}

export interface UnsavedMessageThread {
  makeRoom(): void;
  save(): void;
  saved(): void;
}

interface LimitWait {
  teammateName: string;
  providerName: string;
  endsAt: number | null;
}

interface EnqueueInput {
  channelId?: string;
  messaging?: MessagingOrigin;
  messagingReturn?: MessagingOrigin;
  taskId?: string;
  unsavedThread?: UnsavedMessageThread;
  senderTaskId?: string;
  senderChannelId?: string;
  heldRequestIds?: readonly string[];
  sender: StoredMessage["sender"];
  senderMember?: ConversationMessageSender;
  requesterIds?: readonly string[];
  recipientAgentIds: string[];
  text: string;
  replyToMessageId?: string | null;
  requestTurnId?: string;
  startedByTurnId?: string;
  expectsReply?: boolean | undefined;
  welcome?: boolean;
  agentSetup?: boolean;
  reminder?: { ref?: ReminderReference; current(): boolean };
  takeoverAnswer?: boolean;
  fromScript?: boolean;
  workflowRunReport?: WorkflowRunReport;
  draftIds?: string[];
  voiceRecordingDraftId?: string;
  sourcePaths?: string[];
  idempotencyKey?: string;
}

interface FileIndex {
  byId: Map<string, IndexedFile[]>;
  count: number;
}

interface IndexedFile {
  attachment: StoredGeneratedAttachment;
  message: StoredMessage | null;
  order: number;
}

export interface MailboxStoredFile {
  attachment: AttachmentSummary;
  path: string;
  source: "attachment" | "generated";
  messageId: string | null;
  agentId: string | null;
  createdAt: string | null;
}

export interface DeliveryContext extends UsageLimitState {
  informationalTaskUpdate?: true;
  delivery: QueueDelivery;
  managedAttachments: Array<AttachmentSummary & { path: string }>;
  voiceMessage?: AttachmentSummary & { path: string };
  planContinuation?: PlanContinuationMarker;
  continuesAnswered?: true;
  channelId?: string;
  senderTaskId?: string;
  senderChannelId?: string;
  restartedResult?: true;
  restartedTurnId?: string;
  shownAt?: string | undefined;
  startingAt?: string;
  turnStarts?: DeliveryTurnStarts;
  waitClosed?: true;
  takeoverAnswer?: true;
  workflowRunReport?: WorkflowRunReport;
}

const EMPTY_STATE: StoredState = {
  version: 3,
  messages: [],
  deliveries: [],
  drafts: [],
  generatedAttachments: [],
  pausedAgentIds: [],
  idempotency: {},
  reactions: [],
};

export interface CommittedChannelAttachments extends Pick<QueueDelivery, "text" | "attachments"> {
  voiceRecording?: AttachmentSummary;
  accept: Effect.Effect<void>;
  revert: Effect.Effect<void, StoredStateFailure>;
}

export const MAILBOX_CONVERSATION_MESSAGE_LIMIT = 100;

export const QUEUE_EDIT_HOLD_MS = 10 * 60_000;

const CHANNEL_LANE_PREFIX = "\u0001channel:";

export function channelLane(channelId: string): string {
  return `${CHANNEL_LANE_PREFIX}${channelId}`;
}

export function laneChannelId(lane: string | null): string | null {
  return lane?.startsWith(CHANNEL_LANE_PREFIX) ? lane.slice(CHANNEL_LANE_PREFIX.length) : null;
}

export function cleanReplyReference(reference: string | null | undefined): string | null {
  return (
    reference
      ?.trim()
      .replace(/^"(.*)"$/s, "$1")
      .trim() || null
  );
}

export const MESSAGING_LANE = "\u0001messaging";

export interface MailboxThread {
  title: string;
  origin: AgentThreadOrigin;
}

export class MailboxStore {
  readonly #statePath: string;
  readonly #files: AttachmentFiles;
  readonly #database: OpenBotDatabase;
  readonly #stoppedStarts = new Set<string>();
  readonly #queueUpdates = new Set<string>();
  readonly #draftsInUse = new Map<string, number>();
  readonly #holdEnqueueDrafts = <A, E>(effect: Effect.Effect<A, E>, input: EnqueueInput) =>
    this.#holdingDrafts(
      input.voiceRecordingDraftId === undefined
        ? (input.draftIds ?? [])
        : [...(input.draftIds ?? []), input.voiceRecordingDraftId],
      effect,
    );
  readonly #holdChannelDrafts = <A, E>(
    effect: Effect.Effect<A, E>,
    input: { draftIds: string[]; voiceRecordingDraftId?: string | undefined },
  ) =>
    this.#holdingDrafts(
      input.voiceRecordingDraftId === undefined ? input.draftIds : [...input.draftIds, input.voiceRecordingDraftId],
      effect,
    );
  readonly #holdQueueEditDrafts = <A, E>(
    effect: Effect.Effect<A, E>,
    _agentId: string,
    _deliveryId: string,
    _text: string,
    _keepAttachmentIds: string[],
    attachmentDraftIds: string[],
  ) => this.#holdingDrafts(attachmentDraftIds, effect);
  #usesMessagingLane: (agentId: string, linkId: string) => boolean = () => true;
  readonly #editHolds = new Map<string, { editId: string; startedAt: number }>();
  readonly #reportedMissingMessages = new Set<string>();
  readonly #finishCheckHolds = new Map<string, { agentId: string; deliveryIds: ReadonlySet<string> }>();
  readonly #deliveryGate = new MailboxDeliveryGate();
  readonly #stagedGeneratedAttachments = new Map<string, StoredGeneratedAttachment>();
  #state: StoredState = structuredClone(EMPTY_STATE);
  #replyWaitsForRetry: (deliveryId: string) => boolean = () => false;
  #taskRunsInProvider: (agentId: string, taskId: string) => boolean = () => false;
  #thread: (taskId: string) => MailboxThread | null = () => null;
  #keptConversationIndex: ConversationIndex | undefined;
  #stateGeneration = 0;
  #generationSource: Pick<StoredState, "messages" | "deliveries" | "idempotency"> | undefined;
  #keptTaskRequestDeliveries: KeptTaskRequestDeliveries | undefined;
  #keptConversationStructure: ConversationStructure | undefined;
  #keptRequestHolders: KeptIndex<StoredMessage, Map<string, Set<string>>> | undefined;
  #keptAnsweredKeys: KeptIndex<StoredMessage, Set<string>> | undefined;
  #keptThreadSenders: KeptIndex<StoredMessage, Map<string, ThreadSenders>> | undefined;
  #keptBriefTurns: KeptIndex<StoredMessage, Map<string, string | undefined>> | undefined;
  #keptAgentReplyKeys: KeptIndex<StoredMessage, Set<string>> | undefined;
  #keptExecutionMessageIds: KeptIndex<StoredMessage, Set<string>> | undefined;
  #keptMessageFiles: KeptIndex<StoredMessage, FileIndex> | undefined;
  #keptGeneratedFiles: KeptIndex<StoredGeneratedAttachment, FileIndex> | undefined;
  #keptMessagesById: KeptIndex<StoredMessage, Map<string, StoredMessage>> | undefined;
  #keptDeliveriesByRecipient: KeptIndex<StoredDelivery, Map<string, StoredDelivery[]>> | undefined;
  #keptDeliveriesById: KeptIndex<StoredDelivery, Map<string, StoredDelivery>> | undefined;
  #keptDeliveriesByMessage: KeptIndex<StoredDelivery, Map<string, StoredDelivery[]>> | undefined;
  #keptDeliveriesByTurn: DeliveriesByTurnIndex | undefined;
  #keptRepliesByRequestId: KeptIndex<StoredMessage, Map<string, StoredMessage[]>> | undefined;
  #keptMaxQueueOrderByAgent: KeptIndex<StoredDelivery, Map<string, number>> | undefined;
  #keptMessagesBySenderTaskId: KeptIndex<StoredMessage, Map<string, StoredMessage[]>> | undefined;
  #keptOpenDeliveries: OpenDeliveryIndex | undefined;
  #idempotencyRevision = 0;
  #keptTurnIds: ({ mark: IdempotencyMark } & SourceTurnIndex) | undefined;
  #keptIdempotencyIndex: IdempotencyIndex | undefined;
  #reactionsRevision = 0;
  #keptReactionsByAgent:
    | {
        source: readonly StoredReaction[];
        revision: number;
        byAgent: Map<string, Map<string, ConversationReaction[]>>;
      }
    | undefined;
  #initialized = false;
  readonly #requestRevisions = new Map<string, Map<string, number>>();
  readonly #changes = {
    messageIds: new Set<string>(),
    deliveryIds: new Set<string>(),
    draftIds: new Set<string>(),
    generatedAttachmentIds: new Set<string>(),
    reactionKeys: new Set<string>(),
    idempotencyUpserts: new Map<string, string>(),
    idempotencyDeletes: new Set<string>(),
  };

  constructor(userDataPath: string, sharedRoot: string, database: OpenBotDatabase) {
    this.#statePath = join(userDataPath, "mailbox.json");
    this.#files = new AttachmentFiles({ userDataPath, sharedRoot });
    this.#database = database;
  }

  initialize = Effect.fn("MailboxStore.initialize")(function* (
    this: MailboxStore,
  ): Effect.fn.Return<void, StoredStateFailure> {
    if (this.#initialized) return;
    try {
      yield* Effect.all(
        [
          storedIO(() => mkdir(dirname(this.#statePath), { recursive: true, mode: 0o700 })),
          this.#files.initialize().pipe(toStoredStateFailure),
        ],
        { concurrency: "unbounded" },
      );
      yield* this.#database.initialize();
      const stored = this.#database.readMailboxState();
      const skippedDraftIds: string[] = [];
      if (stored !== null && stored !== undefined) {
        const persisted = readStoredMailboxState(stored);
        const normalized = normalizeStoredState(persisted.state);
        this.#state = normalized.state;
        for (const row of persisted.skippedRows) if (row.kind === "draft" && row.id) skippedDraftIds.push(row.id);
        if (persisted.skippedRows.length > 0) {
          logger.warn("Stored mailbox rows that OpenBot cannot read were left out.", {
            skippedRows: persisted.skippedRows,
          });
        } else if (persisted.changed || normalized.changed) {
          this.#persist("mailbox.normalized", undefined, [], true);
        }
      } else {
        this.#state = normalizeStoredState(yield* this.#readStateEffect()).state;
        yield* this.#database.backupLegacyFile(this.#statePath);
        this.#persist("mailbox.legacy-imported", "legacy-import:mailbox:v1", [], true);
      }
      const startedAt = Date.now();
      for (const delivery of this.#state.deliveries)
        if (delivery.status === "queued" && delivery.editId)
          this.#editHolds.set(delivery.id, { editId: delivery.editId, startedAt });
      const activeEdits = new Set([...this.#editHolds.values()].map((hold) => hold.editId));
      const retainedDrafts = this.#state.drafts.filter(
        (draft) =>
          (draft.preserveOnRestart && !keptDraftExpired(draft, startedAt)) ||
          (draft.ownerEditId && activeEdits.has(draft.ownerEditId)),
      );
      if (retainedDrafts.length !== this.#state.drafts.length) {
        for (const draft of this.#state.drafts) this.#changes.draftIds.add(draft.id);
        this.#state.drafts = retainedDrafts;
        this.#persist("mailbox.drafts-cleared");
      }
      yield* this.#files
        .resetDrafts([...retainedDrafts.map((draft) => draft.id), ...skippedDraftIds])
        .pipe(toStoredStateFailure);
      yield* this.#drainFileDeletionOutboxEffect();
      this.#initialized = true;
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  prepareAttachments = Effect.fn("MailboxStore.prepareAttachments")(function* (
    this: MailboxStore,
    paths: string[],
  ): Effect.fn.Return<DraftAttachment[], StoredStateFailure> {
    return yield* this.prepareImportedAttachments(paths, []);
  }, Effect.uninterruptible).bind(this);

  prepareImportedAttachments = Effect.fn("MailboxStore.prepareImportedAttachments")(function* (
    this: MailboxStore,
    paths: string[],
    data: AttachmentDataInput[],
    options: { voiceRecording?: boolean; preserveOnRestart?: boolean } = {},
  ): Effect.fn.Return<DraftAttachment[], StoredStateFailure> {
    try {
      if (paths.length + data.length === 0) return [];
      if (paths.length + data.length > MAX_ATTACHMENTS) {
        throw new Error(sourceText("error.attachment.tooMany", { limit: MAX_ATTACHMENTS }));
      }
      if (this.#state.drafts.length + paths.length + data.length > INPUT_LIMITS.draftAttachments) {
        throw new Error(sourceText("error.backend.draftAttachmentLimit", { limit: INPUT_LIMITS.draftAttachments }));
      }
      const prepared = yield* this.#files.prepareDrafts(paths, data, options).pipe(toStoredStateFailure);
      if (options.preserveOnRestart) for (const draft of prepared) draft.preserveOnRestart = true;
      this.#state.drafts.push(...prepared);
      for (const draft of prepared) this.#changes.draftIds.add(draft.id);
      try {
        this.#persist("attachments.prepared");
        return prepared.map(toAttachmentSummary);
      } catch (error) {
        const preparedIds = new Set(prepared.map((draft) => draft.id));
        this.#state.drafts = this.#state.drafts.filter((draft) => !preparedIds.has(draft.id));
        yield* this.#files.removeAttachmentDirectories(prepared.map((draft) => draft.path)).pipe(toStoredStateFailure);
        throw error;
      }
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  keepDraft = Effect.fn("MailboxStore.keepDraft")(function* (
    this: MailboxStore,
    id: string,
    types: ReadonlySet<string>,
  ): Effect.fn.Return<AttachmentSummary | "missing" | "type", StoredStateFailure> {
    const draft = this.#state.drafts.find((candidate) => candidate.id === id);
    if (!draft) return "missing";
    if (!types.has(draft.mimeType)) return "type";
    const source = yield* this.#files.resolveDraft(draft).pipe(toStoredStateFailure);
    if (!source) return "missing";
    const kept = yield* this.storeGeneratedAttachment({
      sourcePath: source.path,
      name: source.name,
      mimeType: source.mimeType,
    });
    yield* this.discardDraft(id);
    return kept;
  }, Effect.uninterruptible).bind(this);

  draftFile = Effect.fn("MailboxStore.draftFile")(function* (
    this: MailboxStore,
    id: string,
  ): Effect.fn.Return<{ path: string; name: string; mimeType: string; size: number } | null, StoredStateFailure> {
    const draft = this.#state.drafts.find((candidate) => candidate.id === id);
    if (!draft) return null;
    const source = yield* this.#files.resolveDraft(draft).pipe(toStoredStateFailure);
    return source ? { path: source.path, name: source.name, mimeType: source.mimeType, size: draft.size } : null;
  }).bind(this);

  discardDraft = Effect.fn("MailboxStore.discardDraft")(function* (
    this: MailboxStore,
    id: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const index = this.#state.drafts.findIndex((draft) => draft.id === id);
      if (index < 0) return;
      const [draft] = this.#state.drafts.splice(index, 1);
      if (!draft) return;
      this.#changes.draftIds.add(draft.id);
      try {
        this.#persist("attachment-draft.discarded");
      } catch (error) {
        this.#state.drafts.splice(index, 0, draft);
        throw error;
      }
      yield* this.#files.removeAttachmentDirectories([draft.path]).pipe(toStoredStateFailure);
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  sweepExpiredDrafts = Effect.fn("MailboxStore.sweepExpiredDrafts")(function* (
    this: MailboxStore,
  ): Effect.fn.Return<void, StoredStateFailure> {
    const now = Date.now();
    const expired = this.#state.drafts.filter((draft) => draft.preserveOnRestart && keptDraftExpired(draft, now));
    for (const draft of expired) {
      if (draft.ownerEditId || this.#draftsInUse.has(draft.id)) continue;
      yield* this.discardDraft(draft.id);
    }
  }).bind(this);

  #holdingDrafts<A, E>(draftIds: readonly string[], effect: Effect.Effect<A, E>): Effect.Effect<A, E> {
    return Effect.uninterruptible(
      Effect.suspend(() => {
        for (const id of draftIds) this.#draftsInUse.set(id, (this.#draftsInUse.get(id) ?? 0) + 1);
        return effect.pipe(
          Effect.ensuring(
            Effect.sync(() => {
              for (const id of draftIds) {
                const holds = (this.#draftsInUse.get(id) ?? 1) - 1;
                if (holds > 0) this.#draftsInUse.set(id, holds);
                else this.#draftsInUse.delete(id);
              }
            }),
          ),
        );
      }),
    );
  }

  blockAgentDeliveries(agentId: string): () => void {
    return this.#deliveryGate.block(agentId);
  }

  prepareDelivery(agentIds: string[]): () => void {
    return this.#deliveryGate.prepare(agentIds);
  }

  forgetIdempotencyKeys(prefix: string, createdBefore: Date): void {
    const cutoff = createdBefore.getTime();
    const toDelete: string[] = [];
    for (const [key, messageId] of this.#idempotencyEntriesWithPrefix(prefix)) {
      const message = this.#messageById(messageId);
      const createdAt = message ? Date.parse(message.createdAt) : Number.NEGATIVE_INFINITY;
      if (createdAt < cutoff) toDelete.push(key);
    }
    this.#deleteIdempotencyKeys(toDelete);
  }

  receiptForKey(key: string): QueuedMessageReceipt | null {
    const messageId = this.#state.idempotency[key];
    return messageId ? this.#receipt(messageId) : null;
  }

  forgetIdempotencyKey(key: string): void {
    this.#deleteIdempotencyKeys([key], true);
  }

  isTaskFollowUp(messageId: string): boolean {
    return this.#queuedWithKeyPrefix(messageId, MESSAGE_TASK_KEY_PREFIX);
  }

  hasOpenTaskFollowUp(agentId: string, taskId: string): boolean {
    const messages = this.#messagesById();
    return this.#openDeliveriesOf(agentId).some((delivery) => {
      const message = messages.get(delivery.messageId);
      return message?.taskId === taskId && message.expectsReply !== false && this.isTaskFollowUp(delivery.messageId);
    });
  }

  turnServesTaskFollowUp(agentId: string, taskId: string, turnId: string): boolean {
    const messages = this.#messagesById();
    const servesFollowUp = (delivery: StoredDelivery): boolean | null => {
      const message = messages.get(delivery.messageId);
      if (message?.taskId !== taskId || delivery.turnId === null) return null;
      if (message.expectsReply !== false && this.isTaskFollowUp(delivery.messageId)) return true;
      return message.sender.kind === "user" ? false : null;
    };
    const deliveries = this.#deliveriesOfTurn(agentId, turnId);
    const own = deliveries.map(servesFollowUp);
    if (own.some((followUp) => followUp !== null)) return own.includes(true);
    const onlyInforms = deliveries.every(
      ({ messageId }) => messages.get(messageId)?.expectsReply === false && this.isTaskFollowUp(messageId),
    );
    if (deliveries.length > 0 && onlyInforms) return false;
    const latest = this.#deliveriesFor(agentId).findLast((delivery) => servesFollowUp(delivery) !== null);
    return latest !== undefined && servesFollowUp(latest) === true;
  }

  taskIdForKey(key: string): string | null {
    const messageId = this.#state.idempotency[key];
    return messageId ? (this.#messageById(messageId)?.taskId ?? null) : null;
  }

  deliveryForKey(key: string): DeliveryContext | null {
    const messageId = this.#state.idempotency[key];
    const delivery = messageId ? this.#deliveriesOfMessage(messageId)[0] : undefined;
    return delivery ? this.#context(delivery) : null;
  }

  deliveriesForKeyPrefix(prefix: string): QueueDelivery[] {
    const deliveries: QueueDelivery[] = [];
    for (const [, messageId] of this.#idempotencyEntriesWithPrefix(prefix)) {
      for (const delivery of this.#deliveriesOfMessage(messageId)) deliveries.push(this.#context(delivery).delivery);
    }
    return deliveries;
  }

  messagingOrigin(deliveryId: string): MessagingOrigin | null {
    const delivery = this.#deliveryById(deliveryId);
    const message = delivery ? this.#messageById(delivery.messageId) : undefined;
    return message?.messaging ? structuredClone(message.messaging) : null;
  }

  askingChat(messageId: string): { taskId: string | null; linkId: string | null } {
    const request = this.#messageById(messageId);
    return { taskId: request?.senderTaskId ?? null, linkId: request?.messagingReturn?.linkId ?? null };
  }

  answersOnlyPerson(deliveryId: string, personId: string): boolean {
    const messages = this.#messagesById();
    const sourceTurnIds = this.#sourceTurnIds();
    const seen = new Set<string>();
    const joined = this.#deliveryById(deliveryId);
    const onlyPerson = (message: StoredMessage | undefined, recipientAgentId: string): boolean => {
      if (!message || message.messaging || message.messagingReturn || message.sender.kind === "routine") return false;
      if (message.sender.kind === "user") return message.senderMember?.id === personId;
      if (seen.has(message.id)) return true;
      seen.add(message.id);
      const held = (message.heldRequestIds ?? []).flatMap((id) => messages.get(id) ?? []);
      if (!held.every((request) => onlyPerson(request, recipientAgentId))) return false;
      const waits = message.expectsReply !== false && message.sender.agentId !== recipientAgentId;
      const answered = messages.get(message.replyToMessageId ?? "");
      const requests = [...(waits ? [message] : []), ...(answered ? [answered] : [])];
      if (!requests.length) return message.id === joined?.messageId;
      return requests.every((request) => {
        const { id, sender } = request;
        if (sender.kind !== "agent") return onlyPerson(request, recipientAgentId);
        const sourceTurn = sourceTurnIds.get(id);
        const causes = sourceTurn === undefined ? [] : this.#deliveriesOfTurn(sender.agentId, sourceTurn);
        return causes.length > 0 && causes.every((cause) => onlyPerson(messages.get(cause.messageId), sender.agentId));
      });
    };
    return joined !== undefined && onlyPerson(messages.get(joined.messageId), joined.recipientAgentId);
  }

  #answerReturn(input: EnqueueInput, recipients: readonly string[]): MessagingOrigin | undefined {
    if (input.sender.kind !== "agent" || !input.replyToMessageId) return undefined;
    return this.answerReturn([input.replyToMessageId], recipients, input.sender.agentId);
  }

  answerReturn(
    requestIds: readonly string[],
    recipients: readonly string[],
    senderAgentId: string,
  ): MessagingOrigin | undefined {
    const [recipientAgentId] = recipients;
    if (recipients.length !== 1 || recipientAgentId === undefined) return undefined;
    const origins = requestIds.map((requestId) => this.#returnOrigin(requestId, senderAgentId, recipientAgentId));
    const [origin] = origins;
    if (
      !origin ||
      origins.some(
        (candidate) => candidate?.linkId !== origin.linkId || candidate.platformMessageId !== origin.platformMessageId,
      )
    )
      return undefined;
    return structuredClone(origin);
  }

  #returnOrigin(messageId: string, senderAgentId: string, recipientAgentId: string): MessagingOrigin | undefined {
    const message = this.#messageById(messageId);
    if (message?.sender.kind !== "agent") return undefined;
    if (message.sender.agentId === recipientAgentId) return message.messagingReturn;
    if (message.sender.agentId !== senderAgentId || !message.messaging) return undefined;
    const reachedRecipient = this.#deliveriesOfMessage(message.id).some(
      (delivery) => delivery.recipientAgentId === recipientAgentId,
    );
    return reachedRecipient ? message.messaging : undefined;
  }

  answerTaskId(senderAgentId: string, replyToMessageId: string, recipientAgentIds: readonly string[]): string | null {
    if (recipientAgentIds.length !== 1) return null;
    const request = this.#messageById(replyToMessageId);
    if (!request?.senderTaskId || request.sender.kind !== "agent" || request.sender.agentId !== recipientAgentIds[0])
      return null;
    const received = this.#deliveriesOfMessage(request.id).some(
      (delivery) => delivery.recipientAgentId === senderAgentId,
    );
    return received ? request.senderTaskId : null;
  }

  useThreads(thread: (taskId: string) => MailboxThread | null): void {
    this.#thread = thread;
  }

  #threadSenders(taskId: string): ThreadSenders | undefined {
    this.#keptThreadSenders = extendKeptIndex(
      this.#keptThreadSenders,
      this.#state.messages,
      () => new Map(),
      (threads, { taskId: threadTaskId, sender, senderMember }) => {
        if (!threadTaskId) return;
        const senders = threads.get(threadTaskId) ?? {
          starterAgentId: sender.kind === "agent" ? sender.agentId : null,
          memberIds: new Set(),
        };
        if (senderMember) senders.memberIds.add(senderMember.id);
        threads.set(threadTaskId, senders);
      },
    );
    return this.#keptThreadSenders.index.get(taskId);
  }

  #threadStarter(taskId: string): string | null {
    const starter = this.#threadSenders(taskId)?.starterAgentId ?? null;
    return starter !== null && (this.#thread(taskId)?.origin ?? "agent") === "agent" ? starter : null;
  }

  teammateStarter(agentId: string, taskId: string): string | null {
    const starter = this.#threadStarter(taskId);
    return starter === agentId ? null : starter;
  }

  threadStartedInTeammate(senderAgentId: string, replyToMessageId: string, recipientAgentId: string): string | null {
    const replied = this.#messageById(replyToMessageId);
    if (replied?.sender.kind !== "agent") return null;
    const request = replied.sender.agentId === recipientAgentId ? this.#messageById(replied.replyToMessageId) : replied;
    if (!request?.taskId || request.sender.kind !== "agent" || request.sender.agentId !== senderAgentId) return null;
    if (this.#threadStarter(request.taskId) !== senderAgentId) return null;
    const received = this.#deliveriesOfMessage(request.id).some(
      (delivery) => delivery.recipientAgentId === recipientAgentId,
    );
    return received ? request.taskId : null;
  }

  #isThreadRequest(agentId: string, message: StoredMessage): boolean {
    if (!message.taskId || message.sender.kind !== "agent") return false;
    if (this.teammateStarter(agentId, message.taskId) !== message.sender.agentId) return false;
    return (
      message.expectsReply !== false ||
      message.replyToMessageId === null ||
      this.#answeredRequestOf(agentId, { replyToMessageId: message.replyToMessageId }) === undefined
    );
  }

  teammateThreadOfRequest(agentId: string, messageId: string): string | undefined {
    const taskId = this.#messageById(messageId)?.taskId;
    return taskId && this.teammateStarter(agentId, taskId) !== null ? taskId : undefined;
  }

  #recipientThread(message: StoredMessage, senderAgentId: string): AgentExchangeSummary["recipientThread"] {
    if (!message.taskId || this.#threadStarter(message.taskId) !== senderAgentId) return undefined;
    const thread = this.#thread(message.taskId);
    return thread ? { taskId: message.taskId, title: thread.title } : undefined;
  }

  sideThreadWaitsFor(agentId: string, messageId: string): boolean {
    const message = this.#messageById(messageId);
    if (!message?.senderTaskId || message.sender.kind !== "agent") return false;
    const { senderTaskId, sender } = message;
    const answered = this.#answeredKeys();
    return this.#messagesBySenderTaskId(senderTaskId).some(
      (request) =>
        request.sender.kind === "agent" &&
        request.sender.agentId === sender.agentId &&
        this.#deliveriesOfMessage(request.id).some((delivery) => delivery.recipientAgentId === agentId) &&
        !answered.has(`${request.id}:${agentId}`),
    );
  }

  #messagesBySenderTaskId(senderTaskId: string): readonly StoredMessage[] {
    this.#keptMessagesBySenderTaskId = extendKeptIndex(
      this.#keptMessagesBySenderTaskId,
      this.#state.messages,
      () => new Map(),
      (index, message) => {
        if (!message.senderTaskId || message.sender.kind !== "agent" || message.expectsReply === false) return;
        const list = index.get(message.senderTaskId);
        if (list) list.push(message);
        else index.set(message.senderTaskId, [message]);
      },
    );
    return this.#keptMessagesBySenderTaskId.index.get(senderTaskId) ?? [];
  }

  pendingMessagingReturns(
    linkId: string,
    platformMessageId: string | null,
    onlyThisMessage: boolean,
  ): MessagingReturnRequest[] {
    const messages = this.#messagesById();
    const returnOf = (delivery: StoredDelivery) => messages.get(delivery.messageId)?.messagingReturn;
    const onLink = this.#openDeliveries().filter((delivery) => returnOf(delivery)?.linkId === linkId);
    const forMessage = onLink.filter((delivery) => returnOf(delivery)?.platformMessageId === platformMessageId);
    const linked = forMessage.length > 0 || onlyThisMessage ? forMessage : onLink;
    const linkedIds = new Set(linked.map((delivery) => delivery.id));
    const requests = new Map<string, MessagingReturnRequest>();
    for (const delivery of linked) {
      const agentId = delivery.recipientAgentId;
      const lane = this.#laneOf(delivery, messages);
      if (delivery.status !== "queued") {
        requests.set(agentId, { agentId, lane, started: true, behindOtherWork: false });
        continue;
      }
      if (requests.has(agentId)) continue;
      const firstQueued = this.#queuedFor(agentId).find(
        (candidate) =>
          !waitsForPlanContinuation(candidate) &&
          this.#laneOf(candidate, messages) === lane &&
          !this.#isHeldReply(candidate, messages),
      );
      const behindOtherWork =
        this.laneActive(agentId, lane) || (firstQueued !== undefined && !linkedIds.has(firstQueued.id));
      requests.set(agentId, { agentId, lane, started: false, behindOtherWork });
    }
    return [...requests.values()];
  }

  handedToTeammate(linkId: string, platformMessageId: string): boolean {
    return this.#state.messages.some(
      ({ id, messagingReturn, expectsReply }) =>
        messagingReturn?.linkId === linkId &&
        messagingReturn.platformMessageId === platformMessageId &&
        expectsReply !== false &&
        this.#deliveriesOfMessage(id).some(({ status }) => !FAILED_HANDOFF_STATUSES.has(status)),
    );
  }

  messagingRequestText({ linkId, platformMessageId }: MessagingOrigin): string | null {
    const request = this.#state.messages.find(
      ({ sender, messaging }) =>
        sender.kind === "user" && messaging?.linkId === linkId && messaging.platformMessageId === platformMessageId,
    );
    return request?.text ?? null;
  }

  unresolvedMessagingDeliveries(linkId: string): DeliveryContext[] {
    return this.#contexts(
      this.#openDeliveries()
        .filter((delivery) => this.#messageById(delivery.messageId)?.messaging?.linkId === linkId)
        .sort(compareQueueOrder),
    );
  }

  enqueue = Effect.fn("MailboxStore.enqueue")(function* (
    this: MailboxStore,
    input: EnqueueInput,
  ): Effect.fn.Return<QueuedMessageReceipt, StoredStateFailure> {
    try {
      if (input.idempotencyKey) {
        const existingMessageId = this.#state.idempotency[input.idempotencyKey];
        if (existingMessageId) return this.#receipt(existingMessageId);
      }

      const recipients = [...new Set(input.recipientAgentIds)];
      const validateRecipients = this.prepareDelivery(recipients);
      if (recipients.length === 0) throw new Error(sourceText("error.backend.recipientRequired"));
      if (input.taskId !== undefined && recipients.length !== 1) throw new Error("A task message has one recipient.");
      if (recipients.length > INPUT_LIMITS.messageRecipients) {
        throw new Error(sourceText("error.backend.recipientLimit", { limit: INPUT_LIMITS.messageRecipients }));
      }
      if (recipients.some((id) => !id || id.length > INPUT_LIMITS.identifier)) {
        throw new Error("A message recipient is invalid.");
      }
      if (input.idempotencyKey !== undefined && input.idempotencyKey.length > INPUT_LIMITS.identifier) {
        throw new Error("The idempotency key is too long.");
      }

      const text = input.text.trim();
      if (text.length > INPUT_LIMITS.messageText) throw new Error(sourceText("error.agent.messageTooLong"));

      const drafts = (input.draftIds ?? []).map((id) => {
        const draft = this.#state.drafts.find((candidate) => candidate.id === id);
        if (!draft) throw draftGone(id);
        if (draft.ownerEditId) throw new Error(sourceText("error.backend.attachmentInQueueEdit"));
        return draft;
      });
      if (drafts.length !== new Set(input.draftIds ?? []).size) {
        throw new Error("Duplicate attachment draft.");
      }
      const voiceDraft = this.#voiceRecordingDraft(input.voiceRecordingDraftId, input.sender, drafts);
      const sources = [...drafts, ...(input.sourcePaths ?? [])];
      if (!text && sources.length === 0 && !voiceDraft) throw new Error(sourceText("error.backend.messageEmpty"));
      if (sources.length > MAX_ATTACHMENTS) {
        throw new Error(sourceText("error.backend.attachLimit", { limit: MAX_ATTACHMENTS }));
      }

      const createdAt = new Date().toISOString();
      const messageId = randomUUID();
      const attachments = yield* this.#files
        .commitMessageTransfer(messageId, input.sender, recipients, messageId, createdAt, sources)
        .pipe(toStoredStateFailure);
      const voiceTransferId = voiceRecordingTransferId(messageId);
      const removeTransfers = Effect.all(
        [
          this.#files.remove(this.#files.transferRoot(messageId)),
          this.#files.remove(this.#files.transferRoot(voiceTransferId)),
        ],
        { discard: true },
      ).pipe(toStoredStateFailure);
      const voiceRecording = voiceDraft
        ? yield* this.#files
            .commitMessageTransfer(voiceTransferId, input.sender, recipients, messageId, createdAt, [voiceDraft])
            .pipe(
              Effect.map(([committed]) => committed && { ...committed, mimeType: voiceDraft.mimeType }),
              toStoredStateFailure,
              Effect.tapError(() => removeTransfers),
            )
        : undefined;
      try {
        validateRecipients();
        if (input.reminder && !input.reminder.current()) throw new Error(sourceText("error.agent.followUpsStale"));
        input.unsavedThread?.makeRoom();
      } catch (error) {
        yield* removeTransfers;
        throw error;
      }
      const committedByDraftId = new Map(drafts.map((draft, index) => [draft.id, attachments[index]] as const));
      const messaging = input.messaging ?? this.#answerReturn(input, recipients);
      const message: StoredMessage = {
        ...(input.channelId === undefined ? {} : { channelId: input.channelId }),
        ...(messaging ? { messaging } : {}),
        ...(input.messagingReturn ? { messagingReturn: input.messagingReturn } : {}),
        ...(input.taskId ? { taskId: input.taskId } : {}),
        ...(input.senderTaskId ? { senderTaskId: input.senderTaskId } : {}),
        ...(input.senderChannelId ? { senderChannelId: input.senderChannelId } : {}),
        ...((input.taskId || input.senderTaskId) && input.heldRequestIds?.length
          ? { heldRequestIds: [...input.heldRequestIds] }
          : {}),
        id: messageId,
        sender: storedSender(input.sender),
        ...(input.sender.kind === "user" && input.senderMember ? { senderMember: input.senderMember } : {}),
        ...(input.sender.kind === "agent" && input.requesterIds?.length
          ? { requesterIds: [...input.requesterIds] }
          : {}),
        text: rewriteAttachmentReferences(text, (reference) => {
          const attachment = committedByDraftId.get(reference.attachmentId);
          return attachment ? { attachmentId: attachment.id, name: attachment.name } : null;
        }),
        attachments,
        ...(voiceRecording ? { voiceRecording } : {}),
        replyToMessageId: input.replyToMessageId ?? null,
        ...(input.requestTurnId ? { requestTurnId: input.requestTurnId } : {}),
        ...(input.startedByTurnId ? { startedByTurnId: input.startedByTurnId } : {}),
        ...(input.expectsReply === false ? { expectsReply: false as const } : {}),
        ...(input.welcome ? { welcome: true as const } : {}),
        ...(input.agentSetup ? { agentSetup: true as const } : {}),
        ...(input.reminder
          ? { reminder: true as const, ...(input.reminder.ref ? { reminderRef: input.reminder.ref } : {}) }
          : {}),
        ...(input.takeoverAnswer ? { takeoverAnswer: true as const } : {}),
        ...(input.fromScript ? { fromScript: true as const } : {}),
        ...(input.workflowRunReport ? { workflowRunReport: input.workflowRunReport } : {}),
        createdAt,
      };
      const deliveries = recipients.map<StoredDelivery>((recipientAgentId) => ({
        id: randomUUID(),
        messageId,
        recipientAgentId,
        queueOrder: this.#nextQueueOrder(recipientAgentId),
        status: "queued",
        turnId: null,
        error: null,
        createdAt,
      }));

      this.#state.messages.push(message);
      recordRestartActivity();
      this.#state.deliveries.push(...deliveries);
      if (input.idempotencyKey) this.#rememberIdempotencyKey(input.idempotencyKey, messageId);
      const usedDrafts = voiceDraft ? [...drafts, voiceDraft] : drafts;
      this.#state.drafts = this.#state.drafts.filter((draft) => !usedDrafts.includes(draft));
      this.#changes.messageIds.add(messageId);
      for (const delivery of deliveries) this.#changes.deliveryIds.add(delivery.id);
      for (const draft of usedDrafts) this.#changes.draftIds.add(draft.id);
      try {
        const thread = input.unsavedThread;
        if (thread) {
          withTransaction(this.#database.connection, () => {
            thread.save();
            this.#persist();
          });
          this.#clearChanges();
        } else this.#persist();
      } catch (error) {
        const deliveryIds = new Set(deliveries.map((delivery) => delivery.id));
        this.#state.messages = this.#state.messages.filter((candidate) => candidate.id !== messageId);
        this.#state.deliveries = this.#state.deliveries.filter((candidate) => !deliveryIds.has(candidate.id));
        if (input.idempotencyKey && this.#state.idempotency[input.idempotencyKey] === messageId) {
          this.forgetIdempotencyKey(input.idempotencyKey);
        }
        for (const draft of usedDrafts) {
          if (!this.#state.drafts.some((candidate) => candidate.id === draft.id)) {
            this.#state.drafts.push(draft);
          }
        }
        yield* removeTransfers;
        throw error;
      }
      input.unsavedThread?.saved();
      yield* this.#files.removeAttachmentDirectories(usedDrafts.map((draft) => draft.path)).pipe(Effect.ignore);
      return this.#receipt(messageId);
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, this.#holdEnqueueDrafts).bind(this);

  #voiceRecordingDraft(
    id: string | undefined,
    sender: { kind: string },
    attached: readonly StoredDraft[],
  ): StoredDraft | undefined {
    if (id === undefined) return undefined;
    const draft = this.#state.drafts.find((candidate) => candidate.id === id);
    if (
      !draft ||
      draft.ownerEditId ||
      sender.kind !== "user" ||
      attached.includes(draft) ||
      playableMediaKind(draft.mimeType) !== "audio"
    )
      throw new Error("Invalid voice recording draft.");
    return draft;
  }

  commitChannelAttachments = Effect.fn("MailboxStore.commitChannelAttachments")(function* (
    this: MailboxStore,
    input: {
      channelId: string;
      messageId: string;
      text: string;
      draftIds: string[];
      voiceRecordingDraftId?: string | undefined;
      sourcePaths?: string[];
      sender?: StoredMessage["sender"];
      assertOpen?: () => void;
    },
  ): Effect.fn.Return<CommittedChannelAttachments, StoredStateFailure> {
    try {
      const ids = new Set(input.draftIds);
      if (ids.size !== input.draftIds.length) throw new Error("Duplicate attachment drafts.");
      const drafts = input.draftIds.map((id) => {
        const draft = this.#state.drafts.find((candidate) => candidate.id === id);
        if (!draft) throw draftGone(id);
        if (draft.ownerEditId) throw new Error(sourceText("error.backend.attachmentInQueueEdit"));
        return draft;
      });
      const sources = [...drafts, ...(input.sourcePaths ?? [])];
      if (sources.length > MAX_ATTACHMENTS)
        throw new Error(sourceText("error.backend.attachLimit", { limit: MAX_ATTACHMENTS }));
      const sender: StoredMessage["sender"] = input.sender ?? { kind: "user" };
      const voiceDraft = this.#voiceRecordingDraft(input.voiceRecordingDraftId, sender, drafts);
      const consumed = voiceDraft ? [...drafts, voiceDraft] : drafts;
      const consumedIds = new Set(consumed.map(({ id }) => id));
      const createdAt = new Date().toISOString();
      const attachments = yield* this.#files
        .commitMessageTransfer(input.messageId, sender, [], input.messageId, createdAt, sources)
        .pipe(toStoredStateFailure);
      const voiceTransferId = voiceRecordingTransferId(input.messageId);
      const discard = Effect.all(
        [
          this.#files.remove(this.#files.transferRoot(input.messageId)),
          this.#files.remove(this.#files.transferRoot(voiceTransferId)),
        ],
        { discard: true },
      ).pipe(toStoredStateFailure);
      const voiceRecording = voiceDraft
        ? yield* this.#files
            .commitMessageTransfer(voiceTransferId, sender, [], input.messageId, createdAt, [voiceDraft])
            .pipe(
              Effect.map(([committed]) => committed && { ...committed, mimeType: voiceDraft.mimeType }),
              toStoredStateFailure,
              Effect.tapError(() => discard),
            )
        : undefined;
      yield* storedSync(() => input.assertOpen?.()).pipe(Effect.tapError(() => discard));
      const committedByDraftId = new Map(drafts.map((draft, index) => [draft.id, attachments[index]] as const));
      const message: StoredMessage = {
        channelId: input.channelId,
        id: input.messageId,
        sender,
        text: rewriteAttachmentReferences(input.text, (reference) => {
          const attachment = committedByDraftId.get(reference.attachmentId);
          return attachment ? { attachmentId: attachment.id, name: attachment.name } : null;
        }),
        attachments,
        ...(voiceRecording ? { voiceRecording } : {}),
        replyToMessageId: null,
        createdAt,
      };
      this.#state.messages.push(message);
      this.#state.drafts = this.#state.drafts.filter((draft) => !consumedIds.has(draft.id));
      this.#changes.messageIds.add(message.id);
      for (const id of consumedIds) this.#changes.draftIds.add(id);
      try {
        this.#persist("channel.attachments-committed", `mailbox:channel-attachments:${input.messageId}`);
      } catch (error) {
        this.#state.messages = this.#state.messages.filter((candidate) => candidate !== message);
        for (const draft of consumed)
          if (!this.#state.drafts.some((candidate) => candidate.id === draft.id)) this.#state.drafts.push(draft);
        yield* discard;
        throw error;
      }
      const paths = consumed.map(({ path }) => path);
      return {
        text: message.text,
        attachments: attachments.map(toAttachmentSummary),
        ...(voiceRecording ? { voiceRecording: toAttachmentSummary(voiceRecording) } : {}),
        accept: this.#files.removeAttachmentDirectories(paths).pipe(Effect.ignore),
        revert: storedSync(() => this.#restoreChannelDrafts(message, consumed)).pipe(
          Effect.andThen(discard.pipe(Effect.ignore)),
          Effect.uninterruptible,
        ),
      };
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, this.#holdChannelDrafts).bind(this);

  #restoreChannelDrafts(message: StoredMessage, consumed: readonly StoredDraft[]): void {
    const { messages, drafts } = this.#state;
    const changes = this.#snapshotChanges();
    const available = new Set(drafts.map(({ id }) => id));
    const returned = drafts.slice();
    for (const draft of consumed) {
      if (!available.has(draft.id)) returned.push(draft);
      this.#changes.draftIds.add(draft.id);
    }
    this.#changes.messageIds.add(message.id);
    this.#state.drafts = returned;
    this.#state.messages = messages.filter((row) => row !== message);
    try {
      this.#persist("channel.attachments-reverted", `mailbox:channel-attachments-reverted:${message.id}`);
    } catch (error) {
      this.#state.drafts = drafts;
      this.#state.messages = messages;
      this.#restoreChanges(changes);
      throw error;
    }
  }

  listQueue(agentId: string): QueueSnapshot {
    const executionMessageIds = this.#executionMessageIds();
    const positions = this.#queuedPositions(agentId);
    const messages = this.#messagesById();
    const recipientDeliveries = this.#deliveriesFor(agentId);
    const welcome = this.#openDeliveriesOf(agentId).some(
      (delivery) => WELCOME_PENDING_STATUSES.has(delivery.status) && messages.get(delivery.messageId)?.welcome === true,
    );
    return {
      agentId,
      ...(welcome ? { welcome: true as const } : {}),
      deliveries: recipientDeliveries
        .filter((delivery) => !executionMessageIds.has(delivery.messageId))
        .sort(compareQueueOrder)
        .flatMap((delivery) => this.#listedDelivery(delivery, positions, messages)),
    };
  }

  queuedDeliveryPositions(agentId: string): Map<string, number> {
    const positions = this.#queuedPositions(agentId);
    if (positions.size === 0) return positions;
    const executionMessageIds = this.#executionMessageIds();
    const messages = this.#messagesById();
    for (const delivery of this.#openDeliveriesOf(agentId))
      if (
        positions.has(delivery.id) &&
        (executionMessageIds.has(delivery.messageId) || !this.#listedMessage(delivery, messages))
      )
        positions.delete(delivery.id);
    return positions;
  }

  listActiveQueues(agentIds: readonly string[], failedTurns: ReadonlyMap<string, string>): QueueSnapshot[] {
    const targets = new Set(agentIds);
    const executionMessageIds = this.#executionMessageIds();
    const messages = this.#messagesById();
    const welcomes = new Set<string>();
    const open = new Map<string, StoredDelivery[]>();
    const failures = this.#currentFailures(targets, failedTurns);
    for (const agentId of targets)
      for (const delivery of [...this.#openDeliveriesOf(agentId), ...failures]) {
        if (delivery.recipientAgentId !== agentId) continue;
        if (WELCOME_PENDING_STATUSES.has(delivery.status) && messages.get(delivery.messageId)?.welcome === true)
          welcomes.add(agentId);
        if (executionMessageIds.has(delivery.messageId)) continue;
        const list = open.get(agentId);
        if (list) list.push(delivery);
        else open.set(agentId, [delivery]);
      }
    return [...targets].map((agentId) => {
      const deliveries = open.get(agentId) ?? [];
      const positions = deliveries.length > 0 ? this.#queuedPositions(agentId) : new Map<string, number>();
      return {
        agentId,
        ...(welcomes.has(agentId) ? { welcome: true as const } : {}),
        deliveries: deliveries
          .sort(compareQueueOrder)
          .flatMap((delivery) => this.#listedDelivery(delivery, positions, messages)),
      };
    });
  }

  queuedExecutionDeliveryIds(agentId: string): string[] {
    const executionMessageIds = this.#executionMessageIds();
    return this.#queuedFor(agentId)
      .filter((delivery) => !waitsUnseen(delivery) && executionMessageIds.has(delivery.messageId))
      .map((delivery) => delivery.id);
  }

  taskRoutineDeliveries(agentId: string): QueueDelivery[] {
    const messages = this.#messagesById();
    const deliveries = this.#deliveriesFor(agentId).filter((delivery) => {
      const message = messages.get(delivery.messageId);
      return message?.taskId && message.sender.kind === "routine";
    });
    if (deliveries.length === 0) return [];
    const positions = this.#queuedPositions(agentId);
    return deliveries.map((delivery) =>
      this.#publicDelivery(delivery, positions, this.#requireMessage(delivery.messageId, messages)),
    );
  }

  #executionMessageIds(): ReadonlySet<string> {
    this.#keptExecutionMessageIds = extendKeptIndex(
      this.#keptExecutionMessageIds,
      this.#state.messages,
      () => new Set(),
      (ids, message) => {
        if (message.channelId || message.messaging || message.taskId || isHiddenTrigger(message)) ids.add(message.id);
      },
    );
    return this.#keptExecutionMessageIds.index;
  }

  awaitedThreadRequests(): AwaitedThreadRequest[] {
    let holders: ReadonlyMap<string, ReadonlySet<string>> | undefined;
    return this.#awaitedThreadCandidates().flatMap(({ request, completed }) => {
      if (completed) {
        holders ??= this.#requestHolders();
        if (!this.#heldByOwnWork(request.recipientAgentId, request.messageId, holders)) return [];
      }
      return [{ ...request }];
    });
  }

  #awaitedThreadCandidates(): AwaitedThreadCandidate[] {
    const kept = this.#taskRequestDeliveries();
    const answered = this.#answeredKeys();
    kept.requests = kept.requests.filter(
      ({ delivery, message }) =>
        !answered.has(`${message.id}:${delivery.recipientAgentId}`) ||
        (isActiveDelivery(delivery)
          ? this.onlyAcknowledged(delivery.recipientAgentId, message.id)
          : !this.hasResultFrom(delivery.recipientAgentId, message.id)),
    );
    return kept.requests.flatMap(({ delivery, message }): AwaitedThreadCandidate[] => {
      if (this.hasResultFrom(delivery.recipientAgentId, message.id)) return [];
      const completed = delivery.status === "completed";
      const status = completed
        ? "running"
        : isOneOf(AGENT_TASK_AWAITED_STATES, delivery.status)
          ? delivery.status
          : null;
      if (!status) return [];
      return [
        {
          completed,
          request: {
            deliveryId: delivery.id,
            senderAgentId: message.sender.agentId,
            taskId: message.senderTaskId,
            messageId: message.id,
            recipientAgentId: delivery.recipientAgentId,
            status,
          },
        },
      ];
    });
  }

  #taskRequestDeliveries(): KeptTaskRequestDeliveries {
    const { messages, deliveries } = this.#state;
    const kept = this.#keptTaskRequestDeliveries;
    const extendable =
      kept?.messages === messages &&
      kept.deliveries === deliveries &&
      kept.messagesLength <= messages.length &&
      kept.deliveriesLength <= deliveries.length &&
      (kept.orphans === 0 || kept.messagesLength === messages.length);
    const index: KeptTaskRequestDeliveries = extendable
      ? kept
      : { messages, messagesLength: 0, deliveries, deliveriesLength: 0, requests: [], orphans: 0 };
    if (index.deliveriesLength < deliveries.length) {
      const messagesById = this.#messagesById();
      for (const delivery of deliveries.slice(index.deliveriesLength)) {
        const message = messagesById.get(delivery.messageId);
        if (!message) index.orphans += 1;
        else if (isTaskRequest(message)) index.requests.push({ delivery, message });
      }
    }
    index.messagesLength = messages.length;
    index.deliveriesLength = deliveries.length;
    this.#keptTaskRequestDeliveries = index;
    return index;
  }

  savedStateGeneration(): number | null {
    if (this.#hasUnsavedChanges()) return null;
    const source = this.#generationSource;
    const state = this.#state;
    if (
      source?.messages !== state.messages ||
      source.deliveries !== state.deliveries ||
      source.idempotency !== state.idempotency
    ) {
      this.#stateGeneration += 1;
      this.#generationSource = {
        messages: state.messages,
        deliveries: state.deliveries,
        idempotency: state.idempotency,
      };
    }
    return this.#stateGeneration;
  }

  #hasUnsavedChanges(): boolean {
    return Object.values(this.#changes).some((keys) => keys.size > 0);
  }

  #messagesById(): ReadonlyMap<string, StoredMessage> {
    this.#keptMessagesById = extendKeptIndex(
      this.#keptMessagesById,
      this.#state.messages,
      () => new Map(),
      (index, message) => index.set(message.id, message),
    );
    return this.#keptMessagesById.index;
  }

  #messageById(id: string | null | undefined): StoredMessage | undefined {
    return id ? this.#messagesById().get(id) : undefined;
  }

  #deliveryById(id: string): StoredDelivery | undefined {
    this.#keptDeliveriesById = extendKeptIndex(
      this.#keptDeliveriesById,
      this.#state.deliveries,
      () => new Map(),
      (index, delivery) => {
        if (!index.has(delivery.id)) index.set(delivery.id, delivery);
      },
    );
    return this.#keptDeliveriesById.index.get(id);
  }

  #agentDelivery(agentId: string, deliveryId: string): StoredDelivery | undefined {
    const delivery = this.#deliveryById(deliveryId);
    return delivery?.recipientAgentId === agentId ? delivery : undefined;
  }

  #deliveriesOfMessage(messageId: string): readonly StoredDelivery[] {
    this.#keptDeliveriesByMessage = extendKeptIndex(
      this.#keptDeliveriesByMessage,
      this.#state.deliveries,
      () => new Map(),
      addDeliveryOfMessage,
    );
    return this.#keptDeliveriesByMessage.index.get(messageId) ?? [];
  }

  taskIdForDelivery(deliveryId: string): string | null {
    const delivery = this.#deliveryById(deliveryId);
    return delivery ? this.#taskIdOf(delivery) : null;
  }

  openWelcomeDelivery(agentId: string): Pick<StoredDelivery, "id" | "status" | "turnId"> | undefined {
    const messages = this.#messagesById();
    return this.#openDeliveriesOf(agentId).find(
      (delivery) => WELCOME_PENDING_STATUSES.has(delivery.status) && messages.get(delivery.messageId)?.welcome === true,
    );
  }

  isWelcomeDelivery(deliveryId: string): boolean {
    return this.#messageOfDelivery(deliveryId)?.welcome === true;
  }

  isReminderDelivery(deliveryId: string): boolean {
    return this.#messageOfDelivery(deliveryId)?.reminder === true;
  }

  isScriptDelivery(deliveryId: string): boolean {
    return this.#messageOfDelivery(deliveryId)?.fromScript === true;
  }

  isTakeoverAnswerDelivery(deliveryId: string): boolean {
    return this.#messageOfDelivery(deliveryId)?.takeoverAnswer === true;
  }

  isHiddenTriggerDelivery(deliveryId: string): boolean {
    const message = this.#messageOfDelivery(deliveryId);
    return message !== undefined && isHiddenTrigger(message);
  }

  reminderReference(deliveryId: string): ReminderReference | undefined {
    return this.#messageOfDelivery(deliveryId)?.reminderRef;
  }

  isAgentSetupDelivery(deliveryId: string): boolean {
    return this.#messageOfDelivery(deliveryId)?.agentSetup === true;
  }

  #messageOfDelivery(deliveryId: string): StoredMessage | undefined {
    const delivery = this.#deliveryById(deliveryId);
    return delivery ? this.#messageById(delivery.messageId) : undefined;
  }

  #taskIdOf(delivery: StoredDelivery, messages?: ReadonlyMap<string, StoredMessage>): string | null {
    const message = messages ? messages.get(delivery.messageId) : this.#messageById(delivery.messageId);
    return message?.taskId ?? null;
  }

  #laneOf(delivery: StoredDelivery, messages?: ReadonlyMap<string, StoredMessage>): string | null {
    const message = messages ? messages.get(delivery.messageId) : this.#messageById(delivery.messageId);
    if (message?.taskId) return message.taskId;
    if (message?.channelId) return channelLane(message.channelId);
    return message?.messaging && this.#usesMessagingLane(delivery.recipientAgentId, message.messaging.linkId)
      ? MESSAGING_LANE
      : null;
  }

  useMessagingLane(uses: (agentId: string, linkId: string) => boolean): void {
    this.#usesMessagingLane = uses;
  }

  inMessagingLane(agentId: string, linkId: string): boolean {
    return this.#usesMessagingLane(agentId, linkId);
  }

  planWaitedForUser(agentId: string, turnId: string): boolean {
    return this.#deliveriesOfTurn(agentId, turnId).some((delivery) => delivery.planWaits === true);
  }

  turnEnded(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    return delivery !== undefined && delivery.turnId !== null && !isActiveDelivery(delivery);
  }

  sentWaitReminders(agentId: string): ReadonlySet<string> {
    return new Set(
      this.#deliveriesFor(agentId).flatMap((delivery) =>
        delivery.waitReminders &&
        (delivery.status === "running" ||
          delivery.status === "completed" ||
          delivery.status === "interrupted" ||
          delivery.planContinuation !== undefined)
          ? delivery.waitReminders
          : [],
      ),
    );
  }

  laneIdForDelivery(deliveryId: string): string | null {
    const delivery = this.#deliveryById(deliveryId);
    return delivery ? this.#laneOf(delivery) : null;
  }

  channelLanes(agentId: string): string[] {
    return this.#lanesWithWork(agentId, false).filter((lane) => laneChannelId(lane) !== null);
  }

  sideLanes(agentId: string, queuedOnly = false): string[] {
    return this.#lanesWithWork(agentId, queuedOnly).filter(
      (lane) => lane === MESSAGING_LANE || laneChannelId(lane) !== null,
    );
  }

  #lanesWithWork(agentId: string, queuedOnly: boolean): string[] {
    const deliveries = queuedOnly ? this.#queuedFor(agentId) : this.#openDeliveriesOf(agentId);
    if (deliveries.length === 0) return [];
    const messages = this.#messagesById();
    const lanes = new Set<string>();
    for (const delivery of deliveries) {
      const lane = this.#laneOf(delivery, messages);
      if (lane !== null) lanes.add(lane);
    }
    return [...lanes];
  }

  #contexts(deliveries: StoredDelivery[]): DeliveryContext[] {
    if (deliveries.length === 0) return [];
    const positions = deliveries.some((delivery) => delivery.status === "queued")
      ? this.#queuedPositions()
      : new Map<string, number>();
    const messages = this.#messagesById();
    return deliveries.map((delivery) => this.#context(delivery, positions, messages));
  }

  queuedThreadDeliveryIds(agentId: string): string[] {
    const messages = this.#messagesById();
    return this.#queuedFor(agentId)
      .filter((delivery) => {
        const message = messages.get(delivery.messageId);
        return (
          Boolean(message?.taskId) &&
          !message?.channelId &&
          !message?.messaging &&
          !(message && isHiddenTrigger(message)) &&
          !waitsUnseen(delivery) &&
          !this.#isHeldReply(delivery, messages)
        );
      })
      .map((delivery) => delivery.id);
  }

  queuedRequestIdsFrom(agentId: string, senderAgentId: string, askedHere: (messageId: string) => boolean): string[] {
    const messages = this.#messagesById();
    return this.#queuedFor(agentId)
      .filter((delivery) => {
        const message = messages.get(delivery.messageId);
        return (
          message?.sender.kind === "agent" &&
          message.sender.agentId === senderAgentId &&
          !message.channelId &&
          !message.messaging &&
          !isHiddenTrigger(message) &&
          !waitsForPlanContinuation(delivery) &&
          (message.taskId ? this.#isThreadRequest(agentId, message) && askedHere(message.id) : !isAnswer(message))
        );
      })
      .map((delivery) => delivery.id);
  }

  queuedTaskIds(agentId: string): string[] {
    const ids = new Set<string>();
    const messages = this.#messagesById();
    for (const delivery of this.#queuedFor(agentId)) {
      const taskId = this.#taskIdOf(delivery, messages);
      if (taskId) ids.add(taskId);
    }
    return [...ids];
  }

  queuedTaskMessages(
    agentId: string,
    taskId: string,
    options: { teammateAnswers?: boolean } = {},
  ): Array<{ deliveryId: string; text: string; createdAt: string }> {
    return this.#queuedFor(agentId).flatMap((delivery) => {
      if (waitsUnseen(delivery)) return [];
      const message = this.#requireMessage(delivery.messageId);
      if (message.taskId !== taskId) return [];
      if (
        options.teammateAnswers === false &&
        message.sender.kind === "agent" &&
        message.sender.agentId !== agentId &&
        !this.#isThreadRequest(agentId, message)
      )
        return [];
      return [{ deliveryId: delivery.id, text: message.text, createdAt: message.createdAt }];
    });
  }

  waitingUserMessages(agentId: string, taskId: string): DeliveryContext[] {
    return this.queuedTaskMessages(agentId, taskId).flatMap(({ deliveryId }) => {
      const context = this.getDelivery(deliveryId);
      return context?.delivery.sender.kind === "user" && !this.isHiddenTriggerDelivery(deliveryId) ? [context] : [];
    });
  }

  waitingAgentMessages(agentId: string, taskId: string | null): number {
    const messages = this.#messagesById();
    return this.#queuedFor(agentId).filter((delivery) => {
      const message = messages.get(delivery.messageId);
      return (
        message?.sender.kind === "agent" &&
        !isHiddenTrigger(message) &&
        !waitsForPlanContinuation(delivery) &&
        this.#laneOf(delivery, messages) === taskId
      );
    }).length;
  }

  taskWork(agentId: string): Map<string, TaskWork> {
    const works = new Map<string, TaskWork>();
    const workOf = (taskId: string): TaskWork => {
      const existing = works.get(taskId);
      if (existing) return existing;
      const work: TaskWork = {
        queuedMessages: [],
        queue: [],
        queuedTakeoverAnswer: false,
        queuedContinuation: false,
        active: false,
      };
      works.set(taskId, work);
      return work;
    };
    const queued: StoredDelivery[] = [];
    const continued: StoredDelivery[] = [];
    const active: StoredDelivery[] = [];
    for (const delivery of this.#openDeliveriesOf(agentId)) {
      if (delivery.status === "queued") {
        if (continuesAnsweredMessage(delivery)) continued.push(delivery);
        else if (!waitsForPlanContinuation(delivery)) queued.push(delivery);
      } else if (delivery.status === "starting" || delivery.status === "running") active.push(delivery);
    }
    if (queued.length === 0 && continued.length === 0 && active.length === 0) return works;
    const messages = this.#messagesById();
    for (const delivery of continued) {
      const taskId = this.#taskIdOf(delivery, messages);
      if (taskId) workOf(taskId).queuedContinuation = true;
    }
    for (const delivery of active) {
      const taskId = this.#taskIdOf(delivery, messages);
      if (taskId) workOf(taskId).active = true;
    }
    const queuedByTask = new Map<string, Array<{ delivery: StoredDelivery; message: StoredMessage }>>();
    for (const delivery of queued.sort(compareQueueOrder)) {
      const message = messages.get(delivery.messageId);
      if (!message?.taskId) continue;
      const items = queuedByTask.get(message.taskId) ?? [];
      items.push({ delivery, message });
      queuedByTask.set(message.taskId, items);
    }
    for (const [taskId, queuedItems] of queuedByTask) {
      const work = workOf(taskId);
      const items = queuedItems.filter(({ message }) => !message.takeoverAnswer);
      work.queuedTakeoverAnswer = items.length < queuedItems.length;
      const positions = new Map(items.map(({ delivery }, index) => [delivery.id, index + 1]));
      for (const { delivery, message } of items) {
        work.queuedMessages.push({ deliveryId: delivery.id, text: message.text, createdAt: message.createdAt });
        work.queue.push(this.#publicDelivery(delivery, positions, message));
      }
    }
    return works;
  }

  holdMainLaneForFinishCheck(turnId: string, agentId: string, deliveryIds: readonly string[]): void {
    this.#finishCheckHolds.set(turnId, { agentId, deliveryIds: new Set(deliveryIds) });
  }

  releaseMainLaneAfterFinishCheck(turnId: string): boolean {
    return this.#finishCheckHolds.delete(turnId);
  }

  #inFinishCheck(agentId: string): boolean {
    for (const hold of this.#finishCheckHolds.values()) if (hold.agentId === agentId) return true;
    return false;
  }

  deliveryInFinishCheck(deliveryId: string): boolean {
    for (const hold of this.#finishCheckHolds.values()) if (hold.deliveryIds.has(deliveryId)) return true;
    return false;
  }

  #activeOrInFinishCheck(delivery: StoredDelivery): boolean {
    return isActiveDelivery(delivery) || this.deliveryInFinishCheck(delivery.id);
  }

  earlierTurnIds(deliveryId: string): readonly string[] {
    const delivery = this.#deliveryById(deliveryId);
    return (delivery?.planContinuation?.turnIds ?? []).filter((turnId) => turnId !== delivery?.turnId);
  }

  deliveryForScripts(deliveryId: string) {
    const delivery = this.getDelivery(deliveryId)?.delivery;
    if (!delivery) return null;
    return {
      ...delivery,
      ...(this.deliveryInFinishCheck(deliveryId) ? { status: "running" as const } : {}),
      earlierTurnIds: this.earlierTurnIds(deliveryId),
    };
  }

  laneActive(agentId: string, taskId: string | null): boolean {
    if (taskId === null && this.#inFinishCheck(agentId)) return true;
    const messages = this.#messagesById();
    return this.#openDeliveriesOf(agentId).some(
      (delivery) =>
        (delivery.status === "starting" || delivery.status === "running") &&
        this.#laneOf(delivery, messages) === taskId,
    );
  }

  laneRunningTurnIds(agentId: string, taskId: string | null): string[] {
    const messages = this.#messagesById();
    const turnIds = this.#openDeliveriesOf(agentId).flatMap((delivery) =>
      delivery.status === "running" && delivery.turnId !== null && this.#laneOf(delivery, messages) === taskId
        ? [delivery.turnId]
        : [],
    );
    return [...new Set(turnIds)];
  }

  laneQueuedIds(agentId: string, taskId: string | null, withContinuations = false): string[] {
    const messages = this.#messagesById();
    return this.#queuedFor(agentId)
      .filter(
        (delivery) => (withContinuations || !waitsUnseen(delivery)) && this.#laneOf(delivery, messages) === taskId,
      )
      .map((delivery) => delivery.id);
  }

  taskBusy(agentId: string, taskId: string): boolean {
    const messages = this.#messagesById();
    return this.#openDeliveriesOf(agentId).some((delivery) => this.#taskIdOf(delivery, messages) === taskId);
  }

  taskAwaitsAgent(agentId: string, taskId: string, countsUpdates = false): boolean {
    const messages = this.#messagesById();
    return this.#openDeliveriesOf(agentId).some((delivery) => {
      const message = messages.get(delivery.messageId);
      return (
        message?.taskId === taskId &&
        message.sender.kind === "agent" &&
        (countsUpdates || !isInformationalTaskUpdate(message, delivery))
      );
    });
  }

  onlyReadsInformationalUpdates(agentId: string, taskId: string, activeTurnId: string | null): boolean {
    const messages = this.#messagesById();
    const open = this.#openDeliveriesOf(agentId).filter((delivery) => this.#taskIdOf(delivery, messages) === taskId);
    if (
      open.length === 0 ||
      !open.every((delivery) => isInformationalTaskUpdate(this.#requireMessage(delivery.messageId, messages), delivery))
    )
      return false;
    return (
      activeTurnId === null ||
      open.some(({ id, status, turnId }) =>
        turnId === null ? status === "starting" : turnId === activeTurnId && !this.steeredIntoOtherWork(id),
      )
    );
  }

  awaitsTeammate(agentId: string, taskId: string | null, turnIds: ReadonlySet<string> | null): boolean {
    const messages = this.#messagesById();
    const sourceTurnIds = turnIds === null ? null : this.#sourceTurnIds();
    const matchesRequest = (request: StoredMessage | undefined): request is StoredMessage =>
      request?.sender.kind === "agent" &&
      request.sender.agentId === agentId &&
      request.expectsReply !== false &&
      (request.senderTaskId ?? null) === taskId &&
      (turnIds === null || turnIds.has(sourceTurnIds?.get(request.id) ?? ""));
    const open = this.#openDeliveryIndex();
    for (const [recipientAgentId, deliveries] of open.openByAgent) {
      if (recipientAgentId === agentId) continue;
      for (const delivery of deliveries) {
        if (matchesRequest(messages.get(delivery.messageId))) return true;
      }
    }
    const holders = this.#requestHolders();
    for (const key of holders.keys()) {
      const split = key.lastIndexOf(":");
      const recipientAgentId = key.slice(0, split);
      if (recipientAgentId === agentId) continue;
      const requestId = key.slice(split + 1);
      if (!matchesRequest(messages.get(requestId))) continue;
      if (
        this.#deliveriesOfMessage(requestId).some(
          (delivery) => delivery.recipientAgentId === recipientAgentId && delivery.status === "completed",
        ) &&
        this.heldByTask(recipientAgentId, requestId, undefined, holders)
      )
        return true;
    }
    for (const { agentId: recipientAgentId, requestId } of this.#handedOnEntries().values()) {
      if (recipientAgentId === agentId) continue;
      if (!matchesRequest(messages.get(requestId))) continue;
      if (this.#deliveriesOfMessage(requestId).some((delivery) => delivery.recipientAgentId === recipientAgentId))
        return true;
    }
    return false;
  }

  answerQueuedFor(agentId: string, turnIds: ReadonlySet<string>): boolean {
    const sourceTurnIds = this.#sourceTurnIds();
    return this.#queuedFor(agentId).some(({ messageId }) => {
      const replyToMessageId = this.#messageById(messageId)?.replyToMessageId;
      const request = replyToMessageId ? this.#answeredRequestOf(agentId, { replyToMessageId }) : undefined;
      return request !== undefined && turnIds.has(sourceTurnIds.get(request.id) ?? "");
    });
  }

  teammateStillWorks(agentId: string, taskId: string | null): boolean {
    const messages = this.#messagesById();
    const matchesRequest = (request: StoredMessage | undefined): request is StoredMessage =>
      request?.sender.kind === "agent" &&
      request.sender.agentId === agentId &&
      request.expectsReply !== false &&
      (request.senderTaskId ?? null) === taskId;
    const open = this.#openDeliveryIndex();
    for (const [recipientAgentId, deliveries] of open.openByAgent) {
      if (recipientAgentId === agentId) continue;
      for (const delivery of deliveries) {
        if (delivery.status === "queued") continue;
        if (
          matchesRequest(messages.get(delivery.messageId)) &&
          !this.hasResultFrom(recipientAgentId, delivery.messageId)
        )
          return true;
      }
    }
    const holders = this.#requestHolders();
    for (const key of holders.keys()) {
      const split = key.lastIndexOf(":");
      const recipientAgentId = key.slice(0, split);
      if (recipientAgentId === agentId) continue;
      const requestId = key.slice(split + 1);
      if (!matchesRequest(messages.get(requestId))) continue;
      if (
        this.#deliveriesOfMessage(requestId).some(
          (delivery) => delivery.recipientAgentId === recipientAgentId && delivery.status === "completed",
        ) &&
        this.heldByTask(recipientAgentId, requestId, undefined, holders)
      )
        return true;
    }
    for (const { agentId: recipientAgentId, requestId } of this.#handedOnEntries().values()) {
      if (recipientAgentId === agentId) continue;
      if (!matchesRequest(messages.get(requestId))) continue;
      if (
        this.#deliveriesOfMessage(requestId).some(
          (delivery) => delivery.recipientAgentId === recipientAgentId && delivery.status !== "queued",
        )
      )
        return true;
    }
    return false;
  }

  #requestsOfTurn(agentId: string, firstTurnId: string | null | undefined): AgentRequest[] {
    const found = new Map<string, AgentRequest>();
    const turnIds = new Set(firstTurnId ? [firstTurnId] : []);
    for (const turnId of turnIds)
      for (const delivery of this.#deliveriesOfTurn(agentId, turnId)) {
        const message = this.#messageById(delivery.messageId);
        if (!message || message.channelId) continue;
        const behind = this.#turnAsking(agentId, message);
        if (behind !== null) turnIds.add(behind);
        else if (
          isRequestTo(message, agentId) &&
          HANDED_ON_STATUSES.has(delivery.status) &&
          this.chainOriginAgentId(message.id) !== agentId
        )
          found.set(message.id, message);
      }
    return [...found.values()];
  }

  #turnAsking(agentId: string, reply: StoredMessage): string | null {
    const request = isTeammateReply(reply) ? this.#answeredRequestOf(agentId, reply) : undefined;
    return (request && this.#sourceTurnIds().get(request.id)) ?? null;
  }

  #requestsBehindReply(agentId: string, messageId: string): AgentRequest[] {
    const reply = this.#messageById(messageId);
    return reply ? this.#requestsOfTurn(agentId, this.#turnAsking(agentId, reply)) : [];
  }

  #requestsBehindAnswer(agentId: string, messageId: string): AgentRequest[] {
    const reply = this.#messageById(messageId);
    return reply && isAnswer(reply) ? this.#requestsBehindReply(agentId, messageId) : [];
  }

  wroteTo(agentId: string, turnId: string, recipientAgentId: string): boolean {
    return this.attemptTurnIds(agentId, turnId).some((id) =>
      this.hasAgentMessageFromTurnTo(agentId, id, recipientAgentId, new Set()),
    );
  }

  #sentUnlinkedMessage(agentId: string, turnId: string, recipientAgentId: string): boolean {
    const turnIds = this.attemptTurnIds(agentId, turnId);
    const requestIds = new Set(
      turnIds.flatMap((id) => this.#deliveriesOfTurn(agentId, id).map(({ messageId }) => messageId)),
    );
    return turnIds.some((id) => this.hasAgentMessageFromTurnTo(agentId, id, recipientAgentId, requestIds));
  }

  #requestsBehindRequest(request: AgentRequest, askedAgentId: string): AgentRequest[] {
    return this.#requestsOfTurn(request.sender.agentId, this.#sourceTurnIds().get(request.id)).filter(
      ({ sender }) => sender.agentId !== askedAgentId,
    );
  }

  #handedOnEntries(): ReadonlyMap<string, HandedOnEntry> {
    const entries = new Map<string, HandedOnEntry>();
    const hold = (agentId: string, requests: readonly AgentRequest[]) => {
      for (const request of requests) {
        const key = `${agentId}:${request.id}`;
        if (entries.has(key)) continue;
        entries.set(key, { agentId, requestId: request.id });
        hold(request.sender.agentId, this.#requestsBehindRequest(request, agentId));
      }
    };
    const open = this.#openDeliveryIndex();
    const retryingUnread: StoredDelivery[] = [];
    for (const delivery of open.unreadReplies) {
      if (this.#replyWaitsForRetry(delivery.id)) retryingUnread.push(delivery);
    }
    for (const { messageId, recipientAgentId, turnId } of [
      ...this.#openDeliveries(),
      ...this.#heldRequestDeliveries(),
      ...retryingUnread,
    ]) {
      const message = this.#messageById(messageId);
      if (!message || message.channelId) continue;
      hold(
        recipientAgentId,
        this.#requestsBehindReply(recipientAgentId, messageId).filter(
          ({ sender }) => turnId === null || !this.wroteTo(recipientAgentId, turnId, sender.agentId),
        ),
      );
      if (isRequestTo(message, recipientAgentId) && !this.hasResultFrom(recipientAgentId, messageId))
        hold(message.sender.agentId, this.#requestsBehindRequest(message, recipientAgentId));
    }
    return entries;
  }

  #handedOnCheck(): HandedOnCheck {
    let entries: ReadonlyMap<string, HandedOnEntry> | undefined;
    return ({ recipientAgentId, messageId }) => {
      entries ??= this.#handedOnEntries();
      return entries.has(`${recipientAgentId}:${messageId}`);
    };
  }

  handedOnResults(agentId: string, messageIds: readonly string[]): HandedOnResult[] {
    const requests = messageIds.flatMap((id) => this.#requestsBehindAnswer(agentId, id));
    const earlier = requests.filter(({ id }) => !messageIds.includes(id));
    return this.#releasedResults(agentId, earlier, messageIds);
  }

  heldResultsAfter(deliveryId: string): (HandedOnResult & { agentId: string })[] {
    const delivery = this.#deliveryById(deliveryId);
    const message = delivery && this.#messageById(delivery.messageId);
    if (!message) return [];
    const { recipientAgentId } = delivery;
    const asked = isRequestTo(message, recipientAgentId);
    const agentId = asked ? message.sender.agentId : recipientAgentId;
    const requests = asked
      ? this.#requestsBehindRequest(message, recipientAgentId)
      : this.#requestsBehindAnswer(agentId, message.id);
    return this.#releasedResults(agentId, requests, [message.id]).map((result) => ({ ...result, agentId }));
  }

  #releasedResults(agentId: string, requests: readonly AgentRequest[], answerIds: readonly string[]): HandedOnResult[] {
    const handedOn = this.#handedOnCheck();
    return [...new Map(requests.map((request) => [request.id, request])).values()]
      .filter(({ id }) => !handedOn({ recipientAgentId: agentId, messageId: id }) && !this.heldByTask(agentId, id))
      .map(({ id, sender }) => ({
        requestId: id,
        requesterId: sender.agentId,
        heldTurnIds: this.#heldAnswerTurnIds(agentId, id, sender.agentId),
      }))
      .filter(({ requestId, heldTurnIds }) => {
        const heldAnswerIds = heldTurnIds.flatMap((turnId) => this.#messageIdsOfTurn(agentId, turnId));
        return !this.#comesFromPassedOnResult(agentId, requestId, [...answerIds, ...heldAnswerIds]);
      });
  }

  #comesFromPassedOnResult(agentId: string, requestId: string, answerIds: readonly string[]): boolean {
    const followed = new Set<string>();
    const goesAround = (id: string, passedOn: ReadonlySet<string>): boolean => {
      const message = this.#messageById(id);
      if (!message || !isTeammateReply(message)) return false;
      const { sender, replyToMessageId } = message;
      const turnId = this.#turnOfAutomaticReply(sender.agentId, id, replyToMessageId);
      const readIds = turnId === undefined ? [] : this.#messageIdsOfTurn(sender.agentId, turnId);
      const request = this.#messageById(replyToMessageId);
      if (readIds.length === 0 || readIds.includes(replyToMessageId) || request?.sender.kind !== "agent") return false;
      const key = `${sender.agentId}:${replyToMessageId}`;
      if (passedOn.has(key) || followed.has(id)) return true;
      followed.add(id);
      const reportedIds = this.#heldAnswerTurnIds(
        sender.agentId,
        replyToMessageId,
        request.sender.agentId,
        turnId,
      ).flatMap((heldTurnId) => this.#messageIdsOfTurn(sender.agentId, heldTurnId));
      return [...readIds, ...reportedIds].every((readId) => goesAround(readId, new Set([...passedOn, key])));
    };
    return answerIds.every((id) => goesAround(id, new Set([`${agentId}:${requestId}`])));
  }

  #turnOfAutomaticReply(agentId: string, messageId: string, requestId: string): string | undefined {
    const sentWith = (key: string) => this.#state.idempotency[key] === messageId;
    const turnId = this.#sourceTurnIds().get(messageId);
    if (turnId) return sentWith(`${AUTO_RESULT_KEY_PREFIX}${turnId}:${requestId}`) ? turnId : undefined;
    const failed = this.#deliveriesFor(agentId).find(
      (delivery) => delivery.turnId !== null && sentWith(failedLaterTurnKey(delivery.turnId, requestId)),
    );
    return failed?.turnId ?? undefined;
  }

  #messageIdsOfTurn(agentId: string, turnId: string): string[] {
    return this.#deliveriesOfTurn(agentId, turnId).map(({ messageId }) => messageId);
  }

  #heldAnswerTurnIds(agentId: string, requestId: string, requesterId: string, beforeTurnId?: string): string[] {
    const held = new Set<string>();
    for (const { turnId, status } of this.#inStartOrder(this.#answersBehindRequest(agentId, requestId))) {
      if (turnId === beforeTurnId) break;
      const failureTold = this.#state.idempotency[failedLaterTurnKey(turnId, requestId)] !== undefined;
      if (failureTold) held.clear();
      if (status !== "completed") continue;
      if (this.wroteTo(agentId, turnId, requesterId)) held.clear();
      else held.add(turnId);
    }
    return [...held];
  }

  #answersBehindRequest(agentId: string, requestId: string): StartedDelivery[] {
    const started = this.#deliveriesFor(agentId).filter(hasTurn);
    const request = started.find(({ messageId }) => messageId === requestId);
    const turnIds = new Set(request ? this.attemptTurnIds(agentId, request.turnId) : []);
    const answersByTurn = new Map<string, StartedDelivery[]>();
    for (const delivery of started) {
      const behind = delivery === request ? null : this.#turnBehind(agentId, delivery.messageId, undefined);
      if (behind !== null) answersByTurn.set(behind, [...(answersByTurn.get(behind) ?? []), delivery]);
    }
    const answers = new Set<StartedDelivery>();
    for (const turnId of turnIds)
      for (const answer of answersByTurn.get(turnId) ?? []) {
        answers.add(answer);
        for (const attemptId of this.attemptTurnIds(agentId, answer.turnId)) turnIds.add(attemptId);
      }
    return [...answers];
  }

  #inStartOrder(deliveries: readonly StartedDelivery[]): StartedDelivery[] {
    return deliveries
      .map((delivery) => ({
        delivery,
        startedAt:
          turnStartedAt(delivery.turnStarts, delivery.turnId).turnStartedAt ??
          deliveryShownAt(delivery) ??
          delivery.createdAt,
      }))
      .sort((left, right) => Number(left.startedAt > right.startedAt) - Number(left.startedAt < right.startedAt))
      .map(({ delivery }) => delivery);
  }

  answersHandedOnRequest(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    return (
      delivery !== undefined && this.#requestsBehindAnswer(delivery.recipientAgentId, delivery.messageId).length > 0
    );
  }

  awaitedTeammates(): Map<string, Set<string>> {
    const messages = this.#messagesById();
    const awaited = new Map<string, Set<string>>();
    const followed = new Set<string>();
    const waitingTurns: { agentId: string; turnId: string }[] = [];
    const follow = (messageId: string) => {
      const sender = messages.get(messageId)?.sender;
      const turnId = this.#sourceTurnIds().get(messageId);
      if (sender?.kind !== "agent" || !turnId || followed.has(turnId)) return;
      followed.add(turnId);
      waitingTurns.push({ agentId: sender.agentId, turnId });
    };
    const add = (requesterId: string, { recipientAgentId, messageId }: StoredDelivery) => {
      awaited.set(requesterId, (awaited.get(requesterId) ?? new Set()).add(recipientAgentId));
      follow(messageId);
    };
    for (const delivery of this.#openDeliveries()) {
      const request = messages.get(delivery.messageId);
      if (request?.sender.kind !== "agent") continue;
      if (request.replyToMessageId) follow(request.replyToMessageId);
      const requesterId = teammateRequester(request, delivery);
      if (requesterId && !this.hasReplyFrom(delivery.recipientAgentId, request.id)) add(requesterId, delivery);
    }
    for (const delivery of this.#heldRequestDeliveries()) {
      const requesterId = teammateRequester(messages.get(delivery.messageId), delivery);
      if (requesterId) add(requesterId, delivery);
    }
    for (const { agentId, turnId } of waitingTurns)
      for (const delivery of this.#deliveriesFor(agentId)) {
        if (delivery.turnId !== turnId || (delivery.status !== "completed" && !isActiveDelivery(delivery))) continue;
        const requesterId = teammateRequester(messages.get(delivery.messageId), delivery);
        if (requesterId && !this.#answeredByTeammate(delivery)) add(requesterId, delivery);
      }
    return awaited;
  }

  #heldRequestDeliveries(): StoredDelivery[] {
    const holders = this.#requestHolders();
    if (holders.size === 0) return [];
    const awaitingTasks = new Set(
      this.awaitedThreadRequests().map(({ senderAgentId, taskId }) => `${senderAgentId}:${taskId}`),
    );
    const workingTasks = new Map<string, boolean>();
    const stillWorks = (agentId: string, taskId: string) => {
      const key = `${agentId}:${taskId}`;
      const works = workingTasks.get(key) ?? (awaitingTasks.has(key) || this.#taskWorksItself(agentId, taskId));
      workingTasks.set(key, works);
      return works;
    };
    return [...holders].flatMap(([key, taskIds]) => {
      const split = key.lastIndexOf(":");
      const agentId = key.slice(0, split);
      const requestId = key.slice(split + 1);
      if (this.hasReplyFrom(agentId, requestId)) return [];
      if (![...taskIds].some((taskId) => stillWorks(agentId, taskId))) return [];
      return this.#deliveriesOfMessage(requestId).filter(
        (delivery) => delivery.recipientAgentId === agentId && delivery.status === "completed",
      );
    });
  }

  #answeredByTeammate({ recipientAgentId, messageId }: StoredDelivery): boolean {
    return (
      this.#answeredKeys().has(`${messageId}:${recipientAgentId}`) &&
      this.#repliesTo(messageId).some(
        (message) =>
          message.sender.kind === "agent" &&
          message.sender.agentId === recipientAgentId &&
          isAnswer(message) &&
          !this.#queuedWithKeyPrefix(message.id, AUTO_RESULT_KEY_PREFIX),
      )
    );
  }

  taskRequesterIds(taskId: string): string[] {
    const ids = new Set<string>();
    for (const message of this.#state.messages)
      if (message.taskId === taskId && message.sender.kind === "agent")
        for (const id of message.requesterIds ?? []) ids.add(id);
    return [...ids];
  }

  openTeammateRequestIds(agentId: string, turnId: string): string[] {
    return this.#openRequestIdsOfTurn(
      agentId,
      turnId,
      (delivery) => delivery.replyToMessageId === null || this.followsUpOwnAnswer(delivery),
    );
  }

  openRequestIdsWithFollowUps(agentId: string, turnId: string): string[] {
    return this.#openRequestIdsOfTurn(
      agentId,
      turnId,
      ({ messageId, sender, replyToMessageId }) =>
        replyToMessageId === null || (sender.kind === "agent" && this.chainOriginAgentId(messageId) === sender.agentId),
    );
  }

  #openRequestIdsOfTurn(agentId: string, turnId: string, isRequest: (delivery: QueueDelivery) => boolean): string[] {
    return this.findDeliveriesByTurn(agentId, turnId).flatMap(({ delivery, channelId }) =>
      delivery.sender.kind === "agent" &&
      delivery.sender.agentId !== agentId &&
      channelId === undefined &&
      isRequest(delivery) &&
      this.expectsReply(delivery.messageId) &&
      !this.hasResultFrom(agentId, delivery.messageId)
        ? [delivery.messageId]
        : [],
    );
  }

  requestsHeldByTask(agentId: string, taskId: string): string[] {
    const ids = new Set<string>();
    for (const message of this.#state.messages)
      if (heldTaskId(message) === taskId && message.sender.kind === "agent" && message.sender.agentId === agentId)
        for (const id of message.heldRequestIds ?? []) ids.add(id);
    return [...ids];
  }

  openRequestsHeldByTask(agentId: string, taskId: string): string[] {
    return this.requestsHeldByTask(agentId, taskId).filter((requestId) => !this.hasResultFrom(agentId, requestId));
  }

  requestsLeftByTask(agentId: string, taskId: string): string[] {
    if (this.#taskHasOwnWork(agentId, taskId)) return [];
    const holders = this.#requestHolders();
    return this.openRequestsHeldByTask(agentId, taskId).filter(
      (requestId) =>
        !this.heldByTask(agentId, requestId, new Set([taskId]), holders) &&
        !this.#answeredInReportTurn(agentId, taskId, requestId),
    );
  }

  #answeredInReportTurn(agentId: string, taskId: string, requestId: string): boolean {
    const requesterId = this.requestSenderAgentId(requestId);
    if (!requesterId) return false;
    const messages = this.#messagesById();
    return this.#deliveriesFor(agentId).some((delivery) => {
      const turnId = delivery.turnId;
      if (delivery.status !== "completed" || turnId === null) return false;
      const report = messages.get(delivery.messageId);
      if (report?.senderTaskId !== taskId || !report.heldRequestIds?.includes(requestId)) return false;
      const turnRequestIds = new Set(
        this.#deliveriesOfTurn(agentId, turnId)
          .filter((candidate) => candidate.turnId === turnId)
          .map((candidate) => candidate.messageId),
      );
      return this.hasAgentMessageFromTurnTo(agentId, turnId, requesterId, turnRequestIds);
    });
  }

  useReplyRetries(probe: (deliveryId: string) => boolean): void {
    this.#replyWaitsForRetry = probe;
  }

  useTaskRunsInProvider(probe: (agentId: string, taskId: string) => boolean): void {
    this.#taskRunsInProvider = probe;
  }

  taskRunsInProvider(agentId: string, taskId: string): boolean {
    return this.#taskRunsInProvider(agentId, taskId);
  }

  heldRequestIdsOf(messageId: string): string[] {
    return this.#messagesById().get(messageId)?.heldRequestIds ?? [];
  }

  requestSenderAgentId(requestId: string): string | null {
    const request = this.#messageById(requestId);
    return request?.sender.kind === "agent" ? request.sender.agentId : null;
  }

  heldByTask(
    agentId: string,
    requestId: string,
    exceptTaskIds: ReadonlySet<string> = new Set(),
    holders: ReadonlyMap<string, ReadonlySet<string>> = this.#requestHolders(),
  ): boolean {
    const taskIds = [...(holders.get(`${agentId}:${requestId}`) ?? [])].filter((taskId) => !exceptTaskIds.has(taskId));
    return (
      taskIds.length > 0 &&
      !this.hasResultFrom(agentId, requestId) &&
      taskIds.some((taskId) => this.taskStillWorks(agentId, taskId))
    );
  }

  #answeredKeys(): ReadonlySet<string> {
    this.#keptAnsweredKeys = extendKeptIndex(
      this.#keptAnsweredKeys,
      this.#state.messages,
      () => new Set(),
      (index, answer) => {
        if (isAnswer(answer)) index.add(`${answer.replyToMessageId}:${answer.sender.agentId}`);
      },
    );
    return this.#keptAnsweredKeys.index;
  }

  #requestHolders(): ReadonlyMap<string, ReadonlySet<string>> {
    this.#keptRequestHolders = extendKeptIndex(
      this.#keptRequestHolders,
      this.#state.messages,
      () => new Map(),
      (holders, message) => {
        const taskId = heldTaskId(message);
        if (!taskId || message.sender.kind !== "agent" || !message.heldRequestIds) return;
        for (const requestId of message.heldRequestIds) {
          const key = `${message.sender.agentId}:${requestId}`;
          const taskIds = holders.get(key) ?? new Set<string>();
          taskIds.add(taskId);
          holders.set(key, taskIds);
        }
      },
    );
    return this.#keptRequestHolders.index;
  }

  taskStillWorks(agentId: string, taskId: string): boolean {
    return this.#taskWorksItself(agentId, taskId) || this.taskAwaitsTeammate(agentId, taskId);
  }

  taskAwaitsTeammate(agentId: string, taskId: string): boolean {
    return this.awaitedThreadRequests().some(
      (request) => request.taskId === taskId && request.senderAgentId === agentId,
    );
  }

  #taskHasOwnWork(agentId: string, taskId: string): boolean {
    const messages = this.#messagesById();
    return this.#openDeliveriesOf(agentId).some((delivery) => {
      const message = messages.get(delivery.messageId);
      return (
        message?.taskId === taskId ||
        (message?.senderTaskId === taskId && message.sender.kind === "agent" && message.sender.agentId === agentId)
      );
    });
  }

  #taskWorksItself(agentId: string, taskId: string): boolean {
    return this.#taskHasOwnWork(agentId, taskId) || this.#taskRunsInProvider(agentId, taskId);
  }

  #heldByOwnWork(agentId: string, requestId: string, holders: ReadonlyMap<string, ReadonlySet<string>>): boolean {
    return [...(holders.get(`${agentId}:${requestId}`) ?? [])].some((taskId) => this.#taskWorksItself(agentId, taskId));
  }

  deleteTaskMessages = Effect.fn("MailboxStore.deleteTaskMessages")(function* (
    this: MailboxStore,
    agentId: string,
    taskId: string,
    options: MessageRemovalOptions = {},
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const teammateAnswer = (message: StoredMessage) =>
        message.sender.kind === "agent" && message.sender.agentId !== agentId;
      const found = () => {
        const lane = this.#state.messages.filter((message) => message.taskId === taskId);
        const deliveries: StoredDelivery[] = [];
        for (const message of lane) {
          for (const delivery of this.#deliveriesOfMessage(message.id)) {
            if (delivery.recipientAgentId !== agentId || isActiveDelivery(delivery)) {
              throw new Error(sourceText("error.backend.threadStillRunning"));
            }
          }
        }
        const ids = new Set(lane.filter((message) => !teammateAnswer(message)).map((message) => message.id));
        for (const id of ids) deliveries.push(...this.#deliveriesOfMessage(id));
        return { ids, deliveries };
      };
      if (found().ids.size === 0) return;
      const managedPaths = new Map<string, string | null>();
      for (const message of this.#state.messages) {
        if (message.taskId !== taskId || teammateAnswer(message)) continue;
        for (const file of messageFiles(message)) {
          if (file.deletedAt || managedPaths.has(file.path)) continue;
          managedPaths.set(file.path, yield* this.#files.managedTransferFile(file.path).pipe(toStoredStateFailure));
        }
      }
      const { ids, deliveries } = found();
      const previous = this.#stateBeforeRemoval();
      const previousChanges = this.#snapshotChanges();
      const removedMessages = this.#state.messages.filter((message) => ids.has(message.id));
      const files = removedMessages.flatMap(messageFiles);
      if (options.keepFiles) this.#keepFilesOf(removedMessages, keptByAgent(agentId));
      this.#state.messages = this.#state.messages.filter((message) => !ids.has(message.id));
      this.#state.deliveries = this.#state.deliveries.filter((delivery) => !ids.has(delivery.messageId));
      const reactions = this.#state.reactions.filter((reaction) => ids.has(reaction.messageId));
      this.#state.reactions = this.#state.reactions.filter((reaction) => !ids.has(reaction.messageId));
      this.#forgetIdempotencyKeysOf(ids);
      for (const id of ids) this.#changes.messageIds.add(id);
      for (const delivery of deliveries) this.#changes.deliveryIds.add(delivery.id);
      for (const reaction of reactions)
        this.#changes.reactionKeys.add(mailboxReactionRowKey(reaction.agentId, reaction.messageId, reaction.actor));
      const inUse = new Set(
        this.#fileRecords()
          .filter((record) => !record.deletedAt)
          .map((record) => record.path),
      );
      const deletions: string[] = [];
      for (const path of new Set(files.filter((file) => !file.deletedAt).map((file) => file.path))) {
        const managed = inUse.has(path) ? null : managedPaths.get(path);
        if (managed) deletions.push(managed);
      }
      try {
        this.#persist("mailbox.thread-deleted", `mailbox:thread-deleted:${taskId}:${randomUUID()}`, deletions);
      } catch (error) {
        this.#state = previous;
        this.#restoreChanges(previousChanges);
        throw error;
      }
      yield* this.#drainFileDeletionOutboxEffect();
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  deleteShownMessage(
    agentId: string,
    shownMessageId: string,
    writeDeletion?: () => () => void,
  ): Effect.Effect<"busy" | "deleted", StoredStateFailure> {
    return this.deleteShownMessages(
      agentId,
      [shownMessageId],
      `mailbox:message-deleted:${agentId}:${shownMessageId}`,
      writeDeletion,
    );
  }

  deleteShownMessages = Effect.fn("MailboxStore.deleteShownMessages")(function* (
    this: MailboxStore,
    agentId: string,
    shownMessageIds: readonly string[],
    commandPrefix = `mailbox:history-deleted:${agentId}`,
    writeDeletion?: () => () => void,
    options: MessageRemovalOptions = {},
  ): Effect.fn.Return<"busy" | "deleted", StoredStateFailure> {
    try {
      const shown = new Set(shownMessageIds);
      const found = () => {
        const deliveries: StoredDelivery[] = [];
        for (const id of shown) {
          const delivery = this.#agentDelivery(agentId, id);
          if (delivery) deliveries.push(delivery);
        }
        const messages = this.#messagesById();
        const personal = deliveries.flatMap((delivery) => {
          const message = messages.get(delivery.messageId);
          return message?.sender.kind === "user" ? [{ delivery, message }] : [];
        });
        const removedDeliveryIds = new Set(personal.map(({ delivery }) => delivery.id));
        const lastOf = personal
          .filter(({ message }) =>
            this.#deliveriesOfMessage(message.id).every((candidate) => removedDeliveryIds.has(candidate.id)),
          )
          .map(({ message }) => message);
        return { deliveries, personal, lastOf: [...new Set(lastOf)] };
      };
      const before = found();
      if (before.deliveries.some((delivery) => this.#activeOrInFinishCheck(delivery))) return "busy";
      const managedPaths = new Map<string, string | null>();
      for (const message of before.lastOf) {
        for (const file of messageFiles(message)) {
          if (file.deletedAt || managedPaths.has(file.path)) continue;
          managedPaths.set(file.path, yield* this.#files.managedTransferFile(file.path).pipe(toStoredStateFailure));
        }
      }
      const { deliveries, personal, lastOf } = found();
      if (deliveries.some((delivery) => this.#activeOrInFinishCheck(delivery))) return "busy";
      const removedMessageIds = new Set(lastOf.map((message) => message.id));
      const reactions = this.#state.reactions.filter(
        (reaction) =>
          (reaction.agentId === agentId && shown.has(reaction.messageId)) || removedMessageIds.has(reaction.messageId),
      );
      if (personal.length === 0 && reactions.length === 0) {
        if (writeDeletion) {
          const publish = withTransaction(this.#database.connection, writeDeletion);
          publish();
        }
        return "deleted";
      }
      const previous = this.#stateBeforeRemoval();
      const previousChanges = this.#snapshotChanges();
      const deletions: string[] = [];
      const removedDeliveryIds = new Set(personal.map(({ delivery }) => delivery.id));
      this.#state.deliveries = this.#state.deliveries.filter((candidate) => !removedDeliveryIds.has(candidate.id));
      for (const id of removedDeliveryIds) this.#changes.deliveryIds.add(id);
      if (removedMessageIds.size > 0) {
        if (options.keepFiles) this.#keepFilesOf(lastOf, keptByAgent(agentId, options.threadId));
        this.#state.messages = this.#state.messages.filter((candidate) => !removedMessageIds.has(candidate.id));
        for (const id of removedMessageIds) this.#changes.messageIds.add(id);
        this.#forgetIdempotencyKeysOf(removedMessageIds);
        const inUse = new Set(
          this.#fileRecords()
            .filter((record) => !record.deletedAt)
            .map((record) => record.path),
        );
        for (const path of new Set(
          lastOf.flatMap(messageFiles).flatMap((file) => (file.deletedAt ? [] : [file.path])),
        )) {
          const managed = inUse.has(path) ? null : managedPaths.get(path);
          if (managed) deletions.push(managed);
        }
      }
      const removedReactions = new Set(reactions);
      this.#state.reactions = this.#state.reactions.filter((reaction) => !removedReactions.has(reaction));
      for (const reaction of reactions)
        this.#changes.reactionKeys.add(mailboxReactionRowKey(reaction.agentId, reaction.messageId, reaction.actor));
      let publish: (() => void) | undefined;
      try {
        const persist = () => this.#persist("mailbox.message-deleted", `${commandPrefix}:${randomUUID()}`, deletions);
        if (writeDeletion) {
          publish = withTransaction(this.#database.connection, () => {
            persist();
            return writeDeletion();
          });
          this.#clearChanges();
        } else persist();
      } catch (error) {
        this.#state = previous;
        this.#restoreChanges(previousChanges);
        throw error;
      }
      publish?.();
      yield* this.#drainFileDeletionOutboxEffect();
      return "deleted";
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  deleteChannelMessageCopy(channelId: string, messageId: string): Effect.Effect<void, StoredStateFailure> {
    return this.deleteChannelMessageCopies(
      channelId,
      [messageId],
      `mailbox:channel-message-deleted:${channelId}:${messageId}`,
    );
  }

  deleteChannelMessageCopies = Effect.fn("MailboxStore.deleteChannelMessageCopies")(function* (
    this: MailboxStore,
    channelId: string,
    messageIds: readonly string[] | "all",
    commandPrefix = `mailbox:channel-history-deleted:${channelId}`,
    keepFilesFor: ReadonlyMap<string, string> | null = null,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const named = messageIds === "all" ? null : new Set(messageIds);
      const find = () =>
        this.#state.messages.filter(
          (candidate) =>
            candidate.channelId === channelId &&
            (named === null || named.has(candidate.id)) &&
            this.#deliveriesOfMessage(candidate.id).length === 0,
        );
      const before = find();
      if (before.length === 0) return;
      const managedPaths = new Map<string, string | null>();
      for (const file of before.flatMap(messageFiles)) {
        if (file.deletedAt || managedPaths.has(file.path)) continue;
        managedPaths.set(file.path, yield* this.#files.managedTransferFile(file.path).pipe(toStoredStateFailure));
      }
      const messages = find();
      if (messages.length === 0) return;
      const removed = new Set(messages);
      const removedIds = new Set(messages.map((message) => message.id));
      const previous = this.#stateBeforeRemoval();
      const previousChanges = this.#snapshotChanges();
      if (keepFilesFor) this.#keepFilesOf(messages, keptByChannel(keepFilesFor));
      this.#state.messages = this.#state.messages.filter((candidate) => !removed.has(candidate));
      for (const id of removedIds) this.#changes.messageIds.add(id);
      const reactions = this.#state.reactions.filter((reaction) => removedIds.has(reaction.messageId));
      const removedReactions = new Set(reactions);
      this.#state.reactions = this.#state.reactions.filter((reaction) => !removedReactions.has(reaction));
      for (const reaction of reactions)
        this.#changes.reactionKeys.add(mailboxReactionRowKey(reaction.agentId, reaction.messageId, reaction.actor));
      this.#forgetIdempotencyKeysOf(removedIds);
      const inUse = new Set(
        this.#fileRecords()
          .filter((record) => !record.deletedAt)
          .map((record) => record.path),
      );
      const deletions: string[] = [];
      for (const path of new Set(
        messages.flatMap(messageFiles).flatMap((file) => (file.deletedAt ? [] : [file.path])),
      )) {
        const managed = inUse.has(path) ? null : managedPaths.get(path);
        if (managed) deletions.push(managed);
      }
      try {
        this.#persist("mailbox.channel-message-deleted", `${commandPrefix}:${randomUUID()}`, deletions);
      } catch (error) {
        this.#state = previous;
        this.#restoreChanges(previousChanges);
        throw error;
      }
      yield* this.#drainFileDeletionOutboxEffect();
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  unfinishedTaskDeliveries(): Array<{ agentId: string; deliveryId: string; taskId: string; queued: boolean }> {
    const messages = this.#messagesById();
    return this.#openDeliveries().flatMap((delivery) => {
      const taskId = this.#taskIdOf(delivery, messages);
      return taskId
        ? [
            {
              agentId: delivery.recipientAgentId,
              deliveryId: delivery.id,
              taskId,
              queued: delivery.status === "queued",
            },
          ]
        : [];
    });
  }

  moveToTask = Effect.fn("MailboxStore.moveToTask")(function* (
    this: MailboxStore,
    agentId: string,
    deliveryId: string,
    taskId: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const delivery = this.#agentDelivery(agentId, deliveryId);
      if (delivery?.status !== "queued" || delivery.editId || this.#queueUpdates.has(deliveryId))
        throw new Error(sourceText("error.backend.queuedMessageUnavailable"));
      const message = this.#requireMessage(delivery.messageId);
      const recipients = this.#deliveriesOfMessage(message.id);
      if (
        message.sender.kind !== "user" ||
        message.channelId ||
        message.messaging ||
        message.taskId ||
        recipients.length !== 1
      )
        throw new Error(sourceText("error.backend.threadMoveRefused"));
      message.taskId = taskId;
      this.#keptExecutionMessageIds?.index.add(message.id);
      this.#keptThreadSenders = undefined;
      if (this.#keptConversationStructure?.entriesBuilt) {
        const entries = this.#keptConversationStructure.entriesByAgent.get(agentId);
        if (entries) {
          const position = entries.findIndex((entry) => entry.message === message);
          if (position >= 0) entries.splice(position, 1);
        }
      }
      this.#changes.messageIds.add(message.id);
      try {
        this.#persist("mailbox.task-assigned", `mailbox:task-assigned:${deliveryId}`);
      } catch (error) {
        delete message.taskId;
        this.#keptExecutionMessageIds = undefined;
        this.#keptThreadSenders = undefined;
        this.#keptConversationStructure = undefined;
        this.#changes.messageIds.delete(message.id);
        throw error;
      }
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  returnTaskAnswers = Effect.fn("MailboxStore.returnTaskAnswers")(function* (
    this: MailboxStore,
    agentId: string,
    taskId: string,
  ): Effect.fn.Return<number, StoredStateFailure> {
    try {
      const affected: Array<{
        message: StoredMessage;
        taskId: string | undefined;
        requestTurnId: string | undefined;
      }> = [];
      const seen = new Set<string>();
      for (const delivery of this.#queuedFor(agentId)) {
        const message = this.#requireMessage(delivery.messageId);
        if (
          seen.has(message.id) ||
          message.taskId !== taskId ||
          message.sender.kind !== "agent" ||
          this.#isThreadRequest(agentId, message) ||
          (message.sender.agentId === agentId && message.replyToMessageId === null && !isOwnTaskReport(message))
        )
          continue;
        seen.add(message.id);
        affected.push({ message, taskId: message.taskId, requestTurnId: message.requestTurnId });
      }
      if (affected.length === 0) return 0;
      for (const { message } of affected) {
        delete message.taskId;
        if (isOwnTaskReport(message)) delete message.requestTurnId;
        if (this.#keptExecutionMessageIds && !message.channelId && !message.messaging && !isHiddenTrigger(message)) {
          this.#keptExecutionMessageIds.index.delete(message.id);
        }
        this.#changes.messageIds.add(message.id);
      }
      this.#keptThreadSenders = undefined;
      this.#keptRequestHolders = undefined;
      this.#keptBriefTurns = undefined;
      this.#keptConversationStructure = undefined;
      try {
        this.#persist("mailbox.task-answers-returned", `mailbox:task-answers-returned:${taskId}:${randomUUID()}`);
      } catch (error) {
        for (const item of affected) {
          if (item.taskId !== undefined) item.message.taskId = item.taskId;
          if (item.requestTurnId !== undefined) item.message.requestTurnId = item.requestTurnId;
          this.#changes.messageIds.delete(item.message.id);
        }
        this.#keptExecutionMessageIds = undefined;
        this.#keptThreadSenders = undefined;
        this.#keptRequestHolders = undefined;
        this.#keptBriefTurns = undefined;
        this.#keptConversationStructure = undefined;
        throw error;
      }
      return affected.length;
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  listRuntimeWork(agentIds: readonly string[], failedTurns: ReadonlyMap<string, string>): AgentRuntimeWorkItem[] {
    const targetAgentIds = new Set(agentIds);
    const index = this.#openDeliveryIndex();
    const candidates = inArrayOrder(index, [
      ...[...targetAgentIds].flatMap((agentId) =>
        [...(index.openByAgent.get(agentId) ?? [])].filter(
          (delivery) => delivery.status === "starting" || delivery.status === "running",
        ),
      ),
      ...this.#currentFailures(targetAgentIds, failedTurns),
    ]).map((delivery) => ({ delivery, isCurrentFailure: delivery.status === "failed" }));
    if (candidates.length === 0) return [];
    const messages = this.#messagesById();
    const working: { delivery: StoredDelivery; message: StoredMessage }[] = [];
    const failed: { delivery: StoredDelivery; message: StoredMessage }[] = [];
    const workingAgentIds = new Set<string>();
    const failedAgentIds = new Set<string>();
    for (const { delivery, isCurrentFailure } of candidates) {
      const message = this.#listedMessage(delivery, messages);
      if (!message || isHiddenTrigger(message)) continue;
      const seenAgentIds = isCurrentFailure ? failedAgentIds : workingAgentIds;
      if (seenAgentIds.has(delivery.recipientAgentId)) continue;
      seenAgentIds.add(delivery.recipientAgentId);
      (isCurrentFailure ? failed : working).push({ delivery, message });
    }
    const selected = [
      ...failed.slice(0, AGENT_RUNTIME_ATTENTION_LIMIT),
      ...working.slice(0, AGENT_RUNTIME_WORKING_ITEMS_LIMIT),
    ];
    return selected.map(({ delivery, message }) => {
      if (delivery.status !== "starting" && delivery.status !== "running" && delivery.status !== "failed") {
        throw new Error(`Mailbox runtime delivery has an invalid status: ${delivery.status}`);
      }
      return {
        id: delivery.id,
        agentId: delivery.recipientAgentId,
        turnId: delivery.turnId,
        status: delivery.status,
        text: message.text.slice(0, AGENT_RUNTIME_TEXT_LIMIT),
        error: delivery.error?.slice(0, AGENT_RUNTIME_TEXT_LIMIT) ?? null,
      };
    });
  }

  conversationMessages(
    agentId: string,
    options: { fromCreatedAt?: string; limit?: number } = {},
  ): ConversationMessage[] {
    const limit = Math.max(
      1,
      Math.min(options.limit ?? MAILBOX_CONVERSATION_MESSAGE_LIMIT, MAILBOX_CONVERSATION_MESSAGE_LIMIT),
    );
    const index = this.#conversationIndex();
    const { positions, turnIds } = index;
    const { deliveriesByMessage } = index.structure;
    const selectedStoredMessages: StoredMessage[] = [];
    let completedCount = 0;
    const entries = this.#conversationEntries(index.structure, agentId);
    for (let position = entries.length - 1; position >= 0; position -= 1) {
      const entry = entries[position];
      if (!entry) continue;
      const { message } = entry;
      const active = entry.counted.some(isActiveDelivery);
      if (!active && options.fromCreatedAt && conversationTimeOf(entry) < options.fromCreatedAt) continue;
      if (!active && completedCount >= limit) continue;
      selectedStoredMessages.push(message);
      if (!active) completedCount += 1;
    }
    selectedStoredMessages.reverse();
    const messages: ConversationMessage[] = [];
    const holders = this.#requestHolders();
    for (const message of selectedStoredMessages) {
      const deliveries = deliveriesByMessage.get(message.id) ?? [];
      const onlyToSelf = deliveries.length > 0 && deliveries.every((delivery) => delivery.recipientAgentId === agentId);
      if (message.sender.kind === "agent" && message.sender.agentId === agentId && !onlyToSelf) {
        const recipientThread = this.#recipientThread(message, agentId);
        messages.push({
          id: `outbox-${message.id}`,
          turnId: turnIds.get(message.id),
          author: "system",
          source: "system",
          text: message.text,
          attachments: message.attachments.map(toAttachmentSummary),
          replyToMessageId: message.replyToMessageId,
          exchange: {
            direction: "outgoing",
            messageId: message.id,
            senderAgentId: agentId,
            recipientAgentIds: deliveries.map((item) => item.recipientAgentId),
            replyToMessageId: message.replyToMessageId,
            ...(message.expectsReply === false ? { expectsReply: false } : {}),
            ...(recipientThread ? { recipientThread } : {}),
            deliveries: deliveries.map((item) => {
              const delivery = this.#publicDelivery(item, positions, message);
              return {
                id: delivery.id,
                recipientAgentId: delivery.recipientAgentId,
                status: this.outgoingRequestStatus(delivery, message.expectsReply !== false, holders),
                position: delivery.position,
                error: delivery.error,
              };
            }),
          },
          createdAt: message.createdAt,
          status: "completed",
          itemType: AGENT_EXCHANGE_ITEM_TYPE,
        });
      }

      for (const storedDelivery of deliveries) {
        if (storedDelivery.recipientAgentId !== agentId) continue;
        const delivery = this.#publicDelivery(storedDelivery, positions, message);
        const turnId =
          storedDelivery.planContinuation?.turnIds[0] ??
          storedDelivery.resumeAfterUsageLimit?.previousTurnIds[0] ??
          (message.sender.kind === "user" ? this.#restartedTurnId(storedDelivery) : undefined) ??
          storedDelivery.turnId ??
          undefined;
        messages.push({
          id: delivery.id,
          turnId,
          ...turnStartedAt(storedDelivery.turnStarts, turnId),
          author: message.sender.kind === "agent" ? "agent" : "user",
          source: message.sender.kind === "agent" ? "agent" : message.sender.kind === "routine" ? "routine" : "user",
          text: message.text,
          senderAgentId: message.sender.kind === "agent" ? message.sender.agentId : undefined,
          ...(message.senderMember ? { senderMember: { ...message.senderMember } } : {}),
          attachments: message.attachments.map(toAttachmentSummary),
          ...(message.voiceRecording && !message.voiceRecording.deletedAt
            ? { voiceRecording: toAttachmentSummary(message.voiceRecording) }
            : {}),
          replyToMessageId: message.replyToMessageId,
          delivery: {
            id: delivery.id,
            status: continuesAnsweredMessage(storedDelivery) ? "completed" : delivery.status,
            position: delivery.position,
          },
          exchange:
            message.sender.kind === "agent"
              ? {
                  direction: "incoming",
                  messageId: message.id,
                  senderAgentId: message.sender.agentId,
                  recipientAgentIds: deliveries.map((item) => item.recipientAgentId),
                  replyToMessageId: message.replyToMessageId,
                  ...(message.expectsReply === false ? { expectsReply: false } : {}),
                  ...(message.senderTaskId ? { senderTaskId: message.senderTaskId } : {}),
                  deliveries: deliveries.map((item) => {
                    const publicItem = this.#publicDelivery(item, positions, message);
                    return {
                      id: publicItem.id,
                      recipientAgentId: publicItem.recipientAgentId,
                      status: publicItem.status,
                      position: publicItem.position,
                      error: publicItem.error,
                    };
                  }),
                }
              : undefined,
          routine:
            message.sender.kind === "routine"
              ? {
                  routineId: message.sender.routineId,
                  runId: message.sender.runId,
                  name: message.sender.routineName,
                  scheduledFor: message.sender.scheduledFor,
                }
              : undefined,
          createdAt: deliveryShownAt(storedDelivery) ?? message.createdAt,
          ...((storedDelivery.joinedAt ?? storedDelivery.steeredAt) ? { steered: true as const } : {}),
          status: delivery.status === "failed" ? "failed" : "completed",
          itemType:
            message.sender.kind === "agent"
              ? AGENT_EXCHANGE_ITEM_TYPE
              : message.sender.kind === "routine"
                ? "routine"
                : isHiddenTrigger(message)
                  ? AGENT_WELCOME_ITEM_TYPE
                  : undefined,
        });
      }
    }
    return messages;
  }

  #conversationIndex(): ConversationIndex {
    const state = this.#state;
    const unsaved = this.#hasUnsavedChanges();
    const kept = this.#keptConversationIndex;
    if (
      !unsaved &&
      kept?.state === state &&
      kept.messages === state.messages &&
      kept.deliveries === state.deliveries &&
      kept.idempotency === state.idempotency
    )
      return kept;
    const index: ConversationIndex = {
      state,
      messages: state.messages,
      deliveries: state.deliveries,
      idempotency: state.idempotency,
      structure: this.#conversationStructure(),
      positions: this.#queuedPositions(),
      turnIds: this.#sourceTurnIds(),
    };
    this.#keptConversationIndex = unsaved ? undefined : index;
    return index;
  }

  #conversationStructure(): ConversationStructure {
    const { messages, deliveries } = this.#state;
    const kept = this.#keptConversationStructure;
    if (kept?.messages === messages && kept.deliveries === deliveries && appendToConversationStructure(kept))
      return kept;
    const deliveriesByMessage = new Map<string, StoredDelivery[]>();
    for (const delivery of deliveries) addDeliveryOfMessage(deliveriesByMessage, delivery);
    const structure: ConversationStructure = {
      messages,
      messagesLength: messages.length,
      deliveries,
      deliveriesLength: deliveries.length,
      deliveriesByMessage,
      entriesByAgent: new Map(),
      entriesBuilt: false,
    };
    this.#keptConversationStructure = structure;
    return structure;
  }

  #conversationEntries(structure: ConversationStructure, agentId: string): readonly ConversationIndexEntry[] {
    if (!structure.entriesBuilt) {
      for (const message of structure.messages) addConversationEntries(structure, message);
      structure.entriesBuilt = true;
    }
    return structure.entriesByAgent.get(agentId) ?? [];
  }

  reactionFor(
    agentId: string,
    messageId: string,
    actor: ConversationReactionActor = { kind: "user" },
  ): MessageReaction | null {
    return (
      this.#reactionsByAgent()
        .get(agentId)
        ?.get(messageId)
        ?.find((reaction) => reactionActorsEqual(reaction.actor, actor))?.emoji ?? null
    );
  }

  hasConversationActivity(agentId: string): boolean {
    if (this.#conversationEntries(this.#conversationIndex().structure, agentId).length > 0) return true;
    return this.#reactionsByAgent().has(agentId);
  }

  reactionsFor(agentId: string): ReadonlyMap<string, readonly ConversationReaction[]> {
    return this.#reactionsByAgent().get(agentId) ?? EMPTY_REACTIONS_BY_MESSAGE;
  }

  #reactionsByAgent(): ReadonlyMap<string, ReadonlyMap<string, readonly ConversationReaction[]>> {
    const kept = this.#keptReactionsByAgent;
    if (kept && kept.source === this.#state.reactions && kept.revision === this.#reactionsRevision) {
      return kept.byAgent;
    }
    const byAgent = new Map<string, Map<string, ConversationReaction[]>>();
    for (const reaction of this.#state.reactions) {
      let agentMap = byAgent.get(reaction.agentId);
      if (!agentMap) {
        agentMap = new Map();
        byAgent.set(reaction.agentId, agentMap);
      }
      const reactions = agentMap.get(reaction.messageId) ?? [];
      reactions.push({ emoji: reaction.emoji, actor: reaction.actor });
      agentMap.set(reaction.messageId, reactions);
    }
    for (const agentMap of byAgent.values()) {
      for (const reactions of agentMap.values()) reactions.sort(compareReactionActors);
    }
    this.#keptReactionsByAgent = {
      source: this.#state.reactions,
      revision: this.#reactionsRevision,
      byAgent,
    };
    return byAgent;
  }

  setReaction = Effect.fn("MailboxStore.setReaction")(function* (
    this: MailboxStore,
    agentId: string,
    messageId: string,
    actor: ConversationReactionActor,
    emoji: MessageReaction | null,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const previousReactions = [...this.#state.reactions];
      const index = this.#state.reactions.findIndex(
        (reaction) =>
          reaction.agentId === agentId &&
          reaction.messageId === messageId &&
          reactionActorsEqual(reaction.actor, actor),
      );
      if (emoji === null) {
        if (index < 0) return;
        this.#state.reactions.splice(index, 1);
      } else if (index >= 0) {
        this.#state.reactions[index] = {
          agentId,
          messageId,
          emoji,
          actor,
          updatedAt: new Date().toISOString(),
        };
      } else {
        this.#state.reactions.push({
          agentId,
          messageId,
          emoji,
          actor,
          updatedAt: new Date().toISOString(),
        });
      }
      this.#reactionsRevision += 1;
      const reactionKey = mailboxReactionRowKey(agentId, messageId, actor);
      this.#changes.reactionKeys.add(reactionKey);
      try {
        this.#persist("reaction.updated");
      } catch (error) {
        this.#state.reactions = previousReactions;
        this.#changes.reactionKeys.delete(reactionKey);
        throw error;
      }
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  #sourceTurnIds(): ReadonlyMap<string, string | undefined> {
    return this.#sourceTurnIndex().turnIds;
  }

  #sourceTurnIndex(): SourceTurnIndex {
    const mark = this.#idempotencyMark();
    if (this.#keptTurnIds && sameIdempotencyMark(this.#keptTurnIds.mark, mark)) return this.#keptTurnIds;
    const index: SourceTurnIndex = { turnIds: new Map(), messageIds: new Map() };
    for (const [key, messageId] of Object.entries(this.#state.idempotency)) addSourceTurn(index, key, messageId);
    this.#keptTurnIds = { mark, ...index };
    return index;
  }

  #idempotencyIndex(): IdempotencyIndex {
    const mark = this.#idempotencyMark();
    if (this.#keptIdempotencyIndex && sameIdempotencyMark(this.#keptIdempotencyIndex.mark, mark)) {
      return this.#keptIdempotencyIndex;
    }
    const keysByMessageId = new Map<string, string[]>();
    const keysByPrefix = new Map<string, Map<string, string>>();
    for (const [key, messageId] of Object.entries(this.#state.idempotency)) {
      addIdempotencyIndexEntry(keysByMessageId, keysByPrefix, key, messageId);
    }
    const index: IdempotencyIndex = { mark, keysByMessageId, keysByPrefix };
    this.#keptIdempotencyIndex = index;
    return index;
  }

  #idempotencyEntriesWithPrefix(prefix: string): Iterable<[string, string]> {
    const colon = prefix.indexOf(":");
    if (colon < 0) {
      return Object.entries(this.#state.idempotency).filter(([key]) => key.startsWith(prefix));
    }
    const bucket = this.#idempotencyIndex().keysByPrefix.get(prefix.slice(0, colon + 1));
    if (!bucket || bucket.size === 0) return [];
    if (colon === prefix.length - 1) return bucket.entries();
    const matches: [string, string][] = [];
    for (const entry of bucket.entries()) {
      if (entry[0].startsWith(prefix)) matches.push(entry);
    }
    return matches;
  }

  #idempotencyMark(): IdempotencyMark {
    return { source: this.#state.idempotency, revision: this.#idempotencyRevision };
  }

  #idempotencyChanged(): void {
    this.#idempotencyRevision += 1;
    this.#stateGeneration += 1;
    this.#keptConversationIndex = undefined;
  }

  #rememberIdempotencyKey(key: string, messageId: string): void {
    const currentMark = this.#idempotencyMark();
    const keptTurnIds = this.#keptTurnIds;
    const hadKey = Object.hasOwn(this.#state.idempotency, key);
    const previousMessageId = hadKey ? this.#state.idempotency[key] : undefined;
    const extendsKeptTurnIds =
      keptTurnIds !== undefined && sameIdempotencyMark(keptTurnIds.mark, currentMark) && !hadKey;
    const keptIdem = this.#keptIdempotencyIndex;
    const extendsKeptIdem = keptIdem !== undefined && sameIdempotencyMark(keptIdem.mark, currentMark);
    this.#state.idempotency[key] = messageId;
    this.#changes.idempotencyDeletes.delete(key);
    this.#changes.idempotencyUpserts.set(key, messageId);
    this.#idempotencyChanged();
    const nextMark = this.#idempotencyMark();
    if (extendsKeptTurnIds) {
      addSourceTurn(keptTurnIds, key, messageId);
      this.#keptTurnIds = { ...keptTurnIds, mark: nextMark };
    }
    if (extendsKeptIdem) {
      if (previousMessageId !== undefined) {
        removeIdempotencyIndexEntry(keptIdem.keysByMessageId, keptIdem.keysByPrefix, key, previousMessageId);
      }
      addIdempotencyIndexEntry(keptIdem.keysByMessageId, keptIdem.keysByPrefix, key, messageId);
      keptIdem.mark = nextMark;
    }
  }

  #deleteIdempotencyKeys(keys: readonly string[], forceRevision = false): void {
    if (keys.length === 0) return;
    const currentMark = this.#idempotencyMark();
    const keptIdem = this.#keptIdempotencyIndex;
    const tracksKeptIdem = keptIdem !== undefined && sameIdempotencyMark(keptIdem.mark, currentMark);
    let changed = false;
    for (const key of keys) {
      if (Object.hasOwn(this.#state.idempotency, key)) {
        const previousMessageId = this.#state.idempotency[key];
        delete this.#state.idempotency[key];
        if (tracksKeptIdem && previousMessageId !== undefined) {
          removeIdempotencyIndexEntry(keptIdem.keysByMessageId, keptIdem.keysByPrefix, key, previousMessageId);
        }
        changed = true;
      }
      this.#changes.idempotencyUpserts.delete(key);
      this.#changes.idempotencyDeletes.add(key);
    }
    if (!changed && !forceRevision) return;
    this.#idempotencyChanged();
    if (tracksKeptIdem) keptIdem.mark = this.#idempotencyMark();
  }

  #forgetIdempotencyKeysOf(messageIds: ReadonlySet<string>): void {
    const keysToDelete: string[] = [];
    const { keysByMessageId } = this.#idempotencyIndex();
    for (const messageId of messageIds) {
      const keys = keysByMessageId.get(messageId);
      if (keys) keysToDelete.push(...keys);
    }
    this.#deleteIdempotencyKeys(keysToDelete);
  }

  senderAgentIdsForRecipient(agentId: string): string[] {
    const result = new Set<string>();
    const messages = this.#messagesById();
    for (const delivery of this.#deliveriesFor(agentId)) {
      const sender = this.#listedMessage(delivery, messages)?.sender;
      if (sender?.kind === "agent") result.add(sender.agentId);
    }
    return [...result];
  }

  requestStatesFor(agentId: string): Map<string, string> {
    const states = new Map<string, string>();
    for (const [senderAgentId, revision] of this.#requestRevisions.get(agentId) ?? [])
      states.set(senderAgentId, `${revision};`);
    const messages = this.#messagesById();
    const positions = this.#queuedPositions(agentId);
    const holders = this.#requestHolders();
    const add = (delivery: StoredDelivery): void => {
      const message = messages.get(delivery.messageId);
      if (message?.sender.kind !== "agent") return;
      const status = this.outgoingRequestStatus(delivery, message.expectsReply !== false, holders);
      const state = `${delivery.id}:${status}:${positions.get(delivery.id) ?? ""};`;
      states.set(message.sender.agentId, (states.get(message.sender.agentId) ?? "") + state);
    };
    for (const delivery of this.#openDeliveriesOf(agentId)) add(delivery);
    const prefix = `${agentId}:`;
    for (const key of holders.keys()) {
      if (!key.startsWith(prefix)) continue;
      const requestId = key.slice(prefix.length);
      for (const delivery of this.#deliveriesOfMessage(requestId))
        if (
          delivery.recipientAgentId === agentId &&
          delivery.status === "completed" &&
          this.heldByTask(agentId, requestId, undefined, holders)
        )
          add(delivery);
    }
    return states;
  }

  #noteChangedRequests(): void {
    const changed = new Set([...this.#changes.deliveryIds].flatMap((id) => this.#deliveryById(id) ?? []));
    for (const id of this.#changes.messageIds)
      for (const delivery of this.#deliveriesOfMessage(id)) changed.add(delivery);
    for (const delivery of changed) {
      const sender = this.#messageById(delivery.messageId)?.sender;
      if (sender?.kind === "agent") this.#noteChangedRequest(delivery.recipientAgentId, sender.agentId);
    }
  }

  #noteChangedRequest(agentId: string, senderAgentId: string): void {
    const revisions = this.#requestRevisions.get(agentId) ?? new Map<string, number>();
    revisions.set(senderAgentId, (revisions.get(senderAgentId) ?? 0) + 1);
    this.#requestRevisions.set(agentId, revisions);
  }

  threadChanged(agentId: string, taskId: string): void {
    const starter = this.#threadStarter(taskId);
    if (starter !== null) this.#noteChangedRequest(agentId, starter);
  }

  holdStopped(deliveryIds: readonly string[]): void {
    for (const id of deliveryIds) this.#stoppedStarts.add(id);
  }

  releaseStopped(deliveryIds: readonly string[]): void {
    for (const id of deliveryIds) this.#stoppedStarts.delete(id);
  }

  nextQueued(
    agentId: string,
    taskId: string | null = null,
    accepts: (deliveryId: string) => boolean = () => true,
  ): DeliveryContext | null {
    if (this.laneActive(agentId, taskId)) return null;
    const messages = this.#messagesById();
    const delivery = this.#queuedFor(agentId).find(
      (candidate) =>
        this.#laneOf(candidate, messages) === taskId &&
        !this.#isHeldReply(candidate, messages) &&
        !this.#stoppedStarts.has(candidate.id) &&
        accepts(candidate.id),
    );
    return delivery && this.#mayStart(delivery) ? this.#context(delivery, undefined, messages) : null;
  }

  repliesToStartWith(deliveryId: string): DeliveryContext[] {
    const next = this.#deliveryById(deliveryId);
    if (!next) return [];
    const message = this.#requireMessage(next.messageId);
    const requestId = isAnswer(message) ? message.replyToMessageId : null;
    if (!requestId) return [];
    const messages = this.#messagesById();
    const lane = this.#laneOf(next, messages);
    return this.#contexts(
      this.#queuedFor(next.recipientAgentId).filter((candidate) => {
        if (candidate.id === next.id || !this.#mayStart(candidate) || this.#laneOf(candidate, messages) !== lane)
          return false;
        const reply = this.#requireMessage(candidate.messageId, messages);
        return isAnswer(reply) && reply.replyToMessageId === requestId;
      }),
    );
  }

  userMessagesToStartWith(
    deliveryId: string,
    commandStartsAlone: (text: string) => boolean = () => false,
  ): DeliveryContext[] {
    const next = this.#deliveryById(deliveryId);
    if (!next) return [];
    const messages = this.#messagesById();
    const first = this.#requireMessage(next.messageId, messages);
    const startsAlone = (message: StoredMessage) => commandStartsAlone(message.text);
    if (!isChatMessageFromPerson(first) || startsAlone(first)) return [];
    const lane = this.#laneOf(next, messages);
    const queued = this.#queuedFor(next.recipientAgentId).filter(
      (candidate) => this.#laneOf(candidate, messages) === lane && !this.#isHeldReply(candidate, messages),
    );
    const start = queued.findIndex((candidate) => candidate.id === next.id);
    if (start < 0) return [];
    const run: StoredDelivery[] = [];
    for (const candidate of queued.slice(start + 1)) {
      const message = this.#requireMessage(candidate.messageId, messages);
      if (
        !this.#mayStart(candidate) ||
        candidate.resumeAfterUsageLimit?.turnId !== next.resumeAfterUsageLimit?.turnId ||
        !isChatMessageFromPerson(message) ||
        startsAlone(message) ||
        message.senderMember?.id !== first.senderMember?.id
      )
        break;
      run.push(candidate);
    }
    return this.#contexts(run);
  }

  ownTaskReportsToStartWith(deliveryId: string): DeliveryContext[] {
    const next = this.#deliveryById(deliveryId);
    if (!next) return [];
    const messages = this.#messagesById();
    if (!this.#plainOwnTaskReport(next, messages)) return [];
    const lane = this.#laneOf(next, messages);
    const queued = this.#queuedFor(next.recipientAgentId).filter(
      (candidate) => this.#laneOf(candidate, messages) === lane && !this.#isHeldReply(candidate, messages),
    );
    const start = queued.findIndex((candidate) => candidate.id === next.id);
    if (start < 0) return [];
    const run: StoredDelivery[] = [];
    const routineRunId = this.#routineRunIdOfReport(next, messages);
    for (const candidate of queued.slice(start + 1)) {
      if (
        !this.#mayStart(candidate) ||
        candidate.resumeAfterUsageLimit?.turnId !== next.resumeAfterUsageLimit?.turnId ||
        !this.#plainOwnTaskReport(candidate, messages) ||
        this.#routineRunIdOfReport(candidate, messages) !== routineRunId
      )
        break;
      run.push(candidate);
    }
    return this.#contexts(run);
  }

  #routineRunIdOfReport(delivery: StoredDelivery, messages: ReadonlyMap<string, StoredMessage>): string | null {
    const { requestTurnId, taskId } = this.#requireMessage(delivery.messageId, messages);
    const run = requestTurnId ? this.routineDeliveryOfTurns(delivery.recipientAgentId, [requestTurnId], taskId) : null;
    return run?.delivery.id ?? null;
  }

  #plainOwnTaskReport(delivery: StoredDelivery, messages: ReadonlyMap<string, StoredMessage>): boolean {
    const message = this.#requireMessage(delivery.messageId, messages);
    return (
      (message.requesterIds?.length ?? 0) === 0 &&
      this.#state.idempotency[`${RESTARTED_RESULT_KEY_PREFIX}${delivery.id}`] === undefined &&
      this.#unheldOwnTaskReport(delivery, message)
    );
  }

  #unheldOwnTaskReport(delivery: StoredDelivery, message: StoredMessage): boolean {
    return (
      message.senderTaskId !== undefined &&
      message.sender.kind === "agent" &&
      message.sender.agentId === delivery.recipientAgentId &&
      message.channelId === undefined &&
      message.messaging === undefined &&
      message.expectsReply === false &&
      message.replyToMessageId === null &&
      (message.heldRequestIds?.length ?? 0) === 0 &&
      delivery.planContinuation === undefined
    );
  }

  planContinuationsToStartWith(deliveryId: string): DeliveryContext[] {
    const next = this.#deliveryById(deliveryId);
    if (!next || !waitsForPlanContinuation(next)) return [];
    const messages = this.#messagesById();
    const lane = this.#laneOf(next, messages);
    const lastTurnId = next.planContinuation?.turnIds.at(-1);
    return this.#contexts(
      this.#queuedFor(next.recipientAgentId).filter(
        (candidate) =>
          candidate.id !== next.id &&
          waitsForPlanContinuation(candidate) &&
          candidate.planContinuation?.turnIds.at(-1) === lastTurnId &&
          this.#laneOf(candidate, messages) === lane,
      ),
    );
  }

  startsAlone(deliveryId: string): boolean {
    return this.#deliveryById(deliveryId)?.retriedTurn?.alone === true;
  }

  retriedMessagesToStartWith(deliveryId: string): DeliveryContext[] {
    const next = this.#deliveryById(deliveryId);
    const turnId = next?.retriedTurn?.turnId;
    const continuesAnswered = next !== undefined && continuesAnsweredMessage(next);
    if (!next || (turnId === undefined && !continuesAnswered) || this.startsAlone(deliveryId)) return [];
    const messages = this.#messagesById();
    if (this.#isTypedCommand(next, messages)) return [];
    const lane = this.#laneOf(next, messages);
    const memberId = messages.get(next.messageId)?.senderMember?.id;
    const joins = (candidate: StoredDelivery) =>
      (turnId !== undefined && candidate.retriedTurn?.turnId === turnId) ||
      (continuesAnswered &&
        continuesAnsweredMessage(candidate) &&
        messages.get(candidate.messageId)?.senderMember?.id === memberId);
    return this.#contexts(
      this.#queuedFor(next.recipientAgentId).filter(
        (candidate) =>
          candidate.id !== next.id &&
          joins(candidate) &&
          !this.startsAlone(candidate.id) &&
          this.#mayStart(candidate) &&
          this.#laneOf(candidate, messages) === lane &&
          !this.#isTypedCommand(candidate, messages),
      ),
    );
  }

  isMainChatCompactCommand(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    const message = delivery && this.#messageById(delivery.messageId);
    return (
      message !== undefined &&
      isChatMessageFromPerson(message) &&
      message.attachments.length === 0 &&
      isBareCompactCommand(message.text) &&
      this.laneIdForDelivery(deliveryId) === null
    );
  }

  #isTypedCommand(delivery: StoredDelivery, messages: ReadonlyMap<string, StoredMessage>): boolean {
    const message = this.#requireMessage(delivery.messageId, messages);
    return isChatMessageFromPerson(message) && isSlashCommand(message.text);
  }

  unansweredRecipients(requestId: string): string[] {
    return this.#deliveriesOfMessage(requestId)
      .filter(
        (delivery) =>
          (delivery.status === "failed" || delivery.status === "interrupted" || delivery.status === "cancelled") &&
          !this.#hasAnswered(requestId, delivery.recipientAgentId),
      )
      .map((delivery) => delivery.recipientAgentId);
  }

  #hasAnswered(requestId: string, agentId: string): boolean {
    return this.#answeredKeys().has(`${requestId}:${agentId}`);
  }

  #repliesTo(requestId: string): readonly StoredMessage[] {
    this.#keptRepliesByRequestId = extendKeptIndex(
      this.#keptRepliesByRequestId,
      this.#state.messages,
      () => new Map(),
      (index, message) => {
        if (message.sender.kind !== "agent" || message.replyToMessageId === null) return;
        const list = index.get(message.replyToMessageId);
        if (list) list.push(message);
        else index.set(message.replyToMessageId, [message]);
      },
    );
    return this.#keptRepliesByRequestId.index.get(requestId) ?? [];
  }

  #queuedFor(agentId: string): StoredDelivery[] {
    return this.#openDeliveriesOf(agentId)
      .filter((candidate) => candidate.status === "queued")
      .sort(compareQueueOrder);
  }

  #openDeliveryIndex(): OpenDeliveryIndex {
    const deliveries = this.#state.deliveries;
    const kept = this.#keptOpenDeliveries;
    const index: OpenDeliveryIndex =
      kept?.source === deliveries && kept.length <= deliveries.length
        ? kept
        : {
            source: deliveries,
            length: 0,
            positions: new Map(),
            openByAgent: new Map(),
            failedByTurn: new Map(),
            failedTurns: new Map(),
            unreadReplies: new Set(),
            unreadRepliesByAgent: new Map(),
          };
    for (let position = index.length; position < deliveries.length; position += 1) {
      const delivery = deliveries[position];
      if (!delivery) continue;
      index.positions.set(delivery, position);
      placeOpenDelivery(index, delivery);
    }
    index.length = deliveries.length;
    for (const id of this.#changes.deliveryIds) {
      const delivery = this.#deliveryById(id);
      if (delivery) placeOpenDelivery(index, delivery);
    }
    this.#keptOpenDeliveries = index;
    return index;
  }

  #deliveriesByTurnIndex(): DeliveriesByTurnIndex {
    const deliveries = this.#state.deliveries;
    const kept = this.#keptDeliveriesByTurn;
    const index: DeliveriesByTurnIndex =
      kept?.source === deliveries && kept.length <= deliveries.length
        ? kept
        : {
            source: deliveries,
            length: 0,
            positions: new Map(),
            byTurn: new Map(),
            turnsOfDelivery: new Map(),
          };
    for (let position = index.length; position < deliveries.length; position += 1) {
      const delivery = deliveries[position];
      if (!delivery) continue;
      index.positions.set(delivery, position);
      placeDeliveryTurns(index, delivery);
    }
    index.length = deliveries.length;
    for (const id of this.#changes.deliveryIds) {
      const delivery = this.#deliveryById(id);
      if (delivery) placeDeliveryTurns(index, delivery);
    }
    this.#keptDeliveriesByTurn = index;
    return index;
  }

  #syncMutatedDelivery(delivery: StoredDelivery): void {
    if (this.#keptOpenDeliveries?.source === this.#state.deliveries) {
      placeOpenDelivery(this.#keptOpenDeliveries, delivery);
    }
    if (this.#keptDeliveriesByTurn?.source === this.#state.deliveries) {
      placeDeliveryTurns(this.#keptDeliveriesByTurn, delivery);
    }
  }

  #openDeliveriesOf(agentId: string): StoredDelivery[] {
    const index = this.#openDeliveryIndex();
    return inArrayOrder(index, index.openByAgent.get(agentId) ?? []);
  }

  #openDeliveries(): StoredDelivery[] {
    const index = this.#openDeliveryIndex();
    return inArrayOrder(
      index,
      [...index.openByAgent.values()].flatMap((deliveries) => [...deliveries]),
    );
  }

  #currentFailures(agentIds: ReadonlySet<string>, failedTurns: ReadonlyMap<string, string>): StoredDelivery[] {
    const index = this.#openDeliveryIndex();
    const failures: StoredDelivery[] = [];
    for (const agentId of agentIds) {
      const turnId = failedTurns.get(agentId);
      if (turnId === undefined) continue;
      for (const delivery of index.failedByTurn.get(turnId) ?? [])
        if (delivery.recipientAgentId === agentId) failures.push(delivery);
    }
    return inArrayOrder(index, failures);
  }

  #deliveriesFor(agentId: string): readonly StoredDelivery[] {
    this.#keptDeliveriesByRecipient = extendKeptIndex(
      this.#keptDeliveriesByRecipient,
      this.#state.deliveries,
      () => new Map(),
      (index, delivery) => {
        const recipientDeliveries = index.get(delivery.recipientAgentId);
        if (recipientDeliveries) recipientDeliveries.push(delivery);
        else index.set(delivery.recipientAgentId, [delivery]);
      },
    );
    return this.#keptDeliveriesByRecipient.index.get(agentId) ?? [];
  }

  #mayStart(delivery: StoredDelivery): boolean {
    return !this.#isHeldByEdit(delivery) && !this.#queueUpdates.has(delivery.id);
  }

  agentsWithEditHolds(): string[] {
    return [
      ...new Set(
        this.#openDeliveries()
          .filter((delivery) => delivery.status === "queued" && this.#isHeldByEdit(delivery))
          .map((delivery) => delivery.recipientAgentId),
      ),
    ];
  }

  #isHeldByEdit(delivery: StoredDelivery): boolean {
    const hold = delivery.editId ? this.#editHolds.get(delivery.id) : undefined;
    return hold !== undefined && hold.editId === delivery.editId && Date.now() - hold.startedAt < QUEUE_EDIT_HOLD_MS;
  }

  #isHeldReply(delivery: StoredDelivery, messages?: ReadonlyMap<string, StoredMessage>): boolean {
    const reply = this.#requireMessage(delivery.messageId, messages);
    if (!isAnswer(reply)) return false;
    const request = this.#answeredRequestOf(delivery.recipientAgentId, reply);
    if (!request) return false;
    const answeredBy = reply.sender.agentId;
    return (
      this.#deliveriesOfMessage(request.id).some(
        (candidate) => candidate.recipientAgentId !== answeredBy && this.#stillWorksOn(candidate, request.id),
      ) && !this.#turnAfterRequestEnded(delivery, request, messages)
    );
  }

  #stillWorksOn(delivery: StoredDelivery, requestId: string): boolean {
    return (
      isActiveDelivery(delivery) ||
      (delivery.status === "completed" && this.heldByTask(delivery.recipientAgentId, requestId))
    );
  }

  #turnAfterRequestEnded(
    held: StoredDelivery,
    request: StoredMessage,
    messages?: ReadonlyMap<string, StoredMessage>,
  ): boolean {
    const lane = this.#laneOf(held, messages);
    return this.#deliveriesFor(held.recipientAgentId).some(
      (candidate) =>
        candidate.turnId !== null &&
        candidate.steeredAt === undefined &&
        !isActiveDelivery(candidate) &&
        candidate.createdAt > request.createdAt &&
        this.#laneOf(candidate, messages) === lane,
    );
  }

  stillWorkingRecipients(agentId: string, requestId: string): string[] {
    if (!this.#answeredRequestOf(agentId, { replyToMessageId: requestId })) return [];
    return this.#deliveriesOfMessage(requestId)
      .filter(
        (delivery) =>
          this.#stillWorksOn(delivery, requestId) && !this.#hasAnswered(requestId, delivery.recipientAgentId),
      )
      .map((delivery) => delivery.recipientAgentId);
  }

  runningTurnEntry(deliveryId: string): "joins" | "own-turn" | "reply-expects-answer" | "group-answer" | null {
    const delivery = this.#deliveryById(deliveryId);
    if (delivery?.status !== "queued") return null;
    const message = this.#requireMessage(delivery.messageId);
    if (message.channelId || message.messaging) return null;
    if (message.expectsReply !== false) return message.replyToMessageId === null ? "own-turn" : "reply-expects-answer";
    return !isAnswer(message) || this.#deliveriesOfMessage(message.replyToMessageId).length < 2
      ? "joins"
      : "group-answer";
  }

  queuedDeliveryIds(agentId: string): string[] {
    return this.#queuedFor(agentId).map((delivery) => delivery.id);
  }

  draftName(draftId: string): string | null {
    return this.#state.drafts.find((draft) => draft.id === draftId)?.name ?? null;
  }

  getDelivery(deliveryId: string): DeliveryContext | null {
    const delivery = this.#deliveryById(deliveryId);
    return delivery ? this.#context(delivery) : null;
  }

  deliveryForProviderMessage(agentId: string, messageId: string): DeliveryContext | null {
    for (const delivery of this.#deliveriesFor(agentId)) {
      const { resumeAfterUsageLimit, planContinuation } = delivery;
      const resumed =
        resumeAfterUsageLimit &&
        (delivery.turnId === messageId || resumeAfterUsageLimit.previousTurnIds.includes(messageId));
      const restarted = delivery.turnId === messageId && this.#restarted(delivery);
      if (delivery.id === messageId || resumed || restarted || planContinuation?.turnIds.includes(messageId)) {
        return this.#context(delivery);
      }
    }
    for (const origin of runIdOrigins(messageId).slice(1)) {
      const run = this.#agentDelivery(agentId, origin);
      if (run) return this.#context(run);
    }
    return null;
  }

  deliveryForMessage(messageId: string, recipientAgentId: string): DeliveryContext | null {
    const delivery = this.#deliveriesOfMessage(messageId).find(
      (candidate) => candidate.recipientAgentId === recipientAgentId,
    );
    return delivery ? this.#context(delivery) : null;
  }

  steeredIntoOtherWork(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    return delivery?.steeredAt !== undefined && delivery.turnId !== delivery.id;
  }

  joinedOtherWorkAt(deliveryId: string): string | null {
    const delivery = this.#deliveryById(deliveryId);
    return delivery?.joinedAt ?? (this.steeredIntoOtherWork(deliveryId) ? delivery?.steeredAt : null) ?? null;
  }

  joinTimesOfTurn(agentId: string, turnId: string): string[] {
    return deliveriesForTurn(this.#deliveriesByTurnIndex(), turnId)
      .flatMap((delivery) =>
        delivery.recipientAgentId === agentId &&
        (delivery.turnId === turnId || delivery.planContinuation?.turnIds.includes(turnId))
          ? (this.joinedOtherWorkAt(delivery.id) ?? [])
          : [],
      )
      .sort();
  }

  findDeliveryByTurn(turnId: string): DeliveryContext | null {
    const index = this.#deliveriesByTurnIndex();
    const candidates = deliveriesForTurn(index, turnId);
    let delivery: StoredDelivery | undefined;
    let bestPosition = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      if (candidate.turnId !== turnId) continue;
      const position = index.positions.get(candidate) ?? Number.POSITIVE_INFINITY;
      if (position < bestPosition) {
        bestPosition = position;
        delivery = candidate;
      }
    }
    return delivery ? this.#context(delivery) : null;
  }

  answersMessagingRequest(agentId: string, turnId: string): boolean {
    return this.messagingRequestOrigin(agentId, turnId) !== null;
  }

  messagingRequestOrigin(agentId: string, turnId: string): MessagingOrigin | null {
    for (const delivery of this.#openDeliveriesOf(agentId)) {
      if (
        delivery.turnId !== turnId ||
        delivery.steeredAt !== undefined ||
        (delivery.status !== "starting" && delivery.status !== "running")
      )
        continue;
      const origin = this.#messageById(delivery.messageId)?.messagingReturn;
      if (origin) return structuredClone(origin);
    }
    return null;
  }

  turnServesExternalChat(agentId: string, turnId: string): boolean {
    return this.turnTrace(agentId, turnId).origins.length > 0;
  }

  turnTrace(agentId: string, turnId: string): TurnTrace {
    const sourceTurnIds = this.#sourceTurnIds();
    const messages = this.#messagesById();
    const seen = new Set<string>();
    const trace: TurnTrace = { origins: [], routineDeliveryIds: [], untraced: false };
    const collect = (agent: string, turn: string, activeOnly: boolean): void => {
      const key = `${agent}:${turn}`;
      if (seen.has(key)) return;
      seen.add(key);
      let found = false;
      const candidates = activeOnly ? this.#openDeliveriesOf(agent) : this.#deliveriesOfTurn(agent, turn);
      for (const delivery of candidates) {
        if (
          activeOnly &&
          (delivery.turnId !== turn || (delivery.status !== "starting" && delivery.status !== "running"))
        )
          continue;
        found = true;
        const message = messages.get(delivery.messageId);
        if (!message) {
          trace.untraced = true;
          continue;
        }
        const origin = message.messaging ?? message.messagingReturn;
        if (origin) trace.origins.push(structuredClone(origin));
        else if (message.sender.kind === "routine") trace.routineDeliveryIds.push(delivery.id);
        else if (message.sender.kind === "agent") {
          const sourceTurn = sourceTurnIds.get(message.id);
          if (sourceTurn === undefined) trace.untraced = true;
          else collect(message.sender.agentId, sourceTurn, false);
        }
      }
      if (!found) trace.untraced = true;
    };
    collect(agentId, turnId, true);
    return trace;
  }

  turnWork(agentId: string, turnId: string): (TurnWork | null)[] {
    return this.#workOf(this.#deliveriesOfTurn(agentId, turnId));
  }

  deliveryWork(deliveryIds: readonly string[]): (TurnWork | null)[] {
    return this.#workOf(deliveryIds.map((id) => this.#deliveryById(id)));
  }

  #workOf(deliveries: readonly (StoredDelivery | undefined)[]): (TurnWork | null)[] {
    const messages = this.#messagesById();
    const sourceTurnIds = this.#sourceTurnIds();
    const { keysByMessageId } = this.#idempotencyIndex();
    return deliveries.map((delivery) => {
      const message = delivery && messages.get(delivery.messageId);
      if (!delivery || !message) return null;
      const keys = keysByMessageId.get(message.id) ?? [];
      return {
        deliveryId: delivery.id,
        agentId: delivery.recipientAgentId,
        sender: message.sender,
        senderMemberId: message.senderMember?.id ?? null,
        channelId: message.channelId ?? null,
        channelAnswerTaskId: textAfterPrefix(keys, [CHANNEL_RETURN_KEY_PREFIX])?.split(":")[0] ?? null,
        outside: Boolean(message.messaging || message.messagingReturn || message.fromScript),
        startedItself:
          Boolean(message.reminder || message.welcome || message.agentSetup || message.workflowRunReport) ||
          (message.takeoverAnswer === true && message.requestTurnId === undefined),
        sourceTurnId:
          message.startedByTurnId ??
          textAfterPrefix(keys, TASK_REPORT_KEY_PREFIXES) ??
          sourceTurnIds.get(message.id) ??
          null,
        continuesTurnId: message.requestTurnId ?? null,
      };
    });
  }

  findDeliveriesByTurn(agentId: string, turnId: string): DeliveryContext[] {
    return this.#contexts(
      this.#openDeliveriesOf(agentId).filter(
        (delivery) => delivery.turnId === turnId && (delivery.status === "starting" || delivery.status === "running"),
      ),
    );
  }

  failedDeliveriesOfTurn(agentId: string, turnId: string): DeliveryContext[] {
    return this.#contexts(
      this.#deliveriesOfTurn(agentId, turnId).filter(
        (delivery) => delivery.turnId === turnId && delivery.status === "failed",
      ),
    );
  }

  workflowRequest(agentId: string, requestId: string): { stoppedByUser: boolean; reportedRunIds: string[] } {
    const messages = this.#messagesById();
    let stoppedByUser = false;
    const reportedRunIds: string[] = [];
    for (const delivery of this.#deliveriesFor(agentId)) {
      const report = messages.get(delivery.messageId)?.workflowRunReport;
      const reportsRequest = report?.requestId === requestId;
      if (!reportsRequest && delivery.id !== requestId) continue;
      if (reportsRequest) reportedRunIds.push(report.runId);
      stoppedByUser ||=
        (delivery.status === "interrupted" && delivery.error === null) ||
        (delivery.id === requestId && delivery.status === "cancelled") ||
        (reportsRequest && report.status === "stopped");
    }
    return { stoppedByUser, reportedRunIds };
  }

  completedDeliveriesOfTurn(agentId: string, turnId: string): DeliveryContext[] {
    return this.#contexts(
      this.#deliveriesOfTurn(agentId, turnId).filter(
        (delivery) => delivery.turnId === turnId && delivery.status === "completed",
      ),
    );
  }

  startingDeliveryForAgent(agentId: string, taskId?: string | null): DeliveryContext | null {
    const delivery = this.#openDeliveriesOf(agentId).find((candidate) => this.#startingIn(candidate, agentId, taskId));
    return delivery ? this.#context(delivery) : null;
  }

  startingDeliveriesForAgent(agentId: string, taskId?: string | null): DeliveryContext[] {
    return this.#contexts(
      this.#openDeliveriesOf(agentId).filter((candidate) => this.#startingIn(candidate, agentId, taskId)),
    );
  }

  #startingIn(delivery: StoredDelivery, agentId: string, taskId: string | null | undefined): boolean {
    return (
      delivery.recipientAgentId === agentId &&
      delivery.status === "starting" &&
      delivery.turnId === null &&
      (taskId === undefined || this.#laneOf(delivery) === taskId)
    );
  }

  deleteAgentData = Effect.fn("MailboxStore.deleteAgentData")(function* (
    this: MailboxStore,
    agentId: string,
    channelThreadIds: readonly string[] = [],
  ): Effect.fn.Return<RemovedAgentWork, StoredStateFailure> {
    try {
      const previous = this.#stateBeforeRemoval();
      const removedMessageIds = new Set<string>();
      const channelThreads = new Set(channelThreadIds);
      const removedGenerated = this.#state.generatedAttachments.filter(
        (attachment) =>
          attachment.ownerAgentId === agentId &&
          !(attachment.ownerThreadId && channelThreads.has(attachment.ownerThreadId)),
      );
      const removedTransferRoots = new Set<string>();
      const messages = this.#messagesById();
      const queueAgentIds = new Set<string>();
      const tasks = new Map<string, string>();
      this.#state.deliveries = this.#state.deliveries.flatMap((delivery) => {
        if (delivery.recipientAgentId === agentId) return [];
        const message = messages.get(delivery.messageId);
        const unreadReply = isUnreadReply(delivery);
        if (!(unreadReply || waitsForFirstTurn(delivery)) || !isDirectMessageFrom(message, agentId)) return [delivery];
        if (message?.taskId) tasks.set(message.taskId, delivery.recipientAgentId);
        if (unreadReply) return [{ ...delivery, unreadReply: undefined }];
        queueAgentIds.add(delivery.recipientAgentId);
        return [];
      });
      const remainingMessageIds = new Set(this.#state.deliveries.map((delivery) => delivery.messageId));
      this.#state.messages = this.#state.messages.filter((message) => {
        const keep = remainingMessageIds.has(message.id) || message.channelId !== undefined;
        if (!keep) removedMessageIds.add(message.id);
        if (!keep) {
          for (const attachment of messageFiles(message)) {
            const transferRoot = this.#files.transferRootForPath(attachment.path);
            if (transferRoot) removedTransferRoots.add(transferRoot);
          }
        }
        return keep;
      });
      for (const messageId of removedMessageIds) removedTransferRoots.add(this.#files.transferRoot(messageId));
      this.#state.pausedAgentIds = this.#state.pausedAgentIds.filter((id) => id !== agentId);
      this.#state.reactions = this.#state.reactions.filter(
        (reaction) => reaction.agentId !== agentId && !removedMessageIds.has(reaction.messageId),
      );
      this.#state.idempotency = Object.fromEntries(
        Object.entries(this.#state.idempotency).filter(([, messageId]) => !removedMessageIds.has(messageId)),
      );
      this.#state.generatedAttachments = this.#state.generatedAttachments.filter(
        (attachment) => !removedGenerated.includes(attachment),
      );
      try {
        this.#persist(
          "mailbox.agent-data-deleted",
          `mailbox:hard-delete:${randomUUID()}`,
          [
            ...removedTransferRoots,
            ...removedGenerated
              .map(
                (attachment) =>
                  this.#files.generatedRootForPath(attachment.path) ?? this.#files.transferRootForPath(attachment.path),
              )
              .filter((path): path is string => path !== null),
          ],
          true,
        );
      } catch (error) {
        this.#state = previous;
        throw error;
      }
      yield* this.#drainFileDeletionOutboxEffect();
      return {
        queueAgentIds: [...queueAgentIds],
        tasks: [...tasks].map(([taskId, agentId]) => ({ agentId, taskId })),
      };
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  deleteChannelData = Effect.fn("MailboxStore.deleteChannelData")(function* (
    this: MailboxStore,
    channelId: string,
    threadIds: readonly string[] = [],
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const previous = this.#stateBeforeRemoval();
      const removedMessageIds = new Set(
        this.#state.messages.filter((message) => message.channelId === channelId).map((message) => message.id),
      );
      const removedThreadIds = new Set(threadIds);
      const removedTransferRoots = new Set<string>();
      for (const message of this.#state.messages) {
        if (!removedMessageIds.has(message.id)) continue;
        removedTransferRoots.add(this.#files.transferRoot(message.id));
        for (const attachment of messageFiles(message)) {
          const transferRoot = this.#files.transferRootForPath(attachment.path);
          if (transferRoot) removedTransferRoots.add(transferRoot);
        }
      }
      const removedGenerated = this.#state.generatedAttachments.filter(
        (attachment) =>
          attachment.ownerThreadId !== undefined &&
          attachment.ownerThreadId !== null &&
          removedThreadIds.has(attachment.ownerThreadId),
      );
      this.#state.messages = this.#state.messages.filter((message) => message.channelId !== channelId);
      this.#state.deliveries = this.#state.deliveries.filter((delivery) => !removedMessageIds.has(delivery.messageId));
      this.#state.reactions = this.#state.reactions.filter((reaction) => !removedMessageIds.has(reaction.messageId));
      this.#state.idempotency = Object.fromEntries(
        Object.entries(this.#state.idempotency).filter(([, messageId]) => !removedMessageIds.has(messageId)),
      );
      this.#state.generatedAttachments = this.#state.generatedAttachments.filter(
        (attachment) => !removedGenerated.includes(attachment),
      );
      for (const attachment of removedGenerated) {
        const root =
          this.#files.generatedRootForPath(attachment.path) ?? this.#files.transferRootForPath(attachment.path);
        if (root) removedTransferRoots.add(root);
      }
      try {
        this.#persist(
          "mailbox.channel-data-deleted",
          `mailbox:channel-delete:${randomUUID()}`,
          [...removedTransferRoots],
          true,
        );
      } catch (error) {
        this.#state = previous;
        throw error;
      }
      yield* this.#drainFileDeletionOutboxEffect();
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  chainOriginAgentId(messageId: string): string | null {
    const visited = new Set<string>();
    let message = this.#messageById(messageId);
    while (message && !visited.has(message.id)) {
      visited.add(message.id);
      const parent = message.replyToMessageId ? this.#messageById(message?.replyToMessageId) : undefined;
      if (!parent) return message.sender.kind === "agent" ? message.sender.agentId : null;
      message = parent;
    }
    return null;
  }

  replyReferenceMessageId(id: string): string | null {
    if (this.#messageById(id) !== undefined) return id;
    return this.#deliveryById(id)?.messageId ?? null;
  }

  isUserMessage(messageId: string): boolean {
    return this.#messageById(messageId)?.sender.kind === "user";
  }

  #answeredRequestOf(agentId: string, reply: { replyToMessageId: string }): StoredMessage | undefined {
    const request = this.#messageById(reply.replyToMessageId);
    return request?.sender.kind === "agent" && request.sender.agentId === agentId && request.expectsReply !== false
      ? request
      : undefined;
  }

  answersRequestOf(agentId: string, messageId: string): boolean {
    const reply = this.#messageById(messageId);
    return reply !== undefined && isAnswer(reply) && this.#answeredRequestOf(agentId, reply) !== undefined;
  }

  userRequestOfReply(agentId: string, messageId: string, briefs?: ReportBriefs): DeliveryContext | null {
    return this.userRequestsOfReply(agentId, messageId, briefs)[0] ?? null;
  }

  userRequestsOfReply(agentId: string, messageId: string, briefs?: ReportBriefs): DeliveryContext[] {
    return this.#userRequestsOfTurn(agentId, this.#turnBehind(agentId, messageId, briefs), briefs);
  }

  userRequestThroughReport(agentId: string, messageId: string, briefs: ReportBriefs): DeliveryContext | null {
    const request = this.userRequestOfReply(agentId, messageId, briefs);
    if (!request) return null;
    const isRequest = (other: DeliveryContext | null | undefined) => other?.delivery.id === request.delivery.id;
    const stopped =
      request.delivery.status === "interrupted" ||
      briefs.stoppedTurns.some((turnId) => isRequest(this.#userRequestsOfTurn(agentId, turnId, briefs)[0])) ||
      this.#deliveriesFor(agentId).some(
        (delivery) =>
          delivery.status === "interrupted" && isRequest(this.userRequestOfReply(agentId, delivery.messageId, briefs)),
      );
    return stopped ? null : request;
  }

  turnWorksForTeammate(
    agentId: string,
    requestTurnId: string,
    completedTurnId: string,
    briefs: ReportBriefs,
    agentExists: (agentId: string) => boolean,
  ): boolean {
    return this.#requestsComeFromTeammates(agentId, requestTurnId, briefs, new Set(), (askingAgentId, ownRequest) => {
      if (!agentExists(askingAgentId)) return false;
      return ownRequest || this.hasAgentMessageFromTurnTo(agentId, completedTurnId, askingAgentId, new Set());
    });
  }

  #requestsComeFromTeammates(
    agentId: string,
    turnId: string,
    briefs: ReportBriefs,
    checkedTurns: Set<string>,
    getsResult: (askingAgentId: string, ownRequest: boolean) => boolean,
  ): boolean {
    if (checkedTurns.has(turnId)) return true;
    const ownRequest = checkedTurns.size === 0;
    checkedTurns.add(turnId);
    const started = this.#deliveriesOfTurn(agentId, turnId);
    return (
      started.length > 0 &&
      started.every(({ messageId }) => {
        const message = this.#messageById(messageId);
        if (message?.sender.kind !== "agent" || message.channelId) return false;
        if (message.sender.agentId !== agentId && message.expectsReply !== false) {
          const originAgentId = this.chainOriginAgentId(messageId);
          return originAgentId !== null && originAgentId !== agentId && getsResult(message.sender.agentId, ownRequest);
        }
        const behind = this.#turnBehind(agentId, messageId, briefs);
        return behind !== null && this.#requestsComeFromTeammates(agentId, behind, briefs, checkedTurns, getsResult);
      })
    );
  }

  attemptTurnIds(agentId: string, turnId: string): string[] {
    const earlier = this.#deliveriesOfTurn(agentId, turnId).flatMap(({ planContinuation, resumeAfterUsageLimit }) => [
      ...(planContinuation?.turnIds ?? []),
      ...(resumeAfterUsageLimit?.previousTurnIds ?? []),
    ]);
    return [...new Set([...earlier, turnId])];
  }

  oldestWaitingMessageAt(
    agentId: string,
    exceptTurnIds: readonly string[],
    taskId: string | null = null,
  ): string | null {
    const messages = this.#messagesById();
    const sentAt = this.#openDeliveriesOf(agentId).flatMap((delivery) => {
      const message = messages.get(delivery.messageId);
      if (!message || (message.taskId ?? null) !== taskId || message.channelId) return [];
      const shownAt = deliveryShownAt(delivery);
      if (delivery.status === "queued" && shownAt === undefined && !deliveryRan(delivery)) return [];
      return delivery.turnId !== null && exceptTurnIds.includes(delivery.turnId) ? [] : [shownAt ?? message.createdAt];
    });
    return sentAt.sort()[0] ?? null;
  }

  #deliveriesOfTurn(agentId: string, turnId: string): StoredDelivery[] {
    const index = this.#deliveriesByTurnIndex();
    const candidates = deliveriesForTurn(index, turnId);
    if (candidates.length === 0) return [];
    const matching = candidates.filter((delivery) => delivery.recipientAgentId === agentId);
    if (matching.length <= 1) return matching;
    return matching.sort((left, right) => (index.positions.get(left) ?? 0) - (index.positions.get(right) ?? 0));
  }

  #turnBehind(agentId: string, messageId: string, briefs: ReportBriefs | undefined): string | null {
    const message = this.#messageById(messageId);
    if (!message) return null;
    if (!isAnswer(message)) return briefs?.turnOfReport(messageId) ?? null;
    const request = this.#answeredRequestOf(agentId, message);
    return (request && this.#sourceTurnIds().get(request.id)) ?? null;
  }

  #userRequestsOfTurn(
    agentId: string,
    firstTurnId: string | null,
    briefs: ReportBriefs | undefined,
  ): DeliveryContext[] {
    const seen = new Set<string>();
    let turnId = firstTurnId;
    while (turnId && !seen.has(turnId)) {
      seen.add(turnId);
      const started = this.#deliveriesOfTurn(agentId, turnId);
      const fromUser = started
        .filter((delivery) => this.#messageById(delivery.messageId)?.sender.kind === "user")
        .map((delivery) => this.#context(delivery));
      if (fromUser.length > 0)
        return fromUser[0]?.channelId === undefined
          ? fromUser.filter((context) => context.channelId === undefined)
          : [];
      turnId =
        started
          .map((delivery) => this.#turnBehind(agentId, delivery.messageId, briefs))
          .find((behind) => behind !== null) ?? null;
    }
    return [];
  }

  followsUpOwnAnswer(delivery: QueueDelivery): boolean {
    if (delivery.sender.kind !== "agent" || !delivery.replyToMessageId) return false;
    const replied = this.#messageById(delivery.replyToMessageId);
    if (!replied || !isAnswer(replied) || replied.sender.agentId !== delivery.recipientAgentId) return false;
    return delivery.expectsReply === false || this.chainOriginAgentId(delivery.messageId) === delivery.sender.agentId;
  }

  ownRequestOfResult(delivery: QueueDelivery): { createdAt: string; turnId: string } | null {
    if (delivery.sender.kind !== "agent" || delivery.sender.agentId === delivery.recipientAgentId) return null;
    if (delivery.expectsReply !== false || !delivery.replyToMessageId) return null;
    const request = this.#answeredRequestOf(delivery.recipientAgentId, { replyToMessageId: delivery.replyToMessageId });
    if (!request || request.channelId) return null;
    const turnId = this.#sourceTurnIds().get(request.id);
    if (!turnId || this.#routineDeliveryOfRequest(delivery.recipientAgentId, request.id)) return null;
    return { createdAt: request.createdAt, turnId };
  }

  resultTurnsSince(agentId: string, since: string): string[] {
    const turnIds = this.#contexts(
      this.#deliveriesFor(agentId).filter(({ status, turnId }) => status === "completed" && turnId !== null),
    ).flatMap(({ delivery }) =>
      delivery.turnId && delivery.createdAt > since && this.ownRequestOfResult(delivery) !== null
        ? [delivery.turnId]
        : [],
    );
    return [...new Set(turnIds)];
  }

  isChannelReturn(delivery: QueueDelivery): boolean {
    if (delivery.sender.kind !== "agent" || delivery.expectsReply !== false || !delivery.replyToMessageId) return false;
    return this.#queuedWithKeyPrefix(delivery.messageId, CHANNEL_RETURN_KEY_PREFIX);
  }

  isSkippableTaskReport(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    return (
      delivery !== undefined &&
      ((this.#plainOwnTaskReport(delivery, this.#messagesById()) &&
        this.#queuedWithKeyPrefix(delivery.messageId, SKIPPABLE_TASK_REPORT_KEY_PREFIX)) ||
        this.isShownTaskReport(deliveryId) ||
        this.#messageById(delivery.messageId)?.workflowRunReport?.status === "done")
    );
  }

  isMissedTaskReport(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    const message = delivery && this.#messageById(delivery.messageId);
    return (
      delivery !== undefined &&
      message !== undefined &&
      (delivery.status === "failed" || delivery.status === "interrupted") &&
      delivery.turnId === null &&
      this.#unheldOwnTaskReport(delivery, message)
    );
  }

  isShownTaskReport(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    const message = delivery && this.#messageById(delivery.messageId);
    return (
      delivery !== undefined &&
      message !== undefined &&
      this.#unheldOwnTaskReport(delivery, message) &&
      this.#queuedWithKeyPrefix(message.id, SHOWN_TASK_REPORT_KEY_PREFIX)
    );
  }

  isTeammateQuestion(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    return delivery !== undefined && this.#asksTeammateQuestion(delivery);
  }

  waitsForFirstTurn(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    return delivery !== undefined && waitsForFirstTurn(delivery);
  }

  teammateQuestionsWithoutTurn(): { agentId: string; deliveryId: string }[] {
    return this.#openDeliveries()
      .filter((delivery) => waitsForFirstTurn(delivery) && this.#asksTeammateQuestion(delivery))
      .map((delivery) => ({ agentId: delivery.recipientAgentId, deliveryId: delivery.id }));
  }

  #asksTeammateQuestion(delivery: StoredDelivery): boolean {
    const message = this.#messageById(delivery.messageId);
    return message !== undefined && this.#isForwardedQuestion(message);
  }

  #isForwardedQuestion(message: StoredMessage): boolean {
    return (
      message.sender.kind === "agent" &&
      message.expectsReply === false &&
      message.replyToMessageId === null &&
      this.#queuedWithKeyPrefix(message.id, TEAMMATE_QUESTION_KEY_PREFIX)
    );
  }

  #messageIdsWithKeyPrefix(prefix: string): ReadonlySet<string> {
    const ids = new Set<string>();
    for (const [, messageId] of this.#idempotencyEntriesWithPrefix(prefix)) ids.add(messageId);
    return ids;
  }

  #queuedWithKeyPrefix(messageId: string, prefix: string): boolean {
    return (
      this.#idempotencyIndex()
        .keysByMessageId.get(messageId)
        ?.some((key) => key.startsWith(prefix)) ?? false
    );
  }

  expectsReply(messageId: string): boolean {
    return this.#messageById(messageId)?.expectsReply !== false;
  }

  taskHasSender(taskId: string, match: (memberId: string) => boolean) {
    return this.taskSender(taskId, match) !== null;
  }

  taskSender(taskId: string, match: (memberId: string) => boolean): string | null {
    return [...(this.#threadSenders(taskId)?.memberIds ?? [])].find(match) ?? null;
  }

  deliveriesForMember(memberId: string) {
    return this.#state.deliveries
      .filter((delivery) => this.senderMember(delivery.messageId)?.id === memberId)
      .map(({ id, recipientAgentId, turnId, status, createdAt }) => ({
        id,
        recipientAgentId,
        turnId,
        status,
        createdAt,
      }));
  }

  senderMember(messageId: string): ConversationMessageSender | undefined {
    return this.#messageById(messageId)?.senderMember;
  }

  requesterIds(messageId: string): readonly string[] {
    return this.#messageById(messageId)?.requesterIds ?? [];
  }

  hasReplyFrom(agentId: string, messageId: string): boolean {
    this.#keptAgentReplyKeys = extendKeptIndex(
      this.#keptAgentReplyKeys,
      this.#state.messages,
      () => new Set(),
      (index, message) => {
        if (message.sender.kind === "agent" && message.replyToMessageId !== null)
          index.add(`${message.replyToMessageId}:${message.sender.agentId}`);
      },
    );
    return this.#keptAgentReplyKeys.index.has(`${messageId}:${agentId}`);
  }

  lastReplyText(agentId: string, messageId: string): string | undefined {
    return this.#lastReply(agentId, messageId)?.text;
  }

  lastReplyId(agentId: string, messageId: string): string | undefined {
    return this.#lastReply(agentId, messageId)?.id;
  }

  #lastReply(agentId: string, messageId: string): StoredMessage | undefined {
    const replies = this.#repliesTo(messageId);
    for (let index = replies.length - 1; index >= 0; index -= 1) {
      const reply = replies[index];
      if (reply?.sender.kind === "agent" && reply.sender.agentId === agentId) return reply;
    }
    return undefined;
  }

  hasResultFrom(agentId: string, messageId: string): boolean {
    return (
      this.hasReplyFrom(agentId, messageId) &&
      !this.#continuesAfterAcknowledgement(agentId, messageId) &&
      !this.#continuesAfterInterimReply(agentId, messageId)
    );
  }

  hasFinalResultFrom(agentId: string, messageId: string): boolean {
    const reply = this.#lastReply(agentId, messageId);
    return reply?.expectsReply === false && FINAL_RESULT.test(reply.text);
  }

  #continuesAfterInterimReply(agentId: string, messageId: string): boolean {
    const interimReplyId = this.#deliveriesOfMessage(messageId).find(
      (delivery) => delivery.recipientAgentId === agentId,
    )?.resumeAfterUsageLimit?.interimReplyId;
    return interimReplyId !== undefined && this.lastReplyId(agentId, messageId) === interimReplyId;
  }

  #continuesAfterAcknowledgement(agentId: string, messageId: string): boolean {
    return (
      this.#deliveriesOfMessage(messageId).some(
        (delivery) => delivery.recipientAgentId === agentId && delivery.planContinuation !== undefined,
      ) && this.onlyAcknowledged(agentId, messageId)
    );
  }

  onlyAcknowledged(agentId: string, messageId: string): boolean {
    return this.#repliesTo(messageId).every(
      (message) => message.sender.kind !== "agent" || message.sender.agentId !== agentId || isAcknowledgement(message),
    );
  }

  isFirstRequestSinceAsked(agentId: string, teammateId: string, messageId: string): boolean {
    const directRequest = (message: StoredMessage, senderId: string, recipientId: string) =>
      message.sender.kind === "agent" &&
      message.sender.agentId === senderId &&
      message.expectsReply !== false &&
      !message.channelId &&
      this.#deliveriesOfMessage(message.id).some((delivery) => delivery.recipientAgentId === recipientId);
    const messages = this.#state.messages;
    const asked = messages.findLastIndex((message) => directRequest(message, agentId, teammateId));
    if (asked < 0) return false;
    const first = messages
      .slice(asked + 1)
      .find((message) => message.replyToMessageId === null && directRequest(message, teammateId, agentId));
    return first?.id === messageId;
  }

  hasOwnReplyFrom(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    if (!delivery?.turnId) return false;
    const replies = this.#repliesTo(delivery.messageId).filter(
      (message) => message.sender.kind === "agent" && message.sender.agentId === delivery.recipientAgentId,
    );
    if (replies.length === 0) return false;
    const turnIds = new Set([delivery.turnId, ...(delivery.resumeAfterUsageLimit?.previousTurnIds ?? [])]);
    const { keysByMessageId } = this.#idempotencyIndex();
    return replies.some((reply) =>
      (keysByMessageId.get(reply.id) ?? []).some(
        (key) =>
          !key.startsWith(AUTO_RESULT_KEY_PREFIX) &&
          !key.startsWith(FAILED_REQUEST_KEY_PREFIX) &&
          turnIds.has(key.split(":").at(-2) ?? ""),
      ),
    );
  }

  answersHandledRequest(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    if (!delivery) return false;
    const messages = this.#messagesById();
    const reply = messages.get(delivery.messageId);
    if (!reply || !isTeammateReply(reply)) return false;
    const deliveries = this.#deliveriesFor(delivery.recipientAgentId);
    const position = deliveries.indexOf(delivery);
    if (position <= 0) return false;
    const failedRequestNotes = this.#messageIdsWithKeyPrefix(FAILED_REQUEST_KEY_PREFIX);
    return deliveries.slice(0, position).some((earlier) => {
      if (earlier.status !== "completed" || earlier.turnId === null || earlier.turnId === delivery.turnId) return false;
      const answer = messages.get(earlier.messageId);
      return (
        answer !== undefined &&
        isAnswer(answer) &&
        !failedRequestNotes.has(answer.id) &&
        answersSameRequest(answer, reply) &&
        !isAcknowledgement(answer)
      );
    });
  }

  #failedRequestOutcome(message: StoredMessage): QueueRequestOutcome | undefined {
    const { sender, replyToMessageId } = message;
    if (sender.kind !== "agent" || replyToMessageId === null || message.expectsReply !== false) return undefined;
    const key = this.#idempotencyIndex()
      .keysByMessageId.get(message.id)
      ?.find((candidate) => candidate.startsWith(FAILED_REQUEST_KEY_PREFIX));
    if (key === undefined) return undefined;
    const request =
      this.#deliveryById(key.slice(FAILED_REQUEST_KEY_PREFIX.length)) ??
      this.#deliveriesFor(sender.agentId).find(
        ({ turnId }) => turnId !== null && failedLaterTurnKey(turnId, replyToMessageId) === key,
      );
    return request?.status === "interrupted" || request?.status === "cancelled" ? request.status : "failed";
  }

  hasSentResultFor(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    if (!delivery?.turnId) return false;
    return [delivery.turnId, ...(delivery.resumeAfterUsageLimit?.previousTurnIds ?? [])].some(
      (turnId) => this.#state.idempotency[`${AUTO_RESULT_KEY_PREFIX}${turnId}:${delivery.messageId}`] !== undefined,
    );
  }

  answerFailedRequest = Effect.fn("MailboxStore.answerFailedRequest")(function* (
    this: MailboxStore,
    deliveryId: string,
    taskOpen: (taskId: string) => boolean,
    agentExists: (agentId: string) => boolean,
    recovered = false,
    temporary = false,
    evidence: FailedTurnEvidence | null = null,
    stoppedByUser = false,
    blocked = false,
    handedOnRequestId?: string,
  ): Effect.fn.Return<string[], StoredStateFailure> {
    const delivery = this.#deliveryById(deliveryId);
    const request = delivery && this.#messageById(handedOnRequestId ?? delivery.messageId);
    const steered = delivery?.status === "interrupted" && this.steeredIntoOtherWork(deliveryId);
    const outcome =
      delivery?.status === "failed" ||
      (delivery?.status === "interrupted" && (steered || recovered || stoppedByUser)) ||
      (delivery?.status === "cancelled" && stoppedByUser)
        ? delivery.status
        : null;
    if (!delivery || !outcome || request?.sender.kind !== "agent" || request.channelId) return [];
    const teammateId = delivery.recipientAgentId;
    const { turnId } = delivery;
    const noteKey = (requestId: string) => failedLaterTurnKey(turnId ?? `start-${teammateId}`, requestId);
    if (isAnswer(request)) {
      const handedOn = this.handedOnResults(teammateId, [request.id]).filter(
        ({ requestId, requesterId: askingId }) =>
          this.#state.idempotency[noteKey(requestId)] === undefined &&
          (turnId === null || !this.wroteTo(teammateId, turnId, askingId)),
      );
      const answered: string[] = [];
      for (const { requestId } of handedOn)
        answered.push(
          ...(yield* this.answerFailedRequest(
            deliveryId,
            taskOpen,
            agentExists,
            recovered,
            temporary,
            evidence,
            stoppedByUser,
            blocked,
            requestId,
          )),
        );
      return answered;
    }
    const requesterId = request.sender.agentId;
    const originAgentId = this.chainOriginAgentId(request.id);
    const failedHandoff = outcome === "failed" && isPlainHandoff(request);
    if (
      requesterId === teammateId ||
      !agentExists(requesterId) ||
      !originAgentId ||
      originAgentId === teammateId ||
      (request.expectsReply === false && !failedHandoff) ||
      (handedOnRequestId === undefined && this.hasResultFrom(teammateId, request.id))
    )
      return [];
    const answerTaskId = this.answerTaskId(teammateId, request.id, [requesterId]);
    const taskId = answerTaskId && taskOpen(answerTaskId) ? answerTaskId : undefined;
    const reason = (delivery.error ?? "The provider gave no reason.").slice(0, FAILED_REQUEST_REASON_LIMIT);
    const senderTaskId = this.teammateThreadOfRequest(teammateId, request.id);
    const answered = handedOnRequestId !== undefined && this.hasReplyFrom(teammateId, handedOnRequestId);
    const sentMessage =
      recovered &&
      handedOnRequestId === undefined &&
      !failedHandoff &&
      turnId !== null &&
      this.#sentUnlinkedMessage(teammateId, turnId, requesterId);
    const unfinished =
      !stoppedByUser &&
      !steered &&
      (answered
        ? unfinishedLaterTurnNote(outcome === "failed" ? reason : "OpenBot or its provider restarted.")
        : sentMessage && stoppedAfterMessageNote(outcome === "failed" ? reason : null));
    const workEvidence = outcome === "failed" && evidence && evidence.lines.length > 0 ? evidence : null;
    yield* this.enqueue({
      sender: { kind: "agent", agentId: teammateId },
      ...(request.requesterIds ? { requesterIds: request.requesterIds } : {}),
      recipientAgentIds: [requesterId],
      text:
        unfinished || (failedHandoff && !workEvidence)
          ? unfinished || failedHandoffNote(reason, temporary, hasStartedTurn(delivery), blocked)
          : [
              "Status: blocked",
              workEvidence
                ? `Result: OpenBot note, not written by this teammate: the teammate's turn failed after it did work, before the teammate sent a result. Part of the work can be done. ${reason}`
                : outcome === "failed"
                  ? `Result: OpenBot note, not written by this teammate: the request failed before the teammate answered. ${reason}`
                  : stoppedByUser
                    ? "Result: OpenBot note, not written by this teammate: the user selected Stop for this work, so the user knows that it did not finish. Part of the work can be done."
                    : steered
                      ? "Result: OpenBot note, not written by this teammate: the request went into a running turn of the teammate, and that turn ended before the teammate answered."
                      : "Result: OpenBot note, not written by this teammate: the teammate's turn stopped when OpenBot or its provider restarted, before the teammate answered. Part of the work can be done.",
              `Evidence: ${workEvidence ? workEvidence.lines.join(" ") : "none"}`,
              workEvidence
                ? `Unblock: ${workEvidence.unblock}`
                : outcome === "failed" && blocked
                  ? BLOCKED_REQUEST_UNBLOCK
                  : outcome === "failed" && temporary
                    ? "Unblock: The failure can be temporary. Send the request again one time if you still need the result. If it fails again, tell the user."
                    : outcome === "failed"
                      ? "Unblock: The user must fix the cause, then ask for the request again."
                      : stoppedByUser
                        ? "Unblock: Do not send the request again unless the user asks for it."
                        : steered
                          ? "Unblock: Send the request again if you still need the result."
                          : "Unblock: Check what the teammate already did, then send the request again if you still need the result.",
            ].join("\n"),
      replyToMessageId: request.id,
      ...(taskId ? { taskId } : {}),
      ...(senderTaskId ? { senderTaskId } : {}),
      expectsReply: false,
      idempotencyKey: handedOnRequestId ? noteKey(handedOnRequestId) : `${FAILED_REQUEST_KEY_PREFIX}${deliveryId}`,
    });
    return [requesterId];
  }, Effect.uninterruptible).bind(this);

  tellRequestersOfLimitWait = Effect.fn("MailboxStore.tellRequestersOfLimitWait")(function* (
    this: MailboxStore,
    deliveryId: string,
    limit: LimitWait,
    taskOpen: (taskId: string) => boolean,
    mayTell: (agentId: string, taskId: string | null) => boolean,
  ): Effect.fn.Return<string[], StoredStateFailure> {
    const delivery = this.#deliveryById(deliveryId);
    const message = delivery && this.#messageById(delivery.messageId);
    if (delivery?.status !== "queued" || message?.sender.kind !== "agent" || message.channelId) return [];
    const teammateId = delivery.recipientAgentId;
    const workDone = createHash("sha256")
      .update(delivery.resumeAfterUsageLimit?.workSteps ?? "")
      .digest("hex")
      .slice(0, 16);
    const requests = isAnswer(message) ? this.#requestsBehindAnswer(teammateId, message.id) : [message];
    const told: string[] = [];
    for (const request of requests) {
      if (request.sender.kind !== "agent") continue;
      const requesterId = request.sender.agentId;
      const originAgentId = this.chainOriginAgentId(request.id);
      const answerTaskId = this.answerTaskId(teammateId, request.id, [requesterId]);
      const taskId = answerTaskId && taskOpen(answerTaskId) ? answerTaskId : null;
      const pauseKey = `${LIMIT_WAIT_KEY_PREFIX}${deliveryId}:${request.id}:${workDone}:`;
      if (
        this.#toldOfLimitWait(pauseKey) ||
        requesterId === teammateId ||
        !mayTell(requesterId, taskId) ||
        !originAgentId ||
        originAgentId === teammateId ||
        (request.expectsReply === false && !isPlainHandoff(request)) ||
        (request === message && this.hasResultFrom(teammateId, request.id))
      )
        continue;
      const messaging = this.answerReturn([request.id], [requesterId], teammateId);
      const senderTaskId = this.teammateThreadOfRequest(teammateId, request.id);
      const requestTurnId = this.#sourceTurnIds().get(request.id);
      yield* this.enqueue({
        sender: { kind: "agent", agentId: teammateId },
        ...(request.requesterIds ? { requesterIds: request.requesterIds } : {}),
        ...(messaging ? { messaging } : {}),
        ...(requestTurnId ? { requestTurnId } : {}),
        recipientAgentIds: [requesterId],
        text: limitWaitNote(request, limit),
        replyToMessageId: null,
        ...(taskId ? { taskId } : {}),
        ...(senderTaskId ? { senderTaskId } : {}),
        expectsReply: false,
        idempotencyKey: `${pauseKey}${limit.endsAt ?? ""}`,
      });
      told.push(requesterId);
    }
    return told;
  }, Effect.uninterruptible).bind(this);

  #toldOfLimitWait(pauseKey: string): boolean {
    const now = Date.now();
    for (const [key] of this.#idempotencyEntriesWithPrefix(pauseKey)) {
      const toldEnd = key.slice(pauseKey.length);
      if (toldEnd === "" || Number(toldEnd) > now) return true;
    }
    return false;
  }

  withdrawLimitWaitNotes(deliveryId: string): Effect.Effect<string[], StoredStateFailure> {
    return storedSync(() => {
      const withdrawn: string[] = [];
      const entries = [...this.#idempotencyEntriesWithPrefix(`${LIMIT_WAIT_KEY_PREFIX}${deliveryId}:`)];
      for (const [key, messageId] of entries) {
        for (const note of this.#deliveriesOfMessage(messageId)) {
          if (note.status !== "queued") continue;
          this.forgetIdempotencyKey(key);
          this.cancelNow(note.recipientAgentId, note.id);
          withdrawn.push(note.recipientAgentId);
        }
      }
      return withdrawn;
    });
  }

  hasAgentMessageFromTurnTo(
    agentId: string,
    turnId: string,
    recipientAgentId: string,
    turnRequestIds: ReadonlySet<string>,
  ): boolean {
    return this.#agentMessageFromTurnTo(agentId, turnId, recipientAgentId, turnRequestIds, () => true);
  }

  hasAgentReplyOrRequestFromTurnTo(
    agentId: string,
    turnId: string,
    recipientAgentId: string,
    turnRequestIds: ReadonlySet<string>,
  ): boolean {
    return this.#agentMessageFromTurnTo(
      agentId,
      turnId,
      recipientAgentId,
      turnRequestIds,
      (message) => message.replyToMessageId !== null || message.expectsReply !== false,
    );
  }

  #agentMessageFromTurnTo(
    agentId: string,
    turnId: string,
    recipientAgentId: string,
    turnRequestIds: ReadonlySet<string>,
    counts: (message: StoredMessage) => boolean,
  ): boolean {
    const messageIds = this.#sourceTurnIndex().messageIds.get(turnId) ?? [];
    return messageIds.some((messageId) => {
      const message = this.#messageById(messageId);
      if (message?.sender.kind !== "agent" || message.sender.agentId !== agentId || !counts(message)) return false;
      if (message.replyToMessageId !== null && turnRequestIds.has(message.replyToMessageId)) return false;
      return (
        this.#deliveriesOfMessage(message.id).some((delivery) => delivery.recipientAgentId === recipientAgentId) &&
        !this.#isForwardedQuestion(message)
      );
    });
  }

  hasReplyFromTurn(agentId: string, turnId: string, requestId: string, recipientAgentId: string): boolean {
    const messageIds = this.#sourceTurnIndex().messageIds.get(turnId);
    if (!messageIds) return false;
    const messages = this.#messagesById();
    return messageIds.some((messageId) => {
      const message = messages.get(messageId);
      return (
        message?.sender.kind === "agent" &&
        message.sender.agentId === agentId &&
        message.replyToMessageId === requestId &&
        this.#deliveriesOfMessage(message.id).some((delivery) => delivery.recipientAgentId === recipientAgentId)
      );
    });
  }

  sentFromTurn(agentId: string, turnId: string): { recipientAgentIds: string[]; text: string }[] {
    const messageIds = this.#sourceTurnIndex().messageIds.get(turnId);
    if (!messageIds) return [];
    const messages = this.#messagesById();
    const sent: { recipientAgentIds: string[]; text: string }[] = [];
    for (const messageId of messageIds) {
      const message = messages.get(messageId);
      if (message?.sender.kind !== "agent" || message.sender.agentId !== agentId || this.#isForwardedQuestion(message))
        continue;
      sent.push({
        recipientAgentIds: this.#deliveriesOfMessage(message.id).map((delivery) => delivery.recipientAgentId),
        text: message.text,
      });
    }
    return sent;
  }

  hasRequestFromTurn(agentId: string, turnId: string): boolean {
    const messageIds = this.#sourceTurnIndex().messageIds.get(turnId);
    if (!messageIds) return false;
    const messages = this.#messagesById();
    return messageIds.some((messageId) => {
      const message = messages.get(messageId);
      return message?.sender.kind === "agent" && message.sender.agentId === agentId && message.expectsReply !== false;
    });
  }

  routineDeliveryOfAnswer(delivery: QueueDelivery, afterLateAnswers = false): DeliveryContext | null {
    const { recipientAgentId, replyToMessageId, sender } = delivery;
    const answer = this.#messageById(delivery.messageId);
    if (answer?.requestTurnId)
      return this.routineDeliveryOfTurns(recipientAgentId, [answer.requestTurnId], answer.taskId, afterLateAnswers);
    return replyToMessageId && sender.kind === "agent"
      ? this.#routineDeliveryOfRequest(recipientAgentId, replyToMessageId, afterLateAnswers)
      : null;
  }

  routineRunOfBrief(agentId: string, taskId: string): RoutineRunBrief | null {
    this.#keptBriefTurns = extendKeptIndex(
      this.#keptBriefTurns,
      this.#state.messages,
      () => new Map(),
      (turns, message) => {
        if (message.taskId && message.sender.kind === "agent" && message.expectsReply !== false)
          turns.set(briefKey(message.sender.agentId, message.taskId), message.requestTurnId);
      },
    );
    const turnId = this.#keptBriefTurns.index.get(briefKey(agentId, taskId));
    const run = turnId ? this.routineDeliveryOfTurns(agentId, [turnId]) : null;
    const runTaskId = run && this.taskIdForDelivery(run.delivery.id);
    return turnId && runTaskId && this.routineDeliveryOfTurns(agentId, [turnId], runTaskId)
      ? { deliveryId: run.delivery.id, taskId: runTaskId, turnId }
      : null;
  }

  #routineDeliveryOfRequest(
    agentId: string,
    requestMessageId: string,
    afterLateAnswers = false,
  ): DeliveryContext | null {
    const request = this.#messageById(requestMessageId);
    if (request?.sender.kind !== "agent" || request.sender.agentId !== agentId) return null;
    const turnId = this.#sourceTurnIds().get(request.id);
    return turnId ? this.routineDeliveryOfTurns(agentId, [turnId], request.senderTaskId, afterLateAnswers) : null;
  }

  routineDeliveryOfTurns(
    agentId: string,
    turnIds: readonly string[],
    taskId?: string,
    afterLateAnswers = false,
  ): DeliveryContext | null {
    const sources = this.#sourceTurnIds();
    const turns = new Set(turnIds);
    let restartedByTurn: Map<string, StoredDelivery[]> | undefined;
    let root: StoredDelivery | undefined;
    for (const id of turns) {
      const deliveries = this.#deliveriesOfTurn(agentId, id);
      if (restartedByTurn === undefined) {
        restartedByTurn = new Map();
        for (const [key] of this.#idempotencyEntriesWithPrefix(RESTARTED_TURN_KEY_PREFIX)) {
          const rest = key.slice(RESTARTED_TURN_KEY_PREFIX.length);
          const split = rest.indexOf(":");
          if (split <= 0) continue;
          const deliveryId = rest.slice(0, split);
          const restartedTurnId = rest.slice(split + 1);
          const delivery = this.#agentDelivery(agentId, deliveryId);
          if (!delivery) continue;
          const list = restartedByTurn.get(restartedTurnId);
          if (list) list.push(delivery);
          else restartedByTurn.set(restartedTurnId, [delivery]);
        }
      }
      const restarted = restartedByTurn.get(id);
      const candidates = restarted === undefined ? deliveries : [...new Set([...deliveries, ...restarted])];
      let found = false;
      for (const delivery of candidates) {
        const message = this.#messageById(delivery.messageId);
        if (!message || (taskId !== undefined && message.taskId !== taskId)) return null;
        found = true;
        if (message.sender.kind === "routine") {
          if (root && root !== delivery) return null;
          root = delivery;
        } else {
          if (message.sender.kind === "user" && !afterLateAnswers) return null;
          const request = isAnswer(message) && this.#answeredRequestOf(agentId, message);
          const source = message.requestTurnId ?? (request && sources.get(request.id));
          if (!source) return null;
          turns.add(source);
        }
      }
      if (!found) return null;
    }
    return root ? this.#context(root) : null;
  }

  routineRunTurns(
    deliveryId: string,
    selfStartedAfter: (turnIds: ReadonlySet<string>) => { turnId: string; startedAt: string }[] = () => [],
  ): {
    turnIds: string[];
    laterTurnIds: string[];
    earlierTurnIds: string[];
    teammateTurnIds: string[];
    waiting: boolean;
  } | null {
    const start = this.#deliveryById(deliveryId);
    if (!start) return null;
    const run = { delivery: start, planContinuation: start.planContinuation };
    const earlierTurnIds = earlierRunTurnIds(run);
    const ownTurnIds = answerTurnIds(run).filter((turnId) => !earlierTurnIds.includes(turnId));
    if (!start.turnId && earlierTurnIds.length === 0) return null;
    const agentId = start.recipientAgentId;
    const messages = this.#messagesById();
    const sourceTurnIndex = this.#sourceTurnIndex();
    const read: { turnId: string; createdAt: string }[] = [];
    const teammateTurnIds: string[] = [];
    const turns = new Set([
      ...(start.turnId ? [start.turnId] : []),
      ...earlierTurnIds,
      ...(start.resumeAfterUsageLimit?.previousTurnIds ?? []),
    ]);
    const checked = new Set<string>();
    let waiting = false;
    let found = true;
    while (found) {
      found = false;
      for (const { turnId, startedAt } of selfStartedAfter(turns)) {
        if (turns.has(turnId)) continue;
        turns.add(turnId);
        read.push({ turnId, createdAt: startedAt });
        found = true;
      }
      for (const turnId of [...turns]) {
        for (const messageId of sourceTurnIndex.messageIds.get(turnId) ?? []) {
          const request = messages.get(messageId);
          if (
            !request ||
            checked.has(request.id) ||
            request.sender.kind !== "agent" ||
            request.sender.agentId !== agentId ||
            request.expectsReply === false
          )
            continue;
          checked.add(request.id);
          found = true;
          for (const sent of this.#deliveriesOfMessage(request.id)) {
            if (sent.recipientAgentId === agentId) continue;
            const teammate = sent.recipientAgentId;
            const teammateTurns = sent.turnId
              ? [sent.turnId, ...(sent.resumeAfterUsageLimit?.previousTurnIds ?? [])]
              : [];
            teammateTurnIds.push(...teammateTurns);
            const answers = new Set<StoredMessage>();
            for (const reply of this.#repliesTo(request.id)) {
              if (isAnswer(reply) && reply.sender.agentId === teammate) answers.add(reply);
            }
            for (const teammateTurnId of teammateTurns) {
              for (const updateId of sourceTurnIndex.messageIds.get(teammateTurnId) ?? []) {
                const update = messages.get(updateId);
                if (
                  update?.sender.kind === "agent" &&
                  update.sender.agentId === teammate &&
                  update.expectsReply === false &&
                  !this.#queuedWithKeyPrefix(update.id, TEAMMATE_QUESTION_KEY_PREFIX) &&
                  this.#deliveriesOfMessage(update.id).some((readDelivery) => readDelivery.recipientAgentId === agentId)
                ) {
                  answers.add(update);
                }
              }
            }
            if (answers.size === 0 && (isActiveDelivery(sent) || sent.status === "completed")) waiting = true;
            for (const answer of answers)
              for (const delivery of this.#deliveriesOfMessage(answer.id)) {
                if (delivery.recipientAgentId !== agentId) continue;
                if (isActiveDelivery(delivery)) waiting = true;
                if (delivery.status !== "completed" || !delivery.turnId || turns.has(delivery.turnId)) continue;
                if (delivery.steeredAt !== undefined) continue;
                turns.add(delivery.turnId);
                for (const prevTurnId of delivery.resumeAfterUsageLimit?.previousTurnIds ?? []) turns.add(prevTurnId);
                read.push({ turnId: delivery.turnId, createdAt: delivery.createdAt });
              }
          }
        }
      }
    }
    read.sort((first, second) => second.createdAt.localeCompare(first.createdAt));
    const laterTurnIds = read.map((entry) => entry.turnId);
    return { turnIds: [...laterTurnIds, ...ownTurnIds], laterTurnIds, earlierTurnIds, teammateTurnIds, waiting };
  }

  markStarting = Effect.fn("MailboxStore.markStarting")(function* (
    this: MailboxStore,
    deliveryId: string,
    { takenAt = new Date().toISOString(), joinsRetriedTurnAt }: DeliveryStartTimes = {},
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const delivery = this.#deliveryById(deliveryId);
      if (delivery?.status === "queued" && delivery.editId && !this.#isHeldByEdit(delivery))
        this.#finishCancellation(delivery, null);
      this.#assertQueueNotEditing(deliveryId);
      this.#clearSteerFallback(deliveryId);
      const joinedAt = joinsRetriedTurnAt === undefined ? undefined : delivery?.retriedTurn?.steeredAt;
      const steeredAt =
        joinedAt !== undefined && joinsRetriedTurnAt !== undefined && joinedAt < joinsRetriedTurnAt
          ? joinsRetriedTurnAt
          : joinedAt;
      const startsOutsideJoinedTurn = delivery?.retriedTurn?.steeredAt !== undefined;
      const firstStart =
        delivery && !deliveryShownAt(delivery) && (startsOutsideJoinedTurn || !deliveryRan(delivery))
          ? { takenAt }
          : {};
      yield* this.#updateDeliveryEffect(deliveryId, ["queued"], {
        status: "starting",
        error: null,
        startingAt: takenAt,
        ...(steeredAt === undefined ? firstStart : { steeredAt }),
      });
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  markRunning = Effect.fn("MailboxStore.markRunning")(function* (
    this: MailboxStore,
    deliveryId: string,
    turnId: string,
    startedAt?: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    const stored = this.#deliveryById(deliveryId);
    const continuation = stored?.resumeAfterUsageLimit;
    const knownStart = turnStartedAt(stored?.turnStarts, turnId).turnStartedAt;
    const planContinuation = stored?.planContinuation;
    yield* this.#updateDeliveryEffect(deliveryId, ["starting", "running"], {
      status: "running",
      turnId,
      error: null,
      ...(startedAt === undefined || knownStart !== undefined
        ? {}
        : { turnStarts: { ...stored?.turnStarts, [turnId]: startedAt } }),
      ...trackUsageLimitTurn(continuation, turnId),
      ...(planContinuation
        ? { planContinuation: { turnIds: [...new Set([...planContinuation.turnIds, turnId])] } }
        : {}),
      ...(stored?.retriedTurn ? { retriedTurn: undefined } : {}),
    });
  }, Effect.uninterruptible).bind(this);

  markTerminal = Effect.fn("MailboxStore.markTerminal")(function* (
    this: MailboxStore,
    deliveryId: string,
    status: Extract<QueueDeliveryStatus, "completed" | "failed" | "interrupted">,
    error: string | null = null,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const answered = status !== "completed" && this.#answeredRequest(deliveryId);
      const unread =
        status === "failed" && !answered && !this.#hasStarted(deliveryId) && this.isTeammateAnswer(deliveryId);
      yield* this.#updateDeliveryEffect(deliveryId, ["starting", "running"], {
        status: answered ? "completed" : status,
        error: answered || error === null ? null : redactText(error),
        ...(unread ? { unreadReply: true as const } : {}),
        answered: undefined,
      });
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  #hasStarted(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    return delivery !== undefined && hasStartedTurn(delivery);
  }

  isTeammateAnswer(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    const message = delivery && this.#messageById(delivery.messageId);
    return (
      delivery !== undefined &&
      message !== undefined &&
      isAnswer(message) &&
      message.sender.agentId !== delivery.recipientAgentId &&
      message.channelId === undefined &&
      message.messaging === undefined
    );
  }

  unreadReplies(agentId: string, lane: string | null): DeliveryContext[] {
    const index = this.#openDeliveryIndex();
    const unread = index.unreadRepliesByAgent.get(agentId);
    if (!unread || unread.size === 0) return [];
    const messages = this.#messagesById();
    return this.#contexts(
      inArrayOrder(
        index,
        [...unread].filter((delivery) => this.#laneOf(delivery, messages) === lane),
      ),
    );
  }

  unreadReply(deliveryId: string): DeliveryContext | null {
    const delivery = this.#deliveryById(deliveryId);
    return delivery && isUnreadReply(delivery) ? this.#context(delivery) : null;
  }

  unreadRepliesSince(createdAt: string): DeliveryContext[] {
    const index = this.#openDeliveryIndex();
    if (index.unreadReplies.size === 0) return [];
    return this.#contexts(
      inArrayOrder(
        index,
        [...index.unreadReplies].filter((delivery) => delivery.createdAt >= createdAt),
      ),
    );
  }

  requeueUnreadReply = Effect.fn("MailboxStore.requeueUnreadReply")(function* (
    this: MailboxStore,
    deliveryId: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    if (this.unreadReply(deliveryId) === null) return;
    yield* this.#updateDeliveryEffect(deliveryId, ["failed"], {
      status: "queued",
      error: null,
      unreadReply: undefined,
    });
  }, Effect.uninterruptible).bind(this);

  setRepliesUnread = Effect.fn("MailboxStore.setRepliesUnread")(function* (
    this: MailboxStore,
    deliveryIds: readonly string[],
    unread: boolean,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      for (const id of deliveryIds) {
        const delivery = this.#deliveryById(id);
        if (delivery?.status !== "failed") continue;
        if (unread) delivery.unreadReply = true;
        else delete delivery.unreadReply;
        this.#changes.deliveryIds.add(id);
      }
      this.#persist("delivery.updated");
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  outgoingRequestStatus(
    delivery: Pick<QueueDelivery, "id" | "messageId" | "recipientAgentId" | "status">,
    expectsReply: boolean,
    holders: ReadonlyMap<string, ReadonlySet<string>> = this.#requestHolders(),
  ): QueueDeliveryStatus {
    if (!expectsReply) return delivery.status;
    if (delivery.status === "completed")
      return this.heldByTask(delivery.recipientAgentId, delivery.messageId, undefined, holders)
        ? "running"
        : "completed";
    const working = delivery.status === "starting" || delivery.status === "running";
    return working && this.#answeredRequest(delivery.id) ? "completed" : delivery.status;
  }

  #answeredRequest(deliveryId: string): boolean {
    const delivery = this.#deliveryById(deliveryId);
    if (!delivery) return false;
    const request = this.#messagesById().get(delivery.messageId);
    if (request?.sender.kind !== "agent" || request.channelId) return false;
    if (!this.#answeredKeys().has(`${request.id}:${delivery.recipientAgentId}`)) return false;
    if (this.#continuesAfterAcknowledgement(delivery.recipientAgentId, request.id)) return false;
    return !isPlainHandoff(request) || this.#answeredBesideFailedNote(request.id, delivery.recipientAgentId);
  }

  #answeredBesideFailedNote(requestId: string, teammateId: string): boolean {
    const failedNotes = this.#messageIdsWithKeyPrefix(FAILED_REQUEST_KEY_PREFIX);
    return this.#repliesTo(requestId).some(
      (message) => isAnswer(message) && message.sender.agentId === teammateId && !failedNotes.has(message.id),
    );
  }

  cancel = Effect.fn("MailboxStore.cancel")(function* (
    this: MailboxStore,
    agentId: string,
    deliveryId: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      this.cancelNow(agentId, deliveryId);
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  cancelNow(agentId: string, deliveryId: string): void {
    this.#endQueued(agentId, deliveryId, "cancelled");
  }

  stopQueued(agentId: string, deliveryId: string): Effect.Effect<void, StoredStateFailure> {
    return storedSync(() => this.#endQueued(agentId, deliveryId, "interrupted"));
  }

  #endQueued(agentId: string, deliveryId: string, status: EndedQueueStatus): void {
    this.#assertQueueNotUpdating(deliveryId);
    const delivery = this.#agentDelivery(agentId, deliveryId);
    if (!delivery) throw new Error(sourceText("error.backend.queuedMessageNotFound"));
    if (delivery.status !== "queued") throw new Error(sourceText("error.backend.cancelQueuedOnly"));
    this.#finishCancellation(delivery, status);
  }

  restorePersistedState(): void {
    this.#state = normalizeStoredState(readStoredMailboxState(this.#database.readMailboxState()).state).state;
    this.#stateGeneration += 1;
    this.#keptConversationIndex = undefined;
    if (!this.#database.connection.isTransaction) this.#clearChanges();
  }

  #assertQueueNotEditing(deliveryId: string): void {
    this.#assertQueueNotUpdating(deliveryId);
    if (this.#deliveryById(deliveryId)?.editId) throw new Error(sourceText("error.backend.messageBeingEdited"));
  }

  beginQueueEdit(agentId: string, deliveryId: string, editId: string): void {
    this.#assertQueueNotUpdating(deliveryId);
    const delivery = this.#agentDelivery(agentId, deliveryId);
    if (delivery?.status !== "queued")
      throw new QueueEditRejectedError(sourceText("error.backend.queuedMessageUnavailable"));
    if (delivery.editId && delivery.editId !== editId)
      throw new QueueEditRejectedError(sourceText("error.backend.editedOnOtherDevice"));
    const previous = delivery.editId;
    delivery.editId = editId;
    this.#changes.deliveryIds.add(delivery.id);
    try {
      this.#persist("delivery.edit-started");
    } catch (error) {
      if (previous === undefined) delete delivery.editId;
      else delivery.editId = previous;
      throw error;
    }
    this.#forgetEndedEditHolds();
    this.#editHolds.set(delivery.id, { editId, startedAt: Date.now() });
  }

  retainQueueEditAttachments(agentId: string, deliveryId: string, editId: string, draftIds: string[]): void {
    this.#assertQueueNotUpdating(deliveryId);
    const delivery = this.#agentDelivery(agentId, deliveryId);
    if (delivery?.status !== "queued" || delivery.editId !== editId)
      throw new QueueEditRejectedError(sourceText("error.backend.editUnavailable"));
    if (draftIds.length > MAX_ATTACHMENTS || new Set(draftIds).size !== draftIds.length)
      throw new Error("Invalid edit attachment count.");
    const drafts = draftIds.map((id) => {
      const draft = this.#state.drafts.find((item) => item.id === id);
      if (!draft) throw draftGone(id);
      return draft;
    });
    if (drafts.some((draft) => draft.ownerEditId && draft.ownerEditId !== editId))
      throw new Error(sourceText("error.backend.attachmentInOtherEdit"));
    const previous = drafts.map((draft) => draft.ownerEditId);
    for (const draft of drafts) {
      draft.ownerEditId = editId;
      this.#changes.draftIds.add(draft.id);
    }
    try {
      this.#persist("delivery.edit-attachments-retained");
    } catch (error) {
      drafts.forEach((draft, index) => {
        const ownerEditId = previous[index];
        if (ownerEditId === undefined) delete draft.ownerEditId;
        else draft.ownerEditId = ownerEditId;
      });
      throw error;
    }
  }

  finishedQueueEditAction(agentId: string, deliveryId: string, editId: string): QueueEditOutcome | undefined {
    const delivery = this.#agentDelivery(agentId, deliveryId);
    return delivery?.finishedEditOutcomes?.[editId]?.action;
  }

  matchesFinishedQueueSave(
    agentId: string,
    deliveryId: string,
    editId: string,
    text: string,
    keepAttachmentIds: string[],
    attachmentDraftIds: string[],
  ): boolean {
    const delivery = this.#agentDelivery(agentId, deliveryId);
    const outcome = delivery?.finishedEditOutcomes?.[editId];
    return (
      outcome !== undefined &&
      outcome.action === "save" &&
      outcome.saveHash === queueSaveHash(text, keepAttachmentIds, attachmentDraftIds)
    );
  }

  finishQueueEdit(agentId: string, deliveryId: string, editId: string): void {
    this.#assertQueueNotUpdating(deliveryId);
    const delivery = this.#agentDelivery(agentId, deliveryId);
    if (!delivery || delivery.editId !== editId)
      throw new QueueEditRejectedError(sourceText("error.backend.editUnavailable"));
    this.#finishCancellation(delivery, null);
  }

  #finishCancellation(delivery: StoredDelivery, endedStatus: EndedQueueStatus | null): void {
    const editId = delivery.editId;
    const previousStatus = delivery.status;
    const previousOutcomes = delivery.finishedEditOutcomes;
    const released = editId ? this.#state.drafts.filter((draft) => draft.ownerEditId === editId) : [];
    const previousRetention = released.map((draft) => draft.preserveOnRestart);
    if (endedStatus) delivery.status = endedStatus;
    if (editId) recordFinishedQueueEdit(delivery, editId, { action: "cancel" });
    delete delivery.editId;
    for (const draft of released) {
      delete draft.ownerEditId;
      draft.preserveOnRestart = true;
      this.#changes.draftIds.add(draft.id);
    }
    this.#changes.deliveryIds.add(delivery.id);
    try {
      this.#persist(endedStatus ? `delivery.${endedStatus}` : "delivery.edit-finished");
    } catch (error) {
      delivery.status = previousStatus;
      if (editId === undefined) delete delivery.editId;
      else delivery.editId = editId;
      if (previousOutcomes === undefined) delete delivery.finishedEditOutcomes;
      else delivery.finishedEditOutcomes = previousOutcomes;
      this.#syncMutatedDelivery(delivery);
      released.forEach((draft, index) => {
        if (editId !== undefined) draft.ownerEditId = editId;
        const preserveOnRestart = previousRetention[index];
        if (preserveOnRestart === undefined) delete draft.preserveOnRestart;
        else draft.preserveOnRestart = preserveOnRestart;
      });
      throw error;
    }
    this.#editHolds.delete(delivery.id);
  }

  #forgetEndedEditHolds(): void {
    for (const [deliveryId, hold] of this.#editHolds)
      if (this.#deliveryById(deliveryId)?.editId !== hold.editId) this.#editHolds.delete(deliveryId);
  }

  #assertQueueNotUpdating(deliveryId: string): void {
    if (this.#queueUpdates.has(deliveryId)) throw new Error(sourceText("error.backend.messageBeingSaved"));
  }

  updateQueuedMessage(
    agentId: string,
    deliveryId: string,
    text: string,
    keepAttachmentIds: string[],
    attachmentDraftIds: string[],
    editId?: string,
    sender?: ConversationMessageSender,
    shownAttachments?: number,
  ) {
    return Effect.gen({ self: this }, function* () {
      yield* storedSync(() => this.#assertQueueNotUpdating(deliveryId));
      this.#queueUpdates.add(deliveryId);
      yield* this.#updateQueuedMessageEffect(
        agentId,
        deliveryId,
        text,
        keepAttachmentIds,
        attachmentDraftIds,
        editId,
        sender,
        shownAttachments,
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#queueUpdates.delete(deliveryId);
          }),
        ),
      );
    }).pipe(Effect.uninterruptible);
  }

  #updateQueuedMessageEffect = Effect.fn("MailboxStore.updateQueuedMessage")(function* (
    this: MailboxStore,
    agentId: string,
    deliveryId: string,
    text: string,
    editedAttachmentIds: string[],
    attachmentDraftIds: string[],
    editId: string | undefined,
    sender: ConversationMessageSender | undefined,
    shownAttachments: number | undefined,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const delivery = this.#agentDelivery(agentId, deliveryId);
      if (!delivery) throw new Error(sourceText("error.backend.queuedMessageNotFound"));
      if (delivery.status !== "queued") throw new Error(sourceText("error.backend.editQueuedOnly"));
      if (delivery.editId !== editId) throw new Error(sourceText("error.backend.editedOnOtherDevice"));

      const message = this.#requireMessage(delivery.messageId);
      const hiddenIds =
        shownAttachments === undefined ? [] : message.attachments.slice(shownAttachments).map(({ id }) => id);
      const keepAttachmentIds = [
        ...editedAttachmentIds,
        ...hiddenIds.filter((id) => !editedAttachmentIds.includes(id)),
      ];
      const keepIds = new Set(keepAttachmentIds);
      if (keepIds.size !== keepAttachmentIds.length) throw new Error("Duplicate attachments.");
      if (keepAttachmentIds.some((id) => !message.attachments.some((item) => item.id === id))) {
        throw new Error(sourceText("error.backend.attachmentNotInMessage"));
      }

      const draftIds = new Set(attachmentDraftIds);
      if (draftIds.size !== attachmentDraftIds.length) throw new Error("Duplicate attachment drafts.");
      const drafts = attachmentDraftIds.map((id) => {
        const draft = this.#state.drafts.find((candidate) => candidate.id === id);
        if (!draft) throw draftGone(id);
        if (draft.ownerEditId && draft.ownerEditId !== editId)
          throw new Error(sourceText("error.backend.attachmentInOtherEdit"));
        return draft;
      });
      if (keepAttachmentIds.length + drafts.length > MAX_ATTACHMENTS) {
        throw new Error(sourceText("error.backend.attachLimit", { limit: MAX_ATTACHMENTS }));
      }

      const normalizedText = text.trim();
      if (!normalizedText && keepAttachmentIds.length === 0 && drafts.length === 0) {
        throw new Error(sourceText("error.backend.messageEmpty"));
      }

      const previous = structuredClone(message);
      const previousOutcomes = delivery.finishedEditOutcomes ? { ...delivery.finishedEditOutcomes } : undefined;
      const oldAttachmentPaths = message.attachments
        .filter((attachment) => !keepIds.has(attachment.id))
        .map((attachment) => attachment.path);
      let newAttachmentPaths: string[] = [];
      let releasedOwned: StoredDraft[] = [];
      const updated = yield* Effect.result(
        Effect.gen({ self: this }, function* () {
          try {
            const keptAttachments = keepAttachmentIds.flatMap((id) =>
              message.attachments.filter((attachment) => attachment.id === id),
            );
            const committedDrafts = drafts.length
              ? yield* this.#files
                  .commitMessageTransfer(
                    `${message.id}-edit-${randomUUID()}`,
                    message.sender,
                    this.#deliveriesOfMessage(message.id).map((candidate) => candidate.recipientAgentId),
                    message.id,
                    new Date().toISOString(),
                    drafts,
                  )
                  .pipe(toStoredStateFailure)
              : [];
            const replacementAttachments = [...keptAttachments, ...committedDrafts];
            const replacementByReferenceId = new Map([
              ...keptAttachments.map((attachment) => [attachment.id, attachment] as const),
              ...drafts.map((draft, index) => [draft.id, committedDrafts[index]] as const),
            ]);
            newAttachmentPaths = replacementAttachments
              .filter((attachment) => !message.attachments.some((item) => item.id === attachment.id))
              .map((attachment) => attachment.path);
            message.text = rewriteAttachmentReferences(normalizedText, (reference) => {
              const attachment = replacementByReferenceId.get(reference.attachmentId);
              return attachment ? { attachmentId: attachment.id, name: attachment.name } : null;
            });
            message.attachments = replacementAttachments;
            this.#keptMessageFiles = undefined;
            if (message.sender.kind === "user") setSenderMember(message, sender);
            this.#keptThreadSenders = undefined;
            if (editId) {
              delete delivery.editId;
              recordFinishedQueueEdit(delivery, editId, {
                action: "save",
                saveHash: queueSaveHash(text, editedAttachmentIds, attachmentDraftIds),
              });
            }
            this.#state.drafts = this.#state.drafts.filter((draft) => !draftIds.has(draft.id));
            if (editId) {
              releasedOwned = this.#state.drafts.filter((draft) => draft.ownerEditId === editId);
              for (const draft of releasedOwned) delete draft.ownerEditId;
            }
            this.#changes.messageIds.add(message.id);
            this.#changes.deliveryIds.add(delivery.id);
            for (const id of [...draftIds, ...releasedOwned.map((draft) => draft.id)]) this.#changes.draftIds.add(id);
            this.#persist(
              "message.updated",
              `mailbox:message-updated:${deliveryId}:${randomUUID()}`,
              oldAttachmentPaths,
            );
          } catch (cause) {
            return yield* new StoredStateFailure({ cause });
          }
        }),
      );
      if (Result.isFailure(updated)) {
        const error = updated.failure.cause;
        message.text = previous.text;
        message.attachments = previous.attachments;
        this.#keptMessageFiles = undefined;
        setSenderMember(message, previous.senderMember);
        this.#keptThreadSenders = undefined;
        if (editId) {
          delivery.editId = editId;
          if (previousOutcomes) delivery.finishedEditOutcomes = previousOutcomes;
          else delete delivery.finishedEditOutcomes;
          for (const draft of releasedOwned) draft.ownerEditId = editId;
        }
        for (const draft of drafts) {
          if (!this.#state.drafts.some((candidate) => candidate.id === draft.id)) {
            this.#state.drafts.push(draft);
          }
        }
        yield* this.#files.removeAttachmentDirectories(newAttachmentPaths).pipe(toStoredStateFailure);
        throw error;
      }
      yield* this.#files.removeAttachmentDirectories(drafts.map((draft) => draft.path)).pipe(toStoredStateFailure);
      yield* this.#drainFileDeletionOutboxEffect();
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, this.#holdQueueEditDrafts);

  mergeIntoQueuedMessaging(input: MessagingMergeInput): Effect.Effect<boolean, StoredStateFailure> {
    return Effect.gen({ self: this }, function* () {
      const delivery = this.#agentDelivery(input.agentId, input.deliveryId);
      if (delivery?.status !== "queued" || delivery.editId || this.#queueUpdates.has(delivery.id)) return false;
      const message = this.#messageById(delivery.messageId);
      const origin = message?.messaging;
      const text = message ? input.joinText(message.text) : "";
      if (
        !message ||
        !origin ||
        message.attachments.length + input.sourcePaths.length > INPUT_LIMITS.attachments ||
        text.length > INPUT_LIMITS.messageText ||
        input.idempotencyKey.length > INPUT_LIMITS.identifier
      )
        return false;
      this.#queueUpdates.add(delivery.id);
      return yield* this.#mergeIntoQueuedMessaging(input, text, delivery, message, origin).pipe(
        Effect.ensuring(Effect.sync(() => this.#queueUpdates.delete(delivery.id))),
      );
    }).pipe(Effect.uninterruptible);
  }

  #mergeIntoQueuedMessaging = Effect.fn("MailboxStore.mergeIntoQueuedMessaging")(function* (
    this: MailboxStore,
    input: MessagingMergeInput,
    text: string,
    delivery: StoredDelivery,
    message: StoredMessage,
    origin: MessagingOrigin,
  ): Effect.fn.Return<boolean, StoredStateFailure> {
    const added = yield* this.#files
      .commitMessageTransfer(
        `${message.id}-merge-${randomUUID()}`,
        message.sender,
        this.#deliveriesOfMessage(message.id).map((candidate) => candidate.recipientAgentId),
        message.id,
        new Date().toISOString(),
        input.sourcePaths,
      )
      .pipe(toStoredStateFailure);
    const previous = { text: message.text, attachments: message.attachments, messaging: message.messaging };
    message.text = text;
    message.attachments = [...message.attachments, ...added];
    this.#keptMessageFiles = undefined;
    message.messaging = {
      ...origin,
      mergedMessageIds: [...(origin.mergedMessageIds ?? []), input.platformMessageId],
      ...(input.mentioned || origin.mentioned ? { mentioned: true } : {}),
    };
    this.#rememberIdempotencyKey(input.idempotencyKey, message.id);
    this.#changes.messageIds.add(message.id);
    this.#changes.deliveryIds.add(delivery.id);
    try {
      this.#persist("message.updated", `mailbox:message-merged:${delivery.id}:${randomUUID()}`);
    } catch (cause) {
      message.text = previous.text;
      message.attachments = previous.attachments;
      this.#keptMessageFiles = undefined;
      if (previous.messaging) message.messaging = previous.messaging;
      this.forgetIdempotencyKey(input.idempotencyKey);
      yield* this.#files.removeAttachmentDirectories(added.map((attachment) => attachment.path)).pipe(Effect.ignore);
      return yield* new StoredStateFailure({ cause });
    }
    return true;
  });

  reorderQueue = Effect.fn("MailboxStore.reorderQueue")(function* (
    this: MailboxStore,
    agentId: string,
    deliveryIds: string[],
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const allQueued = this.#openDeliveriesOf(agentId).filter((delivery) => delivery.status === "queued");
      const held = (delivery: StoredDelivery) => Boolean(delivery.editId) || waitsUnseen(delivery);
      const heldIds = new Set(allQueued.filter(held).map((delivery) => delivery.id));
      const requested = deliveryIds.filter((deliveryId) => !heldIds.has(deliveryId));
      const queued = allQueued.filter((delivery) => !held(delivery));
      const expected = new Set(queued.map((delivery) => delivery.id));
      if (
        requested.length !== queued.length ||
        new Set(requested).size !== requested.length ||
        requested.some((deliveryId) => !expected.has(deliveryId))
      ) {
        throw new Error(sourceText("error.backend.queueOrderStale"));
      }
      let nextVisible = 0;
      const orderedIds = [...allQueued]
        .sort(compareQueueOrder)
        .map((delivery) => (held(delivery) ? delivery.id : requested[nextVisible++]));
      const orders = new Map(orderedIds.map((deliveryId, index) => [deliveryId, index]));
      const previousOrders = new Map(allQueued.map((delivery) => [delivery, delivery.queueOrder]));
      for (const delivery of allQueued) {
        delivery.queueOrder = orders.get(delivery.id) ?? delivery.queueOrder;
        this.#changes.deliveryIds.add(delivery.id);
      }
      this.#keptMaxQueueOrderByAgent = undefined;
      try {
        this.#persist("queue.reordered");
      } catch (error) {
        for (const [delivery, order] of previousOrders) {
          delivery.queueOrder = order;
          this.#changes.deliveryIds.delete(delivery.id);
        }
        this.#keptMaxQueueOrderByAgent = undefined;
        throw error;
      }
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  markSteering = Effect.fn("MailboxStore.markSteering")(function* (
    this: MailboxStore,
    deliveryId: string,
    turnId: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      this.#assertQueueNotEditing(deliveryId);
      const delivery = this.#deliveryById(deliveryId);
      const previousSteerFallback = delivery?.steerFallback;
      this.#clearSteerFallback(deliveryId);
      const updated = yield* Effect.result(
        this.#updateDeliveryEffect(deliveryId, ["queued"], {
          status: "starting",
          turnId,
          steeredAt: new Date().toISOString(),
          error: null,
        }),
      );
      if (Result.isFailure(updated)) {
        if (delivery && previousSteerFallback !== undefined) delivery.steerFallback = previousSteerFallback;
        return yield* updated.failure;
      }
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  restoreUnsteered = Effect.fn("MailboxStore.restoreUnsteered")(function* (
    this: MailboxStore,
    deliveryId: string,
    turnId: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const delivery = this.#deliveryById(deliveryId);
      if (!delivery || delivery.turnId !== turnId || delivery.status === "queued" || delivery.status === "cancelled") {
        return;
      }
      const previous = structuredClone(delivery);
      Object.assign(delivery, { status: "queued", turnId: null, error: null });
      delete delivery.steeredAt;
      this.#changes.deliveryIds.add(delivery.id);
      try {
        this.#persist("delivery.updated");
      } catch (error) {
        restoreObject(delivery, previous);
        this.#changes.deliveryIds.delete(delivery.id);
        this.#syncMutatedDelivery(delivery);
        throw error;
      }
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  moveSteerToTurn = Effect.fn("MailboxStore.moveSteerToTurn")(function* (
    this: MailboxStore,
    agentId: string,
    turnId: string,
  ): Effect.fn.Return<boolean, StoredStateFailure> {
    try {
      const delivery = this.#deliveryById(turnId);
      if (
        !delivery ||
        delivery.recipientAgentId !== agentId ||
        delivery.steeredAt === undefined ||
        delivery.turnId === null ||
        delivery.turnId === turnId ||
        delivery.status === "queued" ||
        delivery.status === "cancelled"
      )
        return false;
      const previousTurnId = delivery.turnId;
      const previousStatus = delivery.status;
      const message = this.#messageById(delivery.messageId);
      const reopensPersonSteer =
        previousStatus === "completed" &&
        message?.sender.kind === "user" &&
        message.channelId === undefined &&
        message.messaging === undefined &&
        message.messagingReturn === undefined;
      delivery.turnId = turnId;
      if (reopensPersonSteer) delivery.status = "running";
      this.#changes.deliveryIds.add(delivery.id);
      try {
        this.#persist("delivery.updated");
      } catch (error) {
        delivery.turnId = previousTurnId;
        delivery.status = previousStatus;
        this.#changes.deliveryIds.delete(delivery.id);
        this.#syncMutatedDelivery(delivery);
        throw error;
      }
      return true;
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  markSteerFallback = Effect.fn("MailboxStore.markSteerFallback")(function* (
    this: MailboxStore,
    deliveryId: string,
    steerFallback: QueueSteerFallback,
  ): Effect.fn.Return<void, StoredStateFailure> {
    yield* this.#updateDeliveryEffect(deliveryId, ["queued"], { steerFallback });
  }, Effect.uninterruptible).bind(this);

  restoreQueued = Effect.fn("MailboxStore.restoreQueued")(function* (
    this: MailboxStore,
    deliveryId: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    yield* this.#updateDeliveryEffect(deliveryId, ["starting"], {
      status: "queued",
      turnId: null,
      error: null,
    });
  }, Effect.uninterruptible).bind(this);

  requeueFailed = Effect.fn("MailboxStore.requeueFailed")(function* (
    this: MailboxStore,
    deliveryId: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    yield* this.#updateDeliveryEffect(deliveryId, ["failed"], { status: "queued", turnId: null, error: null });
  }, Effect.uninterruptible).bind(this);

  requeueRefused = Effect.fn("MailboxStore.requeueRefused")(function* (
    this: MailboxStore,
    deliveryId: string,
    resumeAfterUsageLimit?: UsageLimitContinuation,
    finished = false,
    startsTogether = true,
    moved = false,
  ): Effect.fn.Return<void, StoredStateFailure> {
    const patch: Partial<StoredDelivery> = { status: "queued", turnId: null, error: null };
    const delivery = this.#deliveryById(deliveryId);
    if (delivery?.turnId)
      patch.retriedTurn = {
        turnId: delivery.turnId,
        ...(startsTogether ? {} : { alone: true }),
        ...(delivery.steeredAt !== undefined && this.steeredIntoOtherWork(deliveryId)
          ? { steeredAt: delivery.steeredAt }
          : {}),
      };
    if (resumeAfterUsageLimit) patch.resumeAfterUsageLimit = resumeAfterUsageLimit;
    const message = delivery && this.#messageById(delivery.messageId);
    if (finished && delivery?.turnId && message && isChatMessageFromPerson(message))
      patch.answered = { turnId: delivery.turnId, ...(moved ? { moved: true as const } : {}) };
    yield* this.#updateDeliveryEffect(deliveryId, finished ? ["completed"] : ["starting", "running"], patch);
  }, Effect.uninterruptible).bind(this);

  markContinuationRecapsSent = Effect.fn("MailboxStore.markContinuationRecapsSent")(function* (
    this: MailboxStore,
    agentId: string,
    sentWorkSteps: ReadonlyMap<string, string>,
    lane: string | null,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const messages = this.#messagesById();
      let marked = false;
      for (const delivery of this.#queuedFor(agentId)) {
        const continuation = delivery.resumeAfterUsageLimit;
        if (
          !continuation ||
          continuation.recapSent ||
          sentWorkSteps.get(continuation.turnId) !== continuation.workSteps ||
          this.#laneOf(delivery, messages) !== lane
        )
          continue;
        delivery.resumeAfterUsageLimit = { ...continuation, recapSent: true };
        this.#changes.deliveryIds.add(delivery.id);
        marked = true;
      }
      if (marked) this.#persist("delivery.updated");
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  noteClosedWait(deliveryId: string): void {
    const delivery = this.#deliveryById(deliveryId);
    if (!delivery || delivery.waitClosed) return;
    delivery.waitClosed = true;
    this.#changes.deliveryIds.add(delivery.id);
    this.#persist("delivery.updated");
  }

  saveWaitReminders = Effect.fn("MailboxStore.saveWaitReminders")(function* (
    this: MailboxStore,
    deliveryId: string,
    reminders: readonly string[],
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const delivery = this.#deliveryById(deliveryId);
      if (!delivery) return;
      delivery.waitReminders = [...new Set([...(delivery.waitReminders ?? []), ...reminders])];
      this.#changes.deliveryIds.add(delivery.id);
      this.#persist("delivery.updated");
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  savePlanWait = Effect.fn("MailboxStore.savePlanWait")(function* (
    this: MailboxStore,
    deliveryIds: readonly string[],
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const deliveries = deliveryIds.flatMap((id) => this.#deliveryById(id) ?? []);
      if (deliveries.length === 0) return;
      for (const delivery of deliveries) {
        delivery.planWaits = true;
        this.#changes.deliveryIds.add(delivery.id);
      }
      this.#persist("delivery.updated");
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  requeueAfterRestart = Effect.fn("MailboxStore.requeueAfterRestart")(function* (
    this: MailboxStore,
    deliveryId: string,
    routineRetry: boolean,
    personRetry = false,
  ): Effect.fn.Return<boolean, StoredStateFailure> {
    const delivery = this.#deliveryById(deliveryId);
    const message = delivery && this.#messageById(delivery.messageId);
    const key = `${RESTARTED_RESULT_KEY_PREFIX}${deliveryId}`;
    const resultForAgent =
      message?.sender.kind === "agent" &&
      (message.replyToMessageId !== null ||
        message.workflowRunReport !== undefined ||
        message.requestTurnId !== undefined) &&
      message.expectsReply === false &&
      !message.channelId;
    if (
      !delivery ||
      !message ||
      (delivery.status !== "starting" && delivery.status !== "running") ||
      !(routineRetry
        ? message.sender.kind === "routine"
        : personRetry
          ? message.sender.kind === "user" && !message.channelId
          : resultForAgent) ||
      this.#state.idempotency[key] !== undefined
    )
      return false;
    const turnKey =
      delivery.status === "running" && delivery.turnId
        ? `${RESTARTED_TURN_KEY_PREFIX}${deliveryId}:${delivery.turnId}`
        : null;
    this.#rememberIdempotencyKey(key, message.id);
    if (turnKey) this.#rememberIdempotencyKey(turnKey, message.id);
    const requeued = yield* Effect.result(
      this.#updateDeliveryEffect(deliveryId, ["starting", "running"], { status: "queued", turnId: null, error: null }),
    );
    if (Result.isFailure(requeued)) {
      this.forgetIdempotencyKey(key);
      if (turnKey) this.forgetIdempotencyKey(turnKey);
      return yield* requeued.failure;
    }
    return true;
  }, Effect.uninterruptible).bind(this);

  requeueForRun = Effect.fn("MailboxStore.requeueForRun")(function* (
    this: MailboxStore,
    deliveryIds: readonly string[],
  ): Effect.fn.Return<void, StoredStateFailure> {
    const requeued = deliveryIds.flatMap((id) => {
      const delivery = this.#deliveryById(id);
      return delivery?.status === "starting" || delivery?.status === "running"
        ? [{ delivery, previous: structuredClone(delivery) }]
        : [];
    });
    if (requeued.length === 0) return;
    for (const { delivery } of requeued) {
      Object.assign(delivery, { status: "queued", turnId: null, error: null });
      delete delivery.steeredAt;
      this.#changes.deliveryIds.add(delivery.id);
    }
    try {
      this.#persist("delivery.updated");
    } catch (cause) {
      for (const { delivery, previous } of requeued) {
        restoreObject(delivery, previous);
        this.#changes.deliveryIds.delete(delivery.id);
      }
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  requeueForPlan = Effect.fn("MailboxStore.requeueForPlan")(function* (
    this: MailboxStore,
    deliveryId: string,
    turnId: string,
    from: QueueDeliveryStatus[] = ["starting", "running"],
  ): Effect.fn.Return<void, StoredStateFailure> {
    const turnIds = this.#deliveryById(deliveryId)?.planContinuation?.turnIds;
    yield* this.#updateDeliveryEffect(deliveryId, from, {
      status: "queued",
      turnId: null,
      error: null,
      planContinuation: { turnIds: [...new Set([...(turnIds ?? []), turnId])], queued: true },
      answered: undefined,
    });
  }, Effect.uninterruptible).bind(this);

  settlePlanContinuations = Effect.fn("MailboxStore.settlePlanContinuations")(function* (
    this: MailboxStore,
    agentId: string,
    taskId?: string | null,
    answeredToo = true,
  ): Effect.fn.Return<string[], StoredStateFailure> {
    try {
      const messages = this.#messagesById();
      const settled: string[] = [];
      const snapshots: Array<[StoredDelivery, StoredDelivery]> = [];
      for (const delivery of this.#openDeliveriesOf(agentId)) {
        if (
          !(answeredToo ? waitsUnseen(delivery) : waitsForPlanContinuation(delivery)) ||
          (taskId !== undefined && this.#laneOf(delivery, messages) !== taskId)
        )
          continue;
        snapshots.push([delivery, structuredClone(delivery)]);
        const { planContinuation, answered } = delivery;
        const turnIds = planContinuation?.turnIds ?? [];
        Object.assign(delivery, {
          status: "completed",
          turnId: answered?.turnId ?? turnIds.at(-1) ?? null,
          error: null,
          ...(planContinuation ? { planContinuation: { turnIds } } : {}),
        });
        delete delivery.answered;
        this.#changes.deliveryIds.add(delivery.id);
        settled.push(delivery.id);
      }
      if (settled.length > 0) {
        try {
          this.#persist("delivery.updated");
        } catch (error) {
          for (const [delivery, previous] of snapshots) {
            restoreObject(delivery, previous);
            this.#changes.deliveryIds.delete(delivery.id);
            this.#syncMutatedDelivery(delivery);
          }
          throw error;
        }
      }
      return settled;
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  readonly keepAnsweredInChat = Effect.fn("MailboxStore.keepAnsweredInChat")(function* (
    this: MailboxStore,
    agentId: string,
    taskId: string | null,
  ): Effect.fn.Return<string[], StoredStateFailure> {
    const messages = this.#messagesById();
    const waiting = this.#queuedFor(agentId).filter(
      (delivery) => delivery.answered && !delivery.answered.moved && this.#laneOf(delivery, messages) === taskId,
    );
    for (const { id, answered } of waiting)
      if (answered)
        yield* this.#updateDeliveryEffect(id, ["queued"], { answered: { turnId: answered.turnId, moved: true } });
    return waiting.map(({ id }) => id);
  }, Effect.uninterruptible).bind(this);

  answeredContinuationIds(agentId: string, taskId: string | null): string[] {
    const messages = this.#messagesById();
    return this.#queuedFor(agentId)
      .filter((delivery) => continuesAnsweredMessage(delivery) && this.#laneOf(delivery, messages) === taskId)
      .map((delivery) => delivery.id);
  }

  hasUnfinishedDelivery(agentId: string): boolean {
    return this.#inFinishCheck(agentId) || this.hasOpenDelivery(agentId);
  }

  hasOpenDelivery(agentId: string): boolean {
    return this.#openDeliveriesOf(agentId).length > 0;
  }

  hasUnfinishedDeliveryOutsideTasks(
    agentId: string,
    includeChannels: boolean,
    exceptQueued: readonly string[] = [],
    includeMessaging = true,
  ): boolean {
    if (this.#inFinishCheck(agentId)) return true;
    const messages = this.#messagesById();
    return this.#openDeliveriesOf(agentId).some((delivery) => {
      if (delivery.status === "queued" && exceptQueued.includes(delivery.id)) return false;
      const lane = this.#laneOf(delivery, messages);
      return (
        lane === null ||
        (includeMessaging && lane === MESSAGING_LANE) ||
        (includeChannels && laneChannelId(lane) !== null)
      );
    });
  }

  mainChatTexts(agentId: string): { sender: string | undefined; text: string }[] {
    const messages = this.#messagesById();
    return this.#openDeliveriesOf(agentId).flatMap((delivery) => {
      const message = messages.get(delivery.messageId);
      return message && !message.taskId && isChatMessageFromPerson(message)
        ? [{ sender: message.senderMember?.id, text: message.text }]
        : [];
    });
  }

  mainChatSenders(agentId: string): (string | undefined)[] {
    return this.mainChatTexts(agentId).map(({ sender }) => sender);
  }

  hasQueuedDelivery(agentId: string): boolean {
    return this.#openDeliveriesOf(agentId).some((delivery) => delivery.status === "queued");
  }

  hasStartedDelivery(agentId: string): boolean {
    if (this.#inFinishCheck(agentId)) return true;
    return this.#openDeliveriesOf(agentId).some(
      (delivery) => delivery.status === "starting" || delivery.status === "running",
    );
  }

  unresolvedAgentIds(): Set<string> {
    return new Set(
      this.#openDeliveries()
        .filter((delivery) => delivery.status === "starting" || delivery.status === "running")
        .map((delivery) => delivery.recipientAgentId),
    );
  }

  unresolvedDeliveries(): DeliveryContext[] {
    return this.#contexts(
      this.#openDeliveries().filter((delivery) => delivery.status === "starting" || delivery.status === "running"),
    );
  }

  resolveAttachment = Effect.fn("MailboxStore.resolveAttachment")(function* (
    this: MailboxStore,
    id: string,
  ): Effect.fn.Return<{ path: string; mimeType: string; name: string; sha256?: string } | null, StoredStateFailure> {
    const draft = this.#state.drafts.find((candidate) => candidate.id === id);
    if (draft) {
      const resolved = yield* this.#files.resolveDraft(draft).pipe(toStoredStateFailure);
      return resolved ? { ...resolved, sha256: draft.sha256 } : null;
    }
    const attachment = this.#storedFile(id, true)?.attachment;
    if (!attachment || attachment.deletedAt) return null;
    const resolved = yield* this.#files.resolveTransfer(attachment).pipe(toStoredStateFailure);
    return resolved ? { ...resolved, sha256: attachment.sha256 } : null;
  }, Effect.uninterruptible).bind(this);

  attachmentPathToOpen = Effect.fn("MailboxStore.attachmentPathToOpen")(function* (
    this: MailboxStore,
    id: string,
  ): Effect.fn.Return<string | null, StoredStateFailure> {
    const draft = this.#state.drafts.find((candidate) => candidate.id === id);
    if (draft) return (yield* this.#files.resolveDraft(draft).pipe(toStoredStateFailure))?.path ?? null;
    const attachment = this.#storedFile(id, true)?.attachment;
    if (!attachment || attachment.deletedAt) return null;
    return yield* this.#files.openWorkingCopy(attachment).pipe(toStoredStateFailure);
  }, Effect.uninterruptible).bind(this);

  #storedFile(id: string, includeDeleted = false): IndexedFile | undefined {
    const matches = (file: IndexedFile) => includeDeleted || !file.attachment.deletedAt;
    this.#keptMessageFiles = extendKeptIndex(
      this.#keptMessageFiles,
      this.#state.messages,
      createFileIndex,
      (index, message) => {
        for (const attachment of messageFiles(message)) indexFile(index, attachment, message);
      },
    );
    const sent = this.#keptMessageFiles.index.byId.get(id)?.find(matches);
    if (sent) return sent;
    this.#keptGeneratedFiles = extendKeptIndex(
      this.#keptGeneratedFiles,
      this.#state.generatedAttachments,
      createFileIndex,
      (index, attachment) => indexFile(index, attachment, null),
    );
    return this.#keptGeneratedFiles.index.byId.get(id)?.find(matches);
  }

  storedFileIds(): Set<string> {
    const ids = new Set<string>();
    for (const message of this.#state.messages) {
      for (const attachment of message.attachments) {
        if (!attachment.deletedAt) ids.add(attachment.id);
      }
      if (message.voiceRecording && !message.voiceRecording.deletedAt) {
        ids.add(message.voiceRecording.id);
      }
    }
    for (const attachment of this.#state.generatedAttachments) {
      if (!attachment.deletedAt) ids.add(attachment.id);
    }
    return ids;
  }

  listStoredFiles(ids?: Iterable<string>): MailboxStoredFile[] {
    const files: MailboxStoredFile[] = [];
    const add = (attachment: StoredGeneratedAttachment, message: StoredMessage | null) => {
      if (attachment.deletedAt) return;
      const agentId = message
        ? message.sender.kind === "agent"
          ? message.sender.agentId
          : this.#deliveriesOfMessage(message.id)[0]?.recipientAgentId
        : attachment.ownerAgentId;
      files.push({
        attachment: toAttachmentSummary(attachment),
        path: attachment.path,
        source: message ? "attachment" : "generated",
        messageId: message?.id ?? null,
        agentId: agentId ?? null,
        createdAt: message?.createdAt ?? null,
      });
    };
    if (ids) {
      const selected: IndexedFile[] = [];
      for (const id of ids) {
        const file = this.#storedFile(id);
        if (file) selected.push(file);
      }
      selected.sort((left, right) => Number(!left.message) - Number(!right.message) || left.order - right.order);
      for (const file of selected) add(file.attachment, file.message);
    } else {
      for (const message of this.#state.messages)
        for (const attachment of messageFiles(message)) add(attachment, message);
      for (const attachment of this.#state.generatedAttachments) add(attachment, null);
    }
    return files;
  }

  deleteStoredFile = Effect.fn("MailboxStore.deleteStoredFile")(function* (
    this: MailboxStore,
    fileId: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    if ((yield* this.deleteStoredFiles([fileId])) === 0)
      return yield* new StoredStateFailure({ cause: new Error(sourceText("error.backend.fileGone")) });
  }).bind(this);

  deleteStoredFiles = Effect.fn("MailboxStore.deleteStoredFiles")(function* (
    this: MailboxStore,
    fileIds: readonly string[],
    allowed: (fileIds: readonly string[]) => readonly string[] = (ids) => ids,
  ): Effect.fn.Return<number, StoredStateFailure> {
    try {
      const managedPaths = new Map<string, string | null>();
      for (const path of new Set(this.#undeletedFileRecords(fileIds).map((target) => target.path))) {
        managedPaths.set(path, yield* this.#files.managedTransferFile(path).pipe(toStoredStateFailure));
      }
      const targets = new Set(this.#undeletedFileRecords(allowed(fileIds)));
      if (targets.size === 0) return 0;
      const previousChanges = this.#snapshotChanges();
      const deletedAt = new Date().toISOString();
      for (const target of targets) target.deletedAt = deletedAt;
      for (const message of this.#state.messages) {
        if (messageFiles(message).some((attachment) => targets.has(attachment))) {
          this.#changes.messageIds.add(message.id);
        }
      }
      for (const attachment of this.#state.generatedAttachments) {
        if (targets.has(attachment)) this.#changes.generatedAttachmentIds.add(attachment.id);
      }
      const inUse = new Set(
        this.#fileRecords()
          .filter((record) => !record.deletedAt)
          .map((record) => record.path),
      );
      const deletions: string[] = [];
      for (const path of new Set([...targets].map((target) => target.path))) {
        const managed = inUse.has(path) ? null : managedPaths.get(path);
        if (managed) deletions.push(managed);
      }
      try {
        this.#persist("mailbox.file-deleted", `mailbox:file-deleted:${randomUUID()}`, deletions);
      } catch (error) {
        for (const target of targets) delete target.deletedAt;
        this.#restoreChanges(previousChanges);
        throw error;
      }
      yield* this.#drainFileDeletionOutboxEffect();
      return new Set([...targets].map((target) => target.id)).size;
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  messageFileIds(sender?: StoredMessage["sender"]["kind"]): Set<string> {
    return new Set(
      this.#state.messages
        .filter((message) => sender === undefined || message.sender.kind === sender)
        .flatMap(messageFiles)
        .flatMap((file) => (file.deletedAt ? [] : [file.id])),
    );
  }

  #keepFilesOf(messages: readonly StoredMessage[], owner: KeptFileOwner): void {
    const known = new Set(this.#state.generatedAttachments.map((attachment) => attachment.id));
    const kept: StoredGeneratedAttachment[] = [];
    for (const message of messages) {
      const { ownerAgentId, ownerThreadId } = owner(message);
      for (const file of messageFiles(message)) {
        if (file.deletedAt || known.has(file.id)) continue;
        known.add(file.id);
        kept.push({ ...file, ...(ownerAgentId ? { ownerAgentId } : {}), ownerThreadId });
        this.#changes.generatedAttachmentIds.add(file.id);
      }
    }
    if (kept.length > 0) this.#state.generatedAttachments = [...this.#state.generatedAttachments, ...kept];
  }

  #fileRecords(): StoredAttachment[] {
    return [...this.#state.messages.flatMap(messageFiles), ...this.#state.generatedAttachments];
  }

  #undeletedFileRecords(fileIds: readonly string[]): StoredAttachment[] {
    const ids = new Set(fileIds);
    return this.#fileRecords().filter((record) => ids.has(record.id) && !record.deletedAt);
  }

  verifyDeliveryAttachments = Effect.fn("MailboxStore.verifyDeliveryAttachments")(function* (
    this: MailboxStore,
    deliveryId: string,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const delivery = this.#deliveryById(deliveryId);
      if (!delivery) throw new Error(`Unknown delivery: ${deliveryId}`);
      const message = this.#requireMessage(delivery.messageId);
      for (const attachment of message.attachments) {
        const resolved = yield* this.#files.resolveTransfer(attachment).pipe(toStoredStateFailure);
        if (!resolved) throw new Error(sourceText("error.backend.managedAttachmentChanged", { name: attachment.name }));
      }
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  stageGeneratedAttachments = Effect.fn("MailboxStore.stageGeneratedAttachments")(function* (
    this: MailboxStore,
    input: {
      sources: GeneratedAttachmentSource[];
      ownerAgentId?: string;
      ownerThreadId?: string | null;
    },
  ): Effect.fn.Return<AttachmentSummary[], StoredStateFailure> {
    const attachments = yield* this.#files.stageGenerated(input).pipe(toStoredStateFailure);
    for (const attachment of attachments) this.#stagedGeneratedAttachments.set(attachment.id, attachment);
    return attachments.map(toAttachmentSummary);
  }, Effect.uninterruptible).bind(this);

  persistGeneratedAttachmentsWithConversation(
    snapshot: ConversationSnapshot,
    eventType: string,
    detail: unknown,
    attachmentIds: string[],
  ): ConversationSnapshot {
    const staged = attachmentIds.map((id) => {
      const attachment = this.#stagedGeneratedAttachments.get(id);
      if (!attachment) throw new Error(`Staged generated attachment is missing: ${id}`);
      return attachment;
    });
    const nextState: StoredState = {
      ...this.#state,
      generatedAttachments: [...this.#state.generatedAttachments, ...staged],
    };
    const changedMessages = snapshot.messages.filter((message) =>
      message.attachments?.some((attachment) => attachmentIds.includes(attachment.id)),
    );
    for (const attachment of staged) this.#changes.generatedAttachmentIds.add(attachment.id);
    const persisted = this.#database.persistConversationChangesAndMailbox(
      snapshot,
      changedMessages,
      eventType,
      detail,
      nextState,
      this.#changes,
      "attachment.generated-batch",
    );
    this.#state = nextState;
    this.#clearChanges();
    for (const id of attachmentIds) this.#stagedGeneratedAttachments.delete(id);
    return persisted;
  }

  persistGeneratedAttachmentsWith<T>(attachmentIds: readonly string[], eventType: string, write: () => T): T {
    if (attachmentIds.length === 0) return write();
    const staged = attachmentIds.map((id) => {
      const attachment = this.#stagedGeneratedAttachments.get(id);
      if (!attachment) throw new Error(`Staged generated attachment is missing: ${id}`);
      return attachment;
    });
    const nextState: StoredState = {
      ...this.#state,
      generatedAttachments: [...this.#state.generatedAttachments, ...staged],
    };
    for (const attachment of staged) this.#changes.generatedAttachmentIds.add(attachment.id);
    let result: T;
    try {
      result = this.#database.persistMailboxChangesWith(nextState, this.#changes, eventType, write);
    } catch (error) {
      for (const attachment of staged) this.#changes.generatedAttachmentIds.delete(attachment.id);
      throw error;
    }
    this.#state = nextState;
    this.#clearChanges();
    for (const id of attachmentIds) this.#stagedGeneratedAttachments.delete(id);
    return result;
  }

  discardStagedGeneratedAttachments = Effect.fn("MailboxStore.discardStagedGeneratedAttachments")(function* (
    this: MailboxStore,
    attachmentIds: string[],
  ): Effect.fn.Return<void, StoredStateFailure> {
    const ids = new Set(attachmentIds);
    const removed = attachmentIds.flatMap((id) => {
      const attachment = this.#stagedGeneratedAttachments.get(id);
      return attachment ? [attachment] : [];
    });
    if (removed.length === 0) return;

    for (const id of ids) this.#stagedGeneratedAttachments.delete(id);
    yield* this.#files.discardGenerated(removed).pipe(toStoredStateFailure);
  }, Effect.uninterruptible).bind(this);

  attachmentSha256(attachmentId: string): string | null {
    const staged = this.#stagedGeneratedAttachments.get(attachmentId);
    if (staged) return staged.sha256;
    return this.#storedFile(attachmentId)?.attachment.sha256 ?? null;
  }

  attachmentPath(attachmentId: string): string | null {
    const staged = this.#stagedGeneratedAttachments.get(attachmentId);
    if (staged) return staged.path;
    return this.#storedFile(attachmentId)?.attachment.path ?? null;
  }

  knownAttachmentSizes(attachmentIds: ReadonlySet<string>): Map<string, ImageSize> {
    const sizes = new Map<string, ImageSize>();
    for (const id of attachmentIds) {
      const size = this.#files.imageSizes.get(id);
      if (size) sizes.set(id, size);
    }
    return sizes;
  }

  attachmentPaths(attachmentIds: ReadonlySet<string>): Map<string, string> {
    const paths = new Map<string, string>();
    for (const id of attachmentIds) {
      const staged = this.#stagedGeneratedAttachments.get(id);
      if (staged) paths.set(id, staged.path);
    }
    const take = (record: StoredAttachment) => {
      if (!record.deletedAt && attachmentIds.has(record.id) && !paths.has(record.id)) paths.set(record.id, record.path);
    };
    for (const draft of this.#state.drafts) take(draft);
    for (const id of attachmentIds) {
      if (paths.has(id)) continue;
      const file = this.#storedFile(id)?.attachment;
      if (file) paths.set(id, file.path);
    }
    return paths;
  }

  storeGeneratedAttachment = Effect.fn("MailboxStore.storeGeneratedAttachment")(function* (
    this: MailboxStore,
    input: {
      sourcePath?: string;
      bytes?: Uint8Array;
      kind?: "image" | "video";
      name?: string;
      mimeType?: string;
      ownerAgentId?: string;
      ownerThreadId?: string | null;
    },
  ): Effect.fn.Return<AttachmentSummary, StoredStateFailure> {
    try {
      const attachment = yield* this.#files.storeGenerated(input).pipe(toStoredStateFailure);
      this.#state.generatedAttachments.push(attachment);
      this.#changes.generatedAttachmentIds.add(attachment.id);
      try {
        this.#persist("attachment.generated");
        return toAttachmentSummary(attachment);
      } catch (error) {
        this.#state.generatedAttachments = this.#state.generatedAttachments.filter(
          (candidate) => candidate.id !== attachment.id,
        );
        yield* this.#files.removeAttachmentDirectories([attachment.path]).pipe(toStoredStateFailure);
        throw error;
      }
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible).bind(this);

  stageGenerated = Effect.fn("MailboxStore.stageGenerated")(function* (
    this: MailboxStore,
    input: { name: string; mimeType: string } & (
      | { bytes: Uint8Array; ownerAgentId?: string; ownerThreadId?: string | null }
      | { sourcePath: string; ownerAgentId: string; ownerThreadId: string }
    ),
  ): Effect.fn.Return<AttachmentSummary, StoredStateFailure> {
    const attachment = yield* this.#files.storeGenerated(input).pipe(toStoredStateFailure);
    this.#stagedGeneratedAttachments.set(attachment.id, attachment);
    return toAttachmentSummary(attachment);
  }, Effect.uninterruptible).bind(this);

  listExportAttachments = Effect.fn("MailboxStore.listExportAttachments")(function* (
    this: MailboxStore,
  ): Effect.fn.Return<ExportedAttachmentFile[], StoredStateFailure> {
    const files: ExportedAttachmentFile[] = [];
    for (const [index, message] of this.#state.messages.entries()) {
      for (const attachment of messageFiles(message)) {
        if (attachment.deletedAt) continue;
        const file = yield* this.#files
          .exportAttachment(attachment, { id: message.id, index })
          .pipe(toStoredStateFailure);
        if (file) files.push(file);
      }
    }
    for (const attachment of this.#state.generatedAttachments) {
      if (attachment.deletedAt) continue;
      const file = yield* this.#files.exportAttachment(attachment).pipe(toStoredStateFailure);
      if (file) files.push(file);
    }
    return files;
  }, Effect.uninterruptible).bind(this);

  #restarted(delivery: StoredDelivery): boolean {
    return (
      this.#state.idempotency[`${RESTARTED_RESULT_KEY_PREFIX}${delivery.id}`] !== undefined &&
      !delivery.resumeAfterUsageLimit &&
      !delivery.planContinuation
    );
  }

  #staysInEarlierTurn(delivery: StoredDelivery): boolean {
    if (delivery.planContinuation ?? delivery.resumeAfterUsageLimit) return true;
    const sender = this.#messageById(delivery.messageId)?.sender.kind;
    return sender === "user" && this.#restartedTurnId(delivery) !== undefined;
  }

  #restartedTurnId(delivery: StoredDelivery): string | undefined {
    if (!this.#restarted(delivery)) return undefined;
    const turnKeyPrefix = `${RESTARTED_TURN_KEY_PREFIX}${delivery.id}:`;
    return this.#idempotencyIndex()
      .keysByMessageId.get(delivery.messageId)
      ?.find((key) => key.startsWith(turnKeyPrefix))
      ?.slice(turnKeyPrefix.length);
  }

  #context(
    delivery: StoredDelivery,
    positions?: ReadonlyMap<string, number>,
    messages?: ReadonlyMap<string, StoredMessage>,
  ): DeliveryContext {
    const message = this.#requireMessage(delivery.messageId, messages);
    const restarted = this.#restarted(delivery);
    const restartedTurnId = this.#restartedTurnId(delivery);
    const { channelId } = message;
    const { resumeAfterUsageLimit } = delivery;
    return {
      delivery: this.#publicDelivery(delivery, positions, message),
      ...(resumeAfterUsageLimit ? { resumeAfterUsageLimit } : {}),
      ...(continuesAnsweredMessage(delivery) ? { continuesAnswered: true as const } : {}),
      ...(isInformationalTaskUpdate(message, delivery) ? { informationalTaskUpdate: true as const } : {}),
      ...(delivery.planContinuation ? { planContinuation: delivery.planContinuation } : {}),
      ...(channelId ? { channelId } : {}),
      ...(message.senderTaskId ? { senderTaskId: message.senderTaskId } : {}),
      ...(message.senderChannelId ? { senderChannelId: message.senderChannelId } : {}),
      ...(restarted ? { restartedResult: true as const } : {}),
      ...(restartedTurnId ? { restartedTurnId } : {}),
      ...(delivery.turnStarts ? { turnStarts: delivery.turnStarts } : {}),
      shownAt: deliveryShownAt(delivery),
      ...(delivery.startingAt ? { startingAt: delivery.startingAt } : {}),
      ...(delivery.waitClosed ? { waitClosed: true as const } : {}),
      ...(message.takeoverAnswer ? { takeoverAnswer: true as const } : {}),
      ...(message.workflowRunReport ? { workflowRunReport: message.workflowRunReport } : {}),
      managedAttachments: message.attachments.map((attachment) => ({
        ...toAttachmentSummary(attachment),
        path: attachment.path,
      })),
      ...(heardVoiceRecording(message)
        ? { voiceMessage: { ...toAttachmentSummary(message.voiceRecording), path: message.voiceRecording.path } }
        : {}),
    };
  }

  #nextQueueOrder(agentId: string): number {
    this.#keptMaxQueueOrderByAgent = extendKeptIndex(
      this.#keptMaxQueueOrderByAgent,
      this.#state.deliveries,
      () => new Map(),
      (index, delivery) => {
        const current = index.get(delivery.recipientAgentId) ?? -1;
        if (delivery.queueOrder > current) index.set(delivery.recipientAgentId, delivery.queueOrder);
      },
    );
    return (this.#keptMaxQueueOrderByAgent.index.get(agentId) ?? -1) + 1;
  }

  #publicDelivery(
    delivery: StoredDelivery,
    positions?: ReadonlyMap<string, number>,
    message = this.#requireMessage(delivery.messageId),
  ): QueueDelivery {
    const {
      editId: _editId,
      finishedEditOutcomes: _finishedEditOutcomes,
      steeredAt: _steeredAt,
      joinedAt: _joinedAt,
      takenAt: _takenAt,
      startingAt: _startingAt,
      steerFallback,
      resumeAfterUsageLimit: _resumeAfterUsageLimit,
      planContinuation: _planContinuation,
      turnStarts: _turnStarts,
      waitReminders: _waitReminders,
      waitClosed: _waitClosed,
      planWaits: _planWaits,
      unreadReply: _unreadReply,
      retriedTurn: _retriedTurn,
      answered: _answered,
      ...publicDelivery
    } = delivery;
    if (waitsForPlanContinuation(delivery)) {
      publicDelivery.status = "running";
      publicDelivery.turnId = delivery.planContinuation?.turnIds.at(-1) ?? null;
    }
    const requestOutcome = delivery.status === "queued" ? this.#failedRequestOutcome(message) : undefined;
    return {
      ...publicDelivery,
      ...(steerFallback && delivery.status === "queued" ? { steerFallback } : {}),
      ...(requestOutcome ? { requestOutcome } : {}),
      sender: structuredClone(message.sender),
      text: message.text,
      attachments: message.attachments.map(toAttachmentSummary),
      replyToMessageId: message.replyToMessageId,
      ...(message.expectsReply === false ? { expectsReply: false } : {}),
      position:
        publicDelivery.status === "queued" && !continuesAnsweredMessage(delivery)
          ? positions
            ? (positions.get(delivery.id) ?? null)
            : this.#queuedPosition(delivery)
          : null,
      editing: Boolean(delivery.editId),
    };
  }

  queuedPositions(): Map<string, number> {
    return this.#queuedPositions();
  }

  #queuedPositions(agentId?: string): Map<string, number> {
    const counts = new Map<string, number>();
    const positions = new Map<string, number>();
    const queued = (agentId === undefined ? this.#openDeliveries() : this.#openDeliveriesOf(agentId))
      .filter((delivery) => delivery.status === "queued" && !waitsUnseen(delivery))
      .sort(compareQueueOrder);
    for (const delivery of queued) {
      const position = (counts.get(delivery.recipientAgentId) ?? 0) + 1;
      counts.set(delivery.recipientAgentId, position);
      positions.set(delivery.id, position);
    }
    return positions;
  }

  #queuedPosition(delivery: StoredDelivery): number {
    let position = 1;
    for (const candidate of this.#openDeliveriesOf(delivery.recipientAgentId))
      if (candidate.status === "queued" && !waitsUnseen(candidate) && compareQueueOrder(candidate, delivery) < 0)
        position += 1;
    return position;
  }

  #receipt(messageId: string): QueuedMessageReceipt {
    const deliveries = this.#deliveriesOfMessage(messageId);
    const positionsByAgent = new Map<string, ReadonlyMap<string, number>>();
    return {
      messageId,
      deliveries: deliveries.map((delivery) => {
        let positions = positionsByAgent.get(delivery.recipientAgentId);
        if (!positions && delivery.status === "queued" && !waitsUnseen(delivery)) {
          positions = this.#queuedPositions(delivery.recipientAgentId);
          positionsByAgent.set(delivery.recipientAgentId, positions);
        }
        const item = this.#publicDelivery(delivery, positions);
        return {
          id: item.id,
          recipientAgentId: item.recipientAgentId,
          status: item.status,
          position: item.position,
        };
      }),
    };
  }

  #updateDeliveryEffect = Effect.fn("MailboxStore.updateDelivery")(function* (
    this: MailboxStore,
    id: string,
    allowed: QueueDeliveryStatus[],
    patch: Partial<StoredDelivery>,
  ): Effect.fn.Return<void, StoredStateFailure> {
    try {
      const delivery = this.#deliveryById(id);
      if (!delivery) throw new Error(`Unknown delivery: ${id}`);
      if (!allowed.includes(delivery.status)) return;
      const previous = structuredClone(delivery);
      Object.assign(delivery, patch);
      if (patch.status === "queued") {
        const joinedAt = delivery.joinedAt ?? delivery.steeredAt;
        const staysInEarlierTurn = this.#staysInEarlierTurn(delivery);
        if (joinedAt && staysInEarlierTurn) delivery.joinedAt = joinedAt;
        delete delivery.steeredAt;
        if (!staysInEarlierTurn && !deliveryRan(delivery)) delete delivery.takenAt;
      }
      this.#changes.deliveryIds.add(delivery.id);
      try {
        this.#persist("delivery.updated");
      } catch (error) {
        restoreObject(delivery, previous);
        this.#changes.deliveryIds.delete(delivery.id);
        this.#syncMutatedDelivery(delivery);
        throw error;
      }
    } catch (cause) {
      return yield* new StoredStateFailure({ cause });
    }
  }, Effect.uninterruptible);

  #clearSteerFallback(deliveryId: string): void {
    const delivery = this.#deliveryById(deliveryId);
    if (delivery?.status !== "queued") return;
    delete delivery.steerFallback;
    this.#changes.deliveryIds.add(delivery.id);
  }

  #listedDelivery(
    delivery: StoredDelivery,
    positions: ReadonlyMap<string, number>,
    messages: ReadonlyMap<string, StoredMessage>,
  ): QueueDelivery[] {
    const message = this.#listedMessage(delivery, messages);
    if (!message) return [];
    const listed = this.#publicDelivery(delivery, positions, message);
    const servesRequest = isActiveDelivery(delivery) && listed.status !== "queued";
    return [servesRequest && this.answersHandedOnRequest(delivery.id) ? { ...listed, expectsReply: true } : listed];
  }

  #listedMessage(delivery: StoredDelivery, messages: ReadonlyMap<string, StoredMessage>): StoredMessage | undefined {
    const message = messages.get(delivery.messageId);
    if (!message && !this.#reportedMissingMessages.has(delivery.id)) {
      this.#reportedMissingMessages.add(delivery.id);
      logger.warn("A mailbox delivery whose message is missing was left out of a list.", {
        deliveryId: delivery.id,
        messageId: delivery.messageId,
      });
    }
    return message;
  }

  #requireMessage(id: string, messages?: ReadonlyMap<string, StoredMessage>): StoredMessage {
    const message = messages ? messages.get(id) : this.#messageById(id);
    if (!message) throw new Error(`Mailbox message is missing: ${id}`);
    return message;
  }

  #readStateEffect = Effect.fn("MailboxStore.readState")(function* (
    this: MailboxStore,
  ): Effect.fn.Return<StoredState, StoredStateFailure> {
    const loaded = yield* Effect.result(storedIO(() => readFile(this.#statePath, "utf8")));
    if (Result.isFailure(loaded)) {
      const error = loaded.failure.cause;
      if (isRecord(error) && error.code === "ENOENT") return structuredClone(EMPTY_STATE);
      return yield* loaded.failure;
    }
    if (isEmptyStoredFile(loaded.success)) return structuredClone(EMPTY_STATE);
    return yield* storedSync(() => {
      const value = parseStoredJson(this.#statePath, loaded.success, toCurrentMailboxState);
      if (!value || !isStoredState(value)) throw new Error(sourceText("error.backend.mailboxStateCorrupt"));
      return value;
    });
  });

  #persist(
    eventType = "mailbox.updated",
    commandId = `mailbox:${eventType}:${randomUUID()}`,
    fileDeletions: string[] = [],
    replaceAll = false,
  ): void {
    this.#keptConversationIndex = undefined;
    this.#stateGeneration += 1;
    this.#noteChangedRequests();
    const ownsTransaction = !this.#database.connection.isTransaction;
    const wrote = replaceAll
      ? this.#database.replaceMailboxState(commandId, this.#state, eventType, fileDeletions)
      : this.#database.applyMailboxChanges(
          commandId,
          this.#state,
          { ...this.#changes, rowLookup: this.#rowLookup },
          eventType,
          fileDeletions,
        );
    if (!wrote || !ownsTransaction) return;
    this.#clearChanges();
  }

  readonly #rowLookup: MailboxRowLookup = {
    message: (id) => this.#messageById(id),
    delivery: (id) => this.#deliveryById(id),
  };

  #clearChanges(): void {
    this.#stateGeneration += 1;
    if (this.#keptOpenDeliveries?.source === this.#state.deliveries) this.#openDeliveryIndex();
    else this.#keptOpenDeliveries = undefined;
    if (this.#keptDeliveriesByTurn?.source === this.#state.deliveries) this.#deliveriesByTurnIndex();
    else this.#keptDeliveriesByTurn = undefined;
    for (const keys of Object.values(this.#changes)) keys.clear();
    this.#keptConversationIndex = undefined;
  }

  #stateBeforeRemoval(): StoredState {
    return { ...this.#state, idempotency: { ...this.#state.idempotency } };
  }

  #snapshotChanges(): MailboxChangesSnapshot {
    return {
      messageIds: new Set(this.#changes.messageIds),
      deliveryIds: new Set(this.#changes.deliveryIds),
      draftIds: new Set(this.#changes.draftIds),
      generatedAttachmentIds: new Set(this.#changes.generatedAttachmentIds),
      reactionKeys: new Set(this.#changes.reactionKeys),
      idempotencyUpserts: new Map(this.#changes.idempotencyUpserts),
      idempotencyDeletes: new Set(this.#changes.idempotencyDeletes),
      idempotencyRevision: this.#idempotencyRevision,
    };
  }

  #restoreChanges(snapshot: MailboxChangesSnapshot): void {
    this.#changes.messageIds.clear();
    for (const id of snapshot.messageIds) this.#changes.messageIds.add(id);
    this.#changes.deliveryIds.clear();
    for (const id of snapshot.deliveryIds) this.#changes.deliveryIds.add(id);
    this.#changes.draftIds.clear();
    for (const id of snapshot.draftIds) this.#changes.draftIds.add(id);
    this.#changes.generatedAttachmentIds.clear();
    for (const id of snapshot.generatedAttachmentIds) this.#changes.generatedAttachmentIds.add(id);
    this.#changes.reactionKeys.clear();
    for (const key of snapshot.reactionKeys) this.#changes.reactionKeys.add(key);
    this.#changes.idempotencyUpserts.clear();
    for (const [key, value] of snapshot.idempotencyUpserts) this.#changes.idempotencyUpserts.set(key, value);
    this.#changes.idempotencyDeletes.clear();
    for (const key of snapshot.idempotencyDeletes) this.#changes.idempotencyDeletes.add(key);
    this.#idempotencyRevision = snapshot.idempotencyRevision;
  }

  #drainFileDeletionOutboxEffect = Effect.fn("MailboxStore.drainFileDeletionOutbox")(function* (this: MailboxStore) {
    const pending = yield* storedSync(() => this.#database.pendingFileDeletions());
    if (pending.length === 0) return;
    yield* Effect.forEach(
      pending,
      (item) =>
        Effect.gen({ self: this }, function* () {
          const removed = yield* Effect.result(
            Effect.gen({ self: this }, function* () {
              yield* this.#files.removeWithWorkingCopy(item.path).pipe(toStoredStateFailure);
              yield* storedSync(() => this.#database.completeFileDeletion(item.id));
            }),
          );
          if (Result.isFailure(removed)) {
            const error = removed.failure.cause;
            yield* storedSync(() =>
              this.#database.failFileDeletion(item.id, error instanceof Error ? error.message : String(error)),
            );
          }
        }),
      { concurrency: 8, discard: true },
    );
  }, Effect.uninterruptible);
}

interface MailboxChangesSnapshot {
  messageIds: Set<string>;
  deliveryIds: Set<string>;
  draftIds: Set<string>;
  generatedAttachmentIds: Set<string>;
  reactionKeys: Set<string>;
  idempotencyUpserts: Map<string, string>;
  idempotencyDeletes: Set<string>;
  idempotencyRevision: number;
}

function restoreObject<T extends object>(target: T, snapshot: T): void {
  for (const key of Object.keys(target)) Reflect.deleteProperty(target, key);
  Object.assign(target, snapshot);
}

function normalizeStoredState(value: StoredState): { state: StoredState; changed: boolean } {
  let changed = value.version !== 3 || value.generatedAttachments === undefined;
  const nextOrderByAgent = new Map<string, number>();
  let deliveriesChanged = false;
  for (const delivery of value.deliveries) {
    const fallback = nextOrderByAgent.get(delivery.recipientAgentId) ?? 0;
    if (Number.isFinite(delivery.queueOrder)) {
      nextOrderByAgent.set(delivery.recipientAgentId, Math.max(fallback, delivery.queueOrder + 1));
    } else {
      deliveriesChanged = true;
      break;
    }
  }
  let deliveries = value.deliveries;
  if (deliveriesChanged) {
    changed = true;
    nextOrderByAgent.clear();
    deliveries = value.deliveries.map((delivery) => {
      const fallback = nextOrderByAgent.get(delivery.recipientAgentId) ?? 0;
      const queueOrder = Number.isFinite(delivery.queueOrder) ? delivery.queueOrder : fallback;
      nextOrderByAgent.set(delivery.recipientAgentId, Math.max(fallback, queueOrder + 1));
      return queueOrder === delivery.queueOrder ? delivery : { ...delivery, queueOrder };
    });
  }
  let reactions = value.reactions;
  if (value.reactions.some((reaction) => reaction.actor === undefined)) {
    changed = true;
    reactions = value.reactions.map((reaction) =>
      reaction.actor === undefined ? { ...reaction, actor: { kind: "user" as const } } : reaction,
    );
  }
  if (!changed) return { state: value, changed: false };
  return {
    state: {
      ...value,
      version: 3,
      generatedAttachments: value.generatedAttachments ?? [],
      deliveries,
      reactions,
    },
    changed: true,
  };
}

function extendKeptIndex<Item, Index>(
  kept: KeptIndex<Item, Index> | undefined,
  source: readonly Item[],
  create: () => Index,
  add: (index: Index, item: Item) => void,
): KeptIndex<Item, Index> {
  if (kept?.source === source && kept.length === source.length) return kept;
  const reusable = kept?.source === source && kept.length < source.length ? kept : undefined;
  const index = reusable ? reusable.index : create();
  for (const item of reusable ? source.slice(reusable.length) : source) add(index, item);
  return { source, length: source.length, index };
}

function placeOpenDelivery(index: OpenDeliveryIndex, delivery: StoredDelivery): void {
  const agentId = delivery.recipientAgentId;
  const open = index.openByAgent.get(agentId);
  if (isActiveDelivery(delivery)) {
    if (open) open.add(delivery);
    else index.openByAgent.set(agentId, new Set([delivery]));
  } else open?.delete(delivery);
  const unread = index.unreadRepliesByAgent.get(agentId);
  if (isUnreadReply(delivery)) {
    index.unreadReplies.add(delivery);
    if (unread) unread.add(delivery);
    else index.unreadRepliesByAgent.set(agentId, new Set([delivery]));
  } else {
    index.unreadReplies.delete(delivery);
    unread?.delete(delivery);
  }
  const failedTurnId = delivery.status === "failed" && delivery.turnId !== null ? delivery.turnId : undefined;
  const previousTurnId = index.failedTurns.get(delivery);
  if (previousTurnId === failedTurnId) return;
  if (previousTurnId !== undefined) {
    index.failedByTurn.get(previousTurnId)?.delete(delivery);
    index.failedTurns.delete(delivery);
  }
  if (failedTurnId === undefined) return;
  index.failedTurns.set(delivery, failedTurnId);
  const failed = index.failedByTurn.get(failedTurnId);
  if (failed) failed.add(delivery);
  else index.failedByTurn.set(failedTurnId, new Set([delivery]));
}

function turnsOfDelivery(delivery: StoredDelivery): string | string[] | undefined {
  const planTurnIds = delivery.planContinuation?.turnIds;
  const usageTurnIds = delivery.resumeAfterUsageLimit?.previousTurnIds;
  if (!planTurnIds?.length && !usageTurnIds?.length) return delivery.turnId ?? undefined;
  const seen = new Set<string>();
  if (delivery.turnId !== null) seen.add(delivery.turnId);
  if (planTurnIds) for (const turnId of planTurnIds) seen.add(turnId);
  if (usageTurnIds) for (const turnId of usageTurnIds) seen.add(turnId);
  if (seen.size === 0) return undefined;
  if (seen.size === 1) {
    const [only] = seen;
    return only;
  }
  return [...seen];
}

function sameTurns(left: string | string[] | undefined, right: string | string[] | undefined): boolean {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function addDeliveryForTurn(
  byTurn: Map<string, StoredDelivery | StoredDelivery[]>,
  turnId: string,
  delivery: StoredDelivery,
): void {
  const existing = byTurn.get(turnId);
  if (existing === undefined) {
    byTurn.set(turnId, delivery);
    return;
  }
  if (Array.isArray(existing)) {
    if (!existing.includes(delivery)) existing.push(delivery);
    return;
  }
  if (existing !== delivery) byTurn.set(turnId, [existing, delivery]);
}

function removeDeliveryForTurn(
  byTurn: Map<string, StoredDelivery | StoredDelivery[]>,
  turnId: string,
  delivery: StoredDelivery,
): void {
  const existing = byTurn.get(turnId);
  if (existing === undefined) return;
  if (!Array.isArray(existing)) {
    if (existing === delivery) byTurn.delete(turnId);
    return;
  }
  const position = existing.indexOf(delivery);
  if (position < 0) return;
  existing.splice(position, 1);
  if (existing.length === 0) byTurn.delete(turnId);
  else if (existing.length === 1 && existing[0] !== undefined) byTurn.set(turnId, existing[0]);
}

function placeDeliveryTurns(index: DeliveriesByTurnIndex, delivery: StoredDelivery): void {
  const next = turnsOfDelivery(delivery);
  const previous = index.turnsOfDelivery.get(delivery);
  if (sameTurns(previous, next)) return;
  if (typeof previous === "string") removeDeliveryForTurn(index.byTurn, previous, delivery);
  else if (Array.isArray(previous)) {
    for (const turnId of previous) removeDeliveryForTurn(index.byTurn, turnId, delivery);
  }
  if (next === undefined) {
    index.turnsOfDelivery.delete(delivery);
    return;
  }
  index.turnsOfDelivery.set(delivery, next);
  if (typeof next === "string") addDeliveryForTurn(index.byTurn, next, delivery);
  else {
    for (const turnId of next) addDeliveryForTurn(index.byTurn, turnId, delivery);
  }
}

function deliveriesForTurn(index: DeliveriesByTurnIndex, turnId: string): readonly StoredDelivery[] {
  const entry = index.byTurn.get(turnId);
  if (entry === undefined) return [];
  return Array.isArray(entry) ? entry : [entry];
}

function idempotencyPrefixOf(key: string): string | null {
  const colon = key.indexOf(":");
  return colon >= 0 ? key.slice(0, colon + 1) : null;
}

function addIdempotencyIndexEntry(
  keysByMessageId: Map<string, string[]>,
  keysByPrefix: Map<string, Map<string, string>>,
  key: string,
  messageId: string,
): void {
  const existing = keysByMessageId.get(messageId);
  if (existing) {
    if (!existing.includes(key)) existing.push(key);
  } else keysByMessageId.set(messageId, [key]);
  const prefix = idempotencyPrefixOf(key);
  if (prefix === null) return;
  let bucket = keysByPrefix.get(prefix);
  if (!bucket) {
    bucket = new Map();
    keysByPrefix.set(prefix, bucket);
  }
  bucket.set(key, messageId);
}

function removeIdempotencyIndexEntry(
  keysByMessageId: Map<string, string[]>,
  keysByPrefix: Map<string, Map<string, string>>,
  key: string,
  messageId: string,
): void {
  const existing = keysByMessageId.get(messageId);
  if (existing) {
    const position = existing.indexOf(key);
    if (position >= 0) existing.splice(position, 1);
    if (existing.length === 0) keysByMessageId.delete(messageId);
  }
  const prefix = idempotencyPrefixOf(key);
  if (prefix === null) return;
  const bucket = keysByPrefix.get(prefix);
  if (!bucket) return;
  bucket.delete(key);
  if (bucket.size === 0) keysByPrefix.delete(prefix);
}

function inArrayOrder(index: OpenDeliveryIndex, deliveries: Iterable<StoredDelivery>): StoredDelivery[] {
  return [...deliveries].sort((left, right) => (index.positions.get(left) ?? 0) - (index.positions.get(right) ?? 0));
}

function addDeliveryOfMessage(deliveriesByMessage: Map<string, StoredDelivery[]>, delivery: StoredDelivery): void {
  const items = deliveriesByMessage.get(delivery.messageId);
  if (items) items.push(delivery);
  else deliveriesByMessage.set(delivery.messageId, [delivery]);
}

function appendToConversationStructure(structure: ConversationStructure): boolean {
  const { messages, deliveries } = structure;
  if (messages.length < structure.messagesLength || deliveries.length < structure.deliveriesLength) return false;
  if (messages.length === structure.messagesLength && deliveries.length === structure.deliveriesLength) return true;
  const addedMessages = messages.slice(structure.messagesLength);
  const addedMessageIds = new Set(addedMessages.map((message) => message.id));
  const addedDeliveries = deliveries.slice(structure.deliveriesLength);
  if (addedDeliveries.some((delivery) => !addedMessageIds.has(delivery.messageId))) return false;
  for (const delivery of addedDeliveries) addDeliveryOfMessage(structure.deliveriesByMessage, delivery);
  if (structure.entriesBuilt) for (const message of addedMessages) addConversationEntries(structure, message);
  structure.messagesLength = messages.length;
  structure.deliveriesLength = deliveries.length;
  return true;
}

function addConversationEntries(structure: ConversationStructure, message: StoredMessage): void {
  const agentIds = new Set(
    (structure.deliveriesByMessage.get(message.id) ?? []).map((delivery) => delivery.recipientAgentId),
  );
  if (message.sender.kind === "agent") agentIds.add(message.sender.agentId);
  for (const agentId of agentIds) {
    const entry = conversationEntry(message, agentId, structure.deliveriesByMessage);
    if (!entry) continue;
    const entries = structure.entriesByAgent.get(agentId);
    if (entries) entries.push(entry);
    else structure.entriesByAgent.set(agentId, [entry]);
  }
}

function conversationEntry(
  message: StoredMessage,
  agentId: string,
  deliveriesByMessage: ReadonlyMap<string, StoredDelivery[]>,
): ConversationIndexEntry | undefined {
  if (message.channelId || message.messaging) return undefined;
  const ownMessage = message.sender.kind === "agent" && message.sender.agentId === agentId;
  const deliveries = deliveriesByMessage.get(message.id) ?? [];
  if (message.taskId && (!ownMessage || !deliveries.some((delivery) => delivery.recipientAgentId !== agentId)))
    return undefined;
  if (
    ownMessage &&
    (message.messagingReturn || message.senderTaskId || message.senderChannelId || message.workflowRunReport)
  )
    return undefined;
  const counted = ownMessage ? deliveries : deliveries.filter((delivery) => delivery.recipientAgentId === agentId);
  if (!ownMessage && counted.length === 0) return undefined;
  return { message, ownMessage, counted };
}

function compareQueueOrder(left: StoredDelivery, right: StoredDelivery): number {
  return (
    left.queueOrder - right.queueOrder ||
    left.createdAt.localeCompare(right.createdAt) ||
    left.id.localeCompare(right.id)
  );
}

interface MigrationFlag {
  changed: boolean;
}

const STATE_AGENT_KEYS: Readonly<Record<string, string>> = { pausedBotIds: "pausedAgentIds" };
const DELIVERY_AGENT_KEYS: Readonly<Record<string, string>> = { recipientBotId: "recipientAgentId" };
const GENERATED_AGENT_KEYS: Readonly<Record<string, string>> = { ownerBotId: "ownerAgentId" };
const ACTOR_AGENT_KEYS: Readonly<Record<string, string>> = { botId: "agentId" };

function mapUnknownIfChanged(items: unknown[], transform: (item: unknown) => unknown): unknown[] {
  let copy: unknown[] | undefined;
  for (let index = 0; index < items.length; index += 1) {
    const current = items[index];
    const next = transform(current);
    if (copy) copy.push(next);
    else if (next !== current) {
      copy = items.slice(0, index);
      copy.push(next);
    }
  }
  return copy ?? items;
}

function isTypedArray<Row>(rows: unknown[], isValid: (row: unknown) => row is Row): rows is Row[] {
  for (let index = 0; index < rows.length; index += 1) {
    if (!isValid(rows[index])) return false;
  }
  return true;
}

function isStringRecord(value: DynamicRecord): value is Record<string, string> {
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    if (!isString(value[key])) return false;
  }
  return true;
}

function toCurrentMailboxState(value: unknown, flag: MigrationFlag = { changed: false }): DynamicRecord | null {
  if (!isRecord(value)) return null;
  const state = withCurrentAgentKeys(value, STATE_AGENT_KEYS, flag);
  const messages = Array.isArray(state.messages)
    ? mapUnknownIfChanged(state.messages, (item) => toCurrentMailboxMessage(item, flag))
    : undefined;
  const deliveries = Array.isArray(state.deliveries)
    ? mapUnknownIfChanged(state.deliveries, (item) => toCurrentDelivery(item, flag))
    : undefined;
  const generatedAttachments = Array.isArray(state.generatedAttachments)
    ? mapUnknownIfChanged(state.generatedAttachments, (item) => toCurrentGeneratedAttachment(item, flag))
    : undefined;
  const reactions = Array.isArray(state.reactions)
    ? mapUnknownIfChanged(state.reactions, (item) => toCurrentMailboxReaction(item, flag))
    : undefined;
  if (
    messages === state.messages &&
    deliveries === state.deliveries &&
    generatedAttachments === state.generatedAttachments &&
    reactions === state.reactions
  ) {
    return state;
  }
  return {
    ...state,
    ...(messages !== undefined ? { messages } : {}),
    ...(deliveries !== undefined ? { deliveries } : {}),
    ...(generatedAttachments !== undefined ? { generatedAttachments } : {}),
    ...(reactions !== undefined ? { reactions } : {}),
  };
}

function toCurrentDelivery(value: unknown, flag: MigrationFlag): DynamicRecord | null {
  return isRecord(value) ? withCurrentAgentKeys(value, DELIVERY_AGENT_KEYS, flag) : null;
}

function toCurrentGeneratedAttachment(value: unknown, flag: MigrationFlag): DynamicRecord | null {
  return isRecord(value) ? withCurrentAgentKeys(value, GENERATED_AGENT_KEYS, flag) : null;
}

function setSenderMember(message: StoredMessage, sender: ConversationMessageSender | undefined): void {
  if (sender) message.senderMember = sender;
  else delete message.senderMember;
}

function toCurrentMailboxMessage(value: unknown, flag: MigrationFlag): DynamicRecord | null {
  if (!isRecord(value)) return null;
  const sender = withRoutineNameInLimit(toCurrentMailboxActor(value.sender, flag), flag);
  const hasSenderMember = Object.hasOwn(value, "senderMember") && value.senderMember !== undefined;
  const dropSenderMember = hasSenderMember && !isConversationMessageSender(value.senderMember);
  const fixReplyTo = value.replyToMessageId === "";
  if (!dropSenderMember && !fixReplyTo && sender === value.sender) return value;
  if (dropSenderMember || fixReplyTo) flag.changed = true;
  const { senderMember, ...message } = value;
  return {
    ...message,
    sender,
    ...(isConversationMessageSender(senderMember) ? { senderMember } : {}),
    ...(fixReplyTo ? { replyToMessageId: null } : {}),
  };
}

function storedSender(sender: StoredMessage["sender"]): StoredMessage["sender"] {
  return sender.kind === "routine" ? { ...sender, routineName: routineNameInLimit(sender.routineName) } : sender;
}

function withRoutineNameInLimit(sender: DynamicRecord | null, flag: MigrationFlag): DynamicRecord | null {
  if (sender?.kind === "routine" && isString(sender.routineName)) {
    const limited = routineNameInLimit(sender.routineName);
    if (limited !== sender.routineName) {
      flag.changed = true;
      return { ...sender, routineName: limited };
    }
  }
  return sender;
}

function toCurrentMailboxReaction(value: unknown, flag: MigrationFlag): DynamicRecord | null {
  if (!isRecord(value)) return null;
  const reaction = withCurrentAgentKeys(value, ACTOR_AGENT_KEYS, flag);
  if (reaction.actor === undefined) return reaction;
  const actor = toCurrentMailboxActor(reaction.actor, flag);
  return actor === reaction.actor ? reaction : { ...reaction, actor };
}

function toCurrentMailboxActor(value: unknown, flag: MigrationFlag): DynamicRecord | null {
  if (!isRecord(value)) return null;
  const actor = withCurrentAgentKeys(value, ACTOR_AGENT_KEYS, flag);
  if (actor.kind === "bot") {
    flag.changed = true;
    return { ...actor, kind: "agent" };
  }
  return actor;
}

function withCurrentAgentKeys(
  value: DynamicRecord,
  renames: Readonly<Record<string, string>>,
  flag: MigrationFlag,
): DynamicRecord {
  let hasRenamed = false;
  for (const oldKey of Object.keys(renames)) {
    if (Object.hasOwn(value, oldKey) && value[oldKey] !== undefined) {
      hasRenamed = true;
      break;
    }
  }
  if (!hasRenamed) return value;
  flag.changed = true;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      const current = renames[key];
      if (current === undefined) return [[key, entry]];
      return value[current] === undefined ? [[current, entry]] : [];
    }),
  );
}

interface SkippedMailboxRow {
  kind: "message" | "delivery" | "draft" | "generated-attachment" | "reaction" | "paused-agent" | "idempotency";
  id: string | null;
}

function readStoredMailboxState(stored: unknown): {
  state: StoredState;
  skippedRows: SkippedMailboxRow[];
  changed: boolean;
} {
  const flag: MigrationFlag = { changed: false };
  const value: DynamicRecord = toCurrentMailboxState(stored, flag) ?? {};
  const { version, messages, deliveries, drafts, generatedAttachments, pausedAgentIds, idempotency, reactions } = value;
  if (
    (version !== 1 && version !== 2 && version !== 3) ||
    !Array.isArray(messages) ||
    !Array.isArray(deliveries) ||
    !Array.isArray(drafts) ||
    (generatedAttachments !== undefined && !Array.isArray(generatedAttachments)) ||
    !Array.isArray(pausedAgentIds) ||
    !isRecord(idempotency) ||
    !Array.isArray(reactions)
  )
    throw new Error(sourceText("error.backend.mailboxStateCorrupt"));
  if (version !== 3 || generatedAttachments === undefined) flag.changed = true;
  const skippedRows: SkippedMailboxRow[] = [];
  const keepReadable = <Row>(
    kind: SkippedMailboxRow["kind"],
    rows: unknown[],
    isReadable: (row: unknown) => row is Row,
  ): Row[] => {
    if (isTypedArray(rows, isReadable)) return rows;
    return rows.filter((row): row is Row => {
      if (isReadable(row)) return true;
      skippedRows.push({ kind, id: storedRowId(row) });
      return false;
    });
  };
  const keptMessages = keepReadable("message", messages, isStoredMessage);
  const skippedMessageIds = skippedRows.length > 0 ? new Set(skippedRows.map((row) => row.id)) : null;
  const keptMessageIds = new Set<string>();
  for (const message of keptMessages) keptMessageIds.add(message.id);
  const keptDeliveries = keepReadable(
    "delivery",
    deliveries,
    (row): row is StoredDelivery =>
      isStoredDelivery(row) &&
      (skippedMessageIds === null || !skippedMessageIds.has(row.messageId)) &&
      keptMessageIds.has(row.messageId),
  );
  const keptIdempotency =
    skippedMessageIds === null && isStringRecord(idempotency)
      ? idempotency
      : Object.fromEntries(
          keepReadable(
            "idempotency",
            Object.entries(idempotency),
            (entry): entry is [string, string] =>
              Array.isArray(entry) &&
              isString(entry[1]) &&
              (skippedMessageIds === null || !skippedMessageIds.has(entry[1])),
          ),
        );
  return {
    state: {
      ...value,
      version: 3,
      messages: keptMessages,
      deliveries: keptDeliveries,
      drafts: keepReadable("draft", drafts, isStoredDraft),
      generatedAttachments: keepReadable(
        "generated-attachment",
        generatedAttachments ?? [],
        isStoredGeneratedAttachment,
      ),
      pausedAgentIds: keepReadable("paused-agent", pausedAgentIds, isString),
      idempotency: keptIdempotency,
      reactions: keepReadable("reaction", reactions, isStoredReaction),
    },
    skippedRows,
    changed: flag.changed,
  };
}

function storedRowId(row: unknown): string | null {
  if (!isRecord(row)) return null;
  if (isString(row.id)) return row.id;
  return isString(row.messageId) ? row.messageId : null;
}

function isStoredState(value: unknown): value is StoredState {
  return (
    isRecord(value) &&
    (value.version === 1 || value.version === 2 || value.version === 3) &&
    Array.isArray(value.messages) &&
    value.messages.every(isStoredMessage) &&
    Array.isArray(value.deliveries) &&
    value.deliveries.every(isStoredDelivery) &&
    Array.isArray(value.drafts) &&
    value.drafts.every(isStoredDraft) &&
    (value.generatedAttachments === undefined ||
      (Array.isArray(value.generatedAttachments) && value.generatedAttachments.every(isStoredGeneratedAttachment))) &&
    Array.isArray(value.pausedAgentIds) &&
    value.pausedAgentIds.every((item) => isString(item)) &&
    isRecord(value.idempotency) &&
    Object.values(value.idempotency).every((item) => isString(item)) &&
    Array.isArray(value.reactions) &&
    value.reactions.every(isStoredReaction)
  );
}

function isStoredAttachment(value: unknown): value is StoredAttachment {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isNumber(value.size) &&
    (value.kind === "image" || value.kind === "file") &&
    isString(value.mimeType) &&
    (value.previewKind === "image" ||
      value.previewKind === "pdf" ||
      value.previewKind === "text" ||
      value.previewKind === "none") &&
    (isString(value.previewUrl) || value.previewUrl === undefined) &&
    isString(value.path) &&
    isString(value.sha256) &&
    (value.deletedAt === undefined || isString(value.deletedAt))
  );
}

function isStoredGeneratedAttachment(value: unknown): value is StoredGeneratedAttachment {
  if (!isRecord(value)) return false;
  if (!isStoredAttachment(value)) return false;
  return (
    (value.ownerAgentId === undefined || isString(value.ownerAgentId)) &&
    (value.ownerThreadId === undefined || value.ownerThreadId === null || isString(value.ownerThreadId))
  );
}

function isStoredDraft(value: unknown): value is StoredDraft {
  return (
    isRecord(value) &&
    isString(value.createdAt) &&
    (value.ownerEditId === undefined || isString(value.ownerEditId)) &&
    (value.preserveOnRestart === undefined || typeof value.preserveOnRestart === "boolean") &&
    isStoredAttachment(value)
  );
}

function isMessagingOrigin(value: unknown): value is MessagingOrigin {
  return (
    isRecord(value) &&
    isString(value.linkId) &&
    isString(value.authorId) &&
    isString(value.authorName) &&
    isString(value.platformMessageId) &&
    (value.mergedMessageIds === undefined ||
      (Array.isArray(value.mergedMessageIds) && value.mergedMessageIds.every(isString))) &&
    (value.mentioned === undefined || typeof value.mentioned === "boolean") &&
    (value.replyTo === undefined ||
      (isRecord(value.replyTo) &&
        isString(value.replyTo.authorName) &&
        isString(value.replyTo.text) &&
        isString(value.replyTo.sentAt)))
  );
}

function voiceRecordingTransferId(messageId: string): string {
  return `voice-${messageId}`;
}

function heardVoiceRecording(message: StoredMessage): message is StoredMessage & { voiceRecording: StoredAttachment } {
  return (
    message.voiceRecording !== undefined &&
    !message.voiceRecording.deletedAt &&
    message.voiceRecording.mimeType === "audio/wav"
  );
}

function createFileIndex(): FileIndex {
  return { byId: new Map(), count: 0 };
}

function indexFile(index: FileIndex, attachment: StoredGeneratedAttachment, message: StoredMessage | null): void {
  const file = { attachment, message, order: index.count++ };
  const existing = index.byId.get(attachment.id);
  if (existing) existing.push(file);
  else index.byId.set(attachment.id, [file]);
}

function isDirectMessageFrom(message: StoredMessage | undefined, agentId: string): boolean {
  return message?.sender.kind === "agent" && message.sender.agentId === agentId && message.channelId === undefined;
}

function messageFiles(message: StoredMessage): StoredAttachment[] {
  return message.voiceRecording ? [...message.attachments, message.voiceRecording] : message.attachments;
}

function conversationTimeOf(entry: ConversationIndexEntry): string {
  const shownAt = !entry.ownMessage && entry.counted[0] ? deliveryShownAt(entry.counted[0]) : undefined;
  return shownAt ?? entry.message.createdAt;
}

function deliveryShownAt(delivery: StoredDelivery): string | undefined {
  return delivery.joinedAt ?? delivery.steeredAt ?? delivery.takenAt;
}

function hasTurn(delivery: StoredDelivery): delivery is StartedDelivery {
  return delivery.turnId !== null;
}

function deliveryRan(delivery: StoredDelivery): boolean {
  return Boolean(delivery.turnStarts ?? delivery.planContinuation ?? delivery.resumeAfterUsageLimit);
}

function sameIdempotencyMark(left: IdempotencyMark, right: IdempotencyMark): boolean {
  return left.source === right.source && left.revision === right.revision;
}

function addSourceTurn({ turnIds, messageIds }: SourceTurnIndex, key: string, messageId: string): void {
  if (turnIds.has(messageId)) return;
  const turnId = sourceTurnIdOfKey(key);
  turnIds.set(messageId, turnId);
  if (turnId === undefined) return;
  const sent = messageIds.get(turnId);
  if (sent) sent.push(messageId);
  else messageIds.set(turnId, [messageId]);
}

function failedLaterTurnKey(turnId: string, requestId: string): string {
  return `${FAILED_REQUEST_KEY_PREFIX}${turnId.replaceAll(":", "-")}-${requestId}`;
}

function textAfterPrefix(keys: readonly string[], prefixes: readonly string[]): string | undefined {
  for (const key of keys) {
    const prefix = prefixes.find((candidate) => key.startsWith(candidate));
    if (prefix !== undefined) return key.slice(prefix.length);
  }
  return undefined;
}

function sourceTurnIdOfKey(key: string): string | undefined {
  const parts = key.split(":");
  return parts.length >= 3 ? parts.at(-2) : undefined;
}

function briefKey(senderAgentId: string, taskId: string): string {
  return `${senderAgentId}:${taskId}`;
}

function isInformationalTaskUpdate(message: StoredMessage, delivery: StoredDelivery): boolean {
  return (
    message.taskId !== undefined &&
    message.sender.kind === "agent" &&
    message.sender.agentId === delivery.recipientAgentId &&
    message.expectsReply === false &&
    !message.replyToMessageId &&
    !message.senderTaskId &&
    !message.workflowRunReport &&
    !message.channelId &&
    !delivery.planContinuation &&
    !delivery.resumeAfterUsageLimit
  );
}

function isOwnTaskReport(message: StoredMessage): boolean {
  return (
    message.sender.kind === "agent" &&
    message.senderTaskId !== undefined &&
    message.expectsReply === false &&
    message.replyToMessageId === null
  );
}

function isTaskRequest(message: StoredMessage): message is TaskRequestMessage {
  return Boolean(message.senderTaskId) && message.sender.kind === "agent" && message.expectsReply !== false;
}

function teammateRequester(request: StoredMessage | undefined, delivery: StoredDelivery): string | null {
  if (request?.sender.kind !== "agent" || request.expectsReply === false) return null;
  return request.sender.agentId === delivery.recipientAgentId ? null : request.sender.agentId;
}

function isRequestTo(message: StoredMessage, agentId: string): message is AgentRequest {
  return message.sender.kind === "agent" && message.sender.agentId !== agentId && message.expectsReply !== false;
}

function heldTaskId(message: StoredMessage): string | undefined {
  return message.taskId ?? message.senderTaskId;
}

function isStoredMessage(value: unknown): value is StoredMessage {
  return (
    isRecord(value) &&
    (value.channelId === undefined || isString(value.channelId)) &&
    (value.messaging === undefined || isMessagingOrigin(value.messaging)) &&
    (value.messagingReturn === undefined || isMessagingOrigin(value.messagingReturn)) &&
    (value.taskId === undefined || isString(value.taskId)) &&
    (value.senderTaskId === undefined || isString(value.senderTaskId)) &&
    (value.senderChannelId === undefined || isString(value.senderChannelId)) &&
    (value.requestTurnId === undefined || isString(value.requestTurnId)) &&
    (value.startedByTurnId === undefined || isString(value.startedByTurnId)) &&
    (value.heldRequestIds === undefined ||
      (Array.isArray(value.heldRequestIds) && value.heldRequestIds.every(isString))) &&
    isString(value.id) &&
    isRecord(value.sender) &&
    (value.sender.kind === "user" ||
      (value.sender.kind === "agent" && isString(value.sender.agentId)) ||
      (value.sender.kind === "routine" &&
        isString(value.sender.routineId) &&
        isString(value.sender.runId) &&
        isString(value.sender.routineName) &&
        isString(value.sender.scheduledFor))) &&
    (value.senderMember === undefined || isConversationMessageSender(value.senderMember)) &&
    (value.requesterIds === undefined || (Array.isArray(value.requesterIds) && value.requesterIds.every(isString))) &&
    isString(value.text) &&
    Array.isArray(value.attachments) &&
    value.attachments.every(isStoredAttachment) &&
    (value.voiceRecording === undefined || isStoredAttachment(value.voiceRecording)) &&
    (isString(value.replyToMessageId) || value.replyToMessageId === null) &&
    (value.expectsReply === undefined || value.expectsReply === false) &&
    (value.welcome === undefined || value.welcome === true) &&
    (value.agentSetup === undefined || value.agentSetup === true) &&
    (value.reminder === undefined || value.reminder === true) &&
    (value.reminderRef === undefined || (value.reminder === true && isReminderReference(value.reminderRef))) &&
    (value.takeoverAnswer === undefined || value.takeoverAnswer === true) &&
    (value.fromScript === undefined || value.fromScript === true) &&
    (value.workflowRunReport === undefined || isWorkflowRunReport(value.workflowRunReport)) &&
    isString(value.createdAt)
  );
}

function validUsageLimitState(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  const { previousTurnIds, workSteps, turnId } = value;
  return (
    Array.isArray(previousTurnIds) &&
    previousTurnIds.every(isString) &&
    isString(turnId) &&
    isString(workSteps) &&
    (value.outcome === undefined || isRoutineRunOutcome(value.outcome)) &&
    (value.interimReplyId === undefined || isString(value.interimReplyId))
  );
}

function isRetriedTurn(value: unknown): value is RetriedTurn {
  return (
    isRecord(value) &&
    isString(value.turnId) &&
    (value.alone === undefined || value.alone === true) &&
    (value.steeredAt === undefined || (isString(value.steeredAt) && Number.isFinite(Date.parse(value.steeredAt))))
  );
}

function isStoredDelivery(value: unknown): value is StoredDelivery {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.messageId) &&
    isString(value.recipientAgentId) &&
    (value.editId === undefined || isString(value.editId)) &&
    (value.finishedEditOutcomes === undefined || isFinishedEditOutcomes(value.finishedEditOutcomes)) &&
    (value.queueOrder === undefined || (isNumber(value.queueOrder) && Number.isFinite(value.queueOrder))) &&
    (value.status === "queued" ||
      value.status === "starting" ||
      value.status === "running" ||
      value.status === "completed" ||
      value.status === "failed" ||
      value.status === "interrupted" ||
      value.status === "cancelled") &&
    (isString(value.turnId) || value.turnId === null) &&
    (isString(value.error) || value.error === null) &&
    isString(value.createdAt) &&
    (value.steeredAt === undefined || (isString(value.steeredAt) && Number.isFinite(Date.parse(value.steeredAt)))) &&
    (value.joinedAt === undefined || (isString(value.joinedAt) && Number.isFinite(Date.parse(value.joinedAt)))) &&
    (value.takenAt === undefined || (isString(value.takenAt) && Number.isFinite(Date.parse(value.takenAt)))) &&
    (value.startingAt === undefined || (isString(value.startingAt) && Number.isFinite(Date.parse(value.startingAt)))) &&
    (value.waitReminders === undefined ||
      (Array.isArray(value.waitReminders) && value.waitReminders.every(isString))) &&
    (value.waitClosed === undefined || value.waitClosed === true) &&
    (value.planWaits === undefined || value.planWaits === true) &&
    (value.unreadReply === undefined || value.unreadReply === true) &&
    (value.retriedTurn === undefined || isRetriedTurn(value.retriedTurn)) &&
    (value.answered === undefined ||
      (isRecord(value.answered) &&
        isString(value.answered.turnId) &&
        (value.answered.moved === undefined || value.answered.moved === true))) &&
    (value.steerFallback === undefined || isOneOf(QUEUE_STEER_FALLBACKS, value.steerFallback)) &&
    (value.turnStarts === undefined ||
      (isRecord(value.turnStarts) &&
        Object.values(value.turnStarts).every((at) => isString(at) && Number.isFinite(Date.parse(at))))) &&
    validUsageLimitState(value.resumeAfterUsageLimit) &&
    (value.planContinuation === undefined ||
      (isRecord(value.planContinuation) &&
        Array.isArray(value.planContinuation.turnIds) &&
        value.planContinuation.turnIds.every(isString) &&
        (value.planContinuation.queued === undefined || value.planContinuation.queued === true)))
  );
}

function isFinishedEditOutcomes(value: unknown): value is Record<string, StoredFinishedEdit> {
  return (
    isRecord(value) &&
    Object.values(value).every(
      (item) =>
        isRecord(item) &&
        (item.action === "save" || item.action === "cancel") &&
        (item.saveHash === undefined || isString(item.saveHash)),
    )
  );
}

function isStoredReaction(value: unknown): value is StoredReaction {
  return (
    isRecord(value) &&
    isString(value.agentId) &&
    isString(value.messageId) &&
    isMessageReaction(value.emoji) &&
    (value.actor === undefined || isStoredReactionActor(value.actor)) &&
    isString(value.updatedAt)
  );
}

function isStoredReactionActor(value: unknown): value is ConversationReactionActor {
  return (
    isRecord(value) &&
    (value.kind === "user" || (value.kind === "agent" && isString(value.agentId) && value.agentId.length > 0))
  );
}

const EMPTY_REACTIONS_BY_MESSAGE: ReadonlyMap<string, readonly ConversationReaction[]> = new Map();

function reactionActorsEqual(left: ConversationReactionActor, right: ConversationReactionActor): boolean {
  return (
    left.kind === right.kind && (left.kind === "user" || (right.kind === "agent" && left.agentId === right.agentId))
  );
}

function compareReactionActors(left: ConversationReaction, right: ConversationReaction): number {
  if (left.actor.kind !== right.actor.kind) return left.actor.kind === "user" ? -1 : 1;
  if (left.actor.kind === "user" || right.actor.kind === "user") return 0;
  return left.actor.agentId.localeCompare(right.actor.agentId);
}

function queueSaveHash(text: string, keepAttachmentIds: string[], attachmentDraftIds: string[]): string {
  return createHash("sha256")
    .update(JSON.stringify([text, keepAttachmentIds, attachmentDraftIds]))
    .digest("hex");
}

function recordFinishedQueueEdit(delivery: StoredDelivery, editId: string, outcome: StoredFinishedEdit): void {
  delivery.finishedEditOutcomes = { ...(delivery.finishedEditOutcomes ?? {}), [editId]: outcome };
}

function isHiddenTrigger(message: StoredMessage): boolean {
  return message.welcome === true || message.reminder === true || message.takeoverAnswer === true;
}

function isChatMessageFromPerson(message: StoredMessage): boolean {
  return (
    message.sender.kind === "user" &&
    message.welcome !== true &&
    message.reminder !== true &&
    message.channelId === undefined &&
    message.messaging === undefined &&
    message.messagingReturn === undefined
  );
}

const FINAL_RESULT = /^\s*[*_]*Status:?[*_]*:?\s*[*_]*(?:done|blocked)\b/i;

function isAcknowledgement(message: StoredMessage): boolean {
  return message.expectsReply === false && message.attachments.length === 0 && onlyAcknowledgesRequest(message.text);
}

function isPlainHandoff(message: StoredMessage): boolean {
  return (
    message.expectsReply === false &&
    message.replyToMessageId === null &&
    message.senderTaskId === undefined &&
    message.messaging === undefined &&
    message.messagingReturn === undefined &&
    !message.text.endsWith(INTERRUPT_NOTICE_END) &&
    !message.text.endsWith(LIMIT_WAIT_NOTE_END)
  );
}

function isUnreadReply(delivery: StoredDelivery): boolean {
  return delivery.unreadReply === true && delivery.status === "failed";
}

function hasStartedTurn({ turnId, resumeAfterUsageLimit, planContinuation }: StoredDelivery): boolean {
  return turnId !== null || resumeAfterUsageLimit !== undefined || planContinuation !== undefined;
}

function unfinishedLaterTurnNote(reason: string): string {
  return [
    "Status: partial",
    `Result: OpenBot note, not written by this teammate: the teammate sent you an earlier message for this request. Its later turn for the same request did not finish. ${reason}`,
    "Evidence: none",
    "Unblock: If the earlier message does not have the result that you need, ask the teammate for it. Do not send the whole request again.",
  ].join("\n");
}

function stoppedAfterMessageNote(cause: string | null): string {
  return [
    "Status: partial",
    `Result: OpenBot note, not written by this teammate: the teammate sent you a message in the same turn as this request, then its turn stopped before it finished. That message can have the result.${cause === null ? "" : ` Cause of the stop: ${cause}`}`,
    "Evidence: none",
    `Unblock: Read that message first. If it does not have the result that you need, ask the teammate for the rest. Do not send the whole request again${cause === null ? "" : ", also when the cause says so"}.`,
  ].join("\n");
}

function limitWaitNote(request: StoredMessage, { teammateName, providerName, endsAt }: LimitWait): string {
  const reset = endsAt === null ? "" : ` at ${new Date(endsAt).toISOString()}`;
  return [
    `OpenBot note, not written by this teammate: ${teammateName}'s model on ${providerName} reached its usage limit, so your message ${request.id} waits and its work is not finished.`,
    `The work continues by itself when the limit resets${reset}, or when ${teammateName} moves to another account or model.${request.expectsReply === false ? "" : " The result then comes to you."}`,
    `Tell the user that this work waits and why. They can choose another model for ${teammateName}. ${LIMIT_WAIT_NOTE_END}`,
  ].join("\n");
}

function failedHandoffNote(reason: string, temporary: boolean, started: boolean, blocked: boolean): string {
  const check = started ? "Check what the teammate already did, then send" : "Send";
  return [
    "Status: blocked",
    started
      ? `Result: OpenBot note, not written by this teammate: the teammate's turn for your message failed before it finished. Part of the work can be done. ${reason}`
      : `Result: OpenBot note, not written by this teammate: your message did not run, so the teammate did not act on it. ${reason}`,
    "Evidence: none",
    blocked
      ? BLOCKED_REQUEST_UNBLOCK
      : temporary
        ? `Unblock: The failure can be temporary. ${check} the message again one time if the work is still needed. If it fails again, tell the user.`
        : `Unblock: Tell the user. The user must fix the cause. ${check} the message again after that.`,
  ].join("\n");
}

function isAnswer(
  message: StoredMessage,
): message is StoredMessage & { sender: { kind: "agent"; agentId: string }; replyToMessageId: string } {
  return isTeammateReply(message) && message.expectsReply === false;
}

function isTeammateReply(
  message: StoredMessage,
): message is StoredMessage & { sender: { kind: "agent"; agentId: string }; replyToMessageId: string } {
  return message.sender.kind === "agent" && message.replyToMessageId !== null;
}

function answersSameRequest(
  first: StoredMessage & { sender: { kind: "agent"; agentId: string } },
  second: StoredMessage & { sender: { kind: "agent"; agentId: string } },
): boolean {
  return first.sender.agentId === second.sender.agentId && first.replyToMessageId === second.replyToMessageId;
}

function keptDraftExpired(draft: StoredDraft, now: number): boolean {
  return now - Date.parse(draft.createdAt) > KEPT_DRAFT_MAX_AGE_MS;
}

function draftGone(id: string): Error {
  logger.warn("A message used an attachment draft that no longer exists.", { draftId: id });
  return new Error(sourceText("error.backend.attachmentDraftGone"));
}
