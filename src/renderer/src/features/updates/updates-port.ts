import type { IdleRestartTarget, OpenBotDesktopApi, UpdateStatus } from "@openbot/contracts/ipc";
import { needsManualDownload } from "@openbot/ui/features/updates/update-status";

export interface UpdatesPort {
  update: Pick<
    OpenBotDesktopApi["update"],
    | "check"
    | "download"
    | "getStatus"
    | "install"
    | "onEvent"
    | "cancelScheduledRestart"
    | "restartWhenIdle"
    | "cancelIdleRestart"
    | "restartNow"
    | "setUnsavedWork"
    | "getPreference"
    | "onPreference"
  >;
}

export function updatesPort(): UpdatesPort {
  return window.openbot;
}

export function idleRestartTarget(status: UpdateStatus): IdleRestartTarget {
  const installs = status.phase === "ready" && status.managedByHost !== true && !needsManualDownload(status);
  return installs ? "update" : "relaunch";
}
