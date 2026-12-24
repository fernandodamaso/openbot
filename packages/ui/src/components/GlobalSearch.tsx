import { agentMentionRank } from "@openbot/contracts/agent-mention-rank";
import { expandAttachmentReferences } from "@openbot/contracts/attachment-references";
import { withChatPageTitles } from "@openbot/contracts/chat-page-links";
import { expandChatTagReferences } from "@openbot/contracts/chat-tag-references";
import type { AppFormat, AppTextKey } from "@openbot/i18n";
import {
  ArrowDown,
  ArrowRightToLine,
  ArrowUp,
  Button,
  CalendarClock,
  Clock3,
  Combobox,
  Command,
  CornerDownLeft,
  Dialog,
  File as FileIcon,
  Hash,
  Input,
  Kbd,
  Search,
  type Settings,
  Spinner,
  Tabs,
} from "@openbot/ui";
import type { AgentMessage, AgentProfile } from "@openbot/ui/data";
import { AgentAvatar } from "@openbot/ui/features/agents/AgentAvatar";
import type { ThreadStatus } from "@openbot/ui/features/conversation/threads/thread-types";
import { SidebarWaitIcon } from "@openbot/ui/features/sidebar/SidebarAgentIndicator";
import { sidebarMessageTime } from "@openbot/ui/features/sidebar/sidebar-filtering";
import type { SidebarAgentState } from "@openbot/ui/features/sidebar/sidebar-types";
import { useText } from "@openbot/ui/text";
import { Dynamic, type JSX } from "@solidjs/web";
import { matchesKeyboardEvent } from "@tanstack/hotkeys";
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { ThreadTabIcon } from "../features/conversation/threads/ThreadStatusMark";
import { createScrollFades } from "./createScrollFades";
import { GlobalSearchPlush } from "./GlobalSearchPlush";
import { playDialogExit, trackDialogInput, trackResultHighlight, trackResultsHeight } from "./global-search-motion";
import { matchParts, normalizedSearchText, snippetAround } from "./global-search-text";
import { TypingDots } from "./TypingDots";
import { VirtualListbox, type VirtualRowProps } from "./VirtualListbox";

const SEARCH_TABS = ["all", "agents", "threads", "channels", "messages", "files", "routines"] as const;
type SearchTab = (typeof SEARCH_TABS)[number];

export interface GlobalSearchChannel {
  id: string;
  name: string;
  detail?: string | undefined;
}

export interface GlobalSearchFile {
  id: string;
  name: string;
  agentId: string;
  messageId: string;
  time: string;
}

export interface GlobalSearchRoutine {
  id: string;
  name: string;
  agentId?: string;
  detail: string;
}

export interface GlobalSearchAction {
  id: string;
  label: string;
  group: "actions" | "settings" | "attention" | "threads";
  icon: typeof Settings;
  agent?: AgentProfile | undefined;
  thread?: boolean | undefined;
  /** Fork: the thread this row opens, so the Needs you block can skip rows already nested below. */
  threadId?: string | undefined;
  detail?: string | undefined;
  keywords?: string;
  /** Fork: when the thread was last used, to order agent groups by their newest thread. */
  updatedAt?: string | undefined;
  /** Fork: the thread's own state, so the All tab shows working, waiting and unread like the sidebar. */
  threadStatus?: ThreadStatus | undefined;
  unread?: number | undefined;
  /** Fork: drawn under its agent in the All tab, so it drops the repeated avatar and detail. */
  indented?: boolean | undefined;
  run: () => void;
}

type AgentResult = { kind: "agent"; agent: AgentProfile; grouped?: boolean | undefined };
type ChannelResult = { kind: "channel"; channel: GlobalSearchChannel };
type MessageResult = { kind: "message"; agent: AgentProfile; message: AgentMessage };
type FileResult = { kind: "file"; agent: AgentProfile; file: GlobalSearchFile };
type RoutineResult = { kind: "routine"; routine: GlobalSearchRoutine; agent: AgentProfile | undefined };
type ActionResult = { kind: "action"; action: GlobalSearchAction };
type ResultData = AgentResult | ChannelResult | MessageResult | FileResult | RoutineResult | ActionResult;
type Option = { key: string; label: string; text: string };
type GlobalSearchResult = ResultData & Option;

type SectionKey =
  | "agents"
  | "channels"
  | "messages"
  | "files"
  | "routines"
  | "actions"
  | "settings"
  | "attention"
  | "threads";

interface GlobalSearchSection {
  key: SectionKey | `agent:${string}`;
  total: number;
  more: boolean;
  items: GlobalSearchResult[];
  /** Fork: in the All tab a section is one agent, with its active threads indented below. */
  agent?: AgentProfile | undefined;
  /** Fork: what the agent is doing right now, the same state the sidebar row shows. */
  state?: SidebarAgentState | undefined;
}

export interface GlobalSearchPage<T> {
  results: T[];
  total?: number | undefined;
  nextCursor: string | null;
}

type PagedSearch<T> = (query: string, cursor?: string) => Promise<GlobalSearchPage<T>>;
type MessageHit = { agentId: string; message: AgentMessage };

