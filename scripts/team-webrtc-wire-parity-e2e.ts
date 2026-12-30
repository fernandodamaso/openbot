import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import type { AgentEvent, AgentSummary, ConversationMessage } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  createTeamProtocolV2Request,
  decodeTeamProtocolSupportV9,
  decodeTeamProtocolSupportV10,
  decodeTeamProtocolV2EventFrame,
  encodeTeamProtocolV2Frame,
  TEAM_PROTOCOL_V2_MAX_JSON_DEPTH,
  TEAM_PROTOCOL_V2_MAX_JSON_ENTRIES,
  TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES,
  TEAM_PROTOCOL_V10,
  teamCapabilitiesForProtocol,
  teamCapabilityLists,
} from "@openbot/contracts/team-protocol";
import { CONDITIONAL_READ_CAPABILITY } from "@openbot/contracts/team-protocol/conditional-read-v1";
import {
  LARGE_AGENT_LISTS_CAPABILITY,
  supportsTeamSemanticTags,
  TEAM_AGENT_ACTIVITY_CAPABILITY,
} from "@openbot/contracts/team-protocol/current";
import {
  deflateTeamFrame,
  FRAME_DEFLATE_MAX_INFLATED_BYTES,
  FRAME_DEFLATE_MIN_BYTES,
  inflateTeamFrame,
} from "@openbot/contracts/team-protocol/frame-deflate-v1";
import { LIBRARY_FOLDERS_ROUTES } from "@openbot/contracts/team-protocol/library-folders-v1";
import { optionalTeamEvent } from "@openbot/contracts/team-protocol/optional-events";
import {
  createTeamProtocolV4Event,
  encodeTeamProtocolV4WebRtcHttpResponse,
} from "@openbot/contracts/team-protocol/v4-webrtc-adapter";
import { TEAM_LOCAL_PROVIDERS_CAPABILITY } from "@openbot/contracts/team-protocol/v5";
import {
  createTeamProtocolV5Event,
  encodeTeamProtocolV5WebRtcHttpResponse,
} from "@openbot/contracts/team-protocol/v5-webrtc-adapter";
import { TEAM_CURSOR_CLINE_CAPABILITY } from "@openbot/contracts/team-protocol/v6";
import {
  createTeamProtocolV6Event,
  encodeTeamProtocolV6WebRtcHttpResponse,
} from "@openbot/contracts/team-protocol/v6-webrtc-adapter";
import { TEAM_PI_MUSE_CAPABILITY } from "@openbot/contracts/team-protocol/v7";
import {
  createTeamProtocolV7Event,
  encodeTeamProtocolV7WebRtcHttpResponse,
} from "@openbot/contracts/team-protocol/v7-webrtc-adapter";
import { TEAM_OPEN_PROVIDERS_CAPABILITY } from "@openbot/contracts/team-protocol/v8";
import {
  createTeamProtocolV8Event,
  encodeTeamProtocolV8WebRtcHttpResponse,
} from "@openbot/contracts/team-protocol/v8-webrtc-adapter";
import { createOpenBotLogger } from "@openbot/logging";
import { encodeTeamWebRtcPayload, TeamWebRtcPayloadDecoder } from "@openbot/team-client/webrtc-framing";
import { plugin as bunPlugin } from "bun";
import { Deferred, Effect } from "effect";
import { WebSocketServer, type WebSocket as WsSocket } from "ws";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build/team-webrtc-wire-parity-e2e");
const beforeRef = process.argv.find((argument) => argument.startsWith("--before="))?.slice("--before=".length);

type Outcome = { ok: unknown } | { error: string };
type ModuleExports = ReadonlyMap<string, unknown>;

const CODEC_MODULES = [
  "v2-adapter",
  "v3-webrtc-adapter",
  "v4-webrtc-adapter",
  "v5-webrtc-adapter",
  "v6-webrtc-adapter",
  "v7-webrtc-adapter",
  "v8-webrtc-adapter",
  "v9-webrtc-adapter",
  "v10-webrtc-adapter",
];
const CODEC_NAME = /^(?:encode|decode)TeamProtocolV\d+(?:WebRtc|Current)Http(?:Request|Response)$/u;

const NO_BODY_GET_PATHS = [
  "/v1/compatibility",
  "/v1/identity",
  "/v1/me",
  "/v1/team/presence",
  "/v1/remote-screen/capabilities",
  "/v1/direct/threads",
  "/v1/messages/search?query=hello",
  "/v1/browser/tabs",
  "/v1/browser/control",
  "/v1/team/members",
  "/v1/team/invites",
  "/v1/team/sessions",
  "/v1/agents/status",
  "/v1/sidebar-layout",
  "/v1/agents/usage",
  "/v1/agents/models",
  "/v1/agents",
  "/v1/agents/conversation-reads",
  "/v1/attachments/att-1",
  "/v1/shared-files",
  "/v1/workspace-files",
  "/v1/direct/conversations/conv-1",
  "/v1/direct/conversations/conv-1/page?before=10",
  "/v1/agents/agent-1/avatar",
  "/v1/agents/agent-1/skills",
  "/v1/agents/agent-1/memories",
  "/v1/agents/agent-1/routines",
  "/v1/agents/agent-1/routines/routine-1/runs",
  "/v1/agents/agent-1/conversation?limit=20",
  "/v1/agents/agent-1/conversation-page?before=msg-1",
  "/v1/agents/agent-1/queue",
];
const REQUEST_ROUTES: ReadonlyArray<readonly [string, string]> = [
  ...NO_BODY_GET_PATHS.map((path) => ["GET", path] as const),
  ["GET", "/v1/agents/agent-1/analytics"],
  ["GET", "/v1/analytics?range=7d"],
  ["GET", "/v1/agents/agent-1/usage"],
  ["GET", "/v1/channels"],
  ["GET", "/v1/agents/agent-1/unknown"],
  ["GET", "/v1/remote-screen/sessions/session-1/viewer-state"],
  ["DELETE", "/v1/attachments/att-1"],
  ["DELETE", "/v1/remote-screen/sessions/session-1"],
  ["DELETE", "/v1/agents/agent-1"],
  ["DELETE", "/v1/agents/agent-1/avatar"],
  ["DELETE", "/v1/agents/agent-1/memories"],
  ["DELETE", "/v1/agents/agent-1/memories/memory-1"],
  ["DELETE", "/v1/agents/agent-1/routines/routine-1"],
  ["DELETE", "/v1/channels/channel-1"],
  ["POST", "/v1/agents/agent-1/routines/routine-1/test"],
  ["POST", "/v1/remote-screen/sessions/session-1/viewer"],
  ["POST", "/v1/remote-screen/sessions/session-1/authorize"],
  ["POST", "/v1/remote-screen/sessions/session-1/moonlight/pair"],
  ["POST", "/v1/agents/agent-1/conversation/unread"],
  ["POST", "/v1/agents/agent-1/duplicate"],
  ["POST", "/v1/agents/agent-1/queue/edit"],
  ["POST", "/v1/agents/agent-1/messages"],
];
const REQUEST_VALUES: ReadonlyArray<readonly [string, unknown]> = [
  ["undefined", undefined],
  ["null", null],
  ["empty", {}],
  ["field", { a: 1 }],
  ["botId", { botId: "agent-1" }],
  ["agentId", { agentId: "agent-1" }],
  ["array", []],
  ["string", "text"],
  ["number", 0],
  ["function", () => 1],
  ["message", { text: "hello", attachments: [] }],
  ["queue-edit", { deliveryId: "delivery-1", editId: "edit-1" }],
];
const OPTIONS: ReadonlyArray<readonly [string, Record<string, boolean>]> = [
  ["default", {}],
  ["semantic-tags", { preserveSemanticTags: true }],
];
const RESPONSE_STATUSES = [200, 204, 404];
const RESPONSE_VALUES: ReadonlyArray<readonly [string, unknown]> = [
  ["undefined", undefined],
  ["null", null],
  ["empty", {}],
  ["ok", { ok: true }],
  ["error", { error: "Not found." }],
  ["coded-error", { error: "Not found.", code: "not_found" }],
  ["viewer", { url: "https://viewer.invalid/", token: "viewer-token" }],
];

const SYNC_VERSION = "AAAAAAAAAAAAAAAA";
const SYNC_LOG_META = { agentId: "agent-1", revision: 3, readState: { lastReadMessageId: "msg-1" } };

