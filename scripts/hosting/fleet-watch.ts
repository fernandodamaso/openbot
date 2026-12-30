import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import net, { isIPv4 } from "node:net";
import { join, resolve } from "node:path";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { z } from "zod";
import { BACKEND_TEAM_ROLE_ID } from "../../apps/auth-api/src/server/hosted-pool-alert";
import { ContaboApi, contaboAddress, contaboCredentials } from "./contabo-api";
import { leaseweb } from "./leaseweb-client";
import { d1Stores, LEASEWEB_ACCOUNTS } from "./leaseweb-pool";

const logger = createOpenBotLogger("fleet-watch");
const WRANGLER_CONFIG = resolve(import.meta.dirname, "../../apps/auth-api/wrangler.jsonc");
const STATE_FILE = "fleet-watch.json";
const LEASEWEB_PAGE = 50;
const CONNECTS_AT_ONCE = 40;
const CONNECT_TIMEOUT_MS = 8_000;
const SSH_PORT = 22;
const HOSTS_PER_REQUEST = 1_000;
const FAILURES_BEFORE_ALERT = { server: 2, restart: 10, signal: 2, unused: 10, list: 15 };
const RESTARTS_AT_ONCE = { minimum: 10, share: 0.03 };
const ALERT_LINES = 10;
const OPEN_LINES = 8;
const FIXED_LINES = 5;
const VERSIONS_SHOWN = 6;
const BAR_LENGTH = 10;
const CARD_COLORS = { ok: 0x2ecc71, problem: 0xe74c3c };
const DAILY_HOUR = 9;
const DAILY_ZONE = "Europe/Warsaw";

const kindSchema = z.enum(["customer", "custom", "internal", "pool", "ignored"]);
type Kind = z.infer<typeof kindSchema>;
const machineSchema = z.object({ host: z.string(), kind: kindSchema, address: z.string() });
type Machine = z.infer<typeof machineSchema>;

const rowSchema = z.object({
  server_id: z.string(),
  plan: z.string(),
  operator_host: z.string().nullable(),
  desired_state: z.string(),
  observed_state: z.string(),
  moving: z.number(),
});
type Row = z.infer<typeof rowSchema>;

const failureSchema = z.object({
  label: z.string(),
  reason: z.string(),
  group: z.enum(["server", "restart", "signal", "unused", "list"]),
  runs: z.number(),
  since: z.number(),
  alerted: z.boolean(),
  reconnecting: z.number().optional(),
});
type Failure = z.infer<typeof failureSchema>;

const fixedSchema = z.object({ label: z.string(), reason: z.string(), since: z.number(), until: z.number() });

const stateSchema = z.object({
  lists: z.record(z.string(), z.array(machineSchema)),
  rows: z.array(rowSchema),
  seen: z.array(z.string()),
  failures: z.record(z.string(), failureSchema),
  fixed: z.array(fixedSchema),
  daily: z.object({ date: z.string(), servers: z.array(z.string()) }).nullable(),
  checked: z.boolean(),
});
type State = z.infer<typeof stateSchema>;

const EMPTY_STATE: State = { lists: {}, rows: [], seen: [], failures: {}, fixed: [], daily: null, checked: false };

const leasewebPageSchema = z.object({
  vps: z.array(
    z.object({
      id: z.union([z.string(), z.number()]),
      reference: z.string().nullish(),
      ips: z.array(z.object({ ip: z.string(), version: z.number(), mainIp: z.boolean() })),
    }),
  ),
  _metadata: z.object({ totalCount: z.number() }),
});

interface Problem {
  label: string;
  reason: string;
  group: Failure["group"];
}

type Fault = Omit<Problem, "label">;

const SILENT_MACHINE: Fault = { reason: "the machine does not answer", group: "server" };
const NOT_CONNECTED_REASON = "OpenBot is not connected to Signal";

const connectedHostsSchema = z.object({
  connected: z.array(z.string()),
  versions: z.record(z.string(), z.string()).default({}),
  single: z.boolean(),
});

interface SignalHome {
  ready: boolean;
  listed: boolean;
  complete: boolean;
  connected: Map<string, string | null>;
}

const SERVER_GROUPS = ["Hosted servers", "Custom and internal servers"] as const;
const GROUPS = [...SERVER_GROUPS, "Free pool machines", "Machines without a server", "Signal homes"] as const;

interface Member {
  group: (typeof GROUPS)[number];
  state: "checked" | "unchecked" | "never connected";
}

