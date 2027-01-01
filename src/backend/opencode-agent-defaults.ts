import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { compareReleases, isVersion } from "@openbot/contracts/cli-version";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Option, Schema } from "effect";
import { isSecretHeader } from "./opencode-config";
import { hasOpenCodeProviderKey, openCodeDatabasePath, readOpenCodeDatabase } from "./opencode-usage";

const logger = createOpenBotLogger("opencode-agent-defaults");

type OpenCodeAction = "allow" | "ask" | "deny";

const OPENCODE_AGENT_DEFAULTS = {
  question: "deny",
  opencode_list_mcp_resources: "deny",
  opencode_read_mcp_resource: "deny",
} as const satisfies Readonly<Record<string, OpenCodeAction>>;

const OPENCODE_APPROVAL_TOOLS = [
  { tool: "bash", names: ["bash", "shell"] },
  { tool: "edit", names: ["edit", "write", "patch"] },
] as const;

type ApprovalDefaults = Partial<Record<(typeof OPENCODE_APPROVAL_TOOLS)[number]["tool"], "ask">>;

const OPENCODE_SKILL_DEFAULTS = { report: "deny", opencode: "deny" } as const satisfies Readonly<
  Record<string, OpenCodeAction>
>;

const OPENCODE_WEB_SEARCH_DEFAULT = { provider: "random" } as const;

const WEB_SEARCH_ANSWER_KEY = "websearch:provider";

const WEB_SEARCH_KEY_VARIABLES: ReadonlyMap<string, string> = new Map([
  ["perplexity", "PERPLEXITY_API_KEY"],
  ["opencode", "OPENCODE_API_KEY"],
]);

const WebSearchAnswer = Schema.Union([Schema.String, Schema.Literal(false)]);
type WebSearchAnswer = typeof WebSearchAnswer.Type;

const decodeWebSearchSetting = Schema.decodeUnknownOption(
  Schema.Union([Schema.Literal(false), Schema.Struct({ provider: Schema.String })]),
);

const decodeSavedWebSearchAnswer = Schema.decodeUnknownOption(Schema.fromJsonString(WebSearchAnswer));

const OPENCODE_IDLE_FOLDER_UNLOAD = { location_idle_timeout: "10 minutes" } as const;

const IDLE_FOLDER_UNLOAD_SINCE = "2.4.3";

const GLOBAL_CONFIG_FILES = ["config.json", "opencode.json", "opencode.jsonc"] as const;

const DEFAULTS_FILE = "openbot-agent-defaults.json";

const APPROVAL_DEFAULTS_FILE = "openbot-agent-approval-defaults.json";

interface UserRules {
  readonly tools: string[];
  readonly skills: string[];
  readonly webSearch: WebSearchAnswer[];
  readonly allTools: boolean;
  readonly setsIdleFolderUnload: boolean;
}

function matches(pattern: string, name: string): boolean {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replaceAll("*", ".*")
    .replaceAll("?", ".");
  return new RegExp(`^${source}$`, "u").test(name);
}

function mapOutsideStrings(text: string, outside: (part: string) => string): string {
  let out = "";
  let start = 0;
  let index = 0;
  while (index < text.length) {
    if (text[index] !== '"') {
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
    out += outside(text.slice(start, index)) + text.slice(index, end + 1);
    start = index = end + 1;
  }
  return out + outside(text.slice(start));
}

function stripJsonc(text: string): string {
  let out = "";
  let index = text.startsWith("\uFEFF") ? 1 : 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      let end = index + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      out += text.slice(index, end + 1);
      index = end + 1;
    } else if (char === "/" && text[index + 1] === "/") {
      while (index < text.length && text[index] !== "\n") index += 1;
    } else if (char === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? text.length : end + 2;
    } else {
      out += char;
      index += 1;
    }
  }
  return mapOutsideStrings(out, (part) => part.replace(/,(\s*[}\]])/g, "$1"));
}

const decodeUserConfig = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.JsonObject));

const isIdleFolderUnloadSetting = Schema.is(Schema.Struct({ location_idle_timeout: Schema.Unknown }));

