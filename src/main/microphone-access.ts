import type { MicrophoneAccess } from "@openbot/contracts/ipc";
import { systemPreferences } from "electron";
import { MAC_MICROPHONE_URL } from "./mac-permission-urls";

export function microphoneAccess(openExternal: (url: string) => Promise<void>) {
  const status = (): MicrophoneAccess =>
    process.platform === "darwin" || process.platform === "win32"
      ? systemPreferences.getMediaAccessStatus("microphone")
      : "unknown";
  async function request(): Promise<MicrophoneAccess> {
    if (process.platform !== "darwin") return status();
    if (status() === "not-determined") await systemPreferences.askForMediaAccess("microphone");
    else await openExternal(MAC_MICROPHONE_URL);
    return status();
  }
  return { status, request };
}
