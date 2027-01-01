import { type AgentModelOption, type AgentStatus, GLIDE_USAGE_ID, isGlideModel } from "@openbot/contracts/ipc";
import {
  SCREEN_ASSISTANT_PROVIDERS,
  type ScreenAssistantAnswer,
  type ScreenAssistantPreparation,
  type ScreenAssistantStep,
} from "@openbot/contracts/team-protocol/screen-assistant-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Deferred, Effect, Fiber, Option } from "effect";
import type { AgentProvider } from "../agent-client";
import { type ProviderPreference, runnableStartingChoice } from "./model-choice";
import { type GenerationObserver, ProfileGenerationFailed } from "./profile-generation";
import { ProviderOperationFailed } from "./provider-runtime";
import { formattedScreenAnswer } from "./screen-answer-format";
import { answerWithinLimit, screenAnswerLimits } from "./screen-answer-limit";
import { redactScreenAnswer, screenInkObserver } from "./screen-assistant-ink";
import {
  automaticScreenModel,
  screenAssistantModel,
  screenAssistantPrompt,
  withAssistantImage,
} from "./screen-assistant-model";
import { isLostProvider, ScreenProviderHealth, screenFailure, screenStartFailure } from "./screen-provider-health";
import { sideSessionUsageObserver } from "./usage-collection";
import { profileBusy, type WarmGenerations } from "./warm-generations";

const logger = createOpenBotLogger("agent-service");
const GLIDE_PROVIDER_CHECK_MS = 15_000;
const GLIDE_PROVIDER_START_MS = 20_000;

export interface ScreenAssistantControllerOptions {
  startingModels: () => AgentModelOption[];
  providerAvailable: (provider: AgentProvider) => boolean;
  preference: () => ProviderPreference;
  providersStatus: () => NonNullable<AgentStatus["providers"]>;
  developmentDefaults: () => boolean;
  listProviderModels: (provider: AgentProvider) => Effect.Effect<unknown, unknown>;
  ensureProvider: (provider: AgentProvider) => Effect.Effect<unknown, ProviderOperationFailed>;
  reportSideRefusal: (provider: AgentProvider, params: unknown) => void;
  acceptSideAnswer: (provider: AgentProvider) => void;
  onStatus: (listener: () => void) => () => void;
  isStopping: () => boolean;
  profileClientsBusy: () => boolean;
  warmGenerations: WarmGenerations;
  usage: () => Parameters<typeof sideSessionUsageObserver>[1];
  redactionSnapshot: () => (text: string) => string;
}

export class ScreenAssistantController {
  readonly #options: ScreenAssistantControllerOptions;
  readonly #health = new ScreenProviderHealth();

  constructor(options: ScreenAssistantControllerOptions) {
    this.#options = options;
  }

  recentlyUsed(provider: AgentProvider): boolean {
    return this.#health.recentlyUsed(provider);
  }

  markProviderActive(provider: AgentProvider): void {
    this.#health.answered(provider);
  }