interface Check {
  known: Set<string>;
  checked: Set<string>;
  problems: Map<string, Problem>;
  members: Map<string, Member>;
  neverUp: string[];
  versions: (string | null)[];
}

interface Message {
  text: string;
  keys: string[];
}

interface Card {
  title: string;
  color: number;
  description: string;
  fields: { name: string; value: string }[];
  footer?: { text: string };
}

function kindOf(reference: string): Kind {
  if (/^pool(-free|-[0-9a-f]{12})?$/u.test(reference)) return "pool";
  if (/^custom-\d+/u.test(reference)) return "custom";
  if (/^internal-/u.test(reference)) return "internal";
  if (/ [0-9a-f]{8}$/u.test(reference)) return "customer";
  return "ignored";
}

async function leasewebMachines(key: string): Promise<Machine[]> {
  const machines: Machine[] = [];
  for (let offset = 0; ; offset += LEASEWEB_PAGE) {
    const response = await leaseweb(key, `?limit=${LEASEWEB_PAGE}&offset=${offset}`);
    if (!response.ok) throw new Error(`Leaseweb answered ${response.status}.`);
    const page = leasewebPageSchema.parse(await response.json());
    for (const vps of page.vps) {
      const address = vps.ips.find((ip) => ip.version === 4 && ip.mainIp)?.ip ?? "";
      machines.push({ host: `leaseweb:${vps.id}`, kind: kindOf(vps.reference ?? ""), address });
    }
    if (page.vps.length === 0 || offset + page.vps.length >= page._metadata.totalCount) return machines;
  }
}

async function contaboMachines(api: ContaboApi): Promise<Machine[]> {
  return (await api.instances())
    .filter((instance) => instance.status !== "pending_payment")
    .map((instance) => ({
      host: `contabo:${instance.instanceId}`,
      kind: kindOf(instance.displayName ?? ""),
      address: contaboAddress(instance) ?? "",
    }));
}

function providerLists(environment: NodeJS.ProcessEnv): Map<string, () => Promise<Machine[]>> {
  const lists = new Map<string, () => Promise<Machine[]>>();
  for (const account of LEASEWEB_ACCOUNTS) {
    const key = environment[`LEASEWEB_API_KEY_${account}`];
    if (!key) throw new Error(`Set LEASEWEB_API_KEY_${account}.`);
    lists.set(`Leaseweb ${account}`, () => leasewebMachines(key));
  }
  const contabo = contaboCredentials(environment);
  if (!contabo) throw new Error("Set the CONTABO settings.");
  lists.set("Contabo", () => contaboMachines(new ContaboApi(contabo)));
  return lists;
}

function hostedRows(): Row[] {
  const stores = d1Stores("production");
  return z.array(rowSchema).parse(
    stores[stores.hostStore](
      `SELECT server_id, plan, operator_host, desired_state, observed_state, move_started_at IS NOT NULL AS moving
       FROM hosted_servers
       WHERE desired_state != 'deleted' AND (operator_host IS NOT NULL OR observed_state = 'running')`,
    ).results,
  );
}

function signalHomes(): Map<string, string> {
  const homes = /"REMOTE_SIGNAL_HOMES":\s*"([^"]+)"/u.exec(readFileSync(WRANGLER_CONFIG, "utf8"))?.[1] ?? "";
  const hosts = homes.split(",").map((home) => {
    const [name = "", url = ""] = home.split("=");
    return [name, URL.parse(url)?.host ?? ""] as const;
  });
  if (hosts.some(([name, host]) => name === "" || host === "")) throw new Error("REMOTE_SIGNAL_HOMES is not valid.");
  return new Map(hosts);
}

async function signalReady(host: string): Promise<boolean> {
  return fetch(`https://${host}/health/ready`, { signal: AbortSignal.timeout(10_000) }).then(
    (response) => response.ok,
    () => false,
  );
}

