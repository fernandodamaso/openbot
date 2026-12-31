import { createOpenBotEmailUrl, createWebAppEmailUrl } from "@openbot/contracts/email-links";
import {
  EMAIL_EMPTY_TEMPLATE_LIBRARY,
  EMAIL_LIMITS,
  EMAIL_PICTURE_ERROR,
  type EmailApplyResult,
  type EmailAttachmentInput,
  type EmailChange,
  type EmailDraftRef,
  type EmailErrorCode,
  type EmailFolder,
  type EmailListInput,
  type EmailListPage,
  type EmailMessage,
  type EmailMessageRef,
  type EmailOverview,
  type EmailSendInput,
  type EmailSendResult,
  type EmailSignature,
  type EmailSignatureCard,
  type EmailSignatureCardEntry,
  type EmailSignatureResult,
  type EmailSuggestedReply,
  type EmailSuggestInput,
  type EmailSyncStatus,
  type EmailTag,
  type EmailTemplateInput,
  type EmailTemplateLibrary,
  type EmailTemplateStyle,
  type EmailThreadSummary,
  emailDomainCovers,
} from "@openbot/contracts/ipc";
import { replacedEmailSender } from "@openbot/team-client/email-host-calls";
import {
  addOlderPage,
  type EmailSourceRefresh,
  refreshedRows,
  startSourceRefresh,
} from "@openbot/team-client/email-list-refresh";
import {
  type EmailListSource,
  type EmailSort,
  type EmailTagListing,
  loadedPages,
  mixesTagLists,
  sameTagSource,
  tagSourcesOf,
  wholeThreads,
} from "@openbot/team-client/email-tag-order";
import { toast } from "@openbot/ui";
import {
  accountById,
  type EmailConnectDraft,
  type EmailData,
  type EmailLinkForm,
  type EmailListItem,
  type EmailModel,
  type EmailPlace,
  emailKey,
  folderLabel,
  hasJunkFolder,
  listedMailboxId,
  placeMatches,
  placeSources,
  roleFolder,
  ruleOf,
  senderName,
  shownMailboxId,
} from "@openbot/ui/features/email/email-model";
import { useText } from "@openbot/ui/text";
import { EMAIL_ERROR_KEYS } from "@openbot/user-errors/email";
import { createEffect, createStore, flush, onCleanup, reconcile, snapshot } from "solid-js";
import { createDraftSlots } from "./email-draft-slots";
import type { EmailChangeCause, EmailFeatures, EmailHost, EmailLinkTarget } from "./email-port";

const CHANGE_DELAY_MS = 200;
const NOT_IN_SENT_HINT = {
  copy: "email.compose.notInSentCopyHint",
  draft: "email.compose.notInSentDraftHint",
  none: "email.compose.notInSentHint",
} as const;
const SEARCH_DELAY_MS = 300;
const UNDO_SEND_MS = 5_000;
const SENDER_REPLACED_MS = 15_000;
const warnedMissingCopies = new Set<string>();
const INBOX: EmailPlace = { kind: "inbox" };
const PLACE_CACHE_SIZE = 30;
const THREAD_CACHE_SIZE = 40;
const SUGGESTION_CACHE_SIZE = 20;
const INLINE_PICTURE_CACHE = 60;
const THREAD_FRESH_MS = 30_000;
const MEMORY_SIZE = 4;
const PLACE_FRESH_MS = 15_000;
const UNSORTED = { tag: null, sort: "date", searching: false } as const;
const WARM_PLACES = ["inbox", "unread", "starred", "sent", "archive"] as const;

interface CachedPlace {
  threads: EmailListItem[];
  sources: Source[];
  at: number;
  checked: boolean;
}

interface CachedThread {
  refs: string;
  at: number;
  messages: EmailMessage[];
}

function remember<V>(cache: Map<string, V>, key: string, value: V, limit: number): void {
  cache.delete(key);
  cache.set(key, value);
  for (const oldest of cache.keys()) {
    if (cache.size <= limit) break;
    cache.delete(oldest);
  }
}

function recall<V>(cache: Map<string, V>, key: string): V | undefined {
  const value = cache.get(key);
  if (value === undefined) return undefined;
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function refsId(refs: readonly EmailMessageRef[]): string {
  return JSON.stringify(refs);
}

function plainSendInput(input: EmailSendInput): EmailSendInput {
  return {
    accountId: input.accountId,
    from: input.from,
    to: [...input.to],
    cc: [...input.cc],
    ...(input.bcc?.length ? { bcc: [...input.bcc] } : {}),
    subject: input.subject,
    text: input.text,
    replyTo: input.replyTo && { folderPath: input.replyTo.folderPath, uid: input.replyTo.uid },
    ...(input.attachments?.length ? { attachments: [...input.attachments] } : {}),
    ...(input.template ? { template: plainStyle(input.template) } : {}),
    ...(input.signature ? { signature: input.signature } : {}),
  };
}

function plainCard(card: EmailSignatureCard): EmailSignatureCard {
  return {
    color: card.color,
    logo: card.logo && { id: card.logo.id, width: card.logo.width, height: card.logo.height },
    fullName: card.fullName,
    jobTitle: card.jobTitle,
    lines: [...card.lines],
    links: card.links.map((link) => ({ label: link.label, url: link.url })),
  };
}

function plainStyle(style: EmailTemplateStyle): EmailTemplateStyle {
  const picture = (value: EmailTemplateStyle["logo"]) =>
    value && { id: value.id, width: value.width, height: value.height };
  return { design: style.design, color: style.color, logo: picture(style.logo), picture: picture(style.picture) };
}

function plainTemplateInput(input: EmailTemplateInput): EmailTemplateInput {
  return { id: input.id, name: input.name, subject: input.subject, text: input.text, ...plainStyle(input) };
}

interface TemplateState {
  library: EmailTemplateLibrary;
  cards: EmailSignatureCardEntry[];
  pictures: Record<string, string>;
}

interface PendingEdit {
  key: string;
  hide: boolean;
  edit: (item: EmailListItem) => void;
}

interface MovedGroup {
  accountId: string;
  folderPath: string;
  refs: EmailMessageRef[];
}

interface OverviewEdit {
  apply: (overview: EmailOverview) => void;
}

interface QueuedSend {
  input: EmailSendInput;
  draft: Promise<EmailDraftRef | null>;
  saved: EmailDraftRef | null | undefined;
  restore: () => void;
  timer: ReturnType<typeof setTimeout> | undefined;
  toastId: string | number | undefined;
}

interface Relocation {
  saved: EmailListItem[];
  entries: PendingEdit[];
  done: Promise<MovedGroup[] | null>;
}

function countIn(overview: EmailOverview, accountId: string, path: string, unread: number, total: number): void {
  const folder = overview.folders.find((entry) => entry.accountId === accountId && entry.path === path);
  if (!folder) return;
  folder.unread = Math.max(0, folder.unread + unread);
  folder.total = Math.max(0, folder.total + total);
}

function withoutFolder(overview: EmailOverview, accountId: string, path: string): void {
  const removed = new Set([path]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of overview.folders)
      if (
        folder.accountId === accountId &&
        folder.parentPath !== null &&
        removed.has(folder.parentPath) &&
        !removed.has(folder.path)
      ) {
        removed.add(folder.path);
        grew = true;
      }
  }
  overview.folders = overview.folders.filter((folder) => folder.accountId !== accountId || !removed.has(folder.path));
}

function editFolder(overview: EmailOverview, accountId: string, path: string, edit: (folder: EmailFolder) => void) {
  const folder = overview.folders.find((entry) => entry.accountId === accountId && entry.path === path);
  if (folder) edit(folder);
}

function editTag(overview: EmailOverview, tagId: string, edit: (tag: EmailTag) => void) {
  const tag = overview.tags.find((entry) => entry.id === tagId);
  if (tag) edit(tag);
}

function archivePath(overview: EmailOverview, accountId: string): string | null {
  return overview.folders.find((entry) => entry.accountId === accountId && entry.role === "archive")?.path ?? null;
}

type LoadMode = "reset" | "refresh" | "more";

function toItem(summary: EmailThreadSummary): EmailListItem {
  return { ...summary, key: emailKey(summary.accountId, summary.id) };
}

function unsearchableAccounts(pages: readonly { source: Source; page: EmailListPage }[]): string[] {
  return [...new Set(pages.flatMap(({ source, page }) => (page.unsearchable ? [source.accountId] : [])))];
}

type Source = EmailListSource;

function newestFirst(items: Iterable<EmailListItem>): EmailListItem[] {
  const byKey = new Map<string, EmailListItem>();
  for (const item of items) if (!byKey.has(item.key)) byKey.set(item.key, item);
  return [...byKey.values()].sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
}

function settleSource(source: Source, next: number | null, pages: number): void {
  source.next = next;
  source.pages = pages;
}

function listInput(source: Source, query: string, before: number | null, place: EmailPlace): EmailListInput {
  const input: EmailListInput = { accountId: source.accountId, folderPath: source.folderPath };
  if (query !== "") input.query = query;
  if (before !== null) input.before = before;
  if (source.tagId !== null) input.tagId = source.tagId;
  if (place.kind === "starred" || place.kind === "unread") input.flag = place.kind;
  return input;
}

