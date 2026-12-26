import { readFileSync } from "node:fs";
import { THREAD_TITLE_MARKER } from "../../../src/backend/agent/thread-title";
import { type AcpHandler, logEntry, serveFakeAcpAgent } from "../acp-agent";

if (process.argv.includes("--version")) {
  process.stdout.write("1.5.20\n");
  process.exit(0);
}
if (process.argv.includes("-p")) {
  const buckets = readFileSync(process.env.FAKE_QUOTA ?? "", "utf8");
  logEntry({ event: "usage", buckets });
  const groups = [{ name: "Gemini Models", buckets: JSON.parse(buckets) }];
  const command = { name: "usage", data: { groups } };
  process.stdout.write(`${JSON.stringify({ status: "SUCCESS", num_turns: 0, conversation_id: "", command })}\n`);
  process.exit(0);
}

const MODELS = (process.env.FAKE_MODELS ?? "").split(",");
const current = new Map<string | undefined, string | undefined>();
const setup = (sessionId: string | undefined) => ({
  sessionId,
  models: {
    availableModels: MODELS.map((modelId) => ({ modelId, name: modelId })),
    currentModelId: current.get(sessionId) ?? MODELS[0],
  },
});
const reopen: AcpHandler = (request, peer) => peer.reply(request, setup(request.params.sessionId));
let sessions = 0;

serveFakeAcpAgent({
  initialize: (request, peer) =>
    peer.reply(request, {
      protocolVersion: 1,
      agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
      authMethods: [{ id: "oauth-personal", name: "Google" }],
    }),
  "session/new": (request, peer) => peer.reply(request, setup(`s-${process.pid}-${++sessions}`)),
  "session/resume": reopen,
  "session/load": reopen,
  "session/set_model": (request, peer) => {
    current.set(request.params.sessionId, request.params.modelId);
    peer.reply(request, {});
  },
  "session/prompt": (request, peer) => {
    const { sessionId, prompt = [] } = request.params;
    const text = prompt.map((block) => block.text ?? "").join("");
    if (text.includes(THREAD_TITLE_MARKER)) peer.say(sessionId, '{"title":"Work"}');
    else {
      const model = current.get(sessionId) ?? MODELS[0];
      const failed = model === MODELS[0] && text.includes("QUOTA-");
      const limit = text.includes("QUOTA-UNTIMED") ? process.env.FAKE_UNTIMED_LIMIT : process.env.FAKE_LIMIT;
      logEntry({ event: "prompt", model, failed });
      peer.say(sessionId, failed ? `\n⚠ ${limit}` : "Done.");
    }
    peer.reply(request, { stopReason: "end_turn" });
  },
});
process.stdin.on("end", () => process.exit(0));
