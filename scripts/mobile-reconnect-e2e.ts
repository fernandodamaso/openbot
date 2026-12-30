import { mock, spyOn } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import {
  ConnectionUnavailableError,
  ConnectionWaits,
} from "../apps/mobile/src/features/workspace/model/connection-waits";
import type { NetworkChange } from "../apps/mobile/src/shared/lib/network-change";
import {
  createRemoteConnectionRecovery,
  REMOTE_RETRY_COOLDOWN_MAX_MS,
  REMOTE_RETRY_COOLDOWN_MS,
  REMOTE_RETRY_DELAYS_MS,
  REMOTE_RETRY_LIMIT,
  type RemoteRecoveryStatus,
} from "../packages/team-client/src/remote-recovery";
import { type E2eCheck, makeRecord } from "./e2e-report";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "mobile-reconnect-e2e");
const JITTER = 0.2;
const TIMER_SLACK_MS = 250;
const FAST_RECOVERY_GOAL_MS = 12_500;
const CHANGE_SETTLE_MS = 1_000;
const MOVE_LIMIT_MS = 200;
const NETWORK_EVENT_LIMIT_MS = 3_000;
const NETWORK_QUIET_MS = 1_500;
const HOLD_QUIET_MS = 1_000;
const HOLD_RETURN_LIMIT_MS = 100;
const HOLD_TEST_LIMIT_MS = 400;
const SHARE_SEND_LIMIT_MS = 120_000;
const CONNECT_MS = 100;
const TWO_COPIES_MS = 5_000;
const HANDOVER_LIMIT_MS = 500;

const checks: E2eCheck[] = [];
const check = makeRecord(checks);

async function recoveryAfterDrops(failures: number) {
  const attempts: number[] = [];
  const statuses: RemoteRecoveryStatus[] = [];
  const online = Promise.withResolvers<number>();
  const startedAt = performance.now();
  const recovery = createRemoteConnectionRecovery(
    async () => {
      attempts.push(performance.now() - startedAt);
      if (attempts.length <= failures) throw new Error("The host did not answer.");
    },
    () => {},
    (status) => {
      statuses.push(status);
      if (status.phase === "online") online.resolve(performance.now() - startedAt);
    },
  );
  recovery.setActive(true);
  const onlineAfterMs = await online.promise;
  recovery.dispose();
  return { attempts, statuses, onlineAfterMs };
}

async function cooldownAfterLimit() {
  const cooldown = Promise.withResolvers<RemoteRecoveryStatus>();
  let attempts = 0;
  const startedAt = performance.now();
  const recovery = createRemoteConnectionRecovery(
    async () => {
      attempts += 1;
      throw new Error("The host did not answer.");
    },
    () => {},
    (status) => {
      if (status.phase === "cooldown") cooldown.resolve(status);
    },
  );
  recovery.setActive(true);
  const status = await cooldown.promise;
  const reachedAfterMs = performance.now() - startedAt;
  recovery.dispose();
  return { status, attempts, reachedAfterMs };
}

async function growingCooldown() {
  const firstOfCycle = new Map<number, ReturnType<typeof Promise.withResolvers<RemoteRecoveryStatus>>>();
  const cycle = (attempts: number) => {
    const waiter = firstOfCycle.get(attempts) ?? Promise.withResolvers<RemoteRecoveryStatus>();
    firstOfCycle.set(attempts, waiter);
    return waiter;
  };
  let attempts = 0;
  const recovery = createRemoteConnectionRecovery(
    async () => {
      attempts += 1;
      throw new Error("The host did not answer.");
    },
    () => {},
    (status) => {
      if (status.phase === "cooldown") cycle(attempts).resolve(status);
    },
  );
  recovery.setActive(true);
  const first = await cycle(REMOTE_RETRY_LIMIT).promise;
  const second = await cycle(REMOTE_RETRY_LIMIT * 2).promise;
  recovery.refresh();
  const afterRefresh = await cycle(REMOTE_RETRY_LIMIT * 3).promise;
  recovery.dispose();
  return {
    attempts,
    firstSeconds: first.remainingSeconds,
    secondSeconds: second.remainingSeconds,
    afterRefreshSeconds: afterRefresh.remainingSeconds,
  };
}

