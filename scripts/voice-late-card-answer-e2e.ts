import assert from "node:assert/strict";
import type { ConversationMessage, QueueDelivery } from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { connectChannelE2e, writeReport } from "./channel-e2e-support";

const SERVER_ID = "local";
const THREAD_ID = "voice-late-card-answer-e2e-thread";

interface Step {
  do:
    | "speak"
    | "join"
    | "type"
    | "agent"
    | "report"
    | "chatter"
    | "answer"
    | "say-answer"
    | "reopen"
    | "interrupt"
    | "end";
  turn?: string;
  continues?: "completed" | "interrupted";
}

interface Case {
  name: string;
  steps: Step[];
  read: string[];
}

const CASES: Case[] = [
  {
    name: "late card answer is read once",
    steps: [
      { do: "speak", turn: "a" },
      { do: "answer", turn: "a" },
      { do: "type", turn: "late" },
      { do: "type", turn: "typed" },
    ],
    read: ["a", "late"],
  },
  {
    name: "typed message stays silent",
    steps: [
      { do: "speak", turn: "a" },
      { do: "type", turn: "typed" },
    ],
    read: ["a"],
  },
  {
    name: "card of a typed turn stays silent",
    steps: [
      { do: "speak", turn: "a" },
      { do: "type", turn: "typed" },
      { do: "answer", turn: "typed" },
      { do: "type", turn: "late" },
    ],
    read: ["a"],
  },
  {
    name: "card answered after a later spoken turn is read",
    steps: [
      { do: "speak", turn: "a" },
      { do: "speak", turn: "b" },
      { do: "answer", turn: "a" },
      { do: "type", turn: "late" },
    ],
    read: ["a", "b", "late"],
  },
  {
    name: "card answered after an interrupted reading is read",
    steps: [{ do: "speak", turn: "a" }, { do: "interrupt" }, { do: "answer", turn: "a" }, { do: "type", turn: "late" }],
    read: ["a", "late"],
  },
  {
    name: "second late card of the late answer turn is read",
    steps: [
      { do: "speak", turn: "a" },
      { do: "answer", turn: "a" },
      { do: "type", turn: "late" },
      { do: "answer", turn: "late" },
      { do: "type", turn: "late2" },
    ],
    read: ["a", "late", "late2"],
  },
  {
    name: "late answer that continues in a second turn is read once",
    steps: [
      { do: "speak", turn: "a" },
      { do: "answer", turn: "a" },
      { do: "type", turn: "part", continues: "completed" },
      { do: "type", turn: "late" },
      { do: "type", turn: "typed" },
    ],
    read: ["a", "late"],
  },
  {
    name: "late answer that continues after an interrupted turn is read once",
    steps: [
      { do: "speak", turn: "a" },
      { do: "answer", turn: "a" },
      { do: "type", turn: "part", continues: "interrupted" },
      { do: "type", turn: "late" },
      { do: "type", turn: "typed" },
    ],
    read: ["a", "late"],
  },
  {
    name: "typed message after a card that opened again stays silent",
    steps: [
      { do: "speak", turn: "a" },
      { do: "answer", turn: "a" },
      { do: "reopen", turn: "a" },
      { do: "type", turn: "typed" },
    ],
    read: ["a"],
  },
  {
    name: "card answered after the conversation ended stays silent",
    steps: [{ do: "speak", turn: "a" }, { do: "end" }, { do: "answer", turn: "a" }, { do: "type", turn: "late" }],
    read: ["a"],
  },
  {
    name: "late card answered by voice is read once",
    steps: [
      { do: "speak", turn: "a" },
      { do: "say-answer", turn: "a" },
      { do: "type", turn: "late" },
      { do: "type", turn: "typed" },
    ],
    read: ["a", "late"],
  },
  {
    name: "late voice answer that continues after an interrupted turn is read once",
    steps: [
      { do: "speak", turn: "a" },
      { do: "say-answer", turn: "a" },
      { do: "type", turn: "part", continues: "interrupted" },
      { do: "type", turn: "late" },
      { do: "type", turn: "typed" },
    ],
    read: ["a", "late"],
  },
  {
    name: "late card after a late voice answer is read",
    steps: [
      { do: "speak", turn: "a" },
      { do: "say-answer", turn: "a" },
      { do: "type", turn: "late" },
      { do: "answer", turn: "late" },
      { do: "type", turn: "late2" },
    ],
    read: ["a", "late", "late2"],
  },
  {
    name: "agent-started turn is still read",
    steps: [
      { do: "speak", turn: "a" },
      { do: "agent", turn: "own" },
    ],
    read: ["a", "own"],
  },
  {
    name: "message that joins a running turn is read once",
    steps: [
      { do: "join", turn: "running" },
      { do: "type", turn: "typed" },
    ],
    read: ["running"],
  },
  {
    name: "each report from another agent that answers the user is read",
    steps: [
      { do: "speak", turn: "a" },
      { do: "report", turn: "first" },
      { do: "report", turn: "second" },
      { do: "chatter", turn: "other" },
    ],
    read: ["a", "first", "second"],
  },
  {
    name: "report from another agent after an interrupted reading is read",
    steps: [{ do: "speak", turn: "a" }, { do: "interrupt" }, { do: "report", turn: "report" }],
    read: ["a", "report"],
  },
  {
    name: "report from another agent after the conversation ended stays silent",
    steps: [{ do: "speak", turn: "a" }, { do: "end" }, { do: "report", turn: "report" }],
    read: ["a"],
  },
];

