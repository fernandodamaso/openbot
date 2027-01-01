import { type DynamicRecord, isBoolean, isNumber, isString } from "@openbot/contracts/runtime-values";
import {
  CLIENT_COMPUTER_FAILURE_CODES,
  CLIENT_COMPUTER_LIMITS,
  type ClientComputerCommand,
  type ClientComputerFailureCode,
  type ClientComputerInfo,
  type ClientComputerResult,
  clientComputerNeedsComputerUse,
  decodeClientComputerCommand,
} from "@openbot/contracts/team-protocol/client-computer-v1";
import { redactSecretsKeepingUnscanned, redactText } from "@openbot/logging";
import { Effect, Schema } from "effect";
import { capHeadTailText } from "../model-text-limit";
import { type DynamicToolResult, isRecord } from "../protocol";
import { LOST_BACKSLASHES_REASON, lostBackslashes } from "./lost-backslashes";
import type { WorkOrigin } from "./work-origin";

export const USER_COMPUTER_TOOL = "user_computer";

export const USER_COMPUTER_ACTIONS = [
  "run",
  "read_file",
  "write_file",
  "list_directory",
  "open",
  "screenshot",
  "list_machines",
  "rename_machine",
  "computer_tools",
  "computer_use",
] as const;

type UserComputerAction = (typeof USER_COMPUTER_ACTIONS)[number];

export class ClientComputerFailed extends Schema.TaggedError<ClientComputerFailed>()("ClientComputerFailed", {
  code: Schema.Literals(CLIENT_COMPUTER_FAILURE_CODES),
  message: Schema.String,
}) {}

export interface LostClientComputer {
  id: string;
  name: string;
  lostAt: number;
}

export interface GrantedClientComputer {
  memberId: string;
  computer: ClientComputerInfo;
}

export type ComputerRequesters = readonly string[] | "unknown" | "script" | null;

export interface ClientComputer {
  computers(memberId: string): readonly ClientComputerInfo[];
  lostComputers(memberId: string): readonly LostClientComputer[];
  granted(agentId: string): readonly GrantedClientComputer[];
  lostGranted(agentId: string): readonly LostClientComputer[];
  hadComputerUse(memberId: string, computerId: string): boolean;
  waitForComputerUse(memberId: string, computerId: string, longestMs: number): Effect.Effect<void>;
  call(
    memberId: string,
    computerId: string,
    agent: { id: string; name: string },
    command: ClientComputerCommand,
    unattended?: boolean,
  ): Effect.Effect<ClientComputerResult, ClientComputerFailed>;
}

const UNATTENDED_STEPS =
  "The person who shares the computer can also let you use it without their message: in the OpenBot desktop app on that computer, open the server that runs you, then Server settings > General > Your computer > Use without my message. That choice needs a recent version of OpenBot on that computer and on this server.";

const SHARING_STEPS =
  "in the OpenBot desktop app on that computer, open the server that runs you, then Server settings > General > Your computer, and make sure that Share this computer with agents is on. The desktop app and this server must be version 0.90.0 or later. The web app and the phone app do not have this switch.";

const NOT_REACHABLE_NOW = "This server cannot reach a computer of the person who sent this message now.";

const CHECK_SHARING = `Sharing can be off for this server, or the computer can be offline or have OpenBot closed. Tell the person: ${SHARING_STEPS} If it is already on, they can try again in a minute.`;

const WAIT_FIRST = `The computer can come back by itself. Tell the person only this: keep OpenBot open on that computer and try again in about a minute. Do not tell them to change a setting now. When a later message from them still does not reach that computer, tell them: ${SHARING_STEPS}`;

const SAME_COMPUTER =
  "That section does not show for a server that runs on the same computer, because its agents already run there: when the person means the computer that runs you, use your own shell, files and browser for it, with no sharing. When you do not know which computer they mean, ask. Do not try another way to reach another computer.";

const NOT_SEEN = "It has not seen a shared computer of this person since the server started.";

const RECENT_LOSS_MS = 60_000;
const SHOWN_LOST_COMPUTERS = 5;

