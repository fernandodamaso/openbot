import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { agentProviderName } from "@openbot/contracts/agent-providers";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { readJsonLines } from "./complete-lines";
import { idleAgentBrowser } from "./provider-fakes/host";
import { isIdle, waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/antigravity-refused-history-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-antigravity-refused-history-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const install = join(root, "antigravity");
const fakeAgy = join(install, "1.5.4", "bin", "antigravity");
const logPath = join(root, "agy.jsonl");

process.env.HOME = home;
process.env.GEMINI_HOME = join(home, ".gemini");
process.env.OPENBOT_ANTIGRAVITY_PATH = fakeAgy;
process.env.FAKE_AGY_LOG = logPath;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_AGY = `#!/usr/bin/env node
const fs = require("node:fs");
const NL = String.fromCharCode(10);
if (process.argv[2] === "--version") {
  process.stdout.write("1.5.4" + NL);
  process.exit(0);
}
const log = (entry) => fs.appendFileSync(process.env.FAKE_AGY_LOG, JSON.stringify(entry) + NL);
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + NL);
const models = { availableModels: ["gemini-flash", "gemini-pro"].map((id) => ({ modelId: id, name: id })), currentModelId: "gemini-flash" };
const update = (sessionId, value) => write({ method: "session/update", params: { sessionId, update: value } });
const text = (sessionId, value) => update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } });
const poisoned = new Map();
const INVALID = "INVALID_ARGUMENT (code 400): Request contains an invalid argument.";
const SIGNATURE = "INVALID_ARGUMENT (code 400): Function call is missing a thought_signature in functionCall parts. This is required for tools to work correctly, and missing thought_signature may lead to degraded model performance. Additional data, function call default_api:read_file , position 2. Please refer to https://ai.google.dev/gemini-api/docs/thought-signatures for more details.";
const OVERSIZED = "FAILED_PRECONDITION (code 400): The message size exceeds 30.000MB limit";
const UNENCODABLE = "Agent execution error: agent executor error: generating and executing: proto: field google.protobuf.Value.string_value contains invalid UTF-8";
const MEDIA = "INVALID_ARGUMENT (code 400): Unable to process input: the file or media data is empty, corrupted, or malformed";
const PICTURE = "INVALID_ARGUMENT (code 400): Unable to process input image. Please retry or report in https://developers.generativeai.google/guide/troubleshooting";
const UNSIGNED = 'Error 400, Message: {"type":"error","error":{"type":"invalid_request_error","message":"messages.1.content.0.thinking.signature: Field required"}}, Status: INVALID_ARGUMENT, Details: []';
const MODIFIED = "INVALID_ARGUMENT (code 400): invalid_request_error: messages.187.content.1: \\u0060thinking\\u0060 or \\u0060redacted_thinking\\u0060 blocks in the latest assistant message cannot be modified. These blocks must remain as they were in the original response.";
const UNLINKED = "Agent execution error: agent executor error: generating and executing: Error 400, Message: The referenced name #/$defs/ModelInputLimits in function_response.response does not match to a display_name in the function_response.parts., Status: INVALID_ARGUMENT, Details: []";
const COUNTED = "At most 3 images may be provided in one request.";
const DUPLICATE = "Error 400, Message: Duplicate function_call_output for call_id call_7. Each function_call must have exactly one matching function_call_output (invalid_request_error) [param=call_id], Status: INVALID_ARGUMENT, Details: []";
const UNSPACED = "Error 400, Message: Missing namespace for function_call 'openbot-list_agents'. It does not exist in the default namespace. Round-trip the model's function_call item with its namespace field included., Status: INVALID_ARGUMENT, Details: []";
const BUDGET = "Agent execution error: agent executor error: generating and executing: streaming response: resolving message[1170] media part[4] (image/png, uri=file:///workspace/screenshots/step-0042.png): mediaresolve: request inline media budget exceeded: request media exceeds limit 25165824";
const answer = (failure) => (failure.startsWith("Agent execution error: ") ? failure : NL + "\\u26A0 " + failure);
let sessions = 0;
let tools = 0;
let hooksBroken = false;
const logged = () => (fs.existsSync(process.env.FAKE_AGY_LOG) ? fs.readFileSync(process.env.FAKE_AGY_LOG, "utf8") : "");
function handle(message) {
  const params = message.params ?? {};
  if (message.id === undefined) return;
  if (message.method === "initialize")
    return write({ id: message.id, result: { protocolVersion: 1, authMethods: [], agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, sessionCapabilities: { resume: {} } } } });
  if (message.method === "session/new") return write({ id: message.id, result: { sessionId: "agy-" + process.pid + "-" + ++sessions, models } });
  if (message.method === "session/resume" || message.method === "session/load") return write({ id: message.id, result: { sessionId: params.sessionId, models } });
  if (message.method === "session/prompt") {
    const prompt = params.prompt.map((block) => block.text ?? "").join("");
    const pictures = params.prompt.filter((block) => block.type === "image");
    const bad = params.prompt.findIndex((block) => block.type === "image" && Buffer.from(block.data, "base64").includes("SHORT"));
    if (bad >= 0) {
      log({ sessionId: params.sessionId, refused: true, tool: false, pictures: pictures.length, text: prompt });
      return write({ id: message.id, error: { code: -32602, message: "Invalid prompt: prompt[" + bad + "]: image: invalid image/jpeg payload: invalid or corrupt image/jpeg: invalid JPEG format: short Huffman data" } });
    }
    if (prompt.includes("POISON") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, INVALID);
    if (prompt.includes("SIGNATURE") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, SIGNATURE);
    if (prompt.includes("OVERSIZE") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, OVERSIZED);
    if (prompt.includes("UNENCODABLE") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, UNENCODABLE);
    if (prompt.includes("MEDIA") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, MEDIA);
    if (prompt.endsWith("SHATTERED document.")) poisoned.set(params.sessionId, MEDIA);
    if (prompt.includes("PICTURE") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, PICTURE);
    if (prompt.includes("UNSIGNED") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, UNSIGNED);
    if (prompt.includes("MODIFIED") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, MODIFIED);
    if (prompt.includes("UNLINKED") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, UNLINKED);
    if (prompt.includes("IMAGES") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, COUNTED);
    if (prompt.includes("DUPLICATE") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, DUPLICATE);
    if (prompt.endsWith("REPEATED result.")) poisoned.set(params.sessionId, DUPLICATE);
    if (prompt.includes("STUBBORN")) poisoned.set(params.sessionId, COUNTED);
    if (prompt.includes("BUDGET") && !prompt.includes("PELICAN")) poisoned.set(params.sessionId, BUDGET);
    if (prompt.includes("HEAVY")) poisoned.set(params.sessionId, BUDGET);
    if (prompt.includes("GRANITE")) poisoned.set(params.sessionId, INVALID);
    if (prompt.includes("MARBLE")) poisoned.set(params.sessionId, BUDGET);
    const firstRunOf = (word) => prompt.includes(word) && !logged().includes(word);
    const unspaced = firstRunOf("COBALT") || firstRunOf("TUNGSTEN") || prompt.endsWith("UNSPACED call.");
    if (unspaced) poisoned.set(params.sessionId, UNSPACED);
    if ((prompt.split("--- current message ---").at(-1) ?? "").includes("CORRUPT")) poisoned.set(params.sessionId, UNENCODABLE);
    if (prompt.includes("HOOKS BROKEN")) hooksBroken = true;
    if (prompt.includes("HOOKS FIXED")) hooksBroken = false;
    const failure = hooksBroken ? UNENCODABLE : poisoned.get(params.sessionId);
    const refused = failure !== undefined;
    const fresh = !prompt.includes("PELICAN");
    const shattered = refused && prompt.endsWith("SHATTERED document.");
    const repeated = refused && prompt.endsWith("REPEATED result.");
    const tool = shattered || repeated || unspaced || (refused && ((prompt.includes("TOOL") && fresh) || firstRunOf("GRANITE") || firstRunOf("MARBLE")));
    const file = shattered ? "/work/shattered.docx" : "/work/broken.png";
    log({ sessionId: params.sessionId, refused, tool, pictures: pictures.length, text: prompt });
    if (tool) {
      const toolCallId = "read-" + ++tools;
      update(params.sessionId, { sessionUpdate: "tool_call", toolCallId, title: "Read a file", kind: "read", status: "in_progress", locations: [{ path: file }] });
      update(params.sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
    }
    if (refused && prompt.includes("CHATTY") && fresh) text(params.sessionId, "Working on it." + NL);
    const finish = () => {
      text(params.sessionId, refused ? answer(failure) : "Done.");
      write({ id: message.id, result: { stopReason: "end_turn" } });
    };
    if (!prompt.endsWith("HOLD this turn.")) return finish();
    const held = setInterval(() => {
      if (!fs.existsSync(process.env.FAKE_AGY_LOG + ".release")) return;
      clearInterval(held);
      finish();
    }, 25);
    return;
  }
  write({ id: message.id, result: {} });
}
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf(NL)) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
});
setInterval(() => {}, 1000);
`;

interface Prompt {
  sessionId: string;
  refused: boolean;
  tool: boolean;
  pictures: number;
  text: string;
}

interface Step {
  text: string;
  status: string;
  error: string | null;
  prompts: Omit<Prompt, "text">[];
}

const report: { steps: Step[]; grouped?: object; passed: boolean; error?: string } = { steps: [], passed: false };

const TOOLLESS_JOB = "Tools are unavailable: answer only with text.";

const prompts = () => readJsonLines<Prompt>(logPath).filter((prompt) => !prompt.text.includes(TOOLLESS_JOB));

await mkdir(join(install, "1.5.4", "bin"), { recursive: true });
await writeFile(fakeAgy, FAKE_AGY, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: "antigravity",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "antigravity"),
  fitImage: (bytes) => (Buffer.from(bytes).includes("DAMAGED") ? "damaged" : "unsupported"),
});

