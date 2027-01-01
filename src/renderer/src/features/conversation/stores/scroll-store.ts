import { routineReportMessageId } from "@openbot/contracts/ipc";
import { isMeetSpeech } from "@openbot/team-client/meet-transcript";
import { createScrollFades } from "@openbot/ui/components/createScrollFades";
import type { AgentMessage } from "@openbot/ui/data";
import type {
  ActivityGroupMarkerModel,
  RoutineRunToggleMarkerModel,
} from "@openbot/ui/features/conversation/ChatActionMarker";
import { groupedMessageIds, groupRoutineCards } from "@openbot/ui/features/conversation/chat-grouping";
import {
  calculateChatScrollMargin,
  chatHistoryBoundaryReached,
  createChatVirtualizer,
} from "@openbot/ui/features/conversation/createChatVirtualizer";
import { answersAbovePlacedFiles, placeFilesBelowAnswers } from "@openbot/ui/features/conversation/file-rows";
import { scrollToLatestMessage } from "@openbot/ui/features/conversation/MessageNavigation";
import {
  anchorNewMessages,
  countableTimelineMessage,
  type NewMessageTally,
  silentAgentAnswer,
  tallyNewMessages,
} from "@openbot/ui/features/conversation/new-message-tally";
import {
  scrollToUnreadBoundary,
  unreadMessagesDividerIsVisible,
} from "@openbot/ui/features/conversation/UnreadMessages";
import { currentText } from "@openbot/ui/text";
import type { VirtualItem } from "@tanstack/virtual-core";
import { createEffect, createMemo, createSignal, mapArray, onCleanup, untrack } from "solid-js";
import { useShowAcpNotes } from "../../../acp-notes-preference";
import { actionToast } from "../../../action-toast";
import { foldActivityRows, topRowIndex } from "../activity-group-timeline";
import {
  groupAgentMessageMarkers,
  groupMeetTranscripts,
  markOpenAgentMessages,
  teammateTurnAnswers,
} from "../agent-message-timeline";
import { conversationRuntime } from "../conversation-runtime";
import type { ConversationProps, ConversationTarget } from "../conversation-types";
import { summarizeHostedSiteMessages } from "../hosted-site-timeline";
import {
  agentChatUpdate,
  type NarrationItemFilter,
  narrationRows,
  placeTurnRowsByTime,
  placeUpdatesAfterSteers,
  progressOrVisualUpdate,
  questionContextRows,
  steerAnswerIds,
  visualUpdateOrSteerAnswer,
} from "../narration-rows";
import { createPlacedPages } from "../placed-pages";
import { foldRoutineReports } from "../routine-report-timeline";
import {
  expandRoutineRunGroups,
  groupRoutineRunMarkers,
  placeRoutineRunTurns,
  quietRunStepsRow,
  type RoutineRunOpenState,
  routineRunToggleKey,
  routineRunTurnMessages,
  summarizeRoutineRunMessages,
} from "../routine-run-timeline";
import { groupSkillInstallMarkers } from "../skill-install-timeline";
import { createTurnAnswers, isTurnAnswer, sameIds, sameList, sameMap } from "../turn-steps";
import { createTurnStreamHold, heldWhileWritten } from "../turn-stream-hold";
import { conversationOwnerId } from "./composer-store";

const PROMPT_SEND_HOLD_MS = 2000;
const LATEST_REST_MS = 1500;
const UNREAD_DIVIDER_DRAW_FRAMES = 4;

interface ScrollElements {
  scrollElement: () => HTMLDivElement | undefined;
  virtualRoot: () => HTMLDivElement | undefined;
  unreadMessagesDivider: () => HTMLDivElement | undefined;
}

interface ScrollStickyState {
  getStickToLatest: () => boolean;
  setStickToLatest: (value: boolean) => void;
  getCurrentUnreadCount: () => number;
  followLatest: (element: HTMLDivElement) => void;
  followReaderScroll: (element: HTMLDivElement) => void;
}

export interface ScrollStoreDeps {
  props: ConversationProps;
  markingRead: () => boolean;
  setMarkingRead: (reading: boolean) => void;
  setComposerError: (error: string | null, targetOverride?: ConversationTarget) => void;
  pendingMessages: () => AgentMessage[];
  arrivalPlacedSendIds: () => ReadonlySet<string>;
  ownSendTimes: () => ReadonlyMap<string, number>;
  handedOverRowKeys: () => ReadonlyMap<string, string>;
  questionTurnId: () => string | undefined;
  elements: ScrollElements;
  sticky: ScrollStickyState;
  drawLatestFirst: () => boolean;
  keepsLoadedRows: () => boolean;
  covered: () => boolean;
}

const ROW_ARRIVALS_SLACK = 200;
const NO_STEER_ANSWERS: ReadonlySet<string> = new Set();
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const NO_PROMPT_HOLD: { held: ReadonlySet<string>; revealAt: number | undefined } = {
  held: EMPTY_STRING_SET,
  revealAt: undefined,
};
const ROUTINE_REPORT_PREFIX = routineReportMessageId("");
const REST_TIMER_EPSILON_MS = 16;

function sameRowsMap(
  left: ReadonlyMap<string, readonly AgentMessage[]>,
  right: ReadonlyMap<string, readonly AgentMessage[]>,
): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const [key, rows] of left) {
    const other = right.get(key);
    if (!other || !sameList(rows, other)) return false;
  }
  return true;
}

function sameTimelineRows(
  left: readonly { id: string; countable: boolean }[],
  right: readonly { id: string; countable: boolean }[],
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index]?.id !== right[index]?.id || left[index]?.countable !== right[index]?.countable) return false;
  }
  return true;
}

function isPlainTimelineTail(message: AgentMessage, boundaryId: string | null | undefined): boolean {
  return (
    !message.actionMarker &&
    !message.exchange &&
    !message.routine &&
    message.id !== boundaryId &&
    !message.id.startsWith(ROUTINE_REPORT_PREFIX)
  );
}

