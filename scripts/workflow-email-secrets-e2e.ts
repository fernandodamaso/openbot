import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type Server, type TLSSocket } from "node:tls";
import type { WorkflowNode, WorkflowRunDetail } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { redactPostText } from "@openbot/logging";
import { Effect } from "effect";
import PostalMime from "postal-mime";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { WorkflowGitHubStore } from "../src/backend/workflows/workflow-github-store";
import { WorkflowRunStore } from "../src/backend/workflows/workflow-run-store";
import { WorkflowStore } from "../src/backend/workflows/workflow-store";
import { workflowScheduleDueAt } from "../src/backend/workflows/workflow-triggers";
import { createWorkflows } from "../src/backend/workflows/workflows";
import { createEmailService } from "../src/main/email/email-service";
import { sendWorkflowEmail } from "../src/main/email/email-workflow-send";
import { VaultService } from "../src/main/vault-service";
import { VaultStore } from "../src/main/vault-store";
import { type E2eStep, makeStep } from "./e2e-report";
import { ended, newestRun, node, stepOf, workflowWith } from "./workflow-e2e-support";

const OUT = resolve(import.meta.dirname, "../.openbot-build/workflow-email-secrets-e2e");
const MAILBOX = "support@northwind.test";
const CLIENT = "ada@fieldnotes.test";
const PASSWORD = "Garden-Gate-42";
const OTHER_PASSWORD = "Harbour_Light_7";
const PIN = "1299";
const WORD = "Sunshine";
const KEY = "sk-abcdefghijklmnop1234";

const cipher = {
  canPersist: () => true,
  encrypt: (value: string) => Buffer.from(value, "utf8").reverse(),
  decrypt: (value: Buffer) => Buffer.from(value).reverse().toString("utf8"),
};

interface Letter {
  to: string[];
  subject: string;
  text: string;
}

const sent: Letter[] = [];
const drafts: Letter[] = [];
const wire: string[] = [];
const mail = { refusesDrafts: false };

async function letterOf(raw: string): Promise<Letter> {
  wire.push(raw);
  const parsed = await PostalMime.parse(raw);
  return {
    to: (parsed.to ?? []).map((person) => person.address ?? ""),
    subject: parsed.subject ?? "",
    text: (parsed.text ?? "").trim(),
  };
}

function serveSmtp(socket: TLSSocket): void {
  let buffer = "";
  let message: string[] | null = null;
  const write = (line: string) => socket.write(`${line}\r\n`);
  const answer = async (line: string) => {
    if (message) {
      if (line !== ".") return void message.push(line);
      sent.push(await letterOf(message.join("\r\n")));
      message = null;
      return write("250 2.0.0 queued");
    }
    const command = line.toUpperCase();
    if (command.startsWith("EHLO")) return socket.write("250-127.0.0.1\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n");
    if (command.startsWith("AUTH")) return write("235 2.7.0 accepted");
    if (command === "QUIT") return socket.end("221 bye\r\n");
    if (command !== "DATA") return write("250 ok");
    message = [];
    return write("354 go");
  };
  write("220 127.0.0.1 ESMTP");
  socket.on("error", () => undefined);
  let queue = Promise.resolve<unknown>(undefined);
  socket.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    for (let end = buffer.indexOf("\r\n"); end >= 0; end = buffer.indexOf("\r\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      queue = queue.then(() => answer(line));
    }
  });
}

