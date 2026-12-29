import { EventEmitter } from "node:events";
import type { AgentClient, DiagnosticOrigin } from "../../src/backend/agent-client";
import type { ClaudeAgentClient } from "../../src/backend/claude-client";
import type { AppServerNotification, AppServerRequest, RequestId, ResponseDecoder } from "../../src/backend/protocol";
import { providerSync } from "../../src/backend/provider-client-effects";
import type { ReadProviderHistory } from "../../src/backend/provider-history";

export interface AgentClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string, origin?: DiagnosticOrigin];
}

interface StandInModel {
  model: string;
  displayName: string;
}

export class AgentStandIn<Real extends AgentClient = AgentClient>
  extends EventEmitter<AgentClientEvents>
  implements AgentClient
{
  readonly provider: AgentClient["provider"];
  readonly contextCompaction?: NonNullable<AgentClient["contextCompaction"]>;
  protected readonly real: Real;
  readonly #models: readonly StandInModel[];
  readonly #email: string | null;

  constructor(real: Real, models: readonly StandInModel[], email: string | null = null) {
    super();
    this.real = real;
    this.provider = real.provider;
    if (real.contextCompaction) this.contextCompaction = real.contextCompaction;
    this.#models = models;
    this.#email = email;
    real.on("notification", (notification) => this.passNotification(notification));
    real.on("request", (request) => this.passRequest(request));
    real.on("diagnostic", (message) => this.emit("diagnostic", message));
  }

  protected passNotification(notification: AppServerNotification): void {
    this.emit("notification", notification);
  }

  protected passRequest(request: AppServerRequest): void {
    this.emit("request", request);
  }

  get running(): boolean {
    return this.real.running;
  }

  start(): void {
    this.real.start();
  }

  stop() {
    return this.real.stop();
  }

  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>, timeoutMs?: number) {
    switch (method) {
      case "account/read":
        return providerSync(() => decoder({ account: { type: this.provider, email: this.#email } }));
      case "account/rateLimits/read":
        return providerSync(() => decoder({ rateLimits: null, rateLimitsByLimitId: null }));
      case "model/list":
        return providerSync(() => decoder({ data: this.#models }));
      default:
        return this.real.request(method, params, decoder, timeoutMs);
    }
  }

  notify(method: string, params?: unknown): void {
    this.real.notify(method, params);
  }

  respond(id: RequestId, result: unknown): void {
    this.real.respond(id, result);
  }

  respondError(id: RequestId, error: Parameters<AgentClient["respondError"]>[1]): void {
    this.real.respondError(id, error);
  }
}

export class ClaudeStandIn extends AgentStandIn<ClaudeAgentClient> {
  readonly readHistory: ReadProviderHistory;

  constructor(real: ClaudeAgentClient, model: string) {
    super(real, [{ model, displayName: "Claude" }], "claude@example.com");
    this.readHistory = real.readHistory;
    real.on("exit", (error) => this.emit("exit", error));
  }

  canReleaseProcess = () => this.real.canReleaseProcess();

  releaseThread(externalThreadId: string) {
    return this.real.releaseThread(externalThreadId);
  }

  releaseIdleThreads() {
    return this.real.releaseIdleThreads();
  }

  connectMcpServers(externalThreadId: string) {
    return this.real.connectMcpServers(externalThreadId);
  }

  override request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>, timeoutMs?: number) {
    return this.real.running
      ? super.request(method, params, decoder, timeoutMs)
      : this.real.request(method, params, decoder, timeoutMs);
  }
}
