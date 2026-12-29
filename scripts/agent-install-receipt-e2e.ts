import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgentMarketplaceProfile,
  AgentSummary,
  AvatarImageInput,
  InstallMarketplaceAgentInput,
  InstallMarketplaceAgentResult,
  MarketplaceAgentDetail,
} from "@openbot/contracts/ipc";
import { encodeTeamProtocolV1CurrentEvent } from "@openbot/contracts/team-protocol/v1-adapter";
import { encodeTeamProtocolV8CurrentHttpResponse } from "@openbot/contracts/team-protocol/v8-adapter";
import { Effect, Exit, Schema } from "effect";
import { AgentLifecycleFailed } from "../src/backend/agent-service";
import { AgentStore as DesktopAgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { type AgentMarketplaceFailure, AgentMarketplaceService } from "../src/main/agent-marketplace-service";
import { CentralAuthOperationError } from "../src/main/central-auth-effects";
import { SkillMarketplaceFailure } from "../src/main/skill-marketplace-service";

type AgentMarketplaceDependencies = ConstructorParameters<typeof AgentMarketplaceService>;
type AgentStore = AgentMarketplaceDependencies[1];
type SkillStore = AgentMarketplaceDependencies[2];
type RoutineInput = Parameters<AgentStore["createRoutine"]>[0];

interface ScenarioOptions {
  receiptDefect?: boolean;
  receiptInterrupt?: boolean;
  receiptFailure?: boolean;
  skillFailure?: boolean;
  update?: boolean;
  modifiedSkills?: boolean;
  keptRoutine?: boolean;
  renamedRoutine?: boolean;
  receiptAttempts?: number;
}

interface ScenarioState {
  service: AgentMarketplaceService;
  result: Exit.Exit<InstallMarketplaceAgentResult, AgentMarketplaceFailure>;
  agents: Map<string, AgentSummary>;
  routines: Map<string, RoutineInput>;
  skillInstalls: string[];
  skillUninstalls: string[];
  receipts: string[];
}

interface CaseReport {
  name: string;
  status: "pass" | "fail";
  receiptAttempts: number;
  receipts: number;
  agents: number;
  routines: number;
  reason?: string;
}

const decodeReceipt = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ receiptId: Schema.String })));

function failureReason(error: unknown, phase: string): string {
  if (error instanceof assert.AssertionError) return `Assertion failed during ${phase}.`;
  return `An operation failed during ${phase}.`;
}

const detail: MarketplaceAgentDetail = {
  id: "receipt-listing",
  versionId: "receipt-listing-version-2",
  name: "Receipt Agent",
  title: "Receipt tester",
  description: "Test install receipts.",
  creatorName: "Test Author",
  version: 2,
  installs: 0,
  featured: false,
  avatarSeed: "receipt-agent",
  avatarHue: null,
  avatarUrl: null,
  skillCount: 1,
  routineCount: 1,
  activeRoutineCount: 1,
  updatedAt: "2026-10-17T00:00:00.000Z",
  skills: [
    {
      skillId: "receipt-skill",
      versionId: "receipt-skill-version-1",
      slug: "receipt-skill",
      name: "Skill",
      version: 1,
    },
  ],
  routines: [
    {
      name: "Daily check",
      instruction: "Check the receipts.",
      active: true,
      schedule: { kind: "interval", amount: 1, unit: "days", anchorAt: "2026-10-17T00:00:00.000Z" },
    },
  ],
};
const pausedDetail: MarketplaceAgentDetail = {
  ...detail,
  activeRoutineCount: 0,
  routines: detail.routines.map((routine) => ({ ...routine, active: false })),
};
const timezone = "UTC";
const DROPPED_SKILL_ID = "receipt-dropped-skill";
const report: { status: "running" | "pass" | "fail"; cases: CaseReport[] } = { status: "running", cases: [] };

function summary(id: string, workspace: string, values: Partial<AgentSummary>): AgentSummary {
  return {
    id,
    name: "Old name",
    title: "",
    description: "",
    notifications: false,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    threadId: null,
    workspacePath: workspace,
    preview: "",
    updatedAt: null,
    avatarSeed: id,
    avatarHue: null,
    avatarUrl: null,
    ...values,
  };
}

