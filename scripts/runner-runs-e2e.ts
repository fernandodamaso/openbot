import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { LaunchedProcess } from "../src/backend/process-launch";
import { runAttach } from "../src/backend/runners/run-attach";
import { RunnerRefused } from "../src/backend/runners/runner-failure";
import type { RunnerService } from "../src/backend/runners/runner-service";
import type { RunnerStore } from "../src/backend/runners/runner-store";
import {
  check,
  codexTurn,
  type Lines,
  type Link,
  newLink,
  RUNNER_ID,
  report,
  run,
  runnerWorld,
  setLink,
  startAgent,
  until,
  wait,
} from "./runner-e2e-world";

type World = Awaited<ReturnType<typeof newWorld>>;
type Provider = "claude" | "codex";

interface Started {
  readonly child: LaunchedProcess;
  readonly lines: Lines;
}

class Home {
  constructor(
    readonly link: Link,
    readonly homeRoot: string,
    readonly service: RunnerService,
    readonly store: RunnerStore,
  ) {}

  crash(): void {
    setLink(this.link, false);
  }

  async start(provider: Provider, agentId: string, session: string): Promise<Started> {
    await run(this.store.rememberSession(session, RUNNER_ID));
    return startAgent(this.service, this.homeRoot, provider, agentId, session);
  }
}

const nextRead = ({ link }: Home) =>
  new Promise<void>((done) => {
    link.before = async (path) => {
      if (!path.endsWith("/process/read")) return;
      link.before = null;
      done();
    };
  });
const send = ({ child }: Started, message: DynamicRecord) => child.stdin.write(`${JSON.stringify(message)}\n`);
const claudeTurn = (session: string, message: string, steps: DynamicRecord[]) => ({
  type: "user",
  uuid: message,
  session_id: session,
  message: { role: "user", content: JSON.stringify(steps) },
});
const claudeInitialize = (id: string) => ({
  type: "control_request",
  request_id: id,
  request: { subtype: "initialize" },
});
async function newWorld(name: string) {
  const world = await runnerWorld(name, { enabled: () => true, role: () => "owner" });
  const { homeRoot, runnerRoot } = world;
  const inputs = (agentId: string): string[] =>
    readdirSync(runnerRoot)
      .map((homeId) => join(runnerRoot, homeId, "Agents", agentId, "inputs.log"))
      .filter((path) => existsSync(path))
      .flatMap((path) => readFileSync(path, "utf8").trim().split("\n"));
  return {
    ...world,
    initializes: (agentId: string) => inputs(agentId).filter((line) => line.includes('"initialize"')).length,
    prompts: (agentId: string) =>
      inputs(agentId).filter((line) => line.includes('"turn/start"') || line.startsWith('{"type":"user"')).length,
    recorded: async (output: string): Promise<void> => {
      const inJournal = () =>
        readdirSync(runnerRoot, { recursive: true })
          .map((path) => join(runnerRoot, String(path)))
          .filter((path) => path.includes("/journal/") && existsSync(path))
          .some((path) => readFileSync(path, "utf8").includes(output));
      if (!(await until(inJournal))) throw new Error(`The runner did not record ${output}.`);
    },
    open: async () => {
      const link = newLink();
      const { service, store } = await world.home(link);
      return new Home(link, homeRoot, service, store);
    },
  };
}

function idOf(line: string, key: "id" | "request_id"): string | number {
  const message = JSON.parse(line);
  const id = isDynamicRecord(message) ? message[key] : null;
  return isString(id) || typeof id === "number" ? id : "";
}

const hasEnded = (open: World["open"], session: string, message: string) =>
  until(async () => (await outlook(await open(), session, message)) === "ended");
const remoteWorkspace = ({ runnerRoot }: Pick<World, "runnerRoot">, home: Home, agentId: string) =>
  join(runnerRoot, home.store.homeId, "Agents", agentId);
function writeRepository(workspace: string): void {
  mkdirSync(join(workspace, "repo", ".git"), { recursive: true });
  writeFileSync(join(workspace, "repo", ".git", "HEAD"), "ref: main");
}
const outlook = (home: Home, session: string, message: string, placedOn: string | null = RUNNER_ID) =>
  run(home.service.outlook(session, placedOn, [message]));
const ended = ({ child }: Started) => new Promise<void>((done) => child.once("close", () => done()));

async function longLinkLoss({ open, gate, openGate }: World): Promise<void> {
  const home = await open();
  const started = await home.start("codex", "agent-lost", "thread-lost");
  let notices = 0;
  home.service.onChanged(() => {
    notices += 1;
  });
  send(started, codexTurn("thread-lost", "m-lost", [{ say: "before" }, { gate: gate("lost") }, { say: "after" }]));
  await started.lines.until("before");
  setLink(home.link, false);
  openGate("lost");
  const noticed = await until(() => home.service.linkLost(RUNNER_ID), 12_000);
  check("a link that is lost for longer shows as lost", noticed && notices > 0);
  await wait(9_000);
  check("the turn does not fail while the link is lost", started.child.exitCode === null);
  const back = Date.now();
  setLink(home.link, true);
  await started.lines.until("turn/completed", 5_000);
  check("the output arrives at once when the link returns", Date.now() - back < 1_500, Date.now() - back);
  check("the lost state ends", await until(() => !home.service.linkLost(RUNNER_ID)));
}

