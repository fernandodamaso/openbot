import { fileReferenceName, fileReferenceTone, fileUrlPath, isFileReference } from "@openbot/brand/file-reference";
import { attachmentReferenceAt } from "@openbot/contracts/attachment-references";
import { chatChartSyncGroup, isChatChartLanguage } from "@openbot/contracts/chat-chart";
import { holdsInnerFence, MARKDOWN_FENCE_START, nestedMarkdownFence } from "@openbot/contracts/chat-code-fence";
import { type ChatLink, parseChatLinkUrl } from "@openbot/contracts/chat-links";
import { chatMathMarked, type MathToken } from "@openbot/contracts/chat-math-marked";
import { type ChatPageToken, splitChatPages } from "@openbot/contracts/chat-page-links";
import { type DashboardPageBlocks, dashboardPageBlocks } from "@openbot/contracts/dashboard-page-document";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  dashboardPageActionId,
  dashboardPageLinkId,
  isDashboardStatsLanguage,
  mailLinkAddress,
} from "@openbot/contracts/ipc";
import { markdownImageName } from "@openbot/contracts/markdown-preview-text";
import { lexStreamedMarkdown, type StreamedMarkdown } from "@openbot/contracts/markdown-stream";
import { isLineBreakTag, replyTables, tableCellLines } from "@openbot/contracts/markdown-tables";
import { lexWrappedReply } from "@openbot/contracts/markdown-wrapper-tags";
import { isMaskedLinkTarget } from "@openbot/contracts/masked-text";
import { decodeURIComponentSafely, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Button, Checkbox, Image as ImageIcon, InlineFileNameText, LayoutDashboard } from "@openbot/ui";
import { ReferenceChip } from "@openbot/ui/reference-chip";
import { Dynamic, type JSX } from "@solidjs/web";
import { Marked, type MarkedExtension, type Token, type Tokens, type TokensList } from "marked";
import markedCjkFriendly from "marked-cjk-friendly";
import { createEffect, createMemo, createSignal, createUniqueId, For, Match, Show, Switch, untrack } from "solid-js";
import { ScrollEdges } from "../../components/ScrollEdges";
import { blockDirectionOverride, textDirection } from "../../content-direction";
import type { ComposerAgent } from "../../data";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { AttachmentReferenceVisual } from "./AttachmentReference";
import { ChatStats, parsedChatStats } from "./ChatStats";
import { CodeBlock, type MessageCodeBlock } from "./CodeBlock";
import { CodePreview } from "./CodePreview";
import { ComparisonTable } from "./ComparisonTable";
import { useCodePreviewKind } from "./chat-chart-view";
import { DataTable, TableRows } from "./DataTable";
import { MathFormula } from "./MathFormula";
import {
  createRichMessageLookups,
  isPlainRichText,
  linkTitle,
  MessageLink,
  RichMessageLookupsContext,
  RichMessageText,
  type RichMessageTextProps,
  StreamingTailText,
  safeBrowserUrl,
} from "./RichMessageText";
import {
  sameStreamingTailOffsets,
  streamingTailInside,
  streamingTailOffsets,
  streamingTrailReach,
  useStreamingReveal,
} from "./streamingReveal";

export interface MessagePages {
  ids: ReadonlySet<string>;
  render: (messageId: string) => JSX.Element;
}

type MarkdownMessageTextProps = Omit<RichMessageTextProps, "showCitationFooter"> & {
  agentReply?: boolean;
  agentText?: boolean | undefined;
  showCitationFooter?: boolean;
  streaming?: boolean;
  arriving?: boolean | undefined;
  cut?: boolean | undefined;
  wholeBody?: (() => string) | undefined;
  pages?: MessagePages | undefined;
  chatLinkAgent?: ((link: ChatLink) => ComposerAgent | undefined) | undefined;
  imagesAsLinks?: boolean | undefined;
  onOpenImage?: ((image: HTMLImageElement) => void) | undefined;
  excerpt?: boolean | undefined;
  document?: boolean | undefined;
  math?: boolean | undefined;
  onAction?: ((action: string, label: string, button: HTMLElement) => void) | undefined;
  actionState?: ((action: string) => MarkdownActionState | undefined) | undefined;
  onQuote?: ((text: string) => void) | undefined;
  mailLinks?: boolean | undefined;
};

export type MarkdownActionState = "chosen" | "other";

const PRIMARY_ACTION_TITLE = "primary";

type MarkdownContentProps = Omit<
  MarkdownMessageTextProps,
  "body" | "showCitationFooter" | "streaming" | "streamingTailAfter" | "agentReply" | "agentText" | "cut" | "wholeBody"
> & {
  wholeBlock?: ((token: SourceToken) => SourceToken) | undefined;
  fromAgent?: boolean | undefined;
  lineBreakTags?: boolean | undefined;
  fileDirectory: FileDirectoryContext | null;
};

interface FileDirectoryContext {
  path: string;
  kind: "shared" | "workspace";
}

interface MarkdownTokenByType {
  heading: Tokens.Heading;
  paragraph: Tokens.Paragraph;
  blockquote: Tokens.Blockquote;
  list: Tokens.List;
  code: Tokens.Code;
  table: Tokens.Table;
  text: Tokens.Text;
  strong: Tokens.Strong;
  em: Tokens.Em;
  del: Tokens.Del;
  codespan: Tokens.Codespan;
  link: Tokens.Link;
  image: Tokens.Image;
  escape: Tokens.Escape;
  blockMath: MathToken;
  inlineMath: MathToken;
  attachmentTag: AttachmentTagToken;
  chatPage: ChatPageToken;
}

type SourceToken = Tokens.Code | Tokens.Table;

interface AttachmentTagToken extends Tokens.Generic {
  type: "attachmentTag";
  text: string;
  attachmentId: string;
}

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
      name: "attachmentTag",
      level: "inline",
      start: (source) => source.indexOf("@["),
      tokenizer(source): AttachmentTagToken | undefined {
        const reference = attachmentReferenceAt(source);
        if (!reference) return undefined;
        return {
          type: "attachmentTag",
          raw: reference.marker,
          text: reference.name,
          attachmentId: reference.attachmentId,
        };
      },
    },
  ],
};
const markdown = new Marked(options, chatMathMarked, markedCjkFriendly());
const markdownWithoutMath = new Marked(options, markedCjkFriendly());
const replyMarkdown = new Marked(options, chatMathMarked, markedCjkFriendly(), replyTables);

const VOID_HTML_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const EXCERPT_BLOCK_LIMIT = 4;

function tokenIs<K extends keyof MarkdownTokenByType>(token: Token, type: K): token is MarkdownTokenByType[K] {
  return token.type === type;
}

function headingLevel(depth: number): 1 | 2 | 3 | 4 | 5 | 6 {
  if (depth <= 1) return 1;
  if (depth === 2) return 2;
  if (depth === 3) return 3;
  if (depth === 4) return 4;
  if (depth === 5) return 5;
  return 6;
}

const WHOLE_PREVIEW_CHARACTERS = 100_000;
const LEXER_CACHE_LIMIT = 200;
const LEXER_CACHE_CHARACTERS = 2 * 1024 * 1024;

class LexerCache<T> {
  readonly #entries = new Map<string, T>();
  #characters = 0;

  get(body: string): T | undefined {
    const value = this.#entries.get(body);
    if (value === undefined) return undefined;
    this.#entries.delete(body);
    this.#entries.set(body, value);
    return value;
  }

  set(body: string, tokens: T): void {
    if (body.length > LEXER_CACHE_CHARACTERS) return;
    if (this.#entries.has(body)) {
      this.#entries.delete(body);
      this.#entries.set(body, tokens);
      return;
    }
    this.#entries.set(body, tokens);
    this.#characters += body.length;
    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= LEXER_CACHE_LIMIT && this.#characters <= LEXER_CACHE_CHARACTERS) break;
      this.#entries.delete(oldest);
      this.#characters -= oldest.length;
    }
  }
}

const lexerCache = new LexerCache<TokensList>();
const inlineLexerCache = new LexerCache<Token[]>();

function parserName(parser: Marked) {
  if (parser === replyMarkdown) return "reply";
  return parser === markdownWithoutMath ? "no-math" : "text";
}

function lexBlockTokens(body: string, parser = markdown, fromAgent = false): TokensList {
  const key = `${parserName(parser)}${fromAgent ? "+agent" : ""}:${body}`;
  const cached = lexerCache.get(key);
  if (cached) return cached;
  const tokens = (fromAgent ? lexWrappedReply(parser, body) : undefined) ?? parser.lexer(body);
  lexerCache.set(key, tokens);
  return tokens;
}

function lexInlineTokens(body: string, parser = markdown): Token[] {
  const key = `${parserName(parser)}:${body}`;
  const cached = inlineLexerCache.get(key);
  if (cached) return cached;
  const tokens = parser.Lexer.lexInline(body, parser.defaults);
  inlineLexerCache.set(key, tokens);
  return tokens;
}

export function replyTokens(body: string): Token[] {
  return lexBlockTokens(body, replyMarkdown, true);
}

export function lexStreamingReply(source: string, previous: StreamedMarkdown | undefined): StreamedMarkdown {
  const body = source.replace(/\r\n?/gu, "\n");
  if (previous?.parser === replyMarkdown && previous.body === body) return previous;
  const wrapped = lexWrappedReply(replyMarkdown, body, { previous });
  const tokens = wrapped ?? lexStreamedMarkdown(replyMarkdown, body, previous);
  return { body, tokens, parser: replyMarkdown };
}

