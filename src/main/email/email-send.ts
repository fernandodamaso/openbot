import { randomUUID } from "node:crypto";
import { connect, type Socket } from "node:net";
import {
  type EmailDesignPicture,
  type EmailDesignSignatureCard,
  letterFromText,
  renderEmailDesign,
  renderSignatureCardEmail,
} from "@openbot/brand/email-designs";
import type {
  EmailMessageRef,
  EmailSendInput,
  EmailServer,
  EmailSignatureCard,
  EmailTemplatePicture,
  EmailTemplateStyle,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import type { FetchMessageObject } from "imapflow";
import type { createTransport } from "nodemailer";
import type Mail from "nodemailer/lib/mailer";
import type SMTPPool from "nodemailer/lib/smtp-pool";
import type { SMTPTransportOptions } from "nodemailer/lib/smtp-transport";
import type { StoredEmailAccount } from "./email-account-store";
import { emailError, mailFailure, sendFailure } from "./email-errors";
import { type FolderList, folderWithRole } from "./email-folders";
import {
  CONNECT_TIMEOUT_MS,
  failureContext,
  type ImapSession,
  type MailAccess,
  OPERATION_TIMEOUT_MS,
  tlsOptions,
} from "./email-imap";
import { person } from "./email-list";
import type { EmailError } from "./email-operations";
import { domainOf } from "./email-presets";
import type { StoredPicture } from "./email-template-store";
import { messageIds, parseHeaderBlock } from "./email-text";

const SEND_TIMEOUT_MS = OPERATION_TIMEOUT_MS + CONNECT_TIMEOUT_MS + 10_000;
const SENT_NAMES = ["sent", "sent items", "sent messages", "sent mail"];
const SENT_FALLBACK = "Sent";
const HELLO_NAME = "[127.0.0.1]";
const REFERENCES_LIMIT = 20;
const SMTP_IDLE_MS = 60_000;
const TOKEN_REUSE_MS = 60_000;
const SENT_LOOKUP_MESSAGES = 16;

export interface ReplyHeaders {
  inReplyTo: string;
  references: string[];
}

export interface ComposedMessage {
  raw: Buffer;
  ownCopy: Buffer;
  messageId: string;
  envelope: { from: string; to: string[] };
}

export type EmailAutoSubmitted = "auto-replied" | "auto-generated";

export type ComposeInput = Pick<EmailSendInput, "from" | "to" | "cc" | "bcc" | "subject" | "text" | "template"> & {
  card?: EmailSignatureCard | null;
  automatic?: EmailAutoSubmitted | null;
};

function connectWithSystemLookup(
  { host, port }: EmailServer,
  done: (error: Error | null, socketOptions?: { connection: Socket }) => void,
): void {
  const socket = connect({ host, port });
  const deadline = setTimeout(
    () => socket.destroy(Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT" })),
    CONNECT_TIMEOUT_MS,
  );
  const fail = (error: Error) => {
    clearTimeout(deadline);
    done(error);
  };
  socket.once("error", fail);
  socket.once("connect", () => {
    clearTimeout(deadline);
    socket.off("error", fail);
    done(null, { connection: socket });
  });
}

function smtpAuth(access: MailAccess): SMTPTransportOptions["auth"] {
  const user = access.account.username;
  if (!("tokens" in access)) return { user, pass: access.password };
  const { mail, renewMail } = access.tokens;
  return {
    type: "OAuth2",
    user,
    provisionCallback: (_user, renew, done) => {
      Effect.runPromise(renew ? renewMail : mail).then(
        (token) => done(null, token, Date.now() + TOKEN_REUSE_MS),
        () => done(new Error("The mail sign-in gave no token.")),
      );
    },
  };
}

function smtpOptions(access: MailAccess): SMTPTransportOptions {
  const { smtp } = access.account;
  return {
    host: smtp.host,
    port: smtp.port,
    secure: smtp.security === "tls",
    requireTLS: smtp.security === "starttls",
    ignoreTLS: false,
    auth: smtpAuth(access),
    name: HELLO_NAME,
    tls: tlsOptions(smtp),
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: CONNECT_TIMEOUT_MS,
    socketTimeout: OPERATION_TIMEOUT_MS,
    logger: false,
    debug: false,
    transactionLog: false,
    getSocket: (_options, done) => connectWithSystemLookup(smtp, done),
  };
}

export const verifySmtp = Effect.fn("EmailSend.verify")(function* (access: MailAccess) {
  const context = failureContext(access.account);
  if ("tokens" in access) yield* access.tokens.mail;
  yield* Effect.acquireUseRelease(
    Effect.tryPromise({
      try: async () => (await import("nodemailer")).createTransport(smtpOptions(access)),
      catch: (cause) => mailFailure(cause, context),
    }),
    (transport) => Effect.tryPromise({ try: () => transport.verify(), catch: (cause) => mailFailure(cause, context) }),
    (transport) => Effect.sync(() => transport.close()),
  ).pipe(Effect.timeoutOrElse({ duration: SEND_TIMEOUT_MS, orElse: () => Effect.fail(emailError("timeout")) }));
});

const PICTURE_EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif" } as const;

export type ReadTemplatePicture = (id: string) => Effect.Effect<StoredPicture | null, EmailError>;

export const noTemplatePictures: ReadTemplatePicture = () => Effect.succeed(null);

interface InlinePicture {
  design: EmailDesignPicture;
  attachment: Mail.Attachment;
}

const inlinePicture = Effect.fn("EmailSend.inlinePicture")(function* (
  picture: EmailTemplatePicture | null,
  readPicture: ReadTemplatePicture,
) {
  if (!picture) return null;
  const stored = yield* readPicture(picture.id);
  if (!stored) return null;
  const cid = `${picture.id}@openbot`;
  return {
    design: { src: `cid:${cid}`, width: picture.width, height: picture.height },
    attachment: {
      filename: `${picture.id}.${PICTURE_EXTENSIONS[stored.type]}`,
      content: stored.bytes,
      contentType: stored.type,
      cid,
      contentDisposition: "inline",
    },
  } satisfies InlinePicture;
});

interface InlineCard {
  design: EmailDesignSignatureCard;
  logo: InlinePicture | null;
}

interface HtmlBody {
  html: string;
  attachments: Mail.Attachment[];
}

function inlineAttachments(pictures: readonly (InlinePicture | null)[]): Mail.Attachment[] {
  const seen = new Set<string>();
  return pictures.flatMap((entry) => {
    if (!entry || seen.has(String(entry.attachment.cid))) return [];
    seen.add(String(entry.attachment.cid));
    return [entry.attachment];
  });
}

const inlineCard = Effect.fn("EmailSend.inlineCard")(function* (input: ComposeInput, readPicture: ReadTemplatePicture) {
  const card = input.card;
  if (!card || letterFromText(input.text).signature.length === 0) return null;
  const logo = yield* inlinePicture(card.logo, readPicture);
  return { design: { ...card, logo: logo?.design ?? null }, logo } satisfies InlineCard;
});

const templateBody = Effect.fn("EmailSend.templateBody")(function* (
  style: EmailTemplateStyle,
  input: ComposeInput,
  card: InlineCard | null,
  readPicture: ReadTemplatePicture,
) {
  const logo = yield* inlinePicture(style.logo, readPicture);
  const picture = yield* inlinePicture(style.picture, readPicture);
  const rendered = renderEmailDesign({
    design: style.design,
    color: style.color,
    subject: input.subject,
    text: input.text,
    logo: logo?.design ?? null,
    picture: picture?.design ?? null,
    card: card?.design ?? null,
    marker: style,
  });
  return {
    html: rendered.html,
    attachments: inlineAttachments([logo, picture, card?.logo ?? null]),
  } satisfies HtmlBody;
});

function cardBody(input: ComposeInput, card: InlineCard): HtmlBody {
  const html = renderSignatureCardEmail({ subject: input.subject, text: input.text, card: card.design });
  return { html, attachments: inlineAttachments([card.logo]) };
}

const htmlBody = Effect.fn("EmailSend.htmlBody")(function* (input: ComposeInput, readPicture: ReadTemplatePicture) {
  const card = yield* inlineCard(input, readPicture);
  if (input.template) return yield* templateBody(input.template, input, card, readPicture);
  return card ? cardBody(input, card) : null;
});

export interface MailFile {
  filename: string;
  contentType: string;
  content: Buffer;
}

export const composeMessage = Effect.fn("EmailSend.compose")(function* (
  account: StoredEmailAccount,
  input: ComposeInput,
  reply: ReplyHeaders | null,
  files: readonly MailFile[],
  readPicture: ReadTemplatePicture,
) {
  const body = yield* htmlBody(input, readPicture);
  const attachments = [...(body?.attachments ?? []), ...files];
  const messageId = `<${randomUUID()}@${domainOf(input.from) || "localhost"}>`;
  const bcc = input.bcc ?? [];
  const { default: MailComposer } = yield* Effect.tryPromise({
    try: () => import("nodemailer/lib/mail-composer"),
    catch: () => emailError("server"),
  });
  const composer = new MailComposer({
    from: { name: account.name, address: input.from },
    to: input.to,
    cc: input.cc,
    ...(bcc.length > 0 ? { bcc } : {}),
    subject: input.subject,
    text: input.text,
    ...(body ? { html: body.html } : {}),
    date: new Date(),
    messageId,
    ...(reply ? { inReplyTo: reply.inReplyTo, references: reply.references } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(input.automatic ? { headers: { "Auto-Submitted": input.automatic } } : {}),
    xMailer: false,
    newline: "win",
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const node = composer.compile();
  const raw = yield* Effect.tryPromise({ try: () => node.build(), catch: () => emailError("server") });
  const ownCopy =
    bcc.length > 0
      ? yield* Effect.tryPromise({
          try: () => {
            node.keepBcc = true;
            return node.build();
          },
          catch: () => emailError("server"),
        })
      : raw;
  return {
    raw,
    ownCopy,
    messageId,
    envelope: { from: input.from, to: uniqueAddresses([...input.to, ...input.cc, ...bcc]) },
  } satisfies ComposedMessage;
});

function uniqueAddresses(addresses: readonly string[]): string[] {
  const seen = new Set<string>();
  return addresses.filter((address) => {
    const key = address.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

interface PoolOptions extends SMTPPool.Options {
  idleTimeout: number;
  maxRequeues: number;
}

function ignoreLogEntry(): void {}

function sentDataRecorder(sentData: Set<string>): NonNullable<SMTPPool.Options["logger"]> {
  let sending: string | null = null;
  return {
    trace: ignoreLogEntry,
    debug: ignoreLogEntry,
    warn: ignoreLogEntry,
    error: ignoreLogEntry,
    fatal: ignoreLogEntry,
    info: (entry: unknown) => {
      if (!isDynamicRecord(entry)) return;
      if (entry.tnx === "send" && typeof entry.messageId === "string") sending = entry.messageId;
      else if (entry.tnx === "message" && sending !== null) sentData.add(sending);
    },
  };
}

function poolOptions(access: MailAccess, sentData: Set<string>): PoolOptions {
  return {
    ...smtpOptions(access),
    logger: sentDataRecorder(sentData),
    pool: true,
    maxConnections: 1,
    idleTimeout: SMTP_IDLE_MS,
    maxRequeues: 0,
  };
}

interface PooledTransport {
  readonly transport: ReturnType<typeof createTransport>;
  readonly sentData: Set<string>;
}

export class SmtpPool {
  readonly #transports = new Map<string, PooledTransport>();
  readonly #accountGenerations = new Map<string, number>();
  #allGeneration = 0;

  send(access: MailAccess, message: ComposedMessage): Effect.Effect<void, EmailError> {
    const accountId = access.account.id;
    const context = failureContext(access.account);
    const ready = "tokens" in access ? access.tokens.mail : Effect.void;
    return Effect.flatMap(Effect.andThen(ready, this.#transport(access)), (pooled) => {
      const dataSent = () => pooled.sentData.has(message.messageId);
      return Effect.tryPromise({
        try: () =>
          pooled.transport.sendMail({ raw: message.raw, envelope: message.envelope, messageId: message.messageId }),
        catch: (cause) => sendFailure(cause, context, message.envelope, dataSent()),
      }).pipe(
        Effect.timeoutOrElse({
          duration: SEND_TIMEOUT_MS,
          orElse: () =>
            Effect.suspend(() => {
              this.#drop(accountId, pooled, { force: true });
              return Effect.fail(emailError(dataSent() ? "maybe-sent" : "timeout"));
            }),
        }),
        Effect.tapError(() => Effect.sync(() => this.#drop(accountId, pooled))),
        Effect.ensuring(Effect.sync(() => pooled.sentData.delete(message.messageId))),
        Effect.asVoid,
      );
    });
  }

  close(accountId: string): Effect.Effect<void> {
    return Effect.sync(() => {
      this.#accountGenerations.set(accountId, (this.#accountGenerations.get(accountId) ?? 0) + 1);
      const transport = this.#transports.get(accountId);
      if (transport) this.#drop(accountId, transport);
    });
  }

  closeAll(): Effect.Effect<void> {
    return Effect.sync(() => {
      this.#allGeneration += 1;
      for (const [accountId, transport] of [...this.#transports]) this.#drop(accountId, transport);
    });
  }

  #transport(access: MailAccess): Effect.Effect<PooledTransport, EmailError> {
    return Effect.suspend(() => {
      const accountId = access.account.id;
      const current = this.#transports.get(accountId);
      if (current) return Effect.succeed(current);
      const context = failureContext(access.account);
      const allGeneration = this.#allGeneration;
      const accountGeneration = this.#accountGenerations.get(accountId) ?? 0;
      return Effect.tryPromise({
        try: () => import("nodemailer"),
        catch: (cause) => mailFailure(cause, context),
      }).pipe(
        Effect.flatMap(({ createTransport: loadTransport }) =>
          Effect.suspend(() => {
            if (
              this.#allGeneration !== allGeneration ||
              (this.#accountGenerations.get(accountId) ?? 0) !== accountGeneration
            ) {
              return Effect.fail(mailFailure(new Error("SMTP pool closed"), context));
            }
            const existing = this.#transports.get(accountId);
            if (existing) return Effect.succeed(existing);
            const sentData = new Set<string>();
            const created: PooledTransport = {
              transport: loadTransport(poolOptions(access, sentData)),
              sentData,
            };
            this.#transports.set(accountId, created);
            return Effect.succeed(created);
          }),
        ),
      );
    });
  }

  #drop(accountId: string, pooled: PooledTransport, options?: { force: boolean }): void {
    if (this.#transports.get(accountId) === pooled) this.#transports.delete(accountId);
    pooled.transport.close(options);
  }
}

export const replyHeaders = Effect.fn("EmailSend.replyHeaders")(function* (session: ImapSession, ref: EmailMessageRef) {
  const fetched = yield* session.withMailbox(ref.folderPath, () =>
    session.call((client) =>
      client.fetchOne(String(ref.uid), { uid: true, envelope: true, headers: ["references"] }, { uid: true }),
    ),
  );
  if (!fetched) return yield* emailError("missing");
  const messageId = messageIds(fetched.envelope?.messageId)[0];
  if (!messageId) return null;
  const earlier = messageIds(parseHeaderBlock(fetched.headers).get("references"));
  const references = [...earlier.filter((id) => id !== messageId), messageId].slice(-REFERENCES_LIMIT);
  return { inReplyTo: messageId, references } satisfies ReplyHeaders;
});

export const markAnswered = Effect.fn("EmailSend.markAnswered")(function* (session: ImapSession, ref: EmailMessageRef) {
  yield* session.withMailbox(ref.folderPath, () =>
    session.call((client) => client.messageFlagsAdd([ref.uid], ["\\Answered"], { uid: true })),
  );
});

export const sentFolder = Effect.fn("EmailSend.sentFolder")(function* (session: ImapSession, list: FolderList) {
  const role = folderWithRole(list, "sent");
  if (role) return { path: role.path, created: false };
  const named = list.folders.find(
    (folder) =>
      folder.selectable &&
      SENT_NAMES.includes(folder.name.toLowerCase()) &&
      (folder.parentPath === null || folder.parentPath.toUpperCase() === "INBOX"),
  );
  if (named) return { path: named.path, created: false };
  const created = yield* session.call((client) => client.mailboxCreate(SENT_FALLBACK));
  yield* session.call((client) => client.mailboxSubscribe(created.path)).pipe(Effect.ignore);
  return { path: created.path, created: true };
});

interface SentCopy {
  messageId: string;
  from: string;
  showsBcc: boolean;
}

function sentCopies(messages: readonly FetchMessageObject[]): SentCopy[] {
  return messages.flatMap(({ envelope }): SentCopy[] =>
    messageIds(envelope?.messageId)
      .slice(0, 1)
      .map((messageId) => ({
        messageId,
        from: person(envelope?.from?.[0]).address,
        showsBcc: (envelope?.bcc?.length ?? 0) > 0,
      })),
  );
}

export const newestSentCopies = Effect.fn("EmailSend.newestSentCopies")(function* (session: ImapSession, path: string) {
  return yield* session.withMailbox(path, (mailbox) =>
    Effect.gen(function* () {
      yield* session.call((client) => client.noop());
      const { exists } = session.client.mailbox || mailbox;
      if (exists === 0) return [] satisfies SentCopy[];
      const newest = `${Math.max(1, exists - SENT_LOOKUP_MESSAGES + 1)}:*`;
      const messages = yield* session.call((client) => client.fetchAll(newest, { uid: true, envelope: true }));
      return sentCopies(messages);
    }),
  );
});

export const hasSentCopy = Effect.fn("EmailSend.hasSentCopy")(function* (
  session: ImapSession,
  path: string,
  { messageId, raw, ownCopy }: ComposedMessage,
) {
  const onlyOwnCopyShowsBcc = ownCopy !== raw;
  const complete = (copy: SentCopy) => copy.messageId === messageId && (copy.showsBcc || !onlyOwnCopyShowsBcc);
  if ((yield* newestSentCopies(session, path)).some(complete)) return true;
  return yield* session.withMailbox(path, () =>
    Effect.gen(function* () {
      const found = yield* session.call((client) =>
        client.search({ header: { "message-id": messageId } }, { uid: true }),
      );
      if (!found) return yield* emailError("server");
      if (found.length === 0) return false;
      const messages = yield* session.call((client) =>
        client.fetchAll(found.slice(-SENT_LOOKUP_MESSAGES), { uid: true, envelope: true }, { uid: true }),
      );
      return sentCopies(messages).some(complete);
    }),
  );
});

export const appendSent = Effect.fn("EmailSend.appendSent")(function* (
  session: ImapSession,
  path: string,
  raw: Buffer,
) {
  const saved = yield* session.call((client) => client.append(path, raw, ["\\Seen"], new Date()));
  if (!saved) return yield* emailError("network");
});
