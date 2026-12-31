import { agentProviderName } from "@openbot/contracts/agent-providers";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import type { CodexLeftOutTools } from "../codex-mcp-tools";
import { providerMcpServerName } from "../mcp-provider-shapes";

const NAMED_TOOLS = 10;

export interface MissingChatTools {
  state: "next_message" | "starting" | "missing";
  tools: readonly string[];
  allTools: boolean;
  refusal?: { readonly reason: string; readonly proven: boolean };
  startReason?: string;
}

export interface MissingChatToolsReader {
  person: boolean;
  waitsForBackground: boolean;
}

export interface MissingChatToolsNote {
  server: string;
  tools: readonly string[];
  text: string;
}

export function missingChatToolsNote(
  config: McpServerConfig,
  missing: MissingChatTools,
  reader: MissingChatToolsReader,
): MissingChatToolsNote {
  const { name } = config;
  const more = missing.tools.length - NAMED_TOOLS;
  const which = missing.allTools
    ? `the tools of ${name}`
    : `these tools of ${name}: ${missing.tools.slice(0, NAMED_TOOLS).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  const [when, status, ask] =
    missing.refusal !== undefined
      ? refused(missing.refusal)
      : missing.startReason !== undefined
        ? notStarted(missing.startReason)
        : arrival(missing.state, reader.waitsForBackground);
  const tell = reader.person
    ? `tell the user in one plain sentence that ${name} ${status}, ${ask}, and end your turn`
    : `say in your report that ${name} ${status}, and end your turn. Nobody reads this turn live, so do not ask for a new message`;
  const lacks =
    missing.state === "starting"
      ? `The server answers, but it did not finish its start in this chat, so ${which} can be absent. Look for them one time. When you find them, use them. When you do not, no search or call can reach them in this turn.`
      : `The server answers, but this chat does not have ${which}. No search or call can reach them in this turn.`;
  return {
    server: name,
    tools: missing.tools,
    text: `${lacks} ${when} Do not test again in this turn, do not search for them${missing.state === "starting" ? " again" : ""}, and do not reach the server another way, such as curl or a script. Do not save, remove or add the server again. When the request needs them${missing.state === "starting" ? " and you do not have them" : ""}, ${tell}.`,
  };
}

export function leftOutToolsNote(
  { name }: McpServerConfig,
  { refused, appOnly }: CodexLeftOutTools,
  person: boolean,
): MissingChatToolsNote | null {
  const provider = agentProviderName("codex");
  const texts: string[] = [];
  if (refused.length > 0)
    texts.push(
      `${provider} does not accept the input format of these tools of ${name}: ${refused.join(", ")}. This chat cannot use them, also after a new message or another test. Only the maker of ${name} can change their format. Do not search for them, and do not reach the server another way, such as curl or a script. When the request needs one of them, ${person ? "tell the user" : "say in your report"} in one plain sentence that ${provider} agents cannot use it because of its format, that agents with another provider can, and what you can do without it.`,
    );
  if (appOnly.length > 0)
    texts.push(
      `${name} keeps these tools for its own app view, not for agents: ${appOnly.join(", ")}. Do not search for them or call them.`,
    );
  return texts.length === 0 ? null : { server: name, tools: [...refused, ...appOnly], text: texts.join(" ") };
}

function refused({ reason, proven }: NonNullable<MissingChatTools["refusal"]>): [string, string, string] {
  if (!proven)
    return [
      `${reason} ChatGPT tries the server again with the next message. That brings the tools only when the server changed since then.`,
      "works in the test, but ChatGPT did not accept it at its last start",
      "ask them to send the request again if they changed the server, say that an agent with another provider can possibly use it",
    ];
  return [
    `${reason} While the server stays the same, a new message or another test will not bring them.`,
    "works in the test but does not work with ChatGPT",
    "that an agent with another provider can possibly use it, and what you can do without it",
  ];
}

function notStarted(reason: string): [string, string, string] {
  return [
    reason,
    "works in the test but did not start in this chat",
    "give this reason and its next step, say what you can do without it",
  ];
}

function arrival(state: MissingChatTools["state"], waitsForBackground: boolean): [string, string, string] {
  if (state === "missing")
    return [
      "A new message will probably not bring them. OpenBot does not know the reason; a setting of the AI provider on this computer can keep a server off.",
      "works in the test but its tools do not reach this chat",
      "that the reason is not known, and what you can do without it",
    ];
  if (state === "starting")
    return [
      "They can come with the next message, or a later one when the server is slow. This is not certain.",
      "is not ready in this chat yet",
      "ask them to send the request again in a minute",
    ];
  if (waitsForBackground)
    return [
      "They come with the first message after your background work in this chat ends. This is not an OpenBot fault.",
      "is not in this chat yet",
      "say what still runs in the background, ask them to send the request again after it ends, or to ask you to stop it",
    ];
  return [
    "They come with the next message in this chat. This is not an OpenBot fault.",
    "is not in this chat yet",
    "ask them to send the request again",
  ];
}

export function namesMissingTool({ server, tools }: MissingChatToolsNote, called: string): boolean {
  const servers = [server, providerMcpServerName(server)];
  return tools.some((tool) => {
    if (called === tool) return true;
    const separator = [".", "__"].find((mark) => called.endsWith(`${mark}${tool}`));
    if (separator === undefined) return false;
    const prefix = called.slice(0, -(separator.length + tool.length));
    return servers.some((name) => [name, `openbot_${name}`, `mcp__${name}`, `mcp__openbot_${name}`].includes(prefix));
  });
}