type ShownStep =
  | { do: "ask"; dictation?: true }
  | { do: "show" | "start" | "end" | "continue"; turn: string; joined?: true }
  | { do: "type" | "begin" | "row" | "run" | "host" | "note" | "card"; turn: string }
  | { do: "slow" | "requeue" | "mark" }
  | { do: "wait" }
  | { do: "interrupt" };

interface ShownCase {
  name: string;
  joined?: true;
  steps: ShownStep[];
  expected: string[];
}

type ShownReply = Pick<ConversationMessage, "id" | "turnId" | "author" | "status" | "text" | "createdAt" | "itemType">;

type QueueRow = Pick<QueueDelivery, "id" | "status" | "turnId">;

type ShownEvent =
  | {
      type: "queue-changed";
      snapshot: { agentId: string; deliveries: QueueRow[] };
    }
  | { type: "conversation"; snapshot: { agentId: string; messages: ShownReply[] } }
  | { type: "turn-started"; turnId: string; origin: "user" }
  | {
      type: "turn-completed";
      turnId: string;
      origin: "user";
      status: "completed";
      continues?: boolean;
      answersUser?: boolean;
    };

const SHOWN_CASES: ShownCase[] = [
  {
    name: "shown reply is read once before its turn ends",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a" },
      { do: "show", turn: "a" },
      { do: "wait" },
      { do: "end", turn: "a" },
      { do: "wait" },
    ],
    expected: ["read a", "finished a", "turn ended a", "listening"],
  },
  {
    name: "shown reply is not cut when the turn ends during the reading",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a" },
      { do: "show", turn: "a" },
      { do: "end", turn: "a" },
      { do: "wait" },
    ],
    expected: ["read a", "turn ended a", "finished a", "listening"],
  },
  {
    name: "continued work does not cut the shown reply and its reply is read after it",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a" },
      { do: "show", turn: "a" },
      { do: "continue", turn: "a" },
      { do: "start", turn: "b" },
      { do: "show", turn: "b" },
      { do: "wait" },
      { do: "end", turn: "b" },
      { do: "wait" },
    ],
    expected: ["read a", "turn ended a", "finished a", "read b", "finished b", "turn ended b", "listening"],
  },
  {
    name: "interrupted shown reply is not read again",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a" },
      { do: "show", turn: "a" },
      { do: "interrupt" },
      { do: "end", turn: "a" },
      { do: "wait" },
    ],
    expected: ["read a", "cut a", "turn ended a"],
  },
  {
    joined: true,
    name: "joined client: continued work does not cut the shown reply and its reply is read after it",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a", joined: true },
      { do: "show", turn: "a" },
      { do: "continue", turn: "a", joined: true },
      { do: "start", turn: "b", joined: true },
      { do: "wait" },
      { do: "show", turn: "b" },
      { do: "wait" },
      { do: "end", turn: "b" },
      { do: "wait" },
    ],
    expected: [
      "read a",
      "turn ended a",
      "waiting",
      "finished a",
      "listening",
      "read b",
      "finished b",
      "turn ended b",
      "listening",
    ],
  },
  {
    joined: true,
    name: "joined client: a row that comes after its turn ended does not start the call again",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a", joined: true },
      { do: "show", turn: "a" },
      { do: "continue", turn: "a", joined: true },
      { do: "wait" },
      { do: "begin", turn: "b" },
      { do: "end", turn: "b" },
      { do: "wait" },
      { do: "row", turn: "b" },
      { do: "wait" },
    ],
    expected: ["read a", "turn ended a", "finished a", "listening", "turn ended b", "waiting", "listening"],
  },
  {
    joined: true,
    name: "joined client: a slow page does not make the voice read the shown reply again",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a", joined: true },
      { do: "show", turn: "a" },
      { do: "slow" },
      { do: "continue", turn: "a", joined: true },
      { do: "start", turn: "b", joined: true },
      { do: "note", turn: "b" },
      { do: "wait" },
    ],
    expected: ["read a", "turn ended a", "waiting", "finished a", "read note", "finished note", "listening"],
  },
  {
    joined: true,
    name: "joined client: typed message stops the shown reply when the queue names its turn",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a", joined: true },
      { do: "show", turn: "a" },
      { do: "end", turn: "a" },
      { do: "type", turn: "typed" },
      { do: "wait" },
    ],
    expected: ["read a", "turn ended a", "cut a", "listening"],
  },
  {
    name: "turn that the queue does not show stops the shown reply at once",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a" },
      { do: "show", turn: "a" },
      { do: "end", turn: "a" },
      { do: "begin", turn: "hidden" },
      { do: "wait" },
    ],
    expected: ["read a", "turn ended a", "cut a", "listening"],
  },
  {
    joined: true,
    name: "joined client: turn that the queue does not show stops the shown reply with no queue update",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a", joined: true },
      { do: "show", turn: "a" },
      { do: "end", turn: "a" },
      { do: "begin", turn: "hidden" },
      { do: "wait" },
    ],
    expected: ["read a", "turn ended a", "cut a", "listening"],
  },
  {
    joined: true,
    name: "joined client: late card answer stops the shown reply at once",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a", joined: true },
      { do: "show", turn: "a" },
      { do: "end", turn: "a" },
      { do: "card", turn: "a" },
      { do: "begin", turn: "hidden" },
      { do: "mark" },
      { do: "wait" },
    ],
    expected: ["read a", "turn ended a", "cut a", "turn started", "listening"],
  },
  {
    joined: true,
    name: "joined client: the queue of the host shows continued work when no queue update comes",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a", joined: true },
      { do: "show", turn: "a" },
      { do: "continue", turn: "a", joined: true },
      { do: "host", turn: "b" },
      { do: "begin", turn: "b" },
      { do: "wait" },
    ],
    expected: ["read a", "turn ended a", "waiting", "finished a", "listening"],
  },
  {
    joined: true,
    name: "joined client: a late row of the waiting request does not cut the shown reply",
    steps: [
      { do: "ask" },
      { do: "start", turn: "a", joined: true },
      { do: "show", turn: "a" },
      { do: "continue", turn: "a", joined: true },
      { do: "begin", turn: "b" },
      { do: "requeue" },
      { do: "run", turn: "b" },
      { do: "wait" },
    ],
    expected: ["read a", "turn ended a", "waiting", "finished a", "listening"],
  },
  {
    name: "dictated message waits for the end of the turn",
    steps: [
      { do: "ask", dictation: true },
      { do: "start", turn: "a" },
      { do: "show", turn: "a" },
      { do: "wait" },
      { do: "end", turn: "a" },
      { do: "wait" },
    ],
    expected: ["turn ended a", "read a", "finished a", "listening"],
  },
];