export function createScrollStore(deps: ScrollStoreDeps) {
  const scrollFades = createScrollFades();
  const [virtualScrollMargin, setVirtualScrollMargin] = createSignal(0);
  const [showScrollToLatest, setShowScrollToLatest] = createSignal(false);
  const [atHistoryBoundary, setAtHistoryBoundary] = createSignal(false);
  const [unreadDividerVisible, setUnreadDividerVisible] = createSignal<boolean>();
  const [newMessageCount, setNewMessageCount] = createSignal(0);
  const [usedPageIds, setUsedPageIds] = createSignal<ReadonlySet<string>>(new Set());
  let unreadVisibilityFrame: number | undefined;
  let historyBoundaryFrame: number | undefined;
  let pendingHistoryBoundaryElement: HTMLDivElement | undefined;
  let restAtLatestTimer: ReturnType<typeof setTimeout> | undefined;
  let restingAtLatest = false;
  let restAtLatestDeadline = 0;
  let firstRenderedIndex = 0;
  let newMessages: NewMessageTally = { count: 0, anchorId: undefined };
  let talliedConversationIdentity: string | undefined;

  const [openRoutineRuns, setOpenRoutineRuns] = createSignal<RoutineRunOpenState>(new Map());
  const chatMessages = createMemo(() => groupMeetTranscripts(deps.props.messages, deps.props.discontinuous), {
    equals: sameList,
  });
  const answeredTurns = createMemo(
    () => new Set(chatMessages().flatMap((message) => (isTurnAnswer(message) ? [message.turnId] : []))),
    { equals: sameIds },
  );
  const thinkingRowHiddenTurns = createMemo(
    () =>
      new Set([
        ...answeredTurns(),
        ...chatMessages().flatMap((message) =>
          message.kind === "memory-changes" || silentAgentAnswer(message) ? [message.turnId] : [],
        ),
        deps.props.activeTurnId ?? undefined,
        ...(deps.props.channel?.workingTurns() ?? []),
      ]),
    { equals: sameIds },
  );
  const channelAnswerTimes = createMemo(
    () => {
      const times = new Map<string, string>();
      if (!deps.props.channel) return times;
      for (const message of chatMessages())
        if (
          message.turnId &&
          message.createdAt &&
          message.body.trim() &&
          isTurnAnswer(message) &&
          !times.has(message.turnId)
        )
          times.set(message.turnId, message.createdAt);
      return times;
    },
    { equals: sameMap },
  );
  const answerTexts = createTurnAnswers(chatMessages);
  const progressRows = (thinking: AgentMessage, shownItem: NarrationItemFilter): AgentMessage[] => {
    const answeredAt = thinking.turnId ? channelAnswerTimes().get(thinking.turnId) : undefined;
    return turnNarration(thinking, shownItem).filter(
      (row) => !answeredAt || !row.createdAt || row.createdAt <= answeredAt,
    );
  };
  const turnProvider = (thinking: AgentMessage) =>
    deps.props.channel ? deps.props.channel.author(thinking).agent?.provider : deps.props.agent?.provider;
  const turnNarration = (thinking: AgentMessage, shownItem: NarrationItemFilter): AgentMessage[] =>
    narrationRows(thinking, turnProvider(thinking), shownItem, answerTexts);
  const turnQuestionContext = (thinking: AgentMessage): AgentMessage[] =>
    questionContextRows(thinking, turnProvider(thinking));
  const channelWriters = createMemo(() => new Set(deps.props.channel?.workers().map((worker) => worker.id) ?? []));
  const turnHeld = createTurnStreamHold(() => deps.props.activeTurnId);
  const held = (message: AgentMessage): boolean =>
    deps.props.channel
      ? heldWhileWritten(message) && message.senderAgentId !== undefined && channelWriters().has(message.senderAgentId)
      : turnHeld(message, deps.props.agent?.provider);
  const updateAnswers = createMemo(() => teammateTurnAnswers(chatMessages()), { equals: sameRowsMap });
  const foldedAnswerIds = createMemo(
    () => new Set([...updateAnswers().values()].flatMap((answers) => answers.map((answer) => answer.id))),
    { equals: sameIds },
  );
  const showAcpNotes = useShowAcpNotes();
  const steerAnswers = createMemo(
    (): ReadonlySet<string> =>
      deps.props.channel || deps.props.responseStyle === "natural" ? NO_STEER_ANSWERS : steerAnswerIds(chatMessages()),
    { equals: (previous, next) => previous.size === next.size && [...next].every((id) => previous.has(id)) },
  );
  const classicUpdate = createMemo(() => visualUpdateOrSteerAnswer(steerAnswers()));
  const shownUpdate = (progressUpdates: boolean): NarrationItemFilter => {
    if (!progressUpdates) return classicUpdate();
    return deps.props.channel ? progressOrVisualUpdate : agentChatUpdate(showAcpNotes());
  };
  const shownProgressRows = (message: AgentMessage) =>
    progressRows(message, shownUpdate(deps.props.responseStyle === "natural"));
  const rowNarration = mapArray(chatMessages, (message) =>
    createMemo(() => (message.kind === "thinking" ? shownProgressRows(message) : undefined), {
      equals: (previous, next) => previous === next || (!!previous && !!next && sameList(previous, next)),
    }),
  );
  const hasStepText = (message: AgentMessage): boolean => message.items?.some((item) => item.trim()) === true;
  const rowStepText = mapArray(chatMessages, (message) =>
    createMemo(() => message.kind === "thinking" && hasStepText(message)),
  );
  const shownMessages = createMemo(
    () => {
      const progressUpdates = deps.props.responseStyle === "natural";
      const narration = rowNarration();
      const stepText = rowStepText();
      const turnRowsList: AgentMessage[][] = [];
      const listed = chatMessages().flatMap((message, index) => {
        if (message.kind === "thinking") {
          const rows = narration[index]?.() ?? shownProgressRows(message);
          const showsSteps =
            message.turnId &&
            !thinkingRowHiddenTurns().has(message.turnId) &&
            ((stepText[index]?.() ?? hasStepText(message)) || quietRunStepsRow(message));
          const turnRows = showsSteps ? [...rows, message] : rows;
          turnRowsList.push(turnRows);
          return deps.props.channel ? [] : turnRows;
        }
        if (message.kind === "memory-changes" && answeredTurns().has(message.turnId)) return [];
        return silentAgentAnswer(message) || foldedAnswerIds().has(message.id) ? [] : [message];
      });
      const shown = deps.props.channel
        ? placeTurnRowsByTime(listed, turnRowsList)
        : placeUpdatesAfterSteers(listed, turnRowsList);
      const complete = progressUpdates ? shown.filter((message) => !held(message)) : shown;
      return summarizeHostedSiteMessages(
        withQuestionContext(complete, chatMessages(), deps.questionTurnId(), turnQuestionContext),
      );
    },
    { equals: sameList },
  );
  const placeFiles = (rows: AgentMessage[]): AgentMessage[] =>
    deps.props.channel ? rows : placeFilesBelowAnswers(rows);
  const routineRunTurns = createMemo(() => routineRunTurnMessages(chatMessages(), shownMessages()), {
    equals: sameRowsMap,
  });
  const placedRoutineRunTurns = createMemo(
    () => new Map([...routineRunTurns()].map(([runId, rows]) => [runId, placeFiles(rows)] as const)),
    { equals: sameRowsMap },
  );
  const userRowSeenAt = new Map<string, number>();
  let waitingQuestion:
    | { key: string; owner: string; turnId: string; requestId: string; at: number; closedAt: number | undefined }
    | undefined;
  const [promptHoldClock, setPromptHoldClock] = createSignal(0);
  const promptHold = createMemo(
    () => {
      promptHoldClock();
      const now = Date.now();
      const owner = `${deps.props.server?.id ?? "local"}:${conversationOwnerId(deps.props) ?? ""}`;
      const prompt = deps.props.channel ? undefined : deps.props.prompt;
      const closesForMessage = prompt !== undefined && !prompt.detached && prompt.turnId === deps.props.activeTurnId;
      if (waitingQuestion?.owner !== owner) waitingQuestion = undefined;
      if (prompt && closesForMessage) {
        const key = JSON.stringify([prompt.turnId, String(prompt.requestId)]);
        if (waitingQuestion?.key !== key)
          waitingQuestion = {
            key,
            owner,
            turnId: prompt.turnId,
            requestId: String(prompt.requestId),
            at: now,
            closedAt: undefined,
          };
      } else if (prompt) waitingQuestion = undefined;
      else if (waitingQuestion) waitingQuestion.closedAt ??= now;
      const waiting = waitingQuestion;
      if (!waiting) {
        userRowSeenAt.clear();
        return NO_PROMPT_HOLD;
      }
      const question = deps.props.messages.find(
        (message) =>
          message.turnId === waiting.turnId && String(message.questionPrompt?.requestId) === waiting.requestId,
      );
      const rowDone = Boolean(question?.questionPrompt?.resolution);
      const closedLongAgo = waiting.closedAt !== undefined && now - waiting.closedAt >= PROMPT_SEND_HOLD_MS;
      if (!prompt && (rowDone || closedLongAgo)) {
        waitingQuestion = undefined;
        userRowSeenAt.clear();
        return NO_PROMPT_HOLD;
      }
      const held = new Set<string>();
      let revealAt: number | undefined;
      const rows = [...shownMessages(), ...deps.pendingMessages()].filter((message) => message.author === "you");
      for (const message of rows) {
        if (!userRowSeenAt.has(message.id)) userRowSeenAt.set(message.id, now);
        const seenAt = userRowSeenAt.get(message.id) ?? now;
        const until = seenAt + PROMPT_SEND_HOLD_MS;
        const beforeQuestion =
          question?.createdAt !== undefined &&
          message.createdAt !== undefined &&
          message.createdAt <= question.createdAt;
        if (beforeQuestion || seenAt <= waiting.at || until <= now) continue;
        held.add(message.id);
        revealAt = Math.min(revealAt ?? until, until);
      }
      return held.size === 0 && revealAt === undefined ? NO_PROMPT_HOLD : { held, revealAt };
    },
    { equals: (previous, next) => previous.revealAt === next.revealAt && sameIds(previous.held, next.held) },
  );
  createEffect(
    () => promptHold().revealAt,
    (revealAt) => {
      if (revealAt === undefined) return;
      const timer = setTimeout(() => setPromptHoldClock((tick) => tick + 1), Math.max(0, revealAt - Date.now()));
      return () => clearTimeout(timer);
    },
  );
  const routinePlacedRows = createMemo(
    () => placeRoutineRunTurns(summarizeRoutineRunMessages(shownMessages()), routineRunTurns(), openRoutineRuns()),
    { equals: sameList },
  );
  const rowArrivals = new Map<string, number>();
  let rowArrivalOwner: string | undefined;
  let rowArrivalsLoaded = false;
  const drawnMessages = createMemo(
    () => {
      const { held } = promptHold();
      const rows = routinePlacedRows();
      const pending = deps.pendingMessages();
      const owner = `${deps.props.server?.id ?? "local"}:${conversationOwnerId(deps.props) ?? ""}`;
      if (owner !== rowArrivalOwner) {
        rowArrivalOwner = owner;
        rowArrivals.clear();
        rowArrivalsLoaded = false;
      }
      const known = rows.some((row) => rowArrivals.has(row.id));
      const lastEarlier = rows.findLastIndex((row) => rowArrivals.get(row.id) === 0);
      const appends = rowArrivalsLoaded && pending.length > 0 && (known || rowArrivals.size === 0);
      const now = Date.now();
      rows.forEach((row, index) => {
        if (!rowArrivals.has(row.id)) rowArrivals.set(row.id, appends && index > lastEarlier ? now : 0);
      });
      if (rowArrivals.size > rows.length + ROW_ARRIVALS_SLACK) {
        const shown = new Set(rows.map((row) => row.id));
        for (const id of rowArrivals.keys()) if (!shown.has(id)) rowArrivals.delete(id);
      }
      if (deps.props.loaded) rowArrivalsLoaded = true;
      let drawn: AgentMessage[];
      if (pending.length === 0) {
        drawn = rows;
      } else {
        const placedIds = deps.arrivalPlacedSendIds();
        const placed = pending.filter((message) => placedIds.has(message.id));
        const unplaced = pending.filter((message) => !placedIds.has(message.id));
        const withPlaced = placePendingByArrival(rows, placed, rowArrivals, deps.ownSendTimes());
        drawn = unplaced.length === 0 ? withPlaced : [...withPlaced, ...unplaced];
      }
      return placeFiles(held.size === 0 ? drawn : drawn.filter((message) => !held.has(message.id)));
    },
    { equals: sameList },
  );
  const placedPages = createPlacedPages(
    drawnMessages,
    untrack(() => conversationRuntime(deps.props).visualPage),
  );
  const listedMessages = createMemo(
    () => {
      const { replyByPage } = placedPages();
      return replyByPage.size ? drawnMessages().filter((message) => !replyByPage.has(message.id)) : drawnMessages();
    },
    { equals: sameList },
  );
  function toggleRoutineRun(marker: RoutineRunToggleMarkerModel): void {
    const key = routineRunToggleKey(marker);
    setOpenRoutineRuns((open) => new Map(open).set(key, marker.expanded !== true));
  }
  const [openActivityGroups, setOpenActivityGroups] = createSignal<ReadonlySet<string>>(new Set());
  function toggleActivityGroup(marker: ActivityGroupMarkerModel): void {
    setOpenActivityGroups((open) => {
      const next = new Set(open);
      if (!next.delete(marker.groupId)) next.add(marker.groupId);
      return next;
    });
  }
  const [openAgentMessages, setOpenAgentMessages] = createSignal<ReadonlySet<string>>(new Set());
  function toggleAgentMessage(messageId: string): void {
    setOpenAgentMessages((open) => {
      const next = new Set(open);
      if (!next.delete(messageId)) next.add(messageId);
      return next;
    });
  }
  const visitUnread = createMemo<{ identity: string; messageId: string | null }>((previous) => {
    const identity = `${deps.props.server?.id ?? "local"}:${conversationOwnerId(deps.props) ?? ""}`;
    const messageId = deps.props.firstUnreadMessageId;
    if (previous?.identity === identity && !messageId) return previous;
    return { identity, messageId };
  });
  const unreadBoundaryMessageId = createMemo(() => {
    const firstUnreadMessageId = visitUnread().messageId;
    if (!firstUnreadMessageId) return firstUnreadMessageId;
    const start = deps.props.messages.findIndex((message) => message.id === firstUnreadMessageId);
    if (start < 0) return firstUnreadMessageId;
    const rows = listedMessages();
    const meeting = rows.find((row) => row.meetTranscript?.ids.includes(firstUnreadMessageId));
    if (meeting) return meeting.id;
    const answerId = answersAbovePlacedFiles(rows).get(firstUnreadMessageId)?.id ?? firstUnreadMessageId;
    const index = rows.findIndex((row) => row.id === answerId);
    const answer = rows[index];
    if (answer?.turnId && isTurnAnswer(answer)) {
      let boundary = answer;
      for (let i = index - 1; i >= 0; i--) {
        const update = rows[i];
        if (update?.itemType !== "commentary" || update.turnId !== answer.turnId) break;
        boundary = update;
      }
      return boundary.id;
    }
    const drawn = new Set(rows.map((message) => message.id));
    return deps.props.messages.slice(start).find((message) => drawn.has(message.id))?.id ?? null;
  });
  const [openReportIds, setOpenReportIds] = createSignal<ReadonlySet<string>>(new Set());
  let timelineCache:
    | {
        listed: readonly AgentMessage[];
        rows: AgentMessage[];
        boundaryId: string | null | undefined;
        startedAt: number | undefined;
        openActivityGroups: ReadonlySet<string>;
        openAgentMessages: ReadonlySet<string>;
        openReportIds: ReadonlySet<string>;
        openRoutineRuns: RoutineRunOpenState;
        placedRoutineRunTurns: ReadonlyMap<string, AgentMessage[]>;
        updateAnswers: ReadonlyMap<string, AgentMessage[]>;
      }
    | undefined;
  const timelineMessages = createMemo(
    () => {
      const boundaryId = unreadBoundaryMessageId();
      const state = deps.props.contextState;
      const startedAt =
        state?.agentId === deps.props.agent?.id && state?.threadId === deps.props.agent?.threadId
          ? state?.compaction?.startedAt
          : undefined;
      const listed = listedMessages();
      const activityOpen = openActivityGroups();
      const agentMsgOpen = openAgentMessages();
      const reportOpen = openReportIds();
      const routineOpen = openRoutineRuns();
      const placedTurns = placedRoutineRunTurns();
      const answers = updateAnswers();
      const cached = timelineCache;
      if (
        cached &&
        startedAt === undefined &&
        cached.startedAt === undefined &&
        cached.boundaryId === boundaryId &&
        cached.openActivityGroups === activityOpen &&
        cached.openAgentMessages === agentMsgOpen &&
        cached.openReportIds === reportOpen &&
        cached.openRoutineRuns === routineOpen &&
        cached.placedRoutineRunTurns === placedTurns &&
        cached.updateAnswers === answers &&
        cached.listed.length > 0
      ) {
        const previousListed = cached.listed;
        if (listed.length > previousListed.length) {
          let prefixMatches = true;
          for (let index = 0; index < previousListed.length; index += 1) {
            if (listed[index] !== previousListed[index]) {
              prefixMatches = false;
              break;
            }
          }
          if (prefixMatches) {
            let plainTail = true;
            for (let index = previousListed.length; index < listed.length; index += 1) {
              const tail = listed[index];
              if (!tail || !isPlainTimelineTail(tail, boundaryId)) {
                plainTail = false;
                break;
              }
            }
            if (plainTail) {
              const nextRows = [...cached.rows, ...listed.slice(previousListed.length)];
              timelineCache = { ...cached, listed, rows: nextRows };
              return nextRows;
            }
          }
        } else if (listed.length === previousListed.length) {
          const lastIndex = listed.length - 1;
          const previousLast = previousListed[lastIndex];
          const nextLast = listed[lastIndex];
          if (
            previousLast &&
            nextLast &&
            cached.rows.at(-1) === previousLast &&
            isPlainTimelineTail(previousLast, boundaryId) &&
            isPlainTimelineTail(nextLast, boundaryId)
          ) {
            let prefixMatches = true;
            for (let index = 0; index < lastIndex; index += 1) {
              if (listed[index] !== previousListed[index]) {
                prefixMatches = false;
                break;
              }
            }
            if (prefixMatches) {
              const nextRows = [...cached.rows.slice(0, -1), nextLast];
              timelineCache = { ...cached, listed, rows: nextRows };
              return nextRows;
            }
          }
        }
      }
      const group = (messages: readonly AgentMessage[]) => {
        const cards = groupRoutineCards(messages, boundaryId);
        const agentMessages = groupAgentMessageMarkers(cards, boundaryId);
        const routines = groupRoutineRunMarkers(agentMessages, boundaryId);
        const skills = groupSkillInstallMarkers(routines, boundaryId);
        return foldActivityRows(skills, activityOpen, boundaryId);
      };
      const messages = foldRoutineReports(markOpenAgentMessages(listed, agentMsgOpen, answers), reportOpen, boundaryId);
      const boundary =
        startedAt === undefined
          ? -1
          : messages.findIndex((message) => message.createdAt && Date.parse(message.createdAt) > startedAt);
      const rows =
        boundary < 0 ? group(messages) : [...group(messages.slice(0, boundary)), ...group(messages.slice(boundary))];
      const expanded = expandRoutineRunGroups(rows, messages, placedTurns, routineOpen);
      timelineCache = {
        listed,
        rows: expanded,
        boundaryId,
        startedAt,
        openActivityGroups: activityOpen,
        openAgentMessages: agentMsgOpen,
        openReportIds: reportOpen,
        openRoutineRuns: routineOpen,
        placedRoutineRunTurns: placedTurns,
        updateAnswers: answers,
      };
      return expanded;
    },
    { equals: sameList },
  );
  function openFoldedReport(messageId: string): void {
    const folded = untrack(timelineMessages).some(
      ({ actionMarker }) =>
        actionMarker?.kind === "routine-run-cards" &&
        actionMarker.runs.some(({ marker }) => marker.foldedReport?.messageIds.includes(messageId)),
    );
    if (folded) setOpenReportIds((ids) => new Set([...ids, messageId]));
  }
  const rowKey = (message: AgentMessage): string =>
    message.meetTranscript ? message.id : (deps.handedOverRowKeys().get(message.id) ?? message.id);
  const timelineIndexById = createMemo(() => {
    const indexes = new Map<VirtualItem["key"], number>();
    timelineMessages().forEach((message, index) => {
      indexes.set(message.id, index);
      for (const id of message.meetTranscript?.ids ?? []) indexes.set(id, index);
      indexes.set(rowKey(message), index);
      if (message.actionMarker?.kind === "routine-run-cards") {
        for (const run of message.actionMarker.runs) indexes.set(run.id, index);
      }
    });
    timelineMessages().forEach((message, index) => {
      for (const id of groupedMessageIds(message)?.split(" ") ?? []) if (!indexes.has(id)) indexes.set(id, index);
      for (const id of placedPages().pagesByReply.get(message.id) ?? []) indexes.set(id, index);
    });
    return indexes;
  });
  const timelineRows = createMemo(
    () =>
      chatMessages()
        .filter((message) => !message.meetTranscript && message.itemType !== "call-status")
        .map((message) => ({ id: message.id, countable: countableTimelineMessage(message) })),
    { equals: sameTimelineRows },
  );

  function clearRestAtLatestTimer(): void {
    if (restAtLatestTimer !== undefined) {
      clearTimeout(restAtLatestTimer);
      restAtLatestTimer = undefined;
    }
  }

  function clearNewMessages(): void {
    newMessages = anchorNewMessages(timelineRows());
    setNewMessageCount(0);
  }

  createEffect(
    () => {
      const rows = timelineRows();
      return {
        identity: `${deps.props.server?.id ?? "local"}:${conversationOwnerId(deps.props) ?? ""}`,
        rows,
        length: rows.length,
        lastId: rows.at(-1)?.id,
      };
    },
    ({ identity, rows }) => {
      if (identity !== talliedConversationIdentity) {
        const switched = talliedConversationIdentity !== undefined;
        talliedConversationIdentity = identity;
        if (switched) timelineCache = undefined;
        newMessages = anchorNewMessages(rows);
        setNewMessageCount(0);
        setUsedPageIds((ids) => (ids.size > 0 ? new Set<string>() : ids));
        setOpenRoutineRuns((open) => (open.size > 0 ? new Map() : open));
        setOpenActivityGroups((open) => (open.size > 0 ? new Set<string>() : open));
        setOpenAgentMessages((open) => (open.size > 0 ? new Set<string>() : open));
        setOpenReportIds((open) => (open.size > 0 ? new Set<string>() : open));
        restingAtLatest = false;
        clearRestAtLatestTimer();
        return;
      }
      newMessages = tallyNewMessages(newMessages, rows, deps.sticky.getStickToLatest());
      setNewMessageCount(newMessages.count);
    },
  );

  createEffect(
    () =>
      deps.props.loaded &&
      !deps.covered() &&
      (timelineMessages().length === 0 || atHistoryBoundary()) &&
      deps.props.hasOlder &&
      !deps.props.loadingOlder &&
      !deps.props.olderError,
    (needsOlderPage) => {
      if (!needsOlderPage) return;
      if (untrack(() => timelineMessages().length) > 0 && !updateHistoryBoundary()) return;
      deps.props.onLoadOlder?.();
    },
  );

  function keepPageDrawn(messageId: string): void {
    if (untrack(usedPageIds).has(messageId)) return;
    setUsedPageIds((ids) => new Set([...ids, messageId]));
  }
  const usedPageIndexes = createMemo(
    () => {
      const indexes = timelineIndexById();
      return [...usedPageIds()].flatMap((id) => indexes.get(id) ?? []);
    },
    { equals: (left, right) => left.length === right.length && left.every((index, at) => index === right[at]) },
  );

  const rowEstimate = untrack(() => deps.props.channel) ? 140 : 128;
  const messageVirtualizer = createChatVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: () => timelineMessages().length,
    getScrollElement: () => deps.elements.scrollElement() ?? null,
    estimateSize: () => rowEstimate,
    getItemKey: (index) => {
      const message = timelineMessages()[index];
      return message ? rowKey(message) : index;
    },
    scrollMargin: virtualScrollMargin,
    keptIndexes: usedPageIndexes,
    stickToLatest: deps.sticky.getStickToLatest,
    followLatest: deps.sticky.followLatest,
    followsAtOnce: () => deps.props.responseStyle !== "natural",
    drawLatestFirst: deps.drawLatestFirst,
    onRowsDrawn: deps.sticky.followReaderScroll,
    onChange: (instance) => {
      const first = instance.getVirtualItems()[0];
      if (!first) return;
      firstRenderedIndex = first.index;
      scheduleHistoryBoundaryUpdate();
    },
  });

  function updateHistoryBoundary(element = deps.elements.scrollElement()): boolean {
    const followsLatest = deps.sticky.getStickToLatest();
    const firstRow = Math.max(firstRenderedIndex, messageVirtualizer.firstDrawnIndex());
    const reached =
      chatHistoryBoundaryReached(element, firstRow, followsLatest) && (!followsLatest || currentRowsRendered(element));
    setAtHistoryBoundary(reached);
    return reached;
  }

  function scheduleHistoryBoundaryUpdate(element?: HTMLDivElement): void {
    pendingHistoryBoundaryElement = element;
    if (historyBoundaryFrame !== undefined) return;
    historyBoundaryFrame = requestAnimationFrame(() => {
      historyBoundaryFrame = undefined;
      const target = pendingHistoryBoundaryElement;
      pendingHistoryBoundaryElement = undefined;
      updateHistoryBoundary(target ?? deps.elements.scrollElement());
    });
  }

  function lastRenderedMessageId(root: HTMLElement): string | null {
    for (let row = root.lastElementChild; row !== null; row = row.previousElementSibling) {
      const marks = row.querySelectorAll("[data-chat-search-message]");
      if (marks.length > 0) return marks[marks.length - 1]?.getAttribute("data-chat-search-message") ?? null;
      const own = row.getAttribute("data-chat-search-message");
      if (own) return own;
    }
    return null;
  }

  function currentRowsRendered(element: HTMLElement | undefined): boolean {
    const messages = untrack(timelineMessages);
    if (!element || messages.length === 0) return true;
    const root = deps.elements.virtualRoot();
    const lastId = lastRenderedMessageId(root ?? element);
    if (!lastId) {
      if (root) {
        return (
          root.firstElementChild !== null &&
          (root.firstElementChild.classList.contains("virtual-chat-row") ||
            root.querySelector(".virtual-chat-row") !== null)
        );
      }
      return element.querySelector(".virtual-chat-row") !== null;
    }
    const index = untrack(timelineIndexById).get(lastId);
    if (index !== undefined && messages[index]?.id === lastId) return true;
    return messages.findLastIndex((message) => message.id === lastId) !== -1;
  }

  function oldestMessageNearView(): string | undefined {
    const element = deps.elements.scrollElement();
    if (!element) return undefined;
    const keepFrom = element.getBoundingClientRect().top - element.clientHeight;
    const rows = untrack(timelineMessages);
    const storedIds = new Set(deps.props.messages.flatMap((message) => [message.id, ...(message.itemIds ?? [])]));
    let first = rows.length;
    for (const row of element.querySelectorAll<HTMLElement>(".virtual-chat-row[data-index]")) {
      const index = Number(row.dataset.index);
      if (!Number.isInteger(index) || index >= first) continue;
      if (row.contains(document.activeElement) || row.getBoundingClientRect().bottom > keepFrom) first = index;
    }
    return rows.slice(topRowIndex(rows, first, untrack(routineRunTurns))).find((message) => storedIds.has(message.id))
      ?.id;
  }

  const canRestAtLatest = createMemo(
    () =>
      deps.props.loaded &&
      !deps.props.activeTurnId &&
      !deps.props.loadingOlder &&
      !deps.props.discontinuous &&
      !deps.keepsLoadedRows() &&
      !deps.props.messages.slice(-50).some(isMeetSpeech),
  );

  function armRestAtLatestTimer(delayMs: number): void {
    clearRestAtLatestTimer();
    restAtLatestTimer = setTimeout(() => {
      restAtLatestTimer = undefined;
      if (!restingAtLatest || !untrack(canRestAtLatest)) return;
      const remainingDelay = restAtLatestDeadline - performance.now();
      if (remainingDelay > REST_TIMER_EPSILON_MS) {
        armRestAtLatestTimer(remainingDelay);
        return;
      }
      if (!deps.sticky.getStickToLatest() || updateHistoryBoundary()) return;
      const oldestMessageInView = oldestMessageNearView();
      if (oldestMessageInView) deps.props.onRestAtLatest?.(deps.sticky.getStickToLatest, oldestMessageInView);
    }, delayMs);
  }

  function updateRestAtLatest(atLatest: boolean): void {
    if (!atLatest) {
      restingAtLatest = false;
      clearRestAtLatestTimer();
      return;
    }
    restingAtLatest = true;
    restAtLatestDeadline = performance.now() + LATEST_REST_MS;
    if (restAtLatestTimer === undefined && untrack(canRestAtLatest)) {
      armRestAtLatestTimer(LATEST_REST_MS);
    }
  }

  function updateScrollFade(element = deps.elements.scrollElement()) {
    if (!element) return;
    scrollFades.remeasure();
    scheduleHistoryBoundaryUpdate(element);
    const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
    const sticky = deps.sticky.getStickToLatest();
    setShowScrollToLatest(remaining > 80 && !sticky);
    updateRestAtLatest(remaining <= 80 && sticky);
    if (remaining <= 80 && (newMessages.count > 0 || newMessages.anchorId !== untrack(timelineRows).at(-1)?.id)) {
      clearNewMessages();
    }
  }

  createEffect(canRestAtLatest, (canRest) => {
    if (!canRest) {
      clearRestAtLatestTimer();
      return;
    }
    if (restingAtLatest && restAtLatestTimer === undefined) {
      restAtLatestDeadline = performance.now() + LATEST_REST_MS;
      armRestAtLatestTimer(LATEST_REST_MS);
    }
  });

  function updateVirtualScrollMargin(): void {
    setVirtualScrollMargin(calculateChatScrollMargin(deps.elements.scrollElement(), deps.elements.virtualRoot()));
  }

  function updateUnreadDividerVisibility(): void {
    if (deps.sticky.getCurrentUnreadCount() === 0) {
      setUnreadDividerVisible(undefined);
      return;
    }
    const scrollElement = deps.elements.scrollElement();
    const unreadMessagesDivider = deps.elements.unreadMessagesDivider();
    setUnreadDividerVisible(
      Boolean(
        scrollElement && unreadMessagesDivider && unreadMessagesDividerIsVisible(scrollElement, unreadMessagesDivider),
      ),
    );
  }

  function scheduleUnreadDividerVisibilityUpdate(): void {
    if (deps.sticky.getCurrentUnreadCount() === 0) {
      if (unreadVisibilityFrame !== undefined) {
        cancelAnimationFrame(unreadVisibilityFrame);
        unreadVisibilityFrame = undefined;
      }
      setUnreadDividerVisible(undefined);
      return;
    }
    if (unreadVisibilityFrame !== undefined) return;
    unreadVisibilityFrame = requestAnimationFrame(() => {
      unreadVisibilityFrame = undefined;
      updateUnreadDividerVisibility();
    });
  }

  onCleanup(() => {
    scrollFades.stop();
    if (unreadVisibilityFrame !== undefined) cancelAnimationFrame(unreadVisibilityFrame);
    unreadVisibilityFrame = undefined;
    if (historyBoundaryFrame !== undefined) cancelAnimationFrame(historyBoundaryFrame);
    historyBoundaryFrame = undefined;
    pendingHistoryBoundaryElement = undefined;
    clearRestAtLatestTimer();
  });

  async function markUnreadMessages(): Promise<void> {
    if (deps.markingRead()) return;
    const agentId = conversationOwnerId(deps.props);
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    deps.setMarkingRead(true);
    deps.setComposerError(null, target);
    try {
      await deps.props.onMarkRead();
    } catch (error) {
      deps.setComposerError(currentText().errorMessage(error, currentText().t("chat.unread.markReadFailed")), target);
    } finally {
      deps.setMarkingRead(false);
    }
  }

  function storedUnreadMessageId(boundary: string): string {
    if (deps.props.messages.some((message) => message.id === boundary)) return boundary;
    return visitUnread().messageId ?? boundary;
  }

  let unreadJumpMessageId: string | undefined;

  function takeUnreadJump(messageId: string): boolean {
    if (unreadJumpMessageId !== messageId) return false;
    unreadJumpMessageId = undefined;
    return true;
  }

  async function jumpToUnreadMessages(): Promise<void> {
    const scrollElement = deps.elements.scrollElement();
    const unreadMessagesDivider = deps.elements.unreadMessagesDivider();
    if (!scrollElement) return;
    const unreadBoundary = unreadBoundaryMessageId();
    if (!unreadBoundary) {
      if (deps.props.firstUnreadMessageId) await markUnreadMessages();
      return;
    }
    if (!unreadMessagesDivider) {
      if (!deps.props.onOpenSearchMessage) {
        const drawnDivider = await drawUnreadDivider(unreadBoundary);
        if (drawnDivider) await scrollToDrawnUnreadDivider(scrollElement, drawnDivider);
        else await markUnreadMessages();
        return;
      }
      unreadJumpMessageId = storedUnreadMessageId(unreadBoundary);
      try {
        await deps.props.onOpenSearchMessage(unreadJumpMessageId, { quiet: true });
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      } finally {
        unreadJumpMessageId = undefined;
      }
      await markUnreadMessages();
      return;
    }
    await scrollToDrawnUnreadDivider(scrollElement, unreadMessagesDivider);
  }

  async function drawUnreadDivider(boundary: string): Promise<HTMLDivElement | undefined> {
    const rowIndex = timelineIndexById().get(boundary);
    if (rowIndex === undefined) return undefined;
    deps.sticky.setStickToLatest(false);
    for (let frame = 0; frame < UNREAD_DIVIDER_DRAW_FRAMES; frame += 1) {
      messageVirtualizer.scrollToIndex(rowIndex);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const divider = deps.elements.unreadMessagesDivider();
      if (divider) return divider;
    }
    return undefined;
  }

  async function scrollToDrawnUnreadDivider(scrollElement: HTMLDivElement, divider: HTMLDivElement): Promise<void> {
    const firstUnreadMessage = divider.nextElementSibling instanceof HTMLElement ? divider.nextElementSibling : divider;
    deps.sticky.setStickToLatest(false);
    scrollToUnreadBoundary(scrollElement, firstUnreadMessage);
    await markUnreadMessages();
    requestAnimationFrame(() => {
      const settledBoundary = divider.isConnected ? divider : firstUnreadMessage;
      if (settledBoundary.isConnected) {
        scrollToUnreadBoundary(scrollElement, settledBoundary);
      }
    });
  }

  const shownConversation = () => `${deps.props.server?.id ?? "local"}:${conversationOwnerId(deps.props) ?? ""}`;

  async function jumpToLatestMessage(): Promise<void> {
    const scrollElement = deps.elements.scrollElement();
    if (!scrollElement) return;
    deps.sticky.setStickToLatest(true);
    clearNewMessages();
    if (deps.props.discontinuous) {
      const conversation = shownConversation();
      try {
        await deps.props.onLoadLatest?.();
      } catch {
        actionToast.error(currentText().t("app.errorStatus.messageLoad"));
        return;
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (shownConversation() !== conversation) return;
    }
    scrollToLatestMessage(scrollElement);
  }

  async function leaveOldMessages(): Promise<void> {
    if (deps.props.discontinuous) await jumpToLatestMessage();
  }

  return {
    scrollFades,
    shownMessages,
    showScrollToLatest,
    unreadDividerVisible,
    newMessageCount,
    clearNewMessages,
    messageVirtualizer,
    timelineMessages,
    placedPages,
    toggleRoutineRun,
    toggleActivityGroup,
    toggleAgentMessage,
    updateAnswers,
    timelineIndexById,
    keepPageDrawn,
    openFoldedReport,
    unreadBoundaryMessageId,
    updateScrollFade,
    updateVirtualScrollMargin,
    updateUnreadDividerVisibility,
    scheduleUnreadDividerVisibilityUpdate,
    markUnreadMessages,
    jumpToUnreadMessages,
    takeUnreadJump,
    jumpToLatestMessage,
    leaveOldMessages,
  };
}

