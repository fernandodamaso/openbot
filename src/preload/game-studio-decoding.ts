import {
  isGameEngineStatus,
  isSaveGameAppResult,
  isStudioHistoryResult,
  isStudioShareResult,
} from "@openbot/contracts/game-studio";
import { guardedDecoder } from "@openbot/contracts/ipc-decoding";
import { isBoolean } from "@openbot/contracts/runtime-values";
import { isStudioAppResult } from "@openbot/contracts/studio-apps";
import {
  isStudioExploreHostResult,
  isStudioExploreListResult,
  isStudioExploreRecordRemixResult,
} from "@openbot/contracts/studio-explore";

export const decodeStudioHistory = guardedDecoder(isStudioHistoryResult, "App Studio history response");
export const decodeStudioShare = guardedDecoder(isStudioShareResult, "App Studio share response");
export const decodeStudioApp = guardedDecoder(isStudioAppResult, "App Studio data response");
export const decodeStudioExploreList = guardedDecoder(isStudioExploreListResult, "App Studio explore list response");
export const decodeStudioExploreRecordRemix = guardedDecoder(
  isStudioExploreRecordRemixResult,
  "App Studio explore remix response",
);
export const decodeStudioExploreHost = guardedDecoder(isStudioExploreHostResult, "App Studio explore host response");
export const decodeStudioCapture = guardedDecoder(
  (value): value is Uint8Array => value instanceof Uint8Array,
  "App Studio picture response",
);
export const decodeGameEngineStatus = guardedDecoder(isGameEngineStatus, "game engine status");
export const decodeGameFullScreen = guardedDecoder(isBoolean, "game window state");
export const decodeSaveGameApp = guardedDecoder(isSaveGameAppResult, "App Studio app response");
