import { steerAnswerNoteIds, type TurnTimelineEntry } from "@openbot/contracts/conversation-narration";
import {
  type AgentEvent,
  type AgentTurnCompletedEvent,
  type ChannelMessage,
  type ChannelTask,
  type ConversationMessage,
  type ConversationPageAnchor,
  cloudSpeechModel,
  isAgentAnswer,
  isLocalSpeechLanguage,
  isLocalSpeechModelId,
  isSpeechLanguage,
  LOCAL_SERVER_ID,
  type LocalSpeechLanguage,
  latestTurnAnswer,
  type QueueDelivery,
  type QueueDeliveryStatus,
  type SpeechLanguage,
  type SpeechModelId,
  type SpeechVoice,
} from "@openbot/contracts/ipc";
import { localSpeechLanguageOf, speechLanguageOf, writtenInNorwegian } from "@openbot/contracts/speech-language";
import { speechTextFromMarkdown } from "@openbot/contracts/speech-text";
import type { SpokenReplyEvent } from "@openbot/contracts/team-protocol/spoken-reply-v1";
import type { VoiceCallEnding } from "@openbot/contracts/voice-call-ending";
import { toast } from "@openbot/ui";
import { currentText } from "@openbot/ui/text";
import { desktopAnalytics } from "../../analytics";
import { closeAnswer, type EarlyAnswer, growAnswer, newEarlyAnswer, openingOf, restAfter } from "./early-answer";
import {
  activeLocalSpeechModelId,
  followSpeechModel,
  localSpeechReady,
  speechModelId,
  speechModelMessage,
} from "./speech-model";
import {
  loadRecording,
  pauseSpeech,
  playRecording,
  playSpokenReply,
  prepareFirstPart,
  readAloud,
  recordingSummary,
  releaseSpeech,
  resumeSpeech,
  type SpeechAgent,
  type SpeechSource,
  seekSpeech,
  setUpcomingReading,
  speechReading,
  stopSpeech,
  type UpcomingReading,
  untilSpeechStopsPlaying,
  type VoiceRecordingSummary,
} from "./speech-playback";
import { speechPort } from "./speech-port";
import { loadSpeechSpeed } from "./speech-speed";
import { showReplyKeyNotice, voiceKeyMissing } from "./voice-key-notice";
import { voiceServer, voiceServerLoaded } from "./voice-server";

const DICTATION_LIFETIME_MS = 10 * 60_000;
const LATE_CARD_ANSWER_START_MS = 60_000;
const ANSWER_LOOKUP_LIMIT = 50;

export interface ChannelReplyView {
  messages: readonly ChannelMessage[];
  tasks: readonly ChannelTask[];
}

export interface ThreadReplyView {
  messages: readonly ConversationMessage[];
  activeTurnId: string | null;
  queuedMessageIds: readonly string[];
  idle: boolean;
}

const WORKING_TASK_STATES: ReadonlySet<ChannelTask["state"]> = new Set(["queued", "running", "waiting"]);

const STOPPED_DELIVERY_STATUSES: ReadonlySet<QueueDeliveryStatus> = new Set(["cancelled", "failed", "interrupted"]);

const ENDED_DELIVERY_STATUSES: ReadonlySet<QueueDeliveryStatus> = new Set(["completed", ...STOPPED_DELIVERY_STATUSES]);

const NEXT_RUN_WAIT_MS = 5_000;
const QUEUE_ROW_WAIT_MS = 300;

export type DictatedReplyEnd = "finished" | "failed";

function turnReplyEnd(status: string): DictatedReplyEnd {
  return status === "failed" ? "failed" : "finished";
}

interface DictatedMessage {
  dictatedAt: number;
  language: LocalSpeechLanguage;
  turnId: string | undefined;
  startedTurnId: string | undefined;
  sending: boolean;
  messageId: string | undefined;
  deliveries: readonly QueueDelivery[];
  deliveryTurnId: string | undefined;
  continuedTurnId: string | undefined;
  continuedTurnIds: readonly string[];
  shownTurnId: string | undefined;
  endedTurns: Map<string, AgentTurnCompletedEvent>;
  queued: boolean;
  nextRunTimer: ReturnType<typeof setTimeout> | undefined;
  prepared: UpcomingReading | undefined;
  always: boolean;
  progressUpdate: ((message: ConversationMessage) => boolean) | undefined;
  channel: boolean;
  answersLateCard?: true;
  spokenCardAnswer?: true;
}

interface DictatedSend {
  message: DictatedMessage;
  endedTurnIds: Set<string>;
}

interface AnswerFollow {
  message: DictatedMessage;
  completedTurnIds: string[];
  readTurnIds: Set<string>;
}

interface VoiceTurns {
  message: DictatedMessage;
  ended: Map<string, boolean>;
}

interface UnknownTurn {
  turnId: string;
  message: DictatedMessage;
  followed: boolean;
}

interface LateCardAnswer {
  answeredAt: number;
  cardTurnId: string;
}

type SpeechTrigger = "voice_conversation" | "progress_update" | "dictation" | "read_aloud";

function agentKey(agent: SpeechAgent): string {
  return `${agent.serverId}\n${agent.agentId}\n${agent.taskId ?? ""}`;
}

const dictated = new Map<string, DictatedMessage>();
const dictatedSends = new Map<string, DictatedSend[]>();
const followed = new Map<string, DictatedMessage>();
const answerFollows = new Map<string, AnswerFollow>();
const voiceTurns = new Map<string, VoiceTurns>();
const unknownTurns = new Map<string, UnknownTurn>();
const lateCardAnswers = new Map<string, LateCardAnswer>();
let spoken: SpeechAgent | undefined;
const loading = new Set<SpeechAgent>();
const replying = new Set<SpeechAgent>();
const replyStartListeners = new Set<(agent: SpeechAgent) => void>();
const replyEndListeners = new Set<(agent: SpeechAgent, end: DictatedReplyEnd) => void>();
const drops = new Map<string, number>();
let readings: Promise<void> = Promise.resolve();
let readingsGeneration = 0;
const queuedReplies: QueuedReply[] = [];
const readUpdates = new Map<string, ReadUpdates>();
const voiceLineAgents = new Set<string>();
const earlyTurns = new Map<string, EarlyTurn>();

interface ReadUpdates {
  turnId: string;
  ids: Set<string>;
  skippedIds: Set<string>;
}

interface EarlyTurn {
  agent: SpeechAgent;
  turnId: string;
  message: DictatedMessage;
  answers: EarlyAnswer[];
}

interface WrittenText {
  id: string;
  text: string;
  from: number | undefined;
  isFinal: boolean;
}

interface QueuedReply {
  source: SpeechSource;
  trigger: SpeechTrigger;
  input: UpcomingReading | undefined;
  drop: () => void;
}

type AgentSpeechVoiceLookup = (serverId: string, agentId: string) => SpeechVoice | undefined;

let agentSpeechVoiceLookup: AgentSpeechVoiceLookup | undefined;

export function setAgentSpeechVoices(lookup: AgentSpeechVoiceLookup | undefined): void {
  agentSpeechVoiceLookup = lookup;
}

