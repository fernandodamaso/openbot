import { existsSync } from "node:fs";
import { join } from "node:path";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { type AcpPeer, logEntry, serveFakeAcpAgent } from "../acp-agent";

const MODEL = "opencode/big-pickle";
const RELEASE = process.env.FAKE_RELEASE ?? "";
const CHILD_MS = 5_000;
const VERSION = process.env.FAKE_VERSION ?? "";
const SENDS_OWN_TURNS = process.env.FAKE_SENDS_OWN_TURNS === "1";
const OWN_TURN_MS = 3_000;
const OWN_COMMAND_MS = Number(process.env.FAKE_OWN_COMMAND_MS ?? OWN_TURN_MS);
const HANG_LOAD = process.env.FAKE_HANG_LOAD === "1";
const HANG_RESUME = process.env.FAKE_HANG_RESUME === "1";
const ROUTINE_TASK = process.env.FAKE_ROUTINE_TASK ?? "";
const REPLY_DELAY_MS = Number(process.env.FAKE_REPLY_DELAY_MS ?? 0);
const CHILD_METHOD = "opencode/session/child_update";
const CROWD = 30;
const CROWD_ENDED = 27;
const NL = "\n";

if (process.argv.includes("--version")) {
  process.stdout.write(`${VERSION}${NL}`);
  process.exit(0);
}

interface Session {
  id: string;
  cwd: string;
  history: SessionUpdate[];
  updatedAt: number;
  pending: 0 | 1 | 2 | 3 | 4;
  prompts: number;
  followsChildren: boolean;
  tagged: boolean;
  loaded: boolean;
  listens: boolean;
  ownTurns: number;
  runs: boolean;
  hidesTurn: boolean;
}

interface OwnChild {
  parent: Session;
  depth: number;
}

const ownChildren = new Map<string, OwnChild>();
const sessions = new Map<string, Session>();
let clock = Date.parse("2026-10-27T12:00:00.000Z");

function touch(session: Session): void {
  clock += 1_000;
  session.updatedAt = clock;
}

function text(messageId: string, value: string) {
  return {
    sessionUpdate: "agent_message_chunk",
    messageId,
    content: { type: "text", text: value },
  } satisfies SessionUpdate;
}

const ANSWER = ["", "The background task", "The background task finished: DONE."] as const;
const TAGGED_ANSWER = [
  "<think>The",
  "<think>The task",
  "<think>The task is done.</think>The background task finished: DONE.",
] as const;

function tool(toolCallId: string, status: "in_progress" | "completed", rawOutput?: unknown): SessionUpdate[] {
  return [
    { sessionUpdate: "tool_call", toolCallId, title: "bash", kind: "execute", status: "pending", rawInput: {} },
    { sessionUpdate: "tool_call_update", toolCallId, status, ...(rawOutput === undefined ? {} : { rawOutput }) },
  ];
}

type ChildStatus = "created" | "completed" | "interrupted";
type ChildFields = { type: "status"; status: ChildStatus } | { type: "update"; update: SessionUpdate };

function childUpdate(session: Session, childSessionId: string, fields: ChildFields, depth = 1): void {
  if (!session.followsChildren) return;
  const params = {
    rootSessionId: session.id,
    childSessionId,
    parentSessionId: depth > 1 ? childSessionId.slice(0, -"_nested".length) : session.id,
    depth,
    title: "Index the repository",
    ...fields,
  };
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", method: CHILD_METHOD, params })}${NL}`);
}

function childStatus(session: Session, childSessionId: string, status: ChildStatus, depth = 1): void {
  childUpdate(session, childSessionId, { type: "status", status }, depth);
}

function startOwnChild(session: Session, childId: string, depth = 1): void {
  ownChildren.set(childId, { parent: session, depth });
  childStatus(session, childId, "created", depth);
}

async function ownSubagentTurn(peer: AcpPeer, session: Session, name: string, busy: boolean): Promise<void> {
  await new Promise((next) => setTimeout(next, OWN_TURN_MS));
  session.runs = busy;
  send(peer, session, [text(`${name}_note`, "The subagent still works."), ...tool(`${name}_look`, "completed")]);
  if (busy) send(peer, session, tool(`${name}_open`, "in_progress"));
  logEntry({ event: "own-turn", session: session.id });
}

