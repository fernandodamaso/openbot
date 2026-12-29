import { existsSync } from "node:fs";
import { logEntry, serveFakeAcpAgent } from "../acp-agent";

if (process.argv.includes("--version")) {
  while (existsSync(process.env.FAKE_SLOW_VERSION ?? "")) await new Promise((resolve) => setTimeout(resolve, 50));
  process.stdout.write("Hermes Agent v1.1.1\n");
  process.exit(0);
}

const hangs = existsSync(process.env.FAKE_HANGS ?? "");
logEntry({ event: "start" });
if (existsSync(process.env.FAKE_BROKEN ?? "")) process.exit(1);

const model = "custom:scripted";
const models = { currentModelId: model, availableModels: [{ modelId: model, name: "Scripted" }] };
let count = 0;

serveFakeAcpAgent({
  initialize: (request, peer) => {
    if (hangs) return;
    peer.reply(request, { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: {} } });
  },
  "session/new": (request, peer) => peer.reply(request, { sessionId: `ses_${process.pid}_${++count}`, models }),
});
