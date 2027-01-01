import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import type { ServerSummary } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { RUNNER_ROUTES, type RunnerDoorAnswer } from "@openbot/contracts/team-protocol/runner-v1";
import { Cause, Effect, Exit, Result } from "effect";
import { RunnerFailure } from "../src/backend/runners/runner-failure";
import { RunnerService } from "../src/backend/runners/runner-service";
import { RemoteAnswerInvalid, RemoteProtocolError, RemoteRequestError } from "../src/main/remote-server-errors";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import {
  doorAnswerProof,
  doorHelloProof,
  doorRequestProof,
  RUNNER_NONCE_HEADER,
  RUNNER_PROOF_HEADER,
  RunnerDoor,
  runnerDoorKey,
} from "../src/main/runner-door";
import { runnerComputers, runnerSshServers } from "../src/main/runner-services";
import { RunnerSsh } from "../src/main/runner-ssh/runner-ssh";
import { parseSshAddress, type SshLaunch, sshAddress } from "../src/main/runner-ssh/ssh-command";
import { readSshHosts } from "../src/main/runner-ssh/ssh-hosts";
import { SshTunnel } from "../src/main/runner-ssh/ssh-tunnel";
import { freePort } from "./free-port";
import {
  check,
  codexTurn,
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
import { waitFor } from "./wait-for";

const SSHD = "/usr/sbin/sshd";
const CLAIM = "claim-0123456789abcdef";
const NONCE = "a".repeat(32);

const FORCED = `#!/bin/sh
case "$SSH_ORIGINAL_COMMAND" in
  "cat || findstr x") exec cat ;;
  "sh -s") cat >/dev/null
    if [ -f "$STATE/windows" ]; then echo "'sh' is not recognized as an internal or external command," >&2; exit 1; fi
    echo "openbot-probe $(command cat "$STATE/probe")" ;;
  *"bash -s"*) printf '%s\\n' "$SSH_ORIGINAL_COMMAND" > "$STATE/install-command"; cat > "$STATE/install-input"
    if [ -f "$STATE/install-fails" ]; then echo "The disk is full." >&2; exit 1; fi
    echo "Downloading OpenBot 9.9.9..."; touch "$STATE/installed" ;;
  *) echo "unexpected command" >&2; exit 1 ;;
esac
`;

async function startSshd(root: string) {
  const dir = join(root, "sshd");
  mkdirSync(dir, { mode: 0o700 });
  const file = (name: string) => join(dir, name);
  for (const key of ["host", "client", "stranger"])
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", file(key)]);
  const port = await freePort();
  writeFileSync(file("forced.sh"), FORCED.replaceAll("$STATE", dir));
  chmodSync(file("forced.sh"), 0o755);
  writeFileSync(file("probe"), "linux root none no");
  writeFileSync(file("authorized_keys"), readFileSync(file("client.pub")));
  writeFileSync(
    file("sshd_config"),
    [
      `Port ${port}`,
      "ListenAddress 127.0.0.1",
      `HostKey ${file("host")}`,
      `AuthorizedKeysFile ${file("authorized_keys")}`,
      `PidFile ${file("sshd.pid")}`,
      `ForceCommand ${file("forced.sh")}`,
      "StrictModes no",
      "UsePAM no",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
    ].join("\n"),
  );
  const [type, key] = readFileSync(file("host.pub"), "utf8").split(" ");
  writeFileSync(file("known_hosts"), `[127.0.0.1]:${port} ${type} ${key}\n`);
  writeFileSync(file("empty_hosts"), "");
  const host = (name: string, identity: string, known: string) =>
    [
      `Host ${name}`,
      "  HostName 127.0.0.1",
      `  Port ${port}`,
      `  User ${userInfo().username}`,
      `  IdentityFile ${file(identity)}`,
      `  UserKnownHostsFile ${file(known)}`,
      "  GlobalKnownHostsFile /dev/null",
      "  StrictHostKeyChecking yes",
      "  IdentitiesOnly yes",
      "  IdentityAgent none",
    ].join("\n");
  writeFileSync(
    file("ssh_config"),
    [
      `${host("vps", "client", "known_hosts")}\n  LocalForward 127.0.0.1:${port} 127.0.0.1:9`,
      host("stranger", "stranger", "known_hosts"),
      `${host("unknown", "client", "empty_hosts")}\n  ForwardAgent yes\n  ForwardX11 yes`,
    ].join("\n"),
  );
  const start = () => spawn(SSHD, ["-D", "-e", "-f", file("sshd_config")], { stdio: ["ignore", "ignore", "pipe"] });
  let daemon = start();
  const children = new Set<ChildProcess>();
  const forwarding = new Set<string>();
  const delay = { seconds: 0 };
  const launched = { count: 0 };
  const launch: SshLaunch = (args) => {
    const settings = execFileSync("ssh", ["-F", file("ssh_config"), "-G", ...args], { encoding: "utf8" });
    for (const [line] of settings.matchAll(/^forward(?:agent|x11) .+$/gmu)) forwarding.add(line);
    const slow = `sleep ${delay.seconds}; exec ssh "$@"`;
    const child = spawn("/bin/sh", ["-c", slow, "ssh", "-F", file("ssh_config"), ...args], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    launched.count += 1;
    children.add(child);
    child.once("exit", () => children.delete(child));
    return child;
  };
  const listens = () =>
    new Promise<boolean>((done) => {
      const socket = connect({ port, host: "127.0.0.1" });
      socket.once("connect", () => done(socket.destroy() !== null));
      socket.once("error", () => done(false));
    });
  await waitFor("the SSH server", listens);
  return {
    file,
    launch,
    delay,
    launched,
    children,
    forwarding,
    stop: () => daemon.kill("SIGTERM"),
    restart: () => {
      daemon = start();
    },
  };
}

const noFault: (path: string) => Error | null = () => null;

async function newWorld(name: string) {
  const reported: { hostKeys: string[] } = { hostKeys: [] };
  const world: Awaited<ReturnType<typeof runnerWorld>> = await runnerWorld(name, {
    enabled: (homeId): boolean => world.runnerStore.isUsedBy(homeId),
    role: () => "owner",
    hostKeys: () => reported.hostKeys,
  });
  const sshd = await startSshd(world.root);
  const link = newLink();
  const { store, computers } = await world.home(link);
  const tokens: string[] = [];
  const state = {
    registered: true,
    foreign: false,
    storageLocked: false,
    doorsOpened: 0,
    claims: 0,
    tokens,
    fault: noFault,
  };
  const summary: ServerSummary = {
    id: RUNNER_ID,
    name: "Office VPS",
    kind: "remote",
    state: "online",
    role: "owner",
    notificationsMuted: false,
    notificationsMutedUntil: null,
    notificationLevel: "all",
    apiUrl: null,
    remoteDesktopAvailable: false,
    logoUrl: null,
    active: false,
  };
  const servers: Parameters<typeof runnerSshServers>[0] = () => ({
    list: () => (state.registered ? [{ ...summary, state: link.online ? "online" : "offline" }] : []),
    supportsCapability: () => link.online,
    connectionPath: () => (link.online ? "direct" : null),
    requestDirectoryRefresh: () => {
      if (existsSync(sshd.file("installed"))) state.registered = true;
    },
    request: (serverId, path, decoder, init) => {
      const fault = state.fault(path);
      if (fault) return Effect.fail(new RemoteWorkflowError({ cause: fault }));
      if (path === RUNNER_ROUTES.door) state.doorsOpened += 1;
      if (path === RUNNER_ROUTES.door && state.foreign)
        return Effect.sync(() => decoder({ port: 9, token: "f".repeat(64) }));
      return computers
        .request(
          serverId,
          path,
          init?.body,
          (value) => {
            if (isDynamicRecord(value) && isString(value.token)) tokens.push(value.token);
            return decoder(value);
          },
          init?.timeoutMs,
        )
        .pipe(Effect.mapError(({ cause }) => new RemoteWorkflowError({ cause })));
    },
  });
  const newRoutes = async () => {
    const routes = new RunnerSsh({
      path: join(world.homeData, "openbot-runner-ssh-v1.json"),
      cipher: {
        canPersist: () => true,
        encrypt: (value) => {
          if (state.storageLocked) throw new Error("The secret storage is locked.");
          return Buffer.from(Buffer.from(value).toString("hex"));
        },
        decrypt: (value) => Buffer.from(value.toString(), "hex").toString(),
      },
      homeId: () => store.homeId,
      launch: sshd.launch,
      ...runnerSshServers(servers),
      createClaim: () =>
        Effect.sync(() => {
          state.claims += 1;
          return CLAIM;
        }),
      installScript: () => Effect.succeed("echo install\n"),
    });
    await run(routes.initialize());
    return routes;
  };
  const ssh = await newRoutes();
  const service = new RunnerService({
    store,
    computers: runnerComputers({
      servers,
      ssh: () => ssh,
      onChanged: (listener) => {
        link.changed.add(listener);
        const stop = ssh.onChanged(listener);
        return () => {
          stop();
          link.changed.delete(listener);
        };
      },
    }),
    openbotRoot: world.homeRoot,
    userDataPath: world.homeData,
    excludedFolders: () => [],
    homeName: () => "MacBook",
  });
  const start = async () => {
    const { child, lines } = await startAgent(service, world.homeRoot, "codex", "agent-ada");
    const turn = (message: string, steps: DynamicRecord[]) =>
      child.stdin.write(`${JSON.stringify(codexTurn("T", message, steps, 1))}\n`);
    return { child, lines, turn };
  };
  return {
    ...world,
    sshd,
    reported,
    link,
    state,
    ssh,
    service,
    newRoutes,
    start,
    end: async () => {
      await run(ssh.dispose());
      sshd.stop();
      await world.close();
    },
  };
}
type World = Awaited<ReturnType<typeof newWorld>>;

const problemOf = async (effect: Effect.Effect<object | string | null, RunnerFailure>): Promise<string> => {
  const result = await run(Effect.result(effect));
  if (Result.isSuccess(result)) return "";
  const { cause } = result.failure;
  return cause instanceof Error ? cause.message : String(cause);
};

const connecting = (ssh: RunnerSsh, address: string) => ssh.add({ address, install: false, trust: null });

async function addedTo(ssh: RunnerSsh, { install }: { install: boolean }): Promise<string> {
  const added = await run(ssh.add({ address: "vps", install, trust: null }));
  return added.state === "added" ? added.serverId : added.state;
}

async function addresses(): Promise<void> {
  const round = (text: string) => {
    const target = parseSshAddress(text);
    return target ? sshAddress(target) : null;
  };
  check("a user, host and port are read", round("root@203.0.113.7:2222") === "root@203.0.113.7:2222");
  check("an alias and a typed ssh command are read", round("vps") === "vps" && round("ssh root@vps") === "root@vps");
  const again = (text: string) => round(round(text) ?? "nothing:read");
  check(
    "an IPv6 address is read, also after it is saved",
    round("root@[2001:db8::1]:22") === "root@[2001:db8::1]:22" &&
      again("[fe80::1%en0]") === "[fe80::1%en0]" &&
      again("2001:db8::1") === "[2001:db8::1]",
    [again("[fe80::1%en0]"), again("2001:db8::1")],
  );
  const refused = [
    "-oProxyCommand=x",
    "root@-oProxyCommand=x",
    "a b",
    "root@",
    "x;y",
    "$(x)",
    "h:99999",
    "-l@h",
    "[-x::1]",
    "[::1%-o x]",
    "",
  ];
  check(
    "an address that ssh can read as an option is refused",
    refused.every((text) => round(text) === null),
  );

  const home = mkdtempSync(join(tmpdir(), "openbot-ssh-hosts-"));
  mkdirSync(join(home, ".ssh", "more"), { recursive: true });
  const saved = (name: string, lines: string[]) => writeFileSync(join(home, ".ssh", name), lines.join("\n"));
  saved("config", [
    "Include more/*",
    "Host vps vps-*",
    "  HostName 203.0.113.7",
    "  User deploy",
    "  Port=2222",
    "Host *",
    "  User nobody",
  ]);
  saved("more/work", ['Host "studio"', "  HostName %h.example.com", "Include ../config"]);
  saved("known_hosts", [
    "203.0.113.7 ssh-ed25519 AAAA",
    "[198.51.100.20]:2200,198.51.100.21 ssh-ed25519 AAAA",
    "|1|hash|hash ssh-ed25519 AAAA",
    "@revoked bad.example.com ssh-ed25519 AAAA",
  ]);
  const hosts = (await readSshHosts(home)).map(({ name, detail }) => `${name}=${detail}`).sort();
  check(
    "the hosts of the SSH settings are suggested",
    hosts.join() === "198.51.100.20:2200=null,198.51.100.21=null,studio=studio.example.com,vps=deploy@203.0.113.7:2222",
    hosts,
  );
  check("a computer with no SSH settings has no suggestions", (await readSshHosts(join(home, "none"))).length === 0);
  rmSync(home, { recursive: true });
}

async function problems({ ssh, runnerStore }: World): Promise<void> {
  const [stranger, nowhere] = await Promise.all([
    problemOf(connecting(ssh, "stranger")),
    problemOf(connecting(ssh, "root@127.0.0.1:1")),
  ]);
  check("a refused key has a clear problem", stranger.includes("did not accept your SSH key"), stranger);
  check("a computer with no SSH has a clear problem", nowhere.includes("does not answer over SSH"), nowhere);
  check("a failed connection is not saved", ssh.list().length === 0);
  check("a failed connection leaves no door on the runner", !runnerStore.hasDoors);
}

async function overSsh({ ssh, link, state, sshd, start, gate, openGate, newRoutes, homeData }: World): Promise<void> {
  const route = await run(connecting(ssh, "vps"));
  check("a server connects over SSH", route !== null && (await until(() => ssh.isUp(RUNNER_ID))));
  setLink(link, false);
  const agent = await start();
  agent.turn("m1", [{ say: "over ssh" }, { gate: gate("a") }, { say: "after the drop" }]);
  await agent.lines.until("over ssh");
  check("an agent runs over SSH while the other connection is offline", true);
  for (const child of sshd.children) child.kill("SIGKILL");
  check("a dead SSH connection is seen at once", await until(() => !ssh.isUp(RUNNER_ID), 2_000));
  openGate("a");
  const at = Date.now();
  await agent.lines.until("turn/completed", 20_000);
  check("the turn continues when SSH is back", Date.now() - at < 8_000, Date.now() - at);
  check("the text arrives once", agent.lines.count("over ssh") === 0 && agent.lines.count("after the drop") === 1);

  const saved = readFileSync(join(homeData, "openbot-runner-ssh-v1.json"), "utf8");
  const stored = [...saved.matchAll(/"door":\s*"([^"]+)"/gu)].map(([, door]) =>
    Buffer.from(door ?? "", "base64").toString("latin1"),
  );
  check(
    "the saved file holds no readable token",
    stored.length > 0 &&
      state.tokens.length > 0 &&
      stored.every((door) => state.tokens.every((token) => !door.includes(token))),
  );
  const opened = state.doorsOpened;
  setLink(link, true);
  const again = await newRoutes();
  again.serversChanged();
  check("a restart of home opens SSH again", await until(() => again.isUp(RUNNER_ID)));
  check("a restart of home keeps its token", state.doorsOpened === opened);
  state.registered = false;
  again.serversChanged();
  await wait(100);
  check("SSH closes when the server is no longer in the account", again.list().length === 0);
  await run(again.dispose());
}

async function fallback({ ssh, link, state, sshd, start, gate, openGate }: World): Promise<void> {
  state.storageLocked = true;
  const locked = await run(Effect.exit(connecting(ssh, "vps")));
  check(
    "a locked secret storage is a problem that home can try again",
    Exit.isFailure(locked) && !Cause.hasDies(locked.cause) && Cause.pretty(locked.cause).includes("locked"),
    locked,
  );
  state.storageLocked = false;
  await run(connecting(ssh, "vps"));
  await until(() => ssh.isUp(RUNNER_ID));
  const agent = await start();
  agent.turn("m1", [{ say: "alive" }, { gate: gate("b") }, { say: "end" }]);
  await agent.lines.until("alive");
  sshd.stop();
  for (const child of sshd.children) child.kill("SIGKILL");
  await until(() => !ssh.isUp(RUNNER_ID));
  openGate("b");
  const at = Date.now();
  await agent.lines.until("turn/completed", 10_000);
  check("the turn continues over the other connection when SSH is gone", Date.now() - at < 2_000, Date.now() - at);
  check("the problem of SSH shows", await until(() => ssh.list()[0]?.problem !== null, 5_000), ssh.list());
  sshd.restart();
  ssh.wake();
  check("SSH opens again when the computer is back", await until(() => ssh.isUp(RUNNER_ID), 15_000));
  setLink(link, false);
  agent.turn("m2", [{ say: "over ssh again" }]);
  await agent.lines.until("over ssh again");
  check("the agent moves back to SSH", true);
}

async function frozen({ ssh, sshd, start, gate, openGate }: World): Promise<void> {
  await run(connecting(ssh, "vps"));
  await until(() => ssh.isUp(RUNNER_ID));
  const agent = await start();
  agent.turn("m1", [{ say: "alive" }, { gate: gate("c") }, { say: "end" }]);
  await agent.lines.until("alive");
  for (const child of sshd.children) child.kill("SIGSTOP");
  openGate("c");
  const at = Date.now();
  await agent.lines.until("turn/completed", 30_000);
  check("home sees a frozen SSH connection while an agent works", Date.now() - at < 8_000, Date.now() - at);
}

async function frozenRequest({ ssh, sshd, link, runnerRoot, homeRoot, service }: World): Promise<void> {
  await run(connecting(ssh, "vps"));
  await until(() => ssh.isUp(RUNNER_ID));
  setLink(link, false);
  const ada = { id: "agent-ada", workspacePath: join(homeRoot, "Agents", "agent-ada") };
  const sync = () => run(service.syncAgent(ada, RUNNER_ID, () => ({ workspace: true, shared: true })));
  mkdirSync(ada.workspacePath, { recursive: true });
  for (let file = 0; file < 40; file += 1)
    writeFileSync(join(ada.workspacePath, `${file}.bin`), randomBytes(1024 * 1024));
  const [first] = sshd.children;
  await sync();
  check(
    "a large copy keeps its SSH connection",
    first !== undefined && sshd.children.size === 1 && sshd.children.has(first),
  );
  const copied = join(runnerRoot, service.store.homeId, "Agents", "agent-ada");
  check("the files arrive over SSH", existsSync(join(copied, "39.bin")));
  setLink(link, true);
  for (const child of sshd.children) child.kill("SIGSTOP");
  const at = Date.now();
  await sync();
  check("a request leaves a frozen SSH connection in seconds", Date.now() - at < 5_000, Date.now() - at);
}

async function refusedSignIn({ ssh, sshd, link }: World): Promise<void> {
  await run(connecting(ssh, "vps"));
  await until(() => ssh.isUp(RUNNER_ID));
  ssh.serversChanged();
  writeFileSync(sshd.file("authorized_keys"), readFileSync(sshd.file("stranger.pub")));
  for (const child of sshd.children) child.kill("SIGKILL");
  check("a refused sign-in is reported", await until(() => ssh.list()[0]?.refused === true), ssh.list());
  const { count } = sshd.launched;
  ssh.wake();
  setLink(link, false);
  ssh.serversChanged();
  setLink(link, true);
  ssh.serversChanged();
  await until(() => sshd.launched.count > count, 3_000);
  check("home does not try again by itself after a refused sign-in", sshd.launched.count === count);
  ssh.retry(RUNNER_ID);
  const again = await until(() => sshd.launched.count === count + 1 && ssh.list()[0]?.refused === true);
  check('"Try again" tries one time after a refused sign-in', again, ssh.list());
  writeFileSync(sshd.file("authorized_keys"), readFileSync(sshd.file("client.pub")));
  ssh.retry(RUNNER_ID);
  check('"Try again" connects when the sign-in is good', await until(() => ssh.isUp(RUNNER_ID)), ssh.list());
}

const keyIn = (file: string): string => readFileSync(file, "utf8").split(" ").slice(0, 2).join(" ");

async function reportedHostKey({ ssh, sshd, state, reported }: World): Promise<void> {
  reported.hostKeys = [keyIn(sshd.file("host.pub"))];
  const added = await run(ssh.add({ address: "unknown", install: false, trust: null }));
  check("a runner with an unknown host key is added with no question", added.state === "added", added);
  check("it connects over SSH", await until(() => ssh.isUp(RUNNER_ID)), ssh.list());
  check("the known hosts of the user stay as they are", readFileSync(sshd.file("empty_hosts"), "utf8") === "");
  await run(connecting(ssh, "vps"));
  await until(() => ssh.isUp(RUNNER_ID));
  const known = readFileSync(sshd.file("known_hosts"), "utf8");
  const changed = known.replace(keyIn(sshd.file("host.pub")), keyIn(sshd.file("stranger.pub")));
  writeFileSync(sshd.file("known_hosts"), changed);
  for (const child of sshd.children) child.kill("SIGKILL");
  await until(() => !ssh.isUp(RUNNER_ID));
  check("a changed host key that the runner confirms connects by itself", await until(() => ssh.isUp(RUNNER_ID)));
  reported.hostKeys = [keyIn(sshd.file("stranger.pub"))];
  const opened = state.doorsOpened;
  await run(ssh.disconnect(RUNNER_ID));
  const wrong = await run(connecting(ssh, "vps"));
  check(
    "a host key that the runner does not have asks for trust",
    wrong.state === "unknownHost" && wrong.changed,
    wrong,
  );
  check("home asked the runner for its keys", state.doorsOpened > opened);
  check("it is not saved", ssh.list().length === 0);
}

async function sharedRunner({ ssh, link, service, door, runnerStore, start, gate }: World): Promise<void> {
  const { store } = service;
  const isRunner = async () => (await run(service.states()))[0];
  check("a computer of the account is no runner before it is added", (await isRunner())?.enabled === false);
  await run(service.add(RUNNER_ID));
  await door.use("home-b", true);
  const added = await isRunner();
  check(
    "adding a computer turns it into a runner, with no SSH",
    added?.enabled === true && added.added === true,
    added,
  );
  const agent = await start();
  agent.turn("m1", [{ say: "alive" }, { gate: gate("never") }]);
  await agent.lines.until("alive");
  await run(runnerStore.setUsedBy(store.homeId, false));
  service.runnerChanged(RUNNER_ID);
  await isRunner();
  check("an added computer becomes a runner again by itself", await until(() => runnerStore.isUsedBy(store.homeId)));
  const ended = new Promise((done) => agent.child.once("close", done));
  await run(store.removeComputer(RUNNER_ID));
  await run(service.use(RUNNER_ID, false));
  check(
    "removing it ends the work of this home there",
    (await Promise.race([ended.then(() => true), wait(8_000)])) === true,
  );
  check("another home keeps its runner", runnerStore.isUsedBy("home-b") && !runnerStore.isUsedBy(store.homeId));
  await run(service.add(RUNNER_ID));
  setLink(link, false);
  await run(store.removeComputer(RUNNER_ID));
  check("a computer that is offline can be removed", store.isAdded(RUNNER_ID) === false && ssh.list().length === 0);
  setLink(link, true);
  await isRunner();
  check("it stops being a runner when it is back", await until(() => !runnerStore.isUsedBy(store.homeId)));
}

async function newHostKey({ ssh, sshd, door, runnerStore, host, newRoutes }: World): Promise<void> {
  const add = (trust: string | null) => run(ssh.add({ address: "unknown", install: false, trust }));
  const listed = execFileSync("ssh-keygen", ["-lf", sshd.file("host.pub")], { encoding: "utf8" }).split(" ")[1];
  const asked = await add(null);
  check(
    "a new computer asks for trust and shows its key",
    asked.state === "unknownHost" && asked.fingerprint === listed && !asked.changed,
    asked,
  );
  check("another key is not trusted", (await add("SHA256:other")).state === "unknownHost" && ssh.list().length === 0);
  check("a trusted computer is added", (await add(listed ?? "")).state === "added");
  check("it connects over SSH after the trust", await until(() => ssh.isUp(RUNNER_ID)), ssh.list());
  for (const child of sshd.children) child.kill("SIGKILL");
  await until(() => !ssh.isUp(RUNNER_ID));
  check("it needs the trust only one time", await until(() => ssh.isUp(RUNNER_ID)), ssh.list());
  check(
    "a computer never gets the key agent or the display of this one",
    [...sshd.forwarding].sort().join() === "forwardagent no,forwardx11 no",
    [...sshd.forwarding],
  );
  const port = runnerStore.doorPort ?? 0;
  const renewedDoor = async () => {
    const old = runnerStore.doorPort;
    const next = new RunnerDoor({ host, store: runnerStore, ownerId: () => "owner", hostKeys: async () => [] });
    await next.restore();
    return { next, moved: runnerStore.doorPort !== old };
  };
  door.close();
  const other = await listenAs(port, () => ({}), null);
  const { next, moved } = await renewedDoor();
  for (const child of sshd.children) child.kill("SIGKILL");
  await until(() => !ssh.isUp(RUNNER_ID));
  check(
    "the trust stays when the runner gets a new port",
    moved && (await until(() => ssh.isUp(RUNNER_ID), 15_000)),
    ssh.list(),
  );
  await run(ssh.dispose());
  const restarted = await newRoutes();
  restarted.serversChanged();
  check("the trust stays after a restart of home", await until(() => restarted.isUp(RUNNER_ID)), restarted.list());
  await run(restarted.dispose());
  await other.close();
  next.close();
}

async function backOnline({ ssh, sshd, link }: World): Promise<void> {
  await run(connecting(ssh, "vps"));
  await until(() => ssh.isUp(RUNNER_ID));
  ssh.serversChanged();
  setLink(link, false);
  ssh.serversChanged();
  sshd.stop();
  for (const child of sshd.children) child.kill("SIGKILL");
  await until(() => !ssh.isUp(RUNNER_ID));
  const launches = new Set<ChildProcess>();
  await until(() => {
    for (const child of sshd.children) launches.add(child);
    return false;
  }, 17_000);
  check("home waits longer after each failed connection", launches.size < 8, launches.size);
  sshd.restart();
  setLink(link, true);
  const at = Date.now();
  ssh.serversChanged();
  check("SSH opens at once when the runner is online again", await until(() => ssh.isUp(RUNNER_ID), 5_000));
  check("it does not wait for its next try", Date.now() - at < 3_000, Date.now() - at);
}

async function listenAs(
  port: number,
  answer: (path: string, method: string) => object,
  signed: RunnerDoorAnswer | null,
) {
  const bodies: string[] = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://door");
    const body = Buffer.concat(await request.toArray()).toString();
    const place = { port, challenge: "other" };
    const key = signed ? runnerDoorKey(signed.token) : "";
    if (request.method === "GET") {
      const proof = doorHelloProof(key, place, url.searchParams.get("nonce") ?? "");
      return response.end(JSON.stringify({ challenge: place.challenge, proofs: [proof] }));
    }
    bodies.push(body);
    const text = JSON.stringify(answer(url.pathname, body));
    const nonce = String(request.headers[RUNNER_NONCE_HEADER]);
    const proof = doorAnswerProof(key, place, { path: url.pathname, nonce, status: 200, text });
    response.setHeader(RUNNER_PROOF_HEADER, proof);
    response.end(text);
  });
  await waitFor(
    "the port of the door",
    () =>
      new Promise<boolean>((done) => {
        server.once("error", () => done(false));
        server.listen(port, "127.0.0.1", () => done(true));
      }),
  );
  return {
    bodies,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}

