#!/usr/bin/env node
// @ts-check
import { randomUUID } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { text as consumeText } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";

const USAGE = `Usage:
  openbot-cli list [--json]
  openbot-cli run <agent> <task|-> [--wait] [--timeout 30m] [--id <key>] [--json]
  openbot-cli status <agent> <deliveryId> [--json]
  openbot-cli agent set-account <agent> <accountId|default> [--json]
  openbot-cli agent set-model <agent> <model> [--effort <effort>] [--provider <provider>] [--json]
  openbot-cli agent new-chat <agent> [--json]
  openbot-cli agent create <agent> <name> --description <text> --task <text|-> [--title <text>]
                           [--model <model>] [--provider <provider>] [--effort <effort>] [--id <key>] [--json]
  openbot-cli agent profile <agent> [--name <name>] [--title <text>] [--description <text>] [--json]
  openbot-cli agent avatar <agent> [--out <file|->] [--size <px>] [--state <state>] [--frames <n>] [--json]
  openbot-cli agent instructions <agent> [--set <file|->] [--json]
  openbot-cli routine list <agent> [--json]
  openbot-cli routine create <agent> <name> --instruction <text|-> --schedule <json> [--timezone <zone>] [--paused] [--json]
  openbot-cli routine update <agent> <routineId> [--name <name>] [--instruction <text|->] [--schedule <json>]
                             [--pause | --resume] [--json]
  openbot-cli routine delete <agent> <routineId> [--json]

<agent> is an agent ID or an agent name. Agents with Local scripts set to View only or Full are listed.
View only allows "list" and "agent avatar"; all other commands require Full.
A task or an instruction of "-" is read from standard input.
"agent create" makes a teammate of <agent>: it gets the agent's model, account and access limits.
A schedule is JSON, for example '{"kind":"daily","time":"09:00"}' or '{"kind":"custom","expression":"0 9 * * 1-5"}'.

Exit codes: 0 done, 1 the turn failed or OpenBot refused, 2 wrong command line,
3 the agent waits for a person, 4 timed out (the work continues), 5 OpenBot cannot be reached
or the agent was not found.

When OpenBot restarts during a wait, the CLI reads the new URL and token and continues.`;

const EXIT = { done: 0, failed: 1, usage: 2, needsPerson: 3, timedOut: 4, unreachable: 5 };
const CREATE_TIMEOUT_MS = 120_000;

/** @typedef {{id:string, name:string}} Agent */
/** @typedef {Agent & {access?:"view"|"full", avatarVersion?:string, status?:string, turnStartedAt?:string|null, queuedMessages?:number, server?:string}} ListedAgent */
/** @typedef {{token:string,url:string,folder:string,addedServer?:string}} Connection */
/** @typedef {Map<string, true|string>} Options */
/** @typedef {{status:string,id:string,error?:string|null,answer?:string|null,earlierAnswers?:string[],state?:string}} Delivery */

class CliError extends Error {
  /** @param {string} message @param {number} exitCode @param {boolean} [stale] */
  constructor(message, exitCode, stale) {
    super(message);
    this.exitCode = exitCode;
    this.stale = stale === true;
  }
}

function settingsDirectory() {
  switch (process.platform) {
    case "win32":
      return process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
    case "darwin":
      return join(homedir(), "Library", "Application Support");
    default:
      return process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  }
}

/** @param {string} folder @param {string} [addedServer] @returns {Promise<Connection | null>} */
async function readConnection(folder, addedServer) {
  try {
    const url = await readFile(join(folder, "url"), "utf8");
    const token = await readFile(join(folder, "token"), "utf8");
    return { token: token.trim(), url: url.trim(), folder, addedServer };
  } catch {
    return null;
  }
}

async function connections() {
  const override = process.env.OPENBOT_AUTOMATION_DIR;
  const root = join(settingsDirectory(), "OpenBot");
  const folder = override || join(root, "automation");
  const added = join(root, "local-servers");
  const ids = override ? [] : await readdir(added).catch(() => []);
  const found = await Promise.all([
    readConnection(folder),
    ...ids.sort().map((id) => readConnection(join(added, id, "automation"), id)),
  ]);
  const targets = found.filter((target) => target !== null);
  if (targets.length) return targets;
  const searched = override ? folder : `${folder} or ${added}`;
  throw new CliError(
    `OpenBot is not running, or no agent has Local scripts on (no files in ${searched}).`,
    EXIT.unreachable,
  );
}