function assertSaved(state: Pick<ScenarioState, "agents" | "routines">, agentId: string): AgentSummary {
  const agent = state.agents.get(agentId);
  assert.ok(agent);
  assert.equal(agent.name, detail.name);
  assert.equal(agent.title, detail.title);
  assert.equal(agent.description, detail.description);
  const source = agent.marketplaceSource;
  assert.ok(source);
  assert.equal(source.listingId, detail.id);
  assert.equal(source.versionId, detail.versionId);
  assert.equal(source.version, detail.version);
  assert.deepEqual(source.skillIds, [detail.skills[0]?.skillId]);
  assert.equal(source.routineIds.length, detail.routines.length);
  for (const routineId of source.routineIds) {
    const routine = state.routines.get(routineId);
    assert.ok(routine);
    assert.equal(routine.agentId, agentId);
    assert.equal(routine.name, detail.routines[0]?.name);
    assert.equal(routine.timezone, timezone);
  }
  return agent;
}

async function scenario(
  name: string,
  options: ScenarioOptions,
  check: (state: ScenarioState, input: InstallMarketplaceAgentInput) => Promise<void>,
): Promise<void> {
  const workspace = await mkdtemp(join(tmpdir(), "openbot-agent-receipt-"));
  const agents = new Map<string, AgentSummary>();
  const routines = new Map<string, RoutineInput>();
  const editedRoutineIds = new Set<string>();
  const skillInstalls: string[] = [];
  const skillUninstalls: string[] = [];
  const receipts: string[] = [];
  let phase = "service setup";
  let receiptAttempts = 0;
  const listing = options.keptRoutine ? pausedDetail : detail;
  const resource = `/v1/marketplace/agents/${detail.id}`;
  function acceptReceipt(body: RequestInit["body"]): Effect.Effect<{ installed: true }, CentralAuthOperationError> {
    receiptAttempts += 1;
    assert.ok(typeof body === "string", "Receipt body must be a string.");
    const receipt = decodeReceipt(body);
    const installed = [...agents.values()].filter(
      ({ marketplaceSource }) => marketplaceSource?.listingId === detail.id,
    );
    assert.equal(installed.length, 1);
    const [agent] = installed;
    assert.ok(agent);
    assertSaved({ agents, routines }, agent.id);
    if (options.receiptDefect) return Effect.die(new Error("Test receipt defect."));
    if (options.receiptInterrupt) return Effect.interrupt;
    receipts.push(receipt.receiptId);
    if (options.receiptFailure) return Effect.fail(new CentralAuthOperationError({ cause: "test-receipt" }));
    return Effect.succeed({ installed: true });
  }
  const auth: AgentMarketplaceDependencies[0] = {
    resolveApiUrl: (path) => new URL(path, "https://example.invalid").href,
    downloadAuthorized: () => Effect.die(new Error("The agent listing has no downloadable avatar.")),
    requestAuthorized(path, request, parse) {
      return Effect.suspend(() => {
        if (request.method === "GET") {
          assert.equal(path, `${resource}/listing`);
          return Effect.succeed(parse(listing));
        }
        assert.equal(request.method, "POST");
        assert.equal(path, `${resource}/install`);
        return Effect.map(acceptReceipt(request.body), parse);
      });
    },
  };
  const agentStore: AgentStore = {
    listAgents: () => [...agents.values()],
    listRoutines: (agentId) =>
      [...routines]
        .filter(([, routine]) => routine.agentId === agentId)
        .map(([id, { name, instruction, active, schedule }]) => ({
          id,
          name,
          instruction,
          active,
          trigger: { schedule },
          createdAt: "2026-10-01T00:00:00.000Z",
          updatedAt: editedRoutineIds.has(id) ? "2026-10-02T00:00:00.000Z" : "2026-10-01T00:00:00.000Z",
        })),
    createAgentProfile: (profile) =>
      Effect.sync(() => {
        const agent = summary(randomUUID(), workspace, profile);
        agents.set(agent.id, agent);
        return agent;
      }),
    updateAgent: ({ agentId, ...profile }) =>
      Effect.sync(() => {
        const agent = agents.get(agentId);
        assert.ok(agent);
        const next = { ...agent, ...profile };
        agents.set(agentId, next);
        return next;
      }),
    resolveAvatar: () => null,
    setAvatar: (agentId, image) =>
      Effect.sync(() => {
        assert.equal(image, null);
        const agent = agents.get(agentId);
        assert.ok(agent);
        return agent;
      }),
    createRoutine: (routine) => {
      const id = randomUUID();
      routines.set(id, routine);
      return { id };
    },
    deleteRoutine: ({ routineId }) => Effect.sync(() => void routines.delete(routineId)),
    setMarketplaceSource: (agentId, source) => {
      const agent = agents.get(agentId);
      assert.ok(agent);
      const next = { ...agent, marketplaceSource: source };
      agents.set(agentId, next);
      return next;
    },
    deleteAgent: (agentId) =>
      Effect.sync(() => {
        agents.delete(agentId);
        for (const [id, routine] of routines) if (routine.agentId === agentId) routines.delete(id);
      }),
  };
  const changed = (skillId: string) => ({
    skillId,
    slug: skillId,
    name: skillId,
    installedVersion: 1,
    availableVersion: 2,
    state: "modified" as const,
  });
  const skillStore: SkillStore = {
    listInstalled: () =>
      Effect.succeed(
        options.modifiedSkills ? [changed(detail.skills[0]?.skillId ?? ""), changed(DROPPED_SKILL_ID)] : [],
      ),
    installVersion: ({ skillId, versionId }) =>
      options.skillFailure
        ? Effect.fail(new SkillMarketplaceFailure({ cause: "test-skill" }))
        : Effect.sync(() => void skillInstalls.push(`${skillId}@${versionId}`)),
    uninstall: ({ skillId }) => Effect.sync(() => void skillUninstalls.push(skillId)),
  };
  try {
    const service = new AgentMarketplaceService(auth, agentStore, skillStore);
    const input: InstallMarketplaceAgentInput = { listingId: detail.id, timezone, receiptId: randomUUID() };
    if (options.update) {
      const oldRoutineId = randomUUID();
      const old = summary("receipt-old-agent", workspace, {
        marketplaceSource: {
          listingId: detail.id,
          versionId: "receipt-listing-version-1",
          version: 1,
          skillIds: options.modifiedSkills ? [DROPPED_SKILL_ID] : [],
          routineIds: [oldRoutineId],
          profile: {
            name: "Old name",
            title: "",
            description: "",
            avatarSeed: "receipt-old-agent",
            avatarHue: null,
            avatarSha256: null,
          },
        },
      });
      agents.set(old.id, old);
      routines.set(oldRoutineId, {
        agentId: old.id,
        name: options.keptRoutine
          ? (detail.routines[0]?.name ?? "")
          : options.renamedRoutine
            ? "My check"
            : "Old routine",
        instruction: "Run the old routine.",
        active: true,
        timezone: options.keptRoutine ? "Europe/Warsaw" : timezone,
        schedule: { kind: "interval", amount: 1, unit: "hours", anchorAt: "2026-10-01T00:00:00.000Z" },
      });
      if (options.renamedRoutine) editedRoutineIds.add(oldRoutineId);
      input.agentId = old.id;
    }
    phase = "install";
    const result = await Effect.runPromiseExit(service.install(input));
    const state: ScenarioState = { service, result, agents, routines, skillInstalls, skillUninstalls, receipts };
    phase = "case checks";
    await check(state, input);
    phase = "receipt attempt count check";
    assert.equal(receiptAttempts, options.receiptAttempts ?? 1);
    report.cases.push({
      name,
      status: "pass",
      receiptAttempts,
      receipts: receipts.length,
      agents: agents.size,
      routines: routines.size,
    });
  } catch (error) {
    const reason = failureReason(error, phase);
    report.cases.push({
      name,
      status: "fail",
      reason,
      receiptAttempts,
      receipts: receipts.length,
      agents: agents.size,
      routines: routines.size,
    });
    process.stderr.write(`FAIL: ${name}: ${reason}\n`);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

function addedAgent(state: ScenarioState, input: InstallMarketplaceAgentInput): AgentSummary {
  assert.ok(Exit.isSuccess(state.result));
  const agent = assertSaved(state, state.result.value.agent.id);
  assert.deepEqual(state.result.value.agent, agent);
  assert.equal(state.agents.size, 1);
  assert.equal(state.routines.size, detail.routines.length);
  assert.deepEqual(state.skillInstalls, [`${detail.skills[0]?.skillId}@${detail.skills[0]?.versionId}`]);
  assert.deepEqual(state.receipts, [input.receiptId]);
  return agent;
}

function keptAfterReceiptError(state: ScenarioState): void {
  assert.ok(Exit.isFailure(state.result));
  assert.equal(state.agents.size, 1);
  const [agent] = state.agents.values();
  assertSaved(state, agent?.id ?? "");
  assert.deepEqual(state.receipts, []);
}

await scenario("successful receipt", {}, async (state, input) => {
  addedAgent(state, input);
});
await scenario("failed receipt after commit", { receiptFailure: true }, async (state, input) => {
  const agent = addedAgent(state, input);
  const again = await Effect.runPromise(
    state.service.install({ ...input, agentId: agent.id, receiptId: randomUUID() }),
  );
  assert.deepEqual(again.agent, agent);
  assert.equal(state.agents.size, 1);
  assert.deepEqual(state.receipts, [input.receiptId]);
});
await scenario("skill install failure", { skillFailure: true, receiptAttempts: 0 }, async (state) => {
  assert.ok(Exit.isFailure(state.result));
  assert.ok(!Exit.hasDies(state.result) && !Exit.hasInterrupts(state.result));
  assert.equal(state.agents.size, 0);
  assert.equal(state.routines.size, 0);
  assert.deepEqual(state.receipts, []);
});
await scenario("update sends no receipt", { update: true, receiptAttempts: 0 }, async (state, input) => {
  assert.ok(Exit.isSuccess(state.result));
  assert.equal(state.result.value.agent.id, input.agentId);
  assertSaved(state, input.agentId ?? "");
  assert.equal(state.agents.size, 1);
  assert.equal(state.routines.size, detail.routines.length);
  assert.deepEqual(state.receipts, []);
});
await scenario(
  "update keeps changed skills",
  { update: true, modifiedSkills: true, receiptAttempts: 0 },
  async (state, input) => {
    assert.ok(Exit.isSuccess(state.result));
    const agent = assertSaved(state, input.agentId ?? "");
    assert.equal(agent.marketplaceSource?.versionId, detail.versionId);
    assert.deepEqual(state.skillInstalls, []);
    assert.deepEqual(state.skillUninstalls, []);
  },
);
await scenario(
  "update keeps an enabled routine",
  { update: true, keptRoutine: true, receiptAttempts: 0 },
  async (state, input) => {
    assert.ok(Exit.isSuccess(state.result));
    const source = state.agents.get(input.agentId ?? "")?.marketplaceSource;
    assert.equal(source?.versionId, detail.versionId);
    assert.equal(source?.routineIds.length, 1);
    assert.equal(state.routines.size, 1);
    const kept = state.routines.get(source?.routineIds[0] ?? "");
    assert.ok(kept);
    assert.equal(kept.active, true);
    assert.equal(kept.instruction, "Run the old routine.");
    assert.equal(kept.timezone, "Europe/Warsaw");
    assert.deepEqual(kept.schedule, {
      kind: "interval",
      amount: 1,
      unit: "hours",
      anchorAt: "2026-10-01T00:00:00.000Z",
    });
  },
);
await scenario(
  "update keeps a renamed routine",
  { update: true, renamedRoutine: true, receiptAttempts: 0 },
  async (state, input) => {
    assert.ok(Exit.isSuccess(state.result));
    assertSaved(state, input.agentId ?? "");
    assert.equal(state.routines.size, 2);
    assert.ok([...state.routines.values()].some((routine) => routine.name === "My check" && routine.active));
  },
);
await scenario("receipt defect", { receiptDefect: true }, async (state) => {
  assert.ok(Exit.hasDies(state.result));
  keptAfterReceiptError(state);
});
await scenario("receipt interruption", { receiptInterrupt: true }, async (state) => {
  assert.ok(Exit.hasInterrupts(state.result));
  keptAfterReceiptError(state);
});

interface ProfileCase {
  store: DesktopAgentStore;
  agentId: string;
  publish(values: Partial<MarketplaceAgentDetail>, picture: Uint8Array | null): void;
  failDownloads(): void;
  failNext(step: "avatar" | "source"): void;
  install(): Promise<AgentSummary>;
  setSavedProfile(profile: AgentMarketplaceProfile | undefined): void;
  agent(): AgentSummary;
  picture(): Promise<Uint8Array | null>;
}

const png = (label: string): Uint8Array =>
  Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.from(label)]);