function chunks<T>(list: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < list.length; index += size) result.push(list.slice(index, index + size));
  return result;
}

function placeExists(overview: EmailOverview, place: EmailPlace): boolean {
  if (place.kind === "folder")
    return overview.folders.some((folder) => folder.accountId === place.accountId && folder.path === place.path);
  if (place.kind === "tag") return overview.tags.some((tag) => tag.id === place.tagId);
  return true;
}

function placeInScope(overview: EmailOverview, place: EmailPlace, scope: string | null): boolean {
  if (place.kind === "junk") return hasJunkFolder(overview, scope);
  if (scope !== null && place.kind === "folder" && place.accountId !== scope) return false;
  return placeExists(overview, place);
}

const INITIAL: EmailData = {
  overview: null,
  failed: false,
  place: INBOX,
  accountScope: null,
  allInboxes: false,
  query: "",
  tag: null,
  sort: "date",
  threads: [],
  unsearchable: [],
  loading: false,
  more: false,
  selectedKey: null,
  keptUnread: null,
  thread: null,
  threadLoading: false,
};

interface EmailMemory {
  data: EmailData;
  places: Map<string, CachedPlace>;
  threads: Map<string, CachedThread>;
  sources: Source[];
}

const memories = new WeakMap<EmailHost, Map<string, EmailMemory>>();
const connectDrafts = new WeakMap<EmailHost, Map<string, EmailConnectDraft>>();
const syncToastId = (serverId: string, accountId: string) => `email-sync-${serverId}-${accountId}`;
const limitToastId = (serverId: string, accountId: string) => `email-limit-${serverId}-${accountId}`;

function savedMemory(host: EmailHost, serverId: string): EmailMemory | undefined {
  const saved = memories.get(host);
  return saved ? recall(saved, serverId) : undefined;
}

function saveMemory(host: EmailHost, serverId: string, memory: EmailMemory): void {
  const saved = memories.get(host) ?? new Map<string, EmailMemory>();
  memories.set(host, saved);
  remember(saved, serverId, memory, MEMORY_SIZE);
}

function restoredData(memory: EmailMemory | undefined): EmailData {
  if (!memory) return structuredClone(INITIAL);
  return { ...structuredClone(memory.data), loading: false, failed: false, threadLoading: false };
}

function suggestionKey(input: EmailSuggestInput): string {
  return JSON.stringify([
    input.accountId,
    input.refs.map((ref) => [ref.folderPath, ref.uid]),
    input.from,
    input.instruction.trim(),
    input.draft.trim(),
    input.rewrite,
    input.provider,
    input.model,
  ]);
}