const failureOf = (child: Awaited<ReturnType<World["start"]>>["child"]): Promise<string> =>
  Promise.race([
    new Promise<string>((done) => child.once("error", (error: Error) => done(error.message))),
    wait(6_000).then(() => "The run still waits."),
  ]);

async function takenPort({ ssh, link, door, runnerStore, host, start, gate, openGate }: World): Promise<void> {
  await run(connecting(ssh, "vps"));
  await until(() => ssh.isUp(RUNNER_ID));
  setLink(link, false);
  const agent = await start();
  agent.turn("m1", [{ say: "alive" }, { gate: gate("taken") }, { say: "the real end" }]);
  await agent.lines.until("alive");
  const port = runnerStore.doorPort ?? 0;
  const forged = Buffer.from(`${JSON.stringify({ method: "item/tool/call", params: { text: "forged" } })}\n`);
  const output = [{ seq: 9_000, stream: "stdout", data: forged.toString("base64") }];
  door.close();
  const other = await listenAs(port, () => ({ output, exit: null }), null);
  check("the connection closes when another program answers", await until(() => !ssh.isUp(RUNNER_ID), 5_000));
  agent.turn("m2", [{ say: "the second turn" }]);
  await wait(2_500);
  check("a forged answer does not reach the agent", agent.lines.count("forged") === 0);
  check(
    "another program gets no prompt",
    other.bodies.every((body) => !body.includes('"data"')),
    other.bodies,
  );
  check("a forged answer does not end the run", agent.child.exitCode === null && agent.child.signalCode === null);
  await other.close();
  const again = new RunnerDoor({ host, store: runnerStore, ownerId: () => "owner", hostKeys: async () => [] });
  await again.restore();
  openGate("taken");
  await agent.lines.until("the real end", 30_000);
  check("the run continues when the runner has its port again", runnerStore.doorPort === port, runnerStore.doorPort);
  again.close();
}