interface GlobalSearchProps {
  open: boolean;
  openedByKeyboard?: boolean;
  isToggleShortcut?: (event: KeyboardEvent) => boolean;
  agents: AgentProfile[];
  channels?: GlobalSearchChannel[] | undefined;
  routines?: GlobalSearchRoutine[] | undefined;
  routinesLoading?: boolean;
  actions?: GlobalSearchAction[];
  /** Fork: agent states for the All tab headers. */
  agentStates?: Readonly<Record<string, SidebarAgentState | undefined>> | undefined;
  onSearchMessages?: PagedSearch<MessageHit>;
  onSearchFiles?: PagedSearch<GlobalSearchFile> | undefined;
  onOpenChange: (open: boolean) => void;
  onSelectAgent: (agentId: string) => void;
  onSelectChannel?: (channelId: string) => void;
  onSelectMessage: (agentId: string, messageId: string) => void;
  onSelectRoutine?: (routine: GlobalSearchRoutine) => void;
}

const ALL_SECTION_LIMIT = 5;
const SEARCH_DEBOUNCE_MS = 150;
const RESULT_HEIGHT = 36;
const SECTION_HEIGHT = 24;
const SPACED_SECTION_HEIGHT = 32;
// Fork: the All tab is compact and its rows share one text edge, so the heights are explicit
const AGENT_SECTION_HEIGHT = 0;
const AGENT_ROW_HEIGHT = 36;
const ATTENTION_RESULT_HEIGHT = 32;
const NESTED_RESULT_HEIGHT = 28;

const TAB_LABEL = {
  all: "conversation.globalSearch.tab.all",
  agents: "conversation.globalSearch.tab.agents",
  threads: "conversation.tasks.title",
  channels: "conversation.globalSearch.tab.channels",
  messages: "conversation.globalSearch.tab.messages",
  files: "conversation.globalSearch.tab.files",
  routines: "conversation.globalSearch.tab.routines",
} as const satisfies Record<SearchTab, AppTextKey>;

const SECTION_LABEL = {
  agents: "conversation.globalSearch.tab.agents",
  channels: "conversation.globalSearch.tab.channels",
  messages: "conversation.globalSearch.tab.messages",
  files: "conversation.globalSearch.tab.files",
  routines: "conversation.globalSearch.tab.routines",
  actions: "conversation.globalSearch.section.actions",
  settings: "conversation.globalSearch.section.settings",
  attention: "sidebar.waiting.title",
  threads: "conversation.tasks.title",
} as const satisfies Record<SectionKey, AppTextKey>;

function isSearchTab(value: string): value is SearchTab {
  return SEARCH_TABS.some((tab) => tab === value);
}

function messagePreview(message: AgentMessage): string {
  return expandAttachmentReferences(
    expandChatTagReferences(withChatPageTitles(message.body), (reference) =>
      reference.kind === "quote" ? `“${reference.name}”` : undefined,
    ),
  )
    .trim()
    .replace(/\s+/g, " ");
}

function resultKey(result: ResultData): string {
  switch (result.kind) {
    case "agent":
      return `agent:${result.agent.id}`;
    case "channel":
      return `channel:${result.channel.id}`;
    case "message":
      return `message:${result.agent.id}:${result.message.id}`;
    case "file":
      return `file:${result.file.agentId}:${result.file.messageId}:${result.file.id}`;
    case "routine":
      return `routine:${result.routine.id}`;
    case "action":
      return `action:${result.action.id}`;
  }
}

function resultLabel(result: ResultData): string {
  switch (result.kind) {
    case "agent":
      return result.agent.name;
    case "channel":
      return result.channel.name;
    case "message":
      return messagePreview(result.message);
    case "file":
      return result.file.name;
    case "routine":
      return result.routine.name;
    case "action":
      return result.action.label;
  }
}

function resultSearchText(result: ResultData): string {
  switch (result.kind) {
    case "agent":
      return normalizedSearchText(
        `${result.agent.name} ${result.agent.title} ${result.agent.description} ${result.agent.preview}`,
      );
    case "channel":
      return normalizedSearchText(result.channel.name);
    case "message":
      return normalizedSearchText(
        `${messagePreview(result.message)} ${result.agent.name} ${result.agent.title} ${result.agent.description}`,
      );
    case "file":
      return normalizedSearchText(`${result.file.name} ${result.agent.name}`);
    case "routine":
      return normalizedSearchText(`${result.routine.name} ${result.routine.detail}`);
    case "action":
      return normalizedSearchText(
        `${result.action.label} ${result.action.detail ?? ""} ${result.action.keywords ?? ""}`,
      );
  }
}

function indexed<T extends ResultData>(results: T[]): Array<T & Option> {
  return results.map((result) => ({
    ...result,
    key: resultKey(result),
    label: resultLabel(result),
    text: resultSearchText(result),
  }));
}

function matching<T extends GlobalSearchResult>(items: T[], query: string): T[] {
  return query ? items.filter((item) => item.text.includes(query)) : items;
}

function matchingAgents(items: Array<AgentResult & Option>, query: string): Array<AgentResult & Option> {
  const ranked = matching(items, query).map((item) => ({
    item,
    rank: agentMentionRank(item.agent, query) ?? Number.MAX_VALUE,
  }));
  ranked.sort((left, right) => left.rank - right.rank);
  return ranked.map(({ item }) => item);
}

