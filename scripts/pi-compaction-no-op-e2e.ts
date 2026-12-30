import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  type AgentContextState,
  GITHUB_CONNECTOR_MCP_SERVER_ID,
  type McpServerConfig,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { type AppServerNotification, getRecord, getString, type ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import { AgentStandIn } from "./provider-fakes/agent-stand-in";
import {
  idleAgentBrowser,
  installFakeAgent,
  readJsonl,
  waitForProvider,
  writeProviderReport,
} from "./provider-fakes/host";
import { isIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-compaction-no-op-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-pi-compaction-no-op-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const piDirectory = join(root, "pi-agent");
const executable = join(root, "bin", "pi");
const logPath = join(root, "pi.jsonl");
const MODEL = "openrouter/fake/no-op";
const CONTEXT_WINDOW = 1_000_000;
const SUMMED_TOKENS = 1_500_000;
const FULL_TOKENS = 900_000;
const TOKENS_BEFORE_COMPACTION = 150_000;
const TOKENS_AFTER_REPLY = 40_000;
const LONG_TURN_ENDS = [850_000, 910_000, 970_000];
const SUMMARY_NEEDS_TOOLS =
  'Turn prefix summarization failed: 400 {"error":{"message":"The toolcall model requires a non-empty \'tools\' array; it can only respond with a tool choice.","code":400,"metadata":{"provider_name":"ScaleDown"}}}';
const SUMMARY_NEEDS_CREDIT =
  'Summarization failed: 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}';

process.env.HOME = home;
process.env.OPENBOT_PI_PATH = executable;
process.env.PI_CODING_AGENT_DIR = piDirectory;
mkdirSync(home, { recursive: true });
mkdirSync(piDirectory, { recursive: true });
writeFileSync(join(piDirectory, "auth.json"), JSON.stringify({ openrouter: { type: "api_key", key: "fake" } }));
await installFakeAgent(executable, "pi-compaction-no-op", { FAKE_LOG: logPath, FAKE_DIR: root });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { requireProviderDriver } = await import("../src/backend/provider-drivers");

const signIn: { ended: boolean; holdsTurnEnd: boolean; refuseTurn: (() => void) | null } = {
  ended: false,
  holdsTurnEnd: false,
  refuseTurn: null,
};

class PiStandIn extends AgentStandIn {
  protected override passNotification(notification: AppServerNotification): void {
    if (!signIn.holdsTurnEnd || !this.#holds(notification)) super.passNotification(notification);
  }

  #holds({ method, params }: AppServerNotification): boolean {
    if (method.startsWith("item/")) return true;
    if (method !== "turn/completed") return false;
    const threadId = getString(params, "threadId");
    const turnId = getString(getRecord(params, "turn"), "id");
    signIn.refuseTurn = () => {
      signIn.holdsTurnEnd = false;
      const error = { message: "401 Unauthorized" };
      this.emit("notification", {
        method: "error",
        params: { threadId, turnId, message: error.message, causeCode: "authentication" },
      });
      this.emit("notification", {
        method: "turn/completed",
        params: { threadId, turnId, turn: { id: turnId, status: "failed", error } },
      });
    };
    return true;
  }

  override request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>, timeoutMs?: number) {
    return method === "account/read" && signIn.ended
      ? providerSync(() => decoder({ account: null }))
      : super.request(method, params, decoder, timeoutMs);
  }

  releaseIdleThreads() {
    return this.real.releaseIdleThreads?.() ?? Effect.void;
  }

  promptCacheTtlMs(externalThreadId: string) {
    return this.real.promptCacheTtlMs?.(externalThreadId) ?? null;
  }
}

interface AgentError {
  agentId: string | null;
  code: string;
  message: string;
}

type ShownError = Pick<AgentError, "code" | "message">;

const report: {
  summedUsage?: {
    compactCommands: number;
    manualCompactions: string[];
    errors: AgentError[];
    shownUsedTokens: number | null;
  };
  fullUsage?: { compactCommands: number; errors: AgentError[] };
  unknownUsage?: {
    status: string;
    beforeTokens: number | null;
    usedTokensAfterCompaction: number | null;
    usedTokensAfterReply: number | null;
  };
  compactAgainWhileUnknown?: Record<
    string,
    { status: string | null; beforeTokens: number | null; usedTokens: number | null; errors: number }
  >;
  extensionCancels?: {
    automatic: { compactCommands: number; errors: ShownError[]; row: AgentContextState["compaction"] };
    manual: { answer: string | null; errors: ShownError[]; row: string | null };
    failure: { answer: string | null; errors: ShownError[]; status: string | null };
    errorsAtEnd: ShownError[];
  };
  refusedSummaries?: Record<string, { status: string; messages: string[] }>;
  piCompactsItself?: Record<string, { status: string | null; beforeTokens: number | null; usedTokens: number | null }>;
  longTurns?: Record<string, { compactions: number; notices: number }>;
  endedSignIn?: { hold: string; statusAfterSignIn: string; holdAfterSignIn: string | null };
  passed: boolean;
  failures: string[];
  error?: string;
} = { passed: false, failures: [] };

const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
let agentWithoutGitHub: string | null = null;
const githubServer: McpServerConfig = {
  id: GITHUB_CONNECTOR_MCP_SERVER_ID,
  name: "github",
  transport: "http",
  enabled: true,
  command: "",
  args: [],
  env: [],
  envPassthrough: [],
  workingDirectory: "",
  url: "http://127.0.0.1:9/mcp",
  headers: [],
};
const clients: PiStandIn[] = [];
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: "pi",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "pi"),
  clientFactory: (_provider, cli) => {
    const client = new PiStandIn(
      requireProviderDriver("pi").createClient(cli, 10_000, {
        apiKey: () => null,
        customProviders: () => [],
        mcpServers: () => [],
        promptCacheTtl: () => "1h",
      }),
      [{ model: MODEL, displayName: "Fake no-op" }],
    );
    clients.push(client);
    return client;
  },
  githubConnector: {
    mcpServer: () => (agentWithoutGitHub ? githubServer : null),
    mcpAuthorization: () => Effect.succeed("stand-in"),
  },
  mcpAgentAccess: (serverId, agentId) => serverId !== GITHUB_CONNECTOR_MCP_SERVER_ID || agentId !== agentWithoutGitHub,
  cacheExpiryCompaction: () => false,
});
const errors: AgentError[] = [];
agents.on("event", (event) => {
  if (event.type === "error") errors.push({ agentId: event.agentId ?? null, code: event.code, message: event.message });
});
const contextState = (agentId: string): AgentContextState | undefined =>
  agents.getRuntimeSnapshot().contextStates?.find((state) => state.agentId === agentId);
