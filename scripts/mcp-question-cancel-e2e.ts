import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ConversationMessage, ConversationSnapshot } from "@openbot/contracts/ipc";
import { AttentionRegistry } from "../src/backend/agent/attention-registry";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { DynamicToolNamespace } from "../src/backend/local-mcp-bridge";
import { PendingServerRequests } from "../src/backend/pending-server-requests";
import { PROVIDER_STOPPED_WAITING } from "../src/backend/protocol";
import { BridgedAgentClient, openBridgeSession } from "./bridged-agent-e2e-support";
import { idleAttentionOptions } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mcp-question-cancel-e2e");
const THREAD = "thread-1";
const CLIENT_TOOL_LIMIT_MS = 1_000;

interface Report {
  passed: boolean;
  clientError?: string;
  cancelReason?: string;
  cardAfterCancel?: CardState;
  cardAfterAnswer?: CardState;
  cardAfterSkip?: CardState;
  lateAnswers?: string[];
  cardAfterStop?: CardState;
  cardAfterStoppedCall?: CardState;
  cardAfterFailedTurn?: CardState;
  cardAfterLostProvider?: CardState;
}

const report: Report = { passed: false, lateAnswers: [] };

const snapshot: ConversationSnapshot = {
  agentId: "agent-1",
  threadId: THREAD,
  activeTurnId: null,
  revision: 0,
  messages: [],
};
let snapshotChanged: () => void = () => {};
let stoppedTurn: string | null = null;
const registry = new AttentionRegistry({
  ...idleAttentionOptions,
  emit: () => {},
  conversation: {
    agentForThread: (threadId) => (threadId === THREAD ? "agent-1" : undefined),
    publicThreadId: (_agentId, threadId) => threadId,
    ensureSnapshot: () => snapshot,
    emitConversation: () => {
      snapshot.revision += 1;
    },
  },
  emitRuntimeSnapshot: () => snapshotChanged(),
  lateAnswerTarget: () => ({}),
  userStoppedTurn: (_agentId, _threadId, turnId) => turnId === stoppedTurn,
  sendLateAnswer: (_agentId, _target, text) => report.lateAnswers?.push(text),
});

let agent: BridgedAgentClient;
const requests = new PendingServerRequests((request) => {
  request.signal?.addEventListener(
    "abort",
    () => {
      report.cancelReason = String(request.signal?.reason);
      registry.cancelRequest(agent, request.id, request.signal?.reason === PROVIDER_STOPPED_WAITING);
    },
    { once: true },
  );
  registry.surfaceDynamicPrompt(agent, request);
});
agent = new BridgedAgentClient(requests);

const namespace: DynamicToolNamespace = {
  type: "namespace",
  name: "openbot",
  tools: [{ type: "function", name: "ask_user", inputSchema: { type: "object", properties: {} } }],
};

let turn = "turn-1";

type CardState = NonNullable<ConversationMessage["questionPrompt"]>["resolution"] | "pending";

function card(turnId: string): CardState {
  const message = snapshot.messages.find((candidate) => candidate.id.startsWith(`question-prompt:${turnId}:`));
  return message?.questionPrompt?.resolution ?? "pending";
}

const session = await openBridgeSession(requests, THREAD, namespace, () => turn);