function section(
  key: SectionKey,
  results: GlobalSearchResult[],
  options: { limit?: number | undefined; total?: number | undefined; more?: boolean } = {},
): GlobalSearchSection {
  return {
    key,
    total: Math.max(options.total ?? 0, results.length),
    more: options.more ?? false,
    items: options.limit === undefined ? results : results.slice(0, options.limit),
  };
}

// Fork: a thread row that sits under its agent in the All tab
function indentedResult(value: GlobalSearchResult | GlobalSearchSection): boolean {
  return "kind" in value && value.kind === "action" && value.action.indented === true;
}

// Fork: a thread row wears the same date the sidebar gives it
function threadTime(action: GlobalSearchAction, format: AppFormat): string | undefined {
  if (!action.thread || action.group === "attention") return undefined;
  return action.updatedAt ? sidebarMessageTime(action.updatedAt, format) : undefined;
}

function threadNeedsYou(result: GlobalSearchResult): boolean {
  if (result.kind !== "action") return false;
  const action = result.action;
  return (action.unread ?? 0) > 0 || action.threadStatus?.kind === "waiting" || action.threadStatus?.kind === "failed";
}

function groupedAgentResult(value: GlobalSearchResult | GlobalSearchSection): boolean {
  return "kind" in value && value.kind === "agent" && value.grouped === true;
}

function attentionResult(value: GlobalSearchResult | GlobalSearchSection): boolean {
  return "kind" in value && value.kind === "action" && value.action.group === "attention";
}

// Fork: the same state the sidebar row paints, in a compact mark for the All tab header
function agentStateMark(state: SidebarAgentState | undefined): JSX.Element {
  if (!state) return null;
  switch (state.kind) {
    case "working":
      return (
        <span class="global-search-agent-state" data-kind="working">
          <TypingDots class="agent-row-thinking-dots" />
        </span>
      );
    case "waiting":
      return (
        <span class="global-search-agent-state" data-kind="waiting">
          <SidebarWaitIcon reason={state.reason} />
        </span>
      );
    case "unread":
      return <span class="global-search-agent-unread">{state.count}</span>;
    case "limited":
      return (
        <span class="global-search-agent-state" data-kind="limited">
          <Clock3 />
        </span>
      );
    default:
      return null;
  }
}

function isSectionKey(key: GlobalSearchSection["key"]): key is SectionKey {
  return !key.startsWith("agent:");
}

function sectionOf(value: GlobalSearchResult | GlobalSearchSection): GlobalSearchSection | undefined {
  return "items" in value ? value : undefined;
}

function resultOf(value: GlobalSearchResult | GlobalSearchSection): GlobalSearchResult | undefined {
  return "kind" in value ? value : undefined;
}

interface RemoteSearch<T> {
  items: Accessor<T[]>;
  total: Accessor<number | undefined>;
  hasMore: Accessor<boolean>;
  pending: Accessor<boolean>;
  failed: Accessor<boolean>;
  retry: () => void;
  loadMore: () => void;
}

function createRemoteSearch<T>(
  request: () => { search: PagedSearch<T>; query: string } | null,
  key: (item: T) => string,
): RemoteSearch<T> {
  type Request = ReturnType<typeof request>;
  type Loaded = { items: T[]; total?: number | undefined; cursor: string | null };
  const empty: Loaded = { items: [], cursor: null };
  const requested = createMemo(request);
  const [answered, setAnswered] = createSignal<Request>(null);
  const pending = () => {
    const current = requested();
    return current !== null && answered() !== current;
  };
  const [loaded, setLoaded] = createSignal<Loaded>(empty);
  const [failed, setFailed] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;
  let active: { search: PagedSearch<T>; query: string } | null = null;
  let cursor: string | null = null;
  let failedCursor: string | null = null;
  let loading = false;
  const show = (next: Loaded) => {
    cursor = next.cursor;
    loading = false;
    setLoaded(next);
  };
  function loadFirst(next: { search: PagedSearch<T>; query: string }): void {
    const current = latest;
    loading = true;
    next.search(next.query).then(
      (page) => {
        if (current !== latest) return;
        show({ items: page.results, total: page.total, cursor: page.nextCursor });
        setAnswered(next);
      },
      () => {
        if (current !== latest) return;
        show(empty);
        setAnswered(next);
        failedCursor = null;
        setFailed(true);
      },
    );
  }
  createEffect(requested, (next) => {
    if (timer) clearTimeout(timer);
    ++latest;
    active = next;
    cursor = null;
    setFailed(false);
    if (!next) {
      show(empty);
      return;
    }
    loading = true;
    timer = setTimeout(() => loadFirst(next), SEARCH_DEBOUNCE_MS);
  });
  onCleanup(() => {
    if (timer) clearTimeout(timer);
  });

  function loadMore(): void {
    if (!active || !cursor || loading) return;
    const current = latest;
    const requested = cursor;
    loading = true;
    active.search(active.query, cursor).then(
      (page) => {
        if (current !== latest) return;
        cursor = page.nextCursor;
        loading = false;
        setLoaded((previous) => {
          const seen = new Set(previous.items.map(key));
          return {
            items: [...previous.items, ...page.results.filter((item) => !seen.has(key(item)))],
            total: page.total ?? previous.total,
            cursor: page.nextCursor,
          };
        });
      },
      () => {
        if (current !== latest) return;
        cursor = null;
        loading = false;
        failedCursor = requested;
        setLoaded((previous) => ({ ...previous, cursor: null }));
        setFailed(true);
      },
    );
  }

  function retry(): void {
    if (!active || loading || !failed()) return;
    setFailed(false);
    if (failedCursor === null) {
      ++latest;
      setAnswered(null);
      loadFirst(active);
      return;
    }
    cursor = failedCursor;
    setLoaded((previous) => ({ ...previous, cursor: failedCursor }));
    loadMore();
  }

  return {
    items: () => loaded().items,
    total: () => loaded().total,
    hasMore: () => loaded().cursor !== null,
    pending,
    failed,
    retry,
    loadMore,
  };
}

