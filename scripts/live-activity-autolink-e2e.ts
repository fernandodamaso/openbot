import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type AgentEvent, isAgentRuntimeSnapshot } from "@openbot/contracts/ipc";
import { LIVE_ACTIVITY_SEALED_LIMIT, type LiveActivityRelayPush } from "@openbot/contracts/live-activity-relay";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  encodeLiveActivityBytes,
  LIVE_ACTIVITY_SECRET_BYTES,
  liveActivityKeys,
} from "@openbot/team-client/live-activity-seal";
import { Effect } from "effect";
import { openSealedLiveActivity } from "../apps/mobile/src/features/live-activity/model/live-activity-open";
import { LiveActivityPushService } from "../src/main/live-activity-push";
import { markerExclusionsForCapabilities } from "../src/main/team-api/request-helpers";

type Suite = "autolink" | "inline-fence" | "code-span";
type Example = readonly [name: string, input: string, expected: string];
const root = join(import.meta.dirname, "..");
const session = "widget-session";
const memberId = "reader";
const agentId = "guide";
const name = "Guide";

function unreadReply(text: string) {
  const createdAt = "2026-11-20T12:30:00.000Z";
  const message = { text, agentId, id: "reply-1", createdAt };
  const agent = {
    name,
    id: agentId,
    preview: text,
    avatarSeed: agentId,
    avatarUrl: null,
    avatarHue: null,
    notifications: true,
    updatedAt: createdAt,
  };
  const runtime = {
    agents: [agent],
    latestMessages: [message],
    attentionComplete: true,
    work: [],
    failedTurns: [],
    activeTurns: [],
    pendingApprovals: [],
    pendingBrowserTakeovers: [],
    pendingPrompts: [],
  };
  assert(isAgentRuntimeSnapshot(runtime));
  const reads = { [agentId]: { throughMessageId: null, firstUnreadMessageId: message.id, unreadCount: 1 } };
  return { runtime, reads };
}

function localPhone(input: string) {
  const { runtime, reads } = unreadReply(input);
  const counters = { snapshotReads: 0, readStateReads: 0, relayPushes: 0 };
  const cleanup = {
    listenerAdds: 0,
    listenerRemoves: 0,
    listenersRemaining: 0,
    deadlineCleared: false,
    disposeCompleted: false,
    registrationRemoved: false,
  };
  const events = new EventEmitter<{ event: [AgentEvent] }>();
  const delivery = Promise.withResolvers<LiveActivityRelayPush>();
  const secret = randomBytes(LIVE_ACTIVITY_SECRET_BYTES);
  const host = new LiveActivityPushService({
    randomBytes,
    memberActive: (id) => id === memberId,
    send: (packet) =>
      Effect.sync(() => {
        counters.relayPushes++;
        delivery.resolve(packet);
        return "sent" as const;
      }),
    agents: {
      listAgents: () => [],
      listConversationReads() {
        counters.readStateReads++;
        return reads;
      },
      getRuntimeSnapshot() {
        counters.snapshotReads++;
        return runtime;
      },
      on(type, listener) {
        events.on(type, listener);
        cleanup.listenerAdds++;
      },
      off(type, listener) {
        events.off(type, listener);
        cleanup.listenerRemoves++;
      },
    },
  });
  const displaysReply = () => host.showsEvent(session, { kind: "reply", agentId }, null, Date.now());
  const subscribe = () => {
    const viewer = {
      memberId,
      readOptions: markerExclusionsForCapabilities(new Set()),
      hiddenAgentIds: () => new Set<string>(),
    };
    host.register(session, viewer, {
      serverId: "test-host",
      environment: "development",
      token: "94".repeat(32),
      photos: [],
      away: false,
      locale: "en",
      secret: encodeLiveActivityBytes(secret),
    });
    assert.equal(events.listenerCount("event"), 1);
    assert.equal(counters.relayPushes, 0);
    host.disconnected(session);
    assert(displaysReply());
  };
  const waitForUpdate = async () => {
    const timer = setTimeout(() => delivery.reject(new Error("The relay did not receive an update.")), 10_000);
    try {
      return await delivery.promise;
    } finally {
      clearTimeout(timer);
      cleanup.deadlineCleared = true;
    }
  };
  const dispose = async () => {
    await Effect.runPromise(host.dispose());
    cleanup.disposeCompleted = true;
    cleanup.listenersRemaining = events.listenerCount("event");
    cleanup.registrationRemoved = !displaysReply();
    assert(cleanup.registrationRemoved);
    assert.equal(cleanup.listenersRemaining, 0);
    assert.equal(cleanup.listenerAdds, 1);
    assert.equal(cleanup.listenerRemoves, 1);
  };
  return { counters, cleanup, subscribe, waitForUpdate, dispose, keys: liveActivityKeys(secret) };
}

