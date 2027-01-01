import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { EmailErrorCode, WorkflowGraph, WorkflowNode } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Exit, Scope } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { EXTERNAL_EVENT_START } from "../src/backend/webhook-trigger";
import {
  type WorkflowEmailArrival,
  type WorkflowEmailMail,
  type WorkflowEmailSend,
  workflowEmailAddresses,
} from "../src/backend/workflows/email-matching";
import { WorkflowGitHubStore } from "../src/backend/workflows/workflow-github-store";
import { WorkflowRunStore } from "../src/backend/workflows/workflow-run-store";
import { WorkflowStore } from "../src/backend/workflows/workflow-store";
import { workflowScheduleDueAt } from "../src/backend/workflows/workflow-triggers";
import { createWorkflows, type WorkflowEmailFailure, type WorkflowsHandle } from "../src/backend/workflows/workflows";
import { receiveArrivals } from "../src/main/email/email-arrivals";
import { emailError } from "../src/main/email/email-errors";
import { EmailThrottle } from "../src/main/email/email-throttle";
import { EmailWatcher } from "../src/main/email/email-watcher";
import { ArrivalMailServer } from "./arrival-mail-server";
import { makeCheck } from "./e2e-report";
import { ended, newestRun, node, stepOf, workflowWith } from "./workflow-e2e-support";

const OUT = resolve(import.meta.dirname, "../.openbot-build/workflow-email-e2e");
const MAILBOX = "mailbox-support-e2e";
const OTHER_MAILBOX = "mailbox-billing-e2e";
const ANSWER_TEXT = "Your order ships today.";

interface Report {
  checks: string[];
  sends: { accountId: string; reply: boolean; to: string[]; subject: string; draft: boolean }[];
  passed: boolean;
  failure?: string;
}

const report: Report = { checks: [], sends: [], passed: false };
const sends: { accountId: string; send: WorkflowEmailSend }[] = [];
const check = makeCheck(report.checks);

let answer: "posted" | "hang" | "defect" | WorkflowEmailFailure = "posted";
let textDefect = false;

const graphOf = (trigger: WorkflowNode): WorkflowGraph => ({
  nodes: [
    trigger,
    node("answer", "llm", 300, { text: "Answer the email." }),
    node("reply", "output", 600, { target: "email", connectionId: "trigger", action: "reply", mode: "send" }),
    node("brief", "output", 600, {
      target: "email",
      connectionId: MAILBOX,
      action: "send",
      to: "team@example.com, Boss <boss@example.com>, {{from}}",
      title: "Order: {{subject}}",
      message: "{{from_name}} asked: {{text}}",
      mode: "draft",
    }),
    node("raw", "output", 300, { target: "email", connectionId: "trigger", action: "reply", mode: "send" }),
    node("nobody", "output", 600, { target: "email", connectionId: MAILBOX, action: "send", title: "Hi" }),
  ],
  edges: [
    { id: "to-answer", from: trigger.id, to: "answer", type: "text" },
    { id: "to-reply", from: "answer", to: "reply", type: "text" },
    { id: "to-brief", from: trigger.id, to: "brief", type: "text" },
    { id: "to-raw", from: trigger.id, to: "raw", type: "text" },
    { id: "to-nobody", from: "answer", to: "nobody", type: "text" },
  ],
  strokes: [],
});
const emailTrigger = node("trigger", "trigger", 0, {
  trigger: "email",
  connectionId: MAILBOX,
  folder: "INBOX",
  from: "@example.com",
  text: "order",
  files: "any",
});
const webhookTrigger = node("trigger", "trigger", 0, { trigger: "webhook" });
const githubTrigger = node("github", "trigger", 0, { trigger: "github", repository: "acme/app", event: "comment" });

