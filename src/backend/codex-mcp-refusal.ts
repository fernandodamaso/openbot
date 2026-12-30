import { agentProviderName } from "@openbot/contracts/agent-providers";
import { sourceText } from "@openbot/i18n/source";
import { z } from "zod";

export interface CodexMcpRefusal {
  tool: string | null;
}

const RECORD = z.looseObject({});

const ICON = z.looseObject({
  src: z.string(),
  mimeType: z.string().nullish(),
  sizes: z.array(z.string()).nullish(),
  theme: z.enum(["light", "dark"]).nullish(),
});

const CODEX_TOOL = z.looseObject({
  name: z.string(),
  title: z.string().nullish(),
  description: z.string().nullish(),
  inputSchema: RECORD,
  outputSchema: RECORD.nullish(),
  annotations: z
    .looseObject({
      title: z.string().nullish(),
      readOnlyHint: z.boolean().nullish(),
      destructiveHint: z.boolean().nullish(),
      idempotentHint: z.boolean().nullish(),
      openWorldHint: z.boolean().nullish(),
    })
    .nullish(),
  icons: z.array(ICON).nullish(),
  _meta: RECORD.nullish(),
});

const CODEX_RELAYED_TOOL = CODEX_TOOL.extend({ outputSchema: z.unknown().optional() });

const CODEX_PAGE = z.looseObject({
  resultType: z.string().nullish(),
  ttlMs: z.number().nullish(),
  cacheScope: z.enum(["public", "private"]).nullish(),
});

const TOOL_NAME_LENGTH = 40;

export function codexToolsPageRefusal(page: { tools: readonly { name: string }[] }): CodexMcpRefusal | null {
  const tool =
    page.tools.find((candidate) => !CODEX_RELAYED_TOOL.safeParse(candidate).success) ??
    page.tools.find((candidate) => !CODEX_TOOL.safeParse(candidate).success);
  if (tool) return { tool: tool.name.slice(0, TOOL_NAME_LENGTH) };
  return CODEX_PAGE.safeParse(page).success ? null : { tool: null };
}

export function codexMcpRefusalText(name: string, { tool }: CodexMcpRefusal): string {
  const names = { provider: agentProviderName("codex"), name };
  return tool === null
    ? sourceText("error.backend.mcpServerAnswerRefusedByProvider", names)
    : sourceText("error.backend.mcpServerToolRefusedByProvider", { ...names, tool });
}

export function codexLastStartText(name: string): string {
  return sourceText("error.backend.mcpServerAnswerRefusedAtLastStart", { provider: agentProviderName("codex"), name });
}