async function hostAwayBackoff() {
  const firstOfAttempt = new Map<number, ReturnType<typeof Promise.withResolvers<RemoteRecoveryStatus>>>();
  const afterAttempt = (count: number) => {
    const waiter = firstOfAttempt.get(count) ?? Promise.withResolvers<RemoteRecoveryStatus>();
    firstOfAttempt.set(count, waiter);
    return waiter;
  };
  let attempts = 0;
  let hostAway = true;
  let lastSeconds = -1;
  const recovery = createRemoteConnectionRecovery(
    async () => {
      attempts += 1;
      if (hostAway) throw Object.assign(new Error("The host is offline."), { reference: "signal/host_unavailable" });
      throw new Error("The host did not answer.");
    },
    () => {},
    (status) => {
      lastSeconds = status.remainingSeconds;
      if (status.phase === "waiting" || status.phase === "cooldown") afterAttempt(attempts).resolve(status);
    },
  );
  recovery.setActive(true);
  const first = await afterAttempt(1).promise;
  recovery.resetBackoff();
  recovery.resume();
  const afterReturn = { attempts, remainingSeconds: lastSeconds };
  const second = await afterAttempt(2).promise;
  hostAway = false;
  recovery.refresh();
  const ordinary = await afterAttempt(3).promise;
  recovery.dispose();
  return {
    firstSeconds: first.remainingSeconds,
    afterReturn,
    secondSeconds: second.remainingSeconds,
    ordinarySeconds: ordinary.remainingSeconds,
  };
}

interface NativeNetworkState {
  type: string;
  isConnected: boolean;
}

const readWaiters: { count: number; resolve: () => void }[] = [];
const networkListeners = new Set<(state: NativeNetworkState) => void>();
const appStateListeners = new Set<(state: string) => void>();
const native: { state: NativeNetworkState; address: string; reads: number } = {
  state: { type: "WIFI", isConnected: true },
  address: "0.0.0.0",
  reads: 0,
};

mock.module("expo-network", () => ({
  NetworkStateType: {
    NONE: "NONE",
    UNKNOWN: "UNKNOWN",
    CELLULAR: "CELLULAR",
    WIFI: "WIFI",
    ETHERNET: "ETHERNET",
    VPN: "VPN",
    OTHER: "OTHER",
  },
  addNetworkStateListener: (listener: (state: NativeNetworkState) => void) => {
    networkListeners.add(listener);
    return { remove: () => networkListeners.delete(listener) };
  },
  getNetworkStateAsync: async () => ({ ...native.state }),
  getIpAddressAsync: async () => {
    native.reads += 1;
    const address = native.address;
    for (const waiter of readWaiters.filter((item) => native.reads >= item.count)) {
      readWaiters.splice(readWaiters.indexOf(waiter), 1);
      setImmediate(waiter.resolve);
    }
    return address;
  },
}));
const appState = { current: "active" };
mock.module("react-native", () => ({
  AppState: {
    get currentState() {
      return appState.current;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) };
    },
  },
}));
type SubscribeNetworkMoves = (listener: (change: NetworkChange) => void) => () => void;

function isNetworkPathModule(value: unknown): value is { subscribeNetworkMoves: SubscribeNetworkMoves } {
  return (
    typeof value === "object" &&
    value !== null &&
    "subscribeNetworkMoves" in value &&
    typeof value.subscribeNetworkMoves === "function"
  );
}

const NETWORK_PATH_MODULE = join(ROOT, "apps", "mobile", "src", "shared", "lib", "network-path.ts");
const networkPath = await import(NETWORK_PATH_MODULE);
if (!isNetworkPathModule(networkPath)) throw new Error("network-path.ts does not export subscribeNetworkMoves.");
const { subscribeNetworkMoves } = networkPath;

interface ReconnectHold {
  held(): boolean;
  startWhileInactive(): void;
  end(): void;
  cancel(): void;
}
type CreateReconnectHold = (onEnd: () => void, limitMs?: number) => ReconnectHold;

function isReconnectHoldModule(value: unknown): value is { createReconnectHold: CreateReconnectHold } {
  return (
    typeof value === "object" &&
    value !== null &&
    "createReconnectHold" in value &&
    typeof value.createReconnectHold === "function"
  );
}