export function sentMessageTokens(body: string): Token[] {
  return lexBlockTokens(body);
}

export function markdownBlocks(body: string): DashboardPageBlocks {
  return dashboardPageBlocks(lexBlockTokens(body));
}

function sourceBlocks(tokens: Token[]): SourceToken[] {
  const blocks: SourceToken[] = [];
  void markdown.walkTokens(tokens, (token) => {
    if (tokenIs(token, "code") || tokenIs(token, "table")) blocks.push(token);
  });
  return blocks;
}

function endsWithBlock(tokens: Token[], block: SourceToken): boolean {
  const last = tokens.findLast((token) => token.type !== "space" && token.type !== "def");
  if (!last || last === block) return last === block;
  if (tokenIs(last, "list")) return endsWithBlock(last.items.at(-1)?.tokens ?? [], block);
  return tokenIs(last, "blockquote") && endsWithBlock(last.tokens, block);
}

export function MarkdownMessageText(props: MarkdownMessageTextProps) {
  let streamed: StreamedMarkdown | undefined;
  const fromAgentText = () => props.agentReply === true || props.agentText === true;
  const [hidden, setHidden] = createSignal(typeof document !== "undefined" && document.hidden);
  createEffect(
    () => props.streaming === true || hidden(),
    (watching) => {
      if (!watching || typeof document === "undefined") return;
      const sync = () => setHidden(document.hidden);
      sync();
      document.addEventListener("visibilitychange", sync);
      return () => {
        document.removeEventListener("visibilitychange", sync);
      };
    },
  );
  const tokens = createMemo<TokensList>((previous) => {
    const parser = props.math === false ? markdownWithoutMath : props.agentReply ? replyMarkdown : markdown;
    const fromAgent = fromAgentText();
    if (props.streaming === true && hidden() && previous !== undefined) return previous;
    if (props.streaming !== true) {
      streamed = undefined;
      const wrapped = fromAgent && props.cut ? lexWrappedReply(parser, props.body, { previous: undefined }) : undefined;
      return wrapped ?? lexBlockTokens(props.body, parser, fromAgent);
    }
    const body = props.body.replace(/\r\n?/gu, "\n");
    const wrapped = fromAgent ? lexWrappedReply(parser, body, { previous: streamed }) : undefined;
    const tokens = wrapped ?? lexStreamedMarkdown(parser, body, streamed);
    streamed = { body, tokens, parser };
    return tokens;
  });
  const heldBlocks = createMemo(() => (props.wholeBody ? sourceBlocks(tokens()) : []));
  const wholeBlock = (token: SourceToken): SourceToken => {
    const body = props.wholeBody?.();
    const index = heldBlocks().findLastIndex((block) => block.type === token.type && block.raw === token.raw);
    const held = heldBlocks()[index];
    if (!held || body === undefined) return token;
    const nests = MARKDOWN_FENCE_START.test(token.raw);
    if (!holdsInnerFence(token.raw) && !endsWithBlock(tokens(), held)) return token;
    const parser = props.math === false ? markdownWithoutMath : props.agentReply ? replyMarkdown : markdown;
    for (let end = nests ? body.length : props.body.length + WHOLE_PREVIEW_CHARACTERS; ; end *= 2) {
      const tokens = lexBlockTokens(body.slice(0, end), parser, fromAgentText());
      const whole = sourceBlocks(tokens)[index];
      if (whole?.type !== token.type || !whole.raw.startsWith(token.raw.trimEnd())) return token;
      if (end >= body.length || !endsWithBlock(tokens, whole)) return whole;
    }
  };
  const shownTokens = createMemo(() => {
    const all = tokens();
    if (props.excerpt)
      return all.filter((token) => token.type !== "space" && token.type !== "def").slice(0, EXCERPT_BLOCK_LIMIT);
    return splitChatPages(all, props.pages?.ids);
  });
  const lookups = createRichMessageLookups(props);
  const fileDirectory = createMemo(() => (props.document || props.agentReply ? null : messageFileDirectory(tokens())), {
    equals: (previous, next) => previous?.path === next?.path && previous?.kind === next?.kind,
  });
  const contentProps = createMemo(
    (): MarkdownContentProps => ({
      fromAgent: fromAgentText(),
      wholeBlock: props.wholeBody ? wholeBlock : undefined,
      pages: props.pages,
      chatLinkAgent: props.chatLinkAgent,
      imagesAsLinks: props.imagesAsLinks,
      document: props.document,
      math: props.math,
      excerpt: props.excerpt,
      arriving: props.arriving,
      onOpenImage: props.onOpenImage,
      agents: props.agents,
      skills: props.skills,
      attachments: props.attachments,
      citations: props.citations,
      onSelectAgent: props.onSelectAgent,
      onOpenLink: props.onOpenLink,
      onOpenAttachment: props.onOpenAttachment,
      onOpenSharedFile: props.onOpenSharedFile,
      onOpenWorkspaceFile: props.onOpenWorkspaceFile,
      onOpenQuote: props.onOpenQuote,
      onOpenTag: props.onOpenTag,
      linkFavicons: props.linkFavicons,
      remoteContent: props.remoteContent,
      onAction: props.onAction,
      actionState: props.actionState,
      onQuote: props.onQuote,
      mailLinks: props.mailLinks,
      fileDirectory: fileDirectory(),
    }),
  );

  return (
    <RichMessageLookupsContext value={lookups}>
      <MarkdownBlocks
        tokens={shownTokens()}
        agentReply={props.agentReply}
        linkDefinitions={JSON.stringify(tokens().links)}
        content={contentProps()}
        streaming={props.streaming}
        streamingTailAfter={props.streamingTailAfter}
      />
      <Show when={props.showCitationFooter !== false && (props.citations?.length ?? 0) > 0}>
        <RichMessageText {...contentProps()} body="" />
      </Show>
    </RichMessageLookupsContext>
  );
}

export function MarkdownInlineText(
  props: Pick<MarkdownMessageTextProps, "body" | "agents" | "onSelectAgent" | "onOpenLink">,
) {
  const tokens = createMemo(() => lexInlineTokens(props.body));
  const lookups = createRichMessageLookups(props);
  const contentProps = createMemo(
    (): MarkdownContentProps => ({
      agents: props.agents,
      onSelectAgent: props.onSelectAgent,
      onOpenLink: props.onOpenLink,
      fileDirectory: messageFileDirectory(tokens()),
    }),
  );
  return (
    <RichMessageLookupsContext value={lookups}>
      <MarkdownInline tokens={tokens()} content={contentProps()} />
    </RichMessageLookupsContext>
  );
}

interface RenderedToken {
  index: number;
  token: Token;
  streaming: boolean;
}

function createTailOffsets(tokens: () => readonly { raw: string }[], after: () => number | undefined) {
  const trail = useStreamingReveal();
  return createMemo(
    () => {
      const offset = after();
      if (offset === undefined) return [];
      return streamingTailOffsets(
        tokens().map((token) => token.raw.length),
        offset,
        streamingTrailReach(trail?.() ?? []),
      );
    },
    { equals: sameStreamingTailOffsets },
  );
}

function tailInside(token: Token, children: readonly Token[] | undefined, after: number | undefined) {
  return children ? streamingTailInside(token.raw, children, after) : after;
}

type RenderedCodeToken = Readonly<{ index: number; token: Tokens.Code; streaming: boolean }>;

type RenderedBlockEntry =
  | { kind: "single"; item: RenderedToken }
  | { kind: "chart-pair"; left: RenderedCodeToken; right: RenderedCodeToken; syncId: string };

function asChartCodeItem(item: RenderedToken): RenderedCodeToken | null {
  return tokenIs(item.token, "code") && isChatChartLanguage(item.token.lang)
    ? { index: item.index, token: item.token, streaming: item.streaming }
    : null;
}

