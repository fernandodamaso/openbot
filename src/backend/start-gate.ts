import { Effect } from "effect";
import { yieldToEventLoop } from "./effect-boundary";

let startedInThisTurn = false;

function afterFullLoopTurn(done: () => void): void {
  setImmediate(() => setImmediate(done));
}

function claimTurn(): boolean {
  if (startedInThisTurn) return false;
  startedInThisTurn = true;
  afterFullLoopTurn(() => {
    startedInThisTurn = false;
  });
  return true;
}

export function startInOwnTurn<A, E, R>(start: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
  return Effect.suspend(() =>
    claimTurn() ? start : yieldToEventLoop.pipe(Effect.andThen(() => startInOwnTurn(start))),
  );
}
