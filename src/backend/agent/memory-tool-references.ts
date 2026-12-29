import { randomBytes } from "node:crypto";
import { AGENT_MEMORY_CONTEXT_BUDGET_BYTES } from "@openbot/contracts/agent-memory-context";
import { redactSecretsKeepingUnscanned } from "@openbot/logging";
import type { AgentMemoryListPage, AgentMemorySearchResult } from "../agent-memory-store";
import type { OpenBotToolResponse } from "./openbot-tool-result";

interface MemoryReference {
  agentId: string;
  memoryId: string;
}

export class MemoryReferenceExpired extends Error {}

export class MemoryToolReferences {
  readonly #turns = new Map<string, Map<string, MemoryReference>>();

  recall(
    turnId: string | null,
    agentId: string,
    result: AgentMemorySearchResult | AgentMemoryListPage,
    redact: (text: string) => string,
  ): { response: OpenBotToolResponse; count: number } {
    const mask = (value: string) => redactSecretsKeepingUnscanned(redact(value));
    const showId = (id: string) => (turnId === null ? redact(id) : this.show(turnId, agentId, id, redact));
    const page = {
      ...result,
      memories: result.memories.map((memory) => ({
        ...memory,
        id: showId(memory.id),
        agentId: redact(memory.agentId),
        sourceTurnId: memory.sourceTurnId === null ? null : redact(memory.sourceTurnId),
        text: mask(memory.text),
        ...(memory.site === undefined ? {} : { site: mask(memory.site) }),
      })),
    };
    if ("nextCursor" in page && page.nextCursor !== null) page.nextCursor = page.memories.at(-1)?.id ?? null;
    let text = JSON.stringify(page);
    while (Buffer.byteLength(text, "utf8") > AGENT_MEMORY_CONTEXT_BUDGET_BYTES && page.memories.length > 0) {
      page.memories.pop();
      page.hasMore = true;
      if ("nextCursor" in page) page.nextCursor = page.memories.at(-1)?.id ?? null;
      text = JSON.stringify(page);
    }
    return {
      response: { success: true, contentItems: [{ type: "inputText", text }] },
      count: page.memories.length,
    };
  }

  show(turnId: string, agentId: string, memoryId: string, redact: (text: string) => string): string {
    if (redact(memoryId) === memoryId) return memoryId;
    const references = this.#turns.get(turnId) ?? new Map<string, MemoryReference>();
    for (const [key, entry] of references) {
      if (entry.agentId === agentId && entry.memoryId === memoryId && redact(key) === key) return key;
    }
    for (let attempt = 0; attempt < 32; attempt++) {
      const prefix = attempt % 2 === 0 ? "~" : "!";
      const key = prefix + randomBytes(12).toString("base64url");
      if (references.has(key) || redact(key) !== key) continue;
      references.set(key, { agentId, memoryId });
      this.#turns.set(turnId, references);
      return key;
    }
    throw new MemoryReferenceExpired();
  }

  resolve(turnId: string | null, agentId: string, value: string): string {
    if (!/^[~!][A-Za-z0-9_-]{16}$/u.test(value)) return value;
    const entry = turnId === null ? undefined : this.#turns.get(turnId)?.get(value);
    if (!entry || entry.agentId !== agentId) throw new MemoryReferenceExpired();
    return entry.memoryId;
  }

  finishTurn(turnId: string): void {
    this.#turns.delete(turnId);
  }

  clear(): void {
    this.#turns.clear();
  }
}