const logged = async (event: string) =>
  (await readJsonl<{ event: string }>(logPath)).filter((entry) => entry.event === event).length;
const setContextTokens = (tokens: number) => writeFileSync(join(root, "context-tokens"), String(tokens));

async function createAgent(name: string) {
  const prompts = await logged("prompt");
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description: "Checks a Pi compaction with nothing to compact.",
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "First message.",
      provider: "pi",
      model: MODEL,
    }),
  );
  await waitForProvider(`the first turn of ${name} to end`, async () => (await logged("prompt")) > prompts);
  await waitForProvider(
    `${name} to be idle`,
    () => isIdle(agents, agent.id) && contextState(agent.id)?.compaction?.status !== "running",
  );
  return agent;
}

async function compactByHand(agentId: string, previous: string | null): Promise<string> {
  await runCauseEffect(agents.compactAgentContext(agentId));
  const compaction = await waitForProvider("the compaction to end", () => {
    const current = contextState(agentId)?.compaction;
    return current && current.id !== previous && current.status !== "running" ? current : null;
  });
  return compaction.status;
}

async function longTurnsAfterCompactions() {
  report.longTurns = {};
  const cases = [
    { name: "Shrinks", first: TOKENS_AFTER_REPLY, ends: LONG_TURN_ENDS, releases: false, compactions: 3, notices: 0 },
    { name: "Released", first: TOKENS_AFTER_REPLY, ends: LONG_TURN_ENDS, releases: true, compactions: 3, notices: 0 },
    { name: "Stays-full", first: null, ends: LONG_TURN_ENDS, releases: false, compactions: 2, notices: 1 },
    {
      name: "Pi-compacts",
      first: FULL_TOKENS,
      ends: ["unknown", "unknown"],
      releases: true,
      compactions: 0,
      notices: 0,
    },
  ];
  for (const { name, first, ends, releases, compactions, notices } of cases) {
    setContextTokens(TOKENS_AFTER_REPLY);
    const { id } = await createAgent(name);
    const compactsBefore = await logged("compact");
    for (const endTokens of ends) {
      if (releases) for (const client of clients) await runCauseEffect(client.releaseIdleThreads());
      writeFileSync(join(root, "long-turn"), `${first ?? endTokens},${endTokens}`);
      const prompts = await logged("prompt");
      await runCauseEffect(agents.sendMessage({ agentId: id, text: `Long turn to ${endTokens}.` }));
      await waitForProvider("the long turn to start", async () => (await logged("prompt")) > prompts);
      await waitForProvider(
        "the long turn to end",
        () => isIdle(agents, id) && contextState(id)?.compaction?.status !== "running",
      );
    }
    await rm(join(root, "long-turn"));
    const seen = {
      compactions: (await logged("compact")) - compactsBefore,
      notices: errors.filter((error) => error.agentId === id && error.code === "context_compaction_ineffective").length,
    };
    report.longTurns[name] = seen;
    if (seen.compactions !== compactions || seen.notices !== notices)
      report.failures.push(`Long turns (${name}) gave ${JSON.stringify(seen)}.`);
  }
}

