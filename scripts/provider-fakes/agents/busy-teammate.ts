import { readFileSync } from "node:fs";
import { type AcpRequest, serveFakeAcpAgent } from "../acp-agent";

const MODELS = { availableModels: [{ modelId: "fake", name: "Fake" }], currentModelId: "fake" };
const PERMISSION_OPTIONS = [
  { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
  { optionId: "reject_once", kind: "reject_once", name: "Reject" },
];
let sessions = 0;

if (process.argv.includes("--version")) {
  process.stdout.write("vibe-acp 3.2.9\n");
  process.exit(0);
}

const promptText = (request: AcpRequest) =>
  (request.params.prompt ?? [])
    .map((block) => block.text ?? "")
    .join("")
    .split("--- current message ---")
    .at(-1) ?? "";

async function waitForRelease(): Promise<void> {
  const control = process.env.FAKE_CONTROL ?? "";
  while (!JSON.parse(readFileSync(control, "utf8")).release) await new Promise((settle) => setTimeout(settle, 25));
}

serveFakeAcpAgent({
  initialize: (request, peer) =>
    peer.reply(request, {
      protocolVersion: 1,
      agentInfo: { name: "@mistralai/mistral-vibe", version: "3.2.9" },
      agentCapabilities: { loadSession: true },
      authMethods: [],
    }),
  "session/new": (request, peer) => {
    sessions += 1;
    peer.reply(request, { sessionId: `busy-${process.pid}-${sessions}`, models: MODELS });
  },
  "session/load": (request, peer) => peer.reply(request, { models: MODELS }),
  "session/prompt": async (request, peer) => {
    const { sessionId } = request.params;
    const text = promptText(request);
    if (text.includes("HOLD-TURN")) await waitForRelease();
    if (text.includes("NEEDS-APPROVAL"))
      await peer.ask("session/request_permission", {
        sessionId,
        toolCall: {
          toolCallId: "approval",
          title: "make build",
          kind: "execute",
          status: "pending",
          rawInput: { command: "make build" },
        },
        options: PERMISSION_OPTIONS,
      });
    peer.say(sessionId, "Done.");
    peer.reply(request, { stopReason: "end_turn" });
  },
});