export function withQuestionContext(
  shown: AgentMessage[],
  messages: readonly AgentMessage[],
  waitingTurnId: string | undefined,
  narration: (thinking: AgentMessage) => AgentMessage[],
): AgentMessage[] {
  const thinkingByTurn = new Map(
    messages.flatMap((message) =>
      message.kind === "thinking" && message.turnId ? [[message.turnId, message] as const] : [],
    ),
  );
  const placed = new Set(shown.map((message) => message.id));
  const contextOf = (turnId: string | undefined, askedAt?: string): AgentMessage | undefined => {
    const thinking = turnId ? thinkingByTurn.get(turnId) : undefined;
    const rows = thinking ? narration(thinking) : [];
    const context =
      askedAt === undefined ? rows.at(-1) : rows.findLast((row) => row.createdAt && row.createdAt <= askedAt);
    if (!context || placed.has(context.id)) return undefined;
    placed.add(context.id);
    return context;
  };
  const rows = shown.flatMap((message) => {
    const context =
      message.questionPrompt?.resolution && message.createdAt
        ? contextOf(message.turnId, message.createdAt)
        : undefined;
    return context ? [context, message] : [message];
  });
  const waitingThinking = waitingTurnId ? thinkingByTurn.get(waitingTurnId) : undefined;
  if (!waitingTurnId || !waitingThinking) return rows;
  const turnText = narration(waitingThinking);
  const since = questionContextStart(messages, waitingTurnId);
  const recent = turnText.filter((row) => !since || !row.createdAt || row.createdAt > since);
  const answered = messages.filter(
    (message) => message.turnId === waitingTurnId && Boolean(message.questionPrompt?.resolution),
  );
  const answeredAt = answered.reduce<string | undefined>(
    (latest, message) => (message.createdAt && (!latest || message.createdAt > latest) ? message.createdAt : latest),
    undefined,
  );
  const afterAnswer =
    answered.length > 0
      ? turnText.filter((row) => answeredAt && row.createdAt && row.createdAt > answeredAt)
      : turnText;
  const fallback = afterAnswer.slice(-1);
  const context = (recent.length > 0 ? recent : fallback).filter(
    (row, index, all) => !placed.has(row.id) && (index === all.length - 1 || !row.streaming),
  );
  return context.reduce((placedRows, row) => placeInTurn(placedRows, row, waitingTurnId), rows);
}