function agentSpeechVoice(source: SpeechSource): SpeechVoice | undefined {
  return agentSpeechVoiceLookup?.(source.serverId, source.speakerId ?? source.agentId);
}

function afterReadings(read: () => Promise<void>): Promise<void> {
  const own = readingsGeneration;
  const next = readings.then(() => (own === readingsGeneration ? read() : undefined));
  readings = next.catch(() => undefined);
  return next;
}

function readAfterReadings(
  markdown: string,
  source: SpeechSource,
  fallback: LocalSpeechLanguage,
  trigger: SpeechTrigger,
  prepared?: UpcomingReading,
): Promise<void> {
  const waiting = prepared?.growth ? prepared : speechInput(markdown, fallback, agentSpeechVoice(source));
  if (waiting && !waiting.growth) {
    if (trigger === "voice_conversation") waiting.startOfVoiceReply = true;
    if (
      prepared?.first &&
      localSpeechReady() &&
      prepared.text === waiting.text &&
      prepared.language === waiting.language &&
      prepared.voice === waiting.voice
    )
      waiting.first = prepared.first;
  }
  const queued: QueuedReply = { source, trigger, input: waiting, drop: () => undefined };
  const dropped = new Promise<void>((resolve) => {
    queued.drop = resolve;
  });
  queuedReplies.push(queued);
  followNextQueuedReply();
  return afterReadings(async () => {
    await Promise.race([untilSpeechStopsPlaying(), dropped]);
    const index = queuedReplies.indexOf(queued);
    if (index < 0) return;
    queuedReplies.splice(index, 1);
    const read = speak(markdown, source, fallback, trigger, waiting);
    followNextQueuedReply();
    return read;
  });
}

function followNextQueuedReply(): void {
  setUpcomingReading(queuedReplies.find((reply) => reply.input)?.input);
}

function dropQueuedReplies(replies: readonly QueuedReply[]): void {
  for (const reply of replies) {
    queuedReplies.splice(queuedReplies.indexOf(reply), 1);
    reply.drop();
  }
  followNextQueuedReply();
}

function skipWaitingUpdates(
  agent: SpeechAgent,
  read: ReadUpdates,
  isReplaced: (updateId: string) => boolean = () => true,
): void {
  const key = agentKey(agent);
  const waiting = queuedReplies.filter(({ source, trigger }) => {
    if (trigger !== "progress_update" || !source.messageId || agentKey(source) !== key) return false;
    return read.ids.has(source.messageId) && isReplaced(source.messageId);
  });
  if (waiting.length === 0) return;
  for (const { source } of waiting) if (source.messageId) read.skippedIds.add(source.messageId);
  dropQueuedReplies(waiting);
}

function isSpoken(agent: SpeechAgent): boolean {
  return spoken !== undefined && agentKey(spoken) === agentKey(agent);
}

function stopRepliesOf(agent: SpeechAgent): void {
  const key = agentKey(agent);
  dropQueuedReplies(queuedReplies.filter((reply) => agentKey(reply.source) === key));
  if (!isSpoken(agent)) return;
  for (const item of loading) if (agentKey(item) === key) loading.delete(item);
  spoken = undefined;
  stopSpeech();
}

export function noteDictatedMessage(
  agent: SpeechAgent,
  transcript: string,
  options?: {
    always?: boolean;
    progressUpdate?: (message: ConversationMessage) => boolean;
    channel?: boolean;
  },
): void {
  const key = agentKey(agent);
  followed.delete(key);
  answerFollows.delete(key);
  lateCardAnswers.delete(key);
  dictated.set(key, {
    dictatedAt: Date.now(),
    language: (() => {
      const localModelId = activeLocalSpeechModelId();
      if (localModelId && !voiceServer()?.routes.speech)
        return localSpeechLanguageOf(transcript, "en", localModelId) ?? "en";
      return speechLanguageOf(transcript, "en") ?? "en";
    })(),
    turnId: undefined,
    startedTurnId: undefined,
    sending: false,
    messageId: undefined,
    deliveries: [],
    deliveryTurnId: undefined,
    continuedTurnId: undefined,
    continuedTurnIds: [],
    shownTurnId: undefined,
    endedTurns: new Map(),
    queued: false,
    nextRunTimer: undefined,
    prepared: undefined,
    always: options?.always ?? false,
    progressUpdate: options?.progressUpdate,
    channel: options?.channel ?? false,
  });
  followSpeechModel();
  void warmSpeech(options?.always ?? false);
}

async function warmSpeech(always: boolean): Promise<void> {
  const voice = speechPort().voice;
  try {
    if (!always && !(await voice.getSpeechSettings()).readReplies) return;
    await voice.warmSpeech();
  } catch {}
}

export function claimDictatedSend(agent: SpeechAgent): ((messageId: string) => void) | undefined {
  const key = agentKey(agent);
  const message = dictated.get(key);
  if (!message || message.sending) return undefined;
  message.sending = true;
  if (message.channel) endChannelReplyAfterLifetime(agent, message);
  else dictatedSends.set(key, [...(dictatedSends.get(key) ?? []), { message, endedTurnIds: new Set() }]);
  return (messageId) => {
    message.messageId = messageId;
    if (dictated.get(key) === message) followDelivery(agent, message);
  };
}

function endChannelReplyAfterLifetime(channel: SpeechAgent, message: DictatedMessage): void {
  const key = agentKey(channel);
  setTimeout(
    () => {
      if (dictated.get(key) !== message) return;
      dictated.delete(key);
      endAfterReadings(channel);
    },
    Math.max(0, message.dictatedAt + DICTATION_LIFETIME_MS - Date.now()),
  );
}

function endAfterReadings(agent: SpeechAgent, end: DictatedReplyEnd = "finished"): void {
  void afterReadings(async () => {}).finally(replyEndedUnlessDropped(agent, end));
}

export function followDictatedChannelReply(channel: SpeechAgent, view: ChannelReplyView): void {
  const key = agentKey(channel);
  const message = dictated.get(key);
  if (!message?.channel || !message.messageId) return;
  const sent = view.messages.find((entry) => entry.id === message.messageId);
  const taskId = sent?.taskId;
  if (!sent || !taskId) return;
  const task = view.tasks.find((entry) => entry.id === taskId);
  if (!task || WORKING_TASK_STATES.has(task.state)) return;
  const answer = view.messages.findLast(
    (entry) =>
      entry.sequence > sent.sequence &&
      entry.taskId === taskId &&
      !entry.superseded &&
      entry.author.kind === "agent" &&
      isAgentAnswer(entry.message),
  );
  dictated.delete(key);
  if (answer?.message.status === "completed") void readChannelReply(channel, answer, message);
  else endAfterReadings(channel, task.state === "failed" ? "failed" : "finished");
}