const SPEECH_PATH = "/src/features/speech/";
const STAND_IN = `shown-reply-e2e-${Date.now()}`;
const STAND_INS: Record<string, string> = {
  "speech-port.ts": `export const speechPort = () => window.shownReplyE2E.port;`,
  "speech-playback.ts": `
    const voice = window.shownReplyE2E.voice;
    const none = () => undefined;
    export const untilSpeechStopsPlaying = voice.quiet;
    export const stopSpeech = voice.stop;
    export const readAloud = voice.read;
    export const speechReading = () => null;
    export { none as loadRecording, none as pauseSpeech, none as playRecording, none as playSpokenReply,
      none as prepareFirstPart, none as recordingSummary, none as releaseSpeech, none as resumeSpeech,
      none as seekSpeech, none as setUpcomingReading };`,
};

const logger = createOpenBotLogger("voice-late-card-answer-e2e");
const { page, close } = await connectChannelE2e("voice-late-card-answer-e2e");

const results = await page.evaluate(
  async ({ cases, serverId, threadId }) => {
    const moduleOf = (path: string) => import(new URL(path, location.origin).href);
    const speech = await moduleOf("/src/features/speech/speech-replies.ts");
    const outcomes = [];
    for (const [index, test] of cases.entries()) {
      const agentId = `voice-late-card-answer-e2e-${index}`;
      const agent = { serverId, agentId };
      const read: string[] = [];
      let ending = "";
      const stop = speech.onDictatedReplyEnd((who: { agentId: string }) => {
        if (who.agentId === agentId && ending) read.push(ending);
      });
      const isMainThread = () => true;
      const turn = async (
        turnId = "",
        origin: "user" | "agent" | "unknown",
        continues?: string,
        answersUser = false,
      ) => {
        speech.readDictatedReplies({ type: "turn-started", agentId, threadId, turnId, origin }, serverId, isMainThread);
        await complete(turnId, continues, answersUser);
      };
      const complete = async (turnId: string, continues?: string, answersUser = false) => {
        ending = turnId;
        speech.readDictatedReplies(
          {
            type: "turn-completed",
            agentId,
            threadId,
            turnId,
            status: continues ?? "completed",
            ...(continues ? { continues: true } : {}),
            ...(answersUser ? { answersUser: true } : {}),
          },
          serverId,
          isMainThread,
        );
        const deadline = performance.now() + (test.read.includes(turnId) ? 10_000 : 200);
        while (!read.includes(turnId) && performance.now() < deadline)
          await new Promise((done) => setTimeout(done, 20));
        ending = "";
      };
      for (const step of test.steps) {
        if (step.do === "speak") {
          speech.noteDictatedMessage(agent, "Sign in to the site for me.", { always: true });
          await turn(step.turn, "user");
        } else if (step.do === "join") {
          const { turn: turnId = "" } = step;
          const id = `${agentId}-joins`;
          speech.readDictatedReplies(
            { type: "turn-started", agentId, threadId, turnId, origin: "user" },
            serverId,
            isMainThread,
          );
          speech.noteDictatedMessage(agent, "Tell me the time too.", { always: true });
          speech.claimDictatedSend(agent)?.(id);
          speech.readDictatedReplies(
            { type: "queue-changed", snapshot: { agentId, deliveries: [{ id, turnId, status: "running" }] } },
            serverId,
            isMainThread,
          );
          await complete(turnId);
        } else if (step.do === "report") await turn(step.turn, "agent", undefined, true);
        else if (step.do === "chatter") await turn(step.turn, "agent");
        else if (step.do === "type") await turn(step.turn, "user", step.continues);
        else if (step.do === "agent") await turn(step.turn, "unknown");
        else if (step.do === "answer") speech.noteLateCardAnswer(agent, step.turn);
        else if (step.do === "say-answer") {
          speech.noteDictatedMessage(agent, "The second one.", { always: true });
          speech.noteLateCardAnswer(agent, step.turn);
          if (speech.claimDictatedSend(agent)) speech.forgetDictatedMessage(agent);
        } else if (step.do === "reopen")
          speech.readDictatedReplies(
            { type: "browser-takeover-requested", request: { agentId, threadId, turnId: step.turn } },
            serverId,
            isMainThread,
          );
        else {
          speech.dropDictatedReply(agent);
          if (step.do === "end") speech.forgetVoiceTurns(agent);
        }
      }
      speech.dropDictatedReply(agent);
      speech.forgetVoiceTurns?.(agent);
      stop();
      outcomes.push({ name: test.name, read, expected: test.read });
    }
    return { outcomes };
  },
  { cases: CASES, serverId: SERVER_ID, threadId: THREAD_ID },
);

