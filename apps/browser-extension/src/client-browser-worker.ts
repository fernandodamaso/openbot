import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  CLIENT_BROWSER_ADDED_COMMANDS,
  CLIENT_BROWSER_COMMAND_TIMEOUT_MS,
  CLIENT_BROWSER_LIMITS,
  type ClientBrowserAnswer,
  type ClientBrowserCommandEvent,
  type ClientBrowserPresence,
  type ClientTab,
} from "@openbot/contracts/team-protocol/client-browser-v1";
import { track } from "./analytics";
import {
  BrowserCommandError,
  installExecutor,
  isWebUrl,
  releaseWhenIdle,
  runCommand,
  runOutsideHolds,
  TabHeld,
  tabAddress,
} from "./client-browser-executor";
import {
  ASKS_KEY,
  type AskChoice,
  type AskKind,
  type AskLabels,
  BLANK_PAGE,
  BROWSER_ANSWER_MESSAGE,
  BROWSER_CHANGED_MESSAGE,
  BROWSER_HOLD_MESSAGE,
  BROWSER_LATE_ANSWERS_MESSAGE,
  BROWSER_PRESENCE_MESSAGE,
  BROWSER_RUN_MESSAGE,
  type BrowserAsk,
  decodeAnswer,
  decodeGroupedTabs,
  decodeRunRequest,
  decodeSharingEnabled,
  decodeSharingGroupId,
  decodeSites,
  GROUPED_TABS_KEY,
  OFFSCREEN_PAGE,
  OPENBOT_GROUP_TITLE,
  SHARING_ENABLED_KEY,
  SHARING_KEY,
  SITES_KEY,
  sanitizePresenceUrl,
  siteOf,
} from "./client-browser-messages";
import { readSession, readSharingEnabled, SESSION_KEY } from "./extension-storage";
import { openPanel } from "./panel-window";

const ASK_WAIT_MS = 100_000;
const DEADLINE_MARGIN_MS = 10_000;
const LATE = "The command took too long, and the agent was told that it did not run.";
const CARD_NOT_SHOWN =
  "Chrome could not show the approval card, so the person was not asked. Do not try again in this turn. Ask the person to quit Chrome, open it again, and then tell you to try again.";

function lateAnswer(id: string): ClientBrowserAnswer {
  return { id, ok: false, code: "timeout", error: LATE };
}
const KEEP_ALIVE_MS = 20_000;
const GROUP_COLOR = "pink";
const CHANGE_DELAY_MS = 400;
const ASK_NOTIFICATION = "openbot-browser-ask-";
const DOWNLOAD_GUARD_MS = 30_000;
const DOWNLOAD_START_MS = 500;
const DOWNLOAD_LINK_START_MS = 3_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface DownloadGuard {
  site: string;
  event: ClientBrowserCommandEvent;
  labels: AskLabels;
  until: number;
  allowed: number;
  outcomes: Promise<string>[] | null;
}

function downloadName(item: chrome.downloads.DownloadItem): string {
  return item.filename.split(/[\\/]/u).pop() || item.finalUrl || item.url;
}

async function savedBeforeAnswer(item: chrome.downloads.DownloadItem, denied: boolean): Promise<string> {
  const name = downloadName(item);
  if (!denied)
    return `Chrome saved ${name} in the downloads folder without an answer from the person. Do not download it again. Tell the person that the file is there.`;
  const deleted = await chrome.downloads.removeFile(item.id).then(
    () => true,
    () => false,
  );
  return deleted
    ? `The person denied the download of ${name}. Chrome had already saved the file, so OpenBot deleted it.`
    : `The person denied the download of ${name}, but Chrome had already saved the file, and OpenBot could not delete it. Tell the person to look for it in the downloads folder.`;
}

interface LateAnswer {
  owner: string;
  answer: ClientBrowserAnswer;
  until: number;
}

interface Options {
  panelOpen: () => boolean;
  panelWindows: () => number[];
  ensureOffscreen: () => Promise<void>;
  closeOffscreenIfIdle: () => Promise<void>;
}

