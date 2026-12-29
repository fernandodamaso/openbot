import { appendFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { logEntry, serveFakeAcpAgent } from "../acp-agent";

const home = process.env.COPILOT_HOME ?? "";
const allowed = existsSync(join(home, "allowed"));
const cache = process.env.COPILOT_PKG_CACHE_HOME;
const version = process.env.FAKE_VERSION ?? "999.0.0";
if (process.argv.includes("--version")) {
  logEntry({ method: "version", cache });
  process.stdout.write(`Copilot CLI ${version}\n`);
} else {
  serveFakeAcpAgent({
    initialize: (request, peer) =>
      peer.reply(request, {
        protocolVersion: 1,
        agentInfo: { name: "copilot", version },
        agentCapabilities: {},
        authMethods: [],
      }),
    "session/new": (request, peer) => {
      logEntry({ method: request.method, cache });
      if (!allowed) {
        if (existsSync(join(home, "writes-own-settings"))) appendFileSync(join(home, "config.json"), " ");
        if (existsSync(join(home, "login-during-check"))) {
          rmSync(join(home, "login-during-check"));
          writeFileSync(join(home, "allowed"), "");
          writeFileSync(join(home, "config.json"), "{}");
        }
        peer.fail(request, { code: -32603, message: "This account is not authorized to use this Copilot feature" });
        return;
      }
      peer.reply(request, {
        sessionId: `session-${request.id}`,
        models: {
          availableModels: [{ modelId: "copilot-fake", name: "Copilot Fake" }],
          currentModelId: "copilot-fake",
        },
      });
    },
  });
}