await page.route(`**/*${STAND_IN}*`, async (route) => {
  const url = new URL(route.request().url());
  const standIn = STAND_INS[url.pathname.slice(SPEECH_PATH.length)];
  if (standIn) return route.fulfill({ contentType: "text/javascript", body: standIn });
  const response = await fetch(`${url.origin}${url.pathname}`);
  const source = (await response.text()).replace(
    /(from\s+")([^"?]*\/(speech-port|speech-playback)\.ts)[^"]*"/gu,
    `$1$2?${STAND_IN}"`,
  );
  return route.fulfill({ contentType: "text/javascript", body: source });
});

const shownOutcomes = await page.evaluate(
  async ({ cases, localServerId, threadId, moduleUrl }) => {
    const messages: ShownReply[] = [];
    let log: string[] = [];
    let pageDelay = 0;
    let hostRows: QueueRow[] = [];
    let playing: { name: string; done: () => void; ended: Promise<void> } | undefined;
    const finish = (how: string) => {
      const current = playing;
      if (!current) return;
      playing = undefined;
      log.push(`${how} ${current.name}`);
      current.done();
    };
    Object.assign(window, {
      shownReplyE2E: {
        port: {
          voice: { getSpeechSettings: async () => ({ readReplies: true }), warmSpeech: async () => undefined },
          agent: {
            readConversationPage: async () => {
              const page = { messages: [...messages] };
              await new Promise((done) => setTimeout(done, pageDelay));
              return page;
            },
            listQueue: async () => ({ deliveries: hostRows }),
          },
        },
        voice: {
          stop: () => finish("cut"),
          quiet: async () => {
            while (playing) await playing.ended;
          },
          read: async (text: string) => {
            finish("cut");
            const name = text.split(" ").at(-1)?.replace(".", "") ?? "";
            log.push(`read ${name}`);
            const { promise, resolve } = Promise.withResolvers<void>();
            playing = { name, done: resolve, ended: promise };
            const timer = setTimeout(() => finish("finished"), 700);
            await promise;
            clearTimeout(timer);
            return { completed: true, firstAudioMs: 0, seconds: 0.4 };
          },
        },
      },
    });
    const speech = await import(moduleUrl);
    const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
    const outcomes = [];
    for (const [index, test] of cases.entries()) {
      const agentId = `shown-reply-e2e-${index}`;
      const serverId = test.joined ? `joined-${localServerId}` : localServerId;
      const agent = { serverId, agentId };
      const id = `${agentId}-message`;
      log = [];
      messages.length = 0;
      pageDelay = 0;
      const stopEnd = speech.onDictatedReplyEnd(() => log.push("listening"));
      const stopStart = speech.onDictatedReplyStart(() => log.push("waiting"));
      const send = (event: ShownEvent) =>
        speech.readDictatedReplies({ agentId, threadId, ...event }, serverId, () => true);
      const queue = (status: QueueDelivery["status"], turnId: string | null) => {
        hostRows = [{ id, status, turnId }];
        send({ type: "queue-changed", snapshot: { agentId, deliveries: hostRows } });
      };
      const ended = (turnId: string, how: "continues" | "unmarked" | "answers") => {
        log.push(`turn ended ${turnId}`);
        const marks = { continues: how === "continues", answersUser: how === "answers" };
        send({ type: "turn-completed", turnId, status: "completed", origin: "user", ...marks });
      };
      for (const step of test.steps) {
        if (step.do === "ask") {
          speech.noteDictatedMessage(agent, "Tell me the day.", {
            always: !step.dictation,
            progressUpdate: () => true,
          });
          speech.claimDictatedSend(agent)?.(id);
        } else if (step.do === "start") {
          if (!step.joined) queue("running", step.turn);
          send({ type: "turn-started", turnId: step.turn, origin: "user" });
          await pause(50);
          queue("running", step.turn);
        } else if (step.do === "slow") pageDelay = 300;
        else if (step.do === "begin") send({ type: "turn-started", turnId: step.turn, origin: "user" });
        else if (step.do === "row") queue("completed", step.turn);
        else if (step.do === "run") queue("running", step.turn);
        else if (step.do === "requeue") queue("queued", null);
        else if (step.do === "host") hostRows = [{ id, status: "running", turnId: step.turn }];
        else if (step.do === "card") speech.noteLateCardAnswer(agent, step.turn);
        else if (step.do === "mark") log.push("turn started");
        else if (step.do === "note") {
          const createdAt = new Date().toISOString();
          const note = { id: "note", turnId: step.turn, author: "assistant", status: "completed" } as const;
          messages.push({ ...note, itemType: "commentary", text: "This is a note.", createdAt });
          send({ type: "conversation", snapshot: { agentId, messages: [...messages] } });
        } else if (step.do === "type") {
          send({ type: "turn-started", turnId: step.turn, origin: "user" });
          await pause(50);
          const typed = { id: `${id}-typed`, status: "running" as const, turnId: step.turn };
          const spoken = { id, status: "completed" as const, turnId: "a" };
          send({ type: "queue-changed", snapshot: { agentId, deliveries: [spoken, typed] } });
        } else if (step.do === "show") {
          const text = `This is the reply of turn ${step.turn}.`;
          const createdAt = new Date().toISOString();
          messages.push({
            id: step.turn,
            turnId: step.turn,
            author: "assistant",
            status: "completed",
            text,
            createdAt,
          });
          queue("completed", step.turn);
          await pause(50);
        } else if (step.do === "continue") {
          if (!step.joined) queue("queued", null);
          ended(step.turn, step.joined ? "unmarked" : "continues");
        } else if (step.do === "end") ended(step.turn, "answers");
        else if (step.do === "interrupt") speech.dropDictatedReply(agent);
        else await pause(1_500);
      }
      stopEnd();
      stopStart();
      speech.dropDictatedReply(agent);
      speech.forgetVoiceTurns(agent);
      outcomes.push({ name: test.name, read: log, expected: test.expected });
    }
    return outcomes;
  },
  {
    cases: SHOWN_CASES,
    localServerId: SERVER_ID,
    threadId: THREAD_ID,
    moduleUrl: `${SPEECH_PATH}speech-replies.ts?${STAND_IN}`,
  },
);
await page.unroute(`**/*${STAND_IN}*`);

const checks = [...results.outcomes, ...shownOutcomes].map((outcome) => ({
  ...outcome,
  passed: JSON.stringify(outcome.read) === JSON.stringify(outcome.expected),
}));
const reportPath = writeReport("voice-late-card-answer", { checks });
await close();
for (const check of checks) logger.info(`${check.passed ? "PASS" : "FAIL"} ${check.name}`, { ...check });
logger.info("Report written.", { reportPath });
assert.ok(
  checks.every((check) => check.passed),
  "A voice late card answer check failed.",
);
