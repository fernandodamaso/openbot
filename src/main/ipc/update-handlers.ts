import { runCauseEffect } from "../../backend/effect-boundary";
import type { IdleRestart } from "../idle-restart";
import type { RequestedUpdate } from "../requested-update";
import type { UnsavedWork } from "../unsaved-work";
import { readUpdatePreference } from "../update-preference-store";
import type { RestartReadiness } from "../update-readiness";
import type { UpdateService } from "../update-service";
import { parseIdleRestartTarget, parseUnsavedWork, parseUpdatePreference } from "./app-inputs";
import { eventPayloadHandler, handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export interface UpdateIpcDependencies {
  updater: UpdateService;
  updatePreferenceFile: string;
  autoInstallByDefault: boolean;
  requestedUpdate: Pick<RequestedUpdate, "cancel" | "setPreference">;
  idleRestart: Pick<IdleRestart, "request" | "cancel" | "restartNow">;
  describeReadiness: () => RestartReadiness;
  unsavedWork: Pick<UnsavedWork, "report">;
}

function restartWouldStopWork({ reasons }: RestartReadiness): boolean {
  return reasons.some((reason) => reason !== "initialization" && reason !== "open-question");
}

export function updateIpcHandlers({
  updater,
  updatePreferenceFile,
  autoInstallByDefault,
  requestedUpdate,
  idleRestart,
  describeReadiness,
  unsavedWork,
}: UpdateIpcDependencies): Pick<IpcGroupHandlers, "update"> {
  return {
    update: {
      getStatus: handler(() => updater.getStatus()),
      check: handler(() => runCauseEffect(updater.checkForUpdates())),
      download: handler(() => runCauseEffect(updater.downloadUpdate())),
      install: handler(async () => {
        if (await runCauseEffect(updater.openDownloadPageIfInstallKeepsFailing())) return updater.getStatus();
        if (restartWouldStopWork(describeReadiness()))
          return idleRestart.request("update", { ignoreOpenQuestions: true });
        await runCauseEffect(updater.installUpdate());
        return updater.getStatus();
      }),
      getPreference: handler(() => runCauseEffect(readUpdatePreference(updatePreferenceFile, autoInstallByDefault))),
      setPreference: payloadHandler(parseUpdatePreference, (parsed) =>
        runCauseEffect(requestedUpdate.setPreference(parsed)),
      ),
      setUnsavedWork: eventPayloadHandler(parseUnsavedWork, (event, kinds) => unsavedWork.report(event.sender, kinds)),
      cancelScheduledRestart: handler(() => {
        requestedUpdate.cancel();
        return updater.getStatus();
      }),
      restartWhenIdle: payloadHandler(parseIdleRestartTarget, async (target) => {
        if (target === "update" && (await runCauseEffect(updater.openDownloadPageIfInstallKeepsFailing())))
          return idleRestart.request("relaunch");
        return idleRestart.request(target);
      }),
      cancelIdleRestart: handler(() => idleRestart.cancel()),
      restartNow: handler(() => idleRestart.restartNow()),
    },
  };
}
