import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentEvent, AgentRuntimeSnapshot, BrowserTab, ConversationSnapshot } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { type UiBlockSpec, uiBlockAnswersFromResponse } from "@openbot/contracts/ui-blocks";
import { translateFor } from "@openbot/i18n";
import { DynamicIslandCoordinator } from "@openbot/team-client/dynamic-island-coordinator";
import { Deferred, Effect, Schema } from "effect";
import { type MobileThreadWait, reduceThreadWaits } from "../apps/mobile/src/features/workspace/model/thread-waits";
import { NO_APPROVAL_AUTOMATION } from "../src/backend/agent/approval-automation";
import { AttentionRegistry, type AttentionRegistryOptions } from "../src/backend/agent/attention-registry";
import { ownerCardWaitingResult, vaultRequestFormSpec } from "../src/backend/agent/prompts";
import { DIRECT_BROWSER_TOOL_DEFINITIONS, discoverTools } from "../src/backend/agent/tool-catalog";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { browserFailure, SUBMIT_BUTTON_NOT_READY } from "../src/backend/browser-effects";
import type { AgentScriptTab, BrowserSecretOutcome, PreparedBrowserSecret } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { type PasswordVault, PasswordVaultError } from "../src/backend/password-vault";
import { passwordVaultRouter } from "../src/backend/password-vault-router";
import { type AppServerRequest, PROVIDER_STOPPED_WAITING, type RequestId } from "../src/backend/protocol";
import { BitwardenConnectorService } from "../src/main/bitwarden-connector-service";
import { OnePasswordConnectorService } from "../src/main/onepassword-connector-service";
import { OnePasswordConnectorStore } from "../src/main/onepassword-connector-store";
import { EncryptedRecordStore } from "../src/main/password-managers/encrypted-record-store";
import { ProtonPassDriver, protonPassRecordSchema } from "../src/main/password-managers/proton-pass-driver";
import { VaultService } from "../src/main/vault-service";
import { VaultStore } from "../src/main/vault-store";
import {
  attentionByAgent,
  reconcileAttentionPrompts,
} from "../src/renderer/src/features/agents/agent-runtime-snapshot";
import { makeResultStep, type ResultStep } from "./e2e-report";
import { idleAttentionOptions } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-takeover-deadline-e2e");
const AGENT = "agent-1";
const THREAD = "thread-1";
const TAB = "tab-1";
const SECRET = "e2e-password-7c41";
const VAULT_SECRET = "e2e-vault-password-93be";
const SMS_CODE = "604917";
const DEADLINE_MS = 50;
const USER_ANSWER_LIMIT_MS = 200;

interface AgentAnswer {
  status?: string;
  next?: string;
  vaultSkipped?: string;
  secureInput?: string;
  vault?: string;
  page?: string;
  code?: string;
  user?: string;
}

class RecordingClient extends CodexAppServerClient {
  readonly answers = new Map<RequestId, unknown>();
  readonly #waiters = new Map<RequestId, () => void>();

  answered(id: RequestId): Promise<unknown> {
    if (this.answers.has(id)) return Promise.resolve(this.answers.get(id));
    return new Promise((done) => this.#waiters.set(id, () => done(this.answers.get(id))));
  }

  override get running(): boolean {
    return true;
  }

  override respond(id: RequestId, result: unknown): void {
    this.answers.set(id, result);
    this.#waiters.get(id)?.();
    this.#waiters.delete(id);
  }
}

const client = new RecordingClient("/nonexistent/codex");

class NoteClient extends RecordingClient {
  readonly userInputNote = true;
}
const snapshot: ConversationSnapshot = {
  agentId: AGENT,
  threadId: THREAD,
  activeTurnId: null,
  revision: 0,
  messages: [],
};
const tabs: BrowserTab[] = [
  {
    id: TAB,
    title: "Sign in",
    url: "https://example.test/login",
    loading: false,
    ownerThreadId: THREAD,
    ownerAgentId: AGENT,
  },
];
const events: AgentEvent[] = [];
const browserLog: string[] = [];
const takenTabs = new Set<string>();
let takeoverStart: Promise<boolean> | undefined;
const submitted: string[] = [];
let fillFailure: Error | undefined;
let tabMoved = false;
let submitOutcome: BrowserSecretOutcome = "submitted";
let pageRecovery: Deferred.Deferred<boolean> | undefined;
const recoveryLateAnswers: string[] = [];
const RECOVERY_LIMIT_MS = 1_000;

function preparedSecret(): PreparedBrowserSecret {
  return {
    request: { method: "password", origin: "https://example.test", digits: 6 },
    agentScriptedOrigin: false,
    agentScriptTabs: [],
    vaultFillable: false,
    newPassword: false,
    withCode: false,
    submit: (secret) =>
      fillFailure
        ? Effect.fail(browserFailure(fillFailure))
        : Effect.sync(() => {
            submitted.push(secret);
            return submitOutcome;
          }),
    pageAlert: () => undefined,
    cancel: () => {
      browserLog.push("secret-cancelled");
    },
  };
}

const registryOptions: AttentionRegistryOptions = {
  ...idleAttentionOptions,
  conversation: {
    agentForThread: (threadId) => (threadId === THREAD ? AGENT : undefined),
    publicThreadId: (_agentId, threadId) => threadId,
    ensureSnapshot: () => snapshot,
    emitConversation: () => {
      snapshot.revision += 1;
    },
  },
  browser: {
    listTabs: () => tabs,
    toolCanUseTab: (params, tabId) =>
      tabs.some(
        (candidate) =>
          candidate.id === tabId &&
          candidate.ownerAgentId === params.ownerAgentId &&
          candidate.ownerThreadId === params.threadId,
      ),
    prepareSecret: () => Effect.sync(preparedSecret),
    beginTakeover: (tabId) =>
      Effect.promise(async () => {
        browserLog.push(`begin:${tabId}`);
        const reloaded = takeoverStart ? await takeoverStart : false;
        takenTabs.add(tabId);
        return reloaded;
      }),
    endTakeover: (tabId) => {
      browserLog.push(`end:${tabId}`);
      takenTabs.delete(tabId);
    },
    takeoverMoved: () => tabMoved,
    takeoverRecovery: () => (pageRecovery ? Deferred.await(pageRecovery) : undefined),
  },
  emit: (event) => events.push(event),
  lateAnswerTarget: () => ({}),
  sendLateAnswer: (_agentId, _target, text) => recoveryLateAnswers.push(text),
  takeoverRecoveryLimitMs: RECOVERY_LIMIT_MS,
};
const { beginTakeover, endTakeover } = idleAttentionOptions.browser;
const quietBrowser = { ...registryOptions.browser, beginTakeover, endTakeover };
const registry = new AttentionRegistry(registryOptions);

let nextRequest = 1;

function call(tool: "submit_secret" | "request_takeover", turnId: string, answerBeforeMs?: number) {
  return callOn(registry, tool, turnId, answerBeforeMs);
}

function callOn(
  target: AttentionRegistry,
  tool: "submit_secret" | "request_takeover",
  turnId: string,
  answerBeforeMs?: number,
  extraArguments: DynamicRecord = {},
) {
  const id = nextRequest++;
  return runCauseEffect(
    target.surfaceBrowserTakeover(client, {
      id,
      method: "item/tool/call",
      params: {
        threadId: THREAD,
        turnId,
        callId: `call-${id}`,
        namespace: "openbot_browser",
        tool,
        arguments: { tabId: TAB, ...extraArguments },
      },
      ...(answerBeforeMs === undefined ? {} : { answerBeforeMs }),
    }),
  );
}

function askQuestion(
  target: AttentionRegistry,
  turnId: string,
  isSecret = false,
  extra: Pick<AppServerRequest, "answerBeforeMs" | "detachAfterMs" | "subagent"> = {},
) {
  const id = nextRequest++;
  target.surfaceDynamicPrompt(client, {
    id,
    method: "item/tool/call",
    ...extra,
    params: {
      threadId: THREAD,
      turnId,
      callId: `call-${id}`,
      namespace: "openbot",
      tool: "ask_user",
      arguments: { questions: [{ id: "q1", header: "Plan", question: "Which plan?", isSecret }] },
    },
  });
  return client.answered(id);
}

function answerOf(result: unknown): AgentAnswer & { success: boolean } {
  const parsed: { success?: boolean; contentItems?: Array<{ text?: string }> } = JSON.parse(JSON.stringify(result));
  const text = parsed.contentItems?.[0]?.text ?? "";
  const success = parsed.success === true;
  try {
    const value: AgentAnswer = JSON.parse(text);
    return { success, ...value };
  } catch {
    return { success, next: text };
  }
}

function ownerCardCall(
  turnId: string,
  agentIds: string[],
  answerBeforeMs?: number,
  callAgain = true,
  command: string | null = null,
) {
  const id = nextRequest++;
  const stop = new AbortController();
  const request: AppServerRequest = {
    id,
    method: "item/tool/call",
    params: {
      threadId: THREAD,
      turnId,
      callId: `call-${id}`,
      namespace: "openbot",
      tool: "delete_agent",
      arguments: { agentIds },
    },
    signal: stop.signal,
    ...(answerBeforeMs === undefined ? {} : { answerBeforeMs }),
  };
  stop.signal.addEventListener(
    "abort",
    () => registry.cancelRequest(client, id, stop.signal.reason === PROVIDER_STOPPED_WAITING),
    { once: true },
  );
  const decision = runCauseEffect(
    registry.awaitToolApproval(
      client,
      request,
      {
        requestId: id,
        agentId: AGENT,
        threadId: THREAD,
        turnId,
        kind: "permissions",
        command,
        cwd: null,
        reason: `Delete ${agentIds.join(", ")}`,
        grantRoot: null,
        permissions: null,
      },
      { ownerOnly: true, callAgain },
    ),
  );
  const finished = decision.then((value) => {
    stop.abort();
    return value;
  });
  return { id, stop, decision: finished, handedOver: () => registry.takeOwnerCardHandOver(id) };
}

function feedbackCardCall(turnId: string, title: string, answerBeforeMs: number) {
  const id = nextRequest++;
  const request: AppServerRequest = {
    id,
    method: "item/tool/call",
    params: {
      threadId: THREAD,
      turnId,
      callId: `call-${id}`,
      namespace: "openbot",
      tool: "send_feedback",
      arguments: { title },
    },
    answerBeforeMs,
  };
  const approval = {
    requestId: id,
    agentId: AGENT,
    threadId: THREAD,
    turnId,
    kind: "permissions" as const,
    command: title,
    cwd: null,
    reason: "Send a report",
    grantRoot: null,
    permissions: null,
  };
  return { id, answer: runCauseEffect(registry.awaitFeedbackApproval(client, request, approval, false)) };
}

const ownerCardOpen = (requestId: RequestId) => registry.pendingApproval(requestId) !== undefined;

const answerOwnerCard = (requestId: RequestId, decision: "accept" | "decline") =>
  runCauseEffect(registry.respondToApproval({ requestId, decision }));

const count = (type: AgentEvent["type"]) => events.filter((event) => event.type === type).length;
const openCards = () => registry.runtimeAttention().pendingBrowserTakeovers;

async function completeOpenCard(): Promise<void> {
  const requestId = openCards()[0]?.requestId;
  assert(requestId !== undefined);
  await runCauseEffect(registry.respondToBrowserTakeover({ requestId, decision: "complete" }));
}

async function cardShown(before: number, cards = () => count("browser-takeover-requested")): Promise<void> {
  while (cards() === before) await new Promise((done) => setImmediate(done));
}

async function cardOrAnswer(call: Promise<unknown>, cards: () => number, before: number): Promise<void> {
  let answered = false;
  void call.finally(() => {
    answered = true;
  });
  while (cards() === before && !answered) await new Promise((done) => setImmediate(done));
}

const steps: ResultStep[] = [];
function withinFiveSeconds(waiting: Promise<void>, failure: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_done, fail) => {
    timer = setTimeout(() => fail(new Error(failure)), 5_000);
  });
  return Promise.race([waiting, late]).finally(() => clearTimeout(timer));
}

const step = makeResultStep(steps);

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

