import { randomUUID } from "node:crypto";
import {
  CLIENT_COMPUTER_EVENT,
  CLIENT_COMPUTER_LIMITS,
  CLIENT_COMPUTER_PRESENCE_TTL_MS,
  type ClientComputerAnswer,
  type ClientComputerCommand,
  type ClientComputerCommandEvent,
  type ClientComputerEvent,
  type ClientComputerInfo,
  type ClientComputerPresence,
  type ClientComputerResult,
  type ClientComputerUnattended,
  clientComputerAgentColor,
  clientComputerAllowsUnattended,
  clientComputerNeedsComputerUse,
  clientComputerWaitMs,
} from "@openbot/contracts/team-protocol/client-computer-v1";
import { Effect } from "effect";
import {
  type ClientComputer,
  ClientComputerFailed,
  type GrantedClientComputer,
  type LostClientComputer,
} from "../backend/agent/client-computer-tools";

type Deliver = (memberId: string, sessionId: string, event: ClientComputerEvent) => boolean;

interface Presence {
  memberId: string;
  computer: ClientComputerInfo;
  order: number;
  expiry: ReturnType<typeof setTimeout>;
  reconnecting: ReturnType<typeof setTimeout> | null;
}

interface Pending {
  memberId: string;
  sessionId: string;
  unattendedAgentId: string | null;
  undelivered: ClientComputerCommandEvent | null;
  answer: (answer: ClientComputerAnswer) => void;
}

const RECONNECT_WAIT_MS = 10_000;
const LOST_COMPUTER_LIMIT = 200;
const COMPUTER_USE_RESTART_MS = 35_000;
const REMEMBERED_COMPUTERS = 1_000;

interface LostPresence extends LostClientComputer {
  memberId: string;
  unattended: ClientComputerUnattended | undefined;
}

function memberComputerKey(memberId: string, computerId: string): string {
  return JSON.stringify([memberId, computerId]);
}

interface ComputerUseWait {
  key: string;
  end: () => void;
}

function refused(id: string, code: "not-shared" | "timeout"): ClientComputerAnswer {
  return { id, ok: false, error: "", code };
}

export interface ClientComputerHubTiming {
  presenceMs: number;
  reconnectMs: number;
  computerUseRestartMs?: number;
  waitMs: (command: ClientComputerCommand) => number;
}

export class ClientComputerHub implements ClientComputer {
  readonly #presence = new Map<string, Presence>();
  readonly #lost = new Map<string, LostPresence>();
  readonly #pending = new Map<string, Pending>();
  readonly #deliver = new Set<Deliver>();
  readonly #computerUseLostAt = new Map<string, number | null>();
  readonly #computerUseWaits = new Set<ComputerUseWait>();
  readonly #timing: ClientComputerHubTiming;
  readonly #agentColor: (agentId: string) => string | null;
  #order = 0;

  constructor(
    timing: ClientComputerHubTiming = {
      presenceMs: CLIENT_COMPUTER_PRESENCE_TTL_MS,
      reconnectMs: RECONNECT_WAIT_MS,
      waitMs: clientComputerWaitMs,
    },
    agentColor: (agentId: string) => string | null = () => null,
  ) {
    this.#timing = timing;
    this.#agentColor = agentColor;
  }

  setPresence(memberId: string, sessionId: string, presence: ClientComputerPresence): void {
    const current = this.#presence.get(sessionId);
    if (!presence.sharing || (current && current.memberId !== memberId)) this.sessionEnded(sessionId);
    if (!presence.sharing) return;
    const kept = this.#presence.get(sessionId);
    if (kept) clearTimeout(kept.expiry);
    const expiry = setTimeout(() => this.sessionEnded(sessionId), this.#timing.presenceMs);
    expiry.unref?.();
    this.#lost.delete(memberComputerKey(memberId, presence.computer.id));
    this.#presence.set(sessionId, {
      memberId,
      computer: presence.computer,
      order: kept?.order ?? ++this.#order,
      expiry,
      reconnecting: kept?.reconnecting ?? null,
    });
    this.#noteComputerUse(memberComputerKey(memberId, presence.computer.id), presence.computer.computerUse === true);
    for (const [id, { sessionId: owner, unattendedAgentId, answer }] of this.#pending)
      if (
        owner === sessionId &&
        unattendedAgentId !== null &&
        !clientComputerAllowsUnattended(presence.computer.unattended, unattendedAgentId)
      ) {
        this.#pending.delete(id);
        answer(refused(id, "not-shared"));
      }
  }

  connectionLost(sessionId: string): void {
    const presence = this.#presence.get(sessionId);
    if (presence) this.#awaitReconnect(sessionId, presence);
  }