const UNKNOWN_REQUESTER =
  "OpenBot does not know which person this work is for, so it cannot use a shared computer now, and sharing is not the cause. Tell the person to send the request again in a new message in the OpenBot app. Do not try another way to reach their computer.";

const SCRIPT_REQUESTER =
  "A local script sent this message, not a person in the OpenBot app, so it cannot use a person's shared computer, and sharing is not the cause. When the request is about the computer that runs you, use your own shell, files and browser for it. When it is about another computer, tell the person to send the request to you in their own message in the OpenBot app. Do not tell them to change a setting, and do not try another way to reach that computer.";

const NOT_PERSON_TURN = `This turn cannot use the person's computer, and sharing is not the cause. A shared computer works only in a turn whose messages all come from the one person who shares it, and this turn did not come only from that person (for example, it also holds a message from another agent, a routine or another person). Tell the person to send the request again in their own message. ${UNATTENDED_STEPS} Do not try another way to reach their computer.`;

const IN_CHANNEL = `${USER_COMPUTER_TOOL} does not work here, because all members read a channel and no computer lets you work without its owner's message. Ask the person to send this request to you in your direct chat, where you can use the computer that they share. ${UNATTENDED_STEPS} Do not try another way to reach their computer.`;

const OUTSIDE_WORK =
  "You may use a shared computer without its owner's message, but not in this turn, and no setting changes that. This work started from, or includes, a message from outside the OpenBot app, such as an email, a webhook, an outside chat, a script or a connected MCP app, or OpenBot cannot tell where it started. A routine that such work created, changed or tested also counts. Ask the person to send this request to you in their own message in the OpenBot app or, for a routine, to create it again there or on the Routines page. Do not try another way to reach that computer.";

const SENT_HERE = `The person sent this message from OpenBot on the computer that runs you, so you already run on that computer: use your own shell, files and browser for it, with no sharing. No other computer of theirs is shared with this server now. When they mean another computer, tell them: ${SHARING_STEPS} Do not try another way to reach that computer.`;

const FAILURES: Record<Exclude<ClientComputerFailureCode, "not-shared" | "timeout">, string> = {
  denied: "The person denied this action on their computer. Do not try it again in another way; tell the person.",
  "not-found": "The file or folder does not exist on the person's computer.",
  failed: "The action failed on the person's computer.",
};

function noAnswer(name: string): string {
  return `The person's computer "${name}" sent no answer in time. If it asked for approval, the request opened only on the screen of "${name}", not in this chat, and it closed after 2 minutes. Tell the person this: keep OpenBot open on "${name}", unlock it, and look at its screen for the request when you try again.`;
}

function unattendedNoAnswer(name: string): string {
  return `The computer "${name}" sent no answer in time. If it asked for approval, the request opened only on the screen of "${name}" and closed after 2 minutes, because no person was there to answer. Say this in your result: for work without a person there, its owner can set Approval to Full access in Server settings > General > Your computer on "${name}".`;
}

function lostAgo(lostAt: number, now: number): string {
  const minutes = Math.floor((now - lostAt) / 60_000);
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}

function lostNames(lost: readonly LostClientComputer[], now: number): string {
  return lost.map(({ name, lostAt }) => `"${name}" ${lostAgo(lostAt, now)}`).join(", ");
}

function oneLost(lost: LostClientComputer, shared: readonly ClientComputerInfo[]): string {
  const now = Date.now();
  return `The person shared "${lost.name}" before, and the server lost it ${lostAgo(lost.lostAt, now)}. ${now - lost.lostAt < RECENT_LOSS_MS ? WAIT_FIRST : CHECK_SHARING} Do not use another computer in its place unless the person asks for that. The shared computers now are ${computerNames(shared)}.`;
}

