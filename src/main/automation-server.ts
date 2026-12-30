import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AgentDefaults,
  type AgentInstructionsFile,
  type AgentModelChoice,
  type AgentModelOption,
  type AgentSummary,
  agentAutomationAllowed,
  agentAutomationLevel,
  agentAutomationViewAllowed,
  type CreateRoutineInput,
  type DeleteRoutineInput,
  isAgentModel,
  isAgentProvider,
  isProviderAccountId,
  isReasoningEffort,
  type QueueDelivery,
  type Routine,
  type RoutineRun,
  type SaveAgentInstructionsInput,
  type UpdateAgentInput,
  type UpdateRoutineInput,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { ContextResetBusyError } from "@openbot/contracts/team-protocol/context-reset-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, type LogValue, registerSecretValue, toLogValue } from "@openbot/logging";
import { RoutineInputError } from "@openbot/team-client/routine-schedule";
import { userErrorMessage } from "@openbot/user-errors";
import { Effect, Exit, Schema, Scope, Semaphore } from "effect";
import { AgentSettingsRefused } from "../backend/agent/agent-settings-refused";
import {
  ForbiddenAttentionAnswer,
  InactiveAttentionRequest,
  UnlistedPromptAnswer,
} from "../backend/agent/inactive-attention-request";
import {
  type HiddenModels,
  type ModelRequest,
  type ProviderStatusRow,
  requestedRuntime,
  requestModels,
  requireRunnableChange,
} from "../backend/agent/model-tools";
import { onlyAnnouncesNextStep } from "../backend/agent/plan-continuation";
import { ProviderUnavailableError } from "../backend/agent/provider-unavailable";
import type { ScriptRoutineRun } from "../backend/agent/routine-scheduler";
import type { AgentActivity, AgentLifecycleFailed, AgentService } from "../backend/agent-service";
import { writeFileAtomically } from "../backend/atomic-json-file";
import { AUTOMATION_HEADERS_FILE, AUTOMATION_TOKEN_FILE, AUTOMATION_URL_FILE } from "../backend/automation-command";
import { causeHelpers, runCauseEffect } from "../backend/effect-boundary";
import {
  type AgentAvatarIdentity,
  type AgentAvatarRenderOptions,
  type AgentAvatarState,
  agentAvatarFps,
  agentAvatarVersion,
  DEFAULT_AVATAR_PNG_FRAMES,
  DEFAULT_AVATAR_PNG_SIZE,
  MAX_AVATAR_PNG_FRAMES,
  MAX_AVATAR_PNG_SIZE,
  MAX_AVATAR_SPRITE_WIDTH,
  MIN_AVATAR_PNG_SIZE,
  normalizeAvatarState,
} from "./agent-avatar-version";
import { AgentInstructionsRefusedError } from "./agent-instructions-files";
import { readBodyWithin } from "./http-body";
import { parseCreateRoutine, parseUpdateRoutine } from "./ipc/agent-inputs";
import { listenLoopback } from "./listen-loopback";
import { HttpError } from "./team-api/http-error";
import { approvalDecision, promptAnswers } from "./team-api/request-helpers";

const logger = createOpenBotLogger("automation");
const SERVER_NAME_HEADER = "x-openbot-server-name";

const INTERNAL_ERROR = "internal error";
const HOUR_MS = 60 * 60 * 1000;
const BODY_LIMIT_BYTES = 32 * 1024;
const RUN_PATH = /^\/v1\/agents\/([^/]+)\/routines\/([^/]+)\/run$/;
const INSTRUCTIONS_BODY_LIMIT_BYTES = 256 * 1024;
const LONG_TEXT_BODY_LIMIT_BYTES = 1024 * 1024;
const AGENT_PATH =
  /^\/v1\/agents\/([^/]+)\/(avatar|messages|pending|settings|profile|instructions|agents|routines|context\/clear|deliveries\/([^/]+)|prompts\/([^/]+)\/answer|approvals\/([^/]+)\/respond|routines\/([^/]+)\/delete|routines\/([^/]+))$/;
type DeliveryState = Pick<QueueDelivery, "recipientAgentId" | "turnId" | "error" | "status"> & {
  earlierTurnIds?: readonly string[];
};

function hasEnded(status: DeliveryState["status"]): boolean {
  return status === "completed" || status === "cancelled" || status === "failed" || status === "interrupted";
}

class AutomationServerFailed extends Schema.TaggedError<AutomationServerFailed>()("AutomationServerFailed", {
  cause: Schema.Defect(),
}) {}

const { io: automationIO, rewrap: toAutomationServerFailed } = causeHelpers(AutomationServerFailed);