function MarkdownBlocks(props: {
  tokens: Token[];
  linkDefinitions: string;
  agentReply?: boolean | undefined;
  content: MarkdownContentProps;
  streaming?: boolean | undefined;
  streamingTailAfter?: number | undefined;
}) {
  const blockGroupId = createUniqueId();
  const codePreviewKind = useCodePreviewKind();
  const hasChartView = () => codePreviewKind("chart") === "chart";
  const tokens = createMemo(() => props.tokens);
  const directories = createMemo(() => (props.agentReply ? replyFileDirectories(tokens()) : undefined), {
    equals: sameFileDirectories,
  });
  const tailAfter = createTailOffsets(tokens, () => props.streamingTailAfter);
  const renderedTokens = createMemo<{ linkDefinitions: string; items: RenderedToken[] }>((previous) => {
    const values = tokens();
    const linkDefinitions = props.linkDefinitions;
    const earlierItems = previous && previous.linkDefinitions === linkDefinitions ? previous.items : [];
    const streamingTokenIndex = activeStreamingBlockTokenIndex(values);
    const items: RenderedToken[] = [];
    for (const [index, token] of values.entries()) {
      if (token.type === "space" || token.type === "def") continue;
      const streaming = props.streaming === true && index === streamingTokenIndex;
      const earlier = earlierItems[items.length];
      items.push(
        earlier?.index === index &&
          earlier.token.raw === token.raw &&
          earlier.token.type === token.type &&
          earlier.streaming === streaming
          ? earlier
          : { index, token, streaming },
      );
    }
    return { linkDefinitions, items };
  });
  const groupedEntries = createMemo<RenderedBlockEntry[]>((previous) => {
    const items = renderedTokens().items;
    const canPair = !props.content.excerpt && hasChartView();
    if (!canPair) return items.map((item) => ({ kind: "single", item }));
    const entries: RenderedBlockEntry[] = [];
    for (let index = 0; index < items.length; index += 1) {
      const current = items[index];
      if (!current) continue;
      const next = items[index + 1];
      const left = asChartCodeItem(current);
      const right = next ? asChartCodeItem(next) : null;
      const earlier = previous?.[entries.length];
      if (left && right) {
        if (
          earlier?.kind === "chart-pair" &&
          earlier.left.index === left.index &&
          earlier.left.token === left.token &&
          earlier.left.streaming === left.streaming &&
          earlier.right.index === right.index &&
          earlier.right.token === right.token &&
          earlier.right.streaming === right.streaming
        ) {
          entries.push(earlier);
        } else {
          entries.push({
            kind: "chart-pair",
            left,
            right,
            syncId:
              chatChartSyncGroup(left.token.text) ??
              chatChartSyncGroup(right.token.text) ??
              `pair-${blockGroupId}-${left.index}`,
          });
        }
        index += 1;
      } else if (earlier?.kind === "single" && earlier.item === current) {
        entries.push(earlier);
      } else {
        entries.push({ kind: "single", item: current });
      }
    }
    return entries;
  });
  const renderSingle = (item: () => RenderedToken) => {
    const tokenOf = <K extends keyof MarkdownTokenByType>(type: K): MarkdownTokenByType[K] | undefined => {
      const token = item().token;
      if (tokenIs(token, type)) return token;
    };
    const directory = createMemo(() => directories()?.get(item().index), {
      equals: (previous, next) => previous?.path === next?.path && previous?.kind === next?.kind,
    });
    const content = createMemo(() => {
      const dir = directory();
      return dir ? { ...props.content, fileDirectory: dir } : props.content;
    });
    const after = () => tailAfter()[item().index];
    const streamingContainer = () => {
      const { token, streaming } = item();
      return (
        streaming && (tokenIs(token, "list") || tokenIs(token, "blockquote")) && !containerClosesFinalNestedTable(token)
      );
    };
    return (
      <Switch>
        <Match when={tokenOf("code")}>
          {(token) => <MarkdownCode token={token()} content={content()} streaming={item().streaming} />}
        </Match>
        <Match when={tokenOf("table")}>
          {(token) => (
            <MarkdownTable
              token={token()}
              linkDefinitions={props.linkDefinitions}
              content={content()}
              streaming={item().streaming}
              agentReply={props.agentReply}
            />
          )}
        </Match>
        <Match when={tokenOf("list")}>
          {(token) => (
            <MarkdownList
              token={token()}
              content={content()}
              linkDefinitions={props.linkDefinitions}
              streaming={streamingContainer()}
              streamingTailAfter={after()}
            />
          )}
        </Match>
        <Match when={tokenOf("blockquote")}>
          {(token) => (
            <blockquote dir={tokensDirection(token().tokens)} data-holds-table={holdsTableAttribute(token().tokens)}>
              <MarkdownBlocks
                tokens={token().tokens}
                content={content()}
                linkDefinitions={props.linkDefinitions}
                streaming={streamingContainer()}
                streamingTailAfter={tailInside(token(), token().tokens, after())}
              />
            </blockquote>
          )}
        </Match>
        <Match when={tokenOf("chatPage")?.messageId} keyed>
          {(messageId) => (
            <div class="message-markdown-page">
              <RichMessageLookupsContext value={null}>
                {untrack(() => content().pages)?.render(messageId)}
              </RichMessageLookupsContext>
            </div>
          )}
        </Match>
        <Match when={item().token.type} keyed>
          {(type) => (
            <MarkdownTextBlock
              type={type}
              token={item().token}
              linkDefinitions={props.linkDefinitions}
              content={content()}
              streaming={item().streaming}
              streamingTailAfter={after()}
            />
          )}
        </Match>
      </Switch>
    );
  };
  const chartPairOf = (entry: RenderedBlockEntry) => (entry.kind === "chart-pair" ? entry : null);
  return (
    <For each={groupedEntries()} keyed={false}>
      {(entry) => (
        <Show
          when={chartPairOf(entry())}
          fallback={renderSingle(() => {
            const current = entry();
            return current.kind === "single" ? current.item : current.left;
          })}
        >
          {(pair) => (
            <div class="message-chart-row">
              <MarkdownCode
                token={pair().left.token}
                content={props.content}
                streaming={pair().left.streaming}
                syncId={pair().syncId}
              />
              <MarkdownCode
                token={pair().right.token}
                content={props.content}
                streaming={pair().right.streaming}
                syncId={pair().syncId}
              />
            </div>
          )}
        </Show>
      )}
    </For>
  );
}

function MarkdownCode(props: {
  token: Tokens.Code;
  content: MarkdownContentProps;
  streaming: boolean;
  syncId?: string | undefined;
}) {
  const codePreviewKind = useCodePreviewKind();
  const language = createMemo(() => props.token.lang?.trim().split(/\s+/u)[0] ?? "");
  const wholeToken = (): Tokens.Code => {
    const whole = props.content.wholeBlock?.(props.token);
    return whole && tokenIs(whole, "code") ? whole : props.token;
  };
  const previewToken = createMemo(() => {
    if (!codePreviewKind(language())) return;
    const token = props.streaming ? props.token : wholeToken();
    return token === props.token || token.text.length <= WHOLE_PREVIEW_CHARACTERS ? token : undefined;
  });
  const block = createMemo((): MessageCodeBlock => {
    const [, ...name] = props.token.lang?.trim().split(/\s+/u) ?? [];
    const filename = name.join(" ");
    const { text } = previewToken() ?? props.token;
    return { type: "code", language: language(), code: text, ...(filename ? { filename } : {}) };
  });
  const statSource = createMemo(() => {
    if (!isDashboardStatsLanguage(language())) return "";
    const code = block().code;
    if (!props.streaming || code.endsWith("\n")) return code;
    const lastBreak = code.lastIndexOf("\n");
    return lastBreak < 0 ? "" : code.slice(0, lastBreak + 1);
  });
  const statTiles = createMemo(() => {
    const source = statSource();
    return source ? parsedChatStats(source, props.streaming) : [];
  });
  const copyText = () => untrack(() => wholeToken().text);
  const preview = createMemo(
    () => {
      const kind = codePreviewKind(language());
      const token = previewToken();
      return kind && token && { kind, source: props.streaming ? undefined : token.raw };
    },
    { equals: (previous, next) => previous?.kind === next?.kind && previous?.source === next?.source },
  );
  const streamedIn = createMemo((earlier: boolean | undefined) => earlier === true || props.streaming);
  let arrivalTaken = false;
  const takeArrival = () => {
    const first = !arrivalTaken && (props.content.arriving === true || streamedIn());
    arrivalTaken = true;
    return first;
  };
  return (
    <Switch
      fallback={
        <CodeBlock block={block()} copyText={copyText} streaming={props.streaming} document={props.content.document} />
      }
    >
      <Match when={props.content.excerpt}>
        <pre class="message-markdown-excerpt-code" dir="ltr">
          <code>{props.token.text}</code>
        </pre>
      </Match>
      <Match when={statTiles().length > 0}>
        <ChatStats tiles={statTiles()} onQuote={props.content.onQuote} />
      </Match>
      <Match when={props.content.math !== false && block().language.toLowerCase() === "math"}>
        <MathFormula tex={props.token.text} raw={props.token.raw} display block />
      </Match>
      <Match when={preview()} keyed>
        {({ kind }) => (
          <CodePreview
            block={block()}
            copyText={copyText}
            kind={kind}
            document={props.content.document}
            streaming={props.streaming}
            takeArrival={takeArrival}
            syncId={props.syncId}
            onQuote={props.content.onQuote}
            onOpenLink={props.content.onOpenLink}
            remoteContent={props.content.remoteContent}
          />
        )}
      </Match>
    </Switch>
  );
}