async function codexRestart({ open, gate, openGate, prompts, homeRoot }: World): Promise<void> {
  const [one, two] = ["thread-a", "thread-b"];
  const before = await open();
  const old = await before.start("codex", "agent-codex", one);
  await run(before.store.rememberSession(two, RUNNER_ID));
  const steps = [
    { say: "first words" },
    { tool: "send_message" },
    { gate: gate("codex") },
    { write: { path: join(homeRoot, "Agents", "agent-codex", "result.txt"), text: "done" } },
    { say: "last words" },
  ];
  send(old, { id: 1, method: "initialize", params: {} });
  await old.lines.until("userAgent");
  send(old, codexTurn(one, "m-a", steps, 2));
  send(old, codexTurn(two, "m-b", [{ say: "second thread" }, { gate: gate("codex") }, { tool: "read_memory" }], 3));
  await old.lines.until("item/tool/call");
  await old.lines.until("second thread");
  before.crash();

  const home = await open();
  check("a run on the runner is found after a home restart", (await outlook(home, one, "m-a")) === "continues");
  check("a second chat of the same process is found", (await outlook(home, two, "m-b")) === "continues");
  check("an unknown message has no run", (await outlook(home, one, "m-unknown")) === "ended");
  check("a session of this computer has no run", (await outlook(home, "thread-local", "m-a")) === "none");
  home.service.continueRun(["m-a"]);
  home.service.continueRun(["m-b"]);
  check("the session of the run continues", home.service.continuesSession(one));
  const next = await home.start("codex", "agent-codex", one);
  send(next, { id: 1, method: "initialize", params: {} });
  check("the process answers the start again", (await next.lines.until("userAgent")).includes('"id":1'));
  send(next, { method: "initialized" });
  send(next, { id: 2, method: "thread/resume", params: { threadId: one } });
  check("a new request gets its own answer", (await next.lines.until('"thread":{"id"')).includes('"id":2'));
  check("no output arrives before the message is sent again", next.lines.count("first words") === 0);
  send(next, codexTurn(one, "m-a", steps, 5));
  const answer = idOf(await next.lines.until("turn-m-a"), "id");
  check("the message is not sent twice", answer === 5 && prompts("agent-codex") === 2);
  await next.lines.until("first words");
  const uncertain = await next.lines.until("result ");
  check("a call that home got but did not answer is uncertain", uncertain.includes("OpenBot restarted"), uncertain);
  check("the call does not reach home a second time", next.lines.count("send_message") === 0);
  check("the other chat stays apart", next.lines.count("second thread") === 0);
  send(next, codexTurn(two, "m-b", [], 6));
  await next.lines.until("second thread");
  openGate("codex");
  await next.lines.until("last words");
  send(next, { id: idOf(await next.lines.until("read_memory"), "id"), result: { memory: "blue" } });
  check("a later call of the agent works", (await next.lines.until("blue")).includes("result"));
  await next.lines.until("turn/completed");
  await next.lines.until("turn/completed");
  check("the text is not shown twice", next.lines.count("first words") === 0 && next.lines.count("last words") === 0);
  check(
    "files of a continued run are at home",
    readFileSync(join(homeRoot, "Agents", "agent-codex", "result.txt"), "utf8") === "done",
  );
  send(next, codexTurn(one, "m-c", [{ say: "next turn" }], 9));
  await next.lines.until("next turn");
  check("the next message starts a new turn", prompts("agent-codex") === 3);
}

async function finishedWhileAway({ open, gate, openGate, prompts, recorded }: World): Promise<void> {
  const session = randomUUID();
  const message = randomUUID();
  const before = await open();
  const old = await before.start("claude", "agent-claude", session);
  send(old, claudeInitialize("init-1"));
  await old.lines.until("init-1");
  const steps = [{ say: "one" }, { gate: gate("claude") }, { tool: "save_memory" }, { say: "two" }];
  send(old, claudeTurn(session, message, steps));
  await old.lines.until('"one"');
  before.crash();
  openGate("claude");
  await recorded('"method":"tools/call"');

  const home = await open();
  check("a Claude run is found after a home restart", (await outlook(home, session, message)) === "continues");
  home.service.continueRun([message]);
  const next = await home.start("claude", "agent-claude", session);
  send(next, claudeInitialize("init-2"));
  check("Claude answers the start again", (await next.lines.until("control_response")).includes("init-2"));
  send(next, claudeTurn(session, message, steps));
  await next.lines.until('"one"');
  const call = idOf(await next.lines.until("save_memory"), "request_id");
  check("a call made while home was away waits for home", next.lines.count("OpenBot restarted") === 0);
  send(next, {
    type: "control_response",
    response: { subtype: "success", request_id: call, response: { saved: true } },
  });
  check("the agent gets the answer after the restart", (await next.lines.until("result ")).includes("saved"));
  await next.lines.until('"type":"result"');
  check("Claude gets the message once", prompts("agent-claude") === 1);

  home.crash();
  const later = await open();
  const after = await outlook(later, session, message);
  check("an ended turn stays readable until the next message", after === "continues", after);
}