const RECONNECT_HOLD_MODULE = join(
  ROOT,
  "apps",
  "mobile",
  "src",
  "features",
  "workspace",
  "model",
  "reconnect-hold.ts",
);
const reconnectHoldModule = await import(RECONNECT_HOLD_MODULE);
if (!isReconnectHoldModule(reconnectHoldModule)) throw new Error("reconnect-hold.ts does not export the hold.");
const { createReconnectHold } = reconnectHoldModule;

interface ConnectionOwners {
  subscribe(listener: () => void): () => void;
  owns(copy: symbol): boolean;
  open(copy: symbol): () => void;
  claim(copy: symbol): void;
}

function isConnectionOwnerModule(value: unknown): value is { createConnectionOwners: () => ConnectionOwners } {
  return (
    typeof value === "object" &&
    value !== null &&
    "createConnectionOwners" in value &&
    typeof value.createConnectionOwners === "function"
  );
}

const CONNECTION_OWNER_MODULE = join(
  ROOT,
  "apps",
  "mobile",
  "src",
  "features",
  "workspace",
  "model",
  "connection-owners.ts",
);
const connectionOwnerModule = await import(CONNECTION_OWNER_MODULE);
if (!isConnectionOwnerModule(connectionOwnerModule))
  throw new Error("connection-owners.ts does not export the owners.");
const { createConnectionOwners } = connectionOwnerModule;

async function twoAppCopies(oneOwner: boolean) {
  const owners = createConnectionOwners();
  let session: symbol | null = null;
  let replaced = 0;
  const openCopy = () => {
    const copy = Symbol();
    let phase: RemoteRecoveryStatus["phase"] = "connecting";
    let reportConnected = () => {};
    const connected = () => session === copy && phase === "online";
    const recovery = createRemoteConnectionRecovery(
      async () => {
        await new Promise((done) => setTimeout(done, CONNECT_MS));
        const previous = session;
        session = copy;
        if (previous && previous !== copy) {
          replaced += 1;
          replace.get(previous)?.();
        }
      },
      () => {},
      (status) => {
        phase = status.phase;
        if (connected()) reportConnected();
      },
    );
    replace.set(copy, () => recovery.offline(new Error("The other copy took the session.")));
    const apply = () => {
      recovery.setActive(!oneOwner || owners.owns(copy));
      if (phase === "waiting") recovery.resume();
    };
    const unsubscribe = owners.subscribe(apply);
    const close = owners.open(copy);
    apply();
    return {
      touch: () => owners.claim(copy),
      connected,
      whenConnected: () =>
        within(
          new Promise<true>((done) => {
            reportConnected = () => done(true);
            if (connected()) done(true);
          }),
          HANDOVER_LIMIT_MS,
        ),
      close: () => {
        replace.delete(copy);
        if (session === copy) session = null;
        unsubscribe();
        close();
        recovery.dispose();
      },
    };
  };
  const replace = new Map<symbol, () => void>();
  const first = openCopy();
  await first.whenConnected();
  const second = openCopy();
  await new Promise((done) => setTimeout(done, TWO_COPIES_MS));
  const whileBothOpen = { replaced, secondConnected: second.connected() };
  first.touch();
  const firstAfterTouch = await first.whenConnected();
  first.touch();
  second.touch();
  const secondAfterTouch = await second.whenConnected();
  second.close();
  const firstAfterClose = await first.whenConnected();
  first.close();
  return { whileBothOpen, firstAfterTouch, secondAfterTouch, firstAfterClose, replaced };
}

function changeAppState(state: string) {
  appState.current = state;
  for (const listener of [...appStateListeners]) listener(state);
}

async function dropWhile(state: "active" | "inactive", limitMs?: number) {
  appState.current = "active";
  const statuses: string[] = [];
  let attempts = 0;
  let attempted = Promise.withResolvers<void>();
  const recovery = createRemoteConnectionRecovery(
    async () => {
      attempts += 1;
      attempted.resolve();
    },
    () => {},
    (status) => statuses.push(status.phase),
  );
  const hold = createReconnectHold(() => recovery.setActive(true), limitMs);
  recovery.setActive(true);
  await attempted.promise;
  await new Promise((done) => setTimeout(done, 20));
  attempted = Promise.withResolvers<void>();
  statuses.length = 0;
  changeAppState(state);
  const timers = spyOn(globalThis, "setTimeout");
  hold.startWhileInactive();
  const holdLimitMs = timers.mock.calls.at(-1)?.[1] ?? 0;
  timers.mockRestore();
  if (hold.held()) recovery.setActive(false);
  recovery.offline(new Error("The other client took the session."));
  return {
    recovery,
    hold,
    holdLimitMs,
    statuses,
    attempts: () => attempts,
    nextAttempt: (withinMs: number) =>
      within(
        attempted.promise.then(() => true),
        withinMs,
      ),
  };
}

