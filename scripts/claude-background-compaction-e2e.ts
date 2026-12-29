import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { getHeapStatistics } from "node:v8";
import { AGENT_PROVIDERS, type AgentContextState, defaultProviderModel } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Fiber } from "effect";
import { build } from "esbuild";
import { getString, isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram } from "./provider-fakes/claude-program";
import { idleAgentBrowser as browser, waitForProvider as waitFor } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-background-compaction-e2e");
const LARGE_TRANSCRIPT_REPORT = join(OUT, "large-transcript.json");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-background-compaction-"));
const home = join(root, "home");
const claudeConfig = join(home, ".claude");
const projectsDir = join(claudeConfig, "projects", "stand-in");
const claudeExecutable = join(root, "claude");
const CLAUDE_MODEL = defaultProviderModel("claude");
const COPY_TOKENS = 40_000;
const THRESHOLD = 800_000;
const COMPACT_BUFFER = 33_000;
const CACHE_EXPIRY_DELAY_MS = 4_000;
const NODE_HEAP_FLAGS = ["--max-old-space-size=192", "--max-semi-space-size=16"];
const LARGE_TRANSCRIPT_FLAG = "--large-transcript";
const SCREENSHOTS = 150;
const SCREENSHOT_CHARACTERS = 1024 ** 2;

