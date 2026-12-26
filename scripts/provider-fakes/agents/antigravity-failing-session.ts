import { type AcpHandler, logEntry, serveFakeAcpAgent } from "../acp-agent";

if (process.argv.includes("--version")) {
  process.stdout.write("1.5.4\n");
  process.exit(0);
}

const models = {
  availableModels: [{ modelId: "gemini-flash", name: "gemini-flash" }],
  currentModelId: "gemini-flash",
};
const reopen: AcpHandler = (request, peer) => peer.reply(request, { sessionId: request.params.sessionId, models });
let sessions = 0;

serveFakeAcpAgent({
  initialize: (request, peer) =>
    peer.reply(request, {
      protocolVersion: 1,
      authMethods: [],
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: true },
        sessionCapabilities: { resume: {} },
      },
    }),
  "session/new": (request, peer) => peer.reply(request, { sessionId: `agy-${process.pid}-${++sessions}`, models }),
  "session/resume": reopen,
  "session/load": reopen,
  "session/prompt": (request, peer) => {
    const { sessionId, prompt = [] } = request.params;
    const text = prompt.map((block) => block.text ?? "").join("");
    const fail = text.includes("FAIL") && !text.includes("PELICAN");
    logEntry({ sessionId, fail, text, images: prompt.filter((block) => block.type === "image").length });
    if (fail)
      return peer.fail(request, {
        code: -32603,
        message: "stream idle timeout (5m0s): context deadline exceeded",
      });
    peer.say(sessionId, "Done.");
    peer.reply(request, { stopReason: "end_turn" });
  },
});
