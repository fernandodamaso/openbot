import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ConversationSnapshot } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { AttentionRegistry } from "../src/backend/agent/attention-registry";
import { promptQuestions } from "../src/backend/agent/prompts";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { type AppServerRequest, PROVIDER_STOPPED_WAITING } from "../src/backend/protocol";
import { abortOf, nextRequest, startCustomAgents, turnEnd, within } from "./provider-fakes/custom-agents";
import { idleAttentionOptions, installFakeAgent, readJsonl, startThread, stopClients } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-permission-question-e2e");

type Mode =
  | "pick first"
  | "pick cancel"
  | "dismiss"
  | "typed answer"
  | "typed choice"
  | "typed in a channel"
  | "provider cancel"
  | "permission"
  | "many choices"
  | "no question";

interface LogEntry {
  event: string;
  text?: string;
  outcome?: string;
}

interface Case {
  method: string;
  header: string | null;
  question: string | null;
  labels: string[];
  detail: string | null;
  aborted: boolean;
  abortReason: string | null;
  agentOutcome: string | undefined;
  sentToAgent: string[];
  refusal: string | null;
}

interface FormCase {
  action: string | undefined;
  content: DynamicRecord | null | undefined;
  sentToAgent: string[];
  refusal: string | null;
  card: unknown;
}

interface Report {
  passed: boolean;
  cases: Partial<Record<Mode, Case>>;
  appForms: Record<string, FormCase>;
  failure?: string;
}

const root = await mkdtemp(join(tmpdir(), "openbot-acp-permission-question-e2e-"));
const report: Report = { passed: false, cases: {}, appForms: {} };
const clients: AgentClient[] = [];
const sentToAgent: string[] = [];
let agentThreadTakesMessages = true;
const snapshot: ConversationSnapshot = {
  agentId: "agent-1",
  threadId: "agent-thread",
  activeTurnId: null,
  revision: 0,
  messages: [],
};
const registry = new AttentionRegistry({
  ...idleAttentionOptions,
  emit: () => {},
  conversation: {
    agentForThread: () => "agent-1",
    publicThreadId: () => "agent-thread",
    ensureSnapshot: () => snapshot,
    emitConversation: () => {
      snapshot.revision += 1;
    },
  },
  lateAnswerTarget: () => (agentThreadTakesMessages ? {} : null),
  sendLateAnswer: (_agentId, _target, text) => {
    sentToAgent.push(text);
  },
});
const ANSWERED_IN_APP: ReadonlySet<Mode> = new Set(["typed answer", "typed choice", "typed in a channel"]);

function typedAnswer(mode: Mode): string[] {
  return mode === "typed choice" ? [" cancel "] : ["Make it shorter first"];
}

