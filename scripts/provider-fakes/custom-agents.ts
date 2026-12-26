import { join } from "node:path";
import type { SaveCustomAgentInput } from "@openbot/contracts/ipc";
import type { AgentClient } from "../../src/backend/agent-client";
import { runCauseEffect } from "../../src/backend/effect-boundary";
import {
  type AppServerNotification,
  type AppServerRequest,
  getRecord,
  getString,
  isRecord,
} from "../../src/backend/protocol";
import { requireProviderDriver } from "../../src/backend/provider-drivers";
import { CustomAgentStore } from "../../src/main/custom-agent-store";
import { xorCipher } from "./host";

const WAIT_MS = 15_000;

export async function startCustomAgents(root: string, agents: readonly SaveCustomAgentInput[]): Promise<AgentClient> {
  const store = new CustomAgentStore({ path: join(root, "custom-agents.json"), cipher: xorCipher });
  await runCauseEffect(store.load());
  for (const agent of agents) await runCauseEffect(store.save(agent));
  const driver = requireProviderDriver("acp");
  const cli = await runCauseEffect(driver.resolveCli());
  const client = driver.createClient(
    cli,
    20_000,
    { apiKey: () => null, customProviders: () => [], mcpServers: () => [], customAgents: () => store.configs() },
    undefined,
  );
  client.start();
  return client;
}

export function within<T>(promise: Promise<T>, what: string): Promise<T> {
  return new Promise<T>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`Timed out: ${what}.`)), WAIT_MS);
    promise.then(done, fail).finally(() => clearTimeout(timer));
  });
}

export function nextRequest(client: AgentClient, accepts: (method: string) => boolean): Promise<AppServerRequest> {
  return new Promise((asked) => {
    const listener = (request: AppServerRequest) => {
      if (!accepts(request.method)) return;
      client.off("request", listener);
      asked(request);
    };
    client.on("request", listener);
  });
}

export function abortOf(signal: AbortSignal | undefined): Promise<string> {
  if (!signal) return Promise.reject(new Error("The card request has no signal."));
  if (signal.aborted) return Promise.resolve(String(signal.reason));
  return new Promise((aborted) =>
    signal.addEventListener("abort", () => aborted(String(signal.reason)), { once: true }),
  );
}

export function turnEnd(client: AgentClient, thread: string): Promise<{ reply: string; status: string | null }> {
  let reply = "";
  return new Promise((finish) => {
    const listener = (notification: AppServerNotification) => {
      if (getString(notification.params, "threadId") !== thread) return;
      if (notification.method === "item/completed" && isRecord(notification.params))
        reply += getString(notification.params.item, "text") ?? "";
      if (notification.method !== "turn/completed") return;
      client.off("notification", listener);
      finish({ reply, status: getString(getRecord(notification.params, "turn"), "status") });
    };
    client.on("notification", listener);
  });
}
