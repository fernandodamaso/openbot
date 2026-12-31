import {
  isWisperPasteResult,
  isWisperStateEvent,
  type WisperPasteResult,
  type WisperStateEvent,
} from "@openbot/contracts/ipc";
import { guardedDecoder } from "@openbot/contracts/ipc-decoding";
import { isBoolean } from "@openbot/contracts/runtime-values";

export const decodeWisperFnKeyDown: (value: unknown) => boolean = guardedDecoder(isBoolean, "wisper fn key state");

export const decodeWisperStateEvent: (value: unknown) => WisperStateEvent = guardedDecoder(
  isWisperStateEvent,
  "wisper state event",
);

export const decodeWisperPasteResult: (value: unknown) => WisperPasteResult = guardedDecoder(
  isWisperPasteResult,
  "wisper paste result",
);