async function endedWhileAway({ open, gate, openGate, prompts }: World): Promise<void> {
  const before = await open();
  const old = await before.start("codex", "agent-crash", "thread-crash");
  const steps = [{ say: "alive" }, { gate: gate("crash") }, { say: "last" }, { crash: true }];
  send(old, codexTurn("thread-crash", "m-crash", steps));
  await old.lines.until("alive");
  before.crash();
  openGate("crash");
  check("a process that crashed is not continued", await hasEnded(open, "thread-crash", "m-crash"));
  const home = await open();
  const next = await home.start("codex", "agent-crash", "thread-crash");
  send(next, codexTurn("thread-crash", "m-crash", [{ say: "again" }]));
  await next.lines.until("again");
  check("the message runs in a new process", prompts("agent-crash") === 2);
}

async function quitAndLeave({ open, gate }: World): Promise<void> {
  const before = await open();
  const old = await before.start("codex", "agent-quit", "thread-quit");
  send(old, codexTurn("thread-quit", "m-quit", [{ say: "alive" }, { gate: gate("quit") }, { say: "end" }]));
  await old.lines.until("alive");
  const closed = ended(old);
  before.service.detach();
  old.child.kill("SIGTERM");
  await closed;
  const away = await open();
  setLink(away.link, false);
  check("a message waits while its runner is offline", (await outlook(away, "thread-quit", "m-quit")) === "waits");
  const home = await open();
  check("a normal quit leaves the run on the runner", (await outlook(home, "thread-quit", "m-quit")) === "continues");

  const changed = await open();
  setLink(changed.link, false);
  check(
    "a chat that moved to another computer does not wait",
    (await outlook(changed, "thread-quit", "m-quit", null)) === "ended",
  );
  setLink(changed.link, true);
  changed.service.endUnwantedRuns(() => true);
  check("the run that the chat left ends when the runner is back", await hasEnded(open, "thread-quit", "m-quit"));
}

async function unwanted({ open, gate }: World): Promise<void> {
  const before = await open();
  const old = await before.start("codex", "agent-gone", "thread-gone");
  send(old, codexTurn("thread-gone", "m-gone", [{ say: "alive" }, { gate: gate("never") }]));
  await old.lines.until("alive");
  before.crash();
  const home = await open();
  await outlook(home, "thread-gone", "m-gone");
  home.service.endUnwantedRuns((message) => message !== "m-gone");
  check("a run that no message needs ends", await hasEnded(open, "thread-gone", "m-gone"));
}

async function stopWhileLost({ open, gate }: World): Promise<void> {
  const home = await open();
  const started = await home.start("codex", "agent-stop", "thread-stop");
  send(started, codexTurn("thread-stop", "m-stop", [{ say: "alive" }, { gate: gate("never") }]));
  await started.lines.until("alive");
  setLink(home.link, false);
  const closed = ended(started);
  const at = Date.now();
  started.child.kill("SIGKILL");
  await closed;
  check("a stop with no link ends at home in seconds", Date.now() - at < 7_000, Date.now() - at);
  setLink(home.link, true);
  check("the runner gets the stop when the link returns", await hasEnded(open, "thread-stop", "m-stop"));
}

async function severalChats({ open, gate, openGate, homeRoot, runnerRoot }: World): Promise<void> {
  const before = await open();
  const old = await before.start("codex", "agent-two", "thread-a");
  await run(before.store.rememberSession("thread-b", RUNNER_ID));
  send(old, codexTurn("thread-a", "m-a1", [{ say: "a one" }], 1));
  await old.lines.until("turn/completed");
  send(old, codexTurn("thread-b", "m-b1", [{ say: "b one" }, { gate: gate("two") }, { say: "b two" }], 2));
  await old.lines.until("b one");
  before.crash();

  const home = await open();
  check("the chat that works continues", (await outlook(home, "thread-b", "m-b1")) === "continues");
  home.service.continueRun(["m-b1"]);
  const next = await home.start("codex", "agent-two", "thread-b");
  check("its session stays after the process is claimed", home.service.continuesSession("thread-b"));
  check("the session of another chat is compared", !home.service.continuesSession("thread-a"));
  send(next, codexTurn("thread-a", "m-a2", [{ say: "a two" }], 3));
  await next.lines.until("a two");
  await next.lines.until("turn/completed");
  check("a new message in another chat gets its answer", true);
  send(next, codexTurn("thread-b", "m-b1", [], 4));
  await next.lines.until("b one");
  const workspace = join(homeRoot, "Agents", "agent-two");
  writeRepository(remoteWorkspace({ runnerRoot }, home, "agent-two"));
  send(next, codexTurn("thread-a", "m-a3", [{ say: "a three" }], 5));
  await next.lines.until("a three");
  await next.lines.until("turn/completed");
  const head = join(workspace, "repo", ".git", "HEAD");
  check("a repository waits while another chat works", !existsSync(head));
  openGate("two");
  await next.lines.until("b two");
  await next.lines.until("turn/completed");
  check("the repository comes home when no chat works", existsSync(head));
}