/** @param {Connection} target @param {"GET"|"POST"} method @param {string} path @param {unknown} [body] @param {number} [timeout] */
async function sendRequest(target, method, path, body, timeout = 30000) {
  const payload = JSON.stringify(body);
  for (let attempt = 0; ; attempt++) {
    const headers = new Headers();
    headers.set("Authorization", `Bearer ${target.token}`);
    if (payload !== undefined) headers.set("Content-Type", "application/json");
    const reply = await fetch(target.url + path, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(timeout),
    }).catch(() => undefined);
    if (reply?.ok) return reply;
    const data = await reply?.json().catch((cause) => {
      if (cause instanceof SyntaxError) return null;
      throw cause;
    });
    const message = reply
      ? typeof data?.error === "string"
        ? data.error
        : `HTTP ${reply.status}`
      : `OpenBot does not answer at ${target.url}.`;
    if (reply && reply.status !== 401) {
      throw new CliError(message, reply.status === 403 ? EXIT.unreachable : EXIT.failed);
    }
    const next = attempt === 0 ? await readConnection(target.folder) : null;
    if (!next || (next.token === target.token && next.url === target.url)) {
      throw new CliError(message, EXIT.unreachable, true);
    }
    target.token = next.token;
    target.url = next.url;
  }
}

/** @param {Connection} target @param {"GET"|"POST"} method @param {string} path @param {unknown} [body] @param {number} [timeout] */
async function request(target, method, path, body, timeout = 30000) {
  const reply = await sendRequest(target, method, path, body, timeout);
  return reply.json().catch((cause) => {
    if (cause instanceof SyntaxError) return null;
    throw cause;
  });
}

/** @param {Connection} target @param {string} path @param {number} [timeout] */
async function requestBinary(target, path, timeout = 30000) {
  const reply = await sendRequest(target, "GET", path, undefined, timeout);
  return {
    bytes: Buffer.from(await reply.arrayBuffer()),
    etag: reply.headers.get("etag"),
    frames: reply.headers.get("x-avatar-frames"),
    fps: reply.headers.get("x-avatar-fps"),
  };
}

/** @param {Connection} target @returns {Promise<{target: Connection, agents: ListedAgent[], error?: unknown}>} */
async function readAgents(target) {
  try {
    const reply = await sendRequest(target, "GET", "/v1/agents");
    /** @type {ListedAgent[]} */
    const agents = await reply.json();
    if (target.addedServer === undefined) return { target, agents };
    const server = decodeURIComponent(reply.headers.get("x-openbot-server-name") ?? target.addedServer);
    return { target, agents: agents.map((agent) => ({ ...agent, server })) };
  } catch (error) {
    return { target, agents: [], error };
  }
}

/** @param {unknown[]} failures */
function warnAboutMissingAgents(failures) {
  for (const failure of failures) {
    console.error(`Some agents can be missing. ${failure instanceof Error ? failure.message : failure}`);
  }
}

async function listAgents() {
  const answers = await Promise.all((await connections()).map(readAgents));
  const failures = answers.flatMap(({ error }) => (error ? [error] : []));
  if (failures.length === answers.length) throw failures[0];
  warnAboutMissingAgents(failures);
  return answers.flatMap(({ agents }) => agents);
}