type AgentRuntime = Pick<AgentSummary, "provider" | "model" | "reasoningEffort" | "providerAccountId">;
export type UpdatedAgent = AgentRuntime & Pick<AgentSummary, "id" | "name" | "title" | "description">;
type AgentChange<Result> = Effect.Effect<Result, { readonly cause: unknown }>;

export interface AutomationTeammateInput {
  parentId: string;
  name: string;
  description: string;
  title?: string;
  initialMessage: string;
  operationId?: string;
  runtime: Pick<UpdateAgentInput, "provider" | "model" | "reasoningEffort"> & { providerAccountId?: string };
}

type ScriptRun = Pick<ScriptRoutineRun, "id" | "deliveryId" | "status" | "error" | "waitMatched" | "wokenWaitId">;

export interface AutomationServerOptions {
  root: string;
  serverName: () => string | null;
  listAgents: () => readonly (AgentRuntime &
    AgentAvatarIdentity &
    Pick<AgentSummary, "name" | "allowAutomation" | "automationLevel">)[];
  renderAvatar: (
    agent: AgentAvatarIdentity,
    options: AgentAvatarRenderOptions,
  ) => Promise<{ bytes: Uint8Array; fallback?: boolean }>;
  agentDefaults: () => AgentDefaults;
  agentModels: (choice: Pick<AgentModelChoice, "provider" | "providerAccountId">) => AgentModelOption[];
  poolModel: (provider: AgentModelOption["provider"], model: string) => AgentModelOption | undefined;
  hiddenModels?: HiddenModels;
  providerStatuses: () => readonly ProviderStatusRow[];
  listRoutines: (agentId: string) => readonly Routine[];
  createRoutine: (input: CreateRoutineInput) => Routine;
  updateRoutine: (input: UpdateRoutineInput) => Routine;
  deleteRoutine: (input: DeleteRoutineInput) => Effect.Effect<void, { readonly cause: unknown }>;
  readInstructions: (agentId: string) => Promise<AgentInstructionsFile>;
  saveInstructions: (input: SaveAgentInstructionsInput) => Promise<AgentInstructionsFile>;
  createTeammate: (input: AutomationTeammateInput) => Effect.Effect<UpdatedAgent, { readonly cause: unknown }>;
  runRoutine: (input: {
    agentId: string;
    routineId: string;
    payload: string;
    waitId?: string;
  }) => Effect.Effect<ScriptRun, AgentLifecycleFailed>;
  sendMessage: AgentService["sendQueuedMessage"];
  agentActivity: AgentService["agentActivity"];
  getLocalAttention: AgentService["getLocalAttention"];
  respondToLocalAttention: AgentService["respondToLocalAttention"];
  delivery: (deliveryId: string) => DeliveryState | null;
  turnAnswer: (agentId: string, turnId: string) => string | null;
  updateAgent: (input: UpdateAgentInput) => AgentChange<UpdatedAgent>;
  clearAgentContext: (agentId: string) => AgentChange<void>;
}

export class AutomationServer {
  readonly #options: AutomationServerOptions;
  readonly #runs = new Map<string, number[]>();
  #server: Server | null = null;
  #port = 0;
  #token: Buffer = Buffer.alloc(0);
  readonly #lock = Semaphore.makeUnsafe(1);
  readonly #scope = Scope.makeUnsafe();
  #stopped = false;
  #filesClean = false;

  constructor(options: AutomationServerOptions) {
    this.#options = options;
  }

  readonly sync = Effect.fn("AutomationServer.sync")(function* (this: AutomationServer) {
    yield* this.#step(
      Effect.suspend(() => {
        const wanted =
          !this.#stopped &&
          this.#options.listAgents().some((agent) => agentAutomationViewAllowed(agent, this.#options.agentDefaults()));
        if (wanted && !this.#server) return this.#start();
        if (!wanted) return this.#close();
        return Effect.void;
      }),
    );
  }).bind(this);

  readonly requestSync = Effect.fn("AutomationServer.requestSync")(function* (this: AutomationServer) {
    yield* Effect.forkIn(this.sync(), this.#scope, { startImmediately: true });
  }).bind(this);

  readonly removeStaleFiles = Effect.fn("AutomationServer.removeStaleFiles")(function* (this: AutomationServer) {
    yield* this.#step(this.#close());
  }).bind(this);

  readonly stop = Effect.fn("AutomationServer.stop")(function* (this: AutomationServer) {
    this.#stopped = true;
    yield* Scope.close(this.#scope, Exit.void);
    yield* this.#step(this.#close());
  }).bind(this);

  #step(step: Effect.Effect<void, AutomationServerFailed>): Effect.Effect<void> {
    return this.#lock.withPermit(
      step.pipe(
        Effect.catch((error) =>
          Effect.sync(() => logger.warn("The automation server could not change state.", error.cause)),
        ),
        Effect.uninterruptible,
      ),
    );
  }