async function lateStartAnswer({ open, gate, openGate, prompts }: World): Promise<void> {
  const before = await open();
  const old = await before.start("codex", "agent-late", "thread-late");
  const steps = [{ answerAfter: gate("late") }, { say: "late words" }];
  send(old, codexTurn("thread-late", "m-late", steps));
  await until(() => prompts("agent-late") === 1);
  before.crash();
  const home = await open();
  check("a message with no answer yet is found", (await outlook(home, "thread-late", "m-late")) === "continues");
  home.service.continueRun(["m-late"]);
  const next = await home.start("codex", "agent-late", "thread-late");
  send(next, { id: 1, method: "initialize", params: {} });
  await next.lines.until("userAgent");
  const answered = nextRead(home);
  openGate("late");
  await answered;
  send(next, codexTurn("thread-late", "m-late", steps, 4));
  const answer = idOf(await next.lines.until("turn-m-late", 5_000), "id");
  check("an answer that came before the message was sent again is kept", answer === 4 && prompts("agent-late") === 1);
  await next.lines.until("late words");
}

async function stoppedTurn({ open, gate, runnerRoot }: World): Promise<void> {
  const [realNow, realInterval] = [Date.now, globalThis.setInterval];
  globalThis.setInterval = Object.assign(
    (run: () => void, ms?: number) => realInterval(run, Math.min(ms ?? 0, 50)),
    realInterval,
  );
  const home = await open();
  const started = await home.start("codex", "agent-kept", "thread-kept");
  send(started, codexTurn("thread-kept", "m-kept", [{ say: "alive" }, { gate: gate("never") }]));
  await started.lines.until("alive");
  const kept = () =>
    readdirSync(join(runnerRoot, home.store.homeId, ".launch")).filter((name) => !name.startsWith("."));
  const during = kept().length;
  const closed = ended(started);
  started.child.kill("SIGKILL");
  await closed;
  Date.now = () => realNow() + 3 * 60_000;
  const removed = await until(() => kept().length === 0, 200_000);
  Date.now = realNow;
  globalThis.setInterval = realInterval;
  check("the output of a stopped turn is deleted in minutes", during > 0 && removed, [during, kept()]);
}

async function endlessLine({ open, currentHost }: World): Promise<void> {
  const home = await open();
  const started = await home.start("codex", "agent-long", "thread-long");
  const failed = new Promise<string>((done) => {
    started.child.once("error", (error) => done(error.message));
    started.child.once("close", () => done("closed"));
  });
  const steps = [{ say: "alive" }, { big: 260 * 1024 * 1024 }, { gate: "/never" }];
  send(started, codexTurn("thread-long", "m-long", steps));
  const result = await Promise.race([failed, wait(40_000).then(() => "")]);
  check("a line that is too long ends the process at home", result !== "", result);
  check("it ends the process on the runner too", await until(() => !currentHost().busy));
}

async function largeLine({ open, gate, openGate }: World): Promise<void> {
  const before = await open();
  const old = await before.start("codex", "agent-big", "thread-big");
  const steps = [{ say: "alive" }, { gate: gate("big") }, { big: 70_000_000 }, { say: "end" }];
  send(old, codexTurn("thread-big", "m-big", steps));
  await old.lines.until("alive");
  before.crash();
  const home = await open();
  await outlook(home, "thread-big", "m-big");
  home.service.continueRun(["m-big"]);
  let journalReads = 0;
  home.link.before = async (path, body) => {
    if (!path.endsWith("/process/read") || !isDynamicRecord(body) || body.journal !== true) return;
    journalReads += 1;
    if (journalReads > 1) return;
    openGate("big");
    await wait(700);
  };
  const next = await home.start("codex", "agent-big", "thread-big");
  send(next, codexTurn("thread-big", "m-big", steps));
  const big = JSON.parse(await next.lines.until('"big"'));
  check("a long line that comes during the claim stays whole", big.big.length === 70_000_000 && journalReads > 0);
  await next.lines.until("turn/completed");
}

async function runnerRestart({ open, gate, openGate, restartRunner }: World): Promise<void> {
  const home = await open();
  const first = await home.start("codex", "agent-boot", "thread-boot");
  send(first, codexTurn("thread-boot", "m-1", [{ say: "alive" }, { gate: gate("never") }]));
  await first.lines.until("alive");
  const closed = ended(first);
  const host = await restartRunner();
  await closed;
  const next = await home.start("codex", "agent-boot", "thread-boot");
  await run(home.service.states());
  home.service.runnerChanged(RUNNER_ID);
  await run(home.service.states());
  home.service.endUnwantedRuns(() => false);
  await wait(500);
  check("a new process stays when the runner restarted", next.child.exitCode === null);
  send(next, codexTurn("thread-boot", "m-2", [{ say: "works" }, { gate: gate("boot") }]));
  await next.lines.until("works");
  home.service.runnerChanged(RUNNER_ID);
  home.service.endUnwantedRuns(() => false);
  await wait(500);
  check("a turn of this home is not an old run", host.busy && next.child.exitCode === null);
  openGate("boot");
  await next.lines.until("turn/completed");

  const before = await open();
  const old = await before.start("codex", "agent-lostrun", "thread-lostrun");
  send(old, codexTurn("thread-lostrun", "m-3", [{ say: "alive" }, { gate: gate("never") }]));
  await old.lines.until("alive");
  before.crash();
  const later = await open();
  check("the run is found", (await outlook(later, "thread-lostrun", "m-3")) === "continues");
  later.service.continueRun(["m-3"]);
  await restartRunner();
  const fresh = await later.start("codex", "agent-lostrun", "thread-lostrun");
  send(fresh, codexTurn("thread-lostrun", "m-3", [{ say: "again" }]));
  await fresh.lines.until("again");
  check("a run that is gone at the claim starts again", true);
}

