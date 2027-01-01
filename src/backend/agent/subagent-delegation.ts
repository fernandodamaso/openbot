import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentProviderDescriptor, agentProviderName } from "@openbot/contracts/agent-providers";
import {
  type AgentModelChoice,
  type AgentModelOption,
  type AgentSummary,
  type ConversationSubagent,
  type ConversationSubagentStep,
  type CyberAccessProgram,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  type McpServerConfig,
  workspaceAccessEnforced,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Deferred, Duration, Effect, Fiber, Option, Result, Schema, type Scope } from "effect";
import type { AgentClient, AgentProvider } from "../agent-client";
import { codexTurnedOffServers } from "../mcp-provider-shapes";
import { type ProcessConfinement, workspaceOnlyRefusedText, workspaceOnlyUnavailable } from "../process-confinement";
import {
  type AppServerNotification,
  type AppServerRequest,
  decodeRecordResponse,
  getRecord,
  getString,
  isRecord,
} from "../protocol";
import { AgentSettingsRefused } from "./agent-settings-refused";
import type { DelegatedMcpElicitation } from "./attention-registry";
import {
  DELEGATE_TASK_TOOL,
  type DelegateTaskInput,
  type DelegateTaskRole,
  delegateTaskToolSchema,
} from "./delegate-task-tool";
import type { McpAsker } from "./mcp-asker";
import {
  type HiddenModels,
  type ListedCustomEndpoints,
  type ProviderStatusRow,
  recheckRequestedProviders,
  requestedToolModel,
  requireRunnableProvider,
} from "./model-tools";
import { startToolless, stopToolless, toollessConfig } from "./profile-generation";
import { cyberAccessProgramForTurn } from "./provider-models";
import { endSubagent, pushSubagentReport, pushSubagentStep, subagentToolStep } from "./subagent-updates";
import {
  codexSandboxConfig,
  codexSandboxMode,
  codexSandboxPolicy,
  confinedWritesAllowed,
  providerWorkspace,
  workspaceExcludedFolders,
  workspaceWritableRoots,
} from "./workspace-sandbox";

const logger = createOpenBotLogger("subagent-delegation");

export { DELEGATE_TASK_TOOL, type DelegateTaskInput, delegateTaskToolSchema };

const MAX_DELEGATED_SUBAGENTS = 6;
const MAX_WARM_CLIENTS = 4;
const WARM_CLIENT_IDLE_MS = 60_000;
const WARM_RELEASE_TIMEOUT_MS = 3_000;
const STEP_EMIT_COALESCE_MS = 80;
const MAX_STOPPED_TURNS = 200;
const DELEGATED_TASK_TIMEOUT_MS = 10 * 60_000;
const USER_ANSWER_PAUSE_LIMIT_MS = 10 * 60_000;
const SHORTEST_LIMIT_CHECK_MS = 1_000;
const FINISHED_DELEGATION_KEPT = "5 minutes";
const DELEGATED_ANSWER_LIMIT = 48_000;
const DEFAULT_TITLE_LIMIT = 80;

interface DelegateTaskResult {
  readonly taskId: string;
  readonly title: string;
  readonly provider: AgentProvider;
  readonly model: string;
  readonly role: DelegateTaskRole | null;
  readonly status: "completed";
  readonly durationMs: number;
  readonly summary: string;
}

interface DelegateTaskWaitingResult {
  readonly taskId?: string;
  readonly title: string;
  readonly provider?: AgentProvider;
  readonly model?: string;
  readonly role: DelegateTaskRole | null;
  readonly status: "running";
  readonly durationMs: number;
  readonly next: string;
}

export type DelegateTaskOutcome = DelegateTaskResult | DelegateTaskWaitingResult;

export class DelegatedSubagentFailed extends Schema.TaggedError<DelegatedSubagentFailed>()("DelegatedSubagentFailed", {
  reason: Schema.String,
  stopped: Schema.optional(Schema.Boolean),
}) {}

export type DelegatedSubagentParent = Pick<
  AgentSummary,
  | "id"
  | "provider"
  | "model"
  | "reasoningEffort"
  | "providerAccountId"
  | "cyberAccessProgram"
  | "workspacePath"
  | "access"
  | "additionalFolders"
  | "excludedFolders"
>;

interface DelegatedApps {
  readonly servers: (agentId: string, threadId: string) => Effect.Effect<readonly McpServerConfig[]>;
  readonly codexParams: (
    agentId: string,
    client: AgentClient,
    servers: readonly McpServerConfig[],
    asksForChanges: boolean,
  ) => Effect.Effect<{ readonly config: DynamicRecord; readonly [param: string]: unknown }, unknown>;
  readonly ask: (request: DelegatedMcpElicitation, signal: AbortSignal) => Effect.Effect<unknown>;
}

interface DelegatedSubagentDeps {
  readonly listModels: () => AgentModelOption[];
  readonly accountModels: (provider: AgentProvider, accountId: string | undefined) => AgentModelOption[];
  readonly agentModels: (choice: Pick<AgentModelChoice, "provider" | "providerAccountId">) => AgentModelOption[];
  readonly hiddenModels: HiddenModels;
  readonly providerStatuses: () => readonly ProviderStatusRow[];
  readonly customEndpoints: ListedCustomEndpoints;
  readonly recheckMissingProviders: (providers?: readonly AgentProvider[]) => Effect.Effect<void>;
  readonly ensureProvider: (provider: AgentProvider) => Effect.Effect<void, unknown>;
  readonly createSubagentClient: (
    provider: AgentProvider,
    accountId?: string,
    tools?: boolean,
    confinement?: ProcessConfinement,
    apps?: boolean,
  ) => AgentClient;
  readonly apps?: DelegatedApps;
  readonly sharedRoot: () => string;
  readonly writeAreas: () => string[];
  readonly autoApproves: (agentId: string) => boolean;
  readonly upsertSubagent: (agentId: string, threadId: string, turnId: string, row: ConversationSubagent) => void;
  readonly redact: (text: string) => string;
  readonly scope: () => Scope.Scope;
}

interface ActiveChild {
  readonly agentId: string;
  readonly threadId: string;
  readonly turnId: string;
  client: AgentClient | null;
  childThreadId: string | null;
  childTurnId: string | null;
  turnStarted: boolean;
  earlyFinish: boolean;
  cancel: (() => void) | null;
  stopPromise: Promise<void> | null;
  cancelled: boolean;
  openQuestions: number;
  questionsOpenSince: number;
  questionsMs: number;
}

const userAnswerMs = (child: ActiveChild): number =>
  Math.min(
    USER_ANSWER_PAUSE_LIMIT_MS,
    child.questionsMs + (child.openQuestions > 0 ? Date.now() - child.questionsOpenSince : 0),
  );

