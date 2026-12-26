import { type AcpParams, logEntry, mcpRequest, serveFakeAcpAgent } from "../acp-agent";

if (process.argv.includes("--version")) {
  process.stdout.write("2.3.0\n");
  process.exit(0);
}

const MODELS = {
  availableModels: [{ modelId: "opencode/fake-free", name: "Fake Free" }],
  currentModelId: "opencode/fake-free",
};
const servers = new Map<string, NonNullable<AcpParams["mcpServers"]>>();
let sessions = 0;

async function takeover(sessionId: string): Promise<string> {
  const server = (servers.get(sessionId) ?? []).find((entry) => entry.name === "openbot");
  if (!server?.url) return "no openbot server";
  await mcpRequest(server, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "fake-opencode", version: "1" },
  });
  const call = {
    name: "tool_call",
    arguments: { name: "openbot_browser.request_takeover", arguments: { tabId: "tab-1" } },
  };
  return (await mcpRequest(server, "tools/call", call, 2)).text;
}

serveFakeAcpAgent({
  initialize: (request, peer) =>
    peer.reply(request, {
      protocolVersion: 1,
      agentInfo: { name: "OpenCode", version: "2.3.0" },
      agentCapabilities: { loadSession: true, mcpCapabilities: { http: true } },
      authMethods: [],
    }),
  "session/new": (request, peer) => {
    sessions += 1;
    const sessionId = `ses-${process.pid}-${sessions}`;
    servers.set(sessionId, request.params.mcpServers ?? []);
    peer.reply(request, { sessionId, models: MODELS });
  },
  "session/load": (request, peer) => {
    servers.set(request.params.sessionId ?? "", request.params.mcpServers ?? []);
    peer.reply(request, { models: MODELS });
  },
  "session/prompt": (request, peer) => {
    const sessionId = request.params.sessionId ?? "";
    const text = (request.params.prompt ?? []).map((block) => block.text ?? "").join("");
    const finish = () => {
      peer.say(sessionId, "Done");
      peer.reply(request, { stopReason: "end_turn" });
    };
    if (!text.includes("ask-takeover")) return finish();
    void takeover(sessionId).then((answer) => {
      logEntry({ event: "takeover", answer });
      finish();
    });
  },
});
