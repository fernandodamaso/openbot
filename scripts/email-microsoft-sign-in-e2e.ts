import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer as createTcpServer, type Server as TcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type Server, type TLSSocket } from "node:tls";
import {
  decodeSignInRelayFlow,
  EMAIL_MICROSOFT_SIGN_IN,
  type EmailSendInput,
  type TeamMemberSummary,
} from "@openbot/contracts/ipc";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@openbot/contracts/team-protocol/current";
import { EMAIL_SIGN_IN_ROUTE } from "@openbot/contracts/team-protocol/email-v1";
import { TEAM_PROTOCOL_VERSION_HEADER } from "@openbot/contracts/team-protocol/v1";
import { TEAM_PROTOCOL_V10 } from "@openbot/contracts/team-protocol/v10";
import { translateFor } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import { redactText } from "@openbot/logging";
import { Effect, Result } from "effect";
import type { EmailService } from "../src/main/email/email-operations";
import { createEmailService } from "../src/main/email/email-service";
import { SignInRelayClient, type SignInRelayRemote } from "../src/main/sign-in-relay-client";
import { SignInRelayHost } from "../src/main/sign-in-relay-host";
import { HttpError } from "../src/main/team-api/http-error";
import { requestCapabilities, requestProtocol } from "../src/main/team-api/request-helpers";
import { routeEmail } from "../src/main/team-api/route-email";
import { type E2eStep, makeStep } from "./e2e-report";

const OUT = resolve(import.meta.dirname, "../.openbot-build/email-microsoft-sign-in-e2e");
const ADDRESS = "anna@outlook.com";
const OTHER = "someone.else@outlook.com";
const LETTER = [
  "From: Jonas <jonas@fieldnotes.test>",
  `To: ${ADDRESS}`,
  "Subject: Harbour photos",
  "Date: Mon, 28 Dec 2026 10:00:00 +0000",
  "Message-ID: <harbour@fieldnotes.test>",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "The photos are ready.",
].join("\r\n");
const HARBOUR_ENVELOPE =
  '("Mon, 28 Dec 2026 10:00:00 +0000" "Harbour photos" (("Jonas" NIL "jonas" "fieldnotes.test")) NIL NIL (("" NIL "anna" "outlook.com")) NIL NIL NIL "<harbour@fieldnotes.test>")';
const FOLDERS = { INBOX: "", Drafts: " \\Drafts", "Sent Items": " \\Sent", "Deleted Items": " \\Trash" };

const secret = (label: string) => `${label}-${randomBytes(18).toString("hex")}`;

class FakeMicrosoft {
  readonly codes = new Map<string, { address: string; challenge: string; redirect: string }>();
  readonly refreshTokens = new Map<string, string>();
  readonly mailTokens = new Map<string, string>();
  readonly sendTokens = new Set<string>();
  readonly issued: string[] = [];
  readonly graphMail: string[] = [];
  account = ADDRESS;
  lifetimeSeconds = 3_600;
  refreshes = 0;
  refusals = 0;
  answer: "code" | "declined" | "silent" = "code";

  revoke(): void {
    this.refreshTokens.clear();
    this.mailTokens.clear();
  }