export function followDictatedThreadReply(thread: SpeechAgent, view: ThreadReplyView): void {
  const key = agentKey(thread);
  const message = dictated.get(key);
  if (!message?.messageId) return;
  const index = view.messages.findIndex((entry) => entry.id === message.messageId);
  const sent = view.messages[index];
  if (!sent) {
    if (view.queuedMessageIds.includes(message.messageId)) message.queued = true;
    else if (message.queued && view.idle) {
      dictated.delete(key);
      endAfterReadings(thread);
    }
    return;
  }
  const turnId = sent.turnId;
  message.queued = false;
  message.turnId = turnId;
  prepareReplyAndReadUpdates(view.messages, thread);
  const status = sent.delivery?.status;
  if (!status || !ENDED_DELIVERY_STATUSES.has(status) || (turnId && view.activeTurnId === turnId)) return;
  dictated.delete(key);
  if (turnId) noteSendTurnEnd(key, turnId);
  if (status !== "completed" || !turnId) {
    endAfterReadings(thread, turnReplyEnd(status));
    return;
  }
  const later = view.messages.slice(index + 1);
  const next = later.findIndex((entry) => entry.author === "user" && entry.turnId !== turnId);
  const answer = later.slice(0, next < 0 ? undefined : next).findLast(isAgentAnswer);
  void readReply(thread, turnId, message, async () => answer);
}

function deliveryOf(message: DictatedMessage): QueueDelivery | undefined {
  return message.deliveries.find((delivery) => delivery.id === message.messageId);
}

function followDelivery(agent: SpeechAgent, message: DictatedMessage): void {
  const delivery = deliveryOf(message);
  if (!delivery && !message.queued) return;
  const status = delivery?.status ?? "cancelled";
  message.queued = status === "queued";
  if (delivery?.turnId) {
    message.deliveryTurnId = delivery.turnId;
    if (delivery.turnId === message.startedTurnId) message.turnId = delivery.turnId;
    else if (joinsTurn(message, delivery.turnId, status)) {
      joinTurn(agent, message, delivery.turnId);
      return;
    }
  }
  if (message.turnId && message.turnId === message.deliveryTurnId) return;
  const stopped = STOPPED_DELIVERY_STATUSES.has(status);
  if (!stopped && !message.queued) return;
  message.turnId = undefined;
  message.prepared = undefined;
  if (!stopped) return;
  dictated.delete(agentKey(agent));
  endAfterReadings(agent, turnReplyEnd(status));
}

function waitForNextRun(agent: SpeechAgent, message: DictatedMessage): void {
  const key = agentKey(agent);
  if (message.turnId) message.continuedTurnIds = [...message.continuedTurnIds, message.turnId];
  message.turnId = undefined;
  message.startedTurnId = undefined;
  message.prepared = undefined;
  followDelivery(agent, message);
  clearTimeout(message.nextRunTimer);
  message.nextRunTimer = setTimeout(() => {
    if (dictated.get(key) !== message || message.turnId) return;
    dictated.delete(key);
    endAfterReadings(agent);
  }, NEXT_RUN_WAIT_MS);
}

function joinsTurn(message: DictatedMessage, turnId: string, status: QueueDeliveryStatus): boolean {
  if (message.channel || (status !== "running" && status !== "completed")) return false;
  if (message.turnId && (message.turnId === turnId || message.turnId === message.startedTurnId)) return false;
  return !message.continuedTurnIds.includes(turnId) && waitsForTurn(message, turnId);
}

function joinTurn(agent: SpeechAgent, message: DictatedMessage, turnId: string): void {
  const key = agentKey(agent);
  message.turnId = turnId;
  message.prepared = undefined;
  noteVoiceTurn(key, message, turnId);
  const ended = message.endedTurns.get(turnId);
  if (!ended) return;
  noteVoiceTurnEnd(key, turnId);
  endDictatedTurn(agent, message, ended);
}

function waitsForTurn(message: DictatedMessage, turnId: string): boolean {
  const delivery = deliveryOf(message);
  const answeredElsewhere =
    delivery?.status === "completed" && delivery.turnId !== turnId && delivery.turnId !== message.continuedTurnId;
  if (answeredElsewhere) return false;
  if (message.spokenCardAnswer && !message.continuedTurnId)
    return Date.now() - message.dictatedAt <= LATE_CARD_ANSWER_START_MS;
  return message.always || Date.now() - message.dictatedAt <= DICTATION_LIFETIME_MS;
}

export function forgetDictatedMessage(agent: SpeechAgent): void {
  const key = agentKey(agent);
  const message = dictated.get(key);
  if (!message?.turnId && !message?.spokenCardAnswer) dictated.delete(key);
}

export function dropDictatedReply(agent: SpeechAgent): void {
  const key = agentKey(agent);
  drops.set(key, (drops.get(key) ?? 0) + 1);
  releaseSpeech(agent, false);
  dictated.delete(key);
  dictatedSends.delete(key);
  unknownTurns.delete(key);
  followed.delete(key);
  answerFollows.delete(key);
  lateCardAnswers.delete(key);
  for (const item of loading) if (agentKey(item) === key) loading.delete(item);
  stopRepliesOf(agent);
}

export function forgetVoiceTurns(agent: SpeechAgent): void {
  voiceTurns.delete(agentKey(agent));
}

function noteVoiceTurn(key: string, message: DictatedMessage, turnId: string): void {
  if (!message.always || message.channel) return;
  const turns = voiceTurns.get(key) ?? { message, ended: new Map<string, boolean>() };
  turns.message = message;
  turns.ended.set(turnId, false);
  voiceTurns.set(key, turns);
}

function noteVoiceTurnEnd(key: string, turnId: string): void {
  const turns = voiceTurns.get(key);
  if (turns?.ended.has(turnId)) turns.ended.set(turnId, true);
}

function skipWaitingReadings(): void {
  readingsGeneration += 1;
  dropQueuedReplies([...queuedReplies]);
}

export function stopSpokenReply(): void {
  skipWaitingReadings();
  loading.clear();
  for (const agent of spoken ? [...replying, spoken] : replying) answerFollows.delete(agentKey(agent));
  spoken = undefined;
  stopSpeech();
}

export function onDictatedReplyStart(listener: (agent: SpeechAgent) => void): () => void {
  replyStartListeners.add(listener);
  return () => replyStartListeners.delete(listener);
}

export function onDictatedReplyEnd(listener: (agent: SpeechAgent, end: DictatedReplyEnd) => void): () => void {
  replyEndListeners.add(listener);
  return () => replyEndListeners.delete(listener);
}

function replyEnded(agent: SpeechAgent, end: DictatedReplyEnd = "finished"): void {
  for (const listener of replyEndListeners) listener(agent, end);
}

function replyEndedUnlessDropped(agent: SpeechAgent, end: DictatedReplyEnd = "finished"): () => void {
  const key = agentKey(agent);
  const before = drops.get(key);
  return () => {
    if (drops.get(key) === before) replyEnded(agent, end);
  };
}

export function readSpokenReply(serverId: string, event: SpokenReplyEvent): void {
  const id = `part-${event.part}`;
  const early = hearWriting(serverId, event.agentId, event.turnId, {
    id,
    text: event.text,
    from: event.offset,
    isFinal: false,
  });
  if (early && event.ended) closeEarlyAnswer(early);
}

export function readAnswerDelta(
  { agentId, turnId, messageId, delta, itemType }: Extract<AgentEvent, { type: "conversation-delta" }>,
  serverId: string,
): void {
  if (itemType !== undefined && itemType !== "final_answer") return;
  hearWriting(serverId, agentId, turnId, {
    id: messageId,
    text: delta,
    from: undefined,
    isFinal: itemType === "final_answer",
  });
}