  readonly #start = Effect.fn("AutomationServer.start")(function* (this: AutomationServer) {
    const token = randomBytes(32).toString("base64url");
    registerSecretValue(token);
    const server = createServer((request, response) => void this.#handle(request, response));
    const port = yield* automationIO(() =>
      listenLoopback(server, () => new Error("Unable to bind the automation server.")),
    );
    this.#server = server;
    this.#port = port;
    this.#token = Buffer.from(token);
    this.#filesClean = false;
    const { root } = this.#options;
    yield* Effect.gen(function* () {
      yield* automationIO(() => mkdir(root, { recursive: true, mode: 0o700 }));
      if (process.platform !== "win32") yield* automationIO(() => chmod(root, 0o700));
      yield* writeAutomationFile(join(root, AUTOMATION_TOKEN_FILE), token);
      yield* writeAutomationFile(join(root, AUTOMATION_HEADERS_FILE), `Authorization: Bearer ${token}\n`);
      yield* writeAutomationFile(join(root, AUTOMATION_URL_FILE), `http://127.0.0.1:${port}`);
    }).pipe(Effect.catch((error) => Effect.andThen(this.#close(), Effect.fail(error))));
    logger.info(`The automation server listens on port ${this.#port}.`);
  }).bind(this);

  readonly #close = Effect.fn("AutomationServer.close")(function* (this: AutomationServer) {
    const server = this.#server;
    if (!server && this.#filesClean) return;
    this.#server = null;
    this.#token = Buffer.alloc(0);
    this.#runs.clear();
    const { root } = this.#options;
    yield* automationIO(() =>
      Promise.all(
        [AUTOMATION_URL_FILE, AUTOMATION_TOKEN_FILE, AUTOMATION_HEADERS_FILE].map((name) =>
          rm(join(root, name), { force: true }),
        ),
      ),
    );
    this.#filesClean = true;
    if (!server) return;
    server.closeAllConnections();
    yield* Effect.callback<void>((resume) => {
      server.close(() => resume(Effect.void));
    });
    logger.info("The automation server stopped.");
  }).bind(this);

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      if (request.headers.host !== `127.0.0.1:${this.#port}` || request.headers.origin !== undefined) {
        return send(response, 403, { error: "forbidden" });
      }
      if (!this.#authorized(request.headers.authorization)) return send(response, 401, { error: "unauthorized" });
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const path = url.pathname;
      if (path === "/v1/agents") {
        if (request.method !== "GET") return send(response, 405, { error: "method not allowed" });
        const serverName = this.#options.serverName();
        if (serverName) response.setHeader(SERVER_NAME_HEADER, encodeURIComponent(String(toLogValue(serverName))));
        return send(response, 200, this.#listAgents());
      }
      const agentMatch = AGENT_PATH.exec(path);
      if (agentMatch?.[1] && agentMatch[2]) {
        const agentId = decodePathPart(agentMatch[1]);
        if (agentId === null) return send(response, 404, { error: "not found" });
        const resource = agentMatch.slice(3).find((capture) => capture !== undefined);
        await this.#agentRequest(request, response, url, agentId, agentMatch[2], resource);
        return;
      }
      const match = RUN_PATH.exec(path);
      if (!match?.[1] || !match[2]) return send(response, 404, { error: "not found" });
      if (request.method !== "POST") return send(response, 405, { error: "method not allowed" });
      const agentId = decodePathPart(match[1]);
      const routineId = decodePathPart(match[2]);
      if (agentId === null || routineId === null) return send(response, 404, { error: "not found" });
      await this.#run(request, response, agentId, routineId);
    } catch (error) {
      if (error instanceof HttpError) return send(response, error.status, { error: error.message });
      if (error instanceof InactiveAttentionRequest) return send(response, 409, { error: error.message });
      if (error instanceof ForbiddenAttentionAnswer) return send(response, 403, { error: error.message });
      if (
        error instanceof AgentSettingsRefused ||
        error instanceof ContextResetBusyError ||
        error instanceof AgentInstructionsRefusedError
      )
        return send(response, 409, { error: error.message });
      if (error instanceof RoutineInputError || error instanceof UnlistedPromptAnswer)
        return send(response, 400, { error: error.message });
      logger.warn("An automation request failed.", error);
      const message =
        error instanceof ProviderUnavailableError ? userErrorMessage(error, INTERNAL_ERROR) : INTERNAL_ERROR;
      if (!response.headersSent) send(response, 500, { error: message });
    }
  }

  async #agentRequest(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    agentId: string,
    route: string,
    encodedRequestId: string | undefined,
  ): Promise<void> {
    if (route === "avatar") {
      const agent = this.#requireAgent(agentId, "view");
      if (request.method !== "GET") return send(response, 405, { error: "method not allowed" });
      const avatarOptions = avatarRenderOptions(url.searchParams);
      const version = agentAvatarVersion(agent);
      const etag = avatarEtag(version, avatarOptions);
      if (ifNoneMatchMatches(request.headers["if-none-match"], etag)) {
        response.writeHead(304, { etag, "cache-control": "private, no-cache" });
        response.end();
        return;
      }
      const { bytes, fallback } = await this.#options.renderAvatar(agent, avatarOptions);
      response.writeHead(200, {
        "content-type": "image/png",
        "content-length": String(bytes.byteLength),
        ...(fallback ? { "cache-control": "no-store" } : { etag, "cache-control": "private, no-cache" }),
        "x-avatar-frames": String(avatarOptions.frames),
        "x-avatar-fps": String(agentAvatarFps(avatarOptions.state, avatarOptions.frames)),
        "x-content-type-options": "nosniff",
      });
      response.end(bytes);
      return;
    }
    this.#requireAgent(agentId, "full");
    if (route.startsWith("deliveries/")) {
      if (request.method !== "GET") throw new HttpError(405, "method not allowed");
      return send(response, 200, this.#readDelivery(agentId, encodedRequestId));
    }
    if (route === "pending") {
      if (request.method !== "GET") return send(response, 405, { error: "method not allowed" });
      const pending = this.#options.getLocalAttention(agentId);
      return send(response, 200, {
        ...pending,
        prompts: pending.prompts.map((prompt) => ({
          ...prompt,
          questions: prompt.requiresOpenBot
            ? []
            : prompt.questions.map(({ id, header, question, detail, options, multiSelect }) => ({
                id,
                header,
                question,
                ...(detail ? { detail } : {}),
                options,
                ...(multiSelect ? { multiSelect: true } : {}),
              })),
        })),
      });
    }
    if (request.method === "GET" && route === "instructions")
      return send(response, 200, await this.#options.readInstructions(agentId));
    if (request.method === "GET" && route === "routines")
      return send(response, 200, this.#options.listRoutines(agentId).map(routineWithHiddenFields));
    if (request.method !== "POST") return send(response, 405, { error: "method not allowed" });
    if (route === "context/clear") return this.#resetConversation(agentId, response);
    const routineId = route.startsWith("routines/") ? decodeRequestId(encodedRequestId) : null;
    if (routineId !== null && route.split("/").length === 3) {
      await runCauseEffect(this.#options.deleteRoutine({ agentId, routineId }));
      logger.info(`A local script deleted routine ${routineId} of agent ${agentId}.`);
      return send(response, 200, { ok: true });
    }
    const value = await readJson(request, agentBodyLimit(route));
    const currentAgent = this.#requireAgent(agentId);
    if (route === "profile") {
      const updated = await runCauseEffect(this.#options.updateAgent({ agentId, ...profileRequest(value) }));
      logger.info(`A local script changed the profile of agent ${agentId}.`);
      return send(response, 200, {
        id: updated.id,
        name: updated.name,
        title: updated.title,
        description: updated.description,
      });
    }
    if (route === "instructions") {
      const text = value.text;
      if (!isString(text) || text.length > INPUT_LIMITS.agentInstructionsFile)
        throw new HttpError(400, "text is invalid.");
      if (value.expected !== undefined && !isString(value.expected)) throw new HttpError(400, "expected is invalid.");
      const current = (await this.#options.readInstructions(agentId)).text;
      const shown = shownText(current);
      if (losesHiddenValue(current, text))
        throw new HttpError(409, sourceText("error.agent.instructionsHiddenSecrets"));
      const expected = value.expected === undefined || value.expected === shown ? current : value.expected;
      const file = await this.#options.saveInstructions({ agentId, text, expected });
      logger.info(`A local script changed the instructions of agent ${agentId}.`);
      return send(response, 200, file);
    }
    if (route === "routines") {
      const routine = this.#options.createRoutine(
        decodeInput(parseCreateRoutine, { active: true, timezone: serverTimezone(), ...value, agentId }),
      );
      logger.info(`A local script created routine ${routine.id} of agent ${agentId}.`);
      return send(response, 201, routine);
    }
    if (routineId !== null) {
      const change = decodeInput(parseUpdateRoutine, { ...value, agentId, routineId });
      const stored = this.#options.listRoutines(agentId).find((routine) => routine.id === routineId);
      if (stored && ROUTINE_TEXT_FIELDS.some((field) => losesHiddenValue(stored[field], change[field])))
        throw new HttpError(409, sourceText("error.agent.routineHiddenText"));
      const routine = this.#options.updateRoutine(change);
      logger.info(`A local script changed routine ${routineId} of agent ${agentId}.`);
      return send(response, 200, routine);
    }
    if (route === "agents") return this.#createTeammate(response, currentAgent, value);
    if (route === "settings") {
      const { runtime, providerAccountId } = settingsRequest(value);
      const statuses = this.#options.providerStatuses();
      const requested = requestedRuntime(
        currentAgent,
        runtime,
        requestModels(currentAgent, { ...runtime, providerAccountId }, this.#options),
        statuses,
        this.#options.hiddenModels,
      );
      requireRunnableChange(currentAgent, requested, statuses);
      const input: UpdateAgentInput = {
        agentId,
        ...requested,
        ...(providerAccountId === undefined ? {} : { providerAccountId }),
      };
      const {
        id,
        name,
        provider,
        model,
        reasoningEffort,
        providerAccountId: account,
      } = await runCauseEffect(this.#options.updateAgent(input));
      logger.info(`Local automation updated settings for agent ${agentId}.`);
      return send(response, 200, { id, name, provider, model, reasoningEffort, providerAccountId: account ?? null });
    }
    if (route === "messages") {
      const text = requiredString(value, "text", INPUT_LIMITS.messageText);
      const clientMessageId = requiredString(value, "clientMessageId", INPUT_LIMITS.identifier);
      const now = this.#takeSlot(agentId);
      try {
        const receipt = await runCauseEffect(
          this.#options.sendMessage({ agentId, text, clientMessageId: `automation:${clientMessageId}` }),
        );
        return send(response, 202, receipt);
      } catch (error) {
        this.#releaseSlot(agentId, now);
        throw error;
      }
    }
    const requestId = decodeRequestId(encodedRequestId);
    const input = route.startsWith("prompts/")
      ? { kind: "prompt" as const, requestId, answers: promptAnswers(value.answers) }
      : { kind: "approval" as const, requestId, decision: approvalDecision(value.decision) };
    await runCauseEffect(this.#options.respondToLocalAttention(agentId, input));
    send(response, 200, { ok: true });
  }

  async #createTeammate(
    response: ServerResponse,
    parent: ReturnType<AutomationServerOptions["listAgents"]>[number],
    value: DynamicRecord,
  ): Promise<void> {
    requireOnlyKeys(value, TEAMMATE_KEYS);
    const runtime = runtimeRequest(value);
    const { title, operationId } = value;
    const statuses = this.#options.providerStatuses();
    const requested = requestedRuntime(
      parent,
      runtime,
      requestModels(parent, runtime, this.#options),
      statuses,
      this.#options.hiddenModels,
    );
    requireRunnableChange(parent, requested, statuses);
    const input: AutomationTeammateInput = {
      parentId: parent.id,
      name: requiredString(value, "name", INPUT_LIMITS.agentName),
      description: requiredString(value, "description", INPUT_LIMITS.agentDescription),
      initialMessage: requiredString(value, "initialMessage", INPUT_LIMITS.messageText),
      ...(title === undefined ? {} : { title: requiredString(value, "title", INPUT_LIMITS.agentTitle) }),
      ...(operationId === undefined
        ? {}
        : { operationId: `automation:${requiredString(value, "operationId", INPUT_LIMITS.identifier)}` }),
      runtime:
        requested.provider === parent.provider && parent.providerAccountId
          ? { ...requested, providerAccountId: parent.providerAccountId }
          : requested,
    };
    const now = this.#takeSlot(parent.id);
    let created: UpdatedAgent;
    try {
      created = await runCauseEffect(this.#options.createTeammate(input));
    } catch (error) {
      this.#releaseSlot(parent.id, now);
      throw error;
    }
    logger.info(`A local script created agent ${created.id} as a teammate of agent ${parent.id}.`);
    const localScripts = this.#options
      .listAgents()
      .some((agent) => agent.id === created.id && agentAutomationAllowed(agent, this.#options.agentDefaults()));
    send(response, 201, {
      id: created.id,
      name: created.name,
      title: created.title,
      description: created.description,
      provider: created.provider,
      model: created.model,
      reasoningEffort: created.reasoningEffort,
      providerAccountId: created.providerAccountId ?? null,
      localScripts,
    });
  }

  async #resetConversation(agentId: string, response: ServerResponse): Promise<void> {
    const reset = this.#options.clearAgentContext(agentId);
    await runCauseEffect(reset);
    logger.info(`Local automation opened a new chat for agent ${agentId}.`);
    send(response, 200, { ok: true });
  }

  #readDelivery(agentId: string, encoded: string | undefined) {
    const id = encoded && decodePathPart(encoded);
    if (!id) throw new HttpError(404, "not found");
    const state = this.#options.delivery(id);
    if (state?.recipientAgentId !== agentId) throw new HttpError(404, "not found");
    const { status, turnId, error, earlierTurnIds = [] } = state;
    if (!hasEnded(status)) return { id, status, turnId, error, answer: null };
    const answer = turnId ? this.#options.turnAnswer(agentId, turnId) : null;
    const earlierAnswers = earlierTurnIds.flatMap((earlierTurnId) => {
      const text = this.#options.turnAnswer(agentId, earlierTurnId);
      return text === null || text === answer || onlyAnnouncesNextStep(text) ? [] : [text];
    });
    return { id, status, turnId, error, answer, ...(earlierAnswers.length > 0 ? { earlierAnswers } : {}) };
  }

  #requireAgent(agentId: string, access: "view" | "full" = "full", routine = false) {
    const agent = this.#options.listAgents().find((candidate) => candidate.id === agentId);
    if (!agent) throw new HttpError(404, "not found");
    const level = agentAutomationLevel(agent, this.#options.agentDefaults());
    if (level === "off")
      throw new HttpError(
        403,
        routine ? sourceText("error.agent.automationOff") : sourceText("error.agent.localScriptsOff"),
      );
    if (access === "full" && level !== "full") throw new HttpError(403, sourceText("error.agent.localScriptsViewOnly"));
    return agent;
  }

  async #run(request: IncomingMessage, response: ServerResponse, agentId: string, routineId: string): Promise<void> {
    const value = await readJson(request);
    const payload = value.payload ?? "";
    if (!isString(payload)) return send(response, 400, { error: "payload must be a string." });
    const waitId = value.waitId;
    if (waitId !== undefined && (!isString(waitId) || !waitId || waitId.length > INPUT_LIMITS.identifier))
      return send(response, 400, { error: "waitId must be a wait id." });
    if (payload.length > INPUT_LIMITS.automationPayload) {
      const error = sourceText("error.agent.automationPayloadTooLong", { limit: INPUT_LIMITS.automationPayload });
      return send(response, 413, { error });
    }
    this.#requireAgent(agentId, "full", true);
    if (!this.#options.listRoutines(agentId).some((routine) => routine.id === routineId)) {
      return send(response, 404, { error: sourceText("error.backend.routineGone") });
    }
    const now = this.#takeSlot(agentId, true);
    let run: ScriptRun;
    try {
      run = await runCauseEffect(
        this.#options.runRoutine({ agentId, routineId, payload, ...(waitId === undefined ? {} : { waitId }) }),
      );
    } catch (error) {
      this.#releaseSlot(agentId, now);
      if (error instanceof RoutineInputError) return send(response, 409, { error: error.message });
      throw error;
    }
    logger.info(`A local script ran routine ${routineId} of agent ${agentId}.`);
    send(response, 202, { runId: run.id, deliveryId: run.deliveryId, ...cancelledRunFields(run), ...waitFields(run) });
  }

  #takeSlot(agentId: string, routine = false): number {
    const now = Date.now();
    const recent = (this.#runs.get(agentId) ?? []).filter((time) => now - time < HOUR_MS);
    this.#runs.set(agentId, recent);
    const limit = this.#options.agentDefaults().automationRunsPerHour;
    if (recent.length >= limit) {
      const params = { limit };
      throw new HttpError(
        429,
        routine
          ? sourceText("error.agent.automationRateLimited", params)
          : sourceText("error.agent.localScriptsRateLimited", params),
      );
    }
    recent.push(now);
    return now;
  }

  #listAgents() {
    const activity = this.#options.agentActivity();
    const defaults = this.#options.agentDefaults();
    return this.#options.listAgents().flatMap((agent) => {
      const level = agentAutomationLevel(agent, defaults);
      if (level === "off") return [];
      return [
        {
          id: agent.id,
          name: agent.name,
          access: level,
          avatarVersion: agentAvatarVersion(agent),
          ...agentStatus(activity.get(agent.id), this.#options.getLocalAttention(agent.id)),
          routines:
            level === "full"
              ? this.#options
                  .listRoutines(agent.id)
                  .map((routine) => ({ id: routine.id, name: routine.name, active: routine.active }))
              : [],
        },
      ];
    });
  }

  #releaseSlot(agentId: string, time: number): void {
    const runs = this.#runs.get(agentId);
    const index = runs?.indexOf(time) ?? -1;
    if (runs && index >= 0) runs.splice(index, 1);
  }

  #authorized(header: string | undefined): boolean {
    if (!header?.startsWith("Bearer ") || this.#token.length === 0) return false;
    const candidate = Buffer.from(header.slice(7));
    return candidate.length === this.#token.length && timingSafeEqual(candidate, this.#token);
  }
}

function writeAutomationFile(path: string, content: string): Effect.Effect<void, AutomationServerFailed> {
  return writeFileAtomically(path, content).pipe(toAutomationServerFailed);
}

function cancelledRunFields(run: Pick<RoutineRun, "status" | "error">): { status?: "cancelled"; reason?: string } {
  if (run.status !== "cancelled") return {};
  return run.error ? { status: "cancelled", reason: run.error } : { status: "cancelled" };
}

function waitFields({ waitMatched, wokenWaitId }: ScriptRun): Pick<ScriptRun, "waitMatched" | "wokenWaitId"> {
  if (waitMatched !== false) return {};
  return wokenWaitId ? { waitMatched, wokenWaitId } : { waitMatched };
}

function decodePathPart(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

const ROUTING_ID_KEYS: ReadonlySet<string> = new Set([
  "id",
  "agentId",
  "recipientAgentId",
  "threadId",
  "turnId",
  "requestId",
  "messageId",
  "deliveryId",
  "runId",
  "providerAccountId",
  "avatarVersion",
]);

function avatarRenderOptions(params: URLSearchParams): AgentAvatarRenderOptions {
  const size = avatarIntParam(
    params.get("size"),
    "size",
    DEFAULT_AVATAR_PNG_SIZE,
    MIN_AVATAR_PNG_SIZE,
    MAX_AVATAR_PNG_SIZE,
  );
  const frames = avatarIntParam(params.get("frames"), "frames", DEFAULT_AVATAR_PNG_FRAMES, 1, MAX_AVATAR_PNG_FRAMES);
  const state = avatarStateParam(params.get("state"));
  if (size * frames > MAX_AVATAR_SPRITE_WIDTH) {
    throw new HttpError(400, `size * frames must be at most ${MAX_AVATAR_SPRITE_WIDTH}.`);
  }
  return { size, state, frames };
}

function avatarIntParam(raw: string | null, name: string, fallback: number, min: number, max: number): number {
  if (raw === null) return fallback;
  if (!/^\d+$/u.test(raw)) {
    throw new HttpError(400, `${name} must be an integer from ${min} to ${max}.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

function avatarStateParam(raw: string | null): AgentAvatarState {
  const normalized = normalizeAvatarState(raw);
  if (normalized === null) {
    throw new HttpError(400, "state must be idle, ready, queued, working or needs-person.");
  }
  return normalized;
}

function avatarEtag(version: string, { size, state, frames }: AgentAvatarRenderOptions): string {
  return state === "idle" && frames === 1 ? `"${version}-${size}"` : `"${version}-${size}-${state}-${frames}"`;
}

function ifNoneMatchMatches(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(",") : header;
  for (const part of raw.split(",")) {
    const candidate = part.trim();
    if (candidate === "*" || candidate === etag || candidate === `W/${etag}`) return true;
  }
  return false;
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(responseValue(body)));
}

function agentStatus(
  activity: AgentActivity | undefined,
  { prompts, approvals, browserTakeovers }: ReturnType<AgentService["getLocalAttention"]>,
) {
  const queuedMessages = activity?.queuedMessages ?? 0;
  const needsPerson = approvals.length > 0 || browserTakeovers.length > 0 || prompts.some((prompt) => !prompt.detached);
  return {
    status: needsPerson ? "needs-person" : activity?.working ? "working" : queuedMessages > 0 ? "queued" : "ready",
    turnStartedAt: activity?.turnStartedAt ? new Date(activity.turnStartedAt).toISOString() : null,
    queuedMessages,
  };
}

function responseValue(value: unknown, key?: string): LogValue {
  if (key !== undefined && ROUTING_ID_KEYS.has(key) && isString(value)) return value;
  if (Array.isArray(value)) return value.map((entry) => responseValue(entry));
  if (isDynamicRecord(value))
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, responseValue(entry, name)]));
  return toLogValue(value);
}

function agentBodyLimit(route: string): number {
  if (route === "instructions") return INSTRUCTIONS_BODY_LIMIT_BYTES;
  const takesLongText =
    route === "messages" ||
    route === "agents" ||
    route === "routines" ||
    route.startsWith("routines/") ||
    route.startsWith("prompts/");
  return takesLongText ? LONG_TEXT_BODY_LIMIT_BYTES : BODY_LIMIT_BYTES;
}

async function readJson(request: IncomingMessage, limit = BODY_LIMIT_BYTES): Promise<DynamicRecord> {
  if (request.headers["content-type"]?.split(";", 1)[0]?.trim() !== "application/json") {
    throw new HttpError(415, "Content-Type must be application/json.");
  }
  const body = await readBodyWithin(request, limit);
  if (body === null) throw new HttpError(413, `The request body is too large. The limit is ${limit / 1024} KiB.`);
  let value: unknown;
  try {
    value = body.length === 0 ? {} : JSON.parse(body.toString("utf8"));
  } catch {
    throw new HttpError(400, "The request body is not JSON.");
  }
  if (!isDynamicRecord(value)) throw new HttpError(400, "The request body must be an object.");
  return value;
}

const SETTINGS_KEYS: ReadonlySet<string> = new Set(["provider", "model", "reasoningEffort", "providerAccountId"]);
const PROFILE_KEYS: ReadonlySet<string> = new Set(["name", "title", "description"]);
const TEAMMATE_KEYS: ReadonlySet<string> = new Set([
  "name",
  "title",
  "description",
  "initialMessage",
  "operationId",
  "provider",
  "model",
  "reasoningEffort",
]);

function requireOnlyKeys(value: DynamicRecord, allowed: ReadonlySet<string>): void {
  const extra = Object.keys(value).find((key) => !allowed.has(key));
  if (extra !== undefined) throw new HttpError(400, `${extra} cannot be changed here.`);
}

function setting<T>(value: DynamicRecord, field: string, valid: (input: unknown) => input is T): T | undefined {
  const input = value[field];
  if (input === undefined || valid(input)) return input;
  throw new HttpError(400, `${field} is invalid.`);
}

function runtimeRequest(value: DynamicRecord): ModelRequest {
  return {
    provider: setting(value, "provider", isAgentProvider),
    model: setting(value, "model", isAgentModel),
    reasoningEffort: setting(value, "reasoningEffort", isReasoningEffort),
  };
}

function settingsRequest(value: DynamicRecord): {
  runtime: ModelRequest;
  providerAccountId: UpdateAgentInput["providerAccountId"];
} {
  requireOnlyKeys(value, SETTINGS_KEYS);
  const runtime = runtimeRequest(value);
  const providerAccountId =
    value.providerAccountId === null ? null : setting(value, "providerAccountId", isProviderAccountId);
  if (providerAccountId === undefined && Object.values(runtime).every((field) => field === undefined)) {
    throw new HttpError(400, "Send provider, model, reasoningEffort or providerAccountId.");
  }
  return { runtime, providerAccountId };
}

function profileRequest(value: DynamicRecord): Pick<UpdateAgentInput, "name" | "title" | "description"> {
  requireOnlyKeys(value, PROFILE_KEYS);
  const profile: Pick<UpdateAgentInput, "name" | "title" | "description"> = {};
  if (value.name !== undefined) profile.name = requiredString(value, "name", INPUT_LIMITS.agentName);
  if (value.description !== undefined)
    profile.description = requiredString(value, "description", INPUT_LIMITS.agentDescription);
  if (value.title !== undefined) {
    if (!isString(value.title) || value.title.length > INPUT_LIMITS.agentTitle)
      throw new HttpError(400, "title is invalid.");
    profile.title = value.title;
  }
  if (Object.keys(profile).length === 0) throw new HttpError(400, "Send name, title or description.");
  return profile;
}

const REDACTION_MASK = /\[redacted(?:-[a-z]+)?\]/gu;

function shownText(text: string): string {
  const shown = responseValue(text);
  return isString(shown) ? shown : "";
}

function hiddenValueCounts(text: string): Map<string, number> {
  const shown = shownText(text);
  const masks = new Set(shown.match(REDACTION_MASK) ?? []);
  return new Map([...masks].map((mask) => [mask, occurrences(shown, mask) - occurrences(text, mask)]));
}

function occurrences(text: string, part: string): number {
  return text.split(part).length - 1;
}

function losesHiddenValue(stored: string, sent: string | undefined): boolean {
  if (sent === undefined) return false;
  const kept = hiddenValueCounts(sent);
  return [...hiddenValueCounts(stored)].some(([mask, hidden]) => {
    const sentMasks = occurrences(sent, mask);
    if (hidden <= 0 || sentMasks === 0) return false;
    return sentMasks > occurrences(stored, mask) || (kept.get(mask) ?? 0) < hidden;
  });
}

const ROUTINE_TEXT_FIELDS = ["name", "instruction"] as const;

function routineWithHiddenFields(routine: Routine) {
  const hiddenFields = ROUTINE_TEXT_FIELDS.filter((field) =>
    [...hiddenValueCounts(routine[field]).values()].some((hidden) => hidden > 0),
  );
  return hiddenFields.length > 0 ? { ...routine, hiddenFields } : routine;
}

function decodeRequestId(encoded: string | undefined): string {
  const requestId = encoded === undefined ? null : decodePathPart(encoded);
  if (!requestId || requestId.length > INPUT_LIMITS.identifier) throw new HttpError(400, "requestId is invalid.");
  return requestId;
}

function decodeInput<T>(parse: (value: unknown) => T, value: unknown): T {
  try {
    return parse(value);
  } catch (error) {
    if (error instanceof RoutineInputError) throw error;
    throw new HttpError(400, error instanceof Error ? error.message : "The request is invalid.");
  }
}

function serverTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function requiredString(value: DynamicRecord, key: string, limit: number): string {
  const text = value[key];
  if (!isString(text) || !text.trim() || text.length > limit) throw new HttpError(400, `${key} is invalid.`);
  return text;
}
