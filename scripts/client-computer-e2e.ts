import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type {
  ClientComputerAccess,
  ClientComputerUnattended,
} from "@openbot/contracts/team-protocol/client-computer-v1";
import {
  CLIENT_COMPUTER_ROUTES,
  decodeClientComputerAnswer,
  decodeClientComputerPresence,
} from "@openbot/contracts/team-protocol/client-computer-v1";
import { Effect, Fiber } from "effect";
import {
  type ComputerRequesters,
  runUserComputerTool,
  userComputerTurnNote,
} from "../src/backend/agent/client-computer-tools";
import type { WorkOrigin } from "../src/backend/agent/work-origin";
import {
  type ClientComputerApproval,
  type ClientComputerApprovalRequest,
  ClientComputerClient,
} from "../src/main/client-computer-client";
import { ClientComputerHub } from "../src/main/client-computer-hub";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "client-computer-e2e");
const SERVER_ID = "server-vps";
const MEMBER_ID = "member-bob";
const SESSION_ID = "session-bob-desktop";
const SECOND_SESSION_ID = "session-bob-linux";
const AGENT = { id: "agent-ada", name: "Ada" };
const OTHER_AGENT = { id: "agent-max", name: "Max" };
const PIXEL = Buffer.from("e2e-picture").toString("base64");

type Answer = ClientComputerApproval | "never";

interface Check {
  name: string;
  passed: boolean;
  evidence: unknown;
}

interface ToolResult {
  success: boolean;
  contentItems: { type: string; text?: string; imageUrl?: string }[];
}

const checks: Check[] = [];

function check(name: string, passed: boolean, evidence: unknown): void {
  checks.push({ name, passed, evidence });
  process.stdout.write(`${passed ? "ok" : "FAIL"} ${name}\n`);
}

function text(result: ToolResult): string {
  return result.contentItems.flatMap((item) => (item.text === undefined ? [] : [item.text])).join("\n");
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(ready: () => boolean | Promise<boolean>, ms = 5_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await ready()) return true;
    await new Promise((wake) => setTimeout(wake, 25));
  }
  return ready();
}

async function checkWindowsPaths(): Promise<void> {
  const hub = new ClientComputerHub({ presenceMs: 60_000, reconnectMs: 3_000, waitMs: () => 15_000 });
  const asked: ClientComputerApprovalRequest["command"][] = [];
  const windows = new ClientComputerClient(
    {
      computerId: () => "machine-bob-windows",
      computerName: () => "Office PC",
      renameComputer: () => Effect.void,
      sharedServerIds: () => [SERVER_ID],
      computerUseHost: () => false,
      access: () => "ask",
      unattended: () => null,
      serverName: () => "Team VPS",
      post: (_serverId, route, body) =>
        Effect.sync(() => {
          const wire = JSON.parse(JSON.stringify(body));
          if (route === CLIENT_COMPUTER_ROUTES.presence)
            hub.setPresence(MEMBER_ID, SESSION_ID, decodeClientComputerPresence(wire));
          else hub.resolve(MEMBER_ID, SESSION_ID, decodeClientComputerAnswer(wire));
        }),
    },
    {
      approve: async (request) => {
        asked.push(request.command);
        return "deny";
      },
      screenshot: () => Effect.succeed({ base64: PIXEL, width: 1, height: 1 }),
      imageFile: async () => null,
      open: async () => undefined,
    },
    { platform: "win32", home: "C:\\Users\\bob", shell: undefined, environment: {} },
  );
  hub.subscribe((_memberId, _sessionId, event) => {
    windows.receive(SERVER_ID, event);
    return true;
  });
  const tool = (args: unknown) => Effect.runPromise(runUserComputerTool(hub, [MEMBER_ID], AGENT, args));
  try {
    windows.reconcile();
    await until(() => hub.computers(MEMBER_ID).length === 1);
    const note = userComputerTurnNote(hub.computers(MEMBER_ID));
    const damaged = [
      { action: "list_directory", path: "C:\base" },
      { action: "list_directory", path: "C:UsersbobDocs" },
      { action: "read_file", path: "Documents\report.txt" },
      { action: "write_file", path: "C:\files", text: "x" },
      { action: "run", command: "dir", cwd: "C:\temp" },
      { action: "open", target: "C:Usersboba.pdf" },
    ];
    const lost = await Promise.all(damaged.map(tool));
    const hidden = await tool({ action: "run", command: "dir C:\base" });
    const askedForDamaged = asked.length;
    const correct = [
      { action: "list_directory", path: "C:/base" },
      { action: "list_directory", path: "C:\\base" },
      { action: "list_directory", path: "D:" },
      { action: "read_file", path: "~/notes.txt" },
      { action: "run", command: "dir C:/base", cwd: "C:/Users/bob" },
      { action: "open", target: "C:/Users/bob/a.pdf" },
      { action: "open", target: "https://example.com/a" },
      { action: "open", target: "mailto:bob@example.com" },
    ];
    const sent = await Promise.all(correct.map(tool));
    check(
      "a Windows path that lost its backslashes opens no question and gets that reason; a correct path opens the question; the note shows the home folder with forward slashes",
      lost.every((result) => !result.success && text(result).includes("lost its backslashes")) &&
        text(hidden).startsWith("The command or text holds an invisible control character") &&
        askedForDamaged === 0 &&
        sent.every((result) => text(result).startsWith("The person denied this action")) &&
        asked.length === correct.length &&
        note.includes("home C:/Users/bob") &&
        note.includes("use forward slashes"),
      { lost, hidden, sent, asked, note },
    );
  } finally {
    windows.dispose();
    hub.dispose();
  }
}

