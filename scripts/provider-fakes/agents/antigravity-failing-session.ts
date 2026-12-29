import { type AcpError, type AcpHandler, logEntry, serveFakeAcpAgent } from "../acp-agent";

const MODEL = process.env.FAKE_MODEL ?? "gemini-flash";

if (process.argv.includes("--version")) {
  process.stdout.write(`${process.env.FAKE_VERSION ?? "1.5.4"}\n`);
  process.exit(0);
}

const models = {
  availableModels: [{ modelId: MODEL, name: MODEL }],
  currentModelId: MODEL,
};
const reopen: AcpHandler = (request, peer) => peer.reply(request, { sessionId: request.params.sessionId, models });
const VERIFICATION_ANSWERS = {
  "VERIFY-LINK":
    "Please verify your account in your browser to continue:\nhttps://accounts.google.com/signin/continue?sarp=1&scc=1&plt=from-answer",
  "VERIFY-BARE": "\n\u26A0 Verification required. Please complete verification in your browser to continue.",
};
const ERRORS: Readonly<Record<string, Omit<AcpError, "code">>> = {
  QUOTA: { message: "You exceeded your current quota", data: { errorName: "provider.quota" } },
  OFFLINE: { message: "connect ECONNREFUSED 127.0.0.1:11434", data: { errorName: "provider.transport" } },
  TIMEOUT: { message: "The operation timed out", data: { errorName: "provider.timeout" } },
  KEY: { message: "Invalid API key", data: { errorName: "provider.auth", status: 401 } },
  BALANCE: { message: "Insufficient balance", data: { errorName: "provider.unknown", status: 402 } },
  RATE: { message: "Too many requests", data: { errorName: "provider.rate-limit", status: 429 } },
  MODEL: { message: "Model unavailable: opencode/big-pickle", data: { errorName: "provider.no-route" } },
  LOCKED: { message: "database is locked" },
  LENGTH: { message: "The reply reached the output limit", data: { errorName: "output-limit" } },
  CUT: { message: "The stream ended early", data: { errorName: "provider.invalid-output" } },
  LOST: { message: "OpenCode server is unavailable", data: { errorName: "ServerUnavailable" } },
  HISTORY: { message: "Missing function_call_output for call_id" },
  UNKNOWN: { message: "Missing function_call_output for call_id", data: { errorName: "provider.unknown" } },
  DEFECT: { message: "Internal service failure", data: { errorName: "UnknownError" } },
};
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
    const error = ERRORS[text.trimEnd().split(/\s/u).at(-1) ?? ""];
    if (error) return peer.fail(request, { ...error, code: -32603, message: `Internal error: ${error.message}` });
    if (fail)
      return peer.fail(request, {
        code: -32603,
        message: process.env.FAKE_ERROR ?? "stream idle timeout (5m0s): context deadline exceeded",
      });
    const verification = Object.entries(VERIFICATION_ANSWERS).find(([word]) => text.includes(word))?.[1];
    peer.say(sessionId, verification ?? "Done.");
    peer.reply(request, { stopReason: "end_turn" });
  },
});