async function reconnectHolds() {
  const shared = await dropWhile("inactive");
  const heldAttempts = shared.attempts();
  shared.recovery.refresh();
  shared.recovery.hostOnline();
  shared.recovery.networkRestored();
  shared.recovery.resume();
  shared.recovery.resetBackoff();
  await shared.nextAttempt(HOLD_QUIET_MS);
  const duringHold = { attempts: shared.attempts() - heldAttempts, statuses: [...shared.statuses] };
  changeAppState("active");
  const onReturn = { attempted: await shared.nextAttempt(HOLD_RETURN_LIMIT_MS), held: shared.hold.held() };
  await new Promise((done) => setTimeout(done, HOLD_QUIET_MS));
  const afterReturn = shared.attempts() - heldAttempts;
  shared.recovery.dispose();

  const visible = await dropWhile("active");
  const whileActive = { held: visible.hold.held(), attempted: await visible.nextAttempt(HOLD_QUIET_MS) };
  visible.recovery.dispose();

  const long = await dropWhile("inactive", HOLD_TEST_LIMIT_MS);
  const beforeLimit = await long.nextAttempt(HOLD_TEST_LIMIT_MS / 2);
  const afterLimit = await long.nextAttempt(HOLD_TEST_LIMIT_MS);
  long.recovery.dispose();

  const left = await dropWhile("inactive", HOLD_TEST_LIMIT_MS);
  left.hold.cancel();
  changeAppState("active");
  const afterCancel = await left.nextAttempt(HOLD_TEST_LIMIT_MS * 2);
  left.recovery.dispose();
  appState.current = "active";
  return {
    limitMs: shared.holdLimitMs,
    duringHold,
    onReturn,
    afterReturn,
    whileActive,
    beforeLimit,
    afterLimit,
    afterCancel,
  };
}

function addressRead(): Promise<void> {
  const count = native.reads + 1;
  return new Promise((resolve) => readWaiters.push({ count, resolve }));
}

function within<T>(promise: Promise<T>, limitMs: number): Promise<T | null> {
  return Promise.race([promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), limitMs))]);
}

interface NetworkStep {
  type: string;
  address: string;
  connected?: boolean;
  via?: "listener" | "return";
}

interface NetworkScenario {
  name: string;
  steps: [NetworkStep, ...NetworkStep[]];
  expected: NetworkChange | null;
}

async function applyStep(step: NetworkStep) {
  native.state = { type: step.type, isConnected: step.connected ?? true };
  native.address = step.address;
  const read = step.connected === false ? Promise.resolve() : addressRead();
  if (step.via === "return") for (const listener of appStateListeners) listener("active");
  else for (const listener of networkListeners) listener({ ...native.state });
  await read;
}

async function runNetworkScenario(scenario: NetworkScenario) {
  const [first, ...rest] = scenario.steps;
  native.state = { type: first.type, isConnected: true };
  native.address = first.address;
  const events: { change: NetworkChange; afterLastStepMs: number }[] = [];
  const firstEvent = Promise.withResolvers<void>();
  let lastStepAt = performance.now();
  const initialRead = addressRead();
  const unsubscribe = subscribeNetworkMoves((change) => {
    events.push({ change, afterLastStepMs: Math.round(performance.now() - lastStepAt) });
    firstEvent.resolve();
  });
  await initialRead;
  for (const step of rest) {
    lastStepAt = performance.now();
    await applyStep(step);
  }
  await within(firstEvent.promise, NETWORK_EVENT_LIMIT_MS);
  await within(new Promise<never>(() => {}), NETWORK_QUIET_MS);
  unsubscribe();
  return { name: scenario.name, expected: scenario.expected, events };
}