async function endAfterCommand(peer: AcpPeer, session: Session, childId: string): Promise<void> {
  startOwnChild(session, childId);
  while (!existsSync(join(RELEASE, session.id))) await new Promise((next) => setTimeout(next, 100));
  if (!ownChildren.has(childId)) return;
  if (!session.listens) {
    logEntry({ event: "child-approval-lost", session: session.id });
    return;
  }
  if (!(await allowed(peer, session, `${childId}:command`))) return;
  childAnswer(session, childId, "Indexed every file.");
  childStatus(session, childId, "completed");
  ownChildren.delete(childId);
  await sendOwnTurn(peer, session, `${childId}_report`, "");
}

function childAnswer(session: Session, childSessionId: string, answer: string): void {
  childUpdate(session, childSessionId, { type: "update", update: text("child_answer", answer) });
}

function childResult(session: Session, childSessionId: string, status: "completed" | "failed"): void {
  const toolCallId = `${childSessionId}:result_${status}`;
  const call = { sessionUpdate: "tool_call", toolCallId, title: "structured_output", status: "pending" } as const;
  childUpdate(session, childSessionId, { type: "update", update: { ...call, name: "structured_output" } });
  childUpdate(session, childSessionId, {
    type: "update",
    update: { sessionUpdate: "tool_call_update", toolCallId, status },
  });
}

function send(peer: AcpPeer, session: Session, updates: SessionUpdate[]): void {
  for (const update of updates) {
    session.history.push(update);
    peer.update(session.id, update);
  }
}

function startCrowd(peer: AcpPeer, session: Session, turn: string, ended: number): void {
  const childOf = (index: number) => `${session.id}_crowd_${turn}_${index}`;
  for (let index = 1; index <= CROWD; index++) {
    const childId = childOf(index);
    const toolCallId = `${childId}_subagent`;
    const call = { toolCallId, title: "subagent", kind: "other" } as const;
    childStatus(session, childId, "created");
    send(peer, session, [
      { sessionUpdate: "tool_call", ...call, status: "in_progress" },
      {
        sessionUpdate: "tool_call_update",
        toolCallId,
        status: "completed",
        rawOutput: { output: "Started.", metadata: { status: "running", sessionID: childId } },
      },
    ]);
  }
  for (let index = 1; index <= ended; index++) {
    childAnswer(session, childOf(index), "Indexed every file.");
    childStatus(session, childOf(index), "completed");
  }
}

async function allowed(peer: AcpPeer, session: Session, toolCallId: string): Promise<boolean> {
  logEntry({ event: "asked", session: session.id, toolCallId });
  const answer = await peer.ask("session/request_permission", {
    sessionId: session.id,
    toolCall: { toolCallId, title: "bash", kind: "execute", status: "pending", rawInput: { command: "echo done" } },
    options: [
      { optionId: "once", kind: "allow_once", name: "Allow once" },
      { optionId: "reject", kind: "reject_once", name: "Reject" },
    ],
  });
  const accepted = JSON.stringify(answer ?? null).includes('"once"');
  logEntry({ event: accepted ? "allowed" : "refused", session: session.id, toolCallId });
  return accepted;
}

async function runOwnTurn(peer: AcpPeer, session: Session, name: string, prompt: string): Promise<void> {
  await new Promise((next) => setTimeout(next, OWN_TURN_MS));
  session.runs = true;
  await sendOwnTurn(peer, session, name, prompt);
  session.runs = false;
}

