import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type Server, type TLSSocket } from "node:tls";
import { Effect } from "effect";
import { z } from "zod";
import { AgentEmailTools } from "../src/backend/agent/email-tool";
import { createEmailService } from "../src/main/email/email-service";

const OUT = resolve(import.meta.dirname, "../.openbot-build/email-gmail-archive-e2e");
const ADDRESS = "me@northwind.test";
const ALL_MAIL = "[Gmail]/All Mail";
const TRASH = "[Gmail]/Trash";
const SENT = "[Gmail]/Sent Mail";
const FOLDERS = [
  { path: "INBOX", flags: "\\HasNoChildren" },
  { path: "Receipts", flags: "\\HasNoChildren" },
  { path: ALL_MAIL, flags: "\\HasNoChildren \\All" },
  { path: SENT, flags: "\\HasNoChildren \\Sent" },
  { path: TRASH, flags: "\\HasNoChildren \\Trash" },
];

interface GmailMessage {
  name: string;
  from: string;
  subject: string;
  parents: string[];
  thread: number;
  date: Date;
  places: Map<string, number>;
}

const quoted = (value: string) => `"${value.replace(/["\\]/g, "\\$&")}"`;
const literal = (value: string) => `{${Buffer.byteLength(value)}}\r\n${value}`;
const messageId = (name: string) => `<${name}@mail.test>`;

class GmailServer {
  readonly messages: GmailMessage[] = [];
  readonly gmailCommands: string[] = [];
  refuseThreadSearch = false;
  movesLeft = Number.POSITIVE_INFINITY;
  afterMove = (): void => undefined;
  #nextUid = 100;

