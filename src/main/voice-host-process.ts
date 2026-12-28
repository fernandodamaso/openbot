import { join } from "node:path";
import { utilityProcess } from "electron";

export interface VoiceHostProcess<HostRequest, HostResponse> {
  send(request: HostRequest): void;
  onResponse(listener: (response: HostResponse) => void): void;
  onExit(listener: () => void): void;
  kill(): void;
}

export function spawnVoiceHost<HostRequest, HostResponse>(
  file: string,
  serviceName: string,
): VoiceHostProcess<HostRequest, HostResponse> {
  const child = utilityProcess.fork(join(__dirname, file), [], { serviceName, stdio: "ignore" });
  return {
    send: (request) => child.postMessage(request),
    onResponse: (listener) => {
      child.on("message", (message: HostResponse) => listener(message));
    },
    onExit: (listener) => {
      child.once("exit", () => listener());
    },
    kill: () => {
      child.kill();
    },
  };
}
