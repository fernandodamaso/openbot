import { spawn } from "node:child_process";
import { logEntry, serveFakeAcpAgent } from "../acp-agent";

const role = process.argv[2];

if (role === "serve") {
  process.stdin.on("end", () => process.exit(0));
  process.stdin.resume();
} else if (role === "watch") {
  setInterval(() => {}, 1000);
} else {
  const self = process.argv[1] ?? "";
  const helper = spawn(process.execPath, [self, "serve", "--stdio", "--port", "0"], {
    detached: true,
    stdio: ["pipe", "ignore", "ignore"],
  });
  const command = spawn(process.execPath, [self, "watch"], { detached: true, stdio: "ignore" });
  serveFakeAcpAgent({});
  logEntry({ agent: process.pid, helper: helper.pid, command: command.pid });
}
