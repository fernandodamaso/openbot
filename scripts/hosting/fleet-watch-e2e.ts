import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BACKEND_TEAM_ROLE_ID } from "../../apps/auth-api/src/server/hosted-pool-alert";
import { type E2eCheck, makeRecord } from "../e2e-report";
import { LEASEWEB_ACCOUNTS } from "./leaseweb-pool";

const ROOT = resolve(import.meta.dirname, "../..");
const OUT = join(ROOT, ".openbot-build", "fleet-watch-e2e");
const WEBHOOK = "https://discord.example.test/hook-secret";
const FLEET_TOKEN = "fleet-secret-0123456789abcdef0123456789";
const HOME_A = "signal1.openbot.run";
const HOME_US = "signal-us.openbot.run";
const MINUTE = 60_000;

const checks: E2eCheck[] = [];
const check = makeRecord(checks);

interface PostedCard {
  title: string;
  color: number;
  description: string;
  fields: { name: string; value: string }[];
  footer?: { text: string };
}

interface PostedMessage {
  content?: string;
  embeds?: PostedCard[];
  allowed_mentions: unknown;
}

function messageText({ content, embeds = [] }: PostedMessage): string {
  const cards = embeds.map(({ title, description, fields, footer }) =>
    [
      `${title}\n${description}`,
      ...fields.map(({ name, value }) => `${name}\n${value}`),
      ...(footer ? [footer.text] : []),
    ].join("\n\n"),
  );
  return [...(content === undefined ? [] : [content]), ...cards].join("\n\n");
}

const fitsDiscord = ({ embeds = [] }: PostedMessage) =>
  embeds.length === 1 &&
  embeds.every(
    ({ title, description, fields }) =>
      title.length <= 256 &&
      description.length <= 4096 &&
      fields.length <= 25 &&
      fields.every(({ name, value }) => name.length <= 256 && value.length <= 1024),
  );

interface World {
  now: number;
  leaseweb: { id: string; reference: string; ip: string }[];
  contabo: { instanceId: number; displayName: string; status: string; ip: string }[];
  rows: Record<string, string | number | null>[];
  versions: Record<string, string>;
  disconnected: string[];
  silent: string[];
  homesDown: string[];
  homesInHandoff: string[];
  homesWithoutRoute: string[];
  failing: string[];
}

const provider = `import { EventEmitter } from "node:events";
import { appendFileSync, readFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
const home = process.env.HOME;
const world = JSON.parse(readFileSync(join(home, "world.json"), "utf8"));
Date.now = () => world.now;
net.connect = ({ host, port }) => {
  if (port !== 22) throw new Error("The test has no answer for port " + port + ".");
  appendFileSync(join(home, "connects"), host + "\\n");
  const socket = Object.assign(new EventEmitter(), { destroy() {} });
  setTimeout(() => socket.emit(world.silent.includes(host) ? "timeout" : "connect"), 1);
  return socket;
};
const connectedTo = (host, id) => {
  if (!world.rows.some((row) => row.server_id === id) || world.disconnected.includes(id)) return false;
  return host === (Number(id.slice(0, 8)) % 2 === 0 ? "${HOME_US}" : "${HOME_A}");
};
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  if (url.href === "${WEBHOOK}") {
    if (world.failing.includes("discord")) return new Response(null, { status: 500 });
    appendFileSync(join(home, "messages"), init.body + "\\n");
    return new Response(null, { status: 204 });
  }
  if (url.host.startsWith("signal")) {
    if (world.homesDown.includes("all") || world.homesDown.includes(url.host)) return new Response(null, { status: 503 });
    if (url.pathname === "/health/ready") return new Response(null, { status: 200 });
    const allowed = new Headers(init.headers).get("authorization") === "Bearer ${FLEET_TOKEN}";
    if (url.pathname !== "/internal/connected-hosts" || !allowed || world.homesWithoutRoute.includes(url.host)) {
      return new Response(null, { status: 404 });
    }
    const connected = JSON.parse(init.body).hostIds.filter((id) => connectedTo(url.host, id));
    const known = connected.filter((id) => world.versions[id]).map((id) => [id, world.versions[id]]);
    const versions = known.length > 0 ? { versions: Object.fromEntries(known) } : {};
    return Response.json({ connected, ...versions, single: !world.homesInHandoff.includes(url.host) });
  }
  if (url.host === "api.leaseweb.com") {
    const account = new Headers(init.headers).get("x-lsw-auth")?.replace("leaseweb-secret-", "");
    if (account === "NL" && world.failing.includes("leaseweb")) return new Response(null, { status: 500 });
    const offset = Number(url.searchParams.get("offset"));
    const owned = world.leaseweb.filter(({ id }) => account === (id === "201" ? "AU" : "NL"));
    const vps = owned.slice(offset, offset + 50).map(({ id, reference, ip }) => ({
      id, reference, ips: [{ ip, version: 4, mainIp: true }],
    }));
    return Response.json({ vps, _metadata: { totalCount: owned.length } });
  }
  if (url.host === "auth.contabo.com") return Response.json({ access_token: "token", expires_in: 300 });
  if (url.host === "api.contabo.com") {
    const data = world.contabo.map(({ ip, ...instance }) => ({
      ...instance, region: "EU", productId: "V153", ipConfig: { v4: { ip } },
    }));
    return Response.json({ data, _pagination: { totalPages: 1 } });
  }
  throw new Error("The test has no answer for " + url.host + ".");
};
`;