async function extensionCancelsCompaction() {
  setContextTokens(TOKENS_BEFORE_COMPACTION);
  const { id } = await createAgent("Extension");
  const agentErrors = () =>
    errors.filter((error) => error.agentId === id).map(({ code, message }) => ({ code, message }));
  const send = async (text: string, tokens: number) => {
    setContextTokens(tokens);
    const prompts = await logged("prompt");
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: id, text }));
    const deliveryId = receipt.deliveries[0]?.id ?? "";
    await waitForProvider(`the turn of ${text.slice(0, 40)}`, async () => (await logged("prompt")) > prompts);
    await waitForProvider(
      `${text.slice(0, 40)} to end`,
      () =>
        mailbox.getDelivery(deliveryId)?.delivery.status === "completed" &&
        isIdle(agents, id) &&
        contextState(id)?.compaction?.status !== "running",
    );
  };
  const compactNow = () =>
    runCauseEffect(agents.compactAgentContext(id)).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
  const cancelled = sourceText("error.backend.contextCompactionCancelled");
  await compactByHand(id, null);
  const earlier = contextState(id)?.compaction;
  const compactsBefore = await logged("compact");
  const automaticCompacts = async (count: number) =>
    waitForProvider(`${count} automatic compactions`, async () => (await logged("compact")) === compactsBefore + count);

  writeFileSync(join(root, "compact-fails"), "Compaction cancelled");
  await send("First full message.", FULL_TOKENS - 80_000);
  await automaticCompacts(1);
  await send("Second full message.", FULL_TOKENS - 20_000);
  await automaticCompacts(2);
  await send("Message with small growth.", FULL_TOKENS + 10_000);
  await send("Message after small growth.", FULL_TOKENS + 10_000);
  await send("Message under the limit.", FULL_TOKENS - 110_000);
  await send(`Long message under the limit. ${"Long text. ".repeat(6_000)}`, FULL_TOKENS - 110_000);
  const automatic = {
    compactCommands: (await logged("compact")) - compactsBefore,
    errors: agentErrors(),
    row: contextState(id)?.compaction ?? null,
  };
  const manual = { answer: await compactNow(), errors: agentErrors(), row: contextState(id)?.compaction?.id ?? null };

  writeFileSync(join(root, "compact-fails"), "Summarization failed");
  const failure = {
    answer: await compactNow(),
    errors: agentErrors(),
    status: contextState(id)?.compaction?.status ?? null,
  };
  await rm(join(root, "compact-fails"));
  await send("Message after the failures.", FULL_TOKENS + 40_000);
  await waitForProvider(
    "the automatic compaction to complete",
    () => contextState(id)?.compaction?.status === "completed",
  );
  report.extensionCancels = { automatic, manual, failure, errorsAtEnd: agentErrors() };

  const fail = (what: string, seen: unknown) => report.failures.push(`${what}: ${JSON.stringify(seen)}.`);
  if (automatic.compactCommands !== 2 || automatic.errors.length > 0)
    fail("Automatic compactions that an extension cancelled gave", automatic);
  if (automatic.row?.id !== earlier?.id || automatic.row?.status !== "completed" || manual.row !== earlier?.id)
    fail("A cancelled compaction changed the row of the earlier one", { automatic, manual });
  if (manual.answer !== cancelled || manual.errors.length > 0) fail("Compact now after a cancel gave", manual);
  if (failure.status !== "failed" || failure.errors.at(-1)?.message !== "Summarization failed")
    fail("A failure after the cancels gave", failure);
  if (agentErrors().length !== 1) fail("The compactions gave more errors than the one expected", agentErrors());
}