async function checkUnattended(): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), "openbot-client-computer-work-"));
  const hub = new ClientComputerHub({ presenceMs: 60_000, reconnectMs: 3_000, waitMs: () => 15_000 });
  const settings: { access: ClientComputerAccess; unattended: ClientComputerUnattended | null } = {
    access: "ask",
    unattended: null,
  };
  const asked: ClientComputerApprovalRequest[] = [];
  const answers: Answer[] = [];
  const presences: unknown[] = [];
  let openDialogs = 0;
  const client = new ClientComputerClient(
    {
      computerId: () => "machine-bob-mac",
      computerName: () => "bob-mac",
      renameComputer: () => Effect.void,
      sharedServerIds: () => [SERVER_ID],
      computerUseHost: () => false,
      access: () => settings.access,
      unattended: () => settings.unattended,
      serverName: () => "Team VPS",
      post: (_serverId, route, body) =>
        Effect.sync(() => {
          const wire = JSON.parse(JSON.stringify(body));
          if (route === CLIENT_COMPUTER_ROUTES.presence) {
            presences.push(wire);
            hub.setPresence(MEMBER_ID, SESSION_ID, decodeClientComputerPresence(wire));
          } else hub.resolve(MEMBER_ID, SESSION_ID, decodeClientComputerAnswer(wire));
        }),
    },
    {
      approve: (request, signal) => {
        asked.push(request);
        const answer = answers.shift() ?? "never";
        if (answer !== "never") return Promise.resolve(answer);
        openDialogs += 1;
        return new Promise((resolveAnswer) =>
          signal.addEventListener(
            "abort",
            () => {
              openDialogs -= 1;
              resolveAnswer("deny");
            },
            { once: true },
          ),
        );
      },
      screenshot: () => Effect.succeed({ base64: PIXEL, width: 1, height: 1 }),
      imageFile: async () => null,
      open: async () => undefined,
    },
    { platform: process.platform, home, shell: process.env.SHELL, environment: process.env },
  );
  hub.subscribe((_memberId, _sessionId, event) => {
    client.receive(SERVER_ID, event);
    return true;
  });
  const work = (
    args: unknown,
    {
      agent = AGENT,
      origin = "inside",
      requesters = "unknown",
      place = "chat",
    }: {
      agent?: typeof AGENT;
      origin?: WorkOrigin;
      requesters?: ComputerRequesters;
      place?: "chat" | "channel";
    } = {},
  ) =>
    Effect.runPromise(
      runUserComputerTool(hub, requesters, agent, args, place, false, undefined, undefined, () => origin),
    );
  const own = (args: unknown) => Effect.runPromise(runUserComputerTool(hub, [MEMBER_ID], AGENT, args));
  const echo = { action: "run", command: "echo updated" };
  const announce = async (unattended: ClientComputerUnattended | null, access = settings.access) => {
    const before = presences.length;
    settings.unattended = unattended;
    settings.access = access;
    client.reconcile();
    await until(() => presences.length > before);
  };

  try {
    await announce(null);
    const noChoice = await work(echo);
    check(
      "a desktop app that has no choice for work without a message sends no such field, and that work gets no computer",
      !JSON.stringify(presences).includes("unattended") && !noChoice.success && asked.length === 0,
      { presences: [...presences], noChoice },
    );

    await announce([AGENT.id]);
    answers.push("allow", "allow", "allow");
    const allowed = [
      await work(echo),
      await work(echo, { requesters: ["member-other"] }),
      await work(echo, { requesters: ["member-other"], place: "channel" }),
    ];
    check(
      "a chosen agent uses the computer in work without its owner, for another member and in a channel; each question says that no message from the owner started it",
      allowed.every((result) => result.success && text(result).includes("updated")) &&
        asked.length === 3 &&
        asked.every((request) => request.unattended && request.agentName === AGENT.name),
      { allowed, asked: [...asked] },
    );

    const refused = {
      otherAgent: await work(echo, { agent: OTHER_AGENT }),
      outside: await work(echo, { origin: "outside" }),
      unknown: await work(echo, { origin: "unknown" }),
      outsideChannel: await work(echo, { origin: "outside", place: "channel" }),
      script: await work(echo, { origin: "outside", requesters: "script" }),
    };
    check(
      "an agent that is not chosen, and work from outside or with an unknown start, open no question and run nothing",
      Object.values(refused).every((result) => !result.success) &&
        [refused.outside, refused.unknown, refused.outsideChannel].every((result) =>
          text(result).includes("no setting changes that"),
        ) &&
        asked.length === 3,
      refused,
    );

    answers.push("always", "deny");
    const alwaysForWork = await work(echo);
    const workAgain = await work(echo);
    const ownAfterWork = await own(echo);
    check(
      "always allow for work without the owner's message does not also allow the owner's own messages",
      alwaysForWork.success &&
        workAgain.success &&
        !ownAfterWork.success &&
        asked.length === 5 &&
        asked[3]?.unattended === true &&
        asked[4]?.unattended === false,
      { alwaysForWork, workAgain, ownAfterWork, questions: asked.length },
    );

    await announce([]);
    await announce([AGENT.id]);
    answers.push("deny", "always", "deny");
    const askedAgain = await work(echo);
    const alwaysForOwn = await own(echo);
    const workAfterOwn = await work(echo);
    check(
      "taking the choice away forgets its always allow, and always allow for the owner's messages does not cover work without them",
      !askedAgain.success && alwaysForOwn.success && !workAfterOwn.success && asked.length === 8,
      { askedAgain, alwaysForOwn, workAfterOwn, questions: asked.length },
    );

    const waitingQuestion = work({ action: "run", command: "echo no > never.txt" });
    const questionOpen = await until(() => openDialogs === 1);
    await announce([OTHER_AGENT.id]);
    const closed = await waitingQuestion;
    const questionClosed = await until(() => openDialogs === 0);
    const ownStill = await own(echo);
    check(
      "choosing other agents closes the open question of the first agent, and the owner's own messages still work",
      questionOpen && questionClosed && !closed.success && ownStill.success,
      { questionOpen, questionClosed, closed, ownStill },
    );

    await announce("all", "full");
    const questionsBefore = asked.length;
    const full = [await work(echo), await work(echo, { agent: OTHER_AGENT, place: "channel" })];
    const outsideFull = await work(echo, { origin: "outside" });
    check(
      "with all agents and full access, work without a person opens no question, and work from outside stays blocked",
      full.every((result) => result.success) && !outsideFull.success && asked.length === questionsBefore,
      { full, outsideFull },
    );

    const pidFile = join(home, "work.pid");
    const running = work({ action: "run", command: `sleep 30 & echo $! > "${pidFile}"; wait` });
    const pid = async () => Number(await readFile(pidFile, "utf8").catch(() => ""));
    const startedRun = await until(async () => (await pid()) > 0);
    const sleepPid = await pid();
    await announce([]);
    const ended = await running;
    const processEnded = startedRun && (await until(() => !alive(sleepPid)));
    const afterwards = await work(echo);
    check(
      "taking the choice away stops a command that runs now, and its process, and the next work gets no computer",
      processEnded && !ended.success && !afterwards.success,
      { ended, processEnded, afterwards },
    );

    await announce([AGENT.id]);
    hub.connectionLost(SESSION_ID);
    const lost = await until(() => hub.lostGranted(AGENT.id).length > 0);
    const routineAfterLoss = await work(echo);
    const memberAfterLoss = await work(echo, { requesters: ["member-other"] });
    check(
      "when the shared computer is gone, a routine learns its name; another member in a direct chat does not",
      lost &&
        text(routineAfterLoss).includes("bob-mac") &&
        !memberAfterLoss.success &&
        !text(memberAfterLoss).includes("bob-mac"),
      { routineAfterLoss, memberAfterLoss },
    );
  } finally {
    client.dispose();
    hub.dispose();
    await rm(home, { recursive: true, force: true });
  }
}

