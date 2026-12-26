import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import {
  createTeamProtocolV2Request,
  decodeTeamProtocolV2AuthFrame,
  decodeTeamProtocolV2FileChunk,
  decodeTeamProtocolV2FileControlFrame,
  decodeTeamProtocolV2RpcFrame,
  encodeTeamProtocolV2Frame,
  teamProtocolV2AuthenticationTranscript,
} from "@openbot/contracts/team-protocol";
import { Effect } from "effect";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import type { TeamStore } from "../src/main/team-store";
import { TeamWebRtcBridge, type TeamWebRtcChannel } from "../src/main/team-webrtc-bridge";
import { TeamWebRtcHostPeer } from "../src/main/team-webrtc-host-peer";

export const clientKeys = generateKeyPairSync("ed25519", {
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
export const fingerprints = { localFingerprint: "host-fingerprint", remoteFingerprint: "client-fingerprint" };

export class LoopbackBridge extends TeamWebRtcBridge {
  readonly sent: { peerId: string; channel: TeamWebRtcChannel; data: string }[] = [];
  readonly files = new Map<string, Uint8Array[]>();
  readonly disconnected: string[] = [];
  readonly #waiters = new Set<() => void>();

  override readonly send = (peerId: string, channel: TeamWebRtcChannel, data: string | ArrayBuffer) =>
    Effect.sync(() => {
      if (typeof data === "string") this.sent.push({ peerId, channel, data });
      if (channel === "files") this.#receiveFile(peerId, data);
      for (const wake of this.#waiters) wake();
    });

  override readonly disconnectPeer = (peerId: string) =>
    Effect.sync(() => {
      this.disconnected.push(peerId);
      queueMicrotask(() => this.emit("disconnected", peerId));
      for (const wake of this.#waiters) wake();
    });

  #receiveFile(peerId: string, data: string | ArrayBuffer) {
    if (typeof data !== "string") {
      const chunk = decodeTeamProtocolV2FileChunk(data);
      this.files.get(chunk.transferId)?.push(chunk.bytes);
      return;
    }
    const frame = decodeTeamProtocolV2FileControlFrame(data);
    if (frame.type === "file-open") this.files.set(frame.transferId, []);
    else if (frame.type !== "file-complete") return;
    const { transferId } = frame;
    const receivedThrough = Buffer.concat(this.files.get(transferId) ?? []).byteLength;
    const reply = encodeTeamProtocolV2Frame({ version: 2, type: "file-ack", transferId, receivedThrough });
    queueMicrotask(() => this.emit("data", peerId, "files", reply));
  }

  until<T>(pick: () => T | null): Promise<T> {
    return new Promise((resolveValue) => {
      const check = () => {
        const value = pick();
        if (value === null) return;
        this.#waiters.delete(check);
        resolveValue(value);
      };
      this.#waiters.add(check);
      check();
    });
  }

  rpcFrom<T>(from: number, pick: (data: string) => T | null): Promise<T> {
    return this.until(() => {
      for (const frame of this.sent.slice(from)) {
        if (frame.channel !== "rpc") continue;
        const value = pick(frame.data);
        if (value !== null) return value;
      }
      return null;
    });
  }
}

export function authFrame(data: string) {
  try {
    return decodeTeamProtocolV2AuthFrame(data);
  } catch {
    return null;
  }
}

export function rpcFrame(data: string) {
  try {
    return decodeTeamProtocolV2RpcFrame(data);
  } catch {
    return null;
  }
}

export function rpcResponse(requestId: string) {
  return (data: string) => {
    const frame = rpcFrame(data);
    return frame?.type === "response" && frame.requestId === requestId ? frame : null;
  };
}

interface LoopbackPeerOptions {
  peerId: string;
  store: TeamStore;
  hostId: string;
  appVersion: string;
  transferDirectory: string;
  port: number;
  memberId: string;
  role: "owner" | "admin" | "member";
  peers: TeamWebRtcHostPeer[];
  opening?: "valid" | "forged" | "request-first";
}

export async function openLoopbackPeer(options: LoopbackPeerOptions) {
  const { peerId, hostId, memberId: membershipId, role, opening = "valid" } = options;
  const bridge = new LoopbackBridge();
  const ticket = `ticket-${randomUUID()}`;
  const sessionId = randomUUID();
  const sessionExpiresAt = Math.floor(Date.now() / 1_000) + 3_600;
  const member = { sessionId, hostId, userId: `account-${membershipId}`, membershipId, role, sessionExpiresAt };
  const pathChanges: [sessionId: string, lost: boolean][] = [];
  const peer = new TeamWebRtcHostPeer(
    {
      bridge,
      store: options.store,
      appVersion: options.appVersion,
      transferDirectory: options.transferDirectory,
      pathChanged: (changed, lost) => pathChanges.push([changed, lost]),
      verifyClientTicket: (presented) =>
        presented === ticket
          ? Effect.succeed({ ...member, authEpoch: 1, clientPublicKey: clientKeys.publicKey })
          : Effect.fail(new RemoteWorkflowError({ cause: new Error("Unknown ticket.") })),
    },
    { peerId, hostId, localApiPort: options.port },
  );
  options.peers.push(peer);
  await Effect.runPromise(peer.incoming({ ...member, connectionId: randomUUID() }));
  bridge.emit("connected", peerId, fingerprints);
  if (opening === "request-first") {
    const early = createTeamProtocolV2Request(randomUUID(), "http.request", {
      method: "GET",
      path: "/v1/agents",
      body: null,
    });
    bridge.emit("data", peerId, "rpc", encodeTeamProtocolV2Frame(early));
  }
  const clientNonce = randomBytes(32).toString("base64url");
  const transcript = teamProtocolV2AuthenticationTranscript({
    hostId,
    sessionId,
    ticket,
    clientPublicKey: clientKeys.publicKey,
    clientNonce,
    clientFingerprint: fingerprints.remoteFingerprint,
    hostFingerprint: fingerprints.localFingerprint,
  });
  const signed = opening === "forged" ? `${transcript}-forged` : transcript;
  bridge.emit(
    "data",
    peerId,
    "rpc",
    encodeTeamProtocolV2Frame({
      version: 2,
      type: "auth-init",
      ticket,
      clientPublicKey: clientKeys.publicKey,
      clientNonce,
      signature: sign(null, Buffer.from(signed), clientKeys.privateKey).toString("base64url"),
    }),
  );
  return { bridge, peer, ticket, sessionId, clientNonce, pathChanges };
}

export async function connectLoopbackPeer(options: LoopbackPeerOptions): Promise<LoopbackBridge> {
  const { bridge, clientNonce } = await openLoopbackPeer(options);
  const ready = await bridge.rpcFrom(0, (data) => {
    const frame = authFrame(data);
    return frame?.type === "auth-ready" ? frame : null;
  });
  bridge.emit(
    "data",
    options.peerId,
    "rpc",
    encodeTeamProtocolV2Frame({ version: 2, type: "auth-complete", clientNonce, hostNonce: ready.hostNonce }),
  );
  await bridge.rpcFrom(0, (data) => {
    const frame = authFrame(data);
    return frame?.type === "auth-confirmed" ? frame : null;
  });
  return bridge;
}