const image = (label: string): AvatarImageInput => ({ mimeType: "image/png", bytes: png(label) });
const firstListing: MarketplaceAgentDetail = {
  ...detail,
  versionId: "profile-version-1",
  version: 1,
  name: "Reviewer",
  title: "Security",
  description: "Review the code.",
  avatarSeed: "publisher-face",
  avatarHue: null,
  skills: [],
  routines: [],
};
const secondListing = {
  versionId: "profile-version-2",
  version: 2,
  name: "Reviewer 2",
  title: "Security lead",
  description: "Review all of the code.",
  avatarSeed: "publisher-face-2",
};
const profileOf = ({ name, title, description, avatarSeed, avatarHue }: AgentSummary) => ({
  name,
  title,
  description,
  avatarSeed,
  avatarHue,
});
const publisherProfile = {
  name: secondListing.name,
  title: secondListing.title,
  description: secondListing.description,
  avatarSeed: secondListing.avatarSeed,
  avatarHue: null,
};

async function profileScenario(name: string, check: (state: ProfileCase) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "openbot-agent-profile-"));
  const database = new OpenBotDatabase(join(root, "state"));
  const replaceAgents = database.replaceAgents.bind(database);
  database.replaceAgents = (...change) => {
    if (change[2] === "agent.marketplace-source-updated" && failsNow("source")) throw new Error("test-source");
    replaceAgents(...change);
  };
  const openStore = () => new DesktopAgentStore(join(root, "state"), join(root, "home"), database);
  let store = openStore();
  let listing = firstListing;
  let picture: Uint8Array | null = png("publisher");
  let offline = false;
  let failing: "avatar" | "source" | null = null;
  const failsNow = (step: "avatar" | "source") => {
    if (failing !== step) return false;
    failing = null;
    return true;
  };
  const lifecycle = <A>(operation: Effect.Effect<A, { readonly cause: unknown }>) =>
    Effect.mapError(operation, ({ cause }) => new AgentLifecycleFailed({ operation: "test profile", cause }));
  const service = new AgentMarketplaceService(
    {
      resolveApiUrl: (path) => new URL(path, "https://example.invalid").href,
      downloadAuthorized: () =>
        offline || !picture
          ? Effect.fail(new CentralAuthOperationError({ cause: "test-download" }))
          : Effect.succeed(picture),
      requestAuthorized: (_path, request, parse) =>
        Effect.sync(() =>
          parse(
            request.method === "GET" ? { ...listing, avatarUrl: picture ? "/picture" : null } : { installed: true },
          ),
        ),
    },
    {
      listAgents: () => store.list(),
      listRoutines: () => [],
      createAgentProfile: (profile) =>
        lifecycle(
          store
            .createAgent(profile)
            .pipe(Effect.flatMap(({ id }) => store.updateAgent({ agentId: id, title: profile.title ?? "" }))),
        ),
      updateAgent: (input) => lifecycle(store.updateAgent(input)),
      resolveAvatar: (agentId) => store.resolveAvatar(agentId),
      setAvatar: (agentId, avatar) =>
        failsNow("avatar")
          ? Effect.fail(new AgentLifecycleFailed({ operation: "test profile", cause: "test-avatar" }))
          : lifecycle(store.setAvatar(agentId, avatar)),
      createRoutine: () => ({ id: randomUUID() }),
      deleteRoutine: () => Effect.void,
      setMarketplaceSource: (agentId, source) => store.setMarketplaceSource(agentId, source),
      deleteAgent: (agentId) => lifecycle(Effect.asVoid(store.deleteAgent(agentId))),
    },
    { listInstalled: () => Effect.succeed([]), installVersion: () => Effect.void, uninstall: () => Effect.void },
  );
  let phase = "profile setup";
  try {
    await runCauseEffect(store.initialize());
    const install = async (agentId?: string) =>
      (
        await Effect.runPromise(
          service.install({ listingId: detail.id, timezone, receiptId: randomUUID(), ...(agentId ? { agentId } : {}) }),
        )
      ).agent;
    const { id: agentId } = await install();
    phase = "profile checks";
    await check({
      get store() {
        return store;
      },
      agentId,
      publish(values, nextPicture) {
        listing = { ...listing, ...values };
        picture = nextPicture;
      },
      failDownloads() {
        offline = true;
      },
      failNext(step) {
        failing = step;
      },
      async install() {
        store = openStore();
        await runCauseEffect(store.initialize());
        assert.equal((await install(agentId)).id, agentId);
        const updated = store.get(agentId);
        assert.ok(updated);
        return updated;
      },
      setSavedProfile(profile) {
        const source = store.get(agentId)?.marketplaceSource;
        assert.ok(source);
        const { profile: _saved, ...released } = source;
        store.setMarketplaceSource(agentId, { ...released, ...(profile ? { profile } : {}) });
      },
      agent() {
        const agent = store.get(agentId);
        assert.ok(agent);
        return agent;
      },
      async picture() {
        const file = store.resolveAvatar(agentId);
        return file ? new Uint8Array(await readFile(file.path)) : null;
      },
    });
    report.cases.push({ name, status: "pass", receiptAttempts: 1, receipts: 1, agents: 1, routines: 0 });
  } catch (error) {
    const reason = failureReason(error, phase);
    report.cases.push({ name, status: "fail", reason, receiptAttempts: 1, receipts: 1, agents: 1, routines: 0 });
    process.stderr.write(`FAIL: ${name}: ${reason}\n${error instanceof Error ? error.message : ""}\n`);
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
}

