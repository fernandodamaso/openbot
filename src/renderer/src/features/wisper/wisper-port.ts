import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";

export interface WisperPort {
  wisper: OpenBotDesktopApi["wisper"];
  voice: Pick<OpenBotDesktopApi["voice"], "transcribe" | "prepareModel" | "getSettings">;
}

export function wisperPort(): WisperPort {
  return window.openbot;
}