function collectRules(
  config: Schema.Json | undefined,
  rules: { tools: string[]; skills: string[]; allTools: boolean },
): void {
  const addTool = (pattern: string) => {
    if (pattern !== "*") rules.tools.push(pattern);
    else rules.allTools = true;
  };
  const { permission, permissions, tools } = Object.fromEntries(jsonFields(config));
  if (typeof permission === "string") rules.allTools = true;
  for (const [tool, rule] of jsonFields(permission)) {
    if (tool !== "skill") addTool(tool);
    else if (typeof rule === "string") rules.skills.push("*");
    else rules.skills.push(...jsonFields(rule).map(([skill]) => skill));
  }
  for (const rule of Array.isArray(permissions) ? permissions : []) {
    const { action, resource } = Object.fromEntries(jsonFields(rule));
    if (typeof action !== "string") continue;
    if (action !== "skill") addTool(action);
    else rules.skills.push(typeof resource === "string" ? resource : "*");
  }
  for (const [tool] of jsonFields(tools)) addTool(tool);
}

const warnedFiles = new Set<string>();

function globalConfigFolders(env: NodeJS.ProcessEnv): string[] {
  const folders = [join(env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config"), "opencode")];
  const configDirectory = env.OPENCODE_CONFIG_DIR?.trim();
  if (configDirectory && !folders.includes(configDirectory)) folders.push(configDirectory);
  return folders;
}

function readUserRules(env: NodeJS.ProcessEnv): UserRules | null {
  const rules: {
    tools: string[];
    skills: string[];
    webSearch: WebSearchAnswer[];
    allTools: boolean;
    setsIdleFolderUnload: boolean;
  } = {
    tools: [],
    skills: [],
    webSearch: [],
    allTools: false,
    setsIdleFolderUnload: false,
  };
  for (const folder of globalConfigFolders(env)) {
    for (const name of GLOBAL_CONFIG_FILES) {
      const file = join(folder, name);
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      const config = decodeUserConfig(stripJsonc(text));
      if (Option.isNone(config)) {
        if (!warnedFiles.has(file))
          logger.warn("OpenBot could not read an OpenCode config file, so it adds no prompt rules.", { file: name });
        warnedFiles.add(file);
        return null;
      }
      collectRules(config.value, rules);
      const { agent, agents, experimental, websearch } = config.value;
      const search = decodeWebSearchSetting(websearch);
      if (Option.isSome(search)) rules.webSearch.push(search.value === false ? false : search.value.provider);
      if (isIdleFolderUnloadSetting(experimental)) rules.setsIdleFolderUnload = true;
      for (const [, entry] of [...jsonFields(agent), ...jsonFields(agents)]) collectRules(entry, rules);
    }
  }
  return rules;
}

const UserMediaSetup = Schema.Struct({
  provider: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({ options: Schema.optional(Schema.Struct({ apiKey: Schema.optional(Schema.String) })) }),
    ),
  ),
  experimental: Schema.optional(
    Schema.Struct({ image_generate: Schema.optional(Schema.Unknown), video_generate: Schema.optional(Schema.Unknown) }),
  ),
});

const decodeUserMediaSetup = Schema.decodeUnknownOption(Schema.fromJsonString(UserMediaSetup));

function configHasMediaSetup(text: string, paysForMedia: (provider: string) => boolean): boolean {
  const config = decodeUserMediaSetup(stripJsonc(text));
  if (Option.isNone(config)) return true;
  const { provider, experimental } = config.value;
  return (
    experimental?.image_generate !== undefined ||
    experimental?.video_generate !== undefined ||
    Object.entries(provider ?? {}).some(([id, entry]) => paysForMedia(id) && Boolean(entry.options?.apiKey?.trim()))
  );
}

export function openCodeUserConfigFiles(env: NodeJS.ProcessEnv): string[] {
  const userFile = env.OPENCODE_CONFIG?.trim();
  return [
    ...globalConfigFolders(env).flatMap((folder) => GLOBAL_CONFIG_FILES.map((name) => join(folder, name))),
    ...(userFile ? [userFile] : []),
  ];
}

export function openCodeUserConfigHasMediaSetup(
  env: NodeJS.ProcessEnv,
  paysForMedia: (provider: string) => boolean,
): boolean {
  return openCodeUserConfigFiles(env).some((file) => {
    const text = readTextOrNull(file);
    return text !== null && configHasMediaSetup(text, paysForMedia);
  });
}

const UserProviderModels = Schema.optional(
  Schema.Record(
    Schema.String,
    Schema.Struct({ models: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)) }),
  ),
);

const decodeUserModels = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ provider: UserProviderModels, providers: UserProviderModels })),
);

