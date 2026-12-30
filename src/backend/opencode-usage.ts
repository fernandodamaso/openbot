import { existsSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import type { UsageTokens } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Option, Result, Schema } from "effect";
import type { AcpProviderRefusal } from "./acp-flavor";
import { databaseStatVersion } from "./file-stat-version";
import { OPENCODE_GO_PROVIDER } from "./opencode-config";
import { openCodeDataDirectory } from "./process-confinement";
import {
  type AccountRateLimitsReadResult,
  type AccountRateLimitWindowResult,
  bindingWindow,
  getRecord,
  getString,
} from "./protocol";
import { type UsageFetch, withUsageFetch } from "./usage-fetch";

const OPENCODE_GO_USAGE_URL = "https://opencode.ai/zen/go/v1/usage";

const OPENCODE_GO_USAGE_TIMEOUT_MS = 10_000;
const ROLLING_WINDOW_MINS = 300;
const WEEKLY_WINDOW_MINS = 10_080;
const MONTHLY_WINDOW_MINS = 43_200;

const NO_USAGE: AccountRateLimitsReadResult = { rateLimits: null, rateLimitsByLimitId: null };

class OpenCodeUsageFailed extends Schema.TaggedError<OpenCodeUsageFailed>()("OpenCodeUsageFailed", {
  cause: Schema.Defect(),
}) {}

const OPENCODE_CONSOLE_URL = "https://opencode.ai/console";
const OPENCODE_DB_BUSY_TIMEOUT_MS = 100;

export function openCodeDatabasePath(env: NodeJS.ProcessEnv): string | null {
  const databaseFile = env.OPENCODE_DB || "opencode.db";
  return databaseFile === ":memory:" ? null : resolve(openCodeDataDirectory(env), databaseFile);
}

export function readOpenCodeDatabase<A>(databasePath: string, read: (database: DatabaseSync) => A): A {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    database.exec(`PRAGMA busy_timeout = ${OPENCODE_DB_BUSY_TIMEOUT_MS}`);
    return read(database);
  } finally {
    database.close();
  }
}

const AuthFileKey = Schema.Struct({ type: Schema.Literal("api"), key: Schema.String });
const decodeAuthFileKey = Schema.decodeUnknownOption(AuthFileKey);
const AuthFile = Schema.Struct({
  "opencode-go": Schema.optionalKey(Schema.Unknown),
  opencode: Schema.optionalKey(Schema.Unknown),
});
const decodeAuthFile = Schema.decodeUnknownOption(Schema.fromJsonString(AuthFile));
const StoredMetadata = Schema.optionalKey(
  Schema.NullOr(
    Schema.Struct({ server: Schema.optionalKey(Schema.Unknown), orgID: Schema.optionalKey(Schema.Unknown) }),
  ),
);
const StoredKey = Schema.Struct({ type: Schema.Literal("key"), key: Schema.String, metadata: StoredMetadata });
const StoredSignIn = Schema.Struct({
  type: Schema.Literal("oauth"),
  access: Schema.String,
  expires: Schema.Finite,
  metadata: StoredMetadata,
});
const StoredCredential = Schema.Union([StoredKey, StoredSignIn]);
const decodeStoredCredential = Schema.decodeUnknownOption(Schema.fromJsonString(StoredCredential));
type StoredCredential = typeof StoredCredential.Type;

interface GoUsageCredential {
  readonly token: string;
  readonly workspace?: string;
}

export const readOpenCodeGoUsage = Effect.fn("OpenCode.readGoUsage")(function* (apiKey: string | null) {
  const credentials = apiKey ? [{ token: apiKey }] : yield* readOwnCredentials();
  for (const credential of credentials) {
    const usage = yield* readGoUsage(credential);
    if (usage) return usage;
    if (!apiKey) storedGoCredentialsCache = null;
  }
  return NO_USAGE;
});

function distinctCredentials(candidates: readonly (GoUsageCredential | undefined)[]): GoUsageCredential[] {
  const credentials: GoUsageCredential[] = [];
  for (const candidate of candidates) {
    if (candidate && !credentials.some((credential) => credential.token === candidate.token))
      credentials.push(candidate);
  }
  return credentials;
}

function keyCredential(key: string | undefined): GoUsageCredential | undefined {
  return key ? { token: key } : undefined;
}