process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
process.env.CLAUDE_CONFIG_DIR = claudeConfig;
mkdirSync(projectsDir, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { claudeHistoryReader } = await import("../src/backend/claude-history");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const standIn = (logPath: string, releasePath: string, finishPath: string, failuresPath: string) =>
  claudeProgram({
    version: "2.1.329",
    body: `const resumed = option("--resume");
const sessionId = resumed ?? option("--session-id") ?? randomUUID();
const transcript = join(${JSON.stringify(projectsDir)}, sessionId + ".jsonl");
const tokensFile = join(${JSON.stringify(projectsDir)}, sessionId + ".tokens");
const log = (entry) =>
  fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ pid: process.pid, session: sessionId, ...entry }) + "\\n");
const lines = fs.existsSync(transcript)
  ? fs.readFileSync(transcript, "utf8").split("\\n").filter(Boolean).map((line) => JSON.parse(line))
  : [];
const copy = lines.some((entry) => entry.type === "custom-title" && entry.customTitle === "OpenBot (background compaction)");
let parentUuid = lines.filter((entry) => typeof entry.uuid === "string" && ["user", "assistant", "system"].includes(entry.type)).at(-1)?.uuid ?? null;
let contextTokens = fs.existsSync(tokensFile) ? Number(fs.readFileSync(tokensFile, "utf8")) : 0;
const setTokens = (value) => {
  contextTokens = value;
  fs.writeFileSync(tokensFile, String(value));
};
log({ event: "start", resumed: resumed !== null, copy });
process.on("exit", () => log({ event: "exit" }));
const save = (entry) => {
  fs.appendFileSync(transcript, JSON.stringify({ parentUuid, ...entry, sessionId, timestamp: new Date().toISOString(), isSidechain: false }) + "\\n");
  parentUuid = entry.uuid;
};
const frame = (message) => ({ ...message, parent_tool_use_id: null, session_id: sessionId });
const result = (message, text) =>
  write(frame({ type: "result", subtype: "success", is_error: false, result: text, uuid: randomUUID(),
    user_message_uuid: message.uuid, user_message_uuids: [message.uuid], terminal_reason: "completed",
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] }));
const compact = (message) => {
  log({ event: "compact", pre: contextTokens });
  write(frame({ type: "system", subtype: "status", status: "compacting", uuid: randomUUID() }));
  const boundary = randomUUID();
  const before = parentUuid;
  parentUuid = null;
  save({ type: "system", subtype: "compact_boundary", uuid: boundary, logicalParentUuid: before,
    compactMetadata: { trigger: "manual", preTokens: contextTokens } });
  save({ type: "user", uuid: randomUUID(), isCompactSummary: true, message: { role: "user",
    content: "This session is being continued from a previous conversation that ran out of context. Summary." } });
  fs.appendFileSync(transcript, "\\n");
  write(frame({ type: "system", subtype: "compact_boundary", uuid: boundary,
    compact_metadata: { trigger: "manual", pre_tokens: contextTokens, post_tokens: ${COPY_TOKENS} } }));
  setTokens(${COPY_TOKENS});
  write(frame({ type: "system", subtype: "status", status: null, compact_result: "success", uuid: randomUUID() }));
  result(message, "Compacted.");
};
const turn = (message) => {
  const text = typeof message.message.content === "string"
    ? message.message.content
    : message.message.content.filter((block) => block.type === "text").map((block) => block.text).join("\\n");
  if (text === "/compact") {
    if (!copy) {
      log({ event: "live-compact" });
      compact(message);
      return;
    }
    log({ event: "compact-wait" });
    const timer = setInterval(() => {
      if (!fs.existsSync(${JSON.stringify(releasePath)})) return;
      clearInterval(timer);
      const failures = fs.existsSync(${JSON.stringify(failuresPath)}) ? Number(fs.readFileSync(${JSON.stringify(failuresPath)}, "utf8")) : 0;
      if (failures === 0) return compact(message);
      fs.writeFileSync(${JSON.stringify(failuresPath)}, String(failures - 1));
      log({ event: "compact-failed" });
      write(frame({ type: "system", subtype: "status", status: null, compact_result: "failed", uuid: randomUUID() }));
      result(message, "Not compacted.");
    }, 20);
    return;
  }
  const tokens = Number(/TOKENS=(\\d+)/.exec(text)?.[1] ?? contextTokens);
  log({ event: "turn", prompt: text.slice(-80), uuid: message.uuid, tokens });
  if (tokens === 600000)
    fs.appendFileSync(transcript, JSON.stringify({ type: "file-history-snapshot", messageId: message.uuid,
      snapshot: { note: "文".repeat(24000) } }) + "\\r\\n");
  save({ type: "user", uuid: message.uuid, message: message.message });
  setTokens(tokens);
  const step = (type, message, parent) => {
    if (parent) parentUuid = parent;
    const uuid = randomUUID();
    save({ type, uuid, ...message });
    return uuid;
  };
  const says = (id, block, stopReason) => ({ message: { id, type: "message", role: "assistant",
    model: ${JSON.stringify(CLAUDE_MODEL)}, content: [block], stop_reason: stopReason } });
  const callTool = (id) => says("msg_calls", { type: "tool_use", id, name: "Read", input: {} }, "tool_use");
  const toolResult = (id) => ({ message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: id }] } });
  if (text.includes("SCREENSHOTS")) {
    for (let index = 0; index < ${SCREENSHOTS}; index += 1) {
      const id = "toolu_screenshot_" + index;
      const image = String(index).padStart(8, "0").repeat(${SCREENSHOT_CHARACTERS / 8});
      step("assistant", says("msg_" + id, { type: "tool_use", id, name: "Read", input: {} }, "tool_use"));
      step("user", { toolUseResult: { file: { base64: image } }, message: { role: "user", content: [
        { type: "tool_result", tool_use_id: id, content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: image } } ] } ] } });
    }
  }
  if (text.includes("PARALLEL")) {
    const first = step("assistant", callTool("toolu_1"));
    const second = step("assistant", callTool("toolu_2"));
    step("user", toolResult("toolu_1"), first);
    step("user", toolResult("toolu_2"), second);
  }
  if (text.includes("QUEUED"))
    step("attachment", { attachment: { type: "queued_command", prompt: "A message during the turn." } });
  if (text.includes("REWOUND")) {
    step("assistant", says("msg_rewound", { type: "text", text: "Rewound." }, "end_turn"));
    parentUuid = message.uuid;
  }
  const uuid = randomUUID();
  const reply = { id: "msg_" + uuid, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content: [{ type: "text", text: "Answer " + tokens + "." }], stop_reason: "end_turn",
    usage: { input_tokens: Math.max(1, tokens - 1001), cache_creation_input_tokens: 1000, output_tokens: 1,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1000 } } };
  save({ type: "assistant", uuid, message: reply });
  write(frame({ type: "assistant", uuid, message: reply, user_message_uuid: message.uuid }));
  if (!text.includes("HOLD")) {
    result(message, "Answer " + tokens + ".");
    return;
  }
  const timer = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(finishPath)})) return;
    clearInterval(timer);
    result(message, "Answer " + tokens + ".");
  }, 20);
};
let threshold = ${THRESHOLD};
const controlResponse = (request) => {
  const size = Number(request.settings?.env?.CLAUDE_CODE_AUTO_COMPACT_WINDOW ?? 0);
  if (request.subtype === "apply_flag_settings" && size > 0) {
    threshold = size - ${COMPACT_BUFFER};
    log({ event: "new-size", tokens: size });
  }
  return request.subtype === "get_context_usage"
    ? { totalTokens: contextTokens, rawMaxTokens: 1000000, autoCompactThreshold: threshold, isAutoCompactEnabled: true, categories: [] }
    : {};
};`,
    onMessage: `if (message.type === "control_request") {
      write({ type: "control_response", response: { subtype: "success", request_id: message.request_id,
        response: controlResponse(message.request ?? {}) } });
      continue;
    }`,
  });

interface Calls {
  prepared: boolean[];
  applied: (string | null)[];
  discardOnApply: boolean;
  compactWindow: number | null;
}

class CompactingStandIn extends ClaudeStandIn {
  readonly compactsOnDemand = true;
  readonly turnContext = true;
  readonly #calls: Calls;

  constructor(real: InstanceType<typeof ClaudeAgentClient>, calls: Calls) {
    super(real, CLAUDE_MODEL);
    this.#calls = calls;
  }

  holdsBackgroundWork(externalThreadId: string) {
    return this.real.holdsBackgroundWork(externalThreadId);
  }

  wakesAfterBackgroundWork(externalThreadId: string) {
    return this.real.wakesAfterBackgroundWork(externalThreadId);
  }

  override releaseThread(externalThreadId: string, resumes?: boolean) {
    return this.real.releaseThread(externalThreadId, resumes);
  }

  promptCacheTtlMs(externalThreadId: string) {
    return this.real.promptCacheTtlMs(externalThreadId);
  }

  prepareCompaction(externalThreadId: string, limitTokens: number) {
    return this.real.prepareCompaction(externalThreadId, limitTokens).pipe(
      Effect.tap((prepared) =>
        Effect.sync(() => {
          if (prepared.status === "ready" || prepared.status === "failed")
            this.#calls.prepared.push(prepared.status === "ready");
        }),
      ),
    );
  }

  discardPreparedCompaction(externalThreadId: string) {
    return this.real.discardPreparedCompaction(externalThreadId);
  }

  applyPreparedCompaction(externalThreadId: string, requested: boolean) {
    const apply = this.real
      .applyPreparedCompaction(externalThreadId, requested)
      .pipe(Effect.tap((applied) => Effect.sync(() => this.#calls.applied.push(applied?.externalThreadId ?? null))));
    if (!this.#calls.discardOnApply) return apply;
    return Effect.gen({ self: this }, function* () {
      const applying = yield* Effect.forkChild(apply, { startImmediately: true });
      yield* this.real.discardPreparedCompaction(externalThreadId);
      return yield* Fiber.join(applying);
    });
  }
}

interface LogEntry {
  pid: number;
  session: string;
  event: string;
  copy: boolean;
  uuid: string | undefined;
  tokens: number | undefined;
  prompt: string;
}

const readLog = (path: string): LogEntry[] =>
  readJsonLines<unknown>(path).flatMap((entry) => {
    const event = getString(entry, "event");
    const session = getString(entry, "session");
    if (!isRecord(entry) || !event || !session || typeof entry.pid !== "number") return [];
    return [
      {
        pid: entry.pid,
        session,
        event,
        copy: entry.copy === true,
        uuid: getString(entry, "uuid") ?? undefined,
        tokens: typeof entry.tokens === "number" ? entry.tokens : undefined,
        prompt: getString(entry, "prompt") ?? "",
      } satisfies LogEntry,
    ];
  });

const transcriptEntries = (sessionId: string): DynamicRecord[] => {
  const path = join(projectsDir, `${sessionId}.jsonl`);
  return existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter(Boolean)
        .flatMap((line) => {
          const entry = JSON.parse(line);
          return isRecord(entry) ? [entry] : [];
        })
    : [];
};

async function historyOf(sessionId: string) {
  const read = claudeHistoryReader({ configDirectory: claudeConfig, indexDirectory: join(root, "history-index") });
  const turns: { turnId: string; items: string[] }[] = [];
  await Effect.runPromise(
    read({ threadId: sessionId, items: "full" }, (fragment) =>
      Effect.sync(() => {
        const known = turns.find((turn) => turn.turnId === fragment.turnId);
        const items = fragment.items.flatMap((item) => (item.id ? [item.id] : []));
        if (known) known.items.push(...items);
        else turns.push({ turnId: fragment.turnId, items });
        return true;
      }),
    ),
  );
  return turns.reverse();
}

type CaseMode =
  | "turn"
  | "cacheExpiry"
  | "off"
  | "changedCopy"
  | "discard"
  | "parallelTools"
  | "queuedMessage"
  | "rewound"
  | "failedOnce"
  | "failedTwice"
  | "raisedSize"
  | "loweredSize"
  | "largeTranscript";

const BUN_CASES = [
  "turn",
  "cacheExpiry",
  "off",
  "changedCopy",
  "discard",
  "parallelTools",
  "queuedMessage",
  "rewound",
  "failedOnce",
  "failedTwice",
  "raisedSize",
  "loweredSize",
] as const satisfies readonly CaseMode[];

const THIRD_TURN_MARK: Partial<Record<CaseMode, string>> = {
  parallelTools: " PARALLEL",
  queuedMessage: " PARALLEL QUEUED",
  rewound: " REWOUND",
};
const THIRD_TURN_ENTRIES: Partial<Record<CaseMode, number>> = {
  turn: 2,
  parallelTools: 6,
  queuedMessage: 7,
  loweredSize: 2,
};

interface CaseReport {
  mode: CaseMode;
  firstSession?: string;
  activeSession?: string | null;
  copySession?: string | null;
  prepared: boolean[];
  applied: (string | null)[];
  copyCompactions: number;
  liveCompactions: number;
  copyProcessExited?: boolean;
  tail?: {
    sourceUuids: string[];
    sourceItems: string[];
    messageUuids: string[];
    copiedFrom: string[];
    sessionIds: string[];
    usage: DynamicRecord[];
  };
  copyHistory?: { turnId: string; items: string[] }[];
  messagesBefore?: string[];
  messagesAfterRestart?: string[];
  compaction?: AgentContextState["compaction"];
  compactionAtSwitch?: AgentContextState["compaction"];
  usageDuringFourthTurn?: number | null;
  usageAfter?: number | null;
  sourceUnchanged?: boolean;
  largeCopy?: { transcriptMb: number; heapLimitMb: number; screenshots: number; sameScreenshots: number };
  errors: string[];
  failures: string[];
}

async function screenshotsOf(sessionId: string): Promise<Map<string, string>> {
  const digests = new Map<string, string>();
  const input = createReadStream(join(projectsDir, `${sessionId}.jsonl`));
  for await (const line of createInterface({ input })) {
    const entry = line ? JSON.parse(line) : null;
    if (!isRecord(entry) || !entry.toolUseResult) continue;
    const source = isRecord(entry.forkedFrom) ? entry.forkedFrom.messageUuid : entry.uuid;
    const content = isRecord(entry.message) ? entry.message.content : null;
    digests.set(
      String(source),
      createHash("sha256")
        .update(JSON.stringify([entry.toolUseResult, content]))
        .digest("hex"),
    );
  }
  return digests;
}

async function transcriptDigest(sessionId: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(join(projectsDir, `${sessionId}.jsonl`))) hash.update(chunk);
  return hash.digest("hex");
}

async function runCase(mode: CaseMode): Promise<CaseReport> {
  const enabled = mode !== "off";
  const viaCacheExpiry = mode === "cacheExpiry";
  let cacheExpiry = viaCacheExpiry;
  const dir = join(root, mode);
  const userData = join(dir, "user-data");
  const logPath = join(dir, "claude.jsonl");
  const releasePath = join(dir, "release");
  const finishPath = join(dir, "finish");
  const failuresPath = join(dir, "failures");
  const preparationFailures = mode === "failedOnce" ? 1 : mode === "failedTwice" ? 9 : 0;
  mkdirSync(userData, { recursive: true });
  await writeFile(claudeExecutable, standIn(logPath, releasePath, finishPath, failuresPath), { mode: 0o755 });
  const calls: Calls = { prepared: [], applied: [], discardOnApply: mode === "discard", compactWindow: null };
  if (mode === "raisedSize" || mode === "loweredSize") calls.compactWindow = THRESHOLD + COMPACT_BUFFER;
  const result: CaseReport = {
    mode,
    prepared: calls.prepared,
    applied: calls.applied,
    copyCompactions: 0,
    liveCompactions: 0,
    errors: [],
    failures: [],
  };
  const failures = result.failures;
  const database = new OpenBotDatabase(userData);
  const clients: CompactingStandIn[] = [];
  const start = () => {
    const store = new AgentStore(userData, home, database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
    const agents = new AgentService({
      store,
      mailbox,
      browser,
      preferredProvider: "claude",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
      clientFactory: (_provider, cli) => {
        const client = new CompactingStandIn(
          new ClaudeAgentClient(
            cli,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            () => calls.compactWindow,
          ),
          calls,
        );
        clients.push(client);
        return client;
      },
      cacheExpiryCompaction: () => cacheExpiry,
      cacheExpiryCompactionDelayMs: CACHE_EXPIRY_DELAY_MS,
      backgroundCompaction: () => enabled,
    });
    agents.on("event", (event) => {
      if (event.type === "error") result.errors.push(event.message);
    });
    return { store, agents };
  };
  let { store, agents } = start();
  const idle = (agentId: string) =>
    !agents
      .listQueue(agentId)
      .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
  const contextState = (agentId: string): AgentContextState | undefined =>
    agents.getRuntimeSnapshot().contextStates?.find((state) => state.agentId === agentId);
  try {
    await runCauseEffect(agents.initialize());
    const agent = await runCauseEffect(
      agents.createAgent({
        name: `Claude background ${mode}`,
        description: "Checks the background compaction of a Claude session.",
        avatarSeed: "claude-background",
        avatarHue: null,
        initialMessage: "First message TOKENS=300000.",
        provider: "claude",
        model: CLAUDE_MODEL,
      }),
    );
    const runTurn = async (text: string, whileRunning?: () => Promise<void>) => {
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text }));
      await whileRunning?.();
      await waitFor(`the message "${text}" to end`, () => {
        const found = agents.listQueue(agent.id).deliveries.find((item) => item.text === text);
        return found && found.status === "completed" && idle(agent.id);
      });
    };
    await waitFor("the first turn to end", () => idle(agent.id) && readLog(logPath).some((e) => e.event === "turn"));
    const threadId = store.list().find((item) => item.id === agent.id)?.threadId;
    if (!threadId) throw new Error("The agent has no chat thread.");
    const first = database.activeProviderSession(threadId, "claude")?.externalSessionId;
    if (!first) throw new Error("The agent has no Claude session.");
    result.firstSession = first;

    if (preparationFailures > 0) writeFileSync(failuresPath, String(preparationFailures));
    if (viaCacheExpiry || preparationFailures > 0) writeFileSync(releasePath, "");
    const large = mode === "largeTranscript";
    await runTurn(`Second message TOKENS=600000.${large ? " SCREENSHOTS" : ""}`);
    if (large) {
      const copyId = await waitFor(
        "the large copy to wait for its compaction",
        () => readLog(logPath).find((entry) => entry.event === "compact-wait")?.session,
      );
      const screenshots = await screenshotsOf(first);
      const copied = await screenshotsOf(copyId);
      result.largeCopy = {
        transcriptMb: Math.round(statSync(join(projectsDir, `${first}.jsonl`)).size / 1024 ** 2),
        heapLimitMb: Math.round(getHeapStatistics().heap_size_limit / 1024 ** 2),
        screenshots: screenshots.size,
        sameScreenshots: [...screenshots].filter(([uuid, digest]) => copied.get(uuid) === digest).length,
      };
      if (screenshots.size !== SCREENSHOTS || result.largeCopy.sameScreenshots !== SCREENSHOTS)
        failures.push(`The copy has ${result.largeCopy.sameScreenshots} of ${screenshots.size} screenshots unchanged.`);
      if (result.largeCopy.heapLimitMb > result.largeCopy.transcriptMb)
        failures.push("The heap limit is larger than the transcript, so this case proves nothing.");
    }
    let sourceBefore = await transcriptDigest(first);
    if (viaCacheExpiry) {
      await waitFor("the copy to be ready", () => calls.prepared.includes(true));
      await waitFor("the switch before the prompt cache expires", () => calls.applied.some(Boolean), 15_000);
      cacheExpiry = false;
      result.compactionAtSwitch = structuredClone(
        await waitFor("the switch to show its compaction", () => {
          const compaction = contextState(agent.id)?.compaction;
          return compaction?.status === "completed" && compaction.afterTokens !== undefined ? compaction : null;
        }),
      );
      await runTurn("Third message on the copy TOKENS=300000.");
    } else if (preparationFailures > 0) {
      await waitFor("the first preparation to fail", () => calls.prepared.length === 1);
      await runTurn("Third message after a failed preparation TOKENS=700000.");
      await waitFor("the second preparation to end", () => calls.prepared.length === 2);
      if (mode === "failedTwice") await runTurn("Extra message after two failed preparations TOKENS=710000.");
    } else {
      if (enabled)
        await waitFor("the copy to wait for its compaction", () =>
          readLog(logPath).some((e) => e.event === "compact-wait"),
        );
      await runTurn(`Third message while the copy compacts TOKENS=700000.${THIRD_TURN_MARK[mode] ?? ""}`);
      sourceBefore = await transcriptDigest(first);
      writeFileSync(releasePath, "");
      if (enabled) await waitFor("the copy to be ready", () => calls.prepared.includes(true));
    }
    if (mode === "changedCopy") {
      const copyId = readLog(logPath).find((entry) => entry.event === "compact-wait")?.session;
      if (!copyId) throw new Error("Claude did not make a copy.");
      const path = join(projectsDir, `${copyId}.jsonl`);
      const original = readFileSync(path, "utf8");
      const changed = original.replace('"isCompactSummary":true', '"isCompactSummary":null');
      if (original === changed) throw new Error("The copy has no compact summary.");
      await writeFile(`${path}.new`, changed);
      await rename(`${path}.new`, path);
    }
    if (mode === "raisedSize") calls.compactWindow = 1_000_000;
    if (mode === "loweredSize") calls.compactWindow = 400_000;
    if (!enabled) for (const client of clients) await runCauseEffect(client.releaseIdleThreads());
    await runTurn("Fourth message TOKENS=150000. HOLD", async () => {
      await waitFor("the fourth turn to answer", () => readLog(logPath).some((entry) => entry.tokens === 150000));
      result.usageDuringFourthTurn = await waitFor(
        "the context size of the running turn",
        () => {
          const used = contextState(agent.id)?.usage?.usedTokens;
          return used === 150000 && used;
        },
        3_000,
      ).catch(() => contextState(agent.id)?.usage?.usedTokens ?? null);
      writeFileSync(finishPath, "");
    });

    const log = readLog(logPath);
    result.copyCompactions = log.filter((entry) => entry.event === "compact" && entry.session !== first).length;
    result.liveCompactions = log.filter((entry) => entry.event === "live-compact").length;
    const copyStarts = log.filter((entry) => entry.event === "start" && entry.copy === true);
    const copyStart = preparationFailures > 0 ? copyStarts.at(-1) : copyStarts[0];
    const failedCopies = new Set(log.filter((entry) => entry.event === "compact-failed").map((entry) => entry.session));
    result.copySession = copyStart?.session ?? null;
    result.activeSession = database.activeProviderSession(threadId, "claude")?.externalSessionId ?? null;
    result.sourceUnchanged = (await transcriptDigest(first)) === sourceBefore;
    const copyPids = new Set(
      log
        .filter((entry) => entry.event === "compact" && entry.session === result.copySession)
        .map((entry) => entry.pid),
    );
    result.copyProcessExited =
      copyPids.size > 0 &&
      [...copyPids].every((pid) => log.some((entry) => entry.pid === pid && entry.event === "exit"));
    const state = contextState(agent.id);
    result.compaction = state?.compaction ?? null;
    result.usageAfter = state?.usage?.usedTokens ?? null;
    result.messagesBefore = database
      .readConversationPage(agent.id, threadId, { type: "latest" }, 200)
      .messages.map((message) => `${message.id}|${message.author}|${message.text}`);

    if (mode in THIRD_TURN_ENTRIES && result.copySession) {
      const source = transcriptEntries(first).filter((entry) => typeof entry.uuid === "string");
      const sourceTurn3 = source.slice(source.findIndex((entry) => JSON.stringify(entry).includes("Third message")));
      const copied = transcriptEntries(result.copySession).filter((entry) =>
        sourceTurn3.some((source) => isRecord(entry.forkedFrom) && entry.forkedFrom.messageUuid === source.uuid),
      );
      result.tail = {
        sourceUuids: sourceTurn3.map((entry) => String(entry.uuid)),
        sourceItems: (await historyOf(first)).at(-1)?.items ?? [],
        messageUuids: sourceTurn3
          .filter((entry) => JSON.stringify(entry).includes("700000"))
          .map((entry) => String(entry.uuid)),
        copiedFrom: copied.map((entry) => (isRecord(entry.forkedFrom) ? String(entry.forkedFrom.messageUuid) : "")),
        sessionIds: copied.map((entry) => String(entry.sessionId)),
        usage: copied.flatMap((entry) =>
          isRecord(entry.message) && isRecord(entry.message.usage) ? [entry.message.usage] : [],
        ),
      };
    }
    if (enabled && result.copySession) result.copyHistory = await historyOf(result.copySession);

    await runCauseEffect(agents.stop());
    ({ store, agents } = start());
    await runCauseEffect(agents.initialize());
    const active = database.activeProviderSession(threadId, "claude");
    if (active)
      await waitFor(
        "the history of the active session to be read again",
        () => database.providerHistoryImport(active.id)?.state === "complete",
      );
    result.messagesAfterRestart = database
      .readConversationPage(agent.id, threadId, { type: "latest" }, 200)
      .messages.map((message) => `${message.id}|${message.author}|${message.text}`);

    if (mode === "raisedSize" && !log.some((entry) => entry.event === "new-size" && entry.tokens === 1_000_000))
      failures.push("Claude did not get the larger size.");
    if ([...failedCopies].some((session) => existsSync(join(projectsDir, `${session}.jsonl`))))
      failures.push("A failed copy still exists.");
    if (mode === "failedTwice") {
      if (calls.prepared.join() !== "false,false")
        failures.push(`Claude prepared ${JSON.stringify(calls.prepared)}, not two failed copies.`);
      if (result.activeSession !== first) failures.push("The active session changed after two failed preparations.");
    } else if (mode === "changedCopy" || mode === "discard" || mode === "rewound" || mode === "raisedSize") {
      if (!calls.applied.includes(null) || calls.applied.some(Boolean) || result.activeSession !== first)
        failures.push(`Claude adopted the copy of the case ${mode}.`);
      if (log.find((entry) => entry.event === "turn" && entry.tokens === 150000)?.session !== first)
        failures.push("The fourth turn did not run on the original session.");
      if (mode !== "changedCopy" && result.copySession && existsSync(join(projectsDir, `${result.copySession}.jsonl`)))
        failures.push("The discarded copy still exists.");
    } else if (enabled) {
      if (!calls.prepared.includes(true)) failures.push("Claude did not prepare a compacted copy.");
      if (result.copyCompactions !== 1) failures.push(`The copy got ${result.copyCompactions} compactions, not 1.`);
      if (!result.copySession || result.copySession === first) failures.push("No copy session started.");
      if (result.activeSession !== result.copySession)
        failures.push("The active session in the database is not the compacted copy.");
      if (calls.applied.filter(Boolean).length !== 1)
        failures.push(`OpenBot switched ${calls.applied.filter(Boolean).length} times, not 1.`);
      if (result.copyProcessExited !== true) failures.push("The process that compacted the copy did not stop.");
      const third = log.find((entry) => entry.event === "turn" && entry.prompt.includes("Third message"));
      const fourth = log.find((entry) => entry.event === "turn" && entry.tokens === 150000);
      if (fourth?.session !== result.copySession) failures.push("The fourth turn did not run on the copy.");
      const itemIds = result.copyHistory?.flatMap((turn) => turn.items) ?? [];
      const messageIds = itemIds.filter((id) => !id.startsWith("toolu_"));
      if (new Set(messageIds).size !== messageIds.length) failures.push("The copy history repeats an item.");
      const turnIds = result.copyHistory?.map((turn) => turn.turnId) ?? [];
      const expectedTurns = mode === "failedOnce" ? [fourth?.uuid] : [third?.uuid, fourth?.uuid];
      if (turnIds.join() !== expectedTurns.join())
        failures.push(`The copy history has the turns ${JSON.stringify(turnIds)}.`);
      if (mode in THIRD_TURN_ENTRIES) {
        if (
          !result.tail ||
          result.tail.sourceUuids.length !== THIRD_TURN_ENTRIES[mode] ||
          result.tail.copiedFrom.join() !== result.tail.sourceUuids.join() ||
          result.tail.sessionIds.some((id) => id !== result.copySession)
        )
          failures.push("The copy did not keep the third turn that ran after the cut.");
        if (
          result.tail?.usage.length !== 1 ||
          result.tail.usage.some((usage) =>
            ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"].some(
              (count) => usage[count] !== 0,
            ),
          )
        )
          failures.push("The copy kept the token counts of the original session, so Claude would compact it again.");
        if (result.copyHistory?.[0]?.items.join() !== result.tail?.sourceItems.join())
          failures.push("The copy history of the third turn is not the history of the original.");
        if (!result.tail?.messageUuids.every((uuid) => itemIds.includes(uuid)))
          failures.push("The copy history does not use the ids of the original third turn.");
      } else if (mode === "failedOnce") {
        if (calls.prepared.join() !== "false,true")
          failures.push(`Claude prepared ${JSON.stringify(calls.prepared)}, not a second copy after the failed one.`);
      } else if (viaCacheExpiry) {
        if (third?.session !== result.copySession) failures.push("The third turn did not run on the copy.");
        const switched = result.compactionAtSwitch;
        if (switched?.status !== "completed" || switched.reason !== "cacheExpiry")
          failures.push("The chat did not show a completed compaction before the prompt cache expires.");
        if (switched?.beforeTokens !== 600000 || switched.afterTokens !== COPY_TOKENS)
          failures.push(`The compaction shows ${switched?.beforeTokens} to ${switched?.afterTokens} tokens.`);
      }
      if (result.compaction?.status !== "completed") failures.push("The chat shows no completed compaction.");
      if (result.usageAfter !== 150000) failures.push(`The context after the fourth turn is ${result.usageAfter}.`);
    } else {
      if (calls.prepared.length !== 0) failures.push(`Claude prepared ${calls.prepared.length} copies.`);
      if (result.copySession) failures.push("A copy session started while the switch was off.");
      if (result.copyCompactions !== 0) failures.push("A copy was compacted while the switch was off.");
      if (result.activeSession !== first) failures.push("The active session changed while the switch was off.");
    }
    if (result.usageDuringFourthTurn !== 150000)
      failures.push(`The context during the fourth turn is ${result.usageDuringFourthTurn}, not 150000.`);
    if (!enabled && log.filter((entry) => entry.event === "start" && entry.session === first).length !== 2)
      failures.push("Claude did not close its idle process before the fourth turn.");
    if (result.liveCompactions !== 0) failures.push("The live session got a compact command.");
    if ((mode in THIRD_TURN_ENTRIES || viaCacheExpiry || mode === "largeTranscript") && result.sourceUnchanged !== true)
      failures.push("The source transcript changed after the third turn.");
    if (!enabled && log.find((entry) => entry.event === "turn" && entry.tokens === 150000)?.session !== first)
      failures.push("The fourth turn did not run on the first session.");
    const before = result.messagesBefore ?? [];
    const after = result.messagesAfterRestart ?? [];
    if (new Set(before.map((row) => row.split("|")[0])).size !== before.length)
      failures.push("The chat repeats a message.");
    const sent = mode === "failedTwice" ? 5 : 4;
    if (before.filter((row) => row.includes("|user|")).length !== sent)
      failures.push(
        `The chat has ${before.filter((row) => row.includes("|user|")).length} user messages, not ${sent}.`,
      );
    if (before.filter((row) => row.includes("Answer ")).length !== sent)
      failures.push(`The chat has ${before.filter((row) => row.includes("Answer ")).length} answers, not ${sent}.`);
    if (JSON.stringify([...before].sort()) !== JSON.stringify([...after].sort()))
      failures.push("The chat changed after a restart.");
    if (result.errors.length > 0) failures.push(`Errors: ${JSON.stringify(result.errors)}.`);
  } finally {
    await runCauseEffect(agents.stop()).catch(() => {});
    database.close();
  }
  return result;
}

async function runLargeTranscriptInNode(): Promise<CaseReport> {
  const bundle = join(OUT, "large-transcript.mjs");
  await rm(LARGE_TRANSCRIPT_REPORT, { force: true });
  await build({
    entryPoints: [import.meta.path],
    outfile: bundle,
    bundle: true,
    platform: "node",
    format: "esm",
    external: ["electron", "esbuild", "@anthropic-ai/claude-agent-sdk"],
    banner: {
      js: 'import { createRequire as nodeRequire } from "node:module"; const require = nodeRequire(import.meta.url);',
    },
    define: { "import.meta.dirname": JSON.stringify(import.meta.dirname) },
    logLevel: "error",
  });
  const child = spawn("node", [...NODE_HEAP_FLAGS, bundle, LARGE_TRANSCRIPT_FLAG], {
    env: { ...process.env, TMPDIR: root, TEMP: root },
    stdio: ["ignore", "ignore", "pipe"],
    timeout: 120_000,
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });
  await once(child, "close");
  if (existsSync(LARGE_TRANSCRIPT_REPORT)) return JSON.parse(readFileSync(LARGE_TRANSCRIPT_REPORT, "utf8"));
  const heapError = /FATAL ERROR: .*/.exec(stderr)?.[0];
  return {
    mode: "largeTranscript",
    prepared: [],
    applied: [],
    copyCompactions: 0,
    liveCompactions: 0,
    errors: [],
    failures: [`The process stopped: ${heapError ?? stderr.slice(-2_000)}`],
  };
}

async function runCasesInBun(): Promise<CaseReport[]> {
  const cases: CaseReport[] = [];
  for (const mode of BUN_CASES) cases.push(await runCase(mode));
  return cases;
}

const report: { passed: boolean; cases: CaseReport[]; error?: string } = { passed: false, cases: [] };
const largeTranscriptOnly = process.argv.includes(LARGE_TRANSCRIPT_FLAG);

try {
  mkdirSync(OUT, { recursive: true });
  if (largeTranscriptOnly) report.cases.push(await runCase("largeTranscript"));
  else {
    const [cases, large] = await Promise.all([runCasesInBun(), runLargeTranscriptInNode()]);
    report.cases.push(...cases, large);
  }
  report.passed = report.cases.every((entry) => entry.failures.length === 0);
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await rm(root, { recursive: true, force: true });
  if (largeTranscriptOnly) {
    const [result] = report.cases;
    if (result) writeFileSync(LARGE_TRANSCRIPT_REPORT, `${JSON.stringify(result, null, 2)}\n`);
    else process.stderr.write(`${report.error}\n`);
  } else {
    writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
  if (!report.passed) process.exitCode = 1;
}