async function secondRestart({ open, prompts, recorded }: World): Promise<void> {
  const steps = [{ say: "alive" }, { tool: "send_message" }, { say: "end" }];
  const turn = codexTurn("thread-twice", "m-twice", steps);
  const first = await open();
  const one = await first.start("codex", "agent-twice", "thread-twice");
  first.link.before = async (path) => {
    if (path.endsWith("/process/read")) throw new Error("The link is lost.");
  };
  send(one, turn);
  await until(() => prompts("agent-twice") === 1);
  await recorded('"method":"item/tool/call"');
  first.crash();

  const second = await open();
  await outlook(second, "thread-twice", "m-twice");
  second.service.continueRun(["m-twice"]);
  const two = await second.start("codex", "agent-twice", "thread-twice");
  send(two, turn);
  await two.lines.until("send_message");
  await wait(300);
  check("a call from the time without home comes one time", two.lines.count("send_message") === 0);
  second.crash();

  const third = await open();
  await outlook(third, "thread-twice", "m-twice");
  third.service.continueRun(["m-twice"]);
  const three = await third.start("codex", "agent-twice", "thread-twice");
  send(three, turn);
  const result = await three.lines.until("result ");
  check("after a second restart the same call is uncertain", result.includes("OpenBot restarted"), result);
  await three.lines.until("turn/completed");
  check("it does not reach home again", three.lines.count("send_message") === 0);

  send(three, codexTurn("thread-twice", "m-twice", [{ say: "tried again" }], 8));
  await three.lines.until("tried again", 5_000);
  check("a second try of the same message starts a new turn", prompts("agent-twice") === 2);
}

async function claimFails({ open, gate, openGate, prompts }: World): Promise<void> {
  const before = await open();
  const steps = [{ say: "alive" }, { gate: gate("claim") }, { say: "end" }];
  const old = await before.start("codex", "agent-claim", "thread-claim");
  send(old, codexTurn("thread-claim", "m-claim", steps));
  await old.lines.until("alive");
  before.crash();
  const home = await open();
  await outlook(home, "thread-claim", "m-claim");
  home.service.continueRun(["m-claim"]);
  home.link.before = async (path) => {
    if (path.endsWith("/process/claim")) throw new RunnerRefused("Not now.");
  };
  const failed = await home.start("codex", "agent-claim", "thread-claim");
  await ended(failed);
  home.link.before = null;
  check("a run stays known when its claim fails", (await outlook(home, "thread-claim", "m-claim")) === "continues");
  const next = await home.start("codex", "agent-claim", "thread-claim");
  send(next, codexTurn("thread-claim", "m-claim", steps));
  openGate("claim");
  await next.lines.until("turn/completed");
  check("the next try finds it", prompts("agent-claim") === 1);
}

async function claimStops({ open, gate, openGate, prompts, currentHost }: World): Promise<void> {
  const before = await open();
  const steps = [{ say: "alive" }, { gate: gate("claim-stop") }, { say: "end" }];
  const old = await before.start("codex", "agent-claim-stop", "thread-claim-stop");
  send(old, codexTurn("thread-claim-stop", "m-claim-stop", steps));
  await old.lines.until("alive");
  before.crash();
  const home = await open();
  await outlook(home, "thread-claim-stop", "m-claim-stop");
  home.service.continueRun(["m-claim-stop"]);
  let asked = false;
  home.link.before = async (path) => {
    if (!path.endsWith("/process/claim")) return;
    asked = true;
    await new Promise(() => undefined);
  };
  const stopped = await home.start("codex", "agent-claim-stop", "thread-claim-stop");
  await until(() => asked);
  const closed = ended(stopped);
  stopped.child.kill("SIGKILL");
  await closed;
  home.link.before = null;
  await wait(500);
  check("a start that stops before the claim leaves the run", currentHost().busy);
  const next = await home.start("codex", "agent-claim-stop", "thread-claim-stop");
  send(next, codexTurn("thread-claim-stop", "m-claim-stop", steps));
  openGate("claim-stop");
  await next.lines.until("turn/completed");
  check("the next start continues it", prompts("agent-claim-stop") === 1);
}

async function undecidedRun({ open, gate, openGate, prompts }: World): Promise<void> {
  const before = await open();
  const steps = [{ say: "first chat" }, { gate: gate("undecided") }, { say: "first end" }];
  const old = await before.start("codex", "agent-undecided", "thread-one");
  send(old, codexTurn("thread-one", "m-one", steps, 1));
  await old.lines.until("first chat");
  before.crash();
  const home = await open();
  const undecided = new Set(["m-one"]);
  home.service.decideRunsWith((message) => undecided.has(message));
  const next = await home.start("codex", "agent-undecided", "thread-two");
  send(next, codexTurn("thread-two", "m-two", [{ say: "second chat" }], 2));
  await next.lines.until("second chat");
  await next.lines.until("turn/completed");
  check(
    "a new chat leaves the run of a chat that is not decided yet",
    (await outlook(home, "thread-one", "m-one")) === "continues",
  );
  undecided.clear();
  home.service.continueRun(["m-one"]);
  send(next, codexTurn("thread-one", "m-one", steps, 3));
  openGate("undecided");
  await next.lines.until("first end");
  await next.lines.until("turn/completed");
  check("that chat continues in the same process", prompts("agent-undecided") === 2);
}