async function sendOwnTurn(peer: AcpPeer, session: Session, name: string, prompt: string): Promise<void> {
  session.ownTurns += 1;
  const run = session.ownTurns;
  const toolCallId = `${name}_check`;
  const started = tool(toolCallId, "in_progress");
  if (!session.listens) {
    session.history.push(...started);
    touch(session);
    logEntry({ event: "approval-lost", session: session.id });
    return;
  }
  send(peer, session, [text(`${name}_note`, "Checking its file."), ...started]);
  touch(session);
  if (prompt.includes("long")) {
    logEntry({ event: "running", session: session.id });
    await new Promise((next) => setTimeout(next, OWN_COMMAND_MS));
    if (run !== session.ownTurns) return;
  }
  const accepted = await allowed(peer, session, toolCallId);
  if (run !== session.ownTurns) return;
  send(peer, session, [{ sessionUpdate: "tool_call_update", toolCallId, status: accepted ? "completed" : "failed" }]);
  if (!accepted) send(peer, session, tool(`${name}_parallel`, "completed"));
  if (!accepted || prompt.includes("refused model")) return;
  if (REPLY_DELAY_MS > 0) await new Promise((next) => setTimeout(next, REPLY_DELAY_MS));
  send(peer, session, [text(`${name}_answer`, "The background task finished: DONE.")]);
  touch(session);
}

function advance(session: Session): void {
  if (session.tagged && session.pending >= 3 && !session.loaded) return;
  session.loaded = false;
  if (session.pending === 1) {
    session.history.push(
      {
        sessionUpdate: "agent_thought_chunk",
        messageId: "msg_bg_1:reasoning:0",
        content: { type: "text", text: "The subagent is done." },
      },
      text("msg_bg_1", "Checking its file."),
      ...tool("tool_bg_check", "in_progress"),
    );
    session.pending = 2;
    touch(session);
    logEntry({ event: "background-started", session: session.id });
    return;
  }
  if (session.pending === 2 && RELEASE && existsSync(join(RELEASE, session.id))) {
    session.history.push(
      { sessionUpdate: "tool_call_update", toolCallId: "tool_bg_check", status: "completed" },
      text("msg_bg_2", (session.tagged ? TAGGED_ANSWER : ANSWER)[0]),
    );
    session.pending = 3;
    touch(session);
    return;
  }
  if (session.pending === 3 || session.pending === 4) {
    const answer = session.history.findLast(
      (update) => update.sessionUpdate === "agent_message_chunk" && update.messageId === "msg_bg_2",
    );
    if (answer?.sessionUpdate === "agent_message_chunk")
      answer.content = {
        type: "text",
        text: (session.tagged ? TAGGED_ANSWER : ANSWER)[session.pending === 3 ? 1 : 2],
      };
    touch(session);
    if (session.pending === 4) logEntry({ event: "background-ended", session: session.id });
    session.pending = session.pending === 3 ? 4 : 0;
  }
}

