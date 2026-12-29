import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { speechTextFromMarkdown } from "@openbot/contracts/speech-text";
import { type SpokenReplyEvent, spokenReplyEvent } from "@openbot/contracts/team-protocol/spoken-reply-v1";
import { createOpenBotLogger } from "@openbot/logging";
import { createSpeechFeed } from "../apps/mobile/src/features/chat/model/live-conversation";
import {
  type SpokenTurn,
  spokenMarkdown,
  withSpokenReply,
  withWholeAnswer,
} from "../apps/mobile/src/features/chat/model/spoken-reply";
import { SpokenReplies } from "../src/backend/agent/spoken-replies";
import { modelTextMask } from "../src/backend/mcp-redaction";

const NAME = "spoken-reply-e2e";
const OUT = resolve(import.meta.dirname, `../.openbot-build/${NAME}`);
const SECRET = "sk-ant-api03-Zx81mQpL0vTnRk5Wc7YbJh2Ds9Ge4Uf6Aa3Kx8Mv1Nq5Pt0Ry7Ei2Ow4";
const SAVED = "blue harbor lantern 42";
const TURN = "turn-1";
const checks: { name: string; detail: string }[] = [];

function speak(parts: readonly string[], step: number) {
  const events: SpokenReplyEvent[] = [];
  const replies = new SpokenReplies({
    textMask: () => modelTextMask([SAVED]),
    agentForThread: (threadId) => (threadId === "provider-thread" ? "chief" : undefined),
    publicThreadId: () => "public-thread",
    emit: (event) => {
      const decoded = spokenReplyEvent(JSON.parse(JSON.stringify(event)));
      assert.ok(decoded);
      events.push(decoded);
    },
  });
  for (const [part, text] of parts.entries()) {
    for (let at = 0; at < text.length; at += step)
      replies.handle({
        threadId: "provider-thread",
        turnId: TURN,
        part,
        delta: text.slice(at, at + step),
        ended: false,
      });
    replies.handle({ threadId: "provider-thread", turnId: TURN, part, delta: "", ended: true });
  }
  return events;
}

function heard(events: readonly SpokenReplyEvent[]) {
  let turn: SpokenTurn | null = null;
  const seen: string[] = [];
  for (const event of events) {
    turn = withSpokenReply(turn, event);
    seen.push(spokenMarkdown(turn.parts).all);
  }
  assert.ok(turn && !turn.broken);
  return { final: spokenMarkdown(turn.parts), seen };
}

const mask = modelTextMask([SAVED]).mask;
for (const step of [1, 3, 7, 40]) {
  const parts = [
    "I will look at the calendar first.",
    `The key is ${SECRET} and the phrase is ${SAVED}, so keep them.`,
  ];
  const events = speak(parts, step);
  const { final, seen } = heard(events);
  assert.equal(final.all, parts.map(mask).join("\n\n"));
  assert.ok(final.ended);
  for (const text of seen) {
    assert.ok(!text.includes(SECRET.slice(0, 24)), `A secret was shown: ${text}`);
    assert.ok(!text.includes(SAVED), `A saved value was shown: ${text}`);
  }
  assert.ok(events.every((event) => event.threadId === "public-thread" && event.agentId === "chief"));
  checks.push({ name: `masked stream in steps of ${step}`, detail: `${events.length} events, "${final.all}"` });
}

