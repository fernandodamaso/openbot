import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { agentProviderName } from "@openbot/contracts/agent-providers";
import type { GoogleAppsStopEvent } from "@openbot/contracts/google-apps-stop-events";
import type {
  McpServerConfig,
  McpSignInAppInput,
  McpSignInAppState,
  McpSignInState,
  RemoveMcpServerInput,
  SaveMcpServerInput,
  SaveMcpSignInAppInput,
  SetMcpServerEnabledInput,
  SignOutMcpServerInput,
  TestMcpServerInput,
} from "@openbot/contracts/ipc";
import {
  COMPUTER_USE_MCP_SERVER_NAME,
  GITHUB_CONNECTOR_MCP_SERVER_ID,
  GITHUB_CONNECTOR_MCP_SERVER_NAME,
  hasMcpCredentialHeader,
  mcpConfigErrors,
  normalizeMcpConfig,
} from "@openbot/contracts/ipc";
import { mcpAccountFragment, mcpAccountUrl, withoutMcpAccountFragment } from "@openbot/contracts/mcp-accounts";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { matchingSourceKeys, type SourceMessages, sourceText, sourceTextValues } from "@openbot/i18n/source";
import { type Logger, redactSecrets, redactTextKeepingUnscanned, toLogValue } from "@openbot/logging";
import { USER_ERROR_MESSAGE_LIMIT } from "@openbot/user-errors";
import { Effect, Exit, Fiber, Option, Result, Schema, Scope } from "effect";
import type { AgentProvider } from "../agent-client";
import { codexLastStartText, codexMcpRefusalText } from "../codex-mcp-refusal";
import { causeHelpers } from "../effect-boundary";
import { GoogleMcpUsage, isGooglePolicyRefusal, type McpToolMeter } from "../google-mcp-usage";
import {
  googleServer,
  heldCallLimitMs,
  OPENCODE_SENDS_MCP_FORMS_SINCE,
  openCodeHidesMcpForms,
} from "../mcp-approval-filter";
import type { McpFormAnswer } from "../mcp-approval-relay";
import type { McpOperationError } from "../mcp-effects";
import { McpHandoffLog } from "../mcp-handoff-log";
import { forgetRememberedServers } from "../mcp-http-lists";
import {
  type McpOAuthAuthority,
  type McpSignInAddressOutcome,
  type McpSignInOffer,
  type McpSignInOpener,
  mcpOAuthAccountKey,
  normalizeResource,
} from "../mcp-oauth-provider";
import {
  type McpApprovalPrompt,
  type McpChatCall,
  McpOAuthProxy,
  type McpOAuthProxyTarget,
  mcpOAuthProxyAgentKey,
  mcpOAuthProxyReleasedPath,
  mcpOAuthProxyRoute,
} from "../mcp-oauth-proxy";
import {
  callMcpServerTool,
  inspectMcpServer,
  type ListedMcpTool,
  listMcpServerTools,
  type McpAnswer,
  type McpProbeOutcome,
  type McpSignInPlace,
  type McpToolArguments,
  type McpToolCallOutcome,
  McpToolSessions,
} from "../mcp-probe";
import {
  type McpEndpoint,
  type McpEndpointRefusal,
  type McpServerDrop,
  type McpSessionChat,
  type McpToolRuntimeSource,
  type McpToolRuntimes,
  mcpFingerprintValues,
  NO_MCP_TOOL_RUNTIMES,
} from "../mcp-provider-shapes";
import {
  type ModelTextMask,
  mcpModelTextValues,
  mcpSecretValues,
  modelTextMask,
  redactMcpValues,
  sameMcpServerConfig,
} from "../mcp-redaction";
import { McpServerError, type McpServerStore } from "../mcp-server-store";
import type { ProviderClientContext } from "../provider-drivers";
import { type CodexMcpFailureKind, codexMcpStartReason } from "./provider-diagnostics";
import type { RuntimeRefreshTiming } from "./thread-lifecycle";

const SIGN_IN_FAILURE_CHECK_MS = 5_000;
const TOOL_LIST_WAIT_MS = 10_000;
const TOOL_LIST_KEPT_MS = 5 * 60_000;
const FAILED_TOOL_LIST_KEPT_MS = 15_000;

interface KeptToolList {
  readonly config: McpServerConfig;
  readonly tools: Fiber.Fiber<McpAnswer<readonly ListedMcpTool[]>>;
  until: number;
}
const REFUSED_LIST_CHECK_MS = 15_000;
const CODEX_START_REASONS: ReadonlySet<CodexMcpFailureKind> = new Set([
  "access_refused",
  "sign_in_not_renewed",
  "address_unusable",
  "stopped",
]);
const LASTING_CODEX_FAILURES: ReadonlySet<CodexMcpFailureKind> = new Set([
  ...CODEX_START_REASONS,
  "refused_list",
  "refused_answer",
]);

export interface TestMcpServerOptions {
  interactive?: boolean;
  storedCredentials?: boolean;
  signInPlace?: McpSignInPlace;
  open?: McpSignInOpener;
  deepLinkRedirectUrl?: string;
}

export interface McpServiceSignIn {
  id: string;
  name: string | null;
  url: string;
  token: () => Effect.Effect<string | null, McpOperationError>;
  refresh: (rejected: string) => Effect.Effect<string | null, McpOperationError>;
}

export interface McpGatewayHooks {
  emitError(code: string, error: unknown): void;
  computerUseNotStarted?(provider: AgentProvider, chat: McpSessionChat | null): void;
  googleAppsStopped?(agentId: string, stop: GoogleAppsStopEvent): void;
  mcpApproval?(agentId: string, prompt: McpApprovalPrompt, signal: AbortSignal): Effect.Effect<McpFormAnswer | null>;
  mcpToolCallLimitMs?(agentId: string): number | null;
  refreshAllAgentRuntimes(timing: RuntimeRefreshTiming): Effect.Effect<void, McpGatewayFailed>;
  mcpServersChanged?(): void;
  reloadMcpServers?(): Effect.Effect<void>;
  refreshChatsWithOtherTools?(
    config: McpServerConfig,
    tested: Pick<McpProbeOutcome, "toolCount" | "tools" | "codexRefusal" | "providerNote">,
  ): Effect.Effect<void, McpGatewayFailed>;
}

export interface GitHubConnectorSource {
  mcpServer(): McpServerConfig | null;
  mcpAuthorization(): Effect.Effect<string | null, McpGatewayFailed>;
}

export interface McpGatewayOptions {
  servers: McpServerStore;
  credentials: ProviderClientContext;
  computerUseMcpServer: (agentId?: string) => McpServerConfig | null;
  githubConnector?: GitHubConnectorSource | null;
  agents?: () => ReadonlyArray<{ id: string; name: string; provider?: AgentProvider }>;
  providerVersion?: (provider: AgentProvider) => string | null;
  openCodeSendsMcpFormsSince?: string | null;
  logger: Logger;
  hooks: McpGatewayHooks;
}

const SIGN_IN_ASKED: McpProbeOutcome = {
  toolCount: 0,
  error: sourceText("error.backend.mcpSignInRequired"),
  tools: [],
  toolSignature: "",
  needs: "sign_in",
  refusedUnsigned: true,
};

