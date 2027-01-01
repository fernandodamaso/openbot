import { Schema } from "effect";
import { causeHelpers } from "../effect-boundary";

export class RunnerFailure extends Schema.TaggedError<RunnerFailure>()("RunnerFailure", {
  cause: Schema.Defect(),
}) {}

export const { io: runnerIO, sync: runnerSync, rewrap: toRunnerFailure } = causeHelpers(RunnerFailure);

export function runnerFailed(message: string): RunnerFailure {
  return new RunnerFailure({ cause: new Error(message) });
}

export function runnerRefused(message: string): RunnerFailure {
  return new RunnerFailure({ cause: new RunnerRefused(message) });
}

export function isFileError(cause: unknown): boolean {
  return cause instanceof Error && "syscall" in cause && "path" in cause;
}

export function openFileRefused(failure: RunnerFailure): RunnerFailure {
  const { cause } = failure;
  return cause instanceof Error && "syscall" in cause && !isFileError(cause) ? runnerRefused(cause.message) : failure;
}

export class RunnerRefused extends Error {}

export class RunnerClosed extends RunnerRefused {}

export class RunnerProcessGone extends RunnerRefused {}

export class RunnerAnswerInvalid extends Error {}

export function isFinal(cause: unknown): boolean {
  return cause instanceof RunnerRefused || cause instanceof RunnerAnswerInvalid;
}

export class RunnerOff extends Error {}
