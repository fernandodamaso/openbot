const SENT_VARIABLE =
  /^(?:CLAUDE_CODE_[A-Z0-9_]+|CLAUDE_AGENT_SDK_[A-Z0-9_]+|DISABLE_[A-Z0-9_]+|ENABLE_PROMPT_CACHING_1H|MCP_CONNECTION_NONBLOCKING|MCP_TIMEOUT)$/u;
const MACHINE_OR_SECRET_VARIABLE =
  /TOKEN$|KEY|SECRET|PASSWORD|OAUTH|CREDENTIAL|_DIR$|_DIR_|_PATH$|SHELL|GIT_BASH|_URL$/u;

function mayBeSent(name: string): boolean {
  return SENT_VARIABLE.test(name) && !MACHINE_OR_SECRET_VARIABLE.test(name);
}

export function runnerVariables(
  environment: Readonly<Record<string, string | undefined>>,
  inherited: Readonly<Record<string, string | undefined>> = {},
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(environment).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && mayBeSent(entry[0]) && inherited[entry[0]] !== entry[1],
    ),
  );
}