try {
  async function askUntilClientGivesUp(): Promise<string> {
    const client = await session.connect("e2e-hermes-like");
    delete report.cancelReason;
    const cancelled = new Promise<void>((resolveCancel) => {
      snapshotChanged = () => {
        if (report.cancelReason !== undefined) resolveCancel();
      };
    });
    const clientError = await client
      .callTool(
        {
          name: "ask_user",
          arguments: {
            questions: [
              { id: "walk", header: "Walk", question: "Walk now?", options: [{ label: "Go" }, { label: "Hold" }] },
            ],
          },
        },
        undefined,
        { timeout: CLIENT_TOOL_LIMIT_MS, onprogress: () => {} },
      )
      .then(
        () => "answered",
        (error: unknown) => String(error),
      );
    await cancelled;
    await client.close().catch(() => undefined);
    return clientError;
  }

  report.clientError = await askUntilClientGivesUp();
  report.cardAfterCancel = card(turn);
  assert.match(report.clientError, /timed out/i, "The MCP client gives up on the call at its own limit.");
  assert.equal(report.cancelReason, PROVIDER_STOPPED_WAITING, "The client's cancel reads as 'stopped waiting'.");
  assert.equal(report.cardAfterCancel, "pending", "The card stays open after the client's cancel.");

  const prompt = registry.pendingPrompts()[0];
  assert.ok(prompt?.detached, "The card waits for a late answer.");
  await runCauseEffect(registry.respondToPrompt({ requestId: prompt.requestId, answers: { walk: ["Hold"] } }));
  report.cardAfterAnswer = card(turn);
  assert.deepEqual(report.cardAfterAnswer, {
    status: "answered",
    responses: { walk: { status: "answered", answers: ["Hold"] } },
  });
  assert.equal(report.lateAnswers?.length, 1, "The agent gets the answer as a late answer.");

  turn = "turn-skip";
  await askUntilClientGivesUp();
  const skippedPrompt = registry.pendingPrompts()[0];
  assert.ok(skippedPrompt?.detached, "The card to skip waits for a late answer.");
  await runCauseEffect(registry.respondToPrompt({ requestId: skippedPrompt.requestId, answers: { walk: [] } }));
  report.cardAfterSkip = card(turn);
  assert.deepEqual(report.cardAfterSkip, { status: "answered", responses: { walk: { status: "skipped" } } });
  assert.equal(registry.pendingPrompts().length, 0, "The skip closes the card.");
  assert.deepEqual(
    report.lateAnswers?.slice(1),
    ["> Walk now?\n\nI skipped this question."],
    "The agent gets one late answer that says the question was skipped.",
  );

  turn = "turn-2";
  await askUntilClientGivesUp();
  assert.ok(registry.pendingPrompts()[0]?.detached, "The second card also waits after the client's cancel.");
  stoppedTurn = turn;
  registry.clearForTurn(THREAD, turn, false);
  report.cardAfterStop = card(turn);
  assert.deepEqual(report.cardAfterStop, { status: "cancelled" }, "Stop still closes a card that waits.");
  assert.equal(registry.pendingPrompts().length, 0);

  const ask = (askedTurn: string) =>
    registry.surfaceDynamicPrompt(agent, {
      id: `request-${askedTurn}`,
      method: "item/tool/call",
      params: {
        threadId: THREAD,
        turnId: askedTurn,
        callId: `call-${askedTurn}`,
        namespace: "openbot",
        tool: "ask_user",
        arguments: { questions: [{ id: "walk", question: "Walk now?" }] },
      },
    });

  ask("turn-stopped-by-user");
  stoppedTurn = "turn-stopped-by-user";
  registry.cancelRequest(agent, "request-turn-stopped-by-user");
  report.cardAfterStoppedCall = card("turn-stopped-by-user");
  assert.deepEqual(report.cardAfterStoppedCall, { status: "cancelled" }, "Stop can end the tool call before the turn.");

  ask("turn-failed");
  registry.clearForTurn(THREAD, "turn-failed", false);
  report.cardAfterFailedTurn = card("turn-failed");
  assert.deepEqual(report.cardAfterFailedTurn, { status: "expired" }, "A turn that fails alone is not a Stop.");

  ask("turn-lost");
  stoppedTurn = "turn-lost";
  registry.clearPrompts(agent);
  report.cardAfterLostProvider = card("turn-lost");
  assert.deepEqual(report.cardAfterLostProvider, { status: "expired" }, "A lost provider process is not a Stop.");
  assert.equal(registry.pendingPrompts().length, 0);
  report.passed = true;
} finally {
  await session.close();
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exit(report.passed ? 0 : 1);