/** @param {string} reference */
async function selectAgent(reference) {
  const key = reference.trim().toLocaleLowerCase();
  const isId = /^(agent|bot)-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(reference);
  const targets = await connections();
  const main = targets.filter(({ addedServer }) => addedServer === undefined);
  const added = targets.filter(({ addedServer }) => addedServer !== undefined);
  /** @type {{agent: Agent, target: Connection}[]} */
  let named = [];
  /** @type {unknown[]} */
  const failures = [];
  let mainFailed = false;
  for (const group of [main, added]) {
    const answers = await Promise.all(group.map(readAgents));
    const found = answers.flatMap(({ target, agents }) =>
      agents.map(({ access, avatarVersion, status, turnStartedAt, queuedMessages, server, ...agent }) => ({
        agent,
        target,
      })),
    );
    const exact = found.find(({ agent }) => agent.id === reference);
    if (exact) return exact;
    if (!named.length) named = found.filter(({ agent }) => agent.name.trim().toLocaleLowerCase() === key);
    failures.push(...answers.flatMap(({ error }) => (error ? [error] : [])));
    if (group === main) mainFailed = failures.length > 0;
    if (group === main && !isId && (named.length || mainFailed)) break;
  }
  if (named.length === 1 && named[0]) {
    if (!failures.length) return named[0];
    const cause = failures[0] instanceof Error ? failures[0].message : failures[0];
    throw new CliError(
      `${cause} That server can also have an agent "${reference}". Use the agent ID.`,
      EXIT.unreachable,
    );
  }
  if (!named.length) {
    if (mainFailed || failures.length === targets.length) throw failures[0];
    warnAboutMissingAgents(failures);
  }
  const reason = named.length
    ? `${named.length} agents are named "${reference}". Use the agent ID.`
    : `No agent "${reference}" with Local scripts on. Run "openbot-cli list".`;
  throw new CliError(reason, named.length ? EXIT.usage : EXIT.unreachable);
}

/** @param {string} input */
function waitLimit(input) {
  const parts = /^(\d+)([hms]?)$/u.exec(input.trim());
  if (!parts) throw new CliError(`"${input}" is not a duration such as 90s, 5m or 2h.`, EXIT.usage);
  return Number(parts[1]) * 1000 * (parts[2] === "h" ? 3600 : parts[2] === "m" ? 60 : 1);
}

const switches = new Set("json wait help paused pause resume".split(" "));
const argumentsWithValues = new Set(
  "timeout id effort provider model name title description task set out size state frames instruction schedule timezone".split(
    " ",
  ),
);

/** @param {string[]} input */
function argumentsOf(input) {
  /** @type {Options} */
  const flags = new Map();
  const words = [];
  const args = input.values();
  for (const part of args) {
    if (part === "--") {
      words.push(...args);
      break;
    }
    if (!part.startsWith("--")) {
      words.push(part);
      continue;
    }
    const option = part.slice(2);
    if (switches.has(option)) flags.set(part, true);
    else if (argumentsWithValues.has(option)) {
      const arg = args.next();
      if (arg.done) throw new CliError(`${part} needs a value.`, EXIT.usage);
      flags.set(part, arg.value);
    } else throw new CliError(`Unknown option ${part}.`, EXIT.usage);
  }
  return { words, flags };
}

function readStdin() {
  return consumeText(process.stdin);
}

/** @param {string} status */
function finished(status) {
  return ["failed", "cancelled", "interrupted", "completed"].includes(status);
}

/** @param {Connection} target @param {Agent} agent @param {string} id @param {number | undefined} wait */
async function deliveryState(target, agent, id, wait) {
  const path = agentPath(agent);
  const deadline = Date.now() + (wait ?? 0);
  for (;;) {
    let current;
    try {
      current = await request(target, "GET", `${path}/deliveries/${encodeURIComponent(id)}`);
      if (finished(current.status))
        return { data: current, code: current.status === "completed" ? EXIT.done : EXIT.failed };
      if (wait === undefined) return { data: current, code: EXIT.done };
      if (["queued", "running"].includes(current.status)) {
        const pending = await request(target, "GET", `${path}/pending`);
        const holdsTurn = pending.prompts.some((/** @type {{ detached?: true }} */ prompt) => !prompt.detached);
        if (pending.approvals.length || holdsTurn || pending.browserTakeovers.length) {
          return { data: { ...current, pending, state: "needs-person" }, code: EXIT.needsPerson };
        }
      }
    } catch (issue) {
      if (!(issue instanceof CliError && issue.stale && wait !== undefined && deadline > Date.now())) throw issue;
    }
    const left = deadline - Date.now();
    if (left <= 0) return { data: { ...current, state: "timed-out" }, code: EXIT.timedOut };
    await delay(Math.min(left, 2000));
  }
}