let count = 0;
serveFakeAcpAgent({
  initialize: (request, peer) =>
    peer.reply(request, {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: { close: {}, list: {}, resume: {} },
      },
      authMethods: [],
      ...(VERSION ? { agentInfo: { name: "OpenCode", version: VERSION } } : {}),
    }),
  "session/new": (request, peer) => {
    count += 1;
    const session: Session = {
      id: `ses_${process.pid}_${count}`,
      cwd: request.params.cwd ?? "",
      history: [],
      updatedAt: 0,
      pending: 0,
      prompts: 0,
      followsChildren: true,
      tagged: false,
      loaded: false,
      listens: true,
      ownTurns: 0,
      runs: false,
      hidesTurn: false,
    };
    touch(session);
    sessions.set(session.id, session);
    peer.reply(request, {
      sessionId: session.id,
      models: { availableModels: [{ modelId: MODEL, name: "Big Pickle" }], currentModelId: MODEL },
    });
  },
  "session/list": (request, peer) => {
    for (const session of sessions.values()) advance(session);
    const listed = [...sessions.values()]
      .filter((session) => session.cwd === request.params.cwd)
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .map((session) => ({
        sessionId: session.id,
        cwd: session.cwd,
        title: "Session",
        updatedAt: new Date(session.updatedAt).toISOString(),
      }));
    peer.reply(request, { sessions: listed });
  },
  "session/load": (request, peer) => {
    const session = sessions.get(request.params.sessionId ?? "");
    if (!session) {
      peer.fail(request, { code: -32002, message: "Resource not found" });
      return;
    }
    if (HANG_LOAD) {
      logEntry({ event: "load-held", session: session.id });
      return;
    }
    logEntry({ event: "load", session: session.id });
    session.loaded = true;
    session.listens = false;
    session.followsChildren = false;
    for (const update of session.history) peer.update(session.id, update);
    peer.reply(request, {});
  },
  "session/close": (request, peer) => {
    const closedId = request.params.sessionId ?? "";
    const child = ownChildren.get(closedId);
    if (child) {
      ownChildren.delete(closedId);
      logEntry({ event: `child-closed-${child.depth}`, session: child.parent.id });
      childStatus(child.parent, closedId, "interrupted", child.depth);
    }
    const session = sessions.get(closedId);
    if (session) {
      session.listens = false;
      session.ownTurns += 1;
      session.runs = false;
      logEntry({ event: "closed", session: session.id });
    }
    peer.reply(request, {});
  },
  "_session/steering": (request, peer) => {
    if (sessions.get(request.params.sessionId ?? "")?.hidesTurn)
      peer.fail(request, { code: -32603, message: "Internal error" });
    else if (sessions.get(request.params.sessionId ?? "")?.runs)
      peer.fail(request, {
        code: -32602,
        message: "Invalid params: image content has no data or uri",
        data: { field: "prompt" },
      });
    else peer.reply(request, { outcome: "promptRequired", reason: "noRunningTurn" });
  },
  "session/resume": (request, peer) => {
    logEntry({ event: HANG_RESUME ? "resume-held" : "resume", session: request.params.sessionId ?? "" });
    if (!HANG_RESUME) peer.reply(request, {});
  },
  "session/prompt": (request, peer) => {
    const session = sessions.get(request.params.sessionId ?? "");
    if (!session) {
      peer.fail(request, { code: -32002, message: "Resource not found" });
      return;
    }
    session.prompts += 1;
    session.listens = true;
    logEntry({ event: "prompt", session: session.id });
    const turn = `msg_${session.prompts}`;
    const sent = request.params.prompt?.map((part) => part.text ?? "").join("") ?? "";
    const prompt = ROUTINE_TASK === "" ? sent : sent.includes(ROUTINE_TASK) ? "background shell" : "ping";
    session.tagged = prompt.includes("tagged");
    session.hidesTurn = prompt.includes("unknown state");
    session.history.push({
      sessionUpdate: "user_message_chunk",
      messageId: `${turn}_user`,
      content: { type: "text", text: prompt },
    });
    if (prompt.includes("steps")) {
      send(peer, session, [
        text(`${turn}_a`, "I will check the file."),
        ...tool(`${turn}_tool`, "completed"),
        text(`${turn}_b`, "The file is fine."),
        text(`${turn}_c`, ""),
        text(`${turn}_c`, "Nothing to change."),
      ]);
    } else if (prompt.includes("crowd")) {
      startCrowd(peer, session, turn, prompt.includes("busy") ? 1 : CROWD_ENDED);
      send(peer, session, [text(`${turn}_a`, "I started them.")]);
    } else if (prompt.includes("child")) {
      const silent = prompt.includes("silent");
      const structured = prompt.includes("structured");
      const childId = `${session.id}_child_${turn}`;
      const earlyId = `${session.id}_early_${turn}`;
      send(peer, session, [text(`${turn}_a`, "Starting two subagents.")]);
      for (const id of [childId, earlyId]) {
        const toolCallId = `${id}_subagent`;
        send(peer, session, [
          {
            sessionUpdate: "tool_call",
            toolCallId,
            title: "subagent",
            kind: "other",
            status: "in_progress",
            rawInput: { description: "Index the repository", prompt: "Index every file.", agent: "explore" },
          },
        ]);
        if (id === childId) childStatus(session, id, "created");
      }
      for (const id of [earlyId, childId]) {
        send(peer, session, [
          {
            sessionUpdate: "tool_call_update",
            toolCallId: `${id}_subagent`,
            status: "completed",
            rawOutput: { output: "Started.", metadata: { status: "running", sessionID: id } },
          },
        ]);
      }
      childStatus(session, earlyId, "created");
      send(peer, session, [text(`${turn}_b`, "I started them.")]);
      setTimeout(() => {
        if (structured) for (const status of ["failed", "completed"] as const) childResult(session, childId, status);
        else childAnswer(session, childId, "Indexed every file.");
        if (silent || structured)
          for (const update of tool("child_plan", "completed"))
            childUpdate(session, childId, { type: "update", update });
        childStatus(session, childId, "completed");
        if (structured) childResult(session, earlyId, "failed");
        else if (!silent) childAnswer(session, earlyId, "Indexed every file.");
        childStatus(session, earlyId, "completed");
        logEntry({ event: "child-ended", session: session.id, sent: session.followsChildren });
        session.pending = 1;
      }, CHILD_MS);
    } else if (prompt.includes("image")) {
      const metadata = { path: "kite.png", model: "openai/gpt-image-1", jobID: `image_${turn}` };
      const toolCalls = [
        { tool: "glob", status: "completed", input: { pattern: "*.png" } },
        { tool: "generate_image", status: "completed", input: { prompt: "A red kite" }, metadata },
      ];
      const inExecute = prompt.includes("execute");
      send(peer, session, [
        text(`${turn}_a`, "Making the image."),
        {
          sessionUpdate: "tool_call",
          toolCallId: `${turn}_image`,
          title: inExecute ? "execute" : "generate_image",
          kind: "other",
          status: "pending",
          rawInput: { prompt: "A red kite" },
        },
        {
          sessionUpdate: "tool_call_update",
          toolCallId: `${turn}_image`,
          status: "completed",
          rawOutput: { metadata: inExecute ? { toolCalls, truncated: false } : metadata },
        },
        text(`${turn}_b`, "The image is on its way."),
      ]);
      if (SENDS_OWN_TURNS) void runOwnTurn(peer, session, `${turn}_own`, prompt);
      else session.pending = 1;
    } else if (prompt.includes("own subagent")) {
      const childId = `${session.id}_own_${turn}`;
      send(peer, session, [text(`${turn}_a`, "Starting a subagent.")]);
      if (prompt.includes("busy")) {
        startOwnChild(session, childId);
        startOwnChild(session, `${childId}_nested`, 2);
      } else void endAfterCommand(peer, session, childId);
      const toolCallId = `${childId}_subagent`;
      send(peer, session, [
        { sessionUpdate: "tool_call", toolCallId, title: "subagent", kind: "other", status: "in_progress" },
        {
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "completed",
          rawOutput: { output: "Started.", metadata: { status: "running", sessionID: childId } },
        },
        text(`${turn}_b`, "I started it."),
      ]);
      void ownSubagentTurn(peer, session, `${turn}_own`, prompt.includes("busy"));
    } else if (prompt.includes("background")) {
      const metadata = prompt.includes("shell")
        ? { status: "running", truncated: false, shellID: `shl_${turn}` }
        : { sessionID: `${session.id}_child_${turn}`, status: "running" };
      if (prompt.includes("sibling")) {
        const siblingId = `${session.id}_sibling_${turn}`;
        const toolCallId = `${siblingId}_subagent`;
        send(peer, session, [
          { sessionUpdate: "tool_call", toolCallId, title: "subagent", kind: "other", status: "in_progress" },
          {
            sessionUpdate: "tool_call_update",
            toolCallId,
            status: "completed",
            rawOutput: { output: "Started.", metadata: { status: "running", sessionID: siblingId } },
          },
        ]);
        childStatus(session, siblingId, "created");
      }
      send(peer, session, [
        text(`${turn}_a`, "Starting a background task."),
        ...tool(`${turn}_task`, "completed", { metadata }),
        text(`${turn}_b`, "I started it."),
      ]);
      if (SENDS_OWN_TURNS) void runOwnTurn(peer, session, `${turn}_own`, prompt);
      else session.pending = 1;
    } else {
      send(peer, session, [text(`${turn}_a`, "pong")]);
    }
    touch(session);
    peer.reply(request, { stopReason: "end_turn" });
  },
});
