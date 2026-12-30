import { EventEmitter } from "node:events";
import type { AgentModelOption, ConversationSubagent } from "@openbot/contracts/ipc";
import { redactSecrets } from "@openbot/logging";
import { Effect, Exit, Scope } from "effect";
import { describe, expect, it } from "vitest";
import type { AgentClient, AgentProvider } from "../agent-client";
import { folderRealPaths } from "../path-containment";
import type { ProcessConfinement } from "../process-confinement";
import type { AppServerNotification, RequestId, RpcError } from "../protocol";
import { ProviderClientOperationError } from "../provider-client-effects";
import { type DelegatedSubagentParent, DelegatedSubagentRunner } from "./subagent-delegation";

class FakeAgentClient extends EventEmitter implements AgentClient {
  readonly provider: AgentProvider;
  readonly requests: { method: string; params: unknown }[] = [];
  readonly responses: { id: RequestId; result: unknown }[] = [];
  readonly errorResponses: { id: RequestId; error: RpcError }[] = [];
  running = false;
  stopped = false;
  failConfigRead = false;
  onTurnStart?: (client: FakeAgentClient, params: unknown) => void;

  constructor(provider: AgentProvider) {
    super();
    this.provider = provider;
  }

  start(): void {
    this.running = true;
  }

  releaseThread(): Effect.Effect<void> {
    return Effect.void;
  }

  stop(): Effect.Effect<void> {
    return Effect.sync(() => {
      this.stopped = true;
      this.running = false;
    });
  }

  notify(_method: string, _params?: unknown): void {}

  respond(id: RequestId, result: unknown): void {
    this.responses.push({ id, result });
  }

  respondError(id: RequestId, error: RpcError): void {
    this.errorResponses.push({ id, error });
  }

  request<T>(
    method: string,
    params: unknown,
    decode: (value: unknown) => T,
  ): Effect.Effect<T, ProviderClientOperationError> {
    if (method === "config/read" && this.failConfigRead) {
      return Effect.fail(new ProviderClientOperationError({ cause: new Error("config/read unavailable") }));
    }
    return Effect.sync(() => {
      this.requests.push({ method, params });
      if (method === "initialize") return decode({});
      if (method === "config/read") return decode({ config: { mcp_servers: { demo: { command: "demo" } } } });
      if (method === "thread/start") return decode({ thread: { id: "child-thread-1" } });
      if (method === "turn/start") {
        queueMicrotask(() => this.onTurnStart?.(this, params));
        return decode({ turn: { id: "child-turn-1" } });
      }
      return decode({});
    });
  }

  emitNotification(notification: AppServerNotification): void {
    this.emit("notification", notification);
  }
}

const PARENT_AGENT: DelegatedSubagentParent = {
  id: "agent-chief",
  provider: "claude",
  model: "claude-haiku-4-5",
  reasoningEffort: "medium",
  workspacePath: "/tmp/openbot-workspace",
  access: "workspace",
  additionalFolders: [],
  excludedFolders: ["/tmp/openbot-workspace/secrets"],
};

