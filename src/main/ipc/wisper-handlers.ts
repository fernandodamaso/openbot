import {
  isWisperConfiguration,
  isWisperDismissInput,
  isWisperPasteInput,
  type WisperConfiguration,
  type WisperDismissInput,
  type WisperPasteInput,
} from "@openbot/contracts/ipc";
import type { IpcMainInvokeEvent } from "electron";
import type { WisperController } from "../wisper";
import { authorizedHandler, type IpcGroupHandlers } from "./define-ipc-group";

interface WisperIpcDependencies {
  wisper: Pick<
    WisperController,
    "configure" | "fnKeyDown" | "overlayRendererId" | "overlayReady" | "paste" | "dismissed"
  >;
  mainRendererIds: () => ReadonlySet<number>;
}

function parseConfiguration(input: unknown): WisperConfiguration | null {
  if (input === null) return null;
  if (isWisperConfiguration(input)) return input;
  throw new Error("Invalid wisper configuration.");
}

function parsePasteInput(input: unknown): WisperPasteInput {
  if (isWisperPasteInput(input)) return input;
  throw new Error("Invalid wisper paste input.");
}

function parseDismissInput(input: unknown): WisperDismissInput {
  if (isWisperDismissInput(input)) return input;
  throw new Error("Invalid wisper session id.");
}

export function wisperIpcHandlers({
  wisper,
  mainRendererIds,
}: WisperIpcDependencies): Pick<IpcGroupHandlers, "wisper"> {
  const fromMain = (event: IpcMainInvokeEvent) => {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame || !mainRendererIds().has(event.sender.id))
      throw new Error("Expected the main window.");
  };
  const fromOverlay = (event: IpcMainInvokeEvent) => {
    const id = wisper.overlayRendererId;
    if (
      id === undefined ||
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      event.sender.id !== id
    )
      throw new Error("Expected the wisper overlay.");
  };
  return {
    wisper: {
      configure: authorizedHandler(fromMain, parseConfiguration, (_event, config) => wisper.configure(config)),
      fnKeyDown: authorizedHandler(
        fromMain,
        () => undefined,
        () => wisper.fnKeyDown(),
      ),
      overlayReady: authorizedHandler(
        fromOverlay,
        () => undefined,
        () => wisper.overlayReady(),
      ),
      paste: authorizedHandler(fromOverlay, parsePasteInput, (_event, input) => wisper.paste(input)),
      dismissed: authorizedHandler(fromOverlay, parseDismissInput, (_event, input) => wisper.dismissed(input)),
    },
  };
}