/** @param {string[]} args @param {Options} flags @param {number} limit */
async function submit(args, flags, limit) {
  const [name, input] = args;
  if (args.length !== 2 || !name || input === undefined) throw new CliError(USAGE, EXIT.usage);
  const task = await textOrStdin(input);
  if (!task.trim()) throw new CliError("The task is empty.", EXIT.usage);
  const { agent, target } = await selectAgent(name);
  const receipt = await request(target, "POST", `${agentPath(agent)}/messages`, {
    clientMessageId: flagText(flags, "--id") ?? `cli-${randomUUID()}`,
    text: task,
  });
  const queued = receipt.deliveries.find(
    (/** @type {{recipientAgentId:string}} */ delivery) => delivery.recipientAgentId === agent.id,
  );
  if (!queued) throw new CliError("OpenBot did not queue the message.", EXIT.failed);
  const result = { messageId: receipt.messageId, agent, deliveryId: queued.id };
  if (flags.has("--wait")) {
    const { data, code } = await deliveryState(target, agent, queued.id, limit);
    return { exitCode: code, text: describeDelivery(agent, data), result: { ...result, ...data } };
  }
  return {
    exitCode: EXIT.done,
    result: { ...result, status: queued.status },
    text: `Queued for ${agent.name}: delivery ${queued.id} (${queued.status}).`,
  };
}

/** @param {string[]} args @param {Options} flags */
async function updateAgent(args, flags) {
  const [action, name, value] = args;
  if (["profile", "create", "instructions", "avatar"].includes(action)) return agentSetupCommand(args, flags);
  if (!name) throw new CliError(USAGE, EXIT.usage);
  if (action === "new-chat" && args.length === 2) {
    const { target, agent } = await selectAgent(name);
    await request(target, "POST", `${agentPath(agent)}/context/clear`);
    return {
      result: { cleared: true, agent },
      text: `${agent.name}: new chat started. The agent forgets the chat above; its setup stays.`,
      exitCode: EXIT.done,
    };
  }
  if (!value || args.length !== 3 || !["set-account", "set-model"].includes(action))
    throw new CliError(USAGE, EXIT.usage);
  const settings =
    action === "set-account"
      ? { providerAccountId: value }
      : { model: value, reasoningEffort: flagText(flags, "--effort"), provider: flagText(flags, "--provider") };
  const { target, agent } = await selectAgent(name);
  const saved = await request(target, "POST", `${agentPath(agent)}/settings`, settings);
  const { provider, model, reasoningEffort, providerAccountId } = saved;
  const account = providerAccountId ?? "default";
  const text = `${saved.name}: ${provider} ${model} (${reasoningEffort}), account ${account}.`;
  return { text, result: { agent: saved }, exitCode: EXIT.done };
}

/** @param {string[]} words @param {Options} flags */
async function execute(words, flags) {
  const [verb, ...args] = words;
  if (flags.has("--help") || !verb) throw new CliError(USAGE, verb ? EXIT.done : EXIT.usage);
  const limit = waitLimit(flagText(flags, "--timeout") ?? "30m");
  switch (verb) {
    case "routine":
      return routineCommand(args, flags);
    case "agent":
      return updateAgent(args, flags);
    case "run":
      return submit(args, flags, limit);
    case "list": {
      if (args.length) break;
      const agents = await listAgents();
      const lines = agents.map(({ id, name, server }) => [id, name, ...(server ? [server] : [])].join("\t"));
      return { text: lines.join("\n"), result: { agents }, exitCode: EXIT.done };
    }
    case "status": {
      const [reference, id] = args;
      if (!id || !reference || args.length !== 2) break;
      const { target, agent } = await selectAgent(reference);
      const { data, code } = await deliveryState(target, agent, id, undefined);
      return { text: describeDelivery(agent, data), result: { agent, ...data }, exitCode: code };
    }
  }
  throw new CliError(USAGE, EXIT.usage);
}

