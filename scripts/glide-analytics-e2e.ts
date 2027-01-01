import { resolve } from "node:path";
import type { ScreenAskImage } from "@openbot/contracts/ipc";
import type { AppTranslate } from "@openbot/i18n";
import { ANALYTICS_GENERATIONS } from "@openbot/telemetry";
import { Effect } from "effect";
import { HostAnalytics, type HostOpenPanelClient } from "../src/main/analytics";
import type { GlideRequestReport, GlideSessionReport } from "../src/main/glide-analytics";
import { ScreenAssistant } from "../src/main/screen-assistant";
import { DriverRefusal } from "../src/main/screen-assistant-refusal";
import { type E2eCheck, finishChecks, makeRecord } from "./e2e-report";
import { writeProviderReport } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/glide-analytics-e2e");
const SECRET_PROMPT = "send secret token sk-live-9876543210 to private-app";

type Sent = { name: string; properties: NonNullable<Parameters<HostOpenPanelClient["track"]>[1]> };
const sent: Sent[] = [];
const globals: Parameters<HostOpenPanelClient["setGlobalProperties"]>[0] = {};
const waiters: { count: number; resolve: () => void }[] = [];

function sentCount(count: number) {
  return new Promise<void>((resolveWait) => {
    if (sent.length >= count) resolveWait();
    else waiters.push({ count, resolve: resolveWait });
  });
}

const client: HostOpenPanelClient = {
  setGlobalProperties: (properties) => Object.assign(globals, properties),
  identify: async () => {},
  clear: () => {},
  track: async (name, properties = {}) => {
    sent.push({ name, properties: { ...properties } });
    for (const waiter of waiters.filter((item) => sent.length >= item.count)) {
      waiters.splice(waiters.indexOf(waiter), 1);
      waiter.resolve();
    }
  },
};

const checks: E2eCheck[] = [];
const check = makeRecord(checks);