const sessionText = (sessionId: string | undefined) =>
  prompts().find((prompt) => prompt.sessionId === sessionId)?.text ?? "";

async function send(agentId: string, text: string, pictures: readonly string[] = []): Promise<Step> {
  const before = prompts().length;
  const paths = pictures.map((name) => join(root, `${name}.jpg`));
  for (const [index, path] of paths.entries())
    await writeFile(path, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(pictures[index] ?? "")]));
  const drafts = paths.length > 0 ? await runCauseEffect(mailbox.prepareAttachments(paths)) : [];
  const receipt = await runCauseEffect(
    agents.sendMessage({ agentId, text, attachmentDraftIds: drafts.map(({ id }) => id) }),
  );
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, `${text}: the message has a delivery`);
  await waitFor(`${text}: the queue to be idle`, () => {
    const status = mailbox.getDelivery(deliveryId)?.delivery.status;
    return (status === "completed" || status === "failed" || status === "interrupted") && isIdle(agents, agentId);
  });
  const step: Step = {
    text,
    status: mailbox.getDelivery(deliveryId)?.delivery.status ?? "missing",
    error: mailbox.getDelivery(deliveryId)?.delivery.error ?? null,
    prompts: prompts()
      .slice(before)
      .map(({ sessionId, refused, tool, pictures: sent }) => ({ sessionId, refused, tool, pictures: sent })),
  };
  report.steps.push(step);
  return step;
}

