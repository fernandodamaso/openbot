import { createOpenBotLogger } from "@openbot/logging";
import { Cause, Effect, Exit, Fiber } from "effect";
import type { AgentClient, CompactionPreparation } from "../agent-client";

const BACKGROUND_COMPACTION_SHARE = 0.65;
const FAILED_PREPARATION_LIMIT = 2;

const logger = createOpenBotLogger("context-compaction");

interface BackgroundCompactionOptions {
  enabled?: (() => boolean) | undefined;
}

interface Preparation {
  agentId: string;
  client: AgentClient;
  usage: BackgroundCompactionUsage;
  phase: "preparing" | "ready" | "failed" | "unsupported";
  fiber: Fiber.Fiber<void> | null;
}

interface CompactionCycle {
  readonly agentId: string;
  failures: number;
  readonly loggedSkips: Set<string>;
}

export interface BackgroundCompactionUsage {
  usedTokens: number;
  compactAtTokens: number;
  limitTokens: number;
}

export class BackgroundCompaction {
  readonly #options: BackgroundCompactionOptions;
  readonly #threads = new Map<string, Preparation>();
  readonly #cycles = new Map<string, CompactionCycle>();

  constructor(options: BackgroundCompactionOptions) {
    this.#options = options;
  }

  observe(agentId: string, threadId: string, client: AgentClient, usage: BackgroundCompactionUsage): void {
    const current = this.#threads.get(threadId);
    if (!this.#enabled() || usage.usedTokens < usage.compactAtTokens * BACKGROUND_COMPACTION_SHARE) {
      if (current) this.drop(threadId);
      return;
    }
    if (current?.client === client && current.agentId === agentId) {
      current.usage = usage;
      return;
    }
    if (current) this.drop(threadId);
    const prepare = client.prepareCompaction;
    if (!prepare || this.#cycle(agentId, threadId).failures >= FAILED_PREPARATION_LIMIT) return;
    if (usage.usedTokens >= usage.compactAtTokens) {
      this.#logSkip(agentId, threadId, client, "The chat is already at its compaction point.");
      return;
    }
    const preparation: Preparation = { agentId, client, usage, phase: "preparing", fiber: null };
    this.#threads.set(threadId, preparation);
    preparation.fiber = Effect.runFork(
      prepare.call(client, threadId, usage.limitTokens).pipe(
        Effect.exit,
        Effect.flatMap((exit) => Effect.sync(() => this.#prepared(threadId, preparation, exit))),
      ),
    );
  }

  drop(threadId: string): void {
    const preparation = this.#forget(threadId);
    if (!preparation) return;
    const discard = preparation.client.discardPreparedCompaction;
    if (discard) Effect.runFork(discard.call(preparation.client, threadId));
  }

  turnEnded(threadId: string, mayPrepare: boolean): void {
    const preparation = this.#threads.get(threadId);
    if (!preparation) return;
    this.#noteLostCopy(threadId, preparation);
    if (preparation.phase !== "failed") return;
    this.#forget(threadId);
    if (mayPrepare) this.observe(preparation.agentId, threadId, preparation.client, preparation.usage);
  }

  compacted(threadId: string): void {
    const preparation = this.#threads.get(threadId);
    if (preparation?.client.applyPreparedCompaction && preparation.phase === "ready")
      logger.info("The chat compacted without its prepared compaction.", this.#details(preparation));
    if (preparation?.phase === "preparing")
      logger.info("The chat compacted before its prepared compaction was ready.", this.#details(preparation));
    this.forgetThread(threadId);
  }

  forgetThread(threadId: string): void {
    this.drop(threadId);
    this.#cycles.delete(threadId);
  }

  ready(threadId: string): boolean {
    const preparation = this.#threads.get(threadId);
    if (preparation && !this.#enabled()) {
      this.drop(threadId);
      return false;
    }
    if (!preparation?.client.applyPreparedCompaction) return false;
    this.#noteLostCopy(threadId, preparation);
    return preparation.phase === "ready";
  }

  adopted(threadId: string): void {
    this.#forget(threadId);
  }

  dropAll(): void {
    for (const threadId of [...this.#threads.keys()]) this.drop(threadId);
    this.#cycles.clear();
  }

  forgetAgent(agentId: string): void {
    for (const [threadId, preparation] of this.#threads) if (preparation.agentId === agentId) this.drop(threadId);
    for (const [threadId, cycle] of this.#cycles) if (cycle.agentId === agentId) this.#cycles.delete(threadId);
  }

  clientEnded(client: AgentClient): void {
    for (const [threadId, preparation] of this.#threads) if (preparation.client === client) this.#forget(threadId);
  }

  dispose(): void {
    for (const threadId of [...this.#threads.keys()]) this.#forget(threadId);
    this.#cycles.clear();
  }

  #enabled(): boolean {
    return this.#options.enabled?.() ?? false;
  }

  #forget(threadId: string): Preparation | null {
    const preparation = this.#threads.get(threadId);
    if (!preparation) return null;
    this.#threads.delete(threadId);
    if (preparation.fiber) Effect.runFork(Fiber.interrupt(preparation.fiber));
    preparation.fiber = null;
    return preparation;
  }

  #cycle(agentId: string, threadId: string): CompactionCycle {
    const known = this.#cycles.get(threadId);
    if (known) return known;
    const cycle: CompactionCycle = { agentId, failures: 0, loggedSkips: new Set() };
    this.#cycles.set(threadId, cycle);
    return cycle;
  }

  #details(preparation: Pick<Preparation, "agentId" | "client">) {
    return { agentId: preparation.agentId, provider: preparation.client.provider };
  }

  #logSkip(agentId: string, threadId: string, client: AgentClient, reason: string): void {
    const { loggedSkips } = this.#cycle(agentId, threadId);
    if (loggedSkips.has(reason)) return;
    loggedSkips.add(reason);
    logger.info("OpenBot did not prepare a compaction beside the session.", {
      ...this.#details({ agentId, client }),
      reason,
    });
  }

  #noteLostCopy(threadId: string, preparation: Preparation): void {
    if (preparation.phase !== "ready" || preparation.client.holdsPreparedCompaction?.(threadId) !== false) return;
    this.#failed(threadId, preparation, { reason: "The prepared compaction was discarded." });
  }

  #failed(threadId: string, preparation: Preparation, cause: { reason: string } | { error: string }): void {
    preparation.phase = "failed";
    const cycle = this.#cycle(preparation.agentId, threadId);
    cycle.failures += 1;
    logger.warn("The provider could not prepare a compaction beside the session.", {
      ...this.#details(preparation),
      ...cause,
      failures: cycle.failures,
      triesAgain: cycle.failures < FAILED_PREPARATION_LIMIT,
    });
  }

  #prepared(threadId: string, preparation: Preparation, exit: Exit.Exit<CompactionPreparation, unknown>): void {
    if (this.#threads.get(threadId) !== preparation) return;
    preparation.fiber = null;
    if (Exit.isFailure(exit)) {
      if (Cause.hasInterruptsOnly(exit.cause)) {
        this.#threads.delete(threadId);
        return;
      }
      this.#failed(threadId, preparation, { error: String(exit.cause) });
      return;
    }
    const outcome = exit.value;
    if (outcome.status === "ready") {
      preparation.phase = "ready";
      return;
    }
    if (outcome.status === "failed") {
      this.#failed(threadId, preparation, { reason: outcome.reason });
      return;
    }
    if (outcome.reason !== null) this.#logSkip(preparation.agentId, threadId, preparation.client, outcome.reason);
    if (outcome.status === "later") this.#threads.delete(threadId);
    else preparation.phase = "unsupported";
  }
}