  browse(page: string): string | null {
    const url = new URL(page);
    assert.equal(url.origin + url.pathname, "https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
    const query = url.searchParams;
    assert.equal(query.get("response_type"), "code");
    assert.equal(query.get("code_challenge_method"), "S256");
    assert.equal(query.get("login_hint"), ADDRESS);
    for (const scope of ["offline_access", "IMAP.AccessAsUser.All", "SMTP.Send", "Mail.Send"])
      assert.ok(query.get("scope")?.includes(scope), `The sign-in page asks for ${scope}.`);
    const redirect = query.get("redirect_uri") ?? "";
    const state = query.get("state") ?? "";
    if (this.answer === "silent") return null;
    if (this.answer === "declined") return `${redirect}?${new URLSearchParams({ error: "access_denied", state })}`;
    const code = secret("code");
    this.issued.push(code);
    this.codes.set(code, { address: this.account, challenge: query.get("code_challenge") ?? "", redirect });
    return `${redirect}?${new URLSearchParams({ code, state })}`;
  }

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const body = typeof init.body === "string" ? init.body : "";
    if (url === "https://graph.microsoft.com/v1.0/me/sendMail") {
      const token = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "";
      if (!this.sendTokens.has(token)) return Response.json({ error: { code: "InvalidToken" } }, { status: 401 });
      this.graphMail.push(Buffer.from(body, "base64").toString("utf8"));
      return new Response(null, { status: 202 });
    }
    assert.equal(url, "https://login.microsoftonline.com/common/oauth2/v2.0/token");
    const form = new URLSearchParams(body);
    const resources = new Set(
      (form.get("scope") ?? "")
        .split(" ")
        .filter((scope) => scope.startsWith("https:"))
        .map((scope) => new URL(scope).origin),
    );
    assert.equal(resources.size, 1, "Microsoft accepts one resource for each token.");
    const address = form.get("grant_type") === "authorization_code" ? this.#redeem(form) : this.#refresh(form);
    if (!address) return Response.json({ error: "invalid_grant", error_codes: [70008] }, { status: 400 });
    const accessToken = secret("access");
    const refreshToken = secret("refresh");
    this.issued.push(accessToken, refreshToken);
    this.refreshTokens.set(refreshToken, address);
    if (resources.has("https://graph.microsoft.com")) this.sendTokens.add(accessToken);
    else this.mailTokens.set(accessToken, address);
    return Response.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: this.lifetimeSeconds,
    });
  };

  #redeem(form: URLSearchParams): string | null {
    const code = form.get("code") ?? "";
    const grant = this.codes.get(code);
    this.codes.delete(code);
    const challenge = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url");
    return grant && grant.challenge === challenge && grant.redirect === form.get("redirect_uri") ? grant.address : null;
  }

  #refresh(form: URLSearchParams): string | null {
    const used = form.get("refresh_token") ?? "";
    const address = this.refreshTokens.get(used) ?? null;
    this.refreshTokens.delete(used);
    if (address) this.refreshes += 1;
    else this.refusals += 1;
    return address;
  }

  opens(sasl: string): boolean {
    const [user = "", bearer = ""] = Buffer.from(sasl, "base64").toString("utf8").split("\u0001");
    return this.mailTokens.get(bearer.replace("auth=Bearer ", "")) === user.replace("user=", "");
  }
}

const microsoft = new FakeMicrosoft();
const sentMail: string[] = [];
const mail = { imapSignIns: 0, passwordsSeen: 0, smtpOff: false, sent: sentMail, appended: 0 };

