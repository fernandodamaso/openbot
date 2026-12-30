import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type Server, type TLSSocket } from "node:tls";
import {
  type EmailErrorCode,
  type EmailMessageRef,
  type EmailSendInput,
  type EmailSendResult,
  isEmailOverview,
  isEmailSendResult,
  type TeamMemberSummary,
} from "@openbot/contracts/ipc";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@openbot/contracts/team-protocol/current";
import { EMAIL_ROUTES, EMAIL_SEND_REFUSALS_CAPABILITY } from "@openbot/contracts/team-protocol/email-v1";
import { TEAM_PROTOCOL_VERSION_HEADER } from "@openbot/contracts/team-protocol/v1";
import { TEAM_PROTOCOL_V10 } from "@openbot/contracts/team-protocol/v10";
import { Effect, Result } from "effect";
import type { StoredEmailAccount } from "../src/main/email/email-account-store";
import type { EmailFiledSendResult } from "../src/main/email/email-operations";
import { composeMessage, noTemplatePictures, SmtpPool } from "../src/main/email/email-send";
import { createEmailService } from "../src/main/email/email-service";
import { requestCapabilities, requestProtocol } from "../src/main/team-api/request-helpers";
import { routeEmail } from "../src/main/team-api/route-email";

const OUT = resolve(import.meta.dirname, "../.openbot-build/email-send-refusals-e2e");
const FROM = "anna@northwind.test";
const TO = "jonas@fieldnotes.test";

type Refusal =
  | { at: "GREETING" | "MAIL FROM" | "RCPT TO" | "DATA" | "MESSAGE"; reply: string }
  | { at: "MAIL FROM" | "MESSAGE"; drop: true }
  | null;

interface SmtpCase {
  name: string;
  to?: string;
  refusal: Refusal;
  expected: EmailErrorCode | "sent";
}

interface Step {
  name: string;
  passed: boolean;
  detail: string;
}