function MarkdownTextBlock(props: {
  type: Token["type"];
  token: Token;
  linkDefinitions: string;
  content: MarkdownContentProps;
  streaming?: boolean;
  streamingTailAfter?: number | undefined;
}) {
  switch (props.type) {
    case "heading": {
      const heading = () => (tokenIs(props.token, "heading") ? props.token : undefined);
      const level = () => headingLevel(heading()?.depth ?? 1);
      const tokens = () => heading()?.tokens ?? [];
      return (
        <Dynamic
          component={`h${level()}`}
          class="message-markdown-heading"
          data-level={level()}
          dir={proseDirection(tokens())}
        >
          <MarkdownInline
            tokens={tokens()}
            linkDefinitions={props.linkDefinitions}
            content={props.content}
            streaming={props.streaming}
            streamingTailAfter={tailInside(props.token, tokens(), props.streamingTailAfter)}
          />
        </Dynamic>
      );
    }
    case "paragraph": {
      const paragraph = () => (tokenIs(props.token, "paragraph") ? props.token : undefined);
      const tokens = () => paragraph()?.tokens ?? [];
      return (
        <p dir={proseDirection(tokens())}>
          <MarkdownInline
            tokens={tokens()}
            linkDefinitions={props.linkDefinitions}
            content={props.content}
            streaming={props.streaming}
            streamingTailAfter={tailInside(props.token, tokens(), props.streamingTailAfter)}
          />
        </p>
      );
    }
    case "blockMath": {
      const math = () => (tokenIs(props.token, "blockMath") ? props.token : undefined);
      return <MathFormula tex={math()?.text ?? ""} raw={props.token.raw} display block />;
    }
    case "hr":
      return <hr />;
    case "html":
      return (
        <span class="message-markdown-raw-html" dir="ltr">
          {props.token.raw}
        </span>
      );
    case "text": {
      const textToken = () => (tokenIs(props.token, "text") ? props.token : undefined);
      const tokens = () => textToken()?.tokens;
      return (
        <Show
          when={tokens()}
          fallback={
            <RichText
              body={textToken()?.text ?? props.token.raw}
              content={props.content}
              streaming={props.streaming}
              streamingTailAfter={props.streamingTailAfter}
            />
          }
        >
          {(inlineTokens) => (
            <MarkdownInline
              tokens={inlineTokens()}
              linkDefinitions={props.linkDefinitions}
              content={props.content}
              streaming={props.streaming}
              streamingTailAfter={tailInside(props.token, inlineTokens(), props.streamingTailAfter)}
            />
          )}
        </Show>
      );
    }
    default:
      return (
        <RichText
          body={props.token.raw}
          content={props.content}
          streaming={props.streaming}
          streamingTailAfter={props.streamingTailAfter}
        />
      );
  }
}

function MarkdownList(props: {
  token: Tokens.List;
  linkDefinitions: string;
  content: MarkdownContentProps;
  streaming?: boolean;
  streamingTailAfter?: number | undefined;
}) {
  const items = createMemo(() => props.token.items);
  const tailAfter = createTailOffsets(items, () =>
    streamingTailInside(props.token.raw, props.token.items, props.streamingTailAfter),
  );
  const listTag = () => (props.token.ordered ? "ol" : "ul");
  const listStart = () => (props.token.start === "" ? undefined : props.token.start);
  const markerWidth = () => {
    const start = listStart();
    return start === undefined ? undefined : `${String(start + items().length - 1).length}ch`;
  };
  const direction = createMemo(() => tokensDirection(items()));
  const listHoldsTable = createMemo(() => holdsTableAttribute(items().flatMap((item) => item.tokens)));
  return (
    <Dynamic
      component={listTag()}
      start={listStart()}
      style={{ "--message-list-marker-width": markerWidth() }}
      dir={direction()}
      data-holds-table={listHoldsTable()}
    >
      <For each={items()} keyed={false}>
        {(item, index) => {
          const children = createMemo(() => item().tokens.filter((child) => child.type !== "checkbox"));
          const hasTable = createMemo(() => holdsTableAttribute(children()));
          const streaming = () => props.streaming === true && index === items().length - 1;
          const blocks = () => (
            <MarkdownBlocks
              tokens={children()}
              linkDefinitions={props.linkDefinitions}
              content={props.content}
              streaming={streaming()}
              streamingTailAfter={tailInside(item(), children(), tailAfter()[index])}
            />
          );
          return (
            <li
              class={item().task ? "message-markdown-task" : undefined}
              dir={blockDirectionOverride(blocksProseText(children())) ?? "auto"}
              data-holds-table={hasTable()}
            >
              <Show when={item().task} fallback={blocks()}>
                <Checkbox
                  class="message-markdown-checkbox"
                  checked={item().checked === true}
                  disabled
                  aria-label={item().text}
                />
                <div class="message-markdown-task-body" data-holds-table={hasTable()}>
                  {blocks()}
                </div>
              </Show>
            </li>
          );
        }}
      </For>
    </Dynamic>
  );
}

function MarkdownTable(props: {
  token: Tokens.Table;
  linkDefinitions: string;
  content: MarkdownContentProps;
  streaming: boolean;
  agentReply?: boolean | undefined;
}) {
  const table = createMemo<Tokens.Table>((earlier) => ({
    ...props.token,
    header: keptCells(earlier?.header, props.token.header),
    rows: props.token.rows.map((row, index) => keptCells(earlier?.rows[index], row)),
  }));
  const headers = createMemo(() => table().header);
  const rows = createMemo(() => table().rows);
  const streamingCellIndex = createMemo(() =>
    props.streaming === true ? activeStreamingTableCellIndex(props.token) : -1,
  );
  const { t } = useText();
  const replyTable = createMemo(() => props.agentReply && headers().length > 1 && rows().length > 0);
  const comparison = createMemo(
    () =>
      replyTable() &&
      headers().length >= 3 &&
      rows().every((row) => row.slice(1).every((cell) => cell.text === "✓" || cell.text === "—")),
  );
  const wholeTable = () => {
    const whole = untrack(() => props.content.wholeBlock?.(props.token));
    return whole && whole !== props.token && tokenIs(whole, "table") ? whole : undefined;
  };
  const lineBreakContent = createMemo((): MarkdownContentProps => ({ ...props.content, lineBreakTags: true }));
  const renderCell = (cell: Tokens.TableCell) => (
    <MarkdownInline
      tokens={cell.tokens}
      linkDefinitions={props.linkDefinitions}
      content={props.content.fromAgent && tableCellLines(cell.text).length > 1 ? lineBreakContent() : props.content}
      streaming={cell === rows().at(-1)?.[streamingCellIndex()]}
    />
  );
  return (
    <Switch
      fallback={
        <ScrollEdges
          axis="x"
          class="message-table-frame message-markdown-table-frame"
          viewClass="message-markdown-table-scroll"
          label={t("chat.table.data")}
        >
          <table
            class="message-markdown-table"
            style={`--message-markdown-table-columns: ${headers().length}`}
            dir={cellsDirection([...headers(), ...rows().flat()])}
          >
            <TableRows table={table()} renderCell={renderCell} cellDirection={cellDirectionOverride} />
          </table>
        </ScrollEdges>
      }
    >
      <Match when={comparison()}>
        <ComparisonTable table={table()} renderCell={renderCell} />
      </Match>
      <Match when={replyTable()}>
        <DataTable table={table()} wholeTable={wholeTable} renderCell={renderCell} />
      </Match>
    </Switch>
  );
}

function sameTokenValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left === "number" && typeof right === "number") return left === right;
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!sameTokenValue(left[index], right[index])) return false;
    }
    return true;
  }
  if (!isDynamicRecord(left) || !isDynamicRecord(right)) return false;
  let leftCount = 0;
  for (const key of Object.keys(left)) {
    const value = left[key];
    if (value === undefined) continue;
    if (!Object.hasOwn(right, key) || !sameTokenValue(value, right[key])) return false;
    leftCount += 1;
  }
  let rightCount = 0;
  for (const key of Object.keys(right)) {
    if (right[key] !== undefined) rightCount += 1;
  }
  return leftCount === rightCount;
}

function keptCells(earlier: Tokens.TableCell[] | undefined, cells: Tokens.TableCell[]): Tokens.TableCell[] {
  if (!earlier) return cells;
  const next = cells.map((cell, index) => {
    const before = earlier[index];
    return before && before.text === cell.text && sameTokenValue(before, cell) ? before : cell;
  });
  return next.length === earlier.length && next.every((cell, index) => cell === earlier[index]) ? earlier : next;
}

function linkWebUrl(token: Tokens.Link, mailLinks: boolean): string | null {
  const mailAddress =
    mailLinks && /mailto:/iu.test(token.raw) && !isMaskedLinkTarget(token.href) ? mailLinkAddress(token.href) : null;
  return mailAddress ?? safeBrowserUrl(token.href);
}

interface RenderedInlineToken {
  token: Token;
  streaming: boolean;
  semanticTag: string | null;
  precedesSemanticTag: boolean;
  linkUrl: string | null;
}