function logChangesWithMeta(meta: unknown) {
  return {
    type: "sync-log-changes",
    log: "messages.v1:agent-1",
    rows: [],
    deletes: [],
    cursor: "12.abc",
    reset: false,
    olderCursor: null,
    synced: true,
    meta,
  };
}
const SYNC_CLIENT_MESSAGES: ReadonlyArray<readonly [string, unknown]> = [
  ["subscribe", { type: "sync-subscribe", collection: "agents.v1", have: [["agent-1", SYNC_VERSION]], more: false }],
  ["subscribe-no-more", { type: "sync-subscribe", collection: "agents.v1", have: [] }],
  ["subscribe-param", { type: "sync-subscribe", collection: "messages.v1:agent-1", have: [], more: true }],
  ["unsubscribe", { type: "sync-unsubscribe", collection: "agents.v1" }],
  ["barrier", { type: "sync-barrier", id: "barrier-1" }],
  ["log-subscribe", { type: "sync-log-subscribe", log: "messages.v1:agent-1", after: "12.abc", limit: 50 }],
  ["log-subscribe-start", { type: "sync-log-subscribe", log: "messages.v1:agent-1", limit: 50 }],
  ["log-older", { type: "sync-log-older", log: "messages.v1:agent-1", id: "page-1", before: "12.abc", limit: 50 }],
  ["bad-collection", { type: "sync-subscribe", collection: "Agents V1", have: [], more: false }],
  ["bad-have", { type: "sync-subscribe", collection: "agents.v1", have: [["agent-1"]], more: false }],
  ["bad-barrier-id", { type: "sync-barrier", id: "a b" }],
  ["bad-limit", { type: "sync-log-subscribe", log: "messages.v1:agent-1", after: null, limit: 0 }],
  ["unknown-type", { type: "sync-replace", collection: "agents.v1" }],
];
const SYNC_SERVER_MESSAGES: ReadonlyArray<readonly [string, unknown]> = [
  [
    "changes",
    {
      type: "sync-changes",
      collection: "agents.v1",
      upserts: [{ key: "agent-1", version: SYNC_VERSION, value: { name: "Agent" } }],
      deletes: ["agent-2"],
      synced: true,
    },
  ],
  ["barrier", { type: "sync-barrier", id: "barrier-1" }],
  ["unavailable", { type: "sync-unavailable", collection: "agents.v1" }],
  [
    "log-changes",
    {
      type: "sync-log-changes",
      log: "messages.v1:agent-1",
      rows: [{ key: "msg-1", order: "0000000001", value: { text: "hello" } }],
      deletes: [],
      cursor: "12.abc",
      reset: false,
      olderCursor: null,
      synced: true,
      references: [{ key: "att-1", value: { name: "a.txt" } }],
    },
  ],
  ["log-changes-meta", logChangesWithMeta(SYNC_LOG_META)],
  ["bad-log-changes-meta-size", logChangesWithMeta({ text: "x".repeat(1_024 * 1_024) })],
  ["bad-log-changes-meta-list", logChangesWithMeta([SYNC_LOG_META])],
  [
    "log-page",
    {
      type: "sync-log-page",
      log: "messages.v1:agent-1",
      id: "page-1",
      rows: [],
      olderCursor: null,
      done: true,
    },
  ],
  ["bad-changes", { type: "sync-changes", collection: "agents.v1", upserts: [{ key: "agent-1" }], deletes: [] }],
];

const NONCES = { clientNonce: "c".repeat(22), hostNonce: "h".repeat(22) };
const COMPATIBILITY_REQUEST = { capabilities: ["sync.v1", "large-agent-lists.v1"], client: "desktop" };
const INLINE_SYNC = [
  { type: "sync-subscribe", collection: "agents.v1", have: [["agent-1", SYNC_VERSION]], more: false },
];
const INLINE_COMPATIBILITY = { status: 200, body: { appVersion: "1.0.0", protocol: { minimum: 1, maximum: 10 } } };
const INLINE_AUTH_FRAMES: ReadonlyArray<readonly [string, unknown, "ok" | "error"]> = [
  [
    "complete-compatibility",
    { version: 2, type: "auth-complete", ...NONCES, compatibilityRequest: COMPATIBILITY_REQUEST },
    "ok",
  ],
  [
    "complete-sync",
    {
      version: 2,
      type: "auth-complete",
      ...NONCES,
      compatibilityRequest: {
        capabilities: COMPATIBILITY_REQUEST.capabilities,
        absent: ["file-request-id.v1"],
        client: COMPATIBILITY_REQUEST.client,
      },
      sync: INLINE_SYNC,
    },
    "ok",
  ],
  [
    "confirmed-compatibility",
    { version: 2, type: "auth-confirmed", ...NONCES, compatibility: INLINE_COMPATIBILITY },
    "ok",
  ],
  [
    "confirmed-sync",
    {
      version: 2,
      type: "auth-confirmed",
      ...NONCES,
      compatibility: INLINE_COMPATIBILITY,
      initialSyncAccepted: true,
    },
    "ok",
  ],
  ["bad-sync-without-request", { version: 2, type: "auth-complete", ...NONCES, sync: INLINE_SYNC }, "error"],
  [
    "bad-sync-not-list",
    { version: 2, type: "auth-complete", ...NONCES, compatibilityRequest: COMPATIBILITY_REQUEST, sync: {} },
    "error",
  ],
  [
    "bad-sync-message",
    {
      version: 2,
      type: "auth-complete",
      ...NONCES,
      compatibilityRequest: COMPATIBILITY_REQUEST,
      sync: [{ type: "sync-subscribe", collection: "Agents V1", have: [] }],
    },
    "error",
  ],
  [
    "bad-sync-unknown-message",
    {
      version: 2,
      type: "auth-complete",
      ...NONCES,
      compatibilityRequest: COMPATIBILITY_REQUEST,
      sync: [{ type: "sync-replace", collection: "agents.v1" }],
    },
    "error",
  ],
  [
    "bad-sync-too-long",
    {
      version: 2,
      type: "auth-complete",
      ...NONCES,
      compatibilityRequest: COMPATIBILITY_REQUEST,
      sync: Array.from({ length: 257 }, () => INLINE_SYNC[0]),
    },
    "error",
  ],
  ["bad-request-not-object", { version: 2, type: "auth-complete", ...NONCES, compatibilityRequest: [] }, "error"],
  [
    "bad-request-capability",
    { version: 2, type: "auth-complete", ...NONCES, compatibilityRequest: { capabilities: [1] } },
    "error",
  ],
  [
    "bad-request-too-many",
    {
      version: 2,
      type: "auth-complete",
      ...NONCES,
      compatibilityRequest: { capabilities: Array.from({ length: 257 }, (_, index) => `capability-${index}`) },
    },
    "error",
  ],
  [
    "bad-request-client",
    {
      version: 2,
      type: "auth-complete",
      ...NONCES,
      compatibilityRequest: { ...COMPATIBILITY_REQUEST, client: "a b" },
    },
    "error",
  ],
  ["bad-status", { version: 2, type: "auth-confirmed", ...NONCES, compatibility: { status: 99, body: {} } }, "error"],
  [
    "bad-status-fraction",
    { version: 2, type: "auth-confirmed", ...NONCES, compatibility: { status: 200.5, body: {} } },
    "error",
  ],
  ["bad-no-body", { version: 2, type: "auth-confirmed", ...NONCES, compatibility: { status: 200 } }, "error"],
  [
    "bad-accepted-false",
    {
      version: 2,
      type: "auth-confirmed",
      ...NONCES,
      compatibility: INLINE_COMPATIBILITY,
      initialSyncAccepted: false,
    },
    "error",
  ],
  ["bad-accepted-alone", { version: 2, type: "auth-confirmed", ...NONCES, initialSyncAccepted: true }, "error"],
];

const FRAMES: ReadonlyArray<readonly [string, unknown]> = [
  ["request", { version: 2, type: "request", requestId: "r-1", operation: "http.request", payload: { method: "GET" } }],
  ["response", { version: 2, type: "response", requestId: "r-1", result: { status: 200, body: {} } }],
  [
    "response-error",
    {
      version: 2,
      type: "response",
      requestId: "r-1",
      error: { code: "client_update_required", message: "Update.", retryable: false, status: 426 },
    },
  ],
  [
    "auth-init",
    {
      version: 2,
      type: "auth-init",
      ticket: "ticket-1",
      clientPublicKey: "key",
      clientNonce: "nonce",
      signature: "sig",
    },
  ],
  ["auth-ready", { version: 2, type: "auth-ready", clientNonce: "c", hostNonce: "h", signature: "s" }],
  ["auth-complete", { version: 2, type: "auth-complete", clientNonce: "c", hostNonce: "h" }],
  ["auth-confirmed", { version: 2, type: "auth-confirmed", clientNonce: "c", hostNonce: "h" }],
  ["event", { version: 2, type: "event", sequence: 3, payload: { type: "agent.status" } }],
  ["event-ack", { version: 2, type: "event-ack", throughSequence: 3 }],
  ["event-reset", { version: 2, type: "event-reset", nextSequence: 4 }],
  [
    "event-control",
    { version: 2, type: "event-control", control: { type: "team-typing", botId: "agent-1", typing: true } },
  ],
  [
    "file-open",
    {
      version: 2,
      type: "file-open",
      transferId: "t-1",
      name: "a.txt",
      size: 3,
      mimeType: "text/plain",
      sha256: "a".repeat(64),
    },
  ],
  ["file-ack", { version: 2, type: "file-ack", transferId: "t-1", receivedThrough: 3 }],
  ["file-complete", { version: 2, type: "file-complete", transferId: "t-1" }],
  ["file-cancel", { version: 2, type: "file-cancel", transferId: "t-1", reason: "cancelled" }],
  ["wrong-version", { version: 3, type: "request", requestId: "r-1", operation: "x", payload: null }],
  ["no-request-id", { version: 2, type: "request", operation: "http.request", payload: null }],
  ...SYNC_CLIENT_MESSAGES.map(
    ([label, control]) => [`sync-control ${label}`, { version: 2, type: "event-control", control }] as const,
  ),
  ...SYNC_SERVER_MESSAGES.map(
    ([label, payload]) => [`sync-event ${label}`, { version: 2, type: "event", sequence: 5, payload }] as const,
  ),
  ...INLINE_AUTH_FRAMES.map(([label, frame]) => [`inline-auth ${label}`, frame] as const),
  ["legacy auth-complete", { version: 2, type: "auth-complete", ...NONCES }],
  ["legacy auth-confirmed", { version: 2, type: "auth-confirmed", ...NONCES }],
];