try {
  await step("a password card stays open after its call gets the deadline answer", async () => {
    const shown = count("browser-takeover-requested");
    const first = answerOf(await call("submit_secret", "turn-1", DEADLINE_MS));
    assert.equal(first.success, true);
    assert.equal(first.status, "waiting");
    assert.match(first.next ?? "", /Call submit_secret again now with tabId "tab-1"/);
    assert.equal(count("browser-takeover-requested"), shown + 1, "the card was shown once");
    assert.equal(count("browser-takeover-resolved"), 0, "the card was closed");
    assert.equal(openCards().length, 1);
    assert.equal(openCards()[0]?.secret?.method, "password", "the card lost its password form");
    assert(!browserLog.includes("secret-cancelled"), "the password form was cancelled");
    return first;
  });

  await step("the next call waits on the same card, and gets the user's result", async () => {
    const shown = count("browser-takeover-requested");
    const requestId = openCards()[0]?.requestId;
    assert(requestId !== undefined);
    const second = answerOf(await call("submit_secret", "turn-1", DEADLINE_MS));
    assert.equal(second.status, "waiting");
    assert.equal(openCards()[0]?.requestId, requestId);
    const third = call("submit_secret", "turn-1", 60_000);
    await runCauseEffect(
      registry.respondToBrowserSecret({ requestId, agentId: AGENT, decision: "submit", secret: SECRET }),
    );
    const answer = answerOf(await third);
    assert.equal(answer.status, "completed");
    assert.equal(count("browser-takeover-requested"), shown, "the call showed a second card");
    assert.equal(count("browser-takeover-resolved"), 1);
    assert.deepEqual(submitted, [SECRET]);
    assert.equal(openCards().length, 0);
    assert(!JSON.stringify(answer).includes(SECRET), "the agent got the secret");
    return answer;
  });

  await step("a code on a page that stayed tells the agent that OpenBot entered and removed it", async () => {
    submitOutcome = "page-stayed";
    try {
      const shown = count("browser-takeover-requested");
      const id = nextRequest++;
      const pending = runCauseEffect(
        registry.surfaceBrowserTakeover(client, {
          id,
          method: "item/tool/call",
          params: {
            threadId: THREAD,
            turnId: "turn-code-stayed",
            callId: `call-${id}`,
            namespace: "openbot_browser",
            tool: "submit_secret",
            arguments: { tabId: TAB, method: "otp", digits: 6, submission: "click" },
          },
        }),
      );
      await cardShown(shown);
      const requestId = openCards()[0]?.requestId;
      assert(requestId !== undefined);
      await runCauseEffect(
        registry.respondToBrowserSecret({ requestId, agentId: AGENT, decision: "submit", secret: SMS_CODE }),
      );
      const answer = answerOf(await pending);
      assert.equal(answer.status, "completed");
      assert.match(answer.code ?? "", /entered the code and clicked the button/);
      assert.match(answer.code ?? "", /removed the code from its field/);
      assert.match(answer.next ?? "", /so that the user enters a new code/);
      assert.match(answer.next ?? "", /Never ask the user to type the code in the chat/);
      assert(!JSON.stringify(answer).includes(SMS_CODE), "the agent got the code");
      assert.equal(openCards().length, 0);
      return answer;
    } finally {
      submitOutcome = "submitted";
    }
  });
  for (const cleared of [false, true]) {
    await step(`I'm done waits for the protected page to recover (cleared: ${cleared})`, async () => {
      const recovery = Deferred.makeUnsafe<boolean>();
      pageRecovery = recovery;
      try {
        const shown = count("browser-takeover-requested");
        const answer = call("request_takeover", `turn-recovery-${cleared}`);
        await cardShown(shown);
        await completeOpenCard();
        assert.equal(openCards().length, 0, "the card closed at once");
        const early = await Promise.race([
          answer.then(() => "answered"),
          new Promise((done) => setTimeout(() => done("waiting"), DEADLINE_MS * 2)),
        ]);
        assert.equal(early, "waiting", "the agent got the result before the page recovered");
        Effect.runSync(Deferred.succeed(recovery, cleared));
        const result = answerOf(await answer);
        assert.equal(result.status, "completed");
        if (cleared) {
          assert(result.page?.includes("blank page"), "the result does not say that the page was cleared");
          assert(result.next?.includes("repeat the step"), "the result does not ask to repeat the step");
        } else {
          assert.equal(result.page, undefined);
          assert.equal(result.next, "Take a fresh snapshot and continue the task.");
        }
        return result;
      } finally {
        pageRecovery = undefined;
      }
    });
  }

  await step("a call deadline during the page recovery holds the result for the next call", async () => {
    const recovery = Deferred.makeUnsafe<boolean>();
    pageRecovery = recovery;
    try {
      const shown = count("browser-takeover-requested");
      const first = call("request_takeover", "turn-recovery-deadline", DEADLINE_MS * 4);
      await cardShown(shown);
      await completeOpenCard();
      assert.equal(answerOf(await first).status, "waiting", "the deadline did not answer during the recovery");
      Effect.runSync(Deferred.succeed(recovery, false));
      const next = answerOf(await call("request_takeover", "turn-recovery-deadline", 60_000));
      assert.equal(next.status, "completed");
      assert.equal(count("browser-takeover-requested"), shown + 1, "the next call showed a new card");
      return next;
    } finally {
      pageRecovery = undefined;
    }
  });

  await step("a call during the page recovery waits for it and shows no new card", async () => {
    const recovery = Deferred.makeUnsafe<boolean>();
    pageRecovery = recovery;
    try {
      const shown = count("browser-takeover-requested");
      const first = answerOf(await call("request_takeover", "turn-recovery-again", DEADLINE_MS));
      assert.equal(first.status, "waiting");
      await completeOpenCard();
      const again = call("request_takeover", "turn-recovery-again", 60_000);
      const early = await Promise.race([
        again.then(() => "answered"),
        new Promise((done) => setTimeout(() => done("waiting"), DEADLINE_MS * 2)),
      ]);
      assert.equal(early, "waiting", "the call did not wait for the page recovery");
      assert.equal(count("browser-takeover-requested"), shown + 1, "the call showed a new card");
      Effect.runSync(Deferred.succeed(recovery, true));
      const result = answerOf(await again);
      assert.equal(result.status, "completed");
      assert(result.page?.includes("blank page"), "the result does not say that the page was cleared");
      assert.equal(openCards().length, 0);
      return result;
    } finally {
      pageRecovery = undefined;
    }
  });

  await step("a page recovery past its limit says that the page still loads", async () => {
    const recovery = Deferred.makeUnsafe<boolean>();
    pageRecovery = recovery;
    try {
      const shown = count("browser-takeover-requested");
      const answer = call("request_takeover", "turn-recovery-limit");
      await cardShown(shown);
      await completeOpenCard();
      const result = answerOf(await answer);
      assert.equal(result.status, "completed");
      assert(result.page?.includes("still loading"), "the result does not say that the page still loads");
      assert(result.next?.includes("Wait a few seconds"), "the result asks for a snapshot at once");
      return result;
    } finally {
      Effect.runSync(Deferred.succeed(recovery, false));
      pageRecovery = undefined;
    }
  });

  await step("a provider that stops waiting during the page recovery gets a late answer", async () => {
    const recovery = Deferred.makeUnsafe<boolean>();
    pageRecovery = recovery;
    try {
      const before = recoveryLateAnswers.length;
      const shown = count("browser-takeover-requested");
      void call("request_takeover", "turn-recovery-stop");
      const providerRequestId = nextRequest - 1;
      await cardShown(shown);
      await completeOpenCard();
      registry.cancelRequest(client, providerRequestId, true);
      Effect.runSync(Deferred.succeed(recovery, false));
      const deadline = Date.now() + 5_000;
      while (recoveryLateAnswers.length === before && Date.now() < deadline)
        await new Promise((done) => setTimeout(done, 10));
      assert.equal(recoveryLateAnswers.length, before + 1, "the agent got no late answer");
      return recoveryLateAnswers.at(-1);
    } finally {
      pageRecovery = undefined;
    }
  });

  for (const order of ["cancel-then-stop", "stop-then-cancel"] as const) {
    await step(`a turn stopped during the page recovery gets no late answer (${order})`, async () => {
      const recovery = Deferred.makeUnsafe<boolean>();
      pageRecovery = recovery;
      try {
        const before = recoveryLateAnswers.length;
        const turnId = `turn-recovery-${order}`;
        const shown = count("browser-takeover-requested");
        void call("request_takeover", turnId);
        const providerRequestId = nextRequest - 1;
        await cardShown(shown);
        await completeOpenCard();
        if (order === "cancel-then-stop") {
          registry.cancelRequest(client, providerRequestId, true);
          registry.clearForTurn(THREAD, turnId, false);
        } else {
          registry.clearForTurn(THREAD, turnId, false);
          registry.cancelRequest(client, providerRequestId, true);
        }
        Effect.runSync(Deferred.succeed(recovery, false));
        await new Promise((done) => setTimeout(done, DEADLINE_MS * 2));
        assert.equal(recoveryLateAnswers.length, before, "a stopped turn got a late answer");
        return "no late answer";
      } finally {
        pageRecovery = undefined;
      }
    });
  }

  await step("a call whose turn stops during the page recovery shows no new card", async () => {
    const recovery = Deferred.makeUnsafe<boolean>();
    pageRecovery = recovery;
    try {
      const shown = count("browser-takeover-requested");
      const first = answerOf(await call("request_takeover", "turn-recovery-abort", DEADLINE_MS));
      assert.equal(first.status, "waiting");
      await completeOpenCard();
      const stop = new AbortController();
      const id = nextRequest++;
      const again = runCauseEffect(
        registry.surfaceBrowserTakeover(client, {
          id,
          method: "item/tool/call",
          params: {
            threadId: THREAD,
            turnId: "turn-recovery-abort",
            callId: `call-${id}`,
            namespace: "openbot_browser",
            tool: "request_takeover",
            arguments: { tabId: TAB },
          },
          signal: stop.signal,
          answerBeforeMs: 60_000,
        }),
      );
      stop.abort();
      Effect.runSync(Deferred.succeed(recovery, false));
      const result = answerOf(await again);
      assert.equal(result.status, "expired");
      assert.equal(count("browser-takeover-requested"), shown + 1, "the stopped call showed a new card");
      assert.equal(openCards().length, 0);
      return result;
    } finally {
      pageRecovery = undefined;
    }
  });

  await step("a result between two calls waits for the next call", async () => {
    const shown = count("browser-takeover-requested");
    const first = answerOf(await call("request_takeover", "turn-2", DEADLINE_MS));
    assert.equal(first.status, "waiting");
    await completeOpenCard();
    assert.equal(openCards().length, 0);
    const next = answerOf(await call("request_takeover", "turn-2", 60_000));
    assert.equal(next.status, "completed");
    assert.equal(count("browser-takeover-requested"), shown + 1, "the next call showed a new card");
    assert.equal(openCards().length, 0);
    return next;
  });

  await step("a result between two calls also reaches a call with the other tool", async () => {
    const shown = count("browser-takeover-requested");
    const first = answerOf(await call("request_takeover", "turn-2b", DEADLINE_MS));
    assert.equal(first.status, "waiting");
    await completeOpenCard();
    const next = answerOf(await call("submit_secret", "turn-2b", 60_000));
    assert.equal(next.status, "completed");
    assert.equal(count("browser-takeover-requested"), shown + 1, "the next call showed a new card");
    assert.equal(openCards().length, 0);
    return next;
  });

  await step("the end of the turn closes a waiting card, and a new turn gets a new card", async () => {
    const resolved = count("browser-takeover-resolved");
    const first = answerOf(await call("request_takeover", "turn-3", DEADLINE_MS));
    assert.equal(first.status, "waiting");
    registry.clearForTurn(THREAD, "turn-3", true);
    assert.equal(count("browser-takeover-resolved"), resolved + 1);
    assert.equal(openCards().length, 0);
    const shown = count("browser-takeover-requested");
    const fresh = call("request_takeover", "turn-4");
    await cardShown(shown);
    assert.equal(openCards().length, 1, "the old cancel answered the new turn");
    registry.clearForTurn(THREAD, "turn-4", true);
    return answerOf(await fresh);
  });

  await step("with no deadline the call waits, and a second call for the tab is refused", async () => {
    const shown = count("browser-takeover-requested");
    const waiting = call("request_takeover", "turn-5");
    await cardShown(shown);
    const second = answerOf(await call("request_takeover", "turn-5", DEADLINE_MS));
    assert.equal(second.success, false);
    assert.equal(openCards().length, 1);
    await completeOpenCard();
    return { first: answerOf(await waiting), second };
  });

  await step("another tool for a waiting card is refused", async () => {
    const first = answerOf(await call("request_takeover", "turn-6", DEADLINE_MS));
    assert.equal(first.status, "waiting");
    const other = answerOf(await call("submit_secret", "turn-6", DEADLINE_MS));
    assert.equal(other.success, false);
    assert.equal(openCards().length, 1);
    registry.clearForTurn(THREAD, "turn-6", true);
    return other;
  });

  await step("a turn that ends while the host reloads a stuck page leaves the tab free", async () => {
    let finishReload: (reloaded: boolean) => void = () => {};
    takeoverStart = new Promise((done) => {
      finishReload = done;
    });
    const begun = browserLog.length;
    const shown = count("browser-takeover-requested");
    const waiting = call("request_takeover", "turn-reload-1");
    while (!browserLog.slice(begun).includes(`begin:${TAB}`)) await new Promise((done) => setImmediate(done));
    registry.clearForTurn(THREAD, "turn-reload-1", true);
    finishReload(true);
    const answer = answerOf(await waiting);
    takeoverStart = undefined;
    assert.equal(answer.status, "cancelled");
    assert.equal(count("browser-takeover-requested"), shown, "a card was shown for an ended turn");
    assert(!takenTabs.has(TAB), "the tab stayed under takeover after the turn ended");
    return answer;
  });

  await step("the agent hears that the host reloaded a stuck page before the takeover", async () => {
    takeoverStart = Promise.resolve(true);
    const shown = count("browser-takeover-requested");
    const waiting = call("request_takeover", "turn-reload-2");
    await cardShown(shown);
    takeoverStart = undefined;
    await completeOpenCard();
    const answer = answerOf(await waiting);
    assert.equal(answer.status, "completed");
    assert.match(answer.page ?? "", /reloaded it before the user took over/u);
    assert(!takenTabs.has(TAB));
    return answer;
  });

  await step("a question detaches before the deadline", async () => {
    const answer = answerOf(await askQuestion(registry, "turn-7", false, { answerBeforeMs: DEADLINE_MS }));
    assert.equal(answer.status, "waiting");
    assert.equal(registry.runtimeAttention().pendingPrompts[0]?.detached, true);
    registry.clearForTurn(THREAD, "turn-7", false);
    return answer;
  });

  const vaultCardOutlivesItsCall = async (turnId: string, providerStopsCall: boolean) => {
    const root = await mkdtemp(join(tmpdir(), "openbot-takeover-deadline-e2e-"));
    try {
      const vault = new VaultService({
        store: new VaultStore(join(root, "openbot-vault.json"), {
          encrypt: (value: string) => Buffer.from(value, "utf8").reverse(),
          decrypt: (value: Buffer) => Buffer.from(value).reverse().toString("utf8"),
        }),
        canPersist: () => true,
      });
      await Effect.runPromise(vault.load());
      const lateAnswers: string[] = [];
      const vaultRegistry = new AttentionRegistry({
        ...registryOptions,
        browser: quietBrowser,
        vaultItems: vault.items,
        agentName: () => "Coder",
        sendLateAnswer: (_agentId, _target, text) => lateAnswers.push(text),
      });
      const args = { kind: "login" as const, title: "Login for the sign-up", website: "example.test", username: "ada" };
      const id = nextRequest++;
      const request = {
        id,
        method: "item/tool/call",
        params: {
          threadId: THREAD,
          turnId,
          callId: `call-${id}`,
          namespace: "openbot_browser",
          tool: "request_vault_item",
          arguments: args,
        },
        ...(providerStopsCall ? {} : { detachAfterMs: DEADLINE_MS }),
      };
      const shown = await runCauseEffect(
        vaultRegistry.requestVaultItem(client, request, { ...request.params, ownerAgentId: AGENT }),
      );
      assert.equal(shown, null, "the card was refused");
      if (providerStopsCall) vaultRegistry.cancelRequest(client, id, true);
      const waiting = answerOf(await client.answered(id));
      assert.equal(waiting.status, "waiting");
      const pending = vaultRegistry.runtimeAttention().pendingPrompts;
      assert.equal(pending.length, 1, "the card closed with its call");
      assert.equal(pending[0]?.detached, true);
      vaultRegistry.clearForTurn(THREAD, turnId, true);
      assert.equal(vaultRegistry.runtimeAttention().pendingPrompts.length, 1, "the end of the turn closed the card");
      const spec = vaultRequestFormSpec(args);
      assert(typeof spec !== "string");
      const answers = uiBlockAnswersFromResponse(spec, {
        actionId: "submit",
        values: { website: "example.test", username: "ada", password: VAULT_SECRET },
      });
      const requestId = pending[0]?.requestId;
      assert(requestId !== undefined);
      await runCauseEffect(
        vaultRegistry.respondToPrompt(
          { requestId, answers },
          { sender: { id: "owner", name: "Ada" }, privileged: true },
        ),
      );
      assert.equal(vaultRegistry.runtimeAttention().pendingPrompts.length, 0);
      assert.equal(lateAnswers.length, 1, "the agent got no late answer");
      assert.match(lateAnswers[0] ?? "", /^> Login for the sign-up\n\n\S/u);
      assert(!lateAnswers.some((text) => text.includes(VAULT_SECRET)), "the late answer holds the password");
      assert(!JSON.stringify(client.answers.get(id)).includes(VAULT_SECRET), "the agent got the password");
      return { waiting, lateAnswer: lateAnswers[0] };
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };

  await step("a Vault request card stays open past its call, and its late answer has no secret", () =>
    vaultCardOutlivesItsCall("turn-8", false),
  );

  await step("a Vault request card stays open after the provider stops its call", () =>
    vaultCardOutlivesItsCall("turn-8-stopped", true),
  );

  await step("a confirm card answers a provider deadline first, stays open, and its answer comes late", async () => {
    const lateAnswers: string[] = [];
    const cardRegistry = new AttentionRegistry({
      ...registryOptions,
      browser: {
        ...quietBrowser,
        toolCanUseTab: () => false,
      },
      sendLateAnswer: (_agentId, _target, text) => lateAnswers.push(text),
    });
    const surface = (turnId: string, spec: UiBlockSpec, deadline: boolean) => {
      const id = nextRequest++;
      cardRegistry.surfaceUiBlock(
        client,
        {
          id,
          method: "item/tool/call",
          params: { threadId: THREAD, turnId, callId: `call-${id}`, namespace: "openbot", tool: "ask_ui" },
          ...(deadline ? { detachAfterMs: DEADLINE_MS } : {}),
        },
        { blockId: `block-${id}`, spec },
      );
      return id;
    };
    const spec: UiBlockSpec = {
      type: "confirm",
      title: "Post the weekly status update?",
      fields: [{ label: "Channel", value: "#team" }],
      actions: [
        { id: "post", label: "Post", style: "primary" },
        { id: "skip", label: "Not now" },
      ],
    };
    const noDeadlineId = surface("turn-card-1", spec, false);
    const secretId = surface(
      "turn-card-2",
      {
        type: "form",
        title: "Connect the service",
        fields: [{ id: "token", kind: "text", label: "Token", secret: true }],
      },
      true,
    );
    const id = surface("turn-card-3", spec, true);
    const waiting = answerOf(await client.answered(id));
    assert.equal(waiting.status, "waiting");
    assert.equal(waiting.success, true, "the agent got a failed call");
    assert(!client.answers.has(secretId), "a form with a secret field answered its call");
    assert(!client.answers.has(noDeadlineId), "a card with no provider deadline answered its call too early");
    const card = () => cardRegistry.runtimeAttention().pendingPrompts.find((prompt) => prompt.requestId === id);
    assert.equal(card()?.detached, true);
    cardRegistry.clearForTurn(THREAD, "turn-card-3", true);
    assert(card(), "the end of the turn closed the card");
    await runCauseEffect(
      cardRegistry.respondToPrompt(
        { requestId: id, answers: uiBlockAnswersFromResponse(spec, { actionId: "post" }) },
        { sender: { id: "owner", name: "Ada" }, privileged: true },
      ),
    );
    assert.equal(card(), undefined);
    assert.deepEqual(lateAnswers, ["> Post the weekly status update?\n> \n> Channel: #team\n\nPost"]);
    cardRegistry.clearForTurn(THREAD, "turn-card-1", true);
    cardRegistry.clearForTurn(THREAD, "turn-card-2", true);
    return { waiting, lateAnswer: lateAnswers[0] };
  });

  const releasedAnswers: string[] = [];
  const limitedEvents: AgentEvent[] = [];
  const limitedLog: string[] = [];
  const stoppedSteps = new Set<string>();
  const limitedRegistry = (
    lateAnswerTarget: (agentId: string, threadId: string) => { taskId?: string } | null,
    extra: Partial<AttentionRegistryOptions> = {},
  ) =>
    new AttentionRegistry({
      ...registryOptions,
      browser: {
        ...registryOptions.browser,
        beginTakeover: (tabId) =>
          Effect.sync(() => {
            limitedLog.push(`begin:${tabId}`);
            return false;
          }),
        endTakeover: (tabId) => {
          limitedLog.push(`end:${tabId}`);
        },
      },
      routines: {
        ...registryOptions.routines,
        runsTurn: (turnId) => turnId.startsWith("routine-") || turnId.startsWith("workflow-"),
        workflowStepOfTurn: (turnId) =>
          turnId.startsWith("workflow-") && !turnId.endsWith("-ended") ? turnId.slice(0, "workflow-1".length) : null,
        workflowStepRuns: (stepId) => !stoppedSteps.has(stepId),
      },
      emit: (event) => limitedEvents.push(event),
      lateAnswerTarget,
      sendLateAnswer: (_agentId, _target, text) => releasedAnswers.push(text),
      userAnswerLimitMs: USER_ANSWER_LIMIT_MS,
      ...extra,
    });
  const limited = limitedRegistry(() => ({}));
  const limitedCards = () => limited.runtimeAttention().pendingBrowserTakeovers;
  const limitedCount = (type: AgentEvent["type"]) => limitedEvents.filter((event) => event.type === type).length;

  await step("with no provider deadline, a takeover ends its call at the limit and the card stays", async () => {
    const answer = answerOf(await callOn(limited, "request_takeover", "turn-limit-1"));
    assert.equal(answer.success, true);
    assert.equal(answer.status, "waiting");
    assert.match(answer.next ?? "", /arrives as the user's next message/);
    assert.match(answer.next ?? "", /end your turn/);
    assert.equal(limitedCount("browser-takeover-requested"), 1, "the card was not shown once");
    assert.equal(limitedCount("browser-takeover-resolved"), 0, "the limit closed the card");
    assert.equal(limitedCards().length, 1);
    assert.equal(limited.hasAttentionForTurn(THREAD, "turn-limit-1"), false, "the turn still waits for the card");
    limited.clearForTurn(THREAD, "turn-limit-1", true);
    assert.equal(limitedCards().length, 1, "the end of the turn closed the released card");
    assert.deepEqual(limitedLog, [`begin:${TAB}`], "the tab went back to the agent");
    return answer;
  });

  await step("a routine question stays after its run only when the provider stops the call (#41902)", async () => {
    const lateAnswers: { taskId?: string | undefined; requestTurnId?: string | undefined; text: string }[] = [];
    const routineCards = limitedRegistry(() => null, {
      routineAnswerTarget: () => ({ taskId: "routine-task", untilNextRun: true }),
      sendLateAnswer: (_agentId, { taskId, requestTurnId }, text) => lateAnswers.push({ taskId, requestTurnId, text }),
    });
    const showQuestion = (turnId: string, isSecret = false) => {
      const id = nextRequest;
      void askQuestion(routineCards, turnId, isSecret);
      return id;
    };
    const open = () => routineCards.runtimeAttention().pendingPrompts;
    const answer = answerOf(await askQuestion(routineCards, "routine-1", false, { answerBeforeMs: DEADLINE_MS }));
    assert.equal(answer.status, "waiting");
    assert.match(answer.next ?? "", /this routine runs again/u);
    assert.doesNotMatch(answer.next ?? "", /choose the best option/u);
    routineCards.clearForTurn(THREAD, "routine-1", true);
    assert.equal(open().length, 1, "the end of the run closed the question");
    assert.equal(routineCards.hasAttentionFor(AGENT), false, "the question holds the other chats of the agent");
    assert.equal(routineCards.hasAttentionFor(AGENT, "routine-task"), true, "the question does not hold its thread");
    routineCards.closeQuestionsOfEarlierRuns(AGENT, "other-thread");
    assert.equal(open().length, 1, "a run in a different thread closed the question");
    routineCards.closeQuestionsOfEarlierRuns(AGENT, THREAD);
    assert.equal(open().length, 0, "the next run left the old question open");
    assert.deepEqual(lateAnswers, []);
    assert.equal(routineCards.takeClosedQuestions(AGENT, THREAD).length, 1, "the agent does not learn that it closed");

    const day = 24 * 60 * 60_000;
    const asked = Date.now();
    await askQuestion(routineCards, "routine-hold", false, { answerBeforeMs: DEADLINE_MS });
    routineCards.clearForTurn(THREAD, "routine-hold", true);
    assert.equal(routineCards.hasDetachedQuestionHoldingRestart(asked), true, "the question does not hold a restart");
    assert.equal(
      routineCards.hasDetachedQuestionHoldingRestart(asked + day),
      false,
      "the question of the next run started a new restart hold",
    );
    const holdsAfter = async (turnId: string, act: () => Promise<void> | void) => {
      await act();
      const actedAt = Date.now();
      await askQuestion(routineCards, turnId, false, { answerBeforeMs: DEADLINE_MS });
      routineCards.clearForTurn(THREAD, turnId, true);
      return routineCards.hasDetachedQuestionHoldingRestart(actedAt + day);
    };
    const answerQuestion = (automatic: boolean) => () => {
      const requestId = open()[0]?.requestId;
      assert(requestId !== undefined);
      return runCauseEffect(
        routineCards.respondToPrompt(
          { requestId, answers: { q1: ["Pro"] } },
          { privileged: true, ...(automatic ? { automatic } : {}) },
        ),
      );
    };
    const nextRunThenMessage = () => {
      routineCards.closeQuestionsOfEarlierRuns(AGENT, THREAD);
      assert.equal(open().length, 0);
      routineCards.closeDetachedForUserMessage(AGENT, THREAD);
    };
    assert.equal(await holdsAfter("routine-automatic", answerQuestion(true)), false, "an automatic answer renewed it");
    assert.equal(await holdsAfter("routine-follow-up", answerQuestion(false)), true, "an answer did not renew it");
    assert.equal(await holdsAfter("routine-message", nextRunThenMessage), true, "a message did not renew it");
    routineCards.closeQuestionsOfEarlierRuns(AGENT, THREAD);
    routineCards.takeClosedQuestions(AGENT, THREAD);
    lateAnswers.length = 0;

    const stoppedId = showQuestion("routine-2");
    routineCards.cancelRequest(client, stoppedId, true);
    routineCards.clearForTurn(THREAD, "routine-2", true);
    assert.equal(open().length, 1, "a call that the provider stopped closed the question");
    await runCauseEffect(routineCards.respondToPrompt({ requestId: stoppedId, answers: { q1: ["Pro"] } }));
    assert.deepEqual(lateAnswers, [
      { taskId: "routine-task", requestTurnId: "routine-2", text: "> Which plan?\n\nPro" },
    ]);

    const heldId = showQuestion("routine-3");
    const chatCards = limitedRegistry(() => ({}));
    await askQuestion(chatCards, "turn-at-the-limit");
    chatCards.clearPrompts();
    assert(!client.answers.has(heldId), "a provider that can wait got an early answer");
    const secretId = showQuestion("routine-4", true);
    routineCards.cancelRequest(client, secretId, true);
    assert.deepEqual(
      open().map((prompt) => prompt.requestId),
      [heldId],
      "a secret question stayed open",
    );
    routineCards.clearForTurn(THREAD, "routine-3", true);
    return { answer, lateAnswers };
  });

  await step("a second call in the same turn does not wait and shows no new card", async () => {
    const answer = answerOf(await callOn(limited, "request_takeover", "turn-limit-1"));
    assert.equal(answer.status, "waiting");
    assert.equal(limitedCount("browser-takeover-requested"), 1, "the call showed a second card");
    assert.equal(limitedCards().length, 1);
    return answer;
  });

  await step("a late answer reaches the agent as a new message, once", async () => {
    const requestId = limitedCards()[0]?.requestId;
    assert(requestId !== undefined);
    await runCauseEffect(limited.respondToBrowserTakeover({ requestId, decision: "complete" }));
    assert.equal(limitedCards().length, 0);
    assert.equal(limitedCount("browser-takeover-resolved"), 1);
    assert.deepEqual(releasedAnswers, [
      `I finished the browser takeover in tab ${TAB}. Take a fresh snapshot and continue.`,
    ]);
    assert.deepEqual(limitedLog, [`begin:${TAB}`, `end:${TAB}`]);
    const again = await runCauseEffect(limited.respondToBrowserTakeover({ requestId, decision: "complete" })).then(
      () => "accepted",
      () => "refused",
    );
    assert.equal(again, "refused", "the takeover ran twice");
    assert.equal(releasedAnswers.length, 1, "the agent got a second late answer");
    return { lateAnswer: releasedAnswers[0], again };
  });

  await step("a cancel by the user also reaches the agent as a new message", async () => {
    await callOn(limited, "request_takeover", "turn-limit-2");
    limited.clearForTurn(THREAD, "turn-limit-2", true);
    const requestId = limitedCards()[0]?.requestId;
    assert(requestId !== undefined);
    await runCauseEffect(limited.respondToBrowserTakeover({ requestId, decision: "cancel" }));
    assert.equal(
      releasedAnswers.at(-1),
      `I cancelled the browser takeover in tab ${TAB}. Do not try it again until I ask.`,
    );
    return releasedAnswers.at(-1);
  });

  await step("a late password answer tells the agent that the Vault did not save it", async () => {
    await callOn(limited, "submit_secret", "turn-limit-11");
    limited.clearForTurn(THREAD, "turn-limit-11", true);
    const requestId = limitedCards()[0]?.requestId;
    assert(requestId !== undefined);
    const late = releasedAnswers.length;
    await runCauseEffect(
      limited.respondToBrowserSecret({
        requestId,
        agentId: AGENT,
        decision: "submit",
        secret: SECRET,
        saveToVault: true,
      }),
    );
    assert.equal(releasedAnswers.length, late + 1, "the late answer did not reach the agent once");
    const answer = releasedAnswers.at(-1) ?? "";
    assert.match(answer, /^I finished the browser takeover/);
    assert.match(answer, /The password was not saved: no Vault is available\./);
    assert.doesNotMatch(answer, new RegExp(SECRET), "the late answer has the secret");
    return answer;
  });

  await step("a call in a later turn waits on the released card and gets its result", async () => {
    await callOn(limited, "request_takeover", "turn-limit-3");
    limited.clearForTurn(THREAD, "turn-limit-3", true);
    const shown = limitedCount("browser-takeover-requested");
    const requestId = limitedCards()[0]?.requestId;
    assert(requestId !== undefined);
    const late = releasedAnswers.length;
    const next = callOn(limited, "request_takeover", "turn-limit-4");
    await runCauseEffect(limited.respondToBrowserTakeover({ requestId, decision: "complete" }));
    const answer = answerOf(await next);
    assert.equal(answer.status, "completed");
    assert.equal(limitedCount("browser-takeover-requested"), shown, "the later turn showed a new card");
    assert.equal(releasedAnswers.length, late, "the agent got the result twice");
    assert.equal(limitedCards().length, 0);
    return answer;
  });

  await step("a message of the user in the chat closes a released card with no late answer", async () => {
    await callOn(limited, "request_takeover", "turn-limit-5");
    limited.clearForTurn(THREAD, "turn-limit-5", true);
    assert.equal(limitedCards().length, 1);
    const late = releasedAnswers.length;
    limited.closeDetachedPrompts(AGENT, THREAD, false, false);
    assert.equal(limitedCards().length, 1, "a message of the agent to its task closed the card");
    limited.closeDetachedForUserMessage(AGENT, THREAD);
    assert.equal(limitedCards().length, 0, "the message did not close the card");
    assert.equal(releasedAnswers.length, late, "the agent got a late answer for the user's own message");
    return "closed";
  });

  await step("a message of the user releases the agent at once and the card stays open", async () => {
    const patient = limitedRegistry(() => ({}), { userAnswerLimitMs: 60_000 });
    const cards = () => patient.runtimeAttention().pendingBrowserTakeovers;
    const late = releasedAnswers.length;
    for (const [tool, turnId] of [
      ["request_takeover", "turn-message-1"],
      ["submit_secret", "turn-message-2"],
    ] as const) {
      const shown = limitedCount("browser-takeover-requested");
      const waiting = callOn(patient, tool, turnId);
      await cardShown(shown, () => limitedCount("browser-takeover-requested"));
      patient.releaseTakeoversForUserMessage(AGENT, THREAD, "other-turn");
      assert.equal(
        patient.hasAttentionForTurn(THREAD, turnId),
        true,
        "a message to a different turn released the card",
      );
      patient.releaseTakeoversForUserMessage(AGENT, THREAD, turnId);
      await withinFiveSeconds(
        waiting.then(() => undefined),
        "the message did not release the agent",
      );
      const answer = answerOf(await waiting);
      assert.equal(answer.status, "waiting");
      assert.match(JSON.stringify(answer), /sent a new message while this card was open/u);
      patient.closeDetachedForUserMessage(AGENT, THREAD);
      patient.clearForTurn(THREAD, turnId, true);
      assert.equal(cards().length, 1, "a message closed the card that the user still needs");
      const requestId = cards()[0]?.requestId;
      assert(requestId !== undefined);
      await runCauseEffect(patient.respondToBrowserTakeover({ requestId, decision: "complete" }));
      assert.equal(cards().length, 0);
    }
    assert.equal(releasedAnswers.length, late + 2, "a late answer did not reach the agent once");

    const beforeQueued = limitedCount("browser-takeover-requested");
    const queuedCall = callOn(patient, "request_takeover", "turn-message-3");
    await cardShown(beforeQueued, () => limitedCount("browser-takeover-requested"));
    patient.releaseForUserMessage(AGENT, THREAD, "turn-message-3");
    assert.equal(patient.hasAttentionForTurn(THREAD, "turn-message-3"), true, "a queued message released the card");
    patient.clearForTurn(THREAD, "turn-message-3", false);
    await queuedCall;

    for (const refused of [true, false]) {
      const prepared = Deferred.makeUnsafe<PreparedBrowserSecret, ReturnType<typeof browserFailure>>();
      const preparing = limitedRegistry(() => ({}), {
        userAnswerLimitMs: 60_000,
        browser: { ...quietBrowser, prepareSecret: () => Deferred.await(prepared) },
      });
      const turnId = `turn-early-${refused}`;
      const early = callOn(preparing, "submit_secret", turnId);
      await new Promise((done) => setTimeout(done, 20));
      preparing.releaseTakeoversForUserMessage(AGENT, THREAD, turnId);
      await runCauseEffect(
        refused
          ? Deferred.fail(prepared, browserFailure(new Error("No field.")))
          : Deferred.succeed(prepared, preparedSecret()),
      );
      await withinFiveSeconds(
        early.then(() => undefined),
        "a message before the card left the agent waiting",
      );
      const answer = answerOf(await early);
      assert.equal(answer.success, !refused, "a message before the card hid the refusal from the agent");
      assert.equal(preparing.runtimeAttention().pendingBrowserTakeovers.length, refused ? 0 : 1);
      preparing.clearForTurn(THREAD, turnId, false);
    }

    const submitting = Deferred.makeUnsafe<BrowserSecretOutcome, ReturnType<typeof browserFailure>>();
    const failing = limitedRegistry(() => ({}), {
      userAnswerLimitMs: 60_000,
      browser: {
        ...quietBrowser,
        prepareSecret: () => Effect.succeed({ ...preparedSecret(), submit: () => Deferred.await(submitting) }),
      },
    });
    const beforeSubmit = limitedCount("browser-takeover-requested");
    const submitCall = callOn(failing, "submit_secret", "turn-submit");
    await cardShown(beforeSubmit, () => limitedCount("browser-takeover-requested"));
    const submitId = failing.runtimeAttention().pendingBrowserTakeovers[0]?.requestId;
    assert(submitId !== undefined);
    const submit = runCauseEffect(
      failing.respondToBrowserSecret({
        requestId: submitId,
        agentId: AGENT,
        decision: "submit",
        secret: SECRET,
      }),
    );
    failing.releaseTakeoversForUserMessage(AGENT, THREAD, "turn-submit");
    assert.equal(failing.hasAttentionForTurn(THREAD, "turn-submit"), true, "a message ended a submit that still runs");
    await runCauseEffect(Deferred.fail(submitting, browserFailure(new Error("The page did not take it."))));
    await submit;
    await withinFiveSeconds(
      submitCall.then(() => undefined),
      "a message during a failed submit left the agent waiting",
    );
    assert.equal(answerOf(await submitCall).status, "waiting");
    assert.equal(failing.runtimeAttention().pendingBrowserTakeovers.length, 1, "the card of the failed submit closed");
    failing.clearForTurn(THREAD, "turn-submit", false);

    const shown = limitedCount("browser-takeover-requested");
    const routineCall = callOn(patient, "request_takeover", "routine-message-1");
    await cardShown(shown, () => limitedCount("browser-takeover-requested"));
    patient.releaseTakeoversForUserMessage(AGENT, THREAD, "routine-message-1");
    assert.equal(patient.hasAttentionForTurn(THREAD, "routine-message-1"), true, "a message released a routine run");
    patient.clearForTurn(THREAD, "routine-message-1", false);
    await routineCall;
    return releasedAnswers.slice(late);
  });

  await step("an unanswered released card closes by itself and frees the browser tools of the chat", async () => {
    const expiryEvents: AgentEvent[] = [];
    let expired: () => void = () => {};
    const closed = new Promise<void>((done) => {
      expired = done;
    });
    let checked: () => void = () => {};
    const inputChecked = new Promise<void>((done) => {
      checked = done;
    });
    let inputAt: number | undefined;
    const expiring = limitedRegistry(() => ({}), {
      releasedTakeoverLimitMs: USER_ANSWER_LIMIT_MS,
      browser: {
        listTabs: () => tabs,
        takeoverInputAt: () => {
          inputAt ??= Date.now();
          checked();
          return inputAt;
        },
        toolCanUseTab: () => true,
        beginTakeover: () => Effect.succeed(false),
        endTakeover: (tabId) => {
          limitedLog.push(`expired-end:${tabId}`);
        },
      },
      emit: (event) => {
        expiryEvents.push(event);
        if (event.type === "browser-takeover-resolved") expired();
      },
    });
    const late = releasedAnswers.length;
    const answer = answerOf(await callOn(expiring, "request_takeover", "turn-expiry-1"));
    assert.equal(answer.status, "waiting");
    expiring.clearForTurn(THREAD, "turn-expiry-1", true);
    assert.match(expiring.browserTakeoverBlock(AGENT, THREAD, "tab-new") ?? "", /select “I’m done” on that card/u);
    await withinFiveSeconds(inputChecked, "the released card was never checked for expiry");
    await Promise.resolve();
    assert.equal(expiring.runtimeAttention().pendingBrowserTakeovers.length, 1, "the card closed on a user at work");
    await withinFiveSeconds(closed, "the released card did not close by itself");
    assert(inputAt !== undefined);
    assert(Date.now() - inputAt >= USER_ANSWER_LIMIT_MS, "the card closed before the limit after the last input");
    assert.equal(expiring.runtimeAttention().pendingBrowserTakeovers.length, 0, "the card stayed open");
    assert.equal(expiring.browserTakeoverBlock(AGENT, THREAD, "tab-new"), undefined, "the chat stayed locked");
    assert.equal(expiring.browserTakeoverBlock(AGENT, THREAD, TAB), undefined, "the tab stayed locked");
    assert.equal(releasedAnswers.length, late, "the expiry started a new turn for the agent");
    await callOn(expiring, "request_takeover", "turn-blocked", undefined, { reason: "sign-in-blocked" });
    const signInBlocked = expiring.browserTakeoverBlock(AGENT, "thread-other", TAB) ?? "";
    assert.match(signInBlocked, /select “Sign in on this computer” on the card/u);
    assert.doesNotMatch(signInBlocked, /select “I’m done”/u);
    expiring.clearForTurn(THREAD, "turn-blocked", false);
    assert(limitedLog.includes(`expired-end:${TAB}`), "the takeover of the tab did not end");
    return { answer, resolved: expiryEvents.filter((event) => event.type === "browser-takeover-resolved").length };
  });

  await step("another chat gets the name of the task whose takeover card blocks its tab", async () => {
    const TASK = "Sign in to the shop";
    const inTask = limitedRegistry(() => ({}), {
      taskTitle: (agentId, threadId) => (agentId === AGENT && threadId === THREAD ? TASK : undefined),
    });
    await callOn(inTask, "request_takeover", "turn-task-block");
    const other = inTask.browserTakeoverBlock(AGENT, "thread-other", TAB) ?? "";
    assert(other.includes(`in your task “${TASK}”, not in this chat`), other);
    assert.match(other, /open that task, finish the browser step and select “I’m done”/u);
    const own = inTask.browserTakeoverBlock(AGENT, THREAD, TAB) ?? "";
    assert(own !== "" && !own.includes(TASK), "the chat with the card was sent to a task");
    inTask.clearForTurn(THREAD, "turn-task-block", false);
    await callOn(inTask, "request_takeover", "turn-task-sign-in", undefined, { reason: "sign-in-blocked" });
    const signIn = inTask.browserTakeoverBlock(AGENT, "thread-other", TAB) ?? "";
    assert(signIn.includes(`in your task “${TASK}”, not in this chat`), signIn);
    assert.match(signIn, /open that task in the OpenBot desktop app, select “Sign in on this computer”/u);
    inTask.clearForTurn(THREAD, "turn-task-sign-in", false);
    assert.equal(inTask.browserTakeoverBlock(AGENT, "thread-other", TAB), undefined, "the tab stayed locked");
    return { other, signIn };
  });

  await step("a card of a routine run waits past the hour, and the next run closes it", async () => {
    const routineEvents: AgentEvent[] = [];
    const routineCards = limitedRegistry(() => null, {
      routineAnswerTarget: () => ({ taskId: "routine-task", untilNextRun: true }),
      releasedTakeoverLimitMs: 0,
      emit: (event) => routineEvents.push(event),
    });
    const cards = () => routineCards.runtimeAttention().pendingBrowserTakeovers;
    const closed = () => routineEvents.filter((event) => event.type === "browser-takeover-resolved").length;
    const late = releasedAnswers.length;
    const first = answerOf(await callOn(routineCards, "request_takeover", "routine-night-1"));
    assert.equal(first.status, "waiting");
    assert.match(first.next ?? "", /closes when this routine runs again/);
    assert.doesNotMatch(first.next ?? "", /hour/);
    routineCards.clearForTurn(THREAD, "routine-night-1", true);
    await new Promise<void>((done) => setTimeout(done, 0));
    assert.equal(cards().length, 1, "the hour of the chat closed the card of the routine");
    assert.equal(closed(), 0, "the notification of the waiting card was withdrawn");
    assert.equal(routineCards.hasAttentionFor(AGENT), false, "the waiting card holds the other chats of the agent");
    assert.deepEqual(routineCards.waitsFor(AGENT), [], "teammates hear that the agent waits in the browser");
    assert.equal(routineCards.hasAttentionFor(AGENT, "other-task"), false, "the card holds a different thread");
    assert.equal(routineCards.hasAttentionFor(AGENT, "routine-task"), true, "the routine goes on past its own card");
    assert.match(routineCards.browserTakeoverBlock(AGENT, "other-chat", TAB) ?? "", /open the page in a new tab/);
    assert.equal(routineCards.browserTakeoverBlock(AGENT, "other-chat", "other-tab"), undefined);
    routineCards.closeTakeoversOfEarlierRuns(AGENT, "other-chat");
    assert.equal(cards().length, 1, "a run in a different thread closed the card");
    routineCards.closeTakeoversOfEarlierRuns(AGENT, THREAD);
    assert.equal(cards().length, 0, "the next run left the old card");
    assert.equal(closed(), 1, "the old notification stayed");
    assert.equal(releasedAnswers.length, late, "the next run started a turn for the old card");

    for (const decision of ["complete", "cancel"] as const) {
      const turnId = `routine-night-${decision}`;
      assert.equal(answerOf(await callOn(routineCards, "request_takeover", turnId)).status, "waiting");
      routineCards.clearForTurn(THREAD, turnId, true);
      const requestId = cards()[0]?.requestId;
      assert(requestId !== undefined);
      await runCauseEffect(routineCards.respondToBrowserTakeover({ requestId, decision }));
      assert.equal(cards().length, 0);
    }
    assert.equal(releasedAnswers.length, late + 2, "a late answer did not reach the agent once");

    await callOn(limited, "request_takeover", "turn-chat-card");
    limited.clearForTurn(THREAD, "turn-chat-card", true);
    limited.closeTakeoversOfEarlierRuns(AGENT, THREAD);
    assert.equal(limitedCards().length, 1, "a routine run closed the card of a chat");
    limited.cancelReleasedTakeovers(AGENT, THREAD);
    return { first, lateAnswers: releasedAnswers.slice(late) };
  });

  await step("a chat that asks for the tab of a waiting routine card gets its own card", async () => {
    const chatThread = "chat-thread";
    const moveEvents: AgentEvent[] = [];
    let loginReads = 0;
    let checkReads = 0;
    const shared = limitedRegistry((_agentId, threadId) => (threadId === chatThread ? {} : null), {
      conversation: {
        agentForThread: () => AGENT,
        publicThreadId: (_agentId, threadId) => threadId,
        ensureSnapshot: () => snapshot,
        emitConversation: () => {},
      },
      browser: {
        listTabs: () => tabs,
        toolCanUseTab: () => true,
        untriedCheckHost: () => {
          checkReads += 1;
          return undefined;
        },
        beginTakeover: () => Effect.succeed(false),
        endTakeover: () => {},
      },
      passwordVault: {
        connected: () => true,
        loginsFor: () => {
          loginReads += 1;
          return Effect.succeed([]);
        },
        secretFor: () => Effect.succeed(VAULT_SECRET),
      },
      securityChecks: { needed: () => true, approve: () => {} },
      routineAnswerTarget: () => ({ taskId: "routine-task", untilNextRun: true }),
      emit: (event) => moveEvents.push(event),
    });
    const ask = (tool: "request_takeover" | "submit_secret", threadId: string, turnId: string) => {
      const id = nextRequest++;
      return runCauseEffect(
        shared.surfaceBrowserTakeover(client, {
          id,
          method: "item/tool/call",
          params: {
            threadId,
            turnId,
            callId: `call-${id}`,
            namespace: "openbot_browser",
            tool,
            arguments: { tabId: TAB, method: "password" },
          },
        }),
      );
    };
    const cards = () => shared.runtimeAttention().pendingBrowserTakeovers;
    const cardThreads = () => cards().map((card) => card.threadId);
    const late = releasedAnswers.length;
    assert.equal(answerOf(await ask("request_takeover", THREAD, "routine-waits")).status, "waiting");
    shared.clearForTurn(THREAD, "routine-waits", true);
    moveEvents.length = 0;

    const secret = answerOf(await ask("submit_secret", chatThread, "chat-secret"));
    assert.equal(secret.success, false);
    assert.match(secret.next ?? "", /call request_takeover on this tab/);
    assert.deepEqual(cardThreads(), [THREAD], "a refused password request closed the card of the routine");
    assert.equal(moveEvents.length, 0, "a refused password request withdrew the notification");

    const readsBefore = [loginReads, checkReads];
    const asked = ask("request_takeover", chatThread, "chat-asks");
    await withinFiveSeconds(
      (async () => {
        while (!moveEvents.some((event) => event.type === "browser-takeover-requested"))
          await new Promise<void>((done) => setTimeout(done, 1));
      })(),
      "the request of the chat showed no card",
    );
    assert.deepEqual(
      moveEvents.map((event) => event.type),
      ["browser-takeover-resolved", "browser-takeover-requested"],
    );
    assert.deepEqual(cardThreads(), [chatThread]);
    assert.deepEqual([loginReads, checkReads], readsBefore, "a check ran before the card moved");

    const refused = answerOf(await ask("request_takeover", THREAD, "routine-second"));
    assert.equal(refused.success, false, "a routine run took the card of a chat");
    const requestId = cards()[0]?.requestId;
    assert(requestId !== undefined);
    await runCauseEffect(shared.respondToBrowserTakeover({ requestId, decision: "complete" }));
    assert.equal(answerOf(await asked).status, "completed");
    assert.equal(cards().length, 0);
    assert.equal(releasedAnswers.length, late, "the replaced card sent an answer to the routine");
    return { secret: secret.next, refused: refused.next };
  });

  await step("waiting routine cards leave room for the requests of the chats", async () => {
    const chatThread = "chat-thread";
    const manyTabs = [1, 2, 3, 4, 5].map(
      (index): BrowserTab => ({
        id: `tab-many-${index}`,
        title: "Check",
        url: "https://example.test/check",
        loading: false,
        ownerThreadId: THREAD,
        ownerAgentId: AGENT,
      }),
    );
    const full = limitedRegistry((_agentId, threadId) => (threadId === chatThread ? {} : null), {
      conversation: {
        agentForThread: () => AGENT,
        publicThreadId: (_agentId, threadId) => threadId,
        ensureSnapshot: () => snapshot,
        emitConversation: () => {},
      },
      browser: {
        listTabs: () => manyTabs,
        toolCanUseTab: () => true,
        beginTakeover: () => Effect.succeed(false),
        endTakeover: () => {},
      },
      routineAnswerTarget: (_agentId, threadId) => ({ taskId: threadId, untilNextRun: true }),
    });
    type ToolInput = { tabId: string } | { questions: { id: string; header: string; question: string }[] };
    const request = (threadId: string, turnId: string, tool: string, input: ToolInput, namespace: string) => {
      const id = nextRequest++;
      return {
        id,
        method: "item/tool/call",
        params: { threadId, turnId, callId: `call-${id}`, namespace, tool, arguments: input },
      };
    };
    const takeOver = (threadId: string, turnId: string, tabId: string) =>
      runCauseEffect(
        full.surfaceBrowserTakeover(
          client,
          request(threadId, turnId, "request_takeover", { tabId }, "openbot_browser"),
        ),
      );
    const question = request(
      chatThread,
      "chat-question",
      "ask_user",
      { questions: [{ id: "q1", header: "Plan", question: "Which plan?" }] },
      "openbot",
    );
    full.surfaceDynamicPrompt(client, question);
    await client.answered(question.id);
    for (const index of [1, 2, 3, 4]) {
      const turnId = `routine-many-${index}`;
      assert.equal(answerOf(await takeOver(`routine-thread-${index}`, turnId, `tab-many-${index}`)).status, "waiting");
      full.clearForTurn(`routine-thread-${index}`, turnId, true);
    }
    const asked = takeOver(chatThread, "chat-many", "tab-many-5");
    await withinFiveSeconds(
      (async () => {
        while (!full.runtimeAttention().pendingBrowserTakeovers.some((card) => card.threadId === chatThread))
          await new Promise<void>((done) => setTimeout(done, 1));
      })(),
      "the waiting routine cards hid the card of the chat",
    );
    const attention = full.runtimeAttention();
    assert.deepEqual(
      attention.pendingBrowserTakeovers.map((card) => card.threadId),
      ["routine-thread-3", "routine-thread-4", chatThread],
    );
    assert.deepEqual(
      attention.pendingBrowserTakeovers.map((card) => card.turnEnded),
      [true, true, false],
      "a waiting routine card was not told from the live card",
    );
    assert.equal(attention.pendingPrompts.length, 1, "the waiting routine cards hid the question of the chat");
    assert.equal(attention.attentionComplete, false);
    const requestId = attention.pendingBrowserTakeovers.at(-1)?.requestId;
    assert(requestId !== undefined);
    await runCauseEffect(full.respondToBrowserTakeover({ requestId, decision: "complete" }));
    await asked;
    return attention.pendingBrowserTakeovers;
  });

  await step("the clients keep a waiting routine card behind a question and after its run", async () => {
    const translate = translateFor("en");
    const routineCard = { requestId: "routine-card", agentId: AGENT, threadId: "routine", turnId: "ended", tabId: TAB };
    const chatCard = { requestId: "chat-card", agentId: AGENT, threadId: THREAD, turnId: "running", tabId: TAB };
    const prompt = {
      requestId: "chat-question",
      agentId: AGENT,
      threadId: THREAD,
      turnId: "asked",
      questions: [{ id: "q1", header: "Plan", question: "Which plan?", options: null, isSecret: false }],
    };
    const island = (extra: Partial<AgentRuntimeSnapshot>) => {
      const coordinator = new DynamicIslandCoordinator(() => ({
        taskWorking: "",
        questionHeader: "",
        questionText: "",
        optionFallback: String,
        takeoverTitle: "",
        takeoverDetail: "",
        failureTitle: "",
        failureDetail: "",
        approvalCommand: "",
        approvalFileChange: "",
        approvalPermissions: "",
        errorMessage: () => translate("app.errorStatus.browserTakeover"),
      }));
      const runtime: AgentRuntimeSnapshot = {
        agents: [
          {
            id: AGENT,
            name: "Agent",
            notifications: true,
            preview: "",
            updatedAt: null,
            avatarSeed: "agent",
            avatarHue: null,
            avatarUrl: null,
          },
        ],
        activeTurns: [],
        work: [],
        latestMessages: [],
        attentionComplete: true,
        pendingPrompts: [],
        pendingApprovals: [],
        pendingBrowserTakeovers: [],
        failedTurns: [],
        ...extra,
      };
      coordinator.applyEvent({ serverId: "local", event: { type: "runtime-snapshot", snapshot: runtime } }, "local");
      const shown = coordinator.presentation(["local"]);
      return shown.mode === "question" || shown.mode === "takeover"
        ? `${shown.mode}:${shown.item.requestId}`
        : shown.mode;
    };
    const activeTurns = [{ agentId: AGENT, threadId: THREAD, turnId: "running" }];
    const shown = {
      alone: island({ pendingBrowserTakeovers: [routineCard] }),
      withQuestion: island({ pendingPrompts: [prompt], pendingBrowserTakeovers: [routineCard] }),
      withChatCard: island({ activeTurns, pendingBrowserTakeovers: [routineCard, chatCard] }),
      runningOverQuestion: island({ activeTurns, pendingPrompts: [prompt], pendingBrowserTakeovers: [chatCard] }),
      sideCardOverOldQuestion: island({
        activeTurns,
        pendingPrompts: [{ ...prompt, detached: true }],
        pendingBrowserTakeovers: [{ ...chatCard, requestId: "side-card", threadId: "side", turnId: "side-turn" }],
      }),
      endedCardOfWorkingAgent: island({
        activeTurns,
        pendingPrompts: [{ ...prompt, detached: true }],
        pendingBrowserTakeovers: [{ ...routineCard, turnEnded: true }],
      }),
      oldQuestionOfIdleAgent: island({
        pendingPrompts: [{ ...prompt, detached: true }],
        pendingBrowserTakeovers: [routineCard],
      }),
    };
    assert.deepEqual(shown, {
      alone: "takeover:routine-card",
      withQuestion: "question:chat-question",
      withChatCard: "takeover:chat-card",
      runningOverQuestion: "takeover:chat-card",
      sideCardOverOldQuestion: "takeover:side-card",
      endedCardOfWorkingAgent: "question:chat-question",
      oldQuestionOfIdleAgent: "question:chat-question",
    });

    const desktop = (takeovers: (typeof routineCard)[], questions: (typeof prompt)[] = []) => {
      const prompts = reconcileAttentionPrompts(
        {},
        { attentionComplete: true, pendingPrompts: questions, pendingBrowserTakeovers: takeovers },
        {},
      );
      const event = attentionByAgent(
        prompts,
        [{ id: AGENT, threadId: THREAD }],
        (_agentId, turnId) => turnId === "running",
      )[AGENT];
      return event?.type === "prompt" ? event.requestId : event?.request.requestId;
    };
    const sideCard = { ...chatCard, requestId: "side-card", threadId: "side" };
    const olderRoutineCard = { ...routineCard, requestId: "older-routine-card", threadId: "older-routine" };
    const sideQuestion = { ...prompt, threadId: "side-question" };
    assert.equal(desktop([olderRoutineCard, routineCard, sideCard]), "side-card");
    assert.equal(desktop([olderRoutineCard, routineCard]), "routine-card");
    assert.equal(desktop([routineCard], [sideQuestion]), "chat-question", "a routine card hid a question");
    assert.equal(desktop([sideCard], [sideQuestion]), "side-card", "a card of a running turn lost its place");
    assert.equal(desktop([chatCard, sideCard]), "chat-card", "the main chat lost its place");

    let waits: readonly MobileThreadWait[] = [];
    const phone = (event: AgentEvent) => {
      waits = reduceThreadWaits(waits, event, () => true);
      return waits.length;
    };
    assert.equal(phone({ type: "browser-takeover-requested", request: routineCard }), 1);
    assert.equal(
      phone({ type: "turn-completed", agentId: AGENT, threadId: "routine", turnId: "ended", status: "completed" }),
      1,
      "the end of the run removed the card from the phone",
    );
    const listed = { id: "task", agentId: AGENT, threadId: "routine", title: "Check", closedAt: null };
    const finished = { ...listed, state: "finished" };
    const tasksChanged: AgentEvent = JSON.parse(
      JSON.stringify({ type: "agent-tasks-changed", snapshot: { agentId: AGENT, tasks: [finished] } }),
    );
    assert.equal(phone(tasksChanged), 1, "the finished thread removed the card from the phone");
    assert.equal(phone({ type: "browser-takeover-resolved", agentId: AGENT, requestId: "routine-card" }), 0);
    return shown;
  });

  await step("a message of a script closes a released card and leaves an open question", async () => {
    await callOn(limited, "request_takeover", "turn-limit-script");
    limited.clearForTurn(THREAD, "turn-limit-script", true);
    assert.equal(limitedCards().length, 1);
    assert.equal(answerOf(await askQuestion(limited, "turn-limit-script-question")).status, "waiting");
    limited.cancelReleasedTakeovers(AGENT, THREAD);
    assert.equal(limitedCards().length, 0, "the script message did not close the card");
    assert.equal(limited.runtimeAttention().pendingPrompts.length, 1, "the script message closed the question");
    limited.closeDetachedForUserMessage(AGENT, THREAD);
    assert.equal(limited.runtimeAttention().pendingPrompts.length, 0, "the message of the user left the question");
    return "closed";
  });

  await step("a question of a background subagent holds only its own turn", async () => {
    const registry = limitedRegistry(() => null);
    const before = snapshot.activeTurnId;
    snapshot.activeTurnId = "turn-subagent";
    void askQuestion(registry, "turn-subagent", false, { subagent: true });
    assert.equal(registry.localAttention(AGENT).prompts[0]?.detached, undefined, "the open turn has no mark");
    registry.clearForTurn(THREAD, "turn-subagent", true);
    snapshot.activeTurnId = null;
    assert.equal(registry.localAttention(AGENT).prompts[0]?.detached, true, "the ended turn still holds the wait");
    registry.clearForTurn(THREAD, "turn-subagent", false);
    assert.equal(registry.localAttention(AGENT).prompts.length, 0);
    snapshot.activeTurnId = before;
    return "marked after the turn";
  });

  await step("a chat with no late answer target closes the card at the limit", async () => {
    const routine = limitedRegistry(() => null);
    const answer = answerOf(await callOn(routine, "request_takeover", "turn-limit-6"));
    assert.equal(answer.status, "expired");
    assert.equal(routine.runtimeAttention().pendingBrowserTakeovers.length, 0, "the card stayed open");
    return answer;
  });

  await step("a question with no provider deadline detaches at the limit", async () => {
    const answer = answerOf(await askQuestion(limited, "turn-limit-7"));
    assert.equal(answer.status, "waiting");
    assert.match(answer.next ?? "", /do the work in this turn. Your final reply must say that you had no answer/);
    assert.equal(limited.runtimeAttention().pendingPrompts[0]?.detached, true);
    limited.clearForTurn(THREAD, "turn-limit-7", false);
    return answer;
  });

  await step("a question that the provider stops before the limit does not tell the agent to assume", async () => {
    const answer = answerOf(await askQuestion(limited, "turn-limit-early", false, { detachAfterMs: 1 }));
    assert.equal(answer.status, "waiting");
    assert.doesNotMatch(answer.next ?? "", /assumed/);
    limited.clearForTurn(THREAD, "turn-limit-early", false);
    return answer;
  });

  await step("a question in a chat with no late answer target stays open past the limit", async () => {
    const routine = limitedRegistry(() => null);
    const id = nextRequest;
    const question = askQuestion(routine, "turn-limit-8");
    const limit = answerOf(await callOn(routine, "request_takeover", "turn-limit-8b"));
    assert.equal(limit.status, "expired");
    assert.equal(client.answers.has(id), false, "the question got an answer at the limit");
    assert.equal(routine.runtimeAttention().pendingPrompts.length, 1, "the question card closed at the limit");
    assert.equal(routine.hasAttentionForTurn(THREAD, "turn-limit-8"), true, "the turn stopped waiting");
    routine.clearForTurn(THREAD, "turn-limit-8", false);
    return { afterLimit: "open", afterTurnEnd: answerOf(await question) };
  });

  await step("a question of a client with answer notes detaches at the limit and gets the answer late", async () => {
    const noteClient = new NoteClient("/nonexistent/claude");
    const id = nextRequest++;
    limited.surfacePrompt(noteClient, {
      id,
      method: "item/tool/requestUserInput",
      params: {
        threadId: THREAD,
        turnId: "turn-limit-10",
        questions: [
          {
            id: "color",
            header: "Color",
            question: "Which color?",
            options: [
              { label: "Red", description: "Choose red" },
              { label: "Blue", description: "Choose blue" },
            ],
          },
        ],
      },
    });
    const result: { answers?: Record<string, string[]>; note?: string } = JSON.parse(
      JSON.stringify(await noteClient.answered(id)),
    );
    assert.deepEqual(result.answers, {});
    assert.match(result.note ?? "", /answer arrives as the user's next message/);
    assert.match(result.note ?? "", /do the work in this turn. Your final reply must say that you had no answer/);
    assert.equal(limited.runtimeAttention().pendingPrompts[0]?.detached, true, "the card closed at the limit");
    assert.equal(limited.hasAttentionForTurn(THREAD, "turn-limit-10"), false, "the turn still waits");
    limited.clearForTurn(THREAD, "turn-limit-10", true);
    const late = releasedAnswers.length;
    await runCauseEffect(limited.respondToPrompt({ requestId: id, answers: { color: ["Blue"] } }));
    assert.equal(releasedAnswers.length, late + 1, "the late answer did not reach the agent once");
    assert.match(releasedAnswers.at(-1) ?? "", /Blue/);
    assert.equal(noteClient.answers.size, 1, "the provider got a second answer");
    return { note: result.note, lateAnswer: releasedAnswers.at(-1) };
  });

  await step("a routine question leaves the user's waiting question open", async () => {
    const noteClient = new NoteClient("/nonexistent/claude");
    const ask = async (turnId: string, question: string) => {
      const id = nextRequest++;
      limited.surfacePrompt(noteClient, {
        id,
        method: "item/tool/requestUserInput",
        params: {
          threadId: THREAD,
          turnId,
          questions: [
            {
              id: "pick",
              header: "Pick",
              question,
              options: [
                { label: "Yes", description: "Do it" },
                { label: "No", description: "Do not do it" },
              ],
            },
          ],
        },
      });
      await noteClient.answered(id);
      limited.clearForTurn(THREAD, turnId, true);
      return String(id);
    };
    const open = (ids: string[]) =>
      limited
        .runtimeAttention()
        .pendingPrompts.map((prompt) => String(prompt.requestId))
        .filter((id) => ids.includes(id));
    const chatQuestion = await ask("turn-limit-12", "Use the new plan?");
    const firstRoutineQuestion = await ask("routine-turn-limit-13", "Post the report?");
    assert.deepEqual(
      open([chatQuestion, firstRoutineQuestion]),
      [chatQuestion, firstRoutineQuestion],
      "the routine question closed the user's question",
    );
    const nextRoutineQuestion = await ask("routine-turn-limit-14", "Post the next report?");
    assert.deepEqual(
      open([chatQuestion, firstRoutineQuestion, nextRoutineQuestion]),
      [chatQuestion, nextRoutineQuestion],
      "a newer routine question did not replace the older routine question",
    );
    const late = releasedAnswers.length;
    await runCauseEffect(limited.respondToPrompt({ requestId: Number(chatQuestion), answers: { pick: ["Yes"] } }));
    assert.equal(releasedAnswers.length, late + 1, "the user's answer did not reach the agent");
    assert.match(releasedAnswers.at(-1) ?? "", /Use the new plan\?[\s\S]*Yes/);
    limited.expireDetached(AGENT, THREAD);
    return { lateAnswer: releasedAnswers.at(-1) };
  });

  const confirmSpec = (title: string): UiBlockSpec => ({
    type: "confirm",
    title,
    actions: [
      { id: "send", label: "Send", style: "primary" },
      { id: "skip", label: "Not now" },
    ],
  });
  const showConfirm = async (turnId: string, title: string) => {
    const id = nextRequest++;
    limited.surfaceUiBlock(
      client,
      {
        id,
        method: "item/tool/call",
        params: { threadId: THREAD, turnId, callId: `call-${id}`, namespace: "openbot", tool: "ask_ui" },
      },
      { blockId: `block-${id}`, spec: confirmSpec(title) },
    );
    const waiting = answerOf(await client.answered(id));
    assert.equal(waiting.status, "waiting");
    assert.equal(limited.hasAttentionForTurn(THREAD, turnId), false, "the turn still waits for the card");
    limited.clearForTurn(THREAD, turnId, true);
    return { id, waiting };
  };
  const openPrompts = () => limited.pendingPrompts().map((prompt) => Number(prompt.requestId));
  const pressSend = (id: number, title: string) =>
    runCauseEffect(
      limited.respondToPrompt(
        { requestId: id, answers: uiBlockAnswersFromResponse(confirmSpec(title), { actionId: "send" }) },
        { sender: { id: "owner", name: "Ada" }, privileged: true },
      ),
    );

  await step("a confirm card leaves its turn at the limit and stays open when newer cards show", async () => {
    const first = await showConfirm("turn-card-limit-1", "Send the reply to Ana?");
    assert.match(first.waiting.next ?? "", /stays open when you show another card/);
    assert.match(first.waiting.next ?? "", /No answer is not an approval/);
    assert.doesNotMatch(first.waiting.next ?? "", /assumed/);
    const second = await showConfirm("turn-card-limit-2", "Send the reply to Ben?");
    assert.deepEqual(openPrompts(), [first.id, second.id], "the newer card closed the older card");
    await askQuestion(limited, "turn-card-limit-3");
    limited.clearForTurn(THREAD, "turn-card-limit-3", true);
    assert.equal(openPrompts().length, 3, "a question closed a confirm card");
    const before = releasedAnswers.length;
    await pressSend(first.id, "Send the reply to Ana?");
    assert.deepEqual(releasedAnswers.slice(before), ["> Send the reply to Ana?\n\nSend"]);
    const third = await showConfirm("turn-card-limit-4", "Send the reply to Ben?");
    assert.deepEqual(openPrompts(), [third.id], "the same card stayed open two times, or the old question stayed open");
    limited.closeDetachedForUserMessage(AGENT, THREAD);
    assert.deepEqual(openPrompts(), [], "a message of the user left the card open");
    return { waiting: first.waiting, lateAnswer: releasedAnswers.at(-1) };
  });

  await step("a workflow step waits for its open cards, and its questions close when it ends (#20481)", async () => {
    const showQuestion = (registry: AttentionRegistry, turnId: string, extra: Partial<AppServerRequest> = {}) => {
      const id = nextRequest++;
      registry.surfaceDynamicPrompt(client, {
        id,
        method: "item/tool/call",
        params: {
          threadId: THREAD,
          turnId,
          callId: `call-${id}`,
          namespace: "openbot",
          tool: "ask_user",
          arguments: { questions: [{ id: "q1", header: "Plan", question: `Which plan for ${turnId}?` }] },
        },
        ...extra,
      });
      return id;
    };
    const ask = async (turnId: string, answerBeforeMs?: number) => {
      const id = showQuestion(limited, turnId, answerBeforeMs === undefined ? {} : { answerBeforeMs });
      const next = answerOf(await client.answered(id)).next ?? "";
      limited.clearForTurn(THREAD, turnId, true);
      return { id, next };
    };
    const reply = (id: number) =>
      runCauseEffect(limited.respondToPrompt({ requestId: id, answers: { q1: ["Plan B"] } }));
    const chat = await ask("turn-workflow-chat");
    limited.takeClosedQuestions(AGENT, THREAD);
    assert.match(chat.next, /stays open in the chat until the user answers it/);
    const confirm = await showConfirm("workflow-1-confirm", "Send the workflow report?");
    const first = await ask("workflow-1-first");
    assert.match(first.next, /This workflow step waits for the answer/);
    assert.doesNotMatch(first.next, /choose the best option|closes when this workflow step ends/);
    assert.match(confirm.waiting.next ?? "", /This workflow step waits for the answer/);
    assert.deepEqual(openPrompts(), [chat.id, confirm.id, first.id], "the end of the turn closed a card");
    limited.expireWorkflowStepQuestions("workflow-2");
    assert.equal(openPrompts().length, 3, "the end of another step closed a card");
    const late = releasedAnswers.length;
    assert.equal(limited.workflowStepCard("workflow-1"), "open", "the step does not wait for its cards");
    assert.equal(limited.workflowStepCard("workflow-2"), null, "another step waits for the cards");
    stoppedSteps.add("workflow-1");
    limited.expireWorkflowStepQuestions("workflow-1");
    assert.deepEqual(openPrompts(), [chat.id, confirm.id], "the end of the step closed the wrong cards");
    await assert.rejects(reply(first.id), /no longer active/);
    assert.equal(releasedAnswers.length, late, "an answer after the end of the step reached the chat");
    assert.deepEqual(limited.takeClosedQuestions(AGENT, THREAD), ["Which plan for workflow-1-first?"]);
    const early = await ask("workflow-2-early", 1);
    assert.match(early.next, /Do not assume the answer/);
    await reply(early.id);
    assert.equal(releasedAnswers.length, late + 1, "an answer before the end of the step was lost");
    assert.equal(limited.workflowStepCard("workflow-2"), "open", "the step ended before its answer was sent");
    limited.workflowStepAnswerEnded("workflow-2", true);
    assert.equal(limited.workflowStepCard("workflow-2"), null);
    const other = await ask("workflow-2-other");
    const newer = await ask("workflow-5-newer");
    assert.deepEqual(
      openPrompts(),
      [chat.id, confirm.id, other.id, newer.id],
      "a question of another step closed the card",
    );
    limited.closeDetachedForUserMessage(AGENT, THREAD);
    assert.equal(limited.workflowStepCard("workflow-2"), "closed", "a message did not end the wait of the step");
    assert.equal(limited.workflowStepCard("workflow-5"), "closed");
    limited.expireWorkflowStepQuestions("workflow-5");
    assert.equal(limited.workflowStepCard("workflow-5"), null);
    limited.takeClosedQuestions(AGENT, THREAD);
    limited.expireWorkflowStepQuestions("workflow-2");
    assert.deepEqual(limited.takeClosedQuestions(AGENT, THREAD), [], "an answered question was reported as closed");
    limited.expireDetached(AGENT, THREAD);
    const helper = showQuestion(limited, "workflow-3-subagent", { subagent: true });
    limited.clearForTurn(THREAD, "workflow-3-subagent", true);
    assert.deepEqual(openPrompts(), [helper], "the end of the turn closed the question of a working subagent");
    limited.expireWorkflowStepQuestions("workflow-3");
    assert.deepEqual(openPrompts(), [], "the end of the step left the question of a subagent open");
    await client.answered(helper);
    const afterEnd = await ask("workflow-3-ended");
    assert.match(afterEnd.next, /stays open in the chat until the user answers it/);
    assert.deepEqual(
      openPrompts(),
      [afterEnd.id],
      "a question after the end of the step did not stay open in the chat",
    );
    limited.expireDetached(AGENT, THREAD);
    const separate = limitedRegistry(() => null);
    showQuestion(separate, "workflow-4-thread", { subagent: true });
    separate.expireWorkflowStepQuestions("workflow-4");
    assert.equal(separate.pendingPrompts().length, 1, "the end of a step closed a question in a separate thread");
    separate.clearForTurn(THREAD, "workflow-4-thread", false);
    const answers: { taskId?: string; workflowStepId?: string }[] = [];
    const threaded = limitedRegistry(() => null, {
      routineAnswerTarget: () => ({ taskId: "workflow-task", untilNextRun: true }),
      sendLateAnswer: (_agentId, { taskId, workflowStepId }) =>
        answers.push({ ...(taskId ? { taskId } : {}), ...(workflowStepId ? { workflowStepId } : {}) }),
    });
    const stopped = showQuestion(threaded, "workflow-6-thread", { answerBeforeMs: DEADLINE_MS });
    assert.match(answerOf(await client.answered(stopped)).next ?? "", /This workflow step waits for the answer/);
    threaded.clearForTurn(THREAD, "workflow-6-thread", true);
    threaded.closeQuestionsOfEarlierRuns(AGENT, THREAD);
    assert.equal(threaded.workflowStepCard("workflow-6"), "open", "the step in a thread does not wait");
    await runCauseEffect(threaded.respondToPrompt({ requestId: stopped, answers: { q1: ["Plan B"] } }));
    assert.deepEqual(answers, [{ taskId: "workflow-task", workflowStepId: "workflow-6" }]);
    return { unanswered: first.next, early: early.next };
  });

  const showEmail = (turnId: string, title: string, run: () => Promise<void>) => {
    const id = nextRequest++;
    limited.surfaceUiBlock(
      client,
      {
        id,
        method: "item/tool/call",
        params: { threadId: THREAD, turnId, callId: `call-${id}`, namespace: "openbot", tool: "send_email" },
      },
      {
        blockId: `block-${id}`,
        spec: confirmSpec(title),
        confirmed: {
          sendsEmail: true,
          actionId: "send",
          run: () => Effect.promise(run).pipe(Effect.as({ status: "sent" })),
        },
      },
    );
    return id;
  };

  await step("an email that is being sent at the limit gives its result to the waiting call", async () => {
    const sending = Promise.withResolvers<void>();
    const id = showEmail("turn-email-1", "Email Ana?", () => sending.promise);
    const pressed = pressSend(id, "Email Ana?");
    await askQuestion(limited, "turn-email-1b");
    assert.equal(client.answers.has(id), false, "the card left its turn while the email was being sent");
    const before = releasedAnswers.length;
    sending.resolve();
    await pressed;
    const result = answerOf(await client.answered(id));
    assert.equal(result.status, "sent");
    assert.equal(releasedAnswers.length, before, "the agent got the answer two times");
    limited.expireDetached(AGENT, THREAD);
    return result;
  });

  await step("an unanswered email card tells the agent not to send again, and a newer card closes it", async () => {
    let sent = 0;
    const id = showEmail("turn-email-2", "Email Ben?", async () => {
      sent += 1;
    });
    const waiting = answerOf(await client.answered(id));
    assert.equal(waiting.status, "waiting");
    assert.match(waiting.next ?? "", /the answer arrives after the action is done, so do not do it/);
    limited.clearForTurn(THREAD, "turn-email-2", true);
    const corrected = await showConfirm("turn-email-3", "Email Ben the corrected amount?");
    assert.deepEqual(openPrompts(), [corrected.id], "the old email card stayed open");
    await assert.rejects(pressSend(id, "Email Ben?"));
    assert.equal(sent, 0, "the old email was sent");
    limited.expireDetached(AGENT, THREAD);
    return waiting;
  });

  await step("a live question of a subagent is reported before open cards", async () => {
    const cards: number[] = [];
    for (const name of ["Ana", "Ben", "Cleo", "Dan"])
      cards.push((await showConfirm(`turn-sub-${name}`, `Send the note to ${name}?`)).id);
    const id = nextRequest++;
    limited.surfaceDynamicPrompt(client, {
      id,
      method: "item/tool/call",
      subagent: true,
      params: {
        threadId: THREAD,
        turnId: "turn-sub-live",
        callId: `call-${id}`,
        namespace: "openbot",
        tool: "ask_user",
        arguments: { questions: [{ id: "q1", header: "Code", question: "Which code?", isSecret: true }] },
      },
    });
    for (const name of ["Eva", "Fay", "Gus", "Hal"])
      cards.push((await showConfirm(`turn-sub-${name}`, `Send the note to ${name}?`)).id);
    const reported = limited.runtimeAttention().pendingPrompts.map((prompt) => Number(prompt.requestId));
    assert.deepEqual(reported, [id, ...cards.slice(-3)], "the report left out the question of the subagent");
    limited.expireDetached(AGENT, THREAD);
    return { reported: reported.length };
  });

  await step("open cards leave room for a request that holds a turn", async () => {
    const cards: number[] = [];
    for (const name of ["Ana", "Ben", "Cleo", "Dan", "Eva"])
      cards.push((await showConfirm(`turn-room-${name}`, `Send the reply to ${name}?`)).id);
    const secretId = nextRequest;
    const secret = askQuestion(limited, "turn-room-live", true);
    const report = limited.runtimeAttention();
    assert.equal(report.attentionComplete, false);
    assert.deepEqual(
      report.pendingPrompts.map((prompt) => Number(prompt.requestId)),
      [...cards.slice(-3), secretId],
      "the report left out the request that holds a turn",
    );
    limited.clearForTurn(THREAD, "turn-room-live", false);
    await secret;
    limited.expireDetached(AGENT, THREAD);
    return { cards: cards.length, reported: report.pendingPrompts.length };
  });

  await step("a secret question stays open past the limit", async () => {
    const id = nextRequest;
    const secret = askQuestion(limited, "turn-limit-9", true);
    const other = answerOf(await askQuestion(limited, "turn-limit-9b"));
    assert.equal(other.status, "waiting");
    assert.equal(client.answers.has(id), false, "the secret question got an answer at the limit");
    const open = limited.runtimeAttention().pendingPrompts.map((prompt) => String(prompt.requestId));
    assert(open.includes(String(id)), "the secret question card closed at the limit");
    limited.clearForTurn(THREAD, "turn-limit-9", false);
    limited.expireDetached(AGENT, THREAD);
    return { afterLimit: "open", afterTurnEnd: answerOf(await secret) };
  });

  const failedFill = async (turnId: string, failure: Error) => {
    fillFailure = failure;
    const shown = count("browser-takeover-requested");
    const pending = call("submit_secret", turnId);
    await cardShown(shown);
    const requestId = openCards()[0]?.requestId;
    assert(requestId !== undefined);
    await runCauseEffect(
      registry.respondToBrowserSecret({ requestId, agentId: AGENT, decision: "submit", secret: SECRET }),
    );
    fillFailure = undefined;
    assert.equal(count("browser-takeover-requested"), shown + 2, "the page did not go to the user");
    assert.equal(openCards()[0]?.secret?.requiresReload, true, "the card does not say that the fill stopped");
    await runCauseEffect(registry.respondToBrowserTakeover({ requestId, decision: "complete" }));
    const answer = answerOf(await pending);
    assert.equal(answer.status, "completed");
    assert(!JSON.stringify(answer).includes(SECRET), "the agent got the secret");
    return answer;
  };

  await step("a failed fill gives the page to the user and tells the agent the fixed reason", async () => {
    const answer = await failedFill(
      "turn-9",
      new Error(
        "Secure authentication could not be completed. Authentication submit button is not ready. Take over to check the page.",
      ),
    );
    assert.equal(
      answer.secureInput,
      "OpenBot could not finish entering the value. Authentication submit button is not ready. The page went to the user.",
    );
    return answer;
  });

  await step("a chat gets the cause of a failed fill with no step to call submit_secret again", async () => {
    const answer = await failedFill(
      "turn-same-site-popup",
      new Error("Secure input is unavailable while a connected popup or opener tab shows the same site. Use takeover."),
    );
    assert.equal(
      answer.secureInput,
      "OpenBot could not finish entering the value. Secure input is unavailable while a connected popup or opener tab shows the same site. The page went to the user.",
    );
    return answer;
  });

  await step("a failed fill with another error tells the agent no page text", async () => {
    const answer = await failedFill("turn-10", new Error(`ERR_ABORTED loading https://example.test/?code=${SECRET}`));
    assert.equal(answer.secureInput, "OpenBot could not finish entering the value. The page went to the user.");
    return answer;
  });

  await step("a stopped fill says how the user ended it, and if the tab moved on (#42843, #44351)", async () => {
    const stoppedFill = async (
      target: AttentionRegistry,
      turnId: string,
      released: boolean,
      reason = "Authentication target changed.",
    ) => {
      const answer = callOn(target, "submit_secret", turnId);
      if (released) {
        await answer;
        target.clearForTurn(THREAD, turnId, true);
      } else while (target.runtimeAttention().pendingBrowserTakeovers.length === 0) await new Promise(setImmediate);
      const requestId = target.runtimeAttention().pendingBrowserTakeovers[0]?.requestId;
      assert(requestId !== undefined);
      fillFailure = new Error(`Secure authentication could not be completed. ${reason}`);
      await runCauseEffect(
        target.respondToBrowserSecret({ requestId, agentId: AGENT, decision: "submit", secret: SECRET }),
      );
      fillFailure = undefined;
      return { answer, requestId };
    };
    const userEnds = async (turnId: string, moved: boolean, decision: "complete" | "cancel", reason?: string) => {
      const { answer, requestId } = await stoppedFill(registry, turnId, false, reason);
      tabMoved = moved;
      await runCauseEffect(registry.respondToBrowserTakeover({ requestId, decision }));
      tabMoved = false;
      return answerOf(await answer);
    };
    try {
      const moved = await userEnds("turn-moved", true, "complete");
      assert.equal(moved.status, "completed");
      assert.match(moved.secureInput ?? "", /Authentication target changed\./u);
      assert.match(moved.user ?? "", /selected “I’m done”.*the tab moved to another page.*does not prove/u);
      assert.match(moved.next ?? "", /treat the step as done by the user.*Do not open the form again/u);
      const stayed = await userEnds("turn-stayed", false, "complete");
      assert.match(stayed.user ?? "", /did not see the tab move.*does not mean that the step failed/u);
      pageRecovery = Deferred.makeUnsafe<boolean>();
      Effect.runSync(Deferred.succeed(pageRecovery, true));
      const cleared = await userEnds("turn-finished-cleared", false, "complete");
      assert.match(cleared.next ?? "", /check if the step is done/u);
      assert.doesNotMatch(cleared.next ?? "", /must be done again/u);
      pageRecovery = Deferred.makeUnsafe<boolean>();
      const loading = await userEnds("turn-finished-loading", false, "complete");
      assert.match(loading.next ?? "", /Wait a few seconds.*Do not open the form again/u);
      pageRecovery = undefined;
      const cancelled = await userEnds("turn-cancelled", true, "cancel");
      assert.equal(cancelled.status, "cancelled");
      assert.match(
        cancelled.user ?? "",
        /^OpenBot stopped first\. The user .*“Cancel”.*the tab moved to another page/u,
      );
      assert.doesNotMatch(cancelled.user ?? "", /I’m done|press the button/u, "a cancelled step has a wrong claim");
      assert.match(cancelled.next ?? "", /^The user selected Cancel\. Do not call submit_secret/u);
      const notReady = await userEnds("turn-cancelled-button", false, "cancel", SUBMIT_BUTTON_NOT_READY);
      assert.match(notReady.user ?? "", /OpenBot did not press the button\..*does not prove that nothing was sent/u);

      const { requestId } = await stoppedFill(limited, "turn-limit-moved", true);
      tabMoved = true;
      const late = releasedAnswers.length;
      await runCauseEffect(limited.respondToBrowserTakeover({ requestId, decision: "complete" }));
      assert.equal(releasedAnswers.length, late + 1, "the late answer did not reach the agent once");
      const lateAnswer = releasedAnswers.at(-1) ?? "";
      assert.match(lateAnswer, /the tab moved to another page/u);
      assert.match(lateAnswer, /Do not open the form again/u);
      const lateStop = await stoppedFill(limited, "turn-limit-cancelled", true, SUBMIT_BUTTON_NOT_READY);
      await runCauseEffect(limited.respondToBrowserTakeover({ requestId: lateStop.requestId, decision: "cancel" }));
      assert.equal(releasedAnswers.length, late + 2, "the late cancel did not reach the agent once");
      const lateCancel = releasedAnswers.at(-1) ?? "";
      assert.match(lateCancel, /OpenBot did not press the button\..*the tab moved to another page/u);
      assert.doesNotMatch(lateCancel, /I’m done|"next"/u, "a late cancel was reported as finished");
      assert(
        !JSON.stringify([moved, stayed, cleared, loading, cancelled, notReady, lateAnswer, lateCancel]).includes(
          SECRET,
        ),
        "the agent got the secret",
      );
      return { moved, stayed, cleared, loading, cancelled, notReady, lateAnswer, lateCancel };
    } finally {
      fillFailure = undefined;
      pageRecovery = undefined;
      tabMoved = false;
    }
  });

  await step("a password that the user saves stays in the Vault after an unconfirmed fill (#41519)", async () => {
    const cipher = {
      encrypt: (value: string) => Buffer.from(value, "utf8").reverse(),
      decrypt: (value: Buffer) => Buffer.from(value).reverse().toString("utf8"),
    };
    const vault = new VaultService({
      store: new VaultStore(join(OUT, "typed-password-vault.json"), cipher),
      canPersist: () => true,
    });
    await Effect.runPromise(vault.load());
    const notes: string[] = [];
    const cards: AgentEvent[] = [];
    let stopTurn = false;
    let failNote = false;
    let failure = "";
    const typing = new AttentionRegistry({
      ...registryOptions,
      browser: {
        ...quietBrowser,
        prepareSecret: () =>
          Effect.sync(() => ({
            ...preparedSecret(),
            submit: () =>
              Effect.suspend(() => {
                if (stopTurn) typing.clearForTurn(THREAD, "turn-typed-stopped", true);
                return Effect.fail(browserFailure(new Error(failure)));
              }),
          })),
      },
      emit: (event) => cards.push(event),
      vaultItems: vault.items,
      noteVaultChange: (_agentId, _threadId, _turnId, text) => {
        if (failNote) throw new Error("the chat could not be written");
        notes.push(text);
      },
    });
    const shown = () => cards.filter((event) => event.type === "browser-takeover-requested").length;
    const type = async (
      username: string,
      reason: string,
      {
        decision = "complete",
        save = true,
        secret = SECRET,
      }: { decision?: "complete" | "cancel" | "stopped"; save?: boolean; secret?: string } = {},
    ) => {
      failure = reason;
      stopTurn = decision === "stopped";
      notes.length = 0;
      const before = shown();
      const pending = callOn(
        typing,
        "submit_secret",
        stopTurn ? "turn-typed-stopped" : `turn-typed-${username}`,
        undefined,
        {
          method: "password",
          targets: [{ kind: "css", selector: "#password" }],
          submission: "click",
          submitTarget: { kind: "css", selector: "#submit" },
          username,
        },
      );
      await cardShown(before, shown);
      const requestId = typing.runtimeAttention().pendingBrowserTakeovers[0]?.requestId;
      assert(requestId !== undefined);
      await runCauseEffect(
        typing.respondToBrowserSecret({
          requestId,
          agentId: AGENT,
          decision: "submit",
          secret,
          ...(save ? { saveToVault: true } : {}),
        }),
      );
      const noted = [...notes];
      if (decision !== "stopped") await runCauseEffect(typing.respondToBrowserTakeover({ requestId, decision }));
      const answer = answerOf(await pending);
      assert(!JSON.stringify([answer, noted]).includes(secret), "the agent or the chat got the secret");
      assert.deepEqual(notes, noted, "the end of the takeover changed the Vault again");
      return { noted, vault: answer.vault };
    };
    const saved = () => vault.items.listForAgent(AGENT).logins.map((login) => login.username);
    const password = (username: string) =>
      Effect.runPromise(
        vault.logins.loginsFor("https://example.test", AGENT).pipe(
          Effect.flatMap((logins) => {
            const login = logins?.find((candidate) => candidate.username === username);
            return login
              ? vault.logins.secretFor(login.id, "https://example.test", "password", AGENT)
              : Effect.succeed(null);
          }),
        ),
      );
    const timedOut = "Authentication submission timed out.";

    const done = await type("ada", timedOut);
    assert.deepEqual(done.noted, ["Saved to Vault: example.test"]);
    assert.equal(await password("ada"), SECRET);
    assert.match(done.vault ?? "", /The user saved this password in the Vault as login .*could not confirm/u);

    const cancelled = await type("bea", "Authentication submit button is not ready.", { decision: "cancel" });
    assert.equal(await password("bea"), SECRET, "a cancel lost the password");

    const stopped = await type("cy", timedOut, { decision: "stopped" });
    assert.equal(await password("cy"), SECRET, "a stopped turn lost the password");

    await Effect.runPromise(
      vault.items.saveLogin(
        { origin: "https://example.test", username: "dan", password: VAULT_SECRET },
        { id: AGENT, name: "Ada" },
      ),
    );
    const other = await type("dan", timedOut);
    assert.equal(await password("dan"), VAULT_SECRET, "an unconfirmed password replaced the saved one");
    assert.deepEqual(other.noted, ["Password not saved to Vault: example.test"]);
    assert.match(other.vault ?? "", /has a different password/u);

    await type("gus", timedOut, { secret: "e2e-mistyped-password-51" });
    const again = await type("gus", timedOut);
    assert.equal(await password("gus"), SECRET, "a mistyped unconfirmed password blocked the next one");
    assert.deepEqual(again.noted, ["Changed in Vault: example.test"]);
    const used = await type("gus", timedOut, { secret: "e2e-mistyped-password-52" });
    assert.equal(await password("gus"), SECRET, "an unconfirmed password replaced one that OpenBot used");
    assert.deepEqual(used.noted, ["Password not saved to Vault: example.test"]);

    const cut = await type("eve", "Authentication field did not keep the value.");
    assert.equal(await password("eve"), null, "a password that the field did not keep was saved");
    assert.deepEqual(cut.noted, ["Password not saved to Vault: example.test"]);

    const off = await type("fay", timedOut, { save: false });
    assert.equal(await password("fay"), null, "a password was saved with the save box off");
    assert.deepEqual(off, { noted: [], vault: undefined });
    assert.deepEqual(saved().sort(), ["ada", "bea", "cy", "dan", "gus"]);
    failNote = true;
    const quiet = await type("hal", timedOut);
    failNote = false;
    assert.equal(await password("hal"), SECRET, "a failed chat note lost the password");
    return { done, cancelled, stopped, other, again, used, cut, off, quiet };
  });

  await step("a premature takeover returns to the agent for a 1Password sign-in", async () => {
    const store = new OnePasswordConnectorStore(join(OUT, "fixture.json"), {
      encrypt: (value) => Buffer.from(value).reverse(),
      decrypt: (value) => Buffer.from(value).reverse().toString(),
    });
    await runCauseEffect(store.write({ token: "fixture-token", accountId: null, connectedAt: 0 }));
    const origin = "https://example.test";
    const websites = [{ url: origin, autofillBehavior: "ExactDomain" }];
    let onRead: (() => void | Promise<void>) | undefined;
    const login = { id: "fixture-login", title: "Test", category: "Login", websites };
    const connector = new OnePasswordConnectorService({
      store,
      appVersion: "0.0.0",
      hostName: "test",
      cliInstall: null,
      openExternal: async () => {},
      createClient: async () => ({
        vaults: { list: async () => [{ id: "test", title: "Shared with OpenBot" }] },
        items: {
          list: async () => [login],
          get: async () => {
            await onRead?.();
            return {
              websites,
              fields: [
                { id: "username", fieldType: "Text", value: "test@example.test" },
                { id: "password", fieldType: "Concealed", value: VAULT_SECRET },
              ],
            };
          },
        },
      }),
    });
    const tab = tabs[0];
    assert(tab);
    const page = { ...tab };
    const fills: string[] = [];
    const vaultRegistry = new AttentionRegistry({
      ...registryOptions,
      passwordVault: connector,
      browser: {
        ...registryOptions.browser,
        listTabs: () => [page],
        prepareSecret: () =>
          Effect.succeed({
            ...preparedSecret(),
            vaultFillable: true,
            submit: (value) =>
              Effect.sync(() => {
                fills.push(value);
                return "submitted" as const;
              }),
          }),
      },
    });
    const turnId = "turn-1password";
    const params = { threadId: THREAD, ownerAgentId: AGENT, turnId, callId: "login", namespace: "openbot_browser" };
    const shown = count("browser-takeover-requested");
    const handoff = async (turn: string, reason?: string) => {
      const result = Effect.runPromise(
        vaultRegistry
          .surfaceBrowserTakeover(client, {
            id: nextRequest++,
            method: "item/tool/call",
            params: { ...params, turnId: turn, tool: "request_takeover", arguments: { tabId: TAB, reason } },
            answerBeforeMs: DEADLINE_MS,
          })
          .pipe(Effect.timeout(2000)),
      );
      const answer = answerOf(await result);
      if (answer.status === "waiting") vaultRegistry.clearForTurn(THREAD, turn, false);
      return answer;
    };
    try {
      const search = discoverTools(
        { ...params, namespace: "openbot", tool: "tool_search", arguments: { query: "1Password" } },
        "codex",
      );
      assert.ok(search.tools.some((tool) => tool.name === "openbot_browser.list_logins"));
      const redirected = await handoff(turnId);
      assert.equal(redirected.success, false);
      assert.match(redirected.next ?? "", /list_logins/u);
      assert.equal(vaultRegistry.runtimeAttention().pendingBrowserTakeovers.length, 0);
      assert.deepEqual(fills, []);
      const lookup = DIRECT_BROWSER_TOOL_DEFINITIONS.find((tool) => tool.name === "list_logins");
      assert.ok(lookup, "Claude must be able to call list_logins directly");
      const call = lookup.parse({ tabId: TAB });
      const reading = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      onRead = () => {
        reading.resolve();
        return resume.promise;
      };
      const listing = runCauseEffect(
        vaultRegistry.listVaultLogins({ ...params, tool: call.tool, arguments: call.args }),
      );
      await reading.promise;
      const concurrent = await handoff(turnId);
      resume.resolve();
      const listed = await listing;
      onRead = undefined;
      assert.match(concurrent.next ?? "", /in progress/u);
      assert.equal(count("browser-takeover-requested"), shown);
      assert.ok(JSON.stringify(listed).includes(login.id));
      const filled = await runCauseEffect(
        vaultRegistry.surfaceBrowserTakeover(client, {
          id: nextRequest++,
          method: "item/tool/call",
          params: {
            ...params,
            tool: "submit_secret",
            arguments: {
              tabId: TAB,
              method: "password",
              loginId: login.id,
              targets: [{ kind: "css", selector: "#password" }],
              submission: "enter",
            },
          },
          answerBeforeMs: DEADLINE_MS,
        }),
      );
      assert.equal(answerOf(filled).status, "completed");
      assert.deepEqual(fills, [VAULT_SECRET]);
      assert(!JSON.stringify([redirected, listed, filled]).includes(VAULT_SECRET));
      assert.equal(count("browser-takeover-requested"), shown);
      assert.equal((await handoff(turnId)).status, "waiting");
      assert.equal((await handoff("turn-blocked", "sign-in-blocked")).status, "waiting");
      assert.equal((await handoff("turn-phone-code")).status, "waiting");
      page.url = "https://verify.example.test/code";
      vaultRegistry.cancelTakeoversForMissingTabs([page]);
      assert.equal((await handoff("turn-other-address")).status, "waiting");
      page.url = "https://other.test";
      vaultRegistry.cancelTakeoversForMissingTabs([page]);
      page.url = origin;
      assert.equal((await handoff("turn-passkey")).success, false);
      assert.equal((await handoff("turn-passkey")).status, "waiting");
      page.httpSignIn = { origin };
      assert.equal((await handoff("turn-http")).status, "waiting");
      delete page.httpSignIn;
      onRead = () => {
        page.url = "https://other.test";
      };
      const changed = await handoff("turn-changed");
      assert.equal(changed.success, false);
      assert.doesNotMatch(changed.next ?? "", /saved logins/u);
      assert.equal((await handoff("turn-changed")).status, "waiting");
      assert.equal(count("browser-takeover-requested") - shown, 7);
      page.url = origin;
      const stalled = Promise.withResolvers<void>();
      onRead = () => stalled.promise;
      try {
        assert.equal((await handoff("turn-stalled")).status, "waiting");
        assert.equal(count("browser-takeover-requested") - shown, 8);
      } finally {
        stalled.resolve();
      }
      return { fills: fills.length, manualSteps: count("browser-takeover-requested") - shown };
    } finally {
      await runCauseEffect(connector.dispose());
      await runCauseEffect(store.clear());
    }
  });

  await step(
    "an expired Proton Pass key is unreadable in list_logins, and the agent hears where to fix it (#32106)",
    async () => {
      const cipher = {
        encrypt: (value: string) => Buffer.from(value).reverse(),
        decrypt: (value: Buffer) => Buffer.from(value).reverse().toString(),
      };
      const store = new EncryptedRecordStore({
        path: join(OUT, "protonpass.json"),
        cipher,
        decode: Schema.decodeUnknownSync(protonPassRecordSchema),
        unreadable: "unreadable",
      });
      await runCauseEffect(
        store.write(
          {
            token: "fixture-token",
            encryptionKey: "fixture-key",
            agentName: null,
            vaultNames: ["Shared with OpenBot"],
            method: "key",
            expiresAt: 1,
            connectedAt: 0,
          },
          () => true,
        ),
      );
      const cliCalls: string[][] = [];
      const protonPass = new ProtonPassDriver({
        store,
        dataDirectory: join(OUT, "protonpass-data"),
        hostName: "test",
        installCli: null,
        runCli: async (_executable, args) => {
          cliCalls.push([...args]);
          return { code: 1, stdout: "", stderr: "" };
        },
      });
      await runCauseEffect(protonPass.load());
      const openBotVault: PasswordVault = {
        connected: () => true,
        loginsFor: () => Effect.succeed([]),
        secretFor: () => Effect.succeed(null),
      };
      const routed = new AttentionRegistry({
        ...registryOptions,
        passwordVault: passwordVaultRouter([
          { prefix: "protonpass:", name: "Proton Pass", vault: protonPass },
          { prefix: "openbot:", name: "the OpenBot Vault", vault: openBotVault },
        ]),
      });
      try {
        const listed = await runCauseEffect(
          routed.listVaultLogins({
            threadId: THREAD,
            ownerAgentId: AGENT,
            turnId: "turn-protonpass",
            callId: "list",
            namespace: "openbot_browser",
            tool: "list_logins",
            arguments: { tabId: TAB },
          }),
        );
        const text = listed.contentItems?.find((item) => item.type === "inputText")?.text ?? "";
        const answer: { unreadable?: string[]; next?: string } = JSON.parse(text);
        assert.deepEqual(answer.unreadable, ["Proton Pass"], "an expired Proton Pass key was skipped with no note");
        assert.match(answer.next ?? "", /in Marketplace shows what to do/u);
        assert.deepEqual(cliCalls, []);
        return answer;
      } finally {
        await runCauseEffect(protonPass.dispose());
        await runCauseEffect(store.clear());
      }
    },
  );

  await step(
    "a sign-in without loginId gets the card, not the only saved login, also with its username (#12070, #32176)",
    async () => {
      const vaultFills: string[] = [];
      const vaultEvents: AgentEvent[] = [];
      let savedUsername: string | null = "a@example.test";
      const vaultRegistry = new AttentionRegistry({
        ...registryOptions,
        browser: {
          ...quietBrowser,
          prepareSecret: () =>
            Effect.sync(() => ({
              ...preparedSecret(),
              vaultFillable: true,
              submit: (secret: string) =>
                Effect.sync(() => {
                  vaultFills.push(secret);
                  return "submitted" as const;
                }),
            })),
        },
        emit: (event) => vaultEvents.push(event),
        passwordVault: {
          connected: () => true,
          loginsFor: () =>
            Effect.succeed([
              { id: "openbot:a", title: "Account A", username: savedUsername, hasOneTimePassword: false },
            ]),
          secretFor: (loginId) => Effect.succeed(loginId === "openbot:a" ? VAULT_SECRET : null),
        },
      });
      const cards = () => vaultEvents.filter((event) => event.type === "browser-takeover-requested").length;
      const signIn = ({ username, loginId }: { username?: string; loginId?: string } = {}) =>
        callOn(vaultRegistry, "submit_secret", `turn-vault-${nextRequest}`, undefined, {
          method: "password",
          targets: [{ kind: "css", selector: "#password" }],
          submission: "click",
          submitTarget: { kind: "css", selector: "#submit" },
          ...(username === undefined ? {} : { username }),
          ...(loginId === undefined ? {} : { loginId }),
        });
      const typedOnCard = async (start: () => ReturnType<typeof signIn>, label: string) => {
        const shown = cards();
        const fillsBefore = vaultFills.length;
        const call = start();
        await cardOrAnswer(call, cards, shown);
        assert.equal(vaultFills.length, fillsBefore, `the saved password was filled for ${label}`);
        const card = vaultRegistry.runtimeAttention().pendingBrowserTakeovers[0];
        assert(card?.secret, `no password card for ${label}`);
        assert.equal(card.vaultSkip, undefined, `the card names a vault reason for ${label}`);
        await runCauseEffect(
          vaultRegistry.respondToBrowserSecret({
            requestId: card.requestId,
            agentId: AGENT,
            decision: "submit",
            secret: SECRET,
          }),
        );
        const answer = answerOf(await call);
        assert.equal(answer.status, "completed");
        assert.equal(vaultFills.at(-1), SECRET, `the card did not fill what the user typed for ${label}`);
        assert.match(
          answer.vaultSkipped ?? "",
          /call list_logins and pass its loginId/u,
          `the agent was not told how to fill the saved login for ${label}`,
        );
        return answer;
      };
      const other = await typedOnCard(() => signIn({ username: "b@example.test" }), "another account");
      const named = answerOf(await signIn({ loginId: "openbot:a" }));
      assert.equal(named.status, "completed");
      assert.equal(vaultFills.at(-1), VAULT_SECRET, "the saved login named by loginId was not filled");
      const same = await typedOnCard(
        () => signIn({ username: " A@Example.test" }),
        "the saved account without loginId",
      );
      const unnamed = await typedOnCard(() => signIn(), "a sign-in with no username and no loginId");
      savedUsername = null;
      const noSavedUsername = await typedOnCard(
        () => signIn({ username: "b@example.test" }),
        "a login with no username without loginId",
      );
      assert.deepEqual(vaultFills, [SECRET, VAULT_SECRET, SECRET, SECRET, SECRET]);
      return { other, named, same, unnamed, noSavedUsername };
    },
  );

  await step("a new-password form gets the card unless the agent names the saved login (#21516)", async () => {
    const vaultFills: string[] = [];
    const vaultEvents: AgentEvent[] = [];
    const vaultRegistry = new AttentionRegistry({
      ...registryOptions,
      browser: {
        ...quietBrowser,
        prepareSecret: () =>
          Effect.sync(() => ({
            ...preparedSecret(),
            vaultFillable: true,
            newPassword: true,
            submit: (secret: string) =>
              Effect.sync(() => {
                vaultFills.push(secret);
                return "submitted" as const;
              }),
          })),
      },
      emit: (event) => vaultEvents.push(event),
      passwordVault: {
        connected: () => true,
        loginsFor: () =>
          Effect.succeed([{ id: "openbot:a", title: "Account A", username: null, hasOneTimePassword: false }]),
        secretFor: (loginId) => Effect.succeed(loginId === "openbot:a" ? VAULT_SECRET : null),
      },
    });
    const cards = () => vaultEvents.filter((event) => event.type === "browser-takeover-requested").length;
    const setPassword = (loginId?: string) =>
      callOn(vaultRegistry, "submit_secret", `turn-new-password-${nextRequest}`, undefined, {
        method: "password",
        targets: [
          { kind: "css", selector: "#password" },
          { kind: "css", selector: "#confirm" },
        ],
        submission: "click",
        submitTarget: { kind: "css", selector: "#submit" },
        ...(loginId === undefined ? {} : { loginId }),
      });
    const shown = cards();
    const unnamedCall = setPassword();
    await cardOrAnswer(unnamedCall, cards, shown);
    assert.deepEqual(vaultFills, [], "the saved password went into a new-password form");
    const card = vaultRegistry.runtimeAttention().pendingBrowserTakeovers[0];
    assert(card?.secret, "no password card for a new password");
    assert.equal(card.vaultSkip, undefined, "the card names a vault reason for a new password");
    await runCauseEffect(
      vaultRegistry.respondToBrowserSecret({
        requestId: card.requestId,
        agentId: AGENT,
        decision: "submit",
        secret: SECRET,
      }),
    );
    const unnamed = answerOf(await unnamedCall);
    assert.equal(unnamed.status, "completed");
    assert.deepEqual(vaultFills, [SECRET], "the card did not fill the typed new password");
    const named = answerOf(await setPassword("openbot:a"));
    assert.equal(named.status, "completed");
    assert.deepEqual(vaultFills, [SECRET, VAULT_SECRET], "the named saved login did not fill the form");
    assert.equal(cards(), shown + 1, "a card opened for the named saved login");
    return { unnamed, named };
  });

  await step(
    "a saved login that OpenBot does not fill tells the waiting agent why, one time, and keeps the card (#27732)",
    async () => {
      const saved = { id: "openbot:hkid" };
      let connected = true;
      const skipRegistry = new AttentionRegistry({
        ...registryOptions,
        browser: {
          ...quietBrowser,
          prepareSecret: () => Effect.sync(() => ({ ...preparedSecret(), vaultFillable: true })),
        },
        emit: () => {},
        passwordVault: {
          connected: () => connected,
          loginsFor: () =>
            Effect.succeed([{ id: saved.id, title: "No password", username: null, hasOneTimePassword: false }]),
          secretFor: () => Effect.succeed(null),
        },
      });
      const signIn = (turnId: string, loginId?: string) =>
        callOn(skipRegistry, "submit_secret", turnId, DEADLINE_MS, {
          method: "password",
          targets: [{ kind: "css", selector: "#password" }],
          submission: "on_input",
          ...(loginId === undefined ? {} : { loginId }),
        });
      const closeCard = async () => {
        const card = skipRegistry.runtimeAttention().pendingBrowserTakeovers[0];
        assert(card, "no card is open");
        await runCauseEffect(skipRegistry.respondToBrowserTakeover({ requestId: card.requestId, decision: "cancel" }));
      };
      const noPassword = answerOf(await signIn("turn-skip-1", saved.id));
      assert.equal(noPassword.status, "waiting");
      assert.match(noPassword.vaultSkipped ?? "", /^OpenBot did not fill saved login openbot:hkid: /);
      assert.match(noPassword.vaultSkipped ?? "", /the saved login has no password for this site/);
      assert.match(noPassword.vaultSkipped ?? "", /the user can type the value in it or cancel it/);
      assert.doesNotMatch(
        noPassword.vaultSkipped ?? "",
        /list_logins/,
        "the waiting note tells the agent to call list_logins",
      );
      assert.match(noPassword.next ?? "", /Call submit_secret again now/);
      const card = skipRegistry.runtimeAttention().pendingBrowserTakeovers[0];
      assert(card?.secret, "the card for typing the value is not open");
      assert.equal(card.vaultSkip, "no-secret", "the card does not say why the login was not filled");
      const again = answerOf(await signIn("turn-skip-1", saved.id));
      assert.equal(again.status, "waiting");
      assert.equal(again.vaultSkipped, undefined, "the agent got the reason two times");
      await closeCard();
      const closed = answerOf(await signIn("turn-skip-1", saved.id));
      assert.equal(closed.status, "cancelled");
      connected = false;
      const notConnected = answerOf(await signIn("turn-skip-2", saved.id));
      assert.equal(notConnected.status, "waiting");
      assert.match(notConnected.vaultSkipped ?? "", /no connected password manager or OpenBot Vault has saved logins/);
      assert.doesNotMatch(notConnected.vaultSkipped ?? "", /locked/);
      await closeCard();
      await signIn("turn-skip-2", saved.id);
      const unnamed = answerOf(await signIn("turn-skip-3"));
      assert.equal(unnamed.status, "waiting");
      assert.equal(unnamed.vaultSkipped, undefined, "a call with no saved login got a saved-login note");
      await closeCard();
      return { noPassword, again, notConnected, unnamed };
    },
  );

  await step("a saved login for the wrong kind of field goes back to the agent, with no card (#44149)", async () => {
    const saved = "openbot:wrong-field";
    let shown = 0;
    const answers: Record<string, string> = {};
    for (const { method, reason, typed, retry } of [
      {
        method: "password",
        reason: /the field target is not a password input\./u,
        typed: SECRET,
        retry: /call submit_secret now for this field without loginId, so that the user types the password in a card/u,
      },
      {
        method: "authenticator",
        reason: /the field targets are not code fields\./u,
        typed: "123456",
        retry:
          /for this field without loginId and with digits from the page, so that the user types the code in a card/u,
      },
    ] as const) {
      const filled: string[] = [];
      const wrongField = new AttentionRegistry({
        ...registryOptions,
        browser: {
          ...quietBrowser,
          prepareSecret: () =>
            Effect.sync(() => ({
              ...preparedSecret(),
              request: { method, origin: "https://example.test", digits: 6 },
              submit: (secret: string) =>
                Effect.sync(() => {
                  filled.push(secret);
                  return "submitted" as const;
                }),
            })),
        },
        emit: (event) => {
          if (event.type === "browser-takeover-requested") shown += 1;
        },
        passwordVault: {
          connected: () => true,
          loginsFor: () => Effect.succeed([{ id: saved, title: "Saved", username: null, hasOneTimePassword: true }]),
          secretFor: () => Effect.succeed(VAULT_SECRET),
        },
      });
      const submit = (loginId?: string) =>
        callOn(wrongField, "submit_secret", `turn-wrong-field-${method}`, DEADLINE_MS, {
          method,
          targets: [{ kind: "css", selector: "#optional" }],
          submission: "on_input",
          ...(loginId === undefined ? {} : { loginId }),
        });
      const before = shown;
      const named = answerOf(await submit(saved));
      assert.equal(shown, before, `a card opened for a saved login with method=${method} and the wrong field`);
      assert.equal(named.success, false, "the wrong field was not returned to the agent as an error");
      assert.match(named.next ?? "", reason);
      assert.match(named.next ?? "", retry);
      assert.equal(wrongField.runtimeAttention().pendingBrowserTakeovers.length, 0, "the browser stayed blocked");
      const unnamedCall = submit();
      await cardOrAnswer(unnamedCall, () => shown, before);
      const card = wrongField.runtimeAttention().pendingBrowserTakeovers[0];
      assert(card?.secret, "a call without loginId opened no card");
      await runCauseEffect(
        wrongField.respondToBrowserSecret({
          requestId: card.requestId,
          agentId: AGENT,
          decision: "submit",
          secret: typed,
        }),
      );
      assert.equal(answerOf(await unnamedCall).status, "completed");
      assert.deepEqual(filled, [typed], "the page did not get only the value that the user typed");
      answers[method] = named.next ?? "";
    }
    return answers;
  });

  await step(
    "a saved password that the field does not keep goes back to the agent with the field limit, with no card (#29635)",
    async () => {
      const vaultEvents: AgentEvent[] = [];
      const ended: string[] = [];
      const lateAnswers: string[] = [];
      let failure = "";
      let reload: Deferred.Deferred<boolean> | undefined;
      const vaultRegistry = new AttentionRegistry({
        ...registryOptions,
        browser: {
          ...quietBrowser,
          prepareSecret: () =>
            Effect.sync(() => ({
              ...preparedSecret(),
              vaultFillable: true,
              submit: () => Effect.fail(browserFailure(new Error(failure))),
            })),
          endTakeover: (tabId) => {
            ended.push(tabId);
          },
          takeoverRecovery: () => (reload ? Deferred.await(reload) : undefined),
        },
        emit: (event) => vaultEvents.push(event),
        sendLateAnswer: (_agentId, _target, text) => lateAnswers.push(text),
        passwordVault: {
          connected: () => true,
          loginsFor: () =>
            Effect.succeed([{ id: "openbot:new", title: "New account", username: null, hasOneTimePassword: false }]),
          secretFor: (loginId) => Effect.succeed(loginId === "openbot:new" ? VAULT_SECRET : null),
        },
      });
      const cards = () => vaultEvents.filter((event) => event.type === "browser-takeover-requested").length;
      const fill = (reason: string) => {
        failure = `Secure authentication could not be completed. ${reason} Take over to check the page.`;
        const id = nextRequest++;
        return Effect.runPromise(
          vaultRegistry
            .surfaceBrowserTakeover(client, {
              id,
              method: "item/tool/call",
              params: {
                threadId: THREAD,
                turnId: `turn-kept-${id}`,
                callId: `call-${id}`,
                namespace: "openbot_browser",
                tool: "submit_secret",
                arguments: {
                  tabId: TAB,
                  method: "password",
                  loginId: "openbot:new",
                  targets: [
                    { kind: "css", selector: "#new-password" },
                    { kind: "css", selector: "#repeat-password" },
                  ],
                  submission: "on_input",
                },
              },
            })
            .pipe(Effect.timeout(5000)),
        );
      };
      const shown = cards();
      const limited = answerOf(
        await fill("Authentication field did not keep the value. The field accepts at most 8 characters."),
      );
      assert.equal(limited.success, false, "the failed fill was reported as done");
      const text = JSON.stringify(limited);
      assert.match(text, /The field accepts at most 8 characters\./u);
      assert.match(text, /save_vault_item/u);
      assert.match(text, /request_takeover/u);
      assert.ok(!text.includes(VAULT_SECRET), "the saved password reached the agent");
      assert.equal(cards(), shown, "the page went to the user");
      assert.equal(vaultRegistry.runtimeAttention().pendingBrowserTakeovers.length, 0, "a card stayed open");
      assert.deepEqual(ended, [TAB], "the protected tab was not released for a reload");
      const filtered = answerOf(await fill("Authentication field did not keep the value."));
      assert.equal(filtered.success, false);
      assert.doesNotMatch(JSON.stringify(filtered), /\d+ characters/u, "a field with no limit gave a count");
      assert.equal(cards(), shown, "a field with no limit sent the page to the user");
      const keptFailure = "Authentication field did not keep the value. The field accepts at most 8 characters.";
      const reloading = async () => {
        const page = Deferred.makeUnsafe<boolean>();
        reload = page;
        const endedBefore = ended.length;
        const requestId = nextRequest;
        const answer = fill(keptFailure);
        while (ended.length === endedBefore) await new Promise((done) => setImmediate(done));
        return { page, requestId, answer };
      };
      const reloads: Record<string, string> = {};
      for (const [outcome, cleared, expected] of [
        ["loaded", false, /loaded the page again.*Take a fresh snapshot/u],
        ["cleared", true, /opened a blank page.*Open the site again/u],
      ] as const) {
        const { page, answer } = await reloading();
        const early = await Promise.race([
          answer.then(() => "answered"),
          new Promise((done) => setTimeout(() => done("waiting"), DEADLINE_MS * 2)),
        ]);
        assert.equal(early, "waiting", "the agent got the error before the page was loaded again");
        Effect.runSync(Deferred.succeed(page, cleared));
        reloads[outcome] = JSON.stringify(answerOf(await answer));
        assert.match(reloads[outcome], expected);
      }
      const slow = await reloading();
      reloads.loading = JSON.stringify(answerOf(await slow.answer));
      assert.match(reloads.loading, /still loading the page.*do not call request_takeover for that/u);
      const stoppedWaiting = await reloading();
      vaultRegistry.cancelRequest(client, stoppedWaiting.requestId, true);
      Effect.runSync(Deferred.succeed(stoppedWaiting.page, false));
      while (lateAnswers.length === 0) await new Promise((done) => setImmediate(done));
      assert.match(lateAnswers[0] ?? "", /The field accepts at most 8 characters\./u);
      const stoppedTurn = await reloading();
      vaultRegistry.cancelRequest(client, stoppedTurn.requestId, true);
      vaultRegistry.clearForTurn(THREAD, `turn-kept-${stoppedTurn.requestId}`, false);
      Effect.runSync(Deferred.succeed(stoppedTurn.page, false));
      await new Promise((done) => setTimeout(done, DEADLINE_MS));
      assert.equal(lateAnswers.length, 1, "a stopped turn got a late answer");
      assert.equal(cards(), shown, "a page reload sent the page to the user");
      reload = undefined;
      const moved = fill("Authentication target changed.");
      await cardOrAnswer(moved, cards, shown);
      assert.equal(cards(), shown + 1, "another fill failure did not go to the user");
      const card = vaultRegistry.runtimeAttention().pendingBrowserTakeovers[0];
      assert(card, "no card for another fill failure");
      vaultRegistry.clearForTurn(THREAD, card.turnId, false);
      await moved;
      return { limited, filtered, reloads, late: lateAnswers[0] };
    },
  );

  await step("a saved login that OpenBot starts and cannot finish gives the reason at once (#44738)", async () => {
    const cards: AgentEvent[] = [];
    const lateAnswers: string[] = [];
    let failure = SUBMIT_BUTTON_NOT_READY;
    let fills = 0;
    let reload: Deferred.Deferred<boolean> | undefined;
    const stoppedRegistry = (takesLateAnswer: boolean, routine = false) =>
      new AttentionRegistry({
        ...registryOptions,
        routines: { ...registryOptions.routines, runsTurn: () => routine },
        browser: {
          ...quietBrowser,
          prepareSecret: () =>
            Effect.sync(() => ({
              ...preparedSecret(),
              vaultFillable: true,
              submit: () => {
                fills++;
                return Effect.fail(browserFailure(new Error(failure)));
              },
            })),
          takeoverRecovery: () => (reload ? Deferred.await(reload) : undefined),
        },
        emit: (event) => {
          if (event.type === "browser-takeover-requested") cards.push(event);
        },
        lateAnswerTarget: () => (takesLateAnswer ? {} : null),
        sendLateAnswer: (_agentId, _target, text) => lateAnswers.push(text),
        userAnswerLimitMs: 60_000,
        passwordVault: {
          connected: () => true,
          loginsFor: () =>
            Effect.succeed([{ id: "openbot:new", title: "Account", username: null, hasOneTimePassword: false }]),
          secretFor: () => Effect.succeed(VAULT_SECRET),
        },
      });
    const chat = stoppedRegistry(true);
    const open = (registry = chat) => registry.runtimeAttention().pendingBrowserTakeovers;
    const submit = async (
      turnId: string,
      {
        registry = chat,
        answerBeforeMs,
        subagent,
      }: { registry?: AttentionRegistry; answerBeforeMs?: number; subagent?: true } = {},
    ) => {
      const id = nextRequest++;
      return answerOf(
        await Effect.runPromise(
          registry
            .surfaceBrowserTakeover(client, {
              id,
              method: "item/tool/call",
              params: {
                threadId: THREAD,
                turnId,
                callId: `call-${id}`,
                namespace: "openbot_browser",
                tool: "submit_secret",
                arguments: {
                  tabId: TAB,
                  method: "password",
                  digits: 6,
                  loginId: "openbot:new",
                  targets: [{ kind: "css", selector: "#password" }],
                  submission: "click",
                  submitTarget: { kind: "css", selector: "#sign-in" },
                },
              },
              ...(answerBeforeMs === undefined ? {} : { answerBeforeMs }),
              ...(subagent ? { subagent } : {}),
            })
            .pipe(Effect.timeout(5000)),
        ),
      );
    };
    const respond = (decision: "complete" | "cancel", registry = chat) => {
      const requestId = open(registry)[0]?.requestId;
      assert(requestId !== undefined, "no card is open");
      return runCauseEffect(registry.respondToBrowserTakeover({ requestId, decision }));
    };

    const first = await submit("stopped-1");
    assert.equal(first.status, "waiting");
    assert.match(first.secureInput ?? "", /Authentication submit button is not ready\./u);
    assert.match(first.secureInput ?? "", /First write this reason to the user/u);
    assert.match(first.next ?? "", /Call submit_secret again now with tabId "tab-1"/u);
    assert.equal(first.vaultSkipped, undefined, "the answer says that OpenBot did not use the login");
    assert.ok(!JSON.stringify(first).includes(VAULT_SECRET), "the saved password reached the agent");
    assert.equal(open().length, 1, "the page did not go to the user");
    chat.closeDetachedForUserMessage(AGENT, THREAD);
    assert.equal(open().length, 1, "a chat message closed the card");
    const again = await submit("stopped-1", { answerBeforeMs: DEADLINE_MS });
    assert.equal(again.status, "waiting");
    assert.equal(again.secureInput, undefined, "the agent got the reason two times");
    const joined = submit("stopped-1");
    await respond("complete");
    const done = await joined;
    assert.equal(done.status, "completed");
    assert.match(done.secureInput ?? "", /The page went to the user\./u);
    assert.deepEqual([fills, cards.length], [1, 1], "a second call filled the login again or showed a new card");

    failure = "A page text that OpenBot does not know: hunter2";
    const unknown = await submit("stopped-2");
    assert.match(unknown.secureInput ?? "", /OpenBot did not recognize the cause\./u);
    assert.doesNotMatch(JSON.stringify(unknown), /hunter2/u, "text of the page reached the agent");
    await respond("cancel");
    const cancelled = await submit("stopped-2");
    assert.equal(cancelled.status, "cancelled", "the answer between the two calls was lost");
    assert.equal(fills, 2, "the held answer started a new fill");
    failure = SUBMIT_BUTTON_NOT_READY;

    await submit("stopped-3");
    chat.clearForTurn(THREAD, "stopped-3", true);
    assert.equal(open().length, 1, "the end of the turn closed the card");
    assert.deepEqual(lateAnswers, []);
    await respond("complete");
    assert.equal(lateAnswers.length, 1, "the agent did not learn that the user finished");

    await submit("stopped-4");
    await respond("complete");
    chat.clearForTurn(THREAD, "stopped-4", true);
    assert.equal(lateAnswers.length, 2, "the end of the turn dropped the answer of the user");

    await submit("stopped-5");
    reload = Deferred.makeUnsafe<boolean>();
    await respond("complete");
    chat.clearForTurn(THREAD, "stopped-5", true);
    assert.equal(lateAnswers.length, 2, "the late answer came before the page was loaded again");
    Effect.runSync(Deferred.succeed(reload, false));
    while (lateAnswers.length === 2) await new Promise((done) => setImmediate(done));
    reload = undefined;
    assert.match(lateAnswers[2] ?? "", /Authentication submit button is not ready\./u);

    await submit("stopped-6");
    chat.clearForTurn(THREAD, "stopped-6", false);
    assert.equal(open().length, 0, "Stop left the card open");
    await submit("stopped-7");
    await respond("complete");
    chat.clearForTurn(THREAD, "stopped-7", false);
    assert.equal(lateAnswers.length, 3, "a stopped turn got a late answer");

    const channel = stoppedRegistry(false);
    const shownInChannel = cards.length;
    const channelCall = submit("stopped-8", { registry: channel });
    await cardOrAnswer(channelCall, () => cards.length, shownInChannel);
    const early = await Promise.race([
      channelCall.then(() => "answered"),
      new Promise((done) => setTimeout(() => done("waiting"), DEADLINE_MS * 2)),
    ]);
    assert.equal(early, "waiting", "a chat that takes no late answer let the turn end while the user signs in");
    assert.equal(open(channel).length, 1, "the card closed before the user signed in");
    await respond("complete", channel);
    const channelDone = await channelCall;
    assert.equal(channelDone.status, "completed");
    assert.match(channelDone.secureInput ?? "", /Authentication submit button is not ready\./u);
    const channelWaiting = await submit("stopped-11", { registry: channel, answerBeforeMs: DEADLINE_MS });
    assert.equal(channelWaiting.status, "waiting");
    assert.match(channelWaiting.secureInput ?? "", /Authentication submit button is not ready\./u);
    channel.clearForTurn(THREAD, "stopped-11", false);

    const shown = cards.length;
    const helper = submit("stopped-9", { subagent: true });
    await cardOrAnswer(helper, () => cards.length, shown);
    chat.clearForTurn(THREAD, "stopped-9", true);
    assert.equal(open().length, 1, "the end of the turn closed the card of a running subagent");
    await respond("complete");
    assert.equal((await helper).status, "completed");

    const routine = await submit("stopped-10", { registry: stoppedRegistry(true, true) });
    assert.equal(routine.success, false);
    assert.match(JSON.stringify(routine), /This is a routine run/u);
    return { first, again, done, unknown, late: lateAnswers[2] };
  });

  await step("a login of another site names both sites, an unknown id gets no card (#38803, #41419)", async () => {
    const root = await mkdtemp(join(tmpdir(), "openbot-other-site-login-e2e-"));
    try {
      const vault = new VaultService({
        store: new VaultStore(join(root, "openbot-vault.json"), {
          encrypt: (value: string) => Buffer.from(value, "utf8").reverse(),
          decrypt: (value: Buffer) => Buffer.from(value).reverse().toString("utf8"),
        }),
        canPersist: () => true,
      });
      await Effect.runPromise(vault.load());
      const save = async (website: string, agents: string[] | null) => {
        const known = new Set(vault.state().items.map(({ id }) => id));
        const { items } = await Effect.runPromise(
          vault.save({
            kind: "login",
            id: null,
            website,
            username: "ada",
            password: VAULT_SECRET,
            notes: "",
            agents,
          }),
        );
        const added = items.find(({ id }) => !known.has(id));
        assert(added);
        return `openbot:${added.id}`;
      };
      const own = await save("app.shop.test/account?ref=mail", null);
      const hidden = await save("hidden.test", ["agent-2"]);
      const otherManager: PasswordVault = {
        connected: () => true,
        loginsFor: () => Effect.succeed([]),
        secretFor: () => Effect.succeed(null),
      };
      const page: BrowserTab = {
        id: TAB,
        title: "Sign in",
        url: "https://app.shop.test/",
        loading: false,
        ownerThreadId: THREAD,
        ownerAgentId: AGENT,
      };
      let routine = false;
      const siteRegistry = new AttentionRegistry({
        ...registryOptions,
        browser: {
          ...quietBrowser,
          listTabs: () => [page],
          toolCanUseTab: () => true,
          prepareSecret: () =>
            Effect.sync(() => {
              const prepared = preparedSecret();
              return {
                ...prepared,
                request: { ...prepared.request, origin: new URL(page.url).origin },
                vaultFillable: true,
              };
            }),
        },
        routines: { ...registryOptions.routines, runsTurn: () => routine },
        emit: () => {},
        vaultItems: vault.items,
        passwordVault: passwordVaultRouter([
          { prefix: "bitwarden:", name: "Bitwarden", vault: otherManager },
          { prefix: "openbot:", name: "the OpenBot Vault", vault: vault.logins },
        ]),
      });
      const params = (turnId: string, tool: string, args: DynamicRecord) => ({
        threadId: THREAD,
        turnId,
        callId: `call-${nextRequest++}`,
        namespace: "openbot_browser",
        tool,
        arguments: { tabId: TAB, ...args },
      });
      const listed = async (turnId: string) =>
        JSON.stringify(
          await runCauseEffect(
            siteRegistry.listVaultLogins({ ...params(turnId, "list_logins", {}), ownerAgentId: AGENT }),
          ),
        );
      const submit = async (turnId: string, loginId: string) =>
        answerOf(
          await runCauseEffect(
            siteRegistry.surfaceBrowserTakeover(client, {
              id: nextRequest++,
              method: "item/tool/call",
              answerBeforeMs: DEADLINE_MS,
              params: params(turnId, "submit_secret", {
                method: "password",
                targets: [{ kind: "css", selector: "#password" }],
                submission: "on_input",
                loginId,
              }),
            }),
          ),
        );
      const openCards = () => siteRegistry.runtimeAttention().pendingBrowserTakeovers.length;
      const returned = async (turnId: string, loginId: string) => {
        const answer = await submit(turnId, loginId);
        assert.equal(answer.success, false, `the unknown id ${loginId} was not returned to the agent as an error`);
        assert.equal(openCards(), 0, `a password card opened for the unknown id ${loginId}`);
        assert.match(answer.next ?? "", /call submit_secret without loginId so that the user types/u);
        return answer.next ?? "";
      };
      const refused = async (turnId: string, loginId: string) => {
        const waiting = await submit(turnId, loginId);
        assert.equal(waiting.status, "waiting");
        const card = siteRegistry.runtimeAttention().pendingBrowserTakeovers[0];
        assert(card?.secret, "the card for typing the password is not open");
        assert.equal(card.vaultSkip, undefined, "the card got a new reason line");
        await runCauseEffect(siteRegistry.respondToBrowserTakeover({ requestId: card.requestId, decision: "cancel" }));
        return { waiting: waiting.vaultSkipped ?? "", closed: (await submit(turnId, loginId)).vaultSkipped ?? "" };
      };

      assert((await listed("turn-site-1")).includes(own), "list_logins does not show the login on its own site");
      const withoutPrefix = await returned("turn-site-1", own.slice("openbot:".length));
      assert.match(withoutPrefix, /exactly as list_logins shows it, with its prefix, for example openbot:/u);
      assert.equal((await submit("turn-site-1", own)).status, "completed", "the login did not fill on its own site");
      page.url = "https://signin.idp.test/login?token=abc";
      const otherSite = await refused("turn-site-2", own);
      for (const text of [otherSite.waiting, otherSite.closed]) {
        assert.match(
          text,
          /it is saved for https:\/\/app\.shop\.test, and the field is on https:\/\/signin\.idp\.test\./u,
        );
        assert.doesNotMatch(text, /has the id|with its prefix/u, "the text blames a correct id");
        assert.doesNotMatch(text, /ref=mail|token=abc/u, "the text has more of an address than its site");
      }
      assert.match(otherSite.closed, /is correct/u);
      assert.match(otherSite.closed, /With status completed, the user did this step in the password card/u);
      const missing = await returned("turn-site-3", "openbot:missing");
      assert.match(missing, /no saved login for this site has the id openbot:missing\. Call list_logins/u);
      const notShared = await returned("turn-site-4", hidden);
      assert.equal(notShared, missing.replace("openbot:missing", hidden), "a hidden login was confirmed");
      assert.doesNotMatch(notShared, /hidden\.test/u, "a hidden login gave its website");
      const manager = await returned("turn-site-5", "bitwarden:1");
      assert.match(manager, /has the id bitwarden:1\./u);
      assert.match(manager, /The field is on https:\/\/signin\.idp\.test\. .* can be saved for another site/u);
      routine = true;
      const inRoutine = await submit("turn-site-6", own);
      assert.match(inRoutine.next ?? "", /saved for https:\/\/app\.shop\.test.*This is a routine run/u);
      assert.equal(openCards(), 0, "a routine got a card");
      return { withoutPrefix, otherSite, missing, notShared, manager, inRoutine };
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  await step(
    "a saved login that an agent script blocks goes back to the agent at once, with no card (#14181)",
    async () => {
      const vaultFills: string[] = [];
      const vaultEvents: AgentEvent[] = [];
      const attention: string[] = [];
      let scriptTabs: AgentScriptTab[] = [];
      let newPassword = false;
      const vaultRegistry = new AttentionRegistry({
        ...registryOptions,
        agentName: (agentId) => (agentId === "agent-2" ? "Research" : undefined),
        browser: {
          ...quietBrowser,
          prepareSecret: () =>
            Effect.sync(() => ({
              ...preparedSecret(),
              agentScriptedOrigin: true,
              agentScriptTabs: scriptTabs,
              newPassword,
              vaultFillable: true,
              submit: (secret: string) =>
                Effect.sync(() => {
                  vaultFills.push(secret);
                  return "submitted" as const;
                }),
            })),
        },
        routines: {
          markNeedsAttention: (turnId) => attention.push(`needs:${turnId}`),
          markRunningForTurn: (turnId) => attention.push(`running:${turnId}`),
          runsTurn: () => false,
        },
        emit: (event) => vaultEvents.push(event),
        passwordVault: {
          connected: () => true,
          loginsFor: () =>
            Effect.succeed([
              { id: "openbot:a", title: "Account A", username: "a@example.test", hasOneTimePassword: false },
            ]),
          secretFor: (loginId) => Effect.succeed(loginId === "openbot:a" ? VAULT_SECRET : null),
        },
      });
      const cards = () => vaultEvents.filter((event) => event.type === "browser-takeover-requested").length;
      const signIn = (loginId?: string) =>
        callOn(vaultRegistry, "submit_secret", `turn-scripted-${nextRequest}`, undefined, {
          method: "password",
          targets: [{ kind: "css", selector: "#password" }],
          submission: "click",
          submitTarget: { kind: "css", selector: "#submit" },
          ...(loginId === undefined ? {} : { loginId }),
        });
      const cancelledBefore = browserLog.filter((entry) => entry === "secret-cancelled").length;
      const scripted = signIn("openbot:a");
      await cardOrAnswer(scripted, cards, 0);
      assert.equal(cards(), 0, "a password card opened for a skip that the agent can fix");
      const skipped = answerOf(await scripted);
      assert.equal(skipped.success, false, "the skipped saved login was reported as a success");
      assert.match(skipped.next ?? "", /evaluate/u, "the agent did not get the reason for the skip");
      assert.match(skipped.next ?? "", /navigate direction=reload/u, "the agent did not get the reload step");
      assert.match(skipped.next ?? "", /request_takeover/u, "the agent did not get the takeover fallback");
      const keepOneTimePage =
        /one-time link[^.]*do not reload it[\s\S]*submit_secret without loginId[\s\S]*Else [\s\S]*navigate direction=reload/u;
      assert.match(skipped.next ?? "", keepOneTimePage, "the agent was told to reload a one-time page first (#41037)");
      assert.equal(cards(), 0, "a password card opened for a skip that the agent can fix");
      assert.deepEqual(vaultFills, [], "a saved password was filled while an agent script can run");
      assert.equal(vaultRegistry.runtimeAttention().pendingBrowserTakeovers.length, 0, "the takeover stayed open");
      assert.equal(
        browserLog.filter((entry) => entry === "secret-cancelled").length,
        cancelledBefore + 1,
        "the secure input lock of the tab was not released",
      );
      assert(!attention.some((entry) => entry.startsWith("needs:")), "the routine was marked as waiting for the user");
      assert.doesNotMatch(skipped.next ?? "", /another open tab/u, "a skip with no other marked tab blamed a tab");
      scriptTabs = [
        { tabId: null, ownerAgentId: "agent-2" },
        { tabId: null, ownerAgentId: null },
        { tabId: "tab-7", ownerAgentId: AGENT },
      ];
      const blocked = answerOf(await signIn("openbot:a"));
      scriptTabs = [];
      const blockedNext = blocked.next ?? "";
      assert.equal(blocked.success, false, "the saved login blocked by another tab was reported as a success");
      assert.match(blockedNext, /a tab of the agent "Research"/u, "the agent was not told which agent holds the tab");
      assert.match(blockedNext, /a tab that the user opened/u, "the agent was not told about the user's tab");
      assert.match(blockedNext, /Close tab tab-7 with close_tab/u, "the agent was not told which of its tabs to close");
      assert.match(
        blockedNext,
        /Browser panel[\s\S]*Then reload this page with navigate direction=reload/u,
        "the agent was not told to reload this page after the other tabs close",
      );
      assert.match(blockedNext, keepOneTimePage, "another marked tab hid the one-time page rule (#41037)");
      assert.equal(cards(), 0, "a password card opened for a skip that the agent can fix");
      assert.deepEqual(vaultFills, [], "a saved password was filled while another tab's agent script can run");
      const unnamed = signIn();
      await cardOrAnswer(unnamed, cards, 0);
      const card = vaultRegistry.runtimeAttention().pendingBrowserTakeovers[0];
      assert(card?.secret, "no password card for a sign-in without loginId");
      assert.equal(
        card.vaultSkip,
        "agent-script",
        "the password card does not say that an agent script blocked the saved login",
      );
      await runCauseEffect(
        vaultRegistry.respondToBrowserSecret({
          requestId: card.requestId,
          agentId: AGENT,
          decision: "submit",
          secret: SECRET,
        }),
      );
      assert.equal(answerOf(await unnamed).status, "completed");
      assert.deepEqual(vaultFills, [SECRET], "the card did not fill what the user typed");
      newPassword = true;
      assert.equal(answerOf(await signIn("openbot:a")).success, false, "a scripted reset form got a saved login");
      const reset = signIn();
      while (cards() === 1) await new Promise((done) => setImmediate(done));
      const resetCard = vaultRegistry.runtimeAttention().pendingBrowserTakeovers[0];
      assert(resetCard?.secret, "no password card for a reset form");
      assert.equal(resetCard.vaultSkip, undefined, "the card of a reset form asks for a reload (#41037)");
      await runCauseEffect(
        vaultRegistry.respondToBrowserSecret({
          requestId: resetCard.requestId,
          agentId: AGENT,
          decision: "submit",
          secret: SECRET,
        }),
      );
      const resetAnswer = answerOf(await reset);
      assert.equal(resetAnswer.status, "completed");
      assert.doesNotMatch(
        JSON.stringify(resetAnswer),
        /call submit_secret without loginId/u,
        "the agent was told to open the card again after the user typed the password",
      );
      return { skipped, blocked, cards: cards() };
    },
  );

  await step(
    "a routine's saved login that OpenBot cannot fill goes back to the agent, with no card (#16283)",
    async () => {
      const vaultEvents: AgentEvent[] = [];
      const attention: string[] = [];
      let routineFill: Effect.Effect<BrowserSecretOutcome, ReturnType<typeof browserFailure>> | undefined;
      let routineScripted = false;
      const vaultRegistry = new AttentionRegistry({
        ...registryOptions,
        browser: {
          ...quietBrowser,
          prepareSecret: () =>
            Effect.sync(() => ({
              ...preparedSecret(),
              agentScriptedOrigin: routineScripted,
              vaultFillable: true,
              submit: () => routineFill ?? Effect.succeed("submitted" as const),
            })),
        },
        routines: {
          markNeedsAttention: (turnId) => attention.push(`needs:${turnId}`),
          markRunningForTurn: (turnId) => attention.push(`running:${turnId}`),
          runsTurn: (turnId) => turnId.startsWith("routine-"),
        },
        emit: (event) => vaultEvents.push(event),
        passwordVault: {
          connected: () => true,
          loginsFor: () =>
            Effect.succeed([
              { id: "openbot:a", title: "Account A", username: "a@example.test", hasOneTimePassword: false },
            ]),
          secretFor: (loginId) => Effect.succeed(loginId === "openbot:a" ? VAULT_SECRET : null),
        },
      });
      const cards = () => vaultEvents.filter((event) => event.type === "browser-takeover-requested").length;
      const signIn = (turnId: string, loginId?: string) =>
        callOn(vaultRegistry, "submit_secret", turnId, undefined, {
          method: "password",
          targets: [{ kind: "css", selector: "#password" }],
          submission: "click",
          submitTarget: { kind: "css", selector: "#submit" },
          ...(loginId === undefined ? {} : { loginId }),
        });
      const settled = async (turnId: string, loginId?: string) => {
        const before = cards();
        const call = signIn(turnId, loginId);
        await cardOrAnswer(call, cards, before);
        return { call };
      };
      const cancelledBefore = browserLog.filter((entry) => entry === "secret-cancelled").length;
      const { call: unknownCall } = await settled("routine-unknown-login", "openbot:missing");
      assert.equal(cards(), 0, "a password card opened in a routine for an unknown saved login");
      const unknown = answerOf(await unknownCall);
      assert.equal(unknown.success, false, "the skipped saved login was reported as a success");
      assert.match(unknown.next ?? "", /list_logins/u, "the agent did not get the reason for the skip");
      assert.match(unknown.next ?? "", /routine run/u, "the agent was not told that nobody answers in a routine");
      routineScripted = true;
      const { call: scriptedCall } = await settled("routine-scripted-login", "openbot:a");
      assert.equal(cards(), 0, "a password card opened in a routine for a login that an agent script blocks");
      const scripted = answerOf(await scriptedCall);
      assert.match(scripted.next ?? "", /navigate direction=reload/u, "the agent did not get the reload step");
      assert.doesNotMatch(
        scripted.next ?? "",
        /so that the user types the password/u,
        "a routine was told to open a card that nobody answers",
      );
      assert.match(
        scripted.next ?? "",
        /one-time link[^.]*do not reload it[^.]*\. There, stop and report[\s\S]*Else reload/u,
        "a routine was not told to stop on a one-time page (#41037)",
      );
      routineScripted = false;
      const failedFill = async (
        turnId: string,
        fill: Effect.Effect<BrowserSecretOutcome, ReturnType<typeof browserFailure>>,
      ) => {
        routineFill = fill;
        const { call } = await settled(turnId, "openbot:a");
        assert.equal(cards(), 0, `a takeover card opened in ${turnId} after a saved login fill failed`);
        const answer = answerOf(await call);
        assert.equal(answer.success, false, `the failed fill of ${turnId} was reported as a success`);
        assert.match(answer.next ?? "", /could not finish filling saved login openbot:a\. \S/u);
        assert.equal(vaultRegistry.runtimeAttention().pendingBrowserTakeovers.length, 0, "the takeover stayed open");
        return answer;
      };
      const failed = await failedFill(
        "routine-failed-fill",
        Effect.fail(browserFailure("The secure field changed before OpenBot could enter the value.")),
      );
      assert.match(failed.next ?? "", /OpenBot did not recognize the cause\./u, "an unknown cause gave no reason");
      const covered = await failedFill(
        "routine-covered-submit",
        Effect.fail(
          browserFailure(
            new Error(
              "Secure authentication could not be completed. Target is covered by div (backendNodeId 4242). Dismiss the covering layer or choose a visible point. Take over to check the page.",
            ),
          ),
        ),
      );
      assert.match(
        covered.next ?? "",
        /Target is covered by another element\. Dismiss the covering layer/u,
        "a covered submit gave no reason or no step",
      );
      assert.doesNotMatch(covered.next ?? "", /backendNodeId|4242/u, "page details reached the agent");
      const blocked = await failedFill("routine-address-blocked", Effect.succeed("address-blocked" as const));
      assert.match(
        blocked.next ?? "",
        /tried to send the secret in its address/u,
        "a blocked password address gave no reason",
      );
      const { call: unnamedCall } = await settled("routine-unnamed-login");
      assert.equal(cards(), 0, "a password card opened in a routine for a call without loginId");
      const unnamed = answerOf(await unnamedCall);
      assert.equal(unnamed.success, false, "the call without loginId was reported as a success");
      assert.match(
        unnamed.next ?? "",
        /call list_logins and pass its loginId/u,
        "the agent was not told to pass loginId",
      );
      assert.match(unnamed.next ?? "", /routine run/u, "the agent was not told that nobody answers in a routine");
      assert.equal(
        browserLog.filter((entry) => entry === "secret-cancelled").length,
        cancelledBefore + 6,
        "the secure input lock of the tab was not released",
      );
      assert(!attention.some((entry) => entry.startsWith("needs:")), "the routine was marked as waiting for the user");
      routineFill = undefined;
      const cardsBefore = cards();
      const { call: unknownInChat } = await settled("turn-chat-unknown-login", "openbot:missing");
      assert.equal(cards(), cardsBefore, "a password card opened in a chat for an unknown saved login");
      assert.equal(answerOf(await unknownInChat).success, false, "the unknown saved login was reported as a success");
      const { call: chatCall } = await settled("turn-chat-unknown-login");
      const card = vaultRegistry.runtimeAttention().pendingBrowserTakeovers[0];
      assert(card?.secret, "a chat has no password card after an unknown saved login");
      await runCauseEffect(
        vaultRegistry.respondToBrowserSecret({
          requestId: card.requestId,
          agentId: AGENT,
          decision: "submit",
          secret: SECRET,
        }),
      );
      assert.equal(answerOf(await chatCall).status, "completed");
      routineScripted = true;
      const { call: typedCall } = await settled("routine-scripted-card");
      const typedCard = vaultRegistry.runtimeAttention().pendingBrowserTakeovers[0];
      assert(typedCard?.secret, "no password card for a routine sign-in without loginId");
      await runCauseEffect(
        vaultRegistry.respondToBrowserSecret({
          requestId: typedCard.requestId,
          agentId: AGENT,
          decision: "submit",
          secret: SECRET,
        }),
      );
      const typed = answerOf(await typedCall);
      assert.equal(typed.status, "completed");
      assert.doesNotMatch(
        typed.vaultSkipped ?? "",
        /stop and report/u,
        "a routine was told to stop after the user typed the password (#41037)",
      );
      return { unknown, scripted, failed, covered, blocked, typed, cards: cards() };
    },
  );

  await step("a message closes a feedback card that outlived its call, and the next call hears it once", async () => {
    const turnId = "turn-feedback-1";
    const first = feedbackCardCall(turnId, "Old title", DEADLINE_MS);
    assert.equal((await first.answer).decision, "cancel");
    assert(registry.takeOwnerCardHandOver(first.id));
    assert(ownerCardOpen(first.id), "the end of the call closed the card");
    registry.releaseForUserMessage(AGENT, THREAD, turnId, true, false, false);
    assert(ownerCardOpen(first.id), "a message from another member closed the owner's card");
    registry.releaseForUserMessage(AGENT, THREAD, turnId, true, false, true);
    assert.equal(ownerCardOpen(first.id), false, "the owner's message left the card open");
    const repeated = await feedbackCardCall(turnId, "Old title", 60_000).answer;
    assert.equal(repeated.decision, "message");
    const changed = feedbackCardCall(turnId, "New title", 60_000);
    assert(ownerCardOpen(changed.id), "the changed report showed no card");
    await answerOwnerCard(changed.id, "decline");
    assert.equal((await changed.answer).decision, "decline");
    return { status: repeated.decision };
  });

  await step("after a changed report, the first version can show its card again", async () => {
    const turnId = "turn-feedback-2";
    const first = feedbackCardCall(turnId, "Old title", DEADLINE_MS);
    assert.equal((await first.answer).decision, "cancel");
    registry.releaseForUserMessage(AGENT, THREAD, turnId, true, false, true);
    const changed = feedbackCardCall(turnId, "New title", 60_000);
    registry.releaseForUserMessage(AGENT, THREAD, turnId, true, false, true);
    assert.equal((await changed.answer).decision, "message");
    const again = feedbackCardCall(turnId, "Old title", 60_000);
    assert(ownerCardOpen(again.id), "the old message closed the new card of the first version");
    await answerOwnerCard(again.id, "decline");
    return { decision: (await again.answer).decision };
  });

  let ownerCardId: RequestId | undefined;
  await step("an owner card stays open after its call gets the deadline answer", async () => {
    const shown = count("approval");
    const first = ownerCardCall("turn-owner-1", ["agent-a", "agent-b"], DEADLINE_MS);
    assert.equal(await first.decision, "cancel");
    assert.equal(first.handedOver(), true, "the call was not answered with the waiting result");
    assert.equal(first.handedOver(), false, "the waiting result was given twice");
    assert.equal(count("approval"), shown + 1, "the card was not shown once");
    assert.equal(ownerCardOpen(first.id), true, "the end of the first call closed the card");
    ownerCardId = first.id;
    return answerOf(ownerCardWaitingResult("delete_agent"));
  });

  await step("the next identical owner call waits on the same card and gets the answer", async () => {
    assert(ownerCardId !== undefined);
    const shown = count("approval");
    const second = ownerCardCall("turn-owner-1", ["agent-a", "agent-b"], 60_000);
    await answerOwnerCard(ownerCardId, "accept");
    assert.equal(await second.decision, "accept");
    assert.equal(second.handedOver(), false);
    assert.equal(count("approval"), shown, "the second call showed a new card");
    assert.equal(ownerCardOpen(ownerCardId), false);
    return "accept";
  });

  await step("an owner answer between two calls goes to the next identical call", async () => {
    const first = ownerCardCall("turn-owner-2", ["agent-a"], DEADLINE_MS);
    assert.equal(await first.decision, "cancel");
    assert.equal(first.handedOver(), true);
    await answerOwnerCard(first.id, "decline");
    assert.equal(ownerCardOpen(first.id), false, "the answered card stayed open");
    const shown = count("approval");
    const next = ownerCardCall("turn-owner-2", ["agent-a"], DEADLINE_MS);
    assert.equal(await next.decision, "decline", "the Deny was lost between the calls");
    assert.equal(next.handedOver(), false);
    assert.equal(count("approval"), shown, "the next call showed a new card");
    return "decline";
  });

  await step("an owner call with other arguments replaces the waiting card", async () => {
    const first = ownerCardCall("turn-owner-3", ["agent-a"], DEADLINE_MS);
    assert.equal(await first.decision, "cancel");
    first.handedOver();
    const shown = count("approval");
    const other = ownerCardCall("turn-owner-3", ["agent-b"], 60_000);
    assert.equal(count("approval"), shown + 1, "a call with other agents joined the waiting card");
    assert.equal(ownerCardOpen(first.id), false, "the replaced card stayed open");
    await assert.rejects(answerOwnerCard(first.id, "accept"), "the replaced card took an answer");
    await answerOwnerCard(other.id, "accept");
    assert.equal(await other.decision, "accept");
    const again = ownerCardCall("turn-owner-3", ["agent-a"], 60_000);
    assert.equal(count("approval"), shown + 2, "the replaced card left an answer for its arguments");
    registry.clearForTurn(THREAD, "turn-owner-3", true);
    assert.equal(await again.decision, "cancel");
    return "replaced";
  });

  await step("an owner call with other card text replaces the waiting card", async () => {
    const first = ownerCardCall("turn-owner-9", ["agent-a"], DEADLINE_MS, true, "Report: error one");
    assert.equal(await first.decision, "cancel");
    first.handedOver();
    const shown = count("approval");
    const changed = ownerCardCall("turn-owner-9", ["agent-a"], 60_000, true, "Report: error one, error two");
    assert.equal(count("approval"), shown + 1, "a call with other card text joined the card the owner saw");
    assert.equal(ownerCardOpen(first.id), false, "the card with the old text stayed open");
    assert.equal(ownerCardOpen(changed.id), true);
    await answerOwnerCard(changed.id, "decline");
    assert.equal(await changed.decision, "decline");
    registry.clearForTurn(THREAD, "turn-owner-9", true);
    return "separate";
  });

  await step("the provider stopping the joined call closes the owner card", async () => {
    const first = ownerCardCall("turn-owner-4", ["agent-a"], DEADLINE_MS);
    assert.equal(await first.decision, "cancel");
    first.handedOver();
    const second = ownerCardCall("turn-owner-4", ["agent-a"], 60_000);
    second.stop.abort(PROVIDER_STOPPED_WAITING);
    assert.equal(await second.decision, "cancel");
    assert.equal(second.handedOver(), false, "a stopped call got the waiting result");
    assert.equal(ownerCardOpen(first.id), false, "the card stayed open after the provider stopped waiting");
    return "closed";
  });

  await step("the end of the turn closes a waiting owner card and drops a held answer", async () => {
    const waiting = ownerCardCall("turn-owner-5", ["agent-a"], DEADLINE_MS);
    assert.equal(await waiting.decision, "cancel");
    waiting.handedOver();
    registry.clearForTurn(THREAD, "turn-owner-5", true);
    assert.equal(ownerCardOpen(waiting.id), false, "the turn end left the card open");
    const answered = ownerCardCall("turn-owner-6", ["agent-a"], DEADLINE_MS);
    assert.equal(await answered.decision, "cancel");
    answered.handedOver();
    await answerOwnerCard(answered.id, "accept");
    registry.clearForTurn(THREAD, "turn-owner-6", true);
    const shown = count("approval");
    const later = ownerCardCall("turn-owner-6", ["agent-a"], 60_000);
    assert.equal(count("approval"), shown + 1, "a held answer outlived its turn");
    registry.clearForTurn(THREAD, "turn-owner-6", true);
    assert.equal(await later.decision, "cancel");
    return "cleared";
  });

  await step("an owner card that does not ask for a new call waits past the deadline", async () => {
    const payment = ownerCardCall("turn-owner-8", ["agent-a"], DEADLINE_MS, false);
    await new Promise((done) => setTimeout(done, DEADLINE_MS * 4));
    assert.equal(ownerCardOpen(payment.id), true, "the card closed at the deadline");
    assert.equal(payment.handedOver(), false, "the call got the waiting result");
    await answerOwnerCard(payment.id, "accept");
    assert.equal(await payment.decision, "accept");
    return "accept";
  });

  await step("an owner card with no provider deadline waits as before", async () => {
    const plain = ownerCardCall("turn-owner-7", ["agent-a"]);
    await new Promise((done) => setTimeout(done, DEADLINE_MS * 4));
    assert.equal(ownerCardOpen(plain.id), true);
    assert.equal(plain.handedOver(), false);
    await answerOwnerCard(plain.id, "accept");
    assert.equal(await plain.decision, "accept");
    return "accept";
  });

  await step("a Bitwarden login that OpenBot skips on the page gets its reason in list_logins (#22427)", async () => {
    const site = "https://accounts.example.test";
    const username = "skipped-user@example.test";
    let sequence = 0;
    const item = (
      name: string,
      uri: string,
      match: number | null,
      extra: { reprompt?: number; deletedDate?: string; folderId?: string } = {},
    ) => {
      sequence += 1;
      return {
        id: `00000000-0000-0000-0000-${String(sequence).padStart(12, "0")}`,
        name,
        type: 1,
        folderId: "shared",
        reprompt: 0,
        login: { username, password: VAULT_SECRET, uris: [{ uri, match }] },
        ...extra,
      };
    };
    let items: Array<ReturnType<typeof item>> = [];
    const connector = new BitwardenConnectorService({
      findCli: () => Effect.succeed({ executable: "/fixture/bw" }),
      runCli: async (_executable, args) => {
        if (args[0] === "sync") return "Sync complete.";
        if (args[1] === "folders") return JSON.stringify([{ id: "shared", name: "Shared with OpenBot" }]);
        if (args[1] === "items") return JSON.stringify(items);
        if (args[1] === "item") return JSON.stringify(items.find((entry) => entry.id === args[2]));
        throw new Error(`Unexpected bw call: ${args.join(" ")}`);
      },
    });
    const vault = passwordVaultRouter([{ prefix: "bitwarden:", name: "Bitwarden", vault: connector }]);
    const vaultTabs: BrowserTab[] = [];
    const vaultRegistry = new AttentionRegistry({
      ...registryOptions,
      conversation: {
        ...registryOptions.conversation,
        emitConversation: () => {},
      },
      browser: {
        ...quietBrowser,
        listTabs: () => vaultTabs,
        toolCanUseTab: (params, tabId) =>
          vaultTabs.some((tab) => tab.id === tabId && tab.ownerAgentId === params.ownerAgentId),
        prepareSecret: () => Effect.die(new Error("No fill in this step.")),
      },
      routines: {
        ...registryOptions.routines,
        runsTurn: (turnId) => turnId === "turn-bitwarden-routine",
      },
      emit: () => {},
      lateAnswerTarget: () => null,
      passwordVault: vault,
    });
    const list = async (turnId = "turn-bitwarden") => {
      const tabId = `bitwarden-tab-${vaultTabs.length + 1}`;
      vaultTabs.push({
        id: tabId,
        title: "Sign in",
        url: `${site}/login`,
        loading: false,
        ownerThreadId: THREAD,
        ownerAgentId: AGENT,
      });
      const result = await runCauseEffect(
        vaultRegistry.listVaultLogins({
          threadId: THREAD,
          turnId,
          callId: `call-${tabId}`,
          ownerAgentId: AGENT,
          namespace: "openbot_browser",
          tool: "list_logins",
          arguments: { tabId },
        }),
      );
      const content = result.contentItems[0];
      const text = content?.type === "inputText" ? content.text : "";
      const answer: {
        logins: Array<{ title: string }>;
        skipped?: Array<{ title: string; reason: string }>;
        next?: string;
      } = JSON.parse(text);
      return {
        text,
        next: answer.next,
        logins: answer.logins.map(({ title }) => title),
        skipped: answer.skipped?.map(({ title }) => title),
        reasons: answer.skipped?.map(({ reason }) => reason) ?? [],
      };
    };
    try {
      await runCauseEffect(connector.connect("fixture-session-key"));
      items = [item("Usable", `${site}/login`, null)];
      const usable = await list();
      assert.deepEqual(usable.logins, ["Usable"]);
      assert.equal(usable.skipped, undefined, "a usable login came with a skipped field");
      assert.equal(usable.next, undefined);

      items = [
        item("Re-prompt", `${site}/login`, null, { reprompt: 1 }),
        item("Starts with", `${site}/login`, 2),
        item("Exact", `${site}/login`, 3),
        item("Expression", `${site}/login`, 4),
        item("Plain http", "http://admin.example.test/login", null),
        item("Never", `${site}/login`, 5),
        item("Other site", "https://other.test/login", 2),
        item("Regex text", "^https://accounts\\.example\\.test/.*$", 4),
        item("Re-prompt exact", `${site}/login`, 3, { reprompt: 1 }),
        item("Host http elsewhere", "http://admin.example.test/login", 1),
        item("Deleted", `${site}/login`, 2, { deletedDate: "2026-12-01T00:00:00.000Z" }),
        item("Other folder", `${site}/login`, 2, { folderId: "elsewhere" }),
      ];
      const skipped = await list();
      assert.deepEqual(skipped.logins, []);
      assert.deepEqual(skipped.skipped, [
        "Re-prompt",
        "Starts with",
        "Exact",
        "Expression",
        "Plain http",
        "Re-prompt exact",
      ]);
      assert.match(skipped.reasons[5] ?? "", /re-prompt/u, "re-prompt was not the first reason");
      assert.match(skipped.reasons[0] ?? "", /re-prompt/u);
      assert.match(skipped.reasons[1] ?? "", /Match detection/u);
      assert.match(skipped.reasons[4] ?? "", /http:\/\//u);
      assert.match(skipped.next ?? "", /submit_secret without loginId/u);
      assert.doesNotMatch(skipped.next ?? "", /No saved login is for the site/u);
      for (const value of [VAULT_SECRET, username, "00000000-0000", "accounts.example.test/login"])
        assert(!skipped.text.includes(value), `the list_logins answer includes ${value}`);
      const routine = await list("turn-bitwarden-routine");
      assert.match(routine.next ?? "", /routine run/u);
      assert.match(routine.next ?? "", /Do not call submit_secret without loginId/u);
      assert.deepEqual(routine.skipped, skipped.skipped);
      for (const entry of items)
        assert.equal(
          await runCauseEffect(vault.secretFor(`bitwarden:${entry.id}`, site, "password")),
          null,
          `the skipped login ${entry.name} gave its password`,
        );

      items = [item("Usable", site, 0), item("Exact", `${site}/login`, 3)];
      const mixed = await list();
      assert.deepEqual(mixed.logins, ["Usable"]);
      assert.deepEqual(mixed.skipped, ["Exact"]);
      assert.equal(mixed.next, undefined, "a usable login came with the skipped-login text");

      const twoWebsites = item("Two websites", site, null);
      twoWebsites.login.uris = [
        { uri: `${site}/login`, match: 3 },
        { uri: site, match: null },
      ];
      items = [twoWebsites];
      const either = await list();
      assert.deepEqual(either.logins, ["Two websites"]);
      assert.equal(either.skipped, undefined, "a usable login was also reported as skipped");

      items = [item("Other site", "https://other.test/login", 2)];
      const elsewhere = await list();
      assert.equal(elsewhere.skipped, undefined);
      assert.match(elsewhere.next ?? "", /No saved login is for the site/u);
      return { usable, skipped, routine, mixed, either, elsewhere };
    } finally {
      await runCauseEffect(connector.disconnect());
    }
  });

  await step("1Password is read again after a miss, and a skipped entry gets its reason (#38711)", async () => {
    const site = "https://www.shop.example";
    const username = "shop-user@example.test";
    type Behavior = "AnywhereOnWebsite" | "ExactDomain" | "Never";
    const item = (
      title: string,
      url: string,
      autofillBehavior: Behavior = "AnywhereOnWebsite",
      category = "Login",
    ) => ({
      id: `id-${title}`,
      title,
      category,
      websites: [{ url, autofillBehavior }],
    });
    let items = [item("Third site", "https://third.example")];
    let clock = 1_000_000;
    let vaultReads = 0;
    let refuseReads = false;
    const folder = await mkdtemp(join(tmpdir(), "openbot-onepassword-miss-"));
    const store = new OnePasswordConnectorStore(join(folder, "onepassword.json"), {
      encrypt: (value) => Buffer.from(value, "utf8").reverse(),
      decrypt: (value) => Buffer.from(value).reverse().toString("utf8"),
    });
    await runCauseEffect(store.write({ token: "ops_e2e-miss-token", accountId: null, connectedAt: 0 }));
    const connector = new OnePasswordConnectorService({
      store,
      hostName: "e2e-host",
      appVersion: "0.0.0",
      cliInstall: null,
      openExternal: async () => undefined,
      findCli: () => Effect.succeed([]),
      now: () => clock,
      createClient: async () => ({
        vaults: { list: async () => [{ id: "vault-1", title: "Shared with OpenBot" }] },
        items: {
          list: async () => {
            vaultReads += 1;
            if (refuseReads) throw new Error("rate limit exceeded");
            return items;
          },
          get: async (_vaultId, itemId) => ({
            websites: items.find(({ id }) => id === itemId)?.websites ?? [],
            fields: [
              { id: "username", fieldType: "Text", value: username },
              { id: "password", fieldType: "Concealed", value: VAULT_SECRET },
            ],
          }),
        },
      }),
    });
    let otherVaultFails = false;
    const otherVault: PasswordVault = {
      connected: () => true,
      loginsFor: () =>
        otherVaultFails ? Effect.fail(new PasswordVaultError({ cause: new Error("offline") })) : Effect.succeed([]),
      secretFor: () => Effect.succeed(null),
    };
    const vault = passwordVaultRouter([
      { prefix: "", name: "1Password", vault: connector },
      { prefix: "bitwarden:", name: "Bitwarden", vault: otherVault },
    ]);
    const shopTabs: BrowserTab[] = [];
    const shopRegistry = new AttentionRegistry({
      ...registryOptions,
      browser: { ...registryOptions.browser, listTabs: () => shopTabs, toolCanUseTab: () => true },
      routines: { ...registryOptions.routines, runsTurn: (turn) => turn === "turn-shop-routine" },
      passwordVault: vault,
    });
    const list = async (url = `${site}/login`, turnId = "turn-shop") => {
      const tabId = `shop-tab-${shopTabs.length + 1}`;
      shopTabs.push({ id: tabId, title: "Shop", url, loading: false, ownerThreadId: THREAD, ownerAgentId: AGENT });
      const listed = await runCauseEffect(
        shopRegistry.listVaultLogins({
          threadId: THREAD,
          ownerAgentId: AGENT,
          turnId,
          callId: `call-${tabId}`,
          namespace: "openbot_browser",
          tool: "list_logins",
          arguments: { tabId },
        }),
      );
      const text = listed.contentItems?.find((content) => content.type === "inputText")?.text ?? "";
      const answer: {
        logins: Array<{ title: string }>;
        skipped?: Array<{ title: string; reason: string }>;
        unreadable?: string[];
        checked?: string[];
        next?: string;
      } = JSON.parse(text);
      return {
        text,
        logins: answer.logins.map(({ title }) => title),
        skipped: answer.skipped ?? [],
        unreadable: answer.unreadable,
        checked: answer.checked,
        next: answer.next ?? "",
        vaultReads,
      };
    };
    try {
      const miss = await list();
      assert.deepEqual(miss.logins, []);
      assert.equal(miss.unreadable, undefined);
      assert.deepEqual(miss.checked, ["1Password", "Bitwarden"]);
      assert.equal(miss.vaultReads, 1, "a fresh list was read again");

      items = [...items, item("Shop", "https://shop.example")];
      clock += 29_000;
      const early = await list();
      assert.deepEqual(early.logins, []);
      assert.equal(early.vaultReads, 1, "a list younger than 30 seconds was read again");
      assert.doesNotMatch(early.next, /could not read 1Password/u);

      clock += 2_000;
      assert.deepEqual((await list("https://third.example/")).logins, ["Third site"]);
      assert.equal(vaultReads, 1, "a lookup that found a login read the vault again");
      const [added, addedToo] = await Promise.all([list(), list()]);
      assert.deepEqual(added.logins, ["Shop"], "a login that was just shared is missing after 30 seconds");
      assert.deepEqual(addedToo.logins, ["Shop"], "a second lookup at the same time did not wait for the new read");
      assert.equal(vaultReads, 2, "two lookups at the same time read the vault twice");
      assert.equal(added.next, "");

      refuseReads = true;
      clock += 31_000;
      const [refused, second] = await Promise.all([list("https://empty.example/"), list("https://empty.example/")]);
      assert.equal(vaultReads, 3, "two lookups at the same time read the vault twice");
      for (const answer of [refused, second]) {
        assert.deepEqual(answer.logins, []);
        assert.match(answer.next, /could not read 1Password again/u, "a failed new read looked like a sure miss");
        assert.match(answer.next, /changed a short time ago can be missing. Tell the user this first/u);
        assert.match(answer.next, /Do not say that the login does not exist/u);
        assert.doesNotMatch(
          answer.next,
          /No saved login is for the site|tell them what to check/u,
          "a failed new read came with the advice for a sure miss",
        );
        assert.deepEqual(answer.unreadable, ["1Password"]);
        assert.deepEqual(answer.checked, ["Bitwarden"], "1Password was reported as read after a failed new read");
      }
      clock += 5_000;
      const throttled = await list("https://empty.example/");
      assert.equal(throttled.vaultReads, 3, "a failed read was tried again within 30 seconds");
      assert.match(throttled.next, /could not read 1Password again/u);
      assert.deepEqual(
        (await list("https://third.example/")).logins,
        ["Third site"],
        "a failed new read lost the list",
      );
      clock += 31_000;
      refuseReads = false;

      items = [
        item("Plain http", "http://shop.example"),
        item("Exact host", "https://shop.example", "ExactDomain"),
        item("Never fill", site, "Never"),
        item("Wildcard", "https://*.shop.example"),
        item("Two addresses", "https://shop.example, https://app.shop.example"),
        item("Password item", site, "AnywhereOnWebsite", "Password"),
        item("Other site", "http://private-other.example"),
        item("Other password", "https://private-other.example", "AnywhereOnWebsite", "Password"),
      ];
      const skipped = await list();
      assert.deepEqual(skipped.logins, []);
      assert.equal(skipped.unreadable, undefined);
      const reasons = new Map(skipped.skipped.map(({ title, reason }) => [title, reason]));
      assert.deepEqual(
        [...reasons.keys()],
        ["Plain http", "Exact host", "Never fill", "Wildcard", "Two addresses", "Password item"],
        "the answer names an entry of another site, or misses one of this site",
      );
      assert.match(reasons.get("Plain http") ?? "", /http:\/\//u);
      assert.match(reasons.get("Exact host") ?? "", /Only fill on this exact host/u);
      assert.match(reasons.get("Never fill") ?? "", /Never fill on this website/u);
      assert.match(reasons.get("Wildcard") ?? "", /not one full web address/u);
      assert.match(reasons.get("Two addresses") ?? "", /not one full web address/u);
      assert.match(reasons.get("Password item") ?? "", /not of the type Login/u);
      assert.match(skipped.next, /1Password logins in skipped/u);
      assert.match(skipped.next, /do not ask them to change it/u);
      assert.doesNotMatch(skipped.next, /Bitwarden|Re-prompt/u, "a 1Password entry got the Bitwarden advice");
      for (const value of [VAULT_SECRET, username, "id-", "private-other", "shop.example"])
        assert(!skipped.text.includes(value), `the list_logins answer includes ${value}`);
      assert.equal(connector.status().loginCount, 6, "an item of another type changed the login count");
      for (const { id, title } of items)
        assert.equal(
          await runCauseEffect(vault.secretFor(id, site, "password")),
          null,
          `the skipped entry ${title} gave its password`,
        );

      const routine = await list(undefined, "turn-shop-routine");
      assert.match(routine.next, /This is a routine run.*1Password logins in skipped/u);
      assert.match(routine.next, /Do not call submit_secret without loginId/u);

      items = [item("Never fill", site, "Never")];
      clock += 31_000;
      const neverFill = await list();
      assert.match(neverFill.next, /do not ask them to change it/u);
      assert.doesNotMatch(
        neverFill.next,
        /https:\/\/|type Login/u,
        "a Never fill entry got the advice for its address",
      );

      refuseReads = true;
      clock += 31_000;
      const refusedSkipped = await list();
      assert.deepEqual(refusedSkipped.unreadable, ["1Password"]);
      assert.deepEqual(refusedSkipped.checked, ["Bitwarden"], "a manager that OpenBot read is not in checked");
      assert.deepEqual(
        refusedSkipped.skipped.map(({ title }) => title),
        ["Never fill"],
      );
      assert.match(refusedSkipped.next, /could not read 1Password again.*1Password logins in skipped/u);
      otherVaultFails = true;
      const bothFailed = await list("https://empty.example/");
      otherVaultFails = false;
      assert.deepEqual(
        bothFailed.unreadable,
        ["Bitwarden", "1Password"],
        "a second failed source hid the failed new read",
      );
      const refusedRoutine = await list("https://empty.example/", "turn-shop-routine");
      assert.deepEqual(refusedRoutine.unreadable, ["1Password"]);
      assert.match(refusedRoutine.next, /routine run.*could not read 1Password again.*say this in your report/u);
      assert.match(refusedRoutine.next, /Do not call submit_secret without loginId or request_takeover/u);
      assert.doesNotMatch(refusedRoutine.next, /type the password now|No saved login is for the site/u);
      refuseReads = false;

      clock += 31_000;
      items = [item("Usable", site), item("Never fill", site, "Never")];
      const mixed = await list();
      assert.deepEqual(mixed.logins, ["Usable"]);
      assert.equal(mixed.next, "", "a usable login came with the skipped-login text");
      return {
        miss,
        early,
        added,
        refused,
        throttled,
        skipped,
        routine,
        neverFill,
        refusedSkipped,
        refusedRoutine,
        mixed,
      };
    } finally {
      await runCauseEffect(connector.dispose());
      await rm(folder, { recursive: true, force: true });
    }
  });

  await step("an empty list_logins answer names the sources that OpenBot read (#18422)", async () => {
    const IDLE_LIMIT_MS = 8 * 60 * 60 * 1000;
    const savedLogin = (site: string) => ({
      id: "00000000-0000-0000-0000-000000000422",
      name: "Saved login",
      type: 1,
      folderId: "shared",
      reprompt: 0,
      login: { username: "saved-user@example.test", password: VAULT_SECRET, uris: [{ uri: site, match: null }] },
    });
    let items = [savedLogin("https://other.test")];
    const newBitwarden = () =>
      new BitwardenConnectorService({
        findCli: () => Effect.succeed({ executable: "/fixture/bw" }),
        runCli: async (_executable, args) => {
          if (args[0] === "sync") return "Sync complete.";
          if (args[1] === "folders") return JSON.stringify([{ id: "shared", name: "Shared with OpenBot" }]);
          if (args[1] === "items") return JSON.stringify(items);
          throw new Error(`Unexpected bw call: ${args.join(" ")}`);
        },
      });
    const openBotVault: PasswordVault = {
      connected: () => false,
      loginsFor: () => Effect.succeed([]),
      secretFor: () => Effect.succeed(null),
    };
    const list = async (bitwarden: BitwardenConnectorService, turnId = "turn-checked") => {
      const checkedRegistry = new AttentionRegistry({
        ...registryOptions,
        routines: { ...registryOptions.routines, runsTurn: (turn) => turn === "turn-checked-routine" },
        passwordVault: passwordVaultRouter([
          { prefix: "bitwarden:", name: "Bitwarden", vault: bitwarden },
          { prefix: "openbot:", name: "the OpenBot Vault", vault: openBotVault },
        ]),
      });
      const listed = await runCauseEffect(
        checkedRegistry.listVaultLogins({
          threadId: THREAD,
          ownerAgentId: AGENT,
          turnId,
          callId: "list",
          namespace: "openbot_browser",
          tool: "list_logins",
          arguments: { tabId: TAB },
        }),
      );
      const text = listed.contentItems?.find((item) => item.type === "inputText")?.text ?? "";
      const answer: { connected: boolean; logins: unknown[]; checked?: string[]; next?: string } = JSON.parse(text);
      return answer;
    };
    const bitwarden = newBitwarden();
    const restarted = newBitwarden();
    const realSetTimeout = globalThis.setTimeout;
    let reachIdleLimit: (() => void) | undefined;
    globalThis.setTimeout = Object.assign((...[callback, delay, ...rest]: Parameters<typeof setTimeout>) => {
      if (delay === IDLE_LIMIT_MS) reachIdleLimit = () => callback();
      return realSetTimeout(callback, delay, ...rest);
    }, realSetTimeout);
    try {
      await runCauseEffect(bitwarden.connect("fixture-session-key"));
      const noMatch = await list(bitwarden);
      assert.deepEqual(noMatch.logins, []);
      assert.deepEqual(noMatch.checked, ["Bitwarden", "the OpenBot Vault"]);

      items = [savedLogin(tabs.find((tab) => tab.id === TAB)?.url ?? "")];
      const found = await list(bitwarden);
      assert.equal(found.logins.length, 1);
      assert.deepEqual(Object.keys(found), ["connected", "logins"], "an answer with a login changed");

      assert(reachIdleLimit, "the Bitwarden session has no idle limit");
      reachIdleLimit();
      assert.equal(bitwarden.connected(), false);
      const dropped = await list(bitwarden);
      assert.deepEqual(dropped.logins, []);
      assert.deepEqual(dropped.checked, ["the OpenBot Vault"], "a dropped Bitwarden was reported as read");
      const next = dropped.next ?? "";
      assert(
        next.indexOf("it is not connected now") >= 0 &&
          next.indexOf("it is not connected now") < next.indexOf("tell them what to check"),
        "the advice to check the login came before the connection",
      );
      assert.match(next, /suggest_marketplace_app/u);
      assert.match(next, /saved or shared, but not where[^.]*do not call request_vault_item or submit_secret/u);
      assert.match(next, /did not say that a login is saved, continue as for a site with no saved login/u);

      const afterRestart = await list(restarted);
      assert.deepEqual(afterRestart, dropped, "a restart gave another answer than a dropped session");

      const routine = await list(bitwarden, "turn-checked-routine");
      assert.deepEqual(routine.checked, ["the OpenBot Vault"]);
      assert.match(routine.next ?? "", /say in your report/u);
      assert.doesNotMatch(routine.next ?? "", /suggest_marketplace_app/u);
      assert.doesNotMatch(routine.next ?? "", /continue as for a site/u, "a routine run got the advice for a user");
      return { noMatch, found, dropped, routine };
    } finally {
      globalThis.setTimeout = realSetTimeout;
      await runCauseEffect(bitwarden.dispose());
      await runCauseEffect(restarted.dispose());
    }
  });

  await step("an untried security check asks for approval before a takeover", async () => {
    const approved: string[] = [];
    let checkHost: string | undefined = "shop.example.test";
    let routineRun = false;
    const checks = new AttentionRegistry({
      ...registryOptions,
      browser: { ...registryOptions.browser, untriedCheckHost: () => checkHost },
      routines: { ...registryOptions.routines, runsTurn: () => routineRun },
      approvalAutomation: { ...NO_APPROVAL_AUTOMATION, autoApproves: () => true },
      securityChecks: {
        needed: (_agentId, hostname) => !approved.includes(hostname),
        approve: (_agentId, hostname) => approved.push(hostname),
      },
    });
    const card = async () => {
      let open = checks.runtimeAttention().pendingApprovals[0];
      while (!open) {
        await new Promise((done) => setImmediate(done));
        open = checks.runtimeAttention().pendingApprovals[0];
      }
      return open;
    };
    const takeovers = () => checks.runtimeAttention().pendingBrowserTakeovers.length;
    const decide = (requestId: RequestId, decision: "accept" | "decline") =>
      runCauseEffect(checks.respondToApproval({ requestId, decision }));
    const takeoverOpens = async (turnId: string) => {
      const waiting = callOn(checks, "request_takeover", turnId);
      while (takeovers() === 0) await new Promise((done) => setImmediate(done));
      const open = checks.runtimeAttention();
      assert.equal(open.pendingApprovals.length, 0, "a takeover showed the approval card again");
      const requestId = open.pendingBrowserTakeovers[0]?.requestId;
      assert(requestId !== undefined);
      await runCauseEffect(checks.respondToBrowserTakeover({ requestId, decision: "cancel" }));
      return answerOf(await waiting);
    };

    const refused = callOn(checks, "request_takeover", "check-turn-1");
    const refusedCard = await card();
    assert.match(refusedCard.reason ?? "", /shop\.example\.test/u);
    await decide(refusedCard.requestId, "decline");
    const declined = answerOf(await refused);
    assert.match(declined.next ?? "", /Do not try it yourself/u);
    assert.deepEqual(approved, []);
    await takeoverOpens("check-turn-1");

    const late = answerOf(await callOn(checks, "request_takeover", "check-turn-2", DEADLINE_MS));
    assert.equal(late.status, "waiting");
    const lateCard = await card();
    const again = callOn(checks, "request_takeover", "check-turn-2", USER_ANSWER_LIMIT_MS * 10);
    await new Promise((done) => setImmediate(done));
    assert.equal(checks.runtimeAttention().pendingApprovals.length, 1, "the second call showed a second card");
    await decide(lateCard.requestId, "accept");
    const allowed = answerOf(await again);
    assert.match(allowed.next ?? "", /The user allows you/u);
    assert.deepEqual(approved, ["shop.example.test"]);
    assert.equal(takeovers(), 0, "an approval started a takeover");
    await takeoverOpens("check-turn-3");

    checkHost = "other.example.test";
    routineRun = true;
    await takeoverOpens("check-turn-4");
    routineRun = false;
    checkHost = undefined;
    await takeoverOpens("check-turn-5");
    assert.deepEqual(approved, ["shop.example.test"]);
    return { declined, late, allowed };
  });

  await writeFile(
    resolve(OUT, "report.json"),
    `${JSON.stringify({ ok: true, steps, browserLog, limitedLog, releasedAnswers }, null, 2)}\n`,
  );
  process.stdout.write(`browser-takeover-deadline-e2e: ${steps.length} steps passed\n`);
} catch (error) {
  await writeFile(
    resolve(OUT, "report.json"),
    `${JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error), steps }, null, 2)}\n`,
  );
  process.stderr.write(
    `browser-takeover-deadline-e2e failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
}
