import type { MacPermissionId } from "@openbot/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { runCauseEffect } from "../../backend/effect-boundary";
import { isMacOs27OrLater } from "../computer-use-permission-app";
import type { ComputerUsePermissionHelpWindowController } from "../computer-use-permission-help-window";
import type { CuaDriverRuntime } from "../cua-driver-runtime";
import { MAC_PERMISSION_URLS } from "../mac-permission-urls";
import { parseMacPermission } from "./app-inputs";
import { authorizedHandler, eventHandler, handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { booleanPayload } from "./validation";

const logger = createOpenBotLogger("computer-use");

export interface PermissionResetReport {
  permission: MacPermissionId;
  source: "help" | "settings";
  macos27: boolean;
  result: "succeeded" | "failed";
}

export interface ComputerUseIpcDependencies {
  cuaDriver: Pick<CuaDriverRuntime, "state" | "setBrowserProfileAccess">;
  mainRendererIds: () => ReadonlySet<number>;
  hasScreenRecordingAccess: () => boolean;
  openExternal: (url: string) => Promise<void>;
  permissionHelp: Pick<
    ComputerUsePermissionHelpWindowController,
    "show" | "close" | "permissionApp" | "resetPermission" | "startDrag" | "reveal" | "rendererId" | "setGuideVisible"
  >;
  onPermissionReset?: ((report: PermissionResetReport) => void) | undefined;
}

export function computerUseIpcHandlers({
  cuaDriver,
  mainRendererIds,
  hasScreenRecordingAccess,
  openExternal,
  permissionHelp,
  onPermissionReset,
}: ComputerUseIpcDependencies): Pick<IpcGroupHandlers, "computerUse"> {
  const state = () => runCauseEffect(cuaDriver.state());
  return {
    computerUse: {
      getState: handler(state),
      setBrowserProfileAccess: authorizedHandler(
        (event) => {
          if (
            !event.senderFrame ||
            event.senderFrame !== event.sender.mainFrame ||
            !mainRendererIds().has(event.sender.id)
          )
            throw new Error("Expected the main window.");
        },
        booleanPayload("Expected browser profile access."),
        (_event, enabled) => runCauseEffect(cuaDriver.setBrowserProfileAccess(enabled)),
      ),
      hasScreenRecordingAccess: handler(hasScreenRecordingAccess),
      reopenPermissionPane: payloadHandler(parseMacPermission, (permission) =>
        openExternal(MAC_PERMISSION_URLS[permission]),
      ),
      openPermissionPane: payloadHandler(parseMacPermission, async (permission) => {
        await openExternal(MAC_PERMISSION_URLS[permission]);
        await runCauseEffect(permissionHelp.show(permission)).catch((cause) => {
          logger.warn("The Computer Use permission steps could not be shown.", { cause: toLogValue(cause) });
        });
        return state();
      }),
      resetPermission: authorizedHandler(
        (event) => {
          const trusted =
            mainRendererIds().has(event.sender.id) ||
            (permissionHelp.rendererId !== null && event.sender.id === permissionHelp.rendererId);
          if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame || !trusted) {
            throw new Error("Expected the main or permission help window.");
          }
        },
        parseMacPermission,
        async (event, permission) => {
          const source =
            permissionHelp.rendererId !== null && event.sender.id === permissionHelp.rendererId ? "help" : "settings";
          const systemVersion = typeof process.getSystemVersion === "function" ? process.getSystemVersion() : "";
          const macos27 = isMacOs27OrLater(process.platform, systemVersion);
          try {
            await runCauseEffect(permissionHelp.resetPermission(permission, event.sender.id));
            await openExternal(MAC_PERMISSION_URLS[permission]);
            onPermissionReset?.({ permission, source, macos27, result: "succeeded" });
            return state();
          } catch (cause) {
            onPermissionReset?.({ permission, source, macos27, result: "failed" });
            throw cause;
          }
        },
      ),
      setPermissionGuideVisible: authorizedHandler(
        (event) => {
          if (
            event.sender.id !== permissionHelp.rendererId ||
            !event.senderFrame ||
            event.senderFrame !== event.sender.mainFrame
          ) {
            throw new Error("Expected the permission help window.");
          }
        },
        booleanPayload("Expected permission guide visibility."),
        (_event, visible) => permissionHelp.setGuideVisible(visible),
      ),
      closePermissionHelp: handler(async () => {
        permissionHelp.close();
      }),
      getPermissionApp: eventHandler((event) => runCauseEffect(permissionHelp.permissionApp(event.sender.id))),
      startPermissionAppDrag: eventHandler((event) => runCauseEffect(permissionHelp.startDrag(event.sender))),
      revealPermissionApp: eventHandler(async (event) => {
        permissionHelp.reveal(event.sender.id);
      }),
    },
  };
}