function MarkdownInline(props: {
  tokens: Token[];
  linkDefinitions?: string | undefined;
  content: MarkdownContentProps;
  streaming?: boolean | undefined;
  streamingTailAfter?: number | undefined;
}) {
  const { t } = useText();
  const tokens = createMemo(() =>
    repairEscapedLocalFileLinkTokens(props.tokens, props.content.math === false ? markdownWithoutMath : markdown),
  );
  const tailAfter = createTailOffsets(tokens, () => props.streamingTailAfter);
  const streaming = createMemo(() => props.streaming === true);
  const mailLinks = createMemo(() => props.content.mailLinks === true);
  const renderedTokens = createMemo<{ linkDefinitions: string; items: RenderedInlineToken[] }>((previous) => {
    const values = tokens();
    const linkDefinitions = props.linkDefinitions ?? "";
    const earlierItems = previous && previous.linkDefinitions === linkDefinitions ? previous.items : [];
    const markerTokenIndexes = streaming() ? incompleteEmphasisMarkerTokenIndexes(values) : undefined;
    const mail = mailLinks();
    const items = values.map((token, index) => {
      const tokenStreaming = markerTokenIndexes?.has(index) ?? false;
      const semanticTag = index > 0 && textTokenEndsWithTagMarker(values[index - 1]) ? semanticChatTag(token) : null;
      const precedesSemanticTag = textTokenEndsWithTagMarker(token) && semanticChatTag(values[index + 1]) !== null;
      const linkUrl = tokenIs(token, "link") ? linkWebUrl(token, mail) : null;
      const earlier = earlierItems[index];
      if (
        earlier &&
        earlier.token.raw === token.raw &&
        earlier.token.type === token.type &&
        earlier.streaming === tokenStreaming &&
        earlier.semanticTag === semanticTag &&
        earlier.precedesSemanticTag === precedesSemanticTag &&
        earlier.linkUrl === linkUrl
      )
        return earlier;
      return { token, streaming: tokenStreaming, semanticTag, precedesSemanticTag, linkUrl };
    });
    return { linkDefinitions, items };
  });
  return (
    <For each={renderedTokens().items}>
      {(item, index) => {
        const token = item.token;
        const after = () => tailAfter()[index()];
        switch (token.type) {
          case "strong":
            if (!tokenIs(token, "strong")) return token.raw;
            return (
              <strong>
                <MarkdownInline
                  tokens={token.tokens}
                  linkDefinitions={props.linkDefinitions}
                  content={props.content}
                  streamingTailAfter={tailInside(token, token.tokens, after())}
                />
              </strong>
            );
          case "em":
            if (!tokenIs(token, "em")) return token.raw;
            return (
              <em>
                <MarkdownInline
                  tokens={token.tokens}
                  linkDefinitions={props.linkDefinitions}
                  content={props.content}
                  streamingTailAfter={tailInside(token, token.tokens, after())}
                />
              </em>
            );
          case "del":
            if (!tokenIs(token, "del")) return token.raw;
            return (
              <del>
                <MarkdownInline
                  tokens={token.tokens}
                  linkDefinitions={props.linkDefinitions}
                  content={props.content}
                  streamingTailAfter={tailInside(token, token.tokens, after())}
                />
              </del>
            );
          case "codespan": {
            if (!tokenIs(token, "codespan")) return token.raw;
            const link = () => {
              const file = mentionedFileTarget(token.text, props.content.fileDirectory);
              const open = file?.kind === "shared" ? props.content.onOpenSharedFile : props.content.onOpenWorkspaceFile;
              if (!file || !open) return <code dir="ltr">{token.text}</code>;
              return (
                <LocalFileLink
                  path={file.path}
                  label={token.text}
                  kind={file.kind}
                  onOpen={(path) => open(path, file.asWritten)}
                />
              );
            };
            return <>{link()}</>;
          }
          case "br":
            return <br />;
          case "inlineMath":
            if (!tokenIs(token, "inlineMath")) return token.raw;
            return <MathFormula tex={token.text} raw={token.raw} display={token.display} />;
          case "link": {
            if (!tokenIs(token, "link")) return token.raw;
            if (item.semanticTag) {
              return <RichText body={item.semanticTag} content={props.content} streamingTailAfter={after()} />;
            }
            const dashboardPageId = dashboardPageLinkId(token.href);
            if (dashboardPageId !== null) {
              return (
                <ReferenceChip
                  kind="dashboard"
                  name={markdownInlinePlainText(token.tokens) || token.text}
                  class="message-reference-chip"
                  icon={<LayoutDashboard />}
                  onClick={
                    props.content.onOpenTag ? () => props.content.onOpenTag?.("dashboard", dashboardPageId) : undefined
                  }
                />
              );
            }
            const action = dashboardPageActionId(token.href);
            if (action !== null) {
              const label = markdownInlinePlainText(token.tokens) || token.text;
              const state = () => props.content.actionState?.(action);
              const pressed = () => (props.content.actionState ? (state() === "chosen" ? "true" : "false") : undefined);
              return (
                <Show
                  when={props.content.onAction}
                  fallback={<RichText body={token.text} content={props.content} streamingTailAfter={after()} />}
                >
                  <Button
                    class="markdown-action"
                    variant={token.title === PRIMARY_ACTION_TITLE ? "default" : "outline"}
                    size="xs"
                    type="button"
                    aria-pressed={pressed()}
                    data-action-state={state()}
                    onClick={(event) => props.content.onAction?.(action, label, event.currentTarget)}
                  >
                    {label}
                  </Button>
                </Show>
              );
            }
            const url = item.linkUrl;
            const webLink = (address: string) => (
              <MessageLink
                url={address}
                title={token.title || linkTitle(token.text, address)}
                isolate={linkTitle(token.text, token.href) === undefined}
                favicon={props.content.linkFavicons !== false && props.content.remoteContent === true}
                onOpenLink={props.content.onOpenLink}
              >
                {token.text === token.href ? (
                  token.text
                ) : (
                  <MarkdownInline
                    tokens={token.tokens}
                    linkDefinitions={props.linkDefinitions}
                    content={{ ...props.content, onOpenImage: undefined }}
                    streamingTailAfter={tailInside(token, token.tokens, after())}
                  />
                )}
              </MessageLink>
            );
            const chatLink = parseChatLinkUrl(token.href);
            if (chatLink)
              return (
                <Show
                  when={props.content.chatLinkAgent?.(chatLink)}
                  fallback={
                    url ? (
                      webLink(url)
                    ) : (
                      <RichText body={token.text} content={props.content} streamingTailAfter={after()} />
                    )
                  }
                >
                  {(agent) => (
                    <ReferenceChip
                      kind={chatLink.threadId === null ? "agent" : "thread"}
                      name={
                        token.text === token.href ? agent().name : markdownInlinePlainText(token.tokens) || token.text
                      }
                      class="message-reference-chip message-agent-tag"
                      icon={<AgentAvatar agent={agent()} />}
                      onClick={() => props.content.onOpenLink(token.href)}
                    />
                  )}
                </Show>
              );
            if (url) return webLink(url);
            const written = writtenLinkTarget(token);
            const linked = withoutLinkFragment(written);
            const linkedAsWritten = linked === written ? undefined : written;
            const { shared, workspace } = linkFileTargets(linked);
            const label = markdownInlinePlainText(token.tokens) || token.text;
            const link = () => {
              const openShared = props.content.onOpenSharedFile;
              const openWorkspace = props.content.onOpenWorkspaceFile;
              if (shared && openShared)
                return (
                  <LocalFileLink
                    path={shared}
                    label={label}
                    kind="shared"
                    onOpen={(path) => openShared(path, linkedAsWritten)}
                  />
                );
              if (workspace && openWorkspace)
                return (
                  <LocalFileLink
                    path={workspace}
                    label={label}
                    kind="workspace"
                    onOpen={(path) => openWorkspace(path, linkedAsWritten)}
                  />
                );
              return <RichText body={token.text} content={props.content} streamingTailAfter={after()} />;
            };
            return <>{link()}</>;
          }
          case "image": {
            if (!tokenIs(token, "image")) return token.raw;
            const url = safeBrowserUrl(token.href);
            if (!url) {
              return <RichText body={token.text || token.raw} content={props.content} streamingTailAfter={after()} />;
            }
            return (
              <Show
                when={props.content.imagesAsLinks}
                fallback={
                  <RemoteMarkdownImage
                    url={url}
                    alt={token.text}
                    title={token.title ?? undefined}
                    onOpenImage={props.content.onOpenImage}
                    remoteContent={props.content.remoteContent}
                  />
                }
              >
                <MessageLink
                  url={url}
                  title={url}
                  favicon={props.content.linkFavicons !== false && props.content.remoteContent === true}
                  onOpenLink={props.content.onOpenLink}
                >
                  {token.text || t("chat.image.view")}
                </MessageLink>
              </Show>
            );
          }
          case "html":
            return <>{props.content.lineBreakTags && isLineBreakTag(token) ? <br /> : token.raw}</>;
          case "escape": {
            if (!tokenIs(token, "escape")) return token.raw;
            return <RichText body={token.text} content={props.content} streamingTailAfter={after()} />;
          }
          case "text": {
            if (!tokenIs(token, "text")) return token.raw;
            return token.tokens ? (
              <MarkdownInline
                tokens={token.tokens}
                linkDefinitions={props.linkDefinitions}
                content={props.content}
                streaming={item.streaming}
                streamingTailAfter={tailInside(token, token.tokens, after())}
              />
            ) : (
              <RichText
                body={item.precedesSemanticTag ? token.text.slice(0, -1) : token.text}
                content={props.content}
                streaming={item.streaming}
                streamingTailAfter={after()}
              />
            );
          }
          case "attachmentTag": {
            if (!tokenIs(token, "attachmentTag")) return token.raw;
            const body = () =>
              props.content.attachments?.some((attachment) => attachment.id === token.attachmentId)
                ? token.raw
                : token.text;
            return <RichText body={body()} content={props.content} streamingTailAfter={after()} />;
          }
          case "checkbox":
            return null;
          default:
            return <RichText body={token.raw} content={props.content} streamingTailAfter={after()} />;
        }
      }}
    </For>
  );
}

function tokensDirection(tokens: readonly Token[]): "ltr" | "rtl" | undefined {
  for (const token of tokens) {
    const direction = tokenDirection(token);
    if (direction) return direction;
  }
  return undefined;
}

function tokenDirection(token: Token): "ltr" | "rtl" | undefined {
  if (!isProseToken(token)) return undefined;
  if ((tokenIs(token, "paragraph") || tokenIs(token, "heading") || tokenIs(token, "text")) && token.tokens) {
    const override = blockDirectionOverride(proseText(token.tokens));
    if (override) return override;
  }
  if (tokenIs(token, "list")) return tokensDirection(token.items);
  if (tokenIs(token, "table")) return cellsDirection([...token.header, ...token.rows.flat()]);
  if ("tokens" in token && token.tokens) return tokensDirection(token.tokens);
  return "text" in token && typeof token.text === "string" ? textDirection(token.text) : undefined;
}