function notReachable(computer: ClientComputer | null, memberId: string | undefined, targetId?: string): string {
  if (!computer || memberId === undefined) return `${NOT_REACHABLE_NOW} ${CHECK_SHARING} ${SAME_COMPUTER}`;
  const shared = computer.computers(memberId);
  if (shared.length > 0) {
    const target = computer.lostComputers(memberId).find(({ id }) => id === targetId);
    return target ? oneLost(target, shared) : `${NOT_REACHABLE_NOW} ${CHECK_SHARING} ${SAME_COMPUTER}`;
  }
  const lost = computer.lostComputers(memberId).slice(0, SHOWN_LOST_COMPUTERS);
  if (lost.length === 0) return `${NOT_REACHABLE_NOW} ${NOT_SEEN} ${CHECK_SHARING} ${SAME_COMPUTER}`;
  const now = Date.now();
  const names = lostNames(lost, now);
  const recent = lost.some(({ lostAt }) => now - lostAt < RECENT_LOSS_MS);
  return `${NOT_REACHABLE_NOW} This person shared a computer before, and the server lost it: ${names}. ${recent ? WAIT_FIRST : CHECK_SHARING} ${SAME_COMPUTER}`;
}

function grantedNotReachable(name?: string): string {
  const which = name ? `The computer "${name}"` : "The computer";
  return `${which} that you may use without its owner's message is not reachable now, or its owner no longer lets you use it. Say in your result that OpenBot must be open on that computer. Do not try another way to reach it.`;
}

function failureReason(
  code: ClientComputerFailureCode,
  computer: ClientComputer,
  { memberId, computer: target, unattended }: ComputerTarget,
) {
  if (code === "not-shared")
    return unattended ? grantedNotReachable(target.name) : notReachable(computer, memberId, target.id);
  if (code !== "timeout") return FAILURES[code];
  return unattended ? unattendedNoAnswer(target.name) : noAnswer(target.name);
}

function failureText(error: ClientComputerFailed, computer: ClientComputer, target: ComputerTarget): string {
  const reason = failureReason(error.code, computer, target);
  return error.message ? `${reason} ${redactText(error.message)}` : reason;
}

const LOST_PATH = `Nothing was done on the person's computer: ${LOST_BACKSLASHES_REASON}, and call the tool again.`;

const HIDDEN_CHARACTER =
  "The command or text holds an invisible control character. Usually a script string changed a single backslash: write a path with forward slashes, such as C:/Users/…, and write each other backslash twice. Then call the tool again.";

function pathArgument(args: DynamicRecord): string | null {
  if (args.action === "run") return optionalText(args.cwd);
  if (args.action === "read_file" || args.action === "write_file" || args.action === "list_directory")
    return optionalText(args.path);
  if (args.action !== "open") return null;
  const target = optionalText(args.target);
  return target === null || /^(?:https?|mailto):/iu.test(target) ? null : target;
}

function losesPath(args: unknown, target: ClientComputerInfo | string): boolean {
  if (!isRecord(args) || isString(target) || target.platform !== "win32") return false;
  const path = pathArgument(args);
  return path !== null && lostBackslashes(path);
}

function refusedHiddenCharacter(error: ClientComputerFailed, command: ClientComputerCommand): boolean {
  if (!error.message.includes("no invisible control or format characters")) return false;
  const text = command.kind === "run" ? command.command : command.kind === "write_file" ? command.text : "";
  return /[^\P{Cc}\t\n\r]/u.test(text);
}

function failure(text: string): DynamicToolResult {
  return { success: false, contentItems: [{ type: "inputText", text }] };
}

function personTurn(requesters: Exclude<ComputerRequesters, "unknown" | "script">): requesters is readonly string[] {
  return requesters !== null && requesters.length <= 1;
}

function optionalText(value: unknown): string | null {
  return isString(value) && value.trim() ? value : null;
}

function runTimeout(value: unknown): number {
  if (!isNumber(value) || !Number.isFinite(value)) return CLIENT_COMPUTER_LIMITS.runDefaultMs;
  return Math.min(CLIENT_COMPUTER_LIMITS.runMaxMs, Math.max(CLIENT_COMPUTER_LIMITS.runMinMs, Math.round(value)));
}

