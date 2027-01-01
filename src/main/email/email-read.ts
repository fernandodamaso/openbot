import { readEmailDesignMarker } from "@openbot/brand/email-designs";
import type { EmailAttachment, EmailMessage, EmailMessageRef, EmailOwner, EmailPerson } from "@openbot/contracts/ipc";
import { canSendFromEmailAddress, EMAIL_LIMITS, ownsEmailAddress } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { FetchMessageObject, FetchQueryObject, MessageStructureObject, SearchObject } from "imapflow";
import type { Address, Attachment, Email } from "postal-mime";
import { collapseBlankLines, htmlOfPlainPage, htmlToText, startsAsHtmlPage } from "../../backend/mail-text";
import { type BoundedCache, type MessageCacheScope, mailboxKey, messageKey } from "./email-cache";
import { emailError } from "./email-errors";
import { type ImapSession, isGmail } from "./email-imap";
import { messageParents, messageTime, person } from "./email-list";
import type { EmailError } from "./email-operations";
import {
  attachmentsOf,
  type BodySection,
  bodyParts,
  contentIdOf,
  inlinePartsOf,
  parsedSections,
  partHtml,
  partText,
  readSections,
  type TextPart,
} from "./email-structure";
import { clip, isMailHtmlTooLong, mailHtml, messageIds, parseHeaderBlock } from "./email-text";

const FULL_SOURCE_LIMIT = 5 * 1024 * 1024;
const INLINE_SOURCE_BYTES = 256 * 1024;
const SOURCE_BATCH_BYTES = 8 * 1024 * 1024;
const SENT_REPLY_LIMIT = 50;
const SENT_SEARCH_IDS = 10;
const REPLY_SEARCH_TIMEOUT_MS = 30_000;
const HEADER_SEARCH_MESSAGES = 100_000;
const REPLY_HEADER_FIELDS = {
  uid: true,
  envelope: true,
  headers: ["references", "in-reply-to"],
} satisfies FetchQueryObject;
const ENCODED_TEXT_LIMIT = EMAIL_LIMITS.text * 4;
const ENCODED_HTML_LIMIT = Math.ceil(EMAIL_LIMITS.html * 1.4);

export interface ReadMessage {
  message: EmailMessage;
  messageId: string | null;
  parents?: string[] | undefined;
  at: number;
  onlyFormattingLost?: boolean;
}

export function isTextTruncated(read: ReadMessage): boolean {
  return read.message.truncated && !read.onlyFormattingLost;
}

function people(addresses: readonly Address[] | undefined): EmailPerson[] {
  const flat = (addresses ?? []).flatMap((address) => (address.group ? address.group : [address]));
  return flat.slice(0, EMAIL_LIMITS.recipients).map((mailbox) => person(mailbox));
}

function attachmentSize(attachment: Attachment): number {
  const { content } = attachment;
  return typeof content === "string" ? Buffer.byteLength(content) : content.byteLength;
}

function parsedAttachments(email: Email): EmailAttachment[] {
  return email.attachments
    .filter((attachment) => attachment.disposition === "attachment" || (attachment.filename && !attachment.related))
    .slice(0, EMAIL_LIMITS.attachments)
    .map((attachment) => ({
      name: (attachment.filename ?? "").slice(0, EMAIL_LIMITS.fileName),
      size: attachmentSize(attachment),
      type: attachment.mimeType.toLowerCase().slice(0, EMAIL_LIMITS.mimeType),
      part: "",
    }));
}

interface MessageBody {
  text: string;
  html: string;
}

function bodyText({ text, html }: MessageBody): string {
  return text.trim() ? collapseBlankLines(text) : htmlToText(html);
}

function templateOf(email: Email): Pick<EmailMessage, "template"> {
  if (!email.html || !email.text?.trim()) return {};
  const marker = readEmailDesignMarker(email.html);
  return marker ? { template: marker } : {};
}