async function olderRun({ open, gate, openGate }: World): Promise<void> {
  const before = await open();
  const first = await before.start("codex", "agent-older", "thread-older");
  send(first, codexTurn("thread-older", "m-older", [{ say: "older" }, { gate: gate("never") }], 1));
  await first.lines.until("older");
  const second = await before.start("codex", "agent-older", "thread-newer");
  const steps = [{ say: "newer" }, { gate: gate("newer") }, { say: "newer end" }];
  send(second, codexTurn("thread-newer", "m-newer", steps, 2));
  await second.lines.until("newer");
  before.crash();
  const home = await open();
  await outlook(home, "thread-newer", "m-newer");
  home.service.continueRun(["m-newer"]);
  const next = await home.start("codex", "agent-older", "thread-newer");
  send(next, codexTurn("thread-newer", "m-newer", steps, 3));
  openGate("newer");
  await next.lines.until("newer end");
  check(
    "an older run of the same agent ends when home continues another",
    await hasEnded(open, "thread-older", "m-older"),
  );
}

async function oldFiles({ open, gate, runnerRoot, restartRunner }: World): Promise<void> {
  const home = await open();
  const started = await home.start("codex", "agent-files", "thread-files");
  send(started, codexTurn("thread-files", "m-files", [{ say: "alive" }, { gate: gate("never") }]));
  await started.lines.until("alive");
  const launches = join(runnerRoot, home.store.homeId, ".launch");
  const during = readdirSync(launches).length;
  home.crash();
  for (const [name, owner] of [
    ["of-crashed-app", "999999999"],
    ["of-running-app", String(process.ppid)],
  ] as const) {
    mkdirSync(join(launches, name, "journal"), { recursive: true });
    writeFileSync(join(launches, name, "journal", "1.log"), "messages");
    writeFileSync(join(launches, name, "owner"), owner);
  }
  await restartRunner();
  const kept = () => readdirSync(launches).join();
  check(
    "a runner that starts deletes the output of processes that ended with it",
    during === 1 && (await until(() => kept() === "of-running-app")),
    kept(),
  );
}

async function claimAnswerLost({ open, gate, openGate, prompts }: World): Promise<void> {
  const before = await open();
  const steps = [{ say: "alive" }, { gate: gate("claim-lost") }, { say: "end" }];
  const old = await before.start("codex", "agent-claim-lost", "thread-claim-lost");
  send(old, codexTurn("thread-claim-lost", "m-claim-lost", steps));
  await old.lines.until("alive");
  before.crash();
  const home = await open();
  await outlook(home, "thread-claim-lost", "m-claim-lost");
  home.service.continueRun(["m-claim-lost"]);
  let claimed = false;
  home.link.after = async (path) => {
    if (!path.endsWith("/process/claim")) return;
    claimed = true;
    await new Promise(() => undefined);
  };
  const stopped = await home.start("codex", "agent-claim-lost", "thread-claim-lost");
  await until(() => claimed);
  const closed = ended(stopped);
  stopped.child.kill("SIGKILL");
  await closed;
  home.link.after = null;
  home.service.runnerChanged(RUNNER_ID);
  const next = await home.start("codex", "agent-claim-lost", "thread-claim-lost");
  send(next, codexTurn("thread-claim-lost", "m-claim-lost", steps));
  openGate("claim-lost");
  await next.lines.until("turn/completed");
  check("a run whose claim answer was lost is found again", prompts("agent-claim-lost") === 1);
}

async function claudeSteers({ open, gate, openGate, homeRoot, runnerRoot, currentHost }: World): Promise<void> {
  const home = await open();
  const session = randomUUID();
  const [first, steer] = [randomUUID(), randomUUID()];
  const started = await home.start("claude", "agent-steer", session);
  const reply = (ids: string[]) => ({ type: "assistant", user_message_uuids: ids, parent_tool_use_id: null });
  send(started, claudeTurn(session, first, [{ say: "one" }, { gate: gate("steer-1") }]));
  await started.lines.until('"one"');
  const remote = remoteWorkspace({ runnerRoot }, home, "agent-steer");
  const steps = [{ gate: gate("steer-2") }, { raw: reply([steer]) }, { gate: gate("steer-3") }];
  send(started, claudeTurn(session, steer, steps));
  await until(() => readFileSync(join(remote, "inputs.log"), "utf8").includes(steer));
  writeRepository(remote);
  const head = join(homeRoot, "Agents", "agent-steer", "repo", ".git", "HEAD");
  openGate("steer-1");
  await started.lines.until('"type":"result"');
  check("a turn with a message that waits stays open", currentHost().busy && !existsSync(head));
  openGate("steer-2");
  await started.lines.until('"type":"assistant"');
  openGate("steer-3");
  await started.lines.until('"type":"result"');
  check("it ends after that message", !currentHost().busy && existsSync(head));

  const own = [{ raw: { subtype: "success", type: "result" } }, { raw: reply([]) }, { gate: gate("own") }];
  send(started, claudeTurn(session, randomUUID(), own));
  await started.lines.until('"type":"assistant"');
  check("a turn that Claude starts by itself is open", currentHost().busy);
  openGate("own");
  await started.lines.until('"type":"result"');
  check("and it ends", await until(() => !currentHost().busy));
}

