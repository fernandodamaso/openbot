export interface SlotHead {
  createdAt: string;
  fromPerson: boolean;
}

export interface TurnSlotsOptions {
  limit(): number | null;
  takesSlot(lane: string): boolean;
  startsWaitForReading(lane: string): boolean;
  lanes(): readonly string[];
  isRunning(lane: string): boolean;
  isWaiting(lane: string): boolean;
  head(lane: string): SlotHead | null;
}

interface LaneCandidate {
  readonly lane: string;
  readonly head: SlotHead;
}

export class TurnSlots {
  readonly #options: TurnSlotsOptions;
  #round: RoundReads | null = null;

  constructor(options: TurnSlotsOptions) {
    this.#options = options;
  }

  round<T>(check: (reads: RoundReads) => T): T {
    if (this.#round) return check(this.#round);
    const reads: RoundReads = {
      lanes: null,
      running: new Map(),
      takesSlot: new Map(),
      waiting: new Map(),
      heads: new Map(),
      free: undefined,
      cutoff: undefined,
    };
    this.#round = reads;
    try {
      return check(reads);
    } finally {
      this.#round = null;
    }
  }

  freeSlots(): number | null {
    return this.round((reads) => this.#freeSlots(reads));
  }

  prioritizedWaiters(waiters: Iterable<string>): string[] {
    return this.round((reads) => {
      const queued: LaneCandidate[] = [];
      const empty: string[] = [];
      for (const lane of waiters) {
        const head = this.#head(lane, reads);
        if (head) queued.push({ lane, head });
        else empty.push(lane);
      }
      queued.sort(compareCandidates);
      return [...empty, ...queued.map((candidate) => candidate.lane)];
    });
  }

  mayStart(lane: string): boolean {
    return this.round((reads) => this.#mayStart(lane, reads));
  }

  #mayStart(lane: string, reads: RoundReads): boolean {
    if (this.#options.startsWaitForReading(lane) && this.#head(lane, reads)?.fromPerson === false) return false;
    if (!this.#takesSlot(lane, reads)) return true;
    const free = this.#freeSlots(reads);
    if (free === null) return true;
    if (free <= 0) return false;
    const head = this.#head(lane, reads);
    if (!head) return true;
    const cutoff = this.#waiterCutoff(free, reads);
    if (cutoff === null) return true;
    return lane === cutoff.lane || startsBefore(head, lane, cutoff.head, cutoff.lane);
  }

  #freeSlots(reads: RoundReads): number | null {
    if (reads.free !== undefined) return reads.free;
    const limit = this.#options.limit();
    if (limit === null) {
      reads.free = null;
      return null;
    }
    if (limit <= 0) {
      reads.free = 0;
      return 0;
    }
    let running = 0;
    for (const id of this.#lanes(reads)) {
      if (this.#isRunning(id, reads) && this.#takesSlot(id, reads)) {
        running += 1;
        if (running >= limit) {
          reads.free = 0;
          return 0;
        }
      }
    }
    reads.free = limit - running;
    return reads.free;
  }

  #waiterCutoff(free: number, reads: RoundReads): LaneCandidate | null {
    if (reads.cutoff !== undefined) return reads.cutoff;
    const candidates: LaneCandidate[] = [];
    for (const lane of this.#lanes(reads)) {
      if (this.#isRunning(lane, reads)) continue;
      const head = this.#head(lane, reads);
      if (head && this.#takesSlot(lane, reads)) candidates.push({ lane, head });
    }
    if (candidates.length < free) {
      reads.cutoff = null;
      return null;
    }
    candidates.sort(compareCandidates);
    let waiting = 0;
    for (const candidate of candidates) {
      if (!this.#isWaiting(candidate.lane, reads)) continue;
      waiting += 1;
      if (waiting === free) {
        reads.cutoff = candidate;
        return candidate;
      }
    }
    reads.cutoff = null;
    return null;
  }

  #lanes(reads: RoundReads): readonly string[] {
    reads.lanes ??= this.#options.lanes();
    return reads.lanes;
  }

  #isRunning(lane: string, reads: RoundReads): boolean {
    return readOnce(reads.running, lane, (key) => this.#options.isRunning(key));
  }

  #takesSlot(lane: string, reads: RoundReads): boolean {
    return readOnce(reads.takesSlot, lane, (key) => this.#options.takesSlot(key));
  }

  #isWaiting(lane: string, reads: RoundReads): boolean {
    return readOnce(reads.waiting, lane, (key) => this.#options.isWaiting(key));
  }

  #head(lane: string, reads: RoundReads): SlotHead | null {
    return readOnce(reads.heads, lane, (key) => this.#options.head(key));
  }
}

interface RoundReads {
  lanes: readonly string[] | null;
  running: Map<string, boolean>;
  takesSlot: Map<string, boolean>;
  waiting: Map<string, boolean>;
  heads: Map<string, SlotHead | null>;
  free: number | null | undefined;
  cutoff: LaneCandidate | null | undefined;
}

function readOnce<T extends boolean | SlotHead | null>(
  reads: Map<string, T>,
  lane: string,
  read: (lane: string) => T,
): T {
  const known = reads.get(lane);
  if (known !== undefined) return known;
  const value = read(lane);
  reads.set(lane, value);
  return value;
}

function compareCandidates(left: LaneCandidate, right: LaneCandidate): number {
  if (left.lane === right.lane) return 0;
  return startsBefore(left.head, left.lane, right.head, right.lane) ? -1 : 1;
}

function startsBefore(left: SlotHead, leftLane: string, right: SlotHead, rightLane: string): boolean {
  if (left.fromPerson !== right.fromPerson) return left.fromPerson;
  if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt;
  return leftLane < rightLane;
}
