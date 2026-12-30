import { nestedMarkdownFence } from "@openbot/contracts/chat-code-fence";
import { chatMathMarked } from "@openbot/contracts/chat-math-marked";
import { chatTagReferenceAt } from "@openbot/contracts/chat-tag-references";
import { lexStreamedMarkdown, type StreamedMarkdown } from "@openbot/contracts/markdown-stream";
import { replyTables } from "@openbot/contracts/markdown-tables";
import { lexWrappedReply } from "@openbot/contracts/markdown-wrapper-tags";
import { replaceEqualDeep } from "@tanstack/react-query";
import { Marked, type MarkedExtension, type Token, type TokensList } from "marked";
import markedCjkFriendly from "marked-cjk-friendly";
import { nextPhoneNumberIndex, phoneNumberAtStart } from "./chat-phone-number";

const options: MarkedExtension = {
  gfm: true,
  breaks: true,
  tokenizer: {
    fences(source) {
      const fence = nestedMarkdownFence(source);
      return fence ? { type: "code", ...fence } : false;
    },
  },
  extensions: [
    {
      name: "chatTag",
      level: "inline",
      start: (source) => source.indexOf("@["),
      tokenizer(source) {
        const reference = chatTagReferenceAt(source);
        if (!reference) return;
        const raw = source.slice(0, reference.end);
        switch (reference.kind) {
          case "agent":
            return { type: "agentMention", raw };
          case "skill":
          case "mcp":
            return { type: "skillMention", raw };
          case "tab":
            return { type: "tabMention", raw };
          case "quote":
            return { type: "text", raw, text: `“${reference.name}”` };
          case "thread":
            return { type: "text", raw, text: reference.name };
        }
      },
    },
    {
      name: "phoneNumber",
      level: "inline",
      start: nextPhoneNumberIndex,
      tokenizer(source, tokens) {
        if (this.lexer.state.inLink) return;
        const phone = phoneNumberAtStart(source, tokens.at(-1)?.raw.at(-1) ?? "");
        if (!phone) return;
        return {
          type: "link",
          raw: phone.text,
          href: phone.href,
          title: null,
          text: phone.text,
          tokens: [{ type: "text", raw: phone.text, text: phone.text, escaped: false }],
        };
      },
    },
  ],
};
let cjkFriendly: MarkedExtension | undefined;
let markdownInstance: Marked | undefined;
let markdownWithoutMathInstance: Marked | undefined;
let replyMarkdownInstance: Marked | undefined;

function getCjkFriendly(): MarkedExtension {
  cjkFriendly ??= markedCjkFriendly();
  return cjkFriendly;
}

function getMarkdown(): Marked {
  markdownInstance ??= new Marked(options, chatMathMarked, getCjkFriendly());
  return markdownInstance;
}

function getMarkdownWithoutMath(): Marked {
  markdownWithoutMathInstance ??= new Marked(options, getCjkFriendly());
  return markdownWithoutMathInstance;
}

function getReplyMarkdown(): Marked {
  replyMarkdownInstance ??= new Marked(options, chatMathMarked, getCjkFriendly(), replyTables);
  return replyMarkdownInstance;
}

export function parseChatMarkdownDocument(body: string, math = true): TokensList {
  return (math ? getMarkdown() : getMarkdownWithoutMath()).lexer(body);
}

const MAX_STREAMING_BODIES = 8;
interface StreamingBody extends StreamedMarkdown {
  agentReply: boolean;
}
const streamingBodies: StreamingBody[] = [];

export function parseStreamingChatMarkdown(source: string, looseTables = false, agentReply = false): TokensList {
  const parser = looseTables ? getReplyMarkdown() : getMarkdown();
  const body = source.replace(/\r\n?/gu, "\n");
  let index = -1;
  for (const [candidate, entry] of streamingBodies.entries()) {
    if (
      entry.parser === parser &&
      entry.agentReply === agentReply &&
      body.startsWith(entry.body) &&
      (index < 0 || entry.body.length > (streamingBodies[index]?.body.length ?? 0))
    )
      index = candidate;
  }
  const previous = index >= 0 ? streamingBodies.splice(index, 1)[0] : undefined;
  const unchanged = previous?.body === body ? previous.tokens : undefined;
  const wrapped = agentReply && !unchanged ? lexWrappedReply(parser, body, { previous }) : undefined;
  const parsed = unchanged ?? wrapped ?? lexStreamedMarkdown(parser, body, previous);
  const tokens = previous ? shareUnchanged(previous.tokens, parsed) : parsed;
  if (streamingBodies.length >= MAX_STREAMING_BODIES) streamingBodies.shift();
  streamingBodies.push({ body, tokens, parser, agentReply });
  return tokens;
}

function shareUnchanged(previous: TokensList, tokens: TokensList): TokensList {
  if (tokens === previous) return tokens;
  return Object.assign(
    tokens.map((token, index) => replaceEqualDeep(previous[index], token)),
    { links: tokens.links },
  );
}

const MAX_CACHED_BODIES = 600;
const MAX_CACHED_BODY_BYTES = 2 * 1024 * 1024;
interface CachedBody {
  tokens: TokensList;
  bytes: number;
}
const parsedBodies = new Map<string, CachedBody>();
let parsedBodyBytes = 0;

function bodyCacheBytes(key: string, tokens: TokensList): number {
  return key.length * 4 + tokens.length * 64;
}

function cacheKey(body: string, looseTables: boolean, agentReply: boolean, math = true) {
  return `${math ? (looseTables ? "reply" : "text") : "no-math"}${agentReply ? "+agent" : ""}:${body}`;
}

export function clearParsedChatMarkdownCache(): void {
  parsedBodies.clear();
  parsedBodyBytes = 0;
  streamingBodies.length = 0;
}

export function preloadChatMarkdown(body: string, agentReply: boolean): boolean {
  if (parsedBodies.has(cacheKey(body, true, agentReply))) return false;
  parseFinishedChatMarkdown(body, true, agentReply);
  return true;
}

export function parseFinishedChatMarkdown(body: string, looseTables = false, agentReply = false, math = true) {
  const key = cacheKey(body, looseTables, agentReply, math);
  const cached = parsedBodies.get(key);
  if (cached) {
    parsedBodies.delete(key);
    parsedBodies.set(key, cached);
    return cached.tokens;
  }
  const parser = math ? (looseTables ? getReplyMarkdown() : getMarkdown()) : getMarkdownWithoutMath();
  const tokens = (agentReply ? lexWrappedReply(parser, body) : undefined) ?? parser.lexer(body);
  const bytes = bodyCacheBytes(key, tokens);
  if (bytes <= MAX_CACHED_BODY_BYTES) {
    while (parsedBodies.size >= MAX_CACHED_BODIES || parsedBodyBytes + bytes > MAX_CACHED_BODY_BYTES) {
      const oldest = parsedBodies.entries().next().value;
      if (!oldest) break;
      parsedBodies.delete(oldest[0]);
      parsedBodyBytes -= oldest[1].bytes;
    }
    parsedBodies.set(key, { tokens, bytes });
    parsedBodyBytes += bytes;
  }
  return tokens;
}

export function parseInlineChatMarkdown(body: string, math = true): Token[] {
  const parser = math ? getMarkdown() : getMarkdownWithoutMath();
  const tokens = new parser.Lexer(parser.defaults).inlineTokens(body);
  return [{ type: "paragraph", raw: body, text: body, tokens }];
}

export function walkChatMarkdown(tokens: Token[], visit: (token: Token) => void): void {
  void getMarkdown().walkTokens(tokens, visit);
}
