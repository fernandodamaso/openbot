import { fileReferenceBadge, fileReferenceName, fileReferenceTone } from "@openbot/brand/file-reference";
import {
  type ChatChartSpec,
  chatChartHeading,
  chatChartSource,
  parseComparableTableNumber,
  parseInlineSparkline,
} from "@openbot/contracts/chat-chart";
import { chatMathStart } from "@openbot/contracts/chat-math";
import type { MathToken } from "@openbot/contracts/chat-math-marked";
import { isChatPageToken, splitChatPages } from "@openbot/contracts/chat-page-links";
import { chatPreviewKind } from "@openbot/contracts/chat-preview";
import { chatTagReferences } from "@openbot/contracts/chat-tag-references";
import {
  type DashboardStatTile,
  dashboardPageActionId,
  dashboardPageLinkId,
  isDashboardStatsLanguage,
  parseDashboardStats,
  parseStreamingDashboardStats,
} from "@openbot/contracts/ipc";
import {
  isWordStarEmphasis,
  markdownInlinePlainText,
  markdownInlineTokensText,
} from "@openbot/contracts/markdown-preview-text";
import { isLineBreakTag, tableCellLines } from "@openbot/contracts/markdown-tables";
import type { MobileTranslate } from "@openbot/i18n/mobile";
import * as Linking from "expo-linking";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import type { Token, Tokens } from "marked";
import { Fragment, memo, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  type ColorValue,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";
import Animated, { useAnimatedRef } from "react-native-reanimated";
import { useCSSVariable } from "uniwind";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { ChatLinkIcon } from "@/features/chat/components/chat-link-icon";
import { ChatHorizontalScrollView, ChatNoHoldAreaContext } from "@/features/chat/components/chat-swipe-gesture";
import {
  StreamingBlock,
  StreamingTailText,
  StreamRevealProvider,
} from "@/features/chat/components/streaming-tail-text";
import { decodeHtmlEntities } from "@/features/chat/model/html-entities";
import { openEmailLink } from "@/features/links/model/open-email-link";
import { PLAIN_BUBBLE_SHARE } from "@/features/settings/model/message-color";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { ChartView } from "@/shared/components/chart-view";
import { useFontScale } from "@/shared/lib/font-scale";
import { graphemeCount, graphemes } from "@/shared/lib/graphemes";
import { haptics } from "@/shared/lib/haptics";
import { useLoopingMotionPreference } from "@/shared/lib/motion";
import { hasComplexScript, hasTallScript, withoutLineHeight } from "@/shared/lib/tall-script";
import { currentText, useText } from "@/shared/lib/text";
import {
  CODE_LAYOUT_STYLE,
  CODE_TEXT_STYLE,
  type DirectionMark,
  directionMark,
  layoutDirection,
  type TextDirection,
  textDirection,
  textDirectionStyle,
} from "@/shared/lib/text-direction";
import { Blocks, Check, Copy, FileText, Globe, LayoutDashboard, Maximize2, Sparkles } from "@/shared/ui/icons";
import type { BubbleTone } from "../model/bubble-tone";
import {
  chatChartReferenceToken,
  chatChartTable,
  chatChartTableTokens,
  closedChatChart,
  isClosedCodeFence,
  streamingChatChart,
} from "../model/chat-chart-table";
import {
  clearParsedChatMarkdownCache,
  parseFinishedChatMarkdown,
  parseInlineChatMarkdown,
  parseStreamingChatMarkdown,
} from "../model/chat-markdown-parser";
import { plainMentionParts } from "../model/chat-mentions";
import { storeCodePreview } from "../model/code-preview-store";
import { FILE_TONE_COLORS } from "../model/file-tone-colors";
import { isMessageFileLink, isMessageFileReference, messageLinkFilePath, webLink } from "../model/message-file-target";
import { createReplyReveal, finishedReplyReveal, receivedTable, staticReplyReveal } from "../model/reply-reveal";
import { tableCsv } from "../model/table-copy";
import { useSolidChatFill } from "./chat-bubble-fill";
import { ChatCodeBlock } from "./chat-code-block";
import { ChatCodePreview } from "./chat-code-preview";
import { useDashboardPageLink, useMarkdownActions } from "./chat-dashboard-links";
import { useOpenMessageFile } from "./chat-file-actions";
import { ChatMath } from "./chat-math";
import { useOpenTaggedTab } from "./chat-tag-actions";
import { CHAT_CODE_STYLES, CHAT_HEADING_RAMP, CHAT_TEXT_STYLES, type ChatTextType } from "./chat-text-styles";
import { MarkdownActionButton } from "./markdown-action-button";
import { copyToClipboard } from "./use-copy-message";
import { useHistoryShown } from "./use-history-shown";
import { usePreviewReady } from "./use-list-settled";
import { type ReplyPlayback, useReplyPlayback } from "./use-reply-playback";

interface MarkdownTokenByType {
  paragraph: Tokens.Paragraph;
  heading: Tokens.Heading;
  blockquote: Tokens.Blockquote;
  list: Tokens.List;
  code: Tokens.Code;
  table: Tokens.Table;
  text: Tokens.Text;
  escape: Tokens.Escape;
  strong: Tokens.Strong;
  em: Tokens.Em;
  del: Tokens.Del;
  codespan: Tokens.Codespan;
  link: Tokens.Link;
  image: Tokens.Image;
  blockMath: MathToken;
  inlineMath: MathToken;
}

const NO_BREAK_SPACE = "\u00a0";

function tokenIs<K extends keyof MarkdownTokenByType>(token: Token, type: K): token is MarkdownTokenByType[K] {
  return token.type === type;
}

interface TextPresentation {
  selectable: boolean;
  type: ChatTextType;
  style: TextStyle;
  paddedStyle: TextStyle;
  codeColor: ColorValue;
  animateTail: boolean;
  streaming: boolean;
  finished: boolean;
  agentReply: boolean;
  lineBreakTags: boolean;
  agents: readonly MobileAgent[];
  mentionOffset: number;
  fontScale: number;
  t: MobileTranslate;
  linkFavicons: boolean;
  remoteContent: boolean;
  direction: TextDirection;
  tone: BubbleTone | undefined;
  chipBackground: string;
  outside: boolean;
  tableFrame: ((card: ReactNode) => ReactNode) | undefined;
  align: "start" | "end";
  literalWordStars: boolean;
  math: boolean;
  tallScript: boolean;
  linkLabel: boolean;
  codeAsText: boolean;
}

function withTallScript(presentation: TextPresentation, source: string): TextPresentation {
  const tallScript = hasTallScript(source);
  const codeAsText = tallScript || hasComplexScript(source);
  return tallScript === presentation.tallScript && codeAsText === presentation.codeAsText
    ? presentation
    : { ...presentation, tallScript, codeAsText };
}

function blockTextStyle(type: ChatTextType, presentation: TextPresentation): TextStyle {
  return presentation.tallScript ? withoutLineHeight(CHAT_TEXT_STYLES[type]) : CHAT_TEXT_STYLES[type];
}

function blockDirectionStyle(source: string, presentation: TextPresentation): TextStyle {
  return textDirectionStyle(textDirection(source, presentation.direction), presentation.direction);
}

function blockDirectionMark(source: string, presentation: TextPresentation): DirectionMark {
  return directionMark(source, textDirection(source, presentation.direction));
}

function cellAlignment(
  align: "left" | "center" | "right" | null | undefined,
  table: TextDirection,
): TextStyle["textAlign"] {
  if (align === "center") return "center";
  if (!align) return "left";
  return (align === "left") === (table === "ltr") ? "left" : "right";
}

function withDirection(presentation: TextPresentation, direction: TextDirection): TextPresentation {
  return direction === presentation.direction ? presentation : { ...presentation, direction };
}

function textSize(presentation: TextPresentation): number {
  return CHAT_TEXT_STYLES[presentation.type].fontSize * presentation.fontScale;
}

function paddedTextStyle(style: TextStyle, mentionOffset: number): TextStyle {
  return { ...style, paddingBottom: mentionOffset, overflow: "visible" };
}

function withPresentationStyle(presentation: TextPresentation, style: TextStyle): TextPresentation {
  return { ...presentation, style, paddedStyle: paddedTextStyle(style, presentation.mentionOffset) };
}

function tokensNeedPadding(tokens: readonly Token[], agents: readonly MobileAgent[], math: boolean): boolean {
  for (const token of tokens) {
    if (
      token.type === "agentMention" ||
      token.type === "skillMention" ||
      token.type === "tabMention" ||
      token.type === "codespan" ||
      (math && token.type === "inlineMath")
    ) {
      return true;
    }
    if (tokenIs(token, "text")) {
      if (token.tokens) {
        if (tokensNeedPadding(token.tokens, agents, math)) return true;
      } else if (agents.length > 0 && token.text.includes("@")) {
        if (plainMentionParts(decodeHtmlEntities(token.text), agents).some((part) => part.agent)) return true;
      }
    } else if (tokenIs(token, "strong") || tokenIs(token, "em") || tokenIs(token, "del")) {
      if (tokensNeedPadding(token.tokens, agents, math)) return true;
    } else if (tokenIs(token, "link")) {
      if (tokensNeedPadding(token.tokens, NO_AGENTS, math)) return true;
    }
  }
  return false;
}

function sourceNeedsPadding(source: string, presentation: TextPresentation): boolean {
  const hasMention =
    source.includes("@") &&
    (chatTagReferences(source).some(
      (reference) =>
        reference.kind === "agent" ||
        reference.kind === "skill" ||
        reference.kind === "mcp" ||
        reference.kind === "tab",
    ) ||
      (presentation.agents.length > 0 && plainMentionParts(source, presentation.agents).some((part) => part.agent)));
  return hasMention || source.includes("`") || (presentation.math && chatMathStart(source) !== undefined);
}

function textContainerStyle(source: string, presentation: TextPresentation, tokens?: readonly Token[]): TextStyle {
  const padded =
    tokens !== undefined
      ? tokensNeedPadding(tokens, presentation.agents, presentation.math)
      : sourceNeedsPadding(source, presentation);
  return padded ? presentation.paddedStyle : presentation.style;
}

function codeChipLineHeight(presentation: TextPresentation): number {
  return Math.round(CHAT_CODE_STYLES[presentation.type === "body-sm" ? "small" : "body"].fontSize * 1.2);
}

function codeChipHeight(presentation: TextPresentation): number {
  return codeChipLineHeight(presentation) + 2;
}

function inlineChipStyle(presentation: TextPresentation, height: number, inRow: boolean): ViewStyle | undefined {
  if (inRow) return undefined;
  return {
    transform: [
      { translateY: (height / 2 - CHAT_TEXT_STYLES[presentation.type].fontSize * 0.45) * presentation.fontScale },
    ],
  };
}

const WORD_JOINER = "\u2060";
const LEFT_TO_RIGHT_ISOLATE = "\u2066";
const POP_DIRECTIONAL_ISOLATE = "\u2069";

const CHILD_GROUP_SIZE = 32;

function childGroups<T>(values: T[]): T[][] {
  const groups: T[][] = [];
  for (let start = 0; start < values.length; start += CHILD_GROUP_SIZE)
    groups.push(values.slice(start, start + CHILD_GROUP_SIZE));
  return groups;
}

function sourceEntries<T>(values: T[], source: (value: T) => string) {
  let offset = 0;
  return values.map((value) => {
    const entry = { value, offset };
    offset += source(value).length + 1;
    return entry;
  });
}

function CodeFileReference({
  text,
  presentation,
  inRow,
}: {
  text: string;
  presentation: TextPresentation;
  inRow: boolean;
}) {
  const label = text.trim();
  const open = useOpenMessageFile()?.code(text) ?? null;
  return (
    <FileReference
      name={fileReferenceName(label)}
      label={label}
      open={open}
      presentation={presentation}
      inRow={inRow}
    />
  );
}

function LinkFileReference({
  href,
  token,
  presentation,
  inRow = false,
}: {
  href: string;
  token: Tokens.Link | Tokens.Image;
  presentation: TextPresentation;
  inRow?: boolean;
}) {
  const actions = useOpenMessageFile();
  const image = tokenIs(token, "image");
  const open = (image ? actions?.image(href) : actions?.link(href)) ?? null;
  if (!open) {
    const text = image
      ? decodeHtmlEntities(token.text) || presentation.t("mobile.chat.markdown.image")
      : inline(token.tokens, { ...presentation, agents: [], linkLabel: true });
    return inRow ? (
      <Text
        selectable={presentation.selectable}
        style={[blockTextStyle(presentation.type, presentation), presentation.style]}
      >
        {text}
      </Text>
    ) : (
      text
    );
  }
  const name = fileReferenceName(messageLinkFilePath(href));
  const label = decodeHtmlEntities(markdownInlinePlainText(token.text)) || (image ? name : token.href);
  return <FileReference name={name} label={label} open={open} presentation={presentation} inRow={inRow} />;
}

function FileReference({
  name,
  label,
  open,
  presentation,
  inRow,
}: {
  name: string;
  label: string;
  open: (() => void) | null;
  presentation: TextPresentation;
  inRow: boolean;
}) {
  const [color, soft] = useCSSVariable(FILE_TONE_COLORS[fileReferenceTone(name)]);
  const small = presentation.type === "body-sm";
  const Chip = open ? Pressable : View;
  const control = open
    ? {
        accessibilityRole: "button" as const,
        accessibilityLabel: presentation.t("mobile.chat.markdown.openFile", { name }),
        onPress: open,
      }
    : null;
  if (Platform.OS === "android") {
    return (
      <>
        <Chip
          collapsable={false}
          className="pl-0.5 pr-1"
          style={{ transform: [{ translateY: presentation.mentionOffset }] }}
          accessible={false}
          {...(control ? { onPress: control.onPress } : null)}
        >
          <FileBadge name={name} color={String(color)} soft={String(soft)} />
        </Chip>
        <Text style={{ color: String(color), fontWeight: "600", ...(small ? { fontSize: 12 } : null) }} {...control}>
          {`${WORD_JOINER}${label}`}
        </Text>
      </>
    );
  }
  return (
    <Chip
      collapsable={false}
      className="max-w-full shrink flex-row items-center gap-1 self-start px-0.5"
      style={inlineChipStyle(presentation, small ? 16 : CHAT_TEXT_STYLES[presentation.type].lineHeight, inRow)}
      {...control}
    >
      <FileBadge name={name} color={String(color)} soft={String(soft)} />
      <Text
        selectable={presentation.selectable}
        numberOfLines={1}
        style={[
          CHAT_TEXT_STYLES[presentation.type],
          small ? { fontSize: 12, lineHeight: 16 } : null,
          presentation.style,
          { flexShrink: 1, color: String(color), fontWeight: "600" },
        ]}
      >
        {label}
      </Text>
    </Chip>
  );
}

function FileBadge({ name, color, soft }: { name: string; color: string; soft: string }) {
  const badge = fileReferenceBadge(name);
  return (
    <View className="h-4 min-w-4 items-center justify-center rounded px-0.5" style={{ backgroundColor: soft }}>
      {badge ? (
        <Text style={[CHAT_TEXT_STYLES["body-sm"], { color, fontSize: 8, lineHeight: 10, fontWeight: "800" }]}>
          {badge}
        </Text>
      ) : (
        <FileText size={11} color={color} />
      )}
    </View>
  );
}

const CODE_PIECE_MAX_LENGTH = 12;

function codePieces(text: string): string[] {
  return (text.match(/[^\s\-/._]*(?:[\s\-/._]+|$)/gu) ?? []).flatMap((piece) => {
    if (!piece) return [];
    if (piece.length <= CODE_PIECE_MAX_LENGTH) return [piece];
    const characters = graphemes(piece);
    if (!characters.length) return [];
    const chunks: string[] = [];
    for (let index = 0; index < characters.length; index += CODE_PIECE_MAX_LENGTH) {
      chunks.push(characters.slice(index, index + CODE_PIECE_MAX_LENGTH).join(""));
    }
    return chunks;
  });
}

function CodeHighlight({ text, presentation }: { text: string; presentation: TextPresentation }) {
  const control = useCSSVariable("--openbot-bg-control");
  return (
    <Text
      style={[
        presentation.style,
        withoutLineHeight(CHAT_CODE_STYLES[presentation.type === "body-sm" ? "small" : "body"]),
        {
          color: presentation.codeColor,
          backgroundColor: presentation.tone?.panel ?? (control === undefined ? undefined : String(control)),
        },
      ]}
    >
      {LEFT_TO_RIGHT_ISOLATE}
      {directionMark(text, "ltr")}
      {text}
      {POP_DIRECTIONAL_ISOLATE}
    </Text>
  );
}

function CodeSpan({ text, presentation, row }: { text: string; presentation: TextPresentation; row?: TextDirection }) {
  const inRow = row !== undefined;
  if (isMessageFileReference(text)) return <CodeFileReference text={text} presentation={presentation} inRow={inRow} />;
  if (presentation.codeAsText && !inRow) return <CodeHighlight text={text} presentation={presentation} />;
  const pieces = codePieces(text);
  const chipStyle = inlineChipStyle(presentation, codeChipHeight(presentation), inRow);
  const chips = sourceEntries(pieces, (piece) => piece).map(({ value: piece, offset }, index) => (
    <View
      key={offset}
      collapsable={false}
      className={`max-w-full self-start py-px ${presentation.tone ? "" : "bg-control"} ${index === 0 ? "rounded-l-xl pl-1" : ""} ${index === pieces.length - 1 ? "rounded-r-xl pr-1" : ""}`}
      style={[chipStyle, presentation.tone ? { backgroundColor: presentation.tone.panel } : undefined]}
    >
      <Text
        selectable={presentation.selectable}
        numberOfLines={1}
        style={[
          presentation.style,
          CHAT_CODE_STYLES[presentation.type === "body-sm" ? "small" : "body"],
          CODE_TEXT_STYLE,
          { color: presentation.codeColor, lineHeight: codeChipLineHeight(presentation) },
        ]}
      >
        {directionMark(piece, "ltr")}
        {piece}
      </Text>
    </View>
  ));
  if (!inRow) {
    return (
      <>
        {LEFT_TO_RIGHT_ISOLATE}
        {chips}
        {POP_DIRECTIONAL_ISOLATE}
      </>
    );
  }
  if (row === "rtl") {
    return (
      <View className="min-w-0 max-w-full flex-row flex-wrap items-center gap-y-1" style={CODE_LAYOUT_STYLE}>
        {chips}
      </View>
    );
  }
  return chips;
}

function mentionChip(presentation: TextPresentation) {
  const size = CHAT_TEXT_STYLES[presentation.type].fontSize - 1;
  const lineHeight = Math.round(size * 1.25);
  const padding = 1;
  const below = (lineHeight + padding * 2) / 2 - CHAT_TEXT_STYLES[presentation.type].fontSize * 0.45;
  return {
    label: [CHAT_TEXT_STYLES[presentation.type], presentation.style, { fontSize: size, lineHeight, flexShrink: 1 }],
    mark: (size + 1) * presentation.fontScale,
    className: "max-w-full flex-row items-center gap-1 rounded-full pr-1.5 pl-1",
    style: {
      paddingVertical: padding * presentation.fontScale,
      transform: [{ translateY: below * presentation.fontScale }],
      borderCurve: "circular" as const,
      backgroundColor: presentation.chipBackground,
    },
  };
}

function AgentMention({ agent, presentation }: { agent: MobileAgent; presentation: TextPresentation }) {
  const chip = mentionChip(presentation);
  return (
    <View collapsable={false} className={chip.className} style={chip.style}>
      <BloubAvatarThumbnail
        agentId={agent.id}
        serverId={agent.serverId}
        hue={agent.avatarHue}
        color={agent.avatarColor}
        seed={agent.avatarSeed}
        size={chip.mark}
      />
      <Text numberOfLines={1} style={chip.label}>
        {agent.name}
      </Text>
    </View>
  );
}

function SkillMention({ name, app, presentation }: { name: string; app: boolean; presentation: TextPresentation }) {
  const Mark = app ? Blocks : Sparkles;
  const chip = mentionChip(presentation);
  return (
    <View collapsable={false} className={chip.className} style={chip.style}>
      <Mark
        color={presentation.style.color === undefined ? undefined : String(presentation.style.color)}
        size={chip.mark - 2 * presentation.fontScale}
      />
      <Text numberOfLines={1} style={chip.label}>
        {name}
      </Text>
    </View>
  );
}

function DashboardPageLink({
  pageId,
  name,
  presentation,
}: {
  pageId: string;
  name: string;
  presentation: TextPresentation;
}) {
  const openPage = useDashboardPageLink();
  const chip = mentionChip(presentation);
  if (!openPage) return name;
  return (
    <Pressable
      collapsable={false}
      className={chip.className}
      style={chip.style}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={`${presentation.t("dashboard.tabs.open")}: ${name}`}
      onPress={() => openPage(pageId)}
    >
      <LayoutDashboard
        color={presentation.style.color === undefined ? undefined : String(presentation.style.color)}
        size={chip.mark - 2 * presentation.fontScale}
      />
      <Text numberOfLines={1} style={chip.label}>
        {name}
      </Text>
    </Pressable>
  );
}

function MarkdownAction({
  action,
  label,
  presentation,
}: {
  action: string;
  label: string;
  presentation: TextPresentation;
}) {
  const actions = useMarkdownActions();
  const [chosenBackground, chosenText] = useThemeColor(["foreground", "background"]);
  const chip = mentionChip(presentation);
  if (!actions || actions.disabled) return label;
  const state = actions.state(action);
  const chosen = state === "chosen";
  return (
    <Pressable
      collapsable={false}
      className="max-w-full flex-row items-center rounded-full"
      style={[
        chip.style,
        { paddingHorizontal: 8 * presentation.fontScale, opacity: state === "other" ? 0.5 : 1 },
        chosen ? { backgroundColor: String(chosenBackground) } : null,
      ]}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityState={{ selected: chosen }}
      accessibilityLabel={label}
      onPress={() => actions.choose(action, label)}
    >
      <Text style={[chip.label, chosen ? { color: chosenText } : null]}>{label}</Text>
    </Pressable>
  );
}

interface LinkAction {
  action: string;
  label: string;
}

interface ActionLine {
  tokens: Token[];
  actions: LinkAction[];
}

function linkAction(token: Token): LinkAction | null {
  if (!tokenIs(token, "link")) return null;
  const action = dashboardPageActionId(token.href);
  return action ? { action, label: decodeHtmlEntities(markdownInlinePlainText(token.text)) } : null;
}

function lineActions(tokens: readonly Token[]): LinkAction[] {
  const filled = tokens.filter((token) => token.raw.trim() !== "");
  const actions = filled.flatMap((token) => linkAction(token) ?? []);
  return actions.length === filled.length ? actions : [];
}

function actionLines(tokens: readonly Token[]): ActionLine[] {
  const lines: Token[][] = [[]];
  for (const token of tokens) {
    if (token.type === "br") lines.push([]);
    else lines.at(-1)?.push(token);
  }
  const blocks: ActionLine[] = [];
  for (const line of lines) {
    const actions = lineActions(line);
    const last = blocks.at(-1);
    if (actions.length === 0 && last?.actions.length === 0) {
      last.tokens.push({ type: "br", raw: "\n" }, ...line);
    } else {
      blocks.push({ tokens: line, actions });
    }
  }
  return blocks.filter((block) => markdownRaw(block.tokens).trim() !== "");
}

function MarkdownActionLines({
  token,
  tokens,
  presentation,
  inList,
}: {
  token: Tokens.Paragraph | Tokens.Text;
  tokens: Token[];
  presentation: TextPresentation;
  inList: boolean;
}) {
  const actions = useMarkdownActions();
  if (!actions || actions.disabled) return textParagraph(token, presentation, inList);
  return (
    <View className="min-w-0 gap-2">
      {sourceEntries(actionLines(tokens), (line) => markdownRaw(line.tokens)).map(({ value: line, offset }) => {
        if (line.actions.length === 0) {
          const raw = markdownRaw(line.tokens);
          return (
            <Fragment key={offset}>
              {textParagraph({ ...token, raw, text: raw, tokens: line.tokens }, presentation, inList)}
            </Fragment>
          );
        }
        const labels = line.actions.map(({ label }) => label).join(" ");
        return (
          <View
            key={offset}
            className="flex-row flex-wrap gap-2"
            style={{ direction: textDirection(labels, presentation.direction) }}
          >
            {sourceEntries(line.actions, ({ action }) => action).map(({ value: { action, label }, offset: place }) => (
              <MarkdownActionButton
                key={place}
                label={label}
                state={actions.state(action)}
                onPress={() => actions.choose(action, label)}
              />
            ))}
          </View>
        );
      })}
    </View>
  );
}

function markdownRaw(tokens: readonly Token[]): string {
  return tokens.map((token) => token.raw).join("");
}

function TabMention({ id, name, presentation }: { id: string; name: string; presentation: TextPresentation }) {
  const openTab = useOpenTaggedTab();
  const chip = mentionChip(presentation);
  const content = (
    <>
      <Globe
        color={presentation.style.color === undefined ? undefined : String(presentation.style.color)}
        size={chip.mark - 2 * presentation.fontScale}
      />
      <Text numberOfLines={1} style={chip.label}>
        {name}
      </Text>
    </>
  );
  const { className } = chip;
  if (!openTab)
    return (
      <View collapsable={false} className={className} style={chip.style}>
        {content}
      </View>
    );
  return (
    <Pressable
      collapsable={false}
      className={className}
      style={chip.style}
      accessibilityRole="button"
      accessibilityLabel={presentation.t("mobile.chat.markdown.openBrowserTab", { name })}
      onPress={() => openTab(id)}
    >
      {content}
    </Pressable>
  );
}

export function openMessageLink(url: string): void {
  void haptics.impact("soft");
  openLinkUrl(url);
}

export function openLinkUrl(url: string): void {
  if (openEmailLink(url)) return;
  void Linking.openURL(url).catch((error: unknown) => {
    const { t } = currentText();
    showFailureAlert(
      error,
      "browser",
      t("mobile.chat.markdown.linkFailedTitle"),
      t("mobile.chat.markdown.linkFailedMessage"),
    );
  });
}

const WORD_STAR: Tokens.Text = { type: "text", raw: "*", text: "*", escaped: false };

function withLiteralWordStars(tokens: Token[]): Token[] {
  return tokens.flatMap((token, index) =>
    tokenIs(token, "em") && isWordStarEmphasis(token, tokens[index - 1]?.raw ?? "", tokens[index + 1]?.raw ?? "")
      ? [WORD_STAR, ...token.tokens, WORD_STAR]
      : [token],
  );
}

function shownTokens(tokens: Token[], presentation: TextPresentation): Token[] {
  return presentation.literalWordStars ? withLiteralWordStars(tokens) : tokens;
}

function inline(tokens: Token[], presentation: TextPresentation): ReactNode {
  const shown = shownTokens(tokens, presentation);
  return sourceEntries(shown, (token) => token.raw).map(({ value: token, offset }) => {
    if (token.type === "agentMention") {
      const reference = chatTagReferences(token.raw)[0];
      const agent = presentation.agents.find((candidate) => candidate.id === reference?.id);
      if (!agent) return <Text key={offset} style={presentation.style}>{`@${reference?.name ?? "Agent"}`}</Text>;
      return <AgentMention key={offset} agent={agent} presentation={presentation} />;
    }
    if (token.type === "skillMention") {
      const reference = chatTagReferences(token.raw)[0];
      return (
        <SkillMention
          key={offset}
          name={reference?.name ?? ""}
          app={reference?.kind === "mcp"}
          presentation={presentation}
        />
      );
    }
    if (token.type === "tabMention") {
      const reference = chatTagReferences(token.raw)[0];
      return (
        <TabMention key={offset} id={reference?.id ?? ""} name={reference?.name ?? ""} presentation={presentation} />
      );
    }
    if (token.type === "br" || (presentation.lineBreakTags && isLineBreakTag(token))) return "\n";
    if (token.type === "checkbox") return null;
    if (tokenIs(token, "inlineMath")) {
      return (
        <ChatMath
          key={offset}
          tex={token.text}
          display={token.display}
          block={false}
          textSize={textSize(presentation)}
          color={presentation.style.color}
          fallback={<CodeSpan text={token.raw} presentation={presentation} />}
        />
      );
    }
    if (tokenIs(token, "text")) {
      if (token.tokens) return inline(token.tokens, presentation);
      const text = decodeHtmlEntities(token.text);
      if (!presentation.animateTail && !text.includes("@")) return text;
      return (
        <Fragment key={offset}>
          {sourceEntries(plainMentionParts(text, presentation.agents), (part) => part.text).map(
            ({ value: part, offset: partOffset }) =>
              part.agent ? (
                <AgentMention key={partOffset} agent={part.agent} presentation={presentation} />
              ) : presentation.animateTail ? (
                <StreamingTailText
                  key={partOffset}
                  body={part.text}
                  enabled
                  type={presentation.type}
                  style={
                    presentation.tallScript ? { ...presentation.style, lineHeight: undefined } : presentation.style
                  }
                />
              ) : (
                part.text
              ),
          )}
        </Fragment>
      );
    }
    if (tokenIs(token, "escape")) return token.text;
    if (tokenIs(token, "codespan")) {
      return <CodeSpan key={offset} text={token.text} presentation={presentation} />;
    }
    if (tokenIs(token, "strong") || tokenIs(token, "em") || tokenIs(token, "del")) {
      const style: TextStyle = {
        ...presentation.style,
        ...(token.type === "strong"
          ? { fontWeight: "700" }
          : token.type === "em"
            ? { fontStyle: "italic" }
            : { textDecorationLine: "line-through" }),
      };
      return (
        <Text key={offset} style={style}>
          {inline(token.tokens, { ...presentation, style })}
        </Text>
      );
    }
    if (tokenIs(token, "link") || tokenIs(token, "image")) {
      const url = webLink(token.href);
      const pageId = tokenIs(token, "link") ? dashboardPageLinkId(token.href) : null;
      const action = tokenIs(token, "link") ? dashboardPageActionId(token.href) : null;
      const plainLabel = pageId || action ? decodeHtmlEntities(markdownInlinePlainText(token.text)) : "";
      if (pageId)
        return <DashboardPageLink key={offset} pageId={pageId} name={plainLabel} presentation={presentation} />;
      if (action) return <MarkdownAction key={offset} action={action} label={plainLabel} presentation={presentation} />;
      const label = tokenIs(token, "image")
        ? decodeHtmlEntities(token.text) || presentation.t("mobile.chat.markdown.image")
        : inline(token.tokens, { ...presentation, agents: [], linkLabel: true });
      if (!url) {
        if (isFileLink(token) && !(presentation.linkLabel && tokenIs(token, "image")))
          return <LinkFileReference key={offset} href={token.href} token={token} presentation={presentation} />;
        return <Fragment key={offset}>{label}</Fragment>;
      }
      const open = () => openMessageLink(url);
      return (
        <Text key={offset} style={presentation.style} accessibilityRole="link" accessibilityHint={url} onPress={open}>
          {tokenIs(token, "link") && Platform.OS !== "android" ? (
            <>
              <ChatLinkIcon
                url={url}
                favicon={presentation.linkFavicons}
                color={presentation.style.color}
                compact={presentation.type === "body-sm"}
              />
              {NO_BREAK_SPACE}
            </>
          ) : null}
          <Text style={{ ...presentation.style, textDecorationLine: "underline" }} onPress={open}>
            {label}
          </Text>
        </Text>
      );
    }
    return token.raw;
  });
}

function isFileLink(token: Token): token is Tokens.Link | Tokens.Image {
  return (tokenIs(token, "link") || tokenIs(token, "image")) && isMessageFileLink(token.href);
}

function ListParagraph({ tokens, presentation }: { tokens: Token[]; presentation: TextPresentation }) {
  let run: Token[] = [];
  let line: Token[][] = [run];
  const lines: Token[][][] = [line];
  for (const token of shownTokens(tokens, presentation)) {
    if (token.type === "checkbox") continue;
    if (token.type === "br") {
      run = [];
      line = [run];
      lines.push(line);
    } else if (tokenIs(token, "codespan") || isFileLink(token)) {
      run = [];
      line.push([token], run);
    } else if (tokenIs(token, "text") && !token.tokens) {
      for (const word of token.text.split(/(?<=\s)/u)) {
        if (run.length) {
          run = [];
          line.push(run);
        }
        run.push({ type: "text", raw: word, text: word, escaped: false });
      }
      run = [];
      line.push(run);
    } else {
      run.push(token);
    }
  }
  const source = (run: Token[]) => run.map((token) => token.raw).join("");
  const direction = textDirection(source(tokens), presentation.direction);
  return (
    <View className="min-w-0 gap-1" style={{ direction }}>
      {sourceEntries(lines, (line) => line.map(source).join("")).map(({ value: line, offset: lineOffset }) => (
        <View key={lineOffset} className="min-w-0 flex-row flex-wrap items-center gap-y-1">
          {sourceEntries(line, source).map(({ value: run, offset }) => {
            const [token] = run;
            if (!token) return null;
            if (tokenIs(token, "codespan")) {
              return <CodeSpan key={offset} text={token.text} presentation={presentation} row={direction} />;
            }
            if (isFileLink(token)) {
              return (
                <LinkFileReference key={offset} href={token.href} token={token} presentation={presentation} inRow />
              );
            }
            return (
              <Text
                key={offset}
                selectable={presentation.selectable}
                style={[
                  blockTextStyle(presentation.type, presentation),
                  textContainerStyle(source(run), presentation, run),
                  textDirectionStyle(direction, direction),
                  { maxWidth: "100%" },
                ]}
              >
                {inline(run, presentation)}
              </Text>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const TABLE_COLUMN_MIN_WIDTH = 56;
const TABLE_COLUMN_MAX_WIDTH = 240;
const TABLE_CELL_PADDING = 24;
const TABLE_CHARACTER_WIDTH = 0.55;
const TABLE_WORD_CAPITAL_WIDTH = 0.9;
const TABLE_WORD_LETTER_WIDTH = 0.7;
const TABLE_WORD_CAPITAL = /\p{Lu}/u;
const TABLE_WORD_BREAK = /(?:[^\S  ]|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}])+/u;
const TABLE_INSET = 3;
const CHAT_CHART_HEIGHT = 240;

function withAlpha(color: string, alpha: string): string {
  return /^#[0-9a-f]{6}$/iu.test(color) ? `${color}${alpha}` : color;
}

function tableWordEms(word: string) {
  let total = 0;
  for (const letter of graphemes(word)) {
    total += TABLE_WORD_CAPITAL.test(letter) ? TABLE_WORD_CAPITAL_WIDTH : TABLE_WORD_LETTER_WIDTH;
  }
  return total;
}

interface TableCellMetrics {
  plainLineMax: number;
  breakLineMax: number;
  longestWordEms: number;
}

const tableCellMetricsCache = new WeakMap<Tokens.TableCell, TableCellMetrics>();

function tableCellMetrics(cell: Tokens.TableCell | undefined): TableCellMetrics {
  if (!cell) return { plainLineMax: 0, breakLineMax: 0, longestWordEms: 0 };
  const cached = tableCellMetricsCache.get(cell);
  if (cached) return cached;
  const plainLineMax = graphemeCount(decodeHtmlEntities(cell.text));
  const lines = tableCellLines(cell.text);
  let breakLineMax = 0;
  for (const line of lines) {
    const length = graphemeCount(decodeHtmlEntities(line));
    if (length > breakLineMax) breakLineMax = length;
  }
  const shown = decodeHtmlEntities(markdownInlineTokensText(cell.tokens));
  let longestWordEms = 0;
  for (const word of shown.split(TABLE_WORD_BREAK)) {
    const ems = tableWordEms(word);
    if (ems > longestWordEms) longestWordEms = ems;
  }
  const metrics = { plainLineMax, breakLineMax, longestWordEms };
  tableCellMetricsCache.set(cell, metrics);
  return metrics;
}

function useTableCardColor(presentation: TextPresentation): string {
  const [textColor = "", control = ""] = useCSSVariable(["--openbot-text-primary", "--openbot-bg-control"]).map(
    (value) => (value === undefined ? "" : String(value)),
  );
  const { tone } = presentation;
  const solidCard = useSolidChatFill(PLAIN_BUBBLE_SHARE);
  if (!presentation.outside) return tone?.panel ?? withAlpha(textColor, "0f");
  return tone ? "transparent" : (solidCard ?? withAlpha(control, "99"));
}

interface TableSort {
  column: number;
  direction: "asc" | "desc";
}

function SparklineCell({ values, width }: { values: readonly number[]; width: number }) {
  const goodColor = useThemeColor("success");
  const badColor = useThemeColor("danger");
  const accentColor = useThemeColor("accent");
  const first = values[0] ?? 0;
  const last = values.at(-1) ?? 0;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const color = last > first ? goodColor : last < first ? badColor : accentColor;
  const bars = sourceEntries([...values], (point) => String(point));
  return (
    <View className="px-3 py-3" style={{ width, justifyContent: "center" }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 20 }}>
        {bars.map(({ value: point, offset }) => (
          <View
            key={offset}
            style={{
              flex: 1,
              height: Math.max(3, Math.round(((point - min) / span) * 16) + 3),
              borderRadius: 2,
              backgroundColor: color,
              opacity: offset === bars.at(-1)?.offset ? 1 : 0.55,
            }}
          />
        ))}
      </View>
    </View>
  );
}

interface TableCellsProps {
  cells: Tokens.TableCell[];
  widths: readonly number[];
  grow: number;
  direction: TextDirection;
  presentation: TextPresentation;
}

const TableCells = memo(function TableCells({
  cells,
  header = false,
  sort = null,
  onSort,
  widths,
  grow,
  direction,
  presentation,
}: TableCellsProps & { header?: boolean; sort?: TableSort | null; onSort?: (column: number) => void }) {
  return sourceEntries(cells, (item) => item.text).map(({ value: item, offset }, column) => {
    const width = (widths[column] ?? TABLE_COLUMN_MIN_WIDTH) * grow;
    const spark = header ? null : parseInlineSparkline(item.text);
    if (spark) return <SparklineCell key={offset} values={spark.values} width={width} />;
    const cellText = {
      ...withTallScript(presentation, item.text),
      lineBreakTags: presentation.agentReply && tableCellLines(item.text).length > 1,
    };
    const sortMark = sort?.column === column ? (sort.direction === "asc" ? " ↑" : " ↓") : "";
    const content = (
      <Text
        selectable={presentation.selectable && !header}
        style={[
          blockTextStyle(presentation.type, cellText),
          textContainerStyle(item.text, presentation, item.tokens),
          {
            writingDirection: textDirection(item.text, direction),
            textAlign: cellAlignment(item.align, direction),
          },
          { fontWeight: header ? "500" : "400" },
        ]}
      >
        {blockDirectionMark(item.text, presentation)}
        {inline(item.tokens, cellText)}
        {sortMark}
      </Text>
    );
    if (onSort)
      return (
        <Pressable
          key={offset}
          accessibilityRole="button"
          className="px-3 py-2"
          style={{ width }}
          onPress={() => onSort(column)}
        >
          {content}
        </Pressable>
      );
    return (
      <View key={offset} className={header ? "px-3 py-2" : "px-3 py-3"} style={{ width }}>
        {content}
      </View>
    );
  });
});

const TableRow = memo(function TableRow({
  last,
  lineColor,
  ...cells
}: TableCellsProps & { last: boolean; lineColor: string | undefined }) {
  return (
    <View className="flex-row" style={{ borderBottomWidth: last ? 0 : 1, borderColor: lineColor }}>
      <TableCells {...cells} />
    </View>
  );
});

function MarkdownTable({
  token,
  presentation,
  copyActions = true,
}: {
  token: Tokens.Table;
  presentation: TextPresentation;
  copyActions?: boolean;
}) {
  const [canvas, headerText, text] = useCSSVariable([
    "--openbot-bg-native-canvas",
    "--openbot-data-table-header-text",
    "--openbot-data-table-text",
  ]).map((value) => (value === undefined ? "" : String(value)));
  const [sort, setSort] = useState<TableSort | null>(null);
  const { tone } = presentation;
  const card = useTableCardColor(presentation);
  const rowsBackground = tone?.deep ?? canvas;
  const rowLine = tone?.line ?? card;
  const [frameWidth, setFrameWidth] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const letterSize = CHAT_TEXT_STYLES[presentation.type].fontSize * presentation.fontScale;
  const characterWidth = letterSize * TABLE_CHARACTER_WIDTH;
  const sizing = receivedTable(token);
  const { agentReply } = presentation;
  const sortedRows = useMemo(() => {
    if (!sort) return token.rows;
    const factor = sort.direction === "asc" ? 1 : -1;
    return [...token.rows].sort((left, right) => {
      const leftText = markdownInlinePlainText(left[sort.column]?.text ?? "");
      const rightText = markdownInlinePlainText(right[sort.column]?.text ?? "");
      const leftNum = parseComparableTableNumber(leftText);
      const rightNum = parseComparableTableNumber(rightText);
      if (leftNum !== null && rightNum !== null) return (leftNum - rightNum) * factor;
      return leftText.localeCompare(rightText, undefined, { numeric: true, sensitivity: "base" }) * factor;
    });
  }, [token.rows, sort]);
  const toggleSort = (column: number) => {
    setSort((current) => {
      if (!current || current.column !== column) return { column, direction: "asc" };
      if (current.direction === "asc") return { column, direction: "desc" };
      return null;
    });
  };
  const contentWidths = useMemo(
    () =>
      sizing.header.map((_, column) => {
        let longest = 0;
        let longestWordEms = 0;
        for (let rowIndex = -1; rowIndex < sizing.rows.length; rowIndex += 1) {
          const metrics = tableCellMetrics(rowIndex < 0 ? sizing.header[column] : sizing.rows[rowIndex]?.[column]);
          const lineMax = agentReply ? metrics.breakLineMax : metrics.plainLineMax;
          if (lineMax > longest) longest = lineMax;
          if (metrics.longestWordEms > longestWordEms) longestWordEms = metrics.longestWordEms;
        }
        return Math.min(
          TABLE_COLUMN_MAX_WIDTH,
          Math.max(
            TABLE_COLUMN_MIN_WIDTH,
            longest * characterWidth + TABLE_CELL_PADDING,
            longestWordEms * letterSize + TABLE_CELL_PADDING,
          ),
        );
      }),
    [sizing, agentReply, characterWidth, letterSize],
  );
  const widthsKey = contentWidths.join();
  const widths = useMemo(() => widthsKey.split(",").map(Number), [widthsKey]);
  const contentTotal = contentWidths.reduce((total, width) => total + width, 0);
  const grow = Math.max(1, (frameWidth - TABLE_INSET * 2) / Math.max(1, contentTotal));
  const tableDirection = textDirection(token.header.map((cell) => cell.text).join(" "), presentation.direction);
  const cellPresentation = withDirection(presentation, tableDirection);
  const header = withPresentationStyle(cellPresentation, {
    ...cellPresentation.style,
    color: tone?.muted ?? headerText,
  });
  const body = withPresentationStyle(cellPresentation, {
    ...cellPresentation.style,
    color: tone?.foreground ?? text,
  });
  const tableCard = (
    <View
      onLayout={(event) => setFrameWidth(Math.floor(event.nativeEvent.layout.width))}
      style={{
        borderRadius: 16,
        borderCurve: "continuous",
        overflow: "hidden",
        backgroundColor: card,
      }}
    >
      {token.rows.length ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: headerHeight,
            start: TABLE_INSET,
            end: TABLE_INSET,
            bottom: TABLE_INSET,
            borderRadius: 13,
            borderCurve: "continuous",
            overflow: "hidden",
            backgroundColor: presentation.outside && tone ? tone.panel : undefined,
          }}
        >
          <View style={[StyleSheet.absoluteFill, { backgroundColor: rowsBackground }]} />
        </View>
      ) : null}
      <ChatHorizontalScrollView
        alwaysBounceHorizontal={false}
        style={{
          flexGrow: 0,
          flexShrink: 0,
          marginHorizontal: TABLE_INSET,
          marginBottom: token.rows.length ? TABLE_INSET : 0,
        }}
      >
        <View style={{ direction: tableDirection }}>
          <View className="flex-row" onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}>
            <TableCells
              cells={token.header}
              header
              sort={sort}
              onSort={agentReply && token.rows.length > 1 ? toggleSort : undefined}
              widths={widths}
              grow={grow}
              direction={tableDirection}
              presentation={header}
            />
          </View>
          {childGroups(
            sourceEntries(sortedRows, (row) => row.map((item) => item.text).join("|")).map((entry, rowIndex) => ({
              ...entry,
              rowIndex,
            })),
          ).map((group) => (
            <View key={group[0]?.offset} collapsable={false}>
              {group.map(({ value: row, offset: rowOffset, rowIndex }) => (
                <TableRow
                  key={rowOffset}
                  last={rowIndex >= token.rows.length - 1}
                  lineColor={rowLine}
                  cells={row}
                  widths={widths}
                  grow={grow}
                  direction={tableDirection}
                  presentation={body}
                />
              ))}
            </View>
          ))}
        </View>
      </ChatHorizontalScrollView>
    </View>
  );
  return (
    <View>
      {presentation.tableFrame ? presentation.tableFrame(tableCard) : tableCard}
      {copyActions ? (
        <TableCopyActions
          token={token}
          color={presentation.outside ? undefined : tone?.muted}
          align={presentation.align}
        />
      ) : null}
    </View>
  );
}

function ChatChartTable({
  token,
  spec,
  presentation,
  inList,
}: {
  token: Tokens.Code;
  spec: ChatChartSpec;
  presentation: TextPresentation;
  inList: boolean;
}) {
  const { t, format } = useText();
  const tokens = useMemo(
    () => chatChartTableTokens(spec, token.raw, format.number, t("mobile.chat.chart.forecast")),
    [spec, token.raw, format, t],
  );
  return <MarkdownBlocks tokens={tokens} presentation={presentation} inList={inList} />;
}

function ChatChart({
  token,
  spec,
  presentation,
}: {
  token: Tokens.Code;
  spec: ChatChartSpec;
  presentation: TextPresentation;
}) {
  const { t, format } = useText();
  const headerText = String(useCSSVariable("--openbot-data-table-header-text") ?? "");
  const card = useTableCardColor(presentation);
  const table = useMemo(
    () => chatChartTable(spec, token.raw, format.number, t("mobile.chat.chart.forecast")),
    [spec, token.raw, format, t],
  );
  const source = useMemo(() => chatChartSource(token.text, token.lang), [token.text, token.lang]);
  const { tone } = presentation;
  const title = chatChartHeading(spec, t("mobile.chat.chart.title"));
  const reference = chatChartReferenceToken(spec, format.number);
  const settled = usePreviewReady();
  const shown = useHistoryShown();
  const chartArea = useAnimatedRef();
  const addNoHoldArea = useContext(ChatNoHoldAreaContext);
  useEffect(() => addNoHoldArea?.(chartArea), [addNoHoldArea, chartArea]);
  const chartCard = (
    <View
      className="gap-2 px-3 pt-2.5 pb-3"
      style={{ borderRadius: 16, borderCurve: "continuous", backgroundColor: card }}
    >
      <View className="flex-row items-center gap-2">
        <Text
          selectable={presentation.selectable}
          style={[
            blockTextStyle(presentation.type, withTallScript(presentation, title)),
            textContainerStyle(title, presentation),
            blockDirectionStyle(title, presentation),
            { flex: 1, color: tone?.muted ?? headerText, fontWeight: "500" },
          ]}
        >
          {title}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("mobile.chat.chart.open")}
          hitSlop={10}
          onPress={() => {
            void haptics.impact("soft");
            const previewId = storeCodePreview({
              kind: "chart",
              source: token.text,
              language: token.lang,
              title,
            });
            router.push({ pathname: "/code-preview/[previewId]", params: { previewId } });
          }}
          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
        >
          <Maximize2 size={16} color={tone?.muted ?? headerText} />
        </Pressable>
      </View>
      <Animated.View ref={chartArea}>
        {settled && shown ? (
          <ChartView
            source={source}
            title={title}
            height={CHAT_CHART_HEIGHT}
            scroll={false}
            unavailable={
              <>
                {reference && paragraph(reference, presentation, false)}
                <MarkdownTable token={table} presentation={presentation} copyActions={false} />
              </>
            }
          />
        ) : (
          <View style={{ height: CHAT_CHART_HEIGHT }} />
        )}
      </Animated.View>
    </View>
  );
  return (
    <View>
      {presentation.tableFrame ? presentation.tableFrame(chartCard) : chartCard}
      <TableCopyActions
        token={table}
        color={presentation.outside ? undefined : tone?.muted}
        align={presentation.align}
      />
    </View>
  );
}

type TableCopyFormat = "markdown" | "csv";

function TableCopyActions({
  token,
  color,
  align,
}: {
  token: Tokens.Table;
  color: string | undefined;
  align: "start" | "end";
}) {
  const { t } = useText();
  const themeMuted = useThemeColor("muted");
  const iconColor = color ?? String(themeMuted);
  const [copied, setCopied] = useState<TableCopyFormat | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy(format: TableCopyFormat) {
    const text =
      format === "markdown"
        ? token.raw.trim()
        : tableCsv([token.header, ...token.rows].map((row) => row.map((cell) => markdownInlinePlainText(cell.text))));
    if (await copyToClipboard(text, "mobile.chat.table.copyFailed", t)) setCopied(format);
  }
  const action = (format: TableCopyFormat, label: string) => {
    const Icon = copied === format ? Check : Copy;
    return (
      <Pressable
        accessibilityRole="button"
        hitSlop={8}
        onPress={() => void copy(format)}
        className="flex-row items-center gap-1"
        style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
      >
        <Icon size={12} color={iconColor} />
        <Typography.Paragraph type="body-xs" className="text-muted" style={color ? { color } : undefined}>
          {copied === format ? t("common.copied") : label}
        </Typography.Paragraph>
      </Pressable>
    );
  };
  return (
    <View className={`flex-row flex-wrap gap-4 px-1 pt-1.5 ${align === "end" ? "justify-end" : "justify-start"}`}>
      {action("markdown", t("mobile.chat.table.copyMarkdown"))}
      {action("csv", t("mobile.chat.table.copyCsv"))}
    </View>
  );
}

function isDisplayMath(token: Token): token is MathToken {
  return tokenIs(token, "inlineMath") && token.display;
}

function isBlankInline(token: Token): boolean {
  return token.type === "br" || token.type === "checkbox" || (tokenIs(token, "text") && !token.text.trim());
}

function trimmedEdge(token: Token | undefined, trim: (text: string) => string): Token[] {
  if (!token) return [];
  if (!tokenIs(token, "text") || token.tokens) return [token];
  return [{ ...token, text: trim(token.text) }];
}

function textRun(token: Tokens.Paragraph | Tokens.Text, run: Token[]): Token[] {
  const start = run.findIndex((child) => !isBlankInline(child));
  if (start < 0) return [];
  const end = run.findLastIndex((child) => !isBlankInline(child));
  const edges = run.slice(start, end + 1);
  const first = trimmedEdge(edges[0], (text) => text.trimStart());
  const tokens =
    edges.length === 1
      ? trimmedEdge(first[0], (text) => text.trimEnd())
      : [...first, ...edges.slice(1, -1), ...trimmedEdge(edges.at(-1), (text) => text.trimEnd())];
  const raw = tokens.map((child) => child.raw).join("");
  return [{ ...token, raw, text: raw, tokens }];
}

const displayMathSplits = new WeakMap<Token, Token[]>();

function withDisplayMathBlocks(tokens: Token[]): Token[] {
  if (
    !tokens.some(
      (token) => (tokenIs(token, "paragraph") || tokenIs(token, "text")) && token.tokens?.some(isDisplayMath),
    )
  )
    return tokens;
  return tokens.flatMap((token) => {
    if (!(tokenIs(token, "paragraph") || tokenIs(token, "text")) || !token.tokens?.some(isDisplayMath)) return [token];
    const cached = displayMathSplits.get(token);
    if (cached) return cached;
    const blocks: Token[] = [];
    let run: Token[] = [];
    for (const child of token.tokens) {
      if (!isDisplayMath(child)) {
        run.push(child);
        continue;
      }
      blocks.push(...textRun(token, run), { ...child, type: "blockMath" });
      run = [];
    }
    blocks.push(...textRun(token, run));
    displayMathSplits.set(token, blocks);
    return blocks;
  });
}

const MarkdownBlocks = memo(function MarkdownBlocks({
  tokens,
  presentation,
  inList = false,
}: {
  tokens: Token[];
  presentation: TextPresentation;
  inList?: boolean;
}) {
  const blocks = useMemo(() => withDisplayMathBlocks(tokens), [tokens]);
  const className = inList ? "min-w-0 gap-1.5" : "min-w-0 gap-2.5";
  const entries = useMemo(() => sourceEntries(blocks, (token) => token.raw), [blocks]);
  const extraGroups = useMemo(() => childGroups(entries.slice(CHILD_GROUP_SIZE)), [entries]);
  const blockViews = (group: typeof entries) =>
    group.map(({ value: token, offset }) => (
      <MarkdownBlock key={offset} token={token} presentation={presentation} inList={inList} />
    ));
  return (
    <View className={className}>
      {blockViews(entries.slice(0, CHILD_GROUP_SIZE))}
      {extraGroups.map((group) => (
        <View key={group[0]?.offset} collapsable={false} className={className}>
          {blockViews(group)}
        </View>
      ))}
    </View>
  );
});

function paragraph(token: Tokens.Paragraph | Tokens.Text, presentation: TextPresentation, inList: boolean) {
  const { tokens } = token;
  if (tokens?.some(linkAction) && actionLines(tokens).some((line) => line.actions.length > 0))
    return <MarkdownActionLines token={token} tokens={tokens} presentation={presentation} inList={inList} />;
  return textParagraph(token, presentation, inList);
}

function textParagraph(token: Tokens.Paragraph | Tokens.Text, blockPresentation: TextPresentation, inList: boolean) {
  const presentation = withTallScript(blockPresentation, token.raw);
  if (
    inList &&
    Platform.OS !== "android" &&
    token.tokens?.some((child) => tokenIs(child, "codespan") || isFileLink(child))
  ) {
    return <ListParagraph tokens={token.tokens} presentation={presentation} />;
  }
  const direction = textDirection(token.raw, presentation.direction);
  return (
    <Text
      selectable={presentation.selectable}
      textBreakStrategy="simple"
      style={[
        blockTextStyle(presentation.type, presentation),
        textContainerStyle(token.raw, presentation, token.tokens),
        textDirectionStyle(direction, presentation.direction),
      ]}
    >
      {directionMark(token.raw, direction)}
      {token.tokens ? inline(token.tokens, presentation) : decodeHtmlEntities(token.text)}
    </Text>
  );
}

function listBody(tokens: Token[], presentation: TextPresentation) {
  const first = tokens[0];
  if (
    tokens.length === 1 &&
    first &&
    (tokenIs(first, "text") || tokenIs(first, "paragraph")) &&
    !first.tokens?.some(isDisplayMath)
  )
    return paragraph(first, presentation, true);
  return <MarkdownBlocks tokens={tokens} inList presentation={presentation} />;
}

const MarkdownListItem = memo(function MarkdownListItem({
  item,
  marker,
  listDirection,
  presentation,
}: {
  item: Tokens.ListItem;
  marker: string;
  listDirection: TextDirection;
  presentation: TextPresentation;
}) {
  const direction = textDirection(item.text, listDirection);
  return (
    <View className="flex-row items-start gap-2" style={{ direction }}>
      <Text style={[CHAT_TEXT_STYLES[presentation.type], presentation.style, textDirectionStyle(direction, direction)]}>
        {marker}
      </Text>
      <View className="min-w-0 shrink">{listBody(item.tokens, withDirection(presentation, direction))}</View>
    </View>
  );
});

const MarkdownBlock = memo(function MarkdownBlock({
  token,
  presentation,
  inList,
}: {
  token: Token;
  presentation: TextPresentation;
  inList: boolean;
}) {
  if (token.type === "space" || token.type === "def" || token.type === "checkbox") return null;
  if (tokenIs(token, "paragraph") || tokenIs(token, "text")) {
    return paragraph(token, presentation, inList);
  }
  if (tokenIs(token, "heading")) {
    const heading: TextPresentation = {
      ...withTallScript(presentation, token.raw),
      type: token.depth <= 2 ? "h4" : "h5",
    };
    const level = heading.type === "h4" ? "h4" : "h5";
    return (
      <Text
        selectable={presentation.selectable}
        accessibilityRole="header"
        dynamicTypeRamp={CHAT_HEADING_RAMP[level]}
        style={[
          blockTextStyle(level, heading),
          textContainerStyle(token.raw, presentation, token.tokens),
          blockDirectionStyle(token.text, presentation),
        ]}
      >
        {blockDirectionMark(token.text, presentation)}
        {inline(token.tokens, heading)}
      </Text>
    );
  }
  if (
    tokenIs(token, "blockMath") ||
    (presentation.math && tokenIs(token, "code") && token.lang?.trim().toLowerCase() === "math")
  ) {
    return (
      <StreamingBlock enabled={presentation.animateTail}>
        <ChatMath
          tex={token.text}
          display
          block
          textSize={textSize(presentation)}
          color={presentation.style.color}
          fallback={
            <ChatCodeBlock
              selectable={presentation.selectable}
              text={token.text}
              language="latex"
              finished={presentation.finished}
              tone={presentation.tone}
            />
          }
        />
      </StreamingBlock>
    );
  }
  if (tokenIs(token, "code")) {
    const live = presentation.streaming || !presentation.finished;
    if (isDashboardStatsLanguage(token.lang)) {
      const tiles =
        !live || isClosedCodeFence(token) ? parseDashboardStats(token.text) : parseStreamingDashboardStats(token.text);
      if (tiles.length > 0) return <ChatStatsStrip tiles={tiles} />;
    }
    const chart = closedChatChart(token) ?? (live ? streamingChatChart(token) : null);
    if (chart && presentation.outside) return <ChatChart token={token} spec={chart} presentation={presentation} />;
    if (chart) return <ChatChartTable token={token} spec={chart} presentation={presentation} inList={inList} />;
    const preview = chatPreviewKind(token.lang);
    return (
      <StreamingBlock enabled={presentation.animateTail}>
        {preview ? (
          <ChatCodePreview
            kind={preview}
            text={token.text}
            language={token.lang}
            streaming={presentation.streaming}
            tone={presentation.tone}
            remoteContent={presentation.remoteContent}
          />
        ) : (
          <ChatCodeBlock
            selectable={presentation.selectable}
            text={token.text}
            language={token.lang}
            finished={presentation.finished}
            tone={presentation.tone}
          />
        )}
      </StreamingBlock>
    );
  }
  if (tokenIs(token, "blockquote")) {
    const direction = textDirection(token.text, presentation.direction);
    return (
      <View className="border-separator" style={{ direction, borderStartWidth: 2, paddingStart: 12 }}>
        <MarkdownBlocks tokens={token.tokens} presentation={withDirection(presentation, direction)} inList={inList} />
      </View>
    );
  }
  if (tokenIs(token, "list")) {
    const listDirection = textDirection(token.raw, presentation.direction);
    return (
      <View className="gap-1.5">
        {sourceEntries(token.items, (item) => item.raw).map(({ value: item, offset }, index) => (
          <MarkdownListItem
            key={offset}
            item={item}
            marker={item.task ? (item.checked ? "☑" : "☐") : token.ordered ? `${Number(token.start) + index}.` : "•"}
            listDirection={listDirection}
            presentation={presentation}
          />
        ))}
      </View>
    );
  }
  if (tokenIs(token, "table")) return <MarkdownTable token={token} presentation={presentation} />;
  if (token.type === "hr") return <View className="h-px bg-separator" />;
  return (
    <Text
      selectable={presentation.selectable}
      textBreakStrategy="simple"
      style={[
        blockTextStyle(presentation.type, withTallScript(presentation, token.raw)),
        presentation.style,
        blockDirectionStyle(token.raw, presentation),
      ]}
    >
      {blockDirectionMark(token.raw, presentation)}
      {token.raw}
    </Text>
  );
});

const NO_AGENTS: readonly MobileAgent[] = [];

function parseChatBody(body: string, finished: boolean, looseTables: boolean, agentReply: boolean): Token[] {
  const parse = finished ? parseFinishedChatMarkdown : parseStreamingChatMarkdown;
  return parse(body, looseTables, agentReply);
}

export function chatMarkdownHasTable(
  body: string,
  finished: boolean,
  looseTables: boolean,
  agentReply: boolean,
): boolean {
  if (!body.includes("|") && !body.includes("```") && !body.includes("~~~")) return false;
  return parseChatBody(body, finished, looseTables, agentReply).some(
    (token) => token.type === "table" || isClosedChart(token),
  );
}

interface BlockGroup {
  table: boolean;
  page: string | undefined;
  tokens: Token[];
  offset: number;
}

function ChatStatsStrip({ tiles }: { tiles: readonly DashboardStatTile[] }) {
  const cardBg = useThemeColor("surface");
  const borderColor = useThemeColor("border");
  const goodColor = useThemeColor("success");
  const badColor = useThemeColor("danger");
  const accentColor = useThemeColor("accent");
  const mutedColor = useThemeColor("muted");
  return (
    <View className="flex-row flex-wrap gap-2">
      {sourceEntries([...tiles], (tile) => `${tile.label}:${tile.value}:${tile.note ?? ""}`).map(
        ({ value: tile, offset }) => {
          const toneColor = tile.tone === "good" ? goodColor : tile.tone === "bad" ? badColor : accentColor;
          const trend = tile.trend ?? [];
          const min = trend.length >= 2 ? Math.min(...trend) : 0;
          const max = trend.length >= 2 ? Math.max(...trend) : 1;
          const span = max - min || 1;
          const bars = sourceEntries(trend, (point) => String(point));
          return (
            <View
              key={offset}
              style={{
                flexGrow: 1,
                flexBasis: "46%",
                borderRadius: 14,
                borderCurve: "continuous",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor,
                backgroundColor: cardBg,
                padding: 12,
                gap: 4,
              }}
            >
              {tile.label ? (
                <Typography.Paragraph type="body-xs" numberOfLines={1} style={{ color: mutedColor }}>
                  {tile.label}
                </Typography.Paragraph>
              ) : null}
              <Typography.Paragraph
                type="body"
                style={
                  tile.tone === "bad"
                    ? { color: badColor, fontSize: 18, fontWeight: "600" }
                    : { fontSize: 18, fontWeight: "600" }
                }
              >
                {tile.value}
              </Typography.Paragraph>
              {tile.note ? (
                <Typography.Paragraph type="body-xs" style={{ color: tile.tone ? toneColor : mutedColor }}>
                  {tile.note}
                </Typography.Paragraph>
              ) : null}
              {bars.length >= 2 ? (
                <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 22, marginTop: 4 }}>
                  {bars.map(({ value: point, offset: barOffset }) => (
                    <View
                      key={barOffset}
                      style={{
                        flex: 1,
                        height: Math.max(3, Math.round(((point - min) / span) * 18) + 3),
                        borderRadius: 2,
                        backgroundColor: toneColor,
                        opacity: barOffset === bars.at(-1)?.offset ? 1 : 0.55,
                      }}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          );
        },
      )}
    </View>
  );
}

function isClosedChart(token: Token): boolean {
  return closedChatChart(token) !== null;
}

AppState.addEventListener("memoryWarning", clearParsedChatMarkdownCache);

function sameTokens(left: readonly Token[], right: readonly Token[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function stabilizeBlockGroups(previous: BlockGroup[], next: BlockGroup[]): BlockGroup[] {
  if (previous.length === 0) return next;
  let reusedAll = previous.length === next.length;
  const merged = next.map((group, index) => {
    const prior = previous[index];
    if (
      prior &&
      prior.offset === group.offset &&
      prior.table === group.table &&
      prior.page === group.page &&
      sameTokens(prior.tokens, group.tokens)
    ) {
      return prior;
    }
    reusedAll = false;
    return group;
  });
  return reusedAll ? previous : merged;
}

function blockGroups(tokens: Token[]): BlockGroup[] {
  const groups: BlockGroup[] = [];
  for (const { value: token, offset } of sourceEntries(tokens, (entry) => entry.raw)) {
    const last = groups.at(-1);
    const page = isChatPageToken(token) ? token.messageId : undefined;
    const table = token.type === "table" || isClosedChart(token);
    if (table || page !== undefined) groups.push({ table, page, tokens: [token], offset });
    else if (last && !last.table && last.page === undefined) last.tokens.push(token);
    else groups.push({ table: false, page: undefined, tokens: [token], offset });
  }
  return groups.filter(
    (group) => group.table || group.page !== undefined || group.tokens.some((token) => token.type !== "space"),
  );
}

export function ChatDataTable({ token }: { token: Tokens.Table }) {
  const tokens = useMemo(() => [token], [token]);
  return <ChatMarkdown body="" blocks={tokens} color={undefined} compact finished selectable={false} />;
}

export const ChatMarkdown = memo(function ChatMarkdown({
  body,
  blocks,
  color,
  compact = false,
  streaming = false,
  animationEnabled = true,
  playback,
  selectable = true,
  agents = NO_AGENTS,
  finished = false,
  linkFavicons = true,
  remoteContent = false,
  fontWeight,
  inline: inlineOnly = false,
  tone,
  renderText,
  renderTable,
  pageIds,
  renderPage,
  tableFrame,
  footer,
  chartWidth,
  align = "start",
  literalWordStars = false,
  looseTables = false,
  agentReply = false,
  math = true,
}: {
  body: string;
  blocks?: Token[];
  color: ColorValue | undefined;
  tone?: BubbleTone;
  renderText?: (children: ReactNode, key: string) => ReactNode;
  renderTable?: (table: ReactNode, key: string) => ReactNode;
  pageIds?: ReadonlySet<string>;
  renderPage?: (messageId: string) => ReactNode;
  tableFrame?: (card: ReactNode) => ReactNode;
  footer?: ReactNode;
  chartWidth?: number;
  align?: "start" | "end";
  literalWordStars?: boolean;
  looseTables?: boolean;
  agentReply?: boolean;
  math?: boolean;
  fontWeight?: TextStyle["fontWeight"];
  inline?: boolean;
  compact?: boolean;
  streaming?: boolean;
  finished?: boolean;
  animationEnabled?: boolean;
  playback?: ReplyPlayback;
  selectable?: boolean;
  agents?: readonly MobileAgent[];
  linkFavicons?: boolean;
  remoteContent?: boolean;
}) {
  const textReveal = useLoopingMotionPreference("textReveal");
  const fontScale = useFontScale();
  const { t } = useText();
  const tokens = useMemo(
    () =>
      blocks ??
      (inlineOnly
        ? parseInlineChatMarkdown(body, math)
        : splitChatPages(
            math
              ? parseChatBody(body, finished, looseTables, agentReply)
              : parseFinishedChatMarkdown(body, looseTables, agentReply, false),
            pageIds,
          )),
    [blocks, body, finished, inlineOnly, looseTables, agentReply, math, pageIds],
  );
  const hasPlayback = Boolean(playback);
  const reveal = useMemo(
    () =>
      !hasPlayback ? staticReplyReveal(tokens) : finished ? finishedReplyReveal(tokens) : createReplyReveal(tokens),
    [tokens, finished, hasPlayback],
  );
  const { tokens: visibleTokens, playing, flushed } = useReplyPlayback(reveal, playback);
  const themeForeground = useThemeColor("foreground");
  const textColor = String(useCSSVariable("--openbot-text-primary"));
  const chipBackground = tone?.chip ?? withAlpha(textColor, "14");
  const codeColor = tone?.foreground ?? themeForeground;
  const animateTail = (streaming || playing) && !flushed && animationEnabled && textReveal;
  const presentation = useMemo<TextPresentation>(() => {
    const style: TextStyle = fontWeight ? { color: color ?? codeColor, fontWeight } : { color: color ?? codeColor };
    const mentionOffset = 4 * fontScale;
    return {
      selectable,
      type: compact ? "body-sm" : "body",
      style,
      paddedStyle: paddedTextStyle(style, mentionOffset),
      codeColor,
      agents,
      mentionOffset,
      fontScale,
      t,
      streaming,
      finished,
      agentReply,
      lineBreakTags: false,
      animateTail,
      linkFavicons: linkFavicons && remoteContent,
      remoteContent,
      direction: layoutDirection(),
      tone,
      chipBackground,
      outside: false,
      tableFrame: undefined,
      align,
      literalWordStars,
      math,
      tallScript: false,
      linkLabel: false,
      codeAsText: false,
    };
  }, [
    linkFavicons,
    remoteContent,
    selectable,
    compact,
    color,
    fontWeight,
    codeColor,
    agents,
    fontScale,
    t,
    streaming,
    finished,
    agentReply,
    animateTail,
    tone,
    chipBackground,
    align,
    literalWordStars,
    math,
  ]);
  const screenPresentation = useMemo<TextPresentation>(() => {
    const style: TextStyle = fontWeight ? { color: themeForeground, fontWeight } : { color: themeForeground };
    return {
      ...presentation,
      style,
      paddedStyle: paddedTextStyle(style, presentation.mentionOffset),
      codeColor: themeForeground,
      tone: undefined,
      chipBackground: withAlpha(textColor, "14"),
      outside: true,
    };
  }, [presentation, fontWeight, themeForeground, textColor]);
  const outsidePresentation = useMemo(
    () => ({ ...presentation, outside: true, tableFrame }),
    [presentation, tableFrame],
  );
  const previousGroupsRef = useRef<BlockGroup[]>([]);
  const groups = useMemo(() => {
    if (!renderText) {
      previousGroupsRef.current = [];
      return [];
    }
    const next = stabilizeBlockGroups(previousGroupsRef.current, blockGroups(visibleTokens));
    previousGroupsRef.current = next;
    return next;
  }, [renderText, visibleTokens]);
  if (!renderText) {
    return (
      <StreamRevealProvider>
        <MarkdownBlocks tokens={visibleTokens} presentation={presentation} />
        {footer}
      </StreamRevealProvider>
    );
  }
  const lastText = groups.at(-1);
  const footerInText = lastText && !lastText.table && lastText.page === undefined;
  return (
    <StreamRevealProvider>
      {groups.map((group) =>
        group.page !== undefined ? (
          <Fragment key={`page-${group.page}`}>{renderPage?.(group.page)}</Fragment>
        ) : group.table ? (
          renderTable ? (
            renderTable(
              group.tokens.map((token) => (
                <MarkdownBlock
                  key={group.offset}
                  token={token}
                  presentation={tone ? outsidePresentation : screenPresentation}
                  inList={false}
                />
              )),
              `table-${group.offset}`,
            )
          ) : (
            <View
              key={`table-${group.offset}`}
              className="self-stretch"
              style={chartWidth !== undefined && group.tokens.some(isClosedChart) ? { width: chartWidth } : undefined}
            >
              {group.tokens.map((token) => (
                <MarkdownBlock key={group.offset} token={token} presentation={screenPresentation} inList={false} />
              ))}
            </View>
          )
        ) : (
          renderText(
            <>
              <MarkdownBlocks tokens={group.tokens} presentation={presentation} />
              {group === lastText ? footer : null}
            </>,
            `text-${group.offset}`,
          )
        ),
      )}
      {footer && !footerInText ? renderText(footer, "footer") : null}
    </StreamRevealProvider>
  );
});
