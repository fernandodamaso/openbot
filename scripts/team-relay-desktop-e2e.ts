import { resolve } from "node:path";
import { chromium } from "playwright-core";

const scenarios = [
  "direct",
  "early-candidate",
  "candidate-before-answer",
  "blocked",
  "rejected",
  "stalled",
  "answer-failed",
  "both-failed",
  "replaced-client",
  "silent-sign-in",
  "confirmed-sign-in",
] as const;

interface DesktopConnection {
  scenario: (typeof scenarios)[number];
  signalUrl: string;
  host: string;
  client: string;
}

interface BridgeMessage {
  type: string;
  peerId: string;
  localFingerprint?: string;
  remoteFingerprint?: string;
  candidates?: number;
  data?: string;
  received?: number;
  sessionId?: string;
}

async function connectDesktop({ scenario, signalUrl, host, client }: DesktopConnection) {
  const { port1, port2 } = new MessageChannel();
  const send = (payload: Record<string, string | boolean>) =>
    port1.postMessage({ ...payload, commandId: crypto.randomUUID() });
  const messages: BridgeMessage[] = [];
  const next = (type: string, peerId?: string) =>
    new Promise<BridgeMessage>((resolveMessage, reject) => {
      const timer = setTimeout(() => reject(new Error(`Missing desktop event ${type} for ${scenario}`)), 10_000);
      const check = () => {
        const match = messages.find((event) => event.type === type && (!peerId || event.peerId === peerId));
        if (!match) return;
        clearTimeout(timer);
        port1.removeEventListener("message", check);
        resolveMessage(match);
      };
      port1.addEventListener("message", check);
      check();
    });
  port1.onmessage = (event: MessageEvent<BridgeMessage>) => messages.push(event.data);
  window.postMessage("openbot-team-webrtc-port", "*", [port2]);
  await next("bridge-ready");
  let clientResumeToken: string | undefined;
  const NativeWebSocket = window.WebSocket;
  if (scenario === "replaced-client" || scenario === "silent-sign-in" || scenario === "confirmed-sign-in") {
    window.WebSocket = class extends NativeWebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        this.addEventListener("message", ({ data }) => {
          const frame = typeof data === "string" ? JSON.parse(data) : null;
          if (frame?.type === "ready" && frame.connectionId) clientResumeToken = frame.resumeToken;
        });
      }
    };
  }
  const hellos: string[] = [];
  const nativeSend = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    if (typeof data === "string" && data.startsWith('{"type":"hello"')) {
      const { peer, appVersion } = JSON.parse(data);
      hellos.push(`${peer} ${appVersion}`);
    }
    nativeSend.call(this, data);
  };
  const connect = (peer: string, token: string) =>
    send({
      type: "connect",
      peerId: peer,
      peer,
      signalUrl,
      token,
      appVersion: "0.96.7",
      iceTransportPolicy: scenario === "blocked" ? "relay" : "all",
    });
  connect("host", host);
  await next("signal-ready", "host");
  if (hellos.join() !== "host 0.96.7") throw new Error(`The host sent another hello: ${hellos.join()}.`);
  const reorder = scenario === "early-candidate" || scenario === "candidate-before-answer";
  const signsIn = scenario === "silent-sign-in" || scenario === "confirmed-sign-in";
  const direct = scenario === "direct" || scenario === "replaced-client" || signsIn || reorder;
  const sendCandidateFirst = (delay: "offer" | "answer") => {
    const sendFrame = WebSocket.prototype.send;
    const addCandidate: (this: RTCPeerConnection, candidate?: RTCIceCandidateInit | null) => Promise<void> =
      RTCPeerConnection.prototype.addIceCandidate;
    let early: string | undefined;
    let held: { socket: WebSocket; description: string } | undefined;
    WebSocket.prototype.send = function (data) {
      if (typeof data !== "string") return sendFrame.call(this, data);
      const frame = JSON.parse(data);
      if (frame.type === "hello") {
        delete frame.teamRelay;
        return sendFrame.call(this, JSON.stringify(frame));
      }
      if (frame.type === delay) {
        held = { socket: this, description: data };
        return;
      }
      sendFrame.call(this, data);
      if (frame.type === "ice-candidate" && held?.socket === this) {
        early = frame.candidate;
        WebSocket.prototype.send = sendFrame;
        sendFrame.call(this, held.description);
      }
    };
    return new Promise<void>((resolveApplied, reject) => {
      const timer = setTimeout(() => reject(new Error(`Missing ICE candidate before ${delay}.`)), 10_000);
      RTCPeerConnection.prototype.addIceCandidate = async function (candidate) {
        await addCandidate.call(this, candidate);
        if (!early || candidate?.candidate !== early) return;
        clearTimeout(timer);
        RTCPeerConnection.prototype.addIceCandidate = addCandidate;
        if (this.remoteDescription?.type !== delay || this.signalingState === "have-local-offer")
          reject(new Error(`The peer applied a candidate before its ${delay}.`));
        else resolveApplied();
      };
    });
  };
  const applied = reorder ? sendCandidateFirst(scenario === "early-candidate" ? "offer" : "answer") : undefined;
  if (scenario === "answer-failed")
    RTCPeerConnection.prototype.createAnswer = () => Promise.reject<never>(new Error("RTC answer failed"));
  if (scenario === "both-failed") {
    const sendFrame = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (new URL(this.url).pathname === "/v1/team-relay") this.close();
      else sendFrame.call(this, data);
    };
  }
  if (scenario === "rejected" || scenario === "both-failed")
    RTCPeerConnection.prototype.createOffer = () => Promise.reject<never>(new Error("RTC initialization failed"));
  if (scenario === "stalled") RTCPeerConnection.prototype.createOffer = () => new Promise<never>(() => {});
  connect("client", client);
  const incoming = await next("incoming-peer");
  let hostPeerId = incoming.peerId;
  if (!hellos.includes("client undefined")) throw new Error(`The client sent its version: ${hellos.join()}.`);
  if (scenario === "both-failed") {
    await next("peer-disconnected", "client");
    if (messages.some((event) => event.type === "peer-connected")) throw new Error("A failed relay connected.");
    return "The client detected failure of both paths";
  }
  const [caller] = await Promise.all([next("peer-connected", "client"), applied]);
  if (direct && messages.some((event) => event.type === "peer-error"))
    throw new Error(`The desktop reported a connection error during ${scenario}.`);
  if (caller.localFingerprint?.startsWith("team-relay-v1:") !== !direct)
    throw new Error("The client chose the wrong connection.");
  if (signsIn) {
    if (!clientResumeToken) throw new Error("The client got no resume token.");
    await next("peer-connected", incoming.peerId);
    const sendDirect = RTCDataChannel.prototype.send;
    const usesRelay = (event: BridgeMessage) => event.localFingerprint?.startsWith("team-relay-v1:") === true;
    if (scenario === "silent-sign-in") RTCDataChannel.prototype.send = () => {};
    else send({ type: "confirm-sign-in", peerId: "client" });
    messages.length = 0;
    send({ type: "send", peerId: "client", channel: "rpc", data: "sign-in" });
    if (scenario === "silent-sign-in") {
      const relayed = await next("peer-connected", "client");
      if (!usesRelay(relayed)) throw new Error("A silent direct link did not change to the relay.");
      send({ type: "send", peerId: "client", channel: "rpc", data: "sign-in again" });
      const host = await next("peer-connected", incoming.peerId);
      if (host.remoteFingerprint !== relayed.localFingerprint) throw new Error("The host kept the old keys.");
      if ((await next("data", incoming.peerId)).data !== "sign-in again") throw new Error("The sign-in is lost.");
    } else {
      await next("data", incoming.peerId);
      await new Promise((resolveWait) => setTimeout(resolveWait, 5_500));
      if (messages.some((event) => event.type === "peer-connected" || event.type === "peer-disconnected"))
        throw new Error("A confirmed sign-in changed its link.");
    }
    RTCDataChannel.prototype.send = sendDirect;
    send({ type: "disconnect", peerId: "client" });
    await next("peer-disconnected", incoming.peerId);
    messages.length = 0;
    connect("client", clientResumeToken);
    const renewed = await next("peer-connected", "client");
    if (usesRelay(renewed) !== (scenario === "silent-sign-in"))
      throw new Error("The next connection started with the wrong link.");
    send({ type: "disconnect", peerId: "client" });
    send({ type: "disconnect", peerId: "host" });
    return `${scenario} kept ${usesRelay(renewed) ? "the WebSocket relay" : "direct channels"}`;
  }
  send({ type: "send", peerId: "client", channel: "rpc", data: "first" });
  const receiver = await next("peer-connected", incoming.peerId);
  if (
    !caller.remoteFingerprint ||
    caller.localFingerprint !== receiver.remoteFingerprint ||
    caller.remoteFingerprint !== receiver.localFingerprint
  )
    throw new Error("The peers used different keys.");
  if ((await next("data", incoming.peerId)).data !== "first") throw new Error("The RPC changed.");
  send({ type: "send", peerId: incoming.peerId, channel: "events", data: "response" });
  if ((await next("data", "client")).data !== "response") throw new Error("The event changed.");
  const readLink = async () => {
    const earlier = messages.findIndex((event) => event.type === "link-reading");
    if (earlier >= 0) messages.splice(earlier, 1);
    send({ type: "read-link", peerId: "client" });
    return (await next("link-reading", "client")).received ?? 0;
  };
  const firstReading = await readLink();
  send({ type: "send", peerId: "client", channel: "events", data: "link check" });
  const readingLimit = Date.now() + 10_000;
  while ((await readLink()) <= firstReading || !messages.some((event) => event.data === "link check")) {
    if (Date.now() > readingLimit) throw new Error("A working link gave no new packets.");
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  if (scenario === "candidate-before-answer") {
    const checkRemoteCandidates = () => {
      if (
        !messages.some((event) => event.type === "remote-candidates" && event.peerId === "client" && event.candidates)
      )
        throw new Error("The client did not report the early host candidate.");
    };
    checkRemoteCandidates();
    messages.length = 0;
    const restarted = sendCandidateFirst("answer");
    send({ type: "restart-ice", peerId: "client" });
    await restarted;
    send({ type: "send", peerId: "client", channel: "rpc", data: "after restart" });
    if ((await next("data", incoming.peerId)).data !== "after restart")
      throw new Error("The ICE restart lost the RPC.");
    checkRemoteCandidates();
    if (messages.some((event) => event.type === "peer-error" || event.type === "peer-disconnected"))
      throw new Error("The ICE restart broke the connection.");
  }
  if (scenario === "replaced-client") {
    if (!clientResumeToken) throw new Error("The client got no resume token.");
    const sendFrame = WebSocket.prototype.send;
    const closeConnection = RTCPeerConnection.prototype.close;
    WebSocket.prototype.send = function (data) {
      if (typeof data !== "string" || !data.startsWith('{"type":"disconnect"')) sendFrame.call(this, data);
    };
    RTCPeerConnection.prototype.close = () => {};
    messages.length = 0;
    connect("client", clientResumeToken);
    const renewed = await next("peer-connected", "client");
    WebSocket.prototype.send = sendFrame;
    RTCPeerConnection.prototype.close = closeConnection;
    await next("peer-disconnected", incoming.peerId);
    const replacement = messages.findLast((event) => event.type === "incoming-peer");
    if (!replacement || replacement.peerId === incoming.peerId || replacement.sessionId !== incoming.sessionId)
      throw new Error("The host kept the old peer for a new client connection.");
    hostPeerId = replacement.peerId;
    const joined = await next("peer-connected", replacement.peerId);
    if (joined.remoteFingerprint !== renewed.localFingerprint) throw new Error("The new peer has the old keys.");
    send({ type: "send", peerId: "client", channel: "rpc", data: "after replacement" });
    if ((await next("data", replacement.peerId)).data !== "after replacement") throw new Error("The new RPC is lost.");
    messages.length = 0;
    send({ type: "restart-ice", peerId: "client" });
    await next("remote-candidates", "client");
    send({ type: "send", peerId: "client", channel: "rpc", data: "after ice restart" });
    await next("data", replacement.peerId);
    if (messages.some((event) => event.type === "peer-disconnected" || event.type === "incoming-peer"))
      throw new Error("An ICE restart replaced the peer.");
  }
  if (scenario === "stalled") {
    messages.length = 0;
    window.dispatchEvent(new Event("online"));
    await next("signal-ready", "client");
    send({ type: "send", peerId: "client", channel: "rpc", data: "after refresh" });
    if ((await next("data", incoming.peerId)).data !== "after refresh") throw new Error("The relay did not recover.");
  }
  send({ type: "set-private-network", peerId: "host", privateNetwork: true });
  await next("peer-disconnected", hostPeerId);
  send({ type: "disconnect", peerId: "client" });
  send({ type: "disconnect", peerId: "host" });
  return `${scenario} WebRTC used ${direct ? "direct channels" : "the WebSocket relay"}`;
}

export async function checkDesktopRelay(signalUrl: string, tickets: () => Promise<{ host: string; client: string }>) {
  const build = await Bun.build({
    entrypoints: [resolve(import.meta.dirname, "../src/renderer/src/features/team/team-webrtc.ts")],
    target: "browser",
    format: "iife",
  });
  const bundle = build.outputs[0];
  if (!build.success || !bundle) throw new Error("The desktop bridge did not build.");
  const content = await bundle.text();
  const browser = await chromium.launch({ channel: "chrome" });
  const results: string[] = [];
  try {
    for (const scenario of scenarios) {
      const page = await browser.newPage();
      const health = new URL("/health/ready", signalUrl);
      health.protocol = "http:";
      await page.goto(health.href);
      await page.addScriptTag({ content });
      results.push(await page.evaluate(connectDesktop, { scenario, signalUrl, ...(await tickets()) }));
      await page.close();
    }
  } finally {
    await browser.close();
  }
  return results.join(", ");
}
