import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { powerSaveBlocker } from "electron";
import type { AgentService } from "../backend/agent-service";
import type { ClientComputerClient } from "./client-computer-client";
import type { HostService } from "./host-service";
import { macWebRtcSleepBlock, preventMacAppNap } from "./mac-webrtc-sleep-block";
import type { RemoteDesktopManager } from "./remote-desktop-manager";
import type { RemoteServerManager } from "./remote-server-manager";
import type { TeamWebRtcBridge } from "./team-webrtc-bridge";
import type { TeamWebRtcClientTransport } from "./team-webrtc-client-transport";

const logger = createOpenBotLogger("connection-sleep-hold");
const CHROMIUM_WITH_SLEEP_SWITCH = 161;
const CHECK_MS = 60_000;
const RUNNING_REQUEST_MS = 5_000;
const QUIET_AFTER_USE_MS = 5 * 60_000;

interface ConnectionSleepHoldOptions {
  agents: AgentService;
  bridge: TeamWebRtcBridge;
  linkBridge: TeamWebRtcBridge;
  linkTransport: TeamWebRtcClientTransport;
  host: HostService;
  remoteServers: RemoteServerManager | null;
  remoteDesktop: RemoteDesktopManager | null;
  clientComputer: ClientComputerClient | null;
}

function macSleepPermit(turnOffBlock: boolean): () => void {
  let block: ReturnType<typeof macWebRtcSleepBlock> | null = null;
  let staysAwakeInBackground = false;
  let busy = false;
  let failed = false;
  const permit = async () => {
    if (!staysAwakeInBackground) preventMacAppNap("Keep server connections working in the background");
    staysAwakeInBackground = true;
    if (!turnOffBlock) return;
    block ??= macWebRtcSleepBlock();
    if ((await block.turnOff()) > 0) logger.info("Letting this Mac sleep when idle while servers stay connected.");
  };
  return () => {
    if (busy || failed) return;
    busy = true;
    void permit()
      .catch((error: unknown) => {
        failed = true;
        logger.warn("Unable to let this Mac sleep while servers stay connected:", toLogValue(error));
      })
      .finally(() => {
        busy = false;
      });
  };
}

export function holdSleepWhileConnectionsAreUsed(options: ConnectionSleepHoldOptions): () => void {
  const { agents, bridge, linkBridge, linkTransport, host, remoteServers, remoteDesktop, clientComputer } = options;
  const chromiumLetsSleep = Number.parseInt(process.versions.chrome, 10) >= CHROMIUM_WITH_SLEEP_SWITCH;
  const mac = process.platform === "darwin";
  if (!chromiumLetsSleep && !mac) return () => undefined;

  const permitSleep = mac ? macSleepPermit(!chromiumLetsSleep) : null;
  let blocker: number | null = null;
  let lastUseAt = Number.NEGATIVE_INFINITY;
  let connected = false;

  const inUse = () =>
    agents.inMeetCall ||
    Boolean(remoteDesktop?.list().length && remoteServers?.hasOpenViewer()) ||
    host.describeRestartBlockers().length > 0 ||
    host.hasRequestRunningFor(RUNNING_REQUEST_MS) ||
    [remoteServers, linkTransport].some(
      (client) => client?.hasActiveTransfers() || client?.hasRequestRunningFor(RUNNING_REQUEST_MS),
    ) ||
    Boolean(clientComputer?.hasRunningCommands()) ||
    (!chromiumLetsSleep && host.hasWebRtcDevices());

  const check = () => {
    if (inUse()) lastUseAt = Date.now();
    const hold = Date.now() - lastUseAt < QUIET_AFTER_USE_MS;
    if (hold && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
    else if (!hold && blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
    if (connected && blocker === null) permitSleep?.();
  };
  const onConnected = () => {
    connected = true;
    check();
  };
  const onAgentEvent = () => {
    if (blocker === null && agents.inMeetCall) check();
  };
  const onSharedBrowsing = () => {
    lastUseAt = Date.now();
    if (blocker === null) check();
  };

  agents.on("event", onAgentEvent);
  bridge.on("connected", onConnected);
  bridge.on("disconnected", check);
  linkBridge.on("connected", onConnected);
  bridge.on("egressData", onSharedBrowsing);
  remoteServers?.on("clientComputerCommand", check);
  remoteDesktop?.on("changed", check);
  const timer = setInterval(check, CHECK_MS);
  timer.unref();

  return () => {
    clearInterval(timer);
    agents.off("event", onAgentEvent);
    bridge.off("connected", onConnected);
    bridge.off("disconnected", check);
    linkBridge.off("connected", onConnected);
    bridge.off("egressData", onSharedBrowsing);
    remoteServers?.off("clientComputerCommand", check);
    remoteDesktop?.off("changed", check);
    if (blocker !== null) powerSaveBlocker.stop(blocker);
    blocker = null;
  };
}