const wrangler = `import { readFileSync } from "node:fs";
import { join } from "node:path";
const world = JSON.parse(readFileSync(join(process.env.HOME, "world.json"), "utf8"));
const sql = process.argv.find((argument) => argument.startsWith("--command=")) ?? "";
if (world.failing.includes("d1")) {
  process.stdout.write(JSON.stringify({ error: { text: "D1 is down" } }));
  process.exitCode = 1;
} else {
  const results = sql.includes("host_d1_state") ? [{ truth: "host", closed: 0 }] : world.rows;
  process.stdout.write(JSON.stringify([{ results }]));
}
`;

const ssh = `import { appendFileSync } from "node:fs";
import { join } from "node:path";
appendFileSync(join(process.env.HOME, "ssh-starts"), process.argv.slice(2).join(" ") + "\\n");
process.exitCode = 255;
`;

const serverId = (index: number) => `${String(index).padStart(8, "0")}-2222-4333-8444-555555555555`;
const row = (index: number, host: string | null, change: Record<string, string | number> = {}) => ({
  server_id: serverId(index),
  plan: "starter",
  operator_host: host,
  desired_state: "running",
  observed_state: "running",
  moving: 0,
  ...change,
});

const IGNORED = ["192.0.2.202", "192.0.2.203"];

function newWorld(): World {
  const leaseweb = Array.from({ length: 60 }, (_, index) => ({
    id: String(100 + index),
    reference: `person@example.test ${String(index).padStart(8, "0")}`,
    ip: `192.0.2.${index + 1}`,
  }));
  return {
    now: Date.UTC(2026, 11, 28, 5, 0),
    leaseweb: [
      ...leaseweb,
      { id: "200", reference: "pool", ip: "192.0.2.200" },
      { id: "201", reference: "custom-01 acme", ip: "192.0.2.201" },
      { id: "202", reference: "pool-test-01", ip: "192.0.2.202" },
      { id: "203", reference: "openbot-signal-us", ip: "192.0.2.203" },
    ],
    contabo: [
      { instanceId: 301, displayName: "person-example 00000060", status: "running", ip: "192.0.2.231" },
      { instanceId: 302, displayName: "pool-0123456789ab", status: "pending_payment", ip: "" },
    ],
    rows: [
      ...leaseweb.map((machine, index) => row(index, `leaseweb:${machine.id}`)),
      row(60, "contabo:301"),
      row(61, null),
    ],
    versions: {},
    disconnected: [],
    silent: [...IGNORED],
    homesDown: [],
    homesInHandoff: [],
    homesWithoutRoute: [],
    failing: [],
  };
}