let nextUid = 100;
const arrivalOf = (
  subject: string,
  options: {
    accountId?: string;
    folderPath?: string;
    from?: string;
    messageId?: string | null;
    automatic?: WorkflowEmailArrival["automatic"];
  } = {},
): [WorkflowEmailArrival, WorkflowEmailMail] => {
  nextUid += 1;
  const folderPath = options.folderPath ?? "INBOX";
  return [
    {
      accountId: options.accountId ?? MAILBOX,
      folderPath,
      uid: nextUid,
      messageId: options.messageId === undefined ? `<m-${nextUid}@example.com>` : options.messageId,
      from: { name: "Ada", address: options.from ?? "ada@example.com" },
      subject,
      at: new Date().toISOString(),
      files: false,
      automatic: options.automatic ?? null,
    },
    { ref: { folderPath, uid: nextUid }, text: `Hello, where is my ${subject}?`, truncated: false },
  ];
};

const directory = await mkdtemp(join(tmpdir(), "openbot-workflow-email-"));
const database = new OpenBotDatabase(directory);
let service: WorkflowsHandle | null = null;

async function open() {
  await Effect.runPromise(database.initialize());
  service = await Effect.runPromise(
    createWorkflows({
      store: new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") }),
      runs: new WorkflowRunStore({ database }),
      github: new WorkflowGitHubStore({ database }),
      githubApp: () => null,
      delivery: () => null,
      turnAnswer: () => null,
      sendHandoff: () => Effect.fail({ cause: new Error("No agent step runs in this test.") }),
      stopDelivery: () => Effect.void,
      generateText: () =>
        Effect.suspend(() =>
          textDefect ? Effect.die(new Error("The model step has a defect.")) : Effect.succeed(ANSWER_TEXT),
        ),
      notify: () => {},
      connectionOn: () => false,
      post: () => Effect.succeed({ failure: "refused" as const }),
      emailSend: (accountId, send) =>
        Effect.suspend(() => {
          sends.push({ accountId, send });
          report.sends.push({
            accountId,
            reply: send.reply !== null,
            to: send.to,
            subject: send.subject,
            draft: send.draft,
          });
          if (answer === "hang") return Effect.never;
          if (answer === "defect") return Effect.die(new Error("The email step has a defect."));
          return Effect.succeed(answer === "posted" ? { posted: true as const } : { failure: answer });
        }),
      changed: () => {},
      rearm: () => {},
      timezone: () => "UTC",
    }),
  );
  return service;
}