export interface ClientBrowserWorker {
  offscreenClosing: () => void;
  panelClosed: () => void;
  busy: () => boolean;
}

function fromExtensionPage(sender: chrome.runtime.MessageSender): boolean {
  return Boolean(sender.url?.startsWith(chrome.runtime.getURL("")));
}

async function readSharingGroupId(): Promise<number | null> {
  return decodeSharingGroupId((await chrome.storage.local.get(SHARING_KEY))[SHARING_KEY]);
}

async function writeSharingGroupId(groupId: number): Promise<void> {
  await chrome.storage.local.set({ [SHARING_KEY]: { groupId } });
}

async function findGroup(saved: number | null): Promise<number | null> {
  if (saved !== null) {
    const group = await chrome.tabGroups.get(saved).catch(() => null);
    if (group) return group.id;
  }
  return (await chrome.tabGroups.query({ title: OPENBOT_GROUP_TITLE }).catch(() => []))[0]?.id ?? null;
}

async function sharedGroupId(): Promise<number | null> {
  return findGroup(await readSharingGroupId());
}

function presenceTab(tab: chrome.tabs.Tab): ClientTab | null {
  if (tab.id === undefined) return null;
  const url = sanitizePresenceUrl(tabAddress(tab) ?? "");
  if (!url) return null;
  return {
    id: String(tab.id),
    url,
    title: (tab.title ?? "").slice(0, CLIENT_BROWSER_LIMITS.title),
    active: tab.active,
  };
}

const openedKey = (tabId: number | undefined) => `openbot.client-browser.opened.v1.${tabId}`;

async function rememberOpened(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.openerTabId !== undefined) await chrome.storage.session.set({ [openedKey(tab.id)]: true });
}

async function pagesOfSites(tabs: readonly chrome.tabs.Tab[]): Promise<chrome.tabs.Tab[]> {
  const blank = tabs.filter((tab) => tab.url === BLANK_PAGE);
  const opened = blank.length ? await chrome.storage.session.get(blank.map((tab) => openedKey(tab.id))) : {};
  return tabs.filter(
    (tab) =>
      siteOf(tabAddress(tab)) !== null ||
      (tab.url === BLANK_PAGE && (tab.openerTabId !== undefined || openedKey(tab.id) in opened)),
  );
}

function buildBrowserPresence(tabs: readonly chrome.tabs.Tab[], currentTabId?: number): ClientBrowserPresence {
  const rank = (tab: chrome.tabs.Tab) => (tab.id === currentTabId ? Number.MAX_SAFE_INTEGER : (tab.lastAccessed ?? 0));
  return {
    sharing: true,
    tabs: [...tabs]
      .sort((left, right) => rank(right) - rank(left))
      .flatMap((tab) => presenceTab(tab) ?? [])
      .slice(0, CLIENT_BROWSER_LIMITS.tabs),
    commands: [...CLIENT_BROWSER_ADDED_COMMANDS],
  };
}

async function presence(): Promise<ClientBrowserPresence> {
  if (!(await readSharingEnabled())) return { sharing: false, tabs: [] };
  const [current] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return buildBrowserPresence(await pagesOfSites(await chrome.tabs.query({})), current?.id);
}

let groupWork: Promise<void> = Promise.resolve();

function inGroupOrder(work: () => Promise<void>): Promise<void> {
  const result = groupWork.then(work);
  groupWork = result.catch(() => undefined);
  return result;
}

async function readGroupedTabs(): Promise<number[] | null> {
  return decodeGroupedTabs((await chrome.storage.session.get(GROUPED_TABS_KEY))[GROUPED_TABS_KEY]);
}

async function writeGroupedTabs(tabIds: number[]): Promise<void> {
  await chrome.storage.session.set({ [GROUPED_TABS_KEY]: tabIds });
  if (!tabIds.length) await chrome.storage.local.remove(SHARING_KEY);
}