async function main() {
  const work = mkdtempSync(join(tmpdir(), "openbot-fleet-watch-"));
  const bin = join(work, "bin");
  const state = join(work, "state");
  const messagesFile = join(work, "messages");
  const connectsFile = join(work, "connects");
  mkdirSync(bin);
  mkdirSync(state);
  writeFileSync(join(work, "provider.mjs"), provider);
  for (const [name, source] of Object.entries({ bunx: wrangler, ssh })) {
    writeFileSync(join(work, `${name}.mjs`), source);
    writeFileSync(join(bin, name), `#!/bin/sh\nexec '${process.execPath}' '${join(work, `${name}.mjs`)}' "$@"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const world = newWorld();
  let output = "";
  const heal = () => {
    world.disconnected = [];
    world.silent = [...IGNORED];
  };

  const run = async (minutes = 2, args: string[] = [], settings: Record<string, string> = {}) => {
    world.now += minutes * MINUTE;
    writeFileSync(join(work, "world.json"), JSON.stringify(world));
    rmSync(messagesFile, { force: true });
    rmSync(connectsFile, { force: true });
    const outputBefore = output.length;
    const code = await new Promise<number | null>((done, fail) => {
      const child = spawn(
        process.execPath,
        ["--preload", join(work, "provider.mjs"), join(ROOT, "scripts/hosting/fleet-watch.ts"), ...args],
        {
          cwd: ROOT,
          env: {
            PATH: `${bin}:/usr/bin:/bin`,
            HOME: work,
            STATE_DIRECTORY: state,
            HOSTED_POOL_ALERT_WEBHOOK_URL: WEBHOOK,
            REMOTE_FLEET_TOKEN: FLEET_TOKEN,
            ...Object.fromEntries(
              LEASEWEB_ACCOUNTS.map((account) => [`LEASEWEB_API_KEY_${account}`, `leaseweb-secret-${account}`]),
            ),
            CONTABO_CLIENT_ID: "id",
            CONTABO_CLIENT_SECRET: "contabo-secret",
            CONTABO_API_USER: "user",
            CONTABO_API_PASSWORD: "contabo-secret",
            ...settings,
          },
        },
      );
      for (const stream of [child.stdout, child.stderr]) {
        stream.on("data", (chunk) => {
          output += chunk;
        });
      }
      child.once("error", fail);
      child.once("close", done);
    });
    const messages: PostedMessage[] = existsSync(messagesFile)
      ? readFileSync(messagesFile, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
    return { code, texts: messages.map(messageText), messages, printed: output.slice(outputBefore) };
  };
  const tagged = (text: string) => `<@&${BACKEND_TEAM_ROLE_ID}> ${text}`;
  const expect = (name: string, result: Awaited<ReturnType<typeof run>>, texts: string[], code = 0) =>
    check(name, result.code === code && isDeepStrictEqual(result.texts, texts), result);

  try {
    expect("a healthy fleet before 09:00 is quiet", await run(), []);
    expect("the first run after 09:00 in Warsaw posts the status", await run(3 * 60), [
      [
        "🟢 Daily server status · all OK",
        "🟢 **Hosted servers** · 62 of 62 up",
        "🟢 **Custom and internal servers** · 1 of 1 up",
        "🟢 **Free pool machines** · 1 of 1 up",
        "🟢 **Signal homes** · 8 of 8 up",
        "",
        "No issues since the last status.",
      ].join("\n"),
    ]);
    expect("the status comes one time a day", await run(), []);

    world.disconnected = [serverId(0)];
    world.silent.push("192.0.2.1");
    expect("one failed check is quiet", await run(), []);
    const down = "starter server · 00000000 · leaseweb:100";
    expect("the second failed check sends one alert", await run(), [
      tagged(`🔴 **Down** · ${down} · the machine does not answer`),
    ]);
    expect("a server that stays down sends no second alert", await run(), []);
    world.silent = [...IGNORED];
    expect("a machine that answers again while OpenBot starts sends no second alert", await run(), []);
    heal();
    expect("a recovery sends no message", await run(), []);
    expect("a later good check is quiet", await run(), []);

    const failureReason = (id: string) =>
      JSON.parse(readFileSync(join(state, "fleet-watch.json"), "utf8")).failures[`server:${id}`]?.reason;
    world.disconnected = [serverId(8)];
    world.silent.push("192.0.2.9");
    await run();
    expect("a silent machine alerts before OpenBot fails to reconnect", await run(), [
      tagged("🔴 **Down** · starter server · 00000008 · leaseweb:108 · the machine does not answer"),
    ]);
    world.silent = [...IGNORED];
    const stuck: string[] = [];
    for (let count = 0; count < 9; count += 1) stuck.push(...(await run()).texts);
    const reasonInWindow = failureReason(serverId(8));
    stuck.push(...(await run()).texts);
    const reasonAfterWindow = failureReason(serverId(8));
    check(
      "a booted machine whose OpenBot stays down keeps the machine-down reason only during the restart window",
      stuck.length === 0 &&
        reasonInWindow === "the machine does not answer" &&
        reasonAfterWindow === "OpenBot is not connected to Signal",
      { stuck, reasonInWindow, reasonAfterWindow },
    );
    heal();
    await run();

    world.disconnected = [serverId(3)];
    world.silent.push("192.0.2.4");
    const restart: string[] = [...(await run()).texts];
    world.silent = [...IGNORED];
    for (let count = 0; count < 8; count += 1) restart.push(...(await run()).texts);
    heal();
    restart.push(...(await run()).texts);
    check(
      "a server that reboots briefly and takes several runs to reconnect to Signal sends no alert",
      restart.length === 0,
      restart,
    );

    world.silent.push("192.0.2.4");
    await run();
    expect("a server that is connected is up when its port 22 is closed to us", await run(), []);
    heal();

    world.leaseweb.push({ id: "470", reference: "new@example.test 00000070", ip: "192.0.2.241" });
    world.rows.push(row(70, "leaseweb:470"));
    world.disconnected = [serverId(1), serverId(2), serverId(61), serverId(70)];
    world.silent.push("192.0.2.200");
    const waiting: string[] = [];
    for (let count = 0; count < 9; count += 1) waiting.push(...(await run()).texts);
    const reasons = await run();
    check(
      "servers without Signal and a free machine that does not answer send one alert after 10 runs, not while they can be in a restart or a reinstall",
      waiting.length === 0 &&
        reasons.texts.length === 1 &&
        [
          tagged("🔴 **Down** · 4\n"),
          "00000001 · leaseweb:101 · OpenBot is not connected to Signal",
          "00000061 · boat · OpenBot is not connected to Signal",
          "free pool machine · leaseweb:200 · the machine does not answer",
        ].every((part) => reasons.texts[0]?.includes(part)) &&
        reasons.texts[0]?.includes("00000070") === false,
      { waiting, reasons },
    );

    world.leaseweb.push({ id: "490", reference: "new@example.test 00000090", ip: "192.0.2.242" });
    world.rows.push(row(90, "leaseweb:490"));
    const removed = ["leaseweb:101", "leaseweb:110"];
    world.rows = world.rows.filter((item) => !removed.includes(String(item.operator_host)));
    world.leaseweb = world.leaseweb.filter(({ id }) => !removed.includes(`leaseweb:${id}`));
    const setVersions = (versions: readonly string[]) => {
      world.versions = Object.fromEntries(versions.map((version, index) => [serverId(index + 20), version]));
    };
    setVersions(["0.96.6", "0.96.10", "0.96.6", "0.96.10", "0.96.10", "0.95.0"]);
    const nextDay = await run(24 * 60);
    expect("the next status has each group, the open issues, the fixed issues and the new list", nextDay, [
      [
        "🔴 Daily server status · 3 open",
        "🔴 **Hosted servers** · 59 of 62 up · **2 down** · 1 never connected",
        "🟢 **Custom and internal servers** · 1 of 1 up",
        "🔴 **Free pool machines** · 0 of 1 up · **1 down**",
        "🟢 **Signal homes** · 8 of 8 up",
        "-# Server list: +2 −2 since the last status",
        "",
        "Open issues · 3",
        "- starter server · 00000002 · leaseweb:102 · OpenBot is not connected to Signal · **24 h**",
        "- starter server · 00000061 · boat · OpenBot is not connected to Signal · **24 h**",
        "- free pool machine · leaseweb:200 · the machine does not answer · **24 h**",
        "",
        "OpenBot versions · 59 connected",
        "```",
        "0.96.10    █░░░░░░░░░   3",
        "0.96.6     █░░░░░░░░░   2",
        "0.95.0     █░░░░░░░░░   1",
        "not known  █████████░  53",
        "```",
        "",
        "Fixed since the last status · 2",
        "- starter server · 00000000 · leaseweb:100 · the machine does not answer · **8 min**",
        "- starter server · 00000008 · leaseweb:108 · OpenBot is not connected to Signal · **24 min**",
      ].join("\n"),
    ]);
    check(
      "the status tags nobody",
      isDeepStrictEqual(nextDay.messages[0]?.allowed_mentions, { parse: [] }),
      nextDay.messages,
    );
    const stateBefore = readFileSync(join(state, "fleet-watch.json"), "utf8");
    const dry = await run(0, ["--dry-run"]);
    check(
      "a dry run prints each server that is not connected, posts nothing and keeps the state",
      dry.code === 0 &&
        dry.texts.length === 0 &&
        ["00000002", "00000061", "00000070"].every((id) =>
          dry.printed.includes(`Never connected · starter server · ${id}`),
        ) &&
        readFileSync(join(state, "fleet-watch.json"), "utf8") === stateBefore,
      dry,
    );
    heal();
    await run();

    world.disconnected = [serverId(70)];
    world.silent.push("192.0.2.201", "192.0.2.241");
    await run();
    expect("a server that was connected one time and a silent custom machine send an alert", await run(), [
      tagged(
        "🔴 **Down** · 2\n- starter server · 00000070 · leaseweb:470 · the machine does not answer\n- custom server · leaseweb:201 · the machine does not answer",
      ),
    ]);
    heal();
    await run();

    const change = (index: number, values: Record<string, string | number>) => {
      world.rows = world.rows.map((item) => (item.server_id === serverId(index) ? { ...item, ...values } : item));
    };
    change(0, { moving: 1 });
    change(3, { desired_state: "stopped", observed_state: "stopped" });
    change(4, { observed_state: "starting" });
    world.disconnected = [serverId(0), serverId(3), serverId(4)];
    await run();
    expect("a server that moves, a stopped server and a server that starts send no alert", await run(), []);
    heal();
    change(0, { moving: 0 });
    change(4, { observed_state: "running" });

    world.rows.push(row(80, "leaseweb:999"));
    await run();
    world.disconnected = [serverId(80)];
    await run();
    expect("a server without a machine sends an alert", await run(), [
      tagged("🔴 **Down** · starter server · 00000080 · leaseweb:999 · the provider does not list the machine"),
    ]);
    world.rows.pop();
    expect("a server that is removed while it is down sends no recovery", await run(), []);
    heal();

    world.homesInHandoff = [HOME_US];
    world.disconnected = [serverId(6)];
    world.silent.push("192.0.2.7");
    await run();
    expect("a server that is not found during a Signal handoff sends no alert", await run(), []);
    const connects = readFileSync(connectsFile, "utf8").trim().split("\n").toSorted();
    check(
      "a run connects only to the machines that it judges by port 22",
      isDeepStrictEqual(connects, ["192.0.2.200", "192.0.2.201"]),
      connects,
    );
    world.homesInHandoff = [];
    await run();
    expect("the alert comes when the handoff is complete", await run(), [
      tagged("🔴 **Down** · starter server · 00000006 · leaseweb:106 · the machine does not answer"),
    ]);
    heal();
    await run();

    world.homesWithoutRoute = [HOME_US];
    const quiet: string[] = [];
    for (let count = 0; count < 14; count += 1) quiet.push(...(await run()).texts);
    const noRoute = await run();
    check(
      "a Signal home that does not give its servers blames no server and sends one message after 15 runs",
      quiet.length === 0 &&
        isDeepStrictEqual(noRoute.texts, [
          tagged(`🟠 **Not read** · Signal · ${HOME_US} · it does not give its connected servers`),
        ]),
      { quiet, noRoute },
    );
    world.homesWithoutRoute = [];
    await run();

    world.homesDown = [HOME_US];
    await run();
    const home = await run();
    check(
      "a Signal home that is down tags the backend team",
      isDeepStrictEqual(home.messages, [
        {
          content: tagged(`🔴 **Down** · Signal · ${HOME_US} · it is not ready`),
          allowed_mentions: { parse: [], roles: [BACKEND_TEAM_ROLE_ID] },
        },
      ]),
      home,
    );
    world.homesDown = [];
    await run();

    world.disconnected = Array.from({ length: 15 }, (_, index) => serverId(index + 20));
    await run();
    const many = await run();
    check(
      "many servers that lose Signal together send one short message after 2 runs",
      many.texts.length === 1 &&
        many.texts[0]?.startsWith(tagged("🔴 **Down** · 15\n")) === true &&
        many.texts[0].endsWith("- and 5 more") &&
        many.texts[0].length < 2000,
      many,
    );
    heal();
    await run();
    world.disconnected = [serverId(7)];
    world.silent.push("192.0.2.8");
    await run();
    world.failing = ["discord"];
    const lost = await run();
    check("a message that Discord does not take fails the run", lost.code === 1 && lost.texts.length === 0, lost);
    world.failing = [];
    const again = await run();
    expect("the next run sends the lost message", again, [
      tagged("🔴 **Down** · starter server · 00000007 · leaseweb:107 · the machine does not answer"),
    ]);
    heal();

    world.failing = ["leaseweb", "d1"];
    world.disconnected = [serverId(5)];
    world.silent.push("192.0.2.6");
    await run();
    expect("the last lists stay in use when a provider and D1 fail", await run(), [
      tagged("🔴 **Down** · starter server · 00000005 · leaseweb:105 · the machine does not answer"),
    ]);
    for (let count = 0; count < 12; count += 1) await run();
    const unread = await run();
    check(
      "lists that fail for 15 runs send one message",
      unread.texts.length === 1 &&
        unread.texts[0]?.startsWith(tagged("🟠 **Not read** · 2\n")) === true &&
        unread.texts[0].includes("The machine list of Leaseweb NL"),
      unread,
    );
    world.failing = [];
    heal();
    await run();
    setVersions(["0.96.8", "0.96.7", "0.96.6", "0.96.5", "0.96.4", "0.96.3", "0.96.2", "0.96.2", "0.96.1"]);
    const fixed = await run(24 * 60);
    check(
      "a status with many versions gives the 6 newest and the sum of the others",
      /```\n0\.96\.8 .+ 1\n0\.96\.7 .+ 1\n(0\.96\.\d .+ 1\n){4}older .+ 3\nnot known .+\n```/u.test(
        fixed.texts[0] ?? "",
      ),
      fixed,
    );
    check(
      "a status with many fixed issues stays short",
      fixed.texts.length === 1 &&
        fixed.texts[0]?.startsWith("🟢 Daily server status · all OK\n") === true &&
        /Fixed since the last status · \d+\n(- .+\n){5}- and \d+ more$/u.test(fixed.texts[0]) &&
        fixed.messages.every(fitsDiscord),
      fixed,
    );

    const before = readFileSync(join(state, "fleet-watch.json"), "utf8");
    world.homesDown = ["all"];
    world.silent = [...world.leaseweb, ...world.contabo].map(({ ip }) => ip);
    const alone = await run();
    check(
      "a watch machine without a network blames no server",
      alone.code === 1 && alone.texts.length === 0 && readFileSync(join(state, "fleet-watch.json"), "utf8") === before,
      alone,
    );
    const noKey = await run(2, [], { LEASEWEB_API_KEY_JP: "" });
    check(
      "a missing account key fails the run",
      noKey.code === 1 && noKey.texts.length === 0 && noKey.printed.includes("Set LEASEWEB_API_KEY_JP."),
      noKey,
    );
    check("the watch starts no SSH", !existsSync(join(work, "ssh-starts")), null);
    check(
      "the output has no secret, no address of the webhook and no customer email",
      !/hook-secret|fleet-secret|leaseweb-secret|contabo-secret|example\.test/u.test(output),
      output.slice(-2000),
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  const passed = checks.every((item) => item.passed);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed, checks }, null, 2)}\n`);
  for (const item of checks) process.stdout.write(`${item.passed ? "ok  " : "FAIL"} ${item.name}\n`);
  if (!passed) process.exitCode = 1;
}

await main();