async function checkWatcher() {
  const mail = new ArrivalMailServer();
  const port = await mail.listen(directory);
  const server = { host: "127.0.0.1", port, security: "tls" as const };
  const access = {
    account: {
      id: MAILBOX,
      address: "support@example.com",
      name: "Support",
      hue: 210,
      username: "support@example.com",
      imap: server,
      smtp: server,
      providerId: null,
      savesSent: false,
      aliases: [],
      aliasesFound: true,
      catchAll: false,
    },
    password: "test",
  };
  const found: string[] = [];
  const states: (EmailErrorCode | null)[] = [];
  const watcher = new EmailWatcher({
    rules: () => [{ accountId: MAILBOX, address: "news@example.com", folderPath: "INBOX/News" }],
    domainRules: () => [],
    onMail: () => undefined,
    wantsArrivals: () => true,
    onArrived: (arrivals) => {
      found.push(...arrivals.map((arrival) => `${arrival.subject} in ${arrival.folderPath}`));
    },
    onState: (_accountId, error) => {
      states.push(error);
    },
    throttle: new EmailThrottle(() => undefined),
  });
  const until = async (ready: () => boolean) => {
    for (let tries = 0; tries < 200 && !ready(); tries += 1) await Effect.runPromise(Effect.sleep(50));
    await Effect.runPromise(Effect.sleep(100));
  };
  const nextSearch = async (act: () => void | Promise<void>) => {
    const before = mail.searches.length;
    await act();
    await until(() => mail.searches.length > before);
  };
  const connect = () => Effect.runPromise(watcher.restart([access]));
  const arrive = (subject: string) =>
    nextSearch(() => {
      mail.add(subject);
      mail.signal();
    });
  const foundOnly = (subjects: string[]) => found.splice(0).join() === subjects.join();
  try {
    mail.add("old");
    await nextSearch(connect);
    await arrive("one");
    check("the watcher reports a new email", foundOnly(["one in INBOX"]), { found });

    mail.hiddenFromFetch.add(mail.add("news", "news@example.com"));
    await arrive("two");
    check("an email that the mail server does not return holds no later email", foundOnly(["two in INBOX"]), { found });
    mail.hiddenFromFetch.clear();
    await arrive("three");
    check(
      "the watcher asks again for that email, and moves it by its sender rule",
      found.toSorted().join() === "news in INBOX/News,three in INBOX" && mail.moved.join() === "news -> INBOX/News",
      { found, moved: mail.moved },
    );
    found.length = 0;

    await Effect.runPromise(watcher.stop());
    const late = mail.add("late");
    mail.hiddenFromSearch.add(late);
    await nextSearch(connect);
    mail.hiddenFromSearch.clear();
    await arrive("four");
    check(
      "an email that the first search of a new connection does not show is found later",
      found.toSorted().join() === "four in INBOX,late in INBOX",
      { found, searches: mail.searches },
    );
    found.length = 0;

    mail.hiddenFromFetch.add(mail.add("kept"));
    await nextSearch(() => mail.signal());
    mail.refuseSearch = true;
    await arrive("five");
    mail.refuseSearch = false;
    mail.hiddenFromFetch.clear();
    await nextSearch(connect);
    check(
      "a refused search and a new connection keep the missing email",
      found.toSorted().join() === "five in INBOX,kept in INBOX",
      { found, searches: mail.searches },
    );
    found.length = 0;

    const deleted = mail.add("deleted");
    mail.hiddenFromFetch.add(deleted);
    await nextSearch(() => mail.signal());
    mail.remove(deleted);
    await arrive("six");
    await arrive("seven");
    check(
      "the watcher stops asking for a deleted email",
      foundOnly(["six in INBOX", "seven in INBOX"]) && !mail.searches.at(-1)?.includes(`${deleted},`),
      { found, searches: mail.searches },
    );

    mail.hiddenFromFetch.add(mail.add("stale"));
    await nextSearch(() => mail.signal());
    mail.hiddenFromFetch.clear();
    mail.validity += 1;
    await nextSearch(connect);
    await arrive("eight");
    check("a new inbox state forgets the missing email", foundOnly(["eight in INBOX"]), { found });

    mail.sendUidNext = false;
    mail.validity += 1;
    mail.moved.length = 0;
    await nextSearch(connect);
    await arrive("nine");
    mail.add("offer", "news@example.com");
    await nextSearch(() => mail.signal());
    await until(() => found.length > 1);
    check(
      "a mail server that does not send UIDNEXT gives only the new emails, and the sender rule moves its email",
      foundOnly(["nine in INBOX", "offer in INBOX/News"]) && mail.moved.join() === "offer -> INBOX/News",
      { found, moved: mail.moved, searches: mail.searches },
    );

    mail.validity += 1;
    mail.refuseLastUid = true;
    await connect();
    await until(() => states.at(-1) === "server");
    check("a refused request for the last email shows an error", states.at(-1) === "server", { states });
    await nextSearch(connect);
    await arrive("ten");
    check(
      "the next connection gives the new email and no old email",
      foundOnly(["ten in INBOX"]) && states.at(-1) === null,
      { found, states },
    );
  } finally {
    await Effect.runPromise(watcher.stop());
    mail.close();
  }
}

async function close() {
  if (service) await Effect.runPromise(service.close());
  service = null;
  database.close();
}

const receive = (workflows: WorkflowsHandle, [arrival, mail]: [WorkflowEmailArrival, WorkflowEmailMail]) =>
  runCauseEffect(workflows.receiveEmail(arrival, mail));