  connectionBack(memberId: string, sessionId: string): void {
    const presence = this.#presence.get(sessionId);
    if (!presence || presence.memberId !== memberId || !presence.reconnecting) return;
    clearTimeout(presence.reconnecting);
    presence.reconnecting = null;
    for (const pending of this.#pending.values())
      if (
        pending.sessionId === sessionId &&
        pending.undelivered &&
        this.#send(memberId, sessionId, pending.undelivered)
      )
        pending.undelivered = null;
  }

  sessionEnded(sessionId: string): void {
    const presence = this.#presence.get(sessionId);
    if (presence) {
      clearTimeout(presence.expiry);
      if (presence.reconnecting) clearTimeout(presence.reconnecting);
    }
    this.#presence.delete(sessionId);
    if (presence) this.#noteLost(presence);
    if (presence && !this.computers(presence.memberId).some((computer) => computer.id === presence.computer.id))
      this.#endComputerUseWaits(memberComputerKey(presence.memberId, presence.computer.id));
    for (const [id, pending] of this.#pending)
      if (pending.sessionId === sessionId) {
        this.#pending.delete(id);
        pending.answer(refused(id, "not-shared"));
      }
  }

  shares(sessionId: string): boolean {
    return this.#presence.has(sessionId);
  }

  computers(memberId: string): ClientComputerInfo[] {
    return this.#sessions(memberId).map(({ presence }) => presence.computer);
  }

  lostComputers(memberId: string): LostClientComputer[] {
    return [...this.#lost.values()]
      .filter((lost) => lost.memberId === memberId)
      .map(({ id, name, lostAt }) => ({ id, name, lostAt }))
      .reverse();
  }

  granted(agentId: string): GrantedClientComputer[] {
    const members = new Set([...this.#presence.values()].map(({ memberId }) => memberId));
    return [...members].flatMap((memberId) =>
      this.computers(memberId)
        .filter(({ unattended }) => clientComputerAllowsUnattended(unattended, agentId))
        .map((computer) => ({ memberId, computer })),
    );
  }

  lostGranted(agentId: string): LostClientComputer[] {
    return [...this.#lost.values()]
      .filter(({ unattended }) => clientComputerAllowsUnattended(unattended, agentId))
      .map(({ id, name, lostAt }) => ({ id, name, lostAt }))
      .reverse();
  }

  hadComputerUse(memberId: string, computerId: string): boolean {
    return this.#computerUseLostAt.has(memberComputerKey(memberId, computerId));
  }

  waitForComputerUse(memberId: string, computerId: string, longestMs: number): Effect.Effect<void> {
    return Effect.suspend(() => {
      const key = memberComputerKey(memberId, computerId);
      const lostAt = this.#computerUseLostAt.get(key) ?? null;
      if (lostAt === null) return Effect.void;
      const restartLeft = lostAt + (this.#timing.computerUseRestartMs ?? COMPUTER_USE_RESTART_MS) - Date.now();
      const left = Math.min(restartLeft, longestMs);
      if (left <= 0) return Effect.void;
      return Effect.callback<void>((resume) => {
        const wait: ComputerUseWait = { key, end: () => resume(Effect.void) };
        this.#computerUseWaits.add(wait);
        return Effect.sync(() => this.#computerUseWaits.delete(wait));
      }).pipe(Effect.timeoutOrElse({ duration: left, orElse: () => Effect.void }));
    });
  }

  call(
    memberId: string,
    computerId: string,
    agent: { id: string; name: string },
    command: ClientComputerCommand,
    unattended = false,
  ): Effect.Effect<ClientComputerResult, ClientComputerFailed> {
    return Effect.suspend(() => {
      const current = this.#sessions(memberId).find(({ presence }) => presence.computer.id === computerId);
      if (!current) return Effect.fail(new ClientComputerFailed({ code: "not-shared", message: "" }));
      if (unattended && !clientComputerAllowsUnattended(current.presence.computer.unattended, agent.id))
        return Effect.fail(new ClientComputerFailed({ code: "not-shared", message: "" }));
      if (clientComputerNeedsComputerUse(command) && current.presence.computer.computerUse !== true)
        return Effect.fail(new ClientComputerFailed({ code: "not-shared", message: "" }));
      const event: ClientComputerCommandEvent = {
        type: CLIENT_COMPUTER_EVENT,
        id: randomUUID(),
        agentId: agent.id,
        agentName: agent.name.slice(0, CLIENT_COMPUTER_LIMITS.agentName),
        agentColor: clientComputerAgentColor(this.#agentColor(agent.id)),
        command,
        ...(unattended ? { unattended: true as const } : {}),
      };
      const { sessionId } = current;
      return Effect.callback<ClientComputerAnswer>((resume) => {
        const pending: Pending = {
          memberId,
          sessionId,
          unattendedAgentId: unattended ? agent.id : null,
          undelivered: null,
          answer: (answer) => resume(Effect.succeed(answer)),
        };
        this.#pending.set(event.id, pending);
        if (this.#send(memberId, sessionId, event)) return;
        const presence = this.#presence.get(sessionId);
        if (presence) {
          this.#awaitReconnect(sessionId, presence);
          pending.undelivered = event;
          return;
        }
        this.#pending.delete(event.id);
        resume(Effect.succeed(refused(event.id, "not-shared")));
      }).pipe(
        Effect.onInterrupt(() => Effect.sync(() => this.#cancel(event.id))),
        Effect.timeoutOrElse({
          duration: this.#timing.waitMs(command),
          orElse: () => Effect.succeed(refused(event.id, "timeout")),
        }),
        Effect.ensuring(Effect.sync(() => this.#pending.delete(event.id))),
        Effect.flatMap((answer) => {
          if (!answer.ok) return Effect.fail(new ClientComputerFailed({ code: answer.code, message: answer.error }));
          if (command.kind === "rename") this.#renamed(sessionId, memberId, command.name);
          return Effect.succeed(answer.result);
        }),
      );
    });
  }

  resolve(memberId: string, sessionId: string, answer: ClientComputerAnswer): boolean {
    const pending = this.#pending.get(answer.id);
    if (!pending || pending.memberId !== memberId || pending.sessionId !== sessionId) return false;
    this.#pending.delete(answer.id);
    pending.answer(answer);
    return true;
  }

  subscribe(deliver: Deliver): () => void {
    this.#deliver.add(deliver);
    return () => this.#deliver.delete(deliver);
  }

  dispose(): void {
    for (const sessionId of [...this.#presence.keys()]) this.sessionEnded(sessionId);
    for (const [id, pending] of this.#pending) pending.answer(refused(id, "not-shared"));
    this.#pending.clear();
    this.#lost.clear();
    this.#deliver.clear();
    this.#endComputerUseWaits();
    this.#computerUseLostAt.clear();
  }

  #noteComputerUse(key: string, available: boolean): void {
    if (!available) {
      if (this.#computerUseLostAt.get(key) === null) this.#computerUseLostAt.set(key, Date.now());
      return;
    }
    this.#computerUseLostAt.delete(key);
    this.#computerUseLostAt.set(key, null);
    for (const oldest of this.#computerUseLostAt.keys()) {
      if (this.#computerUseLostAt.size <= REMEMBERED_COMPUTERS) break;
      this.#computerUseLostAt.delete(oldest);
    }
    this.#endComputerUseWaits(key);
  }

  #endComputerUseWaits(key?: string): void {
    for (const wait of [...this.#computerUseWaits])
      if (key === undefined || wait.key === key) {
        this.#computerUseWaits.delete(wait);
        wait.end();
      }
  }

  #awaitReconnect(sessionId: string, presence: Presence): void {
    if (presence.reconnecting) return;
    presence.reconnecting = setTimeout(() => this.sessionEnded(sessionId), this.#timing.reconnectMs);
    presence.reconnecting.unref?.();
  }

  #noteLost({ memberId, computer }: Presence): void {
    if (this.computers(memberId).some(({ id }) => id === computer.id)) return;
    const key = memberComputerKey(memberId, computer.id);
    this.#lost.delete(key);
    this.#lost.set(key, {
      memberId,
      id: computer.id,
      name: computer.name,
      lostAt: Date.now(),
      unattended: computer.unattended,
    });
    for (const oldest of this.#lost.keys()) {
      if (this.#lost.size <= LOST_COMPUTER_LIMIT) break;
      this.#lost.delete(oldest);
    }
  }

  #cancel(id: string): void {
    const pending = this.#pending.get(id);
    if (!pending) return;
    this.#pending.delete(id);
    if (!pending.undelivered)
      this.#send(pending.memberId, pending.sessionId, { type: CLIENT_COMPUTER_EVENT, id, cancel: true });
  }

  #send(memberId: string, sessionId: string, event: ClientComputerEvent): boolean {
    let delivered = false;
    for (const deliver of this.#deliver) delivered = deliver(memberId, sessionId, event) || delivered;
    return delivered;
  }

  #renamed(sessionId: string, memberId: string, name: string): void {
    const presence = this.#presence.get(sessionId);
    if (presence?.memberId === memberId) presence.computer = { ...presence.computer, name };
  }

  #sessions(memberId: string): { sessionId: string; presence: Presence }[] {
    const newest = new Map<string, { sessionId: string; presence: Presence }>();
    for (const [sessionId, presence] of this.#presence) {
      if (presence.memberId !== memberId) continue;
      const kept = newest.get(presence.computer.id);
      if (!kept || presence.order > kept.presence.order) newest.set(presence.computer.id, { sessionId, presence });
    }
    return [...newest.values()].sort((left, right) => right.presence.order - left.presence.order);
  }
}
