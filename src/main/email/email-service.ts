import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { domainToASCII } from "node:url";
import type {
  EmailAccount,
  EmailAccountInput,
  EmailAccountPatch,
  EmailAccountRef,
  EmailAccountRefusal,
  EmailAccountResult,
  EmailApplyResult,
  EmailAttachmentInput,
  EmailChange,
  EmailDetectInput,
  EmailDraftInput,
  EmailDraftRef,
  EmailDraftResult,
  EmailEnhanceInput,
  EmailErrorCode,
  EmailFolder,
  EmailFolderRole,
  EmailListInput,
  EmailListPage,
  EmailLocateInput,
  EmailLocateResult,
  EmailMessage,
  EmailMessageLinkInput,
  EmailMessageLinkResult,
  EmailMessageRef,
  EmailMissingCopy,
  EmailOverview,
  EmailOwner,
  EmailPictureData,
  EmailPictureResult,
  EmailPictureUpload,
  EmailSaveResult,
  EmailSendInput,
  EmailSendResult,
  EmailSentFromResult,
  EmailServer,
  EmailSettings,
  EmailSignatureCardInput,
  EmailSignatureCardList,
  EmailSignatureDefault,
  EmailSignatureInput,
  EmailSignatureResult,
  EmailSignInInput,
  EmailSignInResult,
  EmailSuggestInput,
  EmailSyncStatus,
  EmailTemplateInput,
  EmailTemplateRef,
  EmailTemplateResult,
  EmailThread,
  EmailThreadInput,
} from "@openbot/contracts/ipc";
import {
  canSendFromEmailAddress,
  EMAIL_LIMITS,
  EMAIL_MICROSOFT_SIGN_IN,
  EMAIL_PICTURE_ERROR,
  isEmailAddress,
  ownsEmailAddress,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { redactBeforeSend, redactPostText, registerSecretValue } from "@openbot/logging";
import { Deferred, Effect, Exit, Fiber, Result, Scope, Semaphore } from "effect";
import type { FollowUpMail } from "../../backend/follow-ups/store";
import { startsAsHtmlPage } from "../../backend/mail-text";
import type { EmailAccountEntry, StoredEmailAccount } from "./email-account-store";
import { canSignIn, EmailAccountStore } from "./email-account-store";
import { findAliases } from "./email-aliases";
import {
  archiveFolder,
  createFolder,
  createTag,
  deleteFolder,
  deleteTag,
  folderIcon,
  type MessageChangeResult,
  markFolderRead,
  moveMessages,
  orderFolders,
  orderTags,
  type PreferenceChange,
  placesAfterDelete,
  placesAfterRename,
  renameFolder,
  rulesAfterDelete,
  rulesAfterRename,
  setDomainRule,
  setFlags,
  setFolderIcon,
  setKeywords,
  setRule,
  updateTag,
} from "./email-apply";
import { receiveArrivals } from "./email-arrivals";
import { downloadAttachment } from "./email-attachment";
import { BoundedCache, listedKey, messageKey, validityKey } from "./email-cache";
import { detectEmailSettings } from "./email-detect";
import { enhanceDictation } from "./email-dictation";
import {
  draftReplyHeaders,
  draftsFolder,
  knownDraftsFolder,
  removeDraft,
  unmarkDraft,
  writeDraft,
} from "./email-drafts";
import { emailError, logAccountCheckFailure, SMTP_OFF_REASON } from "./email-errors";
import {
  type FolderList,
  folderWithRole,
  listFolders,
  namedFolderRole,
  versionTracksChanges,
  versionValidity,
} from "./email-folders";
import { gmailConversationRefs, gmailLabels } from "./email-gmail";
import {
  closeImap,
  connectImap,
  failureContext,
  ImapPool,
  type ImapSession,
  imapSession,
  isGmail,
  type MailAccess,
} from "./email-imap";
import {
  type CachedListing,
  exactMatch,
  type ListedPage,
  type ListSearch,
  listMessages,
  locateThreadMessages,
  messageIdOf,
  searchesText,
  type TextSearch,
  textKind,
  textSearchOf,
  withoutFlags,
} from "./email-list";
import {
  MICROSOFT_REDIRECT_URL,
  type MicrosoftGrant,
  MicrosoftMail,
  MicrosoftTokens,
  signInAgainError,
} from "./email-microsoft";
import type {
  EmailArrivalListener,
  EmailConversationRefs,
  EmailError,
  EmailFiledSendResult,
  EmailService,
  EmailServiceOptions,
  EmailSignInFlow,
  EmailWorkflowSend,
  EmailWorkflowSendResult,
} from "./email-operations";
import { AGENTS_SEND_WITHOUT_ASKING, EmailPreferenceStore, type EmailPreferences } from "./email-preferences";
import { domainOf, microsoftPreset, OUTLOOK, presetForDomain, presetForHost } from "./email-presets";
import {
  earlierRecipient,
  type InFolder,
  isTextTruncated,
  type ReadMessage,
  readArrivalMessage,
  readThread,
  refreshOpenMailbox,
} from "./email-read";
import {
  appendSent,
  type ComposedMessage,
  composeMessage,
  type EmailAutoSubmitted,
  hasSentCopy,
  type MailFile,
  markAnswered,
  newestSentCopies,
  replyHeaders,
  SmtpPool,
  sentFolder,
  verifySmtp,
} from "./email-send";
import { EmailSnapshotFile } from "./email-snapshot";
import { suggestReplies } from "./email-suggest";
import { createEmailSync, type EmailPageInput, type EmailSync, type EmailSyncSnapshot } from "./email-sync";
import { EmailTemplateStore } from "./email-template-store";
import { hasReplyPrefix } from "./email-text";
import {
  type CachedThread,
  EmailThreadCache,
  EmailThreadFiles,
  type FlagChange,
  threadKey,
} from "./email-thread-cache";
import { type ListedMessage, summarizeThreads } from "./email-threads";
import { EmailThrottle } from "./email-throttle";
import { type EmailArrival, EmailWatcher } from "./email-watcher";

const HUES = [155, 75, 300, 25, 240, 95, 200, 340] as const;
const SERVER_COPY_WAITS_MS = [0, 1_000, 1_000, 2_000] as const;
const SENDER_CHECK_TIMEOUT_MS = 8_000;
const QUIT_SAVE_TIMEOUT_MS = 3_000;
const MISSING_COPY_SHOWN_MS = 24 * 60 * 60_000;
const SENT_RETRY_WAITS_MS = [15_000, 30_000, 60_000, 120_000] as const;
const LISTING_CACHE_SIZE = 5_000;
const MESSAGE_CACHE_SIZE = 120;
const THREAD_CACHE_COUNT = 400;
const THREAD_CACHE_BYTES = 48_000_000;
const THREAD_FILE_BYTES = 24_000_000;
const THREAD_RECHECK_MS = 60_000;
const THREAD_MIN_RECHECK_MS = 5_000;
const THREAD_SAVE_DELAY_MS = 5_000;
const PREFETCH_THREADS = 20;
const MORE_PAGE_CACHE_SIZE = 60;
const LISTED_ID_CACHE_SIZE = 2_000;
const MORE_PAGE_FRESH_MS = 60_000;
const CONNECTION_CODES: ReadonlySet<EmailErrorCode> = new Set([
  "auth",
  "app-password",
  "oauth-only",
  "network",
  "tls",
  "timeout",
]);

function nextHue(accounts: readonly StoredEmailAccount[]): number {
  const used = new Set(accounts.map((account) => account.hue));
  return HUES.find((hue) => !used.has(hue)) ?? HUES[accounts.length % HUES.length] ?? HUES[0];
}

function providerIdFor(address: string, imap: EmailServer): string | null {
  return presetForHost(imap.host)?.providerId ?? presetForDomain(domainOf(address))?.providerId ?? null;
}

function sameServer(left: EmailServer, right: EmailServer): boolean {
  return left.host === right.host && left.port === right.port && left.security === right.security;
}

function aliasesOf(address: string, aliases: readonly string[]): string[] {
  const own = new Set([address.toLowerCase()]);
  return aliases.flatMap((alias) => {
    const trimmed = alias.trim();
    const key = trimmed.toLowerCase();
    if (own.has(key)) return [];
    own.add(key);
    return [trimmed];
  });
}

function sameOwner(left: EmailOwner, right: EmailOwner): boolean {
  return (
    left.catchAll === right.catchAll &&
    left.aliases.length === right.aliases.length &&
    left.aliases.every((alias, index) => alias === right.aliases[index])
  );
}

function gmailCanReplaceSender(account: StoredEmailAccount, from: string): boolean {
  const comparableInSent = domainToASCII(domainOf(from)) === domainOf(from);
  const signedInAs = isEmailAddress(account.username) ? account.username : account.address;
  return account.savesSent && comparableInSent && from.toLowerCase() !== signedInAs.toLowerCase();
}

interface MorePage {
  readonly page: ListedPage;
  readonly version: string | null;
  readonly at: number;
}

const LOCATE_FOLDER_LIMIT = 60;
const LOCATE_ROLE_RANK: Readonly<Record<EmailFolderRole, number>> = {
  inbox: 0,
  archive: 1,
  all: 2,
  sent: 3,
  flagged: 7,
  junk: 5,
  trash: 6,
  drafts: 8,
};
const LOCATE_PLAIN_RANK = 4;
const LOCATE_COPY_ROLES: ReadonlySet<EmailFolderRole | null> = new Set(["all", "flagged"]);
const LOCATE_FOLDER_ERRORS: ReadonlySet<EmailErrorCode> = new Set(["missing", "server"]);

function foldersToSearch(list: FolderList): EmailFolder[] {
  const rank = (folder: EmailFolder) => (folder.role === null ? LOCATE_PLAIN_RANK : LOCATE_ROLE_RANK[folder.role]);
  return list.folders
    .filter((folder) => folder.selectable)
    .sort((left, right) => rank(left) - rank(right))
    .slice(0, LOCATE_FOLDER_LIMIT);
}

const REMOVED_ROLES = ["trash", "junk", "archive"] as const;

function removedFolderRole({ role, name }: EmailFolder) {
  const known = role ?? namedFolderRole(name);
  return REMOVED_ROLES.find((removed) => removed === known) ?? null;
}

function foldersForMovedMail(list: FolderList): EmailFolder[] {
  const removed = list.folders.filter((folder) => removedFolderRole(folder) !== null);
  const isRemoved = (path: string) =>
    removed.some((folder) => path === folder.path || (list.delimiter && path.startsWith(folder.path + list.delimiter)));
  return list.folders.filter(
    (folder) => folder.selectable && (folder.role === "inbox" || (folder.role === null && !isRemoved(folder.path))),
  );
}

function answersRequest(sent: EmailMessage, request: EmailMessage): boolean {
  const recipients = [...sent.to, ...sent.cc, ...(sent.bcc ?? [])].flatMap(({ address }) =>
    address ? [address.toLowerCase()] : [],
  );
  const requesters = [request.from, ...(request.replyTo ?? [])].map(({ address }) => address.toLowerCase());
  return recipients.length === 0 || recipients.some((address) => requesters.includes(address));
}

function morePageKey(input: EmailListInput): string | null {
  if (input.query !== undefined || input.before === undefined) return null;
  return messageKey(
    validityKey(
      { accountId: input.accountId, folderPath: input.folderPath },
      `${input.flag ?? ""}:${input.tagId ?? ""}`,
    ),
    input.before,
  );
}

interface FlagPatch extends FlagChange {
  readonly refs: readonly EmailMessageRef[];
}

function withoutDraft({ draft: _draft, ...message }: ReadMessage["message"]): ReadMessage["message"] {
  return message;
}

function replySubject(subject: string): string {
  return hasReplyPrefix(subject) ? subject : `Re: ${subject}`;
}

interface MailText {
  subject: string;
  text: string;
}

function redactedMail({ subject, text }: MailText, redact: (value: string) => string): MailText {
  return { subject: redact(subject), text: redact(text) };
}

function failed(error: EmailError): { ok: false; error: EmailErrorCode } {
  return { ok: false, error: error.code };
}

function accountRefused({ code, reason }: EmailError): EmailAccountRefusal {
  return { ok: false, error: code, ...(reason === undefined ? {} : { reason }) };
}

const testAccount = Effect.fn("EmailService.testAccount")(function* (access: MailAccess) {
  const savesSent = yield* Effect.acquireUseRelease(
    connectImap(access, false).pipe(
      Effect.tapError((error) => Effect.sync(() => logAccountCheckFailure("imap", error))),
    ),
    (client) =>
      "tokens" in access
        ? imapSession(client, failureContext(access.account)).withMailbox("INBOX", () => Effect.succeed(false))
        : Effect.succeed(isGmail(client)),
    (client) => closeImap(client),
  );
  yield* verifySmtp(access).pipe(
    Effect.catch((error) =>
      "tokens" in access && error.reason === SMTP_OFF_REASON ? Effect.asVoid(access.tokens.send) : Effect.fail(error),
    ),
    Effect.tapError((error) => Effect.sync(() => logAccountCheckFailure("smtp", error))),
  );
  return savesSent;
});

function signInFailure(error: EmailError): string {
  return error.code === "oauth-only" ? sourceText("error.email.microsoftRefused") : error.message;
}

export function createEmailService(options: EmailServiceOptions): EmailService {
  const accounts = new EmailAccountStore({
    path: join(options.directory, "email-accounts.json"),
    cipher: options.cipher,
  });
  const preferences = new EmailPreferenceStore(join(options.directory, "email-preferences.json"));
  const templateStore = new EmailTemplateStore({ directory: options.directory });
  const snapshotFile = new EmailSnapshotFile({
    path: join(options.directory, "email-cache.bin"),
    cipher: options.cipher,
  });
  const microsoft = new MicrosoftMail(options.microsoft?.fetch ?? fetch);
  const microsoftTokens = new MicrosoftTokens(microsoft, {
    refreshToken: (accountId) => accounts.get(accountId)?.refreshToken ?? null,
    replace: (accountId, used, next) =>
      Effect.asVoid(
        accounts.update(accountId, (latest) =>
          latest.refreshToken === used
            ? { account: latest.account, password: { refreshToken: next } }
            : { account: latest.account },
        ),
      ),
  });
  const throttle = new EmailThrottle(() => syncChanged());
  const pool = new ImapPool(throttle);
  const smtp = new SmtpPool();
  const listings = new BoundedCache<CachedListing>(LISTING_CACHE_SIZE);
  const slowKnownTextChecks = new Set<string>();
  const slowRandomTextChecks = new Set<string>();
  const messages = new BoundedCache<ReadMessage>(MESSAGE_CACHE_SIZE);
  const threads = new EmailThreadCache({ count: THREAD_CACHE_COUNT, bytes: THREAD_CACHE_BYTES });
  const threadFiles = new EmailThreadFiles({
    directory: join(options.directory, "email-threads"),
    replacedPath: join(options.directory, "email-threads.bin"),
    cipher: options.cipher,
    maxBytes: THREAD_FILE_BYTES,
  });
  const reading = new Map<string, Deferred.Deferred<void>>();
  const morePages = new BoundedCache<MorePage>(MORE_PAGE_CACHE_SIZE);
  const listedIds = new BoundedCache<string | null>(LISTED_ID_CACHE_SIZE);
  const moreRuns = new Map<string, Deferred.Deferred<void>>();
  const listGenerations = new Map<string, number>();
  const prefetching = new Set<string>();
  let savedThreads = threads.revision();
  let threadSaveQueued = false;
  const background = Scope.makeUnsafe("parallel");
  const states = new Map<string, EmailErrorCode | null>();
  const serverFilesSent = new Map<string, boolean>();
  const sentDrafts = new Set<string>();
  const missingCopies = new Map<EmailMissingCopy, number>();
  const loading = Semaphore.makeUnsafe(1);
  let loaded = false;
  let disposed = false;
  let arrivalListener: EmailArrivalListener | null = null;

  const sync: EmailSync = createEmailSync(
    {
      accountIds: () => accounts.list().flatMap((entry) => (canSignIn(entry) ? [entry.account.id] : [])),
      listFolders: (accountId) => withSession(accountId, (session) => listFolders(session, accountId)),
      listPage: (input) =>
        withSession(input.accountId, (session) => firstPage(session, input)).pipe(
          Effect.tap((page) => Effect.sync(() => prefetchLater(input, page))),
        ),
      notify: () => options.onChanged(),
      save: (snapshot) => snapshotFile.write(snapshot),
      paused: (accountId) => throttle.cooling(accountId),
      progressed: () => syncChanged(),
    },
    background,
  );

  function syncStatus(): EmailSyncStatus[] {
    return accounts.list().map(({ account }) => {
      const progress = sync.progress(account.id);
      const until = throttle.until(account.id);
      return {
        accountId: account.id,
        loaded: progress?.loaded ?? 0,
        total: progress?.total ?? 0,
        retryAt: until === null ? null : new Date(until).toISOString(),
      };
    });
  }

  let sentStatus = "[]";
  function syncChanged(): void {
    if (disposed) return;
    const status = syncStatus();
    const encoded = JSON.stringify(status);
    if (encoded === sentStatus) return;
    sentStatus = encoded;
    options.onSyncChanged(status);
  }

  const watcher = new EmailWatcher({
    rules: (accountId) => preferences.get().rules.filter((rule) => rule.accountId === accountId),
    domainRules: (accountId) => preferences.get().domainRules.filter((rule) => rule.accountId === accountId),
    onMail: (accountId) => sync.kick(accountId),
    wantsArrivals: (accountId) => arrivalListener?.wants(accountId) === true,
    onArrived: (found) => {
      const listener = arrivalListener;
      if (!listener || disposed) return;
      const own = accounts.list().map((entry) => entry.account);
      const foreign = found.filter((arrival) => {
        const account = accounts.get(arrival.accountId)?.account;
        if (account === undefined || ownsEmailAddress(account, arrival.from.address)) return false;
        if (arrival.automatic === "auto-replied") return false;
        return !arrival.automatic || !own.some((other) => ownsEmailAddress(other, arrival.from.address));
      });
      if (foreign.length > 0) listener.arrived(foreign);
    },
    onState: (accountId, error) => {
      if (error === "oauth-only") microsoftTokens.drop(accountId);
      if (states.get(accountId) === error) return;
      states.set(accountId, error);
      options.onChanged();
    },
    throttle,
  });

  const load = loading.withPermit(
    Effect.suspend(() => {
      if (loaded) return Effect.void;
      return Effect.all([accounts.load(), preferences.load(), templateStore.load()], {
        concurrency: "unbounded",
        discard: true,
      }).pipe(
        Effect.andThen(restoreSnapshot),
        Effect.tap(() =>
          Effect.sync(() => {
            loaded = true;
          }),
        ),
      );
    }),
  );

  const restoreSnapshot = Effect.suspend(() => {
    if (!preferences.get().enabled) return threadFiles.remove();
    return Effect.flatMap(
      Effect.all([snapshotFile.read(), threadFiles.read()], { concurrency: "unbounded" }),
      ([saved, savedThreadList]) =>
        Effect.suspend(() => {
          threads.restore(savedThreadList, new Set(accounts.list().map((entry) => entry.account.id)));
          savedThreads = threads.revision();
          if (saved) {
            sync.restore(saved);
            restoreListings(saved.pages);
          }
          return threadFiles.write(threads.newestFirst());
        }),
    );
  });

  const saveThreads = Effect.suspend(() => {
    threadSaveQueued = false;
    const revision = threads.revision();
    if (revision === savedThreads || !preferences.get().enabled) return Effect.void;
    savedThreads = revision;
    return threadFiles.write(threads.newestFirst());
  });

  function persistThreadsLater(): void {
    if (threadSaveQueued || !caching()) return;
    threadSaveQueued = true;
    Effect.runFork(Effect.forkIn(Effect.andThen(Effect.sleep(THREAD_SAVE_DELAY_MS), saveThreads), background));
  }

  function dropThreads(accountId: string): void {
    messages.dropAccount(accountId);
    threads.dropAccount(accountId);
    persistThreadsLater();
  }

  function restoreListings(pages: EmailSyncSnapshot["pages"]): void {
    for (const { input, page, version } of pages) {
      const uidValidity = version?.split(":")[0];
      if (!uidValidity || !accounts.get(input.accountId)) continue;
      const box = validityKey(input, uidValidity);
      for (const message of page.messages)
        if (!startsAsHtmlPage(message.preview)) listings.set(messageKey(box, message.uid), withoutFlags(message));
    }
  }

  function accessOf(entry: EmailAccountEntry): MailAccess | null {
    if (entry.refreshToken !== null) return { account: entry.account, tokens: microsoftTokens.of(entry.account.id) };
    return entry.password === null ? null : { account: entry.account, password: entry.password };
  }

  function requireAccess(accountId: string): Effect.Effect<MailAccess, EmailError> {
    return Effect.suspend(() => {
      const entry = accounts.get(accountId);
      if (!entry) return Effect.fail(emailError("missing"));
      const access = accessOf(entry);
      return access ? Effect.succeed(access) : Effect.fail(emailError("auth"));
    });
  }

  function usesMicrosoft(entry: EmailAccountEntry | undefined): boolean {
    if (entry === undefined || entry.password !== null) return false;
    return entry.refreshToken !== null || entry.account.providerId === OUTLOOK.providerId;
  }

  function view({ aliasesFound: _found, ...account }: StoredEmailAccount): EmailAccount {
    const errorCode = states.get(account.id) ?? null;
    return {
      ...account,
      state: errorCode ? "error" : "ok",
      errorCode,
      ...(usesMicrosoft(accounts.get(account.id)) ? { signIn: EMAIL_MICROSOFT_SIGN_IN } : {}),
    };
  }

  function track<A>(accountId: string, effect: Effect.Effect<A, EmailError>): Effect.Effect<A, EmailError> {
    return effect.pipe(
      Effect.mapError((error) => {
        if (error.code !== "oauth-only" || !usesMicrosoft(accounts.get(accountId))) return error;
        microsoftTokens.drop(accountId);
        return signInAgainError();
      }),
      Effect.tap(() => Effect.sync(() => states.set(accountId, null))),
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (CONNECTION_CODES.has(error.code)) states.set(accountId, error.code);
        }),
      ),
    );
  }

  function withSession<A>(
    accountId: string,
    operation: (session: ImapSession, access: MailAccess) => Effect.Effect<A, EmailError>,
    mailbox: string | null = null,
  ): Effect.Effect<A, EmailError> {
    return Effect.flatMap(requireAccess(accountId), (access) =>
      track(
        accountId,
        pool.use(access, (session) => operation(session, access), mailbox),
      ),
    );
  }

  function untrackedSession<A>(
    accountId: string,
    operation: (session: ImapSession) => Effect.Effect<A, EmailError>,
    mailbox: string,
  ): Effect.Effect<A, EmailError> {
    return Effect.flatMap(requireAccess(accountId), (access) => pool.use(access, operation, mailbox));
  }

  function rememberIds(accountId: string, listed: readonly ListedMessage[]): void {
    for (const message of listed)
      listedIds.set(listedKey({ accountId, folderPath: message.folderPath }, message.uid), message.messageId);
  }

  function listedIdsOf(accountId: string, refs: readonly EmailMessageRef[]): string[] | null {
    const ids: string[] = [];
    for (const ref of refs) {
      const id = listedIds.get(listedKey({ accountId, folderPath: ref.folderPath }, ref.uid));
      if (id === undefined) return null;
      if (id !== null) ids.push(id);
    }
    return ids;
  }

  function emptyFolder(accountId: string, folderPath: string): boolean {
    return (
      sync.cachedFolders(accountId)?.folders.some((folder) => folder.path === folderPath && folder.total === 0) ?? false
    );
  }

  const folderList = Effect.fn("EmailService.folderList")(function* (
    session: ImapSession,
    accountId: string,
    refresh: boolean,
  ) {
    const cached = sync.cachedFolders(accountId);
    if (cached && !refresh) return cached;
    const list = yield* listFolders(session, accountId);
    sync.putFolders(accountId, list);
    return list;
  });

  const firstPage = Effect.fn("EmailService.firstPage")(function* (session: ImapSession, input: EmailPageInput) {
    yield* knownFolders(session, input.accountId, [input.folderPath]);
    return yield* listMessages(
      session,
      { accountId: input.accountId, folderPath: input.folderPath },
      { query: undefined, before: undefined, tagId: input.tagId, flag: input.flag },
      listings,
    );
  });

  const knownFolders = Effect.fn("EmailService.knownFolders")(function* (
    session: ImapSession,
    accountId: string,
    paths: readonly string[],
  ) {
    const cached = yield* folderList(session, accountId, false);
    if (hasFolders(cached, paths)) return cached;
    const fresh = yield* folderList(session, accountId, true);
    if (!hasFolders(fresh, paths)) return yield* emailError("missing");
    return fresh;
  });

  function hasFolders(list: FolderList, paths: readonly string[]): boolean {
    return paths.every((path) => list.folders.some((folder) => folder.path === path && folder.selectable));
  }

  function restartWatcher(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (disposed) return Effect.void;
      if (!preferences.get().enabled) return Effect.andThen(watcher.stop(), sync.stop());
      const accesses = accounts.list().flatMap((entry) => {
        const access = accessOf(entry);
        return access ? [access] : [];
      });
      return Effect.andThen(watcher.restart(accesses), sync.start());
    });
  }

  function forget(accountId: string): Effect.Effect<void> {
    return Effect.suspend(() => {
      sync.forget(accountId);
      throttle.forget(accountId);
      microsoftTokens.drop(accountId);
      states.delete(accountId);
      serverFilesSent.delete(accountId);
      listings.dropAccount(accountId);
      messages.dropAccount(accountId);
      listedIds.dropAccount(accountId);
      threads.dropAccount(accountId);
      morePages.dropAccount(accountId);
      slowKnownTextChecks.delete(accountId);
      slowRandomTextChecks.delete(accountId);
      return Effect.all([pool.close(accountId), smtp.close(accountId), sync.flush(), saveThreads], {
        concurrency: "unbounded",
        discard: true,
      });
    });
  }

  const changed = Effect.sync(() => options.onChanged());
  const templatesChanged = Effect.sync(() => options.onTemplatesChanged());

  const detectAliases = Effect.fn("EmailService.detectAliases")(function* (accountId: string) {
    const entry = accounts.get(accountId);
    if (!entry || entry.account.aliasesFound || !canSignIn(entry)) return;
    const address = entry.account.address;
    const found = yield* withSession(accountId, (session) =>
      Effect.flatMap(folderList(session, accountId, false), (list) => findAliases(session, list, address)),
    );
    const saved = yield* accounts.update(accountId, (latest) =>
      latest.account.aliasesFound
        ? { account: latest.account }
        : {
            account: {
              ...latest.account,
              aliases: aliasesOf(address, [...latest.account.aliases, ...found.aliases]).slice(0, EMAIL_LIMITS.aliases),
              aliasesFound: true,
              catchAll: latest.account.catchAll || found.catchAll,
            },
          },
    );
    if (!saved || sameOwner(entry.account, saved.account)) return;
    dropThreads(accountId);
    yield* changed;
  });

  function detectAliasesLater(accountIds: readonly string[]): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (disposed || !preferences.get().enabled || accountIds.length === 0) return Effect.void;
      const detection = Effect.forEach(accountIds, (accountId) => detectAliases(accountId).pipe(Effect.ignore), {
        discard: true,
      });
      return Effect.asVoid(Effect.forkIn(detection, background));
    });
  }

  const accountFolders = Effect.fn("EmailService.accountFolders")(function* (entry: EmailAccountEntry) {
    const accountId = entry.account.id;
    const none: EmailFolder[] = [];
    if (!canSignIn(entry)) {
      states.set(accountId, "auth");
      return none;
    }
    const listed = yield* Effect.result(sync.folders(accountId));
    if (Result.isSuccess(listed)) return listed.success.folders;
    return sync.cachedFolders(accountId)?.folders ?? [];
  });

  const settings = Effect.fn("EmailService.settings")(function* () {
    yield* load;
    return { enabled: preferences.get().enabled } satisfies EmailSettings;
  });

  const setSettings = Effect.fn("EmailService.setSettings")(function* (input: EmailSettings) {
    yield* load;
    if (preferences.get().enabled === input.enabled) return input;
    yield* preferences.update((current) => ({ ...current, enabled: input.enabled }));
    if (!input.enabled) options.onMailboxRemoved?.(null);
    yield* restartWatcher();
    if (!input.enabled) {
      threads.clear();
      messages.clear();
      listedIds.clear();
      morePages.clear();
      savedThreads = threads.revision();
      yield* Effect.all([pool.closeAll(), smtp.closeAll(), threadFiles.remove()], {
        concurrency: "unbounded",
        discard: true,
      });
    }
    yield* changed;
    return input;
  });

  const defaultAccountId = (): string | null => {
    const entries = accounts.list();
    const preferred = preferences.get().defaultAccountId;
    return entries.some((entry) => entry.account.id === preferred) ? preferred : (entries[0]?.account.id ?? null);
  };

  function shownMissingCopies(): Pick<EmailOverview, "missingCopies"> {
    for (const [copy, until] of missingCopies)
      if (until <= Date.now() || !accounts.get(copy.accountId)) missingCopies.delete(copy);
    const shown = [...missingCopies.keys()].slice(-EMAIL_LIMITS.missingCopies);
    return shown.length > 0 ? { missingCopies: shown } : {};
  }

  const overview = Effect.fn("EmailService.overview")(function* () {
    yield* load;
    const entries = accounts.list();
    const folders = yield* Effect.forEach(entries, accountFolders, { concurrency: "unbounded" });
    const prefs = preferences.get();
    return {
      accounts: entries.map((entry) => view(entry.account)),
      defaultAccountId: defaultAccountId(),
      folders: folders.flat().map((folder) => ({ ...folder, icon: folderIcon(prefs.icons, folder) })),
      tags: prefs.tags,
      rules: prefs.rules,
      domainRules: prefs.domainRules,
      order: prefs.order,
      sync: syncStatus(),
      ...shownMissingCopies(),
    };
  });

  const addAccount = Effect.fn("EmailService.addAccount")(function* (input: EmailAccountInput) {
    yield* load;
    const address = input.address.trim();
    const existing = accounts.list().map((entry) => entry.account);
    if (existing.some((account) => account.address.toLowerCase() === address.toLowerCase()))
      return { ok: false, error: "duplicate" } satisfies EmailAccountResult;
    if (existing.length >= EMAIL_LIMITS.accounts) return { ok: false, error: "limit" } satisfies EmailAccountResult;
    registerSecretValue(input.password, { allowShort: true });
    const candidate: StoredEmailAccount = {
      id: randomUUID(),
      address,
      name: input.name.trim(),
      hue: nextHue(existing),
      username: input.username.trim(),
      imap: input.imap,
      smtp: input.smtp,
      providerId: providerIdFor(address, input.imap),
      savesSent: false,
      aliases: [],
      aliasesFound: false,
      catchAll: false,
    };
    const tested = yield* Effect.result(testAccount({ account: candidate, password: input.password }));
    if (Result.isFailure(tested)) return accountRefused(tested.failure) satisfies EmailAccountResult;
    const entry = yield* accounts.add(
      { ...candidate, savesSent: tested.success },
      input.password,
      EMAIL_LIMITS.accounts,
    );
    if (typeof entry === "string") return { ok: false, error: entry } satisfies EmailAccountResult;
    yield* accountConnected(entry);
    return { ok: true, account: view(entry.account) } satisfies EmailAccountResult;
  });

  const accountConnected = Effect.fn("EmailService.accountConnected")(function* ({ account }: EmailAccountEntry) {
    states.set(account.id, null);
    yield* restartWatcher();
    yield* detectAliasesLater([account.id]);
    yield* changed;
  });

  function accountAt(address: string): EmailAccountEntry | undefined {
    return accounts.list().find((entry) => entry.account.address.toLowerCase() === address.toLowerCase());
  }

  const saveMicrosoftAccount = Effect.fn("EmailService.saveMicrosoftAccount")(function* (
    account: StoredEmailAccount,
    refreshToken: string,
  ) {
    const existing = accountAt(account.address);
    if (!existing) {
      const added = yield* accounts.add(account, { refreshToken }, EMAIL_LIMITS.accounts);
      return typeof added === "string" ? yield* emailError(added) : yield* accountConnected(added);
    }
    const { username, imap, smtp, providerId, savesSent } = account;
    const saved = yield* accounts.update(existing.account.id, (latest) => ({
      account: { ...latest.account, username, imap, smtp, providerId, savesSent },
      password: { refreshToken },
    }));
    if (!saved) return yield* emailError("missing");
    yield* forget(saved.account.id);
    yield* accountConnected(saved);
  });

  const connectMicrosoft = Effect.fn("EmailService.connectMicrosoft")(function* (
    address: string,
    { accessToken, refreshToken }: MicrosoftGrant,
  ) {
    if (refreshToken === null) return yield* emailError("server");
    const preset = microsoftPreset(address);
    const existing = accountAt(address)?.account;
    const account: StoredEmailAccount = {
      id: randomUUID(),
      name: "",
      hue: nextHue(accounts.list().map((entry) => entry.account)),
      aliases: [],
      aliasesFound: false,
      catchAll: false,
      ...existing,
      address: existing?.address ?? address,
      username: address,
      imap: options.microsoft?.servers?.imap ?? preset.imap,
      smtp: options.microsoft?.servers?.smtp ?? preset.smtp,
      providerId: preset.providerId,
      savesSent: false,
    };
    let latest = refreshToken;
    const mail = Effect.succeed(accessToken);
    const send = Effect.map(microsoft.refreshSend(refreshToken), (grant) => {
      latest = grant.refreshToken ?? latest;
      return grant.accessToken;
    });
    yield* testAccount({ account, tokens: { mail, renewMail: mail, send } });
    yield* Effect.uninterruptible(saveMicrosoftAccount(account, latest));
  });

  const startSignIn = Effect.fn("EmailService.startSignIn")(function* (
    input: EmailSignInInput,
    redirectUrl = MICROSOFT_REDIRECT_URL,
  ) {
    yield* load;
    const address = input.address.trim();
    if (!accountAt(address) && accounts.list().length >= EMAIL_LIMITS.accounts) return yield* emailError("limit");
    const page = microsoft.signInPage(address, redirectUrl);
    let result: EmailSignInResult | null = null;
    let connecting: Fiber.Fiber<void> | null = null;
    const end = (error: string | null) => {
      result ??= { error };
    };
    return {
      pageUrl: page.url,
      result: () => result,
      receive: (query) => {
        const code = query.get("code");
        if (code) registerSecretValue(code);
        if (result !== null || connecting !== null || query.get("state") !== page.state) return false;
        if (!code) {
          end(sourceText("error.email.microsoftDeclined"));
          return true;
        }
        const connect = microsoft.redeem(code, page.verifier, redirectUrl).pipe(
          Effect.flatMap((grant) => connectMicrosoft(address, grant)),
          Effect.match({ onFailure: (error) => end(signInFailure(error)), onSuccess: () => end(null) }),
          Effect.ensuring(Effect.sync(() => end(sourceText("error.mcp.relayEnded")))),
        );
        connecting = Effect.runSync(Effect.forkIn(connect, background));
        return true;
      },
      cancel: Effect.suspend(() => {
        end(sourceText("error.mcp.relayEnded"));
        return connecting === null ? Effect.void : Effect.asVoid(Fiber.interrupt(connecting));
      }),
    } satisfies EmailSignInFlow;
  });

  const updateAccount = Effect.fn("EmailService.updateAccount")(function* (patch: EmailAccountPatch) {
    yield* load;
    const entry = accounts.get(patch.accountId);
    if (!entry) return { ok: false, error: "missing" } satisfies EmailAccountResult;
    const current = entry.account;
    const imap = patch.imap ?? current.imap;
    const smtp = patch.smtp ?? current.smtp;
    const username = patch.username?.trim() ?? current.username;
    const reconnect =
      patch.password !== undefined ||
      username !== current.username ||
      !sameServer(imap, current.imap) ||
      !sameServer(smtp, current.smtp);
    const next: StoredEmailAccount = {
      ...current,
      name: patch.name?.trim() ?? current.name,
      hue: patch.hue ?? current.hue,
      username,
      imap,
      smtp,
      providerId: sameServer(imap, current.imap) ? current.providerId : providerIdFor(current.address, imap),
      aliases: patch.aliases ? aliasesOf(current.address, patch.aliases) : current.aliases,
      aliasesFound: current.aliasesFound || patch.aliases !== undefined || patch.catchAll !== undefined,
      catchAll: patch.catchAll ?? current.catchAll,
    };
    const serverMoved = !sameServer(imap, current.imap) || !sameServer(smtp, current.smtp);
    if (serverMoved && patch.password === undefined) return { ok: false, error: "auth" } satisfies EmailAccountResult;
    if (reconnect) {
      const password = patch.password ?? entry.password;
      if (password === null) return { ok: false, error: "auth" } satisfies EmailAccountResult;
      registerSecretValue(password, { allowShort: true });
      const tested = yield* Effect.result(testAccount({ account: next, password }));
      if (Result.isFailure(tested)) return accountRefused(tested.failure) satisfies EmailAccountResult;
      next.savesSent = tested.success;
    }
    const saved = yield* accounts.update(patch.accountId, (latest) => {
      const account: StoredEmailAccount = {
        ...next,
        aliases: patch.aliases ? next.aliases : latest.account.aliases,
        aliasesFound: next.aliasesFound || latest.account.aliasesFound,
        catchAll: patch.catchAll ?? latest.account.catchAll,
      };
      return patch.password === undefined ? { account } : { account, password: patch.password };
    });
    if (!saved) return { ok: false, error: "missing" } satisfies EmailAccountResult;
    if (!sameOwner(current, saved.account)) {
      options.onMailboxRemoved?.(patch.accountId);
      dropThreads(patch.accountId);
    }
    if (reconnect) {
      yield* forget(patch.accountId);
      states.set(patch.accountId, null);
      yield* restartWatcher();
    }
    yield* changed;
    return { ok: true, account: view(saved.account) } satisfies EmailAccountResult;
  });

  const removeAccount = Effect.fn("EmailService.removeAccount")(function* (ref: EmailAccountRef) {
    yield* load;
    const removed = yield* accounts.remove(ref.accountId);
    if (!removed) return { ok: false, error: "missing" } satisfies EmailApplyResult;
    options.onMailboxRemoved?.(ref.accountId);
    yield* forget(ref.accountId);
    yield* preferences.update((current) => ({
      ...current,
      defaultAccountId: current.defaultAccountId === ref.accountId ? null : current.defaultAccountId,
      rules: current.rules.filter((rule) => rule.accountId !== ref.accountId),
      domainRules: current.domainRules.filter((rule) => rule.accountId !== ref.accountId),
      icons: current.icons.filter((entry) => entry.accountId !== ref.accountId),
      order: { ...current.order, folders: current.order.folders.filter((entry) => entry.accountId !== ref.accountId) },
    }));
    yield* templateStore.forgetAccount(ref.accountId);
    yield* restartWatcher();
    yield* changed;
    yield* templatesChanged;
    return { ok: true, id: null, refs: [] } satisfies EmailApplyResult;
  });

  const list = Effect.fn("EmailService.list")(function* (input: EmailListInput) {
    yield* load;
    const tagId = input.tagId;
    if (tagId !== undefined && !preferences.get().tags.some((tag) => tag.id === tagId))
      return { threads: [], next: null } satisfies EmailListPage;
    const access = yield* requireAccess(input.accountId);
    const first = input.query === undefined && input.before === undefined;
    const page: ListedPage = first
      ? yield* sync.page({
          accountId: input.accountId,
          folderPath: input.folderPath,
          ...(input.tagId === undefined ? {} : { tagId: input.tagId }),
          ...(input.flag === undefined ? {} : { flag: input.flag }),
        })
      : yield* morePage(input);
    prefetchNextPage(input, page);
    rememberIds(input.accountId, page.messages);
    const summaries = summarizeThreads(
      input.accountId,
      input.folderPath,
      access.account,
      page.messages.filter((message) => !isSentDraft(input.accountId, message)),
      preferences.get().tags,
      rolePath(input.accountId, ["sent"]),
    );
    return {
      threads: summaries.slice(0, EMAIL_LIMITS.page),
      next: page.next,
      ...(page.unsearchable ? { unsearchable: true } : {}),
    } satisfies EmailListPage;
  });

  const checkText = Effect.fn("EmailService.checkText")(function* <A>(
    input: EmailListInput,
    slowChecks: Set<string>,
    check: (session: ImapSession) => Effect.Effect<A, EmailError>,
    unknown: A,
  ) {
    if (slowChecks.has(input.accountId)) return unknown;
    const access = yield* requireAccess(input.accountId);
    return yield* pool
      .use(
        access,
        (session) => (slowChecks.has(input.accountId) ? Effect.succeed(unknown) : check(session)),
        input.folderPath,
      )
      .pipe(
        Effect.catch((error: EmailError) =>
          Effect.sync(() => {
            if (error.code === "timeout") slowChecks.add(input.accountId);
            return unknown;
          }),
        ),
      );
  });

  const textSearchFor = Effect.fn("EmailService.textSearchFor")(function* (
    input: EmailListInput,
    search: ListSearch,
    isEmpty: boolean,
  ) {
    const query = input.query?.trim() ?? "";
    if (query === "" || (isEmpty && input.before !== undefined)) return "combined";
    if (!isEmpty)
      return yield* checkText(
        input,
        slowRandomTextChecks,
        (session) => textSearchOf(session, input.folderPath, search),
        "combined",
      );
    const searches = yield* checkText(
      input,
      slowKnownTextChecks,
      (session) => searchesText(session, input.folderPath, textKind(query)),
      true,
    );
    return searches ? "combined" : "none";
  });

  const listPage = Effect.fn("EmailService.listPage")(function* (input: EmailListInput) {
    const generation = listGenerations.get(input.accountId) ?? 0;
    const version = sync.cachedFolders(input.accountId)?.versions[input.folderPath] ?? null;
    const search: ListSearch = { query: input.query, before: input.before, tagId: input.tagId, flag: input.flag };
    const pageWith = (textSearch: TextSearch) =>
      withSession(input.accountId, (session) =>
        Effect.andThen(
          knownFolders(session, input.accountId, [input.folderPath]),
          listMessages(
            session,
            { accountId: input.accountId, folderPath: input.folderPath },
            search,
            listings,
            textSearch,
          ),
        ),
      );
    const page = yield* pageWith("combined");
    const key = morePageKey(input);
    if (key !== null && caching() && (listGenerations.get(input.accountId) ?? 0) === generation)
      morePages.set(key, { page, version, at: Date.now() });
    const textSearch = yield* textSearchFor(input, search, page.messages.length === 0);
    if (textSearch === "none") return { messages: [], next: null, unsearchable: true } satisfies ListedPage;
    return textSearch === "keyed" ? yield* pageWith("keyed") : page;
  });

  const morePage = Effect.fn("EmailService.morePage")(function* (input: EmailListInput) {
    const key = morePageKey(input);
    const running = key === null ? undefined : moreRuns.get(key);
    if (running) yield* Deferred.await(running);
    return freshMorePage(input) ?? (yield* listPage(input));
  });

  function freshMorePage(input: EmailListInput): ListedPage | undefined {
    const key = morePageKey(input);
    const list = sync.cachedFolders(input.accountId);
    const cached = key === null ? undefined : morePages.get(key);
    if (!cached || !list) return undefined;
    const version = list.versions[input.folderPath] ?? null;
    if (version === null || version !== cached.version) return undefined;
    if (!versionTracksChanges(version) && Date.now() - cached.at > MORE_PAGE_FRESH_MS) return undefined;
    return cached.page;
  }

  function prefetchNextPage(input: EmailListInput, page: ListedPage): void {
    if (!caching() || input.query !== undefined || page.next === null) return;
    const next: EmailListInput = { ...input, before: page.next };
    const key = morePageKey(next);
    if (key === null || moreRuns.has(key) || freshMorePage(next) || throttle.cooling(input.accountId)) return;
    const done = Deferred.makeUnsafe<void>();
    moreRuns.set(key, done);
    const finish = Effect.sync(() => {
      moreRuns.delete(key);
      Deferred.doneUnsafe(done, Effect.void);
    });
    const work = listPage(next).pipe(Effect.ignore, Effect.ensuring(finish));
    Effect.runFork(Effect.forkIn(work, background));
  }

  function isSentDraft(accountId: string, ref: EmailMessageRef): boolean {
    return sentDrafts.has(listedKey({ accountId, folderPath: ref.folderPath }, ref.uid));
  }

  function threadView(cached: CachedThread): EmailThread {
    const messages = cached.reads.map((read) => read.message);
    return { messages: messages.filter((message) => !isSentDraft(cached.accountId, message.ref)) };
  }

  function caching(): boolean {
    return !disposed && preferences.get().enabled;
  }

  function readAndStore(
    input: EmailThreadInput,
    key: string,
    requireReplies = false,
  ): Effect.Effect<EmailThread, EmailError> {
    return Effect.suspend(() => {
      const done = Deferred.makeUnsafe<void>();
      reading.set(key, done);
      const finish = Effect.sync(() => {
        if (reading.get(key) === done) reading.delete(key);
        Deferred.doneUnsafe(done, Effect.void);
      });
      return Effect.ensuring(readFresh(input, key, requireReplies), finish);
    });
  }

  const readFresh = Effect.fn("EmailService.readFresh")(function* (
    input: EmailThreadInput,
    key: string,
    requireReplies: boolean,
  ) {
    const accountId = input.accountId;
    const mark = threads.mark(accountId);
    const versions = sync.cachedFolders(accountId)?.versions ?? {};
    const refFolders = [...new Set(refPaths(input.refs))];
    const access = yield* requireAccess(accountId);
    const listed = sync.cachedFolders(accountId);
    const folders =
      listed && hasFolders(listed, refFolders)
        ? listed
        : yield* withSession(accountId, (session) => knownFolders(session, accountId, refFolders));
    const sent = folderWithRole(folders, "sent")?.path ?? null;
    const draftsPath = knownDraftsFolder(folders, accountId);
    const drafts = input.drafts ? draftsPath : null;
    const inFolder: InFolder = (folderPath, use) => withSession(accountId, use, folderPath);
    const threadFolders = { sent, drafts: draftsPath, readsDrafts: input.drafts === true };
    const found = yield* readThread(inFolder, access.account, input.refs, threadFolders, messages, {
      listedIds: listedIdsOf(accountId, input.refs),
      empty: (folderPath) => emptyFolder(accountId, folderPath),
      confirmNoReply: false,
      optionalReplies: requireReplies ? null : (folderPath, use) => untrackedSession(accountId, use, folderPath),
    });
    const depends = [
      ...new Set([...refFolders, ...(sent === null ? [] : [sent]), ...(drafts === null ? [] : [drafts])]),
    ];
    const cached: CachedThread = {
      accountId,
      folders: refFolders,
      reads: found.reads,
      validity: found.validity,
      versions: Object.fromEntries(depends.map((path) => [path, versions[path] ?? null])),
      at: Date.now(),
    };
    if (!found.complete) return threadView(threads.get(key) ?? cached);
    if (!caching() || !threads.setIfCurrent(key, cached, mark)) return threadView(cached);
    persistThreadsLater();
    return threadView(threads.get(key) ?? cached);
  });

  function threadStale(cached: CachedThread): boolean {
    const now = Date.now();
    if (now - cached.at < THREAD_MIN_RECHECK_MS) return false;
    if (cached.at === 0) return true;
    const list = sync.cachedFolders(cached.accountId);
    if (!list) return true;
    const versions = Object.entries(cached.versions);
    if (versions.some(([path]) => !versionTracksChanges(list.versions[path])) && now - cached.at > THREAD_RECHECK_MS)
      return true;
    return versions.some(([path, version]) => (list.versions[path] ?? null) !== version);
  }

  function sameValidity(cached: CachedThread): boolean {
    const list = sync.cachedFolders(cached.accountId);
    return cached.folders.every((path) => {
      const current = versionValidity(list?.versions[path]);
      const saved = cached.validity[path];
      return current === null || saved === undefined || current === saved;
    });
  }

  function seedMessages(cached: CachedThread): void {
    for (const read of cached.reads) {
      const { folderPath, uid } = read.message.ref;
      const uidValidity = cached.validity[folderPath];
      if (uidValidity === undefined) continue;
      const box = validityKey({ accountId: cached.accountId, folderPath }, uidValidity);
      messages.set(messageKey(box, uid), { ...read, message: withoutDraft(read.message) });
    }
  }

  function refreshThread(input: EmailThreadInput, key: string, cached: CachedThread): void {
    if (!caching() || reading.has(key) || throttle.cooling(input.accountId)) return;
    seedMessages(cached);
    const before = JSON.stringify(threadView(cached).messages);
    const work = readAndStore(input, key).pipe(
      Effect.map((fresh) => JSON.stringify(fresh.messages) !== before),
      Effect.catch((error) =>
        Effect.sync(() => {
          if (error.code !== "missing") return false;
          threads.forgetKey(key);
          persistThreadsLater();
          return true;
        }),
      ),
      Effect.tap((changedThread) =>
        Effect.sync(() => {
          if (changedThread && !disposed) options.onChanged();
        }),
      ),
    );
    Effect.runFork(Effect.forkIn(work, background));
  }

  const thread = Effect.fn("EmailService.thread")(function* (input: EmailThreadInput, requireReplies = false) {
    yield* load;
    yield* requireAccess(input.accountId);
    const key = threadKey(input.accountId, input.refs, input.drafts === true);
    const running = reading.get(key);
    if (running && !threads.get(key)) yield* Deferred.await(running);
    const cached = threads.get(key);
    if (cached && !sameValidity(cached)) threads.forgetKey(key);
    if (!cached || !sameValidity(cached)) return yield* readAndStore(input, key, requireReplies);
    if (threadStale(cached)) refreshThread(input, key, cached);
    return threadView(cached);
  });

  const prefetchThreads = Effect.fn("EmailService.prefetchThreads")(function* (
    accountId: string,
    folderPath: string,
    page: ListedPage,
  ) {
    const entry = accounts.get(accountId);
    if (!entry) return;
    const summaries = summarizeThreads(accountId, folderPath, entry.account, page.messages, preferences.get().tags);
    for (const summary of summaries.slice(0, PREFETCH_THREADS)) {
      if (!caching() || throttle.cooling(accountId)) return;
      const input: EmailThreadInput = { accountId, refs: summary.refs, drafts: true };
      const key = threadKey(accountId, input.refs, true);
      if (threads.get(key) || reading.has(key)) continue;
      yield* Effect.ignore(readAndStore(input, key));
    }
  });

  function prefetchLater(input: EmailPageInput, page: ListedPage): void {
    if (!caching() || input.flag !== undefined || input.tagId !== undefined) return;
    if (prefetching.has(input.accountId)) return;
    const list = sync.cachedFolders(input.accountId);
    if (!list || folderWithRole(list, "inbox")?.path !== input.folderPath) return;
    prefetching.add(input.accountId);
    const work = prefetchThreads(input.accountId, input.folderPath, page).pipe(
      Effect.ensuring(Effect.sync(() => prefetching.delete(input.accountId))),
    );
    Effect.runFork(Effect.forkIn(work, background));
  }

  function changePreferences(
    run: (current: EmailPreferences) => PreferenceChange,
  ): Effect.Effect<EmailApplyResult, EmailError> {
    return Effect.gen(function* () {
      const holder: { outcome: PreferenceChange | null } = { outcome: null };
      yield* preferences.update((current) => {
        const outcome = run(current);
        holder.outcome = outcome;
        return outcome.ok ? outcome.preferences : current;
      });
      const result = holder.outcome;
      if (!result) return { ok: false, error: "server" } satisfies EmailApplyResult;
      if (!result.ok) return failed(result.error) satisfies EmailApplyResult;
      yield* changed;
      return { ok: true, id: result.id, refs: [] } satisfies EmailApplyResult;
    });
  }

  function touched(
    accountId: string,
    paths: readonly string[] | null,
    refs: readonly EmailMessageRef[],
    patch: FlagPatch | null = null,
    moved: readonly EmailMessageRef[] = [],
  ): Effect.Effect<void> {
    return Effect.sync(() => {
      const edited = paths === null ? null : [...new Set([...paths, ...refPaths(refs)])];
      if (patch) threads.patchFlags(accountId, patch.refs, patch);
      else threads.invalidate(accountId, edited, moved);
      listGenerations.set(accountId, (listGenerations.get(accountId) ?? 0) + 1);
      morePages.dropAccount(accountId);
      persistThreadsLater();
      sync.edited(accountId, edited);
      options.onChanged();
    });
  }

  function refPaths(refs: readonly EmailMessageRef[]): string[] {
    return refs.map((ref) => ref.folderPath);
  }

  function rolePath(accountId: string, roles: readonly EmailFolderRole[]): string | null {
    const list = sync.cachedFolders(accountId);
    if (!list) return null;
    for (const role of roles) {
      const found = folderWithRole(list, role);
      if (found) return found.path;
    }
    return null;
  }

  function mailChange(
    accountId: string,
    paths: readonly string[] | null,
    operation: (session: ImapSession) => Effect.Effect<MessageChangeResult, EmailError>,
    patch: FlagPatch | null = null,
    moved: readonly EmailMessageRef[] = [],
  ): Effect.Effect<EmailApplyResult, EmailError> {
    return Effect.gen(function* () {
      const outcome = yield* Effect.result(withSession(accountId, operation));
      if (Result.isFailure(outcome)) {
        yield* touched(accountId, paths, []);
        return failed(outcome.failure) satisfies EmailApplyResult;
      }
      yield* touched(accountId, paths, outcome.success.refs, patch, moved);
      return { ok: true, id: outcome.success.id, refs: outcome.success.refs } satisfies EmailApplyResult;
    });
  }

  const moveToRole = Effect.fn("EmailService.moveToRole")(function* (
    session: ImapSession,
    accountId: string,
    refs: readonly EmailMessageRef[],
    role: "archive" | "trash",
  ) {
    const folders = yield* knownFolders(session, accountId, refPaths(refs));
    if (role === "trash") {
      const trash = folderWithRole(folders, "trash");
      if (!trash) return yield* emailError("missing");
      return yield* moveMessages(session, folders, refs, trash.path);
    }
    const target = yield* archiveFolder(session, folders);
    const current = target.created ? yield* folderList(session, accountId, true) : folders;
    return yield* moveMessages(session, current, refs, target.path);
  });

  const ruleChange = Effect.fn("EmailService.ruleChange")(function* (
    accountId: string,
    folderPath: string | null,
    set: (current: EmailPreferences, folders: FolderList | null) => ReturnType<typeof setRule>,
  ) {
    if (!accounts.get(accountId)) return { ok: false, error: "missing" } satisfies EmailApplyResult;
    const folders =
      folderPath === null
        ? Result.succeed<FolderList | null>(null)
        : yield* Effect.result(withSession(accountId, (session) => knownFolders(session, accountId, [folderPath])));
    if (Result.isFailure(folders)) return failed(folders.failure) satisfies EmailApplyResult;
    return yield* changePreferences((current) => set(current, folders.success));
  });

  const iconChange = Effect.fn("EmailService.iconChange")(function* (
    accountId: string,
    path: string,
    icon: string | null,
  ) {
    if (!accounts.get(accountId)) return { ok: false, error: "missing" } satisfies EmailApplyResult;
    const folders = yield* Effect.result(withSession(accountId, (session) => folderList(session, accountId, true)));
    if (Result.isFailure(folders)) return failed(folders.failure) satisfies EmailApplyResult;
    return yield* changePreferences((current) => setFolderIcon(current, folders.success, accountId, path, icon));
  });

  const folderChange = Effect.fn("EmailService.folderChange")(function* (
    accountId: string,
    operation: (session: ImapSession, folders: FolderList) => Effect.Effect<MessageChangeResult, EmailError>,
    rules: ((current: EmailPreferences, folders: FolderList) => EmailPreferences) | null,
  ) {
    let folders: FolderList | null = null;
    const result = yield* mailChange(accountId, null, (session) =>
      Effect.gen(function* () {
        const listed = yield* folderList(session, accountId, true);
        folders = listed;
        const outcome = yield* operation(session, listed);
        yield* folderList(session, accountId, true).pipe(Effect.ignore);
        return outcome;
      }),
    );
    const known: FolderList | null = folders;
    if (result.ok && rules && known) yield* preferences.update((current) => rules(current, known));
    return result;
  });

  const apply = Effect.fn("EmailService.apply")(function* (change: EmailChange) {
    yield* load;
    switch (change.kind) {
      case "flags":
        return yield* mailChange(
          change.accountId,
          refPaths(change.refs),
          (session) =>
            Effect.gen(function* () {
              yield* knownFolders(session, change.accountId, refPaths(change.refs));
              return yield* setFlags(session, change.refs, change);
            }),
          { refs: change.refs, seen: change.seen, flagged: change.flagged },
        );
      case "tags":
        return yield* mailChange(
          change.accountId,
          refPaths(change.refs),
          (session) =>
            Effect.gen(function* () {
              yield* knownFolders(session, change.accountId, refPaths(change.refs));
              return yield* setKeywords(session, change.refs, preferences.get().tags, change.add, change.remove);
            }),
          { refs: change.refs },
        );
      case "move":
        return yield* mailChange(
          change.accountId,
          [...refPaths(change.refs), change.to],
          (session) =>
            Effect.gen(function* () {
              const folders = yield* knownFolders(session, change.accountId, [...refPaths(change.refs), change.to]);
              return yield* moveMessages(session, folders, change.refs, change.to);
            }),
          null,
          change.refs,
        );
      case "archive":
      case "trash": {
        const target = rolePath(change.accountId, change.kind === "trash" ? ["trash"] : ["archive", "all"]);
        return yield* mailChange(
          change.accountId,
          target === null ? null : [...refPaths(change.refs), target],
          (session) => moveToRole(session, change.accountId, change.refs, change.kind),
          null,
          change.refs,
        );
      }
      case "folder-create":
        return yield* folderChange(
          change.accountId,
          (session, folders) => createFolder(session, folders, change.parentPath, change.name),
          null,
        );
      case "folder-rename": {
        let renamed: { from: string; to: string } | null = null;
        return yield* folderChange(
          change.accountId,
          (session, folders) =>
            Effect.tap(renameFolder(session, folders, change.path, change.name), (result) =>
              Effect.sync(() => {
                renamed = { from: result.from, to: result.to };
              }),
            ),
          (current, folders) => {
            const moved: { from: string; to: string } | null = renamed;
            return moved
              ? {
                  ...current,
                  rules: rulesAfterRename(current.rules, change.accountId, moved.from, moved.to, folders.delimiter),
                  domainRules: rulesAfterRename(
                    current.domainRules,
                    change.accountId,
                    moved.from,
                    moved.to,
                    folders.delimiter,
                  ),
                  icons: placesAfterRename(current.icons, change.accountId, moved.from, moved.to, folders.delimiter),
                  order: {
                    ...current.order,
                    folders: placesAfterRename(
                      current.order.folders,
                      change.accountId,
                      moved.from,
                      moved.to,
                      folders.delimiter,
                    ),
                  },
                }
              : current;
          },
        );
      }
      case "folder-delete":
        return yield* folderChange(
          change.accountId,
          (session, folders) => deleteFolder(session, folders, change.path),
          (current, folders) => ({
            ...current,
            rules: rulesAfterDelete(current.rules, change.accountId, change.path, folders.delimiter),
            domainRules: rulesAfterDelete(current.domainRules, change.accountId, change.path, folders.delimiter),
            icons: placesAfterDelete(current.icons, change.accountId, change.path, folders.delimiter),
            order: {
              ...current.order,
              folders: placesAfterDelete(current.order.folders, change.accountId, change.path, folders.delimiter),
            },
          }),
        );
      case "folder-icon":
        return yield* iconChange(change.accountId, change.path, change.icon);
      case "folder-order":
        if (!accounts.get(change.accountId)) return { ok: false, error: "missing" } satisfies EmailApplyResult;
        return yield* changePreferences((current) =>
          orderFolders(current, sync.cachedFolders(change.accountId), change.accountId, change.paths),
        );
      case "tag-order":
        return yield* changePreferences((current) => orderTags(current, change.tagIds));
      case "folder-read":
        return yield* mailChange(change.accountId, [change.path], (session) =>
          Effect.gen(function* () {
            yield* knownFolders(session, change.accountId, [change.path]);
            return yield* markFolderRead(session, change.path);
          }),
        );
      case "tag-create":
        return yield* changePreferences((current) => createTag(current, change.name, change.hue));
      case "tag-update":
        return yield* changePreferences((current) =>
          updateTag(current, change.tagId, {
            ...(change.name === undefined ? {} : { name: change.name }),
            ...(change.hue === undefined ? {} : { hue: change.hue }),
          }),
        );
      case "tag-delete":
        return yield* changePreferences((current) => deleteTag(current, change.tagId));
      case "rule-set":
        return yield* ruleChange(change.accountId, change.folderPath, (current, folders) =>
          setRule(current, folders, change.accountId, change.address, change.folderPath),
        );
      case "domain-rule-set":
        return yield* ruleChange(change.accountId, change.folderPath, (current, folders) =>
          setDomainRule(current, folders, change.accountId, change.domain, change.folderPath),
        );
      case "default-account":
        if (change.accountId !== null && !accounts.get(change.accountId))
          return { ok: false, error: "missing" } satisfies EmailApplyResult;
        return yield* changePreferences((current) => ({
          ok: true,
          preferences: { ...current, defaultAccountId: change.accountId },
          id: change.accountId,
        }));
    }
  });

  const draftFiles = Effect.fn("EmailService.draftFiles")(function* (ids: readonly string[]) {
    const drafts = yield* Effect.forEach(ids, (id) =>
      options.drafts.read(id).pipe(
        Effect.mapError(() => emailError("server")),
        Effect.flatMap((draft) => (draft ? Effect.succeed(draft) : Effect.fail(emailError("files-gone")))),
      ),
    );
    const total = drafts.reduce((sum, draft) => sum + draft.size, 0);
    if (total > EMAIL_LIMITS.sendBytes) return yield* emailError("too-large");
    const files = yield* Effect.forEach(drafts, (draft) =>
      Effect.tryPromise({ try: () => readFile(draft.path), catch: () => emailError("files-gone") }).pipe(
        Effect.map((content) => ({ filename: draft.name, contentType: draft.mimeType, content }) satisfies MailFile),
      ),
    );
    const bytes = files.reduce((sum, file) => sum + file.content.byteLength, 0);
    if (bytes > EMAIL_LIMITS.sendBytes) return yield* emailError("too-large");
    return files;
  });

  const serverFiledCopy = Effect.fn("EmailService.serverFiledCopy")(function* (
    accountId: string,
    path: string,
    messageId: string,
  ) {
    for (const wait of SERVER_COPY_WAITS_MS) {
      yield* Effect.sleep(wait);
      const copies = yield* withSession(accountId, (session) => newestSentCopies(session, path), path);
      const ids = copies.map((copy) => copy.messageId);
      const filed = ids.includes(messageId);
      const someEmailShowsTwice = new Set(ids).size < ids.length;
      if (filed || someEmailShowsTwice) serverFilesSent.set(accountId, true);
      if (filed) return true;
      if (serverFilesSent.get(accountId) === false) return false;
    }
    if (!serverFilesSent.has(accountId)) serverFilesSent.set(accountId, false);
    return false;
  });

  const sentPath = Effect.fn("EmailService.sentPath")(function* (accountId: string, refresh: boolean) {
    return yield* withSession(accountId, (session) =>
      Effect.gen(function* () {
        const sent = yield* sentFolder(session, yield* folderList(session, accountId, refresh));
        if (sent.created) yield* folderList(session, accountId, true);
        return sent.path;
      }),
    );
  });

  const countFirstSent = Effect.fn("EmailService.countFirstSent")(function* (accountId: string, path: string) {
    if (emptyFolder(accountId, path)) yield* withSession(accountId, (session) => folderList(session, accountId, true));
  });

  const saveSentCopy = Effect.fn("EmailService.saveSentCopy")(function* (
    accountId: string,
    message: ComposedMessage,
    onMayBeFiled: () => void,
  ) {
    const path = yield* sentPath(accountId, false);
    const onlyOwnCopyShowsBcc = message.ownCopy !== message.raw;
    const filed = onlyOwnCopyShowsBcc
      ? false
      : yield* serverFiledCopy(accountId, path, message.messageId).pipe(Effect.orElseSucceed(() => false));
    onMayBeFiled();
    if (!filed) yield* withSession(accountId, (session) => appendSent(session, path, message.ownCopy));
    yield* countFirstSent(accountId, path).pipe(Effect.ignore);
  });

  const saveMissingCopy = Effect.fn("EmailService.saveMissingCopy")(function* (
    accountId: string,
    message: ComposedMessage,
  ) {
    const path = yield* sentPath(accountId, true);
    yield* withSession(accountId, (session) =>
      Effect.gen(function* () {
        if (yield* hasSentCopy(session, path, message)) return;
        yield* appendSent(session, path, message.ownCopy);
      }),
    );
    yield* countFirstSent(accountId, path).pipe(Effect.ignore);
  });

  function mailInUse(accountId: string): boolean {
    return preferences.get().enabled && accounts.get(accountId) !== undefined;
  }

  const retrySentCopy = Effect.fn("EmailService.retrySentCopy")(function* (
    accountId: string,
    message: ComposedMessage,
  ) {
    for (const wait of options.sentRetryWaitsMs ?? SENT_RETRY_WAITS_MS) {
      yield* Effect.sleep(Math.max(wait, throttle.remaining(accountId)));
      if (!mailInUse(accountId)) return "stopped";
      if (Result.isSuccess(yield* Effect.result(saveMissingCopy(accountId, message)))) return "saved";
    }
    return "failed";
  });

  function sendMessage(access: MailAccess, message: ComposedMessage): Effect.Effect<boolean, EmailError> {
    return Effect.as(smtp.send(access, message), false).pipe(
      Effect.catch((error) =>
        "tokens" in access && error.reason === SMTP_OFF_REASON
          ? access.tokens.send.pipe(
              Effect.flatMap((token) => microsoft.send(token, message.ownCopy)),
              Effect.as(true),
            )
          : Effect.fail(error),
      ),
    );
  }

  const markOriginalAnswered = Effect.fn("EmailService.markOriginalAnswered")(function* (
    accountId: string,
    messageId: string,
  ) {
    const folders =
      sync.cachedFolders(accountId) ??
      (yield* withSession(accountId, (session) => folderList(session, accountId, false)));
    const markIn = (folderPath: string) =>
      untrackedSession(
        accountId,
        (session) =>
          Effect.gen(function* () {
            const original = yield* session.withMailbox(folderPath, () => exactMatch(session, folderPath, messageId));
            if (original) yield* markAnswered(session, { folderPath, uid: original.uid });
            return original !== null;
          }),
        folderPath,
      ).pipe(
        Effect.catchIf(
          (error) => LOCATE_FOLDER_ERRORS.has(error.code),
          () => Effect.succeed(false),
        ),
      );
    for (const folder of foldersToSearch(folders)) if (yield* markIn(folder.path)) return;
  });

  const deliver = Effect.fn("EmailService.deliver")(function* (
    access: MailAccess,
    input: EmailSendInput,
    automatic: EmailAutoSubmitted | null,
    firstSave: Deferred.Deferred<boolean>,
  ) {
    const accountId = access.account.id;
    const replyTo = input.replyTo;
    const files = yield* draftFiles(input.attachments ?? []);
    const draft = input.draft ?? null;
    const reply = replyTo
      ? yield* withSession(accountId, (session) => replyHeaders(session, replyTo))
      : draft
        ? yield* withSession(accountId, (session) => draftReplyHeaders(session, draft)).pipe(
            Effect.catch(() => Effect.succeed(null)),
          )
        : null;
    const card = input.signature ? templateStore.card(input.signature) : null;
    const message = yield* composeMessage(access.account, { ...input, card, automatic }, reply, files, (id) =>
      templateStore.readPicture(id),
    );
    const sentThroughGraph = yield* track(accountId, sendMessage(access, message));
    const { messageId } = message;
    if (access.account.savesSent && !replyTo && !draft) {
      yield* Deferred.succeed(firstSave, true);
      return messageId;
    }
    const hostSaves = !access.account.savesSent && !sentThroughGraph;
    const markReplied = replyTo
      ? withSession(accountId, (session) => markAnswered(session, replyTo)).pipe(Effect.ignore)
      : Effect.void;
    const markDraftOriginal =
      reply && !replyTo ? markOriginalAnswered(accountId, reply.inReplyTo).pipe(Effect.ignore) : null;
    const draftKey = draft ? listedKey({ accountId, folderPath: draft.folderPath }, draft.uid) : null;
    const dropDraft = draft
      ? withSession(accountId, (session) =>
          Effect.gen(function* () {
            const folders = yield* folderList(session, accountId, false);
            if (draft.folderPath === knownDraftsFolder(folders, accountId)) yield* removeDraft(session, draft);
            if (draftKey !== null) sentDrafts.delete(draftKey);
          }),
        ).pipe(Effect.ignore)
      : Effect.void;
    const fileCopyInArchive = withSession(accountId, (session) =>
      Effect.gen(function* () {
        const target = yield* archiveFolder(session, yield* folderList(session, accountId, false));
        if (target.created) yield* folderList(session, accountId, true);
        yield* appendSent(session, target.path, message.ownCopy);
      }),
    );
    const moveDraftToArchive = draft
      ? withSession(accountId, (session) =>
          Effect.gen(function* () {
            const folders = yield* folderList(session, accountId, false);
            if (draft.folderPath !== knownDraftsFolder(folders, accountId)) return yield* emailError("missing");
            yield* unmarkDraft(session, draft).pipe(Effect.ignore);
            yield* moveToRole(session, accountId, [draft], "archive");
            if (draftKey !== null) sentDrafts.delete(draftKey);
          }),
        )
      : Effect.fail(emailError("missing"));
    const keepInArchive = fileCopyInArchive.pipe(
      Effect.andThen(dropDraft),
      Effect.as<EmailMissingCopy["inArchive"]>("copy"),
      Effect.catch(() => Effect.as(moveDraftToArchive, "draft" as const)),
      Effect.orElseSucceed(() => undefined),
    );
    const warnMissingCopy = Effect.gen(function* () {
      const inArchive = yield* keepInArchive;
      const recipient = [...input.to, ...input.cc, ...(input.bcc ?? [])][0] ?? "";
      missingCopies.set(
        { accountId, messageId, recipient, ...(inArchive ? { inArchive } : {}) },
        Date.now() + MISSING_COPY_SHOWN_MS,
      );
      if (inArchive) yield* touched(accountId, null, [], null, draft ? [draft] : []);
    });
    const sentFolderPath = rolePath(accountId, ["sent"]);
    const paths =
      sentFolderPath === null
        ? null
        : [sentFolderPath, ...(replyTo ? [replyTo.folderPath] : []), ...(draft ? [draft.folderPath] : [])];
    const showChanges = touched(accountId, paths, [], null, draft ? [draft] : []);
    if (draftKey !== null) sentDrafts.add(draftKey);
    let saved = !hostSaves;
    let mayBeFiled = false;
    const saveBeforeQuit = Effect.suspend(() => {
      if (saved) return Effect.void;
      if (mayBeFiled) return saveMissingCopy(accountId, message);
      return Effect.flatMap(sentPath(accountId, false), (path) =>
        withSession(accountId, (session) => appendSent(session, path, message.ownCopy)),
      );
    });
    const tidyBeforeQuit = Effect.gen(function* () {
      const kept = Result.isSuccess(yield* Effect.result(saveBeforeQuit));
      yield* markReplied;
      if (kept) yield* dropDraft;
      if (markDraftOriginal) yield* markDraftOriginal;
    });
    const finish = Effect.gen(function* () {
      if (!saved) {
        const firstTry = saveSentCopy(accountId, message, () => {
          mayBeFiled = true;
        });
        saved = Result.isSuccess(yield* Effect.result(firstTry));
        mayBeFiled = true;
      }
      yield* Deferred.succeed(firstSave, saved);
      yield* markReplied;
      if (!saved) {
        yield* showChanges;
        const outcome = yield* retrySentCopy(accountId, message);
        saved = outcome === "saved";
        if (outcome === "failed") yield* warnMissingCopy;
      }
      if (saved && mailInUse(accountId)) yield* dropDraft;
      if (markDraftOriginal && mailInUse(accountId)) {
        yield* showChanges;
        yield* markDraftOriginal;
      }
    });
    yield* Effect.forkIn(
      finish.pipe(
        Effect.onInterrupt(() =>
          (mailInUse(accountId) ? tidyBeforeQuit : Effect.void).pipe(
            Effect.forkDetach,
            Effect.flatMap((quitting) => Effect.interruptible(Fiber.join(quitting))),
            Effect.timeout(QUIT_SAVE_TIMEOUT_MS),
            Effect.ignore,
          ),
        ),
        Effect.andThen(showChanges),
      ),
      background,
    );
    return messageId;
  });

  const sendLetter = Effect.fn("EmailService.sendLetter")(function* (
    input: EmailSendInput,
    automatic: EmailAutoSubmitted | null,
    firstSave: Deferred.Deferred<boolean> = Deferred.makeUnsafe<boolean>(),
  ) {
    yield* load;
    const access = yield* Effect.result(requireAccess(input.accountId));
    if (Result.isFailure(access)) return failed(access.failure) satisfies EmailSendResult;
    if (!canSendFromEmailAddress(access.success.account, input.from))
      return { ok: false, error: "missing" } satisfies EmailSendResult;
    const sent = yield* Effect.result(deliver(access.success, input, automatic, firstSave));
    if (Result.isFailure(sent)) return failed(sent.failure) satisfies EmailSendResult;
    yield* options.drafts.discard(input.attachments ?? []);
    const sentFolderPath = rolePath(input.accountId, ["sent"]);
    yield* touched(input.accountId, sentFolderPath === null ? [] : [sentFolderPath], []);
    return {
      ok: true,
      ...(gmailCanReplaceSender(access.success.account, input.from) ? { sentId: sent.success } : {}),
    } satisfies EmailSendResult;
  });

  const senderInSent = Effect.fn("EmailService.senderInSent")(function* (accountId: string, messageId: string) {
    const path =
      rolePath(accountId, ["sent"]) ??
      folderWithRole(yield* withSession(accountId, (session) => folderList(session, accountId, false)), "sent")?.path;
    if (path === undefined) return null;
    for (const wait of SERVER_COPY_WAITS_MS) {
      yield* Effect.sleep(wait);
      const copies = yield* withSession(accountId, (session) => newestSentCopies(session, path), path).pipe(
        Effect.orElseSucceed(() => []),
      );
      const copy = copies.find((candidate) => candidate.messageId === messageId);
      if (copy) return isEmailAddress(copy.from) ? copy.from : null;
    }
    return null;
  });

  const sentFrom = Effect.fn("EmailService.sentFrom")(function* ({ accountId, messageId }: EmailLocateInput) {
    yield* load;
    yield* requireAccess(accountId);
    const check = yield* Effect.forkIn(senderInSent(accountId, messageId), background);
    const from = yield* Fiber.join(check).pipe(
      Effect.timeoutOrElse({ duration: SENDER_CHECK_TIMEOUT_MS, orElse: () => Effect.succeed(null) }),
    );
    return { from } satisfies EmailSentFromResult;
  });

  const send = (input: EmailSendInput) => sendLetter(input, null);

  const sendAndFile = Effect.fn("EmailService.sendAndFile")(function* (input: EmailSendInput) {
    const firstSave = Deferred.makeUnsafe<boolean>();
    const result = yield* sendLetter(input, null, firstSave);
    if (!result.ok) return result satisfies EmailFiledSendResult;
    const saved = yield* Deferred.await(firstSave).pipe(
      Effect.timeoutOrElse({ duration: SENDER_CHECK_TIMEOUT_MS, orElse: () => Effect.succeed(null) }),
    );
    if (saved === true) return result satisfies EmailFiledSendResult;
    return { ...result, sentCopy: saved === null ? "unconfirmed" : "missing" } satisfies EmailFiledSendResult;
  });

  const templates = Effect.fn("EmailService.templates")(function* () {
    yield* load;
    return templateStore.library();
  });

  const saveTemplate = Effect.fn("EmailService.saveTemplate")(function* (input: EmailTemplateInput) {
    yield* load;
    const saved = yield* templateStore.save(input, Date.now());
    if (!saved) return { ok: false, error: "missing" } satisfies EmailTemplateResult;
    yield* templatesChanged;
    return { ok: true, template: saved } satisfies EmailTemplateResult;
  });

  const removeTemplate = Effect.fn("EmailService.removeTemplate")(function* (ref: EmailTemplateRef) {
    yield* load;
    const removed = yield* templateStore.remove(ref.id, Date.now());
    if (!removed) return { ok: false, error: "missing" } satisfies EmailSaveResult;
    yield* templatesChanged;
    return { ok: true } satisfies EmailSaveResult;
  });

  const saveSignature = Effect.fn("EmailService.saveSignature")(function* (input: EmailSignatureInput) {
    yield* load;
    const saved = yield* templateStore.saveSignature(input, Date.now());
    if (!saved) return { ok: false, error: "missing" } satisfies EmailSignatureResult;
    yield* templatesChanged;
    return { ok: true, signature: saved } satisfies EmailSignatureResult;
  });

  const removeSignature = Effect.fn("EmailService.removeSignature")(function* (ref: EmailTemplateRef) {
    yield* load;
    const removed = yield* templateStore.removeSignature(ref.id, Date.now());
    if (!removed) return { ok: false, error: "missing" } satisfies EmailSaveResult;
    yield* templatesChanged;
    return { ok: true } satisfies EmailSaveResult;
  });

  const signatureCards = Effect.fn("EmailService.signatureCards")(function* () {
    yield* load;
    return { cards: templateStore.cards() } satisfies EmailSignatureCardList;
  });

  const saveSignatureCard = Effect.fn("EmailService.saveSignatureCard")(function* (input: EmailSignatureCardInput) {
    yield* load;
    const saved = yield* templateStore.saveSignatureCard(input, Date.now());
    if (!saved) return { ok: false, error: "missing" } satisfies EmailSignatureResult;
    yield* templatesChanged;
    return { ok: true, signature: saved } satisfies EmailSignatureResult;
  });

  const setDefaultSignature = Effect.fn("EmailService.setDefaultSignature")(function* (input: EmailSignatureDefault) {
    yield* load;
    if (!accounts.get(input.accountId)) return { ok: false, error: "missing" } satisfies EmailSaveResult;
    const set = yield* templateStore.setDefaultSignature(input);
    if (!set) return { ok: false, error: "missing" } satisfies EmailSaveResult;
    yield* templatesChanged;
    return { ok: true } satisfies EmailSaveResult;
  });

  const addPicture = Effect.fn("EmailService.addPicture")(function* (upload: EmailPictureUpload) {
    yield* load;
    const picture = yield* templateStore.addPicture(upload, Date.now());
    if (!picture) return { ok: false, error: EMAIL_PICTURE_ERROR } satisfies EmailPictureResult;
    return { ok: true, picture } satisfies EmailPictureResult;
  });

  const picture = Effect.fn("EmailService.picture")(function* (ref: EmailTemplateRef) {
    yield* load;
    const stored = yield* templateStore.readPicture(ref.id);
    if (!stored) return { ok: false, error: "missing" } satisfies EmailPictureData;
    return { ok: true, type: stored.type, data: stored.bytes.toString("base64") } satisfies EmailPictureData;
  });

  const suggest = Effect.fn("EmailService.suggest")(function* (input: EmailSuggestInput) {
    yield* load;
    const access = yield* requireAccess(input.accountId);
    const loaded = yield* thread({ accountId: input.accountId, refs: input.refs.slice(-EMAIL_LIMITS.suggestThread) });
    const account = access.account;
    const address = canSendFromEmailAddress(account, input.from) ? input.from : account.address;
    return yield* suggestReplies(options.generateText, {
      input,
      sender: { name: account.name, address },
      messages: loaded.messages,
      now: new Date(),
    });
  });

  const messageLink = Effect.fn("EmailService.messageLink")(function* (input: EmailMessageLinkInput) {
    yield* load;
    yield* requireAccess(input.accountId);
    const listed = listedIds.get(
      listedKey({ accountId: input.accountId, folderPath: input.ref.folderPath }, input.ref.uid),
    );
    if (listed !== undefined) return { messageId: listed } satisfies EmailMessageLinkResult;
    const messageId = yield* withSession(
      input.accountId,
      (session) => messageIdOf(session, input.ref.folderPath, input.ref.uid),
      input.ref.folderPath,
    );
    return { messageId } satisfies EmailMessageLinkResult;
  });

  const locateIn = Effect.fn("EmailService.locateIn")(function* (
    access: MailAccess,
    input: EmailLocateInput,
    folderPath: string,
  ) {
    const located = yield* withSession(
      input.accountId,
      (session) => locateThreadMessages(session, folderPath, input.messageId),
      folderPath,
    ).pipe(
      Effect.catchIf(
        (error) => LOCATE_FOLDER_ERRORS.has(error.code),
        () => Effect.succeed(null),
      ),
    );
    if (!located) return null;
    rememberIds(input.accountId, located.messages);
    const summaries = summarizeThreads(
      input.accountId,
      folderPath,
      access.account,
      located.messages,
      preferences.get().tags,
    );
    return (
      summaries.find((summary) =>
        summary.refs.some((ref) => ref.folderPath === folderPath && ref.uid === located.target.uid),
      ) ?? null
    );
  });

  const locate = Effect.fn("EmailService.locate")(function* (input: EmailLocateInput) {
    yield* load;
    const access = yield* requireAccess(input.accountId);
    const folders =
      sync.cachedFolders(input.accountId) ??
      (yield* withSession(input.accountId, (session) => folderList(session, input.accountId, false)));
    for (const folder of foldersToSearch(folders)) {
      const thread = yield* locateIn(access, input, folder.path);
      if (!thread) continue;
      const drafts = LOCATE_COPY_ROLES.has(folder.role) ? knownDraftsFolder(folders, input.accountId) : null;
      const draft =
        drafts === null ? null : yield* locateIn(access, input, drafts).pipe(Effect.orElseSucceed(() => null));
      return { thread, ...(draft ? { draft } : {}) } satisfies EmailLocateResult;
    }
    return { thread: null } satisfies EmailLocateResult;
  });

  const conversationRefs = Effect.fn("EmailService.conversationRefs")(function* (
    input: Pick<EmailThreadInput, "accountId" | "refs">,
  ) {
    yield* load;
    return yield* withSession(input.accountId, (session, access) =>
      Effect.gen(function* () {
        if (!isGmail(session.client)) return { joined: [], unlisted: [], separate: [] } satisfies EmailConversationRefs;
        const folders = yield* knownFolders(
          session,
          input.accountId,
          input.refs.map((ref) => ref.folderPath),
        );
        return yield* gmailConversationRefs(session, folders, input.refs, access.account);
      }),
    );
  });

  const attachment = Effect.fn("EmailService.attachment")(function* (input: EmailAttachmentInput) {
    yield* load;
    return yield* withSession(input.accountId, (session) => downloadAttachment(session, input));
  });

  const saveDraft = Effect.fn("EmailService.saveDraft")(function* (input: EmailDraftInput) {
    yield* load;
    const access = yield* Effect.result(requireAccess(input.accountId));
    if (Result.isFailure(access)) return failed(access.failure) satisfies EmailDraftResult;
    if (!canSendFromEmailAddress(access.success.account, input.from))
      return { ok: false, error: "missing" } satisfies EmailDraftResult;
    const saved = yield* Effect.result(
      withSession(input.accountId, (session) =>
        Effect.gen(function* () {
          const folders = yield* folderList(session, input.accountId, false);
          const drafts = yield* draftsFolder(session, folders, input.accountId);
          if (drafts.created) yield* folderList(session, input.accountId, true);
          return yield* writeDraft(session, access.success.account, drafts.path, input);
        }),
      ),
    );
    if (Result.isFailure(saved)) return failed(saved.failure) satisfies EmailDraftResult;
    yield* touched(input.accountId, [saved.success.folderPath], [], null, input.replaces ? [input.replaces] : []);
    return { ok: true, ref: saved.success } satisfies EmailDraftResult;
  });

  const deleteDraft = Effect.fn("EmailService.deleteDraft")(function* (input: EmailDraftRef) {
    yield* load;
    const removed = yield* Effect.result(
      withSession(input.accountId, (session) =>
        Effect.gen(function* () {
          const folders = yield* folderList(session, input.accountId, false);
          if (input.ref.folderPath !== knownDraftsFolder(folders, input.accountId)) return yield* emailError("missing");
          yield* removeDraft(session, input.ref);
        }),
      ),
    );
    if (Result.isFailure(removed)) return failed(removed.failure) satisfies EmailSendResult;
    yield* touched(input.accountId, [input.ref.folderPath], [], null, [input.ref]);
    return { ok: true } satisfies EmailSendResult;
  });

  const findMovedMail = Effect.fn("EmailService.findMovedMail")(function* (
    accountId: string,
    { messageId, labels: arrivalLabels }: FollowUpMail,
  ) {
    const { list, gmail } = yield* withSession(accountId, (session) =>
      Effect.map(folderList(session, accountId, true), (list) => ({ list, gmail: isGmail(session.client) })),
    );
    let unreadable: EmailError | null = null;
    const findIn = (folderPath: string) =>
      withSession(
        accountId,
        (session) =>
          Effect.andThen(
            refreshOpenMailbox(session, folderPath, false),
            session.withMailbox(folderPath, () => exactMatch(session, folderPath, messageId, true)),
          ),
        folderPath,
      ).pipe(
        Effect.map((found) => found && { folderPath, uid: found.uid }),
        Effect.catchIf(
          (error) => LOCATE_FOLDER_ERRORS.has(error.code),
          (error) =>
            Effect.sync(() => {
              unreadable = error;
              return null;
            }),
        ),
      );
    for (const role of REMOVED_ROLES) {
      const folder = folderWithRole(list, role);
      if (folder && (yield* findIn(folder.path))) return null;
    }
    const all = gmail ? folderWithRole(list, "all") : undefined;
    const copy = all ? yield* findIn(all.path) : null;
    const labels = copy
      ? yield* withSession(accountId, (session) => gmailLabels(session, copy), copy.folderPath)
      : null;
    const isNewLabel = (path: string) =>
      arrivalLabels !== undefined && !arrivalLabels.includes(path) && labels?.has(path) === true;
    for (const folder of foldersForMovedMail(list)) {
      if (gmail && folder.role === null && !isNewLabel(folder.path)) continue;
      const found = yield* findIn(folder.path);
      if (found) return found;
    }
    return unreadable ? yield* Effect.fail<EmailError>(unreadable) : null;
  });

  const checkFollowUp = Effect.fn("EmailService.checkFollowUp")(function* (
    input: Parameters<EmailService["checkFollowUp"]>[0],
    verifySender = false,
  ) {
    const { mailboxId, folderPath, uid, messageId } = input;
    const access = yield* requireAccess(mailboxId);
    const folders = yield* withSession(mailboxId, (session) =>
      knownFolders(session, mailboxId, [folderPath]).pipe(
        Effect.catchIf(
          (error) => error.code === "missing",
          () => folderList(session, mailboxId, false),
        ),
      ),
    );
    const sent = folderWithRole(folders, "sent")?.path;
    if (!sent || sent === folderPath) return yield* emailError("missing");
    const inFolder: InFolder = (path, use) => withSession(mailboxId, use, path);
    const readRequest = Effect.fn("EmailService.readRequest")(function* (ref: EmailMessageRef) {
      const { reads } = yield* readThread(
        inFolder,
        access.account,
        [ref],
        { sent, drafts: knownDraftsFolder(folders, mailboxId), readsDrafts: false },
        messages,
        {
          listedIds: null,
          empty: () => false,
          confirmNoReply: true,
          optionalReplies: null,
        },
      );
      const incoming = reads.find(
        (read) =>
          read.message.ref.folderPath === ref.folderPath &&
          read.message.ref.uid === ref.uid &&
          read.messageId === messageId,
      );
      return incoming ? { reads, incoming } : null;
    });
    const saved = hasFolders(folders, [folderPath]) ? yield* readRequest({ folderPath, uid }) : null;
    const movedTo = saved ? null : yield* findMovedMail(mailboxId, input);
    const request = saved ?? (movedTo && (yield* readRequest(movedTo)));
    if (movedTo && !request) return yield* emailError("missing");
    if (!request || request.incoming.message.outgoing) return { kind: "missing" } as const;
    const { reads, incoming } = request;
    if (
      reads.some(
        (read) =>
          read.message.ref.folderPath === sent &&
          read.message.outgoing &&
          read.at >= incoming.at &&
          answersRequest(read.message, incoming.message),
      )
    )
      return { kind: "answered" } as const;
    const header = (text: string) => (verifySender ? text.replace(/[\r\n]+/gu, " ") : text);
    return {
      kind: "pending",
      text: [header(incoming.message.from.name ?? ""), header(incoming.message.subject), incoming.message.text].join(
        "\n",
      ),
      sender: incoming.message.replyTo?.length ? "" : incoming.message.from.address,
      receivedAt: incoming.message.at,
      truncated: isTextTruncated(incoming),
      ...(movedTo ? { movedTo } : {}),
      ...((verifySender && (yield* earlierRecipient(inFolder, sent, incoming, access.account))) || { recipients: [] }),
    } as const;
  });

  const readArrival = Effect.fn("EmailService.readArrival")(function* (arrival: EmailArrival, again: boolean) {
    const access = yield* requireAccess(arrival.accountId);
    return yield* withSession(arrival.accountId, (session) =>
      readArrivalMessage(session, arrival, access.account, again),
    );
  });

  const sendFromWorkflow = Effect.fn("EmailService.sendFromWorkflow")(function* (input: EmailWorkflowSend) {
    const access = yield* requireAccess(input.accountId);
    const { reply } = input;
    const subject = reply ? replySubject(reply.subject) : input.subject;
    const written = { subject: subject.slice(0, EMAIL_LIMITS.subject), text: input.text };
    const sendable = redactedMail(written, (text) => redactBeforeSend(text, input.knownToRecipients));
    const heldForSecret = !input.draft && (sendable.subject !== written.subject || sendable.text !== written.text);
    const content = input.draft ? redactedMail(written, redactPostText) : sendable;
    const write = Effect.fn("EmailService.writeFromWorkflow")(function* (replyTo: EmailMessageRef | null) {
      const letter = {
        accountId: input.accountId,
        from: access.account.address,
        to: reply ? [reply.from] : input.to,
        cc: [],
        ...content,
        replyTo,
      };
      if (!input.draft && !heldForSecret) return yield* sendLetter(letter, reply ? "auto-replied" : "auto-generated");
      const saved = yield* saveDraft({ ...letter, replaces: null });
      return saved.ok ? ({ ok: true } satisfies EmailSendResult) : saved;
    });
    const first = yield* write(reply?.ref ?? null);
    const result = reply && !first.ok && first.error === "missing" ? yield* write(null) : first;
    if (!heldForSecret) return result;
    return { ok: false, heldForSecret: result.ok ? "draft-saved" : "draft-failed" } satisfies EmailWorkflowSendResult;
  });

  const existingAgents = (ids: readonly string[]): string[] => {
    if (!options.agentIds) return [...ids];
    const known = new Set(options.agentIds());
    return ids.filter((id) => known.has(id));
  };

  const sendsWithoutAsking = Effect.fn("EmailService.sendsWithoutAsking")(function* (agentId: string) {
    yield* load;
    return preferences.get().agentsSendWithoutAsking.includes(agentId);
  });

  const setSendsWithoutAsking = Effect.fn("EmailService.setSendsWithoutAsking")(function* (
    agentId: string,
    allowed: boolean,
  ) {
    yield* load;
    const current = preferences.get().agentsSendWithoutAsking;
    if (current.includes(agentId) === allowed) return;
    if (allowed && existingAgents(current).length >= AGENTS_SEND_WITHOUT_ASKING)
      return yield* Effect.fail(emailError("limit"));
    yield* preferences.update((value) => ({
      ...value,
      agentsSendWithoutAsking: allowed
        ? [...existingAgents(value.agentsSendWithoutAsking), agentId]
        : value.agentsSendWithoutAsking.filter((id) => id !== agentId),
    }));
    yield* changed;
  });

  const whileEnabled = Effect.andThen(load, () =>
    preferences.get().enabled ? Effect.void : Effect.fail(emailError("missing")),
  );

  function gated<I extends unknown[], A>(
    operation: (...input: I) => Effect.Effect<A, EmailError>,
  ): (...input: I) => Effect.Effect<A, EmailError> {
    return (...input) => Effect.andThen(whileEnabled, operation(...input));
  }

  return {
    setArrivalListener: (listener) => {
      arrivalListener = listener;
    },
    followUpMailboxes: () =>
      !loaded
        ? null
        : preferences.get().enabled
          ? accounts
              .list()
              .flatMap((entry) => (canSignIn(entry) ? [{ id: entry.account.id, address: entry.account.address }] : []))
          : [],
    checkFollowUp: gated(checkFollowUp),
    receiveArrivals: (arrivals, delivery) =>
      receiveArrivals(arrivals, { ...delivery, read: gated(readArrival), background }),
    sendFromWorkflow: gated(sendFromWorkflow),
    sendAndFile: gated(sendAndFile),
    sendsWithoutAsking: gated(sendsWithoutAsking),
    setSendsWithoutAsking: gated(setSendsWithoutAsking),
    settings,
    setSettings,
    overview: gated(overview),
    defaultAccountId,
    detect: gated((input: EmailDetectInput) => detectEmailSettings(input)),
    startSignIn: gated(startSignIn),
    addAccount: gated(addAccount),
    updateAccount: gated(updateAccount),
    removeAccount: gated(removeAccount),
    list: gated(list),
    thread: gated(thread),
    apply: gated(apply),
    conversationRefs: gated(conversationRefs),
    send: gated(send),
    saveDraft: gated(saveDraft),
    deleteDraft: gated(deleteDraft),
    enhance: gated((input: EmailEnhanceInput) => enhanceDictation(options.generateText, input)),
    templates: gated(templates),
    saveTemplate: gated(saveTemplate),
    removeTemplate: gated(removeTemplate),
    saveSignature: gated(saveSignature),
    removeSignature: gated(removeSignature),
    setDefaultSignature: gated(setDefaultSignature),
    signatureCards: gated(signatureCards),
    saveSignatureCard: gated(saveSignatureCard),
    addPicture: gated(addPicture),
    picture: gated(picture),
    suggest: gated(suggest),
    attachment: gated(attachment),
    messageLink: gated(messageLink),
    locate: gated(locate),
    sentFrom: gated(sentFrom),
    start: () => {
      const unscanned = Effect.suspend(() =>
        detectAliasesLater(
          accounts
            .list()
            .filter((entry) => !entry.account.aliasesFound)
            .map((entry) => entry.account.id),
        ),
      );
      Effect.runFork(load.pipe(Effect.andThen(restartWatcher()), Effect.andThen(unscanned), Effect.ignore));
    },
    dispose: () =>
      Effect.runPromise(
        Effect.suspend(() => {
          if (disposed) return Effect.void;
          disposed = true;
          listings.clear();
          messages.clear();
          listedIds.clear();
          morePages.clear();
          return Effect.all([sync.flush(), saveThreads], { discard: true }).pipe(
            Effect.andThen(Scope.close(background, Exit.void)),
            Effect.andThen(Effect.sync(() => threads.clear())),
            Effect.andThen(
              Effect.all([watcher.stop(), pool.closeAll(), smtp.closeAll()], {
                concurrency: "unbounded",
                discard: true,
              }),
            ),
          );
        }),
      ),
  };
}
