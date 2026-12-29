import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  SIGNAL_PROTOCOL_VERSION,
  SIGNAL_TEAM_RELAY_CAPABILITY,
  SIGNAL_TEAM_RELAY_PATH,
  SIGNAL_TEAM_RELAY_READY,
  type SignalServerMessage,
} from "@openbot/contracts/signal-protocol/messages";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  decodeTeamProtocolV2AuthFrame,
  decodeTeamProtocolV2RpcFrame,
  encodeTeamProtocolV2Frame,
  teamProtocolV2AuthenticationTranscript,
} from "@openbot/contracts/team-protocol";
import type { ServerWebSocket } from "bun";
import { Effect } from "effect";
import { MobileAnalytics } from "../apps/mobile/src/features/analytics/analytics-core";
import { MobileConnectionAnalytics } from "../apps/mobile/src/features/analytics/connection";
import type { SafeProperties } from "../apps/mobile/src/features/analytics/events";
import { bytesToBase64Url } from "../packages/team-client/src/base64";
import { createEd25519Identity, signEd25519 } from "../packages/team-client/src/ed25519";
import {
  createRemoteTeamPeer,
  type RemoteSignalHomes,
  type RemoteTeamDiagnostic,
  type RemoteTeamPeerActions,
} from "../packages/team-client/src/remote-peer";
import { TeamRelay } from "../packages/team-client/src/team-relay";
import { type E2eCheck, makeRecord } from "./e2e-report";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "remote-peer-signal-home-e2e");
const SIGNAL_CONNECT_DELAY_MS = 300;
const STEP_LIMIT_MS = 10_000;
const HOST_ID = "host-e2e";

const checks: E2eCheck[] = [];
const check = makeRecord(checks);

async function within<T>(promise: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), STEP_LIMIT_MS);
  });
  const reached = await Promise.race([promise, limit]);
  clearTimeout(timer);
  return reached;
}

interface SocketData {
  readonly id: number;
  readonly home: string;
}

interface SignalEvent {
  readonly kind: "open" | "hello" | "close";
  readonly socket: number;
  readonly home: string;
  readonly at: number;
}

const events: SignalEvent[] = [];
const eventWaiters = new Set<{ test: (event: SignalEvent) => boolean; resolve: (event: SignalEvent) => void }>();
let nextSocket = 0;

function record(event: SignalEvent) {
  events.push(event);
  for (const waiter of eventWaiters)
    if (waiter.test(event)) {
      eventWaiters.delete(waiter);
      waiter.resolve(event);
    }
}

function nextEvent(test: (event: SignalEvent) => boolean, after: number): Promise<SignalEvent> {
  const seen = events.slice(after).find(test);
  if (seen) return Promise.resolve(seen);
  const waiter = Promise.withResolvers<SignalEvent>();
  eventWaiters.add({ test, resolve: waiter.resolve });
  return waiter.promise;
}

const server = Bun.serve<SocketData>({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request, bunServer) {
    await Bun.sleep(SIGNAL_CONNECT_DELAY_MS);
    const home = new URL(request.url).pathname.slice(1);
    nextSocket += 1;
    if (bunServer.upgrade(request, { data: { id: nextSocket, home } })) return undefined;
    return new Response("upgrade required", { status: 426 });
  },
  websocket: {
    open(socket: ServerWebSocket<SocketData>) {
      record({ kind: "open", socket: socket.data.id, home: socket.data.home, at: performance.now() });
    },
    message(socket: ServerWebSocket<SocketData>, message) {
      const hello = JSON.parse(String(message));
      if (hello.type !== "hello") return;
      record({ kind: "hello", socket: socket.data.id, home: socket.data.home, at: performance.now() });
      if (socket.data.home === "moved" || socket.data.home === "changed") return;
      if (socket.data.home === "closed") {
        socket.close(1011);
        return;
      }
      if (socket.data.home.startsWith("refused/")) {
        const code = socket.data.home.slice("refused/".length);
        if (code === "permission_denied")
          socket.send(JSON.stringify({ type: "host-waiting", version: 1, resumeToken: "private-token" }));
        socket.send(JSON.stringify({ type: "error", version: 1, code, message: "private rejection text" }));
        return;
      }
      socket.send(
        JSON.stringify({
          type: "ready",
          version: 1,
          connectionId: `connection-${socket.data.id}`,
          resumeToken: `resume-${socket.data.id}`,
          iceServers: [{ urls: "stun:127.0.0.1:9" }],
        }),
      );
    },
    close(socket: ServerWebSocket<SocketData>) {
      record({ kind: "close", socket: socket.data.id, home: socket.data.home, at: performance.now() });
    },
  },
});

const homeUrl = (home: string) => `ws://127.0.0.1:${server.port}/${home}`;

interface CaseResult {
  readonly name: string;
  readonly savedHome: string | null;
  readonly ticketHome: string;
  readonly opensBeforeTicket: number;
  readonly helloSocketOpenedBeforeTicket: boolean;
  readonly ticketToHelloMs: number | null;
  readonly sockets: number;
  readonly closedSockets: number;
  readonly saved: { hostId: string; signalUrl: string }[];
}

