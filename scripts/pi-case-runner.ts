import type { AgentService } from "../src/backend/agent-service";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { OpenBotDatabase } from "../src/backend/openbot-database";
import { waitForProvider } from "./provider-fakes/host";
import { isIdle } from "./wait-for";

export interface PiCaseResult {
  status: string | null;
  runs: number;
  errors: string[];
  lastAnswer: string | null;
  steps: (string | undefined)[];
}

export function createPiCases(options: {
  agents: AgentService;
  database: OpenBotDatabase;
  agentId: string;
  threadId: string;
  prompts: () => string[];
  report: { cases: Record<string, PiCaseResult>; failures: string[] };
  afterSend?: (text: string) => Promise<void>;
}) {
  const { agents, database, agentId, threadId, prompts, report } = options;
  const errors: string[] = [];
  agents.on("event", (event) => {
    if (event.type === "error" && event.agentId === agentId) errors.push(event.message);
  });

  const runCase = async (text: string): Promise<PiCaseResult> => {
    const errorsBefore = errors.length;
    await runCauseEffect(agents.sendMessage({ agentId, text }));
    await options.afterSend?.(text);
    const delivery = await waitForProvider(`the message "${text}" to settle`, () => {
      const found = agents.listQueue(agentId).deliveries.find((item) => item.text === text);
      return found &&
        ["completed", "failed", "interrupted", "cancelled"].includes(found.status) &&
        isIdle(agents, agentId)
        ? found
        : null;
    });
    const shown = database.readConversationPage(agentId, threadId, { type: "latest" }, 200).messages;
    const turn = shown.slice(shown.findLastIndex((message) => message.author === "user" && message.text === text) + 1);
    const turnId = turn.find((message) => message.turnId)?.turnId;
    const answer = turn.findLast(
      (message) => message.author === "assistant" && message.itemType !== "commentary" && message.text.trim() !== "",
    );
    const result: PiCaseResult = {
      status: delivery.status,
      runs: prompts().filter((prompt) => prompt.includes(text)).length,
      errors: errors.slice(errorsBefore),
      lastAnswer: answer?.text ?? null,
      steps: (turnId ? database.readTurnTrace(threadId, turnId)?.steps : undefined)?.map((step) => step.text) ?? [],
    };
    report.cases[text] = result;
    return result;
  };

  const expectTurn = (
    label: string,
    result: PiCaseResult,
    status: string,
    expectedErrors: readonly string[],
    runs = 1,
  ) => {
    if (result.status !== status)
      report.failures.push(`${label}: the message ended as ${result.status}, not ${status}.`);
    if (result.runs !== runs) report.failures.push(`${label}: the message ran ${result.runs} times, not ${runs}.`);
    if (JSON.stringify(result.errors) !== JSON.stringify(expectedErrors))
      report.failures.push(`${label}: errors ${JSON.stringify(result.errors)}, not ${JSON.stringify(expectedErrors)}.`);
  };

  const expectAnswer = (
    label: string,
    result: PiCaseResult,
    status: string,
    expectedErrors: readonly string[],
    lastAnswer: string | null = null,
    runs = 1,
  ) => {
    expectTurn(label, result, status, expectedErrors, runs);
    if (result.lastAnswer !== lastAnswer)
      report.failures.push(`${label}: the last answer is ${JSON.stringify(result.lastAnswer)}.`);
  };

  return { runCase, expectTurn, expectAnswer };
}