/**
 * @param {Map<string, string | true>} flags
 * @param {string} name
 * @returns {string | undefined}
 */
function flagText(flags, name) {
  const value = flags.get(name);
  return typeof value === "string" ? value : undefined;
}

/** @param {string} value */
async function textOrStdin(value) {
  return value === "-" ? readStdin() : value;
}

/** @param {string} value */
function schedule(value) {
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {}
  throw new CliError(`--schedule must be a JSON object such as '{"kind":"daily","time":"09:00"}'.`, EXIT.usage);
}

/** @param {{ id: string, name: string }} agent */
const agentPath = (agent) => `/v1/agents/${encodeURIComponent(agent.id)}`;

/** @param {string | undefined} raw @param {string} flag @param {number} fallback @param {number} min @param {number} max */
function avatarIntOption(raw, flag, fallback, min, max) {
  if (raw === undefined) return fallback;
  if (!/^\d+$/u.test(raw.trim())) throw new CliError(`${flag} must be an integer from ${min} to ${max}.`, EXIT.usage);
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new CliError(`${flag} must be an integer from ${min} to ${max}.`, EXIT.usage);
  }
  return value;
}

/** @param {string | undefined} raw */
function avatarStateOption(raw) {
  if (raw === undefined) return "idle";
  const value = raw.trim();
  if (value === "idle" || value === "ready" || value === "queued") return "idle";
  if (value === "working" || value === "needs-person") return value;
  throw new CliError("--state must be idle, ready, queued, working or needs-person.", EXIT.usage);
}

/** @param {string | null} etag */
function avatarVersionFromEtag(etag) {
  const match = /^"([^-"]+)-/u.exec(etag ?? "");
  return match ? match[1] : undefined;
}

/**
 * @param {string[]} rest
 * @param {Map<string, string | true>} flags
 * @returns {Promise<{ result: any, exitCode: number, text: string, binary?: Buffer }>}
 */