async function signInEndsWithPendingCompaction() {
  setContextTokens(TOKENS_AFTER_REPLY);
  const { id } = await createAgent("Signed-out");
  agentWithoutGitHub = id;
  setContextTokens(FULL_TOKENS);
  signIn.holdsTurnEnd = true;
  const clientsBefore = clients.length;
  const receipt = await runCauseEffect(agents.sendMessage({ agentId: id, text: "Message before the sign-in ends." }));
  const deliveryId = receipt.deliveries[0]?.id ?? "";
  const status = () => mailbox.getDelivery(deliveryId)?.delivery.status ?? "missing";
  const refuseTurn = await waitForProvider("the turn to reach its end", () => signIn.refuseTurn);
  if (clients.length === clientsBefore) report.failures.push("The agent got no process of its own.");
  signIn.ended = true;
  clients[0]?.emit("exit", new Error("The shared process stopped."));
  await waitForProvider("the ended sign-in", () =>
    agents.getStatus().providers?.some(({ id: provider, state }) => provider === "pi" && state === "sign-in-required"),
  );
  setContextTokens(TOKENS_AFTER_REPLY);
  refuseTurn();
  await waitForProvider("the message to wait again", () => status() === "queued");
  const hold = await waitForProvider("the hold", () => agents.listQueue(id).hold?.reason);
  signIn.ended = false;
  await runCauseEffect(agents.refreshProvider("pi"));
  const statusAfterSignIn = await waitForProvider(
    "the message after the sign-in",
    () => status() === "completed" && status(),
  ).catch(status);
  report.endedSignIn = {
    hold,
    statusAfterSignIn,
    holdAfterSignIn: agents.listQueue(id).hold?.reason ?? null,
  };
  if (hold !== "sign-in" || statusAfterSignIn !== "completed")
    report.failures.push(
      `A sign-in that ended with a compaction due left the message ${JSON.stringify(report.endedSignIn)}.`,
    );
}

