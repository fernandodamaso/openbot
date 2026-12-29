import {
  type AgentEvent,
  agentPermissionLevel,
  agentPermissionUpdate,
  type ConversationSnapshot,
  type RespondToApprovalInput,
} from "@openbot/contracts/ipc";
import { APPROVAL_REQUEST_SCOPE_CAPABILITY } from "@openbot/contracts/team-protocol/approval-request-scope-v1";
import { withWholePromptText } from "@openbot/team-client/runtime-attention";
import { classifyFailure } from "@openbot/telemetry";
import type { AgentMessage } from "@openbot/ui/data";
import { currentText } from "@openbot/ui/text";
import { createEffect, createMemo, createProjection, createSignal } from "solid-js";
import { actionToast } from "../../action-toast";
import { findPromptMessage, toAgentMessage } from "../../app-message-projection";
import type { createRemoteAgentAdmin } from "../agents/remote-agent-admin";
import type { PromptAnswer } from "../conversation/conversation-types";
import { createProjectedAgentMessages } from "../conversation/projected-agent-messages";
import { withoutMessagePreviewUrls } from "./web-agent-threads";
import type { WebWorkspace } from "./web-client-context";

type PromptEvent = Extract<AgentEvent, { type: "prompt" }>;

function showAnswerFailure(cause: unknown): void {
  const { t, errorMessage } = currentText();
  const tryAgain = t("uiBlock.error.answerFailed");
  const reason = errorMessage(cause, tryAgain);
  const report = { operation: "turn", source: "action", cause_code: classifyFailure(cause) } as const;
  if (reason === tryAgain) actionToast.error(tryAgain, { report });
  else actionToast.error(t("app.errorStatus.answer"), { description: reason, report });
}

export function createWebConversationView(options: {
  workspace: Pick<WebWorkspace, "state" | "selected" | "conversation" | "answer" | "approve">;
  remoteAgentAdmin: Pick<ReturnType<typeof createRemoteAgentAdmin>, "settings" | "update">;
  hidden: () => boolean;
  thread: () => ConversationSnapshot | null | undefined;
}) {
  const { workspace, remoteAgentAdmin } = options;
  const approvals = createMemo(() =>
    workspace.state.approvals.filter(
      (item) => item.agentId === workspace.state.selectedId && item.threadId === workspace.selected()?.threadId,
    ),
  );
  const approval = createMemo(() => approvals()[0]);
  const approvalsComplete = () => workspace.state.approvalsComplete;
  const alwaysAllowApproval = createMemo(() => {
    const agent = workspace.selected();
    const item = approval();
    const settings = remoteAgentAdmin.settings();
    if (!agent || !item || !settings || agentPermissionLevel(settings) !== "ask") return undefined;
    return async () => {
      await workspace.approve({ requestId: item.requestId, decision: "accept" });
      await remoteAgentAdmin.update(agentPermissionUpdate(agent.id, "full"));
      return true;
    };
  });
  const allowForRequestApproval = createMemo(() => {
    const item = approval();
    if (!item || !workspace.state.capabilities.includes(APPROVAL_REQUEST_SCOPE_CAPABILITY)) return undefined;
    return async () => {
      await workspace.approve({ requestId: item.requestId, decision: "accept", scope: "request" });
      return true;
    };
  });
  const [answeredPrompt, setAnsweredPrompt] = createSignal<{ prompt: PromptEvent; presented: boolean }>();
  const isAnswered = (turnId: string, requestId: string | number) => {
    const answered = answeredPrompt()?.prompt;
    return answered?.turnId === turnId && String(answered.requestId) === String(requestId);
  };
  createEffect(
    () => ({ agentId: workspace.state.selectedId, hidden: options.hidden() }),
    () => setAnsweredPrompt(undefined),
  );
  const promptPage = () => {
    const thread = options.thread();
    return thread === undefined ? workspace.conversation()?.page : thread;
  };
  const prompt = createMemo<PromptEvent | undefined>(() => {
    if (workspace.state.otherTab) return;
    const page = promptPage();
    if (!page?.threadId) return;
    const pending = workspace.state.prompts.findLast(
      (item) =>
        item.agentId === page.agentId && item.threadId === page.threadId && !isAnswered(item.turnId, item.requestId),
    );
    if (pending) {
      const saved = findPromptMessage(page.messages, pending);
      return withWholePromptText(pending, saved?.questionPrompt?.questions);
    }
    const answered = answeredPrompt();
    if (
      answered &&
      !answered.presented &&
      answered.prompt.agentId === page.agentId &&
      answered.prompt.threadId === page.threadId
    )
      return answered.prompt;
    if (workspace.state.status !== "online" && workspace.state.recovery?.phase === "suspended") return;
    const activeTurnId = page.activeTurnId;
    const message = page.messages.findLast(
      (item) =>
        item.turnId === activeTurnId &&
        item.questionPrompt &&
        !item.questionPrompt.resolution &&
        !(activeTurnId && isAnswered(activeTurnId, item.questionPrompt.requestId)),
    );
    if (!message?.questionPrompt || !page.activeTurnId) return;
    return {
      type: "prompt",
      agentId: page.agentId,
      threadId: page.threadId,
      turnId: page.activeTurnId,
      requestId: message.questionPrompt.requestId,
      questions: message.questionPrompt.questions,
    };
  });
  const storedMessages = () => workspace.conversation()?.page?.messages ?? [];
  const convertedMessages = createProjectedAgentMessages(
    storedMessages,
    () => workspace.state.selectedId ?? undefined,
    () => withoutMessagePreviewUrls,
  );
  const messages = createProjection<AgentMessage[]>(() => convertedMessages(), [], { key: "id" });
  const promptUiBlock = createMemo(() => {
    const current = prompt();
    return current && findPromptMessage(promptPage()?.messages, current)?.uiBlock;
  });
  const messageReferences = createMemo(() => {
    const page = workspace.conversation()?.page;
    if (!page) return {};
    return Object.fromEntries(
      Object.entries(page.references).map(([id, reference]) => [
        id,
        withoutMessagePreviewUrls(toAgentMessage(reference, page.agentId)),
      ]),
    );
  });
  const missingMessageReferences = () => workspace.conversation()?.missingReferences;
  const answerPrompt: PromptAnswer = async (answers, callbacks) => {
    const current = prompt();
    if (!current) return false;
    const submission = { prompt: current, presented: false };
    setAnsweredPrompt(submission);
    try {
      await workspace.answer({ answers, requestId: current.requestId });
      return true;
    } catch (cause) {
      setAnsweredPrompt((active) => (active?.prompt === current ? undefined : active));
      const report = callbacks?.onError ?? showAnswerFailure;
      report(cause);
      return false;
    }
  };
  function presentPromptResolution(turnId: string, requestId: string | number): void {
    const answered = answeredPrompt();
    if (answered && isAnswered(turnId, requestId)) setAnsweredPrompt({ ...answered, presented: true });
  }
  async function respondToApproval(decision: RespondToApprovalInput["decision"]): Promise<boolean> {
    const item = approval();
    if (!item) return false;
    await workspace.approve({ requestId: item.requestId, decision });
    return true;
  }
  function reset(): void {
    setAnsweredPrompt(undefined);
  }
  return {
    approval,
    approvals,
    approvalsComplete,
    alwaysAllowApproval,
    allowForRequestApproval,
    prompt,
    promptUiBlock,
    messages,
    messageReferences,
    missingMessageReferences,
    answerPrompt,
    presentPromptResolution,
    respondToApproval,
    reset,
  };
}
