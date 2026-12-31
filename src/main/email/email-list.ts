import { randomBytes } from "node:crypto";
import type { EmailListFlag, EmailPerson } from "@openbot/contracts/ipc";
import { EMAIL_LIMITS } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { FetchMessageObject, FetchQueryObject, MailboxObject, MessageAddressObject, SearchObject } from "imapflow";
import { htmlOfPlainPage, htmlToText, startsAsHtmlPage } from "../../backend/mail-text";
import { type BoundedCache, type MessageCacheScope, mailboxKey, messageKey } from "./email-cache";
import { emailError } from "./email-errors";
import type { ImapSession } from "./email-imap";
import { hasAttachments, htmlAlternatives, partText, type TextPart, textPart } from "./email-structure";
import { messageIds, parseHeaderBlock, previewText } from "./email-text";
import type { ListedMessage } from "./email-threads";

const LIST_PAGE_SIZE = 50;
const PREVIEW_BYTES = 4_096;
const HTML_PREVIEW_BYTES = 16_384;

export function person(address: MessageAddressObject | undefined): EmailPerson {
  return {
    name: (address?.name ?? "").slice(0, EMAIL_LIMITS.name),
    address: (address?.address ?? "").slice(0, EMAIL_LIMITS.address),
  };
}

function timestamp(value: Date | string | undefined): number | null {
  if (value === undefined) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

export function messageTime(message: FetchMessageObject): number {
  return timestamp(message.envelope?.date) ?? timestamp(message.internalDate) ?? 0;
}

function keywordsOf(flags: Set<string> | undefined): string[] {
  return [...(flags ?? [])].filter((flag) => !flag.startsWith("\\"));
}

export type CachedListing = Omit<ListedMessage, "seen" | "flagged" | "keywords">;

export function withoutFlags({
  seen: _seen,
  flagged: _flagged,
  keywords: _keywords,
  ...listing
}: ListedMessage): CachedListing {
  return listing;
}

function withFlags(listing: CachedListing, flags: Set<string> | undefined): ListedMessage {
  return {
    ...listing,
    seen: flags?.has("\\Seen") ?? false,
    flagged: flags?.has("\\Flagged") ?? false,
    keywords: keywordsOf(flags),
  };
}

export function messageParents(message: FetchMessageObject): string[] {
  const headers = parseHeaderBlock(message.headers);
  return [
    ...messageIds(message.envelope?.inReplyTo ?? headers.get("in-reply-to")),
    ...messageIds(headers.get("references")),
  ];
}

function listing(folderPath: string, message: FetchMessageObject, preview: string): CachedListing {
  const envelope = message.envelope;
  const parents = messageParents(message);
  return {
    uid: message.uid,
    folderPath,
    messageId: messageIds(envelope?.messageId)[0] ?? null,
    parents,
    subject: (envelope?.subject ?? "").slice(0, EMAIL_LIMITS.subject),
    from: person(envelope?.from?.[0] ?? envelope?.sender?.[0]),
    to: (envelope?.to ?? []).slice(0, EMAIL_LIMITS.recipients).map(person),
    at: messageTime(message),
    attachments: hasAttachments(message.bodyStructure),
    preview,
  };
}

export interface ListSearch {
  query: string | undefined;
  before: number | undefined;
  tagId: string | undefined;
  flag: EmailListFlag | undefined;
}

export type TextSearch = "combined" | "keyed" | "none";

function filterCriteria({ before, tagId, flag }: ListSearch): SearchObject {
  return {
    ...(before === undefined ? {} : { uid: `1:${before - 1}` }),
    ...(tagId === undefined ? {} : { keyword: tagId }),
    ...(flag === "starred" ? { flagged: true } : {}),
    ...(flag === "unread" ? { seen: false } : {}),
  };
}

function textKeys(text: string): SearchObject[] {
  return [{ subject: text }, { from: text }, { body: text }];
}

function textCriteria(text: string): SearchObject {
  return { or: textKeys(text) };
}

function searchCriteria(search: ListSearch, textSearch: TextSearch): SearchObject[] {
  const filters = filterCriteria(search);
  const text = search.query?.trim();
  if (!text) return Object.keys(filters).length === 0 ? [] : [filters];
  const keys = textSearch === "keyed" ? textKeys(text) : [textCriteria(text)];
  return keys.map((key) => ({ ...filters, ...key }));
}

export type TextKind = "ascii" | "unicode";

const NON_ASCII = /[\u0080-\uffff]/;
const WORDS = /[\p{L}\p{M}\p{N}]{2,}/gu;
const SAMPLED_MESSAGES = 10;
const KNOWN_TEXTS = 3;
const TEXT_CHECK_TIMEOUT_MS = 5_000;

export function textKind(text: string): TextKind {
  return NON_ASCII.test(text) ? "unicode" : "ascii";
}

function sampledMessages(exists: number): string {
  const step = Math.max(1, (exists - 1) / (SAMPLED_MESSAGES - 1));
  const positions = Array.from({ length: Math.min(SAMPLED_MESSAGES, exists) }, (_, index) =>
    Math.round(exists - index * step),
  );
  return [...new Set(positions)].join(",");
}

function knownText(message: FetchMessageObject, kind: TextKind): string[] {
  const sender = message.envelope?.from?.[0];
  if (kind === "ascii") {
    const address = sender?.address ?? "";
    return address !== "" && textKind(address) === "ascii" ? [address] : [];
  }
  const words = `${sender?.name ?? ""} ${message.envelope?.subject ?? ""}`.match(WORDS) ?? [];
  return words.filter((word) => textKind(word) === "unicode").slice(0, 1);
}

const textSearchAnswers = new WeakMap<ImapSession["client"], Map<TextKind, boolean>>();

const findsKnownText = Effect.fn("EmailList.findsKnownText")(function* (
  session: ImapSession,
  exists: number,
  kind: TextKind,
) {
  if (exists === 0) return true;
  const answers = textSearchAnswers.get(session.client) ?? new Map<TextKind, boolean>();
  textSearchAnswers.set(session.client, answers);
  const known = answers.get(kind);
  if (known !== undefined) return known;
  const sampled = yield* session.call((client) =>
    client.fetchAll(sampledMessages(exists), { uid: true, envelope: true }),
  );
  const texts = sampled.sort((left, right) => right.uid - left.uid).flatMap((message) => knownText(message, kind));
  if (texts.length < 2) return true;
  for (const text of [...new Set(texts)].slice(0, KNOWN_TEXTS)) {
    const found = yield* session.call((client) => client.search(textCriteria(text), { uid: true }));
    if (!found) return true;
    if (found.length === 0) continue;
    answers.set(kind, true);
    return true;
  }
  answers.set(kind, false);
  return false;
});

const FIRST_IDEOGRAPH = 0x4e00;
const IDEOGRAPHS = 0x5000;

function randomText(kind: TextKind): string {
  if (kind === "ascii") return randomBytes(16).toString("hex");
  const codes = Array.from({ length: 16 }, () => FIRST_IDEOGRAPH + (randomBytes(2).readUInt16BE() % IDEOGRAPHS));
  return String.fromCodePoint(...codes);
}

const textSearches = new WeakMap<ImapSession["client"], Map<TextKind, TextSearch>>();

const textSearchWith = Effect.fn("EmailList.textSearchWith")(function* (session: ImapSession, search: ListSearch) {
  const kind = textKind(search.query ?? "");
  const answers = textSearches.get(session.client) ?? new Map<TextKind, TextSearch>();
  textSearches.set(session.client, answers);
  const known = answers.get(kind);
  if (known !== undefined) return known;
  const nowhere = randomText(kind);
  const filters = filterCriteria(search);
  const finds = (criteria: SearchObject) =>
    session
      .call((client) => client.search({ ...filters, ...criteria }, { uid: true }))
      .pipe(Effect.flatMap((found) => (found ? Effect.succeed(found.length > 0) : Effect.fail(emailError("server")))));
  let answer: TextSearch = "combined";
  if (yield* finds(textCriteria(nowhere))) {
    answer = "keyed";
    for (const key of textKeys(nowhere)) if (answer === "keyed" && (yield* finds(key))) answer = "none";
  }
  answers.set(kind, answer);
  return answer;
});

function withinTextCheckTime<A, E>(check: Effect.Effect<A, E>) {
  return check.pipe(
    Effect.timeoutOrElse({ duration: TEXT_CHECK_TIMEOUT_MS, orElse: () => Effect.fail(emailError("timeout")) }),
  );
}

export function searchesText(session: ImapSession, folderPath: string, kind: TextKind) {
  return withinTextCheckTime(
    session.withMailbox(folderPath, (mailbox) => findsKnownText(session, mailbox.exists, kind)),
  );
}

export function textSearchOf(session: ImapSession, folderPath: string, search: ListSearch) {
  return withinTextCheckTime(session.withMailbox(folderPath, () => textSearchWith(session, search)));
}

const fetchPartTexts = Effect.fn("EmailList.partTexts")(function* (
  session: ImapSession,
  wanted: ReadonlyMap<number, TextPart>,
  maxLengthOf: (html: boolean) => number,
) {
  const groups = new Map<string, { key: string; html: boolean; parts: Map<number, TextPart> }>();
  for (const [uid, part] of wanted) {
    const id = `${part.key}\n${part.html}`;
    const group = groups.get(id) ?? { key: part.key, html: part.html, parts: new Map<number, TextPart>() };
    group.parts.set(uid, part);
    groups.set(id, group);
  }
  const texts = new Map<number, string>();
  for (const { key, html, parts } of groups.values()) {
    const maxLength = maxLengthOf(html);
    const fetched = yield* session.call((client) =>
      client.fetchAll([...parts.keys()], { uid: true, bodyParts: [{ key, start: 0, maxLength }] }, { uid: true }),
    );
    for (const message of fetched) {
      const part = parts.get(message.uid);
      const text = part ? partText(message, part) : null;
      if (text !== null) texts.set(message.uid, text);
    }
  }
  return texts;
});

function pageWords(text: string, isCut: boolean): string {
  const page = htmlOfPlainPage(text) ?? (isCut ? text : null);
  return page === null ? text : htmlToText(page);
}

const fetchPreviews = Effect.fn("EmailList.previews")(function* (
  session: ImapSession,
  messages: readonly FetchMessageObject[],
) {
  const parts = new Map<number, TextPart>();
  for (const message of messages) {
    const part = textPart(message.bodyStructure);
    if (part) parts.set(message.uid, part);
  }
  const texts = yield* fetchPartTexts(session, parts, (html) => (html ? HTML_PREVIEW_BYTES : PREVIEW_BYTES));
  const pages = new Map<number, TextPart>();
  for (const { uid, bodyStructure, flags } of messages) {
    const part = parts.get(uid);
    if (part && !part.html && !flags?.has("\\Draft") && startsAsHtmlPage(texts.get(uid) ?? ""))
      pages.set(uid, htmlAlternatives(bodyStructure, part)[0] ?? part);
  }
  const pageTexts = yield* fetchPartTexts(session, pages, () => HTML_PREVIEW_BYTES);
  for (const [uid, page] of pages) {
    const read = pageTexts.get(uid);
    if (read) texts.set(uid, page.html ? read : pageWords(read, page.size > HTML_PREVIEW_BYTES));
    else texts.set(uid, pageWords(texts.get(uid) ?? "", (parts.get(uid)?.size ?? 0) > PREVIEW_BYTES));
  }
  return new Map([...texts].map(([uid, text]) => [uid, previewText(text)]));
});

export interface ListedPage {
  messages: ListedMessage[];
  next: number | null;
  unsearchable?: true;
}

const LISTING_FIELDS = {
  uid: true,
  flags: true,
  envelope: true,
  bodyStructure: true,
  internalDate: true,
  headers: ["references", "in-reply-to"],
} satisfies FetchQueryObject;

function requestedListingRows(uids: readonly number[], rows: readonly FetchMessageObject[]): FetchMessageObject[] {
  const requested = new Set(uids);
  const kept = new Map<number, FetchMessageObject>();
  for (const row of rows) if (requested.has(row.uid) && row.envelope) kept.set(row.uid, row);
  return [...kept.values()];
}

const fetchListings = Effect.fn("EmailList.listings")(function* (
  session: ImapSession,
  folderPath: string,
  uids: readonly number[],
) {
  if (uids.length === 0) return [];
  const rows = yield* session.call((client) => client.fetchAll([...uids], LISTING_FIELDS, { uid: true }));
  const fetched = requestedListingRows(uids, rows);
  const previews = yield* fetchPreviews(session, fetched);
  return fetched.map((message) => ({
    listing: listing(folderPath, message, previews.get(message.uid) ?? ""),
    flags: message.flags,
  }));
});

const fetchFlags = Effect.fn("EmailList.flags")(function* (session: ImapSession, uids: readonly number[]) {
  if (uids.length === 0) return new Map<number, Set<string> | undefined>();
  const fetched = yield* session.call((client) =>
    client.fetchAll([...uids], { uid: true, flags: true }, { uid: true }),
  );
  return new Map(fetched.map((message) => [message.uid, message.flags]));
});

interface PageUids {
  uids: number[];
  more: boolean;
  flags: Map<number, Set<string> | undefined> | null;
}

function newestRange(exists: number): number {
  return Math.max(1, exists - LIST_PAGE_SIZE + 1);
}

const newestUids = Effect.fn("EmailList.newest")(function* (
  session: ImapSession,
  mailbox: MailboxObject,
  alreadyOpen: boolean,
) {
  const fetchFrom = (first: number) =>
    session.call((client) => client.fetchAll(`${first}:*`, { uid: true, flags: true }));
  if (alreadyOpen) yield* session.call((client) => client.noop());
  const counted = mailbox.exists;
  if (counted === 0) return { uids: [], more: false, flags: null } satisfies PageUids;
  let first = newestRange(counted);
  let fetched = yield* fetchFrom(first);
  if (mailbox.exists !== counted && fetched.length < Math.min(LIST_PAGE_SIZE, mailbox.exists)) {
    first = newestRange(mailbox.exists);
    fetched = mailbox.exists === 0 ? [] : yield* fetchFrom(first);
  }
  const uids = fetched.map((message) => message.uid).sort((left, right) => right - left);
  return {
    uids: uids.slice(0, LIST_PAGE_SIZE),
    more: first > 1 || uids.length > LIST_PAGE_SIZE,
    flags: new Map(fetched.map((message) => [message.uid, message.flags])),
  } satisfies PageUids;
});

const searchedUids = Effect.fn("EmailList.searched")(function* (
  session: ImapSession,
  searches: readonly SearchObject[],
  before: number | undefined,
) {
  const matched = new Set<number>();
  for (const criteria of searches) {
    const found = yield* session.call((client) => client.search(criteria, { uid: true }));
    if (found === false) return yield* Effect.fail(emailError("server"));
    for (const uid of found ?? []) matched.add(uid);
  }
  const uids = [...matched].filter((uid) => before === undefined || uid < before).sort((left, right) => right - left);
  return { uids: uids.slice(0, LIST_PAGE_SIZE), more: uids.length > LIST_PAGE_SIZE, flags: null } satisfies PageUids;
});

export const listMessages = Effect.fn("EmailList.messages")(function* (
  session: ImapSession,
  scope: MessageCacheScope,
  search: ListSearch,
  cache: BoundedCache<CachedListing>,
  textSearch: TextSearch = "combined",
) {
  if (search.before !== undefined && search.before <= 1) return { messages: [], next: null } satisfies ListedPage;
  const openBefore = session.client.mailbox ? session.client.mailbox.path : null;
  return yield* session.withMailbox(scope.folderPath, (mailbox) =>
    Effect.gen(function* () {
      const searches = searchCriteria(search, textSearch);
      const listed = searches.length
        ? yield* searchedUids(session, searches, search.before)
        : yield* newestUids(session, mailbox, openBefore === mailbox.path);
      const page = listed.uids;
      if (page.length === 0) return { messages: [], next: null } satisfies ListedPage;
      const box = mailboxKey(scope, mailbox);
      const known = new Map<number, CachedListing>();
      for (const uid of page) {
        const cached = cache.get(messageKey(box, uid));
        if (cached) known.set(uid, cached);
      }
      const flags = listed.flags ?? (yield* fetchFlags(session, [...known.keys()]));
      const fresh = yield* fetchListings(
        session,
        scope.folderPath,
        page.filter((uid) => !known.has(uid)),
      );
      for (const entry of fresh) {
        cache.set(messageKey(box, entry.listing.uid), entry.listing);
        known.set(entry.listing.uid, entry.listing);
        flags.set(entry.listing.uid, entry.flags);
      }
      const messages = page.flatMap((uid) => {
        const cached = known.get(uid);
        return cached && flags.has(uid) ? [withFlags(cached, flags.get(uid))] : [];
      });
      const lowest = page.at(-1) ?? null;
      return { messages, next: listed.more ? lowest : null } satisfies ListedPage;
    }),
  );
});

const THREAD_LOOKUP_LIMIT = 100;

const listedOf = Effect.fn("EmailList.listedOf")(function* (
  session: ImapSession,
  folderPath: string,
  uids: readonly number[],
) {
  const fetched = yield* fetchListings(session, folderPath, uids);
  return fetched.map((entry) => withFlags(entry.listing, entry.flags));
});

export const exactMatch = Effect.fn("EmailList.exactMatch")(function* (
  session: ImapSession,
  folderPath: string,
  messageId: string,
  confirmAbsent = false,
) {
  const found = yield* session.call((client) => client.search({ header: { "message-id": messageId } }, { uid: true }));
  if (found === false && confirmAbsent) return yield* Effect.fail(emailError("server"));
  const uids = [...(found || [])].sort((left, right) => right - left).slice(0, THREAD_LOOKUP_LIMIT);
  const listed = yield* listedOf(session, folderPath, uids);
  return listed.find((message) => message.messageId === messageId) ?? null;
});

interface LocatedMessages {
  target: ListedMessage;
  messages: ListedMessage[];
}

export const locateThreadMessages = Effect.fn("EmailList.locate")(function* (
  session: ImapSession,
  folderPath: string,
  messageId: string,
) {
  return yield* session.withMailbox(folderPath, () =>
    Effect.gen(function* () {
      const target = yield* exactMatch(session, folderPath, messageId);
      if (!target) return null;
      const ids = [...new Set([messageId, ...target.parents])].slice(0, THREAD_LOOKUP_LIMIT);
      const criteria: SearchObject[] = [
        { header: { references: messageId } },
        ...ids.map((id): SearchObject => ({ header: { "message-id": id } })),
      ];
      const found = yield* session.call((client) => client.search({ or: criteria }, { uid: true }));
      const uids = [...(found || [])]
        .filter((uid) => uid !== target.uid)
        .sort((left, right) => right - left)
        .slice(0, THREAD_LOOKUP_LIMIT);
      const related = yield* listedOf(session, folderPath, uids);
      return { target, messages: [target, ...related] } satisfies LocatedMessages;
    }),
  );
});

const GROUPING_FIELDS = {
  uid: true,
  envelope: true,
  internalDate: true,
  headers: ["references", "in-reply-to"],
  threadId: true,
} satisfies FetchQueryObject;

export interface GroupingRow {
  message: ListedMessage;
  emailId: string | null;
  threadId: string | null;
}

export const fetchForGrouping = Effect.fn("EmailList.forGrouping")(function* (
  session: ImapSession,
  folderPath: string,
  uids: readonly number[],
) {
  if (uids.length === 0) return [];
  const rows = yield* session.call((client) => client.fetchAll([...uids], GROUPING_FIELDS, { uid: true }));
  return requestedListingRows(uids, rows).map(
    (row): GroupingRow => ({
      message: withFlags(listing(folderPath, row, ""), undefined),
      emailId: row.emailId ?? null,
      threadId: row.threadId ?? null,
    }),
  );
});

export const messageIdOf = Effect.fn("EmailList.messageIdOf")(function* (
  session: ImapSession,
  folderPath: string,
  uid: number,
) {
  const fetched = yield* session.withMailbox(folderPath, () =>
    session.call((client) => client.fetchOne(String(uid), { uid: true, envelope: true }, { uid: true })),
  );
  return fetched ? (messageIds(fetched.envelope?.messageId)[0] ?? null) : null;
});