function hearWriting(serverId: string, agentId: string, turnId: string, written: WrittenText): EarlyAnswer | undefined {
  const turn = earlyTurnOf(serverId, agentId, turnId);
  if (!turn) return undefined;
  let early = turn.answers.find(({ id }) => id === written.id);
  if (!early) {
    for (const answer of turn.answers) closeEarlyAnswer(answer);
    early = newEarlyAnswer(written.id);
    turn.answers.push(early);
  }
  if (written.from !== undefined && written.from > early.text.length) early.unusable = true;
  early.text = early.text.slice(0, written.from) + written.text;
  early.isFinal ||= written.isFinal;
  if (early.growth) {
    if (!early.stopped && !early.growth.closed) growAnswer(early);
  } else startEarlyAnswer(turn, early);
  return early;
}

function earlyTurnOf(serverId: string, agentId: string, turnId: string): EarlyTurn | undefined {
  for (const turn of earlyTurns.values())
    if (turn.turnId === turnId && turn.agent.serverId === serverId && turn.agent.agentId === agentId) return turn;
  for (const [key, message] of dictated) {
    if (message.turnId !== turnId || message.startedTurnId !== turnId) continue;
    if (!message.always || message.channel || voiceLineAgents.has(key)) continue;
    const [ownServer, ownAgent, taskId] = key.split("\n");
    if (ownServer !== serverId || ownAgent !== agentId) continue;
    const agent = { serverId, agentId, ...(taskId ? { taskId } : {}) };
    const turn = { agent, turnId, message, answers: [] };
    earlyTurns.set(key, turn);
    return turn;
  }
  return undefined;
}

function startEarlyAnswer(turn: EarlyTurn, early: EarlyAnswer): void {
  const key = agentKey(turn.agent);
  const { message } = turn;
  if (dictated.get(key) !== message || message.turnId !== turn.turnId || message.shownTurnId === turn.turnId) return;
  const opening = openingOf(early);
  if (opening === undefined) return;
  const source = { ...turn.agent, messageId: null };
  const input = speechInput(opening, message.language, agentSpeechVoice(source));
  if (!input) return;
  const growth = { added: [], closed: false, messageId: null };
  early.taken = opening;
  early.growth = growth;
  input.growth = growth;
  input.startOfVoiceReply = true;
  skipWaitingUpdates(turn.agent, readUpdatesOf(key, turn.turnId));
  const read = readAfterReadings(opening, source, message.language, "voice_conversation", input);
  void read.finally(() => {
    early.stopped = !early.growth?.closed;
  });
}

function closeEarlyAnswer(early: EarlyAnswer): void {
  if (!early.growth || early.growth.closed) return;
  const rest = early.text.startsWith(early.taken) ? early.text.slice(early.taken.length) : "";
  closeAnswer(early, rest);
}

function finishEarlyAnswer(
  agent: SpeechAgent,
  turnId: string,
  message: DictatedMessage,
  { id, text }: ConversationMessage,
): boolean {
  const turn = earlyTurns.get(agentKey(agent));
  if (turn?.turnId !== turnId) return false;
  for (const early of turn.answers) {
    if (!early.growth || (early.stopped && turn.message !== message)) continue;
    const rest = restAfter(early, text);
    if (rest === undefined) continue;
    early.growth.messageId = id;
    if (early.growth.closed) {
      early.taken = text;
      early.growth.changed?.();
      if (!early.stopped && speechTextFromMarkdown(rest))
        void readAfterReadings(rest, { ...agent, messageId: id }, message.language, "voice_conversation");
    } else {
      closeAnswer(early, rest);
      early.taken = text;
    }
    return true;
  }
  return false;
}

function closeEarlyTurn(turnId: string): void {
  for (const turn of earlyTurns.values())
    if (turn.turnId === turnId) for (const early of turn.answers) if (early.growth) closeAnswer(early);
}

export function readDictatedReplies(
  event: AgentEvent,
  serverId: string,
  isMainThread: (agentId: string, threadId: string) => boolean,
): void {
  if (event.type === "conversation") {
    prepareReplyAndReadUpdates(event.snapshot.messages, { serverId, agentId: event.snapshot.agentId });
    return;
  }
  if (event.type === "conversation-page") {
    prepareReplyAndReadUpdates(event.page.messages, { serverId, agentId: event.page.agentId });
    return;
  }
  if (event.type === "queue-changed") {
    const agent = { serverId, agentId: event.snapshot.agentId };
    const key = agentKey(agent);
    const call = voiceTurns.get(key);
    if (call) call.message.deliveries = event.snapshot.deliveries;
    settleUnknownTurn(agent, event.snapshot.deliveries);
    const message = dictated.get(key);
    if (!message) return;
    message.deliveries = event.snapshot.deliveries;
    followDelivery(agent, message);
    void readShownAnswer(agent, message);
    return;
  }
  if (event.type === "browser-takeover-requested") {
    forgetReopenedCardAnswer({ serverId, agentId: event.request.agentId }, event.request.turnId);
    return;
  }
  if (event.type !== "turn-started" && event.type !== "turn-completed") return;
  const agent = { serverId, agentId: event.agentId };
  const key = agentKey(agent);
  if (event.type === "turn-started") {
    const followsMessage = followed.has(key);
    if (isMainThread(event.agentId, event.threadId)) {
      if (event.origin === "unknown") followTurn(key, event.turnId);
      else if (event.origin === "user") followLateCardAnswer(key, event.turnId);
    }
    if (event.origin === "routine" || event.origin === "agent" || event.origin === "unknown") return;
    if (isMainThread(event.agentId, event.threadId) && !voiceLineAgents.has(key))
      stopForUserTurn(agent, event.turnId, followsMessage);
    const message = dictated.get(key);
    if (!message || (message.turnId && message.turnId !== event.turnId)) return;
    clearTimeout(message.nextRunTimer);
    if (waitsForTurn(message, event.turnId)) {
      message.startedTurnId = event.turnId;
      message.turnId = event.turnId;
      noteVoiceTurn(key, message, event.turnId);
    } else {
      dictated.delete(key);
      replyEnded(agent);
    }
    return;
  }
  closeEarlyTurn(event.turnId);
  if (unknownTurns.get(key)?.turnId === event.turnId) unknownTurns.delete(key);
  noteVoiceTurnEnd(key, event.turnId);
  noteSendTurnEnd(key, event.turnId);
  if (readFollowedTurn(agent, event)) return;
  const message = dictated.get(key);
  if (message?.turnId === event.turnId) {
    endDictatedTurn(agent, message, event);
    return;
  }
  if (!isMainThread(event.agentId, event.threadId)) return;
  const read = readCallAnswer(agent, event);
  if (!read) readAnsweringTurn(agent, event);
  if (message && !message.turnId) message.endedTurns.set(event.turnId, read ? { ...event, quiet: true } : event);
}