async function networkScenarios() {
  const wifi = (address: string): NetworkStep => ({ type: "WIFI", address });
  const home = wifi("192.168.1.20");
  const tailscale = { type: "VPN", address: "100.101.4.9" };
  const tailscaleV6 = { type: "VPN", address: "fd7a:115c:a1e0::9" };
  const vpn = { type: "VPN", address: "10.8.0.2" };
  const scenarios: NetworkScenario[] = [
    { name: "Wi-Fi to mobile data", steps: [home, { type: "CELLULAR", address: "0.0.0.0" }], expected: "moved" },
    { name: "iOS VPN turns on", steps: [home, { type: "UNKNOWN", address: "192.168.1.20" }], expected: "changed" },
    { name: "Android VPN turns off", steps: [tailscale, home], expected: "changed" },
    {
      name: "Tailscale turns on while the app is away",
      steps: [home, { ...tailscale, via: "return" }],
      expected: "changed",
    },
    { name: "Tailscale switches from IPv6 to IPv4", steps: [tailscaleV6, tailscale], expected: "changed" },
    { name: "A VPN replaces Tailscale", steps: [tailscale, vpn], expected: "changed" },
    {
      name: "Tailscale replaces a VPN after a lost address",
      steps: [vpn, { type: "VPN", address: "::" }, tailscaleV6],
      expected: "changed",
    },
    { name: "Wi-Fi changes while a VPN shuts down", steps: [vpn, home, wifi("10.0.0.31")], expected: "moved" },
    {
      name: "iOS VPN on, Wi-Fi to mobile data",
      steps: [
        { type: "UNKNOWN", address: "192.168.1.20" },
        { type: "UNKNOWN", address: "0.0.0.0" },
      ],
      expected: "changed",
    },
    {
      name: "iOS VPN on, mobile data to Wi-Fi",
      steps: [
        { type: "UNKNOWN", address: "0.0.0.0" },
        { type: "UNKNOWN", address: "192.168.1.20" },
      ],
      expected: "changed",
    },
    {
      name: "Android VPN on, same tunnel address",
      steps: [tailscale, tailscale],
      expected: null,
    },
    { name: "another Wi-Fi network", steps: [home, wifi("10.0.0.31")], expected: "moved" },
    { name: "signal strength only", steps: [home, home], expected: null },
    {
      name: "no address while roaming, then another Wi-Fi",
      steps: [home, wifi("0.0.0.0"), wifi("10.0.0.31")],
      expected: "moved",
    },
    {
      name: "VPN flaps three times in one second",
      steps: [home, { type: "UNKNOWN", address: "192.168.1.20" }, home, { type: "UNKNOWN", address: "192.168.1.20" }],
      expected: "changed",
    },
    {
      name: "Wi-Fi drops and comes back",
      steps: [home, { type: "NONE", address: "0.0.0.0", connected: false }, home],
      expected: null,
    },
    {
      name: "mobile data seen at the return to the app",
      steps: [home, { type: "CELLULAR", address: "0.0.0.0", via: "return" }],
      expected: "moved",
    },
  ];
  const results = [];
  for (const scenario of scenarios) results.push(await runNetworkScenario(scenario));
  return results;
}