  deliver(name: string, from: string, subject: string, thread: number, parents: string[] = []): GmailMessage {
    const message: GmailMessage = {
      name,
      from,
      subject,
      parents,
      thread,
      date: new Date(Date.UTC(2026, 11, 1, 9, this.messages.length)),
      places: new Map([
        ["INBOX", this.#nextUid++],
        [ALL_MAIL, this.#nextUid++],
      ]),
    };
    this.messages.push(message);
    return message;
  }

  send(name: string, subject: string, thread: number): void {
    const message = this.deliver(name, ADDRESS, subject, thread);
    this.removeFrom(message, "INBOX");
    this.label(message, SENT);
  }

  label(message: GmailMessage, folder: string): void {
    message.places.set(folder, this.#nextUid++);
  }

  removeFrom(message: GmailMessage, folder: string): void {
    message.places.delete(folder);
  }

  inFolder(folder: string): string[] {
    return this.#sorted(folder).map((message) => message.name);
  }

  #sorted(folder: string): GmailMessage[] {
    return this.messages
      .filter((message) => message.places.has(folder))
      .sort((left, right) => (left.places.get(folder) ?? 0) - (right.places.get(folder) ?? 0));
  }

  #matching(folder: string, set: string, byUid: boolean): GmailMessage[] {
    const sorted = this.#sorted(folder);
    const keyOf = (message: GmailMessage, index: number) => (byUid ? (message.places.get(folder) ?? 0) : index + 1);
    const highest = Math.max(0, ...sorted.map(keyOf));
    return sorted.filter((message, index) =>
      set.split(",").some((range) => {
        const [first = "", last = first] = range.split(":");
        const low = first === "*" ? highest : Number(first);
        const high = last === "*" ? highest : Number(last);
        const key = keyOf(message, index);
        return key >= Math.min(low, high) && key <= Math.max(low, high);
      }),
    );
  }

  #fetched(message: GmailMessage, folder: string, items: string): string {
    const upper = items.toUpperCase();
    const body = `Text of ${message.name}.\r\n`;
    const [user = "", host = ""] = message.from.split("@");
    const [ownUser = "", ownHost = ""] = ADDRESS.split("@");
    const from = `((NIL NIL ${quoted(user)} ${quoted(host)}))`;
    const to = `((NIL NIL ${quoted(ownUser)} ${quoted(ownHost)}))`;
    const parts = [`UID ${message.places.get(folder)}`];
    if (upper.includes("X-GM-MSGID")) parts.push(`X-GM-MSGID ${this.messages.indexOf(message) + 5_000}`);
    if (upper.includes("X-GM-THRID")) parts.push(`X-GM-THRID ${message.thread}`);
    if (upper.includes("FLAGS")) parts.push("FLAGS ()");
    if (upper.includes("INTERNALDATE")) parts.push(`INTERNALDATE ${quoted("01-Dec-2026 09:00:00 +0000")}`);
    if (upper.includes("ENVELOPE")) {
      const parent = message.parents.at(-1);
      const inReplyTo = parent ? quoted(messageId(parent)) : "NIL";
      parts.push(
        `ENVELOPE (${quoted(message.date.toUTCString())} ${quoted(message.subject)} ${from} ${from} ${from} ${to} NIL NIL ${inReplyTo} ${quoted(messageId(message.name))})`,
      );
    }
    if (upper.includes("BODYSTRUCTURE"))
      parts.push(`BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "7BIT" ${Buffer.byteLength(body)} 1)`);
    const fields = /BODY\.PEEK\[HEADER\.FIELDS \(([^)]*)\)\]/i.exec(items)?.[1];
    if (fields) {
      const references = message.parents.map(messageId).join(" ");
      parts.push(
        `BODY[HEADER.FIELDS (${fields})] ${literal(references ? `References: ${references}\r\n\r\n` : "\r\n")}`,
      );
    }
    const source = `Content-Type: text/plain; charset=utf-8\r\n\r\n${body}`;
    if (upper.includes("RFC822.SIZE")) parts.push(`RFC822.SIZE ${Buffer.byteLength(source)}`);
    if (upper.includes("BODY.PEEK[]"))
      parts.push(`BODY[]${upper.includes("BODY.PEEK[]<") ? "<0>" : ""} ${literal(source)}`);
    const part = /BODY\.PEEK\[(1|TEXT)\]<(\d+)\.\d+>/i.exec(items);
    if (part) parts.push(`BODY[${part[1]}]<${part[2]}> ${literal(body)}`);
    return parts.join(" ");
  }

  #found(folder: string, criteria: string): GmailMessage[] {
    const thread = /X-GM-THRID (\d+)/i.exec(criteria)?.[1];
    if (thread) return this.#sorted(folder).filter((message) => message.thread === Number(thread));
    const headers = [...criteria.matchAll(/HEADER "?([\w-]+)"? "?(<[^>]+>)"?/gi)];
    if (headers.length > 0)
      return this.#sorted(folder).filter((message) =>
        headers.some(([, header = "", id = ""]) =>
          header.toLowerCase() === "message-id"
            ? messageId(message.name) === id
            : message.parents.some((parent) => messageId(parent) === id),
        ),
      );
    const word = /SUBJECT "?([^")]+?)"? (?:OR|FROM)/i.exec(criteria)?.[1]?.toLowerCase();
    return this.#sorted(folder).filter((message) => !word || message.subject.toLowerCase().includes(word));
  }

  #move(folder: string, set: string, target: string): string {
    const moved = this.#matching(folder, set, true);
    const from = moved.map((message) => message.places.get(folder));
    const to = moved.map((message) => {
      if (target === TRASH) message.places.clear();
      if (folder !== ALL_MAIL) message.places.delete(folder);
      const uid = message.places.get(target) ?? this.#nextUid++;
      message.places.set(target, uid);
      return uid;
    });
    return moved.length > 0 ? `* OK [COPYUID 7 ${from.join(",")} ${to.join(",")}] moved` : "* OK nothing moved";
  }

  accept(socket: TLSSocket): void {
    let folder = "INBOX";
    let idleTag: string | null = null;
    let pending = "";
    const reply = (text: string) => socket.write(`${text}\r\n`);
    const run = (line: string) => {
      if (idleTag) {
        if (line.trim().toUpperCase() === "DONE") reply(`${idleTag} OK done`);
        idleTag = null;
        return;
      }
      const [tag = "*", verb = "", ...rest] = line.split(" ");
      const command = verb.toUpperCase() === "UID" ? `UID ${rest.shift()?.toUpperCase()}` : verb.toUpperCase();
      const args = rest.join(" ");
      if (/X-GM-THRID/i.test(line)) this.gmailCommands.push(line.slice(tag.length + 1));
      if (command === "CAPABILITY") reply("* CAPABILITY IMAP4rev1 IDLE UIDPLUS MOVE SPECIAL-USE X-GM-EXT-1");
      if (command === "LIST")
        for (const entry of args.endsWith('""') ? [] : FOLDERS)
          reply(`* LIST (${entry.flags}) "/" ${quoted(entry.path)}`);
      if (command === "STATUS") {
        const path = /^"?([^"]+?)"? \(/.exec(args)?.[1] ?? "";
        const total = this.#sorted(path).length;
        reply(`* STATUS ${quoted(path)} (MESSAGES ${total} UNSEEN 0 UIDNEXT ${this.#nextUid} UIDVALIDITY 7)`);
      }
      if (command === "SELECT" || command === "EXAMINE") {
        folder = /^"?([^"]+)"?/.exec(args)?.[1] ?? "INBOX";
        reply("* FLAGS (\\Seen \\Flagged)");
        reply(`* ${this.#sorted(folder).length} EXISTS`);
        reply("* OK [UIDVALIDITY 7] valid");
        reply(`* OK [UIDNEXT ${this.#nextUid}] next`);
      }
      if (command === "IDLE") {
        idleTag = tag;
        reply("+ idling");
        return;
      }
      if (command === "UID SEARCH" || command === "SEARCH") {
        if (this.refuseThreadSearch && /X-GM-THRID/i.test(args)) return reply(`${tag} NO search failed`);
        reply(
          `* SEARCH ${this.#found(folder, args)
            .map((message) => message.places.get(folder))
            .join(" ")}`.trimEnd(),
        );
      }
      if (command === "UID FETCH" || command === "FETCH") {
        const sorted = this.#sorted(folder);
        const items = rest.slice(1).join(" ");
        for (const message of this.#matching(folder, rest[0] ?? "", command === "UID FETCH"))
          reply(`* ${sorted.indexOf(message) + 1} FETCH (${this.#fetched(message, folder, items)})`);
      }
      if (command === "UID MOVE") {
        const target = /^\S+ "?([^"]+)"?/.exec(args)?.[1] ?? "";
        if (this.movesLeft-- <= 0) return reply(`${tag} NO move failed`);
        const before = this.#sorted(folder);
        reply(this.#move(folder, rest[0] ?? "", target));
        this.afterMove();
        const gone = before.flatMap((message, index) => (message.places.has(folder) ? [] : [index + 1]));
        for (const sequence of gone.reverse()) reply(`* ${sequence} EXPUNGE`);
      }
      reply(`${tag} OK done`);
      if (command === "LOGOUT") socket.end();
    };
    socket.on("error", () => undefined);
    socket.on("data", (data) => {
      pending += data.toString("latin1");
      for (let end = pending.indexOf("\r\n"); end !== -1; end = pending.indexOf("\r\n")) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        run(line);
      }
    });
    reply("* OK [CAPABILITY IMAP4rev1 IDLE UIDPLUS MOVE SPECIAL-USE X-GM-EXT-1] ready");
  }
}

