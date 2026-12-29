import {
  type ConversationMessage,
  routineCardMessageId,
  routineReportMessageId,
  routineRunConversationEventItemType,
} from "@openbot/contracts/ipc";
import type { RoutineRunCardControls } from "@openbot/ui/data";
import { threadLists } from "@openbot/ui/features/conversation/threads/thread-items";
import { MAIN_THREAD_ID } from "@openbot/ui/features/conversation/threads/thread-types";
import { toAgentMessage } from "../src/app-message-projection";
import type { ConversationThreads } from "../src/features/conversation/conversation-types";
import { StoryConversation } from "./conversation-story-support";
import { requireFixture, STORY_AGENTS } from "./fixtures";

const agent = requireFixture(STORY_AGENTS[0], "Story agent");
const HALF_HOUR = 30 * 60_000;
const SLOTS = 10;
const QUESTION_SLOT = 7;
const START = Math.floor(Date.now() / HALF_HOUR) * HALF_HOUR - SLOTS * HALF_HOUR;

interface ChatRoutine {
  id: string;
  name: string;
}

interface ChatRun {
  id: string;
  routine: ChatRoutine;
  slot: number;
  at: number;
  failed: boolean;
  report: string;
}

const INBOX: ChatRoutine = { id: "inbox-check", name: "Inbox check" };
const BACKUP: ChatRoutine = { id: "server-backup", name: "Server backup" };
const ROUTINES = [INBOX, BACKUP];

const INBOX_REPORTS = [
  "2 new messages. Neither needs a reply today.",
  "1 new message: the monthly invoice from Hetzner. I filed it.",
  "3 new messages. Anna asks to move Thursday’s call to 3 PM.",
  "1 new newsletter. I archived it.",
  "2 new messages. Both are calendar confirmations.",
  "1 new message: the signed contract from Northwind.",
  "4 new messages. None is urgent.",
  "1 new message: a receipt from the train company.",
  "2 new messages. Marek sent the final logo files.",
  "1 new message. Anna confirmed the call for Thursday at 3 PM.",
];

const BACKUP_REPORTS = [
  "Backup finished. 2.4 GB in 41 seconds.",
  "Backup finished. 2.4 GB in 39 seconds.",
  "The backup stopped: the disk is full. I need 1.2 GB more space on /var/backups.",
  "Backup finished. 2.5 GB in 44 seconds.",
  "Backup finished. 2.5 GB in 42 seconds.",
];

const RUNS: ChatRun[] = Array.from({ length: SLOTS }, (_, slot) => {
  const at = START + slot * HALF_HOUR;
  const inbox: ChatRun = {
    id: `inbox-${slot}`,
    routine: INBOX,
    slot,
    at,
    failed: false,
    report: INBOX_REPORTS[slot] ?? "",
  };
  if (slot % 2 !== 0) return [inbox];
  const index = slot / 2;
  const backup: ChatRun = {
    id: `backup-${slot}`,
    routine: BACKUP,
    slot,
    at: at + 2 * 60_000,
    failed: index === 2,
    report: BACKUP_REPORTS[index] ?? "",
  };
  return [inbox, backup];
}).flat();

function text(id: string, author: "user" | "assistant", at: number, body: string): ConversationMessage {
  return { id, author, text: body, createdAt: new Date(at).toISOString(), status: "completed" };
}

function card(run: ChatRun): ConversationMessage {
  const createdAt = new Date(run.at).toISOString();
  return {
    id: routineCardMessageId(run.id),
    author: "system",
    source: "system",
    text: run.routine.name,
    createdAt,
    status: "completed",
    routine: { routineId: run.routine.id, runId: run.id, name: run.routine.name, scheduledFor: createdAt },
    itemType: routineRunConversationEventItemType(run.failed ? "failed" : "succeeded", run.routine.id, run.id),
  };
}

function report(run: ChatRun): ConversationMessage {
  return {
    ...text(routineReportMessageId(run.id), "assistant", run.at + 60_000, run.report),
    replyToMessageId: routineCardMessageId(run.id),
  };
}

function chatMessages(): ConversationMessage[] {
  const question = START + QUESTION_SLOT * HALF_HOUR - 12 * 60_000;
  return [
    text("ask", "user", START - 6 * 60_000, "Back up the server every hour, and check my inbox every 30 minutes."),
    text("answer", "assistant", START - 5 * 60_000, "Done. Both routines are on, and I report each result here."),
    ...RUNS.filter((run) => run.slot < QUESTION_SLOT).flatMap((run) => [card(run), report(run)]),
    text("launch", "user", question, "What is left before the launch on Friday?"),
    text(
      "launch-answer",
      "assistant",
      question + 60_000,
      "Two things: the pricing page needs your approval, and the launch email has no subject line yet.",
    ),
    ...RUNS.filter((run) => run.slot >= QUESTION_SLOT).flatMap((run) => [card(run), report(run)]),
  ];
}

function controls(runId: string): RoutineRunCardControls {
  const run = RUNS.find((item) => item.id === runId);
  return {
    details: () => ({
      instruction: "",
      steps: [],
      answer: run?.report,
      endedAt: run && new Date(run.at + 41_000).toISOString(),
    }),
    onOpenThread: () => {},
  };
}

function chatThreads(): ConversationThreads {
  const nothing = () => {};
  return {
    header: {
      ...threadLists({
        tasks: [],
        open: [],
        mainUpdatedAt: new Date(START).toISOString(),
        draft: false,
        draftTitle: "",
        hidden: new Set(),
        waitsFor: () => undefined,
      }),
      activeId: MAIN_THREAD_ID,
      canStartNew: false,
      onOpen: nothing,
      onNew: nothing,
      onClose: nothing,
      onCloseOthers: nothing,
      onCloseToTheLeft: nothing,
      onCloseToTheRight: nothing,
      onMove: nothing,
      onRestore: nothing,
    },
    side: {
      tabs: [],
      thread: () => undefined,
      onToSide: nothing,
      onToChat: nothing,
      onClose: nothing,
      onMove: nothing,
    },
    open: undefined,
    tasks: [],
    limit: 4,
    running: 0,
    conversation: undefined,
    olderMessages: undefined,
    newerMessages: undefined,
    approval: undefined,
    acceptsFiles: false,
    acceptsReplies: false,
    onSend: async () => true,
    onStop: nothing,
    onRead: undefined,
    onRespondApproval: async () => true,
    contextState: undefined,
    branchSource: () => undefined,
    routineCard: (run) => controls(run.runId),
    routineThread: () => nothing,
    onOpenRoutineThread: async () => true,
    onOpenRoutineRun: async () => true,
    focusMessage: null,
    onOpenMessage: async () => false,
  };
}

export function RepeatedReportsConversation(props: { firstUnreadMessageId?: string }) {
  const messages = chatMessages().map((message) => toAgentMessage(message, agent.id));
  return (
    <StoryConversation
      agent={agent}
      agents={[agent]}
      messages={messages}
      firstUnreadMessageId={props.firstUnreadMessageId ?? null}
      availableRoutineIds={ROUTINES.map((routine) => routine.id)}
      threads={chatThreads()}
    />
  );
}
