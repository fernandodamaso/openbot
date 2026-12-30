import type { NotionWebhookVerificationState, VerifyNotionWebhookAction } from "@openbot/contracts/ipc-events";
import { createEffect, createSignal } from "solid-js";

const NOTION_POLL_MS = 2_000;

export type NotionVerificationUiState =
  | { phase: "idle" }
  | { phase: "starting"; error: null }
  | { phase: "waiting"; error: null }
  | { phase: "ready"; token: string; error: null }
  | { phase: "expired"; error: string | null };

type VerifyNotionFn = (action: VerifyNotionWebhookAction) => Promise<NotionWebhookVerificationState>;

export function createNotionWebhookVerification(options: {
  verify?: (() => VerifyNotionFn | undefined) | undefined;
  errorMessage: (cause: unknown) => string;
  onReady?: ((token: string) => void) | undefined;
  onPoll?: (() => void) | undefined;
}) {
  const [state, setState] = createSignal<NotionVerificationUiState>({ phase: "idle" });
  let run = 0;
  let activeVerify: VerifyNotionFn | undefined;

  async function start(verifyOverride?: VerifyNotionFn): Promise<void> {
    const verify = verifyOverride ?? options.verify?.();
    if (!verify) return;
    activeVerify = verify;
    run += 1;
    const current = run;
    setState({ phase: "starting", error: null });
    try {
      const result = await verify("start");
      if (current !== run) return;
      if (result.state === "ready") {
        setState({ phase: "ready", token: result.token, error: null });
        options.onReady?.(result.token);
      } else if (result.state === "waiting") {
        setState({ phase: "waiting", error: null });
      } else {
        setState({ phase: "expired", error: null });
      }
    } catch (cause) {
      if (current !== run) return;
      setState({ phase: "expired", error: options.errorMessage(cause) });
    }
  }

  function cancel(): void {
    const previous = state();
    const verify = activeVerify ?? options.verify?.();
    activeVerify = undefined;
    run += 1;
    setState({ phase: "idle" });
    if (verify && (previous.phase === "starting" || previous.phase === "waiting" || previous.phase === "ready")) {
      void verify("cancel").catch(() => undefined);
    }
  }

  function reset(): void {
    activeVerify = undefined;
    run += 1;
    setState({ phase: "idle" });
  }

  createEffect(
    () => state().phase === "waiting",
    (waiting) => {
      if (!waiting) return;
      const verify = activeVerify ?? options.verify?.();
      if (!verify) return;
      let stopped = false;
      const current = run;
      const timer = setInterval(() => {
        if (stopped || current !== run) return;
        options.onPoll?.();
        void verify("poll").then(
          (result) => {
            if (stopped || current !== run) return;
            if (result.state === "ready") {
              setState({ phase: "ready", token: result.token, error: null });
              options.onReady?.(result.token);
            } else if (result.state === "idle") {
              setState({ phase: "expired", error: null });
            }
          },
          () => undefined,
        );
      }, NOTION_POLL_MS);
      return () => {
        stopped = true;
        clearInterval(timer);
      };
    },
  );

  return { state, start, cancel, reset };
}
