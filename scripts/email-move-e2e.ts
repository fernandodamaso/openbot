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
import { listFolders } from "../src/main/email/email-folders";
import { closeImap, connectImap, failureContext, imapSession } from "../src/main/email/email-imap";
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
  behavior = USUAL;
  #nextUid = 100;

  reset(folders: Partial<Record<FolderName, number[]>>, behavior: Partial<Behavior> = {}): void {
    this.commands.length = 0;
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
    const write = (line: string) => socket.write(`${line}\r\n`);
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
        for (const [index, uid] of view.entries()) if (wanted.has(uid)) write(`* ${index + 1} FETCH (UID ${uid})`);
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
  passed = true;
} finally {
  listener.close();
  await rm(scratch, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed, steps }, null, 2)}\n`);
  process.stdout.write(`report: ${join(OUT, "report.json")}\n`);
}
