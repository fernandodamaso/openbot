import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Fiber } from "effect";
import type { AgentProvider } from "../agent-client";
import { type AppServerNotification, getRecord, getString } from "../protocol";
import { type GenerationObserver, MODEL_STARTED_METHOD, ProfileGenerationFailed } from "./profile-generation";

const logger = createOpenBotLogger("screen-answer");

export interface ScreenAnswerLimits {
  readonly firstOutputMs: readonly number[];
  readonly nextOutputMs: number;
  readonly stopMs: number;
}

const SLOW_START_LIMITS_MS = [20_000, 15_000];

const SCREEN_ANSWER_LIMITS: ScreenAnswerLimits = {
  firstOutputMs: [12_000, 15_000],
  nextOutputMs: 45_000,
  stopMs: 250,
};

export function screenAnswerLimits(provider: AgentProvider): ScreenAnswerLimits {
  return provider === "antigravity"
    ? { ...SCREEN_ANSWER_LIMITS, firstOutputMs: SLOW_START_LIMITS_MS }
    : SCREEN_ANSWER_LIMITS;
}

interface ScreenAnswerRequest<A, E> {
  readonly attempt: (observe: GenerationObserver, keepsClient: () => boolean) => Effect.Effect<A, E>;
  readonly observe: GenerationObserver;
  readonly isLost?: (failure: E) => boolean;
  readonly limits?: ScreenAnswerLimits;
}

export function isNoScreenAnswer({ cause }: { readonly cause: unknown }): boolean {
  return cause instanceof Error && cause.message === sourceText("error.computerUse.noAnswer");
}

function isModelOutput({ method, params }: AppServerNotification): boolean {
  if (method === MODEL_STARTED_METHOD) return true;
  return method.startsWith("item/") && getString(getRecord(params, "item"), "type") !== "userMessage";
}

const watchedAttempt = Effect.fn("ScreenAnswer.attempt")(function* <A, E>(
  { attempt, observe, isLost = () => false }: ScreenAnswerRequest<A, E>,
  firstOutputMs: number,
  { nextOutputMs, stopMs }: ScreenAnswerLimits,
) {
  const asked = performance.now();
  let active = true;
  let keepsClient = false;
  let started = false;
  let written = false;
  let lastMethod: string | null = null;
  let changed = performance.now();
  const silence = Effect.gen(function* () {
    for (;;) {
      const left = changed + (started ? nextOutputMs : firstOutputMs) - performance.now();
      if (left <= 0) return;
      yield* Effect.sleep(left);
    }
  });
  const work = attempt(
    (notification, prefix) => {
      if (!active) return;
      lastMethod = notification.method;
      if (isModelOutput(notification)) {
        started = true;
        changed = performance.now();
      }
      if (prefix) written = true;
      observe(notification, prefix);
    },
    () => keepsClient,
  );
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkDetach(work, { startImmediately: true, uninterruptible: false });
      const stop = Effect.sync(() => {
        active = false;
        fiber.interruptUnsafe();
      });
      const joined = Fiber.join(fiber).pipe(
        Effect.map((value) => ({ value, lost: null })),
        Effect.catch((lost) => (isLost(lost) ? Effect.succeed({ value: null, lost }) : Effect.fail(lost))),
      );
      const answer = yield* restore(Effect.raceFirst(joined, silence.pipe(Effect.as(null)))).pipe(
        Effect.onInterrupt(() =>
          Effect.suspend(() => {
            keepsClient = started || performance.now() - asked < firstOutputMs / 2;
            return stop;
          }),
        ),
      );
      if (answer) return { ...answer, started, written, lastMethod };
      yield* stop;
      yield* restore(Effect.raceFirst(Fiber.await(fiber).pipe(Effect.asVoid), Effect.sleep(stopMs)));
      return { value: null, lost: null, started, written, lastMethod };
    }),
  );
});

export const answerWithinLimit = Effect.fn("ScreenAnswer.withinLimit")(function* <A, E>(
  request: ScreenAnswerRequest<A, E>,
) {
  const limits = request.limits ?? SCREEN_ANSWER_LIMITS;
  let lastLost: E | null = null;
  for (const [index, firstOutputMs] of limits.firstOutputMs.entries()) {
    const asked = performance.now();
    const { value, lost, started, written, lastMethod } = yield* watchedAttempt(request, firstOutputMs, limits);
    if (value !== null) return value;
    lastLost = lost;
    logger.warn(lost ? "The model process stopped before an answer." : "The model gave no answer in time.", {
      attempt: index + 1,
      of: limits.firstOutputMs.length,
      ms: Math.round(performance.now() - asked),
      started,
      written,
      lastMethod,
    });
    if (written) break;
  }
  if (lastLost !== null) return yield* Effect.fail(lastLost);
  return yield* new ProfileGenerationFailed({ cause: new Error(sourceText("error.computerUse.noAnswer")) });
});