try {
  const workflows = await open();
  const support = await workflowWith(workflows, "Support", graphOf(emailTrigger));

  check(
    "the host watches only the mailboxes that a trigger names",
    workflows.wantsEmail(MAILBOX) && !workflows.wantsEmail(OTHER_MAILBOX),
  );
  const misses = {
    mailbox: arrivalOf("order 1", { accountId: OTHER_MAILBOX }),
    folder: arrivalOf("order 1", { folderPath: "Archive" }),
    sender: arrivalOf("order 1", { from: "eve@other.test" }),
    subject: arrivalOf("invoice 1"),
  };
  for (const [name, miss] of Object.entries(misses)) {
    check(`an email in another ${name} matches no trigger`, !workflows.matchesEmail(miss[0]));
    check(`an email in another ${name} starts no run`, (await receive(workflows, miss)) === "none");
  }

  const first = arrivalOf("Order 42");
  check("a matching email matches a trigger", workflows.matchesEmail(first[0]));
  check("a matching email starts a run", (await receive(workflows, first)) === "started");
  const firstRun = await newestRun(workflows, support, ended);
  check("the run's source is email", firstRun.run.source === "email", firstRun.run);

  const reply = sends.find(({ send }) => send.reply !== null);
  check(
    "the reply answers the email in its own mailbox, to its sender, with its subject",
    reply?.accountId === MAILBOX &&
      reply.send.reply?.ref.folderPath === "INBOX" &&
      reply.send.reply.ref.uid === first[1].ref.uid &&
      reply.send.to.join() === "ada@example.com" &&
      reply.send.subject === "Order 42" &&
      reply.send.text === ANSWER_TEXT &&
      !reply.send.draft,
    reply,
  );
  const brief = sends.find(({ send }) => send.reply === null);
  check(
    "a new email goes to each address in To, also a filled {{from}}, with the filled subject and message, as a draft",
    brief?.accountId === MAILBOX &&
      brief.send.to.join() === "team@example.com,boss@example.com,ada@example.com" &&
      brief.send.subject === "Order: Order 42" &&
      brief.send.text === "Ada asked: Hello, where is my Order 42?" &&
      brief.send.draft,
    brief,
  );
  check(
    "a reply with only the trigger's event fails",
    stepOf(firstRun, "raw")?.error === sourceText("error.workflow.githubEventText"),
    stepOf(firstRun, "raw"),
  );
  check(
    "a new email with no address in To fails",
    stepOf(firstRun, "nobody")?.error === sourceText("error.workflow.emailNoRecipient"),
    stepOf(firstRun, "nobody"),
  );
  check(
    "no email carries the trigger's raw event",
    sends.every(({ send }) => !send.text.includes(EXTERNAL_EVENT_START)),
  );
  check("a run sends each email once", sends.length === 2, report.sends);

  answer = "hang";
  const repeated = arrivalOf("order 43");
  check("a second email starts a run", (await receive(workflows, repeated)) === "started");
  await newestRun(workflows, support, (detail) => detail.run.id !== firstRun.run.id);
  check(
    "the same email again, while its run is open, is not skipped",
    (await receive(workflows, repeated)) === "started",
  );
  const waiting = async (workflowId: string) =>
    (await runCauseEffect(workflows.queue({ workflowId, limit: 10 }))).items.map((entry) => entry.item);
  check(
    "another email, while the run is open, waits in line",
    (await receive(workflows, arrivalOf("order 44"))) === "started" && (await waiting(support)).join() === "order 44",
    await waiting(support),
  );
  check(
    "the repeated email made no second run",
    (await runCauseEffect(workflows.runs({ workflowId: support, limit: 10 }))).runs.length === 2,
  );
  const pending = (await runCauseEffect(workflows.runs({ workflowId: support, limit: 1 }))).runs[0];
  assert.ok(pending);
  await runCauseEffect(workflows.stopRun(pending.run.id));
  const next = await newestRun(workflows, support, (detail) => detail.run.id !== pending.run.id);
  check(
    "the waiting email starts its run when the open run ends",
    next.run.item === "order 44" && (await waiting(support)).length === 0,
    next.run,
  );
  await runCauseEffect(workflows.setConcurrency({ workflowId: support, mode: "skip" }));
  check(
    "an email is skipped while a run is open when the user chose Skip",
    (await receive(workflows, arrivalOf("order 45"))) === "skipped" && (await waiting(support)).length === 0,
  );
  await runCauseEffect(workflows.stopRun(next.run.id));
  await newestRun(workflows, support, ended);

  const twoMailboxes = graphOf({ ...emailTrigger, fields: { ...emailTrigger.fields, text: "pair" } });
  const pair = await workflowWith(workflows, "Two mailboxes", {
    ...twoMailboxes,
    nodes: [
      ...twoMailboxes.nodes,
      { ...emailTrigger, id: "other", fields: { ...emailTrigger.fields, connectionId: OTHER_MAILBOX, text: "pair" } },
    ],
    edges: [...twoMailboxes.edges, { id: "other-to-answer", from: "other", to: "answer", type: "text" }],
  });
  await receive(workflows, arrivalOf("pair 1"));
  await receive(workflows, arrivalOf("pair 2", { accountId: OTHER_MAILBOX }));
  check(
    "an email of a second mailbox waits while a run of the first mailbox is open",
    (await waiting(pair)).join() === "pair 2",
    await waiting(pair),
  );
  const pairDetail = await runCauseEffect(workflows.get(pair));
  await runCauseEffect(
    workflows.saveGraph({
      workflowId: pair,
      baseRevision: pairDetail.revision,
      graph: { ...pairDetail.graph, nodes: [...pairDetail.graph.nodes, githubTrigger] },
    }),
  );
  check(
    "a GitHub trigger that is added raises the limit, and the waiting email starts at once",
    (await runCauseEffect(workflows.runs({ workflowId: pair, limit: 10 }))).runs.length === 2 &&
      (await waiting(pair)).length === 0,
    await waiting(pair),
  );
  await runCauseEffect(workflows.stopAllRuns(pair));

  const withGitHub = graphOf({ ...emailTrigger, fields: { ...emailTrigger.fields, text: "mixed" } });
  const mixed = await workflowWith(workflows, "Mixed", {
    ...withGitHub,
    nodes: [...withGitHub.nodes, githubTrigger],
    edges: [...withGitHub.edges, { id: "github-to-answer", from: "github", to: "answer", type: "text" }],
  });
  await receive(workflows, arrivalOf("mixed 1"));
  await receive(workflows, arrivalOf("mixed 2"));
  const mixedRuns = (await runCauseEffect(workflows.runs({ workflowId: mixed, limit: 10 }))).runs;
  check(
    "emails of a workflow with a GitHub trigger run at the same time, and none is dropped",
    mixedRuns.length === 2 && (await waiting(mixed)).length === 0,
    mixedRuns.map((detail) => detail.run),
  );
  await runCauseEffect(workflows.stopAllRuns(mixed));

  const failures: [WorkflowEmailFailure, string][] = [
    ["email-off", sourceText("error.workflow.emailDisabled")],
    ["gone", sourceText("error.workflow.emailMailboxGone")],
    ["not-running", sourceText("error.workflow.emailOff")],
    ["refused", sourceText("error.workflow.emailRefused")],
    ["unknown", sourceText("error.workflow.emailUncertain")],
  ];
  for (const [failure, message] of failures) {
    answer = failure;
    const before = (await runCauseEffect(workflows.runs({ workflowId: support, limit: 1 }))).runs[0]?.run.id;
    check(
      `an email for the "${failure}" case starts a run`,
      (await receive(workflows, arrivalOf("order 50"))) === "started",
    );
    const failed = await newestRun(workflows, support, (detail) => detail.run.id !== before && ended(detail));
    check(
      `a "${failure}" send fails the step with its own message`,
      stepOf(failed, "reply")?.error === message && stepOf(failed, "brief")?.error === message,
      failed.steps,
    );
  }
  const beforeEmailDefect = (await runCauseEffect(workflows.runs({ workflowId: support, limit: 1 }))).runs[0]?.run.id;
  answer = "defect";
  await receive(workflows, arrivalOf("order 51"));
  const emailDefect = await newestRun(
    workflows,
    support,
    (detail) => detail.run.id !== beforeEmailDefect && ended(detail),
  );
  check(
    "a defect in an email step fails the step and ends the run",
    emailDefect.run.status === "failed" &&
      stepOf(emailDefect, "reply")?.error === sourceText("error.workflow.emailUncertain") &&
      stepOf(emailDefect, "brief")?.error === sourceText("error.workflow.emailUncertain"),
    emailDefect,
  );
  answer = "posted";
  textDefect = true;
  await receive(workflows, arrivalOf("order 52"));
  const textDefectRun = await newestRun(
    workflows,
    support,
    (detail) => detail.run.id !== emailDefect.run.id && ended(detail),
  );
  check(
    "a defect in a model step fails the step and ends the run",
    textDefectRun.run.status === "failed" &&
      stepOf(textDefectRun, "answer")?.error === sourceText("error.workflow.interrupted"),
    textDefectRun,
  );
  textDefect = false;

  const listed = await runCauseEffect(workflows.runs({ workflowId: support, limit: 10 }));
  database.connection.prepare("UPDATE workflow_runs SET graph_json = '{}' WHERE run_id = ?").run(textDefectRun.run.id);
  const listedWithUnreadable = await runCauseEffect(workflows.runs({ workflowId: support, limit: 10 }));
  check(
    "a run with an unreadable graph does not change the list of runs",
    JSON.stringify(listedWithUnreadable) === JSON.stringify(listed),
  );

  const late = await workflowWith(
    workflows,
    "Late",
    graphOf({ ...emailTrigger, fields: { ...emailTrigger.fields, connectionId: OTHER_MAILBOX } }),
  );
  const lateItems = async () =>
    (await runCauseEffect(workflows.runs({ workflowId: late, limit: 10 }))).runs.map(({ run }) => run.item).reverse();
  const lateRun = (item: string) => newestRun(workflows, late, (detail) => detail.run.item === item && ended(detail));
  const background = Scope.makeUnsafe();
  const tries: { subject: string; again: boolean }[] = [];
  const failing = new Map<string, (() => Effect.Effect<null, ReturnType<typeof emailError>>)[]>();
  const receiveLate = (...emails: ReturnType<typeof arrivalOf>[]) => {
    const mails = new Map(emails.map(([arrival, mail]) => [arrival.subject, mail]));
    return Effect.runPromise(
      receiveArrivals(
        emails.map(([arrival]) => ({ ...arrival, automatic: arrival.automatic ?? null })),
        {
          read: (arrival, again) =>
            Effect.suspend(() => {
              tries.push({ subject: arrival.subject, again });
              return failing.get(arrival.subject)?.shift()?.() ?? Effect.succeed(mails.get(arrival.subject) ?? null);
            }),
          wanted: (arrival) => workflows.matchesEmail(arrival),
          deliver: (arrival, mail) => Effect.asVoid(Effect.orDie(workflows.receiveEmail(arrival, mail))),
          background,
          retryDelaysMs: [20, 40],
        },
      ),
    );
  };
  const triesOf = (subject: string) => tries.filter((entry) => entry.subject === subject).map((entry) => entry.again);
  const lateEmail = (subject: string) => arrivalOf(subject, { accountId: OTHER_MAILBOX });
  const notFound = () => Effect.succeed(null);

  failing.set("order late", [notFound, notFound]);
  await receiveLate(lateEmail("order late"), lateEmail("order ready"));
  await lateRun("order ready");
  await lateRun("order late");
  check(
    "an email that the mail server does not show yet is read again and starts one run, and the next email does not wait",
    (await lateItems()).join() === "order ready,order late" &&
      triesOf("order late").join() === "false,true,true" &&
      triesOf("order ready").join() === "false",
    { items: await lateItems(), tries },
  );

  failing.set("order offline", [() => Effect.fail(emailError("network"))]);
  await receiveLate(lateEmail("order offline"));
  await lateRun("order offline");
  check("an email whose read had a network error is read again", triesOf("order offline").join() === "false,true");

  failing.set("order gone", [notFound, notFound, notFound]);
  failing.set("order refused", [() => Effect.fail(emailError("auth"))]);
  await receiveLate(lateEmail("order gone"), lateEmail("order refused"));
  failing.set("order last", [notFound, notFound]);
  await receiveLate(lateEmail("order last"));
  await lateRun("order last");
  check(
    "the tries stop after the last delay, and at once for a refused sign-in",
    triesOf("order gone").length === 3 &&
      triesOf("order refused").length === 1 &&
      (await lateItems()).join() === "order ready,order late,order offline,order last",
    { items: await lateItems(), tries },
  );

  failing.set("order closed", [notFound]);
  await receiveLate(lateEmail("order closed"));
  await Effect.runPromise(Scope.close(background, Exit.void));
  await Effect.runPromise(Effect.sleep(80));
  check("no try is left after the email service closes", triesOf("order closed").join() === "false");

  await checkWatcher();

  const hook = await workflowWith(workflows, "Hook", graphOf(webhookTrigger));
  const now = new Date().toISOString();
  const received = await runCauseEffect(
    workflows.receiveWebhook({
      workflowId: hook,
      nodeId: "trigger",
      event: {
        deliveryId: "delivery-1",
        eventType: "email.new",
        data: { accountId: MAILBOX, folderPath: "INBOX", uid: first[1].ref.uid, from: "ada@example.com" },
        occurredAt: now,
        receivedAt: now,
      },
    }),
  );
  check("the webhook starts a run", received.kind === "started");
  const hookRun = await newestRun(workflows, hook, ended);
  check(
    "a webhook event shaped as an email cannot reply",
    stepOf(hookRun, "reply")?.error === sourceText("error.workflow.emailNoMessage") &&
      stepOf(hookRun, "brief")?.status === "done",
    hookRun.steps,
  );

  const automatic = arrivalOf("order 60", { automatic: "auto-generated" });
  check(
    "an automatic email does not start a workflow that sends email",
    !workflows.matchesEmail(automatic[0]) && (await receive(workflows, automatic)) === "none",
  );
  const notes = await workflowWith(workflows, "Notes", {
    nodes: [{ ...emailTrigger, fields: { ...emailTrigger.fields, text: "alert" } }],
    edges: [],
    strokes: [],
  });
  const alert = arrivalOf("alert 1", { automatic: "auto-generated" });
  check(
    "an automatic email starts a workflow that sends no email",
    workflows.matchesEmail(alert[0]) && (await receive(workflows, alert)) === "started",
  );
  check(
    "the automatic email run is in that workflow",
    (await newestRun(workflows, notes, ended)).run.source === "email",
  );
  check(
    "an address list keeps only addresses and domains",
    JSON.stringify(workflowEmailAddresses("Jane Smith jane@corp.com; Boss <boss@example.com>, @team.test")) ===
      JSON.stringify(["jane@corp.com", "boss@example.com", "@team.test"]),
  );

  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await close().catch(() => {});
  await rm(directory, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${report.passed ? "passed" : "FAILED"}: ${report.checks.length} checks; ${OUT}/report.json\n`);
  if (report.failure) process.stderr.write(`${report.failure}\n`);
}