function Highlighted(props: { text: string; query: string }) {
  return (
    <For each={matchParts(props.text, props.query)} keyed={false}>
      {(part) => (
        <Show when={part().match} fallback={part().text}>
          <mark class="global-search-match">{part().text}</mark>
        </Show>
      )}
    </For>
  );
}

function ResultHighlight(props: { onActiveRow: (row: HTMLElement | undefined) => void }) {
  let element: HTMLDivElement | undefined;
  let stop: (() => void) | undefined;
  onSettled(() => {
    const results = element?.parentElement;
    if (element && results) stop = trackResultHighlight(results, element, props.onActiveRow);
  });
  onCleanup(() => stop?.());
  return <div ref={element} class="global-search-highlight" aria-hidden="true" hidden />;
}

function ResultsBody(props: { children: JSX.Element; onResize: () => void }) {
  let element: HTMLDivElement | undefined;
  let stop: (() => void) | undefined;
  onSettled(() => {
    const results = element?.parentElement;
    if (element && results) stop = trackResultsHeight(results, element, props.onResize);
  });
  onCleanup(() => stop?.());
  return (
    <div ref={element} class="global-search-results-body">
      {props.children}
    </div>
  );
}

function DialogMotion(props: { dialog: () => HTMLElement | undefined; keyboard: boolean }) {
  onSettled(() => {
    const dialog = props.dialog();
    if (dialog) return trackDialogInput(dialog, props.keyboard);
  });
  onCleanup(() => {
    const dialog = props.dialog();
    if (dialog) playDialogExit(dialog);
  });
  return undefined;
}

function FilterPill() {
  let element: HTMLDivElement | undefined;
  let frame: number | undefined;
  onSettled(() => {
    frame = requestAnimationFrame(() => element?.removeAttribute("data-initializing"));
  });
  onCleanup(() => {
    if (frame !== undefined) cancelAnimationFrame(frame);
  });
  return <Tabs.Indicator ref={element} class="global-search-filter-pill" data-initializing="" />;
}

function SectionRow(props: { section: GlobalSearchSection; spaced: boolean; row: VirtualRowProps }) {
  const { t } = useText();
  return (
    <Combobox.Section
      class="global-search-section"
      data-spaced={props.spaced ? "" : undefined}
      data-agent={props.section.agent ? "" : undefined}
      {...props.row}
    >
      <Show when={!props.section.agent}>
        <span>{isSectionKey(props.section.key) ? t(SECTION_LABEL[props.section.key]) : null}</span>
        <span class="global-search-section-count">
          {props.section.more
            ? t("conversation.globalSearch.countMore", { shown: props.section.total })
            : props.section.total}
        </span>
      </Show>
    </Combobox.Section>
  );
}

function ResultIcon(props: { icon: typeof Settings }) {
  return (
    <span class="global-search-icon" aria-hidden="true">
      <Dynamic component={props.icon} />
    </span>
  );
}

function NamedRow(props: { name: string; detail?: string | undefined; time?: string | undefined; query: string }) {
  return (
    <>
      <Combobox.ItemLabel class="global-search-result-title" dir="auto">
        <Highlighted text={props.name} query={props.query} />
      </Combobox.ItemLabel>
      <Show when={props.detail}>
        {(detail) => (
          <span class="global-search-result-detail" dir="auto">
            <Highlighted text={detail()} query={props.query} />
          </span>
        )}
      </Show>
      <Show when={props.time}>
        <span class="global-search-result-time">{props.time}</span>
      </Show>
    </>
  );
}

function MessageResultRow(props: { result: MessageResult; query: string }) {
  const { t } = useText();
  return (
    <>
      <span class="global-search-result-title" dir="auto">
        {props.result.agent.name}
      </span>
      <Show when={props.result.message.author === "you"}>
        <span class="global-search-result-author">{t("conversation.globalSearch.you")}</span>
      </Show>
      <Combobox.ItemLabel class="global-search-result-detail" dir="auto">
        <Highlighted text={snippetAround(messagePreview(props.result.message), props.query)} query={props.query} />
      </Combobox.ItemLabel>
      <span class="global-search-result-time">{props.result.message.time}</span>
    </>
  );
}