async function connectCase(name: string, savedHome: string | null, ticketHome: string): Promise<CaseResult> {
  const start = events.length;
  const saved: { hostId: string; signalUrl: string }[] = [];
  const savedOnce = Promise.withResolvers<void>();
  const signalHomes: RemoteSignalHomes = {
    get: (hostId) => (hostId === HOST_ID && savedHome ? homeUrl(savedHome) : undefined),
    set: (hostId, signalUrl) => {
      saved.push({ hostId, signalUrl });
      savedOnce.resolve();
    },
  };
  let ticketAt = 0;
  let opensBeforeTicket = 0;
  const actions: { current: RemoteTeamPeerActions } = {
    current: {
      async getBootstrap() {
        if (savedHome) await within(nextEvent((event) => event.kind === "open", start));
        opensBeforeTicket = events.slice(start).filter((event) => event.kind === "open").length;
        ticketAt = performance.now();
        return { sessionId: `session-${name}`, signalUrl: homeUrl(ticketHome), ticket: `ticket-${name}` };
      },
      async endSession() {},
      async onConnectionUpdate() {},
      async onTeamEvent() {},
    },
  };
  const peer = createRemoteTeamPeer(actions, { clientKind: "phone", signalHomes });
  const connecting = peer
    .execute({ id: `connect-${name}`, type: "connect", hostId: HOST_ID, hostPublicKey: "host-key" })
    .catch(() => null);
  const hello = await within(nextEvent((event) => event.kind === "hello", start));
  await within(savedOnce.promise);
  await peer.dispose();
  await within(connecting);
  const mine = events.slice(start);
  const helloOpen = hello ? mine.find((event) => event.kind === "open" && event.socket === hello.socket) : undefined;
  return {
    name,
    savedHome,
    ticketHome,
    opensBeforeTicket,
    helloSocketOpenedBeforeTicket: helloOpen !== undefined && helloOpen.at <= ticketAt,
    ticketToHelloMs: hello ? Math.round(hello.at - ticketAt) : null,
    sockets: new Set(mine.filter((event) => event.kind === "open").map((event) => event.socket)).size,
    closedSockets: mine.filter((event) => event.kind === "close" && event.home !== ticketHome).length,
    saved,
  };
}

async function cancelBeforeTicket(action: "background" | "disconnect" | "reject") {
  const start = events.length;
  const home = `pending-${action}`;
  const ticket = Promise.withResolvers<void>();
  let ended = 0;
  const actions: RemoteTeamPeerActions = {
    async getBootstrap() {
      await ticket.promise;
      if (action === "reject") throw new Error("The ticket request failed.");
      return { sessionId: home, signalUrl: homeUrl(home), ticket: "unused" };
    },
    async endSession() {
      ended++;
    },
    async onConnectionUpdate() {},
    async onTeamEvent() {},
  };
  const peer = createRemoteTeamPeer(
    { current: actions },
    { clientKind: "phone", signalHomes: { get: () => homeUrl(home), set() {} } },
  );
  try {
    const connecting = peer.execute({ id: home, type: "connect", hostId: HOST_ID, hostPublicKey: "host-key" });
    const opened = await within(nextEvent((event) => event.home === home && event.kind === "open", start));
    if (action === "background") peer.setActive(false);
    else if (action === "disconnect") await peer.execute({ id: "disconnect", type: "disconnect" });
    else ticket.resolve();
    const closed = await within(nextEvent((event) => event.socket === opened?.socket && event.kind === "close", start));
    ticket.resolve();
    const result = await within(connecting);
    const sentHello = events.slice(start).some((event) => event.home === home && event.kind === "hello");
    check(
      `${action} closes the early socket without sending a ticket`,
      !!opened && !!closed && result?.ok === false && !sentHello && ended === (action === "reject" ? 0 : 1),
      { opened: !!opened, closed: !!closed, sentHello, ended },
    );
  } finally {
    ticket.resolve();
    await peer.dispose();
  }
}