const CID_REFERENCE = /cid:([^"'\s)>]+)/giu;

function contentIdKey(value: string): string {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    decoded = value;
  }
  return contentIdOf(decoded).toLowerCase();
}

function usedContentIds(html: string): Set<string> {
  return new Set([...html.matchAll(CID_REFERENCE)].map((match) => contentIdKey(match[1] ?? "")));
}

function richOf(
  html: string | null,
  structure: MessageStructureObject | undefined,
): Pick<EmailMessage, "html" | "inline"> {
  if (!html) return {};
  const inline = inlinePartsOf(structure, usedContentIds(html));
  return inline.length > 0 ? { html, inline } : { html };
}

type ReadOwner = EmailOwner & { sentFolder: string | null; draftsFolder: string | null };

function isDraftMessage(own: ReadOwner, folderPath: string, fetched: FetchMessageObject): boolean {
  return folderPath === own.draftsFolder || (fetched.flags?.has("\\Draft") ?? false);
}

function isOutgoing(own: ReadOwner, folderPath: string, address: string): boolean {
  if (ownsEmailAddress(own, address)) return true;
  return folderPath === own.sentFolder && canSendFromEmailAddress(own, address);
}

function replyToOf(from: EmailPerson, replyTo: readonly EmailPerson[]): Pick<EmailMessage, "replyTo"> {
  const key = from.address.toLowerCase();
  const others = replyTo.filter((entry) => entry.address !== "");
  return others.some((entry) => entry.address.toLowerCase() !== key) ? { replyTo: others } : {};
}

function baseMessage(folderPath: string, fetched: FetchMessageObject, own: ReadOwner) {
  const envelope = fetched.envelope;
  const from = person(envelope?.from?.[0] ?? envelope?.sender?.[0]);
  return {
    ref: { folderPath, uid: fetched.uid },
    from,
    ...replyToOf(from, (envelope?.replyTo ?? []).slice(0, EMAIL_LIMITS.recipients).map(person)),
    to: (envelope?.to ?? []).slice(0, EMAIL_LIMITS.recipients).map(person),
    cc: (envelope?.cc ?? []).slice(0, EMAIL_LIMITS.recipients).map(person),
    bcc: (envelope?.bcc ?? []).slice(0, EMAIL_LIMITS.recipients).map(person),
    subject: (envelope?.subject ?? "").slice(0, EMAIL_LIMITS.subject),
    at: new Date(messageTime(fetched)).toISOString(),
    unread: !(fetched.flags?.has("\\Seen") ?? false),
    starred: fetched.flags?.has("\\Flagged") ?? false,
    outgoing: isOutgoing(own, folderPath, from.address),
  };
}

const readableBody = Effect.fn("EmailRead.readableBody")(function* (
  sent: MessageBody,
  sections: readonly BodySection[],
  readParts: (parts: readonly TextPart[]) => Effect.Effect<FetchMessageObject | null, EmailError>,
) {
  if (!startsAsHtmlPage(sent.text)) return sent;
  const [first] = sections;
  if (first?.plain.length === 0) return sent;
  if (first && first.html.length > 0 && sent.html.trim()) {
    const alternatives = sections.filter(({ plain, html }) => plain.length > 0 && html.length > 0);
    const fetched = yield* readParts(alternatives.flatMap(({ html }) => html));
    const saysAll = alternatives.every(({ html }) => html.some((part) => fetched && partText(fetched, part)));
    if (saysAll) return { text: "", html: sent.html };
  }
  const page = htmlOfPlainPage(sent.text);
  if (page === null) return sent;
  const hasOtherHtml = sections.slice(1).some(({ html }) => html.length > 0);
  return hasOtherHtml ? { text: htmlToText(page), html: sent.html } : { text: "", html: page };
});

const parseFull = Effect.fn("EmailRead.full")(function* (
  session: ImapSession,
  folderPath: string,
  fetched: FetchMessageObject,
  raw: Buffer,
  own: ReadOwner,
) {
  const { default: PostalMime } = yield* Effect.tryPromise({
    try: () => import("postal-mime"),
    catch: () => emailError("server"),
  });
  const email = yield* Effect.tryPromise({ try: () => PostalMime.parse(raw), catch: () => emailError("server") });
  const base = baseMessage(folderPath, fetched, own);
  const fromParsed = email.from && !email.from.group ? person(email.from) : base.from;
  const sent = { text: email.text ?? "", html: email.html ?? "" };
  const content = isDraftMessage(own, folderPath, fetched)
    ? sent
    : yield* readableBody(sent, parsedSections(fetched.bodyStructure), (parts) =>
        fetchParts(session, fetched.uid, [...wantedParts([], parts).values()]),
      );
  const body = clip(bodyText(content), EMAIL_LIMITS.text);
  const outgoing = isOutgoing(own, folderPath, fromParsed.address);
  const template = outgoing ? templateOf(email) : {};
  const html = mailHtml(content.html);
  const source = content.html.trim();
  const omitsHtml =
    html === null &&
    source !== "" &&
    (folderPath === own.draftsFolder || (!template.template && isMailHtmlTooLong(source)));
  const { replyTo: envelopeReplyTo, ...rest } = base;
  const message: EmailMessage = {
    ...rest,
    from: fromParsed,
    ...replyToOf(fromParsed, email.replyTo ? people(email.replyTo) : (envelopeReplyTo ?? [])),
    to: email.to ? people(email.to) : base.to,
    cc: email.cc ? people(email.cc) : base.cc,
    bcc: email.bcc ? people(email.bcc) : base.bcc,
    subject: (email.subject ?? base.subject).slice(0, EMAIL_LIMITS.subject),
    outgoing,
    text: body.text,
    truncated: body.truncated || omitsHtml,
    attachments: fetched.bodyStructure ? attachmentsOf(fetched.bodyStructure) : parsedAttachments(email),
    ...(template.template ? template : richOf(html, fetched.bodyStructure)),
  };
  return readOf(fetched, message, omitsHtml && !body.truncated);
});

interface WantedPart {
  key: string;
  start: number;
  maxLength: number;
}

function wantedParts(text: readonly TextPart[], html: readonly TextPart[]): Map<string, WantedPart> {
  const wanted = new Map(html.map(({ key }) => [key, { key, start: 0, maxLength: ENCODED_HTML_LIMIT }]));
  let left = ENCODED_TEXT_LIMIT;
  for (const { key, size } of text) {
    if (left <= 0) break;
    if (!wanted.has(key)) wanted.set(key, { key, start: 0, maxLength: left });
    left -= size;
  }
  return wanted;
}

const fetchParts = Effect.fn("EmailRead.parts")(function* (
  session: ImapSession,
  uid: number,
  wanted: readonly WantedPart[],
) {
  if (wanted.length === 0) return null;
  const fetched = yield* session.call((client) =>
    client.fetchOne(String(uid), { uid: true, bodyParts: [...wanted] }, { uid: true }),
  );
  return fetched || null;
});

function isWhole(fetched: FetchMessageObject | null, part: TextPart, wanted: WantedPart | undefined): boolean {
  if (part.size === 0) return true;
  const content = fetched?.bodyParts?.get(part.key);
  return content !== undefined && wanted !== undefined && content.length < wanted.maxLength;
}

function joinParts(texts: readonly (string | null)[]): string {
  return texts.filter((text) => text !== null).join("\n");
}

const readTextOnly = Effect.fn("EmailRead.textOnly")(function* (
  session: ImapSession,
  folderPath: string,
  fetched: FetchMessageObject,
  own: ReadOwner,
) {
  const parts = bodyParts(fetched.bodyStructure);
  const htmlSize = parts.html.reduce((sum, part) => sum + part.size, 0);
  const htmlParts = htmlSize <= ENCODED_HTML_LIMIT ? parts.html : [];
  const wanted = wantedParts(parts.text, htmlParts);
  const partFetch = yield* fetchParts(session, fetched.uid, [...wanted.values()]);
  const sent = {
    text: joinParts(parts.text.map((part) => partFetch && partText(partFetch, part))),
    html: joinParts(htmlParts.map((part) => partFetch && partHtml(partFetch, part))),
  };
  const content = isDraftMessage(own, folderPath, fetched)
    ? sent
    : yield* readableBody(sent, readSections(fetched.bodyStructure), () => Effect.succeed(partFetch));
  const html = mailHtml(content.html);
  const body = clip(bodyText(content), EMAIL_LIMITS.text);
  const whole =
    parts.complete &&
    htmlParts.length === parts.html.length &&
    (parts.html.length === 0 || html !== null) &&
    [...parts.text, ...htmlParts].every((part) => isWhole(partFetch, part, wanted.get(part.key)));
  const message: EmailMessage = {
    ...baseMessage(folderPath, fetched, own),
    text: body.text,
    truncated: body.truncated || !whole || folderPath === own.draftsFolder,
    attachments: attachmentsOf(fetched.bodyStructure),
    ...richOf(html, fetched.bodyStructure),
  };
  return message;
});

const META_FIELDS = {
  uid: true,
  flags: true,
  envelope: true,
  bodyStructure: true,
  internalDate: true,
  size: true,
  headers: ["references", "in-reply-to"],
} satisfies FetchQueryObject;

function threadField(session: ImapSession, threads: Set<string> | null): { threadId?: true } {
  return threads !== null && isGmail(session.client) ? { threadId: true } : {};
}

function keepThreadIds(threads: Set<string> | null, fetched: readonly FetchMessageObject[]): void {
  if (threads === null) return;
  for (const item of fetched) if (item.threadId) threads.add(item.threadId);
}

function sourceBatches(messages: readonly FetchMessageObject[]): FetchMessageObject[][] {
  const batches: FetchMessageObject[][] = [];
  let current: FetchMessageObject[] = [];
  let bytes = 0;
  for (const message of messages) {
    const size = message.size ?? 0;
    if (current.length > 0 && bytes + size > SOURCE_BATCH_BYTES) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(message);
    bytes += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function withFlags(read: ReadMessage, flags: Set<string> | undefined): ReadMessage {
  return {
    ...read,
    message: { ...read.message, unread: !(flags?.has("\\Seen") ?? false), starred: flags?.has("\\Flagged") ?? false },
  };
}

const readSources = Effect.fn("EmailRead.sources")(function* (
  session: ImapSession,
  folderPath: string,
  messages: readonly FetchMessageObject[],
  own: ReadOwner,
) {
  const read: ReadMessage[] = [];
  for (const batch of sourceBatches(messages)) {
    const meta = new Map(batch.map((message) => [message.uid, message]));
    const sources = yield* session.call((client) =>
      client.fetchAll([...meta.keys()], { uid: true, source: true }, { uid: true }),
    );
    for (const source of sources) {
      const fetched = meta.get(source.uid);
      if (!fetched || !source.source) continue;
      read.push(yield* parseFull(session, folderPath, fetched, source.source, own));
    }
  }
  return read;
});

function readOf(fetched: FetchMessageObject, message: EmailMessage, onlyFormattingLost = false): ReadMessage {
  return {
    message,
    messageId: messageIds(fetched.envelope?.messageId)[0] ?? null,
    parents: messageParents(fetched),
    at: messageTime(fetched),
    onlyFormattingLost,
  };
}

function wholeSource(source: Buffer): boolean {
  return source.length < INLINE_SOURCE_BYTES;
}

const readUnknown = Effect.fn("EmailRead.unknown")(function* (
  session: ImapSession,
  folderPath: string,
  uids: readonly number[],
  own: ReadOwner,
  threads: Set<string> | null = null,
) {
  const fields = { ...META_FIELDS, ...threadField(session, threads) };
  const fetched = yield* session.call((client) =>
    client.fetchAll([...uids], { ...fields, source: { start: 0, maxLength: INLINE_SOURCE_BYTES } }, { uid: true }),
  );
  keepThreadIds(threads, fetched);
  const read: ReadMessage[] = [];
  const rest: FetchMessageObject[] = [];
  for (const item of fetched) {
    if (item.source && wholeSource(item.source))
      read.push(yield* parseFull(session, folderPath, item, item.source, own));
    else if ((item.size ?? 0) <= FULL_SOURCE_LIMIT) rest.push(item);
    else read.push(readOf(item, yield* readTextOnly(session, folderPath, item, own)));
  }
  read.push(...(yield* readSources(session, folderPath, rest, own)));
  return read;
});

const readOneMessage = Effect.fn("EmailRead.one")(function* (
  session: ImapSession,
  ref: EmailMessageRef,
  owner: EmailOwner,
) {
  const own: ReadOwner = {
    address: owner.address,
    aliases: owner.aliases,
    catchAll: owner.catchAll,
    sentFolder: null,
    draftsFolder: null,
  };
  const read = yield* session.withMailbox(ref.folderPath, () => readUnknown(session, ref.folderPath, [ref.uid], own));
  return read[0] ?? null;
});

const findMessageUid = Effect.fn("EmailRead.findUid")(function* (
  session: ImapSession,
  folderPath: string,
  messageId: string,
) {
  const found = yield* session.withMailbox(folderPath, () =>
    session.call((client) => client.search({ header: { "message-id": messageId } }, { uid: true })),
  );
  return [...(found || [])].sort((left, right) => right - left)[0] ?? null;
});

export function refreshOpenMailbox(
  session: ImapSession,
  folderPath: string,
  reopen: boolean,
): Effect.Effect<void, EmailError> {
  if (!session.client.mailbox || session.client.mailbox.path !== folderPath) return Effect.void;
  return session.withMailbox(folderPath, () =>
    Effect.asVoid(session.call<unknown>((client) => (reopen ? client.mailboxOpen(folderPath) : client.noop()))),
  );
}

export const readArrivalMessage = Effect.fn("EmailRead.arrival")(function* (
  session: ImapSession,
  arrival: { folderPath: string; uid: number | null; messageId: string | null },
  owner: EmailOwner,
  again: boolean,
) {
  yield* refreshOpenMailbox(session, arrival.folderPath, again);
  const uid =
    arrival.uid ?? (arrival.messageId ? yield* findMessageUid(session, arrival.folderPath, arrival.messageId) : null);
  if (uid === null) return null;
  const ref = { folderPath: arrival.folderPath, uid };
  const read = yield* readOneMessage(session, ref, owner);
  return read ? { ref, text: read.message.text, truncated: isTextTruncated(read) } : null;
});

const readFolder = Effect.fn("EmailRead.folder")(function* (
  session: ImapSession,
  scope: MessageCacheScope,
  uids: readonly number[],
  own: ReadOwner,
  cache: BoundedCache<ReadMessage>,
  validity: Map<string, string>,
  threads: Set<string>,
) {
  const { folderPath } = scope;
  return yield* session.withMailbox(folderPath, (mailbox) =>
    Effect.gen(function* () {
      const box = mailboxKey(scope, mailbox);
      validity.set(folderPath, String(mailbox.uidValidity));
      const known = new Map<number, ReadMessage>();
      for (const uid of uids) {
        const cached = cache.get(messageKey(box, uid));
        if (cached) known.set(uid, cached);
      }
      const read: ReadMessage[] = [];
      if (known.size > 0) {
        const flagged = yield* session.call((client) =>
          client.fetchAll(
            [...known.keys()],
            { uid: true, flags: true, ...threadField(session, threads) },
            { uid: true },
          ),
        );
        keepThreadIds(threads, flagged);
        for (const item of flagged) {
          const cached = known.get(item.uid);
          if (cached) read.push(withFlags(cached, item.flags));
        }
      }
      const unknown = uids.filter((uid) => !known.has(uid));
      if (unknown.length > 0) read.push(...(yield* readUnknown(session, folderPath, unknown, own, threads)));
      for (const item of read) cache.set(messageKey(box, item.message.ref.uid), item);
      return read;
    }),
  );
});

function newestIds(found: readonly ReadMessage[]): string[] {
  const newestFirst = [...found].sort((left, right) => right.at - left.at);
  return [...new Set(newestFirst.flatMap((item) => (item.messageId ? [item.messageId] : [])))];
}

interface ThreadSearch {
  ids: readonly string[];
  parents: readonly string[];
}

function threadSearch(ids: readonly string[], parents: readonly string[]): ThreadSearch {
  const known = new Set(ids);
  return {
    ids: ids.slice(0, SENT_SEARCH_IDS),
    parents: [...new Set(parents)].filter((id) => !known.has(id)).slice(0, SENT_SEARCH_IDS),
  };
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  const known = new Set(left);
  return known.size === right.length && right.every((id) => known.has(id));
}

function sameSearch(left: ThreadSearch, right: ThreadSearch): boolean {
  return sameIds(left.ids, right.ids) && sameIds(left.parents, right.parents);
}

function replySearches(
  { ids, parents }: ThreadSearch,
  threads: readonly string[],
  confirmNoReply: boolean,
): SearchObject[][] {
  const byHeader = [
    ...ids.flatMap((id): SearchObject[] => [{ header: { "in-reply-to": id } }, { header: { references: id } }]),
    ...parents.map((id): SearchObject => ({ header: { "message-id": id } })),
  ];
  if (threads.length === 0) return [byHeader];
  const byThread = threads.slice(0, SENT_SEARCH_IDS).map((threadId): SearchObject => ({ threadId }));
  return confirmNoReply ? [byThread, byHeader] : [byThread];
}

const findReplies = Effect.fn("EmailRead.replies")(function* (
  session: ImapSession,
  folderPath: string,
  search: ThreadSearch,
  threads: readonly string[] | null,
  { confirmNoReply, optionalReplies }: ThreadHints,
) {
  if (search.ids.length === 0) return [];
  const wanted = new Set(search.ids.map((id) => id.toLowerCase()));
  const wantedParents = new Set(search.parents.map((id) => id.toLowerCase()));
  return yield* session.withMailbox(folderPath, (mailbox) =>
    Effect.gen(function* () {
      const byThread = isGmail(session.client) && mailbox.exists > HEADER_SEARCH_MESSAGES;
      if (byThread && threads === null) return null;
      for (const terms of replySearches(search, byThread ? (threads ?? []) : [], confirmNoReply)) {
        const found = yield* session.call((client) => client.search({ or: terms }, { uid: true }));
        if (found === false && (confirmNoReply || optionalReplies)) return yield* Effect.fail(emailError("server"));
        const newest = [...(found || [])].sort((left, right) => right - left).slice(0, SENT_REPLY_LIMIT);
        if (newest.length === 0) continue;
        const fetched = yield* session.call((client) => client.fetchAll(newest, REPLY_HEADER_FIELDS, { uid: true }));
        const replies = fetched
          .filter(
            (message) =>
              messageParents(message).some((id) => wanted.has(id.toLowerCase())) ||
              messageIds(message.envelope?.messageId).some((id) => wantedParents.has(id.toLowerCase())),
          )
          .map((message) => message.uid)
          .sort((left, right) => right - left);
        if (replies.length > 0) return replies;
      }
      return [];
    }),
  );
});

export const earlierRecipient = Effect.fn("EmailRead.earlierRecipient")(function* (
  inFolder: InFolder,
  sent: string,
  incoming: ReadMessage,
  owner: EmailOwner,
) {
  const { folderPath, uid } = incoming.message.ref;
  const parent = yield* inFolder(folderPath, (session) =>
    session.withMailbox(folderPath, () =>
      session.call(async (client) => {
        const [message] = await client.fetchAll([uid], REPLY_HEADER_FIELDS, { uid: true });
        const envelope = message?.envelope;
        if (
          !message ||
          message.uid !== uid ||
          !envelope ||
          envelope.from?.length !== 1 ||
          messageIds(envelope.messageId)[0] !== incoming.messageId ||
          person(envelope.from[0]).address.toLowerCase() !== incoming.message.from.address.toLowerCase()
        )
          return null;
        const headers = parseHeaderBlock(message.headers);
        const parents = messageIds(envelope.inReplyTo ?? headers.get("in-reply-to"));
        if (parents.length) return parents.length === 1 ? parents[0] : null;
        return messageIds(headers.get("references")).at(-1) ?? null;
      }),
    ),
  );
  if (!parent || parent.length > 512 || incoming.message.replyTo?.length) return null;
  return yield* inFolder(sent, (session) =>
    session.withMailbox(sent, () =>
      session.call(async (client) => {
        const matches = await client.search({ header: { "message-id": parent } }, { uid: true });
        if (!Array.isArray(matches) || matches.length !== 1) return null;
        const [message] = await client.fetchAll(matches, { uid: true, envelope: true }, { uid: true });
        const envelope = message?.envelope;
        if (
          !message ||
          !envelope ||
          envelope.from?.length !== 1 ||
          envelope.cc?.length ||
          envelope.bcc?.length ||
          messageIds(envelope.messageId)[0] !== parent ||
          !messageTime(message) ||
          messageTime(message) >= incoming.at ||
          !canSendFromEmailAddress(owner, person(envelope.from?.[0]).address)
        )
          return null;
        const to = (envelope.to ?? []).slice(0, EMAIL_LIMITS.recipients).map(person);
        const name = to.length === 1 ? to[0]?.name : null;
        return {
          recipients: to.map((recipient) => recipient.address),
          ...(name ? { sentName: name } : {}),
          ...(envelope.subject ? { sentSubject: envelope.subject } : {}),
        };
      }),
    ),
  );
});

function asDraft(read: ReadMessage): ReadMessage {
  return { ...read, message: { ...read.message, draft: true } };
}

export interface ThreadFolders {
  sent: string | null;
  drafts: string | null;
  readsDrafts: boolean;
}

interface ReadThread {
  reads: ReadMessage[];
  validity: Record<string, string>;
  complete: boolean;
}

interface FoundReplies {
  reads: readonly ReadMessage[];
  complete: boolean;
}

const NO_REPLIES: FoundReplies = { reads: [], complete: true };

type ReplySearch = readonly [FoundReplies | null, FoundReplies | null];

function settled([sent, drafts]: ReplySearch): readonly [FoundReplies, FoundReplies] | null {
  return sent && drafts ? [sent, drafts] : null;
}

export type InFolder = <A>(
  folderPath: string,
  use: (session: ImapSession) => Effect.Effect<A, EmailError>,
) => Effect.Effect<A, EmailError>;

export interface ListedIds {
  messageId: string | null;
  parents: readonly string[];
}

export interface ThreadHints {
  listed: readonly ListedIds[] | null;
  empty: (folderPath: string) => boolean;
  confirmNoReply: boolean;
  optionalReplies: InFolder | null;
}

export const readThread = Effect.fn("EmailRead.thread")(function* (
  inFolder: InFolder,
  own: EmailOwner & { id: string },
  refs: readonly EmailMessageRef[],
  folders: ThreadFolders,
  cache: BoundedCache<ReadMessage>,
  hints: ThreadHints,
) {
  const validity = new Map<string, string>();
  const sentFolder = folders.sent;
  const draftsFolder = folders.readsDrafts ? folders.drafts : null;
  const scope = (folderPath: string) => ({ accountId: own.id, folderPath });
  const owner: ReadOwner = { ...own, sentFolder, draftsFolder: folders.drafts };
  const threadIds = new Set<string>();
  const read = (folderPath: string, uids: readonly number[]) =>
    inFolder(folderPath, (session) => readFolder(session, scope(folderPath), uids, owner, cache, validity, threadIds));
  const byFolder = new Map<string, number[]>();
  for (const ref of refs) byFolder.set(ref.folderPath, [...(byFolder.get(ref.folderPath) ?? []), ref.uid]);
  const searchReplies = (folderPath: string, search: ThreadSearch, threads: string[] | null) =>
    hints.optionalReplies
      ? hints.optionalReplies(folderPath, (session) =>
          findReplies(session, folderPath, search, threads, hints).pipe(
            Effect.timeoutOrElse({
              duration: REPLY_SEARCH_TIMEOUT_MS,
              orElse: () => Effect.fail(emailError("timeout")),
            }),
          ),
        )
      : inFolder(folderPath, (session) => findReplies(session, folderPath, search, threads, hints));
  const repliesIn = (folderPath: string, search: ThreadSearch, threads: string[] | null) =>
    Effect.flatMap(
      searchReplies(folderPath, search, threads),
      (replies): Effect.Effect<FoundReplies | null, EmailError> =>
        replies === null
          ? Effect.succeed(null)
          : replies.length === 0
            ? Effect.succeed(NO_REPLIES)
            : Effect.map(read(folderPath, replies), (reads) => ({ reads, complete: true })),
    );
  const repliesFrom = (
    folderPath: string | null,
    search: ThreadSearch,
    threads: string[] | null,
  ): Effect.Effect<FoundReplies | null, EmailError> => {
    if (folderPath === null || search.ids.length === 0 || byFolder.has(folderPath) || hints.empty(folderPath))
      return Effect.succeed(NO_REPLIES);
    const found = repliesIn(folderPath, search, threads);
    return hints.optionalReplies ? Effect.catch(found, () => Effect.succeed({ reads: [], complete: false })) : found;
  };
  const allReplies = (search: ThreadSearch, threads: string[] | null) =>
    Effect.all(
      [repliesFrom(sentFolder, search, threads), repliesFrom(draftsFolder, { ...search, parents: [] }, threads)],
      { concurrency: "unbounded" },
    );
  const listed = [...(hints.listed ?? [])].reverse();
  const listedIds = [...new Set(listed.flatMap((item) => (item.messageId ? [item.messageId] : [])))];
  const parentsWith = (items: readonly { parents?: readonly string[] | undefined }[]) =>
    hints.confirmNoReply ? [] : [...listed, ...items].flatMap((item) => item.parents ?? []);
  const guessed = listedIds.length === 0 ? null : threadSearch(listedIds, parentsWith([]));
  const [groups, early] = yield* Effect.all(
    [
      Effect.forEach(
        [...byFolder],
        ([folderPath, uids]) =>
          Effect.map(read(folderPath, uids), (found) => (folderPath === draftsFolder ? found.map(asDraft) : found)),
        { concurrency: "unbounded" },
      ),
      guessed === null ? Effect.succeed(null) : allReplies(guessed, null),
    ],
    { concurrency: "unbounded" },
  );
  const found = groups.flat();
  const ids = newestIds(found);
  const known = new Set(ids);
  const search = threadSearch(ids, parentsWith(found));
  const reused = early !== null && guessed !== null && sameSearch(guessed, search) ? settled(early) : null;
  const [sent, drafts] = reused ?? settled(yield* allReplies(search, [...threadIds])) ?? [NO_REPLIES, NO_REPLIES];
  found.push(...sent.reads.filter((item) => !item.messageId || !known.has(item.messageId)));
  found.push(...drafts.reads.filter((item) => !item.messageId || !known.has(item.messageId)).map(asDraft));
  const ordered = found.sort((left, right) => left.at - right.at || left.message.ref.uid - right.message.ref.uid);
  const thread: ReadThread = {
    reads: ordered.slice(-EMAIL_LIMITS.threadMessages),
    validity: Object.fromEntries(validity),
    complete: sent.complete && drafts.complete,
  };
  return thread;
});