function decodedCommand(args: DynamicRecord): ClientComputerCommand {
  switch (args.action) {
    case "run":
      return decodeClientComputerCommand({
        kind: "run",
        command: args.command,
        cwd: optionalText(args.cwd),
        timeoutMs: runTimeout(args.timeoutMs),
      });
    case "read_file":
    case "list_directory":
      return decodeClientComputerCommand({ kind: args.action, path: args.path });
    case "write_file":
      return decodeClientComputerCommand({
        kind: "write_file",
        path: args.path,
        text: args.text,
        append: isBoolean(args.append) && args.append,
      });
    case "open":
      return decodeClientComputerCommand({ kind: "open", target: args.target });
    case "rename_machine":
      return decodeClientComputerCommand({ kind: "rename", name: args.name });
    case "computer_tools":
      return decodeClientComputerCommand({ kind: "computer_tools", tool: optionalText(args.tool)?.trim() ?? null });
    case "computer_use":
      return decodeClientComputerCommand({ kind: "computer_use", tool: args.tool, arguments: args.arguments ?? {} });
    default:
      return { kind: "screenshot" };
  }
}

const USAGE: Record<Exclude<UserComputerAction, "list_machines">, string> = {
  run: `run needs command (at most ${CLIENT_COMPUTER_LIMITS.command} characters); cwd and timeoutMs are optional.`,
  read_file: "read_file needs path.",
  write_file: `write_file needs path and text (at most ${CLIENT_COMPUTER_LIMITS.writeText} characters); append is optional.`,
  list_directory: "list_directory needs path.",
  open: "open needs target: an http, https or mailto URL, or a file or folder path.",
  screenshot: "screenshot takes no other arguments.",
  rename_machine: `rename_machine needs name (1 to ${CLIENT_COMPUTER_LIMITS.name} characters).`,
  computer_tools: "computer_tools takes an optional tool: a Computer Use tool name, to get its full input schema.",
  computer_use: `computer_use needs tool (a Computer Use tool name from computer_tools) and arguments (an object, at most ${CLIENT_COMPUTER_LIMITS.toolArguments} characters as JSON).`,
};

const VISIBLE_TEXT = "Text must not hold NUL or invisible format characters, such as bidirectional controls.";

const PLATFORM_NAMES = { darwin: "macOS", win32: "Windows", linux: "Linux" } as const;

function shownHome(computer: ClientComputerInfo): string {
  return computer.platform === "win32" ? computer.home.replaceAll("\\", "/") : computer.home;
}

function describedComputer(computer: ClientComputerInfo): string {
  const access =
    computer.access === "full" ? "full access" : "asks the person before each action unless they always allowed you";
  const computerUse = computer.computerUse ? ", Computer Use" : "";
  return `"${computer.name}" (${PLATFORM_NAMES[computer.platform]}, home folder ${shownHome(computer)}, shell ${computer.shell}, ${access}${computerUse})`;
}

function sameName(left: string, right: string): boolean {
  const normal = (value: string) => value.replace(/\s+/gu, " ").trim().toLowerCase();
  return normal(left) === normal(right);
}

function computerNames(computers: readonly ClientComputerInfo[]): string {
  return computers.map((computer) => `"${computer.name}"`).join(", ");
}

function chosenComputer(
  computers: readonly ClientComputerInfo[],
  lostComputers: readonly LostClientComputer[],
  machine: unknown,
): ClientComputerInfo | string {
  const wanted = optionalText(machine)?.trim();
  if (!wanted) {
    const [only] = computers;
    if (only && computers.length === 1) return only;
    return `You can use ${computers.length} computers: ${computerNames(computers)}. Give machine: the name of the computer to use.`;
  }
  const exact = computers.filter((computer) => computer.id === wanted);
  const named = exact.length ? exact : computers.filter((computer) => sameName(computer.name, wanted));
  const [match] = named;
  if (match && named.length === 1) return match;
  if (named.length > 1)
    return `More than one shared computer has the name "${wanted}". Give machine as one of these ids: ${named.map((computer) => computer.id).join(", ")}.`;
  const lost =
    lostComputers.find((computer) => computer.id === wanted) ??
    lostComputers.find((computer) => sameName(computer.name, wanted));
  if (lost) return oneLost(lost, computers);
  return `No shared computer has the name "${wanted}". The shared computers are ${computerNames(computers)}.`;
}