async function mobileFailures() {
  const sent: SafeProperties[] = [];
  const analytics = new MobileAnalytics(() => ({
    track(name, properties) {
      if (name === "mobile_connection_action") sent.push(properties);
      return undefined;
    },
    identify: () => undefined,
    clear: () => undefined,
  }));
  analytics.setEnabled(true);
  analytics.setUser({ id: "phone-test", email: "phone@example.test" });
  const started = performance.now();
  const trace = new MobileConnectionAnalytics(
    analytics,
    () => "off",
    () => started,
  );
  let first = true;
  for (const [home, phase, cause] of [
    ["ticket/401", "before_signal", "authentication"],
    ["ticket/429", "before_signal", "rate_limit"],
    ["directory", "before_signal", "network"],
    ["moved", "signal", "network"],
    ["changed", "signal", "network"],
    ["refused/host_unavailable", "host_unavailable", "unknown"],
    ["refused/authentication_required", "signal", "authentication"],
    ["refused/permission_denied", "signal", "permission"],
    ["refused/host_busy", "signal", "conflict"],
    ["refused/protocol_error", "signal", "invalid_request"],
    ["refused/rate_limited", "signal", "rate_limit"],
    ["refused/session_revoked", "signal", "authentication"],
    ["refused/private_code", "signal", "unknown"],
    ["closed", "signal", "network"],
  ] as const) {
    const limited = Promise.withResolvers<void>();
    const actions: RemoteTeamPeerActions = {
      async getBootstrap() {
        if (home.startsWith("ticket/"))
          throw Object.assign(new Error("private ticket error"), { status: Number(home.slice("ticket/".length)) });
        if (home === "directory")
          throw Object.assign(new Error("private directory error"), { reference: "network/directory" });
        trace.phase("ticket");
        return { sessionId: "private-session", signalUrl: homeUrl(home), ticket: "private-ticket" };
      },
      async endSession() {},
      async onConnectionUpdate(update) {
        if (update.reference === "signal/rate_limited") limited.resolve();
      },
      async onTeamEvent() {},
      async onDiagnostic({ step, detail }) {
        trace.diagnostic(step, detail);
      },
    };
    const peer = createRemoteTeamPeer({ current: actions }, { clientKind: "phone" });
    const finish = trace.attempt();
    try {
      const start = events.length;
      const attempt = peer.execute({ id: "connect", type: "connect", hostId: HOST_ID, hostPublicKey: "host-key" });
      if (home === "moved" || home === "changed") {
        const hello = await within(nextEvent((event) => event.kind === "hello" && event.home === home, start));
        if (!hello) throw new Error("The phone did not open Signal before the network changed.");
        if (home === "moved") peer.networkMoved();
        else peer.networkChanged();
      }
      if (home === "refused/rate_limited") {
        if ((await within(limited.promise)) === null) throw new Error("Signal did not report the rate limit.");
        await peer.execute({ id: "disconnect", type: "disconnect" });
      }
      const result = await within(attempt);
      if (!result || result.ok) throw new Error(`Expected a failed phone connection for ${home}.`);
      finish("failed", "connection", result.reference);
      await analytics.settled();
      const event = sent.shift();
      check(
        `phone connection for ${home} reports the failure without the server text or reference`,
        event?.failure_phase === phase &&
          event.cause_code === cause &&
          (event.launch_ms !== undefined) === first &&
          (event.signal_socket_ms !== undefined) === (phase === "signal" || phase === "host_unavailable") &&
          event.signal_ms === undefined &&
          !/private|signal\/|http\/|network\/|host-e2e|phone@example/u.test(JSON.stringify(event)),
        { phase: event?.failure_phase, cause: event?.cause_code },
      );
      first = false;
    } finally {
      await peer.dispose();
    }
  }
}