export function openCodeUserConfigSetsModel(env: NodeJS.ProcessEnv, modelId: string, projectFolder: string): boolean {
  const separator = modelId.indexOf("/");
  const service = modelId.slice(0, separator);
  const model = modelId.slice(separator + 1);
  const projectFiles = OPENCODE_SECOND_MAJOR_CONFIG_FILES.map((name) => join(projectFolder, name));
  return [...openCodeUserConfigFiles(env), ...projectFiles].some((file) => {
    const text = readTextOrNull(file);
    if (text === null) return false;
    const config = decodeUserModels(stripJsonc(text));
    if (Option.isNone(config)) return true;
    const { provider, providers } = config.value;
    return [provider, providers].some((entries) => entries?.[service]?.models?.[model] !== undefined);
  });
}

const JsonFields = Schema.Record(Schema.String, Schema.Json);

const decodeJsonFields = Schema.decodeUnknownOption(JsonFields);

const decodeUserProviderEntries = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ provider: Schema.optional(JsonFields), providers: Schema.optional(JsonFields) }),
  ),
);

const PROVIDER_KEY_FIELDS: ReadonlySet<string> = new Set(["apiKey", "authToken", "accessToken", "gatewayApiKey"]);

const SECRET_FIELD = /key|token|secret|password|credential/iu;

const CONFIG_REFERENCE = /\{(env|file):([^}]+)\}/gu;

interface ConfigSource {
  readonly folder: string;
  readonly env: NodeJS.ProcessEnv;
}

function referencedFileText(path: string, source: ConfigSource): string | undefined {
  const file = path.startsWith("~/") ? join(homedir(), path.slice(2)) : resolve(source.folder, path);
  return readTextOrNull(file)?.trim();
}

const AUTH_SCHEME = /^(?:bearer|basic|token|key|api-?key)\s+/iu;

function resolvedKeySecrets(raw: string, source: ConfigSource): string[] {
  const parts: string[] = [];
  const resolved = raw
    .replace(CONFIG_REFERENCE, (_reference, kind: string, target: string) => {
      const value = kind === "env" ? source.env[target.trim()]?.trim() : referencedFileText(target.trim(), source);
      if (value) parts.push(value);
      return value ?? "";
    })
    .trim();
  return resolved ? [resolved, ...parts, resolved.replace(AUTH_SCHEME, "")] : [];
}

interface UserConfigSecrets {
  readonly providersWithKey: Set<string>;
  readonly values: string[];
}

function jsonFields(value: Schema.Json | undefined): readonly (readonly [string, Schema.Json])[] {
  return Object.entries(Option.getOrElse(decodeJsonFields(value), () => ({})));
}

function fieldSecrets(raw: Schema.Json, source: ConfigSource): string[] {
  return typeof raw === "string" ? resolvedKeySecrets(raw, source) : [];
}

function headerSecrets(headers: Schema.Json | undefined, source: ConfigSource): string[] {
  return jsonFields(headers).flatMap(([name, raw]) => {
    const values = fieldSecrets(raw, source);
    return values[0] !== undefined && isSecretHeader({ name, value: values[0] }) ? values : [];
  });
}

function collectConfigSecrets(text: string, source: ConfigSource, secrets: UserConfigSecrets): void {
  const config = decodeUserProviderEntries(stripJsonc(text));
  if (Option.isNone(config)) return;
  const collect = (id: string, access: Schema.Json | undefined, headers: Schema.Json | undefined) => {
    for (const [name, raw] of jsonFields(access)) {
      const values = SECRET_FIELD.test(name) ? fieldSecrets(raw, source) : [];
      if (values.length > 0 && PROVIDER_KEY_FIELDS.has(name)) secrets.providersWithKey.add(id);
      secrets.values.push(...values, ...(name === "headers" ? headerSecrets(raw, source) : []));
    }
    secrets.values.push(...headerSecrets(headers, source));
  };
  for (const [id, entry] of Object.entries(config.value.provider ?? {}))
    collect(id, Object.fromEntries(jsonFields(entry)).options, undefined);
  for (const [id, entry] of Object.entries(config.value.providers ?? {})) {
    const { settings, headers } = Object.fromEntries(jsonFields(entry));
    collect(id, settings, headers);
  }
}

const PROJECT_CONFIG_FILES = [
  "opencode.json",
  "opencode.jsonc",
  join(".opencode", "opencode.json"),
  join(".opencode", "opencode.jsonc"),
] as const;

