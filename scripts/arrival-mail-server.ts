import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer, type Server, type TLSSocket } from "node:tls";

interface ServerMail {
  uid: number;
  subject: string;
  from: string;
  date: string;
}

interface Session {
  socket: TLSSocket;
  selected: boolean;
  idleTag: string | null;
}

export class ArrivalMailServer {
  readonly searches: string[] = [];
  readonly moved: string[] = [];
  readonly hiddenFromSearch = new Set<number>();
  readonly hiddenFromFetch = new Set<number>();
  refuseSearch = false;
  sendUidNext = true;
  refuseLastUid = false;
  validity = 7;
  #mail: ServerMail[] = [];
  #nextUid = 1;
  readonly #sessions = new Set<Session>();
  #server: Server | null = null;

  add(subject: string, from = "ada@example.com"): number {
    const uid = this.#nextUid++;
    this.#mail.push({ uid, subject, from, date: new Date().toUTCString() });
    return uid;
  }

  signal(): void {
    for (const session of this.#sessions)
      if (session.selected) session.socket.write(`* ${this.#mail.length} EXISTS\r\n`);
  }

  remove(uid: number): void {
    const index = this.#mail.findIndex((mail) => mail.uid === uid);
    this.#mail.splice(index, 1);
    for (const session of this.#sessions) if (session.selected) session.socket.write(`* ${index + 1} EXPUNGE\r\n`);
  }

  async listen(directory: string): Promise<number> {
    const key = join(directory, "imap-key.pem");
    const cert = join(directory, "imap-cert.pem");
    execFileSync(
      "openssl",
      `req -x509 -newkey rsa:2048 -nodes -keyout ${key} -out ${cert} -days 1 -subj /CN=127.0.0.1`.split(" "),
      { stdio: "ignore" },
    );
    const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (socket) => this.#accept(socket));
    this.#server = server;
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("The mail server has no port.");
    return address.port;
  }

  close(): void {
    for (const session of this.#sessions) session.socket.destroy();
    this.#server?.close();
  }

  #accept(socket: TLSSocket): void {
    const session: Session = { socket, selected: false, idleTag: null };
    this.#sessions.add(session);
    let buffer = "";
    socket.write("* OK [CAPABILITY IMAP4rev1 IDLE UIDPLUS MOVE] ready\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (let end = buffer.indexOf("\r\n"); end >= 0; end = buffer.indexOf("\r\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        this.#command(session, line);
      }
    });
    socket.on("close", () => this.#sessions.delete(session));
    socket.on("error", () => undefined);
  }

  #matching(set: string): ServerMail[] {
    const highest = this.#mail.at(-1)?.uid ?? 0;
    const bound = (value: string) => (value === "*" ? highest : Number(value));
    const ranges = set.split(",").map((range) => range.split(":").map(bound));
    return this.#mail.filter(({ uid }) =>
      ranges.some((range) => uid >= Math.min(...range) && uid <= Math.max(...range)),
    );
  }

  #fetched(mail: ServerMail): string {
    const [user, host] = mail.from.split("@");
    const from = `((NIL NIL "${user}" "${host}"))`;
    const envelope = `("${mail.date}" "${mail.subject}" ${from} ${from} ${from} NIL NIL NIL NIL "<m-${mail.uid}@example.com>")`;
    const structure = '("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "7BIT" 5 1)';
    return `* ${this.#mail.indexOf(mail) + 1} FETCH (UID ${mail.uid} INTERNALDATE "${mail.date}" ENVELOPE ${envelope} BODYSTRUCTURE ${structure})`;
  }

  #command(session: Session, line: string): void {
    const reply = (text: string) => session.socket.write(`${text}\r\n`);
    if (session.idleTag) {
      if (line.toUpperCase() === "DONE") {
        reply(`${session.idleTag} OK done`);
        session.idleTag = null;
      }
      return;
    }
    const [tag = "*", verb = "", ...rest] = line.split(" ");
    const uidCommand = verb.toUpperCase() === "UID";
    const command = uidCommand ? `UID ${rest.shift()?.toUpperCase()}` : verb.toUpperCase();
    if (command === "IDLE") {
      session.idleTag = tag;
      reply("+ idling");
      return;
    }
    if (command === "UID SEARCH") {
      this.searches.push(rest.join(" "));
      if (this.refuseSearch) {
        reply(`${tag} NO search failed`);
        return;
      }
      const found = this.#matching(rest[1] ?? "1:*").filter(({ uid }) => !this.hiddenFromSearch.has(uid));
      reply(`* SEARCH${found.map(({ uid }) => ` ${uid}`).join("")}`);
    }
    if (command === "FETCH") {
      const last = this.#mail[Number(rest[0]) - 1];
      if (this.refuseLastUid) {
        this.refuseLastUid = false;
        reply(`${tag} NO fetch failed`);
        return;
      }
      if (last) reply(`* ${rest[0]} FETCH (UID ${last.uid})`);
    }
    if (command === "UID FETCH")
      for (const mail of this.#matching(rest[0] ?? ""))
        if (!this.hiddenFromFetch.has(mail.uid)) reply(this.#fetched(mail));
    if (command === "UID MOVE")
      for (const mail of this.#matching(rest[0] ?? "")) {
        this.moved.push(`${mail.subject} -> ${rest[1]?.replaceAll('"', "")}`);
        this.remove(mail.uid);
      }
    if (command === "LIST") reply('* LIST (\\HasNoChildren) "/" "INBOX"');
    if (command === "SELECT" || command === "EXAMINE") {
      session.selected = true;
      reply("* FLAGS (\\Seen)");
      reply(`* ${this.#mail.length} EXISTS`);
      reply(`* OK [UIDVALIDITY ${this.validity}] valid`);
      if (this.sendUidNext) reply(`* OK [UIDNEXT ${this.#nextUid}] next`);
    }
    if (command === "LOGOUT") reply("* BYE bye");
    reply(`${tag} OK done`);
    if (command === "LOGOUT") session.socket.end();
  }
}