function serveImap(socket: TLSSocket): void {
  let buffer = Buffer.alloc(0);
  let literal: { tag: string; bytes: number } | null = null;
  let idle: string | null = null;
  let folder = "INBOX";
  const write = (line: string) => socket.write(`${line}\r\n`);
  const answer = (line: string) => {
    if (idle !== null) {
      if (line.toUpperCase() === "DONE") write(`${idle} OK idle done`);
      idle = null;
      return;
    }
    const [tag = "", ...words] = line.split(" ");
    const upper = words.join(" ").toUpperCase();
    const target = /"([^"]*)"/u.exec(line)?.[1] ?? words.at(-1) ?? "";
    const total = () => (folder === "INBOX" ? 1 : 0);
    const done = (text = "OK done") => write(`${tag} ${text}`);
    if (upper.startsWith("CAPABILITY"))
      write("* CAPABILITY IMAP4rev1 AUTH=XOAUTH2 SASL-IR UIDPLUS MOVE IDLE SPECIAL-USE");
    if (upper.startsWith("LOGIN") || upper.startsWith("AUTHENTICATE PLAIN")) {
      mail.passwordsSeen += 1;
      return done("NO LOGIN failed.");
    }
    if (upper.startsWith("AUTHENTICATE XOAUTH2")) {
      if (!microsoft.opens(words[2] ?? "")) return done("NO AUTHENTICATE failed.");
      mail.imapSignIns += 1;
      return done("OK AUTHENTICATE completed.");
    }
    if (upper.startsWith('LIST "" ""')) write('* LIST (\\Noselect) "/" ""');
    else if (upper.startsWith("LIST") || upper.startsWith("LSUB")) {
      for (const [name, flag] of Object.entries(FOLDERS)) write(`* LIST (\\HasNoChildren${flag}) "/" "${name}"`);
    }
    if (upper.startsWith("STATUS")) {
      const count = target === "INBOX" || words[1] === "INBOX" ? 1 : 0;
      write(`* STATUS "${target}" (MESSAGES ${count} UNSEEN ${count} UIDNEXT 2 UIDVALIDITY 1)`);
    }
    if (upper.startsWith("SELECT") || upper.startsWith("EXAMINE")) {
      folder = target;
      write("* FLAGS (\\Seen \\Answered \\Flagged \\Deleted \\Draft)");
      write(`* ${total()} EXISTS`);
      write("* OK [UIDVALIDITY 1] valid");
      write("* OK [UIDNEXT 2] next");
      write("* OK [PERMANENTFLAGS (\\Seen \\Answered \\Flagged \\Deleted \\Draft)] limited");
      return done("OK [READ-WRITE] open");
    }
    if (upper.startsWith("UID SEARCH") || upper.startsWith("SEARCH")) write(total() ? "* SEARCH 1" : "* SEARCH");
    if ((upper.startsWith("UID FETCH") || upper.startsWith("FETCH")) && total() > 0) {
      const [headers = "", text = ""] = LETTER.split("\r\n\r\n");
      const section = /BODY\.PEEK\[([^\]]*)\](?:<[^>]*>)?/iu.exec(line)?.[1];
      const part =
        section === undefined ? null : section === "" ? LETTER : /HEADER/iu.test(section) ? `${headers}\r\n\r\n` : text;
      const structure = `("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "7BIT" ${text.length} 1 NIL NIL NIL)`;
      const fields = [
        "UID 1",
        "FLAGS ()",
        'INTERNALDATE "28-Dec-2026 10:00:00 +0000"',
        `RFC822.SIZE ${LETTER.length}`,
        `ENVELOPE ${HARBOUR_ENVELOPE}`,
        `BODYSTRUCTURE ${structure}`,
        ...(part === null
          ? []
          : [`BODY[${section}]${/<0/u.test(line) ? "<0>" : ""} {${Buffer.byteLength(part)}}\r\n${part}`]),
      ];
      write(`* 1 FETCH (${fields.join(" ")})`);
    }
    if (upper.startsWith("APPEND")) {
      const bytes = Number(/\{(\d+)\}$/u.exec(line)?.[1] ?? 0);
      literal = { tag, bytes };
      return write("+ go");
    }
    if (upper.startsWith("IDLE")) {
      idle = tag;
      return write("+ idling");
    }
    if (upper.startsWith("LOGOUT")) write("* BYE");
    done();
    if (upper.startsWith("LOGOUT")) socket.end();
  };
  write("* OK The Microsoft Exchange IMAP4 service is ready.");
  socket.on("error", () => undefined);
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      if (literal) {
        if (buffer.length < literal.bytes + 2) return;
        buffer = buffer.subarray(literal.bytes + 2);
        mail.appended += 1;
        write(`${literal.tag} OK [APPENDUID 1 9] done`);
        literal = null;
        continue;
      }
      const end = buffer.indexOf("\r\n");
      if (end < 0) return;
      const line = buffer.subarray(0, end).toString("utf8");
      buffer = buffer.subarray(end + 2);
      answer(line);
    }
  });
}