const readOwnCredentials = Effect.fn("OpenCode.readOwnCredentials")(function* () {
  const env = process.env;
  const dataDirectory = openCodeDataDirectory(env);
  const inlineAuth = env.OPENCODE_AUTH_CONTENT;
  const authText =
    inlineAuth ||
    (yield* Effect.tryPromise({
      try: () => readFile(join(dataDirectory, "auth.json"), "utf8"),
      catch: (cause) => new OpenCodeUsageFailed({ cause }),
    }).pipe(Effect.orElseSucceed(() => "")));
  const authFile = Option.getOrUndefined(decodeAuthFile(authText));
  const goKey = (authFileApiKey(authFile, "opencode-go")?.key ?? env.OPENCODE_API_KEY)?.trim();
  const consoleFile = authFileApiKey(authFile, "opencode");
  const consoleFileKey = consoleFile?.servedByConsole ? consoleFile.key.trim() : undefined;
  const databasePath = openCodeDatabasePath(env);
  const storedKeysPath = inlineAuth ? null : databasePath;
  const stored = storedKeysPath
    ? yield* readConsoleServedCredentials(storedKeysPath)
    : { consoleCredential: undefined, storedGoCredential: undefined };
  return distinctCredentials([
    stored.consoleCredential,
    stored.storedGoCredential,
    keyCredential(goKey),
    keyCredential(consoleFileKey),
  ]);
});

const AuthFileEntries = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const decodeAuthFileEntriesOption = Schema.decodeUnknownOption(AuthFileEntries);
const decodeAuthFileEntriesSync = Schema.decodeUnknownSync(AuthFileEntries);
const AuthFileEntry = Schema.Struct({ type: Schema.String });
const decodeAuthFileEntry = Schema.decodeUnknownOption(AuthFileEntry);

const readAuthFileEntries = Effect.fn("OpenCode.readAuthFileEntries")(function* (env: NodeJS.ProcessEnv) {
  const authText =
    env.OPENCODE_AUTH_CONTENT ||
    (yield* Effect.try({
      try: () => readFileSync(join(openCodeDataDirectory(env), "auth.json"), "utf8"),
      catch: (cause) => new OpenCodeUsageFailed({ cause }),
    }).pipe(Effect.orElseSucceed(() => "")));
  return decodeAuthFileEntriesOption(authText);
});

const readAuthFileProviders = Effect.fn("OpenCode.readAuthFileProviders")(function* (env: NodeJS.ProcessEnv) {
  const entries = yield* readAuthFileEntries(env);
  if (Option.isNone(entries)) return [];
  return Object.entries(entries.value)
    .filter(([, entry]) => Option.isSome(decodeAuthFileEntry(entry)))
    .map(([provider]) => provider);
});

const PROVIDER_CREDENTIAL_QUERY = "SELECT 1 FROM credential WHERE integration_id = ? AND active IS NOT 0 LIMIT 1";
const ACTIVE_CREDENTIAL_PROVIDERS_QUERY = "SELECT DISTINCT integration_id FROM credential WHERE active IS NOT 0";

const hasStoredCredential = Effect.fn("OpenCode.hasStoredCredential")(function* (
  env: NodeJS.ProcessEnv,
  provider: string,
) {
  const databasePath = openCodeDatabasePath(env);
  if (env.OPENCODE_AUTH_CONTENT || !databasePath || !existsSync(databasePath)) return false;
  return yield* Effect.try({
    try: () =>
      readOpenCodeDatabase(
        databasePath,
        (database) => database.prepare(PROVIDER_CREDENTIAL_QUERY).get(provider) !== undefined,
      ),
    catch: (cause) => new OpenCodeUsageFailed({ cause }),
  }).pipe(Effect.orElseSucceed(() => false));
});

export const hasOpenCodeProviderKey = Effect.fn("OpenCode.hasProviderKey")(function* (
  provider: string,
  env: NodeJS.ProcessEnv,
) {
  if ((yield* readAuthFileProviders(env)).includes(provider)) return true;
  return yield* hasStoredCredential(env, provider);
});

const StoredSecretFields = Schema.Struct({
  key: Schema.optional(Schema.String),
  access: Schema.optional(Schema.String),
  refresh: Schema.optional(Schema.String),
  token: Schema.optional(Schema.String),
});
const decodeStoredSecretFields = Schema.decodeUnknownOption(StoredSecretFields);
const decodeStoredSecretRow = Schema.decodeUnknownOption(Schema.fromJsonString(StoredSecretFields));

function storedSecretValues(fields: Option.Option<typeof StoredSecretFields.Type>): string[] {
  if (Option.isNone(fields)) return [];
  const { key, access, refresh, token } = fields.value;
  return [key, access, refresh, token].flatMap((value) => (value?.trim() ? [value.trim()] : []));
}

const ACTIVE_CREDENTIAL_VALUES_QUERY = "SELECT value FROM credential WHERE active IS NOT 0";