async function steeredRestart({ open, gate, openGate, prompts, recorded }: World): Promise<void> {
  const [session, first, steer] = [randomUUID(), randomUUID(), randomUUID()];
  const before = await open();
  const old = await before.start("claude", "agent-joined", session);
  const reply = (id: string, text: string) => ({
    type: "assistant",
    user_message_uuids: [id],
    parent_tool_use_id: null,
    text,
  });
  const state = (id: string, name: string) => ({ type: "command_lifecycle", command_uuid: id, state: name });
  send(old, claudeInitialize("init-1"));
  await old.lines.until("init-1");
  send(old, claudeTurn(session, first, [{ raw: reply(first, "part one") }, { gate: gate("join-1") }]));
  await old.lines.until("part one");
  const steps = [
    { raw: state(steer, "queued") },
    { gate: gate("join-2") },
    { raw: state(first, "cancelled") },
    { raw: state(steer, "started") },
    { raw: reply(steer, "part two") },
    { gate: gate("join-3") },
    { raw: reply(steer, "part three") },
  ];
  send(old, claudeTurn(session, steer, steps));
  await old.lines.until("queued");
  openGate("join-1");
  await old.lines.until('"type":"result"');
  before.crash();
  openGate("join-2");
  await recorded('"text":"part two"');
  const home = await open();
  await outlook(home, session, first);
  home.service.continueRun([first, steer], new Set([steer]));
  const next = await home.start("claude", "agent-joined", session);
  send(next, claudeInitialize("init-2"));
  await next.lines.until("init-2");
  send(next, claudeTurn(session, first, []));
  await next.lines.until("part one");
  const two = await next.lines.until("part two");
  check(
    "a message that joined a turn stays in it after a restart",
    two.includes(first) && !two.includes(steer) && next.lines.count('"type":"result"') === 0,
    two,
  );
  check("home sees no cancelled message", next.lines.count("command_lifecycle") === 0);
  openGate("join-3");
  await next.lines.until("part three");
  await next.lines.until('"type":"result"');
  check("the turn ends one time", prompts("agent-joined") === 2 && next.lines.count('"type":"result"') === 0);
}

async function cancelledCall({ open, gate, openGate, recorded }: World): Promise<void> {
  const [session, message] = [randomUUID(), randomUUID()];
  const before = await open();
  const old = await before.start("claude", "agent-cancel", session);
  const call = {
    type: "control_request",
    request_id: "cancelled-call",
    request: { subtype: "mcp_message", server_name: "openbot", message: { method: "tools/call" } },
  };
  const cancel = { type: "control_cancel_request", request_id: "cancelled-call" };
  const steps = [
    { say: "one" },
    { gate: gate("call") },
    { raw: call },
    { gate: gate("cancel") },
    { raw: cancel },
    { gate: gate("after-cancel") },
    { say: "after the cancel" },
  ];
  send(old, claudeInitialize("init-1"));
  await old.lines.until("init-1");
  send(old, claudeTurn(session, message, steps));
  await old.lines.until('"one"');
  before.crash();
  openGate("call");
  await recorded('"request_id":"cancelled-call"');
  const home = await open();
  await outlook(home, session, message);
  home.service.continueRun([message]);
  const next = await home.start("claude", "agent-cancel", session);
  send(next, claudeInitialize("init-2"));
  await next.lines.until("init-2");
  const cancelled = nextRead(home);
  openGate("cancel");
  await cancelled;
  send(next, claudeTurn(session, message, steps));
  openGate("after-cancel");
  await next.lines.until("after the cancel");
  check("a call that Claude cancelled does not reach home", next.lines.count("cancelled-call") === 0);
}

function subagentCallBetweenTurns(): void {
  const line = (input: boolean, message: DynamicRecord) => ({ input, line: JSON.stringify(message), seen: true });
  const start = (thread: string, id: number) => codexTurn(thread, `m-${thread}`, [], id);
  const journal = [
    line(true, start("early", 1)),
    line(false, { id: "child-call", method: "item/tool/call", params: { threadId: "child", tool: "save_memory" } }),
    line(true, start("late", 2)),
  ];
  for (const order of [
    ["late", "early"],
    ["early", "late"],
  ]) {
    const attach = runAttach("codex", journal, "again");
    const sent = order.flatMap((thread) => attach.input(JSON.stringify(start(thread, 9))).send);
    check(
      `a subagent call between two turns is answered one time when the ${order[0]} chat joins first`,
      sent.filter((answer) => answer.includes("child-call")).length === 1,
      sent,
    );
  }
}

async function refusedTurn({ open, currentHost }: World): Promise<void> {
  const home = await open();
  const started = await home.start("codex", "agent-refused", "thread-refused");
  send(started, codexTurn("thread-refused", "m-refused", [{ refuse: true }]));
  await started.lines.until("Refused.");
  check("a turn that Codex refuses is not open", !currentHost().busy);
}