function machinesText(computers: readonly ClientComputerInfo[], lostComputers: readonly LostClientComputer[]): string {
  const shared = computers.map((computer) => `${describedComputer(computer)}, id ${computer.id}`).join("\n");
  const lost = lostComputers
    .filter(({ name }) => !computers.some((computer) => sameName(computer.name, name)))
    .slice(0, SHOWN_LOST_COMPUTERS);
  if (lost.length === 0) return shared;
  return `${shared}\nNot available now, because the server lost them: ${lostNames(lost, Date.now())}. When the person means one of these, give its name as machine in the next call: the answer says what to do.`;
}

function userComputerCommand(args: unknown): ClientComputerCommand | string {
  const actions = USER_COMPUTER_ACTIONS.join(", ");
  if (!isRecord(args)) return `Give action: one of ${actions}.`;
  const action = USER_COMPUTER_ACTIONS.find((name) => name === args.action);
  if (!action) return `action must be one of ${actions}.`;
  if (action === "list_machines") return "list_machines does not run a command.";
  try {
    return decodedCommand(args);
  } catch {
    return action === "screenshot" ||
      action === "rename_machine" ||
      action === "computer_tools" ||
      action === "computer_use"
      ? USAGE[action]
      : `${USAGE[action]} ${VISIBLE_TEXT}`;
  }
}

const USER_COMPUTER_TEXT_MAX_CHARS = 32_000;

function boundedComputerText(raw: string): string {
  const redacted = redactSecretsKeepingUnscanned(raw);
  if (redacted.length <= USER_COMPUTER_TEXT_MAX_CHARS) return redacted;
  const hint = `\n[Output truncated on host from ${redacted.length} chars; filter with head/tail/grep or read a smaller slice.]`;
  return `${capHeadTailText(redacted, USER_COMPUTER_TEXT_MAX_CHARS - hint.length)}${hint}`;
}

function resultItems(result: ClientComputerResult): DynamicToolResult["contentItems"] {
  return [
    ...(result.text ? [{ type: "inputText" as const, text: boundedComputerText(result.text) }] : []),
    ...(result.image ? [{ type: "inputImage" as const, imageUrl: `data:image/jpeg;base64,${result.image}` }] : []),
  ];
}

function profileAccessStep(computer: ClientComputerInfo): string {
  return `OpenBot runs the driver on "${computer.name}", and its access to signed-in browser profiles is off there. Do not follow advice to stop or configure cua-driver or to run cua-driver grant, and do not try again yet. Ask the person to open the main OpenBot window on "${computer.name}" and turn on "${PROFILE_ACCESS_SWITCH}" in Settings > Computer Use. If that switch is not there, OpenBot on "${computer.name}" is older than version 0.93.0: ask the person to update it there in Settings > Updates. The switch is on by default after the update. Never turn it on yourself. When the person says that it is on, call list_windows again and then browser_prepare one more time.`;
}

function withProfileAccessStep(
  computer: ClientComputerInfo,
  command: ClientComputerCommand,
  result: ClientComputerResult,
): ClientComputerResult {
  if (command.kind !== "computer_use" || command.tool !== "browser_prepare") return result;
  if (!PROFILE_ACCESS_OFF.test(result.text) || result.text.includes(PROFILE_ACCESS_SWITCH)) return result;
  return { ...result, text: `${result.text}\n${profileAccessStep(computer)}` };
}

function renameCheck(
  computers: readonly ClientComputerInfo[],
  target: ClientComputerInfo,
  name: string,
): DynamicToolResult | null {
  if (target.name === name)
    return {
      success: true,
      contentItems: [{ type: "inputText", text: `The computer already has the name "${name}".` }],
    };
  const taken = computers.find((computer) => computer.id !== target.id && sameName(computer.name, name));
  if (taken) return failure(`Another shared computer already has the name "${taken.name}". Choose a different name.`);
  return null;
}

