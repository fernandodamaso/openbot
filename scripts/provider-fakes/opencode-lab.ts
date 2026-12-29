import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import type { AgentClient } from "../../src/backend/agent-client";
import { runCauseEffect } from "../../src/backend/effect-boundary";
import type { OpenCodeHost } from "../../src/backend/opencode-host";
import { getArray, getRecord, getString, isRecord } from "../../src/backend/protocol";
import { type ModelRequest, OPENCODE_MODEL, startOpenCodeHarness } from "../opencode-agent-harness";
import { stopClients } from "./host";

export interface ModelStep {
  toolAnswers: string[];
  prompt: string;
}

export type StepAnswer = { code: string } | { text: string };

function readStep({ body, lastUser }: ModelRequest): ModelStep {
  const messages = getArray(body, "messages");
  const lastPrompt = messages.findLastIndex((message) => getString(message, "role") === "user");
  const toolAnswers = messages
    .slice(lastPrompt + 1)
    .filter((message) => getString(message, "role") === "tool")
    .map((message) => {
      const content = isRecord(message) ? message.content : undefined;
      return typeof content === "string" ? content : JSON.stringify(content ?? "");
    });
  return { prompt: lastUser, toolAnswers };
}

export async function openCodeLab(name: string, answer: (step: ModelStep) => StepAnswer | Promise<StepAnswer>) {
  const harness = await startOpenCodeHarness(name);
  harness.script = async (request) => {
    if (!request.tools.includes("execute")) return { text: "Title" };
    const next = await answer(readStep(request));
    return "code" in next ? { tool: "execute", arguments: { code: next.code } } : next;
  };

  const open = (openCodeHost: OpenCodeHost, servers: readonly McpServerConfig[] = []): AgentClient => {
    const client = harness.createClient({ openCodeHost, mcpServers: () => [...servers] });
    client.on("request", (request) => {
      if (request.method !== "item/tool/call") return;
      const threadId = getString(request.params, "threadId") ?? "";
      client.respond(request.id, { success: true, contentItems: [{ type: "inputText", text: `thread=${threadId}` }] });
    });
    client.start();
    return client;
  };

  const chat = async (client: AgentClient, folder: string, resumedThread?: string): Promise<string> => {
    const cwd = join(harness.workspace, folder);
    await mkdir(cwd, { recursive: true });
    const whoami = {
      type: "function",
      name: "whoami",
      description: "Return the thread id.",
      inputSchema: { type: "object", properties: {} },
    };
    const response = await runCauseEffect(
      client.request(
        resumedThread ? "thread/resume" : "thread/start",
        {
          cwd,
          ...(resumedThread ? { threadId: resumedThread } : {}),
          model: OPENCODE_MODEL,
          dynamicTools: [{ type: "namespace", name: "openbot", tools: [whoami] }],
        },
        (value) => value,
      ),
    );
    const id = getString(getRecord(response, "thread"), "id");
    if (!id) throw new Error("The thread request answers no thread id.");
    return id;
  };

  return {
    root: harness.root,
    version: harness.cli.version,
    open,
    chat,
    stop: (client: AgentClient) => stopClients([client]),
    database: async (): Promise<string> => {
      const data = join(harness.root, "data");
      const found = (await readdir(data, { recursive: true })).find((entry) => entry.endsWith("opencode.db"));
      if (!found) throw new Error("OpenCode made no opencode.db.");
      return join(data, found);
    },
    close: () => harness.stop(),
  };
}