function projectConfigFiles(cwd: string): string[] {
  const files: string[] = [];
  let folder = resolve(cwd);
  for (;;) {
    files.push(...PROJECT_CONFIG_FILES.map((name) => join(folder, name)));
    const parent = dirname(folder);
    if (parent === folder || existsSync(join(folder, ".git"))) return files;
    folder = parent;
  }
}

export function openCodeUserConfigSecrets(
  env: NodeJS.ProcessEnv,
  cwd: string,
): { readonly providersWithKey: ReadonlySet<string>; readonly values: readonly string[] } {
  const secrets: UserConfigSecrets = { providersWithKey: new Set(), values: [] };
  for (const file of [...openCodeUserConfigFiles(env), ...projectConfigFiles(cwd)]) {
    const text = readTextOrNull(file);
    if (text !== null) collectConfigSecrets(text, { folder: dirname(file), env }, secrets);
  }
  return secrets;
}

const KEY_VARIABLE = /(?:_API_KEY|_TOKEN)$/u;

export function openCodeKeyVariableValues(env: NodeJS.ProcessEnv): string[] {
  return Object.entries(env).flatMap(([name, value]) =>
    KEY_VARIABLE.test(name.toUpperCase()) && value?.trim() ? [value.trim()] : [],
  );
}

const SHORTEST_MASKED_SECRET = 4;

export function withoutSecretValues(text: string, secrets: readonly string[]): string {
  return [...new Set(secrets)]
    .filter((secret) => secret.length >= SHORTEST_MASKED_SECRET)
    .sort((left, right) => right.length - left.length)
    .reduce((masked, secret) => masked.split(secret).join("[redacted]"), text);
}

const OPENCODE_SECOND_MAJOR_CONFIG_FILES = ["opencode.json", "opencode.jsonc"] as const;

const UserExperimental = Schema.Struct({ experimental: Schema.optional(Schema.JsonObject) });

const decodeUserExperimental = Schema.decodeUnknownOption(Schema.fromJsonString(UserExperimental));

function latestExperimental(files: readonly string[]): Schema.JsonObject {
  return files.reduce<Schema.JsonObject>((latest, file) => {
    const text = readTextOrNull(file);
    const config = text === null ? Option.none() : decodeUserExperimental(stripJsonc(text));
    return Option.isSome(config) && config.value.experimental ? config.value.experimental : latest;
  }, {});
}

