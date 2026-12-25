import { existsSync, open, openSync, read, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import { stopStuckExitAfterLimit } from "../src/main/exit-watchdog";
import { startMainLog } from "../src/main/provider-log";
import { configureProbeProfile } from "./electron-probe-profile";

const LIBUV_THREADS = 4;

const { argument, userDataPath } = configureProbeProfile();
const hasLock = app.requestSingleInstanceLock();
const logs = join(userDataPath, "logs");
if (hasLock) {
  startMainLog(logs);
  stopStuckExitAfterLimit(logs);
}

void app.whenReady().then(() => {
  writeFileSync(argument("ready-file"), JSON.stringify({ pid: process.pid, hasLock }));
  if (!hasLock) {
    app.quit();
    return;
  }
  const commandFile = argument("command-file");
  const timer = setInterval(() => {
    if (!existsSync(commandFile)) return;
    clearInterval(timer);
    const [command, stall] = readFileSync(commandFile, "utf8").split(" ");
    if (stall === "stall") stallFileRequests(argument("fifo"));
    if (command === "quit") app.quit();
    if (command === "exit") app.exit(0);
    if (command === "process-exit") process.exit(0);
  }, 50);
});

function stallFileRequests(path: string): void {
  for (let thread = 0; thread < LIBUV_THREADS; thread++) {
    if (process.platform !== "win32") {
      open(path, "r", () => undefined);
      continue;
    }
    read(openSync(path, "r"), Buffer.alloc(1), 0, 1, null, () => undefined);
  }
}