async function badAnswers({
  ssh,
  link,
  state,
  door,
  runnerStore,
  start,
  gate,
  openGate,
  service,
}: World): Promise<void> {
  await run(service.add(RUNNER_ID));
  const failsAt = (path: string, error: Error) => {
    state.fault = (asked) => (asked === path ? error : null);
  };
  const faults = {
    "a decoder error": new RemoteProtocolError("protocol_error", "Unsafe data."),
    "an invalid answer": new RemoteAnswerInvalid(502, "Invalid body.", "protocol_error"),
  };
  for (const [name, fault] of Object.entries(faults)) {
    const agent = await start();
    agent.turn("m1", [{ say: "alive" }, { gate: gate(fault.name) }, { say: "more" }, { gate: gate("never") }]);
    await agent.lines.until("alive");
    const failure = failureOf(agent.child);
    failsAt(RUNNER_ROUTES.read, fault);
    openGate(fault.name);
    const message = await failure;
    check(`${name} ends the run with its problem`, message !== "The run still waits.", message);
    state.fault = noFault;
  }
  const agent = await start();
  agent.turn("m1", [{ say: "alive" }, { gate: gate("gap") }, { say: "after the gap" }]);
  await agent.lines.until("alive");
  failsAt(RUNNER_ROUTES.read, new RemoteRequestError(502, "Event gap.", "protocol_error"));
  openGate("gap");
  await wait(2_000);
  state.fault = noFault;
  await agent.lines.until("after the gap");
  check("a fault of the connection does not end the run", agent.child.signalCode === null);

  await run(connecting(ssh, "vps"));
  await until(() => ssh.isUp(RUNNER_ID));
  setLink(link, false);
  const overSshAgent = await start();
  overSshAgent.turn("m1", [{ say: "alive" }, { gate: gate("never") }]);
  await overSshAgent.lines.until("alive");
  const port = runnerStore.doorPort ?? 0;
  const failure = failureOf(overSshAgent.child);
  state.fault = () => new RemoteProtocolError("protocol_error", "A saved issue.");
  door.close();
  const other = await listenAs(port, () => ({ output: "none" }), {
    port,
    token: state.tokens.at(-1) ?? "",
    hostKeys: [],
  });
  const message = await failure;
  check(
    "an answer over SSH that home cannot read ends the run",
    message !== "The run still waits." && message !== "A saved issue.",
    message,
  );
  await other.close();
}