function globalExperimentalFiles(env: NodeJS.ProcessEnv): string[] {
  const folder =
    env.OPENCODE_CONFIG_DIR?.trim() || join(env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config"), "opencode");
  return OPENCODE_SECOND_MAJOR_CONFIG_FILES.map((name) => join(folder, name));
}

export function openCodeUserExperimental(env: NodeJS.ProcessEnv): Schema.JsonObject {
  const userFile = env.OPENCODE_CONFIG?.trim();
  return latestExperimental([...globalExperimentalFiles(env), ...(userFile ? [userFile] : [])]);
}

function readTextOrNull(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

export function writeWhenChanged(folder: string, name: string, content: string): void {
  const file = join(folder, name);
  if (readTextOrNull(file) === content) return;
  mkdirSync(folder, { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, file);
}

interface SavedWebSearch {
  readonly answers: readonly WebSearchAnswer[];
  readonly services: ReadonlySet<string>;
}

function readSavedWebSearch(env: NodeJS.ProcessEnv): SavedWebSearch | null {
  const path = openCodeDatabasePath(env);
  if (!path || !existsSync(path)) return { answers: [], services: new Set() };
  try {
    return readOpenCodeDatabase(path, (database) => {
      const hasTable = (name: string) =>
        database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
      const row = hasTable("kv")
        ? database.prepare("SELECT value FROM kv WHERE key = ?").get(WEB_SEARCH_ANSWER_KEY)
        : undefined;
      const credentials = hasTable("credential")
        ? database.prepare("SELECT DISTINCT integration_id FROM credential").all()
        : [];
      return {
        answers: Option.toArray(decodeSavedWebSearchAnswer(row?.value)),
        services: new Set(credentials.map((credential) => String(credential.integration_id))),
      };
    });
  } catch (cause) {
    logger.warn("OpenBot could not read OpenCode's web search answer.", toLogValue(cause));
    return null;
  }
}

function lacksWebSearchKey(service: string, saved: SavedWebSearch, env: NodeJS.ProcessEnv): boolean {
  const variable = WEB_SEARCH_KEY_VARIABLES.get(service);
  if (!variable || saved.services.has(service)) return false;
  if (Object.entries(env).some(([name, value]) => name.toUpperCase() === variable && value)) return false;
  return !Effect.runSync(hasOpenCodeProviderKey(service, env));
}

function needsWebSearchDefault(rules: UserRules, env: NodeJS.ProcessEnv): boolean {
  const saved = readSavedWebSearch(env);
  return (
    saved !== null &&
    [...rules.webSearch, ...saved.answers].every((answer) => answer !== false && lacksWebSearchKey(answer, saved, env))
  );
}

type ToolDefaults = Partial<typeof OPENCODE_AGENT_DEFAULTS> & ApprovalDefaults;

interface DefaultsLayer {
  readonly permission?: ToolDefaults & {
    readonly skill?: Partial<typeof OPENCODE_SKILL_DEFAULTS>;
  };
  readonly websearch?: typeof OPENCODE_WEB_SEARCH_DEFAULT;
}

function approvalDefaults(
  rules: UserRules,
  named: (patterns: readonly string[], name: string) => boolean,
): ApprovalDefaults {
  if (rules.allTools) return {};
  return Object.fromEntries(
    OPENCODE_APPROVAL_TOOLS.filter(({ names }) => !names.some((name) => named(rules.tools, name))).map(({ tool }) => [
      tool,
      "ask",
    ]),
  );
}

function defaultsLayer(rules: UserRules, webSearch: boolean, asksBeforeChanges: boolean): DefaultsLayer | null {
  const named = (patterns: readonly string[], name: string) => patterns.some((pattern) => matches(pattern, name));
  const tools: ToolDefaults = {
    ...Object.fromEntries(Object.entries(OPENCODE_AGENT_DEFAULTS).filter(([tool]) => !named(rules.tools, tool))),
    ...(asksBeforeChanges ? approvalDefaults(rules, named) : {}),
  };
  const skill: Partial<typeof OPENCODE_SKILL_DEFAULTS> = Object.fromEntries(
    Object.entries(OPENCODE_SKILL_DEFAULTS).filter(([id]) => !named(rules.skills, id)),
  );
  const hasRules = Object.keys(tools).length > 0 || Object.keys(skill).length > 0;
  if (!hasRules && !webSearch) return null;
  return {
    ...(hasRules ? { permission: { ...tools, ...(Object.keys(skill).length > 0 ? { skill } : {}) } } : {}),
    ...(webSearch ? { websearch: OPENCODE_WEB_SEARCH_DEFAULT } : {}),
  };
}

export function openCodeAgentDefaultsEnv(
  stateDirectory: string | undefined,
  env: NodeJS.ProcessEnv,
  cliVersion: string,
  approvals: "provider-asks" | "confined",
): Record<string, string> {
  if (!stateDirectory || env.OPENCODE_CONFIG?.trim()) return {};
  const rules = readUserRules(env);
  const secondMajor = Number.parseInt(cliVersion, 10) >= 2;
  const webSearch = secondMajor && rules !== null && needsWebSearchDefault(rules, env);
  const asksBeforeChanges = secondMajor && approvals === "provider-asks";
  const unloadsIdleFolders =
    rules?.setsIdleFolderUnload === false &&
    isVersion(cliVersion) &&
    compareReleases(cliVersion, IDLE_FOLDER_UNLOAD_SINCE) >= 0;
  const ruleLayer = rules && defaultsLayer(rules, webSearch, asksBeforeChanges);
  const layer =
    rules && secondMajor
      ? {
          ...ruleLayer,
          experimental: {
            todo: true,
            ...(unloadsIdleFolders ? OPENCODE_IDLE_FOLDER_UNLOAD : {}),
            ...latestExperimental(globalExperimentalFiles(env)),
          },
        }
      : ruleLayer;
  if (!layer) return {};
  const folder = join(stateDirectory, "opencode");
  const name = asksBeforeChanges ? APPROVAL_DEFAULTS_FILE : DEFAULTS_FILE;
  const content = `${JSON.stringify(layer, null, 2)}\n`;
  try {
    writeWhenChanged(folder, name, content);
  } catch (cause) {
    logger.warn("OpenBot could not write its OpenCode prompt rules.", toLogValue(cause));
    return {};
  }
  return { OPENCODE_CONFIG: join(folder, name) };
}
