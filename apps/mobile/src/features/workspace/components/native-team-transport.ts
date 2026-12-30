import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { TEAM_WEB_CLIENT_PROTOCOL } from "@openbot/contracts/team-protocol/current";
import type { SyncServerMessage } from "@openbot/contracts/team-protocol/sync-v1";
import type { TeamProtocolV2Json } from "@openbot/contracts/team-protocol/v2";
import { sourceText } from "@openbot/i18n/source";
import { runTeamEffect } from "@openbot/team-client";
import type { RemoteTeamDirectoryClient } from "@openbot/team-client/remote-directory";
import {
  createRemoteTeamPeer,
  type RemoteTeamCommandResult,
  type RemoteTeamConnectionUpdate,
  type RemoteTeamDiagnostic,
  type RemoteTeamEvent,
  type RemoteTeamPeerActions,
} from "@openbot/team-client/remote-peer";
import { createTeamRequestId } from "@openbot/team-client/request-id";
import * as Crypto from "expo-crypto";
import * as Network from "expo-network";
import type { ConnectPhase } from "@/features/analytics/connection";
import { type BrowserViewBridgeEvent, createBrowserViewBridge } from "@/features/browser/model/browser-view-bridge";
import {
  createRemoteDesktopRelay,
  type RemoteDesktopRelayEvent,
} from "@/features/remote-desktop/model/remote-desktop-relay";
import { supportLog } from "@/features/support/model/support-log";
import {
  getLiveVoiceWebRtc,
  hasWebRtcNativeModule,
  type LiveVoiceWebRtcModule,
} from "@/features/voice/model/live-voice-webrtc";
import { countQueuedBytes } from "@/features/workspace/model/channel-send-queue";
import { trackFileChannel } from "@/features/workspace/model/file-packets";
import { referencedError } from "@/features/workspace/model/referenced-error";
import { createReadScheduler } from "@/features/workspace/model/request-lanes";
import { rememberSignalHome, signalHomeOf, signalHomesGeneration } from "@/features/workspace/model/signal-homes";
import { StrictUtf8Decoder } from "@/features/workspace/model/strict-utf8-decoder";
import { currentText } from "@/shared/lib/text";
import type { RemoteTeamTransportRef } from "./remote-team-transport";
import {
  createBootstrapTickets,
  createTeamFileTransfers,
  diagnosticLevel,
  type RemoteTeamCommandInput,
  settleTeamRequest,
  teamCommand,
} from "./team-transport-shared";

export interface NativeTeamTransportHandlers {
  onTeamEvent(hostId: string, event: RemoteTeamEvent): void;
  onSyncEvent(hostId: string, value: unknown): void;
  onConnectionUpdate(update: RemoteTeamConnectionUpdate): void;
  onDiagnostic(step: RemoteTeamDiagnostic["step"], detail: string | undefined): void;
  onPhase(phase: ConnectPhase): void;
  onMembershipChanged(): Promise<void>;
  onAccountProfileChanged(): Promise<void>;
  onNetworkRestored(): void;
  onNewPage(): void;
}

export interface NativeTeamTransport {
  client: RemoteTeamTransportRef;
  setActive(active: boolean): void;
  close(options: { keepsSession: boolean }): void;
}

export const nativeTeamTransportAvailable = hasWebRtcNativeModule;

function installRuntime(webrtc: LiveVoiceWebRtcModule): void {
  const runtime: { crypto?: object; RTCPeerConnection?: unknown; TextDecoder?: unknown } = globalThis;
  const crypto: { getRandomValues?: unknown } = runtime.crypto ?? {};
  if (typeof crypto.getRandomValues !== "function")
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { ...crypto, getRandomValues: Crypto.getRandomValues },
    });
  if (typeof runtime.TextDecoder !== "function")
    Object.defineProperty(globalThis, "TextDecoder", { configurable: true, writable: true, value: StrictUtf8Decoder });
  if (typeof runtime.RTCPeerConnection === "function") return;
  webrtc.registerGlobals();
  runtime.RTCPeerConnection = class extends webrtc.RTCPeerConnection {
    override createDataChannel(...options: Parameters<RTCPeerConnection["createDataChannel"]>) {
      const channel = super.createDataChannel(...options);
      trackFileChannel(options[0], channel);
      return countQueuedBytes(channel);
    }
  };
}