function serveSmtp(socket: TLSSocket): void {
  let buffer = "";
  let message: string[] | null = null;
  let refused = false;
  const write = (line: string) => socket.write(`${line}\r\n`);
  write("220 smtp.test ESMTP");
  socket.on("error", () => undefined);
  socket.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    for (let end = buffer.indexOf("\r\n"); end >= 0; end = buffer.indexOf("\r\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (message) {
        if (line !== ".") {
          message.push(line);
          continue;
        }
        mail.sent.push(message.join("\r\n"));
        message = null;
        write("250 2.0.0 queued");
        continue;
      }
      const command = line.toUpperCase();
      if (command.startsWith("EHLO")) socket.write("250-smtp.test\r\n250-AUTH LOGIN XOAUTH2\r\n250 8BITMIME\r\n");
      else if (command.startsWith("AUTH XOAUTH2") && mail.smtpOff)
        write(
          "535 5.7.139 Authentication unsuccessful, SmtpClientAuthentication is disabled for the Tenant. Visit https://aka.ms/smtp_auth_disabled",
        );
      else if (command.startsWith("AUTH XOAUTH2")) {
        refused = !microsoft.opens(line.split(" ")[2] ?? "");
        write(refused ? "535 5.7.3 Authentication unsuccessful" : "235 2.7.0 Authentication successful");
      } else if (command.startsWith("AUTH")) {
        mail.passwordsSeen += 1;
        write("535 5.7.3 Authentication unsuccessful");
      } else if (command === "DATA") {
        message = [];
        write("354 go");
      } else if (command === "QUIT") socket.end("221 bye\r\n");
      else write("250 ok");
    }
  });
}

function portOf(server: Server | HttpServer | TcpServer): number {
  const address = server.address();
  assert(address && typeof address === "object");
  return address.port;
}

const listen = <S extends Server | HttpServer | TcpServer>(server: S) =>
  new Promise<S>((ready) => server.listen(0, "127.0.0.1", () => ready(server)));

async function freePort(): Promise<number> {
  const server = await listen(createTcpServer());
  const port = portOf(server);
  await new Promise((closed) => server.close(closed));
  return port;
}

const directory = await mkdtemp(join(tmpdir(), "openbot-email-microsoft-"));
const keyPath = join(directory, "key.pem");
const certPath = join(directory, "cert.pem");
execFileSync(
  "openssl",
  `req -x509 -newkey rsa:2048 -nodes -keyout ${keyPath} -out ${certPath} -days 1 -subj /CN=127.0.0.1`.split(" "),
  { stdio: "ignore" },
);
const credentials = { key: readFileSync(keyPath), cert: readFileSync(certPath) };
const imap = await listen(createServer(credentials, serveImap));
const smtp = await listen(createServer(credentials, serveSmtp));
const loopback = (server: Server) => ({ host: "127.0.0.1", port: portOf(server), security: "tls" as const });
const accountsFile = join(directory, "email-accounts.json");

const start = () =>
  createEmailService({
    directory,
    cipher: {
      canPersist: () => true,
      encrypt: (value) => Buffer.from(value, "utf8").reverse(),
      decrypt: (value) => Buffer.from(value).reverse().toString("utf8"),
    },
    onChanged: () => undefined,
    onTemplatesChanged: () => undefined,
    onSyncChanged: () => undefined,
    generateText: () => Effect.succeed(""),
    drafts: { read: () => Effect.succeed(null), discard: () => Effect.void },
    microsoft: { fetch: microsoft.fetch, servers: { imap: loopback(imap), smtp: loopback(smtp) } },
  });