function stopForUserTurn(agent: SpeechAgent, turnId: string, followsMessage: boolean): void {
  const key = agentKey(agent);
  unknownTurns.delete(key);
  const message = voiceTurns.get(key)?.message;
  const answersLateCard = followed.get(key)?.turnId === turnId;
  if (!message?.shownTurnId || answersLateCard || (dictated.get(key) ?? message) !== message) {
    stopRepliesOf(agent);
    return;
  }
  const unknown = { turnId, message, followed: followsMessage };
  unknownTurns.set(key, unknown);
  settleUnknownTurn(agent, message.deliveries, agent.serverId === LOCAL_SERVER_ID);
  if (unknownTurns.get(key) === unknown) setTimeout(() => void readQueueOfTurn(agent, unknown), QUEUE_ROW_WAIT_MS);
}

async function readQueueOfTurn(agent: SpeechAgent, unknown: UnknownTurn): Promise<void> {
  const isOpen = () => unknownTurns.get(agentKey(agent)) === unknown;
  if (!isOpen()) return;
  const queue = await speechPort()
    .agent.listQueue(agent.agentId, agent.serverId)
    .catch(() => undefined);
  if (isOpen()) settleUnknownTurn(agent, queue?.deliveries ?? [], true);
}

function settleUnknownTurn(agent: SpeechAgent, deliveries: readonly QueueDelivery[], isCurrent = false): void {
  const key = agentKey(agent);
  const unknown = unknownTurns.get(key);
  if (!unknown) return;
  const { turnId, message, followed: followsMessage } = unknown;
  const row = deliveries.find(({ id }) => id === message.messageId);
  if (row?.status === "queued" || row?.status === "starting") return;
  if (!isCurrent && !deliveries.some((delivery) => delivery.turnId === turnId)) return;
  unknownTurns.delete(key);
  if (row?.turnId !== turnId) stopRepliesOf(agent);
  else if (followsMessage && !dictated.has(key)) followContinuedTurn(agent, message, turnId);
}

function followContinuedTurn(agent: SpeechAgent, message: DictatedMessage, turnId: string): void {
  const key = agentKey(agent);
  message.turnId = turnId;
  message.startedTurnId = turnId;
  message.prepared = undefined;
  dictated.set(key, message);
  noteVoiceTurn(key, message, turnId);
  for (const listener of replyStartListeners) listener(agent);
}

async function readShownAnswer(agent: SpeechAgent, message: DictatedMessage): Promise<void> {
  const key = agentKey(agent);
  const { turnId } = message;
  const delivery = deliveryOf(message);
  if (!message.always || message.channel || !turnId || message.shownTurnId === turnId) return;
  if (delivery?.status !== "completed" || delivery.turnId !== turnId) return;
  message.shownTurnId = turnId;
  const answer = await loadTurnAnswer(agent, turnId).catch(() => undefined);
  if (dictated.get(key) !== message || message.turnId !== turnId || answer?.status !== "completed") return;
  if (!speechTextFromMarkdown(answer.text)) return;
  const read = readUpdatesOf(key, turnId);
  skipWaitingUpdates(agent, read);
  if (read.ids.has(answer.id) && !read.skippedIds.has(answer.id)) return;
  if (finishEarlyAnswer(agent, turnId, message, answer)) {
    read.ids.add(answer.id);
    return;
  }
  read.ids.add(answer.id);
  read.skippedIds.delete(answer.id);
  const source = { ...agent, messageId: answer.id };
  await readAfterReadings(answer.text, source, message.language, "voice_conversation", message.prepared);
}

function noteSendTurnEnd(key: string, turnId: string): void {
  for (const { endedTurnIds } of dictatedSends.get(key) ?? []) endedTurnIds.add(turnId);
}

function endDictatedTurn(agent: SpeechAgent, message: DictatedMessage, event: AgentTurnCompletedEvent): void {
  const key = agentKey(agent);
  if (event.continues && (event.status === "completed" || message.spokenCardAnswer)) {
    message.continuedTurnId = event.turnId;
    message.continuedTurnIds = [...message.continuedTurnIds, event.turnId];
    message.turnId = undefined;
    message.startedTurnId = undefined;
    message.prepared = undefined;
    return;
  }
  if (event.status === "interrupted" && !message.channel) {
    waitForNextRun(agent, message);
    return;
  }
  dictated.delete(key);
  if (event.status === "completed" && !message.channel) {
    const next = { ...message, turnId: undefined, prepared: undefined };
    if (message.always) followed.set(key, next);
    else
      answerFollows.set(key, {
        message: next,
        completedTurnIds: [...message.continuedTurnIds, event.turnId],
        readTurnIds: new Set([event.turnId]),
      });
  }
  if (event.status === "completed" && !event.quiet) void readReply(agent, event.turnId, message);
  else endAfterReadings(agent, turnReplyEnd(event.status));
}

function readCallAnswer(agent: SpeechAgent, event: AgentTurnCompletedEvent): boolean {
  const call = voiceTurns.get(agentKey(agent));
  if (!call || event.status !== "completed" || !event.answersUser || event.quiet || event.continues) return false;
  if (call.message.shownTurnId === event.turnId) return false;
  for (const listener of replyStartListeners) listener(agent);
  void readReply(agent, event.turnId, { ...call.message, prepared: undefined });
  return true;
}

function readAnsweringTurn(agent: SpeechAgent, event: AgentTurnCompletedEvent): void {
  const key = agentKey(agent);
  const follow = answerFollows.get(key);
  if (!follow) return;
  follow.completedTurnIds.push(event.turnId);
  if (event.status !== "completed" || !event.answersUser || event.quiet || event.continues) return;
  if (Date.now() - follow.message.dictatedAt > DICTATION_LIFETIME_MS) {
    answerFollows.delete(key);
    return;
  }
  if (follow.readTurnIds.has(event.turnId)) return;
  follow.readTurnIds.add(event.turnId);
  for (const listener of replyStartListeners) listener(agent);
  void readReply(agent, event.turnId, follow.message, () => loadLateAnswer(agent, event.turnId, follow));
}

async function loadLateAnswer(
  agent: SpeechAgent,
  answerTurnId: string,
  { message, completedTurnIds }: AnswerFollow,
): Promise<ConversationMessage | undefined> {
  const [latest, { deliveries }] = await Promise.all([
    loadMessages(agent),
    speechPort().agent.listQueue(agent.agentId, agent.serverId),
  ]);
  const dictation = deliveries.find(({ id }) => id === message.messageId);
  const newerUserTurn = deliveries.some(
    ({ sender, turnId }) =>
      sender.kind === "user" && turnId && turnId !== dictation?.turnId && completedTurnIds.includes(turnId),
  );
  if (!dictation || newerUserTurn) return undefined;
  let messages = latest;
  const chain = new Set([answerTurnId]);
  for (const partId of chain) {
    const index = completedTurnIds.indexOf(partId);
    const laterIds = index < 0 ? [partId] : completedTurnIds.slice(index);
    const lastPartId = laterIds.find((id) => deliveries.some(({ turnId }) => turnId === id));
    for (const { id, turnId, sender, replyToMessageId } of deliveries) {
      if (!lastPartId || turnId !== lastPartId) continue;
      if (id === dictation.id) return latestTurnAnswer(latest, answerTurnId);
      if (sender.kind !== "agent" || !replyToMessageId) continue;
      const messageId = `outbox-${replyToMessageId}`;
      if (!messages.some((sent) => sent.id === messageId))
        messages = [...messages, ...(await loadMessages(agent, { type: "around", messageId }))];
      const requestTurnId = messages.find((sent) => sent.id === messageId)?.turnId;
      if (requestTurnId) chain.add(requestTurnId);
    }
  }
  return undefined;
}