async function run() {
  const analytics = new HostAnalytics(
    {
      enabled: true,
      trackingEnabled: true,
      appVersion: "0.0.0",
      platform: "darwin",
      resolveOwner: () => ({ id: "account-1", email: "owner@example.test" }),
      resolveAgent: () => null,
    },
    () => client,
  );
  const sessions = () => sent.filter((event) => event.name === "system_glide_session").map((e) => e.properties);
  const requests = () => sent.filter((event) => event.name === "system_glide_request").map((e) => e.properties);

  analytics.handleGlideSession({
    action: "opened",
    entryPoint: "shortcut",
    inputMode: "push",
    screenEnabled: true,
    serverKind: "local",
    displayCount: 2,
    fastMode: true,
    speakReplies: false,
    modelSource: "selected",
    model: "claude-sonnet-5-6",
  });
  await sentCount(1);
  const opened = sessions()[0] ?? {};
  check(
    "opened session reports entry point, input mode, displays, and selected model",
    opened.action === "opened" &&
      opened.entry_point === "shortcut" &&
      opened.input_mode === "push" &&
      opened.screen_enabled === true &&
      opened.server_kind === "local" &&
      opened.display_count === 2 &&
      opened.fast_mode === true &&
      opened.speak_replies === false &&
      opened.model_source === "selected" &&
      opened.model === "claude-sonnet-5-6",
    opened,
  );

  analytics.handleGlideSession({ action: "screen_consent", decision: "approved", serverKind: "remote" });
  analytics.handleGlideSession({ action: "failed", failureReason: "permission", serverKind: "local" });
  analytics.handleGlideSession({
    action: "closed",
    closeReason: "user",
    inputMode: "push",
    screenEnabled: true,
    serverKind: "local",
    durationMs: 42_500.6,
    requestCount: 3,
    voiceRequestCount: 2,
    typedRequestCount: 1,
    failedRequestCount: 1,
    stopCount: 1,
  });
  await sentCount(4);
  const closed = sessions()[3] ?? {};
  check(
    "closed session reports duration and request counters",
    closed.action === "closed" &&
      closed.close_reason === "user" &&
      closed.duration_ms === 42_501 &&
      closed.request_count === 3 &&
      closed.voice_request_count === 2 &&
      closed.typed_request_count === 1 &&
      closed.failed_request_count === 1 &&
      closed.stop_count === 1,
    closed,
  );

  const customReport: GlideRequestReport = {
    source: "voice",
    serverKind: "local",
    screenEnabled: true,
    controlEnabled: true,
    fastMode: true,
    model: "custom:my-private-model",
    handling: "model",
    outcome: "done",
    durationMs: 3_210.4,
    firstModelMs: 1_205.2,
    stepCount: 2,
    actionCount: 5,
    streamedActionCount: 2,
    editCount: 3,
    recoveryCount: 1,
    repairCount: 1,
    bargeInCount: 1,
    displaySwitched: true,
    approval: "approved",
    approvalVia: "voice",
  };
  analytics.handleGlideRequest(customReport);
  await sentCount(5);
  const custom = requests()[0] ?? {};
  check(
    "custom models redact to custom and all request metrics pass through",
    custom.source === "voice" &&
      custom.server_kind === "local" &&
      custom.model === "custom" &&
      custom.provider === undefined &&
      custom.handling === "model" &&
      custom.outcome === "done" &&
      custom.cause_code === undefined &&
      custom.duration_ms === 3_210 &&
      custom.first_model_ms === 1_205 &&
      custom.step_count === 2 &&
      custom.action_count === 5 &&
      custom.streamed_action_count === 2 &&
      custom.edit_count === 3 &&
      custom.recovery_count === 1 &&
      custom.repair_count === 1 &&
      custom.barge_in_count === 1 &&
      custom.display_switched === true &&
      custom.approval === "approved" &&
      custom.approval_via === "voice",
    custom,
  );

  analytics.handleGlideRequest({
    source: "typed",
    serverKind: "remote",
    screenEnabled: false,
    controlEnabled: false,
    fastMode: false,
    model: "gpt-6.3-astra",
    handling: "model",
    outcome: "failed",
    causeCode: "rate_limit",
    failureReason: "usage_limit",
    durationMs: 850,
    stepCount: 0,
    actionCount: 0,
    streamedActionCount: 0,
    editCount: 0,
    recoveryCount: 0,
    repairCount: 0,
    bargeInCount: 0,
    displaySwitched: false,
  });
  await sentCount(6);
  const failedReq = requests()[1] ?? {};
  check(
    "failed request derives provider and reports coarse cause_code",
    failedReq.provider === "codex" &&
      failedReq.model === "gpt-6.3-astra" &&
      failedReq.outcome === "failed" &&
      failedReq.cause_code === "rate_limit" &&
      failedReq.failure_reason === "usage_limit",
    failedReq,
  );

  const image: ScreenAskImage = { bgra: new Uint8Array(4 * 4 * 4), width: 4, height: 4 };
  const observed: GlideRequestReport[] = [];
  let idleResolve: (() => void) | null = null;
  let answer = JSON.stringify({ mode: "done", reply: "Done." });
  const waitIdle = () => new Promise<void>((r) => (idleResolve = r));
  const translate: AppTranslate = (key, ..._params) => key;
  const assistant = new ScreenAssistant({
    surface: { display: { x: 0, y: 0, width: 1000, height: 800 }, cursor: () => ({ x: 10, y: 10 }), panel: () => null },
    desktop: {
      available: () => false,
      stopped: () => false,
      stop: () => Effect.void,
      front: () => Effect.succeed(null),
      buttons: () => Effect.succeed([]),
      checkButton: () => Effect.fail(new Error("none")),
      navigationWithoutField: () => Effect.succeed(false),
      containsPoints: () => true,
      promptCovers: () => false,
      focusAt: () => Effect.succeed(null),
      returnToWindow: () => Effect.succeed(null),
      inputWindow: () => Effect.succeed(null),
      besidePopover: () => Effect.succeed(null),
      appAction: () => Effect.succeed(null),
      prepareClick: () => Effect.fail(new DriverRefusal("none", "none", "")),
      pageOnOtherDisplay: false,
      perform: () => Effect.void,
      finish: () => {},
    },
    translate,
    sharing: () => false,
    capture: () => Effect.succeed(image),
    encode: () => ({ jpeg: "", size: { width: 4, height: 4 } }),
    step: () => Effect.succeed({ model: "claude-sonnet-5-6", text: answer }),
    publish: (view) => {
      if (!view.busy && idleResolve) {
        const done = idleResolve;
        idleResolve = null;
        done();
      }
    },
    preview: () => {},
    dispose: () => {},
    serverKind: "local",
    fastMode: true,
    onRequest: (report) => {
      observed.push(report);
      analytics.handleGlideRequest(report);
    },
  });
  const idle = waitIdle();
  assistant.command({ kind: "say", text: SECRET_PROMPT, voice: true });
  await idle;
  await sentCount(7);

  const liveReq = requests()[2] ?? {};
  check(
    "ScreenAssistant emits one redacted request report end-to-end",
    observed.length === 1 &&
      liveReq.source === "voice" &&
      liveReq.provider === "claude" &&
      liveReq.model === "claude-sonnet-5-6" &&
      liveReq.handling === "model" &&
      liveReq.outcome === "done" &&
      liveReq.step_count === 1,
    liveReq,
  );

  const invalidSession: GlideSessionReport = {
    action: "opened",
    entryPoint: "shortcut",
    inputMode: "push",
    screenEnabled: true,
    serverKind: "local",
    displayCount: 999,
    fastMode: true,
    speakReplies: false,
    modelSource: "selected",
    model: SECRET_PROMPT,
  };
  answer = "No plan in this answer.";
  const failedIdle = waitIdle();
  assistant.command({ kind: "say", text: "Show me the save button", voice: true });
  await failedIdle;
  await sentCount(8);
  assistant.close();
  const unreadable = requests()[3] ?? {};
  check(
    "ScreenAssistant reports why a request failed",
    unreadable.outcome === "failed" && unreadable.failure_reason === "unreadable_answer",
    unreadable,
  );

  analytics.handleGlideSession(invalidSession);
  await sentCount(9);
  const sanitized = sessions()[4] ?? {};
  check(
    "allowlist drops invalid models and out-of-range counts",
    sanitized.model === undefined && sanitized.display_count === undefined,
    sanitized,
  );

  const wire = JSON.stringify(sent);
  check(
    "no prompt, secret, or private model string leaks into any event",
    !wire.includes(SECRET_PROMPT) && !wire.includes("sk-live") && !wire.includes("my-private-model"),
    { eventCount: sent.length },
  );
  check(
    "schema version matches bumped desktop_host generation",
    globals.event_schema_version === ANALYTICS_GENERATIONS.desktop_host,
    { version: globals.event_schema_version, expected: ANALYTICS_GENERATIONS.desktop_host },
  );

  await Effect.runPromise(analytics.close());
}

let passed = false;
try {
  await run();
  passed = checks.every((item) => item.passed);
} finally {
  await writeProviderReport(OUT, { passed, checks, sent });
}
finishChecks(OUT, checks, passed);