for (const marker of ["[[no-update]]", "NO_REPLY", "**NO_REPLY**"])
  for (const step of [1, 4, 40]) {
    const { final, seen } = heard(speak([`No problem, it is done.\n\n${marker}`, marker, "Now the last part."], step));
    assert.equal(final.all.replace(/\s+/g, " "), "No problem, it is done. Now the last part.");
    for (const text of seen) assert.ok(!/\[\[|NO_/.test(text), `A quiet line was shown: ${text}`);
  }
checks.push({ name: "a quiet line is not spoken", detail: "ok" });

const events = speak(["One two three four five six seven eight nine ten eleven twelve thirteen."], 2);
const lost = [...events.slice(0, 2), ...events.slice(3)].reduce<SpokenTurn | null>(withSpokenReply, null);
assert.ok(lost?.broken);
checks.push({ name: "a lost event marks the stream as broken", detail: `${lost?.parts[0]?.text}` });
assert.throws(() => spokenReplyEvent({ type: "spoken-reply", agentId: "chief" }));
assert.equal(spokenReplyEvent({ type: "conversation-delta" }), null);
checks.push({ name: "a malformed event is refused and other events are ignored", detail: "ok" });

const ANSWERS = [
  "Of course, here's a longer one. So far your tests have gone well: you said my reply after muting the mic came through, and you said it's working fine. You also mentioned one small issue you plan to fix, though you haven't told me what it is yet. For this round, listen for three things: whether my voice stays steady from start to finish, whether any words get clipped between sentences, and whether it keeps playing if your screen locks partway through. You could also try talking over me right about now, to see how quickly I stop. And if I simply carry on, chatting happily to myself, then we've found your next thing to fix.",
  "Here it is again. Your tests are going well so far: you told me my reply came through after you muted the mic, and that things are working fine. This time, listen for a steady voice, no clipped words between sentences, and playback that carries on even if your screen locks. When you're ready, talk over me and see how quickly I stop.",
  "Open config.json with Node.js 22.4, then visit openbot.run. It costs 3.50 euros, e.g. for one seat. Done!",
  "**Two things** changed.\n\n- The [build](https://example.com/a.b) is green.\n- `main.ts` has *one* warning\n\n1. Fix it.\n2. Ship it on 24.12. at noon.",
  "会議は木曜日の三時です。その日はもう一つ会議があります。移動しますか？はい、できます。",
  "Four.",
  "A single long sentence without any punctuation that goes on and on because the agent forgot to end it somewhere in the middle of the thought",
];
const compact = (text: string) => text.replace(/\s+/gu, "");
let readings = 0;
for (const answer of ANSWERS)
  for (let step = 1; step <= 120; step += 1)
    for (const opensEarly of [true, false]) {
      const feed = createSpeechFeed(600, opensEarly);
      for (let at = step; at < answer.length; at += step) feed.update(answer.slice(0, at), false);
      feed.update(answer, true);
      assert.equal(compact(feed.parts.join("")), compact(speechTextFromMarkdown(answer)), `Steps of ${step}`);
      readings += 1;
    }
checks.push({ name: "each word of an answer is read once, in every chunk size", detail: `${readings} readings` });

const [first = "", second = ""] = ANSWERS;
for (const cut of [0, 1, 40, 200, second.length]) {
  const heardSoFar = second.slice(0, cut);
  const feed = createSpeechFeed(600, true);
  feed.update(first, true);
  const all = heardSoFar ? `${first}\n\n${heardSoFar}` : first;
  feed.update(all, false);
  feed.update(withWholeAnswer(all, heardSoFar || first, second), true);
  assert.equal(compact(feed.parts.join("")), compact(`${first}${second}`), `Cut at ${cut}`);
}
const note = "I will look at the calendar.";
for (let step = 1; step <= 60; step += 1) {
  const feed = createSpeechFeed(600, true);
  for (let at = step; at < second.length; at += step) {
    feed.update(note, true);
    feed.update(`${note}\n\n${second.slice(0, at)}`, false);
  }
  feed.update(`${note}\n\n${second}`, true);
  assert.equal(compact(feed.parts.join("")), compact(`${note}${second}`), `Note, steps of ${step}`);
}
checks.push({ name: "an answer after a progress note is read once", detail: "ok" });
checks.push({ name: "an answer that stops before its end is completed from the chat", detail: "ok" });

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ name: NAME, checks }, null, 2)}\n`);
createOpenBotLogger(NAME).info(`${checks.length} checks passed. Report: ${join(OUT, "report.json")}`);