try {
  await runCauseEffect(agents.initialize());

  setContextTokens(SUMMED_TOKENS);
  const gateway = await createAgent("Gateway");
  const secondPrompts = await logged("prompt");
  await runCauseEffect(agents.sendMessage({ agentId: gateway.id, text: "Second message." }));
  await waitForProvider("the second turn to start", async () => (await logged("prompt")) > secondPrompts);
  await waitForProvider("the second turn to end", () => isIdle(agents, gateway.id));
  const automaticCompactions = await logged("compact");
  const manualCompactions: string[] = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    manualCompactions.push(await compactByHand(gateway.id, contextState(gateway.id)?.compaction?.id ?? null));
  }
  const gatewayErrors = errors.filter((error) => error.agentId === gateway.id);
  report.summedUsage = {
    compactCommands: await logged("compact"),
    manualCompactions,
    errors: gatewayErrors,
    shownUsedTokens: contextState(gateway.id)?.usage?.usedTokens ?? null,
  };
  if (automaticCompactions !== 0)
    report.failures.push(`Usage above the window started ${automaticCompactions} automatic compactions.`);
  if (manualCompactions.some((status) => status !== "completed"))
    report.failures.push(`Compactions with nothing to compact ended as ${manualCompactions.join(", ")}.`);
  if (gatewayErrors.length > 0)
    report.failures.push(`Usage above the window gave errors: ${gatewayErrors.map((error) => error.code).join(", ")}.`);
  if ((report.summedUsage.shownUsedTokens ?? 0) > CONTEXT_WINDOW)
    report.failures.push(`The context meter shows ${report.summedUsage.shownUsedTokens} tokens of ${CONTEXT_WINDOW}.`);

  setContextTokens(FULL_TOKENS);
  const compactsBefore = await logged("compact");
  const local = await createAgent("Local");
  const windowMessage = sourceText("error.provider.contextOverflow");
  await waitForProvider("the context window message", () =>
    errors.some((error) => error.agentId === local.id && error.message === windowMessage),
  );
  report.fullUsage = {
    compactCommands: (await logged("compact")) - compactsBefore,
    errors: errors.filter((error) => error.agentId === local.id),
  };
  if (report.fullUsage.compactCommands !== 1)
    report.failures.push(`A full session got ${report.fullUsage.compactCommands} compact commands, not 1.`);

  writeFileSync(join(root, "compacts"), "");
  setContextTokens(TOKENS_BEFORE_COMPACTION);
  const compacted = await createAgent("Compacted");
  const usedTokens = () => contextState(compacted.id)?.usage?.usedTokens ?? null;
  await waitForProvider("the first reading", () => usedTokens() === TOKENS_BEFORE_COMPACTION);
  const status = await compactByHand(compacted.id, null);
  const beforeTokens = contextState(compacted.id)?.compaction?.beforeTokens ?? null;
  const usedTokensAfterCompaction = usedTokens();
  setContextTokens(TOKENS_AFTER_REPLY);
  const promptsBefore = await logged("prompt");
  await runCauseEffect(agents.sendMessage({ agentId: compacted.id, text: "Next message." }));
  await waitForProvider("the next turn to start", async () => (await logged("prompt")) > promptsBefore);
  await waitForProvider("the next turn to end", () => isIdle(agents, compacted.id));
  report.unknownUsage = { status, beforeTokens, usedTokensAfterCompaction, usedTokensAfterReply: usedTokens() };
  if (status !== "completed") report.failures.push(`The compaction ended as ${status}.`);
  if (beforeTokens !== TOKENS_BEFORE_COMPACTION)
    report.failures.push(`The compaction shows ${beforeTokens} tokens before, not ${TOKENS_BEFORE_COMPACTION}.`);
  if (usedTokensAfterCompaction !== null)
    report.failures.push(
      `After Pi reports no token count, the context usage is ${usedTokensAfterCompaction} tokens, not unknown.`,
    );
  if (report.unknownUsage.usedTokensAfterReply !== TOKENS_AFTER_REPLY)
    report.failures.push(
      `After the next reply, the context usage is ${report.unknownUsage.usedTokensAfterReply}, not ${TOKENS_AFTER_REPLY}.`,
    );

  setContextTokens(TOKENS_BEFORE_COMPACTION);
  const { id: unmeasured } = await createAgent("Unmeasured");
  await waitForProvider(
    "the reading before the first compaction",
    () => contextState(unmeasured)?.usage?.usedTokens === TOKENS_BEFORE_COMPACTION,
  );
  await compactByHand(unmeasured, null);
  const compactedAgain: NonNullable<typeof report.compactAgainWhileUnknown> = {};
  report.compactAgainWhileUnknown = compactedAgain;
  const compactAgain = async (name: string, expected: { status: string; errors: number }) => {
    const errorsBefore = errors.filter((error) => error.agentId === unmeasured).length;
    await compactByHand(unmeasured, contextState(unmeasured)?.compaction?.id ?? null);
    const state = contextState(unmeasured);
    const seen = {
      status: state?.compaction?.status ?? null,
      beforeTokens: state?.compaction?.beforeTokens ?? null,
      usedTokens: state?.usage?.usedTokens ?? null,
      errors: errors.filter((error) => error.agentId === unmeasured).length - errorsBefore,
    };
    compactedAgain[name] = seen;
    if (
      seen.status !== expected.status ||
      seen.errors !== expected.errors ||
      seen.beforeTokens !== TOKENS_BEFORE_COMPACTION ||
      seen.usedTokens !== null
    )
      report.failures.push(`Compacting again (${name}) gave ${JSON.stringify(seen)}.`);
  };
  await compactAgain("at once", { status: "completed", errors: 0 });
  const promptsWithoutUsage = await logged("prompt");
  await runCauseEffect(agents.sendMessage({ agentId: unmeasured, text: "Reply with no token usage." }));
  await waitForProvider("the turn with no usage to start", async () => (await logged("prompt")) > promptsWithoutUsage);
  await waitForProvider("the turn with no usage to end", () => isIdle(agents, unmeasured));
  await compactAgain("after a reply with no token usage", { status: "completed", errors: 0 });
  writeFileSync(join(root, "compact-fails"), "");
  await compactAgain("with a failure", { status: "failed", errors: 1 });
  await rm(join(root, "compact-fails"));

  const summaryRefusals = [
    { name: "Tools", failure: SUMMARY_NEEDS_TOOLS, shown: sourceText("error.provider.piSummaryRefused") },
    { name: "Credit", failure: SUMMARY_NEEDS_CREDIT, shown: SUMMARY_NEEDS_CREDIT },
  ];
  report.refusedSummaries = {};
  for (const { name, failure, shown } of summaryRefusals) {
    const { id } = await createAgent(name);
    writeFileSync(join(root, "compact-fails"), failure);
    const status = await compactByHand(id, null);
    await rm(join(root, "compact-fails"));
    const seen = { status, messages: errors.filter((error) => error.agentId === id).map((error) => error.message) };
    report.refusedSummaries[name] = seen;
    if (status !== "failed" || seen.messages.join() !== shown)
      report.failures.push(`A refused summary (${name}) gave ${JSON.stringify(seen)}.`);
  }

  await extensionCancelsCompaction();

  report.piCompactsItself = {};
  for (const earlier of ["none", "completed", "failed"]) {
    await rm(join(root, "compacts-itself"), { force: true });
    setContextTokens(TOKENS_BEFORE_COMPACTION);
    const { id } = await createAgent(`Earlier-${earlier}`);
    await waitForProvider(
      "the reading before Pi compacts itself",
      () => contextState(id)?.usage?.usedTokens === TOKENS_BEFORE_COMPACTION,
    );
    if (earlier === "failed") writeFileSync(join(root, "compact-fails"), "");
    if (earlier !== "none") await compactByHand(id, null);
    if (earlier === "completed") {
      setContextTokens(TOKENS_BEFORE_COMPACTION);
      await runCauseEffect(agents.sendMessage({ agentId: id, text: "Message after the compaction." }));
      await waitForProvider(
        "the reading after the compaction",
        () => isIdle(agents, id) && contextState(id)?.usage?.usedTokens === TOKENS_BEFORE_COMPACTION,
      );
    }
    const before = contextState(id)?.compaction;
    if ((before?.status ?? "none") !== earlier)
      report.failures.push(`The earlier compaction is ${before?.status}, not ${earlier}.`);
    writeFileSync(join(root, "compacts-itself"), "");
    const prompts = await logged("prompt");
    await runCauseEffect(agents.sendMessage({ agentId: id, text: "Next message." }));
    await waitForProvider("the turn that Pi compacts to start", async () => (await logged("prompt")) > prompts);
    await waitForProvider("the turn that Pi compacts to end", () => isIdle(agents, id));
    const state = contextState(id);
    const seen = {
      status: state?.compaction?.status ?? null,
      beforeTokens: state?.compaction?.beforeTokens ?? null,
      usedTokens: state?.usage?.usedTokens ?? null,
    };
    report.piCompactsItself[earlier] = seen;
    if (state?.compaction?.id === before?.id)
      report.failures.push(`Pi's own compaction (earlier: ${earlier}) has no record of its own.`);
    if (seen.status !== "completed" || seen.beforeTokens !== TOKENS_BEFORE_COMPACTION || seen.usedTokens !== null)
      report.failures.push(`After Pi compacts itself (earlier: ${earlier}), the state is ${JSON.stringify(seen)}.`);
  }

  await rm(join(root, "compacts-itself"), { force: true });
  await rm(join(root, "compact-fails"), { force: true });
  await longTurnsAfterCompactions();
  await signInEndsWithPendingCompaction();

  report.passed = report.failures.length === 0;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  await rm(root, { recursive: true, force: true });
  process.stdout.write(await writeProviderReport(OUT, report));
  if (!report.passed) process.exitCode = 1;
}
