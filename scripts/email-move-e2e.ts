import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type TLSSocket } from "node:tls";
import type { EmailMessageRef } from "@openbot/contracts/ipc";
import { Effect, Result } from "effect";
import { moveMessages } from "../src/main/email/email-apply";
import { BoundedCache } from "../src/main/email/email-cache";
import { listFolders } from "../src/main/email/email-folders";
import { closeImap, connectImap, failureContext, imapSession } from "../src/main/email/email-imap";
import { readArrivalMessage, readThread } from "../src/main/email/email-read";
import { type E2eStep, makeStep } from "./e2e-report";

const OUT = resolve(import.meta.dirname, "../.openbot-build/email-move-e2e");
const FOLDERS = {
  INBOX: "\\HasNoChildren",
  Junk: "\\HasNoChildren \\Junk",
  Trash: "\\HasNoChildren \\Trash",
  "All Mail": "\\HasNoChildren \\All",
};
type FolderName = keyof typeof FOLDERS;

interface Behavior {
  confirmsMoves: boolean;
  ignoresMoves: boolean;
  refusesFetchAfterMove: boolean;
}

interface TextPart {
  type: "plain" | "html";
  parameters: Record<string, string>;
  text: string;
}

interface Multipart {
  kind: "alternative" | "mixed";
  parts: BodyPart[];
}

type BodyPart = TextPart | Multipart;

interface Message {
  flags: string;
  body: BodyPart;
}

function sourceOf(part: BodyPart, depth = 0): string {
  if ("parts" in part) {
    const boundary = `level-${depth}`;
    const inner = part.parts.map((child) => `--${boundary}\r\n${sourceOf(child, depth + 1)}\r\n`).join("");
    return `Content-Type: multipart/${part.kind}; boundary="${boundary}"\r\n\r\n${inner}--${boundary}--\r\n`;
  }
  const parameters = Object.entries(part.parameters).map(([name, value]) => `; ${name}="${value}"`);
  return `Content-Type: text/${part.type}${parameters.join("")}\r\n\r\n${part.text}`;
}

function structureOf(part: BodyPart): string {
  if ("parts" in part) return `(${part.parts.map(structureOf).join("")} "${part.kind}")`;
  const parameters = Object.entries(part.parameters).map(([name, value]) => `"${name}" "${value}"`);
  const list = parameters.length > 0 ? `(${parameters.join(" ")})` : "NIL";
  return `("TEXT" "${part.type}" ${list} NIL NIL "8BIT" ${part.text.length} ${part.text.split("\n").length})`;
}

function textsOf(part: BodyPart, key = ""): [string, string][] {
  if (!("parts" in part)) return [[key || "1", part.text]];
  return part.parts.flatMap((child, index) => textsOf(child, key ? `${key}.${index + 1}` : `${index + 1}`));
}

function fetchedContent({ flags, body }: Message, request: string): string {
  const literal = (name: string, text: string) => `${name}<0> {${text.length}}\r\n${text}`;
  const source = sourceOf(body);
  const items = [`FLAGS (${flags})`, `RFC822.SIZE ${source.length}`, `BODYSTRUCTURE ${structureOf(body)}`];
  if (request.includes("BODY.PEEK[]")) items.push(literal("BODY[]", source));
  for (const [key, text] of textsOf(body))
    if (request.includes(`BODY.PEEK[${key}]`)) items.push(literal(`BODY[${key}]`, text));
  return ` ${items.join(" ")}`;
}

const USUAL: Behavior = { confirmsMoves: true, ignoresMoves: false, refusesFetchAfterMove: false };

function isFolder(name: string): name is FolderName {
  return Object.hasOwn(FOLDERS, name);
}

function uidsOf(set: string): number[] {
  return set.split(",").flatMap((part) => {
    const [first = 0, last = first] = part.split(":").map(Number);
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
  });
}

class MailServer {
  readonly folders = new Map<FolderName, number[]>();
  readonly commands: string[] = [];
  readonly messages = new Map<number, Message>();
  behavior = USUAL;
  #nextUid = 100;