const unused = () => assert.fail("Not used by this check.");
const host = new SignInRelayHost({
  mcp: { startRelay: unused },
  providers: { startRelay: unused, relayStatus: unused, cancel: unused },
  accounts: { startRelay: unused, relayStatus: unused, cancelSignIn: unused },
  receiveMcpGrant: unused,
  receiveMcpRefusal: unused,
  cancelMcpSignInPage: unused,
  printedLink: unused,
});
const callbackPages: number[] = [];
const client = new SignInRelayClient({
  openExternal: async (page) => {
    const callback = microsoft.browse(page);
    if (callback) callbackPages.push((await fetch(callback)).status);
  },
  language: { locale: "en", translate: translateFor("en") },
  ownListener: () => null,
  deepLinkRedirectUrl: () => undefined,
});

async function signIn(service: EmailService, member = "owner"): Promise<string | null> {
  const redirect = `http://127.0.0.1:${await freePort()}/mcp-auth`;
  const remote: SignInRelayRemote<unknown> = {
    start: Effect.map(service.startSignIn({ address: ADDRESS }, redirect), (flow) =>
      host.startEmail(member, ADDRESS, flow),
    ),
    status: (flowId) => Effect.sync(() => host.status(member, flowId)),
    complete: (flowId, query) => host.complete(member, flowId, query),
    cancel: (flowId) => host.cancel(member, flowId),
  };
  return (await Effect.runPromise(client.run(`email-${member}`, remote))).error ?? null;
}

const overview = (service: EmailService) => Effect.runPromise(service.overview());
async function onlyAccount(service: EmailService) {
  const { accounts } = await overview(service);
  assert.equal(accounts.length, 1);
  const [account] = accounts;
  assert.ok(account);
  return account;
}
const inbox = (service: EmailService, accountId: string) =>
  Effect.runPromise(Effect.result(service.list({ accountId, folderPath: "INBOX", query: "harbour" })));
const letter = (accountId: string, change: Partial<EmailSendInput> = {}): EmailSendInput => ({
  accountId,
  from: ADDRESS,
  to: ["jonas@fieldnotes.test"],
  cc: [],
  subject: "Thanks",
  text: "They look great.",
  replyTo: null,
  ...change,
});

