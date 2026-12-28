import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  WEBHOOK_DELIVERY_ID_HEADER,
  WEBHOOK_EVENTS_PATH,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from "@openbot/contracts/signal-protocol/webhook-route";
import { Effect, Schema } from "effect";
import { CentralAuthManager } from "../src/main/central-auth-manager";
import { RemoteWorkflowError, toRemoteWorkflowError } from "../src/main/remote-service-effects";
import { SignalIngress } from "../src/main/signal-ingress";
import { type E2eCheck, makeRecord } from "./e2e-report";
import { listenOnLoopback } from "./electron-fixture";
import {
  metricValue,
  signalMetrics,
  spawnSignal,
  startEntryDns,
  startTurnServer,
  until,
  waitForEntryState as waitForSignalEntryState,
} from "./signal-e2e-support";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "signal-home-stop-gate");
const ENTRY_HOST = "signal.entry.test";
const ENTRY_IPV4 = "192.0.2.1";
const OTHER_IPV4 = "192.0.2.2";
const COUNTRY = "PL";
const HOST_ID = "host-stop-gate";
const TELEGRAM_BOT_ID = "777000333";
const WAIT_MS = 30_000;
const DELIVERY_LIMIT_MS = 60_000;
const SEND_INTERVAL_MS = 500;
const STEADY_DELIVERIES = 3;
const QUIET_MS = 3_000;
const DESKTOP_STARTS = 8;
const SLOW_D1_MS = 200;
const STALE_HOME_LIMIT_MS = 3_000;
const SESSION_SECRET = randomBytes(32).toString("base64url");
const AUTH_WEBHOOK_SECRET = randomBytes(32).toString("base64url");
const TURN_SECRET = randomBytes(32).toString("base64url");
const METRICS_TOKEN = randomBytes(32).toString("base64url");

const checks: E2eCheck[] = [];
const check = makeRecord(checks);

const SeededRoutes = Schema.Struct({ webhookRouteId: Schema.String });
const decodeSeeded = Schema.decodeUnknownSync(Schema.fromJsonString(SeededRoutes));
const IssuedTicket = Schema.Struct({ signalUrl: Schema.String });
const decodeIssued = Schema.decodeUnknownSync(Schema.fromJsonString(IssuedTicket));

type HomeId = "a" | "b" | "c";

interface Home {
  id: HomeId;
  signalPort: number;
  healthPort: number;
  url: string;
  child: ChildProcess;
  exited: Promise<string>;
}

interface Delivered {
  deliveryId: string;
  at: number;
}

interface Attempt {
  at: number;
  status: number | string;
}

interface SenderResult {
  home: HomeId;
  firstDeliveryId: string;
  attempts: Attempt[];
  statuses: Record<string, number>;
  firstAcceptedAfterStopMs: number | null;
  steadyAccepted: number;
}

const output: string[] = [];
const children: ChildProcess[] = [];

const heldPorts: Server[] = [];

function freePort(): Promise<number> {
  const server = createServer();
  heldPorts.push(server);
  return listenOnLoopback(server);
}

const ports = {
  a: { signal: await freePort(), health: await freePort() },
  b: { signal: await freePort(), health: await freePort() },
  c: { signal: await freePort(), health: await freePort() },
};
await Promise.all(heldPorts.map((server) => new Promise((closed) => server.close(closed))));
const homeUrl = (id: HomeId) => `ws://127.0.0.1:${ports[id].signal}/v1/signal`;
const turnServer = await startTurnServer();
const dnsServer = await startEntryDns(ENTRY_HOST, () => ENTRY_IPV4);
const sessionRoot = mkdtempSync(join(tmpdir(), "signal-home-stop-gate-"));

