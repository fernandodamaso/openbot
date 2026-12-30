import { forgetWaitingListener, notifyAfterMotion } from "../../../shared/lib/motion-hold";

type Listener = () => void;

function recordKey(serverId: string, agentId: string): string {
  return `${serverId}\n${agentId}`;
}

export class AgentRecordStore<Agent extends { id: string; serverId: string; updatedAt?: string | null }> {
  #all: readonly Agent[] = [];
  #seeded = false;
  #records = new Map<string, Agent>();
  #updatedAtRevision = 0;
  readonly #listeners = new Map<string, Set<Listener>>();
  readonly #allListeners = new Set<Listener>();
  readonly #updatedAtListeners = new Set<Listener>();

  all = (): readonly Agent[] => this.#all;

  seeded = (): boolean => this.#seeded;

  get = (serverId: string, agentId: string): Agent | undefined => this.#records.get(recordKey(serverId, agentId));

  updatedAtRevision = (): number => this.#updatedAtRevision;

  subscribe(serverId: string, agentId: string, listener: Listener): () => void {
    const key = recordKey(serverId, agentId);
    let listeners = this.#listeners.get(key);
    if (!listeners) {
      listeners = new Set();
      this.#listeners.set(key, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      forgetWaitingListener(listener);
      if (listeners.size === 0 && this.#listeners.get(key) === listeners) this.#listeners.delete(key);
    };
  }

  subscribeAll(listener: Listener): () => void {
    this.#allListeners.add(listener);
    return () => {
      this.#allListeners.delete(listener);
      forgetWaitingListener(listener);
    };
  }

  subscribeUpdatedAt(listener: Listener): () => void {
    this.#updatedAtListeners.add(listener);
    return () => {
      this.#updatedAtListeners.delete(listener);
      forgetWaitingListener(listener);
    };
  }

  replace(agents: readonly Agent[]): void {
    const previousAll = this.#all;
    const previous = this.#records;
    const next = new Map<string, Agent>();
    for (const agent of agents) next.set(recordKey(agent.serverId, agent.id), agent);
    this.#seeded = true;
    this.#all = agents;
    this.#records = next;
    const changed: string[] = [];
    let updatedAtChanged = previous.size !== next.size;
    for (const [key, agent] of next) {
      const before = previous.get(key);
      if (before !== agent) {
        changed.push(key);
        if (!before || before.updatedAt !== agent.updatedAt) updatedAtChanged = true;
      }
    }
    for (const key of previous.keys()) {
      if (!next.has(key)) {
        changed.push(key);
        updatedAtChanged = true;
      }
    }
    const orderChanged =
      changed.length === 0 &&
      (previousAll.length !== agents.length || agents.some((agent, index) => previousAll[index] !== agent));
    for (const key of changed) {
      const listeners = this.#listeners.get(key);
      if (listeners) for (const listener of [...listeners]) notifyAfterMotion(listener);
    }
    if (updatedAtChanged) {
      this.#updatedAtRevision += 1;
      for (const listener of [...this.#updatedAtListeners]) notifyAfterMotion(listener);
    }
    if (changed.length > 0 || orderChanged) {
      for (const listener of [...this.#allListeners]) notifyAfterMotion(listener);
    }
  }
}