const steps: E2eStep[] = [];
const step = makeStep(steps, { deadlineMs: 60_000 });
let service = start();
let failure: unknown = null;
try {
  await step("Outlook addresses offer the Microsoft sign-in, other addresses do not", async () => {
    for (const address of [ADDRESS, "a@hotmail.com", "a@live.com", "a@outlook.fr"]) {
      const detected = await Effect.runPromise(service.detect({ address }));
      assert.equal(detected.signIn, EMAIL_MICROSOFT_SIGN_IN, address);
      assert.equal(detected.auth, "oauth-only", address);
    }
    assert.equal((await Effect.runPromise(service.detect({ address: "a@gmail.com" }))).signIn, undefined);
  });

  await step("a declined sign-in, and a sign-in with another account, save no mailbox", async () => {
    microsoft.answer = "declined";
    assert.equal(await signIn(service), sourceText("error.email.microsoftDeclined"));
    microsoft.answer = "code";
    microsoft.account = OTHER;
    assert.equal(await signIn(service), sourceText("error.email.microsoftRefused"));
    microsoft.account = ADDRESS;
    assert.deepEqual((await overview(service)).accounts, []);
  });

  await step("a callback with a wrong state is refused, and a cancelled sign-in saves no mailbox", async () => {
    const flow = await Effect.runPromise(service.startSignIn({ address: ADDRESS }));
    assert.equal(new URL(flow.pageUrl).searchParams.get("redirect_uri"), "http://127.0.0.1:28417/mcp-auth");
    const callback = microsoft.browse(flow.pageUrl) ?? "";
    const code = new URL(callback).searchParams.get("code") ?? "";
    assert.equal(flow.receive(new URLSearchParams({ code, state: "wrong" })), false);
    assert.equal(flow.result(), null);
    await Effect.runPromise(flow.cancel);
    assert.equal(flow.receive(new URL(callback).searchParams), false);
    assert.deepEqual((await overview(service)).accounts, []);
  });

  const accountId = await step("a Microsoft sign-in connects the mailbox", async () => {
    callbackPages.length = 0;
    assert.equal(await signIn(service), null);
    assert.deepEqual(callbackPages, [200]);
    const account = await onlyAccount(service);
    assert.equal(account.address, ADDRESS);
    assert.equal(account.signIn, EMAIL_MICROSOFT_SIGN_IN);
    assert.equal(account.state, "ok");
    assert.ok(mail.imapSignIns > 0);
    return account.id;
  });

  await step("the mailbox lists, opens and sends mail", async () => {
    const { folders } = await overview(service);
    assert.deepEqual(folders.map((folder) => folder.path).sort(), Object.keys(FOLDERS).sort());
    const listed = await Effect.runPromise(service.list({ accountId, folderPath: "INBOX" }));
    assert.equal(listed.threads[0]?.subject, "Harbour photos");
    const opened = await Effect.runPromise(service.thread({ accountId, refs: listed.threads[0]?.refs ?? [] }));
    assert.equal(opened.messages[0]?.text.trim(), "The photos are ready.");
    const sent = await Effect.runPromise(service.send(letter(accountId)));
    assert.deepEqual(sent, { ok: true });
    assert.equal(mail.sent.length, 1);
    assert.match(mail.sent[0] ?? "", /They look great\./u);
    return listed.threads.length;
  });

  await step("a restart reads the saved sign-in, and expired tokens renew and rotate", async () => {
    await service.dispose();
    const before = await readFile(accountsFile, "utf8");
    microsoft.lifetimeSeconds = 1;
    microsoft.mailTokens.clear();
    const refreshes = microsoft.refreshes;
    service = start();
    assert.ok(Result.isSuccess(await inbox(service, accountId)));
    assert.deepEqual(await Effect.runPromise(service.send(letter(accountId))), { ok: true });
    assert.ok(microsoft.refreshes - refreshes >= 2);
    assert.notEqual(await readFile(accountsFile, "utf8"), before);
    assert.equal([...microsoft.refreshTokens.values()].filter((address) => address === ADDRESS).length, 1);
    microsoft.lifetimeSeconds = 3_600;
    return microsoft.refreshes - refreshes;
  });

  await step("parallel requests renew the token one at a time", async () => {
    await service.dispose();
    service = start();
    const refreshes = microsoft.refreshes;
    const results = await Promise.all(Array.from({ length: 6 }, () => inbox(service, accountId)));
    assert.ok(results.every(Result.isSuccess));
    assert.equal(microsoft.refreshes - refreshes, 1);
  });

  await step("the tokens are not in the file or in redacted text, and no password goes to the servers", async () => {
    const saved = await readFile(accountsFile, "utf8");
    for (const value of microsoft.issued) {
      assert.ok(!saved.includes(value));
      assert.ok(!redactText(`mail server said ${value}`).includes(value));
    }
    assert.equal(mail.passwordsSeen, 0);
    return microsoft.issued.length;
  });

  await step("an ended sign-in shows on the mailbox, and signing in again keeps the mailbox", async () => {
    assert.ok((await Effect.runPromise(service.updateAccount({ accountId, name: "Anna", aliases: [OTHER] }))).ok);
    await service.dispose();
    microsoft.revoke();
    service = start();
    const refused = await inbox(service, accountId);
    assert.ok(Result.isFailure(refused));
    assert.equal(refused.failure.message, sourceText("error.email.signInAgain"));
    const ended = await onlyAccount(service);
    assert.equal(ended.errorCode, "oauth-only");
    assert.equal(microsoft.refusals, 1, "OpenBot asks Microsoft once after the sign-in ended.");
    assert.equal(ended.signIn, EMAIL_MICROSOFT_SIGN_IN);
    assert.equal(await signIn(service), null);
    const again = await onlyAccount(service);
    assert.deepEqual([again.id, again.name, again.aliases, again.state], [accountId, "Anna", [OTHER], "ok"]);
    assert.ok(Result.isSuccess(await inbox(service, accountId)));
  });

  await step("an organization with SMTP off connects, and sends through Microsoft Graph with Bcc", async () => {
    mail.smtpOff = true;
    assert.equal(await signIn(service), null);
    const throughSmtp = mail.sent.length;
    const appended = mail.appended;
    const sent = await Effect.runPromise(service.send(letter(accountId, { bcc: ["quiet@fieldnotes.test"] })));
    assert.deepEqual(sent, { ok: true });
    assert.equal(mail.sent.length, throughSmtp);
    assert.equal(microsoft.graphMail.length, 1);
    assert.match(microsoft.graphMail[0] ?? "", /^Bcc: quiet@fieldnotes\.test\r$/mu);
    assert.match(microsoft.graphMail[0] ?? "", /They look great\./u);
    await service.dispose();
    assert.equal(mail.appended, appended, "Microsoft Graph files the Sent copy.");
    service = start();
    mail.smtpOff = false;
  });

  await step("Team API: an owner starts the sign-in on the server, a member cannot", async () => {
    let role: TeamMemberSummary["role"] = "owner";
    const api = await listen(
      createHttpServer((request, response) => {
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
            member: {
              id: "member-ada",
              username: "ada",
              email: "ada@example.com",
              name: "Ada",
              role,
              createdAt: "2026-12-17T00:00:00.000Z",
              disabled: false,
            },
            token: "token",
            sessionId: "session",
            sessionExpiresAt: "2027-01-01T00:00:00.000Z",
            fromChrome: false,
            sentMessage: () => undefined,
            agentLevel: () => "manage",
            json,
            empty: (status) => json(status, null),
          },
          service,
          host,
        ).catch((error: unknown) => json(error instanceof HttpError ? error.status : 500, { error: String(error) }));
      }),
    );
    const post = () =>
      fetch(`http://127.0.0.1:${portOf(api)}${EMAIL_SIGN_IN_ROUTE}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
          ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
        },
        body: JSON.stringify({ address: ADDRESS }),
      });
    try {
      const started = await post();
      assert.equal(started.status, 200);
      const { flowId } = decodeSignInRelayFlow(await started.json());
      const page = host.status("member-ada", flowId).authorizeUrl ?? "";
      const callback = new URL(microsoft.browse(page) ?? "");
      await Effect.runPromise(host.complete("member-ada", flowId, callback.search.slice(1)));
      while (host.status("member-ada", flowId).result === null) await new Promise((next) => setImmediate(next));
      assert.deepEqual(host.status("member-ada", flowId).result, { toolCount: 0, error: null });
      role = "member";
      assert.equal((await post()).status, 403);
    } finally {
      await new Promise((closed) => api.close(closed));
    }
  });

  await step("removal of the mailbox deletes the saved sign-in", async () => {
    assert.ok((await Effect.runPromise(service.removeAccount({ accountId }))).ok);
    assert.deepEqual(JSON.parse(await readFile(accountsFile, "utf8")).accounts, []);
  });
} catch (error) {
  failure = error;
} finally {
  await service.dispose();
  imap.close();
  smtp.close();
  await rm(directory, { recursive: true, force: true });
}

mkdirSync(OUT, { recursive: true });
const passed = failure === null && steps.every((entry) => entry.passed);
writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed, steps }, null, 2)}\n`);
for (const entry of steps)
  process.stdout.write(`${entry.passed ? "PASS" : "FAIL"} ${entry.name}${entry.error ? `: ${entry.error}` : ""}\n`);
process.stdout.write(`report: ${join(OUT, "report.json")}\n`);
if (failure instanceof Error) process.stderr.write(`${failure.stack}\n`);
process.exit(passed ? 0 : 1);