const PROFILE_ACCESS_SWITCH = "Use signed-in browser profiles";
const PROFILE_ACCESS_OFF = /launch_grant_required|(?:requires|needs) --grant existing-profile/u;

const COMPUTER_USE_NOTE = `Computer Use: action computer_tools once, then computer_use (tool, arguments); Chrome: get_browser_state (existing_profile only on request); user sees cursor and can stop you.`;

export const WINDOWS_WEB_PAGE_WINDOW_RULE =
  "A msedgewebview2 window is often a page that another app shows in its own window: if a click there is refused or a reread shows no effect, take a new picture of that app's main window and, if it shows the item, click it there once by x,y (no element_token, delivery_mode foreground; allowed, do not ask), then reread.";

const WINDOWS_COMPUTER_USE_TURN_NOTE = `Win: blank Chromium capture -> bring_to_front, retry twice; foreground run_steps <=5, delay_ms <=100, else bring_to_front. ${WINDOWS_WEB_PAGE_WINDOW_RULE}`;

const WINDOWS_PATHS_NOTE = "Windows paths: use forward slashes (C:/Users/…); script strings lose single backslashes.";

const MACOS_COMPUTER_USE_TURN_NOTE =
  "Mac: ax_window_unresolved/window_never_read -> get_window_state(include_accessibility_tree:false, include_screenshot:true).";

function computerUseMissing(computer: ClientComputerInfo): string {
  return `Computer Use is not available on "${computer.name}". The person must update OpenBot on that computer and set up Computer Use there. You can still use the other actions.`;
}

const AFTER_COMPUTER_USE_STOP =
  "Your last action may have worked, and pictures and elements from before the stop are no longer valid: read the window again with get_window_state before you click, type or repeat an action.";

function computerUseStopped(computer: ClientComputerInfo): string {
  return `Computer Use stopped on "${computer.name}" and is not back yet. It worked there before, so do not ask the person to update OpenBot or to set it up again. Try once more in about 30 seconds. ${AFTER_COMPUTER_USE_STOP} If Computer Use is still off then, ask the person to open Settings > Computer Use in OpenBot on that computer, which starts it again or shows what is missing. You can still use the other actions.`;
}

function computerUseBack(computer: ClientComputerInfo): string {
  return `Computer Use stopped on "${computer.name}" and is back now, so continue the task with it. This call did not run. ${AFTER_COMPUTER_USE_STOP} If the window shows that your last action did not happen, do only that action again and finish the task.`;
}

const lostComputerUse = Effect.fn("lostComputerUse")(function* (
  computer: ClientComputer,
  { memberId, computer: target, unattended }: ComputerTarget,
  longestWaitMs: number,
) {
  if (!computer.hadComputerUse(memberId, target.id)) return computerUseMissing(target);
  yield* computer.waitForComputerUse(memberId, target.id, longestWaitMs);
  const current = computer.computers(memberId).find((shared) => shared.id === target.id);
  if (!current) return unattended ? grantedNotReachable(target.name) : notReachable(computer, memberId, target.id);
  return current.computerUse ? computerUseBack(current) : computerUseStopped(current);
});

function compactComputerSummary(computer: ClientComputerInfo): string {
  const access = computer.access === "full" ? "full" : "ask";
  const computerUse = computer.computerUse ? ", Computer Use" : "";
  return `"${computer.name}" (${PLATFORM_NAMES[computer.platform]}, id ${computer.id}, home ${shownHome(computer)}, ${computer.shell}, ${access}${computerUse})`;
}

export const SHARED_COMPUTERS_CLEARED_NOTE =
  "<openbot_shared_computers>\nThe current sender shares no computer with this server. Earlier shared-computer notes no longer apply.\n</openbot_shared_computers>";

function grantedComputersLine(granted: readonly ClientComputerInfo[], messageScoped: boolean): string {
  const list = granted.map(compactComputerSummary).join("; ");
  const scope = messageScoped ? "For this message, you" : "You";
  return `${scope} may use ${granted.length === 1 ? "this computer" : `these ${granted.length} computers`} without the owner's message, also for routines, other agents and channels: ${list}.${granted.length > 1 ? " Pass machine name." : ""} A computer marked ask needs a person at its screen.`;
}