async function diskFails({ open, runnerRoot, gate }: World): Promise<void> {
  const home = await open();
  const started = await home.start("codex", "agent-disk", "thread-disk");
  send(started, codexTurn("thread-disk", "m-1", [{ say: "one" }]));
  await started.lines.until("turn/completed");
  for (const homeId of readdirSync(runnerRoot)) {
    const launches = join(runnerRoot, homeId, ".launch");
    if (existsSync(launches))
      for (const launch of readdirSync(launches)) rmSync(join(launches, launch, "journal"), { recursive: true });
  }
  const closed = ended(started);
  send(started, codexTurn("thread-disk", "m-2", [{ say: "two" }, { gate: gate("never") }]));
  const ends = await Promise.race([closed.then(() => true), wait(8_000).then(() => false)]);
  check("a run whose output cannot be saved ends, and home sees it", ends);
}

async function claudeChats({ open, gate, openGate, homeRoot, runnerRoot }: World): Promise<void> {
  const home = await open();
  const [one, two] = [randomUUID(), randomUUID()];
  const first = await home.start("claude", "agent-pair", one);
  const second = await home.start("claude", "agent-pair", two);
  send(first, claudeTurn(one, randomUUID(), [{ say: "long" }, { gate: gate("pair") }]));
  await first.lines.until("long");
  writeRepository(remoteWorkspace({ runnerRoot }, home, "agent-pair"));
  send(second, claudeTurn(two, randomUUID(), [{ say: "short" }]));
  await second.lines.until('"type":"result"');
  const head = join(homeRoot, "Agents", "agent-pair", "repo", ".git", "HEAD");
  check("a repository waits for the other Claude chat of the agent", !existsSync(head));
  openGate("pair");
  await first.lines.until('"type":"result"');
  check("it comes home after the last chat", existsSync(head));
}

async function lateInitializeAnswer({ open, gate, openGate, initializes }: World): Promise<void> {
  const before = await open();
  const session = randomUUID();
  const [first, second] = [randomUUID(), randomUUID()];
  const old = await before.start("claude", "agent-hello", session);
  send(old, claudeInitialize("late-1"));
  send(old, claudeTurn(session, first, [{ say: "one" }]));
  await old.lines.until('"one"');
  await old.lines.until("late-1");
  const steps = [{ say: "two" }, { gate: gate("hello") }, { say: "three" }];
  send(old, claudeTurn(session, second, steps));
  await old.lines.until('"two"');
  before.crash();
  const home = await open();
  await outlook(home, session, second);
  home.service.continueRun([second]);
  const next = await home.start("claude", "agent-hello", session);
  send(next, claudeInitialize("init-2"));
  await next.lines.until("init-2");
  send(next, claudeTurn(session, second, steps));
  openGate("hello");
  await next.lines.until('"three"');
  check("a late first answer of Claude is kept for the next start of home", initializes("agent-hello") === 1);
}

const scenarios = {
  lateInitializeAnswer,
  lateStartAnswer,
  claimStops,
  undecidedRun,
  olderRun,
  oldFiles,
  claimAnswerLost,
  claudeSteers,
  refusedTurn,
  cancelledCall,
  steeredRestart,
  secondRestart,
  claimFails,
  diskFails,
  claudeChats,
  severalChats,
  largeLine,
  runnerRestart,
  longLinkLoss,
  codexRestart,
  finishedWhileAway,
  endedWhileAway,
  quitAndLeave,
  unwanted,
  stopWhileLost,
};
async function offDuringStart(): Promise<void> {
  let enabled = true;
  let asked = false;
  let release = (): void => undefined;
  let waiting = false;
  const world = await runnerWorld("off", {
    enabled: () => enabled,
    role: () => "owner",
    beforeCli: () =>
      waiting
        ? new Promise<void>((done) => {
            release = done;
            asked = true;
          })
        : Promise.resolve(),
  });
  const link = newLink();
  const { service, store } = await world.home(link);
  const home = new Home(link, world.homeRoot, service, store);
  await run(service.states());
  waiting = true;
  const started = await home.start("codex", "agent-off", "thread-off");
  const failed = Promise.race([
    new Promise<string>((done) => started.child.once("error", (error) => done(error.message))),
    wait(8_000).then(() => "The process runs."),
  ]);
  check("the start waits for the CLI", await until(() => asked));
  enabled = false;
  const ending = run(world.host.endHome(store.homeId));
  waiting = false;
  release();
  await Promise.race([ending, wait(8_000)]);
  check(
    "a start that waits does not run after the runner is off",
    (await failed).includes("added computers"),
    await failed,
  );
  await world.close();
}
await offDuringStart().catch((error: unknown) => check("offDuringStart finishes", false, String(error)));
subagentCallBetweenTurns();

async function runScenario([name, scenario]: [string, (world: World) => Promise<void>]): Promise<void> {
  const world = await newWorld(name);
  await scenario(world).catch((error: unknown) => check(`${name} finishes`, false, String(error)));
  check(`${name}: no turn stays open on the runner`, await until(() => !world.currentHost().busy, 5_000));
  await world.close();
}

await Promise.all(Object.entries(scenarios).map(runScenario));
for (const alone of Object.entries({ endlessLine, stoppedTurn })) await runScenario(alone);
report("runs");
