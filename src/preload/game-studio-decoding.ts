import {
  isGameEngineStatus,
  isSaveGameAppResult,
  isStudioHistoryResult,
  isStudioShareResult,
} from "@openbot/contracts/game-studio";
import { guardedDecoder } from "@openbot/contracts/ipc-decoding";
import { isBoolean } from "@openbot/contracts/runtime-values";
import { isStudioAppResult } from "@openbot/contracts/studio-apps";

export const decodeStudioHistory = guardedDecoder(isStudioHistoryResult, "App Studio history response");
export const decodeStudioShare = guardedDecoder(isStudioShareResult, "App Studio share response");
export const decodeStudioApp = guardedDecoder(isStudioAppResult, "App Studio data response");
export const decodeStudioCapture = guardedDecoder(
  (value): value is Uint8Array => value instanceof Uint8Array,
  "App Studio picture response",
);
export const decodeGameEngineStatus = guardedDecoder(isGameEngineStatus, "game engine status");
export const decodeGameFullScreen = guardedDecoder(isBoolean, "game window state");
export const decodeSaveGameApp = guardedDecoder(isSaveGameAppResult, "App Studio app response");