export const readOpenCodeStoredSecrets = Effect.fn("OpenCode.readStoredSecrets")(function* (env: NodeJS.ProcessEnv) {
  const entries = yield* readAuthFileEntries(env);
  const fileSecrets = Option.isSome(entries)
    ? Object.values(entries.value).flatMap((entry) => storedSecretValues(decodeStoredSecretFields(entry)))
    : [];
  const databasePath = openCodeDatabasePath(env);
  if (env.OPENCODE_AUTH_CONTENT || !databasePath || !existsSync(databasePath)) return fileSecrets;
  const rows = yield* Effect.try({
    try: () => readOpenCodeDatabase(databasePath, (database) => database.prepare(ACTIVE_CREDENTIAL_VALUES_QUERY).all()),
    catch: (cause) => new OpenCodeUsageFailed({ cause }),
  }).pipe(Effect.orElseSucceed(() => []));
  return [...fileSecrets, ...rows.flatMap((row) => storedSecretValues(decodeStoredSecretRow(row.value)))];
});

const readStoredCredentialProviders = Effect.fn("OpenCode.readStoredCredentialProviders")(function* (
  env: NodeJS.ProcessEnv,
) {
  const databasePath = openCodeDatabasePath(env);
  if (env.OPENCODE_AUTH_CONTENT || !databasePath || !existsSync(databasePath)) return [];
  return yield* Effect.try({
    try: () =>
      readOpenCodeDatabase(databasePath, (database) =>
        database
          .prepare(ACTIVE_CREDENTIAL_PROVIDERS_QUERY)
          .all()
          .flatMap((row) => (typeof row.integration_id === "string" ? [row.integration_id] : [])),
      ),
    catch: (cause) => new OpenCodeUsageFailed({ cause }),
  }).pipe(Effect.orElseSucceed((): string[] => []));
});

const CREDENTIAL_TABLE_QUERY = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'credential'";
const STORED_SIGN_INS_QUERY = "SELECT id, integration_id, active IS NOT 0 AS active FROM credential ORDER BY id";

function fileVersion(path: string): string {
  const stats = statSync(path, { throwIfNoEntry: false });
  return stats ? `${stats.ino}:${stats.size}:${stats.mtimeMs}` : "missing";
}

function authFileSignIns(path: string): string[] {
  if (!existsSync(path)) return [];
  const entries = decodeAuthFileEntriesSync(readFileSync(path, "utf8"));
  return Object.entries(entries)
    .flatMap(([provider, entry]) =>
      Option.match(decodeAuthFileEntry(entry), {
        onNone: () => [],
        onSome: ({ type }) => [`${provider}:${type}`],
      }),
    )
    .sort();
}

function databaseSignIns(path: string | null): string[] {
  if (!path || !existsSync(path)) return [];
  return readOpenCodeDatabase(path, (database) =>
    database.prepare(CREDENTIAL_TABLE_QUERY).get()
      ? database
          .prepare(STORED_SIGN_INS_QUERY)
          .all()
          .map((row) => `${row.id}:${row.integration_id}:${row.active}`)
      : [],
  );
}

export function openCodeSignInsReader(env: NodeJS.ProcessEnv): () => string {
  if (env.OPENCODE_AUTH_CONTENT) return () => "";
  const authFile = join(openCodeDataDirectory(env), "auth.json");
  const database = openCodeDatabasePath(env);
  const files = [authFile, ...(database ? [database, `${database}-wal`] : [])];
  let known = { files: "", signIns: "" };
  return () => {
    try {
      const version = files.map(fileVersion).join("|");
      if (version !== known.files)
        known = {
          files: version,
          signIns: JSON.stringify([authFileSignIns(authFile), databaseSignIns(database)]),
        };
    } catch {
      return known.signIns;
    }
    return known.signIns;
  };
}

export interface OpenCodeMediaProviders {
  readonly paysForMedia: (provider: string) => boolean;
  readonly paysForMediaKey: (variable: string) => boolean;
}

const CATALOG_META_KEY = /^models-dev:v(\d+):catalog:meta$/u;

export function newestCatalogMeta(database: DatabaseSync): { readonly key: string; readonly value: unknown } | null {
  const newest = database
    .prepare("SELECT key, value FROM kv WHERE key GLOB 'models-dev:v*:catalog:meta'")
    .all()
    .flatMap(({ key, value }) => {
      const version = typeof key === "string" ? CATALOG_META_KEY.exec(key)?.[1] : undefined;
      return version ? [{ version: Number(version), value }] : [];
    })
    .sort((left, right) => right.version - left.version)[0];
  return newest ? { key: `models-dev:v${newest.version}:catalog`, value: newest.value } : null;
}