function followTurn(key: string, turnId: string): void {
  const message = followed.get(key);
  if (!message || message.turnId) return;
  if (Date.now() - message.dictatedAt > DICTATION_LIFETIME_MS) followed.delete(key);
  else {
    message.turnId = turnId;
    noteVoiceTurn(key, message, turnId);
  }
}

function followLateCardAnswer(key: string, turnId: string): void {
  const answer = lateCardAnswers.get(key);
  const turns = voiceTurns.get(key);
  followed.delete(key);
  lateCardAnswers.delete(key);
  if (!answer || !turns || Date.now() - answer.answeredAt > LATE_CARD_ANSWER_START_MS) return;
  const message: DictatedMessage = {
    ...turns.message,
    dictatedAt: Date.now(),
    prepared: undefined,
    turnId,
    answersLateCard: true,
  };
  followed.set(key, message);
  noteVoiceTurn(key, message, turnId);
}

function forgetReopenedCardAnswer(agent: SpeechAgent, cardTurnId: string): void {
  const key = agentKey(agent);
  if (lateCardAnswers.get(key)?.cardTurnId === cardTurnId) lateCardAnswers.delete(key);
}

export function noteLateCardAnswer(agent: SpeechAgent, cardTurnId: string): () => void {
  const key = agentKey(agent);
  if (!voiceTurns.get(key)?.ended.get(cardTurnId) || followed.get(key)?.turnId) return () => {};
  const message = dictated.get(key);
  if (message) return waitForSpokenCardAnswer(agent, message);
  const answer = { answeredAt: Date.now(), cardTurnId };
  lateCardAnswers.set(key, answer);
  return () => {
    if (lateCardAnswers.get(key) === answer) lateCardAnswers.delete(key);
  };
}

function waitForSpokenCardAnswer(agent: SpeechAgent, message: DictatedMessage): () => void {
  if (!message.always || message.sending || message.turnId) return () => {};
  const key = agentKey(agent);
  message.spokenCardAnswer = true;
  return () => {
    if (dictated.get(key) !== message || message.turnId) return;
    dictated.delete(key);
    endAfterReadings(agent);
  };
}

export async function answerLateCard<T>(agent: SpeechAgent, cardTurnId: string, answer: () => Promise<T>): Promise<T> {
  const forget = noteLateCardAnswer(agent, cardTurnId);
  try {
    return await answer();
  } catch (error) {
    forget();
    throw error;
  }
}

function readFollowedTurn(agent: SpeechAgent, event: AgentTurnCompletedEvent): boolean {
  const key = agentKey(agent);
  const message = followed.get(key);
  if (!message?.turnId || message.turnId !== event.turnId) return false;
  message.turnId = undefined;
  if (event.continues && message.answersLateCard) {
    lateCardAnswers.set(key, { answeredAt: Date.now(), cardTurnId: event.turnId });
    return true;
  }
  if (event.status === "failed") {
    followed.delete(key);
    for (const listener of replyStartListeners) listener(agent);
    endAfterReadings(agent, "failed");
  } else if (event.status !== "completed") followed.delete(key);
  else if (!event.quiet && !event.continues) {
    followed.delete(key);
    for (const listener of replyStartListeners) listener(agent);
    void readReply(agent, event.turnId, message);
  }
  return true;
}

function readUpdatesOf(key: string, turnId: string): ReadUpdates {
  const current = readUpdates.get(key);
  if (current?.turnId === turnId) return current;
  const read = { turnId, ids: new Set<string>(), skippedIds: new Set<string>() };
  readUpdates.set(key, read);
  return read;
}

function readSteerAnswers(messages: readonly ConversationMessage[], agent: SpeechAgent): void {
  const key = agentKey(agent);
  const sends = dictatedSends.get(key);
  if (!sends) return;
  const left = sends.filter(({ message, endedTurnIds }) => {
    if (!message.always && Date.now() - message.dictatedAt > DICTATION_LIFETIME_MS) return false;
    const sent = messages.find((entry) => entry.id === message.messageId);
    if (!sent?.turnId) return true;
    if (endedTurnIds.has(sent.turnId) || !joinedRunningTurn(messages, sent)) return false;
    const answer = steerAnswer(messages, sent, sent.turnId);
    if (!answer) return true;
    const read = readUpdatesOf(key, sent.turnId);
    if (!read.ids.has(answer.id)) {
      read.ids.add(answer.id);
      void readSteerAnswer(agent, answer, message);
    }
    return false;
  });
  if (left.length > 0) dictatedSends.set(key, left);
  else dictatedSends.delete(key);
}

function joinedRunningTurn(messages: readonly ConversationMessage[], sent: ConversationMessage): boolean {
  if (sent.steered) return true;
  const inputs = messages.filter(
    ({ turnId, author }) => turnId === sent.turnId && (author === "user" || author === "agent"),
  );
  const startedAt = inputs.find((input) => input.turnStartedAt)?.turnStartedAt ?? inputs[0]?.createdAt;
  return startedAt !== undefined && sent.createdAt > startedAt;
}

function steerAnswer(
  messages: readonly ConversationMessage[],
  sent: ConversationMessage,
  turnId: string,
): ConversationMessage | undefined {
  const entries: TurnTimelineEntry[] = [
    {
      kind: "input",
      turnId,
      id: sent.id,
      createdAt: sent.createdAt,
      turnStartedAt: undefined,
      steered: true,
      fromPerson: true,
    },
  ];
  for (const entry of messages) {
    if (entry.turnId !== turnId || entry.author !== "assistant") continue;
    if (entry.itemType !== "commentary" && !isAgentAnswer(entry)) continue;
    const { id, text, createdAt, status } = entry;
    entries.push({ kind: "note", turnId, id, text, createdAt, streaming: status === "streaming" });
  }
  const answers = steerAnswerNoteIds(entries);
  const answer = messages.find((entry) => answers.has(entry.id));
  return answer?.status === "completed" && answer !== latestTurnAnswer(messages, turnId) ? answer : undefined;
}

async function readSteerAnswer(
  agent: SpeechAgent,
  answer: ConversationMessage,
  message: DictatedMessage,
): Promise<void> {
  const own = { ...agent };
  const trigger = message.always ? "voice_conversation" : "dictation";
  loading.add(own);
  try {
    if (!message.always && !(await speechPort().voice.getSpeechSettings()).readReplies) return;
    if (!loading.has(own)) return;
    loading.delete(own);
    await readAfterReadings(answer.text, { ...agent, messageId: answer.id }, message.language, trigger);
  } catch (error) {
    if (!loading.has(own)) return;
    desktopAnalytics.track("speech_reply", { trigger, result: "failed", failure_code: "load_failed" });
    reportReadFailure(error);
  } finally {
    loading.delete(own);
  }
}

function joinedAt(messages: readonly ConversationMessage[], message: DictatedMessage): string {
  const sent = messages.find((entry) => entry.id === message.messageId);
  if (sent) return joinedRunningTurn(messages, sent) ? sent.createdAt : "";
  return message.turnId === message.startedTurnId ? "" : new Date(message.dictatedAt).toISOString();
}