export function computersTurnNote(
  own: readonly ClientComputerInfo[],
  granted: readonly ClientComputerInfo[],
  senderName?: string,
  messageScoped = false,
): string {
  const others = granted.filter(({ id }) => !own.some((computer) => computer.id === id));
  if (others.length === 0) return own.length > 0 ? userComputerTurnNote(own, senderName, messageScoped) : "";
  return computersNote(
    [
      ...(own.length > 0 ? [ownComputersLine(own, senderName, messageScoped)] : []),
      grantedComputersLine(others, messageScoped),
    ],
    [...own, ...others],
  );
}

function ownComputersLine(
  computers: readonly ClientComputerInfo[],
  senderName: string | undefined,
  messageScoped: boolean,
): string {
  const list = computers.map(compactComputerSummary).join("; ");
  const owner = senderName?.trim();
  return computers.length === 1
    ? messageScoped
      ? owner
        ? `Shared computer of ${owner} for this message only: ${list}.`
        : `For this message only, shared computer: ${list}.`
      : owner
        ? `Shared computer (${owner}): ${list}.`
        : `Shared computer: ${list}.`
    : messageScoped
      ? owner
        ? `Shared computers of ${owner} for this message only (${computers.length}): ${list}. Pass machine name.`
        : `For this message only, user shares ${computers.length} of their own computers: ${list}. Pass machine name.`
      : owner
        ? `Shared computers (${owner}, ${computers.length}): ${list}. Pass machine name.`
        : `User shares ${computers.length} of their own computers: ${list}. Pass machine name.`;
}

export function userComputerTurnNote(
  computers: readonly ClientComputerInfo[],
  senderName?: string,
  messageScoped = false,
): string {
  return computersNote([ownComputersLine(computers, senderName, messageScoped)], computers);
}

function computersNote(lines: readonly string[], computers: readonly ClientComputerInfo[]): string {
  const body = [
    ...lines,
    `Call openbot.tool_call "openbot.${USER_COMPUTER_TOOL}" (run, read_file, write_file, list_directory, open, screenshot, list_machines, rename_machine) for their machine; your shell/files/browser are on the server. Denied is final.`,
    ...(computers.some((computer) => computer.platform === "win32") ? [WINDOWS_PATHS_NOTE] : []),
    ...(computers.some((computer) => computer.computerUse) ? [COMPUTER_USE_NOTE] : []),
    ...(computers.some((computer) => computer.computerUse && computer.platform === "win32")
      ? [WINDOWS_COMPUTER_USE_TURN_NOTE]
      : []),
    ...(computers.some((computer) => computer.computerUse && computer.platform === "darwin")
      ? [MACOS_COMPUTER_USE_TURN_NOTE]
      : []),
  ].join(" ");
  return `<openbot_shared_computers>\n${body}\n</openbot_shared_computers>`;
}

const WAIT_LINE_DELAY_MS = 3_000;

function canAsk(computer: ClientComputerInfo, command: ClientComputerCommand): boolean {
  return computer.access === "ask" && command.kind !== "computer_tools";
}

interface ComputerTarget extends GrantedClientComputer {
  unattended: boolean;
}

interface ReachableComputers {
  targets: readonly ComputerTarget[];
  lost: readonly LostClientComputer[];
}

function reachableComputers(
  computer: ClientComputer,
  personId: string | undefined,
  agentId: string,
  origin: () => WorkOrigin,
): ReachableComputers & { refusal: string | null } {
  const own = personId === undefined ? [] : computer.computers(personId);
  const ownLost = personId === undefined ? [] : computer.lostComputers(personId);
  const granted = computer.granted(agentId);
  const grantedLost = computer.lostGranted(agentId);
  const targets = own.map((shared) => ({ memberId: personId ?? "", computer: shared, unattended: false }));
  if (granted.length === 0 && grantedLost.length === 0) return { targets, lost: ownLost, refusal: null };
  if (origin() !== "inside") return { targets, lost: ownLost, refusal: personId === undefined ? OUTSIDE_WORK : null };
  return {
    targets: [
      ...targets,
      ...granted
        .filter(({ computer: shared }) => !own.some(({ id }) => id === shared.id))
        .map((entry) => ({ ...entry, unattended: true })),
    ],
    lost: [...ownLost, ...grantedLost.filter(({ id }) => !ownLost.some((lost) => lost.id === id))],
    refusal: personId === undefined ? grantedNotReachable(grantedLost[0]?.name) : null,
  };
}

