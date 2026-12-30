import { agentProviderName } from "@openbot/contracts/agent-providers";
import { sourceText } from "@openbot/i18n/source";
import type { AgentProvider } from "../agent-client";
import type { McpSessionChat } from "../mcp-provider-shapes";

const AGENT_NAME_LIMIT = 30;
const THREAD_TITLE_LIMIT = 30;
const NAMED_ALERTS_PER_BURST = 5;
const BURST_MS = 60_000;

export interface ComputerUseChatName {
  agent: string;
  thread: string | null;
}

export interface ComputerUseStartAlert {
  code: string;
  text: string;
  generalText: string;
  aboutAgentId?: string;
}

function shortened(text: string, limit: number): string {
  const characters = [...text];
  return characters.length <= limit
    ? text
    : `${characters
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`;
}

function namedText({ agent, thread }: ComputerUseChatName): string {
  const name = shortened(agent, AGENT_NAME_LIMIT);
  return thread === null
    ? sourceText("error.backend.computerUseNotStartedInMainChat", { agent: name })
    : sourceText("error.backend.computerUseNotStartedInThread", {
        agent: name,
        thread: shortened(thread, THREAD_TITLE_LIMIT),
      });
}

export class ComputerUseStartAlerts {
  readonly #nameOf: (chat: McpSessionChat) => ComputerUseChatName | null;
  readonly #emit: (alert: ComputerUseStartAlert) => void;
  readonly #reportedChats = new Map<string, Set<AgentProvider>>();
  readonly #reportedProviders = new Set<AgentProvider>();
  #namedAt: number[] = [];
  #burstAlertAt = Number.NEGATIVE_INFINITY;

  constructor(
    nameOf: (chat: McpSessionChat) => ComputerUseChatName | null,
    emit: (alert: ComputerUseStartAlert) => void,
  ) {
    this.#nameOf = nameOf;
    this.#emit = emit;
  }

  report(provider: AgentProvider, chat: McpSessionChat | null): void {
    const name = chat && this.#nameOf(chat);
    if (chat && name) {
      const reported = this.#reportedChats.get(chat.threadId) ?? new Set();
      if (reported.has(provider)) return;
      this.#reportedChats.set(chat.threadId, reported.add(provider));
      const now = Date.now();
      this.#namedAt = this.#namedAt.filter((at) => now - at < BURST_MS);
      if (this.#namedAt.length < NAMED_ALERTS_PER_BURST) {
        this.#namedAt.push(now);
        this.#send(provider, {
          text: namedText(name),
          aboutAgentId: chat.agentId,
        });
        return;
      }
      if (now - this.#burstAlertAt < BURST_MS) return;
      this.#burstAlertAt = now;
      this.#send(provider);
      return;
    }
    if (this.#reportedProviders.has(provider)) return;
    this.#reportedProviders.add(provider);
    this.#send(provider);
  }

  forgetChat(threadId: string): void {
    this.#reportedChats.delete(threadId);
  }

  #send(provider: AgentProvider, named?: Pick<ComputerUseStartAlert, "text" | "aboutAgentId">): void {
    const generalText = sourceText("error.backend.computerUseNotStarted", { provider: agentProviderName(provider) });
    this.#emit({ code: `${provider}_computer_use_not_started`, text: generalText, generalText, ...named });
  }
}