const shim = spawn("bun", [resolve(ROOT, "apps/auth-api/scripts/ingress-tickets-worker.ts")], {
  cwd: ROOT,
  env: {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    INGRESS_E2E_SIGNAL_URL: homeUrl("a"),
    INGRESS_E2E_TELEGRAM_BOT_ID: TELEGRAM_BOT_ID,
    INGRESS_E2E_SIGNAL_HOMES: (["a", "b", "c"] as const).map((id) => `${id}=${homeUrl(id)}`).join(","),
    INGRESS_E2E_SIGNAL_HOME_COUNTRIES: `${COUNTRY}=b+c`,
    INGRESS_E2E_SIGNAL_SERVICE: "on",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
children.push(shim);
shim.stderr?.on("data", (chunk: Buffer) => output.push(`[account] ${chunk.toString()}`));
const shimReady = await new Promise<{ port: number; publicJwk: unknown }>((resolveReady, reject) => {
  if (!shim.stdout) return reject(new Error("No account service output."));
  const lines = createInterface({ input: shim.stdout });
  lines.once("line", (line) => resolveReady(JSON.parse(line)));
  shim.once("exit", (code) => reject(new Error(`The account service shim exited with code ${code}.`)));
});
const accountUrl = `http://127.0.0.1:${shimReady.port}`;
const shimCall = async (path: string, body: { hostId: string; machineToken: string } | { d1DelayMs: number }) =>
  (await fetch(`${accountUrl}${path}`, { method: "POST", body: JSON.stringify(body) })).text();

function startHome(id: HomeId, publicIpv4: string): Home {
  const child = spawnSignal(
    {
      REMOTE_SIGNAL_PORT: String(ports[id].signal),
      REMOTE_HEALTH_PORT: String(ports[id].health),
      REMOTE_TICKET_PUBLIC_KEYS: JSON.stringify({ keys: [shimReady.publicJwk] }),
      REMOTE_CONTROL_PLANE_URL: accountUrl,
      REMOTE_SESSION_SECRET: SESSION_SECRET,
      REMOTE_AUTH_WEBHOOK_SECRET: AUTH_WEBHOOK_SECRET,
      TURN_SHARED_SECRET: TURN_SECRET,
      TURN_PORT: String(turnServer.address().port),
      REMOTE_METRICS_TOKEN: METRICS_TOKEN,
      REMOTE_DRAIN_SECONDS: "2",
      SIGNAL_ID: id,
      SIGNAL_ENTRY_HOST: ENTRY_HOST,
      SIGNAL_PUBLIC_IPV4: publicIpv4,
      SIGNAL_ENTRY_TEST_DNS_SERVER: `127.0.0.1:${dnsServer.address().port}`,
      SIGNAL_ENTRY_TEST_CHECK_SECONDS: "1",
      SIGNAL_INGRESS_FORWARD_TEST_LOOPBACK: "true",
    },
    (text) => output.push(`[${id}] ${text}`),
  );
  children.push(child);
  const exited = new Promise<string>((resolveExit) =>
    child.once("exit", (code, signal) => resolveExit(signal ?? String(code))),
  );
  return { id, signalPort: ports[id].signal, healthPort: ports[id].health, url: homeUrl(id), child, exited };
}

const metrics = (home: Home) => signalMetrics(home.healthPort, METRICS_TOKEN);

async function forwardCounters(home: Home) {
  const text = await metrics(home).catch(() => "");
  return {
    forwarded: metricValue(text, 'openbot_remote_ingress_forwards_total{result="forwarded"}'),
    failed: metricValue(text, 'openbot_remote_ingress_forwards_total{result="failed"}'),
    received: metricValue(text, 'openbot_remote_ingress_forwards_received_total{result="accepted"}'),
  };
}

const waitForEntryState = (home: Home, isEntry: boolean) =>
  waitForSignalEntryState(home, METRICS_TOKEN, isEntry, () => {
    const homeOutput = output.filter((chunk) => chunk.startsWith(`[${home.id}] `)).join("");
    return `: ${homeOutput.slice(-800)}`;
  });

const machineToken = randomBytes(24).toString("base64url");
const delivered: Delivered[] = [];
const ingressStates: Array<{ at: number; state: string }> = [];
interface AccountCall {
  at: number;
  call: string;
  home: string;
  signalUrl: string;
}

const accountCalls: AccountCall[] = [];

interface HostPeerPlacement {
  country: string;
  preferredSignalHome?: HomeId;
  failedSignalUrl?: string;
}

const hostPeerTicket = async (placement: HostPeerPlacement, hostId = HOST_ID, token = machineToken) => {
  const response = await fetch(`${accountUrl}/v2/remote/hosts/${hostId}/ticket`, {
    method: "POST",
    body: JSON.stringify({ machineToken: token, signalHome: true, ...placement }),
  });
  return decodeIssued(await response.text()).signalUrl;
};

function homeOfUrl(url: string): HomeId | "unknown" {
  for (const id of ["a", "b", "c"] as const) if (url === homeUrl(id)) return id;
  return "unknown";
}

let deliveryNumber = 0;

async function postWebhook(home: Home, routeId: string, deliveryId: string): Promise<number | string> {
  return fetch(`http://127.0.0.1:${home.signalPort}${WEBHOOK_EVENTS_PATH}/${routeId}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [WEBHOOK_TIMESTAMP_HEADER]: String(Math.floor(Date.now() / 1_000)),
      [WEBHOOK_DELIVERY_ID_HEADER]: deliveryId,
      [WEBHOOK_SIGNATURE_HEADER]: `sha256=${"0".repeat(64)}`,
    },
    body: JSON.stringify({ deliveryId }),
    signal: AbortSignal.timeout(10_000),
  }).then(
    async (response) => {
      await response.arrayBuffer();
      return response.status;
    },
    (error: unknown) => (error instanceof Error ? error.name : "error"),
  );
}

function nextDeliveryId(label: string) {
  deliveryNumber += 1;
  return `stop-gate-${label}-${deliveryNumber}`;
}

async function retryingSender(home: Home, routeId: string, label: string, stoppedAt: number): Promise<SenderResult> {
  const attempts: Attempt[] = [];
  const firstDeliveryId = nextDeliveryId(`${label}-${home.id}`);
  const deadline = stoppedAt + DELIVERY_LIMIT_MS;
  let firstAcceptedAfterStopMs: number | null = null;
  while (Date.now() < deadline) {
    const status = await postWebhook(home, routeId, firstDeliveryId);
    attempts.push({ at: Date.now() - stoppedAt, status });
    if (status === 202) {
      firstAcceptedAfterStopMs = Date.now() - stoppedAt;
      break;
    }
    await Bun.sleep(SEND_INTERVAL_MS);
  }
  let steadyAccepted = 0;
  if (firstAcceptedAfterStopMs !== null)
    for (let index = 0; index < STEADY_DELIVERIES; index += 1) {
      const status = await postWebhook(home, routeId, nextDeliveryId(`${label}-${home.id}-steady`));
      if (status === 202) steadyAccepted += 1;
    }
  const statuses: Record<string, number> = {};
  for (const attempt of attempts) statuses[String(attempt.status)] = (statuses[String(attempt.status)] ?? 0) + 1;
  return { home: home.id, firstDeliveryId, attempts, statuses, firstAcceptedAfterStopMs, steadyAccepted };
}

async function sendOnce(home: Home, routeId: string, label: string): Promise<SentOnce> {
  const deliveryId = nextDeliveryId(`${label}-${home.id}`);
  const status = await postWebhook(home, routeId, deliveryId);
  await until(() => delivered.some((entry) => entry.deliveryId === deliveryId), deliveryId, 5_000).catch(
    () => undefined,
  );
  return { home: home.id, status, reached: delivered.some((entry) => entry.deliveryId === deliveryId) };
}

function duplicates() {
  const counts = new Map<string, number>();
  for (const entry of delivered) counts.set(entry.deliveryId, (counts.get(entry.deliveryId) ?? 0) + 1);
  return [...counts].filter(([, count]) => count > 1).map(([deliveryId, count]) => ({ deliveryId, count }));
}

interface SentOnce {
  home: HomeId;
  status: number | string;
  reached: boolean;
}

type CaseReport = Awaited<ReturnType<typeof stopCase>>["summary"];

interface Scenarios {
  startsWithTwoLinks?: Awaited<ReturnType<typeof startWithTwoLinks>>[];
  baseline?: SentOnce[];
  sigterm?: CaseReport;
  restartedB?: SentOnce;
  sigkill?: CaseReport;
  deliveries?: { total: number; duplicates: Array<{ deliveryId: string; count: number }> };
}

const scenarios: Scenarios = {};
const homes: Home[] = [];
let ingress: SignalIngress | null = null;
let releaseWebhooks: (() => void) | null = null;

async function stopCase(options: {
  label: string;
  stop: Home;
  signal: "SIGTERM" | "SIGKILL";
  senders: Home[];
  routeId: string;
  hostPeerMove: boolean;
}) {
  const { label, stop, signal, senders, routeId } = options;
  const counters = Object.fromEntries(
    await Promise.all(homes.map(async (home) => [home.id, await forwardCounters(home)] as const)),
  );
  const deliveredBefore = delivered.length;
  const stoppedAt = Date.now();
  stop.child.kill(signal);
  const exited = await Promise.race([stop.exited, Bun.sleep(WAIT_MS).then(() => "still running")]);
  const exitMs = Date.now() - stoppedAt;
  const moved = options.hostPeerMove
    ? homeOfUrl(await hostPeerTicket({ failedSignalUrl: stop.url, country: COUNTRY }))
    : null;
  const results = await Promise.all(senders.map((home) => retryingSender(home, routeId, label, stoppedAt)));
  const firstHostDelivery = delivered.slice(deliveredBefore)[0];
  const stopToFirstDeliveryMs = firstHostDelivery ? firstHostDelivery.at - stoppedAt : null;
  const onlineAt = ingressStates.find((entry) => entry.at > stoppedAt && entry.state === "online")?.at ?? null;
  await Bun.sleep(QUIET_MS);
  const after = Object.fromEntries(
    await Promise.all(homes.map(async (home) => [home.id, await forwardCounters(home)] as const)),
  );
  const calls = accountCalls.filter((entry) => entry.at > stoppedAt);
  const summary = {
    signal,
    stopped: stop.id,
    exit: exited,
    exitMs,
    hostPeerMovedTo: moved,
    ingressStates: ingressStates
      .filter((entry) => entry.at >= stoppedAt)
      .map((entry) => ({ afterStopMs: entry.at - stoppedAt, state: entry.state })),
    ingressBackOnlineAfterStopMs: onlineAt === null ? null : onlineAt - stoppedAt,
    ingressTicketCalls: calls.map((entry) => ({
      afterStopMs: entry.at - stoppedAt,
      ingressHome: entry.home,
      signalHome: homeOfUrl(entry.signalUrl),
    })),
    stopToFirstDeliveryMs,
    limitMs: DELIVERY_LIMIT_MS,
    senders: results,
    forwardCountersBefore: counters,
    forwardCountersAfter: after,
  };
  return { summary, results, stopToFirstDeliveryMs, calls };
}

function desktopIngress(hostId: string, token: string, calls: AccountCall[]): SignalIngress {
  const centralAuth = new CentralAuthManager({
    apiUrl: accountUrl,
    storagePath: join(sessionRoot, `${hostId}.bin`),
    encrypt: (value) => Buffer.from(value),
    decrypt: (value) => value.toString(),
  });
  centralAuth.useHostCredential(hostId, token);
  const unused = () => Effect.fail(new RemoteWorkflowError({ cause: new Error("This route is not used.") }));
  return new SignalIngress({
    hostId: () => hostId,
    signedIn: () => true,
    issueTicket: (id) => centralAuth.issueRemoteHostTicket(id).pipe(toRemoteWorkflowError),
    issueSlackRoute: unused,
    issueDiscordRoute: unused,
    issueWebhookRoute: (id) => centralAuth.issueWebhookRoute(id).pipe(toRemoteWorkflowError),
    issueGitHubRoute: unused,
    issueIngressTickets: (id, routes, ingressHome) =>
      centralAuth.issueIngressTickets(id, routes, ingressHome).pipe(
        Effect.tap((issued) =>
          Effect.sync(() =>
            calls.push({
              at: Date.now(),
              call: "ingress-tickets",
              home: ingressHome,
              signalUrl: issued === "unsupported" ? "" : issued.signalUrl,
            }),
          ),
        ),
        toRemoteWorkflowError,
      ),
  });
}

async function startWithTwoLinks(start: number, senders: readonly Home[]) {
  const hostId = `${HOST_ID}-start-${start}`;
  const token = randomBytes(32).toString("base64url");
  const { webhookRouteId } = decodeSeeded(await shimCall("/__host", { hostId, machineToken: token }));
  await hostPeerTicket({ preferredSignalHome: "b", country: COUNTRY }, hostId, token);
  const calls: AccountCall[] = [];
  const received: string[] = [];
  const desktop = desktopIngress(hostId, token, calls);
  desktop.handleWebhooks((delivery) =>
    Effect.sync(() => {
      received.push(delivery.deliveryId);
      return { status: 202 as const };
    }),
  );
  desktop.acquireWebhooks();
  desktop.acquireWatchRelay();
  await until(
    () => calls.some((call) => call.home === "entry") && desktop.state() === "online" && desktop.webhookReady(),
    `start ${start} online`,
    WAIT_MS,
  );
  await until(() => calls.length === 2, `start ${start} first request`, 2_000);
  await Bun.sleep(SLOW_D1_MS);
  const lost: HomeId[] = [];
  for (const home of senders) {
    const deliveryId = nextDeliveryId(`start-${start}-${home.id}`);
    await postWebhook(home, webhookRouteId, deliveryId);
    if (!received.includes(deliveryId)) lost.push(home.id);
  }
  await Effect.runPromise(desktop.dispose());
  return { start, asked: calls.map((call) => call.home), lost };
}

try {
  const homeA = startHome("a", ENTRY_IPV4);
  const homeB = startHome("b", OTHER_IPV4);
  const homeC = startHome("c", OTHER_IPV4);
  homes.push(homeA, homeB, homeC);
  await waitForEntryState(homeA, true);
  await waitForEntryState(homeB, false);
  await waitForEntryState(homeC, false);

  const seeded = decodeSeeded(await shimCall("/__host", { hostId: HOST_ID, machineToken }));
  const routeId = seeded.webhookRouteId;
  const placedHome = homeOfUrl(await hostPeerTicket({ preferredSignalHome: "b", country: COUNTRY }));
  check("Setup: the account service places the host on home b, not on the entry a", placedHome === "b", {
    placedHome,
  });

  const desktop = desktopIngress(HOST_ID, machineToken, accountCalls);
  ingress = desktop;
  desktop.onState((state) => ingressStates.push({ at: Date.now(), state }));
  desktop.handleWebhooks((delivery) =>
    Effect.sync(() => {
      delivered.push({ deliveryId: delivery.deliveryId, at: Date.now() });
      return { status: 202 as const };
    }),
  );
  releaseWebhooks = desktop.acquireWebhooks();
  await until(() => desktop.state() === "online" && desktop.webhookReady(), "the desktop ingress online", WAIT_MS);
  const firstHome = homeOfUrl(accountCalls.at(-1)?.signalUrl ?? "");
  check(
    "Setup: the real desktop SignalIngress asks for a placed home and opens its socket on home b",
    firstHome === "b",
    {
      accountCalls,
    },
  );

  const baseline = [await sendOnce(homeA, routeId, "baseline"), await sendOnce(homeC, routeId, "baseline")];
  scenarios.baseline = baseline;
  check(
    "Baseline: a webhook sent to the entry a and a webhook sent to home c reach the host on home b",
    baseline.every((entry) => entry.status === 202 && entry.reached),
    baseline,
  );

  await shimCall("/__mode", { d1DelayMs: SLOW_D1_MS });
  const starts = await Promise.all(
    Array.from({ length: DESKTOP_STARTS }, (_, index) => startWithTwoLinks(index + 1, [homeA, homeB, homeC])),
  );
  await shimCall("/__mode", { d1DelayMs: 0 });
  scenarios.startsWithTwoLinks = starts;
  check(
    "Start: when a second link needs the entry a, events sent to each home reach the host",
    starts.every((entry) => entry.lost.length === 0),
    starts,
  );

  const term = await stopCase({
    label: "sigterm",
    stop: homeB,
    signal: "SIGTERM",
    senders: [homeA, homeC],
    routeId,
    hostPeerMove: true,
  });
  scenarios.sigterm = term.summary;
  check("SIGTERM: home b stops", term.summary.exit !== "still running", { exit: term.summary.exit });
  check(
    "SIGTERM: the account service moves the host peer from home b to home c",
    term.summary.hostPeerMovedTo === "c",
    { hostPeerMovedTo: term.summary.hostPeerMovedTo },
  );
  check(
    "SIGTERM: the desktop SignalIngress opens its socket again on home c",
    desktop.state() === "online" &&
      term.calls.at(-1) !== undefined &&
      homeOfUrl(term.calls.at(-1)?.signalUrl ?? "") === "c",
    { ingressTicketCalls: term.summary.ingressTicketCalls, states: term.summary.ingressStates },
  );
  check(
    `SIGTERM: a webhook sent after the stop reaches the host in ${DELIVERY_LIMIT_MS / 1_000} s or less`,
    term.stopToFirstDeliveryMs !== null && term.stopToFirstDeliveryMs <= DELIVERY_LIMIT_MS,
    { stopToFirstDeliveryMs: term.stopToFirstDeliveryMs },
  );
  check(
    "SIGTERM: each retrying sender (entry a and home c) gets 202, and its next webhooks also get 202",
    term.results.every(
      (entry) => entry.firstAcceptedAfterStopMs !== null && entry.steadyAccepted === STEADY_DELIVERIES,
    ),
    term.results.map(({ attempts: _attempts, ...rest }) => rest),
  );
  check(
    `SIGTERM: each sender gets 202 in ${STALE_HOME_LIMIT_MS / 1_000} s or less after the ingress is online again on home c`,
    term.summary.ingressBackOnlineAfterStopMs !== null &&
      term.results.every(
        (entry) =>
          entry.firstAcceptedAfterStopMs !== null &&
          entry.firstAcceptedAfterStopMs - (term.summary.ingressBackOnlineAfterStopMs ?? 0) <= STALE_HOME_LIMIT_MS,
      ),
    {
      ingressBackOnlineAfterStopMs: term.summary.ingressBackOnlineAfterStopMs,
      senders: term.results.map((entry) => ({
        home: entry.home,
        firstAcceptedAfterStopMs: entry.firstAcceptedAfterStopMs,
      })),
    },
  );
  check(
    "SIGTERM: a webhook sent during the gap gets 503 and is not kept for later",
    term.results.every((entry) => Object.keys(entry.statuses).every((status) => status === "202" || status === "503")),
    term.results.map((entry) => ({ home: entry.home, statuses: entry.statuses })),
  );

  const homeB2 = startHome("b", OTHER_IPV4);
  homes.splice(homes.indexOf(homeB), 1, homeB2);
  await waitForEntryState(homeB2, false);
  const restartedBaseline = await sendOnce(homeB2, routeId, "restarted");
  scenarios.restartedB = restartedBaseline;
  check(
    "After the restart of home b: a webhook sent to home b reaches the host on home c",
    restartedBaseline.status === 202 && restartedBaseline.reached,
    restartedBaseline,
  );

  const kill = await stopCase({
    label: "sigkill",
    stop: homeC,
    signal: "SIGKILL",
    senders: [homeA, homeB2],
    routeId,
    hostPeerMove: false,
  });
  scenarios.sigkill = kill.summary;
  check("SIGKILL: home c stops at once", kill.summary.exit === "SIGKILL", { exit: kill.summary.exit });
  check(
    "SIGKILL: with no host peer move, the desktop SignalIngress falls back to the entry a",
    desktop.state() === "online" &&
      kill.calls.at(-1)?.home === "entry" &&
      homeOfUrl(kill.calls.at(-1)?.signalUrl ?? "") === "a",
    { ingressTicketCalls: kill.summary.ingressTicketCalls, states: kill.summary.ingressStates },
  );
  check(
    `SIGKILL: a webhook sent after the crash reaches the host in ${DELIVERY_LIMIT_MS / 1_000} s or less`,
    kill.stopToFirstDeliveryMs !== null && kill.stopToFirstDeliveryMs <= DELIVERY_LIMIT_MS,
    { stopToFirstDeliveryMs: kill.stopToFirstDeliveryMs },
  );
  check(
    "SIGKILL: each retrying sender (entry a and home b) gets 202, and its next webhooks also get 202",
    kill.results.every(
      (entry) => entry.firstAcceptedAfterStopMs !== null && entry.steadyAccepted === STEADY_DELIVERIES,
    ),
    kill.results.map(({ attempts: _attempts, ...rest }) => rest),
  );
  check(
    `SIGKILL: each sender gets 202 in ${STALE_HOME_LIMIT_MS / 1_000} s or less after the ingress is online again on the entry a`,
    kill.summary.ingressBackOnlineAfterStopMs !== null &&
      kill.results.every(
        (entry) =>
          entry.firstAcceptedAfterStopMs !== null &&
          entry.firstAcceptedAfterStopMs - (kill.summary.ingressBackOnlineAfterStopMs ?? 0) <= STALE_HOME_LIMIT_MS,
      ),
    {
      ingressBackOnlineAfterStopMs: kill.summary.ingressBackOnlineAfterStopMs,
      senders: kill.results.map((entry) => ({
        home: entry.home,
        firstAcceptedAfterStopMs: entry.firstAcceptedAfterStopMs,
      })),
    },
  );
  check(
    "SIGKILL: a webhook sent during the gap gets 503 and is not kept for later",
    kill.results.every((entry) => Object.keys(entry.statuses).every((status) => status === "202" || status === "503")),
    kill.results.map((entry) => ({ home: entry.home, statuses: entry.statuses })),
  );

  const repeated = duplicates();
  scenarios.deliveries = { total: delivered.length, duplicates: repeated };
  check("No webhook delivery ID reaches the host two times", repeated.length === 0, scenarios.deliveries);
} catch (error) {
  check("The scenarios ran to the end", false, error instanceof Error ? error.message : String(error));
} finally {
  releaseWebhooks?.();
  if (ingress) await Effect.runPromise(ingress.dispose());
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  turnServer.close();
  dnsServer.close();
  rmSync(sessionRoot, { recursive: true, force: true });
}

const passed = checks.length > 0 && checks.every((entry) => entry.passed);
const report = {
  generatedAt: new Date().toISOString(),
  modelled: {
    hostPeerMove:
      "After the SIGTERM, the test calls /v2/remote/hosts/:id/ticket with failedSignalUrl, as the host peer (TeamWebRtcHostGateway renewSignal) does when its Signal socket closes. After the SIGKILL, the test does not make this call, to model an ingress that asks before the host peer moves.",
    accountService:
      "The real RemoteControlPlane runs on a local SQLite D1 in apps/auth-api/scripts/ingress-tickets-worker.ts. It answers ingress-tickets, ticket and route-wake. Its Signal service endpoints accept every signature.",
    webhookSender: `A sender sends the same delivery ID again every ${SEND_INTERVAL_MS} ms until it gets 202.`,
  },
  scenarios,
  checks,
  passed,
  ...(passed ? {} : { serviceOutput: output.join("").slice(-12_000) }),
};
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
for (const entry of checks)
  process.stdout.write(
    entry.passed ? `PASS ${entry.name}\n` : `FAIL ${entry.name}: ${JSON.stringify(entry.detail ?? null)}\n`,
  );
process.exit(passed ? 0 : 1);