  reset(folders: Partial<Record<FolderName, number[]>>, behavior: Partial<Behavior> = {}): void {
    this.commands.length = 0;
    this.messages.clear();
    this.behavior = { ...USUAL, ...behavior };
    for (const name of Object.keys(FOLDERS)) if (isFolder(name)) this.folders.set(name, [...(folders[name] ?? [])]);
  }

  uids(name: FolderName): number[] {
    return this.folders.get(name) ?? [];
  }

  connect(socket: TLSSocket): void {
    let buffer = "";
    let open: FolderName = "INBOX";
    let view: number[] = [];
    let moved = false;
    const write = (line: string) => socket.write(`${line}\r\n`, "latin1");
    const answer = (line: string) => {
      const [tag = "", ...words] = line.split(" ");
      const command = words[0]?.toUpperCase() === "UID" ? `UID ${words[1]?.toUpperCase()}` : words[0]?.toUpperCase();
      const target = /"([^"]*)"$/u.exec(line)?.[1] ?? words.at(-1) ?? "";
      const done = (text = "OK done") => write(`${tag} ${text}`);
      if (command === "CAPABILITY") write("* CAPABILITY IMAP4rev1 MOVE UIDPLUS SPECIAL-USE");
      if (command === "LIST" && target === "") write('* LIST (\\Noselect) "/" ""');
      else if (command === "LIST")
        for (const [name, flags] of Object.entries(FOLDERS)) write(`* LIST (${flags}) "/" "${name}"`);
      if (command === "SELECT") {
        if (!isFolder(target)) return done("NO no such folder");
        open = target;
        view = [...this.uids(open)];
        write(`* ${view.length} EXISTS`);
        write("* OK [UIDVALIDITY 1] valid");
        write("* OK [UIDNEXT 900] next");
        return done("OK [READ-WRITE] open");
      }
      if (command === "NOOP") {
        view = [...this.uids(open)];
        write(`* ${view.length} EXISTS`);
      }
      if (command === "UID FETCH") {
        this.commands.push(command);
        if (moved && this.behavior.refusesFetchAfterMove) return done("NO not now");
        const wanted = new Set(uidsOf(words[2] ?? ""));
        for (const [index, uid] of view.entries()) {
          if (!wanted.has(uid)) continue;
          const message = this.messages.get(uid);
          const content = message ? fetchedContent(message, line) : "";
          write(`* ${index + 1} FETCH (UID ${uid}${content})`);
        }
      }
      if (command === "UID MOVE") {
        this.commands.push(command);
        moved = true;
        if (!isFolder(target)) return done("NO no such folder");
        if (this.behavior.ignoresMoves) return done();
        const wanted = new Set(uidsOf(words[2] ?? ""));
        const leaving = view.filter((uid) => wanted.has(uid));
        if (leaving.length === 0) return done("OK No messages found");
        const arrived = leaving.map(() => this.#nextUid++);
        this.uids(target).push(...arrived);
        if (open !== "All Mail") {
          for (const uid of leaving) {
            write(`* ${view.indexOf(uid) + 1} EXPUNGE`);
            view.splice(view.indexOf(uid), 1);
          }
          this.folders.set(
            open,
            this.uids(open).filter((uid) => !leaving.includes(uid)),
          );
        }
        if (this.behavior.confirmsMoves) write(`* OK [COPYUID 1 ${leaving.join(",")} ${arrived.join(",")}] moved`);
      }
      if (command === "LOGOUT") write("* BYE");
      done();
      if (command === "LOGOUT") socket.end();
    };
    write("* OK ready");
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (let end = buffer.indexOf("\r\n"); end >= 0; end = buffer.indexOf("\r\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        answer(line);
      }
    });
  }
}