const MEDIA_PROVIDERS_WITHOUT_CATALOG: OpenCodeMediaProviders = {
  paysForMedia: (provider) => provider !== OPENCODE_GO_PROVIDER,
  paysForMediaKey: () => true,
};

const CatalogMeta = Schema.fromJsonString(Schema.Struct({ digest: Schema.String }));
const decodeCatalogMeta = Schema.decodeUnknownOption(CatalogMeta);
const CatalogBody = Schema.Union([Schema.Array(Schema.Unknown), Schema.Record(Schema.String, Schema.Unknown)]);
const StoredCatalog = Schema.fromJsonString(
  Schema.Struct({
    digest: Schema.String,
    body: Schema.optionalKey(Schema.Unknown),
    base: Schema.optionalKey(Schema.String),
  }),
);
const decodeStoredCatalog = Schema.decodeUnknownOption(StoredCatalog);
const decodeCatalogBody = Schema.decodeUnknownOption(Schema.Union([CatalogBody, Schema.fromJsonString(CatalogBody)]));
const decodeKeyedProvider = Schema.decodeUnknownOption(
  Schema.Struct({
    env: Schema.optionalKey(Schema.Array(Schema.String)),
    models: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  }),
);
const decodeListedProvider = Schema.decodeUnknownOption(
  Schema.Struct({
    info: Schema.Struct({ id: Schema.String }),
    environment: Schema.optionalKey(Schema.Array(Schema.String)),
    models: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  }),
);
const isMediaModel = Schema.is(Schema.Struct({ type: Schema.Literals(["image", "video"]) }));

interface CatalogProvider {
  readonly id: string;
  readonly keys: readonly string[];
  readonly models: readonly unknown[];
}

let catalogCache: { readonly source: string; readonly media: OpenCodeMediaProviders } | null = null;

function catalogProviders(body: typeof CatalogBody.Type): CatalogProvider[] {
  if (Array.isArray(body))
    return body.flatMap((entry) =>
      Option.match(decodeListedProvider(entry), {
        onNone: () => [],
        onSome: ({ info, environment = [], models = [] }) => [{ id: info.id, keys: environment, models }],
      }),
    );
  return Object.entries(body).flatMap(([id, entry]) =>
    Option.match(decodeKeyedProvider(entry), {
      onNone: () => [],
      onSome: ({ env = [], models = {} }) => [{ id, keys: env, models: Object.values(models) }],
    }),
  );
}

function mediaProvidersOf(body: typeof CatalogBody.Type): OpenCodeMediaProviders {
  const paying = catalogProviders(body).filter(({ models }) => models.some(isMediaModel));
  const providers = new Set(["opencode", ...paying.map(({ id }) => id)]);
  const keys = new Set(["OPENCODE_API_KEY", ...paying.flatMap((entry) => entry.keys.map((key) => key.toUpperCase()))]);
  return { paysForMedia: (provider) => providers.has(provider), paysForMediaKey: (variable) => keys.has(variable) };
}

function unpackedCatalog(base: string): string | null {
  return Result.getOrNull(Result.try(() => gunzipSync(Buffer.from(base, "base64")).toString("utf8")));
}

function readCatalogMediaProviders(database: DatabaseSync, databasePath: string): OpenCodeMediaProviders {
  const newest = newestCatalogMeta(database);
  const meta = decodeCatalogMeta(newest?.value);
  if (!newest || Option.isNone(meta)) return MEDIA_PROVIDERS_WITHOUT_CATALOG;
  const source = `${databasePath}\n${newest.key}\n${meta.value.digest}`;
  if (catalogCache?.source === source) return catalogCache.media;
  const row = database.prepare("SELECT value FROM kv WHERE key = ?").get(newest.key);
  const catalog = decodeStoredCatalog(row?.value);
  const body = Option.flatMap(catalog, ({ base, body }) =>
    decodeCatalogBody(base === undefined ? body : unpackedCatalog(base)),
  );
  const media = Option.isSome(body) ? mediaProvidersOf(body.value) : MEDIA_PROVIDERS_WITHOUT_CATALOG;
  if (Option.isNone(body) || Option.getOrNull(catalog)?.digest === meta.value.digest) catalogCache = { source, media };
  return media;
}