function serveImap(socket: TLSSocket): void {
  let buffer = Buffer.alloc(0);
  let appending: { tag: string; folder: string; bytes: number } | null = null;
  let idle: string | null = null;
  const write = (line: string) => socket.write(`${line}\r\n`);
  const answer = (line: string) => {
    if (idle !== null) {
      write(`${idle} OK idle done`);
      idle = null;
      return;
    }
    const [tag = "", ...words] = line.split(" ");
    const command = (words[0]?.toUpperCase() === "UID" ? words[1] : words[0])?.toUpperCase();
    const folder = (words[1] ?? "").replaceAll('"', "");
    if (command === "APPEND") {
      if (mail.refusesDrafts && folder === "Drafts") return write(`${tag} NO [OVERQUOTA] full`);
      appending = { tag, folder, bytes: Number(/\{(\d+)\+?\}$/u.exec(line)?.[1] ?? 0) };
      return line.endsWith("+}") ? undefined : write("+ go");
    }
    if (command === "IDLE") {
      idle = tag;
      return write("+ idling");
    }
    if (command === "CAPABILITY") write("* CAPABILITY IMAP4rev1 AUTH=PLAIN UIDPLUS IDLE SPECIAL-USE");
    if (command === "LIST" && line.includes('"" ""')) write('* LIST (\\Noselect) "/" ""');
    else if (command === "LIST")
      for (const [name, flag] of [
        ["INBOX", ""],
        ["Drafts", " \\Drafts"],
        ["Sent", " \\Sent"],
      ])
        write(`* LIST (\\HasNoChildren${flag}) "/" "${name}"`);
    if (command === "STATUS") write(`* STATUS "${folder}" (MESSAGES 0 UNSEEN 0 UIDNEXT 1 UIDVALIDITY 1)`);
    if (command === "SEARCH") write("* SEARCH");
    if (command === "SELECT" || command === "EXAMINE") {
      write("* FLAGS (\\Seen \\Answered \\Flagged \\Deleted \\Draft)");
      write("* 0 EXISTS");
      write("* OK [UIDVALIDITY 1] valid");
      write("* OK [UIDNEXT 1] next");
      return write(`${tag} OK [READ-WRITE] open`);
    }
    if (command === "LOGOUT") write("* BYE");
    write(`${tag} OK done`);
    if (command === "LOGOUT") socket.end();
  };
  write("* OK ready");
  socket.on("error", () => undefined);
  let queue = Promise.resolve<unknown>(undefined);
  const saved = async (tag: string, folder: string, raw: string) => {
    const letter = await letterOf(raw);
    if (folder === "Drafts") drafts.push(letter);
    write(`${tag} OK [APPENDUID 1 ${wire.length}] saved`);
  };
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      if (appending) {
        if (buffer.length < appending.bytes + 2) return;
        const { tag, folder, bytes } = appending;
        const raw = buffer.subarray(0, bytes).toString("utf8");
        buffer = buffer.subarray(bytes + 2);
        appending = null;
        queue = queue.then(() => saved(tag, folder, raw));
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

const directory = await mkdtemp(join(tmpdir(), "openbot-workflow-email-secrets-"));
const keyPath = join(directory, "key.pem");
const certPath = join(directory, "cert.pem");
execFileSync(
  "openssl",
  `req -x509 -newkey rsa:2048 -nodes -keyout ${keyPath} -out ${certPath} -days 1 -subj /CN=127.0.0.1`.split(" "),
  { stdio: "ignore" },
);
const credentials = { key: readFileSync(keyPath), cert: readFileSync(certPath) };
const listen = (serve: (socket: TLSSocket) => void) =>
  new Promise<Server>((ready) => {
    const server = createServer(credentials, serve);
    server.listen(0, "127.0.0.1", () => ready(server));
  });
const endpoint = (server: Server) => {
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return { host: "127.0.0.1", port: address.port, security: "tls" as const };
};
const imap = await listen(serveImap);
const smtp = await listen(serveSmtp);

const vault = new VaultService({
  store: new VaultStore(join(directory, "vault.json"), cipher),
  canPersist: cipher.canPersist,
});
const email = createEmailService({
  directory,
  cipher,
  onChanged: () => undefined,
  onTemplatesChanged: () => undefined,
  onSyncChanged: () => undefined,
  generateText: () => Effect.succeed(""),
  drafts: { read: () => Effect.succeed(null), discard: () => Effect.void },
});
const database = new OpenBotDatabase(directory);
await Effect.runPromise(database.initialize());
const model = { answer: "" };
const workflows = await Effect.runPromise(
  createWorkflows({
    store: new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") }),
    runs: new WorkflowRunStore({ database }),
    github: new WorkflowGitHubStore({ database }),
    githubApp: () => null,
    delivery: () => null,
    turnAnswer: () => null,
    sendHandoff: () => Effect.fail({ cause: new Error("No agent step runs in this test.") }),
    stopDelivery: () => Effect.void,
    generateText: () => Effect.sync(() => model.answer),
    notify: () => undefined,
    connectionOn: () => false,
    post: () => Effect.succeed({ failure: "refused" as const }),
    emailSend: (accountId, send) => sendWorkflowEmail(email, accountId, send),
    changed: () => undefined,
    rearm: () => undefined,
    timezone: () => "UTC",
  }),
);

const steps: E2eStep[] = [];
const step = makeStep(steps, { deadlineMs: 20_000 });
let uid = 100;
let failure: unknown = null;

async function saveLogin(password: string): Promise<void> {
  await runCauseEffect(
    vault.save({ kind: "login", id: null, website: "https://example.com", username: password, notes: "", password }),
  );
}

async function outputWorkflow(accountId: string, title: string, fields: WorkflowNode["fields"]): Promise<string> {
  const trigger = node("trigger", "trigger", 0, { trigger: "email", connectionId: accountId, text: title });
  const output = node("mail", "output", 600, { target: "email", connectionId: "trigger", ...fields });
  return workflowWith(workflows, title, {
    nodes: [trigger, node("answer", "llm", 300, { text: "Answer the email." }), output],
    edges: [
      { id: "to-answer", from: "trigger", to: "answer", type: "text" },
      { id: "to-mail", from: fields.message ? "trigger" : "answer", to: "mail", type: "text" },
    ],
    strokes: [],
  });
}

interface Outcome {
  run: WorkflowRunDetail;
  sent: Letter[];
  drafts: Letter[];
}

try {
  await runCauseEffect(vault.load());
  for (const password of [PASSWORD, OTHER_PASSWORD, PIN, WORD]) await saveLogin(password);
  const server = { imap: endpoint(imap), smtp: endpoint(smtp) };
  const added = await Effect.runPromise(
    email.addAccount({ address: MAILBOX, name: "Support", username: MAILBOX, password: "mailbox-pass-77", ...server }),
  );
  assert.ok(added.ok, JSON.stringify(added));
  const accountId = added.account.id;

  const receive = async (
    workflowId: string,
    title: string,
    answer: string,
    incoming: { subject: string; text: string; name?: string; messageId?: string } = {
      subject: "",
      text: "Hello, where is it?",
    },
  ): Promise<Outcome> => {
    uid += 1;
    const before = (await runCauseEffect(workflows.runs({ workflowId, limit: 1 }))).runs[0]?.run.id;
    const earlier = { sent: sent.length, drafts: drafts.length };
    model.answer = answer;
    const started = await runCauseEffect(
      workflows.receiveEmail(
        {
          accountId,
          folderPath: "INBOX",
          uid,
          messageId: incoming.messageId ?? `<m-${uid}@fieldnotes.test>`,
          from: { name: incoming.name ?? "Ada", address: CLIENT },
          subject: `${title}${incoming.subject}`,
          at: new Date().toISOString(),
          files: false,
          automatic: null,
        },
        { ref: { folderPath: "INBOX", uid }, text: incoming.text, truncated: false },
      ),
    );
    assert.equal(started, "started");
    const run = await newestRun(workflows, workflowId, (run) => run.run.id !== before && ended(run), 10_000);
    return { run, sent: sent.slice(earlier.sent), drafts: drafts.slice(earlier.drafts) };
  };
  const held = ({ run, sent, drafts }: Outcome, subject: string, text: string) => {
    assert.equal(stepOf(run, "mail")?.status, "failed");
    assert.equal(stepOf(run, "mail")?.error, sourceText("error.workflow.emailSecretDraft"));
    assert.deepEqual(sent, []);
    assert.deepEqual(drafts, [{ to: [CLIENT], subject, text }]);
    return drafts;
  };
  const delivered = ({ run, sent, drafts }: Outcome, subject: string, text: string) => {
    assert.equal(stepOf(run, "mail")?.status, "done", stepOf(run, "mail")?.error ?? "");
    assert.deepEqual(drafts, []);
    assert.deepEqual(sent, [{ to: [CLIENT], subject, text }]);
    return sent;
  };

  const reply = await outputWorkflow(accountId, "Order", { action: "reply", mode: "send" });
  await step("a reply with no secret goes out as it is", async () =>
    delivered(await receive(reply, "Order", "It ships today."), "Re: Order", "It ships today."),
  );

  await step("a login password that OpenBot never filled holds the reply and saves a draft without it", async () => {
    const text = `Hello Ada,\nuse ${PASSWORD} to sign in.`;
    assert.equal(redactPostText(text), text);
    return held(await receive(reply, "Order", text), "Re: Order", "Hello Ada,\nuse [redacted] to sign in.");
  });

  await step("a known key format holds the reply", async () =>
    held(await receive(reply, "Order", `The key is ${KEY}`), "Re: Order", "The key is [redacted]"),
  );

  await step("a price, a year or a word that equals a saved password does not change or hold the reply", async () => {
    const text = `It costs ${PIN}. ${WORD} is on its way.`;
    return delivered(await receive(reply, "Order", text), "Re: Order", text);
  });

  await step("the same number and word next to a label hold the reply", async () =>
    held(
      await receive(reply, "Order", `The PIN is ${PIN}.\nThe password is ${WORD}.`),
      "Re: Order",
      "The PIN is [redacted].\nThe password is [redacted].",
    ),
  );

  await step("a value that the sender wrote goes back to the sender, so mail cannot test a guess", async () => {
    const guess = { subject: ` ${PASSWORD}`, text: `Is the password ${PASSWORD} or ${WORD}?` };
    const text = `You wrote: Is the password ${PASSWORD} or ${WORD}?`;
    return delivered(await receive(reply, "Order", text, guess), `Re: Order ${PASSWORD}`, text);
  });

  await step("a guess in the sender name or the message ID goes back to the sender too", async () => {
    const greet = await outputWorkflow(accountId, "Greet", {
      action: "reply",
      message: "Hi {{from_name}}, we got {{message_id}}.",
      mode: "send",
    });
    const guess = { subject: "", text: "Hello", name: PASSWORD, messageId: `<${OTHER_PASSWORD}>` };
    const text = `Hi ${PASSWORD}, we got <${OTHER_PASSWORD}>.`;
    return delivered(await receive(greet, "Greet", "", guess), "Re: Greet", text);
  });

  await step("a new email to another person holds the value that the sender wrote", async () => {
    const forward = await outputWorkflow(accountId, "Forward", {
      action: "send",
      to: "team@northwind.test",
      title: "New: {{subject}}",
      message: "{{from_name}} wrote: {{text}}",
      mode: "send",
    });
    const guess = { subject: ` ${PASSWORD}`, text: PASSWORD };
    const outcome = await receive(forward, "Forward", "", guess);
    assert.equal(stepOf(outcome.run, "mail")?.error, sourceText("error.workflow.emailSecretDraft"));
    assert.deepEqual(outcome.sent, []);
    assert.deepEqual(outcome.drafts, [
      { to: ["team@northwind.test"], subject: "New: Forward [redacted]", text: "Ada wrote: [redacted]" },
    ]);
    return outcome.drafts;
  });

  await step("when the draft is refused too, nothing goes out and the error says so", async () => {
    mail.refusesDrafts = true;
    const outcome = await receive(reply, "Order", `Use ${PASSWORD}`);
    mail.refusesDrafts = false;
    assert.equal(stepOf(outcome.run, "mail")?.error, sourceText("error.workflow.emailSecretNoDraft"));
    assert.deepEqual([outcome.sent, outcome.drafts], [[], []]);
    return stepOf(outcome.run, "mail")?.error;
  });

  await step("draft mode saves the draft with the mask of the agent drafts and does not fail", async () => {
    const draft = await outputWorkflow(accountId, "Brief", { action: "reply", mode: "draft" });
    const outcome = await receive(draft, "Brief", `The key is ${KEY}`);
    assert.equal(stepOf(outcome.run, "mail")?.status, "done");
    assert.deepEqual(outcome.sent, []);
    assert.deepEqual(outcome.drafts, [{ to: [CLIENT], subject: "Re: Brief", text: "The key is [redacted]" }]);
    return outcome.drafts;
  });

  await step("no held secret is on the wire", async () => {
    const allowed = wire.filter((raw) => raw.includes(PASSWORD));
    assert.equal(allowed.length, sent.filter(({ text }) => text.includes(PASSWORD)).length);
    assert.ok(wire.every((raw) => !raw.includes(KEY)));
    return { letters: wire.length };
  });
} catch (error) {
  failure = error;
} finally {
  await Effect.runPromise(workflows.close());
  await email.dispose();
  database.close();
  imap.close();
  smtp.close();
  await rm(directory, { recursive: true, force: true });
}

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed: failure === null, steps }, null, 2)}\n`);
process.stdout.write(`workflow-email-secrets-e2e: ${steps.length} steps, ${failure === null ? "passed" : "failed"}\n`);
if (failure !== null) process.stderr.write(`${failure instanceof Error ? failure.stack : String(failure)}\n`);
process.exit(failure === null ? 0 : 1);