function hearWrittenSoFar(
  agent: SpeechAgent,
  turnId: string,
  id: string,
  text: string,
  itemType: string | undefined,
): void {
  const known = earlyTurns.get(agentKey(agent))?.answers.find((answer) => answer.id === id);
  if (known?.text.startsWith(text) || (itemType !== undefined && itemType !== "final_answer")) return;
  hearWriting(agent.serverId, agent.agentId, turnId, { id, text, from: 0, isFinal: itemType === "final_answer" });
}

function prepareReplyAndReadUpdates(messages: readonly ConversationMessage[], agent: SpeechAgent): void {
  readSteerAnswers(messages, agent);
  const key = agentKey(agent);
  const message = dictated.get(key);
  const progressUpdate = message?.progressUpdate;
  const turnId = message?.turnId;
  if (!message || !turnId) return;
  const latest = latestTurnAnswer(messages, turnId);
  const answer = latest?.status === "completed" && latest.itemType === "final_answer" ? latest : undefined;
  for (const { id, turnId: writtenIn, author, status, itemType, text } of messages)
    if (writtenIn === turnId && author === "assistant" && status === "streaming" && itemType !== "commentary")
      hearWrittenSoFar(agent, turnId, id, text, itemType);
  const read = readUpdatesOf(key, turnId);
  if (answer && !read.ids.has(answer.id) && finishEarlyAnswer(agent, turnId, message, answer)) read.ids.add(answer.id);
  if (
    answer &&
    !read.ids.has(answer.id) &&
    message.always &&
    !message.channel &&
    !message.prepared &&
    localSpeechReady()
  ) {
    const input = speechInput(answer.text, message.language, agentSpeechVoice({ ...agent, messageId: answer.id }));
    if (input) {
      input.startOfVoiceReply = true;
      prepareFirstPart(input, true);
      message.prepared = input;
    }
  }
  if (!progressUpdate) return;
  const notesFrom = joinedAt(messages, message);
  const answerIndex = answer && speechTextFromMarkdown(answer.text) ? messages.indexOf(answer) : -1;
  if (answerIndex >= 0)
    skipWaitingUpdates(agent, read, (id) => messages.findIndex((entry) => entry.id === id) < answerIndex);
  for (const [index, update] of messages.entries()) {
    if (
      update.turnId !== turnId ||
      update.author !== "assistant" ||
      update.itemType !== "commentary" ||
      update.status !== "completed" ||
      read.ids.has(update.id) ||
      update.createdAt < notesFrom ||
      !progressUpdate(update)
    )
      continue;
    if (finishEarlyAnswer(agent, turnId, message, update)) {
      read.ids.add(update.id);
      continue;
    }
    if (speechTextFromMarkdown(update.text)) skipWaitingUpdates(agent, read);
    read.ids.add(update.id);
    if (index < answerIndex) {
      read.skippedIds.add(update.id);
      continue;
    }
    const source = { ...agent, messageId: update.id };
    void readAfterReadings(update.text, source, message.language, "progress_update");
  }
}

async function loadMessages(
  agent: SpeechAgent,
  anchor: ConversationPageAnchor = { type: "latest" },
): Promise<readonly ConversationMessage[]> {
  const page = await speechPort().agent.readConversationPage(
    { agentId: agent.agentId, anchor, limit: ANSWER_LOOKUP_LIMIT },
    agent.serverId,
  );
  return page.messages;
}

async function loadTurnAnswer(agent: SpeechAgent, turnId: string): Promise<ConversationMessage | undefined> {
  return latestTurnAnswer(await loadMessages(agent), turnId);
}

async function readReply(
  agent: SpeechAgent,
  turnId: string,
  message: DictatedMessage,
  loadAnswer = () => loadTurnAnswer(agent, turnId),
): Promise<void> {
  const own = { ...agent };
  const ended = replyEndedUnlessDropped(agent);
  const readBefore = readUpdates.get(agentKey(agent));
  loading.add(own);
  replying.add(own);
  try {
    if (!message.always && !(await speechPort().voice.getSpeechSettings()).readReplies) return;
    const answer = await loadAnswer();
    if (!loading.has(own)) return;
    loading.delete(own);
    const turnRead = [readBefore, readUpdates.get(agentKey(agent))].find((read) => read?.turnId === turnId);
    if (answer && turnRead && speechTextFromMarkdown(answer.text)) skipWaitingUpdates(agent, turnRead);
    const heard =
      answer !== undefined &&
      ((turnRead?.ids.has(answer.id) && !turnRead.skippedIds.has(answer.id)) ||
        finishEarlyAnswer(agent, turnId, message, answer));
    await readAfterReadings(
      heard ? "" : (answer?.text ?? ""),
      { ...agent, messageId: answer?.id ?? null },
      message.language,
      message.always ? "voice_conversation" : "dictation",
      message.prepared,
    );
  } catch (error) {
    if (!loading.has(own)) return;
    desktopAnalytics.track("speech_reply", {
      trigger: message.always ? "voice_conversation" : "dictation",
      result: "failed",
      failure_code: "load_failed",
    });
    reportReadFailure(error);
  } finally {
    loading.delete(own);
    replying.delete(own);
    ended();
  }
}

async function readChannelReply(channel: SpeechAgent, entry: ChannelMessage, message: DictatedMessage): Promise<void> {
  const own = { ...channel };
  const ended = replyEndedUnlessDropped(channel);
  const trigger = message.always ? "voice_conversation" : "dictation";
  loading.add(own);
  try {
    if (!message.always && !(await speechPort().voice.getSpeechSettings()).readReplies) return;
    if (!loading.has(own)) return;
    loading.delete(own);
    await readAfterReadings(
      entry.message.text,
      { ...channel, messageId: entry.id, speakerId: entry.author.id },
      message.language,
      trigger,
    );
  } catch (error) {
    if (!loading.has(own)) return;
    desktopAnalytics.track("speech_reply", { trigger, result: "failed", failure_code: "load_failed" });
    reportReadFailure(error);
  } finally {
    loading.delete(own);
    ended();
  }
}

export function toggleReadAloud(source: SpeechSource & { messageId: string }, markdown: string): void {
  if (speechReading()?.messageId === source.messageId) {
    stopSpokenReply();
    return;
  }
  skipWaitingReadings();
  void speak(markdown, source, "en", "read_aloud");
}

export async function sayGoodbye(agent: SpeechAgent, ending: VoiceCallEnding): Promise<void> {
  const source = { ...agent, messageId: null };
  const language = isLocalSpeechLanguage(ending.language) ? ending.language : "en";
  if (!speechInput(ending.goodbye, language, agentSpeechVoice(source))) return;
  await speak(ending.goodbye, source, language, "voice_conversation");
}

export function claimVoiceLines(agent: SpeechAgent): () => void {
  const key = agentKey(agent);
  voiceLineAgents.add(key);
  return () => voiceLineAgents.delete(key);
}

export function startVoiceLines(agent: SpeechAgent): void {
  for (const listener of replyStartListeners) listener(agent);
}