function unavailable(): Error {
  return new Error(sourceText("error.remote.appInBackground"));
}

function requestError(body: unknown): string {
  return isDynamicRecord(body) && isString(body.error) && body.error
    ? body.error
    : sourceText("error.remote.serverRequestFailed");
}

function subscribeNetworkRestored(listener: () => void): () => void {
  let offline = false;
  const subscription = Network.addNetworkStateListener((state) => {
    const connected = state.isConnected === true && state.type !== Network.NetworkStateType.NONE;
    if (!connected) offline = true;
    else if (offline) {
      offline = false;
      listener();
    }
  });
  return () => subscription.remove();
}

export function createNativeTeamTransport(
  hostId: string,
  directory: RemoteTeamDirectoryClient,
  handlers: { current: NativeTeamTransportHandlers },
  options: { endsSession: boolean },
): NativeTeamTransport | null {
  const webrtc = getLiveVoiceWebRtc();
  if (!webrtc) return null;
  installRuntime(webrtc);
  let closed = false;
  let endsSession = options.endsSession;
  let appliedActive: boolean | null = null;
  let currentPeerId = 0;
  let currentSessionId: string | null = null;
  const endingSessions = new Map<string, Promise<void>>();
  const endingObservers = new Set<(sessionId: string, ending: Promise<void>) => void>();
  const pendingBootstraps = new Set<{ owner: number; done: Promise<void> }>();
  const runEndSession = (sessionId: string) => {
    if (!endsSession) return Promise.resolve();
    const ending = runTeamEffect(directory.endSession(sessionId)).finally(() => {
      if (endingSessions.get(sessionId) === ending) endingSessions.delete(sessionId);
    });
    endingSessions.set(sessionId, ending);
    for (const observer of endingObservers) observer(sessionId, ending);
    return ending;
  };
  const tickets = createBootstrapTickets(() => directory, runEndSession);
  const runRequest = createReadScheduler();
  const viewListeners = new Map<string, (event: BrowserViewBridgeEvent) => void>();
  const desktopListeners = new Map<string, (event: RemoteDesktopRelayEvent) => void>();
  const signalHomesFrom = signalHomesGeneration();
  let knownSignalHome = signalHomeOf(hostId);

  const transfers = createTeamFileTransfers(() => {
    void peer.cancelUpload().catch(() => undefined);
  });

  const sharedActions: Omit<RemoteTeamPeerActions, "getBootstrap" | "endSession"> = {
    onConnectionUpdate: async (update) => {
      if (update.state !== "online") {
        views.disconnect(update.message);
        desktopStreams.disconnect(update.message);
      }
      handlers.current.onConnectionUpdate(update);
    },
    onDiagnostic: async ({ step, detail }) => {
      supportLog.add(
        diagnosticLevel(step),
        "connection",
        `${hostId} native peer ${step}${detail ? `: ${detail}` : ""}`,
      );
      handlers.current.onDiagnostic(step, detail);
    },
    onTeamEvent: async (eventHostId, event) => {
      try {
        handlers.current.onTeamEvent(eventHostId, event);
      } catch {
        peer.eventsFailed();
      }
    },
    onSyncEvent: async (eventHostId, event: SyncServerMessage) => handlers.current.onSyncEvent(eventHostId, event),
    onAccountServersChanged: () => handlers.current.onMembershipChanged(),
    onAccountProfileChanged: () => handlers.current.onAccountProfileChanged(),
    onNetworkRestored: async () => handlers.current.onNetworkRestored(),
    onHostStreamData: (data) => {
      views.receive(data);
      desktopStreams.receive(data);
    },
    ...transfers.actions,
    ...transfers.nativeActions,
  };

  const createPeer = () => {
    const owner = ++currentPeerId;
    currentSessionId = null;
    const peerActions: { current: RemoteTeamPeerActions } = {
      current: {
        ...sharedActions,
        getBootstrap: async (target, clientPublicKey, existingSessionId) => {
          if (closed || owner !== currentPeerId) throw new Error(sourceText("error.remote.connectionReplaced"));
          while (true) {
            const prior = [...pendingBootstraps].filter((entry) => entry.owner !== owner);
            if (prior.length === 0) break;
            await Promise.allSettled(prior.map((entry) => entry.done));
            if (closed || owner !== currentPeerId) throw new Error(sourceText("error.remote.connectionReplaced"));
          }
          let finish = () => undefined;
          const entry = {
            owner,
            done: new Promise<void>((resolve) => {
              finish = () => {
                resolve();
                return undefined;
              };
            }),
          };
          pendingBootstraps.add(entry);
          const endingObserved = new Map(endingSessions);
          const onEnding = (sessionId: string, ending: Promise<void>) => {
            endingObserved.set(sessionId, ending);
          };
          endingObservers.add(onEnding);
          try {
            let ticket = await tickets.ticket(target, clientPublicKey, existingSessionId);
            const ending = endingObserved.get(ticket.sessionId) ?? endingSessions.get(ticket.sessionId);
            if (closed || owner !== currentPeerId) {
              await (ending ?? runEndSession(ticket.sessionId)).catch(() => undefined);
              throw new Error(sourceText("error.remote.connectionReplaced"));
            }
            if (ending) {
              await ending.catch(() => undefined);
              if (closed || owner !== currentPeerId) throw new Error(sourceText("error.remote.connectionReplaced"));
              ticket = await tickets.ticket(target, clientPublicKey, null);
              if (closed || owner !== currentPeerId) {
                await runEndSession(ticket.sessionId).catch(() => undefined);
                throw new Error(sourceText("error.remote.connectionReplaced"));
              }
            }
            currentSessionId = ticket.sessionId;
            handlers.current.onPhase("ticket");
            return ticket;
          } finally {
            endingObservers.delete(onEnding);
            pendingBootstraps.delete(entry);
            finish();
          }
        },
        endSession: (sessionId) => {
          if (owner !== currentPeerId && sessionId === currentSessionId) return Promise.resolve();
          if (owner === currentPeerId && sessionId === currentSessionId) currentSessionId = null;
          return runEndSession(sessionId);
        },
      },
    };
    return createRemoteTeamPeer(peerActions, {
      clientProtocol: TEAM_WEB_CLIENT_PROTOCOL,
      clientKind: "phone",
      wireSavings: "requests",
      conditionalReads: true,
      signalHomes: {
        get: (target) => (target === hostId ? knownSignalHome : undefined),
        set: (target, signalUrl) => {
          if (target !== hostId || knownSignalHome === signalUrl) return;
          knownSignalHome = signalUrl;
          try {
            rememberSignalHome(hostId, signalUrl, signalHomesFrom);
          } catch {}
        },
      },
    });
  };
  let peer = createPeer();
  const views = createBrowserViewBridge(
    (data) => peer.sendHostStreamData(data),
    async (method, path, body) => {
      const result = await peer.execute({
        id: createTeamRequestId((size) => Crypto.getRandomValues(new Uint8Array(size))),
        type: "request",
        method,
        path,
        body: body ?? {},
      });
      if (!result.ok) throw new Error(result.error ?? sourceText("error.remote.serverRequestFailed"));
      if (result.status !== undefined && result.status >= 400) throw new Error(requestError(result.body));
      return result.body;
    },
    (event) => {
      const listener = viewListeners.get(event.viewId);
      if (event.type === "ended") viewListeners.delete(event.viewId);
      listener?.(event);
    },
  );
  const desktopStreams = createRemoteDesktopRelay(
    (data) => peer.sendHostStreamData(data),
    (event) => {
      const listener = desktopListeners.get(event.streamId);
      if (event.type === "closed") desktopListeners.delete(event.streamId);
      listener?.(event);
    },
  );
  const stopNetworkWatch = subscribeNetworkRestored(() => {
    if (!closed) peer.networkRestored();
  });
  supportLog.add("info", "connection", `${hostId} native transport opened`);

  const run = (
    next: RemoteTeamCommandInput,
    onUploadProgress?: (fraction: number) => void,
    onDownloadProgress?: (received: number, total: number) => void,
  ): Promise<RemoteTeamCommandResult> => {
    if (closed) return Promise.reject(unavailable());
    return transfers.run(
      teamCommand(Crypto.randomUUID(), next),
      (command) => peer.execute(command),
      onUploadProgress,
      onDownloadProgress,
    );
  };

  const client: RemoteTeamTransportRef = {
    async connect(target, hostPublicKey) {
      const result = await run({ type: "connect", hostId: target, hostPublicKey });
      if (!result.ok)
        throw referencedError(
          result.error ?? currentText().t("mobile.workspace.error.connectFailed"),
          result.reference,
        );
      return { kept: result.kept === true };
    },
    networkChanged(change) {
      if (closed) return;
      if (change === "changed") peer.networkChanged();
      else peer.networkMoved();
    },
    newPage() {
      if (closed) return;
      supportLog.add("warn", "connection", `${hostId} new native peer on refresh`);
      const previous = peer;
      views.disconnect(null);
      desktopStreams.disconnect(null);
      peer = createPeer();
      peer.setActive(appliedActive ?? true);
      void previous.dispose().catch(() => undefined);
      handlers.current.onNewPage();
    },
    cancelDownload(file) {
      void peer.cancelDownload(file).catch(() => undefined);
    },
    async request(method, path, decode, body = {}, upload, onUploadProgress, largeDownload, download) {
      const started = Date.now();
      const result = await runRequest(method, path, () =>
        run(
          { type: "request", method, path, body, upload, largeDownload, downloadSize: download?.size },
          onUploadProgress,
          download?.onProgress,
        ),
      );
      return settleTeamRequest(hostId, method, path, started, result, decode);
    },
    openBrowserView(options, listener) {
      if (closed) return null;
      const viewId = Crypto.randomUUID();
      viewListeners.set(viewId, listener);
      views.command({ type: "open", viewId, ...options });
      return {
        input: (inputs) => {
          if (inputs.length > 0) views.command({ type: "input", viewId, inputs });
        },
        frameDone: (sequence, drawn) => views.command({ type: "frame-done", viewId, sequence, drawn }),
        close: () => {
          if (!viewListeners.delete(viewId)) return;
          views.command({ type: "close", viewId });
        },
      };
    },
    async fetchRaw(method, path, body: TeamProtocolV2Json = {}, upload) {
      const result = await run({ type: "request", method, path, body, upload });
      if (!result.ok)
        throw referencedError(result.error ?? sourceText("error.remote.serverRequestFailed"), result.reference);
      return { status: result.status ?? 200, body: result.body };
    },
    openRemoteDesktopStream(path, listener) {
      if (closed) return null;
      const streamId = Crypto.randomUUID();
      desktopListeners.set(streamId, listener);
      desktopStreams.command({ type: "open", streamId, path });
      return {
        sendText: (data) => {
          if (desktopListeners.has(streamId)) desktopStreams.command({ type: "text", streamId, data });
        },
        sendBinary: (base64) => {
          if (desktopListeners.has(streamId)) desktopStreams.command({ type: "binary", streamId, base64 });
        },
        close: (code, reason) => {
          if (!desktopListeners.delete(streamId)) return;
          desktopStreams.command({ type: "close", streamId, code, reason });
        },
      };
    },
    sendSync(message) {
      if (closed) throw new Error(sourceText("error.remote.hostConnectionOffline"));
      void peer.sendSync(message).catch(() => undefined);
    },
  };

  return {
    client,
    setActive(value) {
      if (closed || appliedActive === value) return;
      appliedActive = value;
      peer.setActive(value);
      if (value) {
        peer.prepareEarly(hostId);
        tickets.startEarly(hostId, () => peer.prepareIdentity(hostId));
      }
    },
    close({ keepsSession }) {
      if (closed) return;
      closed = true;
      currentPeerId += 1;
      currentSessionId = null;
      if (keepsSession) endsSession = false;
      tickets.cancel(endsSession);
      stopNetworkWatch();
      views.disconnect(null);
      desktopStreams.disconnect(null);
      supportLog.add("info", "connection", `${hostId} native transport closed`);
      void peer.dispose().catch(() => undefined);
    },
  };
}
