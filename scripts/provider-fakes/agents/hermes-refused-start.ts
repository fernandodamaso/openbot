import { type AcpHandler, type AcpParams, logEntry, mcpRequest, promptText, serveFakeAcpAgent } from "../acp-agent";

type Servers = NonNullable<AcpParams["mcpServers"]>;

const NOTICE =
  "⚠️ Something went wrong and I couldn't finish this reply.\nUse /retry to try again, or /new to start a fresh conversation. Technical details are in the gateway log (`hermes logs`).\n\nThis turn did not complete. Some actions may already have run; verify their effects before resending.";
const FAILED = { code: -32603, message: "Internal error", data: { details: "admitted_turn_failed" } };

const given = new Map<string, string>();
const rediscovered = new Set<string>();
let sessions = 0;

async function listOpenBotTools(servers: Servers): Promise<void> {
  for (const server of servers.filter((entry) => entry.name.startsWith("openbot"))) {
    await mcpRequest(server, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "hermes", version: "1.1.2" },
    });
    let cursor: string | undefined;
    do {
      const { text } = await mcpRequest(server, "tools/list", cursor ? { cursor } : {}, 2);
      cursor = /"nextCursor":"([^"]+)"/u.exec(text)?.[1];
    } while (cursor);
  }
}

const open: AcpHandler = (request, peer) => {
  const servers = request.params.mcpServers ?? [];
  const sessionId = request.params.sessionId ?? `hermes-${process.pid}-${++sessions}`;
  const selection = JSON.stringify(servers);
  const changed = given.has(sessionId) && given.get(sessionId) !== selection;
  given.set(sessionId, selection);
  void listOpenBotTools(servers).then(() => {
    if (changed) {
      rediscovered.add(sessionId);
      const loaded = servers.map((server) => server.name).filter((name) => name.startsWith("openbot"));
      peer.say(
        sessionId,
        `Editor MCP tools changed (servers: ${loaded.join(", ")}); the new tool list applies from the next turn.\n`,
      );
      peer.say(sessionId, "REPLAYED HISTORY");
    }
    logEntry({ event: "open", method: request.method, sessionId, servers: servers.length });
    peer.reply(request, { sessionId, modes: { currentModeId: "ask", availableModes: [{ id: "ask", name: "Ask" }] } });
  });
};

serveFakeAcpAgent({
  initialize: (request, peer) =>
    peer.reply(request, {
      protocolVersion: 1,
      agentInfo: { name: "hermes-agent", version: "1.1.2" },
      agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
    }),
  "session/new": open,
  "session/load": open,
  "session/resume": open,
  "session/prompt": (request, peer) => {
    const sessionId = request.params.sessionId ?? "";
    const text = promptText(request);
    logEntry({ event: "prompt", sessionId });
    if (text.includes("RUN-TOOL")) {
      const toolCallId = `call-${Date.now()}`;
      peer.update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: "terminal", status: "in_progress" });
      peer.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
    }
    if (rediscovered.has(sessionId) && !text.includes("ALWAYS-REFUSE")) {
      peer.say(sessionId, "OK");
      peer.reply(request, { stopReason: "end_turn" });
      return;
    }
    peer.say(sessionId, NOTICE);
    const message = "The model stopped.\n\nProvider said: Upstream closed the stream.";
    peer.fail(request, text.includes("PROVIDER-SAID") ? { ...FAILED, data: { ...FAILED.data, message } } : FAILED);
  },
});