function noComputerReason(
  computer: ClientComputer | null,
  requesters: ComputerRequesters,
  place: "chat" | "channel",
  sentHere: boolean,
): string {
  if (place === "channel") return IN_CHANNEL;
  if (!computer) return notReachable(null, undefined);
  if (requesters === "unknown") return UNKNOWN_REQUESTER;
  if (requesters === "script") return SCRIPT_REQUESTER;
  if (!personTurn(requesters)) return NOT_PERSON_TURN;
  return sentHere ? SENT_HERE : notReachable(computer, requesters[0]);
}

function chatPerson(requesters: ComputerRequesters, place: "chat" | "channel"): string | undefined {
  if (place === "channel" || requesters === "unknown" || requesters === "script" || !personTurn(requesters))
    return undefined;
  return requesters[0];
}

export const runUserComputerTool = Effect.fn("runUserComputerTool")(function* (
  computer: ClientComputer | null,
  requesters: ComputerRequesters,
  agent: { id: string; name: string },
  args: unknown,
  place: "chat" | "channel" = "chat",
  sentHere = false,
  waiting: (computerName: string) => void = () => undefined,
  longestWaitMs = Number.POSITIVE_INFINITY,
  origin: () => WorkOrigin = () => "unknown",
) {
  const reachable = computer
    ? reachableComputers(computer, chatPerson(requesters, place), agent.id, origin)
    : { targets: [], lost: [], refusal: null };
  const namesComputer = isRecord(args) && optionalText(args.machine) !== null;
  if (!computer || reachable.targets.length === 0)
    return failure(reachable.refusal ?? noComputerReason(computer, requesters, place, sentHere && !namesComputer));
  const { targets, lost } = reachable;
  const computers = targets.map((target) => target.computer);
  if (isRecord(args) && args.action === "list_machines")
    return { success: true, contentItems: [{ type: "inputText", text: machinesText(computers, lost) }] };
  const command = userComputerCommand(args);
  const chosen = chosenComputer(computers, lost, isRecord(args) ? args.machine : undefined);
  if (losesPath(args, chosen)) return failure(LOST_PATH);
  if (isString(command)) return failure(command);
  if (isString(chosen)) return failure(chosen);
  const target = targets.find((entry) => entry.computer === chosen);
  if (!target) return failure(notReachable(null, undefined));
  if (clientComputerNeedsComputerUse(command) && !chosen.computerUse)
    return failure(yield* lostComputerUse(computer, target, longestWaitMs));
  if (command.kind === "rename") {
    const renamed = renameCheck(computers, chosen, command.name);
    if (renamed) return renamed;
  }
  const waitLine = canAsk(chosen, command)
    ? Effect.sync(() => waiting(chosen.name)).pipe(Effect.delay(WAIT_LINE_DELAY_MS), Effect.andThen(Effect.never))
    : Effect.never;
  return yield* computer.call(target.memberId, chosen.id, agent, command, target.unattended).pipe(
    Effect.raceFirst(waitLine),
    Effect.map((result): DynamicToolResult => {
      const items = resultItems(withProfileAccessStep(chosen, command, result));
      return { success: true, contentItems: items.length ? items : [{ type: "inputText", text: "Done." }] };
    }),
    Effect.catchTag("ClientComputerFailed", (error) => {
      const text = failureText(error, computer, target);
      return Effect.succeed(failure(refusedHiddenCharacter(error, command) ? `${HIDDEN_CHARACTER} ${text}` : text));
    }),
  );
});