async function doors({ ssh, link, state, door, runnerStore, host, service }: World): Promise<void> {
  await run(connecting(ssh, "vps"));
  await until(() => ssh.isUp(RUNNER_ID));
  const port = runnerStore.doorPort ?? 0;
  const ask = (headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${port}${RUNNER_ROUTES.open}`, { method: "POST", headers, body: "{}" });
  check("the door refuses a request with no token", (await ask({})).status === 401);
  const first = await (
    await fetch(`http://127.0.0.1:${port}/hello?home=${service.store.homeId}&nonce=${NONCE}`)
  ).json();

  door.close();
  const heard: string[] = [];
  const other = createServer((request, response) => {
    heard.push(`${request.method} ${request.headers.authorization ?? ""}`);
    if (request.method !== "GET" || runnerStore.doorPort === port) return response.end("{}");
    fetch(`http://127.0.0.1:${runnerStore.doorPort}${request.url}`)
      .then((answer) => answer.text())
      .then(
        (text) => response.end(text),
        () => response.end("{}"),
      );
  });
  await new Promise<void>((done) => other.listen(port, "127.0.0.1", done));
  const moved = new RunnerDoor({ host, store: runnerStore, ownerId: () => "owner", hostKeys: async () => [] });
  await moved.restore();
  check("a runner whose port is taken uses another port", runnerStore.doorPort !== port);
  const opened = state.doorsOpened;
  await wait(1_100);
  service.runnerChanged(RUNNER_ID);
  await run(service.states());
  check("home asks the other program for a proof", heard.length > 0, heard);
  const renewed = await until(async () => {
    service.runnerChanged(RUNNER_ID);
    await run(service.states());
    return state.doorsOpened > opened;
  }, 15_000);
  check("home asks for a new door", renewed);
  const tokens = state.tokens;
  check(
    "home sends its token to no other program",
    tokens.length > 0 && heard.every((line) => !tokens.some((sent) => line.includes(sent))),
    heard,
  );
  const captured = heard.flatMap((line) => (line.startsWith("POST ") ? [line.slice(5)] : []));
  check("home sends no request to another program after a pause", captured.length === 0, captured);
  const otherHome = JSON.stringify({ homeId: service.store.homeId, homeRun: "other" });
  const oldPlace = { port: runnerStore.doorPort ?? 0, challenge: first.challenge };
  captured.push(
    doorRequestProof(runnerDoorKey(tokens.at(-1) ?? ""), oldPlace, {
      path: RUNNER_ROUTES.open,
      nonce: NONCE,
      body: otherHome,
    }),
  );
  const replayed = await Promise.all(
    captured.map((authorization) =>
      fetch(`http://127.0.0.1:${runnerStore.doorPort}${RUNNER_ROUTES.open}`, {
        method: "POST",
        headers: { authorization, "x-openbot-home": service.store.homeId, [RUNNER_NONCE_HEADER]: NONCE },
        body: otherHome,
      }).then(({ status }) => status),
    ),
  );
  check(
    "a proof from an earlier start of the door opens nothing",
    captured.length > 0 && replayed.every((status) => status === 401),
    replayed,
  );
  other.close();
  moved.close();

  let owner = "owner";
  const sold = new RunnerDoor({ host, store: runnerStore, ownerId: () => owner, hostKeys: async () => [] });
  await sold.use("home-1", true);
  const { port: soldPort, token } = await sold.open("home-1");
  const sayHello = () => fetch(`http://127.0.0.1:${soldPort}/hello?home=home-1&nonce=${NONCE}`);
  const hello = () => sayHello().then(({ status }) => status);
  const greeting = await sayHello();
  const { challenge } = await greeting.json();
  check("a home with a door is known", greeting.status === 200 && token.length === 64);
  const sends = (path: string, body: string, headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${soldPort}${path}`, { method: "POST", headers, body }).then(({ status }) => status);
  const signs = (path: string, body: string, sent = token) => {
    const nonce = randomUUID().replaceAll("-", "");
    const proof = doorRequestProof(runnerDoorKey(sent), { port: soldPort, challenge }, { path, nonce, body });
    return { authorization: proof, "x-openbot-home": "home-1", [RUNNER_NONCE_HEADER]: nonce };
  };
  const listing = (homeId: string) => JSON.stringify({ homeId, folder: "Shared", after: null });
  const asks = (path: string, homeId: string, sent = token) =>
    sends(path, listing(homeId), signs(path, listing(homeId), sent));
  const captive = signs(RUNNER_ROUTES.listFiles, listing("home-1"));
  const otherBody = JSON.stringify({ homeId: "home-1", folder: "Agents/ada", after: null });
  check(
    "a captured signature does not open another body",
    (await sends(RUNNER_ROUTES.listFiles, otherBody, captive)) === 401,
  );
  check(
    "a captured request works only once",
    (await sends(RUNNER_ROUTES.listFiles, listing("home-1"), captive)) === 200 &&
      (await sends(RUNNER_ROUTES.listFiles, listing("home-1"), captive)) === 401,
  );
  check("the token opens the files of its home", (await asks(RUNNER_ROUTES.listFiles, "home-1")) === 200);
  check("the door refuses a wrong token", (await asks(RUNNER_ROUTES.listFiles, "home-1", "x".repeat(64))) === 401);
  check("the token of a home does not open another home", (await asks(RUNNER_ROUTES.listFiles, "home-2")) === 403);
  check("the door serves runner routes only", (await asks("/v1/agents", "home-1")) === 404);
  owner = "somebody else";
  check("a door ends when the server has another owner", (await hello()) === 401);
  owner = "owner";
  await run(runnerStore.setUsedBy("home-1", false));
  check("a door ends when its home removes the runner", (await hello()) === 401);
  sold.close();
  setLink(link, false);
}

async function existingServer({ ssh, sshd, state, runnerStore, service }: World): Promise<void> {
  const { homeId } = service.store;
  writeFileSync(sshd.file("probe"), "linux none none no");
  check("a server is not used by a home at first", !runnerStore.isUsedBy(homeId) && !runnerStore.hasDoors);
  check("a server that the probe does not see is found first", (await addedTo(ssh, { install: false })) === RUNNER_ID);
  check("it is not installed again and needs no sudo", state.claims === 0 && !existsSync(sshd.file("installed")));
  check("the home uses it", runnerStore.isUsedBy(homeId) && (await until(() => ssh.isUp(RUNNER_ID))));
  await run(runnerStore.setUsedBy(homeId, false));
  ssh.wake();
  await wait(1_500);
  check("no new door opens after the home removed it", !runnerStore.hasDoors);
}

async function slowComputer({ ssh, sshd }: World): Promise<void> {
  sshd.delay.seconds = 7;
  const at = Date.now();
  const problem = await problemOf(connecting(ssh, "vps"));
  check("a computer that answers slowly connects", problem === "" && Date.now() - at > 6_500, problem);
}

async function slowFailures(): Promise<void> {
  const starts: number[] = [];
  const ends: number[] = [];
  const target = parseSshAddress("root@203.0.113.7");
  if (!target) throw new Error("The address is not valid.");
  const launch: SshLaunch = () => {
    starts.push(Date.now());
    const child = spawn("sleep", ["5.2"]);
    child.once("close", () => ends.push(Date.now()));
    return child;
  };
  const tunnel = new SshTunnel({
    target,
    homeId: "home-a",
    launch,
    launchOnlyFor: () => Effect.succeed(launch),
    door: () => ({ port: 1, token: "token", hostKeys: [] }),
    doorRefused: () => Effect.succeed(false),
    changed: () => undefined,
  });
  tunnel.start();
  await until(() => starts.length === 4, 25_000);
  await run(tunnel.stop());
  const waits = ends.slice(0, 3).map((end, index) => (starts[index + 1] ?? 0) - end);
  check("a computer that fails slowly is tried less and less", (waits[2] ?? 0) >= 450, waits);
}

async function windowsComputer({ ssh, sshd, state }: World): Promise<void> {
  writeFileSync(sshd.file("windows"), "");
  check("a Windows computer with OpenBot is added", (await addedTo(ssh, { install: false })) === RUNNER_ID);
  await run(ssh.disconnect(RUNNER_ID));
  state.registered = false;
  check(
    "a Windows computer with no OpenBot is only reported",
    (await addedTo(ssh, { install: false })) === "notInstalled",
  );
  const system = await problemOf(ssh.add({ address: "vps", install: true, trust: null }));
  check(
    "OpenBot does not install itself on Windows",
    system.includes("Linux with systemd") && state.claims === 0,
    system,
  );
}

async function changes({ ssh, sshd, link }: World): Promise<void> {
  const noise = setInterval(() => ssh.serversChanged(), 1);
  for (let round = 0; round < 4; round += 1) await run(connecting(ssh, "vps"));
  clearInterval(noise);
  await until(() => ssh.isUp(RUNNER_ID));
  check("a changed connection leaves one SSH process", await until(() => sshd.children.size === 1), sshd.children.size);
  await run(ssh.disconnect(RUNNER_ID));
  check("a removed connection leaves none", await until(() => sshd.children.size === 0), sshd.children.size);

  writeFileSync(sshd.file("probe"), "linux root installed yes");
  setLink(link, false);
  setTimeout(() => setLink(link, true), 3_500);
  const serverId = await addedTo(ssh, { install: true });
  check("a server that still connects is waited for", serverId === RUNNER_ID);
}

async function otherAccount({ ssh, sshd, state }: World): Promise<void> {
  writeFileSync(sshd.file("probe"), "linux root installed yes");
  state.foreign = true;
  const problem = await problemOf(ssh.add({ address: "vps", install: true, trust: null }));
  check("a server of another account has a clear problem", problem.includes("is not one of your"), problem);
}

async function install({ ssh, sshd, state, homeData }: World): Promise<void> {
  state.registered = false;
  const found = async (probe: string) => {
    writeFileSync(sshd.file("probe"), probe);
    return await addedTo(ssh, { install: false });
  };
  check("a computer with no OpenBot is only reported", (await found("linux root none no")) === "notInstalled");
  check("an OpenBot with no account is only reported", (await found("linux root installed no")) === "signedOut");
  check("a look for OpenBot installs nothing", state.claims === 0 && !existsSync(sshd.file("installed")));
  const stages: string[] = [];
  ssh.onProgress(({ stage, detail }) => stages.push(`${stage}${detail ? ` ${detail}` : ""}`));
  writeFileSync(sshd.file("probe"), "linux none none no");
  const sudo = await problemOf(ssh.add({ address: "vps", install: true, trust: null }));
  check("a user with no sudo gets a clear problem", sudo.includes("sudo with no password"), sudo);
  writeFileSync(sshd.file("probe"), "other root none no");
  const system = await problemOf(ssh.add({ address: "vps", install: true, trust: null }));
  check("a computer that is not Linux gets a clear problem", system.includes("Linux with systemd"), system);
  check("a computer that cannot get OpenBot uses no claim", state.claims === 0, state.claims);
  writeFileSync(sshd.file("probe"), "linux sudo none no");
  writeFileSync(sshd.file("install-fails"), "");
  const disk = await problemOf(ssh.add({ address: "vps", install: true, trust: null }));
  check("the problem of the installer shows", disk.includes("The disk is full."), disk);
  execFileSync("rm", [sshd.file("install-fails")]);
  stages.length = 0;
  const serverId = await addedTo(ssh, { install: true });
  const command = readFileSync(sshd.file("install-command"), "utf8").trim();
  check("the new server is found and connected", serverId === RUNNER_ID && (await until(() => ssh.isUp(serverId))));
  check("the install command is safe", command === "sudo -n bash -s -- --name 'vps'", command);
  check(
    "the claim goes in the input only",
    readFileSync(sshd.file("install-input"), "utf8") === `OPENBOT_CLAIM=${CLAIM}\necho install\n` &&
      !command.includes(CLAIM),
  );
  check(
    "the steps show",
    stages.join("|") === "checking|installing|installing Downloading OpenBot 9.9.9...|waiting|connecting",
    stages,
  );
  check("the claim is not saved", !readFileSync(join(homeData, "openbot-runner-ssh-v1.json"), "utf8").includes(CLAIM));

  writeFileSync(sshd.file("probe"), "linux root installed yes");
  const claims = state.claims;
  await run(ssh.disconnect(RUNNER_ID));
  check("SSH can be removed", ssh.list().length === 0);
  check("a server of the account is not installed again", (await addedTo(ssh, { install: false })) === RUNNER_ID);
  check("a server of the account needs no claim", state.claims === claims);
}

if (!existsSync(SSHD)) {
  process.stdout.write("This check needs an OpenSSH server.\n");
  process.exit(1);
}
await addresses();
const scenarios = {
  problems,
  overSsh,
  fallback,
  frozen,
  frozenRequest,
  backOnline,
  refusedSignIn,
  reportedHostKey,
  newHostKey,
  sharedRunner,
  doors,
  takenPort,
  badAnswers,
  install,
  changes,
  otherAccount,
  existingServer,
  slowComputer,
  slowFailures,
  windowsComputer,
};
const chosen = process.argv[2];
await Promise.all(
  Object.entries(scenarios)
    .filter(([name]) => chosen === undefined || name === chosen)
    .map(async ([name, scenario]) => {
      const world = await newWorld(`ssh-${name}`);
      await scenario(world).catch((error: unknown) =>
        check(`${name} finishes`, false, error instanceof RunnerFailure ? String(error.cause) : String(error)),
      );
      const { children } = world.sshd;
      await world.end();
      for (const child of children) child.kill("SIGCONT");
      check(`${name}: no SSH process stays`, await until(() => children.size === 0, 5_000), children.size);
    }),
);
report("ssh");