export const readOpenCodeMediaProviders = Effect.fn("OpenCode.readMediaProviders")(function* (env: NodeJS.ProcessEnv) {
  const databasePath = openCodeDatabasePath(env);
  if (!databasePath || !existsSync(databasePath)) return MEDIA_PROVIDERS_WITHOUT_CATALOG;
  return yield* Effect.try({
    try: () => readOpenCodeDatabase(databasePath, (database) => readCatalogMediaProviders(database, databasePath)),
    catch: (cause) => new OpenCodeUsageFailed({ cause }),
  }).pipe(Effect.orElseSucceed(() => MEDIA_PROVIDERS_WITHOUT_CATALOG));
});

function hasMediaKeyVariable(env: NodeJS.ProcessEnv, media: OpenCodeMediaProviders): boolean {
  return Object.entries(env).some(([name, value]) => {
    const variable = name.toUpperCase();
    return variable.endsWith("_API_KEY") && media.paysForMediaKey(variable) && Boolean(value?.trim());
  });
}

export const hasOpenCodeMediaSignIn = Effect.fn("OpenCode.hasMediaSignIn")(function* (
  env: NodeJS.ProcessEnv,
  media: OpenCodeMediaProviders,
) {
  if (hasMediaKeyVariable(env, media)) return true;
  if ((yield* readAuthFileProviders(env)).some(media.paysForMedia)) return true;
  return (yield* readStoredCredentialProviders(env)).some(media.paysForMedia);
});

const RefusedTurn = Schema.Struct({
  error: Schema.Struct({
    type: Schema.Literals(["provider.auth", "provider.invalid-request"]),
    status: Schema.optional(Schema.NullOr(Schema.Finite)),
    message: Schema.optional(Schema.NullOr(Schema.String)),
    response: Schema.optional(Schema.Unknown),
  }),
});
const decodeRefusedTurn = Schema.decodeUnknownOption(Schema.fromJsonString(RefusedTurn));

export const readOpenCodeRefusal = Effect.fn("OpenCode.readRefusal")(function* (
  sessionId: string,
  env: NodeJS.ProcessEnv,
) {
  const databasePath = openCodeDatabasePath(env);
  if (!databasePath || !existsSync(databasePath)) return null;
  const row = yield* Effect.try({
    try: () =>
      readOpenCodeDatabase(databasePath, (database) =>
        database
          .prepare("SELECT data FROM session_message WHERE session_id = ? ORDER BY seq DESC LIMIT 1")
          .get(sessionId),
      ),
    catch: (cause) => new OpenCodeUsageFailed({ cause }),
  }).pipe(Effect.orElseSucceed(() => undefined));
  const refused = decodeRefusedTurn(row?.data);
  if (Option.isNone(refused)) return null;
  const { type, status, message, response } = refused.value.error;
  return {
    type,
    status: status ?? null,
    reason: message ?? null,
    body: getString(response, "body"),
  } satisfies AcpProviderRefusal;
});

const StoredTokens = Schema.Struct({
  input: Schema.Finite,
  output: Schema.Finite,
  reasoning: Schema.Finite,
  cache: Schema.Struct({ read: Schema.Finite, write: Schema.Finite }),
});

function tokenSum({ input, output, reasoning, cache }: typeof StoredTokens.Type): number {
  return input + output + reasoning + cache.read + cache.write;
}

const TruncatedReply = Schema.Struct({ finish: Schema.Literal("length"), tokens: StoredTokens });
const decodeTruncatedReply = Schema.decodeUnknownOption(Schema.fromJsonString(TruncatedReply));

export const readOpenCodeTruncatedReplyTokens = Effect.fn("OpenCode.readTruncatedReplyTokens")(function* (
  sessionId: string,
  env: NodeJS.ProcessEnv,
) {
  const databasePath = openCodeDatabasePath(env);
  if (!databasePath || !existsSync(databasePath)) return null;
  const row = yield* Effect.try({
    try: () =>
      readOpenCodeDatabase(databasePath, (database) =>
        database
          .prepare(
            "SELECT data FROM session_message WHERE session_id = ? AND type = 'assistant' ORDER BY seq DESC LIMIT 1",
          )
          .get(sessionId),
      ),
    catch: (cause) => new OpenCodeUsageFailed({ cause }),
  }).pipe(Effect.orElseSucceed(() => undefined));
  const reply = decodeTruncatedReply(row?.data);
  if (Option.isNone(reply)) return null;
  return tokenSum(reply.value.tokens);
});