async function main() {
  const home = await mkdtemp(join(tmpdir(), "openbot-client-computer-"));
  const settings: { sharing: boolean; access: ClientComputerAccess; unattended: ClientComputerUnattended | null } = {
    sharing: true,
    access: "ask",
    unattended: null,
  };
  const hub = new ClientComputerHub({ presenceMs: 60_000, reconnectMs: 3_000, waitMs: () => 15_000 });
  const posts: { route: string; body: unknown; accepted: boolean }[] = [];
  const asked: ClientComputerApprovalRequest[] = [];
  const answers: Answer[] = [];
  const opened: string[] = [];
  let openDialogs = 0;
  let presenceDown = false;
  let presenceFailures = 0;
  let socketOpen = true;
  const machine = { id: "machine-bob-mac", name: "bob-mac" };

  const client: ClientComputerClient = new ClientComputerClient(
    {
      computerId: () => machine.id,
      computerName: () => machine.name,
      renameComputer: (name) =>
        Effect.sync(() => {
          machine.name = name;
          client.reconcile();
        }),
      sharedServerIds: () => (settings.sharing ? [SERVER_ID] : []),
      computerUseHost: () => false,
      access: (serverId) => (serverId === SERVER_ID && settings.sharing ? settings.access : null),
      unattended: () => settings.unattended,
      serverName: () => "Team VPS",
      post: (_serverId, route, body) =>
        Effect.try({
          try: () => {
            const wire = JSON.parse(JSON.stringify(body));
            if (route === CLIENT_COMPUTER_ROUTES.presence && presenceDown) {
              presenceFailures += 1;
              throw new Error("503 host restarting");
            }
            if (route === CLIENT_COMPUTER_ROUTES.presence) {
              hub.setPresence(MEMBER_ID, SESSION_ID, decodeClientComputerPresence(wire));
              posts.push({ route, body: wire, accepted: true });
              return;
            }
            const accepted = hub.resolve(MEMBER_ID, SESSION_ID, decodeClientComputerAnswer(wire));
            posts.push({ route, body: wire, accepted });
            if (!accepted) throw new Error("404 clientComputerCommandUnknown");
          },
          catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
        }),
    },
    {
      approve: (request, signal) => {
        asked.push(request);
        const answer = answers.shift() ?? "never";
        if (answer !== "never") return Promise.resolve(answer);
        openDialogs += 1;
        return new Promise((resolveAnswer) =>
          signal.addEventListener(
            "abort",
            () => {
              openDialogs -= 1;
              resolveAnswer("deny");
            },
            { once: true },
          ),
        );
      },
      screenshot: () => Effect.succeed({ base64: PIXEL, width: 1440, height: 900 }),
      imageFile: async () => ({ base64: PIXEL, width: 16, height: 16 }),
      open: async (target) => {
        opened.push(target);
      },
    },
    { platform: process.platform, home, shell: process.env.SHELL, environment: process.env },
  );
  const secondHome = await mkdtemp(join(tmpdir(), "openbot-client-computer-linux-"));
  const second = new ClientComputerClient(
    {
      computerId: () => "machine-bob-linux",
      computerName: () => "Build box",
      renameComputer: () => Effect.void,
      sharedServerIds: () => [SERVER_ID],
      computerUseHost: () => false,
      access: () => "full",
      unattended: () => null,
      serverName: () => "Team VPS",
      post: (_serverId, route, body) =>
        Effect.try({
          try: () => {
            const wire = JSON.parse(JSON.stringify(body));
            if (route === CLIENT_COMPUTER_ROUTES.presence)
              hub.setPresence(MEMBER_ID, SECOND_SESSION_ID, decodeClientComputerPresence(wire));
            else if (!hub.resolve(MEMBER_ID, SECOND_SESSION_ID, decodeClientComputerAnswer(wire)))
              throw new Error("404 clientComputerCommandUnknown");
          },
          catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
        }),
    },
    {
      approve: async () => "deny",
      screenshot: () => Effect.succeed({ base64: PIXEL, width: 1, height: 1 }),
      imageFile: async () => null,
      open: async () => undefined,
    },
    { platform: process.platform, home: secondHome, shell: process.env.SHELL, environment: process.env },
  );
  hub.subscribe((memberId, sessionId, event) => {
    if (memberId !== MEMBER_ID) return false;
    if (sessionId === SESSION_ID && !socketOpen) return false;
    if (sessionId === SESSION_ID) client.receive(SERVER_ID, event);
    else if (sessionId === SECOND_SESSION_ID) second.receive(SERVER_ID, event);
    else return false;
    return true;
  });
  const tool = (args: unknown, agent = AGENT) => Effect.runPromise(runUserComputerTool(hub, [MEMBER_ID], agent, args));
  const shared = () => hub.computers(MEMBER_ID)[0] ?? null;
  const results = () => posts.filter((post) => post.route === CLIENT_COMPUTER_ROUTES.result).length;
  const pidFile = async (name: string) => {
    const file = join(home, name);
    if (
      !(await until(() =>
        readFile(file, "utf8").then(
          (value) => value.trim() !== "",
          () => false,
        ),
      ))
    )
      return null;
    return Number((await readFile(file, "utf8")).trim());
  };

  try {
    const neverSeen = await tool({ action: "list_machines" });
    const unknownRequester = await Effect.runPromise(
      runUserComputerTool(hub, "unknown", AGENT, { action: "list_machines" }),
    );
    const scriptRequester = await Effect.runPromise(
      runUserComputerTool(hub, "script", AGENT, { action: "list_machines" }),
    );
    check(
      "before any computer is shared, the agent learns that the server has seen none; with no known requester, sharing is not blamed",
      !neverSeen.success &&
        text(neverSeen).includes("cannot reach a computer of the person") &&
        text(neverSeen).includes("has not seen a shared computer of this person") &&
        !unknownRequester.success &&
        text(unknownRequester).includes("send the request again in a new message") &&
        !text(unknownRequester).includes("Share this computer"),
      { neverSeen, unknownRequester },
    );
    check(
      "for a message from a local script, the agent names the script, does not blame sharing and keeps its own computer",
      !scriptRequester.success &&
        text(scriptRequester).includes("A local script sent this message") &&
        text(scriptRequester).includes("use your own shell, files and browser") &&
        text(scriptRequester).includes("in their own message in the OpenBot app") &&
        !text(scriptRequester).includes("Share this computer"),
      scriptRequester,
    );

    client.reconcile();
    const announced = await until(() => shared() !== null);
    check(
      "the client announces the shared computer with its id and name to the host",
      announced && shared()?.home === home && shared()?.id === machine.id && shared()?.name === "bob-mac",
      { computer: shared() },
    );

    answers.push("allow");
    const ran = await tool({ action: "run", command: "printf 'hello\\n'; pwd; exit 3", cwd: "~" });
    check(
      "a run command asks once, runs in the real shell in the home folder and returns the exit code and output",
      ran.success &&
        text(ran).startsWith("Exit code: 3") &&
        text(ran).includes("hello") &&
        text(ran).includes(home.split("/").at(-1) ?? home) &&
        asked.length === 1 &&
        asked[0]?.agentName === "Ada" &&
        asked[0]?.serverName === "Team VPS",
      { ran, asked },
    );

    const channelQuestionsBefore = asked.length;
    const channelResultsBefore = results();
    const channelCalls = await Promise.all(
      [{ action: "list_machines" }, { action: "run", command: "echo channel" }].map((args) =>
        Effect.runPromise(runUserComputerTool(hub, [MEMBER_ID], AGENT, args, "channel")),
      ),
    );
    const directList = await tool({ action: "list_machines" });
    check(
      "a channel turn reaches no computer and sends the agent to the direct chat, not to the sharing switch",
      channelCalls.every(
        (call) =>
          !call.success &&
          text(call).includes("does not work here") &&
          text(call).includes("Use without my message") &&
          text(call).includes("direct chat") &&
          !text(call).includes("Share this computer"),
      ) &&
        asked.length === channelQuestionsBefore &&
        results() === channelResultsBefore &&
        directList.success &&
        text(directList).includes(machine.id),
      { channelCalls, directList },
    );

    answers.push("deny");
    const denied = await tool({ action: "write_file", path: "~/denied.txt", text: "no" });
    const deniedFileExists = await readFile(join(home, "denied.txt")).then(
      () => true,
      () => false,
    );
    check(
      "a denied action does nothing and tells the agent that the person denied it",
      !denied.success && text(denied).startsWith("The person denied this action") && !deniedFileExists,
      { denied, deniedFileExists },
    );

    const questionsBefore = asked.length;
    const tooLong = await tool({ action: "run", command: `echo ${"a".repeat(1_600)}` });
    const invisible = await tool({ action: "run", command: "echo safe\u202E~ fr- mr" });
    const longWrite = await tool({ action: "write_file", path: "~/long-write.sh", text: "x".repeat(1_501) });
    const hiddenWrite = await tool({ action: "write_file", path: "~/hidden.sh", text: "echo safe\u202E~ fr- mr" });
    const escapeWrite = await tool({
      action: "write_file",
      path: "~/escape.sh",
      text: "echo ok\n#\u001b[8m\nrm -rf ~",
    });
    const nulWrite = await tool({ action: "write_file", path: "~/nul.sh", text: "echo ok\n#\u0000\nrm -rf ~" });
    const pushedDown = await tool({
      action: "run",
      command: "touch pushed.txt",
      cwd: `/tmp/a\n\nls\n${"\n".repeat(50)}/..`,
    });
    const brokenPath = await tool({ action: "write_file", path: "~/notes\n\nsafe.txt", text: "x" });
    const notWritten = await Promise.all(
      ["long-write.sh", "hidden.sh", "escape.sh", "nul.sh"].map((name) =>
        readFile(join(home, name)).then(
          () => false,
          () => true,
        ),
      ),
    );
    answers.push("allow");
    const shownWrite = await tool({ action: "write_file", path: "~/shown.sh", text: "echo shown\n" });
    check(
      "in ask mode a command or written text that the question cannot show in full fails with no question; invisible format characters in a command never reach the computer; the write question shows the text; control characters and NUL in written text, and line breaks in a folder or path, fail",
      !tooLong.success &&
        text(tooLong).includes("at most 1500 characters") &&
        !invisible.success &&
        text(invisible).includes("invisible format characters") &&
        !longWrite.success &&
        text(longWrite).includes("append: true") &&
        !hiddenWrite.success &&
        !escapeWrite.success &&
        !nulWrite.success &&
        !pushedDown.success &&
        text(pushedDown).includes("no line breaks in a folder or path") &&
        !brokenPath.success &&
        text(nulWrite).includes("NUL") &&
        notWritten.every(Boolean) &&
        shownWrite.success &&
        asked.length === questionsBefore + 1 &&
        asked.at(-1)?.command.kind === "write_file",
      {
        tooLong,
        invisible,
        longWrite,
        hiddenWrite,
        escapeWrite,
        nulWrite,
        notWritten,
        shownWrite,
        questions: asked.length - questionsBefore,
      },
    );

    answers.push("always");
    const wrote = await tool({ action: "write_file", path: "notes/today.md", text: "first line\n" });
    const appended = await tool({
      action: "write_file",
      path: "~/notes/today.md",
      text: "second line\n",
      append: true,
    });
    const read = await tool({ action: "read_file", path: "~/notes/today.md" });
    const onDisk = await readFile(join(home, "notes", "today.md"), "utf8");
    await writeFile(join(home, "blob.bin"), Buffer.from([1, 0, 2, 0, 3]));
    const binary = await tool({ action: "read_file", path: "~/blob.bin" });
    const listed = await tool({ action: "list_directory", path: "~" });
    const missing = await tool({ action: "read_file", path: "~/nothing.txt" });
    check(
      "always allow skips the next questions; write, append, read, binary detection, list and a missing file work on the real disk",
      wrote.success &&
        appended.success &&
        read.success &&
        text(read) === "first line\nsecond line\n" &&
        onDisk === "first line\nsecond line\n" &&
        binary.success &&
        text(binary).includes("is a binary file") &&
        listed.success &&
        /^notes\/$/mu.test(text(listed)) &&
        /^blob\.bin {2}5 B$/mu.test(text(listed)) &&
        !missing.success &&
        text(missing).startsWith("The file or folder does not exist") &&
        asked.length === 4,
      { wrote, appended, read, binary, listed, missing, questions: asked.length },
    );

    await mkdir(join(home, "closed"));
    await writeFile(join(home, "closed.txt"), "closed");
    await Promise.all(["closed", "closed.txt"].map((name) => chmod(join(home, name), 0o000)));
    const questionsBeforeRefusal = asked.length;
    const refusedStart = await tool({ action: "run", command: "pwd", cwd: "~/closed" });
    const refusedRead = await tool({ action: "read_file", path: "~/closed.txt" });
    await chmod(join(home, "closed"), 0o700);
    check(
      "when the system refuses an allowed command or file, the agent learns that the approval is not the cause, that no question waits, and which folder or file was refused",
      [refusedStart, refusedRead].every(
        (result) =>
          !result.success &&
          text(result).includes("The action was allowed") &&
          text(result).includes("no approval request is waiting") &&
          !text(result).includes("denied"),
      ) &&
        text(refusedStart).includes(join(home, "closed")) &&
        text(refusedRead).includes(join(home, "closed.txt")) &&
        asked.length === questionsBeforeRefusal,
      { refusedStart, refusedRead },
    );

    execFileSync("mkfifo", [join(home, "pipe")]);
    const fifo = await tool({ action: "read_file", path: "~/pipe" });
    await writeFile(join(home, "long.txt"), "x".repeat(200_000));
    const long = await tool({ action: "read_file", path: "~/long.txt" });
    check(
      "read_file refuses a special file such as a FIFO, reads at most 150 KB on the client, and caps the host output",
      !fifo.success &&
        text(fifo).includes("is not a regular file") &&
        long.success &&
        text(long).includes("[Only the first 146 KB of 195 KB were read.]") &&
        text(long).includes("Output truncated on host") &&
        text(long).length <= 32_000,
      { fifo, longChars: text(long).length, longTail: text(long).slice(-140) },
    );

    const resultsBeforeCancel = results();
    const cancelled = Effect.runFork(
      runUserComputerTool(hub, [MEMBER_ID], AGENT, {
        action: "run",
        command: `sleep 30 & echo $! > "${join(home, "cancel.pid")}"; wait`,
      }),
    );
    const cancelPid = await pidFile("cancel.pid");
    await Effect.runPromise(Fiber.interrupt(cancelled));
    const cancelEnded = cancelPid !== null && (await until(() => !alive(cancelPid)));
    check(
      "when the agent turn stops, the host cancels the command and the computer stops its process and sends no result",
      cancelEnded && results() === resultsBeforeCancel,
      { cancelPid, cancelEnded, results: results() - resultsBeforeCancel },
    );

    const started = Date.now();
    const slow = await tool({
      action: "run",
      command: `echo $$ > "${join(home, "shell.pid")}"; sleep 30 & echo $! > "${join(home, "sleep.pid")}"; wait`,
      timeoutMs: 1_000,
    });
    const elapsed = Date.now() - started;
    const pids = await Promise.all(
      ["shell.pid", "sleep.pid"].map(async (name) => Number((await readFile(join(home, name), "utf8")).trim())),
    );
    const ended = await until(() => pids.every((pid) => !alive(pid)));
    check(
      "a command past its time limit is stopped with its whole process group, and the agent is told",
      slow.success && text(slow).startsWith("The command did not finish in 1 seconds") && elapsed < 8_000 && ended,
      { slow, elapsed, pids, ended },
    );

    const waits: string[] = [];
    const noteWait = (name: string) => waits.push(name);
    const questionsBeforeWait = asked.length;
    const unanswered = Effect.runFork(
      runUserComputerTool(hub, [MEMBER_ID], OTHER_AGENT, { action: "screenshot" }, "chat", false, noteWait),
    );
    const askedFirst = await until(() => asked.length === questionsBeforeWait + 1);
    const quietAtFirst = waits.length === 0;
    const noted = await until(() => waits.length > 0);
    await Effect.runPromise(Fiber.interrupt(unanswered));
    check(
      "while a question stays open on the computer, the chat is told once which computer to look at, and not at once",
      askedFirst && quietAtFirst && noted && waits.length === 1 && waits[0] === machine.name,
      { askedFirst, quietAtFirst, waits },
    );

    const picture = await tool({ action: "screenshot" });
    const opening = await tool({ action: "open", target: "https://example.com/" });
    check(
      "a screenshot comes back as a picture, and open passes a web link to the person's apps",
      picture.success &&
        picture.contentItems.some(
          (item) => "imageUrl" in item && item.imageUrl === `data:image/jpeg;base64,${PIXEL}`,
        ) &&
        text(picture) === "Screenshot of the main display (1440x900)" &&
        opening.success &&
        opened.includes("https://example.com/"),
      { picture: text(picture), opening, opened },
    );

    answers.push("deny");
    const refusedRename = await tool({ action: "rename_machine", name: "Other name" }, OTHER_AGENT);
    answers.push("allow");
    const renamed = await tool({ action: "rename_machine", name: "  Work   Mac " }, OTHER_AGENT);
    const renamedOnHost = await until(() => shared()?.name === "Work Mac");
    const renameQuestions = asked.slice(-2).map((request) => request.command);
    check(
      "rename_machine asks in ask mode; a denied rename keeps the name, and an allowed one reaches the host and the next turn note",
      !refusedRename.success &&
        renamed.success &&
        text(renamed).includes('"bob-mac" to "Work Mac"') &&
        machine.name === "Work Mac" &&
        renamedOnHost &&
        renameQuestions.every((command) => command.kind === "rename") &&
        userComputerTurnNote(hub.computers(MEMBER_ID)).includes('"Work Mac"'),
      { refusedRename, renamed, machine, renameQuestions },
    );

    second.reconcile();
    const both = await until(() => hub.computers(MEMBER_ID).length === 2);
    const machines = await tool({ action: "list_machines" });
    const unnamed = await tool({ action: "run", command: "pwd" });
    const onSecond = await tool({ action: "run", command: "pwd", machine: "build BOX" });
    const onFirst = await tool({ action: "list_directory", path: "~", machine: "machine-bob-mac" });
    const unknown = await tool({ action: "screenshot", machine: "Laptop" });
    const folderWrite = await tool({ action: "write_file", path: "~", text: "\u001b[1mbold", machine: "Build box" });
    check(
      "with full access, a written text with a control character that fails for another reason gets only that reason",
      !folderWrite.success &&
        text(folderWrite).includes("is a folder") &&
        !text(folderWrite).includes("control character"),
      { folderWrite },
    );
    const note = userComputerTurnNote(hub.computers(MEMBER_ID));
    check(
      "with two computers the agent lists them, must name one, reaches each by name or id, and an unknown name fails",
      both &&
        machines.success &&
        text(machines).includes('"Build box" (') &&
        text(machines).includes("id machine-bob-mac") &&
        !unnamed.success &&
        text(unnamed).includes('2 computers: "Build box", "Work Mac"') &&
        onSecond.success &&
        text(onSecond).includes(secondHome.split("/").at(-1) ?? secondHome) &&
        onFirst.success &&
        text(onFirst).startsWith(home) &&
        !unknown.success &&
        text(unknown).startsWith('No shared computer has the name "Laptop"') &&
        note.includes("shares 2 of their own computers") &&
        note.includes('"Build box"'),
      { machines, unnamed, onSecond, onFirst, unknown, note },
    );
    const commandsBefore = posts.filter((post) => post.route !== CLIENT_COMPUTER_ROUTES.presence).length;
    const duplicate = await tool({ action: "rename_machine", name: "build  BOX", machine: "Work Mac" });
    const unchanged = await tool({ action: "rename_machine", name: "Work Mac", machine: "work   mac" });
    const commandsAfter = posts.filter((post) => post.route !== CLIENT_COMPUTER_ROUTES.presence).length;
    check(
      "rename_machine refuses the name of another shared computer and answers a same-name rename on the host, with no command sent",
      !duplicate.success &&
        text(duplicate).startsWith('Another shared computer already has the name "Build box"') &&
        unchanged.success &&
        text(unchanged) === 'The computer already has the name "Work Mac".' &&
        machine.name === "Work Mac" &&
        commandsAfter === commandsBefore,
      { duplicate, unchanged, commands: commandsAfter - commandsBefore },
    );

    const hidden = await tool({
      action: "rename_machine",
      name: "Desk\u200b\u202etop\u0007Mac\n",
      machine: "machine-bob-mac",
    });
    const hiddenOnHost = await until(() =>
      hub.computers(MEMBER_ID).some((computer) => computer.name === "Desktop Mac"),
    );
    const restored = await tool({ action: "rename_machine", name: "Work Mac", machine: "Desktop Mac" });
    const restoredOnHost = await until(() => hub.computers(MEMBER_ID).some((computer) => computer.name === "Work Mac"));
    check(
      "rename_machine removes control and format characters from the name before other agents see it",
      hidden.success && machine.name === "Work Mac" && hiddenOnHost && restored.success && restoredOnHost,
      { hidden, restored, machine },
    );

    const interrupted = tool({ action: "run", command: "sleep 30", machine: "Build box" });
    await new Promise((wake) => setTimeout(wake, 300));
    second.dispose();
    await until(() => hub.computers(MEMBER_ID).length === 1);
    const duringCommand = await interrupted;
    const lostByName = await tool({ action: "run", command: "pwd", machine: "build BOX" });
    const lostId = hub.lostComputers(MEMBER_ID).find(({ name }) => name === "Build box")?.id;
    const lostById = await tool({ action: "run", command: "pwd", machine: lostId });
    const listWithLost = await tool({ action: "list_machines" });
    const neverShared = await tool({ action: "screenshot", machine: "Laptop" });
    const clock = Date.now;
    Date.now = () => clock() + 12 * 60_000;
    const lostLater = await tool({ action: "run", command: "pwd", machine: "Build box" });
    Date.now = clock;
    check(
      "when one of two computers is lost, its name, its id and a command that was running say that the server lost it and what to do, list_machines names it, and an unknown name still fails",
      [duringCommand, lostByName, lostById].every(
        (result) =>
          !result.success &&
          text(result).includes('"Build box" before, and the server lost it less than a minute ago') &&
          text(result).includes("try again in about a minute") &&
          text(result).includes('The shared computers now are "Work Mac"'),
      ) &&
        listWithLost.success &&
        text(listWithLost).startsWith('"Work Mac" (') &&
        text(listWithLost).includes('the server lost them: "Build box" less than a minute ago') &&
        !lostLater.success &&
        text(lostLater).includes("the server lost it 12 min ago. Sharing can be off for this server") &&
        !text(lostLater).includes("try again in about a minute") &&
        text(neverShared).startsWith('No shared computer has the name "Laptop"') &&
        !text(neverShared).includes("Build box"),
      { duringCommand, lostByName, lostId, lostById, listWithLost, neverShared, lostLater },
    );

    settings.access = "full";
    client.reconcile();
    await until(() => shared()?.access === "full");
    const before = asked.length;
    const fullWaits: string[] = [];
    const fullRun = await Effect.runPromise(
      runUserComputerTool(
        hub,
        [MEMBER_ID],
        AGENT,
        { action: "run", command: "sleep 4; echo full" },
        "chat",
        false,
        (name) => fullWaits.push(name),
      ),
    );
    check(
      "with full access the host sees the mode, no question is shown and a slow command gives the chat no wait line",
      fullRun.success && text(fullRun).includes("full") && asked.length === before && fullWaits.length === 0,
      { fullRun, questions: asked.length - before, fullWaits },
    );

    const refreshPresence = () => {
      const last = posts.filter((post) => post.route === CLIENT_COMPUTER_ROUTES.presence).at(-1);
      if (last) hub.setPresence(MEMBER_ID, SESSION_ID, decodeClientComputerPresence(last.body));
    };
    socketOpen = false;
    hub.connectionLost(SESSION_ID);
    const forgotten = await until(() => shared() === null);
    refreshPresence();
    const listedAgain = shared() !== null;
    const offlineStarted = Date.now();
    const waiting = tool({ action: "screenshot" });
    await new Promise((wake) => setTimeout(wake, 300));
    socketOpen = true;
    hub.connectionBack(MEMBER_ID, SESSION_ID);
    const afterReconnect = await waiting;
    const reconnectElapsed = Date.now() - offlineStarted;
    check(
      "when the 30 s presence refresh lists the computer again while its live connection is down, an action waits for the connection and then runs",
      forgotten && listedAgain && afterReconnect.success && reconnectElapsed >= 300,
      { forgotten, listedAgain, afterReconnect: text(afterReconnect), reconnectElapsed },
    );

    socketOpen = false;
    const neverDeliveredStarted = Date.now();
    const neverDelivered = await tool({ action: "screenshot" });
    const neverDeliveredElapsed = Date.now() - neverDeliveredStarted;
    const forgottenAfterWait = shared() === null;
    socketOpen = true;
    refreshPresence();
    check(
      "when the live connection does not come back within the reconnect wait, the action fails, the agent hears that the server lost the computer, and the host forgets it",
      !neverDelivered.success &&
        text(neverDelivered).includes("the server lost it") &&
        text(neverDelivered).includes("Do not tell them to change a setting now") &&
        neverDeliveredElapsed >= 2_900 &&
        forgottenAfterWait &&
        shared() !== null,
      { neverDelivered, neverDeliveredElapsed, forgottenAfterWait },
    );

    const longRun = tool({ action: "run", command: `sleep 30 & echo $! > "${join(home, "share.pid")}"; wait` });
    const sharePid = await pidFile("share.pid");
    presenceDown = true;
    machine.name = "bob-mac-blip";
    client.reconcile();
    const blipped = await until(() => presenceFailures === 1);
    presenceDown = false;
    settings.sharing = false;
    client.reconcile();
    const sharingStopped = await longRun;
    const shareEnded = sharePid !== null && (await until(() => !alive(sharePid)));
    check(
      "turning sharing off after a failed presence post still stops a running command and its process, and the agent gets not-shared",
      blipped &&
        !sharingStopped.success &&
        text(sharingStopped).includes("cannot reach a computer of the person") &&
        shareEnded,
      { sharingStopped, sharePid, shareEnded, blipped },
    );

    settings.sharing = true;
    settings.access = "ask";
    client.reconcile();
    await until(() => shared()?.access === "ask");
    const pending = tool({ action: "run", command: "echo should-not-run > never.txt", cwd: "~" });
    const dialogOpen = await until(() => openDialogs === 1);
    settings.sharing = false;
    client.reconcile();
    const stopped = await pending;
    const dialogClosed = await until(() => openDialogs === 0);
    const neverRan = await readFile(join(home, "never.txt")).then(
      () => false,
      () => true,
    );
    check(
      "after full access, ask mode asks again; turning sharing off closes the open question, ends the call and runs nothing",
      dialogOpen &&
        dialogClosed &&
        neverRan &&
        !stopped.success &&
        text(stopped).includes("cannot reach a computer of the person") &&
        shared() === null,
      { stopped, dialogOpen, dialogClosed, neverRan },
    );

    const afterStop = await tool({ action: "screenshot" });
    check(
      "while sharing is off the agent gets not-shared and no command reaches the computer",
      !afterStop.success && text(afterStop) === text(stopped),
      { afterStop },
    );

    const otherMember = await Effect.runPromise(
      runUserComputerTool(hub, ["member-other"], AGENT, { action: "list_machines" }),
    );
    const now = Date.now;
    Date.now = () => now() + 12 * 60_000;
    const laterStop = await tool({ action: "list_machines" });
    Date.now = now;
    check(
      "after a computer is lost, its member's agent learns its name, how long ago and to wait after a recent loss; another member learns nothing of it",
      text(afterStop).includes(`"${machine.name}" less than a minute ago`) &&
        text(afterStop).includes("try again in about a minute") &&
        text(laterStop).includes(`"${machine.name}" 12 min ago`) &&
        !text(laterStop).includes("try again in about a minute") &&
        !text(otherMember).includes(machine.name) &&
        text(otherMember).includes("has not seen a shared computer of this person"),
      { afterStop, laterStop, otherMember },
    );

    const sentHere = await Effect.runPromise(
      runUserComputerTool(hub, [MEMBER_ID], AGENT, { action: "screenshot" }, "chat", true),
    );
    const namedComputer = await Effect.runPromise(
      runUserComputerTool(
        hub,
        [MEMBER_ID],
        AGENT,
        { action: "screenshot", machine: "Office Linux workstation" },
        "chat",
        true,
      ),
    );
    const sentHereList = await Effect.runPromise(
      runUserComputerTool(hub, [MEMBER_ID], AGENT, { action: "list_machines" }, "chat", true),
    );
    check(
      "with no shared computer, list_machines from the computer that runs the agent gives both the own-computer text and the steps to share another computer",
      !sentHereList.success &&
        text(sentHereList).includes("you already run on that computer") &&
        text(sentHereList).includes("Your computer, and make sure that Share this computer with agents is on"),
      { sentHereList },
    );
    check(
      "with no shared computer, a message typed on the computer that runs the agent gets the own-computer text, and a request for another named computer still gets not-shared",
      !sentHere.success &&
        text(sentHere).includes("you already run on that computer") &&
        !namedComputer.success &&
        text(namedComputer) === text(stopped),
      { sentHere, namedComputer },
    );

    settings.sharing = true;
    client.reconcile();
    const cameBack = await until(() => shared() !== null);
    check(
      "a computer that comes back is listed and is no longer lost",
      cameBack &&
        (await tool({ action: "list_machines" })).success &&
        !hub.lostComputers(MEMBER_ID).some(({ name }) => name === machine.name),
      { computers: hub.computers(MEMBER_ID), lost: hub.lostComputers(MEMBER_ID) },
    );
  } finally {
    client.dispose();
    second.dispose();
    hub.dispose();
    await rm(home, { recursive: true, force: true });
    await rm(secondHome, { recursive: true, force: true });
  }

  await checkWindowsPaths();
  await checkUnattended();

  await mkdir(OUT, { recursive: true });
  const passed = checks.every((entry) => entry.passed);
  await writeFile(
    join(OUT, "report.json"),
    `${JSON.stringify({ passed, platform: process.platform, shell: process.env.SHELL ?? null, checks, posts }, null, 2)}\n`,
  );
  process.stdout.write(`report: ${join(OUT, "report.json")}\n`);
  if (!passed) process.exit(1);
}

await main();