function acceptSmtp(socket: TLSSocket): void {
  socket.on("error", () => undefined);
  socket.on("data", (data) => {
    const line = data.toString();
    if (/^EHLO/i.test(line)) socket.write("250-test\r\n250 AUTH PLAIN LOGIN\r\n");
    else if (/^AUTH/i.test(line)) socket.write("235 ok\r\n");
    else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
    else socket.write("250 ok\r\n");
  });
  socket.write("220 test ESMTP\r\n");
}

const directory = await mkdtemp(join(tmpdir(), "openbot-gmail-archive-e2e-"));
const keyPath = join(directory, "key.pem");
const certPath = join(directory, "cert.pem");
execFileSync(
  "openssl",
  ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyPath, "-out", certPath, "-days", "1"].concat([
    "-subj",
    "/CN=127.0.0.1",
  ]),
  { stdio: "ignore" },
);
const tls = { key: readFileSync(keyPath), cert: readFileSync(certPath) };

function listen(accept: (socket: TLSSocket) => void): Promise<{ server: Server; port: number }> {
  const server = createServer(tls, accept);
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      done({ server, port: typeof address === "object" && address ? address.port : 0 });
    }),
  );
}

const foundSchema = z.object({
  threads: z.array(
    z.object({ id: z.string(), from: z.string(), subject: z.string(), messages: z.number().optional() }),
  ),
});

const answerSchema = z.strictObject({
  done: z.number(),
  failed: z.array(z.strictObject({ id: z.string(), error: z.string() })).optional(),
  conversations: z
    .array(
      z.strictObject({
        id: z.string(),
        alsoArchived: z.number().optional(),
        otherIds: z.array(z.string()).optional(),
        leftInInbox: z.number().optional(),
      }),
    )
    .optional(),
  unverified: z.array(z.string()).optional(),
  note: z.string().optional(),
});

type FoundThreads = z.infer<typeof foundSchema>["threads"];
type UpdateAnswer = z.infer<typeof answerSchema>;

