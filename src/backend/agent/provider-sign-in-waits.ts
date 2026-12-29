import { EventEmitter } from "node:events";
import type { AgentStatus } from "@openbot/contracts/ipc";
import type { AgentProvider } from "../agent-client";

export interface ProviderSignInWait {
  agentId: string;
  provider: AgentProvider;
}

export interface McpSignInWait {
  agentId: string;
  threadId: string;
  server: string;
}

export class ProviderSignInWaits extends EventEmitter<{
  signInWait: [wait: ProviderSignInWait];
  signInSettled: [wait: ProviderSignInWait];
  mcpSignInWait: [wait: McpSignInWait];
}> {
  readonly #waits = new Map<string, AgentProvider>();
  readonly #agentExists: (agentId: string) => boolean;
  readonly #signInRefused: (agentId: string, provider: AgentProvider) => boolean;
  readonly #workWaits: (agentId: string, provider: AgentProvider) => boolean;

  constructor(
    agentExists: (agentId: string) => boolean,
    signInRefused: (agentId: string, provider: AgentProvider) => boolean = () => false,
    workWaits: (agentId: string, provider: AgentProvider) => boolean = () => true,
  ) {
    super();
    this.#agentExists = agentExists;
    this.#signInRefused = signInRefused;
    this.#workWaits = workWaits;
  }

  note(agentId: string, provider: AgentProvider): void {
    const previous = this.#waits.get(agentId);
    if (previous === provider) return;
    this.#waits.set(agentId, provider);
    if (previous) this.emit("signInSettled", { agentId, provider: previous });
    this.emit("signInWait", { agentId, provider });
  }

  noteMcp(wait: McpSignInWait): void {
    this.emit("mcpSignInWait", wait);
  }

  statusChanged(status: Pick<AgentStatus, "providers">): void {
    const providers = status.providers ?? [];
    this.#settle(
      (agentId, provider) =>
        !this.#agentExists(agentId) ||
        (providers.some((entry) => entry.id === provider && entry.state === "available") &&
          !this.#signInRefused(agentId, provider)),
    );
  }

  workChanged(): void {
    this.#settle((agentId, provider) => !this.#agentExists(agentId) || !this.#workWaits(agentId, provider));
  }

  #settle(ended: (agentId: string, provider: AgentProvider) => boolean): void {
    for (const [agentId, provider] of this.#waits) {
      if (!ended(agentId, provider)) continue;
      this.#waits.delete(agentId);
      this.emit("signInSettled", { agentId, provider });
    }
  }
}
