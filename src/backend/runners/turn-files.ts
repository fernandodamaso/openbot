import type { RunnerProviderId } from "@openbot/contracts/team-protocol/runner-v1";
import { Effect, Fiber } from "effect";
import { TurnTracker } from "./run-protocol";

const LIVE_SYNC_MS = 10_000;
const LIVE_SYNC_REST_FACTOR = 10;
const TOOL_CALL = /"method":"item\/tool\/call"|"subtype":"mcp_message"/u;
const FILE_ARGUMENT = /"(?:path|paths|file|files|filePath|folder|directory|image|images|attachments)":/u;

export interface SyncedRepositories {
  readonly workspace: boolean;
  readonly shared: boolean;
}

export type IdleRepositories = () => SyncedRepositories;

export const noRepositories: IdleRepositories = () => ({ workspace: false, shared: false });

export class OpenTurns {
  readonly #working = new Map<object, string>();
  readonly #unknownWork: () => boolean;

  constructor(unknownWork: () => boolean) {
    this.#unknownWork = unknownWork;
  }

  get working(): boolean {
    return this.#working.size > 0;
  }

  add(source: object, agentId: string): void {
    this.#working.set(source, agentId);
  }

  remove(source: object): void {
    this.#working.delete(source);
  }

  idle(agentId: string, apartFrom: object | null = null): SyncedRepositories {
    if (this.#unknownWork()) return noRepositories();
    const working = [...this.#working].filter(([source]) => source !== apartFrom).map(([, id]) => id);
    return { workspace: !working.includes(agentId), shared: working.length === 0 };
  }
}

interface TurnFilesOptions {
  readonly provider: RunnerProviderId;
  readonly root: string;
  readonly turns: OpenTurns;
  readonly agentId: string;
  readonly sync: (repositories: IdleRepositories) => Effect.Effect<void>;
}

export class TurnFiles {
  readonly #tracker: TurnTracker;
  readonly #root: string;
  readonly #turns: OpenTurns;
  readonly #agentId: string;
  readonly #sync: (repositories: IdleRepositories) => Effect.Effect<void>;
  #live: Fiber.Fiber<void> | null = null;

  constructor(options: TurnFilesOptions) {
    this.#tracker = new TurnTracker(options.provider);
    this.#root = options.root;
    this.#turns = options.turns;
    this.#agentId = options.agentId;
    this.#sync = options.sync;
  }

  beforeInput(line: string): Effect.Effect<void> {
    const works = this.#tracker.open;
    if (!this.#tracker.input(line)) return Effect.void;
    return this.#begin(works ? noRepositories : () => this.#turns.idle(this.#agentId, this));
  }

  joined(line: string): Effect.Effect<void> {
    return this.#tracker.input(line) ? this.#begin(noRepositories) : Effect.void;
  }

  beforeOutput(line: string): Effect.Effect<void> {
    const change = this.#tracker.output(line);
    if (change?.kind === "opened") return this.#begin(noRepositories);
    if (change) {
      if (!this.#tracker.open) this.stop();
      return this.#sync(() => this.#turns.idle(this.#agentId));
    }
    const usesFile = TOOL_CALL.test(line) && (FILE_ARGUMENT.test(line) || line.includes(this.#root));
    return usesFile ? this.#sync(noRepositories) : Effect.void;
  }

  stop(): void {
    const live = this.#live;
    this.#live = null;
    this.#turns.remove(this);
    if (live) Effect.runFork(Fiber.interrupt(live));
  }

  #begin(repositories: IdleRepositories): Effect.Effect<void> {
    this.#turns.add(this, this.#agentId);
    return this.#sync(repositories).pipe(Effect.andThen(Effect.sync(() => this.#startLive())));
  }

  #startLive(): void {
    if (this.#live || !this.#tracker.open) return;
    this.#live = Effect.runFork(
      Effect.gen({ self: this }, function* () {
        let rest = LIVE_SYNC_MS;
        for (;;) {
          yield* Effect.sleep(rest);
          const startedAt = Date.now();
          yield* this.#sync(noRepositories);
          rest = Math.max(LIVE_SYNC_MS, (Date.now() - startedAt) * LIVE_SYNC_REST_FACTOR);
        }
      }),
    );
  }
}
