import assert from "node:assert/strict";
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

const checks = results.outcomes.map((outcome) => ({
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