function openQuestion(child: ActiveChild): void {
  if (child.openQuestions === 0) child.questionsOpenSince = Date.now();
  child.openQuestions += 1;
}

function closeQuestion(child: ActiveChild): void {
  child.questionsMs = userAnswerMs(child);
  child.questionsOpenSince = Date.now();
  child.openQuestions -= 1;
}

const failAtTaskLimit = Effect.fn("failAtTaskLimit")(function* (child: ActiveChild) {
  const startedAt = Date.now();
  let left = DELEGATED_TASK_TIMEOUT_MS;
  while (left > 0) {
    yield* Effect.sleep(Duration.millis(Math.max(left, SHORTEST_LIMIT_CHECK_MS)));
    left = startedAt + DELEGATED_TASK_TIMEOUT_MS + userAnswerMs(child) - Date.now();
  }
  return yield* new DelegatedSubagentFailed({ reason: sourceText("error.agent.subagentTimedOut") });
});

interface RunningDelegation {
  readonly key: string;
  readonly agentId: string;
  readonly threadId: string;
  readonly turnId: string;
  readonly startedAt: number;
  readonly title: string;
  readonly role: DelegateTaskRole | null;
  taskId?: string;
  provider?: AgentProvider;
  model?: string;
  child?: ActiveChild;
  readonly result: Deferred.Deferred<Result.Result<DelegateTaskResult, DelegatedSubagentFailed>>;
  readonly consumed: Deferred.Deferred<void>;
}

function delegationKey(agentId: string, threadId: string, turnId: string, input: DelegateTaskInput): string {
  return JSON.stringify([
    agentId,
    threadId,
    turnId,
    input.task,
    input.title ?? null,
    input.provider ?? null,
    input.model ?? null,
    input.reasoningEffort ?? null,
    input.role ?? null,
    input.tools ?? true,
  ]);
}

function stillRunningDelegation(running: RunningDelegation): DelegateTaskWaitingResult {
  const durationMs = Math.max(0, Date.now() - running.startedAt);
  const reason = "The delegated subagent is still running.";
  return {
    ...(running.taskId ? { taskId: running.taskId } : {}),
    title: running.title,
    ...(running.provider ? { provider: running.provider } : {}),
    ...(running.model ? { model: running.model } : {}),
    role: running.role,
    status: "running",
    durationMs,
    next:
      durationMs - (running.child ? userAnswerMs(running.child) : 0) < DELEGATED_TASK_TIMEOUT_MS
        ? `${reason} Run openbot.delegate_task again now with the same arguments to wait for the result. That call does not start a second subagent.`
        : `${reason} Do not wait longer in this turn.`,
  };
}

interface WarmClientCache {
  mcpServers?: DynamicRecord | null;
  toollessConfig?: DynamicRecord;
}