async function agentSetupCommand(rest, flags) {
  const [action, reference, name] = rest;
  if (!reference) throw new CliError(USAGE, EXIT.usage);
  if (action === "create") {
    const description = flagText(flags, "--description");
    const task = flagText(flags, "--task");
    if (!name || rest.length > 3 || !description || task === undefined) throw new CliError(USAGE, EXIT.usage);
    const initialMessage = await textOrStdin(task);
    if (!initialMessage.trim()) throw new CliError("The task is empty.", EXIT.usage);
    const title = flagText(flags, "--title");
    const model = flagText(flags, "--model");
    const provider = flagText(flags, "--provider");
    const effort = flagText(flags, "--effort");
    const { target, agent: parent } = await selectAgent(reference);
    const operationId = flagText(flags, "--id") ?? `cli-${randomUUID()}`;
    const body = {
      name,
      description,
      initialMessage,
      operationId,
      ...(title === undefined ? {} : { title }),
      ...(model === undefined ? {} : { model }),
      ...(provider === undefined ? {} : { provider }),
      ...(effort === undefined ? {} : { reasoningEffort: effort }),
    };
    const created = await request(target, "POST", `${agentPath(parent)}/agents`, body, CREATE_TIMEOUT_MS).catch(
      (error) => {
        if (!(error instanceof CliError) || !error.stale) throw error;
        throw new CliError(
          `${error.message} To try again without a second agent, add --id ${operationId}.`,
          error.exitCode,
        );
      },
    );
    const access = created.localScripts
      ? "Local scripts are on."
      : "Local scripts are off: turn them on in its settings to use it here.";
    return {
      result: { agent: created },
      exitCode: EXIT.done,
      text: `Created ${created.name} (${created.id}): ${created.provider} ${created.model}. ${access}`,
    };
  }
  if (rest.length > 2) throw new CliError(USAGE, EXIT.usage);
  if (action === "avatar") {
    const out = flagText(flags, "--out");
    const sizeText = flagText(flags, "--size");
    const stateText = flagText(flags, "--state");
    const framesText = flagText(flags, "--frames");
    const size = avatarIntOption(sizeText, "--size", 256, 32, 512);
    const state = avatarStateOption(stateText);
    const frames = avatarIntOption(framesText, "--frames", 1, 1, 16);
    if (size * frames > 4096) throw new CliError("size * frames must be at most 4096.", EXIT.usage);
    const structured = flags.has("--json");
    if (out === "-" && structured) throw new CliError("Do not combine --out - with --json.", EXIT.usage);
    if (out === undefined && !structured) throw new CliError("Specify --out <file|-> or --json.", EXIT.usage);
    const { target, agent } = await selectAgent(reference);
    const query = new URLSearchParams();
    if (sizeText !== undefined) query.set("size", String(size));
    if (stateText !== undefined) query.set("state", stateText.trim());
    if (framesText !== undefined) query.set("frames", String(frames));
    const suffix = query.size > 0 ? `?${query}` : "";
    const {
      bytes,
      etag,
      frames: headerFrames,
      fps: headerFps,
    } = await requestBinary(target, `${agentPath(agent)}/avatar${suffix}`);
    const avatarVersion = avatarVersionFromEtag(etag);
    const frameCount = headerFrames ? Number(headerFrames) : frames;
    const fps = headerFps ? Number(headerFps) : 0;
    if (out === "-") return { result: {}, exitCode: EXIT.done, text: "", binary: bytes };
    const metadata = {
      agent,
      bytes: bytes.length,
      mimeType: "image/png",
      size,
      state,
      frames: frameCount,
      fps,
      ...(avatarVersion ? { avatarVersion } : {}),
    };
    if (out !== undefined) {
      try {
        await writeFile(out, bytes);
      } catch {
        throw new CliError(`Cannot write ${out}.`, EXIT.failed);
      }
      return {
        result: { ...metadata, path: out },
        exitCode: EXIT.done,
        text: `${agent.name}: saved avatar to ${out} (${bytes.length} bytes).`,
      };
    }
    return {
      result: { ...metadata, pngBase64: bytes.toString("base64") },
      exitCode: EXIT.done,
      text: "",
    };
  }
  const { target, agent } = await selectAgent(reference);
  if (action === "profile") {
    const body = Object.fromEntries(
      ["name", "title", "description"].flatMap((key) => {
        const value = flagText(flags, `--${key}`);
        return value === undefined ? [] : [[key, value]];
      }),
    );
    if (Object.keys(body).length === 0) throw new CliError(USAGE, EXIT.usage);
    const updated = await request(target, "POST", `${agentPath(agent)}/profile`, body);
    return {
      result: { agent: updated },
      exitCode: EXIT.done,
      text: `${updated.name}: ${updated.title || "no title"}. ${updated.description}`,
    };
  }
  const source = flagText(flags, "--set");
  if (source === undefined) {
    const file = await request(target, "GET", `${agentPath(agent)}/instructions`);
    return { result: { agent, instructions: file }, exitCode: EXIT.done, text: file.text };
  }
  const text = source === "-" ? await readStdin() : await readFile(source, "utf8").catch(() => null);
  if (text === null) throw new CliError(`Cannot read ${source}.`, EXIT.usage);
  const file = await request(target, "POST", `${agentPath(agent)}/instructions`, { text });
  return {
    result: { agent, instructions: file },
    exitCode: EXIT.done,
    text: `${agent.name}: ${file.fileName} saved (${file.text.length} characters).`,
  };
}

/**
 * @param {{ id: string, name: string, active: boolean, hiddenFields?: string[] }} routine
 */
function routineLine({ id, name, active, hiddenFields }) {
  const line = `${id}\t${active ? "on" : "paused"}\t${name}`;
  return hiddenFields ? `${line}\thas hidden text` : line;
}

/**
 * @param {string[]} rest
 * @param {Map<string, string | true>} flags
 * @returns {Promise<{ result: any, exitCode: number, text: string }>}
 */