function questionContextStart(messages: readonly AgentMessage[], turnId: string): string | undefined {
  let start: string | undefined;
  for (const message of messages) {
    const boundary = message.author === "you" || Boolean(message.questionPrompt?.resolution);
    if (message.turnId === turnId && boundary && message.createdAt && (!start || message.createdAt > start))
      start = message.createdAt;
  }
  return start;
}

function placeInTurn(rows: AgentMessage[], row: AgentMessage, turnId: string): AgentMessage[] {
  const writtenAt = row.createdAt;
  const later = writtenAt
    ? rows.findIndex(
        (message) =>
          message.turnId === turnId &&
          message.kind !== "thinking" &&
          message.createdAt !== undefined &&
          message.createdAt > writtenAt,
      )
    : -1;
  const turnEnd = rows.findLastIndex((message) => message.turnId === turnId) + 1;
  const at = later >= 0 ? later : turnEnd > 0 ? turnEnd : rows.length;
  return [...rows.slice(0, at), row, ...rows.slice(at)];
}

function placePendingByArrival(
  rows: AgentMessage[],
  pending: readonly AgentMessage[],
  arrivals: ReadonlyMap<string, number>,
  ownSendTimes: ReadonlyMap<string, number>,
): AgentMessage[] {
  const firstPending = pending[0];
  if (!firstPending) return rows;
  const sentAt = (message: AgentMessage) => Date.parse(message.createdAt ?? "");
  const arrivedAt = (row: AgentMessage) => ownSendTimes.get(row.id) ?? arrivals.get(row.id) ?? 0;
  const firstSentAt = sentAt(firstPending);
  const later = rows.findLastIndex((row) => !(arrivedAt(row) >= firstSentAt)) + 1;
  const laterRows = rows.slice(later);
  const slots = pending.map((message) => {
    const slot = laterRows.findIndex((row) => arrivedAt(row) >= sentAt(message));
    return slot < 0 ? laterRows.length : slot;
  });
  const pendingAt = (slot: number) => pending.filter((_, index) => slots[index] === slot);
  return [
    ...rows.slice(0, later),
    ...laterRows.flatMap((row, slot) => [...pendingAt(slot), row]),
    ...pendingAt(laterRows.length),
  ];
}
