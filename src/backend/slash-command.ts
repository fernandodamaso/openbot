const SLASH_COMMAND = /^\/([^\s/]+)(?:\s|$)/u;
const COMPACT_COMMAND = /^\/compact(?:\s|$)/u;
const BARE_COMPACT_COMMAND = /^\/compact\s*$/u;

export function isSlashCommand(text: string): boolean {
  return SLASH_COMMAND.test(text);
}

export function slashCommandName(text: string): string | null {
  return SLASH_COMMAND.exec(text)?.[1] ?? null;
}

export function isCompactCommand(text: string): boolean {
  return COMPACT_COMMAND.test(text);
}

export function isBareCompactCommand(text: string): boolean {
  return BARE_COMPACT_COMMAND.test(text);
}