function isProseToken(token: Token): boolean {
  switch (token.type) {
    case "code":
    case "codespan":
    case "blockMath":
    case "inlineMath":
    case "html":
    case "image":
    case "checkbox":
      return false;
  }
  return !(tokenIs(token, "link") && linkTitle(token.text, token.href) === undefined);
}

function proseText(tokens: readonly Token[]): string {
  return tokens
    .map((token) => {
      if (token.type === "br") return "\n";
      if (!isProseToken(token)) return " ";
      if ("tokens" in token && token.tokens) return proseText(token.tokens);
      return "text" in token && typeof token.text === "string" ? token.text : " ";
    })
    .join("");
}

function blocksProseText(tokens: readonly Token[]): string {
  return tokens
    .filter((token) => tokenIs(token, "paragraph") || tokenIs(token, "text"))
    .map((token) => ("tokens" in token && token.tokens ? proseText(token.tokens) : token.raw))
    .join("\n");
}

function proseDirection(tokens: readonly Token[]): "rtl" | "auto" {
  return blockDirectionOverride(proseText(tokens)) ?? "auto";
}

function cellDirectionOverride(cell: Tokens.TableCell): "rtl" | undefined {
  return blockDirectionOverride(proseText(cell.tokens));
}

function cellsDirection(cells: readonly Tokens.TableCell[]): "ltr" | "rtl" | undefined {
  for (const cell of cells) {
    const direction = cellDirectionOverride(cell) ?? tokensDirection(cell.tokens);
    if (direction) return direction;
  }
  return undefined;
}

function textTokenEndsWithTagMarker(token: Token | undefined): boolean {
  return token !== undefined && tokenIs(token, "text") && !token.tokens && token.text.endsWith("@");
}

function semanticChatTag(token: Token | undefined): string | null {
  if (!token || !tokenIs(token, "link")) return null;
  const target = /^(agent|skill|mcp|quote|tab|thread)(?:\+uri)?:([^\r\n]+)$/u.exec(token.href);
  return target?.[2] ? `@${token.raw}` : null;
}

function RemoteMarkdownImage(props: {
  url: string;
  alt: string;
  title: string | undefined;
  onOpenImage: ((image: HTMLImageElement) => void) | undefined;
  remoteContent: boolean | undefined;
}) {
  const { t } = useText();
  const [loaded, setLoaded] = createSignal(false);
  return (
    <Show
      when={props.remoteContent !== true && !loaded()}
      fallback={<MarkdownImage url={props.url} alt={props.alt} title={props.title} onOpenImage={props.onOpenImage} />}
    >
      <span class="message-remote-picture">
        <ImageIcon class="message-remote-picture-icon" aria-hidden="true" />
        <span class="message-remote-picture-text">
          <strong class="message-remote-picture-name">{markdownImageName(props.alt, props.url)}</strong>
          <span class="message-remote-picture-note">
            {t("chat.remoteContent.pictureNotLoaded", { host: new URL(props.url).host })}
          </span>
        </span>
        <Button variant="outline" size="sm" type="button" onClick={() => setLoaded(true)}>
          {t("chat.remoteContent.loadPicture")}
        </Button>
      </span>
    </Show>
  );
}

function MarkdownImage(props: {
  url: string;
  alt: string;
  title: string | undefined;
  onOpenImage: ((image: HTMLImageElement) => void) | undefined;
}) {
  const { t } = useText();
  const [failedUrl, setFailedUrl] = createSignal<string>();
  const loadingUrl = () => (failedUrl() === props.url ? undefined : props.url);
  return (
    <Show
      when={loadingUrl()}
      keyed
      fallback={
        <span class="message-markdown-image-unavailable">
          {t("chat.image.unavailableNamed", { name: markdownImageName(props.alt, props.url) })}
        </span>
      }
    >
      {(url) => {
        const image = () => (
          <img
            class="message-markdown-image"
            src={url}
            alt={props.alt}
            title={props.title}
            loading="lazy"
            decoding="async"
            referrerpolicy="no-referrer"
            onError={() => setFailedUrl(url)}
          />
        );
        return (
          <Show when={props.onOpenImage} fallback={image()}>
            {(onOpenImage) => (
              <Button
                variant="ghost"
                type="button"
                class="message-markdown-image-button"
                aria-label={t("chat.image.preview", { name: markdownImageName(props.alt, url) })}
                data-cuelume-tap="open"
                onClick={(event) => {
                  const picture = event.currentTarget.querySelector("img");
                  if (picture) onOpenImage()(picture);
                }}
              >
                {image()}
              </Button>
            )}
          </Show>
        );
      }}
    </Show>
  );
}

function RichText(props: {
  body: string;
  content: MarkdownContentProps;
  streaming?: boolean | undefined;
  streamingTailAfter?: number | undefined;
}) {
  const trail = useStreamingReveal();
  const body = () => (props.streaming ? hideIncompleteEmphasisMarker(props.body) : props.body);
  const tailAfter = () => props.streamingTailAfter ?? 0;
  const mode = createMemo<"plain" | "tail" | "rich">(() => {
    const text = body();
    if (!isPlainRichText(text, props.content.agents, props.content.attachments, props.content.citations)) {
      return "rich";
    }
    const after = props.streamingTailAfter;
    if (after !== undefined && after < streamingTrailReach(trail?.() ?? [])) return "tail";
    return "plain";
  });
  return (
    <Switch fallback={body()}>
      <Match when={mode() === "rich"}>
        <RichMessageText
          {...props.content}
          body={body()}
          showCitationFooter={false}
          streamingTailAfter={props.streamingTailAfter}
        />
      </Match>
      <Match when={mode() === "tail"}>
        <StreamingTailText body={body()} after={tailAfter()} />
      </Match>
    </Switch>
  );
}

function hideIncompleteEmphasisMarker(body: string): string {
  if (!body.includes("*") && !body.includes("_")) return body;
  const characters = [...body];
  const markers = incompleteEmphasisMarkers(characters);
  for (const marker of markers.reverse()) characters.splice(marker.index, marker.length);
  return characters.join("");
}

function incompleteEmphasisMarkerTokenIndexes(tokens: Token[]): Set<number> {
  const characters: string[] = [];
  const owners: number[] = [];
  for (const [tokenIndex, token] of tokens.entries()) {
    for (const character of [...token.raw]) {
      characters.push(character);
      owners.push(token.type === "text" ? tokenIndex : -1);
    }
  }
  const markers = incompleteEmphasisMarkers(
    characters,
    (start, end) => owners[start] !== -1 && owners[start] === owners[end - 1],
  );
  return new Set(
    markers
      .map((marker) => owners[marker.index])
      .filter((owner): owner is number => owner !== undefined && owner !== -1),
  );
}

function incompleteEmphasisMarkers(
  characters: string[],
  eligible: (start: number, end: number) => boolean = () => true,
): Array<{ index: number; length: number }> {
  const markers: Array<{ index: number; length: number }> = [];
  for (let index = 0; index < characters.length; ) {
    const delimiter = characters[index];
    if (delimiter !== "*" && delimiter !== "_") {
      index += 1;
      continue;
    }
    let runEnd = index + 1;
    while (characters[runEnd] === delimiter) runEnd += 1;
    const previous = characters[index - 1];
    const next = characters[runEnd];
    if (eligible(index, runEnd) && canOpenEmphasisDelimiter(delimiter, previous, next)) {
      markers.push({ index, length: runEnd - index });
    }
    index = runEnd;
  }
  return markers;
}

function canOpenEmphasisDelimiter(delimiter: "*" | "_", previous: string | undefined, next: string | undefined) {
  if (next === undefined) {
    return previous === undefined || isMarkdownWhitespace(previous) || isMarkdownPunctuation(previous);
  }
  return (
    isLeftFlankingMarkdownDelimiter(previous, next) &&
    (delimiter === "*" ||
      !isRightFlankingMarkdownDelimiter(previous, next) ||
      (previous !== undefined && isMarkdownPunctuation(previous)))
  );
}

function isLeftFlankingMarkdownDelimiter(previous: string | undefined, next: string | undefined): boolean {
  return (
    next !== undefined &&
    !isMarkdownWhitespace(next) &&
    (!isMarkdownPunctuation(next) ||
      previous === undefined ||
      isMarkdownWhitespace(previous) ||
      isMarkdownPunctuation(previous))
  );
}

function isRightFlankingMarkdownDelimiter(previous: string | undefined, next: string | undefined): boolean {
  return (
    previous !== undefined &&
    !isMarkdownWhitespace(previous) &&
    (!isMarkdownPunctuation(previous) ||
      next === undefined ||
      isMarkdownWhitespace(next) ||
      isMarkdownPunctuation(next))
  );
}

function isMarkdownWhitespace(value: string): boolean {
  return /\s/u.test(value);
}

function isMarkdownPunctuation(value: string): boolean {
  return /[\p{P}\p{S}]/u.test(value);
}

function lastRenderableTokenIndex(tokens: Token[]): number {
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    if (tokens[index]?.type !== "space" && tokens[index]?.type !== "def") return index;
  }
  return -1;
}