function ResultRow(props: {
  result: GlobalSearchResult;
  query: string;
  agentStates?: Readonly<Record<string, SidebarAgentState | undefined>> | undefined;
}) {
  const { format } = useText();
  const result = untrack(() => props.result);
  switch (result.kind) {
    case "agent":
      if (result.grouped) {
        return (
          <>
            <AgentAvatar agent={result.agent} motion="hover" class="global-search-avatar" />
            <span class="global-search-group-name">{result.agent.name}</span>
            <Show when={props.agentStates?.[result.agent.id]}>{(state) => agentStateMark(state())}</Show>
          </>
        );
      }
      return (
        <>
          <AgentAvatar agent={result.agent} motion="hover" class="global-search-avatar" />
          <NamedRow name={result.agent.name} detail={result.agent.title || result.agent.preview} query={props.query} />
        </>
      );
    case "channel":
      return (
        <>
          <ResultIcon icon={Hash} />
          <NamedRow name={result.channel.name} detail={result.channel.detail} query={props.query} />
        </>
      );
    case "message":
      return (
        <>
          <AgentAvatar agent={result.agent} motion="hover" class="global-search-avatar" />
          <MessageResultRow result={result} query={props.query} />
        </>
      );
    case "file":
      return (
        <>
          <ResultIcon icon={FileIcon} />
          <NamedRow name={result.file.name} detail={result.agent.name} time={result.file.time} query={props.query} />
        </>
      );
    case "routine":
      return (
        <>
          {result.agent ? (
            <AgentAvatar agent={result.agent} motion="hover" class="global-search-avatar" />
          ) : (
            <ResultIcon icon={CalendarClock} />
          )}
          <NamedRow name={result.routine.name} detail={result.routine.detail} query={props.query} />
        </>
      );
    case "action":
      if (result.action.indented) {
        return (
          <>
            <span class="global-search-tone-slot">
              <ThreadTabIcon
                status={result.action.threadStatus ?? { kind: "idle" }}
                unread={result.action.unread}
                idle={() => ""}
              />
            </span>
            <NamedRow name={result.action.label} time={threadTime(result.action, format)} query={props.query} />
          </>
        );
      }
      return (
        <>
          <Show when={result.action.agent} fallback={<ResultIcon icon={result.action.icon} />}>
            {(agent) => <AgentAvatar agent={agent()} motion="hover" class="global-search-avatar" />}
          </Show>
          <NamedRow
            name={result.action.label}
            detail={result.action.detail}
            time={threadTime(result.action, format)}
            query={props.query}
          />
        </>
      );
  }
}

