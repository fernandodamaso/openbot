import {
  isWisperPasteResult,
  isWisperStateEvent,
  type WisperPasteResult,
  type WisperStateEvent,
} from "@openbot/contracts/ipc";
import { guardedDecoder } from "@openbot/contracts/ipc-decoding";

export const decodeWisperStateEvent: (value: unknown) => WisperStateEvent = guardedDecoder(
  isWisperStateEvent,
  "wisper state event",
);

export const decodeWisperPasteResult: (value: unknown) => WisperPasteResult = guardedDecoder(
  isWisperPasteResult,
  "wisper paste result",
);