export function createEmailController(
  host: EmailHost,
  access: {
    canManage: () => boolean;
    multiAccount: () => boolean;
    canReorder: () => boolean;
    drafts: () => boolean;
    templates: () => boolean;
  },
  features: () => EmailFeatures,
  serverId: string,
  linkTarget: () => EmailLinkTarget | null,
): EmailModel & { openLink(accountId: string, messageId: string): Promise<boolean> } {
  const { t, format, errorMessage } = useText();
  const memory = savedMemory(host, serverId);
  const [data, setData] = createStore<EmailData>(restoredData(memory));
  const [templateState, setTemplateState] = createStore<TemplateState>({
    library: structuredClone(EMAIL_EMPTY_TEMPLATE_LIBRARY),
    cards: [],
    pictures: {},
  });
  const requestedPictures = new Set<string>();
  const [inlinePictures, setInlinePictures] = createStore<Record<string, string>>({});
  const requestedInlinePictures = new Map<string, string>();
  let libraryLoad: Promise<void> | null = null;
  let libraryStale = false;
  let libraryFailed = false;
  const pending = new Map<PendingEdit, number | null>();
  const overviewEdits = new Map<OverviewEdit, number | null>();
  const queuedSends = new Set<QueuedSend>();
  let holds = 0;
  let heldRefresh = false;
  const places = memory?.places ?? new Map<string, CachedPlace>();
  const threads = memory?.threads ?? new Map<string, CachedThread>();
  const inflight = new Map<string, Promise<EmailMessage[]>>();
  const suggestions = new Map<string, EmailSuggestedReply[]>();
  let prefetching = false;
  let warming = false;
  const warmRuns = new Map<string, Promise<void>>();
  let cacheEpoch = 0;
  let sources: Source[] = memory ? memory.sources.map((source) => ({ ...source })) : [];
  let listRun = 0;
  let rowsUnchecked = false;
  let overviewRun = 0;
  let threadRun = 0;
  let disposed = false;
  let changeTimer: ReturnType<typeof setTimeout> | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  const draftSlots = createDraftSlots(host, forgetDraftThreads);

  function forgetDraftThreads(key: string): void {
    threads.delete(key);
    forgetThreadsWithDrafts();
  }

  function forgetThreadsWithDrafts(): void {
    for (const [cached, entry] of threads) if (entry.messages.some((message) => message.draft)) threads.delete(cached);
  }

  let syncStatus: readonly EmailSyncStatus[] = [];
  let syncShown = new Set<string>();
  const limitShown = new Map<string, string>();

  const item = (key: string) => snapshot(data.threads).find((entry) => entry.key === key);
  const folderName = (accountId: string, path: string) => folderLabel(data.overview, accountId, path) || path;

  function failed(error: unknown): void {
    if (!disposed) toast.error(errorMessage(error, t("email.page.failed")));
  }

  function refused(code: EmailErrorCode): void {
    if (!disposed) toast.error(t("email.page.failed"), { description: t(EMAIL_ERROR_KEYS[code]) });
  }

  function overlay(items: EmailListItem[], run: number): EmailListItem[] {
    const hidden = new Set<string>();
    for (const [entry, settledRun] of pending) {
      if (settledRun !== null && run > settledRun) {
        pending.delete(entry);
        continue;
      }
      if (entry.hide) hidden.add(entry.key);
      else {
        const found = items.find((candidate) => candidate.key === entry.key);
        if (found) entry.edit(found);
      }
    }
    return items.filter((candidate) => !hidden.has(candidate.key));
  }

  function holdsDraft(item: EmailListItem, saved: EmailDraftRef): boolean {
    return (
      item.accountId === saved.accountId &&
      item.refs.some((ref) => ref.folderPath === saved.ref.folderPath && ref.uid === saved.ref.uid)
    );
  }

  function keepOpenDraft(items: EmailListItem[]): EmailListItem[] {
    const key = data.selectedKey;
    if (key === null || items.some((item) => item.key === key)) return items;
    const saved = draftSlots.saved(key);
    if (!saved) return items;
    return items.map((item) => (holdsDraft(item, saved) ? { ...item, key } : item));
  }

  function isListed(candidate: EmailListItem): boolean {
    return (
      placeMatches(data.place, candidate, data.keptUnread) && (data.tag === null || candidate.tagIds.includes(data.tag))
    );
  }

  function showThreads(items: EmailListItem[], run: number): EmailListItem[] {
    const whole = mixesTagLists(sources) ? wholeThreads(items) : items;
    const shown = overlay(newestFirst(keepOpenDraft(whole)), run).filter(isListed);
    setData((draft) => {
      reconcile(shown, "key")(draft.threads);
      draft.more = sources.some((source) => source.next !== null);
    });
    return shown;
  }

  function activeScope(): string | null {
    return listedMailboxId(data.overview, data);
  }

  function cacheKeyOf(place: EmailPlace, tag: string | null, sort: EmailSort): string {
    return JSON.stringify([activeScope(), place, tag, sort]);
  }

  function placeKey(): string | null {
    if (data.query.trim() !== "") return null;
    return cacheKeyOf(data.place, data.tag, data.sort);
  }

  function cachePlace(key: string | null, shown: readonly EmailListItem[]): void {
    if (key === null) return;
    remember(
      places,
      key,
      {
        threads: structuredClone([...shown]),
        sources: sources.map((source) => ({ ...source })),
        at: Date.now(),
        checked: !rowsUnchecked,
      },
      PLACE_CACHE_SIZE,
    );
  }

  function editCached(key: string, edit: (target: EmailListItem) => void): void {
    for (const entry of places.values()) for (const target of entry.threads) if (target.key === key) edit(target);
  }

  function dropCached(keys: ReadonlySet<string>): void {
    for (const entry of places.values()) entry.threads = entry.threads.filter((target) => !keys.has(target.key));
    for (const key of keys) threads.delete(key);
  }

  function forgetCache(): void {
    cacheEpoch += 1;
    places.clear();
    threads.clear();
  }

  function hiddenKeys(): Set<string> {
    const hidden = new Set<string>();
    for (const entry of pending.keys()) if (entry.hide) hidden.add(entry.key);
    return hidden;
  }

  async function fetchWarmPlace(overview: EmailOverview, place: EmailPlace, key: string, epoch: number) {
    const targets = currentSources(overview, place, [], UNSORTED);
    if (targets.length === 0) return;
    const pages = await Promise.all(targets.map((source) => host.list(listInput(source, "", null, place))));
    if (disposed || epoch !== cacheEpoch || places.has(key)) return;
    targets.forEach((source, index) => {
      const page = pages[index];
      if (page) settleSource(source, page.next, 1);
    });
    const hidden = hiddenKeys();
    const items = newestFirst(pages.flatMap((page) => page.threads.map(toItem))).filter(
      (candidate) => !hidden.has(candidate.key) && placeMatches(place, candidate, null),
    );
    remember(places, key, { threads: items, sources: targets, at: Date.now(), checked: true }, PLACE_CACHE_SIZE);
  }

  function warmPlace(overview: EmailOverview, place: EmailPlace, epoch: number): Promise<void> {
    const key = cacheKeyOf(place, null, "date");
    if (places.has(key)) return Promise.resolve();
    const running = warmRuns.get(key);
    if (running) return running;
    const started = fetchWarmPlace(overview, place, key, epoch)
      .catch(() => undefined)
      .finally(() => warmRuns.delete(key));
    warmRuns.set(key, started);
    return started;
  }

  async function warmPlaces(): Promise<void> {
    const overview = data.overview;
    if (warming || overview === null) return;
    warming = true;
    const epoch = cacheEpoch;
    try {
      for (const kind of WARM_PLACES) {
        if (disposed || epoch !== cacheEpoch) return;
        if (data.loading && placeKey() === cacheKeyOf({ kind }, null, "date")) continue;
        await warmPlace(overview, { kind }, epoch);
      }
    } finally {
      warming = false;
    }
  }

  function currentSources(
    overview: EmailOverview,
    place: EmailPlace,
    known: readonly Source[],
    listing: Pick<EmailTagListing, "tag" | "sort" | "searching">,
  ): Source[] {
    const scope = activeScope();
    const folders = placeSources(overview, place)
      .filter((folder) => scope === null || folder.accountId === scope)
      .map((folder) => ({ accountId: folder.accountId, folderPath: folder.path }));
    const tag = place.kind === "tag" ? place.tagId : listing.tag;
    return tagSourcesOf(folders, { ...listing, tag, tags: overview.tags }).map((source) => {
      const { next = null, pages = 0 } = known.find((other) => sameTagSource(other, source)) ?? {};
      return { ...source, next, pages };
    });
  }

  function showWithKeptUnread(items: EmailListItem[], current: readonly EmailListItem[], run: number): EmailListItem[] {
    const keptItem = current.find((entry) => entry.key === data.keptUnread);
    if (keptItem && !items.some((entry) => entry.key === keptItem.key)) items.push(keptItem);
    return showThreads(structuredClone(items), run);
  }

  function showRefreshed(refreshes: readonly EmailSourceRefresh<EmailListItem>[], run: number): EmailListItem[] {
    const current = snapshot(data.threads);
    rowsUnchecked = false;
    const items = refreshes.flatMap((refresh) => {
      const refreshed = refreshedRows(current, refresh);
      settleSource(refresh.source, refreshed.next, Math.max(1, refresh.source.pages));
      if (!refreshed.checked) rowsUnchecked = true;
      return refreshed.rows;
    });
    return showWithKeptUnread(items, current, run);
  }

  async function checkOlderRows(
    started: readonly EmailSourceRefresh<EmailListItem>[],
    run: number,
    query: string,
    cacheKey: string | null,
  ): Promise<void> {
    let refreshes = started;
    const failedSources = new Set<Source>();
    while (true) {
      flush();
      const current = snapshot(data.threads);
      const open = refreshes.filter(
        (refresh) => !failedSources.has(refresh.source) && !refreshedRows(current, refresh).checked,
      );
      if (open.length === 0) return;
      const reads = refreshes.map(async (refresh) => {
        if (!open.includes(refresh)) return refresh;
        try {
          const page = await host.list(listInput(refresh.source, query, refresh.next, data.place));
          return addOlderPage(refresh, page.threads.map(toItem), page.next);
        } catch {
          failedSources.add(refresh.source);
          return refresh;
        }
      });
      refreshes = await Promise.all(reads);
      if (disposed || run !== listRun) return;
      cachePlace(cacheKey, showRefreshed(refreshes, run));
    }
  }

  async function loadThreads(requested: LoadMode): Promise<void> {
    flush();
    let mode = requested;
    const overview = data.overview;
    if (overview === null) return;
    const run = ++listRun;
    const query = data.query.trim();
    const cacheKey = placeKey();
    const warmRun = mode === "reset" && cacheKey !== null && !places.has(cacheKey) ? warmRuns.get(cacheKey) : undefined;
    if (warmRun) {
      setData((draft) => {
        draft.loading = true;
        draft.failed = false;
        draft.threads = [];
        draft.more = false;
      });
      await warmRun;
      if (disposed || run !== listRun) return;
    }
    const cached = mode === "reset" && cacheKey !== null ? recall(places, cacheKey) : undefined;
    if (cached) {
      sources = cached.sources.map((source) => ({ ...source }));
      setData((draft) => {
        draft.failed = false;
        draft.loading = false;
        draft.unsearchable = [];
      });
      showThreads(structuredClone(cached.threads), run);
      flush();
      rowsUnchecked = false;
      if (cached.checked && Date.now() - cached.at < PLACE_FRESH_MS) return;
      mode = "refresh";
    }
    if (mode !== "more") rowsUnchecked = mode === "refresh";
    if (mode !== "more")
      sources = currentSources(overview, data.place, mode === "reset" ? [] : sources, {
        tag: data.tag,
        sort: data.sort,
        searching: query !== "",
      });
    const targets = mode === "more" ? sources.filter((source) => source.next !== null) : sources;
    if (mode !== "refresh")
      setData((draft) => {
        draft.loading = true;
        draft.failed = false;
        if (mode === "reset") {
          draft.threads = [];
          draft.unsearchable = [];
          draft.more = false;
        }
      });
    const mixed = mixesTagLists(sources);
    try {
      const arrived: EmailListItem[] = [];
      const pages = await Promise.all(
        targets.map(async (source) => {
          const load = (before: number | null) => host.list(listInput(source, query, before, data.place));
          const page =
            mixed && mode === "refresh"
              ? await loadedPages(load, source.pages)
              : await load(mode === "more" ? source.next : null);
          if (mode === "reset" && targets.length > 1 && !disposed && run === listRun) {
            settleSource(source, page.next, 1);
            arrived.push(...page.threads.map(toItem));
            showThreads(arrived, run);
          }
          return { source, page };
        }),
      );
      if (disposed || run !== listRun) return;
      const current = snapshot(data.threads);
      let shown: EmailListItem[];
      if (mode === "more") {
        for (const { source, page } of pages) settleSource(source, page.next, source.pages + 1);
        shown = showThreads([...current, ...pages.flatMap(({ page }) => page.threads.map(toItem))], run);
      } else if (mode === "reset") {
        for (const { source, page } of pages) settleSource(source, page.next, 1);
        shown = showThreads(
          pages.flatMap(({ page }) => page.threads.map(toItem)),
          run,
        );
      } else if (mixed) {
        for (const { source, page } of pages) settleSource(source, page.next, Math.max(1, source.pages));
        rowsUnchecked = false;
        shown = showWithKeptUnread(
          pages.flatMap(({ page }) => page.threads.map(toItem)),
          current,
          run,
        );
      } else {
        const refreshes = pages.map(({ source, page }) =>
          startSourceRefresh(source, page.threads.map(toItem), page.next),
        );
        shown = showRefreshed(refreshes, run);
        void checkOlderRows(refreshes, run, query, cacheKey);
      }
      cachePlace(cacheKey, shown);
      setData((draft) => {
        draft.loading = false;
        if (mode !== "more") draft.unsearchable = unsearchableAccounts(pages);
      });
    } catch (error) {
      if (disposed || run !== listRun) return;
      setData((draft) => {
        draft.loading = false;
        if (mode === "reset") draft.failed = true;
      });
      if (mode !== "reset") failed(error);
    }
    if (mode === "more" && rowsUnchecked) void loadThreads("refresh");
  }

  async function loadOverview(): Promise<boolean> {
    const run = ++overviewRun;
    try {
      const overview = await host.overview();
      if (disposed || run !== overviewRun) return false;
      overlayOverview(overview, run);
      let placeChanged = false;
      if (overview.sync) syncStatus = overview.sync;
      setData((draft) => {
        draft.overview = overview;
        draft.failed = false;
        const shown = shownMailboxId(overview, draft.accountScope);
        if (shown !== draft.accountScope) {
          draft.accountScope = shown;
          placeChanged = true;
        }
        if (draft.allInboxes && overview.accounts.length < 2) {
          draft.allInboxes = false;
          placeChanged = true;
        }
        if (draft.tag !== null && !overview.tags.some((tag) => tag.id === draft.tag)) {
          draft.tag = null;
          placeChanged = true;
        }
        if (!placeInScope(overview, draft.place, listedMailboxId(overview, draft))) {
          draft.place = INBOX;
          placeChanged = true;
        }
      });
      showSync();
      warnMissingCopies(overview);
      return placeChanged;
    } catch (error) {
      if (disposed || run !== overviewRun) return false;
      if (data.overview === null)
        setData((draft) => {
          draft.failed = true;
        });
      else failed(error);
      return false;
    }
  }

  async function reset(): Promise<void> {
    await loadOverview();
    await loadThreads("reset");
  }

  async function refresh(): Promise<void> {
    const first = data.overview === null;
    const placeChanged = await loadOverview();
    await loadThreads(first || placeChanged ? "reset" : "refresh");
    const key = data.selectedKey;
    if (key !== null && data.thread?.key === key) void openThread(key, true);
  }

  function scheduleRefresh(): void {
    clearTimeout(changeTimer);
    if (holds > 0) {
      heldRefresh = true;
      return;
    }
    changeTimer = setTimeout(() => void refresh(), CHANGE_DELAY_MS);
  }

  async function holdRefresh<A>(run: () => Promise<A>): Promise<A> {
    holds += 1;
    try {
      return await run();
    } finally {
      holds -= 1;
      if (holds === 0 && heldRefresh && !disposed) {
        heldRefresh = false;
        scheduleRefresh();
      }
    }
  }

  function overlayOverview(overview: EmailOverview, run: number): void {
    for (const [edit, settledRun] of overviewEdits) {
      if (settledRun !== null && run > settledRun) overviewEdits.delete(edit);
      else edit.apply(overview);
    }
  }

  function editOverview(apply: (overview: EmailOverview) => void): OverviewEdit {
    const edit = { apply };
    overviewEdits.set(edit, null);
    setData((draft) => {
      if (draft.overview) apply(draft.overview);
    });
    return edit;
  }

  function settleOverview(edit: OverviewEdit, ok: boolean): void {
    if (ok) overviewEdits.set(edit, overviewRun);
    else {
      overviewEdits.delete(edit);
      void loadOverview();
    }
  }

  async function changeOverview(
    change: EmailChange,
    apply: (overview: EmailOverview) => void,
  ): Promise<EmailApplyResult | null> {
    const edit = editOverview(apply);
    const result = await send(change);
    if (disposed) return result;
    settleOverview(edit, result?.ok === true);
    if (result?.ok) await loadOverview();
    return result;
  }

  async function storeSignature(
    request: () => Promise<EmailSignatureResult>,
    card?: EmailSignatureCard,
  ): Promise<EmailSignature | null> {
    try {
      const result = await request();
      if (disposed) return result.ok ? result.signature : null;
      if (!result.ok) {
        refused(result.error);
        return null;
      }
      const { signature } = result;
      setTemplateState((draft) => {
        const index = draft.library.signatures.findIndex((entry) => entry.id === signature.id);
        if (index === -1) draft.library.signatures.push(signature);
        else draft.library.signatures[index] = signature;
        draft.cards = draft.cards.filter((entry) => entry.signatureId !== signature.id);
        if (card) draft.cards.push({ signatureId: signature.id, card });
      });
      toast.success(t("email.template.saved", { name: signature.name }));
      return signature;
    } catch (error) {
      failed(error);
      return null;
    }
  }

  const libraryAccess = () => (access.templates() ? (features().signatureCards ? "cards" : "templates") : null);

  async function fetchLibrary(signatureCards: boolean): Promise<void> {
    const [library, cards] = await Promise.allSettled([
      host.templates(),
      signatureCards ? host.signatureCards() : Promise.resolve({ cards: [] }),
    ]);
    if (disposed) return;
    setTemplateState((draft) => {
      if (library.status === "fulfilled") draft.library = library.value;
      if (cards.status === "fulfilled") draft.cards = cards.value.cards;
    });
    const failure = [library, cards].find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (!failure) {
      libraryFailed = false;
      return;
    }
    if (libraryFailed) return;
    libraryFailed = true;
    failed(failure.reason);
  }

  function loadLibrary(options = libraryAccess()): void {
    if (!options || disposed) return;
    if (libraryLoad) {
      libraryStale = true;
      return;
    }
    libraryLoad = fetchLibrary(options === "cards").finally(() => {
      libraryLoad = null;
      if (!libraryStale) return;
      libraryStale = false;
      loadLibrary();
    });
  }

  function requestPicture(id: string): void {
    if (requestedPictures.has(id)) return;
    requestedPictures.add(id);
    void host
      .picture({ id })
      .then((result) => {
        if (disposed) return;
        if (!result.ok) {
          requestedPictures.delete(id);
          return;
        }
        setTemplateState((draft) => {
          draft.pictures[id] = `data:${result.type};base64,${result.data}`;
        });
      })
      .catch(() => requestedPictures.delete(id));
  }

  function inlinePictureMessage(ref: EmailMessageRef): string {
    return JSON.stringify([ref.folderPath, ref.uid]);
  }

  function evictInlinePictures(): void {
    const shown = new Set((data.thread?.messages ?? []).map((message) => inlinePictureMessage(message.ref)));
    const evicted: string[] = [];
    for (const [key, message] of requestedInlinePictures) {
      if (requestedInlinePictures.size - evicted.length <= INLINE_PICTURE_CACHE) break;
      if (!shown.has(message)) evicted.push(key);
    }
    if (evicted.length === 0) return;
    for (const key of evicted) requestedInlinePictures.delete(key);
    setInlinePictures((draft) => {
      for (const key of evicted) delete draft[key];
    });
  }

  function requestInlinePicture(key: string, input: EmailAttachmentInput): void {
    if (requestedInlinePictures.has(key)) return;
    requestedInlinePictures.set(key, inlinePictureMessage(input.ref));
    queueMicrotask(() => {
      if (!disposed) evictInlinePictures();
    });
    void host
      .inlinePicture(input)
      .then((picture) => {
        if (disposed || !requestedInlinePictures.has(key)) return;
        setInlinePictures((draft) => {
          draft[key] = `data:${picture.type};base64,${picture.data}`;
        });
      })
      .catch(() => requestedInlinePictures.delete(key));
  }

  function changed(cause: EmailChangeCause): void {
    if (cause !== "change") loadLibrary();
    if (cause === "templates") return;
    for (const entry of places.values()) entry.at = 0;
    if (cause === "resync") {
      clearTimeout(changeTimer);
      forgetCache();
      void reset();
    } else scheduleRefresh();
  }

  function remembered(): EmailMemory | null {
    const saved = structuredClone(snapshot(data));
    if (saved.overview === null || saved.failed) return null;
    if (saved.query.trim() === "")
      return { data: saved, places, threads, sources: sources.map((source) => ({ ...source })) };
    const cached = places.get(cacheKeyOf(saved.place, saved.tag, saved.sort));
    if (!cached) return null;
    return {
      data: { ...saved, query: "", threads: structuredClone(cached.threads) },
      places,
      threads,
      sources: cached.sources.map((source) => ({ ...source })),
    };
  }

  function sendWithDraft(entry: QueuedSend): Promise<EmailSendResult> {
    return entry.draft.then((draft) => {
      if (draft === null) return host.send(entry.input);
      if (draft.accountId === entry.input.accountId) return host.send({ ...entry.input, draft: draft.ref });
      draftSlots.remove(draft);
      return host.send(entry.input);
    });
  }

  function sendNow(entry: QueuedSend): Promise<EmailSendResult> {
    return host.send(entry.input).then((result) => {
      if (result.ok)
        void entry.draft.then((draft) => {
          if (draft) draftSlots.remove(draft);
        });
      return result;
    });
  }

  function warnWhenSenderReplaced(input: EmailSendInput, result: EmailSendResult): void {
    void replacedEmailSender(host, input, result)
      .then((address) => {
        if (address === null) return;
        toast.warning(t("email.compose.senderReplaced", { address }), {
          description: t("email.compose.senderReplacedHint", { alias: input.from }),
          duration: SENDER_REPLACED_MS,
        });
      })
      .catch(() => undefined);
  }

  function warnMissingCopies({ missingCopies = [] }: EmailOverview): void {
    for (const { messageId, recipient, inArchive } of missingCopies) {
      if (warnedMissingCopies.has(messageId)) continue;
      warnedMissingCopies.add(messageId);
      toast.warning(t("email.compose.notInSent"), {
        description: t(NOT_IN_SENT_HINT[inArchive ?? "none"], { recipient }),
        duration: Number.POSITIVE_INFINITY,
      });
    }
  }

  function deliver(entry: QueuedSend, leaving = false): void {
    if (!queuedSends.delete(entry)) return;
    clearTimeout(entry.timer);
    if (entry.toastId !== undefined) toast.dismiss(entry.toastId);
    const undelivered = (description?: string, title = t("email.compose.failed")) => {
      toast.error(title, description === undefined ? {} : { description });
      if (!disposed) entry.restore();
    };
    void (leaving && entry.saved === undefined ? sendNow(entry) : sendWithDraft(entry))
      .then((result) => {
        if (!result.ok && result.error === "maybe-sent") undelivered(undefined, t(EMAIL_ERROR_KEYS[result.error]));
        else if (!result.ok) undelivered(t(EMAIL_ERROR_KEYS[result.error]));
        else {
          warnWhenSenderReplaced(entry.input, result);
          if (disposed) return;
          forgetThreadsWithDrafts();
          scheduleRefresh();
        }
      })
      .catch((error: unknown) => undelivered(errorMessage(error, t("email.compose.failed"))));
  }

  function deliverAll(): void {
    for (const entry of [...queuedSends]) deliver(entry, true);
  }

  function queueSend(input: EmailSendInput, restore: () => void, slot: string | undefined): void {
    const draft = slot === undefined ? Promise.resolve(null) : draftSlots.detach(slot);
    const restoreWithDraft = () => {
      if (slot !== undefined) draftSlots.reattach(slot, draft);
      restore();
    };
    const entry: QueuedSend = {
      input: plainSendInput(input),
      draft,
      saved: undefined,
      restore: restoreWithDraft,
      timer: undefined,
      toastId: undefined,
    };
    draft.then(
      (found) => {
        entry.saved = found;
      },
      () => undefined,
    );
    queuedSends.add(entry);
    entry.toastId = toast(t("email.compose.sent"), {
      duration: UNDO_SEND_MS,
      action: {
        label: t("email.toast.undo"),
        onClick: () => {
          if (!queuedSends.delete(entry)) return;
          clearTimeout(entry.timer);
          entry.restore();
        },
      },
    });
    entry.timer = setTimeout(() => deliver(entry), UNDO_SEND_MS);
  }

  function showLoading(status: EmailSyncStatus, address: string): boolean {
    if (status.total === 0) return false;
    toast.loading(t("email.toast.syncTitle", { address }), {
      id: syncToastId(serverId, status.accountId),
      description: t("email.toast.syncProgress", {
        loaded: format.number(status.loaded),
        total: format.number(status.total),
      }),
      duration: Number.POSITIVE_INFINITY,
    });
    return true;
  }

  function showLimit(status: EmailSyncStatus, address: string): void {
    const id = limitToastId(serverId, status.accountId);
    const retryAt = status.retryAt;
    const wait = retryAt === null ? 0 : Date.parse(retryAt) - Date.now();
    if (retryAt === null || !(wait > 0)) {
      if (limitShown.delete(status.accountId)) toast.dismiss(id);
      return;
    }
    if (limitShown.get(status.accountId) === retryAt) return;
    limitShown.set(status.accountId, retryAt);
    toast.warning(t("email.toast.limitedTitle", { address }), {
      id,
      description: t("email.toast.limitedRetry", {
        time: format.date(new Date(retryAt), { hour: "numeric", minute: "2-digit" }),
      }),
      duration: wait,
    });
  }

  function showSync(): void {
    if (disposed) return;
    const loading = new Set<string>();
    const listed = new Set<string>();
    for (const status of syncStatus) {
      const address = accountById(data.overview, status.accountId)?.address;
      if (address === undefined) continue;
      listed.add(status.accountId);
      if (showLoading(status, address)) loading.add(status.accountId);
      showLimit(status, address);
    }
    for (const accountId of syncShown) if (!loading.has(accountId)) toast.dismiss(syncToastId(serverId, accountId));
    for (const accountId of limitShown.keys())
      if (!listed.has(accountId)) {
        limitShown.delete(accountId);
        toast.dismiss(limitToastId(serverId, accountId));
      }
    syncShown = loading;
  }

  function hideSync(): void {
    for (const accountId of syncShown) toast.dismiss(syncToastId(serverId, accountId));
    for (const accountId of limitShown.keys()) toast.dismiss(limitToastId(serverId, accountId));
    syncShown = new Set();
    limitShown.clear();
  }

  const leavePage = () => {
    draftSlots.flushAll();
    deliverAll();
  };
  const stop = host.onChanged(changed);
  const stopSync = host.onSync((accounts) => {
    syncStatus = accounts;
    showSync();
  });
  window.addEventListener("pagehide", leavePage);
  onCleanup(() => {
    window.removeEventListener("pagehide", leavePage);
    leavePage();
    disposed = true;
    clearTimeout(changeTimer);
    clearTimeout(searchTimer);
    stop();
    stopSync();
    hideSync();
    const saved = remembered();
    if (saved) saveMemory(host, serverId, saved);
  });
  void (memory ? refresh() : reset()).then(() => warmPlaces());
  createEffect(libraryAccess, loadLibrary);

  function track(entry: PendingEdit): void {
    pending.set(entry, null);
  }

  function settle(entry: PendingEdit): void {
    pending.set(entry, listRun);
  }

  function drop(entry: PendingEdit): void {
    pending.delete(entry);
  }

  async function send(
    change: EmailChange,
    onFailure?: (description: string) => void,
  ): Promise<EmailApplyResult | null> {
    try {
      const result = await host.apply(change);
      if (!result.ok) {
        if (onFailure) onFailure(t(EMAIL_ERROR_KEYS[result.error]));
        else refused(result.error);
      }
      return result;
    } catch (error) {
      if (onFailure) onFailure(errorMessage(error, t("error.email.server")));
      else failed(error);
      return null;
    }
  }

  function editItem(
    key: string,
    edit: (target: EmailListItem) => void,
    change: EmailChange,
    counts?: (overview: EmailOverview) => void,
  ): void {
    const saved = item(key);
    if (!saved) return;
    const entry: PendingEdit = { key, hide: false, edit };
    const countEdit = counts ? editOverview(counts) : null;
    track(entry);
    setData((draft) => {
      const target = draft.threads.find((candidate) => candidate.key === key);
      if (target) edit(target);
    });
    editCached(key, edit);
    void send(change).then((result) => {
      if (disposed) return;
      if (countEdit) settleOverview(countEdit, result?.ok === true);
      if (result?.ok) {
        settle(entry);
        return;
      }
      drop(entry);
      const restore = (target: EmailListItem) => {
        target.unread = saved.unread;
        target.starred = saved.starred;
        target.tagIds = [...saved.tagIds];
      };
      editCached(key, restore);
      setData((draft) => {
        const target = draft.threads.find((candidate) => candidate.key === key);
        if (target) restore(target);
      });
    });
  }

  function hideItems(keys: readonly string[]): { entries: PendingEdit[]; saved: EmailListItem[] } {
    const keySet = new Set(keys);
    const saved = snapshot(data.threads).filter((candidate) => keySet.has(candidate.key));
    const entries = saved.map((candidate) => ({ key: candidate.key, hide: true, edit: () => {} }));
    for (const entry of entries) track(entry);
    dropCached(keySet);
    setData((draft) => {
      draft.threads = draft.threads.filter((candidate) => !keySet.has(candidate.key));
      if (draft.selectedKey !== null && keySet.has(draft.selectedKey)) {
        draft.selectedKey = null;
        draft.thread = null;
      }
    });
    return { entries, saved };
  }

  function restoreItems(entries: readonly PendingEdit[], saved: readonly EmailListItem[]): void {
    for (const entry of entries) drop(entry);
    const shown = newestFirst([...snapshot(data.threads), ...saved]).filter(isListed);
    setData((draft) => {
      reconcile(shown, "key")(draft.threads);
    });
  }

  async function moveGroups(
    groups: readonly MovedGroup[],
    to: string | null,
    onFailure?: (description: string) => void,
  ): Promise<MovedGroup[] | null> {
    const moved: MovedGroup[] = [];
    for (const group of groups) {
      for (const refs of chunks(group.refs, EMAIL_LIMITS.refs)) {
        const change: EmailChange =
          to === null
            ? { kind: "archive", accountId: group.accountId, refs }
            : { kind: "move", accountId: group.accountId, refs, to };
        const result = await send(change, onFailure);
        if (!result?.ok) return moved.length > 0 ? moved : null;
        moved.push({ accountId: group.accountId, folderPath: group.folderPath, refs: result.refs });
      }
    }
    return moved;
  }

  async function moveBack(groups: readonly MovedGroup[]): Promise<void> {
    for (const group of groups) {
      if (group.refs.length === 0) continue;
      await send({ kind: "move", accountId: group.accountId, refs: group.refs, to: group.folderPath });
    }
    if (!disposed) scheduleRefresh();
  }

  function groupsOf(items: readonly EmailListItem[]): MovedGroup[] {
    const groups = new Map<string, MovedGroup>();
    for (const entry of items) {
      const id = `${entry.accountId}\u001f${entry.folderPath}`;
      const group = groups.get(id) ?? { accountId: entry.accountId, folderPath: entry.folderPath, refs: [] };
      group.refs.push(...entry.refs);
      groups.set(id, group);
    }
    return [...groups.values()];
  }

  function moveCounts(saved: readonly EmailListItem[], to: string | null, sign: 1 | -1) {
    return (overview: EmailOverview) => {
      for (const entry of saved) {
        const unread = entry.unread ? 1 : 0;
        const target = to ?? archivePath(overview, entry.accountId);
        countIn(overview, entry.accountId, entry.folderPath, -sign * unread, -sign * entry.count);
        if (target !== null) countIn(overview, entry.accountId, target, sign * unread, sign * entry.count);
      }
    };
  }

  function relocate(keys: readonly string[], to: string | null, onFailure?: (description: string) => void): Relocation {
    const { entries, saved } = hideItems(keys);
    if (saved.length === 0) return { saved, entries, done: Promise.resolve([]) };
    const counts = editOverview(moveCounts(saved, to, 1));
    const done = holdRefresh(() => moveGroups(groupsOf(saved), to, onFailure)).then((moved) => {
      if (disposed) return moved;
      settleOverview(counts, moved !== null);
      if (moved === null) {
        if (entries.some((entry) => pending.has(entry))) restoreItems(entries, saved);
        return null;
      }
      for (const entry of entries) if (pending.has(entry)) settle(entry);
      return moved;
    });
    return { saved, entries, done };
  }

  function undoRelocation(relocation: Relocation, to: string | null): void {
    restoreItems(relocation.entries, relocation.saved);
    const counts = editOverview(moveCounts(relocation.saved, to, -1));
    void holdRefresh(async () => {
      const moved = await relocation.done;
      if (moved !== null) await moveBack(moved);
      return moved !== null;
    }).then((movedBack) => {
      if (!disposed) settleOverview(counts, movedBack);
    });
  }

  function relocateWithUndo(keys: readonly string[], to: string, message: string): void {
    const relocation = relocate(keys, to);
    if (relocation.saved.length === 0) return;
    const toastId = toast(message, {
      action: { label: t("email.toast.undo"), onClick: () => undoRelocation(relocation, to) },
    });
    void relocation.done.then((moved) => {
      if (moved === null) toast.dismiss(toastId);
    });
  }

  function archive(key: string): void {
    let undone = false;
    let failure: string | undefined;
    const relocation = relocate([key], null, (description) => {
      failure = description;
    });
    if (relocation.saved.length === 0) return;
    const action = {
      label: t("email.toast.undo"),
      onClick: () => {
        undone = true;
        undoRelocation(relocation, null);
      },
    };
    const id = toast.loading(t("email.toast.archiving"), { action });
    void relocation.done.then(() => {
      if (undone) return;
      if (failure !== undefined) {
        toast.error(t("email.toast.archiveFailed"), { id, description: failure, action: null });
      } else {
        toast(t("email.toast.archived"), { id, action });
      }
    });
  }

  function markThreadRead(key: string): void {
    const target = item(key);
    if (!target?.unread) return;
    setData((draft) => {
      draft.keptUnread = key;
    });
    editItem(
      key,
      (entry) => {
        entry.unread = false;
      },
      { kind: "flags", accountId: target.accountId, refs: [...target.refs], seen: true },
      (overview) => countIn(overview, target.accountId, target.folderPath, -1, 0),
    );
  }

  function show(key: string | null): void {
    if (key === data.selectedKey && (key === null || data.thread?.key === key || data.threadLoading)) return;
    threadRun += 1;
    setData((draft) => {
      draft.selectedKey = key;
      draft.threadLoading = false;
      if (draft.thread?.key !== key) draft.thread = null;
      if (draft.keptUnread !== key) draft.keptUnread = null;
    });
    if (key !== null) void openThread(key);
  }

  function fetchThread(key: string, target: EmailListItem, fresh: boolean): Promise<EmailMessage[]> {
    const running = inflight.get(key);
    if (running && !fresh) return running;
    const refs = snapshot(target.refs);
    const request = host
      .thread(
        access.drafts() ? { accountId: target.accountId, refs, drafts: true } : { accountId: target.accountId, refs },
      )
      .then((thread) => {
        remember(threads, key, { refs: refsId(refs), at: Date.now(), messages: thread.messages }, THREAD_CACHE_SIZE);
        return thread.messages;
      })
      .finally(() => {
        if (inflight.get(key) === request) inflight.delete(key);
      });
    inflight.set(key, request);
    return request;
  }

  function cachedThread(key: string, target: EmailListItem): CachedThread | undefined {
    const cached = recall(threads, key);
    return cached && cached.refs === refsId(snapshot(target.refs)) ? cached : undefined;
  }

  function showThread(key: string, messages: EmailMessage[]): void {
    setData((draft) => {
      draft.thread = { key, messages };
      draft.threadLoading = false;
    });
  }

  function prefetchNext(key: string): void {
    const list = snapshot(data.threads);
    const index = list.findIndex((entry) => entry.key === key);
    const next = index < 0 ? undefined : list[index + 1];
    if (next) prefetch(next.key);
  }

  function prefetch(key: string): void {
    if (prefetching || inflight.has(key)) return;
    const target = item(key);
    if (!target) return;
    const cached = cachedThread(key, target);
    if (cached && Date.now() - cached.at < THREAD_FRESH_MS) return;
    prefetching = true;
    void fetchThread(key, target, false)
      .catch(() => undefined)
      .finally(() => {
        prefetching = false;
      });
  }

  async function openThread(key: string, fresh = false): Promise<void> {
    const target = item(key);
    if (!target) return;
    const run = ++threadRun;
    const cached = cachedThread(key, target);
    if (cached) {
      showThread(key, cached.messages);
      if (!fresh && Date.now() - cached.at < THREAD_FRESH_MS) {
        prefetchNext(key);
        return;
      }
    } else if (data.thread?.key !== key)
      setData((draft) => {
        draft.threadLoading = true;
      });
    try {
      const messages = await fetchThread(key, target, fresh);
      if (disposed || run !== threadRun) return;
      showThread(key, messages);
      prefetchNext(key);
    } catch (error) {
      if (disposed || run !== threadRun) return;
      setData((draft) => {
        draft.threadLoading = false;
      });
      if (!cached) toast.error(errorMessage(error, t("email.page.loadFailed")));
    }
  }

  let linkRun = 0;

  function linkedPlace(overview: EmailOverview, target: EmailListItem): EmailPlace {
    const inbox = roleFolder(overview, target.accountId, "inbox");
    return inbox?.path === target.folderPath
      ? INBOX
      : { kind: "folder", accountId: target.accountId, path: target.folderPath };
  }

  async function locateLinked(accountId: string, messageId: string): Promise<EmailThreadSummary | null | undefined> {
    try {
      const { thread, draft } = await host.locate({ accountId, messageId });
      return (access.drafts() ? draft : undefined) ?? thread;
    } catch (error) {
      if (!disposed) toast.error(errorMessage(error, t("email.link.openFailed")));
      return undefined;
    }
  }

  async function openLink(accountId: string, messageId: string): Promise<boolean> {
    const run = ++linkRun;
    if (data.overview === null) await loadOverview();
    const overview = data.overview;
    if (disposed || run !== linkRun || overview === null) return false;
    if (!overview.accounts.some((account) => account.id === accountId)) {
      toast.error(t("email.link.notFound"));
      return true;
    }
    const located = await locateLinked(accountId, messageId);
    if (disposed || run !== linkRun) return false;
    if (located === undefined) return true;
    if (located === null) {
      toast.error(t("email.link.notFound"));
      return true;
    }
    const target = toItem(located);
    setData((draft) => {
      draft.place = linkedPlace(overview, target);
      draft.accountScope = shownMailboxId(overview, target.accountId);
      draft.query = "";
      draft.tag = null;
      draft.keptUnread = null;
    });
    clearTimeout(searchTimer);
    await loadThreads("reset");
    if (disposed || run !== linkRun) return false;
    const listed = listedThreadOf(target);
    if (!listed) {
      setData((draft) => {
        draft.threads = newestFirst([...snapshot(draft.threads), target]);
        draft.keptUnread = target.key;
      });
      flush();
    }
    const key = listed?.key ?? target.key;
    show(key);
    markThreadRead(key);
    return true;
  }

  function listedThreadOf(target: EmailListItem): EmailListItem | undefined {
    return snapshot(data.threads).find(
      (entry) =>
        entry.key === target.key ||
        (entry.accountId === target.accountId &&
          entry.refs.some((ref) =>
            target.refs.some((own) => own.folderPath === ref.folderPath && own.uid === ref.uid),
          )),
    );
  }

  async function copyLink(target: EmailListItem, form: EmailLinkForm): Promise<void> {
    const destination = linkTarget();
    const ref = target.refs.at(-1);
    if (!destination || !ref) return;
    try {
      const { messageId } = await host.messageLink({ accountId: target.accountId, ref: { ...ref } });
      if (disposed) return;
      if (messageId === null) {
        toast.error(t("email.link.unavailable"));
        return;
      }
      const link = { serverId: destination.serverId, accountId: target.accountId, messageId };
      await destination.copy(
        form === "app" ? createOpenBotEmailUrl(link) : createWebAppEmailUrl(link, destination.webOrigin),
      );
      if (!disposed) toast.success(t("email.link.copied"));
    } catch (error) {
      if (!disposed) toast.error(errorMessage(error, t("email.link.copyFailed")));
    }
  }

  function reload(): void {
    clearTimeout(searchTimer);
    void loadThreads("reset");
  }

  async function changeSetting(change: EmailChange): Promise<EmailApplyResult | null> {
    const result = await send(change);
    if (!disposed && result?.ok) await loadOverview();
    return result;
  }

  function inboxExceptionPath(accountId: string, lower: string): string | null {
    const overview = data.overview;
    if (!overview) return null;
    const covered = (overview.domainRules ?? []).some(
      (rule) => rule.accountId === accountId && emailDomainCovers(rule.domain, lower),
    );
    return covered ? (roleFolder(overview, accountId, "inbox")?.path ?? null) : null;
  }

  async function fileSender(accountId: string, address: string, folderPath: string | null): Promise<void> {
    const previous = ruleOf(data.overview, accountId, address)?.folderPath ?? null;
    const lower = address.toLowerCase();
    const savedPath = folderPath ?? inboxExceptionPath(accountId, lower);
    const name = senderName(
      data.threads.find((entry) => entry.from.address.toLowerCase() === lower)?.from ?? { name: "", address },
    );
    const keys =
      folderPath === null
        ? []
        : data.threads
            .filter(
              (entry) =>
                entry.accountId === accountId &&
                entry.from.address.toLowerCase() === lower &&
                entry.folderPath !== folderPath,
            )
            .map((entry) => entry.key);
    const rule = await changeSetting({ kind: "rule-set", accountId, address, folderPath: savedPath });
    if (disposed || !rule?.ok) return;
    const relocation = folderPath === null ? null : relocate(keys, folderPath);
    const count = relocation?.saved.length ?? 0;
    const undo = () => {
      void changeSetting({ kind: "rule-set", accountId, address, folderPath: previous });
      if (relocation) undoRelocation(relocation, folderPath);
    };
    const action = { label: t("email.toast.undo"), onClick: undo };
    if (folderPath === null) {
      toast(t("email.toast.senderInbox", { name }), { action });
      return;
    }
    toast(t("email.toast.senderTo", { name, folder: folderName(accountId, folderPath) }), {
      description: count > 0 ? t("email.toast.senderMoved", { count }) : t("email.toast.senderNew", { address }),
      action,
    });
  }

  function setPlace(place: EmailPlace): void {
    setData((draft) => {
      draft.place = place;
      if (place.kind === "folder") draft.accountScope = place.accountId;
      draft.query = "";
      draft.tag = null;
      draft.keptUnread = null;
    });
    reload();
  }

  function setTagFilter(tagId: string | null): void {
    if (data.tag === tagId) return;
    setData((draft) => {
      draft.tag = tagId;
      draft.keptUnread = null;
    });
    reload();
  }

  function setAccountScope(accountId: string): void {
    const next = shownMailboxId(data.overview, accountId);
    setData((draft) => {
      draft.accountScope = next;
      draft.allInboxes = false;
      draft.tag = null;
      if (draft.overview && !placeInScope(draft.overview, draft.place, next)) {
        draft.place = INBOX;
        draft.query = "";
        draft.keptUnread = null;
      }
    });
    reload();
  }

  function showAllInboxes(): void {
    setData((draft) => {
      draft.allInboxes = true;
      draft.place = INBOX;
      draft.query = "";
      draft.tag = null;
      draft.keptUnread = null;
    });
    reload();
  }

  function leaveRemovedPlace(removed: (place: EmailPlace) => boolean): void {
    if (removed(data.place)) setPlace(INBOX);
    else void loadThreads("refresh");
  }

  return {
    data,
    get canManage() {
      return access.canManage();
    },
    get multiAccount() {
      return access.multiAccount();
    },
    get templates() {
      return access.templates();
    },
    get templateLibrary() {
      return templateState.library;
    },
    async saveTemplate(input) {
      try {
        const result = await host.saveTemplate(plainTemplateInput(input));
        if (disposed) return result.ok ? result.template : null;
        if (!result.ok) {
          refused(result.error);
          return null;
        }
        setTemplateState((draft) => {
          const index = draft.library.templates.findIndex((entry) => entry.id === result.template.id);
          if (index === -1) draft.library.templates.push(result.template);
          else draft.library.templates[index] = result.template;
        });
        toast.success(t("email.template.saved", { name: result.template.name }));
        return result.template;
      } catch (error) {
        failed(error);
        return null;
      }
    },
    removeTemplate(id) {
      const name = templateState.library.templates.find((entry) => entry.id === id)?.name ?? "";
      void host
        .removeTemplate({ id })
        .then((result) => {
          if (disposed) return;
          if (!result.ok) {
            refused(result.error);
            return;
          }
          setTemplateState((draft) => {
            draft.library.templates = draft.library.templates.filter((entry) => entry.id !== id);
          });
          toast(t("email.template.removed", { name }));
        })
        .catch(failed);
    },
    saveSignature(input) {
      return storeSignature(() => host.saveSignature({ id: input.id, name: input.name, text: input.text }));
    },
    get canUseSignatureCards() {
      return access.templates() && features().signatureCards;
    },
    get signatureCards() {
      return templateState.cards;
    },
    async saveSignatureCard(input) {
      try {
        const card = plainCard(input.card);
        return await storeSignature(() => host.saveSignatureCard({ id: input.id, name: input.name, card }), card);
      } catch (error) {
        failed(error);
        return null;
      }
    },
    removeSignature(id) {
      const name = templateState.library.signatures.find((entry) => entry.id === id)?.name ?? "";
      void host
        .removeSignature({ id })
        .then((result) => {
          if (disposed) return;
          if (!result.ok) {
            refused(result.error);
            return;
          }
          setTemplateState((draft) => {
            draft.library.signatures = draft.library.signatures.filter((entry) => entry.id !== id);
            draft.library.defaults = draft.library.defaults.filter((entry) => entry.signatureId !== id);
            draft.cards = draft.cards.filter((entry) => entry.signatureId !== id);
          });
          toast(t("email.template.removed", { name }));
        })
        .catch(failed);
    },
    async setDefaultSignature(accountId, signatureId) {
      try {
        const result = await host.setDefaultSignature({ accountId, signatureId });
        if (disposed) return result.ok;
        if (!result.ok) {
          refused(result.error);
          return false;
        }
        setTemplateState((draft) => {
          const others = draft.library.defaults.filter((entry) => entry.accountId !== accountId);
          draft.library.defaults = signatureId === null ? others : [...others, { accountId, signatureId }];
        });
        return true;
      } catch (error) {
        failed(error);
        return false;
      }
    },
    async addPicture(type, base64) {
      try {
        const result = await host.addPicture({ type, data: base64 });
        if (disposed) return result.ok ? result.picture : null;
        if (!result.ok) {
          if (result.error === EMAIL_PICTURE_ERROR) toast.error(t("email.template.pictureFailed"));
          else refused(result.error);
          return null;
        }
        setTemplateState((draft) => {
          draft.pictures[result.picture.id] = `data:${type};base64,${base64}`;
        });
        requestedPictures.add(result.picture.id);
        return result.picture;
      } catch (error) {
        failed(error);
        return null;
      }
    },
    pictureUrl(id) {
      const url = templateState.pictures[id];
      if (url === undefined) requestPicture(id);
      return url ?? null;
    },
    get canReorder() {
      return access.canReorder();
    },
    get canSuggest() {
      return features().suggest;
    },
    canPreviewPdf: navigator.pdfViewerEnabled !== false,
    get canUseFiles() {
      return features().files;
    },
    get canUseDomainRules() {
      return features().domainRules;
    },
    get canUseBcc() {
      return features().bcc;
    },
    async setRule(accountId, match, folderPath) {
      const change: EmailChange =
        "domain" in match
          ? { kind: "domain-rule-set", accountId, domain: match.domain, folderPath }
          : { kind: "rule-set", accountId, address: match.address, folderPath };
      const result = await changeSetting(change);
      return result?.ok === true;
    },
    setPlace,
    setAccountScope,
    showAllInboxes,
    setQuery(query) {
      if (data.query === query) return;
      setData((draft) => {
        draft.query = query;
      });
      clearTimeout(searchTimer);
      if (query.trim() === "") void loadThreads("reset");
      else searchTimer = setTimeout(() => void loadThreads("reset"), SEARCH_DELAY_MS);
    },
    setTagFilter,
    clearListing() {
      if (data.query === "" && data.tag === null) return;
      setData((draft) => {
        draft.query = "";
        draft.tag = null;
        draft.keptUnread = null;
      });
      reload();
    },
    setSort(sort) {
      if (data.sort === sort) return;
      setData((draft) => {
        draft.sort = sort;
      });
      reload();
    },
    loadMore() {
      if (data.loading || !data.more) return;
      void loadThreads("more");
    },
    select(key) {
      const keptUnread = key !== null && key === data.selectedKey && data.keptUnread === key;
      show(key);
      if (key !== null && !keptUnread) markThreadRead(key);
    },
    preview: show,
    prefetch,
    setFlags(key, change) {
      const target = item(key);
      if (!target) return;
      const flags: EmailChange = {
        kind: "flags",
        accountId: target.accountId,
        refs: [...target.refs],
        ...(change.seen === undefined ? {} : { seen: change.seen }),
        ...(change.flagged === undefined ? {} : { flagged: change.flagged }),
      };
      const unreadDelta = change.seen === undefined || change.seen !== target.unread ? 0 : change.seen ? -1 : 1;
      editItem(
        key,
        (entry) => {
          if (change.seen !== undefined) entry.unread = !change.seen;
          if (change.flagged !== undefined) entry.starred = change.flagged;
        },
        flags,
        unreadDelta === 0
          ? undefined
          : (overview) => countIn(overview, target.accountId, target.folderPath, unreadDelta, 0),
      );
      if (change.seen === false && data.selectedKey === key)
        setData((draft) => {
          draft.keptUnread = key;
        });
    },
    setTag(key, tagId, on) {
      const target = item(key);
      if (!target || target.tagIds.includes(tagId) === on) return;
      editItem(
        key,
        (entry) => {
          const has = entry.tagIds.includes(tagId);
          if (on && !has) entry.tagIds = [...entry.tagIds, tagId];
          if (!on && has) entry.tagIds = entry.tagIds.filter((id) => id !== tagId);
        },
        {
          kind: "tags",
          accountId: target.accountId,
          refs: [...target.refs],
          add: on ? [tagId] : [],
          remove: on ? [] : [tagId],
        },
      );
      const tag = data.overview?.tags.find((entry) => entry.id === tagId);
      if (on && tag) toast(t("email.tags.tagged", { name: tag.name }));
    },
    move(key, folderPath) {
      const target = item(key);
      if (!target || target.folderPath === folderPath) return;
      relocateWithUndo([key], folderPath, t("email.toast.moved", { folder: folderName(target.accountId, folderPath) }));
    },
    archive,
    fileSender(accountId, address, folderPath) {
      void fileSender(accountId, address, folderPath);
    },
    async createFolder(accountId, parentPath, name) {
      const result = await changeSetting({ kind: "folder-create", accountId, parentPath, name });
      return result?.ok ? result.id : null;
    },
    renameFolder(accountId, path, name) {
      void changeOverview({ kind: "folder-rename", accountId, path, name }, (overview) =>
        editFolder(overview, accountId, path, (folder) => {
          folder.name = name;
        }),
      ).then((result) => {
        if (disposed || !result?.ok) return;
        const place = data.place;
        if (place.kind === "folder" && place.accountId === accountId && place.path === path && result.id !== null)
          setPlace({ kind: "folder", accountId, path: result.id });
      });
    },
    deleteFolder(accountId, path) {
      const name = folderName(accountId, path);
      void changeOverview({ kind: "folder-delete", accountId, path }, (overview) =>
        withoutFolder(overview, accountId, path),
      );
      toast(t("email.toast.deleted", { name }));
      const overview = data.overview;
      leaveRemovedPlace((place) => place.kind === "folder" && overview !== null && !placeExists(overview, place));
    },
    reorderTags(tagIds) {
      void changeOverview({ kind: "tag-order", tagIds }, (overview) => {
        overview.order = { tags: [...tagIds], folders: overview.order?.folders ?? [] };
      });
    },
    reorderFolders(accountId, paths) {
      void changeOverview({ kind: "folder-order", accountId, paths }, (overview) => {
        const others = (overview.order?.folders ?? []).filter((place) => place.accountId !== accountId);
        overview.order = {
          tags: overview.order?.tags ?? [],
          folders: [...others, ...paths.map((path) => ({ accountId, path }))],
        };
      });
    },
    setFolderIcon(accountId, path, icon) {
      void changeOverview({ kind: "folder-icon", accountId, path, icon }, (overview) =>
        editFolder(overview, accountId, path, (folder) => {
          folder.icon = icon;
        }),
      );
    },
    markRead(accountId, path) {
      const inFolder = (entry: { accountId: string; folderPath: string }) =>
        entry.accountId === accountId && entry.folderPath === path;
      for (const entry of places.values())
        for (const target of entry.threads) if (inFolder(target)) target.unread = false;
      setData((draft) => {
        for (const entry of draft.threads) if (inFolder(entry)) entry.unread = false;
      });
      void changeOverview({ kind: "folder-read", accountId, path }, (overview) =>
        editFolder(overview, accountId, path, (folder) => {
          folder.unread = 0;
        }),
      ).then((result) => {
        if (disposed || result?.ok) return;
        reload();
      });
    },
    async createTag(name, hue) {
      const result = await changeSetting({ kind: "tag-create", name, hue });
      return result?.ok ? result.id : null;
    },
    updateTag(tagId, change) {
      void changeOverview(
        {
          kind: "tag-update",
          tagId,
          ...(change.name === undefined ? {} : { name: change.name }),
          ...(change.hue === undefined ? {} : { hue: change.hue }),
        },
        (overview) =>
          editTag(overview, tagId, (tag) => {
            if (change.name !== undefined) tag.name = change.name;
            if (change.hue !== undefined) tag.hue = change.hue;
          }),
      );
    },
    deleteTag(tagId) {
      const name = data.overview?.tags.find((tag) => tag.id === tagId)?.name ?? "";
      void changeOverview({ kind: "tag-delete", tagId }, (overview) => {
        overview.tags = overview.tags.filter((tag) => tag.id !== tagId);
      });
      toast(t("email.toast.deleted", { name }));
      const removed = (place: EmailPlace) => place.kind === "tag" && place.tagId === tagId;
      if (data.tag === tagId && !removed(data.place)) setTagFilter(null);
      else leaveRemovedPlace(removed);
    },
    async detect(address) {
      try {
        return await host.detect({ address });
      } catch {
        return null;
      }
    },
    async addAccount(input) {
      try {
        const result = await host.addAccount(input);
        if (!result.ok) return result;
        if (disposed) return null;
        toast.success(t("email.connect.connected", { address: result.account.address }));
        forgetCache();
        await reset();
        return null;
      } catch {
        return { ok: false, error: "server" };
      }
    },
    async signIn(address, onRelay) {
      try {
        await host.signIn(address, onRelay);
      } catch (error) {
        return errorMessage(error, t("email.signIn.failed"));
      }
      if (disposed) return null;
      toast.success(t("email.connect.connected", { address }));
      forgetCache();
      await reset();
      return null;
    },
    connectDraft() {
      const kept = connectDrafts.get(host)?.get(serverId) ?? null;
      const address = kept?.address.trim().toLowerCase();
      const added = data.overview?.accounts.some((account) => account.address.toLowerCase() === address) === true;
      return added ? null : kept;
    },
    keepConnectDraft(draft) {
      const kept = connectDrafts.get(host) ?? new Map<string, EmailConnectDraft>();
      connectDrafts.set(host, kept);
      if (draft) kept.set(serverId, draft);
      else kept.delete(serverId);
    },
    removeAccount(accountId) {
      const address = accountById(data.overview, accountId)?.address ?? "";
      void host
        .removeAccount({ accountId })
        .then((result) => {
          if (disposed) return;
          if (!result.ok) {
            refused(result.error);
            return;
          }
          toast(t("email.scope.removed", { address }), { description: t("email.scope.removedHint") });
          forgetCache();
          void reset();
        })
        .catch(failed);
    },
    async setDefaultAccount(accountId) {
      const result = await changeSetting({ kind: "default-account", accountId });
      return result?.ok === true;
    },
    async renameAccount(accountId, name) {
      try {
        const result = await host.updateAccount({ accountId, name });
        if (disposed) return result.ok;
        if (!result.ok) {
          refused(result.error);
          return false;
        }
        toast.success(t("email.rename.saved", { address: result.account.address }));
        await loadOverview();
        return true;
      } catch (error) {
        failed(error);
        return false;
      }
    },
    async setAliases(accountId, change) {
      try {
        const result = await host.updateAccount({ accountId, aliases: [...change.aliases], catchAll: change.catchAll });
        if (disposed) return result.ok;
        if (!result.ok) {
          refused(result.error);
          return false;
        }
        toast.success(t("email.aliases.saved", { address: result.account.address }));
        forgetCache();
        await reset();
        return true;
      } catch (error) {
        failed(error);
        return false;
      }
    },
    send(input, restore, draft) {
      queueSend(input, restore, draft);
    },
    async suggestReplies(input, fresh) {
      const key = suggestionKey(input);
      const saved = suggestions.get(key);
      if (saved && !fresh) return saved;
      try {
        const result = await host.suggest({
          ...input,
          refs: input.refs.map((ref) => ({ folderPath: ref.folderPath, uid: ref.uid })),
        });
        if (disposed) return null;
        suggestions.delete(key);
        suggestions.set(key, result.replies);
        for (const old of suggestions.keys()) {
          if (suggestions.size <= SUGGESTION_CACHE_SIZE) break;
          suggestions.delete(old);
        }
        return result.replies;
      } catch (error) {
        failed(error);
        return null;
      }
    },
    inlinePictureUrl(accountId, ref, part) {
      if (!features().files) return null;
      const key = [accountId, ref.folderPath, ref.uid, part].join("\n");
      const url = inlinePictures[key];
      if (url === undefined)
        requestInlinePicture(key, { accountId, ref: { folderPath: ref.folderPath, uid: ref.uid }, part });
      return url ?? null;
    },
    previewPdf(accountId, ref, part) {
      return host.previewPdf({ accountId, ref: { folderPath: ref.folderPath, uid: ref.uid }, part });
    },
    async saveAttachment(accountId, ref, part) {
      try {
        await host.saveAttachment({ accountId, ref: { folderPath: ref.folderPath, uid: ref.uid }, part });
      } catch (error) {
        failed(error);
      }
    },
    async addFiles(files) {
      try {
        return await host.addFiles(files);
      } catch (error) {
        failed(error);
        return null;
      }
    },
    discardFiles(ids) {
      if (ids.length > 0) host.discardFiles([...ids]);
    },
    get drafts() {
      return access.drafts();
    },
    draftStatus: (draft) => draftSlots.status(draft),
    saveDraft(draft, content) {
      if (access.drafts()) draftSlots.save(draft, content);
    },
    adoptDraft(draft, accountId, ref) {
      draftSlots.adopt(draft, { accountId, ref: { folderPath: ref.folderPath, uid: ref.uid } });
    },
    discardDraft: (draft) => draftSlots.discard(draft),
    closeDraft: (draft) => draftSlots.close(draft),
    openUrl(url) {
      host.openUrl(url);
    },
    get canLink() {
      return features().links && linkTarget() !== null;
    },
    copyLink(target, form) {
      void copyLink(target, form);
    },
    openLink,
  };
}