function widgetText(body: string, keys: ReturnType<typeof liveActivityKeys>) {
  const encode = encodeLiveActivityBytes;
  const json = openSealedLiveActivity(body, encode(keys.seal), encode(keys.tag));
  assert(json);
  const data = JSON.parse(json);
  assert(isDynamicRecord(data));
  assert.equal(data.mode, "message");
  assert.equal(data.title, name);
  assert.equal(data.detailMarkdown, true);
  assert.equal(data.compact, "1");
  assert(typeof data.detail === "string");
  return data.detail;
}

async function exercise([label, input, expected]: Example) {
  const phone = localPhone(input);
  let stage = "setup";
  let observedDetail: string | null = null;
  let relay: { event: string; priority: number; sealedLength: number } | null = null;
  try {
    phone.subscribe();
    stage = "relay";
    const { event, priority, sealed, environment } = await phone.waitForUpdate();
    relay = { event, priority, sealedLength: sealed?.length ?? 0 };
    assert.equal(event, "update");
    assert.equal(environment, "development");
    assert(sealed && sealed.length <= LIVE_ACTIVITY_SEALED_LIMIT);
    assert(phone.counters.snapshotReads > 0);
    assert(phone.counters.readStateReads > 0);
    stage = "decrypt";
    observedDetail = widgetText(sealed, phone.keys);
    stage = "displayed-detail";
    assert.doesNotMatch(observedDetail, /[\uD800-\uDFFF\uFFFD]/u);
    assert.equal(observedDetail, expected);
    stage = "complete";
  } catch {
    process.exitCode = 1;
  } finally {
    try {
      await phone.dispose();
    } catch {
      stage = "cleanup";
    }
  }
  return {
    name: label,
    input,
    expected,
    observedDetail,
    relay,
    ...phone.counters,
    cleanup: phone.cleanup,
    stage,
    passed: stage === "complete",
  };
}

async function recordSources(suite: Suite, hashes: Record<string, string>) {
  const modules = [
    "dynamic-island-coordinator",
    "dynamic-island-presentation",
    "agent-message-text",
    "live-activity-props",
    "live-activity-text",
    "message-summary",
    "live-activity-seal",
  ];
  const sources = new Set([
    `scripts/live-activity-${suite}-e2e.ts`,
    "scripts/live-activity-autolink-e2e.ts",
    "src/main/live-activity-push.ts",
    "src/main/team-api/request-helpers.ts",
    "apps/mobile/src/features/live-activity/model/live-activity-open.ts",
    ...modules.map((module) => `packages/team-client/src/${module}.ts`),
  ]);
  for (const file of sources) {
    const bytes = await readFile(join(root, file));
    hashes[file] = createHash("sha256").update(bytes).digest("hex");
  }
}

export async function checkWidgetReplies(suite: Suite, examples: readonly Example[]) {
  const args = process.argv.slice(2);
  const match = /^--phase=([A-Za-z0-9][A-Za-z0-9_-]{0,63})$/u.exec(args[0] ?? "--phase=before");
  const phase = args.length <= 1 ? match?.[1] : undefined;
  const folder = phase ?? "invalid-arguments";
  const output = join(root, ".openbot-build", `live-activity-${suite}-e2e`, folder);
  const cases: Awaited<ReturnType<typeof exercise>>[] = [];
  const sourceHashes: Record<string, string> = {};
  let status = "invalid-arguments";
  if (phase) {
    try {
      await recordSources(suite, sourceHashes);
      for (const example of examples) cases.push(await exercise(example));
      status = cases.length > 0 && cases.every((item) => item.passed) ? "pass" : "fail";
    } catch {
      status = "setup-failure";
    }
  }
  const passed = status === "pass";
  const report = {
    phase: folder,
    status,
    passed,
    surface: "A disconnected phone reads the host's Live Activity update in the widget.",
    transport: "The test captures the sealed update in a local relay.",
    cases,
    sourceHashes,
  };
  const path = join(output, "report.json");
  await mkdir(output, { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${passed ? "PASS" : "FAIL"}: ${path}\n`);
  if (!passed) process.exitCode = 1;
}

if (import.meta.main) {
  const guide = "https://example.org/help";
  const literal = `Type \`<${guide}>\`.`;
  await checkWidgetReplies("autolink", [
    ["autolink", `Open <${guide}>.`, `Open ${guide}.`],
    ["http-autolink", "<http://example.org/news> is ready.", "http://example.org/news is ready."],
    ["code-span", literal, literal],
    ["plain-url", `Open ${guide}.`, `Open ${guide}.`],
    ["labeled-link", `Open [Help](${guide}).`, "Open Help."],
    ["html", "<b>Save</b><br />then close.", "Save then close."],
  ]);
}