await profileScenario("update follows the publisher for an unchanged profile", async (state) => {
  state.publish(secondListing, png("publisher 2"));
  assert.deepEqual(profileOf(await state.install()), publisherProfile);
  assert.deepEqual(await state.picture(), png("publisher 2"));
  state.publish({ versionId: "profile-version-3", version: 3 }, null);
  await state.install();
  assert.equal(await state.picture(), null);
});
await profileScenario("updates keep a changed name and picture", async (state) => {
  await runCauseEffect(state.store.updateAgent({ agentId: state.agentId, name: "My reviewer" }));
  await runCauseEffect(state.store.setAvatar(state.agentId, image("mine")));
  state.publish(secondListing, null);
  const kept = { ...publisherProfile, name: "My reviewer", avatarSeed: firstListing.avatarSeed };
  assert.deepEqual(profileOf(await state.install()), kept);
  assert.deepEqual(await state.picture(), png("mine"));
  state.publish({ versionId: "profile-version-3", version: 3, title: "Third title" }, png("publisher 3"));
  assert.deepEqual(profileOf(await state.install()), { ...kept, title: "Third title" });
  assert.deepEqual(await state.picture(), png("mine"));
});
for (const [part, change] of [
  ["face", { avatarSeed: "my-face" }],
  ["color", { avatarColor: "#123456" as const }],
] as const) {
  await profileScenario(`update keeps a changed ${part}`, async (state) => {
    await runCauseEffect(state.store.setAvatar(state.agentId, null));
    const mine = await runCauseEffect(state.store.updateAgent({ agentId: state.agentId, ...change }));
    state.publish(secondListing, png("publisher 2"));
    const updated = await state.install();
    assert.deepEqual(profileOf(updated), {
      ...publisherProfile,
      avatarSeed: mine.avatarSeed,
      avatarHue: mine.avatarHue,
    });
    assert.equal(updated.avatarColor, mine.avatarColor);
    assert.equal(await state.picture(), null);
  });
}
await profileScenario("update keeps every value of an older install that is different", async (state) => {
  await runCauseEffect(state.store.updateAgent({ agentId: state.agentId, name: "My reviewer" }));
  await runCauseEffect(state.store.setAvatar(state.agentId, image("mine")));
  state.setSavedProfile(undefined);
  const before = profileOf(state.agent());
  state.publish(secondListing, null);
  const updated = await state.install();
  assert.deepEqual(profileOf(updated), before);
  assert.deepEqual(await state.picture(), png("mine"));
  assert.equal(updated.marketplaceSource?.versionId, secondListing.versionId);
  assert.equal(updated.marketplaceSource?.profile?.name, secondListing.name);
});
await profileScenario("the same version saves the original of an older install", async (state) => {
  const original = state.agent().marketplaceSource?.profile;
  await runCauseEffect(state.store.updateAgent({ agentId: state.agentId, name: "My reviewer" }));
  state.setSavedProfile(undefined);
  assert.deepEqual((await state.install()).marketplaceSource?.profile, original);
  state.publish(secondListing, png("publisher 2"));
  assert.deepEqual(profileOf(await state.install()), { ...publisherProfile, name: "My reviewer" });
  assert.deepEqual(await state.picture(), png("publisher 2"));
});
await profileScenario("the same version still opens with no picture download", async (state) => {
  state.setSavedProfile(undefined);
  state.failDownloads();
  const agent = await state.install();
  assert.equal(agent.id, state.agentId);
  assert.equal(agent.marketplaceSource?.profile, undefined);
});
await profileScenario("update replaces a picture with no file", async (state) => {
  const file = state.store.resolveAvatar(state.agentId);
  assert.ok(file);
  await rm(file.path);
  state.publish(secondListing, png("publisher 2"));
  await state.install();
  assert.deepEqual(await state.picture(), png("publisher 2"));
});
await profileScenario("update keeps a picture that it cannot read", async (state) => {
  await runCauseEffect(state.store.setAvatar(state.agentId, image("mine")));
  const file = state.store.resolveAvatar(state.agentId);
  assert.ok(file);
  await rename(file.path, `${file.path}.kept`);
  await mkdir(file.path);
  state.publish(secondListing, png("publisher 2"));
  await assert.rejects(state.install());
  await rmdir(file.path);
  await rename(`${file.path}.kept`, file.path);
  assert.deepEqual(await state.picture(), png("mine"));
  assert.equal(state.agent().marketplaceSource?.versionId, firstListing.versionId);
  await state.install();
  assert.deepEqual(await state.picture(), png("mine"));
});
for (const step of ["avatar", "source"] as const) {
  await profileScenario(`a failed ${step} step does not freeze the profile`, async (state) => {
    const before = profileOf(state.agent());
    state.publish(secondListing, png("publisher 2"));
    state.failNext(step);
    await assert.rejects(state.install());
    assert.deepEqual(profileOf(state.agent()), before);
    assert.deepEqual(await state.picture(), png("publisher"));
    state.publish({ versionId: "profile-version-3", version: 3, title: "Third title" }, png("publisher 3"));
    assert.deepEqual(profileOf(await state.install()), { ...publisherProfile, title: "Third title" });
    assert.deepEqual(await state.picture(), png("publisher 3"));
  });
}
await profileScenario("a failed update does not freeze a picture with no file", async (state) => {
  const file = state.store.resolveAvatar(state.agentId);
  assert.ok(file);
  await rm(file.path);
  state.publish(secondListing, png("publisher 2"));
  state.failNext("source");
  await assert.rejects(state.install());
  state.publish({ versionId: "profile-version-3", version: 3 }, png("publisher 3"));
  assert.deepEqual(profileOf(await state.install()), publisherProfile);
  assert.deepEqual(await state.picture(), png("publisher 3"));
});
await profileScenario("released Team API peers get the same agent as before", async (state) => {
  const current = state.agent();
  assert.ok(current.marketplaceSource?.profile);
  const encode = (agent: AgentSummary) => [
    encodeTeamProtocolV8CurrentHttpResponse("GET", "/v1/agents", 200, [agent]),
    encodeTeamProtocolV1CurrentEvent({ type: "agents-changed", agents: [agent] }),
  ];
  const encoded = encode(current);
  state.setSavedProfile(undefined);
  assert.deepEqual(encoded, encode({ ...state.agent(), updatedAt: current.updatedAt }));
  assert.ok(!JSON.stringify(encoded).includes("avatarSha256"));
});

report.status = report.cases.every((item) => item.status === "pass") ? "pass" : "fail";
await mkdir(".openbot-build", { recursive: true });
await writeFile(".openbot-build/agent-install-receipt-e2e.json", `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
process.exitCode = report.status === "pass" ? 0 : 1;
