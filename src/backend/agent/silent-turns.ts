import type { AgentRuntimeSilentTurn } from "@openbot/contracts/ipc";

const CHECK_INTERVAL_MS = 5_000;
const SHORTEST_CHECK_INTERVAL_MS = 50;
const SLEEP_GAP_INTERVALS = 4;

export interface SilentTurnCandidate {
  agentId: string;
  turnId: string;
  channelId: string | null;
  service: string;
  since: number;
  noticeAfterMs: number;
  retry: boolean;
}

export interface SilentTurnSources {
  candidates(): SilentTurnCandidate[];
  running(): boolean;
  changed(): void;
  channelChanged(channelId: string): void;
  noticeAfterMs?: number | undefined;
}

export class SilentTurns {
  readonly #sources: SilentTurnSources;
  readonly #intervalMs: number;
  #timer: NodeJS.Timeout | null = null;
  #checkedAt = 0;
  #awakeSince = 0;
  #announced = "[]";
  readonly #read = new Set<string>();
  readonly #readChannelTurns = new Map<string, string>();
  #silentChannelTurns = new Map<string, string>();

  constructor(sources: SilentTurnSources) {
    this.#sources = sources;
    this.#intervalMs =
      sources.noticeAfterMs === undefined
        ? CHECK_INTERVAL_MS
        : Math.min(CHECK_INTERVAL_MS, Math.max(SHORTEST_CHECK_INTERVAL_MS, Math.round(sources.noticeAfterMs / 4)));
  }

  watch(): void {
    if (this.#timer) return;
    this.#checkedAt = Date.now();
    this.#timer = setInterval(() => this.#check(), this.#intervalMs);
    this.#timer.unref();
  }

  #silent(): SilentTurnCandidate[] {
    const now = Date.now();
    return this.#sources
      .candidates()
      .filter(
        ({ since, noticeAfterMs }) =>
          now - Math.max(since, this.#awakeSince) >= (this.#sources.noticeAfterMs ?? noticeAfterMs),
      );
  }

  current(): AgentRuntimeSilentTurn[] {
    return this.#silent()
      .filter(({ channelId }) => channelId === null)
      .map(({ agentId, turnId, since, retry }) => ({ agentId, turnId, since, retry }));
  }

  channelService(turnId: string): string | null {
    const silent = this.#silent().find((turn) => turn.turnId === turnId);
    if (!silent || silent.channelId === null) return null;
    this.#readChannelTurns.set(turnId, silent.channelId);
    return silent.service;
  }

  read(): AgentRuntimeSilentTurn[] {
    const current = this.current();
    this.#read.add(JSON.stringify(current));
    return current;
  }

  announced(turns: readonly AgentRuntimeSilentTurn[]): void {
    this.#announced = JSON.stringify(turns);
    this.#read.clear();
  }

  dispose(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  #checkChannels(): void {
    const silent = new Map<string, string>();
    for (const { channelId, turnId } of this.#silent()) if (channelId !== null) silent.set(turnId, channelId);
    const started = [...silent].filter(([turnId]) => !this.#silentChannelTurns.has(turnId));
    const ended = [...this.#silentChannelTurns, ...this.#readChannelTurns].filter(([turnId]) => !silent.has(turnId));
    this.#silentChannelTurns = silent;
    this.#readChannelTurns.clear();
    for (const channelId of new Set([...started, ...ended].map(([, changed]) => changed)))
      this.#sources.channelChanged(channelId);
  }

  #check(): void {
    const now = Date.now();
    if (now - this.#checkedAt > this.#intervalMs * SLEEP_GAP_INTERVALS) this.#awakeSince = now;
    this.#checkedAt = now;
    const current = JSON.stringify(this.current());
    if ([this.#announced, ...this.#read].some((sent) => sent !== current)) this.#sources.changed();
    this.#checkChannels();
    if (!this.#sources.running()) this.dispose();
  }
}
