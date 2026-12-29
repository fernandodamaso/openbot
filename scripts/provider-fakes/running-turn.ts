import type { AgentClient } from "../../src/backend/agent-client";
import { runCauseEffect } from "../../src/backend/effect-boundary";
import { type AppServerNotification, getRecord, getString, isRecord } from "../../src/backend/protocol";
import { readJsonl, type TurnResult, waitForProvider } from "./host";

const TURN_TIMEOUT_MS = 20_000;

export interface RunningTurn {
  id: string;
  completed: () => boolean;
  done: Promise<TurnResult>;
}

export const loggedEvents = async (log: string, event: string): Promise<number> =>
  (await readJsonl<{ event: string }>(log)).filter((entry) => entry.event === event).length;

export const waitForEvents = (log: string, event: string, total: number): Promise<true> =>
  waitForProvider(`the logged event ${event}`, async () => (await loggedEvents(log, event)) >= total, 10_000);

export async function startWork(
  client: AgentClient,
  thread: string,
  log: string,
  text = "work",
  userLanguageSample?: string,
): Promise<RunningTurn> {
  const result: TurnResult = { reply: "", error: null, status: null };
  let completed = false;
  let listener: ((notification: AppServerNotification) => void) | undefined;
  const done = new Promise<TurnResult>((finish, fail) => {
    const timer = setTimeout(() => fail(new Error("The turn did not complete.")), TURN_TIMEOUT_MS);
    listener = (notification) => {
      if (getString(notification.params, "threadId") !== thread) return;
      if (notification.method === "item/completed" && isRecord(notification.params))
        result.reply += getString(notification.params.item, "text") ?? "";
      if (notification.method === "error")
        result.error = getString(getRecord(notification.params, "error"), "message") ?? "unknown";
      if (notification.method === "turn/completed") {
        completed = true;
        clearTimeout(timer);
        if (listener) client.off("notification", listener);
        result.status = getString(getRecord(notification.params, "turn"), "status");
        finish(result);
      }
    };
    client.on("notification", listener);
  });
  done.catch(() => undefined);
  const prompts = await loggedEvents(log, "prompt");
  const response = await runCauseEffect(
    client.request(
      "turn/start",
      { threadId: thread, userLanguageSample, input: [{ type: "text", text, text_elements: [] }] },
      (value) => value,
    ),
  );
  const id = getString(getRecord(response, "turn"), "id");
  if (!id) throw new Error("turn/start answers no turn id.");
  await waitForEvents(log, "prompt", prompts + 1);
  return { id, completed: () => completed, done };
}