  #glideModel(choice: ScreenAssistantPreparation, usable: (provider: AgentProvider) => boolean = () => true) {
    const models = this.#options.startingModels().filter((option) => isGlideModel(option) && usable(option.provider));
    const providerAvailable = (provider: AgentProvider) => this.#options.providerAvailable(provider);
    const rested = (provider: AgentProvider) => providerAvailable(provider) && !this.#health.resting(provider);
    const selected = choice.model
      ? models.find((option) => option.id === choice.model)
      : (automaticScreenModel(models, rested) ??
        automaticScreenModel(models, providerAvailable) ??
        runnableStartingChoice(models, this.#options.preference(), this.#options.providersStatus(), {
          developmentDefaults: this.#options.developmentDefaults(),
          providerAvailable,
        })?.model);
    return selected
      ? screenAssistantModel({ provider: selected.provider, model: selected.id }, [selected], choice)
      : null;
  }

  readonly #listedGlideModel = Effect.fn("ScreenAssistantController.listedGlideModel")(function* (
    this: ScreenAssistantController,
    choice: ScreenAssistantPreparation,
  ) {
    const listed = this.#glideModel(choice);
    if (listed) return listed;
    const listAvailable = Effect.fn("ScreenAssistantController.listGlideModels")(function* (
      this: ScreenAssistantController,
    ) {
      const done = Deferred.makeUnsafe<void>();
      const fibers = yield* Effect.forEach(SCREEN_ASSISTANT_PROVIDERS, (provider) =>
        this.#glideProviderStarted(provider).pipe(
          Effect.andThen(() => this.#options.listProviderModels(provider)),
          Effect.ignore,
          Effect.tap(() =>
            Effect.sync(() => {
              if (this.#glideModel(choice)) Deferred.doneUnsafe(done, Effect.void);
            }),
          ),
          Effect.forkChild,
        ),
      );
      const all = Effect.forEach(fibers, (fiber) => Fiber.join(fiber), { discard: true });
      yield* Effect.raceFirst(Deferred.await(done), all);
      yield* Effect.forEach(fibers, (fiber) => Fiber.interrupt(fiber), { concurrency: "unbounded", discard: true });
    }).bind(this);
    yield* listAvailable();
    const found = this.#glideModel(choice);
    if (found || !this.#checkingGlideProviders()) return found;
    yield* this.#glideProvidersChecked(choice);
    if (this.#glideModel(choice)) return this.#glideModel(choice);
    yield* listAvailable();
    return this.#glideModel(choice);
  });

  #checkingGlideProviders(): boolean {
    const providers = this.#options.providersStatus();
    return SCREEN_ASSISTANT_PROVIDERS.some((id) =>
      providers.some((provider) => provider.id === id && provider.state === "checking"),
    );
  }

  #glideProvidersChecked(choice: ScreenAssistantPreparation) {
    return Effect.callback<void>((resume) => {
      let detach: (() => void) | null = null;
      const cleanup = () => {
        detach?.();
        detach = null;
      };
      const check = () => {
        if (this.#options.isStopping() || this.#glideModel(choice) || !this.#checkingGlideProviders()) {
          cleanup();
          resume(Effect.void);
        }
      };
      detach = this.#options.onStatus(check);
      check();
      return Effect.sync(cleanup);
    }).pipe(Effect.timeoutOption(GLIDE_PROVIDER_CHECK_MS));
  }

  readonly prepare = Effect.fn("ScreenAssistantController.prepare")(function* (
    this: ScreenAssistantController,
    input: ScreenAssistantPreparation,
  ) {
    if (this.#options.isStopping()) return;
    const model = this.#glideModel(input);
    if (!model) return;
    this.#health.used(model.provider);
    yield* this.#glideProviderStarted(model.provider).pipe(Effect.ignore);
    if (!this.#options.isStopping()) yield* this.#options.warmGenerations.prepareScreen(model);
  }).bind(this);

  readonly #glideProviderStarted = Effect.fn("ScreenAssistantController.glideProviderStarted")(function* (
    this: ScreenAssistantController,
    provider: AgentProvider,
  ) {
    const start = yield* Effect.forkDetach(this.#options.ensureProvider(provider), { startImmediately: true });
    yield* Fiber.join(start).pipe(
      Effect.timeoutOrElse({
        duration: GLIDE_PROVIDER_START_MS,
        orElse: () =>
          Effect.fail(new ProviderOperationFailed({ cause: new Error(sourceText("error.computerUse.noAnswer")) })),
      }),
    );
  });

  readonly #glideAnswer = Effect.fn("ScreenAssistantController.glideAnswer")(function* (
    this: ScreenAssistantController,
    model: AgentModelOption,
    input: ScreenAssistantStep,
    onDrawing?: (prefix: string, redact: (text: string) => string) => void,
  ) {
    const { provider } = model;
    this.#health.used(provider);
    yield* this.#glideProviderStarted(provider).pipe(Effect.mapError(screenStartFailure));
    if (this.#options.isStopping() || this.#options.profileClientsBusy())
      return yield* Effect.fail(screenFailure(profileBusy()));
    const usage = sideSessionUsageObserver(
      "screen-assistant",
      this.#options.usage(),
      GLIDE_USAGE_ID,
      provider,
      model.id,
    );
    const snapshot = () => this.#options.redactionSnapshot();
    let streamedPreview = false;
    const preview =
      onDrawing &&
      screenInkObserver(snapshot, (drawing, redact) => {
        if (drawing) streamedPreview = true;
        onDrawing(drawing, redact);
      });
    const startedAt = performance.now();
    let firstTokenMs: number | null = null;
    const observe: GenerationObserver = (notification, prefix) => {
      usage(notification);
      if (notification.method === "error") this.#options.reportSideRefusal(provider, notification.params);
      if (prefix !== undefined) {
        if (firstTokenMs === null && prefix.length > 0) firstTokenMs = Math.round(performance.now() - startedAt);
        preview?.(prefix);
      }
    };
    const prompt = snapshot()(screenAssistantPrompt(provider, input.prompt));
    const answer = yield* withAssistantImage(input.image, (paths) =>
      formattedScreenAnswer(
        provider,
        (outputSchema) =>
          answerWithinLimit({
            attempt: (watched, keepsClient) =>
              this.#options.isStopping()
                ? Effect.fail(profileBusy())
                : this.#options.warmGenerations.generateWith(provider, model, prompt, {
                    hooks: watched,
                    images: paths,
                    keepsClient,
                    mode: "screen",
                    outputSchema,
                    taskId: input.taskId,
                  }),
            observe,
            isLost: isLostProvider,
            limits: screenAnswerLimits(provider),
          }),
        () => !streamedPreview,
      ),
    ).pipe(
      Effect.tapError((failure) =>
        Effect.sync(() => logger.warn("Could not answer a Glide step.", { provider, error: failure.cause })),
      ),
      Effect.mapError(screenFailure),
    );
    const totalMs = Math.round(performance.now() - startedAt);
    logger.info("Glide model answered.", {
      provider,
      model: model.id,
      taskId: input.taskId ?? null,
      ttfbMs: firstTokenMs,
      totalMs,
      answerChars: answer.length,
    });
    this.#health.used(provider);
    this.#health.answered(provider);
    this.#options.acceptSideAnswer(provider);
    return { model: model.id, text: redactScreenAnswer(answer, snapshot()) };
  });

  #otherGlideModel(failed: AgentModelOption, input: ScreenAssistantStep): AgentModelOption | null {
    if (input.model) return null;
    const other = this.#glideModel(
      input,
      (provider) => provider !== failed.provider && !this.#health.resting(provider),
    );
    return other && other.provider !== failed.provider ? other : null;
  }

  readonly step = Effect.fn("ScreenAssistantController.step")(function* (
    this: ScreenAssistantController,
    input: ScreenAssistantStep,
    onDrawing?: (prefix: string, redact: (text: string) => string) => void,
  ): Effect.fn.Return<ScreenAssistantAnswer, ProfileGenerationFailed> {
    const failed = (message: string) => new ProfileGenerationFailed({ cause: new Error(message) });
    const running = Effect.suspend(() =>
      this.#options.isStopping() ? Effect.fail(failed(sourceText("error.backend.shuttingDown"))) : Effect.void,
    );
    yield* running;
    const model = yield* this.#listedGlideModel(input).pipe(
      Effect.timeoutOption(GLIDE_PROVIDER_START_MS),
      Effect.map(Option.getOrNull),
    );
    if (!model) return yield* failed(sourceText("error.computerUse.screenModel"));
    let drawn = false;
    const draw =
      onDrawing &&
      ((prefix: string, redact: (text: string) => string) => {
        if (prefix) drawn = true;
        onDrawing(prefix, redact);
      });
    const answerFrom = (option: AgentModelOption) =>
      this.#glideAnswer(option, input, draw).pipe(
        Effect.tapError((failure) => Effect.sync(() => this.#health.failed(option.provider, failure))),
      );
    const answer = yield* answerFrom(model).pipe(
      Effect.catch((failure) => {
        const other =
          failure.otherProvider && !drawn && !this.#options.isStopping() ? this.#otherGlideModel(model, input) : null;
        if (!other) return Effect.fail(failure);
        logger.warn("Glide asks another provider.", { failed: model.provider, next: other.provider });
        return answerFrom(other).pipe(Effect.mapError(() => failure));
      }),
      Effect.catch((failure) => running.pipe(Effect.andThen(Effect.fail(failed(failure.text))))),
    );
    if (!answer.text.trim()) return yield* failed(sourceText("error.computerUse.assistantFailed"));
    return answer;
  }).bind(this);
}