function assertContinuedAfterTool(step: Step, refusal: string): void {
  assert.equal(
    step.status,
    "completed",
    `${refusal} after a tool step continues in a new session: ${step.error ?? ""}`,
  );
  assert.deepEqual(
    step.prompts.map(({ refused, tool }) => ({ refused, tool })),
    [
      { refused: true, tool: true },
      { refused: false, tool: false },
    ],
    "The tool step ran one time, then the request continued.",
  );
  assert.notEqual(step.prompts[0]?.sessionId, step.prompts[1]?.sessionId, "It continued on a new session.");
  const continued = sessionText(step.prompts[1]?.sessionId);
  assert.ok(continued.includes("Continue the unfinished task below."), "The new session gets the continuation note.");
  assert.ok(continued.includes("tool Read a file (completed)"), "The new session gets the completed tool step.");
}

async function runsAgain(agentId: string, text: string, message: string) {
  const step = await send(agentId, text);
  assert.equal(step.status, "completed", `${message}: ${step.error ?? ""}`);
  assert.deepEqual(
    step.prompts.map(({ refused }) => refused),
    [true, false],
    "The message ran two times: refused on the old session, then answered.",
  );
  assert.notEqual(step.prompts[0]?.sessionId, step.prompts[1]?.sessionId, "It ran on a new session.");
}

