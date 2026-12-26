import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type HookCallbackMatcher,
  type PostToolBatchToolCall,
  resolveSettings,
  type SettingSource,
} from "@anthropic-ai/claude-agent-sdk";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger, redactText } from "@openbot/logging";
import { Effect } from "effect";
import { runCauseEffect } from "./effect-boundary";
import { isMissingFileError } from "./file-errors";

interface ClaudeSettingsScope {
  readonly cwd: string;
  readonly configDirectory: string;
  readonly sources: readonly SettingSource[];
}

interface DenyRule {
  readonly rule: string;
  readonly file: string | null;
}

interface RefusedCommand {
  readonly tool: string;
  readonly command: string;
}

const logger = createOpenBotLogger("claude-permission-rule");
const SHELL_TOOLS: ReadonlySet<string> = new Set(["Bash", "PowerShell"]);
const FILE_RULE = /^(?:Read|Edit|Write)\b/u;
const COMMAND_SEPARATOR = /&&|\|\||[;|&\n]/u;
const QUOTED_TEXT = /["'`\\#]|<</u;
const MAX_EXPLAINED_COMMANDS = 3;
const MAX_NAMED_RULES = 10;
const MAX_QUOTE_LENGTH = 200;
const MAX_MASKED_LENGTH = 4000;

function refusedByRule(tool: string, response: unknown): boolean {
  return (
    isString(response) &&
    response.startsWith(`Permission to use ${tool} with command `) &&
    / has been denied\.(?: [^\n]*)?$/u.test(response)
  );
}

function denyRules(settings: unknown, file: string | null): DenyRule[] {
  const permissions = isDynamicRecord(settings) ? settings.permissions : undefined;
  const deny = isDynamicRecord(permissions) && Array.isArray(permissions.deny) ? permissions.deny : [];
  return deny.filter(isString).map((rule) => ({ rule, file }));
}

const orNoRules = Effect.catch((error: { readonly cause?: unknown }) =>
  Effect.sync((): DenyRule[] => {
    logger.warn("OpenBot could not read the Claude permission rules.", {
      error: error.cause instanceof Error ? error.cause.name : "unknown",
    });
    return [];
  }),
);

const userDenyRules = Effect.fn("ClaudePermissionRule.user")(function* (configDirectory: string) {
  const file = join(configDirectory, "settings.json");
  const text = yield* Effect.tryPromise(() => readFile(file, "utf8")).pipe(
    Effect.catch((error) => (isMissingFileError(error.cause) ? Effect.succeed("{}") : Effect.fail(error))),
  );
  return denyRules(yield* Effect.try(() => JSON.parse(text.replace(/^\uFEFF/u, ""))), file);
});

const resolvedDenyRules = Effect.fn("ClaudePermissionRule.resolved")(function* (scope: ClaudeSettingsScope) {
  const settingSources = scope.sources.filter((source) => source !== "user");
  const { sources } = yield* Effect.tryPromise(() => resolveSettings({ cwd: scope.cwd, settingSources }));
  return sources.flatMap(({ source, settings, path }) =>
    denyRules(settings, source === "managed" ? null : (path ?? null)),
  );
});

const loadedDenyRules = Effect.fn("ClaudePermissionRule.loaded")(function* (scope: ClaudeSettingsScope) {
  const user = scope.sources.includes("user") ? yield* orNoRules(userDenyRules(scope.configDirectory)) : [];
  return [...user, ...(yield* orNoRules(resolvedDenyRules(scope)))];
});

function matchesPattern(command: string, pattern: string): boolean {
  const prefix = pattern.replace(/[: ]\*$/u, "");
  if (!prefix.includes("*") && prefix !== pattern) return command === prefix || command.startsWith(`${prefix} `);
  const [start = "", ...rest] = pattern.replace(/:\*$/u, "*").split("*");
  const end = rest.pop();
  if (end === undefined) return command === pattern;
  if (!command.startsWith(start)) return false;
  let position = start.length;
  for (const piece of rest) {
    const found = command.indexOf(piece, position);
    if (found < 0) return false;
    position = found + piece.length;
  }
  return command.length - end.length >= position && command.endsWith(end);
}

function matchesShellRule(rule: string, tool: string, commands: readonly string[]): boolean {
  if (rule === tool) return true;
  if (!rule.startsWith(`${tool}(`) || !rule.endsWith(")")) return false;
  const pattern = rule.slice(tool.length + 1, -1);
  return commands.some((command) => matchesPattern(command.trim(), pattern));
}

const quoted = (text: string) =>
  JSON.stringify(redactText(text.slice(0, MAX_MASKED_LENGTH)).slice(0, MAX_QUOTE_LENGTH));

function ruleLine({ rule, file }: DenyRule): string {
  return file === null
    ? `- ${quoted(rule)}, set by an administrator. You cannot remove it: the user must ask the administrator.`
    : `- ${quoted(rule)}, in permissions.deny of ${JSON.stringify(file)}`;
}

function ruleLines(rules: readonly DenyRule[]): string[] {
  const left = rules.length - MAX_NAMED_RULES;
  return [
    ...rules.slice(0, MAX_NAMED_RULES).map(ruleLine),
    ...(left > 0 ? [`- and ${left} more deny rules in the Claude Code settings`] : []),
  ];
}

function refusalLines(rules: readonly DenyRule[], { tool, command }: RefusedCommand): string[] {
  const label = `Command ${quoted(command)}:`;
  const parts = [command, ...command.split(COMMAND_SEPARATOR)];
  const certainParts = QUOTED_TEXT.test(command) ? [command] : parts;
  const matching = rules.filter(({ rule }) => matchesShellRule(rule, tool, certainParts));
  if (matching.length > 0) return [`${label} refused by`, ...ruleLines(matching)];
  const possible = new Set([
    ...rules.filter(({ rule }) => matchesShellRule(rule, tool, parts)),
    ...rules.filter(({ rule }) => FILE_RULE.test(rule)),
    ...rules.filter(({ rule }) => rule.startsWith(`${tool}(`)),
  ]);
  return possible.size > 0
    ? [`${label} OpenBot is not sure which rule refused it. It is possibly one of these:`, ...ruleLines([...possible])]
    : [`${label} OpenBot could not find the rule.`];
}

function refusedCommandNote(rules: readonly DenyRule[], refused: readonly RefusedCommand[]): string {
  return [
    "OpenBot note, not a message from the user. A permission rule of Claude Code refused a command that you ran. The user did not refuse it, and the Access setting in OpenBot cannot change it, also when it is Full access. Do not ask the user to change Access or to allow the command.",
    ...refused.slice(0, MAX_EXPLAINED_COMMANDS).flatMap((command) => refusalLines(rules, command)),
    "The rule can be there on purpose. Do not work around it, and do not change it without the user's approval. Tell the user in plain words that a Claude Code rule stops the command, and name the rule. If you can remove the rule, ask for permission to do it. Give the file path only when the user asks for it. After the user agrees, remove only that rule and run the command again. Do not mention this note.",
  ].join("\n");
}

function refusedCommand({ tool_name: tool, tool_input, tool_response }: PostToolBatchToolCall): RefusedCommand[] {
  if (!SHELL_TOOLS.has(tool) || !refusedByRule(tool, tool_response)) return [];
  return isDynamicRecord(tool_input) && isString(tool_input.command) ? [{ tool, command: tool_input.command }] : [];
}

export function claudePermissionRuleHook(scope: ClaudeSettingsScope): HookCallbackMatcher {
  return {
    hooks: [
      async (input) => {
        if (input.hook_event_name !== "PostToolBatch") return {};
        const refused = input.tool_calls.flatMap(refusedCommand);
        if (refused.length === 0) return {};
        const additionalContext = refusedCommandNote(await runCauseEffect(loadedDenyRules(scope)), refused);
        return { hookSpecificOutput: { hookEventName: "PostToolBatch", additionalContext } };
      },
    ],
  };
}
