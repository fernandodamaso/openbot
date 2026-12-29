import { createHash } from "node:crypto";
import { COMPUTER_USE_MCP_SERVER_ID, GITHUB_CONNECTOR_MCP_SERVER_ID } from "@openbot/contracts/ipc";
import { Deferred, Effect, Exit, Option, type Scope } from "effect";
import { claudeAcceptsMcpTool } from "./claude-mcp-tools";
import { findUnsupportedMcpTool, MCP_PROBE_TOOL_NAME_LENGTH, type McpToolRule } from "./mcp-probe";
import {
  type AcpMcpServer,
  acpMcpServerName,
  type McpHandoff,
  type McpServerDrop,
  type McpToolFilter,
  type ResolvedMcpServer,
  type UsableMcpServer,
} from "./mcp-provider-shapes";
import { expandedSchemaExceeds, hasSchemaLoop } from "./mcp-schema-loops";

const MUSE_WAIT_MS = 15_000;
const MUSE_LIMIT_MS = 2 * 60_000;
const KIMI_LIMIT_MS = 10_000;
const CLAUDE_LIMIT_MS = 5_000;
const OPENCODE_LIMIT_MS = 30_000;
const RECHECK_MS = 30 * 60_000;
const RETRY_MS = 5 * 60_000;
const KIMI_SCHEMA_BYTES = 15_000;
const KIMI_CLI_FUNCTION_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/u;

const kimiSchema: McpToolRule = (_name, schema) =>
  Buffer.byteLength(JSON.stringify(schema ?? {})) > KIMI_SCHEMA_BYTES ? "unsupported_schema" : null;

const loopingSchema: McpToolRule = (_name, schema) => (hasSchemaLoop(schema) ? "unsupported_schema" : null);

const claudeTool =
  (nullMeansUnset: boolean): McpToolRule =>
  (_name, _schema, tool) =>
    claudeAcceptsMcpTool(tool, nullMeansUnset) ? null : "unsupported_schema";

const rules = {
  muse: loopingSchema,
  opencode: loopingSchema,
  kimi: (name, schema) =>
    expandedSchemaExceeds(schema, KIMI_SCHEMA_BYTES) ? "unsupported_schema" : kimiSchema(name, schema),
  "kimi-cli": (name, schema) =>
    KIMI_CLI_FUNCTION_NAME.test(name) ? kimiSchema(name, schema) : "unsupported_tool_name",
  claude: claudeTool(true),
  "claude-strict": claudeTool(false),
} satisfies Record<string, McpToolRule>;

const limits: Record<keyof typeof rules, number> = {
  muse: MUSE_LIMIT_MS,
  opencode: OPENCODE_LIMIT_MS,
  kimi: KIMI_LIMIT_MS,
  "kimi-cli": KIMI_LIMIT_MS,
  claude: CLAUDE_LIMIT_MS,
  "claude-strict": CLAUDE_LIMIT_MS,
};

type RefusedTool = Pick<McpServerDrop, "reason" | "detail">;

interface RefusedTools {
  readonly tools: readonly [RefusedTool, ...RefusedTool[]];
  readonly othersWork: boolean;
}

const PENDING: RefusedTools = { tools: [{ reason: "schema_check_pending", detail: "" }], othersWork: false };

interface Check {
  readonly found: Map<string, RefusedTool>;
  readonly refused: Deferred.Deferred<RefusedTools | null>;
  readonly answerBy: number;
  until: number;
}

function isBuiltIn({ id }: ResolvedMcpServer["config"]): boolean {
  return id === COMPUTER_USE_MCP_SERVER_ID || id === GITHUB_CONNECTOR_MCP_SERVER_ID;
}

export class McpToolCheck {
  readonly #checks = new Map<string, Check>();

  constructor(
    private readonly kind: keyof typeof rules,
    private readonly scope: Scope.Scope,
    private readonly confined = false,
  ) {}