export function GlobalSearch(props: GlobalSearchProps) {
  const { t } = useText();
  const openedByKeyboard = untrack(() => props.openedByKeyboard === true);
  const [tab, setTab] = createSignal<SearchTab>("all");
  const [query, setQuery] = createSignal("");
  let input: HTMLInputElement | undefined;
  let retryButton: HTMLButtonElement | undefined;
  let dialog: HTMLDivElement | undefined;
  let results: HTMLElement | undefined;
  let scrollToKey: ((key: string) => void) | undefined;
  const focused = document.activeElement;
  const opener = focused instanceof HTMLElement && focused !== document.body ? focused : undefined;
  let resultOpened = false;
  onCleanup(() => {
    if (resultOpened || !opener) return;
    requestAnimationFrame(() => {
      const current = document.activeElement;
      if (opener.isConnected && (!current || current === document.body)) opener.focus({ preventScroll: true });
    });
  });
  const scrollFades = createScrollFades();
  onCleanup(scrollFades.stop);

  const visibleTabs = createMemo(() =>
    SEARCH_TABS.filter(
      (candidate) =>
        (candidate !== "channels" || props.channels !== undefined) &&
        (candidate !== "messages" || props.onSearchMessages !== undefined) &&
        (candidate !== "files" || props.onSearchFiles !== undefined) &&
        (candidate !== "routines" || props.routines !== undefined),
    ),
  );
  const agentsById = createMemo(() => new Map(props.agents.map((agent) => [agent.id, agent])));
  const normalizedQuery = createMemo(() => normalizedSearchText(query()));

  const messageSearch = createRemoteSearch(
    () => {
      const search = props.onSearchMessages;
      const value = normalizedQuery();
      const category = tab();
      if (!props.open || !search || !value || (category !== "all" && category !== "messages")) return null;
      return { search, query: value };
    },
    (hit) => `${hit.agentId}:${hit.message.id}`,
  );
  const fileSearch = createRemoteSearch(
    () => {
      const search = props.onSearchFiles;
      const value = normalizedQuery();
      const category = tab();
      if (!props.open || !search || (category === "all" ? !value : category !== "files")) return null;
      return { search, query: value };
    },
    (file) => `${file.agentId}:${file.messageId}:${file.id}`,
  );

  const agentItems = createMemo(() => indexed(props.agents.map((agent): AgentResult => ({ kind: "agent", agent }))));
  const channelItems = createMemo(() =>
    indexed((props.channels ?? []).map((channel): ChannelResult => ({ kind: "channel", channel }))),
  );
  const routineItems = createMemo(() =>
    indexed(
      (props.routines ?? []).map(
        (routine): RoutineResult => ({
          kind: "routine",
          routine,
          agent: routine.agentId ? agentsById().get(routine.agentId) : undefined,
        }),
      ),
    ),
  );
  const actionItems = createMemo(() =>
    indexed((props.actions ?? []).map((action): ActionResult => ({ kind: "action", action }))),
  );
  const messageItems = createMemo(() =>
    indexed(
      messageSearch.items().flatMap(({ agentId, message }): MessageResult[] => {
        const agent = agentsById().get(agentId);
        return agent && message.kind !== "thinking" && messagePreview(message)
          ? [{ kind: "message", agent, message }]
          : [];
      }),
    ),
  );
  const fileItems = createMemo(() =>
    indexed(
      fileSearch.items().flatMap((file): FileResult[] => {
        const agent = agentsById().get(file.agentId);
        return agent ? [{ kind: "file", agent, file }] : [];
      }),
    ),
  );

  // Fork: one section per agent, the ones that need you first, then by newest active thread
  const agentThreadGroups = (results: GlobalSearchResult[]): GlobalSearchSection[] => {
    const grouped = new Map<string, { agent: AgentProfile; items: GlobalSearchResult[]; at: string; hot: boolean }>();
    for (const result of results) {
      if (result.kind !== "action") continue;
      const agent = result.action.agent;
      if (!agent) continue;
      const entry = grouped.get(agent.id) ?? { agent, items: [], at: "", hot: false };
      entry.items.push(result);
      const at = result.action.updatedAt ?? "";
      if (at > entry.at) entry.at = at;
      if (threadNeedsYou(result)) entry.hot = true;
      grouped.set(agent.id, entry);
    }
    const updatedAt = (result: GlobalSearchResult) => (result.kind === "action" ? (result.action.updatedAt ?? "") : "");
    return [...grouped.values()]
      .sort((left, right) => Number(right.hot) - Number(left.hot) || right.at.localeCompare(left.at))
      .map(({ agent, items }) => ({
        key: `agent:${agent.id}` as const,
        agent,
        state: props.agentStates?.[agent.id],
        total: items.length,
        more: false,
        items: [
          {
            kind: "agent" as const,
            agent,
            grouped: true,
            key: `agent-row:${agent.id}`,
            label: agent.name,
            text: agent.name,
          },
          ...[...items]
            .sort(
              (left, right) =>
                Number(threadNeedsYou(right)) - Number(threadNeedsYou(left)) ||
                updatedAt(right).localeCompare(updatedAt(left)),
            )
            .map((result) =>
              result.kind === "action" ? { ...result, action: { ...result.action, indented: true } } : result,
            ),
        ],
      }));
  };

  // Fork: the Needs you block only keeps rows that are not already a thread row below
  const attentionWithoutDuplicates = (nested: GlobalSearchSection[]): GlobalSearchResult[] => {
    const threads = new Set<string>();
    const agents = new Set<string>();
    for (const group of nested) {
      if (group.agent) agents.add(group.agent.id);
      for (const item of group.items) {
        if (item.kind === "action" && item.action.threadId) threads.add(item.action.threadId);
      }
    }
    return actionItems().filter((result) => {
      if (result.kind !== "action" || result.action.group !== "attention") return false;
      if (result.action.threadId) return !threads.has(result.action.threadId);
      const agentId = result.action.agent?.id;
      return !agentId || !agents.has(agentId);
    });
  };

  const sections = createMemo<GlobalSearchSection[]>(() => {
    const value = normalizedQuery();
    const category = tab();
    const list = (key: SectionKey, items: GlobalSearchResult[]) => [section(key, items)];
    const remote = (search: RemoteSearch<unknown>, limit?: number) => ({
      limit,
      total: search.total(),
      more: search.hasMore() && search.total() === undefined,
    });
    let groups: GlobalSearchSection[];
    if (category === "agents") groups = list("agents", matchingAgents(agentItems(), value));
    else if (category === "threads")
      groups = list(
        "threads",
        matching(
          actionItems().filter((result) => result.action.group === "threads"),
          value,
        ),
      );
    else if (category === "channels") groups = list("channels", matching(channelItems(), value));
    else if (category === "messages")
      groups = [section("messages", value ? matching(messageItems(), value) : [], remote(messageSearch))];
    else if (category === "files") groups = [section("files", matching(fileItems(), value), remote(fileSearch))];
    else if (category === "routines") groups = list("routines", matching(routineItems(), value));
    else if (!value) {
      // Fork: the All tab lists each agent once, with its active threads indented below
      const agentGroups = agentThreadGroups(actionItems().filter((result) => result.action.group === "threads"));
      const nested = new Set(agentGroups.flatMap((group) => (group.agent ? [group.agent.id] : [])));
      groups = [
        // Fork: what is waiting for the user comes first
        ...list("attention", attentionWithoutDuplicates(agentGroups)),
        ...agentGroups,
        section(
          "agents",
          agentItems().filter((item) => !nested.has(item.agent.id)),
        ),
        ...list("channels", channelItems()),
      ];
    } else {
      const actions = matching(actionItems(), value);
      const preview = { limit: ALL_SECTION_LIMIT };
      const agentGroups = agentThreadGroups(actions.filter((result) => result.action.group === "threads"));
      const nested = new Set(agentGroups.flatMap((group) => (group.agent ? [group.agent.id] : [])));
      groups = [
        ...agentGroups,
        section(
          "agents",
          matchingAgents(agentItems(), value).filter((item) => !nested.has(item.agent.id)),
          preview,
        ),
        section("channels", matching(channelItems(), value), preview),
        section("messages", matching(messageItems(), value), remote(messageSearch, ALL_SECTION_LIMIT)),
        section("files", matching(fileItems(), value), remote(fileSearch, ALL_SECTION_LIMIT)),
        section("routines", matching(routineItems(), value), preview),
        section(
          "actions",
          actions.filter((result) => result.action.group === "actions"),
        ),
        section(
          "settings",
          actions.filter((result) => result.action.group === "settings"),
        ),
      ];
    }
    return groups.filter((group) => group.items.length > 0);
  });
  const flatResults = createMemo(() => sections().flatMap((group) => group.items));
  const firstKey = createMemo(() => flatResults()[0]?.key);
  const routinesPending = () =>
    props.routinesLoading === true && (tab() === "routines" || (tab() === "all" && normalizedQuery() !== ""));
  const pending = () => messageSearch.pending() || fileSearch.pending() || routinesPending();
  const failed = () => messageSearch.failed() || fileSearch.failed();
  const retry = () => {
    messageSearch.retry();
    fileSearch.retry();
  };
  const nothingFound = createMemo<boolean>((previous) => {
    if (flatResults().length > 0 || failed()) return false;
    return pending() ? previous === true : true;
  });
  const searching = () => {
    const shown = new Set(sections().map((group) => group.key));
    return (
      (messageSearch.pending() && !shown.has("messages")) ||
      (fileSearch.pending() && !shown.has("files")) ||
      (routinesPending() && !shown.has("routines"))
    );
  };

  createEffect(
    () => props.open,
    (open) => {
      if (!open) return;
      setTab("all");
      setQuery("");
      requestAnimationFrame(() => input?.focus());
    },
  );
  createEffect(
    () => `${tab()} ${normalizedQuery()}`,
    () => {
      if (results) results.scrollTop = 0;
    },
  );

  function activate(result: GlobalSearchResult | null | undefined): void {
    if (!result) return;
    resultOpened = true;
    props.onOpenChange(false);
    switch (result.kind) {
      case "agent":
        props.onSelectAgent(result.agent.id);
        return;
      case "channel":
        props.onSelectChannel?.(result.channel.id);
        return;
      case "message":
        props.onSelectMessage(result.agent.id, result.message.id);
        return;
      case "file":
        props.onSelectMessage(result.file.agentId, result.file.messageId);
        return;
      case "routine":
        props.onSelectRoutine?.(result.routine);
        return;
      case "action":
        result.action.run();
        return;
    }
  }

  const loadMore = () => {
    if (tab() === "messages") return messageSearch.loadMore;
    if (tab() === "files") return fileSearch.loadMore;
    return undefined;
  };

  function followActiveRow(row: HTMLElement | undefined): void {
    if (row?.id) input?.setAttribute("aria-activedescendant", row.id);
    else input?.removeAttribute("aria-activedescendant");
  }

  function cycleTab(step: 1 | -1): void {
    const tabs = visibleTabs();
    const index = tabs.indexOf(tab());
    setTab(tabs[(index + step + tabs.length) % tabs.length] ?? "all");
  }

  function onInputKeyDown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229 || event.key === "Process") return;
    if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      if (!event.shiftKey && retryButton?.isConnected) retryButton.focus();
      else cycleTab(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === "Enter" && !input?.getAttribute("aria-activedescendant")) {
      const firstResult = flatResults()[0];
      if (!firstResult) return;
      event.preventDefault();
      activate(firstResult);
      return;
    }
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
    const index = Number(event.key) - 1;
    if (!Number.isInteger(index) || index < 0 || index > 8 || props.isToggleShortcut?.(event)) return;
    event.preventDefault();
    activate(flatResults()[index]);
  }

  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay class="global-search-overlay" data-instant={openedByKeyboard ? "" : undefined} />
        <Dialog.Content
          ref={(element) => (dialog = element)}
          class="global-search-dialog"
          data-instant={openedByKeyboard ? "" : undefined}
          aria-describedby={undefined}
          onKeyDown={(event) => {
            if (matchesKeyboardEvent(event, "Escape")) props.onOpenChange(false);
            else if (props.isToggleShortcut?.(event)) {
              event.preventDefault();
              if (!event.repeat) props.onOpenChange(false);
            }
          }}
        >
          <DialogMotion dialog={() => dialog} keyboard={openedByKeyboard} />
          <Dialog.Title class="sr-only">{t("conversation.globalSearch.title")}</Dialog.Title>
          <Combobox.Root<GlobalSearchResult, GlobalSearchSection>
            options={sections()}
            optionGroupChildren="items"
            open={true}
            modal={false}
            triggerMode="input"
            closeOnSelection={false}
            shouldFocusWrap={true}
            allowsEmptyCollection={true}
            noResetInputOnBlur={true}
            onInputChange={setQuery}
            defaultFilter={() => true}
            optionValue={(result) => result.key}
            optionTextValue={(result) => result.text}
            optionLabel={(result) => result.label}
            onChange={activate}
            virtualized={true}
          >
            <Combobox.Control class="global-search-control">
              <Search aria-hidden="true" />
              <Combobox.Input
                as={Input}
                ref={(element) => (input = element)}
                class="global-search-input"
                aria-label={t("conversation.globalSearch.title")}
                placeholder={t("common.search")}
                autocomplete="off"
                autocapitalize="none"
                spellcheck={false}
                onKeyDown={onInputKeyDown}
              />
              <Tabs.Root
                value={tab()}
                onChange={(value) => {
                  if (isSearchTab(value)) setTab(value);
                }}
                class="global-search-filters"
              >
                <Tabs.List aria-label={t("conversation.globalSearch.filter")}>
                  <FilterPill />
                  <For each={visibleTabs()}>
                    {(value) => <Tabs.Trigger value={value}>{t(TAB_LABEL[value])}</Tabs.Trigger>}
                  </For>
                </Tabs.List>
              </Tabs.Root>
            </Combobox.Control>

            <Combobox.Content
              ref={(element) => {
                results = element;
                scrollFades.bind(element);
              }}
              class={["global-search-results", scrollFades.classes()]}
              onScroll={scrollFades.measure}
              onPointerDownOutside={(event) => {
                const target = event.detail.originalEvent.target;
                if (event.detail.isContextMenu || !(target instanceof Element)) return;
                if (dialog?.contains(target) || target.closest("[data-kb-top-layer]")) return;
                props.onOpenChange(false);
              }}
            >
              <ResultHighlight onActiveRow={followActiveRow} />
              <ResultsBody onResize={scrollFades.measure}>
                <Combobox.Listbox
                  aria-label={t("conversation.globalSearch.results")}
                  scrollToItem={(key) => scrollToKey?.(key)}
                  data-list={`${tab()} ${normalizedQuery()}`}
                >
                  {(collection) => (
                    <VirtualListbox
                      collection={collection()}
                      nodeKey={(node) => {
                        const group = sectionOf(node.rawValue);
                        return group ? `section:${group.key}` : node.key;
                      }}
                      scrollElement={() => results}
                      estimateSize={(node, index) =>
                        node.type === "item"
                          ? indentedResult(node.rawValue) === true
                            ? NESTED_RESULT_HEIGHT
                            : groupedAgentResult(node.rawValue) === true
                              ? AGENT_ROW_HEIGHT
                              : attentionResult(node.rawValue) === true
                                ? ATTENTION_RESULT_HEIGHT
                                : RESULT_HEIGHT
                          : sectionOf(node.rawValue)?.agent
                            ? AGENT_SECTION_HEIGHT
                            : index === 0
                              ? SECTION_HEIGHT
                              : SPACED_SECTION_HEIGHT
                      }
                      registerScrollToItem={(scroll) => {
                        scrollToKey = scroll;
                      }}
                      onEndReached={loadMore()}
                      renderRow={(node, index, row) => (
                        <>
                          <Show when={sectionOf(node().rawValue)}>
                            {(group) => <SectionRow section={group()} spaced={index() > 0} row={row} />}
                          </Show>
                          <Show when={resultOf(node().rawValue)}>
                            {(result) => (
                              <Combobox.Item
                                item={node()}
                                class="global-search-result"
                                data-first={node().key === firstKey() ? "" : undefined}
                                data-indented={indentedResult(result()) ? "" : undefined}
                                data-attention={attentionResult(result()) ? "" : undefined}
                                data-agent-row={groupedAgentResult(result()) ? "" : undefined}
                                {...row}
                              >
                                <ResultRow result={result()} query={query()} agentStates={props.agentStates} />
                                <Kbd class="global-search-result-enter" aria-hidden="true">
                                  <CornerDownLeft />
                                </Kbd>
                              </Combobox.Item>
                            )}
                          </Show>
                        </>
                      )}
                    />
                  )}
                </Combobox.Listbox>
                <Show when={searching() && !nothingFound()}>
                  <div class="global-search-status">
                    <Spinner size="sm" />
                    <span>{t("conversation.globalSearch.searching")}</span>
                  </div>
                </Show>
                <Show when={failed() && !pending()}>
                  <div class="global-search-status global-search-failed" role="alert">
                    <span>{t("conversation.globalSearch.failed")}</span>
                    <Button
                      ref={(element: HTMLButtonElement) => {
                        retryButton = element;
                      }}
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={retry}
                    >
                      {t("common.retry")}
                    </Button>
                  </div>
                </Show>
                <Show when={nothingFound()}>
                  <div class="global-search-empty">
                    <GlobalSearchPlush input={() => input} searching={pending()} />
                    {t("conversation.globalSearch.empty")}
                  </div>
                </Show>
              </ResultsBody>
            </Combobox.Content>
          </Combobox.Root>
          <div class="global-search-footer" aria-hidden="true">
            <span class="global-search-hint">
              <Kbd>
                <ArrowUp />
              </Kbd>
              <Kbd>
                <ArrowDown />
              </Kbd>
              {t("conversation.globalSearch.hint.navigate")}
            </span>
            <span class="global-search-hint">
              <Kbd>
                <CornerDownLeft />
              </Kbd>
              {t("conversation.globalSearch.hint.open")}
            </span>
            <span class="global-search-hint">
              <Kbd>
                <ArrowRightToLine />
              </Kbd>
              {t("conversation.globalSearch.hint.filter")}
            </span>
            <span class="global-search-hint">
              <Kbd>
                <Command />
              </Kbd>
              <Kbd>1–9</Kbd>
              {t("conversation.globalSearch.hint.jump")}
            </span>
            <span class="global-search-hint">
              <Kbd>{t("conversation.globalSearch.hint.escapeKey")}</Kbd>
              {t("conversation.globalSearch.hint.close")}
            </span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