async function failsThenRecovers(
  agentId: string,
  refusal: { text: string; failure: string; error: string; shows: string; nextText: string },
): Promise<Step> {
  const failed = await send(agentId, refusal.text);
  assert.equal(failed.status, "failed", refusal.failure);
  assert.equal(failed.error, refusal.error, refusal.shows);
  const next = await send(agentId, refusal.nextText);
  assert.equal(next.status, "completed", `The next message answers: ${next.error ?? ""}`);
  assert.notEqual(next.prompts[0]?.sessionId, failed.prompts[0]?.sessionId, "The next message runs on a new session.");
  return next;
}

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Refused history",
      description: "Checks a Gemini session whose history Google refuses.",
      avatarSeed: "refused-history",
      avatarHue: null,
      provider: "antigravity",
      model: "gemini-flash",
      initialMessage: "Remember the word PELICAN.",
    }),
  );
  await waitFor("the first turn", () => isIdle(agents, agent.id));
  const first = prompts()[0]?.sessionId;
  assert.ok(first, "The first turn ran on a session.");

  const before = await send(agent.id, "POISON this session.");
  assert.equal(before.status, "completed", `A refusal before any work runs again and answers: ${before.error ?? ""}`);
  assert.deepEqual(
    before.prompts.map(({ refused }) => refused),
    [true, false],
    "The message ran two times: refused on the first session, then answered.",
  );
  assert.equal(before.prompts[0]?.sessionId, first, "The refusal came on the first session.");
  const second = before.prompts[1]?.sessionId;
  assert.ok(second && second !== first, "The message ran again on a new session.");

  const after = await send(agent.id, "POISON with a TOOL step.");
  assert.equal(
    after.status,
    "completed",
    `A refusal after a tool step continues in a new session: ${after.error ?? ""}`,
  );
  assert.deepEqual(
    after.prompts.map(({ refused, tool }) => ({ refused, tool })),
    [
      { refused: true, tool: true },
      { refused: false, tool: false },
    ],
    "The tool step ran one time, then the request continued.",
  );
  assert.equal(after.prompts[0]?.sessionId, second, "The refusal came on the current session.");
  const next = after.prompts[1]?.sessionId;
  assert.ok(next && next !== first && next !== second, "It continued on a new session.");
  const handoff = sessionText(next);
  assert.ok(handoff.includes("Continue the unfinished task below."), "The new session gets the continuation note.");
  assert.ok(handoff.includes("PELICAN"), "The new session gets the conversation so far.");

  const chatty = await send(agent.id, "POISON after a CHATTY answer.");
  assert.equal(
    chatty.status,
    "completed",
    `A refusal after answer text continues in a new session: ${chatty.error ?? ""}`,
  );
  assert.deepEqual(
    chatty.prompts.map(({ refused, tool }) => ({ refused, tool })),
    [
      { refused: true, tool: false },
      { refused: false, tool: false },
    ],
    "The refused answer ran one time, then the request continued.",
  );
  const chattyNext = chatty.prompts[1]?.sessionId;
  assert.equal(chatty.prompts[0]?.sessionId, next, "The refusal came on the current session.");
  assert.ok(chattyNext && ![first, second, next].includes(chattyNext), "It continued on a new session.");
  const chattyHandoff = sessionText(chattyNext);
  assert.ok(
    chattyHandoff.includes("Continue the unfinished task below."),
    "The new session gets the continuation note.",
  );

  const recovered = await send(agent.id, "Are you there?");
  assert.equal(recovered.status, "completed", `The next message answers: ${recovered.error ?? ""}`);
  assert.equal(recovered.prompts[0]?.sessionId, chattyNext, "The next message stays on the continued session.");

  const oversized = await send(agent.id, "OVERSIZE this session.");
  assert.equal(oversized.status, "completed", `A too large chat runs again and answers: ${oversized.error ?? ""}`);
  assert.deepEqual(
    oversized.prompts.map(({ refused }) => refused),
    [true, false],
    "The message ran two times: refused on the old session, then answered.",
  );
  assert.equal(oversized.prompts[0]?.sessionId, chattyNext, "The refusal came on the old session.");
  const fresh = oversized.prompts[1]?.sessionId;
  assert.ok(fresh && fresh !== chattyNext, "The message ran again on a new session.");

  const oversizedTool = await send(agent.id, "OVERSIZE with a TOOL step.");
  assertContinuedAfterTool(oversizedTool, "A too large chat");

  const handedOff = await send(agent.id, "Are you back?");
  assert.equal(handedOff.status, "completed", `The message after the too large chat answers: ${handedOff.error ?? ""}`);

  await runsAgain(
    agent.id,
    "Inline BUDGET over the limit.",
    "A chat over the inline media budget runs again and answers",
  );

  const budgetTool = await send(agent.id, "Inline BUDGET over the limit with a TOOL step.");
  assertContinuedAfterTool(budgetTool, "A chat over the inline media budget");
  const afterBudget = await send(agent.id, "Are you with me again?");
  assert.equal(afterBudget.status, "completed", `The next message answers: ${afterBudget.error ?? ""}`);
  assert.notEqual(
    afterBudget.prompts[0]?.sessionId,
    budgetTool.prompts[0]?.sessionId,
    "The next message runs on a new session.",
  );

  await runsAgain(agent.id, "MEDIA in this session.", "A refused file in the history runs again and answers");

  const mediaTool = await send(agent.id, "MEDIA with a TOOL step.");
  assert.equal(
    mediaTool.status,
    "completed",
    `A refused file after a tool step continues in a new session: ${mediaTool.error ?? ""}`,
  );
  assert.deepEqual(
    mediaTool.prompts.map(({ refused, tool }) => ({ refused, tool })),
    [
      { refused: true, tool: true },
      { refused: false, tool: false },
    ],
    "The tool step ran one time, then the request continued.",
  );
  assert.notEqual(mediaTool.prompts[0]?.sessionId, mediaTool.prompts[1]?.sessionId, "It continued on a new session.");
  const mediaContinued = sessionText(mediaTool.prompts[1]?.sessionId);
  assert.ok(mediaContinued.includes("Continue the unfinished task below."), "The new session gets the work so far.");
  assert.ok(mediaContinued.includes('- "/work/broken.png"'), "The new session gets the name of the refused file.");
  assert.ok(mediaContinued.includes("PELICAN"), "The new session gets the conversation so far.");

  const shattered = await send(agent.id, "Read the SHATTERED document.");
  assert.equal(shattered.status, "failed", "A second refusal of the same request fails it.");
  assert.equal(shattered.prompts.length, 2, "The request continued one time only.");
  assert.equal(
    shattered.error,
    sourceText("error.provider.mediaUnreadable", { provider: agentProviderName("antigravity") }),
    "The message shows the unreadable-file text, which tells to select a different model.",
  );
  const shatteredContinued = sessionText(shattered.prompts[1]?.sessionId);
  assert.ok(shatteredContinued.includes('- "/work/shattered.docx"'), "The new session gets the refused document.");
  assert.ok(!shatteredContinued.includes('- "/work/broken.png"'), "A completed message forgets the earlier file.");
  const afterShattered = await send(agent.id, "Are you here?");
  assert.equal(afterShattered.status, "completed", `The next message answers: ${afterShattered.error ?? ""}`);
  assert.notEqual(
    afterShattered.prompts[0]?.sessionId,
    shattered.prompts[1]?.sessionId,
    "The next message runs on a new session.",
  );
  assert.ok(
    sessionText(afterShattered.prompts[0]?.sessionId).includes('- "/work/shattered.docx"'),
    "The next message also names the refused document.",
  );
  const settled = await send(agent.id, "And now?");
  assert.equal(settled.status, "completed", `A later message answers: ${settled.error ?? ""}`);
  assert.ok(
    !prompts().at(-1)?.text.includes("/work/shattered.docx"),
    "A message after an answer does not name the refused document.",
  );

  const pictureTool = await send(agent.id, "PICTURE with a TOOL step.");
  assert.equal(
    pictureTool.status,
    "completed",
    `A refused image after a tool step continues in a new session: ${pictureTool.error ?? ""}`,
  );
  assert.deepEqual(
    pictureTool.prompts.map(({ refused, tool }) => ({ refused, tool })),
    [
      { refused: true, tool: true },
      { refused: false, tool: false },
    ],
    "The tool step ran one time, then the request continued.",
  );
  assert.ok(
    sessionText(pictureTool.prompts[1]?.sessionId).includes('- "/work/broken.png"'),
    "The new session gets the name of the refused image.",
  );

  await runsAgain(
    agent.id,
    "SIGNATURE lost in this session.",
    "A history with an unsigned tool call runs again and answers",
  );

  const signatureTool = await send(agent.id, "SIGNATURE lost with a TOOL step.");
  assertContinuedAfterTool(signatureTool, "An unsigned tool call");

  await runsAgain(
    agent.id,
    "UNSIGNED thinking in this session.",
    "A history with an unsigned thinking block runs again and answers",
  );

  await runsAgain(
    agent.id,
    "MODIFIED thinking in this session.",
    "A history with a changed thinking block runs again and answers",
  );

  await failsThenRecovers(agent.id, {
    text: "MODIFIED thinking with a TOOL step.",
    failure: "A changed thinking block after a tool step fails the message.",
    error: sourceText("error.provider.antigravityHistoryUnreadable"),
    shows: "The message shows the unreadable-history text.",
    nextText: "Are you still here?",
  });

  await runsAgain(
    agent.id,
    "UNENCODABLE text in this session.",
    "A history that Gemini cannot encode runs again and answers",
  );

  await failsThenRecovers(agent.id, {
    text: "UNENCODABLE text with a TOOL step.",
    failure: "An encoding failure after a tool step fails the message.",
    error: sourceText("error.provider.antigravityHistoryUnreadable"),
    shows: "The message shows the unreadable-history text.",
    nextText: "Are you still there?",
  });

  const hooked = await send(agent.id, "HOOKS BROKEN on this computer.");
  assert.equal(hooked.status, "failed", "An encoding failure that a new session also gets fails the message.");
  assert.equal(
    hooked.error,
    sourceText("error.provider.antigravityStoppedInNewSession"),
    "The message says that Gemini stopped also in a new session.",
  );
  assert.deepEqual(
    hooked.prompts.map(({ refused }) => refused),
    [true, true],
    "The message ran two times: refused on the old session, then refused on a new session.",
  );
  assert.notEqual(hooked.prompts[0]?.sessionId, hooked.prompts[1]?.sessionId, "The second try ran on a new session.");
  const afterHooks = await send(agent.id, "HOOKS FIXED. Are you back?");
  assert.equal(afterHooks.status, "completed", `The next message answers: ${afterHooks.error ?? ""}`);
  assert.deepEqual(
    afterHooks.prompts.map(({ sessionId }) => sessionId),
    [hooked.prompts[1]?.sessionId],
    "The next message runs one time, on the new session that OpenBot kept.",
  );

  const groupStart = prompts().length;
  const grouped: string[] = [];
  for (const text of ["HOLD this turn.", "CORRUPT text in this message.", "A healthy message."]) {
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text }));
    const id = receipt.deliveries[0]?.id;
    assert.ok(id, `${text}: the message has a delivery`);
    grouped.push(id);
    if (grouped.length === 1) await waitFor("the held turn", () => prompts().length > groupStart);
  }
  await writeFile(`${logPath}.release`, "");
  await waitFor("the grouped messages", () => isIdle(agents, agent.id));
  const groupPrompts = prompts()
    .slice(groupStart + 1)
    .map(({ sessionId, refused }) => ({ sessionId, refused }));
  const [, corruptMessage, healthyMessage] = grouped.map((id) => mailbox.getDelivery(id)?.delivery);
  report.grouped = {
    prompts: groupPrompts,
    corrupt: { status: corruptMessage?.status, error: corruptMessage?.error },
    healthy: { status: healthyMessage?.status, error: healthyMessage?.error },
  };
  assert.deepEqual(
    groupPrompts.map(({ refused }) => refused),
    [true, true, true, false],
    "Both messages ran together two times, then each one ran alone.",
  );
  assert.equal(corruptMessage?.status, "failed", "The message that Gemini cannot encode fails.");
  assert.equal(
    corruptMessage?.error,
    sourceText("error.provider.antigravityStoppedInNewSession"),
    "The failed message says that Gemini stopped also in a new session.",
  );
  assert.equal(healthyMessage?.status, "completed", "The other message answers.");
  assert.equal(
    new Set(groupPrompts.map(({ sessionId }) => sessionId)).size,
    4,
    "Each try ran on its own session, so the failed message does not damage the other one.",
  );

  await runsAgain(
    agent.id,
    "UNLINKED schema result in this session.",
    "A tool result that Gemini reads as a file link runs again and answers",
  );

  await failsThenRecovers(agent.id, {
    text: "UNLINKED schema result with a TOOL step.",
    failure: "A refused tool result after a tool step fails the message.",
    error: sourceText("error.provider.antigravityHistoryUnreadable"),
    shows: "The message shows the unreadable-history text.",
    nextText: "Are you still with me?",
  });
  await runsAgain(
    agent.id,
    "DUPLICATE tool result in this session.",
    "A history with two results for one tool call runs again and answers",
  );

  const duplicateTool = await send(agent.id, "DUPLICATE tool result with a TOOL step.");
  assertContinuedAfterTool(duplicateTool, "A duplicate tool result");
  assert.ok(
    sessionText(duplicateTool.prompts[1]?.sessionId).includes("PELICAN"),
    "The new session gets the conversation so far.",
  );
  const repeated = await send(agent.id, "Read the REPEATED result.");
  assert.equal(repeated.status, "failed", "A second duplicate tool result for the same request fails it.");
  assert.deepEqual(
    repeated.prompts.map(({ refused, tool }) => ({ refused, tool })),
    [
      { refused: true, tool: true },
      { refused: true, tool: true },
    ],
    "The request continued one time only.",
  );
  assert.equal(
    repeated.error,
    sourceText("error.provider.duplicateToolResult", { provider: agentProviderName("antigravity") }),
    "The message shows the duplicate-tool-result text.",
  );
  const afterRepeated = await send(agent.id, "Are you with me after that?");
  assert.equal(afterRepeated.status, "completed", `The next message answers: ${afterRepeated.error ?? ""}`);
  assert.notEqual(
    afterRepeated.prompts[0]?.sessionId,
    repeated.prompts[1]?.sessionId,
    "The next message runs on a new session.",
  );

  const unspacedText = sourceText("error.provider.incompleteToolCall", { provider: agentProviderName("antigravity") });
  const unspaced = await send(agent.id, "COBALT tool call without its namespace.");
  assertContinuedAfterTool(unspaced, "A tool call without its namespace");
  const unspacedAgain = await send(agent.id, "Make the UNSPACED call.");
  assert.equal(unspacedAgain.status, "failed", "A second call without its namespace for the same request fails it.");
  assert.equal(unspacedAgain.prompts.length, 2, "The request continued one time only.");
  assert.equal(unspacedAgain.error, unspacedText, "The message shows the incomplete-tool-call text.");
  const afterUnspaced = await send(agent.id, "Are you with me after that call?");
  assert.equal(afterUnspaced.status, "completed", `The next message answers: ${afterUnspaced.error ?? ""}`);
  assert.notEqual(
    afterUnspaced.prompts[0]?.sessionId,
    unspacedAgain.prompts[1]?.sessionId,
    "The next message runs on a new session.",
  );

  for (const attempt of ["first", "second"]) {
    const counted = await send(agent.id, `IMAGES with a TOOL step, ${attempt} request.`);
    assert.equal(
      counted.status,
      "completed",
      `An image-count refusal after a tool step continues in a new session: ${counted.error ?? ""}`,
    );
    assert.deepEqual(
      counted.prompts.map(({ refused, tool }) => ({ refused, tool })),
      [
        { refused: true, tool: true },
        { refused: false, tool: false },
      ],
      "The tool step ran one time, then the request continued.",
    );
    assert.notEqual(counted.prompts[0]?.sessionId, counted.prompts[1]?.sessionId, "It continued on a new session.");
    const continued = sessionText(counted.prompts[1]?.sessionId);
    assert.ok(continued.includes("Continue the unfinished task below."), "The new session gets the continuation note.");
    assert.ok(continued.includes("PELICAN"), "The new session gets the conversation so far.");
  }

  const viewer = await runCauseEffect(
    agents.createAgent({
      name: "Picture reader",
      description: "Checks damaged pictures.",
      avatarSeed: "refused-history",
      avatarHue: null,
      provider: "antigravity",
      model: "gemini-flash",
      initialMessage: "Hello.",
    }),
  );
  await waitFor("the picture agent", () => isIdle(agents, viewer.id));

  const routine = agents.createRoutine({
    agentId: viewer.id,
    name: "Delta",
    instruction: "Process the TUNGSTEN delta.",
    active: false,
    timezone: "UTC",
    schedule: { kind: "daily", time: "21:00" },
  });
  const beforeRoutine = prompts().length;
  await runCauseEffect(agents.testRoutine({ agentId: viewer.id, routineId: routine.id }));
  const routineRuns = () =>
    database.connection
      .prepare("SELECT status, error FROM projection_routine_runs")
      .all()
      .map((run) => ({ status: String(run.status), error: run.error }));
  await waitFor("the routine run", () =>
    routineRuns().some(({ status }) => ["succeeded", "failed", "cancelled"].includes(status)),
  );
  assert.deepEqual(
    routineRuns(),
    [{ status: "succeeded", error: null }],
    "A routine run continues after a tool call without its namespace.",
  );
  assert.deepEqual(
    prompts()
      .slice(beforeRoutine)
      .map(({ refused, tool }) => ({ refused, tool })),
    [
      { refused: true, tool: true },
      { refused: false, tool: false },
    ],
    "The tool step of the routine ran one time, then the run continued.",
  );
  await waitFor("the end of the routine", () => isIdle(agents, viewer.id));

  await runCauseEffect(
    agents.updateAgent({
      agentId: viewer.id,
      backupModels: { automatic: true, order: [{ provider: "antigravity", model: "gemini-pro" }] },
    }),
  );
  const mixed = await send(viewer.id, "Look at these pictures.", ["DAMAGED", "GOOD"]);
  assert.equal(mixed.status, "completed", `A damaged picture does not fail the message: ${mixed.error ?? ""}`);
  assert.deepEqual(
    mixed.prompts.map(({ pictures }) => pictures),
    [1],
    "Only the good picture goes to the model.",
  );
  const mixedText = prompts().at(-1)?.text ?? "";
  assert.match(mixedText, /DAMAGED\.jpg" is not included: its file is damaged or incomplete/u);
  assert.ok(!mixedText.includes('GOOD.jpg" is not included'), "The good picture has no note.");

  const short = await send(viewer.id, "Look at this picture.", ["SHORT"]);
  assert.equal(short.status, "failed", "A picture that Gemini refuses fails the message.");
  assert.equal(
    short.error,
    sourceText("error.provider.imageUnreadable", { provider: agentProviderName("antigravity") }),
    "The message shows the unreadable-image text.",
  );
  assert.equal(short.prompts.length, 1, "The refused picture goes out one time only.");
  assert.equal(store.get(viewer.id)?.model, "gemini-flash", "The refusal does not start the backup model.");
  const afterShort = await send(viewer.id, "Are you there without the picture?");
  assert.equal(afterShort.status, "completed", `The next message answers: ${afterShort.error ?? ""}`);
  assert.deepEqual(
    afterShort.prompts.map(({ pictures }) => pictures),
    [0],
    "The next message does not send the refused picture again.",
  );

  const stubborn = await send(agent.id, "STUBBORN IMAGES with a TOOL step.");
  assert.equal(stubborn.status, "failed", "A second image-count refusal of the same request fails it.");
  assert.equal(stubborn.prompts.length, 2, "The request continued one time only.");
  assert.notEqual(stubborn.prompts[0]?.sessionId, stubborn.prompts[1]?.sessionId, "It continued on a new session.");
  assert.equal(
    stubborn.error,
    sourceText("error.provider.imageCountLimitRepeated"),
    "The request shows the repeated image-count text.",
  );

  const heavy = await send(agent.id, "HEAVY images that stay over the budget.");
  assert.equal(heavy.status, "failed", "A second inline media budget refusal of the same request fails it.");
  assert.equal(heavy.prompts.length, 2, "The request ran again one time only.");
  assert.notEqual(heavy.prompts[0]?.sessionId, heavy.prompts[1]?.sessionId, "It ran again on a new session.");
  assert.equal(
    heavy.error,
    sourceText("error.provider.requestTooLarge", { provider: agentProviderName("antigravity") }),
    "The request shows the too-large-chat text.",
  );

  const granite = await send(agent.id, "GRANITE request with a tool step.");
  assert.equal(granite.status, "failed", "A second Gemini refusal of the same request fails it.");
  assert.deepEqual(
    granite.prompts.map(({ refused, tool }) => ({ refused, tool })),
    [
      { refused: true, tool: true },
      { refused: true, tool: false },
    ],
    "The request continued one time only, and its tool step ran one time.",
  );
  assert.notEqual(granite.prompts[0]?.sessionId, granite.prompts[1]?.sessionId, "It continued on a new session.");
  assert.equal(
    granite.error,
    sourceText("error.provider.antigravitySessionRejected"),
    "The request shows the refused-request text.",
  );

  const marble = await send(agent.id, "MARBLE images that stay over the budget after a tool step.");
  assert.equal(marble.status, "failed", "A second too-large refusal after a tool step fails the request.");
  assert.deepEqual(
    marble.prompts.map(({ refused, tool }) => ({ refused, tool })),
    [
      { refused: true, tool: true },
      { refused: true, tool: false },
    ],
    "The request continued one time only, and its tool step ran one time.",
  );
  assert.notEqual(marble.prompts[0]?.sessionId, marble.prompts[1]?.sessionId, "It continued on a new session.");
  assert.equal(
    marble.error,
    sourceText("error.provider.requestTooLarge", { provider: agentProviderName("antigravity") }),
    "The request shows the too-large-chat text.",
  );
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
