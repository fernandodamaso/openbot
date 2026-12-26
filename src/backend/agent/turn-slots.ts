export interface SlotHead {
  createdAt: string;
  fromPerson: boolean;
}

export interface TurnSlotsOptions {
  limit(): number | null;
  lanes(): readonly string[];
  isRunning(lane: string): boolean;
  isWaiting(lane: string): boolean;
  head(lane: string): SlotHead | null;
}

export class TurnSlots {
  readonly #options: TurnSlotsOptions;
  #round: RoundReads | null = null;

  constructor(options: TurnSlotsOptions) {
    this.#options = options;
  }

  round<T>(check: (reads: RoundReads) => T): T {
    if (this.#round) return check(this.#round);
    const reads: RoundReads = { lanes: null, running: new Map(), waiting: new Map(), heads: new Map() };
    this.#round = reads;
    try {
      return check(reads);
    } finally {
      this.#round = null;
    }
  }

  mayStart(lane: string): boolean {
    return this.round((reads) => this.#mayStart(lane, reads));
  }

  #mayStart(lane: string, reads: RoundReads): boolean {
    const limit = this.#options.limit();
    if (limit === null) return true;
    const lanes = this.#lanes(reads);
    const free = limit - lanes.filter((id) => this.#isRunning(id, reads)).length;
    if (free <= 0) return false;
    const head = this.#head(lane, reads);
    if (!head) return true;
    let ahead = 0;
    for (const other of lanes) {
      if (other === lane || this.#isRunning(other, reads) || !this.#isWaiting(other, reads)) continue;
      const otherHead = this.#head(other, reads);
      if (otherHead && startsBefore(otherHead, other, head, lane)) ahead += 1;
    }
    return ahead < free;
  }

  #lanes(reads: RoundReads): readonly string[] {
    reads.lanes ??= this.#options.lanes();
    return reads.lanes;
  }

  #isRunning(lane: string, reads: RoundReads): boolean {
    return readOnce(reads.running, lane, (key) => this.#options.isRunning(key));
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
  waiting: Map<string, boolean>;
  heads: Map<string, SlotHead | null>;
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

function startsBefore(left: SlotHead, leftLane: string, right: SlotHead, rightLane: string): boolean {
  if (left.fromPerson !== right.fromPerson) return left.fromPerson;
  if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt;
  return leftLane < rightLane;
}
