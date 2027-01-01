import { OUTLOOK_MCP_PLUGINS } from "./outlook-mcp";
import type { CatalogPlugin } from "./plugin-catalog";
import { SEARCH_CONSOLE_MCP_PLUGIN } from "./search-console-mcp";
import { OUTLOOK_MCP_CAPABILITY } from "./team-protocol/outlook-mcp-v1";
import { SEARCH_CONSOLE_MCP_CAPABILITY } from "./team-protocol/search-console-mcp-v1";

type BuiltInMcpCapability = typeof OUTLOOK_MCP_CAPABILITY | typeof SEARCH_CONSOLE_MCP_CAPABILITY;

export const BUILT_IN_MCP_PLUGINS: readonly CatalogPlugin[] = [...OUTLOOK_MCP_PLUGINS, SEARCH_CONSOLE_MCP_PLUGIN];

export function builtInMcpCapability(slug: string): BuiltInMcpCapability | null {
  if (slug === SEARCH_CONSOLE_MCP_PLUGIN.slug) return SEARCH_CONSOLE_MCP_CAPABILITY;
  return OUTLOOK_MCP_PLUGINS.some((plugin) => plugin.slug === slug) ? OUTLOOK_MCP_CAPABILITY : null;
}