const APPROVAL_REFUSAL: DynamicRecord = {
  isError: true,
  content: [{ type: "text", text: "CONFIRMATION_REQUIRED" }],
};

interface KeptModelTextMask {
  servers: readonly McpServerConfig[];
  handoffRevision: number;
  mask: ModelTextMask;
}

interface KeptMcpValues {
  servers: readonly McpServerConfig[];
  handoffRevision: number;
  values: readonly string[];
}

interface KeptEnabledServers {
  servers: readonly McpServerConfig[];
  computerUse: McpServerConfig | null;
  github: McpServerConfig | null;
  configs: McpServerConfig[];
}

export class McpGateway {
  readonly #servers: McpServerStore;
  readonly #computerUseMcpServer: (agentId?: string) => McpServerConfig | null;
  readonly #githubConnector: GitHubConnectorSource | null;
  readonly #toolRuntimes: McpToolRuntimeSource;
  readonly #oauth: McpOAuthAuthority | null;
  readonly #handoff = new McpHandoffLog();
  #keptModelTextMask: KeptModelTextMask | null = null;
  #keptSecretValues: KeptMcpValues | null = null;
  #keptEnabled: KeptEnabledServers | null = null;
  readonly #reportedDrops = new Set<string>();
  readonly #reportedMissingCommands = new Map<string, string>();
  readonly #testedTools = new Map<string, string>();
  readonly #providerFailedStarts = new Set<string>();
  readonly #codexRefusals = new Map<string, { config: string | undefined; kind: CodexMcpFailureKind }>();
  readonly #reconnects = new Map<string, number>();
  #reconnectSequence = 0;
  readonly #signInFailures = new Map<string, string>();
  readonly #signedInAt = new Map<string, number>();
  readonly #unsignedChecks = new Map<string, Fiber.Fiber<McpProbeOutcome, McpGatewayFailed>>();
  readonly #unsignedChecked = new Set<string>();
  readonly #proxy: McpOAuthProxy;
  readonly #googleUsage = new GoogleMcpUsage();
  readonly #logger: Logger;
  readonly #hooks: McpGatewayHooks;
  readonly #scope = Scope.makeUnsafe();
  readonly #toolSessions = new McpToolSessions();
  readonly #toolLists = new Map<string, KeptToolList>();