async function authStallRelayFallback() {
  const hostIdentity = await Effect.runPromise(
    createEd25519Identity((size) => crypto.getRandomValues(new Uint8Array(size))),
  );
  const clientFingerprint =
    "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99";
  const hostFingerprint =
    "11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00";
  const encoder = new TextEncoder();
  let connectionId = "";
  let grantSeq = 0;
  const sessionId = "session-auth-stall";
  const ticket = "ticket-auth-stall";

  class StalledDataChannel {
    binaryType = "arraybuffer";
    bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    readyState: RTCDataChannelState = "connecting";
    onopen: (() => void) | null = null;
    onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    constructor(readonly label: string) {}
    send(_data: string | ArrayBuffer) {}
    close() {
      this.readyState = "closed";
    }
    addEventListener() {}
    removeEventListener() {}
  }

  let openDelayMs = 0;
  let errorAfterOpenMs: number | null = null;
  let grantDelayMs = 0;
  let resendReadyAfterAnswerMs: number | null = null;
  let grantMode: "grant" | "unavailable" = "grant";
  let relayRequestsForConnection = 0;
  const grantedConnections = new Set<string>();

  class StalledPeerConnection {
    connectionState: RTCPeerConnectionState = "new";
    iceConnectionState: RTCIceConnectionState = "new";
    iceGatheringState: RTCIceGatheringState = "complete";
    signalingState: RTCSignalingState = "stable";
    localDescription: RTCSessionDescriptionInit | null = null;
    remoteDescription: RTCSessionDescriptionInit | null = null;
    onicecandidate: (() => void) | null = null;
    ondatachannel: (() => void) | null = null;
    onicecandidateerror: (() => void) | null = null;
    onicegatheringstatechange: (() => void) | null = null;
    oniceconnectionstatechange: (() => void) | null = null;
    onconnectionstatechange: (() => void) | null = null;
    readonly channels: StalledDataChannel[] = [];
    closed = false;

    createDataChannel(label: string) {
      const channel = new StalledDataChannel(label);
      this.channels.push(channel);
      return channel;
    }
    async createOffer() {
      return { type: "offer" as const, sdp: `v=0\r\na=fingerprint:sha-256 ${clientFingerprint}\r\n` };
    }
    async setLocalDescription(description: RTCSessionDescriptionInit) {
      this.localDescription = description;
      this.signalingState = "have-local-offer";
    }
    async setRemoteDescription(description: RTCSessionDescriptionInit) {
      this.remoteDescription = description;
      this.signalingState = "stable";
      const delay = openDelayMs;
      const failAfter = errorAfterOpenMs;
      const openAll = () => {
        if (this.closed) return;
        this.connectionState = "connected";
        this.iceConnectionState = "connected";
        this.onconnectionstatechange?.();
        for (const channel of this.channels) {
          channel.readyState = "open";
          channel.onopen?.();
        }
        if (failAfter !== null) {
          setTimeout(() => {
            if (this.closed) return;
            const rpc = this.channels[0];
            if (rpc) {
              rpc.readyState = "closed";
              rpc.onerror?.();
            }
          }, failAfter);
        }
      };
      if (delay > 0) setTimeout(openAll, delay);
      else queueMicrotask(openAll);
    }
    async addIceCandidate() {}
    setConfiguration() {}
    async getStats() {
      return new Map();
    }
    close() {
      this.closed = true;
      this.connectionState = "closed";
    }
  }

  interface RelaySocketData {
    mode: "signal" | "relay";
    grant?: string;
    peer?: ServerWebSocket<RelaySocketData>;
  }

  const waitingRelays = new Map<string, ServerWebSocket<RelaySocketData>>();
  const hostRelays = new Set<TeamRelay>();

  function startHostRelay(relayUrl: string, relayConnectionId: string, grant: string) {
    const hostNonce = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    let binding: { localFingerprint: string; remoteFingerprint: string } | null = null;
    const hostRelay = new TeamRelay({
      role: "host",
      signalUrl: relayUrl,
      connectionId: relayConnectionId,
      grant,
      accept: () => true,
      connected(nextBinding) {
        binding = nextBinding;
      },
      data(channel, data) {
        if (channel !== "rpc" || typeof data !== "string" || !binding) return;
        const authFrame = decodeTeamProtocolV2AuthFrame(data);
        if (authFrame.type === "auth-init") {
          const transcript = teamProtocolV2AuthenticationTranscript({
            hostId: HOST_ID,
            sessionId,
            ticket: authFrame.ticket,
            clientPublicKey: authFrame.clientPublicKey,
            clientNonce: authFrame.clientNonce,
            hostNonce,
            clientFingerprint: binding.remoteFingerprint,
            hostFingerprint: binding.localFingerprint,
          });
          void Effect.runPromise(signEd25519(encoder.encode(transcript), hostIdentity.secretKey)).then((sig) =>
            hostRelay.send(
              "rpc",
              encodeTeamProtocolV2Frame({
                version: 2,
                type: "auth-ready",
                clientNonce: authFrame.clientNonce,
                hostNonce,
                signature: bytesToBase64Url(sig),
              }),
            ),
          );
        } else if (authFrame.type === "auth-complete") {
          void hostRelay.send(
            "rpc",
            encodeTeamProtocolV2Frame({
              version: 2,
              type: "auth-confirmed",
              clientNonce: authFrame.clientNonce,
              hostNonce,
            }),
          );
        }
      },
      lost() {
        hostRelays.delete(hostRelay);
      },
    });
    hostRelays.add(hostRelay);
  }

  const relayServer = Bun.serve<RelaySocketData>({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request, bunServer) {
      const mode = new URL(request.url).pathname === SIGNAL_TEAM_RELAY_PATH ? "relay" : "signal";
      if (bunServer.upgrade(request, { data: { mode } })) return undefined;
      return new Response("upgrade required", { status: 426 });
    },
    websocket: {
      message(socket, message) {
        if (socket.data.mode === "relay") {
          if (typeof message === "string" && !socket.data.grant) {
            socket.data.grant = message;
            const other = waitingRelays.get(message);
            if (other) {
              waitingRelays.delete(message);
              socket.data.peer = other;
              other.data.peer = socket;
              other.send(SIGNAL_TEAM_RELAY_READY);
              socket.send(SIGNAL_TEAM_RELAY_READY);
            } else {
              waitingRelays.set(message, socket);
            }
            return;
          }
          if (typeof message !== "string")
            socket.data.peer?.sendBinary(message instanceof Uint8Array ? message : new Uint8Array(message));
          return;
        }
        const frame = JSON.parse(String(message));
        if (frame.type === "hello") {
          connectionId = `stall-${Date.now()}-${grantSeq++}`;
          socket.send(
            JSON.stringify({
              type: "ready",
              version: SIGNAL_PROTOCOL_VERSION,
              connectionId,
              resumeToken: "resume-auth-stall",
              capabilities: [SIGNAL_TEAM_RELAY_CAPABILITY],
              iceServers: [{ urls: "stun:127.0.0.1:9" }],
            }),
          );
        } else if (frame.type === "offer") {
          socket.send(
            JSON.stringify({
              type: "answer",
              version: SIGNAL_PROTOCOL_VERSION,
              connectionId: frame.connectionId,
              channel: "team",
              sdp: `v=0\r\na=fingerprint:sha-256 ${hostFingerprint}\r\n`,
            }),
          );
          if (resendReadyAfterAnswerMs !== null) {
            const delay = resendReadyAfterAnswerMs;
            resendReadyAfterAnswerMs = null;
            setTimeout(() => {
              if (socket.readyState !== 1) return;
              connectionId = `stall-resumed-${Date.now()}-${grantSeq++}`;
              socket.send(
                JSON.stringify({
                  type: "ready",
                  version: SIGNAL_PROTOCOL_VERSION,
                  connectionId,
                  resumeToken: "resume-auth-stall-resumed",
                  capabilities: [SIGNAL_TEAM_RELAY_CAPABILITY],
                  iceServers: [{ urls: "stun:127.0.0.1:9" }],
                }),
              );
            }, delay);
          }
        } else if (frame.type === "team-relay-request") {
          relayRequestsForConnection += 1;
          if (grantedConnections.has(frame.connectionId)) return;
          grantedConnections.add(frame.connectionId);
          const reply = () => {
            if (grantMode === "unavailable") {
              socket.send(
                JSON.stringify({
                  type: "team-relay-unavailable",
                  version: SIGNAL_PROTOCOL_VERSION,
                  connectionId: frame.connectionId,
                }),
              );
              return;
            }
            const grant = `r_${String(grantSeq++).padStart(43, "a")}`;
            startHostRelay(`ws://127.0.0.1:${relayServer.port}/signal`, frame.connectionId, grant);
            socket.send(
              JSON.stringify({
                type: "team-relay-grant",
                version: SIGNAL_PROTOCOL_VERSION,
                connectionId: frame.connectionId,
                grant,
              }),
            );
          };
          if (grantDelayMs > 0) setTimeout(reply, grantDelayMs);
          else reply();
        }
      },
      close(socket) {
        if (socket.data.grant && waitingRelays.get(socket.data.grant) === socket)
          waitingRelays.delete(socket.data.grant);
        socket.data.peer?.close();
      },
    },
  });

  const previousRtc = Object.getOwnPropertyDescriptor(globalThis, "RTCPeerConnection");
  Object.defineProperty(globalThis, "RTCPeerConnection", {
    configurable: true,
    writable: true,
    value: StalledPeerConnection,
  });
  const diagnostics: RemoteTeamDiagnostic[] = [];
  const actions: RemoteTeamPeerActions = {
    async getBootstrap() {
      return { sessionId, signalUrl: `ws://127.0.0.1:${relayServer.port}/signal`, ticket };
    },
    async endSession() {},
    async onConnectionUpdate() {},
    async onTeamEvent() {},
    async onDiagnostic(diagnostic) {
      diagnostics.push(diagnostic);
    },
  };
  const peer = createRemoteTeamPeer({ current: actions }, { clientKind: "phone" });
  try {
    const startedAt = performance.now();
    const result = await within(
      peer.execute({
        id: "auth-stall-fallback",
        type: "connect",
        hostId: HOST_ID,
        hostPublicKey: hostIdentity.publicKeyPem,
      }),
    );
    const elapsedMs = Math.round(performance.now() - startedAt);
    check(
      "stalled auth after 4/4 open channels falls back to TeamRelay and authenticates",
      result?.ok === true &&
        diagnostics.some((entry) => entry.step === "route" && entry.detail === "websocket") &&
        diagnostics.some((entry) => entry.step === "authenticated"),
      { ok: result?.ok, elapsedMs, steps: diagnostics.map((entry) => entry.step) },
    );
    await peer.execute({ id: "auth-stall-disconnect", type: "disconnect" });

    diagnostics.length = 0;
    relayRequestsForConnection = 0;
    openDelayMs = 2_100;
    grantDelayMs = 250;
    errorAfterOpenMs = 450;
    grantMode = "grant";
    const standbyStart = performance.now();
    const standbyResult = await within(
      peer.execute({
        id: "slow-ice-standby-promote",
        type: "connect",
        hostId: HOST_ID,
        hostPublicKey: hostIdentity.publicKeyPem,
      }),
    );
    const standbyMs = Math.round(performance.now() - standbyStart);
    check(
      "slow ICE promotes standby TeamRelay on RTC error without requesting a second grant",
      standbyResult?.ok === true &&
        relayRequestsForConnection === 1 &&
        standbyMs < 5_000 &&
        diagnostics.some((entry) => entry.step === "route" && entry.detail === "websocket"),
      { ok: standbyResult?.ok, relayRequestsForConnection, standbyMs },
    );
    await peer.execute({ id: "standby-disconnect", type: "disconnect" });

    diagnostics.length = 0;
    relayRequestsForConnection = 0;
    openDelayMs = 2_100;
    grantDelayMs = 0;
    errorAfterOpenMs = 250;
    grantMode = "unavailable";
    const failFastStart = performance.now();
    const failFastResult = await within(
      peer.execute({
        id: "slow-ice-single-grant-exhausted",
        type: "connect",
        hostId: HOST_ID,
        hostPublicKey: hostIdentity.publicKeyPem,
      }),
    );
    const failFastMs = Math.round(performance.now() - failFastStart);
    check(
      "slow ICE fails fast on RTC error when Signal's single relay grant was already unavailable",
      failFastResult?.ok === false && relayRequestsForConnection === 1 && failFastMs < 5_000,
      { ok: failFastResult?.ok, relayRequestsForConnection, failFastMs, reference: failFastResult?.reference },
    );

    diagnostics.length = 0;
    relayRequestsForConnection = 0;
    openDelayMs = 0;
    grantDelayMs = 0;
    errorAfterOpenMs = null;
    grantMode = "grant";
    resendReadyAfterAnswerMs = 200;
    const readyResumeStart = performance.now();
    const readyResumeResult = await within(
      peer.execute({
        id: "ready-during-rtc-auth-stall",
        type: "connect",
        hostId: HOST_ID,
        hostPublicKey: hostIdentity.publicKeyPem,
      }),
    );
    const readyResumeMs = Math.round(performance.now() - readyResumeStart);
    check(
      "a new ready during stalled RTC auth keeps the auth-stall timer and promotes the standby relay",
      readyResumeResult?.ok === true &&
        relayRequestsForConnection === 1 &&
        diagnostics.some((entry) => entry.step === "route" && entry.detail === "websocket"),
      { ok: readyResumeResult?.ok, relayRequestsForConnection, readyResumeMs },
    );
    await peer.execute({ id: "ready-resume-disconnect", type: "disconnect" });
  } finally {
    await peer.dispose();
    for (const relay of hostRelays) relay.close();
    relayServer.stop(true);
    if (previousRtc) Object.defineProperty(globalThis, "RTCPeerConnection", previousRtc);
    else
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, writable: true, value: undefined });
  }
}