async function connectedHosts(host: string, token: string, hostIds: readonly string[]) {
  const connected: SignalHome["connected"] = new Map();
  let single = true;
  for (let offset = 0; offset < hostIds.length; offset += HOSTS_PER_REQUEST) {
    const response = await fetch(`https://${host}/internal/connected-hosts`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ hostIds: hostIds.slice(offset, offset + HOSTS_PER_REQUEST) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Signal answered ${response.status}.`);
    const answer = connectedHostsSchema.parse(await response.json());
    for (const hostId of answer.connected) connected.set(hostId, answer.versions[hostId] ?? null);
    single &&= answer.single;
  }
  return { connected, single };
}

async function readSignalHome(host: string, token: string, hostIds: readonly string[]): Promise<SignalHome> {
  const [ready, answer] = await Promise.all([
    signalReady(host),
    connectedHosts(host, token, hostIds).catch((error: unknown) => {
      logger.warn(`${host} did not give its connected servers.`, toLogValue(error));
      return null;
    }),
  ]);
  return {
    ready,
    listed: answer !== null,
    complete: answer?.single ?? false,
    connected: answer?.connected ?? new Map(),
  };
}

function machineAnswers(address: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = net.connect({ host: address, port: SSH_PORT, timeout: CONNECT_TIMEOUT_MS });
    const end = (answers: boolean) => {
      socket.destroy();
      done(answers);
    };
    socket.once("connect", () => end(true));
    socket.once("timeout", () => end(false));
    socket.once("error", (error: NodeJS.ErrnoException) => end(error.code === "ECONNREFUSED"));
  });
}

async function machinesThatAnswer(machines: readonly Machine[]): Promise<Set<string>> {
  const answering = new Set<string>();
  const queue = machines.filter(({ address }) => isIPv4(address));
  const work = async () => {
    for (let machine = queue.pop(); machine; machine = queue.pop()) {
      if (await machineAnswers(machine.address)) answering.add(machine.host);
    }
  };
  await Promise.all(Array.from({ length: CONNECTS_AT_ONCE }, work));
  return answering;
}

const serverKey = (row: Row) => `server:${row.server_id}`;
const serverLabel = (row: Row) => `${row.plan} server · ${row.server_id.slice(0, 8)} · ${row.operator_host ?? "boat"}`;

async function checkFleet(state: State, environment: NodeJS.ProcessEnv): Promise<Check> {
  const token = environment.REMOTE_FLEET_TOKEN?.trim();
  if (!token) throw new Error("Set REMOTE_FLEET_TOKEN.");
  const problems = new Map<string, Problem>();
  const known = new Set<string>();
  const checked = new Set<string>();
  const members = new Map<string, Member>();
  const record = (key: string, problem: Problem | null) => {
    known.add(key);
    checked.add(key);
    if (problem) problems.set(key, problem);
  };
  const reading = async <Value>(label: string, read: () => Promise<Value>, keep: (value: Value) => void) => {
    const value = await read().then(
      (result) => ({ result }),
      (error: unknown) => {
        logger.warn(`${label} was not read. The last one is in use.`, toLogValue(error));
        return null;
      },
    );
    if (value) keep(value.result);
    record(`list:${label}`, value ? null : { label, reason: "the last list is in use", group: "list" });
    return value !== null;
  };

  await reading(
    "The server list of D1",
    async () => hostedRows(),
    (rows) => {
      state.rows = rows;
    },
  );
  const running = state.rows.filter((row) => row.desired_state === "running");
  const homes = signalHomes();
  const lists = providerLists(environment);
  const connected: SignalHome["connected"] = new Map();
  let signalIsComplete = true;
  let signalAnswers = false;
  const [listsAreNew] = await Promise.all([
    Promise.all(
      [...lists].map(([name, read]) =>
        reading(`The machine list of ${name}`, read, (machines) => {
          state.lists[name] = machines;
        }),
      ),
    ),
    ...[...homes].map(async ([name, host]) => {
      const home = await readSignalHome(
        host,
        token,
        running.map((row) => row.server_id),
      );
      for (const [hostId, version] of home.connected) connected.set(hostId, version ?? connected.get(hostId) ?? null);
      signalIsComplete &&= home.complete;
      signalAnswers ||= home.ready;
      const label = `Signal · ${host}`;
      members.set(`signal:${name}`, { group: "Signal homes", state: "checked" });
      record(`signal:${name}`, home.ready ? null : { label, reason: "it is not ready", group: "signal" });
      if (home.ready) {
        const reason = "it does not give its connected servers";
        record(`list:signal:${name}`, home.listed ? null : { label, reason, group: "list" });
      }
    }),
  ]);
  state.lists = Object.fromEntries(Object.entries(state.lists).filter(([name]) => lists.has(name)));

  const machines = Object.values(state.lists).flat();
  const machineOf = new Map(machines.map((machine) => [machine.host, machine]));
  const used = new Set(state.rows.map((row) => row.operator_host));
  const unused = machines.filter((machine) => machine.kind !== "ignored" && !used.has(machine.host));
  const unclear = (row: Row) => row.moving === 1 || row.observed_state === "starting" || !signalIsComplete;
  const disconnected = running.filter((row) => !connected.has(row.server_id) && !unclear(row));
  const answering = await machinesThatAnswer([
    ...unused,
    ...disconnected.flatMap((row) => machineOf.get(row.operator_host ?? "") ?? []),
  ]);
  if (!signalAnswers && answering.size === 0) {
    throw new Error("This machine has no network. The check is not used.");
  }

  const seen = new Set(state.seen);
  const neverUp: string[] = [];
  const recordServer = (key: string, group: Member["group"], label: string, fault: Fault | null) => {
    if (fault === null) seen.add(key);
    members.set(key, { group, state: seen.has(key) ? "checked" : "never connected" });
    if (seen.has(key)) {
      record(key, fault && { label, ...fault });
    } else {
      known.add(key);
      neverUp.push(`${label} · ${fault?.reason}`);
    }
  };
  const lost = disconnected.filter((row) => seen.has(serverKey(row)));
  const restartsAtOnce = Math.max(RESTARTS_AT_ONCE.minimum, running.length * RESTARTS_AT_ONCE.share);
  const notConnected: Fault = {
    reason: NOT_CONNECTED_REASON,
    group: lost.length > restartsAtOnce ? "server" : "restart",
  };
  const disconnectedFault = (host: string | null): Fault => {
    if (host === null) return notConnected;
    if (!machineOf.has(host) && listsAreNew.every(Boolean)) {
      return { reason: "the provider does not list the machine", group: "server" };
    }
    if (machineOf.has(host) && !answering.has(host)) return SILENT_MACHINE;
    return notConnected;
  };

  for (const row of running) {
    const key = serverKey(row);
    if (connected.has(row.server_id)) {
      recordServer(key, "Hosted servers", serverLabel(row), null);
    } else if (unclear(row)) {
      members.set(key, { group: "Hosted servers", state: "unchecked" });
      known.add(key);
    } else {
      recordServer(key, "Hosted servers", serverLabel(row), disconnectedFault(row.operator_host));
    }
  }
  for (const { host, kind } of unused) {
    const key = `machine:${host}`;
    const fault = answering.has(host) ? null : SILENT_MACHINE;
    if (kind === "custom" || kind === "internal") {
      recordServer(key, "Custom and internal servers", `${kind} server · ${host}`, fault);
      continue;
    }
    members.set(key, { group: kind === "pool" ? "Free pool machines" : "Machines without a server", state: "checked" });
    const label = `${kind === "pool" ? "free pool machine" : "machine"} · ${host}`;
    record(key, fault && { label, reason: fault.reason, group: "unused" });
  }
  state.seen = [...seen].filter((key) => known.has(key));
  return { known, checked, problems, members, neverUp, versions: [...connected.values()] };
}

const confirmed = ({ group, runs, alerted }: Failure) => alerted || runs >= FAILURES_BEFORE_ALERT[group];

function updateFailures(state: State, check: Check, now: number) {
  for (const [key, failure] of Object.entries(state.failures)) {
    if (check.known.has(key) && !check.checked.has(key)) continue;
    if (check.problems.has(key)) continue;
    if (check.known.has(key) && confirmed(failure)) {
      state.fixed.push({ label: failure.label, reason: failure.reason, since: failure.since, until: now });
    }
    delete state.failures[key];
  }
  for (const [key, problem] of check.problems) {
    const last = state.failures[key];
    const reconnecting = (last?.reconnecting ?? 0) + 1;
    const keepReason =
      last !== undefined &&
      confirmed(last) &&
      last.group === "server" &&
      last.reason !== NOT_CONNECTED_REASON &&
      problem.reason === NOT_CONNECTED_REASON &&
      reconnecting < FAILURES_BEFORE_ALERT.restart;
    state.failures[key] = {
      ...problem,
      ...(keepReason ? { reason: last.reason, group: last.group, reconnecting } : {}),
      runs: (last?.runs ?? 0) + 1,
      since: last?.since ?? now,
      alerted: last?.alerted ?? false,
    };
  }
}

function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 120) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

function listed(lines: readonly string[], max: number): string {
  const shown = lines.slice(0, max).map((line) => `- ${line}`);
  return [...shown, ...(lines.length > max ? [`- and ${lines.length - max} more`] : [])].join("\n");
}

function problemMessages(state: State): Message[] {
  const open = Object.entries(state.failures).filter(([, failure]) => confirmed(failure) && !failure.alerted);
  const message = (title: string, entries: [string, Failure][]): Message[] => {
    if (entries.length === 0) return [];
    const lines = entries.map(([, { label, reason }]) => `${label} · ${reason}`);
    const text =
      lines.length === 1 ? `${title} · ${lines[0]}` : `${title} · ${lines.length}\n${listed(lines, ALERT_LINES)}`;
    return [{ text, keys: entries.map(([key]) => key) }];
  };
  return [
    ...message(
      "🔴 **Down**",
      open.filter(([, { group }]) => group !== "list"),
    ),
    ...message(
      "🟠 **Not read**",
      open.filter(([, { group }]) => group === "list"),
    ),
  ];
}

const serverKeys = (check: Check) =>
  [...check.members].filter(([, { group }]) => SERVER_GROUPS.some((name) => name === group)).map(([key]) => key);

function groupLine(group: Member["group"], check: Check, open: ReadonlySet<string>): string[] {
  const members = [...check.members].filter(([, member]) => member.group === group);
  if (members.length === 0) return [];
  const count = (state: Member["state"]) => members.filter(([, member]) => member.state === state).length;
  const down = members.filter(([key, { state }]) => state === "checked" && open.has(key)).length;
  const up = count("checked") - down;
  const icon = down > 0 ? "🔴" : up > 0 ? "🟢" : "⚪";
  const parts = [`${icon} **${group}** · ${up} of ${members.length} up`];
  if (down > 0) parts.push(`**${down} down**`);
  for (const state of ["unchecked", "never connected"] as const) {
    if (count(state) > 0) parts.push(`${count(state)} ${state === "unchecked" ? "not checked" : state}`);
  }
  return [parts.join(" · ")];
}

function versionField({ versions }: Check): Card["fields"] {
  const counts = new Map<string, number>();
  for (const version of versions) if (version !== null) counts.set(version, (counts.get(version) ?? 0) + 1);
  if (counts.size === 0) return [];
  const newestFirst = [...counts].sort(([a], [b]) => b.localeCompare(a, "en", { numeric: true }));
  const older = newestFirst.slice(VERSIONS_SHOWN).reduce((sum, [, count]) => sum + count, 0);
  const unknown = versions.filter((version) => version === null).length;
  const rows = [
    ...newestFirst.slice(0, VERSIONS_SHOWN),
    ...(older > 0 ? [["older", older] as const] : []),
    ...(unknown > 0 ? [["not known", unknown] as const] : []),
  ];
  const nameWidth = Math.max(...rows.map(([name]) => name.length));
  const countWidth = Math.max(...rows.map(([, count]) => String(count).length));
  const table = rows.map(([name, count]) => {
    const filled = Math.max(1, Math.round((count / versions.length) * BAR_LENGTH));
    const bar = "█".repeat(filled) + "░".repeat(BAR_LENGTH - filled);
    return `${name.padEnd(nameWidth)}  ${bar}  ${String(count).padStart(countWidth)}`;
  });
  return [{ name: `OpenBot versions · ${versions.length} connected`, value: ["```", ...table, "```"].join("\n") }];
}

function changeLine(state: State, check: Check): string[] {
  if (!state.daily) return [];
  const before = new Set(state.daily.servers);
  const current = new Set(serverKeys(check));
  const added = [...current].filter((key) => !before.has(key)).length;
  const removed = [...before].filter((key) => !current.has(key)).length;
  return added + removed > 0 ? [`-# Server list: +${added} −${removed} since the last status`] : [];
}

function dailyCard(state: State, check: Check, now: number): Card {
  const open = Object.entries(state.failures).filter(([key, failure]) => check.known.has(key) && confirmed(failure));
  const openKeys = new Set(open.map(([key]) => key));
  const openLines = open.map(([, { label, reason, since }]) => `${label} · ${reason} · **${duration(now - since)}**`);
  const fixedLines = state.fixed.map(
    ({ label, reason, since, until }) => `${label} · ${reason} · **${duration(until - since)}**`,
  );
  const issues = (name: string, lines: readonly string[], max: number) =>
    lines.length > 0 ? [{ name: `${name} · ${lines.length}`, value: listed(lines, max) }] : [];
  const quiet = openLines.length + fixedLines.length === 0;
  return {
    title: open.length === 0 ? "🟢 Daily server status · all OK" : `🔴 Daily server status · ${open.length} open`,
    color: open.length === 0 ? CARD_COLORS.ok : CARD_COLORS.problem,
    description: [...GROUPS.flatMap((group) => groupLine(group, check, openKeys)), ...changeLine(state, check)].join(
      "\n",
    ),
    fields: [
      ...issues("Open issues", openLines, OPEN_LINES),
      ...versionField(check),
      ...issues("Fixed since the last status", fixedLines, FIXED_LINES),
    ],
    ...(quiet ? { footer: { text: "No issues since the last status." } } : {}),
  };
}

function cardText({ title, description, fields, footer }: Card): string {
  const sections = fields.map(({ name, value }) => `${name}\n${value}`);
  return [`${title}\n${description}`, ...sections, ...(footer ? [footer.text] : [])].join("\n\n");
}

function localTime(now: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: DAILY_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return { date: `${value("year")}-${value("month")}-${value("day")}`, hour: Number(value("hour")) };
}

async function post(webhook: string, message: { content: string } | { embeds: Card[] }, tagTeam: boolean) {
  const url = URL.parse(webhook);
  if (url?.protocol !== "https:") throw new Error("HOSTED_POOL_ALERT_WEBHOOK_URL is not an HTTPS URL.");
  const status = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...message,
      allowed_mentions: tagTeam ? { parse: [], roles: [BACKEND_TEAM_ROLE_ID] } : { parse: [] },
    }),
    signal: AbortSignal.timeout(10_000),
  }).then(
    (response) => (response.ok ? null : `status ${response.status}`),
    () => "no answer",
  );
  if (status !== null) throw new Error(`Discord did not take the message: ${status}.`);
}