export function sayVoiceLine(
  agent: SpeechAgent,
  text: string,
  language: SpeechLanguage,
  prepared?: UpcomingReading,
): Promise<void> {
  return readAfterReadings(text, { ...agent, messageId: null }, language, "voice_conversation", prepared);
}

export function prepareVoiceLine(
  agent: SpeechAgent,
  text: string,
  language: SpeechLanguage,
): UpcomingReading | undefined {
  if (!localSpeechReady()) return undefined;
  const line = speechInput(text, language, agentSpeechVoice({ ...agent, messageId: null }));
  if (!line) return undefined;
  line.startOfVoiceReply = true;
  prepareFirstPart(line, true);
  return line;
}

export function endVoiceLines(agent: SpeechAgent): void {
  endAfterReadings(agent);
}

function pauseOrResumeSpeech(messageId: string): boolean {
  const reading = speechReading();
  if (reading?.messageId !== messageId) return false;
  if (reading.paused) resumeSpeech();
  else pauseSpeech();
  return true;
}

export function toggleRecording(messageId: string, url: string): void {
  if (pauseOrResumeSpeech(messageId)) return;
  skipWaitingReadings();
  startRecording(messageId, url, 0);
}

export function toggleSpokenReply(source: SpeechSource & { messageId: string }, markdown: string): void {
  if (pauseOrResumeSpeech(source.messageId)) return;
  skipWaitingReadings();
  if (!playSpokenReply(source.messageId)) void speak(markdown, source, "en", "read_aloud");
}

export function seekSpokenReply(messageId: string, seconds: number): void {
  if (speechReading()?.messageId === messageId) seekSpeech(seconds);
  else {
    skipWaitingReadings();
    playSpokenReply(messageId, seconds);
  }
}

export function seekRecording(messageId: string, url: string, seconds: number): void {
  if (speechReading()?.messageId === messageId) seekSpeech(seconds);
  else {
    skipWaitingReadings();
    startRecording(messageId, url, seconds);
  }
}

export function recordingWaveform(url: string): VoiceRecordingSummary | undefined {
  const summary = recordingSummary(url);
  if (!summary) loadRecording(url).catch(() => undefined);
  return summary;
}

function startRecording(messageId: string, url: string, from: number): void {
  playRecording(messageId, url, from).catch(() => {
    toast.error(currentText().t("chat.voice.playFailed"), {
      report: { operation: "voice", source: "system", cause_code: "unknown" },
    });
  });
}

interface SpeechEngine {
  modelId: SpeechModelId | undefined;
  server: boolean;
}

function speechEngine(): SpeechEngine {
  return { modelId: speechModelId(), server: voiceServer()?.routes.speech === true };
}

function speechInput(
  markdown: string,
  fallback: LocalSpeechLanguage,
  voice?: SpeechVoice,
  engine = speechEngine(),
): UpcomingReading | undefined {
  const text = markdown ? speechTextFromMarkdown(markdown) : "";
  if (!text) return undefined;
  const spoken = voice ? { voice } : {};
  if (!engine.server && isLocalSpeechModelId(engine.modelId)) {
    const language = localSpeechLanguageOf(text, fallback, engine.modelId);
    return language ? { text, language, ...spoken } : undefined;
  }
  const baseFallback: SpeechLanguage = isSpeechLanguage(fallback) ? fallback : "en";
  const language = speechLanguageOf(text, baseFallback);
  if (language === "da" && cloudSpeechFindsLanguage(engine) && writtenInNorwegian(text))
    return { text, language: null, ...spoken };
  if (language) return { text, language, ...spoken };
  if (engine.server) return { text, language: baseFallback, ...spoken };
  if (cloudSpeechFindsLanguage(engine)) return { text, language: null, ...spoken };
  return undefined;
}

function cloudSpeechFindsLanguage({ modelId, server }: SpeechEngine): boolean {
  return !server && modelId !== undefined && cloudSpeechModel(modelId) !== undefined;
}

export async function readScreenReply(
  reply: string,
  locale: string,
  isCurrent: () => boolean,
): Promise<"finished" | "unsupported"> {
  const { voice } = speechPort();
  const [model, server] = await Promise.all([voice.getSpeechModelStatus(), voice.getServer()]);
  if (!isCurrent()) return "finished";
  const engine = { modelId: model.modelId, server: server?.routes.speech === true };
  if (cloudSpeechFindsLanguage(engine)) {
    await readAloud(reply, null);
    return "finished";
  }
  const shortLocale = locale.toLowerCase().split(/[-_]/u)[0];
  const input = speechInput(reply, isLocalSpeechLanguage(shortLocale) ? shortLocale : "en", undefined, engine);
  if (!input) return speechTextFromMarkdown(reply) ? "unsupported" : "finished";
  await readAloud(input.text, input.language);
  return "finished";
}

async function speak(
  markdown: string,
  source: SpeechSource,
  fallback: LocalSpeechLanguage,
  trigger: SpeechTrigger,
  prepared?: UpcomingReading,
): Promise<void> {
  const own = { serverId: source.serverId, agentId: source.agentId, taskId: source.taskId };
  const analytics = desktopAnalytics.scope();
  try {
    if (voiceServer() === undefined) {
      spoken = own;
      const generation = readingsGeneration;
      await voiceServerLoaded();
      if (generation !== readingsGeneration || spoken !== own) return;
    }
    const input = prepared?.growth ? prepared : speechInput(markdown, fallback, agentSpeechVoice(source));
    if (!input) {
      if (markdown && speechTextFromMarkdown(markdown)) reportUnreadableLanguage();
      return;
    }
    spoken = own;
    void loadSpeechSpeed();
    const result = await readAloud(input.text, input.language, source, prepared, input.voice);
    analytics.track("speech_reply", {
      trigger,
      result: "succeeded",
      completed: result.completed,
      ...(result.firstAudioMs === null ? {} : { first_audio_ms: result.firstAudioMs }),
      audio_duration_seconds: Math.round(result.seconds * 10) / 10,
    });
  } catch (error) {
    analytics.track("speech_reply", { trigger, result: "failed", failure_code: "speech_failed" });
    reportReadFailure(error);
  } finally {
    if (spoken === own) spoken = undefined;
  }
}

export function reportSpeechVoiceMissing(openVoiceSettings: (() => void) | undefined): void {
  const reason = speechModelMessage();
  if (voiceKeyMissing(reason)) {
    showReplyKeyNotice(reason);
    return;
  }
  const { t } = currentText();
  toast.info(t("chat.actions.readAloudVoiceMissing"), {
    id: "speech-voice-missing",
    ...(openVoiceSettings ? { action: { label: t("chat.actions.readAloudSetUp"), onClick: openVoiceSettings } } : {}),
  });
}

function reportUnreadableLanguage(): void {
  toast.warning(currentText().t("composer.voice.languageUnsupported"), {
    id: "speech-unsupported-language",
    report: { operation: "voice", source: "system", cause_code: "unknown" },
  });
}

function reportReadFailure(error: unknown): void {
  if (voiceKeyMissing(error)) {
    showReplyKeyNotice(error);
    return;
  }
  const { t, errorMessage } = currentText();
  toast.error(errorMessage(error, t("composer.voice.readFailed")), {
    report: { operation: "voice", source: "system", cause_code: "unknown" },
  });
}