  constructor(options: McpGatewayOptions) {
    const { credentials } = options;
    this.#servers = options.servers;
    this.#computerUseMcpServer = options.computerUseMcpServer;
    this.#githubConnector = options.githubConnector ?? null;
    this.#toolRuntimes = () => credentials.mcpToolRuntimes?.() ?? NO_MCP_TOOL_RUNTIMES;
    this.#oauth = credentials.mcpOAuth ?? null;
    this.#logger = options.logger;
    this.#hooks = options.hooks;
    const oauth = this.#oauth;
    const agentOf = (agentKey: string) =>
      options.agents?.().find((agent) => mcpOAuthProxyAgentKey(agent.id) === agentKey);
    const sendsFormsSince =
      options.openCodeSendsMcpFormsSince === undefined
        ? OPENCODE_SENDS_MCP_FORMS_SINCE
        : options.openCodeSendsMcpFormsSince;
    this.#proxy = new McpOAuthProxy({
      settings: credentials.mcpOAuthProxySettings ?? null,
      target: (route) => this.#proxyTarget(route),
      refresh: (url, rejected) => (oauth ? oauth.refreshAccessToken(url, rejected) : Effect.succeed(null)),
      scopeRefused: (url, rejected, scope) =>
        oauth ? oauth.recordScopeRefusal(url, rejected, scope) : Effect.succeed("sign-in"),
      signInEnded: (url) => !oauth?.signedIn(url),
      signInNeeded: (url) => oauth?.needsSignIn(url) ?? false,
      signInAsked: (route) =>
        this.#servers.listEnabled().some((row) => this.#withheld(row) && mcpOAuthProxyRoute(row.id, row.url) === route),
      googleAppsStopped: (agentKey, stop) => {
        const agentId = agentOf(agentKey)?.id;
        if (agentId) this.#hooks.googleAppsStopped?.(agentId, stop);
      },
      ...(options.hooks.mcpApproval
        ? {
            approve: (agentKey: string, prompt: McpApprovalPrompt, signal: AbortSignal) => {
              const agentId = agentOf(agentKey)?.id;
              const approval = this.#hooks.mcpApproval;
              return agentId && approval ? approval(agentId, prompt, signal) : Effect.succeed(null);
            },
          }
        : {}),
      toolCallLimitMs: (agentKey) => {
        const agent = agentOf(agentKey);
        const known = agent ? this.#hooks.mcpToolCallLimitMs?.(agent.id) : null;
        return known ?? heldCallLimitMs(agent?.provider, options.providerVersion?.("opencode") ?? null);
      },
      resultsAsText: (agentKey) => agentOf(agentKey)?.provider === "antigravity",
      hidesElicitation: (agentKey) =>
        agentOf(agentKey)?.provider === "opencode" &&
        openCodeHidesMcpForms(options.providerVersion?.("opencode") ?? null, sendsFormsSince),
      ...(credentials.appVersion
        ? {
            client: {
              version: credentials.appVersion,
              agentName: (agentKey) => agentOf(agentKey)?.name ?? null,
            },
          }
        : {}),
    });
  }

  handoffLog(): McpHandoffLog {
    return this.#handoff;
  }

  toolRuntimes(): McpToolRuntimes {
    return this.#toolRuntimes();
  }

  readonly endpoint = Effect.fnUntraced(function* (
    this: McpGateway,
    config: McpServerConfig,
    agentId: string | null = null,
  ): Effect.fn.Return<McpEndpoint | McpEndpointRefusal, McpGatewayFailed> {
    if (config.id === GITHUB_CONNECTOR_MCP_SERVER_ID)
      return { url: config.url, authorization: yield* this.#githubAuthorization(), proxied: false };
    if (!this.#proxied(config) && !this.#withheld(config)) {
      if (this.#unsignedCheckDue(config)) yield* this.#checkUnsigned(config);
      return { url: withoutMcpAccountFragment(config.url), authorization: null, proxied: false };
    }
    const route = yield* this.#proxy
      .route(
        mcpOAuthProxyRoute(config.id, config.url),
        agentId === null ? null : mcpOAuthProxyAgentKey(agentId),
        mcpOAuthProxyReleasedPath(config.id, config.url, agentId),
      )
      .pipe(Effect.result);
    if (Result.isFailure(route)) {
      this.#logger.warn("The MCP sign-in proxy did not start.", { cause: toLogValue(route.failure.cause) });
      return { error: sourceText("error.backend.mcpOAuthProxyUnavailable") };
    }
    this.#handoff.recordSecret(route.success.bearer);
    if (route.success.releasedBearer !== null) this.#handoff.recordSecret(route.success.releasedBearer);
    return {
      url: route.success.url,
      authorization: route.success.bearer,
      proxied: true,
      signInEnded: () => this.#oauth?.signedIn(config.url) !== true,
    };
  });

  readonly #githubAuthorization = Effect.fnUntraced(function* (this: McpGateway) {
    const github = this.#githubConnector;
    const token = github ? yield* github.mcpAuthorization().pipe(toMcpGatewayFailed) : null;
    if (token) this.#handoff.recordSecret(token);
    return token;
  });

  readonly proxyFingerprint = Effect.fnUntraced(function* (
    this: McpGateway,
    configs: readonly McpServerConfig[],
  ): Effect.fn.Return<string | null, McpGatewayFailed> {
    const proxied = this.proxiedServerIds(configs);
    if (proxied.length === 0) return null;
    const identity = yield* this.#proxy.identity().pipe(Effect.result);
    if (Result.isFailure(identity)) return JSON.stringify([null, proxied]);
    return JSON.stringify([identity.success, proxied]);
  });

  proxiedServerIds(configs: readonly McpServerConfig[]): string[] {
    return configs
      .filter((config) => config.enabled && this.#proxied(config))
      .map((config) => config.id)
      .sort();
  }

  awaitsSignIn(config: McpServerConfig): boolean {
    return this.#awaitsSignIn(config) || this.#withheld(config);
  }

  recordFailedStart(config: McpServerConfig, codexKind?: CodexMcpFailureKind): void {
    this.#providerFailedStarts.add(config.id);
    if (codexKind === undefined) return;
    if (LASTING_CODEX_FAILURES.has(codexKind))
      this.#codexRefusals.set(config.id, { config: savedFingerprint(config), kind: codexKind });
    else this.#forgetStartReason(config.id);
  }

  #forgetStartReason(mcpServerId: string): void {
    if (CODEX_START_REASONS.has(this.#codexRefusals.get(mcpServerId)?.kind ?? "failed"))
      this.#codexRefusals.delete(mcpServerId);
  }

  #startNote(config: McpServerConfig): { providerNote?: string } {
    const start = this.#codexRefusals.get(config.id);
    if (!start || !CODEX_START_REASONS.has(start.kind) || start.config !== savedFingerprint(config)) return {};
    const reason = codexMcpStartReason(start.kind, config.name);
    const provider = agentProviderName("codex");
    return { providerNote: this.redact(sourceText("error.backend.mcpServerLastStartFailed", { provider, reason })) };
  }

  recordCodexStart(config: McpServerConfig): void {
    this.#codexRefusals.delete(config.id);
  }

  reportRefusedToolList(name: string, text: string): void {
    const config = this.#servers.listEnabled().find((row) => row.name === name);
    const emit = (alert: string) => this.#hooks.emitError("mcp_server_not_started", this.redact(alert));
    if (!config) {
      emit(text);
      return;
    }
    Effect.runFork(
      this.inspect(config).pipe(
        Effect.timeoutOrElse({ duration: REFUSED_LIST_CHECK_MS, orElse: () => Effect.succeed(null) }),
        Effect.exit,
        Effect.flatMap((exit) => {
          const refusal = Exit.isSuccess(exit) ? exit.value?.codexRefusal : undefined;
          return Effect.sync(() => emit(refusal ? codexMcpRefusalText(name, refusal) : text));
        }),
        Effect.forkIn(this.#scope),
      ),
    );
  }

  #providerNote(config: McpServerConfig, outcome: McpProbeOutcome): { providerNote?: string } {
    const refused = this.#codexRefusals.get(config.id);
    if (!refused || outcome.error !== null || refused.config !== savedFingerprint(config)) return {};
    if (outcome.codexRefusal)
      return { providerNote: this.redact(codexMcpRefusalText(config.name, outcome.codexRefusal)) };
    return refused.kind === "refused_answer" ? { providerNote: this.redact(codexLastStartText(config.name)) } : {};
  }

  readonly close = Effect.fnUntraced(function* (this: McpGateway) {
    yield* this.#toolSessions.close();
    yield* Scope.close(this.#scope, Exit.void);
    yield* this.#proxy.close();
  });

  #proxied(config: McpServerConfig): boolean {
    const oauth = this.#oauth;
    return (
      oauth !== null &&
      config.transport === "http" &&
      config.id !== GITHUB_CONNECTOR_MCP_SERVER_ID &&
      !config.headers.some((pair) => pair.key.trim().toLowerCase() === "authorization") &&
      oauth.hasSignIn(config.url)
    );
  }

  #withheld(config: McpServerConfig): boolean {
    return (
      config.transport === "http" &&
      config.id !== GITHUB_CONNECTOR_MCP_SERVER_ID &&
      !hasMcpCredentialHeader(config) &&
      this.#oauth?.asksForSignIn(config.url) === true
    );
  }

  #unsignedCheckDue(config: McpServerConfig): boolean {
    return (
      this.#oauth !== null &&
      !hasMcpCredentialHeader(config) &&
      mcpOAuthAccountKey(config.url) !== null &&
      !this.#unsignedChecked.has(unsignedCheckKey(config))
    );
  }

  readonly #checkUnsigned = Effect.fnUntraced(function* (this: McpGateway, config: McpServerConfig) {
    const key = unsignedCheckKey(config);
    const running = this.#unsignedChecks.get(key);
    if (running) return running;
    const check = yield* Effect.forkIn(this.inspect(config), this.#scope, { startImmediately: true });
    this.#unsignedChecks.set(key, check);
    check.addObserver((exit) => {
      this.#unsignedChecks.delete(key);
      if (!Exit.isSuccess(exit) || this.#proxied(config)) return;
      const { error, needs, refusedUnsigned } = exit.value;
      if (error === null || (needs === "key" && refusedUnsigned)) this.#unsignedChecked.add(key);
    });
    return check;
  });

  readonly #recordSignInAsked = Effect.fnUntraced(function* (
    this: McpGateway,
    config: McpServerConfig,
    asked: boolean,
  ) {
    const oauth = this.#oauth;
    if (!oauth || config.transport !== "http") return;
    const key = mcpOAuthAccountKey(config.url);
    const saved = this.#servers.list().some((row) => row.transport === "http" && mcpOAuthAccountKey(row.url) === key);
    if (asked && !saved) return;
    yield* oauth.recordSignInAsked(config.url, asked).pipe(
      Effect.catch(({ cause }) =>
        Effect.sync(() =>
          this.#logger.warn("OpenBot did not save that an MCP server asks for a sign-in.", {
            cause: toLogValue(cause),
          }),
        ),
      ),
    );
  });

  #asksInChat(config: McpServerConfig): boolean {
    return this.#hooks.mcpApproval !== undefined && this.#proxied(config) && googleServer(config.url);
  }

  #awaitsSignIn(config: McpServerConfig): boolean {
    return this.#proxied(config) && this.#oauth?.needsSignIn(config.url) === true;
  }

  #proxyTarget(route: string): Effect.Effect<McpOAuthProxyTarget | null, McpOperationError> {
    const oauth = this.#oauth;
    const config = this.#servers
      .listEnabled()
      .find((row) => this.#proxied(row) && mcpOAuthProxyRoute(row.id, row.url) === route);
    if (!config || !oauth) return Effect.succeed(null);
    const meter = this.#googleMeter(config);
    return oauth
      .accessToken(config.url)
      .pipe(
        Effect.map((token) =>
          token
            ? { url: config.url, name: config.name, headers: config.headers, token, ...(meter ? { meter } : {}) }
            : null,
        ),
      );
  }

  #googleMeter(config: McpServerConfig): McpToolMeter | null {
    if (config.transport !== "http" || !this.#proxied(config)) return null;
    const usage = this.#oauth?.googleMcpUsage ?? this.#googleUsage;
    const account = this.#oauth?.googleUsageAccount(config.url) ?? config.url;
    return usage.meter(config.url, account, this.#oauth?.signInApp(config.url) === null);
  }

  readonly accountTokens = Effect.fn("McpGateway.accountTokens")(function* (
    this: McpGateway,
    url: string,
    allows: (serverId: string) => boolean,
  ) {
    const oauth = this.#oauth;
    const server = normalizeResource(url);
    if (!oauth || !server) return [];
    const rows = this.#servers
      .listEnabled()
      .filter(
        (row) =>
          allows(row.id) && this.#proxied(row) && normalizeResource(withoutMcpAccountFragment(row.url)) === server,
      );
    const tokens: { name: string; token: string }[] = [];
    for (const row of rows) {
      const token = yield* oauth.accessToken(row.url);
      if (token) tokens.push({ name: row.name, token });
    }
    return tokens;
  });

  record(configs: readonly McpServerConfig[]): McpServerConfig[] {
    return this.#handoff.record(configs);
  }

  reconnects(mcpServerId: string): number {
    return this.#reconnects.get(mcpServerId) ?? 0;
  }

  signedInAt(mcpServerId: string): number | null {
    return this.#signedInAt.get(mcpServerId) ?? null;
  }

  #reconnect(mcpServerId: string): void {
    forgetRememberedServers();
    this.#reconnectSequence += 1;
    this.#reconnects.set(mcpServerId, this.#reconnectSequence);
  }

  list(): McpServerConfig[] {
    return this.#servers.list();
  }

  readonly save = Effect.fn("McpGateway.save")(function* (this: McpGateway, input: SaveMcpServerInput) {
    const previous = this.#servers.list().find((config) => config.id === input.config.id);
    const saved = yield* Effect.try({
      try: () => this.#servers.save(this.accountConfig(input.config)),
      catch: (cause) => new McpGatewayFailed({ cause }),
    });
    if (previous && !isDeepStrictEqual(previous.headers, saved.headers)) yield* this.#recordSignInAsked(saved, false);
    this.#reconnect(saved.id);
    return yield* this.changed(previous ? "now" : "after-background-work", [input.config.name, previous?.name]);
  }, Effect.uninterruptible);

  accountConfig(config: McpServerConfig): McpServerConfig {
    if (config.transport !== "http") return config;
    const account = mcpOAuthAccountKey(config.url);
    if (account === null) return config;
    const signsInAs = (row: McpServerConfig) => row.transport === "http" && mcpOAuthAccountKey(row.url) === account;
    const rows = this.#servers.list();
    const saved = rows.find((row) => row.id === config.id);
    if (saved && signsInAs(saved)) return config;
    if (!rows.some((row) => row.id !== config.id && signsInAs(row))) return config;
    return { ...config, url: mcpAccountUrl(config.url, randomUUID()) };
  }

  readonly remove = Effect.fn("McpGateway.remove")(function* (this: McpGateway, input: RemoveMcpServerInput) {
    const removed = this.#servers.list().find((config) => config.id === input.mcpServerId);
    yield* Effect.try({
      try: () => this.#servers.remove(input.mcpServerId),
      catch: (cause) => new McpGatewayFailed({ cause }),
    });
    this.#providerFailedStarts.delete(input.mcpServerId);
    this.#codexRefusals.delete(input.mcpServerId);
    this.#reconnects.delete(input.mcpServerId);
    this.#signedInAt.delete(input.mcpServerId);
    const list = yield* this.changed("now", [removed?.name]);
    const removedResource = removed?.transport === "http" ? mcpOAuthAccountKey(removed.url) : null;
    if (
      removed &&
      removedResource &&
      !list.some((config) => config.transport === "http" && mcpOAuthAccountKey(config.url) === removedResource)
    ) {
      this.#signInFailures.delete(removedResource);
      if (this.#oauth) yield* this.#oauth.forget(removed.url).pipe(toMcpGatewayFailed);
    }
    return list;
  }, Effect.uninterruptible);

  readonly setEnabled = Effect.fn("McpGateway.setEnabled")(function* (
    this: McpGateway,
    input: SetMcpServerEnabledInput,
  ) {
    const changed = this.#servers.list().find((config) => config.id === input.mcpServerId);
    yield* Effect.try({
      try: () => this.#servers.setEnabled(input.mcpServerId, input.enabled),
      catch: (cause) => new McpGatewayFailed({ cause }),
    });
    if (input.enabled) this.#reconnect(input.mcpServerId);
    return yield* this.changed(input.enabled ? "after-background-work" : "now", [changed?.name]);
  }, Effect.uninterruptible);

  readonly changed = Effect.fn("McpGateway.changed")(function* (
    this: McpGateway,
    timing: RuntimeRefreshTiming,
    changedServers: readonly (string | undefined)[] = [],
  ) {
    this.#reportedDrops.clear();
    for (const name of changedServers) if (name !== undefined) this.#reportedMissingCommands.delete(name);
    this.#hooks.mcpServersChanged?.();
    yield* this.#hooks.refreshAllAgentRuntimes(timing);
    return this.list();
  });

  migrateCatalogRows(): void {
    this.#servers.migrateCatalogRows();
  }

  readonly test = Effect.fnUntraced(function* (
    this: McpGateway,
    input: TestMcpServerInput,
    options: TestMcpServerOptions = {},
  ) {
    const config = normalizeMcpConfig(input.config);
    const errors = mcpConfigErrors(config);
    const firstError = errors.name ?? errors.command ?? errors.url ?? errors.headers;
    if (firstError) return yield* new McpGatewayFailed({ cause: new Error(firstError) });
    const stored = this.#oauth;
    const silent: Pick<McpOAuthAuthority, "accessToken" | "signIn"> | undefined =
      !options.interactive && options.storedCredentials && stored
        ? { accessToken: (url) => stored.accessToken(url), signIn: () => null }
        : undefined;
    const open = options.open;
    const opened: Pick<McpOAuthAuthority, "accessToken" | "signIn"> | undefined =
      stored && open
        ? {
            accessToken: (url) => stored.accessToken(url),
            signIn: (url) => stored.signIn(url, open, options.deepLinkRedirectUrl),
          }
        : (stored ?? undefined);
    if (options.interactive) {
      let refusedToken: string | undefined;
      const outcome = yield* inspectMcpServer(
        config,
        undefined,
        this.#toolRuntimes(),
        opened,
        options.signInPlace ?? null,
        undefined,
        (token) => {
          refusedToken = token;
        },
      ).pipe(toMcpGatewayFailed);
      if (refusedToken && stored && !this.#savedAddress(config.url)) {
        yield* stored.endRefusedSignIn(config.url, refusedToken).pipe(toMcpGatewayFailed);
        if (outcome.error === sourceText("error.backend.mcpSignInAccountRefused"))
          return { toolCount: 0, error: sourceText("error.backend.mcpSignInUnsavedAccountRefused") };
      }
      if (outcome.error === null) yield* this.#recordSignInAsked(config, false);
      return { toolCount: outcome.toolCount, error: outcome.error };
    }
    const outcome = yield* this.#probeStoredSignIn(config, silent, options.signInPlace ?? null);
    yield* this.#refreshForTestedTools(config, outcome);
    const refused =
      (outcome.error === null || outcome.needs === "sign_in") && (yield* this.signInOffer(config)) === "refused";
    const error = refused
      ? sourceText("error.backend.mcpSignInAppNeeded")
      : outcome.error === null && this.#awaitsSignIn(config)
        ? sourceText(
            options.signInPlace === "host" ? "error.backend.mcpSignInOnHost" : "error.backend.mcpSignInRequired",
          )
        : outcome.error;
    return {
      toolCount: outcome.toolCount,
      error,
      ...(error === null ? { ...this.#startNote(config), ...this.#providerNote(config, outcome) } : {}),
    };
  });

  readonly #probeStoredSignIn = Effect.fnUntraced(function* (
    this: McpGateway,
    config: McpServerConfig,
    oauth: Pick<McpOAuthAuthority, "accessToken" | "signIn"> | undefined,
    signInPlace: McpSignInPlace | null,
  ) {
    const stored = this.#oauth;
    const probe = inspectMcpServer(
      config,
      undefined,
      this.#toolRuntimes(),
      oauth,
      signInPlace,
      stored?.recordScopeRefusal,
    ).pipe(toMcpGatewayFailed);
    const outcome = yield* probe;
    if (outcome.error === null) yield* this.#recordSignInAsked(config, false);
    else if (outcome.needs === "sign_in" && outcome.refusedUnsigned) yield* this.#recordSignInAsked(config, true);
    if (outcome.needs !== "sign_in" || outcome.scopeRefused || !oauth || !stored || config.transport !== "http")
      return outcome;
    const rejected = yield* stored.accessToken(config.url).pipe(toMcpGatewayFailed);
    if (rejected === null) return outcome;
    const renewed = yield* stored.refreshAccessToken(config.url, rejected).pipe(toMcpGatewayFailed);
    if (renewed === null && stored.signedIn(config.url) && !stored.needsSignIn(config.url))
      return { ...outcome, needs: null, error: sourceText("error.backend.mcpSignInRenewalUnreached") };
    if (renewed === null) return outcome;
    const retried = yield* probe;
    if (retried.needs !== "sign_in" || retried.scopeRefused) return retried;
    if (yield* stored.endRefusedSignIn(config.url, renewed).pipe(toMcpGatewayFailed))
      yield* this.#hooks.refreshAllAgentRuntimes("now");
    return retried;
  });

  readonly #refreshForTestedTools = Effect.fnUntraced(function* (
    this: McpGateway,
    config: McpServerConfig,
    outcome: McpProbeOutcome,
  ) {
    if (outcome.error !== null) return;
    const saved = this.#servers.listEnabled().find((row) => row.id === config.id);
    const [key] = saved ? mcpFingerprintValues([saved]) : [];
    if (key === undefined || key !== mcpFingerprintValues([{ ...config, enabled: true }])[0]) return;
    const tools = `${outcome.toolCount}\u0000${outcome.toolSignature}`;
    const route = saved !== undefined && this.#proxied(saved) ? mcpOAuthProxyRoute(saved.id, saved.url) : null;
    const failedStart = (route !== null && this.#proxy.failedStart(route)) || this.#providerFailedStarts.has(config.id);
    if (this.#hooks.reloadMcpServers) yield* this.#hooks.reloadMcpServers();
    if (this.#testedTools.get(key) === tools && !failedStart) {
      if (saved && this.#hooks.refreshChatsWithOtherTools)
        yield* this.#hooks.refreshChatsWithOtherTools(saved, outcome);
      return;
    }
    this.#reconnect(config.id);
    yield* this.#hooks.refreshAllAgentRuntimes("after-background-work");
    if (failedStart) {
      if (route !== null) this.#proxy.reportedFailedStart(route);
      this.#providerFailedStarts.delete(config.id);
    }
    this.#testedTools.set(key, tools);
  });

  readonly inspect = Effect.fnUntraced(function* (this: McpGateway, config: McpServerConfig, tested = false) {
    const normalized = normalizeMcpConfig(config);
    const errors = mcpConfigErrors(normalized);
    const firstError = errors.name ?? errors.command ?? errors.url;
    if (firstError) return yield* new McpGatewayFailed({ cause: new Error(firstError) });
    if (!tested && this.#withheld(normalized)) return SIGN_IN_ASKED;
    const stored = this.#oauth;
    const silent: Pick<McpOAuthAuthority, "accessToken" | "signIn"> | undefined = stored
      ? { accessToken: (url) => stored.accessToken(url), signIn: () => null }
      : undefined;
    const outcome = yield* this.#probeStoredSignIn(normalized, silent, "here");
    if (!tested) return outcome;
    yield* this.#refreshForTestedTools(normalized, outcome);
    return { ...outcome, ...this.#providerNote(normalized, outcome) };
  });

  readonly listTools = Effect.fnUntraced(function* (
    this: McpGateway,
    config: McpServerConfig,
    owner: string,
  ): Effect.fn.Return<McpAnswer<readonly ListedMcpTool[]>> {
    if (this.#withheld(config)) return { error: sourceText("error.backend.mcpSignInRequired") };
    const kept = this.#toolLists.get(config.id);
    const fresh = kept && kept.until > Date.now() && isDeepStrictEqual(kept.config, config) ? kept : null;
    const list = fresh ?? {
      config,
      until: Date.now() + TOOL_LIST_KEPT_MS,
      tools: yield* this.#readTools(config, owner),
    };
    if (!fresh) this.#toolLists.set(config.id, list);
    const listed = yield* Fiber.join(list.tools).pipe(Effect.timeoutOption(TOOL_LIST_WAIT_MS));
    if (Option.isNone(listed)) return { error: "The app still starts. Search again in a moment." };
    if ("error" in listed.value) list.until = Math.min(list.until, Date.now() + FAILED_TOOL_LIST_KEPT_MS);
    return listed.value;
  });

  #readTools(config: McpServerConfig, owner: string) {
    return this.#callAccess(config).pipe(
      Effect.flatMap((access) =>
        listMcpServerTools(config, this.#toolRuntimes(), access, { sessions: this.#toolSessions, owner }),
      ),
      Effect.catch(({ cause }) =>
        Effect.succeed({ error: this.redact(cause instanceof Error ? cause.message : String(cause)) }),
      ),
      Effect.forkIn(this.#scope),
    );
  }

  readonly #callAccess = Effect.fnUntraced(function* (
    this: McpGateway,
    config: McpServerConfig,
    sent: (token: string | null) => void = () => undefined,
  ) {
    if (config.id === GITHUB_CONNECTOR_MCP_SERVER_ID) {
      const github = yield* this.#githubAuthorization();
      return { accessToken: () => Effect.succeed(github) };
    }
    const stored = this.#oauth;
    if (!stored) return undefined;
    return {
      accessToken: (url: string) => stored.accessToken(url).pipe(Effect.tap((token) => Effect.sync(() => sent(token)))),
    };
  });

  readonly callTool = Effect.fnUntraced(function* (
    this: McpGateway,
    config: McpServerConfig,
    name: string,
    args: McpToolArguments,
    agentId?: string,
    owner?: string,
    startedAt = Date.now(),
  ) {
    if (this.#withheld(config)) return { error: sourceText("error.backend.mcpSignInRequired") };
    const meter = this.#googleMeter(config);
    const overLimit = meter ? yield* meter.take([name]) : null;
    if (overLimit) {
      this.#logger.warn("An MCP server reached a tool call limit of this server.");
      if (overLimit.stop && agentId) this.#hooks.googleAppsStopped?.(agentId, overLimit.stop);
      return { error: overLimit.message };
    }
    const stored = this.#oauth;
    const sent: { token: string | null } = { token: null };
    const access = yield* this.#callAccess(config, (token) => {
      sent.token = token;
    });
    const outcome = yield* callMcpServerTool(
      config,
      name,
      args,
      this.#toolRuntimes(),
      access,
      owner === undefined ? undefined : { sessions: this.#toolSessions, owner },
    ).pipe(
      Effect.tapError(() => (meter ? meter.give([name]) : Effect.void)),
      toMcpGatewayFailed,
    );
    if (meter && "error" in outcome && (outcome.status === 429 || outcome.answered !== true)) yield* meter.give([name]);
    if (meter && "status" in outcome && outcome.status === 429) {
      this.#logger.warn("Google limited the tool calls of an MCP server.");
      return { error: meter.limitedMessage };
    }
    if (meter?.withheldMessage && "result" in outcome && isGooglePolicyRefusal(outcome.result)) {
      this.#logger.warn("Google refused an MCP tool call by its data protection rules.");
      return { error: meter.withheldMessage };
    }
    if (agentId !== undefined && owner !== undefined && this.#asksInChat(config)) {
      const chat = {
        agentKey: mcpOAuthProxyAgentKey(agentId),
        threadId: owner,
        tool: name,
        arguments: args,
        startedAt,
      };
      const approved = yield* this.#approvedInChat(config, chat, outcome);
      if (approved) return { result: approved };
    }
    const refusedScope = "refusedScope" in outcome ? outcome.refusedScope : undefined;
    if (refusedScope === undefined || !stored || sent.token === null) return outcome;
    const refusal = yield* stored.recordScopeRefusal(config.url, sent.token, refusedScope).pipe(toMcpGatewayFailed);
    return {
      error:
        refusal === "unavailable"
          ? sourceText("error.backend.mcpOAuthScopeUnavailable")
          : sourceText("error.backend.mcpOAuthScopeNeeded"),
    };
  });

  readonly #approvedInChat = Effect.fnUntraced(function* (
    this: McpGateway,
    config: McpServerConfig,
    chat: McpChatCall,
    outcome: McpToolCallOutcome,
  ) {
    const answer = "result" in outcome ? outcome.result : outcome.asksApproval ? APPROVAL_REFUSAL : null;
    if (!answer) return null;
    const route = mcpOAuthProxyRoute(config.id, config.url);
    const approved = yield* this.#proxy.approveChatCall(route, chat, answer).pipe(toMcpGatewayFailed);
    if (!approved) return null;
    const { error, result } = approved;
    const text = isDynamicRecord(error) && isString(error.message) ? error.message : null;
    const decoded = CallToolResultSchema.safeParse(
      text === null ? result : { isError: true, content: [{ type: "text", text }] },
    );
    return decoded.success ? decoded.data : null;
  });

  releaseToolSessions(owner: string): Effect.Effect<void> {
    return this.#toolSessions.release(owner);
  }

  readonly signIn = Effect.fnUntraced(function* (
    this: McpGateway,
    input: TestMcpServerInput,
    open?: McpSignInOpener,
    deepLinkRedirectUrl?: string,
  ) {
    const result = yield* this.test(input, {
      interactive: true,
      signInPlace: "here",
      ...(open ? { open } : {}),
      ...(open && deepLinkRedirectUrl !== undefined ? { deepLinkRedirectUrl } : {}),
    }).pipe(
      Effect.onExit((exit) =>
        Exit.isSuccess(exit) && exit.value.error === null ? Effect.void : this.#dropUnfinishedSignIn(input.config.url),
      ),
    );
    const resource = mcpOAuthAccountKey(input.config.url);
    const signedIn =
      resource === null
        ? []
        : this.#servers
            .listEnabled()
            .filter((config) => config.transport === "http" && mcpOAuthAccountKey(config.url) === resource);
    if (result.error === null && signedIn.length > 0) {
      for (const config of signedIn) {
        this.#reconnect(config.id);
        this.#forgetStartReason(config.id);
      }
      yield* this.#hooks.refreshAllAgentRuntimes("after-background-work");
      const signedInAt = performance.now();
      for (const config of signedIn) this.#signedInAt.set(config.id, signedInAt);
    }
    if (resource !== null) {
      if (result.error === null) this.#signInFailures.delete(resource);
      else if (matchingSourceKeys(result.error)[0] !== "error.backend.mcpSignInCancelled")
        this.#signInFailures.set(resource, result.error);
    }
    return result;
  });

  #savedAddress(url: string): boolean {
    const account = mcpOAuthAccountKey(url);
    return this.#servers.list().some((row) => row.transport === "http" && mcpOAuthAccountKey(row.url) === account);
  }

  #dropUnfinishedSignIn(url: string): Effect.Effect<void> {
    const oauth = this.#oauth;
    if (!oauth || this.#savedAddress(url)) return Effect.void;
    return oauth.dropUnfinishedSignIn(url).pipe(
      Effect.catch((failure) =>
        Effect.sync(() =>
          this.#logger.warn("OpenBot could not remove an unfinished MCP sign-in.", {
            cause: toLogValue(failure.cause),
          }),
        ),
      ),
    );
  }

  signInFailure(url: string): string | null {
    const resource = mcpOAuthAccountKey(url);
    return (resource !== null && this.#signInFailures.get(resource)) || null;
  }

  additionalScopes(config: McpServerConfig): string[] | undefined {
    return this.#proxied(config) ? this.#oauth?.additionalScopes(config.url) : undefined;
  }

  cancelSignIn(url: string): void {
    this.#oauth?.cancelSignIn(url);
  }

  signInLink(url: string): string | null {
    return this.#oauth?.signInLink(url) ?? null;
  }

  receiveSignInAddress(url: string, address: string): McpSignInAddressOutcome {
    return this.#oauth?.receiveSignInAddress(url, address) ?? "ended";
  }

  finishSignInAddress(url: string, address: string): Effect.Effect<McpSignInAddressOutcome> {
    return this.#oauth?.finishSignInAddress(url, address) ?? Effect.succeed("ended");
  }

  readonly signOut = Effect.fn("McpGateway.signOut")(function* (this: McpGateway, input: SignOutMcpServerInput) {
    const config = this.#httpRow(input.mcpServerId);
    if (config && this.#oauth) {
      this.#oauth.cancelSignIn(config.url);
      const resource = mcpOAuthAccountKey(config.url);
      if (resource !== null) this.#signInFailures.delete(resource);
      yield* this.#oauth.signOut(config.url).pipe(toMcpGatewayFailed);
      yield* this.#hooks.refreshAllAgentRuntimes("now");
    }
    return this.signIns();
  }, Effect.uninterruptible);

  signInApp(input: McpSignInAppInput): McpSignInAppState {
    const config = this.#httpRow(input.mcpServerId);
    const oauth = this.#oauth;
    return {
      redirectUrl: oauth && config ? oauth.signInAppRedirectUrl(config.url) : (oauth?.redirectUrl ?? null),
      app: config && oauth ? oauth.signInApp(config.url) : null,
    };
  }

  readonly saveSignInApp = Effect.fn("McpGateway.saveSignInApp")(function* (
    this: McpGateway,
    input: SaveMcpSignInAppInput,
  ) {
    const { config, oauth } = yield* this.#signInAppTarget(input.mcpServerId);
    if (!input.clientId.trim())
      return yield* new McpGatewayFailed({
        cause: new McpServerError(sourceText("error.backend.mcpSignInAppClientId")),
      });
    const proxied = this.#proxied(config);
    const dropped = yield* oauth
      .saveSignInApp(config.url, { clientId: input.clientId, clientSecret: input.clientSecret, scope: input.scope })
      .pipe(toMcpGatewayFailed);
    if (dropped || this.#proxied(config) !== proxied) yield* this.#hooks.refreshAllAgentRuntimes("now");
    return this.signInApp(input);
  }, Effect.uninterruptible);

  readonly removeSignInApp = Effect.fn("McpGateway.removeSignInApp")(function* (
    this: McpGateway,
    input: McpSignInAppInput,
  ) {
    const { config, oauth } = yield* this.#signInAppTarget(input.mcpServerId);
    if (yield* oauth.removeSignInApp(config.url).pipe(toMcpGatewayFailed))
      yield* this.#hooks.refreshAllAgentRuntimes("now");
    return this.signInApp(input);
  }, Effect.uninterruptible);

  #signInAppTarget(
    mcpServerId: string,
  ): Effect.Effect<{ config: McpServerConfig; oauth: McpOAuthAuthority }, McpGatewayFailed> {
    const config = this.#httpRow(mcpServerId);
    if (!config)
      return new McpGatewayFailed({ cause: new McpServerError(sourceText("error.backend.mcpSignInAppNoServer")) });
    if (!this.#oauth)
      return new McpGatewayFailed({ cause: new McpServerError(sourceText("error.backend.mcpSignInAppUnavailable")) });
    return Effect.succeed({ config, oauth: this.#oauth });
  }

  #httpRow(mcpServerId: string): McpServerConfig | undefined {
    return this.#servers.list().find((row) => row.id === mcpServerId && row.transport === "http");
  }

  signIns(): McpSignInState[] {
    const oauth = this.#oauth;
    return this.#servers
      .list()
      .filter((config) => config.transport === "http")
      .map((config) => {
        const needsSignIn = this.#awaitsSignIn(config);
        return {
          mcpServerId: config.id,
          signedIn: !needsSignIn && (oauth?.signedIn(config.url) ?? false),
          needsSignIn,
        };
      });
  }

  serviceSignIns(host: string): McpServiceSignIn[] {
    const oauth = this.#oauth;
    if (!oauth) return [];
    const rows = this.#servers.listEnabled().filter((row) => {
      if (!this.#proxied(row) || !oauth.signedIn(row.url)) return false;
      try {
        return new URL(row.url).hostname === host;
      } catch {
        return false;
      }
    });
    return [
      ...rows.filter((row) => mcpAccountFragment(row.url) === null),
      ...rows.filter((row) => mcpAccountFragment(row.url) !== null),
    ].map((config) => ({
      id: config.id,
      name: mcpAccountFragment(config.url) === null ? null : config.name,
      url: withoutMcpAccountFragment(config.url),
      token: () => oauth.accessToken(config.url),
      refresh: (rejected: string) => oauth.refreshAccessToken(config.url, rejected),
    }));
  }

  serviceSignIn(host: string, accountId: string | null = null): McpServiceSignIn | null {
    const accounts = this.serviceSignIns(host);
    return (accountId === null ? accounts[0] : accounts.find((account) => account.id === accountId)) ?? null;
  }

  signInOffer(config: McpServerConfig): Effect.Effect<McpSignInOffer> {
    const oauth = this.#oauth;
    if (!oauth || config.transport !== "http" || hasMcpCredentialHeader(config)) return Effect.succeed("none");
    return oauth.signInOffer(config.url);
  }

  enabled(): McpServerConfig[] {
    const servers = this.#servers.listKept();
    const computerUse = this.#computerUseMcpServer();
    const github = this.#githubConnector?.mcpServer() ?? null;
    const kept = this.#keptEnabled;
    if (
      kept?.servers === servers &&
      sameMcpServerConfig(kept.computerUse, computerUse) &&
      sameMcpServerConfig(kept.github, github)
    )
      return kept.configs;
    const configured = servers.filter((config) => config.enabled);
    const builtIn: McpServerConfig[] = [];
    if (computerUse) builtIn.push(computerUse);
    if (github && !configured.some((config) => config.name === github.name)) builtIn.push(github);
    const configs = this.#handoff.record([...configured, ...builtIn]);
    this.#keptEnabled = { servers, computerUse, github, configs };
    return configs;
  }

  builtIn(): McpServerConfig[] {
    return this.#builtIn(this.#servers.listEnabled());
  }

  #builtIn(configured: readonly McpServerConfig[]): McpServerConfig[] {
    const builtIn: McpServerConfig[] = [];
    const computerUse = this.#computerUseMcpServer();
    if (computerUse) builtIn.push(computerUse);
    const github = this.#githubConnector?.mcpServer() ?? null;
    if (github && !configured.some((config) => config.name === github.name)) builtIn.push(github);
    return builtIn;
  }

  reportDrops(provider: AgentProvider, drops: readonly McpServerDrop[], chat: McpSessionChat | null = null): void {
    for (const drop of drops) {
      const computerUse =
        drop.name === COMPUTER_USE_MCP_SERVER_NAME &&
        drop.reason === "failed_to_start" &&
        refusedTool(drop) === undefined;
      if (computerUse) this.#hooks.computerUseNotStarted?.(provider, chat);
      if (!this.#claimDropReport(provider, drop)) continue;
      this.#logger.warn("An MCP server was not given to a provider.", {
        provider,
        server: drop.name,
        reason: drop.reason,
        detail: this.redact(drop.detail),
      });
      if (drop.signIn) {
        this.reportSignInFailure(provider, drop.name, drop.detail);
        continue;
      }
      if (computerUse) continue;
      const alert = this.#builtInStartAlert(provider, drop);
      const texts = alert ? [alert.text] : dropTexts(provider, drop);
      for (const text of texts) this.#hooks.emitError(alert?.code ?? "mcp_server_not_started", this.redact(text));
    }
  }

  #builtInStartAlert(provider: AgentProvider, drop: McpServerDrop): { code: string; text: string } | null {
    if (drop.reason !== "failed_to_start" || refusedTool(drop) !== undefined) return null;
    const label = { provider: agentProviderName(provider) };
    const connectsGitHub =
      drop.name === GITHUB_CONNECTOR_MCP_SERVER_NAME &&
      !this.#servers.listEnabled().some((config) => config.name === drop.name);
    return connectsGitHub
      ? { code: "mcp_server_not_started", text: sourceText("error.backend.githubToolsNotStarted", label) }
      : null;
  }

  #claimDropReport(provider: AgentProvider, drop: McpServerDrop): boolean {
    if (drop.reason === "command_not_found") {
      if (this.#reportedMissingCommands.get(drop.name) === drop.detail) return false;
      this.#reportedMissingCommands.set(drop.name, drop.detail);
      return true;
    }
    const key = [provider, drop.name, drop.reason, drop.detail].join("\u0000");
    if (this.#reportedDrops.has(key)) return false;
    this.#reportedDrops.add(key);
    return true;
  }

  reportSignInFailure(provider: AgentProvider, name: string, signInText: string): void {
    const config = this.#servers.listEnabled().find((row) => row.transport === "http" && row.name === name);
    const emit = (text: string) => this.#hooks.emitError("mcp_server_not_started", text);
    if (!config) {
      emit(signInText);
      return;
    }
    const keyText = sourceText("error.backend.mcpServerKeyForProvider", {
      provider: agentProviderName(provider),
      name,
    });
    Effect.runFork(
      this.#checkUnsigned(config).pipe(
        Effect.flatMap(Fiber.join),
        Effect.timeoutOrElse({ duration: SIGN_IN_FAILURE_CHECK_MS, orElse: () => Effect.succeed(null) }),
        Effect.exit,
        Effect.flatMap((exit) =>
          Effect.sync(() => emit(Exit.isSuccess(exit) && exit.value?.needs === "key" ? keyText : signInText)),
        ),
        Effect.forkIn(this.#scope),
      ),
    );
  }

  redact(text: string): string {
    return redactMcpValues(text, this.#secretValues());
  }

  redactionSnapshot(): (text: string) => string {
    const values = this.#secretValues();
    return (text) => redactMcpValues(text, values, redactSecrets);
  }

  redactKeepingUnscanned(text: string): string {
    return redactMcpValues(text, this.#secretValues(), redactTextKeepingUnscanned);
  }

  redactForAgent(text: string): string {
    return redactMcpValues(text, this.#secretValues(), redactSecrets);
  }

  redactModelText(text: string): string {
    return this.modelTextMask().mask(text);
  }

  modelTextMask(): ModelTextMask {
    const servers = this.#servers.listKept();
    const handoffRevision = this.#handoff.modelTextRevision();
    const kept = this.#keptModelTextMask;
    if (kept?.servers === servers && kept.handoffRevision === handoffRevision) return kept.mask;
    const mask = modelTextMask([...mcpModelTextValues(servers), ...this.#handoff.modelTextValues()]);
    this.#keptModelTextMask = { servers, handoffRevision, mask };
    return mask;
  }

  #secretValues(): readonly string[] {
    const servers = this.#servers.listKept();
    const handoffRevision = this.#handoff.valuesRevision();
    const kept = this.#keptSecretValues;
    if (kept?.servers === servers && kept.handoffRevision === handoffRevision) return kept.values;
    const values = [...mcpSecretValues(servers), ...this.#handoff.values()];
    this.#keptSecretValues = { servers, handoffRevision, values };
    return values;
  }
}

function savedFingerprint(config: McpServerConfig): string | undefined {
  return mcpFingerprintValues([{ ...config, enabled: true }])[0];
}

function unsignedCheckKey(config: McpServerConfig): string {
  return JSON.stringify([config.id, ...mcpFingerprintValues([{ ...config, enabled: true }])]);
}

function dropTexts(provider: AgentProvider, drop: McpServerDrop): string[] {
  if (drop.reason !== "tools_left_out") return [dropText(provider, drop)];
  const room = USER_ERROR_MESSAGE_LIMIT - dropText(provider, { ...drop, detail: "" }).length;
  const lists: string[] = [];
  for (const tool of drop.detail.split(", ")) {
    const longer = `${lists.at(-1)}, ${tool}`;
    if (lists.length > 0 && longer.length <= room) lists[lists.length - 1] = longer;
    else lists.push(tool);
  }
  return lists.map((detail) => dropText(provider, { ...drop, detail }));
}

function dropText(provider: AgentProvider, drop: McpServerDrop): string {
  if (drop.reason === "failed_in_provider") return drop.detail;
  if (drop.reason === "unsupported_tool_name")
    return sourceText("error.backend.mcpServerToolNameUnsupported", {
      provider: agentProviderName(provider),
      name: drop.name,
      tool: drop.detail,
    });
  if (drop.reason === "unsupported_schema")
    return sourceText("error.backend.mcpServerToolSchemaUnsupported", {
      provider: agentProviderName(provider),
      name: drop.name,
      tool: drop.detail,
    });
  if (drop.reason === "tools_left_out")
    return sourceText("error.backend.mcpServerToolsLeftOut", {
      provider: agentProviderName(provider),
      name: drop.name,
      tools: drop.detail,
    });
  if (drop.reason === "schema_check_pending")
    return sourceText("error.backend.mcpServerToolCheckPending", {
      provider: agentProviderName(provider),
      name: drop.name,
    });
  if (drop.reason === "command_not_found" && isProgramPath(drop.detail))
    return sourceText("error.backend.mcpServerProgramMissing", { name: drop.name });
  const names = { provider: agentProviderName(provider), name: drop.name };
  if (drop.reason === "failed_to_start") {
    const tool = refusedTool(drop);
    if (tool !== undefined) return sourceText("error.backend.mcpServerToolSchemaUnsupported", { ...names, tool });
    if (matchingSourceKeys(drop.detail).includes("error.backend.mcpServerStartAbandoned"))
      return sourceText("error.backend.mcpServerTimedOutInProvider", names);
  }
  if (matchingSourceKeys(drop.detail).includes("error.backend.mcpWorkingDirectoryConfined"))
    return sourceText("error.backend.mcpServerWorkingDirectoryConfinedForProvider", names);
  return sourceText(DROP_TEXT[drop.reason], names);
}

const DROP_TEXT = {
  command_not_found: "error.backend.mcpServerProgramNotFoundForProvider",
  working_directory_unsupported: "error.backend.mcpServerWorkingDirectoryForProvider",
  name_conflict: "error.backend.mcpServerNameConflictForProvider",
  provider_limit: "error.backend.mcpServerOverLimitForProvider",
  unusable: "error.backend.mcpServerConnectionForProvider",
  failed_to_start: "error.backend.mcpServerFailedForProvider",
} as const satisfies Record<
  Exclude<
    McpServerDrop["reason"],
    "failed_in_provider" | "unsupported_tool_name" | "unsupported_schema" | "tools_left_out" | "schema_check_pending"
  >,
  keyof SourceMessages
>;

function refusedTool(drop: McpServerDrop): string | undefined {
  return sourceTextValues(drop.detail, "error.backend.mcpToolSchemaRefused")?.tool;
}

function isProgramPath(detail: string): boolean {
  const command = sourceTextValues(detail, "error.backend.mcpCommandNotFound")?.command?.trim() ?? "";
  return command.startsWith("~") || isAbsolute(command);
}

export class McpGatewayFailed extends Schema.TaggedError<McpGatewayFailed>()("McpGatewayFailed", {
  cause: Schema.Defect(),
}) {}

export const { rewrap: toMcpGatewayFailed } = causeHelpers(McpGatewayFailed);