interface WarmClientEntry {
  readonly key: string;
  readonly provider: AgentProvider;
  readonly agentId: string;
  readonly client: AgentClient;
  readonly cache: WarmClientCache;
  readonly onExit: () => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

function warmClientKey(
  provider: AgentProvider,
  accountId: string | undefined,
  useTools: boolean,
  confinement: ProcessConfinement | undefined,
): string {
  const confined = confinement ? "1" : "0";
  const roots = confinement ? [...confinement.writableRoots].sort().join("\0") : "";
  const excluded = confinement?.excludedFolders ? [...confinement.excludedFolders].sort().join("\0") : "";
  return `${provider}\u0001${accountId ?? ""}\u0001${useTools ? "1" : "0"}\u0001${confined}\u0001${roots}\u0001${excluded}`;
}

const READ_ONLY_ROLES: ReadonlySet<DelegateTaskRole> = new Set(["research", "review"]);

const ROLE_INSTRUCTIONS: Record<DelegateTaskRole, string> = {
  implementation: "Complete the implementation task cleanly and report changed files and checks.",
  research: "Investigate the question without modifying files and return concise, evidenced findings.",
  review: "Review the code or behavior without modifying files and list concrete findings.",
  design: "Propose a concise, practical design with clear trade-offs.",
  test: "Verify behavior and report exact test or check results.",
  general: "Complete the assigned subtask and return a concise, direct result.",
};

function unwrapErrorMessage(error: unknown, depth = 0): string {
  if (depth > 6) return String(error);
  if (isRecord(error) && "cause" in error && error.cause !== undefined && error.cause !== error) {
    const inner = unwrapErrorMessage(error.cause, depth + 1);
    if (inner) return inner;
  }
  if (error instanceof Error && error.message) return error.message;
  if (isRecord(error) && isString(error.reason) && error.reason) return error.reason;
  return String(error);
}

function defaultTitle(task: string): string {
  const firstLine =
    task
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find(Boolean) ?? task.trim();
  if (firstLine.length <= DEFAULT_TITLE_LIMIT) return firstLine;
  return `${firstLine.slice(0, DEFAULT_TITLE_LIMIT - 1).trimEnd()}…`;
}

type ChildApps = "on" | "ask-changes" | "off" | "need-approval";

const offersApps = (apps: ChildApps): boolean => apps === "on" || apps === "ask-changes";

const APPS_INSTRUCTIONS: Record<ChildApps | "read-only", string> = {
  on: " The MCP tools are the connected apps of the main agent. Use them only as the task needs.",
  "read-only":
    " The MCP tools are the connected apps of the main agent. Use them only to read. Do not send, create, change or delete anything with them.",
  "ask-changes":
    " The MCP tools are the connected apps of the main agent. When the task asks for it, you can send, create, change or delete with them: the user approves each change first. If a change is refused, do not try it another way: reply that the user chose not to allow it, without the text of the tool error. If the task also needs a file change or a command that writes, say so in your reply.",
  off: "",
  "need-approval":
    " The connected apps of the main agent need the approval of the user and are not available here. If the task needs them, say so in your reply.",
};

function childInstructions(
  role: DelegateTaskRole | null,
  tools: boolean,
  readOnly: boolean,
  apps: ChildApps,
): {
  base: string;
  developer: string;
} {
  const roleLine = ROLE_INSTRUCTIONS[role ?? "general"];
  const scopeLine = !tools
    ? "Tools are unavailable. Answer directly from the supplied task."
    : apps === "ask-changes"
      ? "Do not edit files, and run only commands that read."
      : readOnly
        ? "Do not edit files or make destructive changes. Read-only inspection only."
        : "Work only within the assigned workspace scope.";
  const appsLine = APPS_INSTRUCTIONS[apps === "on" && readOnly ? "read-only" : apps];
  return {
    base: `You are a delegated subagent working on one scoped subtask. ${roleLine}`,
    developer: `${roleLine} ${scopeLine}${appsLine} Do not spawn further subagents. Keep your final reply concise and factual.`,
  };
}

function delegatedChildStep(item: DynamicRecord, redact: (text: string) => string): ConversationSubagentStep | null {
  if (!isString(item.id)) return null;
  const id = item.id;
  const textField = (record: unknown, key: string) => {
    const value = getString(record, key);
    return value ? redact(value) : "";
  };
  const lines = (value: unknown) =>
    Array.isArray(value) ? redact(value.filter(isString).join("\n")) : isString(value) ? redact(value) : "";
  switch (item.type) {
    case "commandExecution":
      return { id, kind: "command", text: textField(item, "command") };
    case "fileChange":
      return {
        id,
        kind: "edit",
        text: Array.isArray(item.changes)
          ? redact(
              item.changes
                .map((change) => getString(change, "path") ?? "")
                .filter(Boolean)
                .join(", "),
            )
          : "",
      };
    case "webSearch":
      return { id, kind: "web", text: textField(item, "query") || textField(item.action, "url") };
    case "imageView":
      return { id, kind: "read", text: textField(item, "path") };
    case "mcpToolCall":
    case "dynamicToolCall":
      return { id, kind: "tool", text: textField(item, "tool") };
    case "toolCall": {
      const name = getString(item, "name");
      if (!name) return null;
      const mapped = subagentToolStep(name, item.arguments);
      return { id, kind: mapped.kind, text: redact(mapped.text || name) };
    }
    case "reasoning":
      return { id, kind: "thinking", text: lines(item.summary) || lines(item.content) || textField(item, "text") };
    case "agentMessage":
      return getString(item, "phase") === "commentary" ? { id, kind: "text", text: textField(item, "text") } : null;
    default:
      return null;
  }
}

function cloneSubagent(row: ConversationSubagent): ConversationSubagent {
  return {
    ...row,
    steps: row.steps.map((step) => ({ ...step })),
  };
}

function resolveDelegatedModel(
  parent: Pick<AgentSummary, "provider" | "model" | "reasoningEffort" | "providerAccountId">,
  input: Pick<DelegateTaskInput, "provider" | "model" | "reasoningEffort">,
  deps: Pick<
    DelegatedSubagentDeps,
    "listModels" | "agentModels" | "hiddenModels" | "providerStatuses" | "customEndpoints"
  >,
): { provider: AgentProvider; model: AgentModelOption; accountId?: string } {
  const statuses = deps.providerStatuses();
  const targetProvider = input.provider ?? (input.model === undefined ? parent.provider : undefined);
  const sameProvider = targetProvider === parent.provider;
  const parentCatalog = deps.agentModels({
    provider: parent.provider,
    providerAccountId: parent.providerAccountId,
  });
  const catalog = sameProvider
    ? parentCatalog
    : targetProvider === undefined && parent.providerAccountId
      ? [...parentCatalog, ...deps.listModels().filter((model) => model.provider !== parent.provider)]
      : deps.listModels();
  const fallbackModel = input.model === undefined && sameProvider ? parent.model : input.model;
  const resolved = requestedToolModel(
    {
      provider: targetProvider,
      model: fallbackModel,
      reasoningEffort: input.reasoningEffort,
    },
    catalog,
    statuses,
    deps.hiddenModels,
    deps.customEndpoints,
  );
  if (!resolved) {
    const provider = targetProvider ?? parent.provider;
    throw new AgentSettingsRefused(
      sourceText("error.agent.providerNotListed", { provider: agentProviderName(provider) }),
    );
  }
  requireRunnableProvider(resolved, statuses);
  const accountId = resolved.provider === parent.provider ? parent.providerAccountId : undefined;
  const inheritedEffort =
    resolved.provider === parent.provider &&
    resolved.id === parent.model &&
    resolved.supportedReasoningEfforts.includes(parent.reasoningEffort)
      ? parent.reasoningEffort
      : resolved.defaultReasoningEffort;
  const effort = input.reasoningEffort ?? inheritedEffort;
  return {
    provider: resolved.provider,
    model: resolved.reasoningEffortConfigurable === false ? resolved : { ...resolved, defaultReasoningEffort: effort },
    ...(accountId ? { accountId } : {}),
  };
}

function buildSubagentConfinement(
  provider: AgentProvider,
  parent: DelegatedSubagentParent,
  sharedRoot: string,
  useTools: boolean,
  readOnly: boolean,
): ProcessConfinement | undefined {
  if (!useTools) return undefined;
  if (agentProviderDescriptor(provider).workspaceEnforcement !== "confined-process") return undefined;
  if (!workspaceAccessEnforced(parent) && !readOnly) return undefined;
  return {
    writableRoots: readOnly ? [] : workspaceWritableRoots(parent, sharedRoot),
    excludedFolders: workspaceExcludedFolders(parent),
  };
}

function asksToReadFile(req: AppServerRequest): boolean {
  return (
    getRecord(req.params, "permissions")?.read === true &&
    getString(req.params, "threadId") !== null &&
    !getString(req.params, "appTool")
  );
}

function allowSubagentApproval(
  req: AppServerRequest,
  parent: DelegatedSubagentParent,
  sharedRoot: string,
  useTools: boolean,
  readOnly: boolean,
  apps: boolean,
  autoApproves: boolean,
): boolean {
  if (apps && req.method === "item/permissions/requestApproval" && getString(req.params, "appTool"))
    return autoApproves && !workspaceAccessEnforced(parent);
  if (!useTools || readOnly) return false;
  if (!workspaceAccessEnforced(parent))
    return autoApproves && (req.method !== "item/permissions/requestApproval" || asksToReadFile(req));
  if (req.method === "item/fileChange/requestApproval") {
    const params = req.params;
    const paths =
      isRecord(params) && Array.isArray(params.confinedWritePaths) ? params.confinedWritePaths.filter(isString) : [];
    return paths.length > 0 && confinedWritesAllowed(parent, sharedRoot, paths);
  }
  return false;
}

export class DelegatedSubagentRunner {
  readonly #deps: DelegatedSubagentDeps;
  readonly #active = new Set<ActiveChild>();
  readonly #running = new Map<string, RunningDelegation>();
  readonly #warmPool: WarmClientEntry[] = [];
  readonly #stoppingClients = new Set<Promise<void>>();
  readonly #providerEpochs = new Map<AgentProvider, number>();
  readonly #stoppedTurns = new Set<string>();
  #globalEpoch = 0;
  #disposing = false;

  constructor(deps: DelegatedSubagentDeps) {
    this.#deps = deps;
  }

  warmCount(): number {
    return this.#warmPool.length;
  }

  #stopTracked(client: AgentClient): Promise<void> {
    const promise = Effect.runPromise(stopToolless(client).pipe(Effect.ignore));
    this.#stoppingClients.add(promise);
    void promise.finally(() => {
      this.#stoppingClients.delete(promise);
    });
    return promise;
  }