function outcome(run: () => unknown): Outcome {
  try {
    const value = run();
    return { ok: value instanceof Uint8Array ? Buffer.from(value).toString("hex") : value };
  } catch (error) {
    return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

async function loadModule(source: string, name: string): Promise<ModuleExports> {
  return new Map(Object.entries(await import(join(source, "team-protocol", `${name}.ts`))));
}

function exported(module: ModuleExports, name: string): (...input: unknown[]) => unknown {
  const fn = module.get(name);
  if (typeof fn !== "function") throw new Error(`${name} is not exported.`);
  return (...input) => fn(...input);
}

function call(module: ModuleExports, name: string, ...input: unknown[]): Outcome {
  return outcome(() => exported(module, name)(...input));
}

async function runCorpus(source: string): Promise<Record<string, Outcome>> {
  const results: Record<string, Outcome> = {};
  for (const moduleName of CODEC_MODULES) {
    const module = await loadModule(source, moduleName);
    for (const name of [...module.keys()].filter((key) => CODEC_NAME.test(key)).sort()) {
      const isResponse = name.endsWith("Response");
      for (const [method, path] of REQUEST_ROUTES) {
        if (isResponse) {
          for (const status of RESPONSE_STATUSES)
            for (const [label, value] of RESPONSE_VALUES)
              results[`${moduleName}.${name} ${method} ${path} ${status} ${label}`] = call(
                module,
                name,
                method,
                path,
                status,
                value,
              );
          continue;
        }
        for (const [label, value] of REQUEST_VALUES)
          for (const [optionLabel, options] of OPTIONS)
            results[`${moduleName}.${name} ${method} ${path} ${label} ${optionLabel}`] = call(
              module,
              name,
              method,
              path,
              value,
              options,
            );
      }
    }
  }
  const adapter = await loadModule(source, "v2-adapter");
  for (const [method, path] of REQUEST_ROUTES)
    for (const [label, value] of REQUEST_VALUES)
      results[`v2-adapter.createTeamProtocolV2Request ${method} ${path} ${label}`] = call(
        adapter,
        "createTeamProtocolV2Request",
        "request-1",
        "http.request",
        { method, path, body: value },
      );
  for (const [label, value] of RESPONSE_VALUES)
    results[`v2-adapter.createTeamProtocolV2Response ${label}`] = call(
      adapter,
      "createTeamProtocolV2Response",
      "request-1",
      { status: 200, body: value },
    );

  const framing = await loadModule(source, "v2");
  for (const name of [
    "TEAM_PROTOCOL_V2",
    "TEAM_PROTOCOL_V2_CHANNELS",
    "TEAM_PROTOCOL_V2_MAX_FILE_BYTES",
    "TEAM_PROTOCOL_V2_MAX_FILE_SET_BYTES",
    "TEAM_PROTOCOL_V2_MAX_BINARY_FRAME_BYTES",
    "TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES",
  ])
    results[`framing.${name}`] = { ok: framing.get(name) };
  for (const [label, frame] of FRAMES) {
    results[`framing.encodeTeamProtocolV2Frame ${label}`] = call(framing, "encodeTeamProtocolV2Frame", frame);
    for (const decoder of [
      "decodeTeamProtocolV2RpcFrame",
      "decodeTeamProtocolV2AuthFrame",
      "decodeTeamProtocolV2EventFrame",
      "decodeTeamProtocolV2FileControlFrame",
    ])
      results[`framing.${decoder} ${label}`] = call(framing, decoder, JSON.stringify(frame));
  }
  results["framing.encodeTeamProtocolV2Frame oversize"] = call(framing, "encodeTeamProtocolV2Frame", {
    version: 2,
    type: "response",
    requestId: "r-1",
    result: "x".repeat(2 * 1024 * 1024),
  });
  const chunk = { transferId: "t-1", offset: 65_536, bytes: new Uint8Array([1, 2, 3, 250]) };
  results["framing.encodeTeamProtocolV2FileChunk"] = call(framing, "encodeTeamProtocolV2FileChunk", chunk);
  results["framing.encodeTeamProtocolV2FileChunk limit"] = call(framing, "encodeTeamProtocolV2FileChunk", chunk, 8);
  results["framing.decodeTeamProtocolV2FileChunk"] = outcome(() => {
    const encoded = exported(framing, "encodeTeamProtocolV2FileChunk")(chunk);
    const decoded = exported(framing, "decodeTeamProtocolV2FileChunk")(encoded);
    return JSON.parse(
      JSON.stringify(decoded, (_key, value) =>
        value instanceof Uint8Array ? Buffer.from(value).toString("hex") : value,
      ),
    );
  });
  results["framing.decodeTeamProtocolV2FileChunk bad"] = call(
    framing,
    "decodeTeamProtocolV2FileChunk",
    new Uint8Array([3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 97, 1]),
  );
  results["framing.teamProtocolV2AuthenticationTranscript"] = call(framing, "teamProtocolV2AuthenticationTranscript", {
    hostId: "host-1",
    sessionId: "session-1",
    ticket: "ticket-1",
    clientPublicKey: "key",
    clientNonce: "c",
    hostNonce: "h",
    clientFingerprint: "cf",
    hostFingerprint: "hf",
  });
  results["framing.decodeTeamProtocolV2Json nested"] = call(framing, "decodeTeamProtocolV2Json", {
    a: [1, "b", null, { c: true }],
  });
  results["framing.decodeTeamProtocolV2Json NaN"] = call(framing, "decodeTeamProtocolV2Json", Number.NaN);
  if (!existsSync(join(source, "team-protocol", "sync-v1.ts"))) return results;
  const sync = await loadModule(source, "sync-v1");
  for (const [label, message] of SYNC_CLIENT_MESSAGES)
    results[`sync-v1.decodeSyncClientMessage ${label}`] = call(sync, "decodeSyncClientMessage", message);
  for (const [label, message] of SYNC_SERVER_MESSAGES)
    results[`sync-v1.decodeSyncServerMessage ${label}`] = call(sync, "decodeSyncServerMessage", message);
  return results;
}

function isBodylessRoute(method: string, path: string): boolean {
  const pathname = new URL(path, "http://openbot.invalid").pathname;
  return (
    method === "GET" ||
    method === "DELETE" ||
    (method === "POST" && /^\/v1\/agents\/[^/]+\/routines\/[^/]+\/test$/u.test(pathname)) ||
    /^\/v1\/remote-screen\/sessions\/[^/]+\/(?:viewer|authorize|viewer-state|moonlight(?:\/.*)?)$/u.test(pathname)
  );
}

function bodylessMismatches(results: Record<string, Outcome>): string[] {
  const mismatches: string[] = [];
  let compared = 0;
  for (const [key, value] of Object.entries(results)) {
    const match = /^v(\d+)-webrtc-adapter\.(encode|decode)TeamProtocolV\d+WebRtcHttpRequest (\S+) (\S+) (.+)$/u.exec(
      key,
    );
    if (!match) continue;
    const [, version, direction, method, path, rest] = match;
    if (Number(version) < 4 || !method || !path || !isBodylessRoute(method, path)) continue;
    const v3 = results[`v3-webrtc-adapter.${direction}TeamProtocolV3WebRtcHttpRequest ${method} ${path} ${rest}`];
    compared += 1;
    if (JSON.stringify(value) !== JSON.stringify(v3)) mismatches.push(key);
  }
  if (compared === 0) throw new Error("No bodyless request was compared.");
  process.stdout.write(`bodyless frames compared with the v3 codec: ${compared}\n`);
  return mismatches;
}

function syncExpectations(): ReadonlyArray<readonly [string, "ok" | "null" | "error"]> {
  const refused = (label: string) => label.startsWith("bad-");
  return [
    ...SYNC_CLIENT_MESSAGES.flatMap(([label]) => [
      [
        `framing.decodeTeamProtocolV2EventFrame sync-control ${label}`,
        refused(label) || label === "unknown-type" ? "error" : "ok",
      ] as const,
      [
        `sync-v1.decodeSyncClientMessage ${label}`,
        refused(label) ? "error" : label === "unknown-type" ? "null" : "ok",
      ] as const,
    ]),
    ...SYNC_SERVER_MESSAGES.flatMap(([label]) => [
      [`framing.decodeTeamProtocolV2EventFrame sync-event ${label}`, "ok"] as const,
      [`sync-v1.decodeSyncServerMessage ${label}`, refused(label) ? "error" : "ok"] as const,
    ]),
  ];
}

function inlineAuthMismatches(results: Record<string, Outcome>): string[] {
  const mismatches: string[] = [];
  for (const [label, frame, expected] of INLINE_AUTH_FRAMES) {
    const key = `framing.decodeTeamProtocolV2AuthFrame inline-auth ${label}`;
    const result = results[key];
    if (!result) {
      mismatches.push(key);
      continue;
    }
    if (expected === "error") {
      if (!("error" in result)) mismatches.push(key);
      const encoded = results[`framing.encodeTeamProtocolV2Frame inline-auth ${label}`];
      if (!encoded || !("error" in encoded)) mismatches.push(`framing.encodeTeamProtocolV2Frame inline-auth ${label}`);
      continue;
    }
    if (!("ok" in result) || JSON.stringify(result.ok) !== JSON.stringify(frame)) mismatches.push(key);
  }
  for (const label of ["auth-complete", "auth-confirmed"]) {
    const key = `framing.decodeTeamProtocolV2AuthFrame legacy ${label}`;
    const result = results[key];
    if (
      !result ||
      !("ok" in result) ||
      JSON.stringify(result.ok) !== JSON.stringify({ version: 2, type: label, ...NONCES })
    )
      mismatches.push(key);
  }
  return mismatches;
}

function legacyInlineAuthMismatches(results: Record<string, Outcome>): string[] {
  return INLINE_AUTH_FRAMES.filter(([, , expected]) => expected === "ok")
    .map(([label, frame]) => {
      const key = `framing.decodeTeamProtocolV2AuthFrame inline-auth ${label}`;
      const type = frame !== null && typeof frame === "object" && "type" in frame ? frame.type : "";
      const result = results[key];
      return result && "ok" in result && JSON.stringify(result.ok) === JSON.stringify({ version: 2, type, ...NONCES })
        ? null
        : key;
    })
    .filter((key) => key !== null);
}

function syncMismatches(results: Record<string, Outcome>): string[] {
  const mismatches = syncExpectations()
    .filter(([key, expected]) => {
      const result = results[key];
      if (!result) return true;
      if ("error" in result) return expected !== "error";
      return expected !== (result.ok === null ? "null" : "ok");
    })
    .map(([key]) => key);
  const metaKey = "sync-v1.decodeSyncServerMessage log-changes-meta";
  const decoded = results[metaKey];
  const kept = decoded && "ok" in decoded && isDynamicRecord(decoded.ok) ? decoded.ok.meta : undefined;
  if (JSON.stringify(kept) !== JSON.stringify(SYNC_LOG_META)) mismatches.push(`${metaKey} meta`);
  return mismatches;
}

const FRAME_HEADER_BYTES = 17;

function chunkFrame(messageId: number, total: number, offset: number, type: number, chunk: Uint8Array): ArrayBuffer {
  const frame = new Uint8Array(FRAME_HEADER_BYTES + chunk.byteLength);
  const view = new DataView(frame.buffer);
  view.setUint32(0, 0x4f425732);
  view.setUint32(4, messageId);
  view.setUint32(8, total);
  view.setUint32(12, offset);
  frame[16] = type;
  frame.set(chunk, FRAME_HEADER_BYTES);
  return frame.buffer;
}

function decodeAll(frames: ReadonlyArray<string | ArrayBuffer>): string | ArrayBuffer | undefined {
  const decoder = new TeamWebRtcPayloadDecoder();
  let result: string | ArrayBuffer | undefined;
  for (const frame of frames) result = decoder.push(frame);
  return result;
}

function wireBytes(frames: ReadonlyArray<string | ArrayBuffer>): number {
  return frames.reduce(
    (total, frame) => total + (typeof frame === "string" ? Buffer.byteLength(frame) : frame.byteLength),
    0,
  );
}

function frameTypes(frames: ReadonlyArray<string | ArrayBuffer>): number[] {
  return [...new Set(frames.map((frame) => (typeof frame === "string" ? 0 : (new Uint8Array(frame)[16] ?? -1))))];
}

function rejects(run: () => unknown, pattern: RegExp): boolean {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof Error && pattern.test(error.message);
  }
}

function realisticJson(items: number): string {
  return JSON.stringify({
    version: 2,
    type: "response",
    requestId: "r-1",
    result: {
      status: 200,
      body: {
        messages: Array.from({ length: items }, (_, index) => ({
          id: `msg-${index}`,
          role: index % 2 === 0 ? "user" : "assistant",
          text: `Message ${index}: the agent read the workspace files and wrote a short summary of the changes.`,
          createdAt: 1_765_000_000_000 + index * 1_000,
          attachments: [],
        })),
      },
    },
  });
}

function frameDeflateCases(): Record<string, boolean> {
  const large = realisticJson(2_000);
  const small = JSON.stringify({ version: 2, type: "event-ack", throughSequence: 12 });
  const random = randomBytes(48 * 1024).toString("base64");
  const results: Record<string, boolean> = {};
  for (const maximum of [16 * 1024, 64 * 1024, 256 * 1024]) {
    const plain = encodeTeamWebRtcPayload(large, maximum, 7);
    const compressed = encodeTeamWebRtcPayload(large, maximum, 7, { deflate: true });
    results[`round trip of a large JSON frame at ${maximum} bytes`] =
      decodeAll(compressed) === large && frameTypes(compressed).join() === "3";
    results[`deflate sends fewer bytes at ${maximum} bytes`] = wireBytes(compressed) < wireBytes(plain) / 4;
    results[`deflate off keeps the released frames at ${maximum} bytes`] =
      JSON.stringify(frameTypes(plain)) === JSON.stringify(maximum >= Buffer.byteLength(large) ? [0] : [1]) &&
      decodeAll(plain) === large;
  }
  results["a frame under the threshold stays a raw string"] =
    JSON.stringify(encodeTeamWebRtcPayload(small, 256 * 1024, 1, { deflate: true })) === JSON.stringify([small]) &&
    Buffer.byteLength(small) < FRAME_DEFLATE_MIN_BYTES;
  const randomFrames = encodeTeamWebRtcPayload(random, 256 * 1024, 1, { deflate: true });
  results["base64 file text round trips and gets smaller"] =
    decodeAll(randomFrames) === random && wireBytes(randomFrames) < Buffer.byteLength(random);
  const binary = randomBytes(4096).buffer;
  const binaryFrames = encodeTeamWebRtcPayload(binary, 1024, 1, { deflate: true });
  results["binary payloads are not compressed"] = frameTypes(binaryFrames).join() === "2";
  const bytes = new TextEncoder().encode(large);
  results["fflate output inflates with node:zlib"] =
    Buffer.from(inflateRawSync(deflateTeamFrame(bytes))).toString("utf8") === large;
  results["node:zlib output inflates with the frame decoder"] =
    new TextDecoder().decode(inflateTeamFrame(deflateRawSync(bytes, { level: 3 }))) === large;
  const valid = deflateTeamFrame(bytes);
  const corrupted = new Uint8Array(valid);
  for (let index = 2; index < corrupted.byteLength; index += 7) corrupted[index] = (corrupted[index] ?? 0) ^ 0xff;
  results["a corrupted compressed frame is refused"] = rejects(
    () => decodeAll([chunkFrame(9, corrupted.byteLength, 0, 3, corrupted)]),
    /invalid|larger/u,
  );
  const truncated = valid.subarray(0, Math.floor(valid.byteLength / 2));
  results["a truncated compressed frame is refused"] = rejects(
    () => decodeAll([chunkFrame(9, truncated.byteLength, 0, 3, truncated)]),
    /invalid/u,
  );
  const bomb = deflateTeamFrame(new Uint8Array(64 * 1024 * 1024));
  results["a compressed frame over 2 MiB is refused"] =
    bomb.byteLength < 128 * 1024 &&
    rejects(() => decodeAll([chunkFrame(9, bomb.byteLength, 0, 3, bomb)]), /larger than the protocol limit/u);
  const limit = new Uint8Array(FRAME_DEFLATE_MAX_INFLATED_BYTES).fill(0x20);
  const atLimit = deflateTeamFrame(limit);
  const decodedAtLimit = decodeAll([chunkFrame(9, atLimit.byteLength, 0, 3, atLimit)]);
  results["a compressed frame of exactly 2 MiB is accepted"] =
    typeof decodedAtLimit === "string" && decodedAtLimit.length === FRAME_DEFLATE_MAX_INFLATED_BYTES;
  const overLimit = deflateTeamFrame(new Uint8Array(FRAME_DEFLATE_MAX_INFLATED_BYTES + 1).fill(0x20));
  results["a compressed frame of 2 MiB and one byte is refused"] = rejects(
    () => decodeAll([chunkFrame(9, overLimit.byteLength, 0, 3, overLimit)]),
    /larger than the protocol limit/u,
  );
  const invalidText = deflateTeamFrame(new Uint8Array([0xc3, 0x28, 0xa0, 0xa1]));
  results["compressed text that is not UTF-8 is refused"] = rejects(
    () => decodeAll([chunkFrame(9, invalidText.byteLength, 0, 3, invalidText)]),
    /./u,
  );
  results["an unknown frame type is refused"] = rejects(
    () => decodeAll([chunkFrame(9, valid.byteLength, 0, 4, valid)]),
    /invalid/u,
  );
  const split = encodeTeamWebRtcPayload(large, 4 * 1024, 11, { deflate: true });
  results["fragments of a compressed frame must be contiguous"] =
    split.length > 2 &&
    rejects(() => {
      const decoder = new TeamWebRtcPayloadDecoder();
      decoder.push(split[0] ?? "");
      decoder.push(split[2] ?? "");
    }, /contiguous/u);
  return results;
}

function completes(run: () => boolean): boolean {
  try {
    return run();
  } catch {
    return false;
  }
}

function fragmentPauseCases(): Record<string, boolean> {
  const text = realisticJson(2_000);
  const frames = encodeTeamWebRtcPayload(text, 64 * 1024, 21);
  const pause = 10 * 60_000;
  const limitReached = /Too many WebRTC payloads/u;
  const chunk = new Uint8Array(1024);
  const decodes = (decoder: TeamWebRtcPayloadDecoder, arrivesAt: (index: number) => number) => {
    let result: string | ArrayBuffer | undefined;
    frames.forEach((frame, index) => {
      result = decoder.push(frame, arrivesAt(index));
    });
    return result === text;
  };
  const decodesAfterHalves = (count: number, total: number, now: number) => {
    const decoder = new TeamWebRtcPayloadDecoder();
    for (let id = 101; id <= 100 + count; id += 1) decoder.push(chunkFrame(id, total, 0, 2, chunk), 0);
    return decodes(decoder, () => now);
  };
  const large = 2 * 1024 * 1024;
  return {
    "a payload completes after long pauses between its fragments":
      frames.length > 2 && completes(() => decodes(new TeamWebRtcPayloadDecoder(), (index) => index * pause)),
    "a new payload replaces abandoned ones at the count limit": completes(() => decodesAfterHalves(16, 4096, pause)),
    "a new payload replaces abandoned ones at the size limit": completes(() => decodesAfterHalves(4, large, pause)),
    "the count limit holds for recent payloads": rejects(() => decodesAfterHalves(16, 4096, 1_000), limitReached),
    "the size limit holds for recent payloads": rejects(() => decodesAfterHalves(4, large, 1_000), limitReached),
  };
}

function failedCases(results: Record<string, boolean>): string[] {
  return Object.entries(results)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
}

async function hostPeerPassthroughCases(): Promise<Record<string, boolean>> {
  bunPlugin({
    name: "team-webrtc-wire-parity-electron",
    setup(build) {
      build.module("electron", () => ({
        exports: {
          ipcMain: { handle: () => undefined, removeHandler: () => undefined },
          shell: { openExternal: async () => undefined },
          BrowserWindow: class {},
          MessageChannelMain: class {},
          webContents: { fromId: () => null },
        },
        loader: "object",
      }));
    },
  });
  const { runCauseEffect } = await import("../src/backend/effect-boundary");
  const { conditionalReadRevision } = await import("../src/main/team-api/conditional-read");
  const { TEAM_API_ENCODED_RESPONSE_HEADER, TeamApiServer, withinTeamProtocolV2JsonLimits } = await import(
    "../src/main/team-api-server"
  );
  const { TeamStore } = await import("../src/main/team-store");
  const { TeamWebRtcHostPeer } = await import("../src/main/team-webrtc-host-peer");
  const { RemoteWorkflowError } = await import("../src/main/remote-service-effects");
  const { eventAgents, eventBrowser, eventMailbox } = await import("./provider-fakes/team-api-events");
  const { authFrame, clientKeys, connectLoopbackPeer, fingerprints, LoopbackBridge, rpcResponse } = await import(
    "./webrtc-loopback-support"
  );
  const { sign } = await import("node:crypto");
  const { teamProtocolV2AuthenticationTranscript } = await import("@openbot/contracts/team-protocol");

  const results: Record<string, boolean> = {};
  const tempRoot = mkdtempSync(join(tmpdir(), "openbot-wire-parity-passthrough-"));
  const store = new TeamStore(join(tempRoot, "team.json"));
  await runCauseEffect(store.initialize());
  await runCauseEffect(store.configure("Parity Host", "owner", randomBytes(18).toString("hex")));
  const identity = store.getIdentity();
  const owner = store.listMembers()[0];
  if (!identity || !owner) throw new Error("Missing parity host identity or owner.");

  const agentId = "agent-parity";
  const threadId = "thread-parity";
  const turnId = "turn-parity";
  const createdAt = "2026-12-30T08:00:00.000Z";
  const sampleAgent: AgentSummary = {
    id: agentId,
    name: "Parity",
    title: "Wire parity agent",
    description: "Checks zero-parse passthrough across protocols.",
    notifications: true,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    threadId,
    workspacePath: join(tempRoot, "workspace"),
    preview: "Preview text",
    updatedAt: createdAt,
    avatarSeed: agentId,
    avatarHue: null,
    avatarUrl: null,
  };
  const sampleMessages: ConversationMessage[] = [
    { id: "msg-1", turnId, author: "user", text: "Hello", createdAt, status: "completed" },
    { id: "msg-2", turnId, author: "assistant", text: "World", createdAt, status: "completed" },
  ];
  const { agents: baseAgents, emit } = eventAgents([{ agentId, threadId, turnId }]);
  let snapshotAttentionComplete = true;
  let snapshotLatestText = "Latest message";
  const oversizedPlacement = Object.fromEntries(
    Array.from({ length: TEAM_PROTOCOL_V2_MAX_JSON_ENTRIES + 1 }, (_, index) => [`file-${index}`, "folder-1"]),
  );
  const server = new TeamApiServer({
    appVersion: "0.97.0",
    store,
    agents: {
      ...baseAgents,
      listAgents: () => [sampleAgent],
      getRuntimeSnapshot: () => ({
        agents: [],
        activeTurns: [{ agentId, threadId, turnId }],
        work: [],
        latestMessages: [
          {
            agentId,
            id: "msg-2",
            text: snapshotLatestText,
            createdAt,
          },
        ],
        attentionComplete: snapshotAttentionComplete,
        pendingPrompts: [],
        pendingApprovals: [],
        pendingBrowserTakeovers: [],
        failedTurns: [],
      }),
      readConversation: () =>
        Effect.succeed({ agentId, threadId, activeTurnId: null, revision: 5, messages: sampleMessages }),
      readConversationFor: () =>
        Effect.succeed({
          agentId,
          threadId,
          activeTurnId: null,
          revision: 5,
          messages: sampleMessages,
          readState: { throughMessageId: "msg-2", firstUnreadMessageId: null, unreadCount: 0 },
        }),
    },
    libraryFolders: {
      snapshot: () => ({
        revision: 1,
        folders: [{ id: "folder-1", agentId, name: "Large Folder" }],
        placement: oversizedPlacement,
      }),
      change: () => Effect.die(new Error("Unused in parity test.")),
      removeAgent: () => Effect.void,
      removeFiles: () => Effect.void,
      workflowFiles: () => Effect.succeed(new Map()),
    },
    mailbox: eventMailbox,
    browser: eventBrowser,
    logger: createOpenBotLogger("wire-parity", () => undefined),
  });
  const port = await Effect.runPromise(server.start());
  const peers: InstanceType<typeof TeamWebRtcHostPeer>[] = [];

  try {
    const legacyResponseEncoder = (protocol: number) => {
      if (protocol >= 8) return encodeTeamProtocolV8WebRtcHttpResponse;
      if (protocol === 7) return encodeTeamProtocolV7WebRtcHttpResponse;
      if (protocol === 6) return encodeTeamProtocolV6WebRtcHttpResponse;
      if (protocol === 5) return encodeTeamProtocolV5WebRtcHttpResponse;
      return encodeTeamProtocolV4WebRtcHttpResponse;
    };
    const legacyEventEncoder = (protocol: number) => {
      if (protocol >= 8) return createTeamProtocolV8Event;
      if (protocol === 7) return createTeamProtocolV7Event;
      if (protocol === 6) return createTeamProtocolV6Event;
      if (protocol === 5) return createTeamProtocolV5Event;
      return createTeamProtocolV4Event;
    };

    const capabilitiesForProtocol = (protocol: 4 | 5 | 6 | 7 | 8 | 9 | typeof TEAM_PROTOCOL_V10): string[] => {
      const base = [
        "opencode",
        "agent-runtime-snapshots",
        LARGE_AGENT_LISTS_CAPABILITY,
        TEAM_AGENT_ACTIVITY_CAPABILITY,
      ];
      if (protocol === 4) return base;
      if (protocol === 5) return [...base, TEAM_LOCAL_PROVIDERS_CAPABILITY];
      if (protocol === 6) return [...base, TEAM_LOCAL_PROVIDERS_CAPABILITY, TEAM_CURSOR_CLINE_CAPABILITY];
      if (protocol === 7)
        return [...base, TEAM_LOCAL_PROVIDERS_CAPABILITY, TEAM_CURSOR_CLINE_CAPABILITY, TEAM_PI_MUSE_CAPABILITY];
      if (protocol === 8)
        return [
          ...base,
          TEAM_LOCAL_PROVIDERS_CAPABILITY,
          TEAM_CURSOR_CLINE_CAPABILITY,
          TEAM_PI_MUSE_CAPABILITY,
          TEAM_OPEN_PROVIDERS_CAPABILITY,
        ];
      return teamCapabilitiesForProtocol(protocol).filter((capability) => capability !== CONDITIONAL_READ_CAPABILITY);
    };

    for (const protocol of [4, 5, 6, 7, 8, 9, TEAM_PROTOCOL_V10] as const) {
      const capabilities = capabilitiesForProtocol(protocol);
      const lists = protocol >= TEAM_PROTOCOL_V10 ? teamCapabilityLists(protocol, capabilities) : { capabilities };
      const capSet = new Set(capabilities);
      const peerId = `parity-v${protocol}`;
      const bridge = await connectLoopbackPeer({
        peerId,
        store,
        hostId: identity.serverId,
        appVersion: "0.97.0",
        transferDirectory: join(tempRoot, `transfers-v${protocol}`),
        port,
        memberId: owner.id,
        role: "owner",
        peers,
      });

      const sendRpc = async (path: string) => {
        const from = bridge.sent.length;
        const requestId = `req-v${protocol}-${randomUUID().slice(0, 8)}`;
        const request = createTeamProtocolV2Request(requestId, "http.request", {
          method: "GET",
          path,
          body: null,
          capabilities: [...lists.capabilities],
          ...(lists.absent?.length ? { absent: [...lists.absent] } : {}),
        });
        bridge.emit("data", peerId, "rpc", encodeTeamProtocolV2Frame(request));
        const frame = await bridge.rpcFrom(from, rpcResponse(requestId));
        const rawEntry = bridge.sent
          .slice(from)
          .find((entry) => entry.channel === "rpc" && entry.data.includes(`"${requestId}"`));
        return { requestId, frame, rawFrame: rawEntry?.data ?? "" };
      };

      const compat = await sendRpc("/v1/compatibility");
      const agentsRead = await sendRpc("/v1/agents");
      const conversationRead = await sendRpc(`/v1/agents/${agentId}/conversation`);

      const httpOk = [
        ["/v1/compatibility", compat] as const,
        ["/v1/agents", agentsRead] as const,
        [`/v1/agents/${agentId}/conversation`, conversationRead] as const,
      ].every(([path, entry]) => {
        if ("error" in entry.frame || !isDynamicRecord(entry.frame.result)) return false;
        const body = entry.frame.result.body;
        const expectedBody =
          path === "/v1/compatibility" && protocol >= TEAM_PROTOCOL_V10
            ? { ...decodeTeamProtocolSupportV10(body) }
            : path === "/v1/compatibility" && protocol === 9
              ? { ...decodeTeamProtocolSupportV9(body) }
              : legacyResponseEncoder(protocol)("GET", path, 200, body, {
                  preserveSemanticTags: supportsTeamSemanticTags(capSet),
                });
        const expectedFrame = encodeTeamProtocolV2Frame({
          version: 2,
          type: "response",
          requestId: entry.requestId,
          result: { status: 200, body: expectedBody },
        });
        return entry.rawFrame === expectedFrame;
      });
      results[`passthrough HTTP parity on protocol v${protocol}`] = httpOk;

      bridge.emit(
        "data",
        peerId,
        "events",
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "event-control",
          control: { type: "runtime-snapshot-request" },
        }),
      );
      await bridge.until(() =>
        bridge.sent.some((entry) => entry.channel === "events" && entry.data.includes('"runtime-snapshot"'))
          ? true
          : null,
      );
      const eventsBefore = bridge.sent.length;
      const parityEvents: AgentEvent[] = [
        {
          type: "conversation-delta",
          agentId,
          threadId,
          turnId,
          messageId: "msg-2",
          delta: "chunk",
          createdAt,
          revision: 6,
        },
        {
          type: "turn-progress",
          agentId,
          threadId,
          turnId,
          detail: "Working",
        },
        {
          type: "agents-changed",
          agents: [sampleAgent],
        },
        {
          type: "turn-completed",
          agentId,
          threadId,
          turnId,
          status: "completed",
        },
      ];
      for (const event of parityEvents) emit(event);
      await bridge.until(() =>
        bridge.sent
          .slice(eventsBefore)
          .some((entry) => entry.channel === "events" && entry.data.includes('"turn-completed"'))
          ? true
          : null,
      );
      const receivedEvents = bridge.sent
        .slice(eventsBefore)
        .filter((entry) => entry.channel === "events")
        .map((entry) => ({ raw: entry.data, decoded: decodeTeamProtocolV2EventFrame(entry.data) }));
      const eventTypesSeen = new Set(
        receivedEvents.flatMap(({ decoded }) =>
          decoded.type === "event" && isDynamicRecord(decoded.payload) && typeof decoded.payload.type === "string"
            ? [decoded.payload.type]
            : [],
        ),
      );
      const expectedEventTypes = ["conversation-delta", "turn-progress", "bots-changed", "turn-completed"];
      const eventParity =
        expectedEventTypes.every((type) => eventTypesSeen.has(type)) &&
        receivedEvents.every(({ raw, decoded }) => {
          if (decoded.type !== "event") return true;
          const optional = optionalTeamEvent(decoded.payload);
          const expectedFrame = encodeTeamProtocolV2Frame(
            optional
              ? decodeTeamProtocolV2EventFrame({
                  version: 2,
                  type: "event",
                  sequence: decoded.sequence,
                  payload: optional,
                })
              : legacyEventEncoder(protocol)(decoded.sequence, decoded.payload, {
                  preserveSemanticTags: supportsTeamSemanticTags(capSet),
                }),
          );
          return raw === expectedFrame;
        });
      results[`passthrough event parity on protocol v${protocol}`] = eventParity;
    }

    const v10Caps = teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10);
    const v10Lists = teamCapabilityLists(TEAM_PROTOCOL_V10, v10Caps);
    const condBridge = await connectLoopbackPeer({
      peerId: "parity-conditional",
      store,
      hostId: identity.serverId,
      appVersion: "0.97.0",
      transferDirectory: join(tempRoot, "transfers-cond"),
      port,
      memberId: owner.id,
      role: "owner",
      peers,
    });
    const req1Id = "cond-1";
    const from1 = condBridge.sent.length;
    condBridge.emit(
      "data",
      "parity-conditional",
      "rpc",
      encodeTeamProtocolV2Frame(
        createTeamProtocolV2Request(req1Id, "http.request", {
          method: "GET",
          path: "/v1/agents",
          body: null,
          capabilities: [...v10Lists.capabilities],
          ...(v10Lists.absent?.length ? { absent: [...v10Lists.absent] } : {}),
        }),
      ),
    );
    const reply1 = await condBridge.rpcFrom(from1, rpcResponse(req1Id));
    const revision1 =
      !("error" in reply1) && isDynamicRecord(reply1.result) && typeof reply1.result.revision === "string"
        ? reply1.result.revision
        : null;
    const expectedRevision =
      !("error" in reply1) && isDynamicRecord(reply1.result)
        ? conditionalReadRevision(JSON.stringify(reply1.result.body))
        : null;
    const req2Id = "cond-2";
    const from2 = condBridge.sent.length;
    condBridge.emit(
      "data",
      "parity-conditional",
      "rpc",
      encodeTeamProtocolV2Frame(
        createTeamProtocolV2Request(req2Id, "http.request", {
          method: "GET",
          path: "/v1/agents",
          body: null,
          ifRevision: revision1 ?? undefined,
          capabilities: [...v10Lists.capabilities],
          ...(v10Lists.absent?.length ? { absent: [...v10Lists.absent] } : {}),
        }),
      ),
    );
    const reply2 = await condBridge.rpcFrom(from2, rpcResponse(req2Id));
    const rawReply2 =
      condBridge.sent.slice(from2).find((entry) => entry.channel === "rpc" && entry.data.includes(`"${req2Id}"`))
        ?.data ?? "";
    results["conditional read 304 Not Modified matches wire format"] =
      revision1 !== null &&
      revision1 === expectedRevision &&
      !("error" in reply2) &&
      isDynamicRecord(reply2.result) &&
      reply2.result.status === 304 &&
      reply2.result.body === null &&
      reply2.result.revision === revision1 &&
      rawReply2 ===
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "response",
          requestId: req2Id,
          result: { status: 304, body: null, revision: revision1 },
        });

    const exactArrayAtLimit = JSON.stringify(Array.from({ length: TEAM_PROTOCOL_V2_MAX_JSON_ENTRIES }, () => 0));
    const exactArrayOverLimit = JSON.stringify(Array.from({ length: TEAM_PROTOCOL_V2_MAX_JSON_ENTRIES + 1 }, () => 0));
    const exactObjectAtLimit = JSON.stringify(
      Object.fromEntries(Array.from({ length: TEAM_PROTOCOL_V2_MAX_JSON_ENTRIES }, (_, index) => [`k${index}`, 0])),
    );
    const exactObjectOverLimit = JSON.stringify(
      Object.fromEntries(Array.from({ length: TEAM_PROTOCOL_V2_MAX_JSON_ENTRIES + 1 }, (_, index) => [`k${index}`, 0])),
    );
    const nestEmpty = (levels: number) => `${'{"a":'.repeat(levels)}{}${"}".repeat(levels)}`;
    const nestLeaf = (levels: number) => `${'{"a":'.repeat(levels)}1${"}".repeat(levels)}`;
    results["withinTeamProtocolV2JsonLimits matches V2 entry and depth boundaries"] =
      withinTeamProtocolV2JsonLimits(exactArrayAtLimit, 0) &&
      !withinTeamProtocolV2JsonLimits(exactArrayOverLimit, 0) &&
      withinTeamProtocolV2JsonLimits(exactObjectAtLimit, 0) &&
      !withinTeamProtocolV2JsonLimits(exactObjectOverLimit, 0) &&
      withinTeamProtocolV2JsonLimits(nestEmpty(TEAM_PROTOCOL_V2_MAX_JSON_DEPTH), 0) &&
      !withinTeamProtocolV2JsonLimits(nestLeaf(TEAM_PROTOCOL_V2_MAX_JSON_DEPTH + 1), 0) &&
      withinTeamProtocolV2JsonLimits(nestEmpty(TEAM_PROTOCOL_V2_MAX_JSON_DEPTH - 1), 1) &&
      !withinTeamProtocolV2JsonLimits(nestLeaf(TEAM_PROTOCOL_V2_MAX_JSON_DEPTH), 1) &&
      withinTeamProtocolV2JsonLimits('{"text":"{\\"a\\":[1,2,3],\\"b\\":\\"\\\\\\"\\"}"}', 0);

    const overEntriesId = "over-entries-1";
    const overEntriesFrom = condBridge.sent.length;
    condBridge.emit(
      "data",
      "parity-conditional",
      "rpc",
      encodeTeamProtocolV2Frame(
        createTeamProtocolV2Request(overEntriesId, "http.request", {
          method: "POST",
          path: LIBRARY_FOLDERS_ROUTES.read,
          body: {},
          capabilities: [...v10Lists.capabilities],
          ...(v10Lists.absent?.length ? { absent: [...v10Lists.absent] } : {}),
        }),
      ),
    );
    const overEntriesReply = await condBridge.rpcFrom(overEntriesFrom, rpcResponse(overEntriesId));
    const afterOverEntriesId = "after-over-entries-1";
    const afterOverEntriesFrom = condBridge.sent.length;
    condBridge.emit(
      "data",
      "parity-conditional",
      "rpc",
      encodeTeamProtocolV2Frame(
        createTeamProtocolV2Request(afterOverEntriesId, "http.request", {
          method: "GET",
          path: "/v1/agents",
          body: null,
          capabilities: [...v10Lists.capabilities],
          ...(v10Lists.absent?.length ? { absent: [...v10Lists.absent] } : {}),
        }),
      ),
    );
    const afterOverEntriesReply = await condBridge.rpcFrom(afterOverEntriesFrom, rpcResponse(afterOverEntriesId));
    results["HTTP response over 10,000 entries returns per-request 500 without breaking session"] =
      "error" in overEntriesReply &&
      overEntriesReply.error.status === 500 &&
      !("error" in afterOverEntriesReply) &&
      isDynamicRecord(afterOverEntriesReply.result) &&
      afterOverEntriesReply.result.status === 200;

    const mockHttpServer = createServer((request, response) => {
      if (request.url === "/v1/agents") {
        response.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          [TEAM_API_ENCODED_RESPONSE_HEADER]: "1",
        });
        response.end(`{"agents":[{"text":"${"a".repeat(TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES)}"}]}\n`);
        return;
      }
      if (request.url === "/v1/agents/agent-1/conversation/unread") {
        response.writeHead(204);
        response.end();
        return;
      }
      response.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ error: "Not found.", code: "not_found" }));
    });
    const mockWsServer = new WebSocketServer({ noServer: true });
    mockWsServer.on("headers", (headers) => {
      headers.push(`${TEAM_API_ENCODED_RESPONSE_HEADER}: 1`);
    });
    const mockSocketRef: { current: WsSocket | null } = { current: null };
    mockHttpServer.on("upgrade", (request, socket, head) => {
      mockWsServer.handleUpgrade(request, socket, head, (ws) => {
        mockSocketRef.current = ws;
      });
    });
    await new Promise<void>((resolveListen) => mockHttpServer.listen(0, "127.0.0.1", () => resolveListen()));
    const mockAddress = mockHttpServer.address();
    if (!mockAddress || typeof mockAddress === "string") throw new Error("Missing mock server port.");

    try {
      const oversizePeers: InstanceType<typeof TeamWebRtcHostPeer>[] = [];
      const oversizeBridge = await connectLoopbackPeer({
        peerId: "parity-oversize",
        store,
        hostId: identity.serverId,
        appVersion: "0.97.0",
        transferDirectory: join(tempRoot, "transfers-oversize"),
        port: mockAddress.port,
        memberId: owner.id,
        role: "owner",
        peers: oversizePeers,
      });
      try {
        const bigId = "big-1";
        const bigFrom = oversizeBridge.sent.length;
        oversizeBridge.emit(
          "data",
          "parity-oversize",
          "rpc",
          encodeTeamProtocolV2Frame(
            createTeamProtocolV2Request(bigId, "http.request", {
              method: "GET",
              path: "/v1/agents",
              body: null,
              capabilities: [...v10Lists.capabilities],
              ...(v10Lists.absent?.length ? { absent: [...v10Lists.absent] } : {}),
            }),
          ),
        );
        const bigReply = await oversizeBridge.rpcFrom(bigFrom, rpcResponse(bigId));
        results["oversized HTTP JSON response returns 413 response_too_large"] =
          "error" in bigReply && bigReply.error.status === 413 && bigReply.error.code === "response_too_large";

        const noContentId = "empty-204";
        const noContentFrom = oversizeBridge.sent.length;
        oversizeBridge.emit(
          "data",
          "parity-oversize",
          "rpc",
          encodeTeamProtocolV2Frame(
            createTeamProtocolV2Request(noContentId, "http.request", {
              method: "POST",
              path: "/v1/agents/agent-1/conversation/unread",
              body: {},
              capabilities: [...v10Lists.capabilities],
              ...(v10Lists.absent?.length ? { absent: [...v10Lists.absent] } : {}),
            }),
          ),
        );
        const noContentReply = await oversizeBridge.rpcFrom(noContentFrom, rpcResponse(noContentId));
        results["204 No Content response matches empty object wire shape"] =
          !("error" in noContentReply) &&
          isDynamicRecord(noContentReply.result) &&
          noContentReply.result.status === 204 &&
          JSON.stringify(noContentReply.result.body) === "{}";

        const mockWs = await new Promise<WsSocket>((resolveWait, rejectWait) => {
          const deadline = Date.now() + 5_000;
          const check = () => {
            if (mockSocketRef.current !== null) resolveWait(mockSocketRef.current);
            else if (Date.now() > deadline) rejectWait(new Error("Mock event socket did not connect."));
            else setTimeout(check, 5);
          };
          check();
        });
        const eventsStart = oversizeBridge.sent.length;
        mockWs.send(
          JSON.stringify({
            type: "conversation-delta",
            botId: agentId,
            threadId,
            turnId,
            messageId: "msg-big",
            delta: "x".repeat(TEAM_PROTOCOL_V2_MAX_JSON_FRAME_BYTES),
            createdAt,
            revision: 99,
          }),
        );
        mockWs.send(
          JSON.stringify({
            type: "agents-changed",
            agents: Array.from({ length: TEAM_PROTOCOL_V2_MAX_JSON_ENTRIES + 1 }, () => 0),
          }),
        );
        mockWs.send(
          JSON.stringify({
            type: "turn-completed",
            botId: agentId,
            threadId,
            turnId,
            status: "completed",
          }),
        );
        await oversizeBridge.until(() =>
          oversizeBridge.sent
            .slice(eventsStart)
            .some((entry) => entry.channel === "events" && entry.data.includes('"turn-completed"'))
            ? true
            : null,
        );
        const oversizeEventFrames = oversizeBridge.sent
          .slice(eventsStart)
          .filter((entry) => entry.channel === "events");
        results["oversized and over-entry event frames are dropped without breaking following events"] =
          oversizeEventFrames.length === 1 && (oversizeEventFrames[0]?.data.includes('"turn-completed"') ?? false);
      } finally {
        await Promise.all(oversizePeers.map((peer) => Effect.runPromise(peer.dispose()).catch(() => undefined)));
      }
    } finally {
      mockSocketRef.current?.terminate();
      mockWsServer.close();
      mockHttpServer.closeAllConnections();
      await new Promise<void>((resolveClose) => mockHttpServer.close(() => resolveClose()));
    }

    let holdGate: Deferred.Deferred<void> | null = null;
    class PausableBridge extends LoopbackBridge {
      override readonly send = (
        peerId: string,
        channel: "rpc" | "events" | "files" | "desktop",
        data: string | ArrayBuffer,
      ) =>
        Effect.gen(function* () {
          if (channel === "events" && holdGate !== null) yield* Deferred.await(holdGate);
        }).pipe(
          Effect.andThen(
            Effect.sync(() => {
              if (typeof data === "string") this.sent.push({ peerId, channel, data });
            }),
          ),
        );
    }

    const adversarialBridge = new PausableBridge();
    const advPeerId = "parity-adversarial";
    const advTicket = `ticket-${randomUUID()}`;
    const advSessionId = randomUUID();
    const advMember = {
      sessionId: advSessionId,
      hostId: identity.serverId,
      userId: `account-${owner.id}`,
      membershipId: owner.id,
      role: "owner" as const,
      sessionExpiresAt: Math.floor(Date.now() / 1_000) + 3_600,
    };
    const advPeer = new TeamWebRtcHostPeer(
      {
        bridge: adversarialBridge,
        store,
        appVersion: "0.97.0",
        transferDirectory: join(tempRoot, "transfers-adversarial"),
        verifyClientTicket: (presented) =>
          presented === advTicket
            ? Effect.succeed({ ...advMember, authEpoch: 1, clientPublicKey: clientKeys.publicKey })
            : Effect.fail(new RemoteWorkflowError({ cause: new Error("Unknown ticket.") })),
      },
      { peerId: advPeerId, hostId: identity.serverId, localApiPort: port },
    );
    peers.push(advPeer);
    await Effect.runPromise(advPeer.incoming({ ...advMember, connectionId: randomUUID() }));
    adversarialBridge.emit("connected", advPeerId, fingerprints);
    const advNonce = randomBytes(32).toString("base64url");
    const advTranscript = teamProtocolV2AuthenticationTranscript({
      hostId: identity.serverId,
      sessionId: advSessionId,
      ticket: advTicket,
      clientPublicKey: clientKeys.publicKey,
      clientNonce: advNonce,
      clientFingerprint: fingerprints.remoteFingerprint,
      hostFingerprint: fingerprints.localFingerprint,
    });
    adversarialBridge.emit(
      "data",
      advPeerId,
      "rpc",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "auth-init",
        ticket: advTicket,
        clientPublicKey: clientKeys.publicKey,
        clientNonce: advNonce,
        signature: sign(null, Buffer.from(advTranscript), clientKeys.privateKey).toString("base64url"),
      }),
    );
    const waitBridge = async (predicate: () => boolean) => {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        if (predicate()) return;
        await new Promise<void>((resolveTick) => setTimeout(resolveTick, 10));
      }
      throw new Error("Timed out waiting for adversarial bridge frame.");
    };
    await waitBridge(() => adversarialBridge.sent.some((entry) => authFrame(entry.data)?.type === "auth-ready"));
    const advReady = adversarialBridge.sent.map((entry) => authFrame(entry.data)).find((f) => f?.type === "auth-ready");
    if (advReady?.type !== "auth-ready") throw new Error("Missing auth-ready.");
    adversarialBridge.emit(
      "data",
      advPeerId,
      "rpc",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "auth-complete",
        clientNonce: advNonce,
        hostNonce: advReady.hostNonce,
        compatibilityRequest: {
          capabilities: [...v10Lists.capabilities],
          ...(v10Lists.absent?.length ? { absent: [...v10Lists.absent] } : {}),
          client: "desktop",
        },
      }),
    );
    await waitBridge(() => adversarialBridge.sent.some((entry) => authFrame(entry.data)?.type === "auth-confirmed"));
    await waitBridge(() =>
      adversarialBridge.sent.some((entry) => entry.channel === "events" && entry.data.includes('"runtime-snapshot"')),
    );

    const advStart = adversarialBridge.sent.length;
    holdGate = Deferred.makeUnsafe<void>();
    emit({
      type: "conversation-delta",
      agentId,
      threadId,
      turnId,
      messageId: "msg-adv-1",
      delta: '{"type":"agents-changed","agents":[]}',
      createdAt,
      revision: 10,
    });
    emit({
      type: "conversation-delta",
      agentId,
      threadId,
      turnId,
      messageId: "msg-adv-2",
      delta: '{"type":"agents-changed","agents":[]} {"type":"browser-changed"}',
      createdAt,
      revision: 11,
    });
    emit({
      type: "agents-changed",
      agents: [{ ...sampleAgent, name: "Stale Agent" }],
    });
    emit({
      type: "agents-changed",
      agents: [{ ...sampleAgent, name: "Newest Agent" }],
    });
    snapshotAttentionComplete = false;
    snapshotLatestText = '{"attentionComplete":true}';
    adversarialBridge.emit(
      "data",
      advPeerId,
      "events",
      encodeTeamProtocolV2Frame({
        version: 2,
        type: "event-control",
        control: { type: "runtime-snapshot-request" },
      }),
    );
    await new Promise<void>((resolveTick) => setTimeout(resolveTick, 60));
    snapshotAttentionComplete = true;
    snapshotLatestText = "Complete snapshot";
    emit({
      type: "turn-completed",
      agentId,
      threadId,
      turnId,
      status: "completed",
    });
    await new Promise<void>((resolveTick) => setTimeout(resolveTick, 60));
    const release = holdGate;
    holdGate = null;
    Deferred.doneUnsafe(release, Effect.void);
    await waitBridge(() =>
      adversarialBridge.sent
        .slice(advStart)
        .some((entry) => entry.channel === "events" && entry.data.includes('"turn-completed"')),
    );
    const advFrames = adversarialBridge.sent
      .slice(advStart)
      .filter((entry) => entry.channel === "events")
      .map((entry) => decodeTeamProtocolV2EventFrame(entry.data));
    const advPayloads = advFrames.flatMap((frame) =>
      frame.type === "event" && isDynamicRecord(frame.payload) ? [frame.payload] : [],
    );
    const deltaPayloads = advPayloads.filter((payload) => payload.type === "conversation-delta");
    const botsPayloads = advPayloads.filter((payload) => payload.type === "bots-changed");
    const snapshotPayloads = advPayloads.filter((payload) => payload.type === "runtime-snapshot");
    const sequences = advFrames.flatMap((frame) => (frame.type === "event" ? [frame.sequence] : []));
    const contiguousSequences = sequences.every((seq, index) => index === 0 || seq === (sequences[index - 1] ?? 0) + 1);
    results["adversarial message text containing agents-changed is not coalesced"] =
      deltaPayloads.length === 2 &&
      deltaPayloads[0]?.delta === '{"type":"agents-changed","agents":[]}' &&
      deltaPayloads[1]?.delta === '{"type":"agents-changed","agents":[]} {"type":"browser-changed"}';
    results["real bots-changed events still coalesce to the newest state with contiguous sequences"] =
      botsPayloads.length === 1 &&
      JSON.stringify(botsPayloads[0]).includes("Newest Agent") &&
      !JSON.stringify(botsPayloads[0]).includes("Stale Agent") &&
      contiguousSequences;
    results["partial runtime-snapshot with adversarial attentionComplete text is preserved"] = snapshotPayloads.some(
      (payload) =>
        isDynamicRecord(payload.snapshot) &&
        payload.snapshot.attentionComplete === false &&
        JSON.stringify(payload.snapshot).includes('\\"attentionComplete\\":true'),
    );
  } finally {
    await Promise.all(peers.map((peer) => Effect.runPromise(peer.dispose()).catch(() => undefined)));
    await Effect.runPromise(server.stop()).catch(() => undefined);
    rmSync(tempRoot, { recursive: true, force: true });
  }
  return results;
}