const OPENCODE_NEWEST_REPLIES = 16;
const FAILED_REPLIES_QUERY = `WITH newest AS (
  SELECT id, seq, time_created FROM session_message
  WHERE session_id = ? AND type = 'assistant' ORDER BY seq DESC LIMIT ${OPENCODE_NEWEST_REPLIES}
), calls AS (
  SELECT newest.seq, json_extract(part.data, '$.state.status') AS status
  FROM newest JOIN session_part part ON part.message_id = newest.id
  WHERE newest.time_created >= ? AND part.call_id IN (SELECT value FROM json_each(?))
) SELECT count(DISTINCT seq) AS replies FROM calls
  WHERE status = 'error' AND seq > (SELECT coalesce(max(seq), -1) FROM calls WHERE status = 'completed')`;

export const countOpenCodeFailedReplies = Effect.fn("OpenCode.countFailedReplies")(function* (
  sessionId: string,
  callIds: readonly string[],
  sinceMs: number,
  env: NodeJS.ProcessEnv,
) {
  const databasePath = openCodeDatabasePath(env);
  if (!databasePath || !existsSync(databasePath)) return null;
  const row = yield* Effect.try({
    try: () =>
      readOpenCodeDatabase(databasePath, (database) =>
        database.prepare(FAILED_REPLIES_QUERY).get(sessionId, sinceMs, JSON.stringify(callIds)),
      ),
    catch: (cause) => new OpenCodeUsageFailed({ cause }),
  }).pipe(Effect.orElseSucceed(() => undefined));
  return row ? Number(row.replies) : null;
});

const SESSION_TREE_COST_QUERY = `WITH RECURSIVE tree(id) AS (
  SELECT ? UNION SELECT child.id FROM session_v2 child JOIN tree ON child.parent_id = tree.id
) SELECT sum(cost) AS cost FROM session_v2 WHERE id IN (SELECT id FROM tree)`;
const TURN_TOKENS_QUERY = `SELECT type, time_created, json_extract(data, '$.tokens') AS tokens FROM session_message
  WHERE session_id = ? AND time_created >= ? AND type IN ('assistant', 'compaction')`;
const SUBAGENT_USAGE_QUERY = `WITH RECURSIVE tree(id) AS (
  SELECT id FROM session_v2 WHERE parent_id = ?
  UNION SELECT child.id FROM session_v2 child JOIN tree ON child.parent_id = tree.id
) SELECT id, model, cost, time_updated, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write
  FROM session_v2 WHERE id IN (SELECT id FROM tree)`;
const decodeTokens = Schema.decodeUnknownOption(Schema.fromJsonString(StoredTokens));
const decodeSubagentSession = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String,
    model: Schema.fromJsonString(Schema.Struct({ id: Schema.String, providerID: Schema.String })),
    cost: Schema.Finite,
    time_updated: Schema.Finite,
    tokens_input: Schema.Finite,
    tokens_output: Schema.Finite,
    tokens_reasoning: Schema.Finite,
    tokens_cache_read: Schema.Finite,
    tokens_cache_write: Schema.Finite,
  }),
);

interface OpenCodeSubagentUsage {
  readonly sessionId: string;
  readonly model: string;
  readonly modifiedAt: number;
  readonly cost: number;
  readonly tokens: UsageTokens;
}

function decodeSubagentRows(rows: readonly unknown[]): OpenCodeSubagentUsage[] {
  return rows.flatMap((row): OpenCodeSubagentUsage[] =>
    Option.toArray(decodeSubagentSession(row)).map((session) => ({
      sessionId: session.id,
      model: `${session.model.providerID}/${session.model.id}`,
      modifiedAt: session.time_updated,
      cost: session.cost,
      tokens: {
        uncachedInput: session.tokens_input,
        cachedInput: session.tokens_cache_read,
        cacheCreation: session.tokens_cache_write,
        output: session.tokens_output + session.tokens_reasoning,
      },
    })),
  );
}