const scratch = await mkdtemp(join(tmpdir(), "openbot-email-move-"));
const keyPath = join(scratch, "key.pem");
const certPath = join(scratch, "cert.pem");
execFileSync(
  "openssl",
  `req -x509 -newkey rsa:2048 -nodes -keyout ${keyPath} -out ${certPath} -days 1 -subj /CN=127.0.0.1`.split(" "),
  { stdio: "ignore" },
);
const mail = new MailServer();
mail.reset({});
const listener = createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (socket) =>
  mail.connect(socket),
);
await new Promise<void>((ready) => listener.listen(0, "127.0.0.1", ready));
const address = listener.address();
assert.ok(address && typeof address === "object");
const server = { host: "127.0.0.1", port: address.port, security: "tls" as const };
const account = {
  id: "move-e2e",
  address: "me@northwind.test",
  name: "Me",
  hue: 210,
  username: "me",
  imap: server,
  smtp: server,
  providerId: null,
  savesSent: true,
  aliases: [],
  aliasesFound: true,
  catchAll: false,
};

async function move(
  from: FolderName,
  uids: number[],
  to: FolderName,
  whileOpen?: () => void,
): Promise<{ refs: EmailMessageRef[] } | { error: string }> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* connectImap({ account, password: "move-password" }, false);
      const session = imapSession(client, failureContext(account));
      const folders = yield* listFolders(session, account.id);
      if (whileOpen) yield* session.withMailbox(from, () => Effect.sync(whileOpen));
      const refs = uids.map((uid) => ({ folderPath: from, uid }));
      const outcome = yield* Effect.result(moveMessages(session, folders, refs, to));
      yield* closeImap(client);
      return Result.isFailure(outcome) ? { error: outcome.failure.code } : { refs: outcome.success.refs };
    }),
  );
}

function plainPart(text: string, parameters: Record<string, string> = { charset: "utf-8" }): TextPart {
  return { type: "plain", parameters, text };
}

function htmlPart(text: string): TextPart {
  return { type: "html", parameters: { charset: "utf-8" }, text };
}

async function readText(body: BodyPart, flags = ""): Promise<string | null> {
  mail.reset({ INBOX: [1] });
  mail.messages.set(1, { flags, body });
  return Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* connectImap({ account, password: "move-password" }, false);
      const session = imapSession(client, failureContext(account));
      const read = yield* readArrivalMessage(session, { folderPath: "INBOX", uid: 1, messageId: null }, account, false);
      yield* closeImap(client);
      return read?.text ?? null;
    }),
  );
}

async function readHtml(body: BodyPart): Promise<string> {
  mail.reset({ INBOX: [1] });
  mail.messages.set(1, { flags: "", body });
  return Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* connectImap({ account, password: "move-password" }, false);
      const session = imapSession(client, failureContext(account));
      const { reads } = yield* readThread(
        (_folder, use) => use(session),
        account,
        [{ folderPath: "INBOX", uid: 1 }],
        { sent: null, drafts: null, readsDrafts: false },
        new BoundedCache(10),
        { listedIds: null, empty: () => true, confirmNoReply: false, optionalReplies: null },
      );
      yield* closeImap(client);
      return reads[0]?.message.html ?? "";
    }),
  );
}