function activeStreamingBlockTokenIndex(tokens: Token[]): number {
  const index = lastRenderableTokenIndex(tokens);
  if (index === -1 || index !== tokens.length - 1) return -1;
  const token = tokens[index];
  if (!token || (tokenIs(token, "heading") && token.raw.includes("\n"))) return -1;
  return index;
}

function activeStreamingTableCellIndex(token: Tokens.Table): number {
  const row = token.rows.at(-1);
  if (!row || /\n[\t ]*$/u.test(token.raw)) return -1;
  const sourceRow = token.raw.split("\n").at(-1)?.trimEnd();
  if (!sourceRow) return -1;

  const finalCharacterIndex = sourceRow.length - 1;
  if (sourceRow[finalCharacterIndex] === "|" && !isEscapedMarkdownCharacter(sourceRow, finalCharacterIndex)) {
    return -1;
  }

  let sourceIndex = sourceRow.search(/\S/u);
  if (sourceIndex === -1) return -1;
  if (sourceRow[sourceIndex] === "|") sourceIndex += 1;

  let cellIndex = 0;
  for (; sourceIndex < sourceRow.length; sourceIndex += 1) {
    if (sourceRow[sourceIndex] === "|" && !isEscapedMarkdownCharacter(sourceRow, sourceIndex)) cellIndex += 1;
  }
  return cellIndex < row.length ? cellIndex : -1;
}

function holdsTable(tokens: readonly Token[]): boolean {
  return tokens.some(
    (token) =>
      tokenIs(token, "table") ||
      (tokenIs(token, "blockquote") && holdsTable(token.tokens)) ||
      (tokenIs(token, "list") && token.items.some((item) => holdsTable(item.tokens))),
  );
}

function holdsTableAttribute(tokens: readonly Token[]): "" | undefined {
  return holdsTable(tokens) ? "" : undefined;
}

function containerClosesFinalNestedTable(token: Tokens.Blockquote | Tokens.List): boolean {
  if (!/\n[\t ]*$/u.test(token.raw)) return false;
  return finalNestedBlockToken(token) === "table";
}

function finalNestedBlockToken(token: Tokens.Blockquote | Tokens.List): Token["type"] | undefined {
  if (tokenIs(token, "list")) {
    const item = token.items.at(-1);
    if (!item) return token.type;
    return finalNestedTokenType(item.tokens);
  }
  return finalNestedTokenType(token.tokens);
}

function finalNestedTokenType(tokens: Token[]): Token["type"] | undefined {
  const index = lastRenderableTokenIndex(tokens);
  const token = tokens[index];
  if (!token) return undefined;
  if (tokenIs(token, "blockquote") || tokenIs(token, "list")) return finalNestedBlockToken(token);
  return token.type;
}

function isEscapedMarkdownCharacter(value: string, index: number): boolean {
  let slashCount = 0;
  for (let slashIndex = index - 1; slashIndex >= 0 && value[slashIndex] === "\\"; slashIndex -= 1) {
    slashCount += 1;
  }
  return slashCount % 2 === 1;
}

export function markdownDirection(body: string): "ltr" | "rtl" | undefined {
  const tokens = lexInlineTokens(body);
  return blockDirectionOverride(proseText(tokens)) ?? tokensDirection(tokens);
}

export function markdownPlainText(body: string): string {
  return markdownInlinePlainText(lexInlineTokens(body));
}

function markdownInlinePlainText(tokens: Token[]): string {
  return tokens
    .map((token) => {
      if (tokenIs(token, "strong")) return markdownInlinePlainText(token.tokens);
      if (tokenIs(token, "em")) return markdownInlinePlainText(token.tokens);
      if (tokenIs(token, "del")) return markdownInlinePlainText(token.tokens);
      if (tokenIs(token, "link")) return markdownInlinePlainText(token.tokens);
      if (tokenIs(token, "text")) return token.tokens ? markdownInlinePlainText(token.tokens) : token.text;
      if (tokenIs(token, "codespan") || tokenIs(token, "escape") || tokenIs(token, "image")) return token.text;
      if (tokenIs(token, "inlineMath")) return token.raw;
      if (tokenIs(token, "attachmentTag")) return token.text;
      if (token.type === "br") return "\n";
      return token.raw;
    })
    .join("");
}

function LocalFileLink(props: {
  path: string;
  label: string;
  kind: "shared" | "workspace";
  onOpen: (path: string) => void;
}) {
  const { t } = useText();
  const folder = props.kind === "workspace" && /[/\\]$/u.test(props.path);
  const name = fileReferenceName(folder ? props.path.replace(/[/\\]+$/u, "") : props.path);
  const label = () => {
    if (props.kind === "shared") return t("chat.file.openShared", { name });
    return folder ? t("chat.file.openWorkspaceFolder", { name }) : t("chat.file.openWorkspace", { name });
  };
  return (
    <Button
      variant="ghost"
      type="button"
      class="message-file-reference"
      data-file-tone={fileReferenceTone(name)}
      data-file-path={props.path}
      data-file-kind={props.kind}
      aria-label={label()}
      title={props.path}
      data-cuelume-tap="open"
      onClick={() => props.onOpen(props.path)}
    >
      <AttachmentReferenceVisual name={name} />
      <InlineFileNameText name={props.label || name} />
    </Button>
  );
}

function sharedFileTarget(value: string): string | null {
  const path = value.trim();
  if (!path || /[\0\r\n]/u.test(path) || isMaskedLinkTarget(path)) return null;
  const normalized = path.replaceAll("\\", "/");
  return normalized.startsWith("~/OpenBot/Shared/") ||
    normalized.startsWith("OpenBot/Shared/") ||
    normalized.includes("/OpenBot/Shared/")
    ? path
    : null;
}

function repairEscapedLocalFileLinkTokens(tokens: Token[], parser: Marked): Token[] {
  const raw = tokens.map((token) => token.raw).join("");
  if (!raw.includes("\\(<")) return tokens;
  const result: Token[] = [];
  let candidates: Token[] = [];
  const openHtmlElements: string[] = [];
  const flushCandidates = () => {
    if (candidates.length === 0) return;
    const source = candidates.map((token) => token.raw).join("");
    const maskedSource = candidates.map(maskProtectedMarkdownToken).join("");
    const repaired = normalizeEscapedLocalFileLinkCandidate(source, maskedSource);
    result.push(...(repaired === source ? candidates : lexInlineTokens(repaired, parser)));
    candidates = [];
  };
  for (const token of tokens) {
    if (token.type === "html") {
      flushCandidates();
      result.push(token);
      updateOpenHtmlElements(openHtmlElements, token.raw);
      continue;
    }
    if (openHtmlElements.length > 0) {
      flushCandidates();
      result.push(token);
      continue;
    }
    candidates.push(token);
  }
  flushCandidates();
  return result;
}

function maskProtectedMarkdownToken(token: Token): string {
  if (token.type === "html" || tokenIs(token, "codespan") || tokenIs(token, "inlineMath")) {
    return " ".repeat(token.raw.length);
  }
  const children =
    tokenIs(token, "strong") ||
    tokenIs(token, "em") ||
    tokenIs(token, "del") ||
    tokenIs(token, "link") ||
    tokenIs(token, "text")
      ? token.tokens
      : undefined;
  if (!children?.length) return token.raw;

  let masked = token.raw;
  let searchStart = 0;
  for (const child of children) {
    const childStart = token.raw.indexOf(child.raw, searchStart);
    if (childStart < 0) continue;
    const protectedChild = maskProtectedMarkdownToken(child);
    masked = `${masked.slice(0, childStart)}${protectedChild}${masked.slice(childStart + child.raw.length)}`;
    searchStart = childStart + child.raw.length;
  }
  return masked;
}

function updateOpenHtmlElements(elements: string[], raw: string): void {
  if (/^\s*<(?:!--|!|\?)/u.test(raw)) return;
  for (const match of raw.matchAll(/<\s*(\/?)\s*([A-Za-z][\w:-]*)\b[^>]*>/gu)) {
    const name = (match[2] ?? "").toLowerCase();
    if (!name) continue;
    if (match[1]) {
      const openingIndex = elements.lastIndexOf(name);
      if (openingIndex >= 0) elements.splice(openingIndex);
      continue;
    }
    if (!match[0].endsWith("/>") && !VOID_HTML_ELEMENTS.has(name)) elements.push(name);
  }
}

function normalizeEscapedLocalFileLinkCandidate(value: string, maskedValue: string): string {
  const pattern = /(?<!!)(\[[^\]\r\n]+\])\\\(<([^<>\r\n]+)>(\\?\))/gu;
  let result = "";
  let cursor = 0;
  for (const match of maskedValue.matchAll(pattern)) {
    const start = match.index;
    const labelLength = match[1]?.length ?? 0;
    const targetLength = match[2]?.length ?? 0;
    const targetStart = start + labelLength + 3;
    const target = value.slice(targetStart, targetStart + targetLength);
    if (!localFileTarget(target)) continue;
    const label = value.slice(start, start + labelLength);
    result += `${value.slice(cursor, start)}${label}(<${target}>)`;
    cursor = start + match[0].length;
  }
  return cursor === 0 ? value : result + value.slice(cursor);
}

function localFileTarget(value: string): string | null {
  const path = value.trim();
  if (path.startsWith("//")) return null;
  const workspace = workspaceFileTarget(path);
  if (!workspace) return null;
  const shared = sharedFileTarget(path);
  if (shared) return shared;
  return /^(?:~[/\\]|[/\\]|[A-Za-z]:[/\\])/u.test(path) || isFileReference(path) ? workspace : null;
}