type SignalRefusal = "host_unavailable" | "host_busy" | "session_revoked";

async function signalRefusalOnOpenLink() {
  const encoder = new TextEncoder();
  const hostIdentity = await Effect.runPromise(
    createEd25519Identity((size) => crypto.getRandomValues(new Uint8Array(size))),
  );
  const clientFingerprint = Array.from({ length: 32 }, () => "AA").join(":");
  const hostFingerprint = Array.from({ length: 32 }, () => "BB").join(":");

  class LinkChannel {
    binaryType = "arraybuffer";
    bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    readyState: RTCDataChannelState = "connecting";
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    readonly hostNonce = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    constructor(
      readonly label: string,
      readonly link: Link,
    ) {}
    reply(frame: Parameters<typeof encodeTeamProtocolV2Frame>[0]) {
      const data = encodeTeamProtocolV2Frame(frame);
      queueMicrotask(() => this.onmessage?.({ data }));
    }
    send(data: string | ArrayBuffer) {
      if (this.label !== this.link.channels[0]?.label || typeof data !== "string") return;
      if (this.link.signedIn) {
        const request = decodeTeamProtocolV2RpcFrame(data);
        if (request.type !== "request" || !this.link.hostAnswers) return;
        this.link.requests += 1;
        this.reply({
          version: 2,
          type: "response",
          requestId: request.requestId,
          result: {
            status: 200,
            body: { appVersion: "0.0.0-e2e", protocol: { minimum: 3, maximum: 9 }, capabilities: [] },
          },
        });
        return;
      }
      const frame = decodeTeamProtocolV2AuthFrame(data);
      const { hostNonce } = this;
      if (frame.type === "auth-init") {
        const transcript = teamProtocolV2AuthenticationTranscript({
          hostId: HOST_ID,
          sessionId: this.link.sessionId,
          ticket: frame.ticket,
          clientPublicKey: frame.clientPublicKey,
          clientNonce: frame.clientNonce,
          hostNonce,
          clientFingerprint,
          hostFingerprint,
        });
        void Effect.runPromise(signEd25519(encoder.encode(transcript), hostIdentity.secretKey)).then((signature) =>
          this.reply({
            version: 2,
            type: "auth-ready",
            clientNonce: frame.clientNonce,
            hostNonce,
            signature: bytesToBase64Url(signature),
          }),
        );
      } else if (frame.type === "auth-complete") {
        this.link.signedIn = true;
        this.reply({ version: 2, type: "auth-confirmed", clientNonce: frame.clientNonce, hostNonce });
      }
    }
    close() {
      this.readyState = "closed";
    }
    addEventListener() {}
    removeEventListener() {}
  }

  class Link {
    connectionState: RTCPeerConnectionState = "new";
    iceConnectionState: RTCIceConnectionState = "new";
    iceGatheringState: RTCIceGatheringState = "complete";
    signalingState: RTCSignalingState = "stable";
    localDescription: RTCSessionDescriptionInit | null = null;
    remoteDescription: RTCSessionDescriptionInit | null = null;
    onconnectionstatechange: (() => void) | null = null;
    readonly channels: LinkChannel[] = [];
    readonly sessionId = openingSession;
    signedIn = false;
    hostAnswers = true;
    requests = 0;
    constructor() {
      links.set(this.sessionId, this);
    }
    createDataChannel(label: string) {
      const channel = new LinkChannel(label, this);
      this.channels.push(channel);
      return channel;
    }
    async createOffer() {
      return { type: "offer" as const, sdp: `v=0\r\na=fingerprint:sha-256 ${clientFingerprint}\r\n` };
    }
    async setLocalDescription(description: RTCSessionDescriptionInit) {
      this.localDescription = description;
      this.signalingState = "have-local-offer";
    }
    async setRemoteDescription(description: RTCSessionDescriptionInit) {
      this.remoteDescription = description;
      this.signalingState = "stable";
      if (this.connectionState === "connected") return;
      queueMicrotask(() => {
        this.connectionState = "connected";
        this.iceConnectionState = "connected";
        this.onconnectionstatechange?.();
        for (const channel of this.channels) {
          channel.readyState = "open";
          channel.onopen?.();
        }
      });
    }
    async addIceCandidate() {}
    setConfiguration() {}
    restartIce() {}
    async getStats() {
      return new Map();
    }
    close() {
      this.connectionState = "closed";
      for (const channel of this.channels) channel.close();
    }
  }

  const links = new Map<string, Link>();
  const refusals = new Map<string, SignalRefusal>();
  const refusedSessions = new Set<string>();
  const spentTickets = new Set<string>();
  const movedSessions = new Set<string>();
  const failedTicketRequests = new Set<string>();
  const signalSockets = new Map<string, ServerWebSocket<{ sessionId: string }>>();
  let openingSession = "";
  let connections = 0;
  let tickets = 0;
  const issueTicket = (home: string) => {
    tickets += 1;
    const claims = encoder.encode(JSON.stringify({ jti: `ticket-${tickets}`, signal: home }));
    return `e2e.${bytesToBase64Url(claims)}.e2e`;
  };
  const signal = Bun.serve<{ sessionId: string }>({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request, bunServer) {
      const sessionId = new URL(request.url).pathname.slice(1);
      if (bunServer.upgrade(request, { data: { sessionId } })) return undefined;
      return new Response("upgrade required", { status: 426 });
    },
    websocket: {
      message(socket, message) {
        const frame = JSON.parse(String(message));
        const send = (value: SignalServerMessage) => socket.send(JSON.stringify(value));
        const spent = spentTickets.has(frame.token);
        const refusal = spent ? "authentication_required" : refusals.get(socket.data.sessionId);
        if (frame.type === "hello") {
          signalSockets.set(socket.data.sessionId, socket);
          if (frame.token !== "resume-link") spentTickets.add(frame.token);
        }
        if (frame.type === "hello" && refusal) {
          refusals.delete(socket.data.sessionId);
          refusedSessions.add(socket.data.sessionId);
          send({ type: "error", version: SIGNAL_PROTOCOL_VERSION, code: refusal, message: "Refused." });
          socket.close(refusal === "host_unavailable" || refusal === "host_busy" ? 1013 : 1008);
        } else if (frame.type === "hello") {
          connections += 1;
          send({
            type: "ready",
            version: SIGNAL_PROTOCOL_VERSION,
            connectionId: `link-${connections}`,
            resumeToken: "resume-link",
            iceServers: [{ urls: "stun:127.0.0.1:9" }],
          });
        } else if (frame.type === "offer") {
          send({
            type: "answer",
            version: SIGNAL_PROTOCOL_VERSION,
            connectionId: frame.connectionId,
            channel: "team",
            sdp: `v=0\r\na=fingerprint:sha-256 ${hostFingerprint}\r\n`,
          });
        }
      },
    },
  });

  async function openLink(sessionId: string) {
    const steps: string[] = [];
    const updates: string[] = [];
    const offline = Promise.withResolvers<true>();
    const signalBack = Promise.withResolvers<true>();
    const peer = createRemoteTeamPeer(
      {
        current: {
          async getBootstrap() {
            if (refusedSessions.has(sessionId) && !failedTicketRequests.has(sessionId)) {
              failedTicketRequests.add(sessionId);
              throw new Error("The ticket request failed.");
            }
            const home = movedSessions.has(sessionId) ? "home-b" : "home-a";
            const signalUrl = `ws://127.0.0.1:${signal.port}/${sessionId}?home=${home}`;
            return { sessionId, signalUrl, ticket: issueTicket(home) };
          },
          async endSession() {},
          async onConnectionUpdate(update) {
            updates.push(update.state);
            if (update.state === "offline") offline.resolve(true);
          },
          async onTeamEvent() {},
          async onDiagnostic({ step }) {
            steps.push(step);
            if (step === "signal-ready" && steps.includes("signal-error")) signalBack.resolve(true);
          },
        },
      },
      { clientKind: "phone" },
    );
    openingSession = sessionId;
    const connected = await within(
      peer.execute({
        id: `connect-${sessionId}`,
        type: "connect",
        hostId: HOST_ID,
        hostPublicKey: hostIdentity.publicKeyPem,
      }),
    );
    const link = links.get(sessionId);
    if (connected?.ok !== true || !link) throw new Error(`The ${sessionId} link did not open.`);
    const readCompatibility = () =>
      within(
        peer.execute({
          id: crypto.randomUUID(),
          type: "request",
          method: "GET",
          path: TEAM_API_ROUTES.compatibility,
          body: null,
        }),
      );
    if ((await readCompatibility())?.ok !== true) throw new Error(`The ${sessionId} host did not answer.`);
    updates.length = 0;
    return { peer, link, steps, updates, offline, signalBack, readCompatibility };
  }

  const previousRtc = Object.getOwnPropertyDescriptor(globalThis, "RTCPeerConnection");
  Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, writable: true, value: Link });
  const opened: Awaited<ReturnType<typeof openLink>>[] = [];
  const open = async (sessionId: string) => {
    const link = await openLink(sessionId);
    opened.push(link);
    return link;
  };
  try {
    const working = await open("working-link");
    const moved = await open("moved-home");
    const silent = await open("silent-link");
    const busy = await open("busy-host");
    const revoked = await open("revoked-session");

    const keepsWorkingLink = async (name: string, entry: typeof working, renew: () => void, sessionId: string) => {
      refusals.set(sessionId, "host_unavailable");
      const requestsBefore = entry.link.requests;
      renew();
      const signalBack = await within(entry.signalBack.promise);
      const checkedLink = entry.link.requests > requestsBefore;
      const answer = await entry.readCompatibility();
      check(
        name,
        signalBack === true &&
          checkedLink &&
          answer?.ok === true &&
          entry.updates.length === 0 &&
          entry.link.connectionState === "connected",
        {
          signalBack,
          checkedLink,
          answered: answer?.ok,
          failedTicketRequest: failedTicketRequests.has(sessionId),
          updates: entry.updates,
          steps: entry.steps,
        },
      );
    };
    const moveSignalHome = () => {
      movedSessions.add("moved-home");
      const goAway: SignalServerMessage = { type: "go-away", version: SIGNAL_PROTOCOL_VERSION, withinMs: 1 };
      signalSockets.get("moved-home")?.send(JSON.stringify(goAway));
    };
    const closesSilentLink = async () => {
      refusals.set("silent-link", "host_unavailable");
      silent.link.hostAnswers = false;
      silent.peer.networkRestored();
      const offline = await within(silent.offline.promise);
      check(
        "a silent link closes when Signal says that the host is offline",
        offline === true && silent.link.connectionState === "closed",
        { offline, steps: silent.steps },
      );
    };
    const closesRefusedLink = async (name: string, entry: typeof busy, refusal: SignalRefusal) => {
      refusals.set(name, refusal);
      entry.peer.networkRestored();
      const offline = await within(entry.offline.promise);
      check(
        `Signal error ${refusal} still ends an open link`,
        offline === true && entry.link.connectionState === "closed",
        { offline, steps: entry.steps },
      );
    };
    await Promise.all([
      keepsWorkingLink(
        "a link that answers stays open when Signal says that the host is offline, and Signal is tried again",
        working,
        () => working.peer.networkRestored(),
        "working-link",
      ),
      keepsWorkingLink(
        "a link that answers stays open after a Signal home move, also when the first request for a new ticket fails",
        moved,
        moveSignalHome,
        "moved-home",
      ),
      closesSilentLink(),
      closesRefusedLink("busy-host", busy, "host_busy"),
      closesRefusedLink("revoked-session", revoked, "session_revoked"),
    ]);
  } finally {
    await Promise.all(opened.map(({ peer }) => peer.dispose()));
    signal.stop(true);
    if (previousRtc) Object.defineProperty(globalThis, "RTCPeerConnection", previousRtc);
    else
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, writable: true, value: undefined });
  }
}

