import * as Network from "expo-network";
import { AppState } from "react-native";
import { startupContentShown, subscribeStartup } from "@/features/analytics/startup-timing";
import { getLiveVoiceWebRtc, onLiveVoiceWebRtcLoaded } from "@/features/voice/model/live-voice-webrtc";
import { createListeners } from "@/shared/lib/listeners";
import {
  candidateLineAddress,
  type InterfaceAddress,
  interfaceAddresses,
  type PhoneConnection,
  type PhoneVpnState,
  phoneNetworkText,
  phoneVpnState,
  probeShape,
} from "./phone-network";
import { supportLog } from "./support-log";

const GATHER_LIMIT_MS = 1_500;
const INITIAL_PROBE_DELAY_MS = 2_500;
const RESUME_PROBE_DELAY_MS = 1_500;
const NETWORK_CHANGE_PROBE_DELAY_MS = 500;
const RESUME_PROBE_MIN_GAP_MS = 2_000;
const NOT_READ = "Not read yet";

let text = NOT_READ;
let vpn: PhoneVpnState = "unknown";
let lastAddresses: InterfaceAddress[] | null = null;
let lastProbeCompletedAt = 0;
let initialProbeStarted = false;
let deferredProbeTimer: ReturnType<typeof setTimeout> | null = null;
let reading: Promise<string> | null = null;
let again = false;
let againProbe = false;
let installed = false;
let shapeLogged = false;
const { subscribe, notify } = createListeners();

function connectionOf(state: Network.NetworkState): PhoneConnection {
  if (state.isConnected === false || state.type === Network.NetworkStateType.NONE) return "none";
  if (state.type === Network.NetworkStateType.WIFI) return "wifi";
  if (state.type === Network.NetworkStateType.CELLULAR) return "cellular";
  if (state.type === Network.NetworkStateType.ETHERNET) return "ethernet";
  if (state.type === Network.NetworkStateType.VPN) return "vpn";
  return "unknown";
}

async function readInterfaces(): Promise<InterfaceAddress[] | null> {
  const webRtc = getLiveVoiceWebRtc();
  if (!webRtc) return null;
  let connection: InstanceType<typeof webRtc.RTCPeerConnection> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const probe = new webRtc.RTCPeerConnection({ iceServers: [] });
    connection = probe;
    const lines: string[] = [];
    const gathered = new Promise<void>((resolve) => {
      probe.addEventListener("icecandidate", (event) => {
        if (event.candidate) lines.push(event.candidate.candidate);
        else resolve();
      });
      probe.addEventListener("icegatheringstatechange", () => {
        if (probe.iceGatheringState === "complete") resolve();
      });
      timer = setTimeout(resolve, GATHER_LIMIT_MS);
    });
    probe.createDataChannel("network");
    await probe.setLocalDescription(await probe.createOffer({}));
    await gathered;
    const stats = await probe.getStats();
    const reports = stats instanceof Map ? [...stats.values()] : [];
    const found = interfaceAddresses(reports);
    for (const line of lines) {
      const address = candidateLineAddress(line);
      if (address && !found.some((entry) => entry.address === address))
        found.push({ address, vpn: null, underlying: null });
    }
    if (!shapeLogged) {
      shapeLogged = true;
      supportLog.add("info", "app", `Network probe: ${probeShape(reports, lines, found.length)}`);
    }
    return found;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    connection?.close();
  }
}

async function read(probeInterfaces: boolean): Promise<{ text: string; vpn: PhoneVpnState }> {
  const state = await Network.getNetworkStateAsync().catch((): Network.NetworkState => ({}));
  const connection = connectionOf(state);
  let addresses: InterfaceAddress[] | null;
  if (connection === "none") {
    addresses = null;
    lastAddresses = null;
  } else if (probeInterfaces) {
    addresses = await readInterfaces();
    lastAddresses = addresses;
    lastProbeCompletedAt = Date.now();
  } else {
    addresses = lastAddresses;
  }
  const network = { connection, addresses };
  return { text: phoneNetworkText(network), vpn: phoneVpnState(network) };
}

function clearDeferredProbe(): void {
  if (deferredProbeTimer !== null) {
    clearTimeout(deferredProbeTimer);
    deferredProbeTimer = null;
  }
}

function scheduleProbe(delayMs: number): void {
  clearDeferredProbe();
  deferredProbeTimer = setTimeout(() => {
    deferredProbeTimer = null;
    if (AppState.currentState !== "active") return;
    void refresh(true);
  }, delayMs);
}

function refresh(probeInterfaces: boolean): Promise<string> {
  if (probeInterfaces) {
    initialProbeStarted = true;
    clearDeferredProbe();
  }
  if (reading) {
    again = true;
    if (probeInterfaces) againProbe = true;
    return reading;
  }
  const current = (async () => {
    let next = text;
    let shouldProbe = probeInterfaces;
    do {
      again = false;
      againProbe = false;
      const result = await read(shouldProbe).catch(() => null);
      if (result) {
        next = result.text;
        vpn = result.vpn;
      }
      shouldProbe = againProbe;
    } while (again);
    if (next !== text) {
      text = next;
      supportLog.add("info", "app", `Network: ${next}`);
      notify();
    }
    return text;
  })().finally(() => {
    reading = null;
  });
  reading = current;
  return current;
}

export function refreshPhoneNetwork(): Promise<string> {
  return refresh(true);
}

export function phoneNetwork(): string {
  return text;
}

export function phoneVpn(): PhoneVpnState {
  return vpn;
}

export const subscribePhoneNetwork = subscribe;

function scheduleInitialProbe(): void {
  const start = () => {
    if (initialProbeStarted) return;
    scheduleProbe(INITIAL_PROBE_DELAY_MS);
  };
  if (startupContentShown()) {
    start();
    return;
  }
  const unsubscribe = subscribeStartup(() => {
    if (!startupContentShown()) return;
    unsubscribe();
    start();
  });
}

export function installPhoneNetwork(): void {
  if (installed) return;
  installed = true;
  onLiveVoiceWebRtcLoaded(() => {
    if (!initialProbeStarted) void refresh(true);
  });
  Network.addNetworkStateListener(() => {
    if (startupContentShown()) scheduleProbe(NETWORK_CHANGE_PROBE_DELAY_MS);
    else void refresh(initialProbeStarted);
  });
  AppState.addEventListener("change", (state) => {
    if (state !== "active") {
      clearDeferredProbe();
      return;
    }
    if (!startupContentShown() && !initialProbeStarted) return;
    if (Date.now() - lastProbeCompletedAt < RESUME_PROBE_MIN_GAP_MS) return;
    scheduleProbe(RESUME_PROBE_DELAY_MS);
  });
  requestIdleCallback(() => void refresh(false));
  scheduleInitialProbe();
}