const steps: E2eStep[] = [];
const step = makeStep(steps, { deadlineMs: 20_000 });
let passed = false;
try {
  await step("a confirmed move gives the new numbers and needs no second check", async () => {
    mail.reset({ Junk: [1, 2] });
    const result = await move("Junk", [1, 2], "INBOX");
    assert.deepEqual(result, { refs: mail.uids("INBOX").map((uid) => ({ folderPath: "INBOX", uid })) });
    assert.equal(mail.uids("INBOX").length, 2);
    assert.deepEqual(mail.uids("Junk"), []);
    assert.deepEqual(mail.commands, ["UID FETCH", "UID MOVE"]);
    return result;
  });
  await step("a move that the server does not confirm by number is still a move", async () => {
    mail.reset({ Junk: [1] }, { confirmsMoves: false });
    assert.deepEqual(await move("Junk", [1], "Trash"), { refs: [] });
    assert.equal(mail.uids("Trash").length, 1);
  });
  await step("an old message number is an error and moves nothing", async () => {
    mail.reset({ Junk: [2] });
    assert.deepEqual(await move("Junk", [1], "Trash"), { error: "missing" });
    assert.deepEqual([mail.uids("Junk"), mail.uids("Trash")], [[2], []]);
  });
  await step("one old number does not stop the other messages", async () => {
    mail.reset({ Junk: [2, 3] });
    assert.deepEqual(await move("Junk", [1, 2, 3], "Trash"), { error: "missing" });
    assert.deepEqual(mail.uids("Junk"), []);
    assert.equal(mail.uids("Trash").length, 2);
  });
  await step("a server that ignores the move gives an error", async () => {
    mail.reset({ Junk: [1] }, { ignoresMoves: true });
    assert.deepEqual(await move("Junk", [1], "Trash"), { error: "server" });
    assert.deepEqual([mail.uids("Junk"), mail.uids("Trash")], [[1], []]);
  });
  await step("a refused check after a good move does not make it fail", async () => {
    mail.reset({ Junk: [1] }, { confirmsMoves: false, refusesFetchAfterMove: true });
    assert.deepEqual(await move("Junk", [1], "Trash"), { refs: [] });
    assert.equal(mail.uids("Trash").length, 1);
  });
  await step("mail that arrived after the folder was opened moves", async () => {
    mail.reset({ Junk: [1] });
    const result = await move("Junk", [2], "Trash", () => mail.uids("Junk").push(2));
    assert.ok("refs" in result);
    assert.deepEqual(mail.uids("Junk"), [1]);
    assert.equal(mail.uids("Trash").length, 1);
  });
  await step("undo of an archive works while the mail stays in All Mail", async () => {
    mail.reset({ "All Mail": [1] }, { confirmsMoves: false });
    assert.deepEqual(await move("All Mail", [1], "INBOX"), { refs: [] });
    assert.deepEqual(mail.uids("All Mail"), [1]);
    assert.equal(mail.uids("INBOX").length, 1);
  });
  await step("a move to the same folder keeps the numbers", async () => {
    mail.reset({ Junk: [1] });
    assert.deepEqual(await move("Junk", [1], "Junk"), { refs: [{ folderPath: "Junk", uid: 1 }] });
    assert.deepEqual(mail.commands, []);
  });
  await step("a page in the plain text part reads as words", async () => {
    const styles = ".row { color: #333; }\r\n".repeat(200);
    const pageOf = (words: string) =>
      `<!DOCTYPE html><html><head><style>${styles}</style></head><body>${words}</body></html>`;
    const page = pageOf("<p>Your parcel arrives on Friday.</p>");
    const words = "Your parcel arrives on Friday.";
    const footer = "Leave: <https://list.test/u>\nThank you";
    const other = pageOf("<p>Code 0000</p>");
    const empty = htmlPart("<html><body></body></html>");
    const mixed = (...parts: BodyPart[]): Multipart => ({ kind: "mixed", parts });
    const alternative = (...parts: BodyPart[]): Multipart => ({ kind: "alternative", parts });
    const withFooter = `${words}\n\n${footer}`;
    assert.equal(await readText(plainPart(page)), words);
    assert.equal(await readText(plainPart(page, { charset: "utf-8", name: "body.html" })), words);
    const named = plainPart(other, { charset: "utf-8", name: "body.html" });
    assert.equal(await readText(alternative(named, htmlPart(page))), words);
    assert.equal(await readText(plainPart(`${page}\r\n${footer}`)), withFooter);
    assert.equal(await readText(mixed(plainPart(page), plainPart(footer))), withFooter);
    const quoted = page.replace("<p>", '<p style="color:red"">');
    assert.equal(await readText(plainPart(quoted)), words);
    const closed =
      "<button><b>Track</b></button><video><source src=v.mp4></video><svg><title>Logo</title><path/></svg><form>";
    assert.equal(
      await readText(plainPart(`${pageOf(`<p>${words}</p>${closed}`)}\n${footer}`)),
      `${words}\nTrack\n\n${footer}`,
    );
    const openAtEnd = pageOf(`<p>${words}</p><video>`);
    assert.equal(await readText(plainPart(openAtEnd)), words);
    const question = "Ann <ann@host.test> says that </html> is missing.";
    assert.equal(await readText(plainPart(`<body><p>Shop</p></body>\n${question}`)), `Shop\n\n${question}`);
    assert.equal(
      await readText(mixed(plainPart(page), plainPart(footer), plainPart(footer))),
      `${withFooter}\n${footer}`,
    );
    const list = await readText(mixed(plainPart(page), htmlPart("<p>Shop list</p>")));
    assert.deepEqual(list?.split(/\n+/u), [words, "Shop list"]);
    const link = '<a href="https://shop.test/list">Shop list</a>';
    for (const next of [htmlPart(link), alternative(plainPart("Shop list"), htmlPart(link))]) {
      assert.ok((await readHtml(mixed(plainPart(page), next))).includes(link));
      assert.match(
        String(await readText(mixed(plainPart(page), next))),
        /^Your parcel arrives on Friday\.\n+.*Shop list$/u,
      );
    }
    assert.ok(!(await readHtml(mixed(plainPart(page), plainPart(footer)))).includes("&lt;p&gt;"));
    assert.equal(await readText(alternative(plainPart(other), htmlPart(page))), words);
    assert.equal(await readText(alternative(plainPart(page), empty)), words);
    assert.equal(await readText(mixed(alternative(plainPart(page), empty), plainPart(footer))), withFooter);
    const chosen = await readText(mixed(alternative(plainPart(other), htmlPart(page)), plainPart(footer)));
    assert.deepEqual(chosen?.split(/\n+/u), [words, ...footer.split("\n")]);
    assert.equal(await readText(plainPart(pageOf("<p>arriv\xe9 \xe0 Orl\xe9ans</p>"), {})), "arrivé à Orléans");
  });
  await step("a draft, a sentence and a piece of code stay as written", async () => {
    const page = "<html><body><p>My own code</p></body></html>";
    assert.equal(await readText(plainPart(page), "\\Draft"), page);
    for (const text of [
      "<body> tags are missing on our site.",
      "<body> tags are missing on our site, see <https://site.test/a>.",
      "<body> and </body> tags are broken on our site.\nPlease call me on Monday.",
      "<head> section of our site is missing the title.\n\nAnn <ann@host.test>",
      '<head>\n<script src="a.js"></script>\nI pasted this code and nothing shows. Can you help?',
      "<!DOCTYPE html> is missing in the <head> of our page.",
      "<me@host.test> wrote this.",
      `See this:\n${page}`,
      `<head>\n<script src="a.js"></script>\nThis does not work. This does:\n${page}`,
      `<html><body><${"a".repeat(190_000)}`,
      `<html><body>${"<!doctype ".repeat(19_000)}end`,
      ...['<script src="a.js">', "<style>.a {}", "<title>Shop", "<!-- note", '<a href="x>link'].map(
        (open) => `<html><body><h1>Shop</h1>${open}</body></html>\nWhy is it empty? Do I need </style> or -->?`,
      ),
      ...[
        "<button>",
        "<video><div></video>",
        "<object><p>",
        "<noscript><p></noscript>",
        "<head>",
        "<p>Thanks.</p><head>",
        "<p>Thanks.</p>< style>",
      ].map((open) => `<html><body><h1>Shop</h1>${open}</body></html>\nWhy is it empty?`),
    ])
      assert.equal(await readText(plainPart(text)), text);
  });
  passed = true;
} finally {
  listener.close();
  await rm(scratch, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed, steps }, null, 2)}\n`);
  process.stdout.write(`report: ${join(OUT, "report.json")}\n`);
}