interface FindArgs {
  query?: string;
  folder?: string;
}

interface UpdateArgs {
  ids: string[];
  action: "archive" | "trash" | "move";
  folder?: string;
}

type MailboxCase = (
  gmail: GmailServer,
  find: (args?: FindArgs) => Promise<FoundThreads>,
  update: (args: UpdateArgs) => Promise<UpdateAnswer>,
  read: (id: string) => Promise<string>,
) => Promise<void>;

interface CaseReport {
  answers: UpdateAnswer[];
  folders: Record<string, string[]>;
  gmailCommands: string[];
}

async function runCase(run: MailboxCase): Promise<CaseReport> {
  const gmail = new GmailServer();
  const answers: UpdateAnswer[] = [];
  const imap = await listen((socket) => gmail.accept(socket));
  const smtp = await listen(acceptSmtp);
  const state = await mkdtemp(join(directory, "state-"));
  const service = createEmailService({
    directory: state,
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
  });
  const tools = new AgentEmailTools(() => service);
  const call = async (tool: string, args: FindArgs | UpdateArgs | { ids: string[] }): Promise<string> => {
    const answer = await Effect.runPromise(
      tools.handle(tool, args, {
        workspacePath: () => state,
        redact: (text) => text,
        agentId: "agent-1",
        turnId: "turn-1",
        requestedByAdministrator: () => true,
      }),
    );
    const text = answer.contentItems.map((item) => (item.type === "inputText" ? item.text : "")).join("");
    assert.ok(answer.success, text);
    return text;
  };
  try {
    await Effect.runPromise(service.setSettings({ enabled: true }));
    const added = await Effect.runPromise(
      service.addAccount({
        address: ADDRESS,
        name: "Me",
        username: ADDRESS,
        password: "e2e-mailbox-password",
        imap: { host: "127.0.0.1", port: imap.port, security: "tls" },
        smtp: { host: "127.0.0.1", port: smtp.port, security: "tls" },
      }),
    );
    assert.ok(added.ok, JSON.stringify(added));
    await run(
      gmail,
      async (args = {}) => foundSchema.parse(JSON.parse(await call("email_find", args))).threads,
      async (args) => {
        const updated = answerSchema.parse(JSON.parse(await call("email_update", args)));
        answers.push(updated);
        return updated;
      },
      (id) => call("email_read", { ids: [id] }),
    );
    return {
      answers,
      folders: Object.fromEntries(FOLDERS.map((folder) => [folder.path, gmail.inFolder(folder.path)])),
      gmailCommands: gmail.gmailCommands,
    };
  } finally {
    await service.dispose();
    imap.server.close();
    smtp.server.close();
  }
}

function twoReplies(gmail: GmailServer): void {
  gmail.deliver("bob", "bob@client.test", "Re: Offer", 1, ["my-offer"]);
  gmail.deliver("carol", "carol@client.test", "Re: Offer", 1, ["my-offer"]);
}

const idOf = (threads: FoundThreads, text: string): string => {
  const found = threads.find((thread) => `${thread.from} ${thread.subject}`.includes(text));
  assert.ok(found, `${text} is not in ${JSON.stringify(threads)}`);
  return found.id;
};