async function answerInApp(requestId: AppServerRequest["id"], answer: string[]): Promise<string | null> {
  try {
    await runCauseEffect(registry.respondToPrompt({ requestId, answers: { "question-0": answer } }));
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function opensCard(method: string): boolean {
  return method.endsWith("/requestApproval") || method === "item/tool/requestUserInput";
}

function answerOf(mode: Mode): DynamicRecord {
  if (mode === "pick first") return { answers: { "question-0": { answers: ["Yes, auto-accept edits"] } } };
  if (mode === "pick cancel") return { answers: { "question-0": { answers: ["Cancel"] } } };
  if (mode === "many choices") return { answers: { "question-0": { answers: ["White"] } } };
  if (mode === "permission" || mode === "no question") return { decision: "decline" };
  return { answers: {} };
}

async function runCase(client: AgentClient, thread: string, flags: string, log: string, mode: Mode): Promise<Case> {
  const card = nextRequest(client, opensCard);
  const ended = turnEnd(client, thread);
  await runCauseEffect(
    client.request(
      "turn/start",
      { threadId: thread, input: [{ type: "text", text: mode, text_elements: [] }] },
      (value) => value,
    ),
  );
  const request = await within(card, `the ${mode} card`);
  const [question] = promptQuestions(request.params);
  let abortReason: string | null = null;
  let refusal: string | null = null;
  const sentBefore = sentToAgent.length;
  if (ANSWERED_IN_APP.has(mode)) {
    registry.surfacePrompt(client, request);
    agentThreadTakesMessages = mode !== "typed in a channel";
    refusal = await answerInApp(request.id, typedAnswer(mode));
    if (refusal) assert.equal(await answerInApp(request.id, ["Cancel"]), null, "A refused card must stay open.");
  } else if (mode === "provider cancel") {
    await writeFile(join(flags, mode), "");
    abortReason = await within(abortOf(request.signal), `the ${mode} card to close`);
  } else {
    client.respond(request.id, answerOf(mode));
  }
  await within(ended, `the ${mode} turn`);
  const entries = await readJsonl<LogEntry>(log);
  return {
    method: request.method,
    header: request.method === "item/tool/requestUserInput" ? (question?.header ?? null) : null,
    question: request.method === "item/tool/requestUserInput" ? (question?.question ?? null) : null,
    labels: question?.options?.map((option) => option.label) ?? [],
    detail: request.method === "item/tool/requestUserInput" ? (question?.detail ?? null) : null,
    aborted: request.signal?.aborted === true,
    abortReason,
    agentOutcome: entries.find((entry) => entry.event === "outcome" && entry.text === mode)?.outcome,
    sentToAgent: sentToAgent.slice(sentBefore),
    refusal,
  };
}

const APPROVAL_FIELD: DynamicRecord = {
  type: "string",
  title: "Allow OpenBot to use delete_event?",
  enum: ["ALLOW_ONCE", "ALLOW_TOOL_ALWAYS", "DENY_ONCE"],
  enumNames: ["Allow once", "Always allow this tool", "Don't allow"],
};

async function answerAppForm(
  name: string,
  answers: Record<string, string[]>,
  { fields = {}, takesMessages = true }: { fields?: DynamicRecord; takesMessages?: boolean } = {},
): Promise<FormCase> {
  agentThreadTakesMessages = takesMessages;
  const sentBefore = sentToAgent.length;
  const closed = new AbortController();
  const answered = runCauseEffect(
    registry.awaitMcpApproval(
      {
        provider: "opencode",
        threadId: "agent-thread",
        turnId: "app-form-turn",
        serverName: "Google Calendar",
        message: "Delete Team sync",
        requestedSchema: {
          type: "object",
          required: ["approval_choice"],
          properties: { approval_choice: APPROVAL_FIELD, ...fields },
        },
      },
      closed.signal,
    ),
  );
  const prompt = registry.pendingPrompts()[0];
  assert.ok(prompt, `The ${name} card must open.`);
  let refusal: string | null = null;
  try {
    await runCauseEffect(registry.respondToPrompt({ requestId: prompt.requestId, answers }));
  } catch (error) {
    refusal = error instanceof Error ? error.message : String(error);
    assert.equal(registry.pendingPrompts().length, 1, "A refused app form must stay open.");
    closed.abort();
  }
  const answer = await within(answered, `the ${name} answer`);
  const result = {
    action: answer?.action,
    content: answer?.content,
    sentToAgent: sentToAgent.slice(sentBefore),
    refusal,
    card: snapshot.messages.at(-1)?.questionPrompt?.resolution,
  };
  report.appForms[name] = result;
  return result;
}

try {
  const executable = join(root, "bin", "cmd");
  const workspace = join(root, "workspace");
  const flags = join(root, "flags");
  const log = join(root, "agent.jsonl");
  await mkdir(workspace);
  await mkdir(flags);
  await installFakeAgent(executable, "permission-question");

  const client = await startCustomAgents(root, [
    {
      id: "fakecmd",
      name: "Fake Command Code",
      command: executable,
      args: ["acp"],
      env: [
        { name: "FAKE_LOG", value: log },
        { name: "FAKE_FLAGS", value: flags },
      ],
      usagePrompt: null,
    },
  ]);
  clients.push(client);
  const thread = await startThread(client, { model: "fakecmd/fake", cwd: workspace });

  const first = await runCase(client, thread, flags, log, "pick first");
  assert.equal(first.method, "item/tool/requestUserInput", "A question must not use the approval card.");
  assert.equal(first.header, "Exit Plan");
  assert.equal(first.question, "Exit plan mode and begin implementation?");
  assert.deepEqual(first.labels, ["Yes, auto-accept edits", "Cancel"]);
  assert.equal(first.agentOutcome, "option_0");
  report.cases["pick first"] = first;

  const cancelPicked = await runCase(client, thread, flags, log, "pick cancel");
  assert.equal(cancelPicked.method, "item/tool/requestUserInput");
  assert.equal(cancelPicked.agentOutcome, "option_1", "The agent must get the choice that the user selected.");
  report.cases["pick cancel"] = cancelPicked;

  const dismissed = await runCase(client, thread, flags, log, "dismiss");
  assert.equal(dismissed.agentOutcome, "cancelled", "A dismissed question must not select an option.");
  report.cases.dismiss = dismissed;

  const typed = await runCase(client, thread, flags, log, "typed answer");
  assert.equal(typed.agentOutcome, "cancelled", "A typed answer that is no option must not select an option.");
  assert.equal(typed.refusal, null);
  assert.equal(typed.sentToAgent.length, 1, "A typed answer that is no option must reach the agent as a message.");
  assert.ok(typed.sentToAgent[0]?.includes("Make it shorter first"));
  assert.ok(typed.sentToAgent[0]?.includes("Exit plan mode and begin implementation?"));
  report.cases["typed answer"] = typed;

  const typedChoice = await runCase(client, thread, flags, log, "typed choice");
  assert.equal(typedChoice.agentOutcome, "option_1", "A typed answer that names a choice must select it.");
  assert.deepEqual(typedChoice.sentToAgent, [], "A typed choice must not also send a message.");
  report.cases["typed choice"] = typedChoice;

  const channel = await runCase(client, thread, flags, log, "typed in a channel");
  assert.equal(
    channel.refusal,
    sourceText("error.backend.promptChoiceOnly"),
    "Text with no way to the agent is refused.",
  );
  assert.deepEqual(channel.sentToAgent, []);
  assert.equal(channel.agentOutcome, "option_1", "The choice after the refusal must reach the agent.");
  report.cases["typed in a channel"] = channel;

  const many = await runCase(client, thread, flags, log, "many choices");
  assert.equal(many.method, "item/tool/requestUserInput");
  assert.deepEqual(many.labels, ["Red", "Green", "Blue", "Green (2)", "Green (2) (2)"]);
  assert.ok(many.detail?.includes("White"), "A choice past the card limit must be named in the detail.");
  assert.equal(many.agentOutcome, "option_5", "A typed choice past the card limit must select it.");
  report.cases["many choices"] = many;

  const noQuestion = await runCase(client, thread, flags, log, "no question");
  assert.equal(
    noQuestion.method,
    "item/permissions/requestApproval",
    "A request with no question keeps the approval card.",
  );
  assert.equal(noQuestion.agentOutcome, "cancelled");
  report.cases["no question"] = noQuestion;

  const providerCancel = await runCase(client, thread, flags, log, "provider cancel");
  assert.equal(providerCancel.abortReason, PROVIDER_STOPPED_WAITING, "A cancelled request must close its card.");
  assert.equal(providerCancel.agentOutcome, "cancelled");
  report.cases["provider cancel"] = providerCancel;

  const permission = await runCase(client, thread, flags, log, "permission");
  assert.equal(permission.method, "item/permissions/requestApproval", "A tool permission keeps the approval card.");
  assert.equal(permission.agentOutcome, "reject_once");
  report.cases.permission = permission;

  const typedLabel = await answerAppForm("typed choice", { approval_choice: [" allow ONCE "] });
  assert.equal(typedLabel.action, "accept");
  assert.deepEqual(typedLabel.content, { approval_choice: "ALLOW_ONCE" }, "A typed label must select its choice.");
  assert.deepEqual(typedLabel.sentToAgent, []);

  const rawValue = await answerAppForm("raw choice value", { approval_choice: ["ALLOW_TOOL_ALWAYS"] });
  assert.deepEqual(rawValue.content, { approval_choice: "ALLOW_TOOL_ALWAYS" }, "The form's own value must stay valid.");

  const typedText = await answerAppForm("typed text", { approval_choice: ["yes, I approve"] });
  assert.equal(typedText.action, "cancel", "Text that is no choice must approve and decline nothing.");
  assert.deepEqual(typedText.sentToAgent, ["> Delete Team sync\n\nyes, I approve"]);
  assert.deepEqual(typedText.card, { status: "cancelled", closedBy: "message" });

  const inChannel = await answerAppForm(
    "typed in a channel",
    { approval_choice: ["yes, I approve"] },
    { takesMessages: false },
  );
  assert.equal(inChannel.refusal, sourceText("error.backend.promptChoiceOnly"));
  assert.deepEqual(inChannel.sentToAgent, []);

  const skippedForm = await answerAppForm("skipped", { approval_choice: [] });
  assert.equal(skippedForm.action, "decline", "Skip must not approve.");
  assert.deepEqual(skippedForm.sentToAgent, []);

  const mixed = await answerAppForm(
    "typed text beside a password",
    { approval_choice: ["wait"], password: ["e2e-password"], note: ["later"] },
    { fields: { password: { type: "string", format: "password" }, note: { type: "string", title: "Note" } } },
  );
  assert.equal(mixed.action, "cancel");
  assert.equal(mixed.sentToAgent.length, 1);
  assert.equal(mixed.sentToAgent[0]?.includes("e2e-password"), false, "A private answer must not go to the agent.");

  const secretTitle = { approval_choice: { ...APPROVAL_FIELD, title: "Allow OpenBot to use reset_password?" } };
  const secretLabel = await answerAppForm(
    "typed choice, title with a secret word",
    { approval_choice: ["allow once"] },
    { fields: secretTitle },
  );
  assert.deepEqual(secretLabel.content, { approval_choice: "ALLOW_ONCE" });
  const secretText = await answerAppForm(
    "typed text, title with a secret word",
    { approval_choice: ["e2e-private"] },
    { fields: secretTitle },
  );
  assert.equal(secretText.refusal, sourceText("error.backend.promptChoiceOnly"), "Private text keeps the form open.");
  assert.deepEqual(secretText.sentToAgent, []);

  const freeText = await answerAppForm(
    "free text field",
    { approval_choice: ["Allow once"], note: ["any text"], notify: ["No"] },
    { fields: { note: { type: "string", title: "Note" }, notify: { type: "boolean", title: "Notify guests" } } },
  );
  assert.deepEqual(freeText.content, { approval_choice: "ALLOW_ONCE", note: "any text", notify: false });

  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await stopClients(clients);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
if (!report.passed) process.exitCode = 1;