mkdirSync(OUT, { recursive: true });
const frameDeflate = frameDeflateCases();
const frameDeflateFailures = failedCases(frameDeflate);
writeFileSync(join(OUT, "frame-deflate.json"), `${JSON.stringify(frameDeflate, null, 2)}\n`);
const fragmentPause = fragmentPauseCases();
const fragmentPauseFailures = failedCases(fragmentPause);
writeFileSync(join(OUT, "fragment-pause.json"), `${JSON.stringify(fragmentPause, null, 2)}\n`);
const hostPeerPassthrough = await hostPeerPassthroughCases();
const hostPeerPassthroughFailures = failedCases(hostPeerPassthrough);
writeFileSync(join(OUT, "host-peer-passthrough.json"), `${JSON.stringify(hostPeerPassthrough, null, 2)}\n`);
const after = await runCorpus(join(ROOT, "packages/contracts/src"));
writeFileSync(join(OUT, "after.json"), `${JSON.stringify(after, null, 2)}\n`);
const bodyless = bodylessMismatches(after);
const sync = syncMismatches(after);
const inlineAuth = inlineAuthMismatches(after);

let before: {
  ref: string;
  commit: string;
  compared: number;
  mismatches: string[];
  legacyInlineAuthMismatches: string[];
} | null = null;
if (beforeRef) {
  const commit = execFileSync("git", ["rev-parse", "--verify", `${beforeRef}^{commit}`], {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
  const tree = join(OUT, "before-tree");
  rmSync(tree, { recursive: true, force: true });
  mkdirSync(tree, { recursive: true });
  const archive = join(OUT, "before-tree.tar");
  execFileSync("git", ["archive", `--output=${archive}`, commit, "packages/contracts/src"], { cwd: ROOT });
  execFileSync("tar", ["-x", "-f", archive, "-C", tree]);
  rmSync(archive);
  const source = join(tree, "packages/contracts/src");
  if (!existsSync(join(source, "team-protocol/v2.ts"))) throw new Error(`No contracts tree at ${commit}.`);
  const results = await runCorpus(source);
  writeFileSync(join(OUT, "before.json"), `${JSON.stringify(results, null, 2)}\n`);
  const keys = [...new Set([...Object.keys(results), ...Object.keys(after)])].sort();
  before = {
    ref: beforeRef,
    commit,
    compared: keys.length,
    mismatches: keys.filter(
      (key) => !key.includes(" inline-auth ") && JSON.stringify(results[key]) !== JSON.stringify(after[key]),
    ),
    legacyInlineAuthMismatches: legacyInlineAuthMismatches(results),
  };
  rmSync(tree, { recursive: true, force: true });
}

const report = {
  cases: Object.keys(after).length,
  errors: Object.values(after).filter((value) => "error" in value).length,
  bodylessMismatches: bodyless,
  syncMismatches: sync,
  inlineAuthMismatches: inlineAuth,
  frameDeflateCases: Object.keys(frameDeflate).length,
  frameDeflateFailures,
  fragmentPauseCases: Object.keys(fragmentPause).length,
  fragmentPauseFailures,
  hostPeerPassthroughCases: Object.keys(hostPeerPassthrough).length,
  hostPeerPassthroughFailures,
  before,
};
writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
const summary = { ...report, before: before && { ...before, mismatches: before.mismatches.slice(0, 20) } };
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
if (
  bodyless.length > 0 ||
  sync.length > 0 ||
  inlineAuth.length > 0 ||
  frameDeflateFailures.length > 0 ||
  fragmentPauseFailures.length > 0 ||
  hostPeerPassthroughFailures.length > 0 ||
  (before && (before.mismatches.length > 0 || before.legacyInlineAuthMismatches.length > 0))
)
  process.exit(1);