const CASES: Record<string, MailboxCase> = {
  "a conversation shows the email from the user that started it": async (gmail, find, _update, read) => {
    gmail.send("my-offer", "Offer", 1);
    gmail.send("my-lunch", "Lunch", 2);
    gmail.deliver("bob", "bob@client.test", "Re: Offer", 1, ["my-offer"]);
    const text = await read(idOf(await find(), "bob@"));
    assert.ok(text.includes("Text of my-offer."), text);
    assert.ok(text.includes("Text of bob."), text);
    assert.ok(!text.includes("Text of my-lunch."), text);
  },
  "archive moves the messages of the conversation that the search did not match": async (gmail, find, update) => {
    gmail.deliver("first", "ann@client.test", "Topic", 1);
    gmail.deliver("second", "ann@client.test", "Re: Topic", 1, ["first"]);
    gmail.deliver("third", "ann@client.test", "Re: Topic invoice", 1, ["first", "second"]);
    gmail.deliver("other", "ann@client.test", "Lunch", 2);
    const id = idOf(await find({ query: "invoice" }), "invoice");
    const answer = await update({ ids: [id], action: "archive" });
    assert.deepEqual(answer, { done: 1, conversations: [{ id, alsoArchived: 2 }] });
    assert.deepEqual(gmail.inFolder("INBOX"), ["other"]);
    assert.deepEqual(await update({ ids: [id], action: "archive" }), { done: 1 });
  },
  "archive leaves a reply of another person and says so": async (gmail, find, update) => {
    twoReplies(gmail);
    const threads = await find();
    assert.equal(threads.length, 2);
    const id = idOf(threads, "bob@");
    const answer = await update({ ids: [id], action: "archive" });
    assert.deepEqual(answer.conversations, [{ id, leftInInbox: 1 }]);
    assert.match(String(answer.note), /leftInInbox/u);
    assert.deepEqual(gmail.inFolder("INBOX"), ["carol"]);
  },
  "archive of both replies in one call reports nothing left": async (gmail, find, update) => {
    twoReplies(gmail);
    const answer = await update({ ids: (await find()).map((thread) => thread.id), action: "archive" });
    assert.deepEqual(answer, { done: 2 });
    assert.deepEqual(gmail.inFolder("INBOX"), []);
  },
  "trash moves only the listed email of two with the same subject": async (gmail, find, update) => {
    gmail.deliver("november", "billing@shop.test", "Your invoice", 1);
    gmail.deliver("december", "billing@shop.test", "Your invoice", 1);
    const threads = await find();
    assert.equal(threads.length, 2);
    const oldest = threads.at(-1)?.id ?? "";
    const answer = await update({ ids: [oldest], action: "trash" });
    assert.deepEqual(answer, { done: 1 });
    assert.deepEqual([gmail.inFolder("INBOX"), gmail.inFolder(TRASH)], [["december"], ["november"]]);
  },
  "a later action on one id keeps the earlier action on another id": async (gmail, find, update) => {
    twoReplies(gmail);
    const threads = await find();
    await update({ ids: [idOf(threads, "bob@")], action: "move", folder: "Receipts" });
    await update({ ids: [idOf(threads, "carol@")], action: "trash" });
    assert.deepEqual([gmail.inFolder("Receipts"), gmail.inFolder(TRASH)], [["bob"], ["carol"]]);
  },
  "archive of an id found in All Mail clears the Inbox": async (gmail, find, update) => {
    gmail.deliver("first", "ann@client.test", "Topic", 1);
    gmail.deliver("second", "ann@client.test", "Re: Topic invoice", 1, ["first"]);
    gmail.deliver("other", "ann@client.test", "Lunch", 2);
    const id = idOf(await find({ folder: "all", query: "invoice" }), "invoice");
    const answer = await update({ ids: [id], action: "archive" });
    assert.deepEqual(answer, { done: 1, conversations: [{ id, alsoArchived: 1 }] });
    assert.deepEqual(gmail.inFolder("INBOX"), ["other"]);
  },
  "archive of an id found under a label clears the Inbox": async (gmail, find, update) => {
    gmail.label(gmail.deliver("first", "ann@client.test", "Topic", 1), "Receipts");
    gmail.deliver("second", "ann@client.test", "Re: Topic", 1, ["first"]);
    const id = idOf(await find({ folder: "Receipts" }), "Topic");
    const answer = await update({ ids: [id], action: "archive" });
    assert.deepEqual(answer, { done: 1, conversations: [{ id, alsoArchived: 1 }] });
    assert.deepEqual(gmail.inFolder("INBOX"), []);
  },
  "archive of one email under a label keeps the label on the others": async (gmail, find, update) => {
    gmail.label(gmail.deliver("first", "ann@client.test", "Topic", 1), "Receipts");
    gmail.label(gmail.deliver("second", "ann@client.test", "Re: Topic invoice", 1, ["first"]), "Receipts");
    const id = idOf(await find({ folder: "Receipts", query: "invoice" }), "invoice");
    const answer = await update({ ids: [id], action: "archive" });
    assert.deepEqual(answer, { done: 1, conversations: [{ id, alsoArchived: 1 }] });
    assert.deepEqual([gmail.inFolder("INBOX"), gmail.inFolder("Receipts")], [[], ["first"]]);
  },
  "archive again takes a later reply out of the Inbox": async (gmail, find, update) => {
    gmail.deliver("first", "ann@client.test", "Topic", 1);
    const id = idOf(await find(), "Topic");
    assert.deepEqual(await update({ ids: [id], action: "archive" }), { done: 1 });
    gmail.deliver("later", "ann@client.test", "Re: Topic", 1, ["first"]);
    const answer = await update({ ids: [id], action: "archive" });
    assert.deepEqual(answer, { done: 1, conversations: [{ id, alsoArchived: 1 }] });
    assert.deepEqual(gmail.inFolder("INBOX"), []);
  },
  "archive fails when the listed email is not there now": async (gmail, find, update) => {
    gmail.deliver("first", "ann@client.test", "Topic", 1);
    const second = gmail.deliver("second", "ann@client.test", "Re: Topic invoice", 1, ["first"]);
    const id = idOf(await find({ query: "invoice" }), "invoice");
    gmail.removeFrom(second, "INBOX");
    const answer = await update({ ids: [id], action: "archive" });
    assert.equal(answer.done, 0);
    assert.deepEqual(
      answer.failed?.map((entry) => entry.id),
      [id],
    );
    assert.deepEqual(gmail.inFolder("INBOX"), ["first"]);
  },
  "archive with one listed email gone fails and moves no email that was not listed": async (gmail, find, update) => {
    gmail.deliver("first", "ann@client.test", "Topic", 1);
    const second = gmail.deliver("second", "ann@client.test", "Re: Topic invoice", 1, ["first"]);
    gmail.deliver("third", "ann@client.test", "Re: Topic invoice", 1, ["first", "second"]);
    const id = idOf(await find({ query: "invoice" }), "invoice");
    gmail.removeFrom(second, "INBOX");
    const answer = await update({ ids: [id], action: "archive" });
    assert.deepEqual([answer.done, answer.failed?.length, answer.conversations], [0, 1, undefined]);
    assert.deepEqual(gmail.inFolder("INBOX"), ["first"]);
  },
  "archive that stops after the listed email counts only the emails that moved": async (gmail, find, update) => {
    gmail.deliver("first", "ann@client.test", "Topic", 1);
    gmail.deliver("second", "ann@client.test", "Re: Topic invoice", 1, ["first"]);
    const id = idOf(await find({ query: "invoice" }), "invoice");
    gmail.movesLeft = 1;
    const answer = await update({ ids: [id], action: "archive" });
    assert.deepEqual([answer.done, answer.failed?.length, answer.conversations], [0, 1, undefined]);
    assert.deepEqual(gmail.inFolder("INBOX"), ["first"]);
    gmail.movesLeft = 1;
    const again = await update({ ids: [id], action: "archive" });
    assert.deepEqual(again, { done: 1, conversations: [{ id, alsoArchived: 1 }] });
    assert.deepEqual(gmail.inFolder("INBOX"), []);
  },
  "archive succeeds when another app archives an unlisted email at the same time": async (gmail, find, update) => {
    const first = gmail.deliver("first", "ann@client.test", "Topic", 1);
    gmail.deliver("second", "ann@client.test", "Re: Topic", 1, ["first"]);
    gmail.deliver("third", "ann@client.test", "Re: Topic invoice", 1, ["first", "second"]);
    const id = idOf(await find({ query: "invoice" }), "invoice");
    gmail.afterMove = () => gmail.removeFrom(first, "INBOX");
    const answer = await update({ ids: [id], action: "archive" });
    assert.deepEqual(answer, { done: 1, conversations: [{ id, alsoArchived: 2 }] });
    assert.deepEqual(gmail.inFolder("INBOX"), []);
  },
  "a failed conversation search archives the listed email and says so": async (gmail, find, update) => {
    gmail.deliver("first", "ann@client.test", "Topic", 1);
    gmail.deliver("second", "ann@client.test", "Re: Topic invoice", 1, ["first"]);
    const id = idOf(await find({ query: "invoice" }), "invoice");
    gmail.refuseThreadSearch = true;
    const answer = await update({ ids: [id], action: "archive" });
    assert.deepEqual(answer.unverified, [id]);
    assert.deepEqual(gmail.inFolder("INBOX"), ["first"]);
  },
};

const steps = await Promise.all(
  Object.entries(CASES).map(async ([name, run]) => {
    try {
      return { name, passed: true, detail: await runCase(run) };
    } catch (error) {
      return { name, passed: false, error: error instanceof Error ? (error.stack ?? error.message) : String(error) };
    }
  }),
);
await rm(directory, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const passed = steps.every((step) => step.passed);
writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed, steps }, null, 2)}\n`);
for (const step of steps)
  process.stdout.write(`${step.passed ? "pass" : "FAIL"} ${step.name}${step.error ? `\n${step.error}` : ""}\n`);
process.exit(passed ? 0 : 1);
