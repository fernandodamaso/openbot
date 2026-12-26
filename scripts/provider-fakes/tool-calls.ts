import type { AgentService } from "../../src/backend/agent-service";
import { runCauseEffect } from "../../src/backend/effect-boundary";
import { waitFor, waitForIdle } from "../wait-for";

export interface ToolLog {
  turnId: string;
  result: { success: boolean; contentItems: { type: string; text: string }[] } | null;
  error: unknown;
}

interface ToolCallRecord {
  name: string;
  turnId: string;
  success: boolean | null;
  text: string;
}

interface ToolCallResult {
  success: boolean;
  text: string;
}

export function recordToolCall(calls: ToolCallRecord[], name: string, entry: ToolLog): ToolCallResult {
  const text = entry.result?.contentItems.map((item) => item.text).join("\n") ?? JSON.stringify(entry.error);
  calls.push({ name, turnId: entry.turnId, success: entry.result?.success ?? null, text });
  return { success: entry.result?.success === true, text };
}

export function toolCallHarness({
  agents,
  calls,
  toolLogs,
}: {
  agents: Pick<AgentService, "listQueue" | "sendMessage" | "createRoutine" | "testRoutine">;
  calls: ToolCallRecord[];
  toolLogs: () => ToolLog[];
}) {
  const logged = async (name: string, before: number): Promise<ToolCallResult> =>
    recordToolCall(calls, name, await waitFor(`${name} tool result`, () => toolLogs()[before]));
  const callDuring = async (name: string, agentId: string, start: () => Promise<unknown>): Promise<ToolCallResult> => {
    const before = toolLogs().length;
    await start();
    const result = await logged(name, before);
    await waitForIdle(agents, agentId);
    return result;
  };
  return {
    logged,
    callFromChat: (name: string, agentId: string, text: string, sender: { id: string; name: string }) =>
      callDuring(name, agentId, () => runCauseEffect(agents.sendMessage({ agentId, text }, sender))),
    callFromRoutine: (name: string, agentId: string, instruction: string) =>
      callDuring(name, agentId, () => {
        const routine = agents.createRoutine({
          agentId,
          name,
          instruction,
          active: false,
          timezone: "UTC",
          schedule: { kind: "daily", time: "09:00" },
        });
        return runCauseEffect(agents.testRoutine({ agentId, routineId: routine.id }));
      }),
  };
}