  #stopInBackground(client: AgentClient): void {
    void this.#stopTracked(client);
  }

  #forgetRunning(key: string, running: RunningDelegation): void {
    if (this.#running.get(key) === running) this.#running.delete(key);
    Deferred.doneUnsafe(running.consumed, Effect.void);
  }

  #forgetMatchingRunning(matches: (running: RunningDelegation) => boolean): void {
    for (const [key, running] of [...this.#running.entries()]) {
      if (matches(running)) this.#forgetRunning(key, running);
    }
  }

  #detachWarmEntry(entry: WarmClientEntry): void {
    clearTimeout(entry.timer);
    entry.client.off("exit", entry.onExit);
  }

  #checkoutWarmClient(key: string): { client: AgentClient; cache: WarmClientCache } | null {
    for (let i = this.#warmPool.length - 1; i >= 0; i -= 1) {
      const entry = this.#warmPool[i];
      if (!entry || entry.key !== key) continue;
      this.#warmPool.splice(i, 1);
      this.#detachWarmEntry(entry);
      if (entry.client.running) {
        return { client: entry.client, cache: entry.cache };
      }
      this.#stopInBackground(entry.client);
    }
    return null;
  }

  #epochFor(provider: AgentProvider): number {
    return this.#globalEpoch + (this.#providerEpochs.get(provider) ?? 0);
  }

  evictProvider(provider: AgentProvider): void {
    this.#providerEpochs.set(provider, (this.#providerEpochs.get(provider) ?? 0) + 1);
    for (let i = this.#warmPool.length - 1; i >= 0; i -= 1) {
      const entry = this.#warmPool[i];
      if (!entry || entry.provider !== provider) continue;
      this.#warmPool.splice(i, 1);
      this.#detachWarmEntry(entry);
      this.#stopInBackground(entry.client);
    }
  }

  evictAllWarm(): void {
    this.#globalEpoch += 1;
    const entries = this.#warmPool.splice(0, this.#warmPool.length);
    for (const entry of entries) {
      this.#detachWarmEntry(entry);
      this.#stopInBackground(entry.client);
    }
  }

  #evictWarmAgent(agentId: string): void {
    for (let i = this.#warmPool.length - 1; i >= 0; i -= 1) {
      const entry = this.#warmPool[i];
      if (!entry || entry.agentId !== agentId) continue;
      this.#warmPool.splice(i, 1);
      this.#detachWarmEntry(entry);
      this.#stopInBackground(entry.client);
    }
  }

  #returnWarmClient(
    key: string,
    provider: AgentProvider,
    agentId: string,
    client: AgentClient,
    cache: WarmClientCache,
  ): boolean {
    if (this.#disposing || !client.running) return false;
    while (this.#warmPool.length >= MAX_WARM_CLIENTS) {
      const oldest = this.#warmPool.shift();
      if (!oldest) break;
      this.#detachWarmEntry(oldest);
      this.#stopInBackground(oldest.client);
    }
    const onExit = () => {
      const index = this.#warmPool.indexOf(entry);
      if (index >= 0) this.#warmPool.splice(index, 1);
      clearTimeout(entry.timer);
    };
    const timer = setTimeout(() => {
      const index = this.#warmPool.indexOf(entry);
      if (index >= 0) this.#warmPool.splice(index, 1);
      client.off("exit", onExit);
      this.#stopInBackground(client);
    }, WARM_CLIENT_IDLE_MS);
    timer.unref?.();
    const entry: WarmClientEntry = { key, provider, agentId, client, cache, onExit, timer };
    client.once("exit", onExit);
    this.#warmPool.push(entry);
    return true;
  }

  #redact(text: string): string {
    return this.#deps.redact(text);
  }

  #errorReason(error: unknown): string {
    return this.#redact(unwrapErrorMessage(error));
  }

  #rememberStoppedTurn(turnId: string): void {
    this.#stoppedTurns.add(turnId);
    while (this.#stoppedTurns.size > MAX_STOPPED_TURNS) {
      const oldest = this.#stoppedTurns.values().next().value;
      if (oldest === undefined) break;
      this.#stoppedTurns.delete(oldest);
    }
  }

  #cancelChild(child: ActiveChild): Effect.Effect<void> {
    if (!child.cancelled) {
      child.cancelled = true;
      child.cancel?.();
    }
    if (!child.stopPromise && child.client) {
      child.stopPromise = this.#stopTracked(child.client);
    }
    const pending = child.stopPromise;
    return pending ? Effect.promise(() => pending) : Effect.void;
  }

  stopTurn(turnId: string): void {
    this.#rememberStoppedTurn(turnId);
    this.#forgetMatchingRunning((running) => running.turnId === turnId);
    for (const child of this.#active) {
      if (child.turnId !== turnId) continue;
      void Effect.runPromise(this.#cancelChild(child));
    }
  }

  stopAgent(agentId: string): void {
    this.#evictWarmAgent(agentId);
    this.#forgetMatchingRunning((running) => running.agentId === agentId);
    for (const child of this.#active) {
      if (child.agentId !== agentId) continue;
      void Effect.runPromise(this.#cancelChild(child));
    }
  }

  stopThread(threadId: string): void {
    this.#forgetMatchingRunning((running) => running.threadId === threadId);
    for (const child of this.#active) {
      if (child.threadId !== threadId) continue;
      void Effect.runPromise(this.#cancelChild(child));
    }
  }

  dispose(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      this.#disposing = true;
      this.#forgetMatchingRunning(() => true);
      const children = [...this.#active];
      const warmEntries = this.#warmPool.splice(0, this.#warmPool.length);
      for (const entry of warmEntries) this.#detachWarmEntry(entry);
      const pendingStops = [...this.#stoppingClients];
      yield* Effect.all(
        [
          Effect.forEach(children, (child) => this.#cancelChild(child), {
            concurrency: "unbounded",
            discard: true,
          }),
          Effect.forEach(warmEntries, (entry) => stopToolless(entry.client).pipe(Effect.ignore), {
            concurrency: "unbounded",
            discard: true,
          }),
          Effect.promise(() => Promise.allSettled(pendingStops)),
        ],
        { concurrency: "unbounded", discard: true },
      );
    });
  }

  readonly run = Effect.fn("DelegatedSubagentRunner.run")(function* (
    this: DelegatedSubagentRunner,
    context: {
      agent: DelegatedSubagentParent;
      threadId: string;
      turnId: string;
      answerBeforeMs?: number;
    },
    rawInput: DelegateTaskInput,
  ): Effect.fn.Return<DelegateTaskOutcome, DelegatedSubagentFailed> {
    if (this.#disposing || this.#stoppedTurns.has(context.turnId)) {
      return yield* new DelegatedSubagentFailed({ reason: "Subagent cancelled.", stopped: true });
    }
    const input = yield* Effect.try({
      try: () => delegateTaskToolSchema.parse(rawInput),
      catch: (error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) }),
    });
    if (context.answerBeforeMs === undefined) {
      return yield* this.#runTask(context, input);
    }
    const answerAt = Date.now() + context.answerBeforeMs;
    const key = delegationKey(context.agent.id, context.threadId, context.turnId, input);
    const running = this.#running.get(key) ?? (yield* this.#startDetached(key, context, input));
    const waited = yield* Deferred.await(running.result).pipe(Effect.timeoutOption(Math.max(0, answerAt - Date.now())));
    if (Option.isNone(waited)) return stillRunningDelegation(running);
    this.#forgetRunning(key, running);
    if (Result.isFailure(waited.value)) return yield* waited.value.failure;
    return waited.value.success;
  }).bind(this);

  readonly #startDetached = Effect.fn("DelegatedSubagentRunner.startDetached")(function* (
    this: DelegatedSubagentRunner,
    key: string,
    context: {
      agent: DelegatedSubagentParent;
      threadId: string;
      turnId: string;
    },
    input: DelegateTaskInput,
  ) {
    const running: RunningDelegation = {
      key,
      agentId: context.agent.id,
      threadId: context.threadId,
      turnId: context.turnId,
      startedAt: Date.now(),
      title: this.#redact(input.title ?? defaultTitle(input.task)),
      role: input.role ?? null,
      result: Deferred.makeUnsafe(),
      consumed: Deferred.makeUnsafe(),
    };
    this.#running.set(key, running);
    yield* this.#runTask(context, input, running).pipe(
      Effect.result,
      Deferred.into(running.result),
      Effect.andThen(Effect.raceFirst(Deferred.await(running.consumed), Effect.sleep(FINISHED_DELEGATION_KEPT))),
      Effect.ensuring(Effect.sync(() => this.#forgetRunning(key, running))),
      Effect.forkIn(this.#deps.scope(), { startImmediately: true }),
    );
    return running;
  });

  readonly #runTask = Effect.fn("DelegatedSubagentRunner.runTask")(function* (
    this: DelegatedSubagentRunner,
    context: {
      agent: DelegatedSubagentParent;
      threadId: string;
      turnId: string;
    },
    input: DelegateTaskInput,
    running?: RunningDelegation,
  ) {
    if (this.#disposing || this.#stoppedTurns.has(context.turnId)) {
      return yield* new DelegatedSubagentFailed({ reason: "Subagent cancelled.", stopped: true });
    }
    if (this.#active.size >= MAX_DELEGATED_SUBAGENTS) {
      return yield* new DelegatedSubagentFailed({
        reason: `Too many delegated subagents are already running (limit ${MAX_DELEGATED_SUBAGENTS}). Wait for one to finish.`,
      });
    }
    const active: ActiveChild = {
      agentId: context.agent.id,
      threadId: context.threadId,
      turnId: context.turnId,
      client: null,
      childThreadId: null,
      childTurnId: null,
      turnStarted: false,
      earlyFinish: false,
      cancel: null,
      stopPromise: null,
      cancelled: false,
      openQuestions: 0,
      questionsOpenSince: 0,
      questionsMs: 0,
    };
    this.#active.add(active);
    if (running) running.child = active;

    let row: ConversationSubagent | null = null;
    let settled = false;
    let clientOwnedByAcquire = false;
    let emitTimer: ReturnType<typeof setTimeout> | null = null;
    let lastStepEmitAt = 0;
    const clearEmitTimer = () => {
      if (emitTimer === null) return;
      clearTimeout(emitTimer);
      emitTimer = null;
    };
    const emitNow = () => {
      clearEmitTimer();
      if (!row) return;
      this.#deps.upsertSubagent(context.agent.id, context.threadId, context.turnId, cloneSubagent(row));
    };
    const emitStep = () => {
      if (!row) return;
      const now = Date.now();
      if (lastStepEmitAt === 0 || now - lastStepEmitAt >= STEP_EMIT_COALESCE_MS) {
        lastStepEmitAt = now;
        emitNow();
        return;
      }
      if (emitTimer !== null) return;
      emitTimer = setTimeout(
        () => {
          emitTimer = null;
          lastStepEmitAt = Date.now();
          if (row && !settled) {
            this.#deps.upsertSubagent(context.agent.id, context.threadId, context.turnId, cloneSubagent(row));
          }
        },
        STEP_EMIT_COALESCE_MS - (now - lastStepEmitAt),
      );
      emitTimer.unref?.();
    };

    return yield* Effect.gen({ self: this }, function* () {
      yield* recheckRequestedProviders(
        [{ provider: input.provider, model: input.model, reasoningEffort: input.reasoningEffort }],
        this.#deps,
      );
      if (active.cancelled || this.#disposing || this.#stoppedTurns.has(context.turnId)) {
        return yield* new DelegatedSubagentFailed({ reason: "Subagent cancelled.", stopped: true });
      }
      const resolved = yield* Effect.try({
        try: () => resolveDelegatedModel(context.agent, input, this.#deps),
        catch: (error) => {
          if (input.provider) this.evictProvider(input.provider);
          return new DelegatedSubagentFailed({ reason: this.#errorReason(error) });
        },
      });

      const role = input.role ?? null;
      const useTools = input.tools ?? true;
      const readOnlyRole = !useTools || (role !== null && READ_ONLY_ROLES.has(role));
      const asksForChanges =
        !readOnlyRole && !workspaceAccessEnforced(context.agent) && !this.#deps.autoApproves(context.agent.id);
      const readOnly = readOnlyRole || asksForChanges;

      if (!useTools && resolved.provider === "muse") {
        return yield* new DelegatedSubagentFailed({
          reason: "Muse does not support delegated subagents with tools disabled.",
        });
      }
      const appServers = useTools
        ? yield* this.#deps.apps?.servers(context.agent.id, context.threadId) ?? Effect.succeed([])
        : [];
      if (asksForChanges && (resolved.provider !== "codex" || appServers.length === 0)) {
        return yield* new DelegatedSubagentFailed({
          reason: `This agent requires user approval before running write tools. Use role research or review, or pass tools: false.${
            appServers.length > 0
              ? " To change something in a connected app, use provider codex: OpenBot asks the user before each change."
              : ""
          }`,
        });
      }
      if (
        useTools &&
        (workspaceAccessEnforced(context.agent) || readOnly) &&
        workspaceOnlyUnavailable(resolved.provider)
      ) {
        return yield* new DelegatedSubagentFailed({
          reason: workspaceAccessEnforced(context.agent)
            ? workspaceOnlyRefusedText(resolved.provider)
            : sourceText(
                resolved.provider === "muse"
                  ? "error.agent.subagentReadOnlyToolsRequired"
                  : "error.agent.subagentReadOnlyUnavailable",
                { provider: agentProviderName(resolved.provider) },
              ),
        });
      }

      const runsAppsFreely = this.#deps.autoApproves(context.agent.id) && !workspaceAccessEnforced(context.agent);
      const apps: ChildApps =
        appServers.length === 0
          ? "off"
          : asksForChanges
            ? "ask-changes"
            : runsAppsFreely || resolved.provider === "codex"
              ? "on"
              : "need-approval";
      const sharedRoot = this.#deps.sharedRoot();
      const confinement = buildSubagentConfinement(resolved.provider, context.agent, sharedRoot, useTools, readOnly);
      const poolKey = warmClientKey(resolved.provider, resolved.accountId, useTools, confinement);
      const epoch = this.#epochFor(resolved.provider);
      const warm = offersApps(apps) ? null : this.#checkoutWarmClient(poolKey);
      if (warm) {
        active.client = warm.client;
      } else {
        yield* this.#deps
          .ensureProvider(resolved.provider)
          .pipe(Effect.mapError((error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) })));
        if (active.cancelled || this.#disposing || this.#stoppedTurns.has(context.turnId)) {
          return yield* new DelegatedSubagentFailed({ reason: "Subagent cancelled.", stopped: true });
        }
      }

      const taskId = `delegate:${randomUUID()}`;
      const title = this.#redact(input.title ?? defaultTitle(input.task));
      if (running) {
        running.taskId = taskId;
        running.provider = resolved.provider;
        running.model = resolved.model.id;
      }
      const startedAtMs = Date.now();
      row = {
        id: taskId,
        title,
        provider: resolved.provider,
        agentType: role,
        prompt: this.#redact(input.task),
        status: "running",
        startedAt: new Date(startedAtMs).toISOString(),
        endedAt: null,
        steps: [],
        error: null,
      };
      emitNow();

      const cache: WarmClientCache = warm?.cache ?? {};
      const reused = warm !== null;
      let executionSucceeded = false;
      const outcome = yield* Effect.acquireUseRelease(
        Effect.gen({ self: this }, function* () {
          const client =
            warm?.client ??
            (yield* Effect.try({
              try: () =>
                this.#deps.createSubagentClient(
                  resolved.provider,
                  resolved.accountId,
                  useTools,
                  confinement,
                  offersApps(apps),
                ),
              catch: (error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) }),
            }));
          active.client = client;
          if (active.cancelled || this.#disposing || this.#stoppedTurns.has(context.turnId)) {
            active.stopPromise ??= this.#stopTracked(client);
            return yield* new DelegatedSubagentFailed({ reason: "Subagent cancelled.", stopped: true });
          }
          const tempDir = useTools
            ? null
            : yield* Effect.tryPromise({
                try: () => mkdtemp(join(tmpdir(), "openbot-subagent-")),
                catch: (error) => {
                  active.stopPromise ??= this.#stopTracked(client);
                  return new DelegatedSubagentFailed({ reason: String(error) });
                },
              });
          clientOwnedByAcquire = true;
          return { client, cwd: tempDir ?? context.agent.workspacePath, tempDir };
        }),
        ({ client, cwd }) =>
          this.#executeChild(
            client,
            reused,
            cache,
            cwd,
            sharedRoot,
            resolved.model,
            resolved.accountId,
            input.task,
            role,
            useTools,
            readOnly,
            apps,
            appServers,
            context.agent,
            active,
            (step) => {
              if (row && pushSubagentStep(row, step)) emitStep();
            },
          ).pipe(
            Effect.raceFirst(failAtTaskLimit(active)),
            Effect.filterOrFail(
              (answer) => answer.trim() !== "",
              () => new DelegatedSubagentFailed({ reason: sourceText("error.agent.subagentNoAnswer") }),
            ),
            Effect.tap(() =>
              Effect.sync(() => {
                executionSucceeded = true;
              }),
            ),
          ),
        ({ client, tempDir }) =>
          Effect.gen({ self: this }, function* () {
            active.cancel = null;
            let pooled = false;
            const canRelease = Boolean(client.releaseThread || client.deleteThread);
            if (
              executionSucceeded &&
              !offersApps(apps) &&
              !active.earlyFinish &&
              canRelease &&
              !active.cancelled &&
              !this.#disposing &&
              this.#epochFor(resolved.provider) === epoch &&
              client.running &&
              active.childThreadId !== null
            ) {
              const threadId = active.childThreadId;
              const cleaned = yield* Effect.gen(function* () {
                if (client.deleteThread) yield* client.deleteThread(threadId);
                if (client.releaseThread) yield* client.releaseThread(threadId, false);
              }).pipe(
                Effect.as(true),
                Effect.timeoutOrElse({
                  duration: Duration.millis(WARM_RELEASE_TIMEOUT_MS),
                  orElse: () => Effect.succeed(false),
                }),
                Effect.catch(() => Effect.succeed(false)),
              );
              if (cleaned && !active.cancelled && !this.#disposing && this.#epochFor(resolved.provider) === epoch) {
                pooled = this.#returnWarmClient(poolKey, resolved.provider, context.agent.id, client, cache);
              }
            }
            if (!pooled) {
              if (executionSucceeded && !active.earlyFinish && !active.cancelled && !this.#disposing) {
                active.stopPromise ??= this.#stopTracked(client);
              } else {
                active.stopPromise ??= this.#stopTracked(client);
                const pending = active.stopPromise;
                yield* Effect.promise(() => pending);
              }
            }
            if (tempDir) {
              yield* Effect.tryPromise({
                try: () => rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
                catch: (cause) => cause,
              }).pipe(
                Effect.tapError((cause) =>
                  Effect.sync(() => logger.warn("Could not remove delegated subagent temp folder.", toLogValue(cause))),
                ),
                Effect.ignore,
              );
            }
          }),
      ).pipe(Effect.result);

      const endedAt = new Date().toISOString();
      if (Result.isFailure(outcome)) {
        const failure = outcome.failure;
        const status = active.cancelled || failure.stopped ? "stopped" : "failed";
        const safeReason = this.#redact(failure.reason);
        if (row) endSubagent(row, status, endedAt, status === "failed" ? safeReason : null);
        settled = true;
        emitNow();
        return yield* new DelegatedSubagentFailed({ reason: safeReason, stopped: status === "stopped" });
      }

      const summary = this.#redact(outcome.success.trim());
      if (row) {
        if (summary) pushSubagentReport(row, summary);
        endSubagent(row, "completed", endedAt);
      }
      settled = true;
      emitNow();

      return {
        taskId,
        title,
        provider: resolved.provider,
        model: resolved.model.id,
        role,
        status: "completed",
        durationMs: Math.max(0, Date.now() - startedAtMs),
        summary,
      } satisfies DelegateTaskResult;
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          clearEmitTimer();
          if (!clientOwnedByAcquire && active.client) {
            active.stopPromise ??= this.#stopTracked(active.client);
          }
          this.#active.delete(active);
          if (row && !settled) {
            settled = true;
            endSubagent(row, "stopped", new Date().toISOString(), null);
            emitNow();
          }
        }),
      ),
    );
  });

  readonly #codexToolConfig = Effect.fn("DelegatedSubagentRunner.codexToolConfig")(function* (
    this: DelegatedSubagentRunner,
    client: AgentClient,
    cache: WarmClientCache,
    parent: DelegatedSubagentParent,
    sharedRoot: string,
    writeAreas: readonly string[],
    workspaceRoots: readonly string[],
    readOnly: boolean,
    asksForChanges: boolean,
  ) {
    const readMcp =
      cache.mcpServers !== undefined
        ? Effect.succeed(cache.mcpServers)
        : client.request("config/read", { includeLayers: false }, decodeRecordResponse).pipe(
            Effect.mapError((error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) })),
            Effect.map((read) => {
              const servers = getRecord(getRecord(read, "config"), "mcp_servers");
              cache.mcpServers = servers;
              return servers;
            }),
          );
    const readSandbox = readOnly
      ? Effect.succeed<DynamicRecord>({})
      : codexSandboxConfig(parent, sharedRoot, writeAreas, workspaceRoots).pipe(
          Effect.mapError((error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) })),
        );
    const [configured, sandbox] = yield* Effect.all([readMcp, readSandbox], { concurrency: "unbounded" });
    return {
      ...sandbox,
      agents: { enabled: false },
      features: {
        multi_agent: false,
        multi_agent_v2: false,
        collab: false,
        ...(asksForChanges ? { apps: false } : {}),
      },
      mcp_servers: codexTurnedOffServers(configured),
    };
  });

  readonly #executeChild = Effect.fn("DelegatedSubagentRunner.executeChild")(function* (
    this: DelegatedSubagentRunner,
    client: AgentClient,
    reused: boolean,
    cache: WarmClientCache,
    cwd: string,
    sharedRoot: string,
    model: AgentModelOption,
    accountId: string | undefined,
    task: string,
    role: DelegateTaskRole | null,
    useTools: boolean,
    readOnly: boolean,
    apps: ChildApps,
    appServers: readonly McpServerConfig[],
    parent: DelegatedSubagentParent,
    active: ActiveChild,
    onStep: (step: ConversationSubagentStep) => void,
  ) {
    const instructions = childInstructions(role, useTools, readOnly, apps);
    const asker = offersApps(apps) ? { name: model.name, servers: appServers.map(({ name }) => name) } : null;
    const completion = yield* Effect.forkChild(
      this.#awaitChildTurn(client, parent, sharedRoot, useTools, readOnly, asker, active, onStep),
      { startImmediately: true },
    );
    if (active.cancelled) return yield* new DelegatedSubagentFailed({ reason: "Subagent cancelled.", stopped: true });

    const writeAreas = useTools ? this.#deps.writeAreas() : [];
    const startEffect = reused
      ? Effect.void
      : startToolless(client).pipe(
          Effect.mapError((error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) })),
        );
    const workspaceEffect: Effect.Effect<
      { cwd: string; sharedRoot: string; runtimeWorkspaceRoots: string[] },
      DelegatedSubagentFailed
    > = useTools
      ? providerWorkspace(parent, client.provider, sharedRoot, writeAreas).pipe(
          Effect.mapError((error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) })),
        )
      : Effect.succeed({ cwd, sharedRoot, runtimeWorkspaceRoots: [] });
    const [, workspace] = yield* Effect.all([startEffect, workspaceEffect], { concurrency: "unbounded" });
    if (active.cancelled) return yield* new DelegatedSubagentFailed({ reason: "Subagent cancelled.", stopped: true });

    const effectiveCwd = useTools ? workspace.cwd : cwd;
    let config: DynamicRecord | undefined;
    let appParams: DynamicRecord = offersApps(apps)
      ? { openbotAgentId: parent.id, computerUse: false, withoutPeerMcpServers: true }
      : {};
    if (!useTools) {
      if (cache.toollessConfig === undefined) {
        cache.toollessConfig = yield* toollessConfig(client, "text").pipe(
          Effect.mapError((error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) })),
        );
      }
      config = cache.toollessConfig;
    } else if (client.provider === "codex") {
      config = yield* this.#codexToolConfig(
        client,
        cache,
        parent,
        sharedRoot,
        writeAreas,
        workspace.runtimeWorkspaceRoots,
        readOnly,
        apps === "ask-changes",
      );
      if (offersApps(apps) && this.#deps.apps) {
        const { config: appConfig, ...codexParams } = yield* this.#deps.apps
          .codexParams(parent.id, client, appServers, !this.#deps.autoApproves(parent.id))
          .pipe(Effect.mapError((error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) })));
        config = { ...config, ...appConfig };
        appParams = codexParams;
      }
    }
    const approvalPolicy = offersApps(apps) && client.provider === "codex" ? "on-request" : "never";
    const sandbox = readOnly ? "read-only" : codexSandboxMode(parent);
    const workspaceOnly = useTools && workspaceAccessEnforced(parent);
    const excludedFolders = useTools ? workspaceExcludedFolders(parent) : [];
    const startThread = client
      .request(
        "thread/start",
        {
          cwd: effectiveCwd,
          model: model.id,
          effort: model.defaultReasoningEffort,
          ephemeral: true,
          persistSession: false,
          profileGeneration: !useTools,
          delegatedSubagent: true,
          promptCache: true,
          sandbox,
          workspaceOnly,
          excludedFolders,
          writeAreas,
          approvalPolicy,
          dynamicTools: [],
          runtimeWorkspaceRoots: workspace.runtimeWorkspaceRoots,
          environments: [],
          baseInstructions: instructions.base,
          developerInstructions: instructions.developer,
          ...appParams,
          ...(config ? { config } : {}),
        },
        decodeRecordResponse,
      )
      .pipe(Effect.mapError((error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) })));
    const readSandboxPolicy =
      useTools && client.provider === "codex" && !readOnly
        ? codexSandboxPolicy(parent, "codex", sharedRoot, writeAreas, workspace.runtimeWorkspaceRoots).pipe(
            Effect.mapError((error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) })),
          )
        : Effect.succeed(undefined);
    const [thread, sandboxPolicy] = yield* Effect.all([startThread, readSandboxPolicy], { concurrency: "unbounded" });
    const childThreadId = getString(getRecord(thread, "thread"), "id");
    if (!childThreadId) {
      return yield* new DelegatedSubagentFailed({ reason: sourceText("error.agent.subagentStartFailed") });
    }
    active.childThreadId = childThreadId;
    if (active.cancelled) return yield* new DelegatedSubagentFailed({ reason: "Subagent cancelled.", stopped: true });

    active.turnStarted = true;
    const turnResponse = yield* client
      .request(
        "turn/start",
        {
          threadId: childThreadId,
          cwd: effectiveCwd,
          approvalPolicy,
          input: [{ type: "text", text: task.replaceAll("\0", "") }],
          model: model.id,
          effort: model.defaultReasoningEffort,
          ...(sandboxPolicy ? { sandboxPolicy } : {}),
          ...(client.provider === "codex" ? this.#cyberAccessProgram(parent, model.id, accountId) : {}),
        },
        decodeRecordResponse,
      )
      .pipe(Effect.mapError((error) => new DelegatedSubagentFailed({ reason: this.#errorReason(error) })));
    active.childTurnId = getString(getRecord(turnResponse, "turn"), "id");
    return yield* Fiber.join(completion);
  });

  #cyberAccessProgram(
    parent: DelegatedSubagentParent,
    modelId: string,
    accountId: string | undefined,
  ): { cyberAccessProgram?: CyberAccessProgram } {
    const secondary = accountId !== undefined && accountId !== DEFAULT_PROVIDER_ACCOUNT_ID;
    const models = secondary ? this.#deps.accountModels("codex", accountId) : this.#deps.listModels();
    const model = models.find((candidate) => candidate.provider === "codex" && candidate.id === modelId);
    return cyberAccessProgramForTurn(parent.cyberAccessProgram, model);
  }

  #awaitChildTurn(
    client: AgentClient,
    parent: DelegatedSubagentParent,
    sharedRoot: string,
    useTools: boolean,
    readOnly: boolean,
    asker: Omit<McpAsker, "redact"> | null,
    active: ActiveChild,
    onStep: (step: ConversationSubagentStep) => void,
  ): Effect.Effect<string, DelegatedSubagentFailed> {
    return Effect.callback<string, DelegatedSubagentFailed>((resume) => {
      const answers = new Map<string, string>();
      const commentary = new Set<string>();
      const answer = () => [...answers.values()].join("");
      let lastError: string | null = null;
      let done = false;
      const ended = new AbortController();
      const finish = (effect: Effect.Effect<string, DelegatedSubagentFailed>) => {
        if (done) return;
        done = true;
        cleanup();
        resume(effect);
      };
      active.cancel = () =>
        finish(Effect.fail(new DelegatedSubagentFailed({ reason: "Subagent cancelled.", stopped: true })));
      if (active.cancelled) {
        active.cancel();
        return Effect.void;
      }
      const exit = () =>
        finish(
          Effect.fail(
            new DelegatedSubagentFailed({
              reason: active.cancelled
                ? "Subagent cancelled."
                : (lastError ?? sourceText("error.agent.subagentDisconnected")),
              stopped: active.cancelled,
            }),
          ),
        );
      const request = (req: AppServerRequest) => {
        if (req.method.endsWith("/requestApproval")) {
          const reqThreadId = getString(req.params, "threadId");
          const sameThread =
            reqThreadId === null || (active.childThreadId !== null && reqThreadId === active.childThreadId);
          const decision =
            sameThread &&
            allowSubagentApproval(
              req,
              parent,
              sharedRoot,
              useTools,
              readOnly,
              asker !== null,
              this.#deps.autoApproves(parent.id),
            )
              ? "accept"
              : "decline";
          client.respond(req.id, { decision });
          return;
        }
        if (asker && this.#deps.apps && req.method === "mcpServer/elicitation/request" && isRecord(req.params)) {
          if (active.childThreadId === null || getString(req.params, "threadId") !== active.childThreadId) {
            client.respond(req.id, { action: "decline", content: null, _meta: null });
            return;
          }
          const { threadId, turnId } = active;
          openQuestion(active);
          void Effect.runPromise(
            this.#deps.apps.ask(
              {
                provider: client.provider,
                threadId,
                turnId,
                params: req.params,
                asker: { ...asker, redact: (text) => this.#redact(text) },
              },
              req.signal ? AbortSignal.any([ended.signal, req.signal]) : ended.signal,
            ),
          ).then((result) => {
            closeQuestion(active);
            if (!done && client.running) client.respond(req.id, result);
          });
          return;
        }
        client.respondError(req.id, {
          code: -32601,
          message: "Interactive prompts and OpenBot management tools are unavailable in a delegated subagent.",
        });
      };
      const notification = (event: AppServerNotification) => {
        const params = event.params;
        const eventThreadId = getString(params, "threadId");
        if (eventThreadId !== null) {
          if (active.childThreadId === null || eventThreadId !== active.childThreadId) return;
        }
        if (event.method === "error") {
          const message = getString(params, "message") ?? getString(getRecord(params, "error"), "message");
          if (message) lastError = message;
        }
        if (event.method === "item/started" || event.method === "item/completed") {
          if (!active.turnStarted) return;
          const item = getRecord(params, "item");
          if (item) {
            const id = getString(item, "id");
            const type = getString(item, "type");
            const phase = getString(item, "phase");
            if (id && phase === "commentary") commentary.add(id);
            const step = delegatedChildStep(item, (text) => this.#redact(text));
            if (step) onStep(step);
            if (event.method === "item/completed" && type === "agentMessage" && id) {
              if (phase === "commentary") {
                answers.delete(id);
              } else {
                const text = getString(item, "text") || answers.get(id) || answer();
                answers.clear();
                answers.set(id, text);
              }
            }
          }
        }
        if (event.method === "item/agentMessage/delta") {
          if (!active.turnStarted) return;
          const id = getString(params, "itemId") ?? "";
          if (!commentary.has(id)) {
            answers.set(id, (answers.get(id) ?? "") + (getString(params, "delta") ?? ""));
          }
        }
        if (event.method === "turn/completed") {
          if (!active.turnStarted) return;
          const turn = getRecord(params, "turn");
          const turnId = getString(turn, "id");
          if (turnId !== null && active.childTurnId !== null && turnId !== active.childTurnId) return;
          const status = getString(turn, "status");
          const turnError = getString(getRecord(turn, "error"), "message");
          if (turnError) lastError = turnError;
          if (status === "completed") finish(Effect.succeed(answer()));
          else if (status === "interrupted" || active.cancelled)
            finish(Effect.fail(new DelegatedSubagentFailed({ reason: "Subagent cancelled.", stopped: true })));
          else {
            finish(
              Effect.fail(
                new DelegatedSubagentFailed({ reason: lastError ?? sourceText("error.agent.subagentFailed") }),
              ),
            );
          }
        }
        if (answer().length > DELEGATED_ANSWER_LIMIT) {
          active.earlyFinish = true;
          finish(Effect.succeed(answer().slice(0, DELEGATED_ANSWER_LIMIT)));
        }
      };
      const cleanup = () => {
        active.cancel = null;
        ended.abort();
        client.off("exit", exit);
        client.off("request", request);
        client.off("notification", notification);
      };
      client.once("exit", exit);
      client.on("request", request);
      client.on("notification", notification);
      return Effect.sync(cleanup);
    });
  }
}