export const readOpenCodeTurnUsage = Effect.fn("OpenCode.readTurnUsage")(function* (
  sessionId: string,
  sinceMs: number,
  env: NodeJS.ProcessEnv,
) {
  const databasePath = openCodeDatabasePath(env);
  if (!databasePath || !existsSync(databasePath)) return null;
  const stored = yield* Effect.try({
    try: () =>
      readOpenCodeDatabase(databasePath, (database) => {
        const requests = database.prepare(TURN_TOKENS_QUERY).all(sessionId, sinceMs);
        const session = database.prepare(SESSION_TREE_COST_QUERY).get(sessionId);
        let subagentUsage: OpenCodeSubagentUsage[] = [];
        if (requests.length > 0) {
          try {
            subagentUsage = decodeSubagentRows(database.prepare(SUBAGENT_USAGE_QUERY).all(sessionId));
          } catch {
            subagentUsage = [];
          }
        }
        return { requests, session, subagentUsage };
      }),
    catch: (cause) => new OpenCodeUsageFailed({ cause }),
  }).pipe(Effect.orElseSucceed(() => null));
  if (!stored) return null;
  const requests = stored.requests.flatMap(({ type, time_created, tokens }) =>
    Option.toArray(decodeTokens(tokens)).map((counts) => ({ type, createdAt: Number(time_created), counts })),
  );
  if (requests.length === 0) return null;
  const total = (count: (tokens: typeof StoredTokens.Type) => number) =>
    requests.reduce((sum, { counts }) => sum + count(counts), 0);
  const sessionCost = stored.session?.cost;
  return {
    usage: {
      inputTokens: total((tokens) => tokens.input),
      outputTokens: total((tokens) => tokens.output),
      thoughtTokens: total((tokens) => tokens.reasoning),
      cachedReadTokens: total((tokens) => tokens.cache.read),
      cachedWriteTokens: total((tokens) => tokens.cache.write),
    },
    replyTokens: requests.reduce((sum, { type, counts }) => (type === "assistant" ? sum + tokenSum(counts) : sum), 0),
    sessionCost: typeof sessionCost === "number" && Number.isFinite(sessionCost) ? sessionCost : null,
    lastRequestAt: Math.max(...requests.map(({ createdAt }) => createdAt)),
    subagentUsage: stored.subagentUsage,
  };
});

interface AuthFileApiKey {
  readonly key: string;
  readonly servedByConsole: boolean;
}

function authFileApiKey(
  file: typeof AuthFile.Type | undefined,
  integration: "opencode" | "opencode-go",
): AuthFileApiKey | undefined {
  const entry = file?.[integration];
  const decoded = decodeAuthFileKey(entry);
  if (Option.isNone(decoded)) return undefined;
  return {
    key: decoded.value.key,
    servedByConsole: servedByOpenCodeConsole(getRecord(entry, "metadata")?.server),
  };
}

function servedByOpenCodeConsole(server: unknown): boolean {
  if (typeof server !== "string") return true;
  const url = URL.parse(server);
  return url !== null && `${url.origin}${url.pathname.replace(/\/+$/u, "")}` === OPENCODE_CONSOLE_URL;
}

const NEWEST_CREDENTIAL_QUERY = `SELECT value FROM credential
         WHERE integration_id = ? AND active IS NOT 0
         ORDER BY active DESC, time_created DESC, id DESC LIMIT 1`;

function newestStoredCredentialFrom(database: DatabaseSync, integration: string) {
  const row = database.prepare(NEWEST_CREDENTIAL_QUERY).get(integration);
  return decodeStoredCredential(row?.value);
}

function newestStoredCredential(databasePath: string, integration: string) {
  return readOpenCodeDatabase(databasePath, (database) => newestStoredCredentialFrom(database, integration));
}

let storedGoCredentialsCache: {
  readonly path: string;
  readonly version: string;
  readonly opencode: Option.Option<StoredCredential>;
  readonly go: Option.Option<StoredCredential>;
} | null = null;

function consoleUsageCredential(stored: Option.Option<StoredCredential>, now: number): GoUsageCredential | undefined {
  if (Option.isNone(stored) || !servedByOpenCodeConsole(stored.value.metadata?.server)) return undefined;
  return usageCredential(stored.value, now);
}

function signInExpired(expires: number, now: number): boolean {
  return expires !== 0 && expires <= now;
}

function usageCredential(stored: StoredCredential, now: number): GoUsageCredential | undefined {
  if (stored.type === "key") return keyCredential(stored.key.trim());
  const orgID = stored.metadata?.orgID;
  const workspace = typeof orgID === "string" ? orgID.trim() : "";
  const token = stored.access.trim();
  if (!token || !workspace || signInExpired(stored.expires, now)) return undefined;
  return { token, workspace };
}

export const readOpenCodeStoredKey = Effect.fn("OpenCode.readStoredKey")(function* (
  integration: string,
  env: NodeJS.ProcessEnv,
) {
  const databasePath = openCodeDatabasePath(env);
  if (!databasePath || !existsSync(databasePath)) return null;
  return yield* Effect.try({
    try: () => {
      const stored = newestStoredCredential(databasePath, integration);
      return Option.isSome(stored) && stored.value.type === "key" ? stored.value.key.trim() || null : null;
    },
    catch: (cause) => new OpenCodeUsageFailed({ cause }),
  }).pipe(Effect.orElseSucceed(() => null));
});