function readState(file: string): State {
  if (!existsSync(file)) return structuredClone(EMPTY_STATE);
  try {
    return stateSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    logger.warn("The state file is not valid. The watch starts again without it.", toLogValue(error));
    return structuredClone(EMPTY_STATE);
  }
}

function writeState(file: string, state: State) {
  writeFileSync(`${file}.new`, JSON.stringify(state), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

function logRun({ members, problems, neverUp }: Check) {
  const unchecked = [...members.values()].filter(({ state }) => state === "unchecked").length;
  logger.info(
    `Checked ${members.size} machines and Signal homes. ${problems.size} problems in this run. ${unchecked} not checked. ${neverUp.length} never connected.`,
  );
}

async function watch(environment: NodeJS.ProcessEnv, now: number) {
  const folder = environment.STATE_DIRECTORY;
  const webhook = environment.HOSTED_POOL_ALERT_WEBHOOK_URL?.trim();
  if (!folder || !webhook) throw new Error("Set STATE_DIRECTORY and HOSTED_POOL_ALERT_WEBHOOK_URL.");
  const file = join(folder, STATE_FILE);
  const state = readState(file);
  const check = await checkFleet(state, environment);
  updateFailures(state, check, now);
  const { date, hour } = localTime(now);
  try {
    for (const { text, keys } of problemMessages(state)) {
      await post(webhook, { content: `<@&${BACKEND_TEAM_ROLE_ID}> ${text}` }, true);
      for (const key of keys) {
        const failure = state.failures[key];
        if (failure) failure.alerted = true;
      }
    }
    if (state.checked && hour >= DAILY_HOUR && state.daily?.date !== date) {
      await post(webhook, { embeds: [dailyCard(state, check, now)] }, false);
      state.daily = { date, servers: serverKeys(check) };
      state.fixed = [];
    }
  } finally {
    state.checked = true;
    writeState(file, state);
  }
  logRun(check);
}

async function dryRun(environment: NodeJS.ProcessEnv, now: number) {
  const state = structuredClone(EMPTY_STATE);
  const check = await checkFleet(state, environment);
  logRun(check);
  updateFailures(state, check, now);
  for (const failure of Object.values(state.failures)) failure.runs = FAILURES_BEFORE_ALERT[failure.group];
  const messages = problemMessages(state).map(({ text }) => text);
  const neverUp = check.neverUp.map((line) => `Never connected · ${line}`);
  process.stdout.write(`${[cardText(dailyCard(state, check, now)), ...messages, ...neverUp].join("\n\n")}\n`);
}

async function main(args: string[]) {
  if (args.length === 1 && args[0] === "--dry-run") await dryRun(process.env, Date.now());
  else if (args.length === 0) await watch(process.env, Date.now());
  else throw new Error("Usage: fleet-watch.ts [--dry-run]");
}

if (import.meta.main) {
  void main(process.argv.slice(2)).catch((error) => {
    logger.error("The server watch failed.", toLogValue(error));
    process.exitCode = 1;
  });
}