async function createAfterReturn(scenario: {
  phaseInBackground?: RemoteRecoveryStatus["phase"];
  removedInBackground?: boolean;
  onlineAfterReturn?: boolean;
}) {
  const waits = new ConnectionWaits();
  const returned = Promise.withResolvers<void>();
  waits.setPhase("server", "connecting");
  const outcome = waits
    .whenReadyInApp("server", {
      untilActive: () => returned.promise,
      checkServer: () => {
        if (scenario.removedInBackground) throw new ConnectionUnavailableError("removed");
      },
    })
    .then(
      () => "ready",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
  waits.dropAll(new ConnectionUnavailableError(sourceText("error.remote.appInBackground")));
  await new Promise((done) => setTimeout(done, 20));
  if (scenario.phaseInBackground) waits.setPhase("server", scenario.phaseInBackground);
  if (scenario.phaseInBackground === "online") waits.settle("server", null);
  if (scenario.removedInBackground) waits.drop("server", new ConnectionUnavailableError("removed"));
  returned.resolve();
  const first = await Promise.race([outcome, new Promise<string>((done) => setTimeout(done, 200, "waiting"))]);
  if (!scenario.onlineAfterReturn) return [first];
  waits.setPhase("server", "online");
  waits.settle("server", null);
  return [first, await outcome];
}

async function createAgentReturns() {
  return {
    stillOffline: await createAfterReturn({ onlineAfterReturn: true }),
    onlineInBackground: await createAfterReturn({ phaseInBackground: "online" }),
    removedInBackground: await createAfterReturn({ removedInBackground: true }),
    suspendedInBackground: await createAfterReturn({ phaseInBackground: "suspended" }),
  };
}

async function run() {
  await mkdir(OUT, { recursive: true });

  const returns = await createAgentReturns();
  check(
    "agent creation goes on after a return to the app",
    JSON.stringify(returns) ===
      JSON.stringify({
        stillOffline: ["waiting", "ready"],
        onlineInBackground: ["ready"],
        removedInBackground: ["removed"],
        suspendedInBackground: [sourceText("error.remote.selectedServerOffline")],
      }),
    returns,
  );

  const appCopies = Promise.all([twoAppCopies(false), twoAppCopies(true)]);
  const failures = REMOTE_RETRY_DELAYS_MS.length;
  const recovery = await recoveryAfterDrops(failures);
  const gaps = recovery.attempts.slice(1).map((at, index) => at - (recovery.attempts[index] ?? 0));
  gaps.forEach((gap, index) => {
    const base = REMOTE_RETRY_DELAYS_MS[index] ?? 0;
    check(
      `retry ${index + 1} waits ${base} ms plus jitter`,
      gap >= base - 20 && gap <= base * (1 + JITTER) + TIMER_SLACK_MS,
      { gapMs: Math.round(gap) },
    );
  });
  check(
    `online after ${failures} failed attempts within ${FAST_RECOVERY_GOAL_MS} ms`,
    recovery.onlineAfterMs <= FAST_RECOVERY_GOAL_MS,
    {
      onlineAfterMs: Math.round(recovery.onlineAfterMs),
    },
  );
  check("first attempt starts at once", (recovery.attempts[0] ?? Number.POSITIVE_INFINITY) < 100, {
    firstAttemptMs: Math.round(recovery.attempts[0] ?? -1),
  });

  const cooldown = await cooldownAfterLimit();
  check(`cooldown starts after ${REMOTE_RETRY_LIMIT} failed attempts`, cooldown.attempts === REMOTE_RETRY_LIMIT, {
    attempts: cooldown.attempts,
  });
  check(
    `cooldown is about ${REMOTE_RETRY_COOLDOWN_MS / 1000} s`,
    cooldown.status.remainingSeconds >= REMOTE_RETRY_COOLDOWN_MS / 1000 &&
      cooldown.status.remainingSeconds <= Math.ceil((REMOTE_RETRY_COOLDOWN_MS * (1 + JITTER)) / 1000),
    { remainingSeconds: cooldown.status.remainingSeconds, reachedAfterMs: Math.round(cooldown.reachedAfterMs) },
  );

  const growing = await growingCooldown();
  const doubled = (REMOTE_RETRY_COOLDOWN_MS * 2) / 1000;
  check(
    `the second cooldown is about ${doubled} s`,
    growing.secondSeconds >= doubled && growing.secondSeconds <= Math.ceil(doubled * (1 + JITTER)),
    growing,
  );
  check(
    `a refresh starts the cooldown again at ${REMOTE_RETRY_COOLDOWN_MS / 1000} s`,
    growing.afterRefreshSeconds >= REMOTE_RETRY_COOLDOWN_MS / 1000 &&
      growing.afterRefreshSeconds <= Math.ceil((REMOTE_RETRY_COOLDOWN_MS * (1 + JITTER)) / 1000),
    growing,
  );

  const away = await hostAwayBackoff();
  const awayFirst = REMOTE_RETRY_COOLDOWN_MS / 1000;
  check(
    `an offline host waits about ${awayFirst} s before the second attempt`,
    away.firstSeconds >= awayFirst && away.firstSeconds <= Math.ceil(awayFirst * (1 + JITTER)),
    away,
  );
  check(
    "a return to the app does not start a new burst for an offline host",
    away.afterReturn.attempts === 1 && away.afterReturn.remainingSeconds >= awayFirst - 1,
    away,
  );
  check(
    `the wait for an offline host grows to about ${awayFirst * 2} s`,
    away.secondSeconds >= awayFirst * 2 && away.secondSeconds <= Math.ceil(awayFirst * 2 * (1 + JITTER)),
    away,
  );
  check(
    "other failures keep the fast first retry",
    away.ordinarySeconds <= Math.ceil(((REMOTE_RETRY_DELAYS_MS[0] ?? 0) * (1 + JITTER)) / 1000),
    away,
  );

  const holds = await reconnectHolds();
  check(
    "a connection lost while the app is inactive is not taken back from the share sheet",
    holds.duringHold.attempts === 0 && holds.duringHold.statuses.length === 0,
    holds,
  );
  check(
    "the app connects once, at once, when it is active again",
    holds.onReturn.attempted === true && !holds.onReturn.held && holds.afterReturn === 1,
    holds,
  );
  check(
    "a connection lost while the app is active comes back with no wait",
    !holds.whileActive.held && holds.whileActive.attempted === true,
    holds,
  );
  check(
    "an app that stays inactive connects after the limit",
    holds.beforeLimit === null && holds.afterLimit === true && holds.limitMs > SHARE_SEND_LIMIT_MS,
    holds,
  );
  check("a cancelled hold starts no connection", holds.afterCancel === null, holds);

  const [fightingCopies, ownedCopies] = await appCopies;
  check(
    "two app copies that both connect take the session from each other",
    fightingCopies.whileBothOpen.replaced > 2,
    fightingCopies,
  );
  check(
    "a second app copy takes the session once and keeps it",
    ownedCopies.whileBothOpen.replaced === 1 && ownedCopies.whileBothOpen.secondConnected,
    ownedCopies,
  );
  check(
    "the app copy that the user touches connects at once",
    ownedCopies.firstAfterTouch === true && ownedCopies.secondAfterTouch === true && ownedCopies.replaced === 3,
    ownedCopies,
  );
  check("the other app copy connects when the owner closes", ownedCopies.firstAfterClose === true, ownedCopies);

  const network = await networkScenarios();
  for (const scenario of network) {
    const changes = scenario.events.map((event) => event.change);
    const expected = scenario.expected === null ? [] : [scenario.expected];
    check(
      `network: ${scenario.name} sends ${scenario.expected ?? "nothing"}`,
      JSON.stringify(changes) === JSON.stringify(expected),
      scenario.events,
    );
    const delay = scenario.events[0]?.afterLastStepMs;
    if (scenario.expected === "moved")
      check(`network: ${scenario.name} goes at once`, delay !== undefined && delay < MOVE_LIMIT_MS, { delay });
    if (scenario.expected === "changed")
      check(
        `network: ${scenario.name} waits about 1 s`,
        delay !== undefined && delay >= CHANGE_SETTLE_MS - 50 && delay < CHANGE_SETTLE_MS + MOVE_LIMIT_MS,
        { delay },
      );
  }

  const passed = checks.every((item) => item.passed);
  const report = {
    status: passed ? "passed" : "failed",
    retryDelaysMs: REMOTE_RETRY_DELAYS_MS,
    cooldownMs: REMOTE_RETRY_COOLDOWN_MS,
    cooldownMaxMs: REMOTE_RETRY_COOLDOWN_MAX_MS,
    growing,
    hostAway: away,
    recovery: {
      attemptsAtMs: recovery.attempts.map(Math.round),
      gapsMs: gaps.map(Math.round),
      onlineAfterMs: Math.round(recovery.onlineAfterMs),
    },
    reconnectHolds: holds,
    appCopies: { fighting: fightingCopies, owned: ownedCopies },
    network,
    checks,
  };
  const reportPath = join(OUT, "report.json");
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  const logger = createOpenBotLogger("mobile-reconnect-e2e");
  for (const item of checks) {
    if (item.passed) logger.info(`ok ${item.name}`);
    else logger.error(`FAIL ${item.name}`);
  }
  logger.info(`Report: ${reportPath}`);
  return passed ? 0 : 1;
}

process.exit(await run());
