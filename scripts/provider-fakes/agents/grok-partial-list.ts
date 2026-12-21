import { readFileSync } from "node:fs";
import { z } from "zod";
import { type AcpHandler, logEntry, serveFakeAcpAgent } from "../acp-agent";

const agentInfo = { name: "grok", version: "1.0.70" };
if (process.argv.includes("--version")) {
  process.stdout.write(`${agentInfo.name} ${agentInfo.version}\n`);
  process.exit(0);
}

const config = z
  .object({ partial: z.number(), markLists: z.boolean().optional() })
  .parse(JSON.parse(readFileSync(process.env.FAKE_CONTROL ?? "", "utf8")));
let generation = 0;
let sessions = 0;
const configure: AcpHandler = (req, connection) => {
  const sessionId = req.method === "session/new" ? `grok-${process.pid}-${++sessions}` : (req.params.sessionId ?? "");
  const setup = ++generation;
  const versions = setup > config.partial ? ["4.7", "4.6", "4.5"] : ["4.6", "4.5"];
  const availableModels = versions.map((v) => ({ name: `Grok ${v}`, modelId: `grok-${v}` }));
  if (config.markLists && setup <= config.partial) {
    availableModels.push({ name: `Grok list ${setup}`, modelId: `grok-list-${setup}` });
  }
  const models = availableModels.map(({ modelId }) => modelId);
  logEntry({ event: "setup", cwd: String(req.params.cwd), pid: process.pid, setup, models });
  connection.reply(req, { models: { currentModelId: models[0], availableModels }, sessionId });
};

serveFakeAcpAgent({
  initialize(req, connection) {
    connection.reply(req, { authMethods: [], agentCapabilities: { loadSession: true }, agentInfo, protocolVersion: 1 });
  },
  "session/load": configure,
  "session/new": configure,
  "session/resume": configure,
  "session/prompt"(req, connection) {
    connection.say(req.params.sessionId, "ok");
    connection.reply(req, { stopReason: "end_turn" });
  },
});