const SMTP_CASES: readonly SmtpCase[] = [
  {
    name: "553 at MAIL FROM",
    refusal: { at: "MAIL FROM", reply: "553 5.7.1 Sender address rejected" },
    expected: "sender-refused",
  },
  {
    name: "550 at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 5.1.1 User unknown" },
    expected: "recipient-refused",
  },
  {
    name: "550 5.4.5 sending limit at MAIL FROM",
    refusal: {
      at: "MAIL FROM",
      reply: "550-5.4.5 Daily user sending limit exceeded.\r\n550 5.4.5 Ask your provider for details",
    },
    expected: "message-refused",
  },
  {
    name: "554 5.7.1 relay refusal of a named recipient",
    refusal: { at: "RCPT TO", reply: `554 5.7.1 <${TO}>: Relay access denied` },
    expected: "recipient-refused",
  },
  {
    name: "550 with no status code at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 No such user here" },
    expected: "recipient-refused",
  },
  {
    name: "550 5.7.1 of a recipient that names a sender rule",
    refusal: { at: "RCPT TO", reply: `550 5.7.1 <${TO}>: Recipient address rejected: sender not allowed` },
    expected: "recipient-refused",
  },
  {
    name: "553 5.7.1 sender not owned, reported at RCPT TO",
    refusal: {
      at: "RCPT TO",
      reply: `553 5.7.1 <${FROM.toUpperCase()}>: Sender address rejected: not owned by user anna`,
    },
    expected: "sender-refused",
  },
  {
    name: "550 5.1.8 sender domain, reported at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 5.1.8 Domain not found" },
    expected: "sender-refused",
  },
  {
    name: "550 5.1.0 unknown sender, reported at RCPT TO",
    refusal: { at: "RCPT TO", reply: `550 5.1.0 <${FROM}>: Sender address rejected: User unknown` },
    expected: "sender-refused",
  },
  {
    name: "550 sender verification with no status code, reported at RCPT TO",
    refusal: { at: "RCPT TO", reply: `550-Verification failed for <${FROM}>\r\n550 Sender verify failed` },
    expected: "sender-refused",
  },
  {
    name: "554 5.7.1 blocked client, reported at RCPT TO",
    refusal: {
      at: "RCPT TO",
      reply: "554 5.7.1 Service unavailable; Client host [192.0.2.7] blocked using bl.example.test",
    },
    expected: "message-refused",
  },
  {
    name: "550 5.7.1 policy with no address at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 5.7.1 Access denied" },
    expected: "message-refused",
  },
  {
    name: "550 blocked client at MAIL FROM",
    refusal: { at: "MAIL FROM", reply: "550 192.0.2.7 is in a blocklist" },
    expected: "message-refused",
  },
  {
    name: "a named recipient with an apostrophe",
    to: "sean.o'brien@fieldnotes.test",
    refusal: { at: "RCPT TO", reply: "554 5.7.1 <sean.o'brien@fieldnotes.test>: Relay access denied" },
    expected: "recipient-refused",
  },
  {
    name: "a named recipient in quotes before a full stop",
    to: "jonas@fieldnotes.test",
    refusal: { at: "RCPT TO", reply: "550 5.7.1 No sender access to 'jonas@fieldnotes.test'." },
    expected: "recipient-refused",
  },
  {
    name: "a named recipient after an equals sign",
    to: "jonas@fieldnotes.test",
    refusal: { at: "RCPT TO", reply: "550 5.7.1 Access denied, to=jonas@fieldnotes.test." },
    expected: "recipient-refused",
  },
  {
    name: "a recipient that contains the From address",
    to: "news.anna@northwind.test",
    refusal: { at: "RCPT TO", reply: "554 5.7.1 <news.anna@northwind.test>: Relay access denied" },
    expected: "recipient-refused",
  },
  {
    name: "a recipient with an international domain",
    to: "jonas@bücher.test",
    refusal: { at: "RCPT TO", reply: "554 5.7.1 <jonas@xn--bcher-kva.test>: Relay access denied" },
    expected: "recipient-refused",
  },
  {
    name: "sending limit that names the sender, at MAIL FROM",
    refusal: { at: "MAIL FROM", reply: `550 User ${FROM} has exceeded its 24-hour sending limit.` },
    expected: "message-refused",
  },
  {
    name: "sending limit that names the sender, at RCPT TO",
    refusal: { at: "RCPT TO", reply: `550 User ${FROM} has exceeded its 24-hour sending limit.` },
    expected: "message-refused",
  },
  {
    name: "rate limit with no status code at MAIL FROM",
    refusal: { at: "MAIL FROM", reply: "550 Rate limit exceeded: 400 messages per hour" },
    expected: "busy",
  },
  {
    name: "rate limit with no status code at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 Rate limit exceeded: 400 messages per hour" },
    expected: "busy",
  },
  {
    name: "relay limit at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 SMTP relay quota exceeded" },
    expected: "message-refused",
  },
  {
    name: "message size at MAIL FROM",
    refusal: { at: "MAIL FROM", reply: "552 Message size exceeds fixed maximum message size" },
    expected: "message-refused",
  },
  {
    name: "unclear refusal at MAIL FROM",
    refusal: { at: "MAIL FROM", reply: "550 Access denied" },
    expected: "message-refused",
  },
  {
    name: "unclear refusal at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 Administrative prohibition" },
    expected: "message-refused",
  },
  {
    name: "suspended account that names the sender, at MAIL FROM",
    refusal: { at: "MAIL FROM", reply: `550 Outgoing mail from ${FROM} has been suspended` },
    expected: "message-refused",
  },
  {
    name: "suspended account at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 Your mailbox is suspended" },
    expected: "message-refused",
  },
  {
    name: "no permission to send as the sender, at MAIL FROM",
    refusal: { at: "MAIL FROM", reply: "550 5.7.60 SMTP; Client does not have permissions to send as this sender" },
    expected: "sender-refused",
  },
  {
    name: "unlisted sender with a recipient table, at RCPT TO",
    refusal: {
      at: "RCPT TO",
      reply: `550 5.1.0 <${FROM}>: Sender address rejected: User unknown in local recipient table`,
    },
    expected: "sender-refused",
  },
  {
    name: "blocked HELO at RCPT TO",
    refusal: { at: "RCPT TO", reply: "504 5.5.2 <laptop>: Helo command rejected: need fully-qualified hostname" },
    expected: "message-refused",
  },
  {
    name: "relay refusal with no address at RCPT TO",
    refusal: { at: "RCPT TO", reply: "554 5.7.1 Relay access denied" },
    expected: "recipient-refused",
  },
  {
    name: "mailbox unavailable at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 Requested action not taken: mailbox unavailable" },
    expected: "recipient-refused",
  },
  {
    name: "full mailbox at RCPT TO",
    refusal: { at: "RCPT TO", reply: "552 5.2.2 Mailbox over quota" },
    expected: "recipient-refused",
  },
  {
    name: "5.1.0 that names only the From address, at RCPT TO",
    refusal: { at: "RCPT TO", reply: `550 5.1.0 <${FROM}>: Address rejected` },
    expected: "sender-refused",
  },
  {
    name: "unknown user that is the From address, at RCPT TO",
    refusal: { at: "RCPT TO", reply: `550 <${FROM}>: User unknown` },
    expected: "sender-refused",
  },
  {
    name: "own account that cannot send from the address, at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 5.7.1 Your account is not allowed to send from this address" },
    expected: "sender-refused",
  },
  {
    name: "own message to an unknown user, at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 5.1.1 Your message could not be delivered: user unknown" },
    expected: "recipient-refused",
  },
  {
    name: "own suspended mailbox that is named, at RCPT TO",
    refusal: { at: "RCPT TO", reply: `550 Your mailbox <${FROM}> is suspended` },
    expected: "message-refused",
  },
  {
    name: "disabled mailbox that is the From address, at RCPT TO",
    refusal: { at: "RCPT TO", reply: `550 Mailbox ${FROM} is disabled` },
    expected: "message-refused",
  },
  {
    name: "disabled recipient mailbox at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 Recipient mailbox is disabled" },
    expected: "recipient-refused",
  },
  {
    name: "disabled relay at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 Relaying disabled" },
    expected: "recipient-refused",
  },
  {
    name: "suspended sender mailbox at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 Sender mailbox is suspended" },
    expected: "message-refused",
  },
  {
    name: "unknown sender with an address status and no address, at RCPT TO",
    refusal: { at: "RCPT TO", reply: "550 5.1.1 Sender address unknown" },
    expected: "message-refused",
  },
  { name: "554 at DATA", refusal: { at: "DATA", reply: "554 5.7.1 Transaction failed" }, expected: "message-refused" },
  {
    name: "554 after the message data",
    refusal: { at: "MESSAGE", reply: "554 5.7.1 Message rejected as spam" },
    expected: "message-refused",
  },
  {
    name: "421 at the connection",
    refusal: { at: "GREETING", reply: "421 4.4.5 Server busy, try again later." },
    expected: "busy",
  },
  {
    name: "554 at the connection",
    refusal: { at: "GREETING", reply: "554 5.7.1 No service here" },
    expected: "server",
  },
  { name: "451 at RCPT TO", refusal: { at: "RCPT TO", reply: "451 4.7.1 Greylisted" }, expected: "busy" },
  {
    name: "452 after the message data",
    refusal: { at: "MESSAGE", reply: "452 4.3.1 Insufficient storage" },
    expected: "busy",
  },
  {
    name: "530 sign-in refusal stays a sign-in error",
    refusal: { at: "MAIL FROM", reply: "530 5.7.0 Authentication required" },
    expected: "auth",
  },
  { name: "connection lost before the message data", refusal: { at: "MAIL FROM", drop: true }, expected: "network" },
  { name: "connection lost after the message data", refusal: { at: "MESSAGE", drop: true }, expected: "maybe-sent" },
  { name: "accepted", refusal: null, expected: "sent" },
];