const readConsoleServedCredentials = Effect.fn("OpenCode.readConsoleServedCredentials")(function* (
  databasePath: string,
) {
  const version = yield* Effect.promise(() => databaseStatVersion(databasePath));
  if (version === null) return { consoleCredential: undefined, storedGoCredential: undefined };
  let entry = storedGoCredentialsCache;
  if (!entry || entry.path !== databasePath || entry.version !== version) {
    const loaded = yield* Effect.try({
      try: () =>
        readOpenCodeDatabase(databasePath, (database) => ({
          opencode: newestStoredCredentialFrom(database, "opencode"),
          go: newestStoredCredentialFrom(database, OPENCODE_GO_PROVIDER),
        })),
      catch: (cause) => new OpenCodeUsageFailed({ cause }),
    }).pipe(Effect.orElseSucceed(() => null));
    if (!loaded) return { consoleCredential: undefined, storedGoCredential: undefined };
    entry = { path: databasePath, version, ...loaded };
    storedGoCredentialsCache = entry;
  }
  const now = Date.now();
  return {
    consoleCredential: consoleUsageCredential(entry.opencode, now),
    storedGoCredential: consoleUsageCredential(entry.go, now),
  };
});

function goUsageHeaders(credential: GoUsageCredential): Record<string, string> {
  const authorization = { Authorization: `Bearer ${credential.token}` };
  return credential.workspace ? { ...authorization, "x-opencode-org-id": credential.workspace } : authorization;
}

const readGoUsage = (credential: GoUsageCredential) =>
  withUsageFetch(OPENCODE_GO_USAGE_URL, (fetch) => requestGoUsage(credential, fetch));

const requestGoUsage = Effect.fn("OpenCode.readGoUsageWithKey")(function* (
  credential: GoUsageCredential,
  fetch: UsageFetch,
) {
  return yield* Effect.acquireUseRelease(
    Effect.sync(() => new AbortController()),
    (controller) =>
      Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: () =>
            fetch({
              headers: goUsageHeaders(credential),
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(OPENCODE_GO_USAGE_TIMEOUT_MS)]),
            }),
          catch: (cause) => new OpenCodeUsageFailed({ cause }),
        });
        if (response.status === 401 || response.status === 403) return null;
        if (!response.ok)
          return yield* new OpenCodeUsageFailed({
            cause: new Error(`OpenCode Go usage returned HTTP ${response.status}.`),
          });
        const body = yield* Effect.tryPromise({
          try: (): Promise<unknown> => response.json(),
          catch: (cause) => new OpenCodeUsageFailed({ cause }),
        });
        return openCodeGoRateLimits(body);
      }),
    (controller) => Effect.sync(() => controller.abort()),
  );
});

export const checkOpenCodeGoKey = Effect.fn("OpenCode.checkGoKey")(function* (key: string) {
  return (yield* readGoUsage({ token: key })) !== null;
});

const UsageWindow = Schema.Struct({ percent: Schema.Finite, resetsAt: Schema.NullOr(Schema.String) });
const decodeUsageWindow = Schema.decodeUnknownOption(UsageWindow);

function openCodeGoRateLimits(value: unknown): AccountRateLimitsReadResult {
  const usage = getRecord(value, "usage");
  const rolling = usageWindow(getRecord(usage, "rolling"), ROLLING_WINDOW_MINS);
  const weekly = usageWindow(getRecord(usage, "weekly"), WEEKLY_WINDOW_MINS);
  const monthly = usageWindow(getRecord(usage, "monthly"), MONTHLY_WINDOW_MINS);
  const secondary = weekly && monthly ? bindingWindow(weekly, monthly) : (weekly ?? monthly);
  if (!rolling && !secondary) return NO_USAGE;
  const tertiary = weekly && monthly ? (secondary === weekly ? monthly : weekly) : undefined;
  return {
    rateLimits: { limitId: "opencode", primary: rolling, secondary },
    ...(tertiary ? { tertiary } : {}),
    rateLimitsByLimitId: null,
  };
}

function usageWindow(
  window: DynamicRecord | null,
  windowDurationMins: number,
): (AccountRateLimitWindowResult & { usedPercent: number }) | null {
  if (!window) return null;
  const decoded = decodeUsageWindow({
    percent: window.percent,
    resetsAt: getString(window, "resetsAt"),
  });
  if (Option.isNone(decoded)) return null;
  const resetsAt = Date.parse(decoded.value.resetsAt ?? "");
  return {
    usedPercent: Math.max(0, Math.min(100, decoded.value.percent)),
    windowDurationMins,
    resetsAt: Number.isFinite(resetsAt) ? resetsAt / 1_000 : null,
  };
}