const MODELS: AgentModelOption[] = [
  {
    id: "claude-haiku-4-5",
    name: "Claude Haiku 4.5",
    description: "",
    provider: "claude",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    id: "gpt-5.3-codex",
    name: "GPT 5.3 Codex",
    description: "",
    provider: "codex",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
  {
    id: "gemini-3-pro",
    name: "Gemini 3 Pro",
    description: "",
    provider: "antigravity",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
  },
];

const STATUSES = [
  { id: "claude" as const, off: false, state: "available" as const, message: null, lastError: null },
  { id: "codex" as const, off: false, state: "available" as const, message: null, lastError: null },
  { id: "antigravity" as const, off: false, state: "available" as const, message: null, lastError: null },
];

function makeRunner(
  scope: Scope.Scope,
  clientFactory: (
    provider: AgentProvider,
    confinement?: ProcessConfinement,
    accountId?: string,
    tools?: boolean,
  ) => FakeAgentClient,
  updates: ConversationSubagent[],
  redact = (text: string) => redactSecrets(text),
  autoApproves: (agentId: string) => boolean = () => true,
) {
  return new DelegatedSubagentRunner({
    listModels: () => MODELS,
    agentModels: () => MODELS,
    hiddenModels: () => undefined,
    providerStatuses: () => STATUSES,
    customEndpoints: () => [],
    recheckMissingProviders: () => Effect.void,
    ensureProvider: () => Effect.void,
    createSubagentClient: (provider, accountId, tools, confinement) =>
      clientFactory(provider, confinement, accountId, tools),
    sharedRoot: () => "/tmp/openbot-shared",
    writeAreas: () => ["/tmp/openbot-workspace", "/tmp/openbot-shared"],
    autoApproves,
    upsertSubagent: (_agentId, _threadId, _turnId, row) => {
      updates.push(row);
    },
    redact,
    scope: () => scope,
  });
}

describe("subagent-delegation security and secret redaction", () => {
  it("redacts secrets in steps and summary, enforces read-only sandbox, and declines write approvals", async () => {
    const scope = Scope.makeUnsafe();
    const updates: ConversationSubagent[] = [];
    const client = new FakeAgentClient("codex");
    client.onTurnStart = (fake) => {
      fake.emit("request", {
        id: "approval-1",
        method: "item/fileChange/requestApproval",
        params: { filePaths: ["/tmp/openbot-workspace/a.ts"] },
      });
      fake.emitNotification({
        method: "item/started",
        params: {
          item: { id: "step-1", type: "commandExecution", command: "git status --token my-vault-secret" },
        },
      });
      fake.emitNotification({
        method: "item/agentMessage/delta",
        params: { itemId: "msg-1", delta: "Found 2 risks using my-vault-secret." },
      });
      fake.emitNotification({
        method: "item/completed",
        params: { item: { id: "msg-1", type: "agentMessage", text: "" } },
      });
      fake.emitNotification({
        method: "turn/completed",
        params: { turn: { status: "completed" } },
      });
    };

    const runner = makeRunner(
      scope,
      () => client,
      updates,
      (text) => text.replaceAll("my-vault-secret", "[REDACTED]"),
    );

    const result = await Effect.runPromise(
      runner.run(
        { agent: PARENT_AGENT, threadId: "thread-1", turnId: "turn-1" },
        {
          title: "Check my-vault-secret",
          role: "research",
          provider: "codex",
          model: "gpt-5.3-codex",
          task: "Inspect git status with my-vault-secret.",
        },
      ),
    );

    expect(result.status).toBe("completed");
    if (result.status === "completed") {
      expect(result.summary).toBe("Found 2 risks using [REDACTED].");
    }
    expect(client.responses).toEqual([{ id: "approval-1", result: { decision: "decline" } }]);
    const threadStart = client.requests.find((entry) => entry.method === "thread/start");
    expect(threadStart?.params).toMatchObject({
      sandbox: "read-only",
      workspaceOnly: true,
      delegatedSubagent: true,
      excludedFolders: folderRealPaths("/tmp/openbot-workspace/secrets"),
      approvalPolicy: "never",
      dynamicTools: [],
      config: {
        agents: { enabled: false },
        features: { multi_agent: false, multi_agent_v2: false, collab: false },
        mcp_servers: { demo: { enabled: false } },
      },
    });
    const last = updates.at(-1);
    expect(last?.title).toBe("Check [REDACTED]");
    expect(last?.prompt).toBe("Inspect git status with [REDACTED].");
    expect(last?.steps.map((step) => [step.kind, step.text])).toEqual([
      ["command", "git status --token [REDACTED]"],
      ["text", "Found 2 risks using [REDACTED]."],
    ]);

    await Effect.runPromise(runner.dispose());
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("refuses write tools for ask-mode parents and fails closed when Codex config/read fails", async () => {
    const scope = Scope.makeUnsafe();
    const updates: ConversationSubagent[] = [];
    const client = new FakeAgentClient("codex");
    client.failConfigRead = true;
    const askParent: DelegatedSubagentParent = { ...PARENT_AGENT, access: "full" };
    const runner = makeRunner(
      scope,
      () => client,
      updates,
      (text) => text,
      () => false,
    );

    const askRefused = await Effect.runPromise(
      runner
        .run(
          { agent: askParent, threadId: "thread-ask", turnId: "turn-ask" },
          { provider: "codex", role: "implementation", tools: true, task: "Edit files" },
        )
        .pipe(Effect.result),
    );
    expect(askRefused._tag).toBe("Failure");
    if (askRefused._tag === "Failure") {
      expect(askRefused.failure.reason).toContain("user approval");
    }

    const mcpFailed = await Effect.runPromise(
      runner
        .run(
          { agent: PARENT_AGENT, threadId: "thread-mcp", turnId: "turn-mcp" },
          { provider: "codex", role: "research", tools: true, task: "Read files" },
        )
        .pipe(Effect.result),
    );
    expect(mcpFailed._tag).toBe("Failure");
    expect(client.requests.some((entry) => entry.method === "thread/start")).toBe(false);

    await Effect.runPromise(runner.dispose());
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("never pools an early-finished turn or a stale-epoch client and isolates confined vs unconfined clients", async () => {
    const scope = Scope.makeUnsafe();
    const updates: ConversationSubagent[] = [];
    const earlyClient = new FakeAgentClient("codex");
    earlyClient.onTurnStart = (fake) => {
      fake.emitNotification({
        method: "item/agentMessage/delta",
        params: { itemId: "m-big", delta: "x".repeat(49_000) },
      });
    };
    const earlyRunner = makeRunner(scope, () => earlyClient, updates);
    const earlyOutcome = await Effect.runPromise(
      earlyRunner.run(
        { agent: PARENT_AGENT, threadId: "t-early", turnId: "turn-early" },
        { provider: "codex", role: "research", task: "Big output" },
      ),
    );
    expect(earlyOutcome.status).toBe("completed");
    expect(earlyRunner.warmCount()).toBe(0);
    expect(earlyClient.stopped).toBe(true);
    await Effect.runPromise(earlyRunner.dispose());

    const evictedClient = new FakeAgentClient("codex");
    const evictedRunner = makeRunner(scope, () => evictedClient, updates);
    evictedClient.onTurnStart = (fake) => {
      evictedRunner.evictProvider("codex");
      fake.emitNotification({
        method: "item/completed",
        params: { item: { id: "m2", type: "agentMessage", text: "stale" } },
      });
      fake.emitNotification({
        method: "turn/completed",
        params: { turn: { status: "completed" } },
      });
    };
    await Effect.runPromise(
      evictedRunner.run(
        { agent: PARENT_AGENT, threadId: "t-epoch", turnId: "turn-epoch" },
        { provider: "codex", role: "research", task: "Evicted run" },
      ),
    );
    expect(evictedRunner.warmCount()).toBe(0);
    await Effect.runPromise(evictedRunner.dispose());
    expect(evictedClient.stopped).toBe(true);

    const created: FakeAgentClient[] = [];
    const fullParent: DelegatedSubagentParent = { ...PARENT_AGENT, access: "full", excludedFolders: [] };
    const isoRunner = makeRunner(
      scope,
      (provider) => {
        const client = new FakeAgentClient(provider);
        client.onTurnStart = (fake) => {
          fake.emitNotification({
            method: "item/completed",
            params: { item: { id: "m3", type: "agentMessage", text: "ok" } },
          });
          fake.emitNotification({
            method: "turn/completed",
            params: { turn: { status: "completed" } },
          });
        };
        created.push(client);
        return client;
      },
      updates,
    );
    await Effect.runPromise(
      isoRunner.run(
        { agent: fullParent, threadId: "t-iso", turnId: "turn-full-write" },
        { provider: "antigravity", role: "implementation", task: "Unconfined write" },
      ),
    );
    const readOnlyOutcome = await Effect.runPromise(
      isoRunner
        .run(
          { agent: fullParent, threadId: "t-iso", turnId: "turn-readonly" },
          { provider: "antigravity", role: "research", task: "Confined read-only" },
        )
        .pipe(Effect.result),
    );
    if (process.platform === "darwin") {
      expect(readOnlyOutcome._tag).toBe("Success");
      expect(created.length).toBe(2);
      expect(isoRunner.warmCount()).toBe(2);
    } else {
      expect(readOnlyOutcome._tag).toBe("Failure");
      expect(created.length).toBe(1);
    }
    await Effect.runPromise(isoRunner.dispose());
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });
});