function selfSignedCertificate(directory: string): { key: Buffer; cert: Buffer } {
  const keyPath = join(directory, "key.pem");
  const certPath = join(directory, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
}

function startSmtpServer(
  credentials: { key: Buffer; cert: Buffer },
  refusal: Refusal,
  delivered: (source: string) => void = () => undefined,
): Promise<Server> {
  const server = createServer(credentials, (socket: TLSSocket) => {
    let buffer = "";
    let inData = false;
    let source = "";
    const answer = (step: "MAIL FROM" | "RCPT TO" | "DATA" | "MESSAGE", accepted: string) => {
      if (refusal?.at !== step) return socket.write(`${accepted}\r\n`);
      if ("drop" in refusal) return socket.destroy();
      return socket.write(`${refusal.reply}\r\n`);
    };
    if (refusal?.at === "GREETING") return socket.end(`${refusal.reply}\r\n`);
    socket.write("220 127.0.0.1 ESMTP\r\n");
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (let end = buffer.indexOf("\r\n"); end >= 0; end = buffer.indexOf("\r\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (inData) {
          if (line !== ".") {
            source += `${line}\r\n`;
            continue;
          }
          inData = false;
          delivered(source);
          source = "";
          answer("MESSAGE", "250 2.0.0 queued");
          continue;
        }
        const command = line.toUpperCase();
        if (command.startsWith("EHLO")) socket.write("250-127.0.0.1\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n");
        else if (command.startsWith("AUTH")) socket.write("235 2.7.0 accepted\r\n");
        else if (command.startsWith("MAIL FROM")) answer("MAIL FROM", "250 2.1.0 ok");
        else if (command.startsWith("RCPT TO")) answer("RCPT TO", "250 2.1.5 ok");
        else if (command === "DATA" && refusal?.at === "DATA") answer("DATA", "354 go");
        else if (command === "DATA") {
          inData = true;
          socket.write("354 go\r\n");
        } else if (command === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

function portOf(server: Server | HttpServer): number {
  const address = server.address();
  assert(address && typeof address === "object");
  return address.port;
}

function account(port: number): StoredEmailAccount {
  const server = { host: "127.0.0.1", port, security: "tls" as const };
  return {
    id: `send-refusals-e2e-${port}`,
    address: FROM,
    name: "Anna Kowalska",
    hue: 210,
    username: FROM,
    imap: server,
    smtp: server,
    providerId: null,
    savesSent: true,
    aliases: [],
    aliasesFound: true,
    catchAll: false,
  };
}

async function sendThroughPool(
  credentials: { key: Buffer; cert: Buffer },
  refusal: Refusal,
  to: string,
): Promise<EmailSendResult> {
  const server = await startSmtpServer(credentials, refusal);
  const pool = new SmtpPool();
  try {
    const stored = account(portOf(server));
    const message = await Effect.runPromise(
      composeMessage(
        stored,
        { from: FROM, to: [to], cc: [], subject: "Report", text: "Hi Jonas" },
        null,
        [],
        noTemplatePictures,
      ),
    );
    const sent = await Effect.runPromise(Effect.result(pool.send({ account: stored, password: "secret" }, message)));
    return Result.isSuccess(sent) ? { ok: true } : { ok: false, error: sent.failure.code };
  } finally {
    await Effect.runPromise(pool.closeAll());
    await new Promise((done) => server.close(done));
  }
}

const MEMBER: TeamMemberSummary = {
  id: "member-ada",
  username: "ada",
  email: "ada@example.com",
  name: "Ada",
  role: "owner",
  createdAt: "2026-12-17T00:00:00.000Z",
  disabled: false,
};

function createService(directory: string, sentRetryWaitsMs?: readonly number[]) {
  return createEmailService({
    directory,
    cipher: {
      canPersist: () => true,
      encrypt: (value: string) => Buffer.from(value, "utf8"),
      decrypt: (value: Buffer) => value.toString("utf8"),
    },
    onChanged: () => undefined,
    onTemplatesChanged: () => undefined,
    onSyncChanged: () => undefined,
    generateText: () => Effect.succeed(""),
    drafts: { read: () => Effect.succeed(null), discard: () => Effect.void },
    ...(sentRetryWaitsMs ? { sentRetryWaitsMs } : {}),
  });
}

function startTeamApi(email: ReturnType<typeof createService>): Promise<HttpServer> {
  const server = createHttpServer((request, response) => {
    const json = (status: number, value: object | null) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
      return "handled" as const;
    };
    routeEmail(
      {
        request,
        response,
        method: request.method ?? "GET",
        url: new URL(request.url ?? "/", "http://127.0.0.1"),
        protocol: requestProtocol(request),
        capabilities: requestCapabilities(request),
        member: MEMBER,
        token: "token",
        sessionId: "session",
        sessionExpiresAt: "2027-01-01T00:00:00.000Z",
        fromChrome: null,
        sentMessage: () => undefined,
        agentLevel: () => "manage",
        json,
        empty: (status) => json(status, null),
      },
      email,
    ).catch((error: unknown) => json(500, { error: error instanceof Error ? error.message : "failed" }));
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

async function post<A>(
  port: number,
  path: string,
  capabilities: readonly string[],
  body: Partial<EmailSendInput>,
  isAnswer: (value: unknown) => value is A,
): Promise<A> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
      ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, capabilities),
    },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200);
  const answer = await response.json();
  assert(isAnswer(answer));
  return answer;
}

async function postSend(port: number, capabilities: readonly string[]): Promise<EmailErrorCode | "sent"> {
  const result = await post(
    port,
    EMAIL_ROUTES.send,
    capabilities,
    {
      accountId: "e2e",
      from: FROM,
      to: [TO],
      cc: [],
      subject: "Report",
      text: "Hi",
      replyTo: null,
    },
    isEmailSendResult,
  );
  return result.ok ? "sent" : result.error;
}

type SaveFault = "refuse" | "drop" | "store-and-drop" | "store-without-bcc" | "hang";

interface StoredMail {
  uid: number;
  source: string;
  flags: Set<string>;
}

class Mailbox {
  readonly folders = new Map<string, StoredMail[]>([
    ["INBOX", []],
    ["Sent", []],
    ["Drafts", []],
    ["Archive", []],
  ]);
  faults: SaveFault[] = [];
  alwaysRefuse = false;
  saveTries = 0;
  searchFails = false;
  looseSearch = false;
  holdsSearch = false;
  heldSearches = 0;
  silent = false;
  keepsDeleted = false;
  refusesMoves = false;
  refusesArchive = false;
  lastCommandAt = 0;
  newerMailAfterStore = 0;
  #uid = 1;
  readonly #sockets = new Set<TLSSocket>();

  dropConnections(): void {
    for (const socket of this.#sockets) socket.destroy();
  }

  add(folder: string, source: string, flags: readonly string[] = []): StoredMail {
    const mail = { uid: this.#uid++, source, flags: new Set(flags) };
    this.folders.get(folder)?.push(mail);
    return mail;
  }

  copies(messageId: string): number {
    return (this.folders.get("Sent") ?? []).filter(({ source }) => headerOf(source, "Message-ID") === messageId).length;
  }

  start(credentials: { key: Buffer; cert: Buffer }): Promise<Server> {
    const server = createServer(credentials, (socket) => this.#connect(socket));
    return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
  }

  #connect(socket: TLSSocket): void {
    this.#sockets.add(socket);
    socket.on("close", () => this.#sockets.delete(socket));
    let buffer = Buffer.alloc(0);
    let selected: StoredMail[] = [];
    let appending: { tag: string; folder: string; bytes: number } | null = null;
    const write = (line: string) => socket.write(`${line}\r\n`);
    const describe = (mail: StoredMail) => {
      const quoted = (name: string) => JSON.stringify(headerOf(mail.source, name));
      const [bccName, bccHost] = headerOf(mail.source, "Bcc").split("@");
      const bcc = bccHost ? `((NIL NIL "${bccName}" "${bccHost}"))` : "NIL";
      const envelope = `(NIL ${quoted("Subject")} NIL NIL NIL NIL NIL ${bcc} ${quoted("In-Reply-To")} ${quoted("Message-ID")})`;
      const flags = [...mail.flags].join(" ");
      return `* ${selected.indexOf(mail) + 1} FETCH (UID ${mail.uid} FLAGS (${flags}) ENVELOPE ${envelope} BODY[HEADER.FIELDS (REFERENCES)] {2}\r\n\r\n)`;
    };
    const append = ({ tag, folder }: { tag: string; folder: string }, source: string) => {
      const fault = folder === "Sent" ? (this.faults.shift() ?? (this.alwaysRefuse ? "refuse" : null)) : null;
      if (folder === "Sent") this.saveTries += 1;
      if (/(?<!\r)\n/u.test(source)) return write(`${tag} NO Message contains bare newlines`);
      if (fault === "refuse" || (folder === "Archive" && this.refusesArchive)) return write(`${tag} NO not now`);
      if (fault === "store-without-bcc") {
        this.add(folder, source.replace(/^Bcc:.*\r\n/imu, ""));
        return write(`${tag} NO not now`);
      }
      if (fault === "hang") return;
      if (fault === "drop") return socket.destroy();
      const mail = this.add(folder, source, folder === "Drafts" ? ["\\Draft"] : ["\\Seen"]);
      if (fault === "store-and-drop") {
        for (let count = 0; count < this.newerMailAfterStore; count += 1)
          this.add(folder, `Message-ID: <newer-${count}@northwind.test>\r\n\r\nHi`);
        return socket.destroy();
      }
      return write(`${tag} OK [APPENDUID 1 ${mail.uid}] saved`);
    };
    const answer = (line: string) => {
      const [tag = "", first = "", ...rest] = line.split(" ");
      const byUid = first.toUpperCase() === "UID";
      const command = (byUid ? rest.shift() : first)?.toUpperCase();
      const folder = (rest[0] ?? "").replaceAll('"', "");
      const end = (text = "OK done") => write(`${tag} ${text}`);
      const picked = () => {
        if (byUid) return selected.filter((mail) => folder.split(",").includes(String(mail.uid)));
        return selected.slice(Number(folder.split(":")[0]) - 1);
      };
      if (command === "APPEND") {
        appending = { tag, folder, bytes: Number(/\{(\d+)\+?\}$/u.exec(line)?.[1] ?? 0) };
        if (!line.endsWith("+}")) write("+ ready");
        return;
      }
      if (command === "CAPABILITY") write("* CAPABILITY IMAP4rev1 UIDPLUS SPECIAL-USE");
      if (command === "LIST" && rest.at(-1) === '""') write('* LIST (\\Noselect) "/" ""');
      else if (command === "LIST")
        for (const name of this.folders.keys())
          write(`* LIST (\\HasNoChildren${name === "INBOX" ? "" : ` \\${name}`}) "/" "${name}"`);
      if (command === "STATUS") {
        const mails = this.folders.get(folder)?.length ?? 0;
        write(`* STATUS "${folder}" (MESSAGES ${mails} UNSEEN 0 UIDNEXT ${this.#uid} UIDVALIDITY 1)`);
      }
      if (command === "SELECT" || command === "EXAMINE") {
        selected = this.folders.get(folder) ?? [];
        write(`* ${selected.length} EXISTS`);
        write("* FLAGS (\\Answered \\Seen \\Draft \\Deleted)");
        write("* OK [PERMANENTFLAGS (\\Answered \\Seen \\Draft \\Deleted \\*)] ok");
        write("* OK [UIDVALIDITY 1] ok");
        write(`* OK [UIDNEXT ${this.#uid}] ok`);
        return end("OK [READ-WRITE] open");
      }
      if (command === "NOOP") write(`* ${selected.length} EXISTS`);
      if (command === "FETCH") for (const mail of picked()) write(describe(mail));
      if (command === "SEARCH") {
        if (this.searchFails) return end("NO not now");
        const id = /<[^>]+>/u.exec(line)?.[0];
        if (this.holdsSearch && id !== undefined) {
          this.heldSearches += 1;
          void until(() => !this.holdsSearch, 20_000).then(() => answer(line));
          return;
        }
        const found = selected.filter(
          ({ source }) => this.looseSearch || id === undefined || headerOf(source, "Message-ID") === id,
        );
        write(`* SEARCH${found.map((mail) => ` ${mail.uid}`).join("")}`);
      }
      if (command === "STORE") {
        const flags = /\(([^)]*)\)/u.exec(line)?.[1]?.split(" ") ?? [];
        for (const mail of picked())
          for (const flag of flags) rest[1]?.startsWith("-") ? mail.flags.delete(flag) : mail.flags.add(flag);
      }
      if (command === "COPY") {
        if (this.refusesMoves) return end("NO not now");
        const mails = picked();
        const target = (rest[1] ?? "").replaceAll('"', "");
        const copies = mails.map((mail) => this.add(target, mail.source, [...mail.flags]).uid);
        return end(`OK [COPYUID 1 ${mails.map((mail) => mail.uid).join(",")} ${copies.join(",")}] copied`);
      }
      if (command === "EXPUNGE" && this.keepsDeleted) return end("NO not now");
      if (command === "EXPUNGE") {
        const gone = selected.findIndex((mail) => mail.flags.has("\\Deleted"));
        if (gone >= 0) {
          selected.splice(gone, 1);
          write(`* ${gone + 1} EXPUNGE`);
        }
      }
      if (command === "LOGOUT") write("* BYE");
      end();
      if (command === "LOGOUT") socket.end();
    };
    write("* OK ready");
    socket.on("error", () => undefined);
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (appending) {
          if (buffer.length < appending.bytes + 2) return;
          const source = buffer.subarray(0, appending.bytes).toString("utf8");
          buffer = buffer.subarray(appending.bytes + 2);
          append(appending, source);
          appending = null;
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end < 0) return;
        const line = buffer.subarray(0, end).toString("utf8");
        buffer = buffer.subarray(end + 2);
        this.lastCommandAt = Date.now();
        if (!this.silent) answer(line);
      }
    });
  }
}

function headerOf(source: string, name: string): string {
  return new RegExp(`^${name}: *(.*)$`, "imu").exec(source)?.[1]?.trim() ?? "";
}

async function until(state: () => boolean, limitMs: number): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (!state()) {
    if (Date.now() > deadline) throw new Error("The expected state did not come.");
    await new Promise((done) => setTimeout(done, 20));
  }
}

interface SavedMail {
  mailbox: Mailbox;
  service: ReturnType<typeof createService>;
  accountId: string;
  original: StoredMail;
  send(changes?: Partial<EmailSendInput>): Promise<EmailFiledSendResult>;
  draft(changes?: Partial<EmailSendInput>): Promise<EmailMessageRef>;
  sentIds(): string[];
}

async function withMailbox<A>(
  credentials: { key: Buffer; cert: Buffer },
  waits: readonly number[],
  use: (mail: SavedMail) => Promise<A>,
): Promise<A> {
  const directory = await mkdtemp(join(tmpdir(), "openbot-email-sent-copy-"));
  const mailbox = new Mailbox();
  const original = mailbox.add("INBOX", `From: ${TO}\r\nSubject: Plan\r\nMessage-ID: <plan@fieldnotes.test>\r\n\r\nHi`);
  const deliveries: string[] = [];
  const imap = await mailbox.start(credentials);
  const smtp = await startSmtpServer(credentials, null, (source) => deliveries.push(source));
  const service = createService(directory, waits);
  try {
    await Effect.runPromise(service.setSettings({ enabled: true }));
    const added = await Effect.runPromise(
      service.addAccount({
        address: FROM,
        name: "Anna Kowalska",
        username: FROM,
        password: "mail-password",
        imap: { host: "127.0.0.1", port: portOf(imap), security: "tls" },
        smtp: { host: "127.0.0.1", port: portOf(smtp), security: "tls" },
      }),
    );
    assert(added.ok);
    const accountId = added.account.id;
    const letter: EmailSendInput = {
      accountId,
      from: FROM,
      to: [TO],
      cc: [],
      subject: "Re: Plan",
      text: "Hi Jonas",
      replyTo: { folderPath: "INBOX", uid: original.uid },
    };
    return await use({
      mailbox,
      service,
      accountId,
      original,
      send: (changes = {}) => Effect.runPromise(service.sendAndFile({ ...letter, ...changes })),
      draft: async (changes = {}) => {
        const saved = await Effect.runPromise(service.saveDraft({ ...letter, ...changes, replaces: null }));
        assert(saved.ok && saved.ref);
        return saved.ref;
      },
      sentIds: () => deliveries.map((source) => headerOf(source, "Message-ID")),
    });
  } finally {
    await service.dispose();
    imap.close();
    smtp.close();
    await rm(directory, { recursive: true, force: true });
  }
}

const LATER_TEXT = "Hi Jonas. Correction: Monday.";

const SAVED_COPY_CASES: Readonly<
  Record<string, { waits: readonly number[]; run: (mail: SavedMail) => Promise<string> }>
> = {
  "a save that works gives one copy and no note": {
    waits: [50],
    run: async ({ mailbox, original, send, sentIds }) => {
      assert.deepEqual(await send(), { ok: true });
      await until(() => original.flags.has("\\Answered"), 5_000);
      assert.equal(mailbox.copies(sentIds()[0] ?? ""), 1);
      return "1 copy";
    },
  },
  "a draft and a sent email with more than one line are saved with CRLF line ends": {
    waits: [50],
    run: async ({ mailbox, send, draft, sentIds }) => {
      const text = "Hi Jonas,\n\nThe plan is ready.\nZażółć";
      const ref = await draft({ text });
      assert.equal(mailbox.folders.get("Drafts")?.length, 1);
      assert.deepEqual(await send({ draft: ref, text }), { ok: true });
      assert.deepEqual(await send({ text, bcc: ["archive@northwind.test"] }), { ok: true });
      assert.deepEqual(
        sentIds().map((id) => mailbox.copies(id)),
        [1, 1],
      );
      return "1 draft, 2 copies";
    },
  },
  "a reply sent from Drafts marks the original as answered, also in Archive": {
    waits: [50],
    run: async ({ mailbox, original, send, draft }) => {
      const archived = mailbox.add("Archive", "Subject: Old\r\nMessage-ID: <old@fieldnotes.test>\r\n\r\nHi");
      const other = mailbox.add("INBOX", "Subject: Other\r\nMessage-ID: <other@fieldnotes.test>\r\n\r\nHi");
      const unlinked = await draft({ replyTo: null });
      assert.deepEqual(await send({ draft: unlinked, replyTo: null }), { ok: true });
      await until(() => mailbox.folders.get("Drafts")?.length === 0, 5_000);
      assert.deepEqual(
        [original, archived, other].map((mail) => mail.flags.has("\\Answered")),
        [false, false, false],
      );
      mailbox.looseSearch = true;
      const toArchive = await draft({ replyTo: { folderPath: "Archive", uid: archived.uid } });
      assert.deepEqual(await send({ draft: toArchive, replyTo: null }), { ok: true });
      await until(() => archived.flags.has("\\Answered"), 5_000);
      assert.equal(mailbox.folders.get("Drafts")?.length, 0);
      assert(!original.flags.has("\\Answered"));
      const toInbox = await draft();
      assert.deepEqual(await send({ draft: toInbox, replyTo: null }), { ok: true });
      await until(() => original.flags.has("\\Answered"), 5_000);
      await until(() => mailbox.folders.get("Drafts")?.length === 0, 5_000);
      assert(!other.flags.has("\\Answered"));
      return "2 originals marked, 0 others";
    },
  },
  "a sent draft does not come back while the host looks for the original": {
    waits: [50],
    run: async ({ mailbox, service, accountId, original, send, draft }) => {
      const ref = await draft();
      const drafts = () => Effect.runPromise(service.list({ accountId, folderPath: "Drafts" }));
      assert.equal((await drafts()).threads.length, 1);
      mailbox.holdsSearch = true;
      try {
        assert.deepEqual(await send({ draft: ref, replyTo: null }), { ok: true });
        await until(() => mailbox.heldSearches > 0, 5_000);
        assert.equal(mailbox.folders.get("Drafts")?.length, 0);
        assert.equal((await drafts()).threads.length, 0);
        assert(!original.flags.has("\\Answered"));
      } finally {
        mailbox.holdsSearch = false;
      }
      await until(() => original.flags.has("\\Answered"), 5_000);
      return "hidden during the search, then marked";
    },
  },
  "a refused save is tried again, and the sent draft does not come back": {
    waits: [600, 600, 600],
    run: async ({ mailbox, service, accountId, original, send, draft, sentIds }) => {
      mailbox.faults = ["refuse", "drop"];
      const ref = await draft();
      assert.deepEqual(await send({ draft: ref }), { ok: true, sentCopy: "missing" });
      await until(() => original.flags.has("\\Answered"), 5_000);
      assert.equal(mailbox.copies(sentIds()[0] ?? ""), 0);
      const drafts = await Effect.runPromise(service.list({ accountId, folderPath: "Drafts" }));
      assert.equal(drafts.threads.length, 0);
      await until(() => mailbox.copies(sentIds()[0] ?? "") === 1, 10_000);
      await until(() => mailbox.folders.get("Drafts")?.length === 0, 5_000);
      assert.equal((await Effect.runPromise(service.overview())).missingCopies, undefined);
      assert.equal(sentIds().length, 1);
      return `${mailbox.saveTries} tries, 1 copy, 1 delivery`;
    },
  },
  "a copy that was stored before the connection dropped is not saved twice": {
    waits: [200, 200],
    run: async ({ mailbox, send, draft, sentIds }) => {
      mailbox.faults = ["store-and-drop"];
      mailbox.newerMailAfterStore = 20;
      assert.deepEqual(await send({ draft: await draft() }), { ok: true, sentCopy: "missing" });
      await until(() => mailbox.folders.get("Drafts")?.length === 0, 10_000);
      assert.equal(mailbox.copies(sentIds()[0] ?? ""), 1);
      assert.equal(mailbox.saveTries, 1);
      return "1 copy, found below 20 newer emails";
    },
  },
  "a look in Sent that fails saves nothing in that try": {
    waits: [300, 300],
    run: async ({ mailbox, send, sentIds }) => {
      mailbox.faults = ["store-and-drop"];
      mailbox.newerMailAfterStore = 20;
      mailbox.searchFails = true;
      assert.deepEqual(await send(), { ok: true, sentCopy: "missing" });
      await new Promise((done) => setTimeout(done, 450));
      mailbox.searchFails = false;
      await new Promise((done) => setTimeout(done, 600));
      assert.equal(mailbox.copies(sentIds()[0] ?? ""), 1);
      assert.equal(mailbox.saveTries, 1);
      return "1 copy";
    },
  },
  "a save that never works gives a warning on the Team API, also with Bcc": {
    waits: [100, 100],
    run: async ({ mailbox, service, accountId, original, send, draft, sentIds }) => {
      mailbox.alwaysRefuse = true;
      const result = await send({ draft: await draft(), bcc: ["archive@northwind.test"], text: LATER_TEXT });
      assert.deepEqual(result, { ok: true, sentCopy: "missing" });
      await until(() => mailbox.folders.get("Drafts")?.length === 0, 10_000);
      assert(original.flags.has("\\Answered"));
      assert.equal(mailbox.saveTries, 3);
      assert.equal(sentIds().length, 1);
      const [kept, ...others] = mailbox.folders.get("Archive") ?? [];
      assert.equal(others.length, 0);
      assert(kept);
      assert(kept.source.includes(LATER_TEXT));
      assert.equal(headerOf(kept.source, "Message-ID"), sentIds()[0]);
      assert(!kept.flags.has("\\Draft"));
      await until(() => Date.now() - mailbox.lastCommandAt > 500, 10_000);
      const api = await startTeamApi(service);
      try {
        const overview = await post(
          portOf(api),
          EMAIL_ROUTES.overview,
          teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10),
          {},
          isEmailOverview,
        );
        assert.deepEqual(overview.missingCopies, [
          { accountId, messageId: sentIds()[0], recipient: TO, inArchive: "copy" },
        ]);
      } finally {
        api.close();
      }
      return "1 warning, 1 delivery, the sent email in Archive";
    },
  },
  "a save that hangs does not hold the agent": {
    waits: [100],
    run: async ({ mailbox, send }) => {
      mailbox.faults = ["hang"];
      const started = Date.now();
      assert.deepEqual(await send(), { ok: true, sentCopy: "unconfirmed" });
      const ms = Date.now() - started;
      assert(ms < 10_000, `${ms} ms`);
      return `answer after ${ms} ms`;
    },
  },
  "a stop between two tries saves the copy": {
    waits: [60_000],
    run: async ({ mailbox, service, send, sentIds }) => {
      mailbox.faults = ["refuse"];
      assert.deepEqual(await send(), { ok: true, sentCopy: "missing" });
      await service.dispose();
      assert.equal(mailbox.copies(sentIds()[0] ?? ""), 1);
      return "1 copy";
    },
  },
  "an email with no draft is in Archive after the last try": {
    waits: [100],
    run: async ({ mailbox, service, accountId, send, sentIds }) => {
      mailbox.alwaysRefuse = true;
      assert.deepEqual(await send(), { ok: true, sentCopy: "missing" });
      await until(() => mailbox.folders.get("Archive")?.length === 1, 10_000);
      await until(() => Date.now() - mailbox.lastCommandAt > 500, 10_000);
      const { missingCopies } = await Effect.runPromise(service.overview());
      assert.deepEqual(missingCopies, [{ accountId, messageId: sentIds()[0], recipient: TO, inArchive: "copy" }]);
      return "copy in Archive";
    },
  },
  "a mail server that saves nothing new moves the draft, and the warning says draft": {
    waits: [100],
    run: async ({ mailbox, service, accountId, send, draft, sentIds }) => {
      mailbox.alwaysRefuse = true;
      mailbox.refusesArchive = true;
      await send({ draft: await draft(), text: LATER_TEXT });
      await until(() => mailbox.folders.get("Drafts")?.length === 0, 10_000);
      await until(() => Date.now() - mailbox.lastCommandAt > 500, 10_000);
      const archive = mailbox.folders.get("Archive") ?? [];
      assert.equal(archive.length, 1);
      assert(!archive[0]?.flags.has("\\Draft"));
      const { missingCopies } = await Effect.runPromise(service.overview());
      assert.deepEqual(missingCopies, [{ accountId, messageId: sentIds()[0], recipient: TO, inArchive: "draft" }]);
      return "draft in Archive";
    },
  },
  "a mail server that also refuses the move to Archive keeps the draft, hidden": {
    waits: [100],
    run: async ({ mailbox, service, accountId, send, draft, sentIds }) => {
      mailbox.alwaysRefuse = true;
      mailbox.refusesArchive = true;
      mailbox.refusesMoves = true;
      assert.deepEqual(await send({ draft: await draft() }), { ok: true, sentCopy: "missing" });
      await until(() => mailbox.saveTries === 2, 10_000);
      await until(() => Date.now() - mailbox.lastCommandAt > 500, 10_000);
      assert.equal(mailbox.folders.get("Drafts")?.length, 1);
      const drafts = await Effect.runPromise(service.list({ accountId, folderPath: "Drafts" }));
      assert.equal(drafts.threads.length, 0);
      const { missingCopies } = await Effect.runPromise(service.overview());
      assert.deepEqual(missingCopies, [{ accountId, messageId: sentIds()[0], recipient: TO }]);
      return "draft kept, warning without Archive";
    },
  },
  "a stop with a save that is refused again keeps the draft, the only copy": {
    waits: [60_000],
    run: async ({ mailbox, service, send, draft }) => {
      mailbox.alwaysRefuse = true;
      assert.deepEqual(await send({ draft: await draft() }), { ok: true, sentCopy: "missing" });
      await service.dispose();
      assert.equal(mailbox.saveTries, 2);
      assert.equal(mailbox.folders.get("Drafts")?.length, 1);
      return "draft kept";
    },
  },
  "a sent draft that the server does not delete stays hidden": {
    waits: [100],
    run: async ({ mailbox, service, accountId, original, send, draft }) => {
      mailbox.keepsDeleted = true;
      assert.deepEqual(await send({ draft: await draft() }), { ok: true });
      await until(() => original.flags.has("\\Answered"), 5_000);
      await until(() => Date.now() - mailbox.lastCommandAt > 500, 10_000);
      assert.equal(mailbox.folders.get("Drafts")?.length, 1);
      const drafts = await Effect.runPromise(service.list({ accountId, folderPath: "Drafts" }));
      assert.equal(drafts.threads.length, 0);
      return "hidden";
    },
  },
  "Email turned off during the tries, then a stop, changes nothing in the mailbox": {
    waits: [60_000],
    run: async ({ mailbox, service, send, draft }) => {
      mailbox.faults = ["refuse"];
      assert.deepEqual(await send({ draft: await draft() }), { ok: true, sentCopy: "missing" });
      await Effect.runPromise(service.setSettings({ enabled: false }));
      await service.dispose();
      assert.equal(mailbox.saveTries, 1);
      assert.equal(mailbox.folders.get("Drafts")?.length, 1);
      return "1 try, draft kept";
    },
  },
  "a stop does not wait long when the mail server does not answer": {
    waits: [60_000],
    run: async ({ mailbox, service, send }) => {
      mailbox.faults = ["drop", "drop"];
      await send();
      await send();
      await until(() => Date.now() - mailbox.lastCommandAt > 1_000, 20_000);
      mailbox.silent = true;
      mailbox.dropConnections();
      const started = Date.now();
      await service.dispose();
      const ms = Date.now() - started;
      assert(ms < 5_000, `${ms} ms`);
      return `${ms} ms with 2 emails`;
    },
  },
  "a copy of the server without the Bcc names does not count as saved": {
    waits: [100, 100],
    run: async ({ mailbox, send, sentIds }) => {
      mailbox.faults = ["store-without-bcc"];
      assert.deepEqual(await send({ bcc: ["archive@northwind.test"] }), { ok: true, sentCopy: "missing" });
      await until(() => mailbox.copies(sentIds()[0] ?? "") === 2, 5_000);
      assert.equal(headerOf(mailbox.folders.get("Sent")?.at(-1)?.source ?? "", "Bcc"), "archive@northwind.test");
      return "own copy with Bcc saved";
    },
  },
  "a stored copy with Bcc is not saved twice": {
    waits: [100, 100],
    run: async ({ mailbox, send, draft, sentIds }) => {
      mailbox.faults = ["store-and-drop"];
      const letter = { bcc: ["archive@northwind.test"], draft: await draft() };
      assert.deepEqual(await send(letter), { ok: true, sentCopy: "missing" });
      await until(() => mailbox.folders.get("Drafts")?.length === 0, 5_000);
      assert.equal(mailbox.copies(sentIds()[0] ?? ""), 1);
      return "1 copy";
    },
  },
  "a removed mailbox gets no more tries and no warning": {
    waits: [300, 300],
    run: async ({ mailbox, service, accountId, send }) => {
      mailbox.alwaysRefuse = true;
      await send();
      await Effect.runPromise(service.removeAccount({ accountId }));
      await new Promise((done) => setTimeout(done, 1_000));
      assert.equal(mailbox.saveTries, 1);
      assert.equal((await Effect.runPromise(service.overview())).missingCopies, undefined);
      return "1 try";
    },
  },
};

async function main(): Promise<void> {
  const steps: Step[] = [];
  const record = (name: string, passed: boolean, detail: string) => steps.push({ name, passed, detail });
  const directory = await mkdtemp(join(tmpdir(), "openbot-email-send-refusals-"));
  try {
    const credentials = selfSignedCertificate(directory);
    for (const smtpCase of SMTP_CASES) {
      const result = await sendThroughPool(credentials, smtpCase.refusal, smtpCase.to ?? TO);
      const outcome = result.ok ? "sent" : result.error;
      record(`SMTP ${smtpCase.name} gives ${smtpCase.expected}`, outcome === smtpCase.expected, outcome);
    }
    const savedCopies = Object.entries(SAVED_COPY_CASES).map(async ([name, { waits, run }]) => {
      try {
        record(name, true, await withMailbox(credentials, waits, run));
      } catch (error) {
        record(name, false, error instanceof Error ? error.message : "failed");
      }
    });
    await Promise.all(savedCopies);
    const earlierClient = teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10).filter(
      (capability) => capability !== EMAIL_SEND_REFUSALS_CAPABILITY,
    );
    const fallbacks: readonly [EmailErrorCode, EmailErrorCode][] = [
      ["sender-refused", "server"],
      ["recipient-refused", "server"],
      ["message-refused", "server"],
      ["busy", "server"],
      ["maybe-sent", "timeout"],
      ["auth", "auth"],
    ];
    let hostResult: EmailSendResult = { ok: true };
    const api = await startTeamApi({
      ...createService(join(directory, "email")),
      send: (_input: EmailSendInput) => Effect.succeed(hostResult),
    });
    try {
      const port = portOf(api);
      for (const [code, earlier] of fallbacks) {
        hostResult = { ok: false, error: code };
        const current = await postSend(port, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10));
        const older = await postSend(port, earlierClient);
        record(`Team API send gives ${code} to a current client`, current === code, current);
        record(
          `Team API send gives ${earlier} for ${code} to a client without the capability`,
          older === earlier,
          older,
        );
      }
    } finally {
      await new Promise((done) => api.close(done));
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  mkdirSync(OUT, { recursive: true });
  const report = { passed: steps.every((step) => step.passed), steps };
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  for (const step of steps) process.stdout.write(`${step.passed ? "PASS" : "FAIL"} ${step.name} (${step.detail})\n`);
  process.stdout.write(`report: ${join(OUT, "report.json")}\n`);
  if (!report.passed) process.exitCode = 1;
}

await main();