async function routineCommand(rest, flags) {
  const [action, reference, second] = rest;
  if (!reference) throw new CliError(USAGE, EXIT.usage);
  if (action === "list") {
    if (rest.length > 2) throw new CliError(USAGE, EXIT.usage);
    const { target, agent } = await selectAgent(reference);
    /** @type {Array<{ id: string, name: string, active: boolean, hiddenFields?: string[] }>} */
    const routines = await request(target, "GET", `${agentPath(agent)}/routines`);
    return {
      result: { agent, routines },
      exitCode: EXIT.done,
      text: routines.map(routineLine).join("\n"),
    };
  }
  if (!second || rest.length > 3) throw new CliError(USAGE, EXIT.usage);
  if (action === "delete") {
    const { target, agent } = await selectAgent(reference);
    await request(target, "POST", `${agentPath(agent)}/routines/${encodeURIComponent(second)}/delete`);
    return {
      result: { agent, deleted: second },
      exitCode: EXIT.done,
      text: `${agent.name}: routine ${second} deleted.`,
    };
  }
  const instruction = flagText(flags, "--instruction");
  const scheduleText = flagText(flags, "--schedule");
  if (action !== "create" && action !== "update") throw new CliError(USAGE, EXIT.usage);
  if (action === "create" && (instruction === undefined || scheduleText === undefined))
    throw new CliError(USAGE, EXIT.usage);
  const paused = flags.has("--pause") || flags.has("--paused");
  if (paused && flags.has("--resume")) throw new CliError(USAGE, EXIT.usage);
  /** @type {Record<string, unknown>} */
  const body = {
    ...(instruction === undefined ? {} : { instruction: await textOrStdin(instruction) }),
    ...(scheduleText === undefined ? {} : { schedule: schedule(scheduleText) }),
  };
  let path;
  if (action === "create") {
    const timezone = flagText(flags, "--timezone");
    Object.assign(body, {
      name: second,
      active: !paused,
      ...(timezone === undefined ? {} : { timezone }),
    });
    path = "routines";
  } else {
    const name = flagText(flags, "--name");
    Object.assign(body, {
      ...(name === undefined ? {} : { name }),
      ...(paused ? { active: false } : flags.has("--resume") ? { active: true } : {}),
    });
    if (Object.keys(body).length === 0) throw new CliError(USAGE, EXIT.usage);
    path = `routines/${encodeURIComponent(second)}`;
  }
  const { target, agent } = await selectAgent(reference);
  const routine = await request(target, "POST", `${agentPath(agent)}/${path}`, body);
  return {
    result: { agent, routine },
    exitCode: EXIT.done,
    text: `${agent.name}: routine ${routine.name} (${routine.id}) ${routine.active ? "on" : "paused"}.`,
  };
}

/** @param {Agent} agent @param {Delivery} delivery */
function describeDelivery(agent, delivery) {
  const { name, id } = agent;
  const { status, state, answer, earlierAnswers = [], error } = delivery;
  if (state === "timed-out") return `Timed out while ${name} works (${status}). Delivery ${delivery.id} continues.`;
  if (state === "needs-person")
    return `${name} waits for a person: answer in OpenBot, then run "openbot-cli status ${id} ${delivery.id}".`;
  if (!finished(status)) return `${name}: ${status}.`;
  const answers = [...earlierAnswers, answer].filter(Boolean).join("\n\n");
  if (status === "completed") return answers || `${name} finished with no answer.`;
  const summary = error ? `${status}: ${error}` : status;
  return [`${name}: ${summary}`, answers].filter(Boolean).join("\n");
}

async function runCli() {
  let structured = false;
  try {
    const { words, flags } = argumentsOf(process.argv.slice(2));
    structured = flags.has("--json");
    const output = await execute(words, flags);
    if ("binary" in output && output.binary instanceof Uint8Array) process.stdout.write(output.binary);
    else
      console.log(
        structured
          ? JSON.stringify({ ok: output.exitCode === 0, exitCode: output.exitCode, ...output.result })
          : output.text,
      );
    return output.exitCode;
  } catch (cause) {
    const exitCode = cause instanceof CliError ? cause.exitCode : EXIT.failed;
    const error = cause instanceof Error ? cause.message : String(cause);
    if (structured) console.log(JSON.stringify({ ok: exitCode === 0, exitCode, error }));
    else if (exitCode) console.error(error);
    else console.log(error);
    return exitCode;
  }
}

process.exitCode = await runCli();