function sandboxFilePath(value: string): string | null {
  const path = /^sandbox:((?:[/\\]?[A-Za-z]:[/\\]|\/).*)$/iu.exec(value.trim())?.[1];
  if (!path || /^[/\\]{2}|[\0\r\n]/u.test(decodeURIComponentSafely(path))) return null;
  return /^[/\\][A-Za-z]:[/\\]/u.test(path) ? path.slice(1) : path;
}

function workspaceFileTarget(value: string): string | null {
  const path = value.trim();
  if (!path || /[\0\r\n]/u.test(path) || path.startsWith("#") || isMaskedLinkTarget(path)) return null;
  if (/^[A-Za-z]:[/\\]/u.test(path)) return path;
  if (/^[A-Za-z][A-Za-z\d+.-]*:/u.test(path)) return null;
  return path;
}

const DIRECTORY_CODE_HINT = /[/\\][\s>]*`/u;
const blockDirectoryContexts = new WeakMap<Token, Map<string, FileDirectoryContext> | null>();

function tokenFileDirectories(token: Token): Map<string, FileDirectoryContext> | null {
  const known = blockDirectoryContexts.get(token);
  if (known !== undefined) return known;
  if (!DIRECTORY_CODE_HINT.test(token.raw)) {
    blockDirectoryContexts.set(token, null);
    return null;
  }
  const contexts = new Map<string, FileDirectoryContext>();
  void markdown.walkTokens([token], (candidate) => {
    if (!tokenIs(candidate, "codespan") || !/[/\\]$/u.test(candidate.text)) return;
    const path = candidate.text.trim();
    const shared = sharedFileTarget(`${path}file`);
    const workspace = workspaceFileTarget(`${path}file`);
    if (shared) contexts.set(path, { path, kind: "shared" });
    else if (workspace) contexts.set(path, { path, kind: "workspace" });
  });
  const result = contexts.size > 0 ? contexts : null;
  blockDirectoryContexts.set(token, result);
  return result;
}

function sameFileDirectories(
  left: Map<number, FileDirectoryContext> | undefined,
  right: Map<number, FileDirectoryContext> | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.size !== right.size) return false;
  for (const [index, entry] of left) {
    const other = right.get(index);
    if (!other || other.path !== entry.path || other.kind !== entry.kind) return false;
  }
  return true;
}

function replyFileDirectories(tokens: Token[]) {
  const directories = new Map<number, FileDirectoryContext>();
  let start = 0;
  for (let end = 0; end <= tokens.length; end += 1) {
    const token = tokens[end];
    if (token && token.type !== "code" && token.type !== "table") continue;
    const directory = messageFileDirectory(tokens, start, end);
    if (directory) {
      for (let index = start; index < end; index += 1) directories.set(index, directory);
    }
    start = end + 1;
  }
  return directories.size > 0 ? directories : undefined;
}

function messageFileDirectory(tokens: Token[], start = 0, end = tokens.length): FileDirectoryContext | null {
  let found: FileDirectoryContext | null = null;
  for (let index = start; index < end; index += 1) {
    const token = tokens[index];
    if (!token) continue;
    const contexts = tokenFileDirectories(token);
    if (!contexts) continue;
    for (const context of contexts.values()) {
      if (!found) {
        found = context;
        continue;
      }
      if (found.path !== context.path) return null;
      found = context;
    }
  }
  return found;
}

const ABSOLUTE_PATH = /^(?:~[/\\]|[/\\]|[A-Za-z]:[/\\])/u;

function absoluteFilePath(path: string): boolean {
  if (!ABSOLUTE_PATH.test(path) || /^[/\\]{2}/u.test(path) || /[\0\r\n]/u.test(path)) return false;
  if (!/^[^.].*\.[\p{L}\p{N}_-]*\p{L}[\p{L}\p{N}_-]*$/u.test(fileReferenceName(path))) return false;
  if (!/\s/u.test(path)) return true;
  return !/\s-+\p{L}/u.test(path) && !/[/\\]s?bin[/\\]/u.test(path.split(/\s/u)[0] ?? "");
}

function mentionedFileTarget(
  value: string,
  directory: FileDirectoryContext | null,
): (FileDirectoryContext & { asWritten?: string }) | null {
  const path = value.trim();
  if (isMaskedLinkTarget(path) || (!isFileReference(path) && !absoluteFilePath(path))) return null;
  const shared = sharedFileTarget(path);
  if (shared) return { path: shared, kind: "shared" };
  if (ABSOLUTE_PATH.test(path)) {
    const workspace = workspaceFileTarget(path);
    return workspace ? { path: workspace, kind: "workspace" } : null;
  }
  if (!directory) return { path, kind: "workspace" };
  const separator = directory.path.includes("\\") && !directory.path.includes("/") ? "\\" : "/";
  return {
    path: `${directory.path.replace(/[/\\]+$/u, "")}${separator}${path}`,
    kind: directory.kind,
    asWritten: path,
  };
}

const IMAGE_FILE_PATTERN = /\.(?:avif|gif|jpe?g|png|svg|webp)$/iu;
const IMAGE_FILE_LIMIT = INPUT_LIMITS.attachments;

export type MessageImageFile = FileDirectoryContext;
export type MessageFileTarget = MessageImageFile & { asWritten?: string };

function bodyFileTargets(body: string, files: Map<string, MessageFileTarget>, includeTables: boolean) {
  if (!body.includes("`") && !body.includes("[")) return;
  const tokens = lexBlockTokens(body, replyMarkdown);
  const directories = replyFileDirectories(tokens);
  for (const [index, block] of tokens.entries()) {
    if (block.type === "code" || (block.type === "table" && !includeTables)) continue;
    const directory = directories?.get(index) ?? null;
    void markdown.walkTokens([block], (token) => {
      const file = tokenIs(token, "codespan")
        ? mentionedFileTarget(token.text, directory)
        : tokenIs(token, "link")
          ? linkFileTarget(writtenLinkTarget(token))
          : null;
      if (file) files.set(`${file.kind}:${file.path}`, file);
    });
  }
}

export function messageFileTargets(blocks: readonly string[]): MessageFileTarget[] {
  const files = new Map<string, MessageFileTarget>();
  for (const body of blocks) bodyFileTargets(body, files, true);
  return [...files.values()];
}

export function messageImageFiles(body: string): MessageImageFile[] {
  const files = new Map<string, MessageFileTarget>();
  bodyFileTargets(body, files, false);
  return [...files.values()]
    .filter((file) => IMAGE_FILE_PATTERN.test(fileReferenceName(file.path)))
    .map((file) => ({ path: file.path, kind: file.kind }))
    .slice(0, IMAGE_FILE_LIMIT);
}

export interface MessageCodeTarget {
  code: string;
  language: string;
}

export function messageCodeTargets(blocks: readonly string[]): MessageCodeTarget[] {
  const targets: MessageCodeTarget[] = [];
  for (const body of blocks) {
    void markdown.walkTokens(lexBlockTokens(body), (token) => {
      if (!tokenIs(token, "code")) return;
      const language = token.lang?.trim().split(/\s+/u)[0] ?? "";
      if (language.toLowerCase() === "math") return;
      const code = token.text.replace(/\n+$/u, "");
      if (code.trim()) targets.push({ code, language });
    });
  }
  return targets;
}

const MARKDOWN_ESCAPABLE = /[!-/:-@[-`{-~]/u;
const WINDOWS_ABSOLUTE_PATH = /^(?:[A-Za-z]:[/\\]|\\\\)/u;

function writtenLinkTarget(token: { raw: string; href: string }): string {
  const { raw, href } = token;
  for (const match of raw.matchAll(/\]\(\s*<?/gu)) {
    const start = match.index + match[0].length;
    let index = start;
    let parsed = 0;
    while (parsed < href.length && index < raw.length) {
      const escaped = raw[index] === "\\" && MARKDOWN_ESCAPABLE.test(raw[index + 1] ?? "");
      if ((escaped ? raw[index + 1] : raw[index]) !== href[parsed]) break;
      index += escaped ? 2 : 1;
      parsed += 1;
    }
    const written = raw.slice(start, index);
    if (parsed !== href.length || !WINDOWS_ABSOLUTE_PATH.test(written)) continue;
    return written.slice(2).includes("\\\\") ? href : written;
  }
  return href;
}

function withoutLinkFragment(href: string): string {
  const fragment = href.indexOf("#");
  if (fragment <= 0 || /[./\\]/u.test(href.slice(fragment + 1))) return href;
  return href.slice(0, fragment);
}

function linkFileTargets(href: string): { shared: string | null; workspace: string | null } {
  const localPath = /^\s*sandbox:/iu.test(href) ? sandboxFilePath(href) : (fileUrlPath(href) ?? href);
  if (localPath === null) return { shared: null, workspace: null };
  return {
    shared: sharedFileTarget(decodeURIComponentSafely(localPath)),
    workspace: workspaceFileTarget(localPath),
  };
}

function linkFileTarget(href: string): FileDirectoryContext | null {
  if (safeBrowserUrl(href)) return null;
  const { shared, workspace } = linkFileTargets(href);
  if (shared) return { path: shared, kind: "shared" };
  return workspace ? { path: workspace, kind: "workspace" } : null;
}