async function run() {
  const known = await connectCase("known-home", "home-a", "home-a");
  check("a saved home opens the Signal socket before the ticket arrives", known.opensBeforeTicket === 1, known);
  check("the hello goes on the socket that opened before the ticket", known.helloSocketOpenedBeforeTicket, known);
  check("a saved home that is still right opens only one socket", known.sockets === 1, known);
  check(
    "the hello does not wait for a Signal connect after the ticket",
    known.ticketToHelloMs !== null && known.ticketToHelloMs < SIGNAL_CONNECT_DELAY_MS,
    known,
  );

  const unknown = await connectCase("no-home", null, "home-a");
  check("without a saved home no socket opens before the ticket", unknown.opensBeforeTicket === 0, unknown);
  check(
    "without a saved home the hello waits for the Signal connect",
    unknown.ticketToHelloMs !== null && unknown.ticketToHelloMs >= SIGNAL_CONNECT_DELAY_MS,
    unknown,
  );
  check(
    "a ready answer saves the home of the ticket",
    unknown.saved.some((entry) => entry.hostId === HOST_ID && entry.signalUrl === homeUrl("home-a")),
    unknown,
  );

  const stale = await connectCase("stale-home", "home-b", "home-a");
  check("a stale saved home still opens early", stale.opensBeforeTicket === 1, stale);
  check("the socket to a stale home closes", stale.closedSockets === 1, stale);
  check("the hello goes to the home of the ticket", !stale.helloSocketOpenedBeforeTicket && stale.sockets === 2, stale);
  check(
    "a ready answer replaces the stale home",
    stale.saved.some((entry) => entry.signalUrl === homeUrl("home-a")),
    stale,
  );

  for (const action of ["background", "disconnect", "reject"] as const) await cancelBeforeTicket(action);
  await mobileFailures();
  await authStallRelayFallback();
  await signalRefusalOnOpenLink();
  server.stop(true);
  const passed = checks.every((entry) => entry.passed);
  await mkdir(OUT, { recursive: true });
  const report = join(OUT, "report.json");
  await writeFile(
    report,
    `${JSON.stringify(
      {
        status: passed ? "passed" : "failed",
        signalConnectDelayMs: SIGNAL_CONNECT_DELAY_MS,
        ticketToHelloMs: {
          knownHome: known.ticketToHelloMs,
          noHome: unknown.ticketToHelloMs,
          staleHome: stale.ticketToHelloMs,
        },
        checks,
      },
      null,
      2,
    )}\n`,
  );
  for (const entry of checks) process.stdout.write(`${entry.passed ? "PASS" : "FAIL"} ${entry.name}\n`);
  process.stdout.write(`${report}\n`);
  process.exit(passed ? 0 : 1);
}

await run();