async function takeOutOfGroup(tabId: number): Promise<boolean> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE) return true;
  const group = await chrome.tabGroups.get(tab.groupId).catch(() => null);
  if (group?.title !== OPENBOT_GROUP_TITLE) return true;
  return chrome.tabs.ungroup([tabId]).then(
    () => true,
    () => false,
  );
}

async function ungroupTabs(released: (tabId: number) => boolean): Promise<void> {
  const tabIds = (await readGroupedTabs()) ?? [];
  const kept: number[] = [];
  for (const tabId of tabIds) {
    if (released(tabId)) {
      if (await takeOutOfGroup(tabId)) continue;
      releaseWhenIdle(tabId);
    }
    kept.push(tabId);
  }
  if (kept.length !== tabIds.length) await writeGroupedTabs(kept);
}

async function ungroupLeftovers(): Promise<void> {
  if (await readGroupedTabs()) return ungroupTabs(() => true);
  if ((await readSharingGroupId()) === null) return;
  const groups = (await chrome.tabGroups.query({ title: OPENBOT_GROUP_TITLE })).filter(
    (group) => group.color === GROUP_COLOR,
  );
  if (!groups.length) return;
  for (const group of groups) {
    const tabIds = (await chrome.tabs.query({ groupId: group.id })).flatMap((tab) => tab.id ?? []);
    if (tabIds.length) await chrome.tabs.ungroup(tabIds);
  }
  await chrome.storage.local.remove(SHARING_KEY);
}

async function followOpenedTab(tab: chrome.tabs.Tab): Promise<void> {
  const tabIds = await readGroupedTabs();
  if (tab.id === undefined || tab.openerTabId === undefined || !tabIds?.includes(tab.openerTabId)) return;
  await writeGroupedTabs([...tabIds, tab.id]);
  releaseWhenIdle(tab.id);
}

async function addToGroup(tabId: number): Promise<void> {
  const tab = await chrome.tabs.get(tabId);
  if (tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) return;
  const [inWindow] = await chrome.tabGroups.query({ title: OPENBOT_GROUP_TITLE, windowId: tab.windowId });
  await writeGroupedTabs([...((await readGroupedTabs()) ?? []), tabId]);
  const next = inWindow
    ? await chrome.tabs.group({ tabIds: [tabId], groupId: inWindow.id })
    : await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: tab.windowId } });
  await chrome.tabGroups.update(next, { title: OPENBOT_GROUP_TITLE, color: GROUP_COLOR });
  await writeSharingGroupId(next);
}

async function approvedSites(): Promise<string[]> {
  return decodeSites((await chrome.storage.local.get(SITES_KEY))[SITES_KEY]);
}

type AskOutcome = AskChoice | "timeout" | "unshown";

interface WaitingAsk {
  entry: BrowserAsk;
  finish: (choice: AskOutcome) => void;
}

async function writeAsks(asks: readonly BrowserAsk[]): Promise<void> {
  if (asks.length) await chrome.storage.session.set({ [ASKS_KEY]: asks.map((ask) => ({ ...ask })) });
  else await chrome.storage.session.remove(ASKS_KEY);
}