  readonly handoff = Effect.fn("McpToolCheck.handoff")(function* (
    this: McpToolCheck,
    servers: readonly UsableMcpServer[],
    offered: McpHandoff<AcpMcpServer[]>,
    own: readonly string[] = [],
    form?: (name: string) => string,
  ) {
    this.#forgetExpired();
    const refused = new Set(offered.dropped.map((drop) => drop.name));
    const candidates = servers.filter((server): server is ResolvedMcpServer => {
      const { config } = server;
      if (server.error !== undefined || refused.has(config.name)) return false;
      if (this.confined && config.transport === "stdio") return false;
      return this.kind === "muse" || !isBuiltIn(config);
    });
    const found = yield* Effect.forEach(candidates, (server) => this.#check(server), { concurrency: "unbounded" });
    const dropped: McpServerDrop[] = [...offered.dropped];
    const omit = new Set<string>();
    const filters: McpToolFilter[] = [];
    candidates.forEach(({ config }, index) => {
      const refusal = found[index];
      if (!refusal) return;
      const entry = acpMcpServerName(config, own, form);
      if (refusal.othersWork) {
        const names = refusal.tools.map((tool) => tool.detail).join(", ");
        dropped.push({ name: config.name, reason: "tools_left_out", detail: names });
        filters.push({ server: entry, accepts: this.#accepts });
        return;
      }
      dropped.push({ name: config.name, ...refusal.tools[0] });
      omit.add(entry);
    });
    return { servers: offered.servers.filter((entry) => !omit.has(entry.name)), dropped, filters };
  });

  readonly httpToolFilters = Effect.fn("McpToolCheck.httpToolFilters")(function* (
    this: McpToolCheck,
    servers: readonly UsableMcpServer[],
  ) {
    this.#forgetExpired();
    const candidates = servers.filter(
      (server): server is ResolvedMcpServer =>
        server.error === undefined && server.config.transport === "http" && !isBuiltIn(server.config),
    );
    const found = yield* Effect.forEach(candidates, (server) => this.#check(server), { concurrency: "unbounded" });
    return candidates.flatMap(({ config: { name } }, index) => {
      const refusal = found[index];
      if (!refusal) return [];
      const detail = refusal.tools.map((tool) => tool.detail).join(", ");
      const drop: McpServerDrop = refusal.othersWork
        ? { name, reason: "tools_left_out", detail }
        : { name, ...refusal.tools[0] };
      return [{ server: name, accepts: this.#accepts, drop }];
    });
  });

  #forgetExpired(): void {
    const now = Date.now();
    for (const [key, check] of this.#checks) if (check.until <= now) this.#checks.delete(key);
  }

  readonly #accepts: McpToolFilter["accepts"] = (name, schema, tool) => rules[this.kind](name, schema, tool) === null;

  readonly #check = Effect.fn("McpToolCheck.check")(function* (this: McpToolCheck, server: ResolvedMcpServer) {
    const key = createHash("sha256").update(JSON.stringify(server)).digest("hex");
    const limit = limits[this.kind];
    const retryMs = this.kind === "opencode" ? 0 : RETRY_MS;
    const known = this.#checks.get(key);
    const check: Check = known ?? {
      found: new Map(),
      refused: Deferred.makeUnsafe<RefusedTools | null>(),
      answerBy: Date.now() + (this.kind === "muse" ? MUSE_WAIT_MS : limit),
      until: Infinity,
    };
    if (!known) {
      this.#checks.set(key, check);
      yield* Effect.forkIn(
        this.#refusedTools(server, limit, check.found).pipe(
          Effect.onExit((done) => {
            if (Exit.hasInterrupts(done)) {
              this.#checks.delete(key);
              return Deferred.interrupt(check.refused);
            }
            const found = Exit.isSuccess(done) ? done.value : undefined;
            check.until = Date.now() + (found === undefined ? retryMs : RECHECK_MS);
            return Deferred.succeed(check.refused, found ?? null);
          }),
        ),
        this.scope,
        { startImmediately: true },
      );
    }
    if (Deferred.isDoneUnsafe(check.refused)) return yield* Deferred.await(check.refused);
    const wait = Math.max(0, check.answerBy - Date.now());
    const result = yield* Deferred.await(check.refused).pipe(Effect.timeoutOption(wait));
    if (Option.isSome(result)) return result.value;
    return refusal(check.found, true) ?? (this.kind === "muse" ? PENDING : null);
  });

  readonly #refusedTools = Effect.fn("McpToolCheck.refusedTools")(function* (
    this: McpToolCheck,
    server: ResolvedMcpServer,
    limit: number,
    found: Map<string, RefusedTool>,
  ) {
    const rule = rules[this.kind];
    if (this.kind === "opencode") {
      const tool = yield* findUnsupportedMcpTool(server, limit, rule);
      return tool ? { tools: [tool] as const, othersWork: false } : tool;
    }
    let othersWork = false;
    let moved = false;
    const listed = yield* findUnsupportedMcpTool(
      server,
      limit,
      (name, schema, tool) => {
        if (moved) return null;
        const reason = rule(name, schema, tool);
        if (reason) found.set(name, { reason, detail: name.slice(0, MCP_PROBE_TOOL_NAME_LENGTH) });
        else othersWork = true;
        return null;
      },
      () => {
        moved = this.kind === "claude" || this.kind === "claude-strict";
      },
    );
    return refusal(found, othersWork || listed === undefined) ?? (listed === undefined ? undefined : null);
  });
}

function refusal(found: ReadonlyMap<string, RefusedTool>, othersWork: boolean): RefusedTools | null {
  const [first, ...rest] = found.values();
  return first ? { tools: [first, ...rest], othersWork } : null;
}
