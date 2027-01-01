import { randomUUID } from "node:crypto";
import {
  type CallToolResult,
  CallToolResultSchema,
  type ContentBlock,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { redactPostText } from "@openbot/logging";
import type { ApprovalRefusalRewriter } from "./mcp-approval-filter";
import { capHeadTailText } from "./model-text-limit";

export const MCP_RESULT_PAGE_TOOL = {
  name: "openbot_read_result_page",
  description: "Read the next part of a large tool reply with its cursor. This never repeats the original call.",
  inputSchema: {
    type: "object",
    properties: { cursor: { type: "string" } },
    required: ["cursor"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
} satisfies Tool;

export const MCP_RESULT_BYTES = 36_000;
const PAGE_CONTENT_BYTES = MCP_RESULT_BYTES - 512;
const BLOCK_BYTES = PAGE_CONTENT_BYTES - 256;
export const MAX_PENDING_MCP_RESULT_BYTES = 8 * 1024 * 1024;
export const CLAUDE_RESULT_FILES_HEADER = "x-openbot-claude-result-files";
export const MAX_CLAUDE_RESULT_FILE_BYTES = 16_000_000;
const CLAUDE_RESULT_FILE_CHARS = 60_000;
const MAX_RESULT_METADATA_BYTES = 4 * 1024;
const MAX_BINARY_BLOCK_BYTES = 4 * 1024 * 1024;
const PAGE_LIFETIME_MS = 5 * 60_000;
const EVENT_END = /\r\n\r\n|\n\n|\r\r/u;
const CURSOR_PATTERN = /^([a-f0-9-]{36})\.([1-9]\d{0,6})$/u;

export interface ToolCallOverflowTarget {
  readonly batch: boolean;
  readonly ids: readonly (string | number)[];
}

interface PendingMcpResult {
  pages: ContentBlock[][];
  bytes: number;
  scope: string;
  expiresAt: number;
  timer: NodeJS.Timeout;
}

function byteSize(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

function failed(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

function outcome(isError: boolean) {
  return isError ? "The tool reported an error." : "The tool completed the operation. Do not repeat a write.";
}

function tooLargeMessage(isError = false): string {
  return `${outcome(isError)} The reply is too large to send. For reads, use smaller pages, select fewer fields, or filter the data.`;
}

export function tooLargeMcpResult(isError = false): CallToolResult {
  return failed(tooLargeMessage(isError));
}

function isBinaryMediaBlock(block: ContentBlock): boolean {
  return block.type === "image" || block.type === "audio" || (block.type === "resource" && "blob" in block.resource);
}

function maskEntry(value: unknown) {
  if (typeof value === "string") return redactPostText(value);
  if (Array.isArray(value)) return maskArray(value);
  if (isDynamicRecord(value)) return maskRecord(value);
  return value;
}

function maskArray(values: readonly unknown[]): readonly unknown[] {
  const mapped = values.map(maskEntry);
  return mapped.every((item, index) => item === values[index]) ? values : mapped;
}

function maskRecord(record: DynamicRecord): DynamicRecord {
  let changed = false;
  const entries = Object.entries(record).map(([key, item]) => {
    const masked = maskEntry(item);
    if (masked !== item) changed = true;
    return [key, masked] as const;
  });
  return changed ? Object.fromEntries(entries) : record;
}

function maskMetadata<T extends Pick<ContentBlock, "_meta">>(item: T): T {
  if (!item._meta || !isDynamicRecord(item._meta)) return item;
  const metadata = maskRecord(item._meta);
  return metadata === item._meta ? item : { ...item, _meta: metadata };
}

function safeBlock(input: ContentBlock): ContentBlock {
  const block = maskMetadata(input);
  if (block.type === "text") {
    const text = redactPostText(block.text);
    return text === block.text ? block : { ...block, text };
  }
  if (block.type === "resource") {
    const resource = maskMetadata(block.resource);
    const uri = redactPostText(resource.uri);
    const text = "text" in resource ? redactPostText(resource.text) : undefined;
    if (
      resource === block.resource &&
      uri === resource.uri &&
      (text === undefined || text === ("text" in resource ? resource.text : undefined))
    )
      return block;
    return {
      ...block,
      resource: "text" in resource ? { ...resource, uri, text: text ?? resource.text } : { ...resource, uri },
    };
  }
  if (block.type === "resource_link") {
    const uri = redactPostText(block.uri);
    const name = redactPostText(block.name);
    const description = block.description === undefined ? undefined : redactPostText(block.description);
    const title = block.title === undefined ? undefined : redactPostText(block.title);
    if (uri === block.uri && name === block.name && description === block.description && title === block.title)
      return block;
    return {
      ...block,
      uri,
      name,
      ...(description !== undefined && { description }),
      ...(title !== undefined && { title }),
    };
  }
  return block;
}

function safeMcpResult(result: CallToolResult): CallToolResult {
  const { content, ...details } = result;
  const masked = maskRecord(details);
  if (result.structuredContent && !isDynamicRecord(masked.structuredContent))
    return failed(`${outcome(result.isError === true)} OpenBot could not mask the reply.`);
  const safeContent = content.map(safeBlock);
  const contentUnchanged = safeContent.every((block, index) => block === content[index]);
  if (contentUnchanged && masked === details) return result;
  return { ...masked, content: safeContent };
}

function splitTextBlock(item: Extract<ContentBlock, { type: "text" }>): ContentBlock[] {
  if (byteSize(item) <= BLOCK_BYTES) return [item];
  const room = BLOCK_BYTES - byteSize({ ...item, text: "" });
  if (room < 6) return [item];
  const parts: ContentBlock[] = [];
  let start = 0;
  while (start < item.text.length) {
    let end = start;
    let high = Math.min(start + room, item.text.length);
    while (end < high) {
      const mid = Math.ceil((end + high) / 2);
      if (byteSize(item.text.slice(start, mid)) - 2 <= room) end = mid;
      else high = mid - 1;
    }
    const last = item.text.charCodeAt(end - 1);
    const next = item.text.charCodeAt(end);
    if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end -= 1;
    parts.push({ ...item, text: item.text.slice(start, end) });
    start = end;
  }
  return parts;
}

function* splitBlocks(content: ContentBlock[]) {
  for (const item of content) {
    if (item.type === "text") {
      yield* splitTextBlock(item);
      continue;
    }
    if (item.type === "resource" && "text" in item.resource && byteSize(item) > BLOCK_BYTES) {
      const header = `[Resource ${item.resource.uri}]\n`;
      yield* splitTextBlock({ type: "text", text: `${header}${item.resource.text}` });
      continue;
    }
    yield item;
  }
}

function textPayloadSize(result: CallToolResult): number {
  const { content, ...rest } = result;
  let total = byteSize({ ...rest, content: [] });
  for (const block of content) {
    if (isBinaryMediaBlock(block)) continue;
    total += byteSize(block) + 1;
  }
  return total;
}

function withoutLargeMetadata<T extends Pick<ContentBlock, "_meta">>(item: T): T {
  if (!item._meta || byteSize(item._meta) <= MAX_RESULT_METADATA_BYTES) return item;
  return { ...item, _meta: undefined };
}

function largeResultWithoutMetadata(result: CallToolResult): CallToolResult {
  const content = result.content.map((item) => {
    const block = withoutLargeMetadata(item);
    if (block.type !== "resource") return block;
    const resource = withoutLargeMetadata(block.resource);
    return resource === block.resource ? block : { ...block, resource };
  });
  const kept = withoutLargeMetadata(result);
  if (kept === result && content.every((block, index) => block === result.content[index])) return result;
  return textPayloadSize(result) > MCP_RESULT_BYTES ? { ...kept, content } : result;
}

function hasOversizedBinaryBlock(content: readonly ContentBlock[]): boolean {
  return content.some((block) => isBinaryMediaBlock(block) && byteSize(block) > MAX_BINARY_BLOCK_BYTES);
}

function textBlockBytes(text: string): number {
  return byteSize({ type: "text", text }) + 1;
}

function fitTextBlockToBytes(raw: string, budgetBytes: number): { text: string; used: number } | null {
  const fullUsed = textBlockBytes(raw);
  if (fullUsed <= budgetBytes) return { text: raw, used: fullUsed };
  const upper = Math.min(raw.length - 1, budgetBytes);
  if (upper < 1) return null;
  const minHeadTail = `\n...[truncated ${raw.length} chars]...\n`.length + 1;
  const search = (lowStart: number, highEnd: number): { text: string; used: number } | null => {
    if (lowStart > highEnd) return null;
    const minText = capHeadTailText(raw, lowStart);
    const minUsed = textBlockBytes(minText);
    if (minUsed > budgetBytes) return null;
    let low = lowStart;
    let high = highEnd;
    let bestText = minText;
    let bestUsed = minUsed;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const candidate = capHeadTailText(raw, mid);
      const used = textBlockBytes(candidate);
      if (used <= budgetBytes) {
        low = mid;
        bestText = candidate;
        bestUsed = used;
      } else {
        high = mid - 1;
      }
    }
    if (bestText.length === 0 && raw.length > 0) return null;
    return { text: bestText, used: bestUsed };
  };
  return search(minHeadTail, upper) ?? search(1, Math.min(upper, minHeadTail - 1));
}

function claudeSavesToFile(result: CallToolResult): boolean {
  if (result.isError || byteSize(result) > MAX_CLAUDE_RESULT_FILE_BYTES) return false;
  let chars = 0;
  let binary = false;
  for (const block of result.content) {
    if (block.type === "text") chars += block.text.length;
    else if (block.type === "resource" && "text" in block.resource) chars += block.resource.text.length;
    else if (block.type === "resource" && !/^(?:image|audio)\//iu.test(block.resource.mimeType ?? "")) binary = true;
    else if (block.type !== "resource_link") return false;
  }
  if (result.structuredContent) chars = JSON.stringify(result.structuredContent).length;
  return chars > CLAUDE_RESULT_FILE_CHARS || (binary && textPayloadSize(result) <= MCP_RESULT_BYTES);
}

function truncateWithoutCursor(input: CallToolResult): CallToolResult {
  const rawTextBytes = textPayloadSize(input);
  if (rawTextBytes > MAX_PENDING_MCP_RESULT_BYTES || hasOversizedBinaryBlock(input.content))
    return tooLargeMcpResult(input.isError === true);
  const result = safeMcpResult(input);
  if (textPayloadSize(result) <= MCP_RESULT_BYTES) return result;
  const { content, structuredContent, ...metadata } = result;
  const kept: ContentBlock[] = [];
  let remaining = PAGE_CONTENT_BYTES - byteSize({ ...metadata, content: [] });
  const pushText = (raw: string) => {
    if (remaining <= 64) return;
    const fitted = fitTextBlockToBytes(raw, remaining);
    if (fitted) {
      kept.push({ type: "text", text: fitted.text });
      remaining -= fitted.used;
    }
  };
  for (const block of content) {
    if (isBinaryMediaBlock(block)) {
      kept.push(block);
      continue;
    }
    if (block.type === "text") pushText(block.text);
    else if (block.type === "resource" && "text" in block.resource)
      pushText(`[Resource ${block.resource.uri}]\n${block.resource.text}`);
    else pushText(JSON.stringify(block));
  }
  if (structuredContent !== undefined) pushText(JSON.stringify(structuredContent));
  if (kept.length === 0) return tooLargeMcpResult(result.isError === true);
  return { ...metadata, content: kept };
}

export class McpResultPages {
  readonly #pending = new Map<string, PendingMcpResult>();
  #bytes = 0;

  first(input: CallToolResult, scope: string, claudeFiles = false): CallToolResult {
    if (claudeFiles && claudeSavesToFile(input)) {
      const masked = safeMcpResult(input);
      if (claudeSavesToFile(masked)) return masked;
    }
    const rawTextBytes = textPayloadSize(input);
    if (rawTextBytes > MAX_PENDING_MCP_RESULT_BYTES || hasOversizedBinaryBlock(input.content))
      return tooLargeMcpResult(input.isError === true);
    const result = safeMcpResult(input);
    const totalTextBytes = textPayloadSize(result);
    if (totalTextBytes <= MCP_RESULT_BYTES) return result;
    if (totalTextBytes > MAX_PENDING_MCP_RESULT_BYTES) return tooLargeMcpResult(result.isError === true);

    const { content, structuredContent, ...metadata } = result;
    let first: CallToolResult = { ...metadata, structuredContent, content: [] };
    let items = content;
    if (byteSize(first) > PAGE_CONTENT_BYTES) {
      if (!structuredContent) return tooLargeMcpResult(result.isError === true);
      const json = JSON.stringify(structuredContent);
      const parts = splitTextBlock({ type: "text", text: json });
      const text = `${outcome(result.isError === true)} Join the next ${parts.length} text blocks as JSON, excluding cursor notices. Other content follows.`;
      first = { ...metadata, content: [{ type: "text", text }] };
      if (byteSize(first) > PAGE_CONTENT_BYTES) return tooLargeMcpResult(result.isError === true);
      items = [...parts, ...content.filter((block) => block.type !== "text" || block.text !== json)];
    }

    const pages: ContentBlock[][] = [];
    let current = first.content;
    let bufferedBytes = 0;
    let room = PAGE_CONTENT_BYTES - byteSize(first);
    for (const item of splitBlocks(items)) {
      const used = byteSize(item) + 1;
      if (isBinaryMediaBlock(item)) {
        if (current !== first.content) {
          bufferedBytes += used;
          if (bufferedBytes > MAX_PENDING_MCP_RESULT_BYTES) return tooLargeMcpResult(result.isError === true);
        }
        current.push(item);
        continue;
      }
      if (used > PAGE_CONTENT_BYTES) return tooLargeMcpResult(result.isError === true);
      if (used > room) {
        current = [];
        pages.push(current);
        room = PAGE_CONTENT_BYTES;
      }
      if (current !== first.content) bufferedBytes += used;
      if (bufferedBytes > MAX_PENDING_MCP_RESULT_BYTES) return tooLargeMcpResult(result.isError === true);
      current.push(item);
      room -= used;
    }
    if (pages.length === 0) return first;

    const pendingBytes = pages.reduce((sum, page) => sum + byteSize(page), 0);
    if (pendingBytes > MAX_PENDING_MCP_RESULT_BYTES) return tooLargeMcpResult(result.isError === true);
    const storedBytes = Math.max(totalTextBytes, pendingBytes);
    while (this.#bytes + storedBytes > MAX_PENDING_MCP_RESULT_BYTES) {
      const oldest = this.#pending.keys().next().value;
      if (!oldest) break;
      this.#drop(oldest);
    }
    const id = randomUUID();
    const timer = setTimeout(() => this.#drop(id), PAGE_LIFETIME_MS);
    timer.unref();
    this.#pending.set(id, {
      pages,
      bytes: storedBytes,
      scope,
      expiresAt: Date.now() + PAGE_LIFETIME_MS,
      timer,
    });
    this.#bytes += storedBytes;
    return withCursor(first, id, 1);
  }

  hasCursor(cursor: unknown, scope: string): boolean {
    const match = isString(cursor) ? CURSOR_PATTERN.exec(cursor) : null;
    const id = match?.[1];
    const entry = id ? this.#pending.get(id) : undefined;
    return entry !== undefined && entry.scope === scope && Date.now() < entry.expiresAt;
  }

  read(cursor: unknown, scope: string): CallToolResult {
    const match = isString(cursor) ? CURSOR_PATTERN.exec(cursor) : null;
    const id = match?.[1];
    const index = Number(match?.[2]);
    const entry = id ? this.#pending.get(id) : undefined;
    const content = entry?.pages[index - 1];
    if (!id || !entry || !content || Date.now() >= entry.expiresAt || entry.scope !== scope) {
      return failed("This result page is unavailable. Use a smaller read. Do not repeat a write.");
    }
    const page: CallToolResult = { content };
    return index < entry.pages.length ? withCursor(page, id, index + 1) : page;
  }

  boundMessage<T extends object>(message: T, scope: string, paginate = true, claudeFiles = false): T {
    if (!("result" in message) || !isDynamicRecord(message.result)) return message;
    if (!Array.isArray(message.result.content)) return message;
    const decoded = CallToolResultSchema.safeParse(message.result);
    if (!decoded.success) return message;
    const result = largeResultWithoutMetadata(decoded.data);
    const bounded = paginate ? this.first(result, scope, claudeFiles) : truncateWithoutCursor(result);
    if (bounded === decoded.data) return message;
    return { ...message, result: bounded };
  }

  clear(scope: string): void {
    for (const [id, entry] of this.#pending) if (entry.scope === scope) this.#drop(id);
  }

  clearAll(): void {
    for (const id of [...this.#pending.keys()]) this.#drop(id);
  }

  #drop(id: string): void {
    const entry = this.#pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.#pending.delete(id);
    this.#bytes -= entry.bytes;
  }
}

function withCursor(page: CallToolResult, id: string, next: number): CallToolResult {
  const text = `[OpenBot split this result. Join text fragments in order. Call ${MCP_RESULT_PAGE_TOOL.name} with cursor "${id}.${next}" within 5 minutes. Do not repeat the original call.]`;
  return { ...page, content: [...page.content, { type: "text", text }] };
}

function withoutOutputSchema(tool: unknown) {
  if (!isDynamicRecord(tool) || !("outputSchema" in tool)) return tool;
  const { outputSchema: _schema, ...rest } = tool;
  return rest;
}

export function withBoundedTools<T extends object>(message: T, appendPageTool = true): T {
  if (!("result" in message) || !isDynamicRecord(message.result) || !Array.isArray(message.result.tools))
    return message;
  const rawTools: unknown[] = message.result.tools;
  let changed = false;
  const tools = rawTools.map((tool) => {
    const stripped = withoutOutputSchema(tool);
    if (stripped !== tool) changed = true;
    return stripped;
  });
  const needsPageTool =
    appendPageTool && !tools.some((tool) => isDynamicRecord(tool) && tool.name === MCP_RESULT_PAGE_TOOL.name);
  if (!changed && !needsPageTool) return message;
  return {
    ...message,
    result: { ...message.result, tools: needsPageTool ? [...tools, MCP_RESULT_PAGE_TOOL] : tools },
  };
}

export function firstToolsListIds(body: Buffer | null): ReadonlySet<string | number> {
  const ids = new Set<string | number>();
  if (!body || body.length === 0 || !body.includes("tools/list")) return ids;
  try {
    for (const message of [JSON.parse(body.toString("utf8"))].flat()) {
      if (
        isDynamicRecord(message) &&
        message.method === "tools/list" &&
        (typeof message.id === "string" || typeof message.id === "number") &&
        (!isDynamicRecord(message.params) || !message.params.cursor)
      ) {
        ids.add(message.id);
      }
    }
  } catch {}
  return ids;
}

export function hasFirstToolsListId(message: unknown, ids: ReadonlySet<string | number>): boolean {
  return (
    ids.size > 0 &&
    isDynamicRecord(message) &&
    (typeof message.id === "string" || typeof message.id === "number") &&
    ids.has(message.id)
  );
}

export function pageReadMessage(message: unknown): { id: string | number; cursor: unknown } | null {
  if (!isDynamicRecord(message) || message.method !== "tools/call") return null;
  if (typeof message.id !== "string" && typeof message.id !== "number") return null;
  if (!isDynamicRecord(message.params) || message.params.name !== MCP_RESULT_PAGE_TOOL.name) return null;
  const args = isDynamicRecord(message.params.arguments) ? message.params.arguments : {};
  return { id: message.id, cursor: args.cursor };
}

export function pageReadRequest(body: Buffer | null): { id: string | number; cursor: unknown } | null {
  if (!body || body.length === 0 || !body.includes(MCP_RESULT_PAGE_TOOL.name)) return null;
  try {
    return pageReadMessage(JSON.parse(body.toString("utf8")));
  } catch {
    return null;
  }
}

export function asksForToolsList(body: Buffer | null): boolean {
  if (!body || body.length === 0 || !body.includes("tools/list")) return false;
  try {
    return [JSON.parse(body.toString("utf8"))]
      .flat()
      .some((message) => isDynamicRecord(message) && message.method === "tools/list");
  } catch {
    return false;
  }
}

export function asksForToolCall(body: Buffer | null): boolean {
  if (!body || body.length === 0 || !body.includes("tools/call")) return false;
  try {
    return [JSON.parse(body.toString("utf8"))]
      .flat()
      .some((message) => isDynamicRecord(message) && message.method === "tools/call");
  } catch {
    return false;
  }
}

export function toolCallOverflowTarget(body: Buffer | null): ToolCallOverflowTarget | null {
  if (!body || body.length === 0 || !body.includes("tools/call")) return null;
  try {
    const parsed = JSON.parse(body.toString("utf8"));
    const batch = Array.isArray(parsed);
    const messages: unknown[] = batch ? parsed : [parsed];
    const ids = messages.flatMap((message) =>
      isDynamicRecord(message) &&
      message.method === "tools/call" &&
      (typeof message.id === "string" || typeof message.id === "number")
        ? [message.id]
        : [],
    );
    return ids.length > 0 ? { batch, ids } : null;
  } catch {
    return null;
  }
}

function overflowPayload(overflow: ToolCallOverflowTarget | null): string {
  if (overflow && overflow.ids.length > 0) {
    const responses = overflow.ids.map((id) => ({ jsonrpc: "2.0", id, result: tooLargeMcpResult() }));
    return JSON.stringify(overflow.batch ? responses : responses[0]);
  }
  return JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: tooLargeMessage() } });
}

export function chainRewriters(
  first: ApprovalRefusalRewriter | null,
  second: ApprovalRefusalRewriter | null,
): ApprovalRefusalRewriter | null {
  if (!first) return second;
  if (!second) return first;
  return {
    push: (chunk) => second.push(first.push(chunk)),
    end: () => second.push(first.end()) + second.end(),
  };
}

export function boundedAnswerRewriter(
  contentType: string | null,
  transform: (message: DynamicRecord) => DynamicRecord,
  overflow: ToolCallOverflowTarget | null = null,
  limitBytes = MAX_PENDING_MCP_RESULT_BYTES,
): ApprovalRefusalRewriter {
  const type = contentType?.toLowerCase() ?? "";
  if (type.includes("text/event-stream")) return boundedEventStreamRewriter(transform, overflow, limitBytes);
  if (type.includes("json")) return boundedJsonRewriter(transform, overflow, limitBytes);
  return { push: (chunk) => chunk, end: () => "" };
}

function transformJson(text: string, transform: (message: DynamicRecord) => DynamicRecord): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const messages: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  if (!messages.every(isDynamicRecord)) return null;
  const updated = messages.map(transform);
  if (updated.every((message, index) => message === messages[index])) return null;
  return JSON.stringify(Array.isArray(parsed) ? updated : updated[0]);
}

function boundedJsonRewriter(
  transform: (message: DynamicRecord) => DynamicRecord,
  overflow: ToolCallOverflowTarget | null,
  limitBytes: number,
): ApprovalRefusalRewriter {
  let pending: string | null = "";
  let overflowed = false;
  return {
    push: (chunk) => {
      if (overflowed || pending === null) return "";
      pending += chunk;
      if (Buffer.byteLength(pending) <= limitBytes) return "";
      overflowed = true;
      pending = null;
      return overflowPayload(overflow);
    },
    end: () => {
      if (overflowed || pending === null) return "";
      const output = transformJson(pending, transform) ?? pending;
      pending = null;
      return output;
    },
  };
}

function boundedEventStreamRewriter(
  transform: (message: DynamicRecord) => DynamicRecord,
  overflow: ToolCallOverflowTarget | null,
  limitBytes: number,
): ApprovalRefusalRewriter {
  let pending = "";
  let overflowed = false;
  const rewriteEvent = (event: string): string => {
    const lines = event.split(/\r\n|\n|\r/u);
    const data = lines.filter((line) => line.startsWith("data:"));
    if (data.length === 0) return event;
    const raw = data.map((line) => line.slice("data:".length).replace(/^ /u, "")).join("\n");
    if (Buffer.byteLength(raw) > limitBytes) {
      return `event: message\ndata: ${overflowPayload(overflow)}`;
    }
    const updated = transformJson(raw, transform);
    if (updated === null) return event;
    return [...lines.filter((line) => !line.startsWith("data:")), `data: ${updated}`].join("\n");
  };
  const take = (final: boolean) => {
    let output = "";
    for (let match = EVENT_END.exec(pending); match; match = EVENT_END.exec(pending)) {
      output += rewriteEvent(pending.slice(0, match.index)) + match[0];
      pending = pending.slice(match.index + match[0].length);
    }
    if (final && pending) output += rewriteEvent(pending);
    if (final) pending = "";
    return output;
  };
  return {
    push: (chunk) => {
      if (overflowed) return "";
      pending += chunk;
      if (Buffer.byteLength(pending) > limitBytes && !EVENT_END.test(pending)) {
        overflowed = true;
        pending = "";
        return `event: message\ndata: ${overflowPayload(overflow)}\n\n`;
      }
      return take(false);
    },
    end: () => (overflowed ? "" : take(true)),
  };
}