export function startClientBrowser(options: Options): ClientBrowserWorker {
  const madePageDownloads = new Map<string, string>();
  installExecutor(
    (url, site) => {
      madePageDownloads.set(url, site);
      setTimeout(() => madePageDownloads.delete(url), DOWNLOAD_GUARD_MS);
    },
    (tabId) => inGroupOrder(() => ungroupTabs((grouped) => grouped === tabId)),
  );
  void inGroupOrder(ungroupLeftovers).catch(() => undefined);
  const waiting = new Map<string, WaitingAsk>();
  let asksWrite: Promise<void> = Promise.resolve();
  let queue: Promise<unknown> = Promise.resolve();
  let changeTimer: ReturnType<typeof setTimeout> | undefined;
  const downloadGuards = new Map<string, DownloadGuard>();
  const deadlines = new Map<string, number>();
  const offscreenRuns = new Set<string>();
  const runsWithoutPage = new Set<string>();
  let lateAnswers: LateAnswer[] = [];
  let listeningForDownloads = false;
  let downloadDecisions = 0;
  let downloadListenerTimer: ReturnType<typeof setTimeout> | undefined;

  function guardSite(site: string, event: ClientBrowserCommandEvent, labels: AskLabels): DownloadGuard {
    const guard = downloadGuards.get(site) ?? {
      site,
      event,
      labels,
      until: 0,
      allowed: 0,
      outcomes: null,
    };
    guard.event = event;
    guard.labels = labels;
    guard.until = Date.now() + DOWNLOAD_GUARD_MS;
    downloadGuards.set(site, guard);
    listenForDownloads();
    return guard;
  }

  function listenForDownloads(): void {
    if (!listeningForDownloads) chrome.downloads.onDeterminingFilename.addListener(holdDownload);
    listeningForDownloads = true;
    stopListeningForDownloadsAfter(DOWNLOAD_GUARD_MS);
  }

  function stopListeningForDownloadsAfter(delay: number): void {
    clearTimeout(downloadListenerTimer);
    downloadListenerTimer = setTimeout(stopListeningForDownloadsIfIdle, delay);
  }

  function stopListeningForDownloadsIfIdle(): void {
    if (downloadDecisions > 0) return;
    const openUntil = Math.max(0, ...[...downloadGuards.values()].map((guard) => guard.until));
    const now = Date.now();
    if (openUntil > now) {
      stopListeningForDownloadsAfter(openUntil - now);
      return;
    }
    downloadGuards.clear();
    chrome.downloads.onDeterminingFilename.removeListener(holdDownload);
    listeningForDownloads = false;
  }

  function forgetDownloadListenerOfStoppedWorker(): void {
    chrome.downloads.onDeterminingFilename.addListener(holdDownload);
    chrome.downloads.onDeterminingFilename.removeListener(holdDownload);
  }

  function endDownloadDecision(): void {
    downloadDecisions -= 1;
    stopListeningForDownloadsIfIdle();
  }

  async function hold(): Promise<void> {
    if (options.panelOpen()) return;
    const [enabled, session] = await Promise.all([readSharingEnabled(), readSession()]);
    if (!enabled || !session) {
      await options.closeOffscreenIfIdle();
      return;
    }
    await options.ensureOffscreen();
    await chrome.runtime.sendMessage({ kind: BROWSER_HOLD_MESSAGE }).catch(() => undefined);
  }

  function changed(): void {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      void (async () => {
        if (!(await readSharingEnabled())) return;
        await chrome.runtime.sendMessage({ kind: BROWSER_CHANGED_MESSAGE }).catch(() => undefined);
        await hold();
      })();
    }, CHANGE_DELAY_MS);
  }

  async function notify(ask: BrowserAsk, labels: AskLabels): Promise<void> {
    const notificationId = `${ASK_NOTIFICATION}${ask.id}`;
    await chrome.notifications
      .create(notificationId, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
        title: labels.title,
        message: `${labels.body}\n${ask.site}`,
        requireInteraction: true,
      })
      .catch(() => undefined);
    if (!waiting.has(ask.id)) await chrome.notifications.clear(notificationId).catch(() => undefined);
  }

  function showWaitingBadge(): void {
    void chrome.action.setBadgeText({ text: waiting.size > 0 ? "!" : "" }).catch(() => undefined);
  }

  async function panelInView(): Promise<boolean> {
    const windows = options.panelWindows();
    if (!windows.length) return false;
    const focused = await chrome.windows.getLastFocused();
    return focused.focused && focused.id !== undefined && windows.includes(focused.id);
  }

  function saveAsks(): Promise<void> {
    const write = asksWrite.then(() => writeAsks([...waiting.values()].map((item) => item.entry)));
    asksWrite = write.catch(() => undefined);
    return write;
  }

  function ask(entry: BrowserAsk, labels: AskLabels, waitMs: number): Promise<AskOutcome> {
    return new Promise((resolve) => {
      const keepAlive = setInterval(
        () => void chrome.storage.session.get(ASKS_KEY).catch(() => undefined),
        KEEP_ALIVE_MS,
      );
      const timer = setTimeout(() => finish("timeout"), waitMs);
      function finish(choice: AskOutcome) {
        if (!waiting.delete(entry.id)) return;
        clearInterval(keepAlive);
        clearTimeout(timer);
        showWaitingBadge();
        void chrome.notifications.clear(`${ASK_NOTIFICATION}${entry.id}`).catch(() => undefined);
        void saveAsks()
          .catch(() => undefined)
          .finally(() => resolve(choice));
      }
      waiting.set(entry.id, { entry, finish });
      showWaitingBadge();
      void saveAsks().then(
        async () => {
          if (!(await panelInView().catch(() => false))) await notify(entry, labels).catch(() => undefined);
        },
        () => finish("unshown"),
      );
    });
  }

  async function allow(
    event: ClientBrowserCommandEvent,
    labels: AskLabels,
    kind: AskKind,
    url: string,
    detail: string,
  ): Promise<void> {
    if (!isWebUrl(url) || !URL.canParse(url))
      throw new BrowserCommandError("failed", "Agents can use only web pages (http and https).");
    const site = new URL(url).origin;
    guardSite(site, event, labels);
    if (kind === "site" && (await approvedSites()).includes(site)) return;
    const deadline = deadlines.get(event.id) ?? Number.POSITIVE_INFINITY;
    if (Date.now() >= deadline) throw new BrowserCommandError("timeout", LATE);
    const guardedSites = [...downloadGuards.values()].flatMap((guard) => (guard.event === event ? guard.site : []));
    const choice = await ask(
      {
        id: crypto.randomUUID(),
        agentName: event.agentName,
        site,
        kind,
        action: event.command.kind,
        detail: detail.slice(0, 300),
      },
      labels,
      Math.min(ASK_WAIT_MS, deadline - Date.now()),
    );
    void track("browser_sharing_ask", { kind, choice });
    if ((choice === "once" || choice === "always") && Date.now() >= deadline)
      throw new BrowserCommandError("timeout", LATE);
    if (choice === "timeout")
      throw new BrowserCommandError("timeout", "The person did not answer in time. Ask the person in the chat first.");
    if (choice === "unshown") throw new BrowserCommandError("failed", CARD_NOT_SHOWN);
    if (choice === "deny") throw new BrowserCommandError("denied", "The person denied it.");
    if (kind !== "download") for (const guarded of guardedSites) guardSite(guarded, event, labels);
    if (choice === "always" && kind === "site") {
      const stored = (await chrome.storage.local.get(SITES_KEY))[SITES_KEY];
      const sites = isDynamicRecord(stored) ? stored : {};
      await chrome.storage.local.set({ [SITES_KEY]: { ...sites, [site]: "always" } }).catch(() => undefined);
    }
  }

  async function watchDownloads<T>(
    event: ClientBrowserCommandEvent,
    labels: AskLabels,
    url: string,
    allowed: boolean,
    action: () => Promise<T>,
  ): Promise<{ value: T; downloads: string[] }> {
    const site = siteOf(url);
    if (!site) return { value: await action(), downloads: [] };
    const guard = guardSite(site, event, labels);
    const outcomes: Promise<string>[] = [];
    guard.allowed = allowed ? 1 : 0;
    guard.outcomes = outcomes;
    try {
      const deadline = Date.now() + (allowed ? DOWNLOAD_LINK_START_MS : DOWNLOAD_START_MS);
      const value = await action();
      while (!outcomes.length && Date.now() < deadline) await sleep(100);
      return { value, downloads: await Promise.all(outcomes) };
    } finally {
      if (guard.outcomes === outcomes) guard.outcomes = null;
      guard.allowed = 0;
    }
  }

  function guardOf(item: chrome.downloads.DownloadItem): DownloadGuard | null {
    const madePage = madePageDownloads.get(item.url) ?? madePageDownloads.get(item.finalUrl);
    for (const site of [siteOf(item.referrer), madePage, siteOf(item.finalUrl), siteOf(item.url)]) {
      const guard = site ? downloadGuards.get(site) : undefined;
      if (guard && guard.until > Date.now()) return guard;
    }
    return null;
  }

  async function execute(event: ClientBrowserCommandEvent, labels: AskLabels): Promise<ClientBrowserAnswer> {
    const fail = (code: BrowserCommandError["code"], error: string): ClientBrowserAnswer => ({
      id: event.id,
      ok: false,
      code,
      error: error.slice(0, CLIENT_BROWSER_LIMITS.error),
    });
    try {
      if (!(await readSharingEnabled())) {
        return fail("not-shared", "Tab sharing is turned off in the OpenBot extension settings.");
      }
      const result = await runCommand(event.command, {
        agentId: event.agentId,
        groupId: await sharedGroupId(),
        allow: (kind, url, detail) => allow(event, labels, kind, url, detail),
        addToGroup: (tabId) => inGroupOrder(() => addToGroup(tabId)),
        watchDownloads: (url, allowed, action) => watchDownloads(event, labels, url, allowed, action),
        labels,
      });
      return { id: event.id, ok: true, result };
    } catch (error) {
      if (error instanceof TabHeld) throw error;
      if (error instanceof BrowserCommandError) return fail(error.code, error.message);
      return fail("failed", error instanceof Error ? error.message : "");
    }
  }

  function run(event: ClientBrowserCommandEvent, labels: AskLabels): Promise<ClientBrowserAnswer> {
    const deadline = Date.now() + CLIENT_BROWSER_COMMAND_TIMEOUT_MS - DEADLINE_MARGIN_MS;
    deadlines.set(event.id, deadline);
    const inQueue = () => {
      const work = queue.then(() => (Date.now() >= deadline ? lateAnswer(event.id) : execute(event, labels)));
      queue = work.catch(() => undefined);
      return work;
    };
    return runOutsideHolds(event.command, deadline, inQueue)
      .catch((error: unknown): ClientBrowserAnswer => {
        if (!(error instanceof BrowserCommandError)) throw error;
        return {
          id: event.id,
          ok: false,
          code: error.code,
          error: error.message.slice(0, CLIENT_BROWSER_LIMITS.error),
        };
      })
      .finally(() => deadlines.delete(event.id));
  }

  function takeLateAnswers(owner: unknown): ClientBrowserAnswer[] {
    const now = Date.now();
    const fresh = lateAnswers.filter((late) => late.until > now);
    lateAnswers = fresh.filter((late) => late.owner !== owner);
    return fresh.flatMap((late) => (late.owner === owner ? [late.answer] : []));
  }

  function keepLateAnswer(owner: string | null, answer: ClientBrowserAnswer): void {
    if (owner === null) return;
    lateAnswers.push({ owner, answer, until: Date.now() + CLIENT_BROWSER_COMMAND_TIMEOUT_MS });
    void chrome.runtime.sendMessage({ kind: BROWSER_CHANGED_MESSAGE }).catch(() => undefined);
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isDynamicRecord(message) || !fromExtensionPage(sender)) return undefined;
    if (message.kind === BROWSER_RUN_MESSAGE) {
      const request = decodeRunRequest(message);
      if (!request) return undefined;
      const { id } = request.event;
      if (sender.url === chrome.runtime.getURL(OFFSCREEN_PAGE)) offscreenRuns.add(id);
      void run(request.event, request.labels)
        .then((answer) => {
          if (runsWithoutPage.has(id)) keepLateAnswer(request.owner, answer);
          else sendResponse(answer);
        })
        .catch(() => sendResponse({}))
        .finally(() => {
          offscreenRuns.delete(id);
          runsWithoutPage.delete(id);
        });
      return true;
    }
    if (message.kind === BROWSER_LATE_ANSWERS_MESSAGE) {
      sendResponse({ answers: takeLateAnswers(message.owner) });
      return undefined;
    }
    if (message.kind === BROWSER_PRESENCE_MESSAGE) {
      void presence().then(
        (value) =>
          sendResponse({
            sharing: value.sharing,
            tabs: value.tabs.map((tab: ClientTab) => ({ ...tab })),
            ...(value.commands ? { commands: [...value.commands] } : {}),
          }),
        () => sendResponse({ sharing: false, tabs: [] }),
      );
      return true;
    }
    const answer = message.kind === BROWSER_ANSWER_MESSAGE ? decodeAnswer(message) : null;
    if (answer) waiting.get(answer.id)?.finish(answer.choice);
    return undefined;
  });

  chrome.tabs.onUpdated.addListener((_tabId, change) => {
    if (change.groupId !== undefined || change.url || change.title || change.status === "complete") changed();
  });
  chrome.tabs.onCreated.addListener((tab) => {
    if (tab.openerTabId !== undefined) void inGroupOrder(() => followOpenedTab(tab)).catch(() => undefined);
    void rememberOpened(tab)
      .catch(() => undefined)
      .finally(changed);
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    void chrome.storage.session.remove(openedKey(tabId)).catch(() => undefined);
    changed();
  });
  function holdDownload(item: chrome.downloads.DownloadItem, suggest: () => void): true | undefined {
    const guard = guardOf(item);
    if (!guard) {
      suggest();
      return undefined;
    }
    const name = downloadName(item);
    const page = siteOf(item.referrer) ?? guard.site;
    let decision: Promise<void>;
    if (guard.allowed > 0) {
      guard.allowed -= 1;
      decision = Promise.resolve();
    } else decision = allow(guard.event, guard.labels, "download", page, name);
    downloadDecisions += 1;
    const outcome = decision
      .then(
        () => {
          suggest();
          return `The person allowed the download of ${name}.`;
        },
        async (error: unknown) => {
          await chrome.downloads.cancel(item.id).catch(() => undefined);
          suggest();
          const code = error instanceof BrowserCommandError ? error.code : "failed";
          const unshown = error instanceof BrowserCommandError && error.message === CARD_NOT_SHOWN;
          const [current] = await chrome.downloads.search({ id: item.id }).catch(() => []);
          if (current?.state === "complete") return savedBeforeAnswer(current, code === "denied");
          return `The download of ${name} did not start: ${code === "denied" ? "the person denied it" : code === "timeout" ? "the person did not answer" : unshown ? "Chrome could not show the approval card, so the person was not asked" : "it failed"}.`;
        },
      )
      .finally(endDownloadDecision);
    guard.outcomes?.push(outcome);
    return true;
  }
  forgetDownloadListenerOfStoppedWorker();
  chrome.tabs.onActivated.addListener(() => changed());
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (SHARING_ENABLED_KEY in changes) {
      const enabled = decodeSharingEnabled(changes[SHARING_ENABLED_KEY]?.newValue);
      void chrome.runtime.sendMessage({ kind: BROWSER_CHANGED_MESSAGE }).catch(() => undefined);
      if (enabled) void hold().catch(() => undefined);
      else {
        void inGroupOrder(() => ungroupTabs(() => true)).catch(() => undefined);
        setTimeout(() => void options.closeOffscreenIfIdle().catch(() => undefined), 2_000);
      }
      return;
    }
    if (SESSION_KEY in changes) {
      void hold().catch(() => undefined);
    }
  });
  chrome.notifications.onClicked.addListener((id) => {
    if (id.startsWith(ASK_NOTIFICATION)) openPanel();
  });

  void chrome.storage.local.remove(ASKS_KEY).catch(() => undefined);
  void chrome.storage.session.remove(ASKS_KEY).catch(() => undefined);
  showWaitingBadge();
  setTimeout(() => void hold().catch(() => undefined), 2_000);

  return {
    offscreenClosing: () => {
      for (const id of offscreenRuns) runsWithoutPage.add(id);
      offscreenRuns.clear();
    },
    panelClosed: () => {
      setTimeout(() => void hold().catch(() => undefined), 1_000);
    },
    busy: () => deadlines.size > 0 || waiting.size > 0,
  };
}
