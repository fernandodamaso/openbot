import { rmSync } from "node:fs";
import { chmod } from "node:fs/promises";
import { connect, createServer, type Server, type Socket } from "node:net";
import { Transform, type TransformCallback } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import type { ComputerUseCursorPoint } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Result } from "effect";
import {
  type ExecutableLaunch,
  executableLaunch,
  launchOfRequestedExecutable,
  launchStartedNothing,
  launchStartedNothingResult,
  parseToolCallEnvelope,
  withToolCallArgs,
} from "./cua-driver-app-launch";
import { CuaDriverDaemonClient } from "./cua-driver-daemon-client";
import { CuaDriverFailure, cuaIO } from "./cua-driver-effects";
import {
  type ElementFrame,
  type ElementSnapshot,
  type ElementTarget,
  elementCenterInWindow,
  elementOf,
  readScopeOf,
  roleMatches,
  snapshotIn,
  snapshotKey,
  type WindowReadScope,
} from "./cua-driver-element-cursor";
import {
  type FinderFolderLaunch,
  finderFolderLaunch,
  launchAfterOpeningFolders,
  type OpenFinderFolders,
} from "./cua-driver-finder-folders";
import {
  desktopInputsOf,
  INPUT_LIMIT_MS,
  InputWatch,
  inputLimitMs,
  mentionsHeldDesktop,
  stepsLimitMs,
  UNFINISHED_INPUT_ANSWER,
} from "./cua-driver-input-watch";
import { takesWindowPicture, withoutLockedScreenPicture } from "./cua-driver-locked-screen";
import { parseAnswerLine, rewriteCallAnswer } from "./cua-driver-structured-text";
import { closeUnixFd, receiveLeadingByteAndFd, sendPayloadWithFd, socketUnixFd } from "./cua-driver-unix-lane";
import { WindowControls } from "./cua-driver-window-controls";
import type { LinuxDesktopShell } from "./linux-desktop-entry";

const MAX_REQUEST_LINE_BYTES = 1_048_576;

const MAX_ANSWER_LINE_BYTES = 33_554_432;
const NEWLINE = 0x0a;

const SLOW_CALL_MS = 5_000;

const MAX_SCREENSHOT_WINDOWS = 32;

const MAX_PICTURED_SESSIONS = 64;

const COMPUTER_USE_SESSION_IDLE_MS = 60_000;

const SESSION_CALL_TIMEOUT_MS = 2_000;
const LANE_HANDSHAKE_TIMEOUT_MS = 4_000;
const SPACE_BYTE = 0x20;
const CONNECTION_SESSION_REFRESH_MS = 20_000;
const TYPING_WAIT_MAX_MS = 30_000;

const MAX_ELEMENT_SNAPSHOTS = 64;

const ELEMENT_READ_SESSION_ID = "openbot-agent-cursor";
const APP_READ_SESSION_ID = "openbot-app-launch";
const APP_READ_TIMEOUT_MS = 5_000;
const GIVE_UP_FLUSH_MS = 1_000;

const logger = createOpenBotLogger("cua-driver-tap");

export interface ObservedAction {
  tool: string;
  pid: number | null;
  windowId: number | null;
  at: number;
  sessionKey?: string | undefined;
}

export interface ObservedPointer {
  tool: string;
  windowId: number | null;
  screenshotWidth: number | null;
  dragFrom?: ComputerUseCursorPoint["dragFrom"];
  rapid?: true;
  x: number;
  y: number;
  at: number;
  sessionKey?: string | undefined;
}

export interface ComputerUseAgentSession {
  agentId: string;
  lastCallAt: number;
  action: ObservedAction | null;
  pointer: ObservedPointer | null;
  ownWindow?: ObservedAction | null;
  endedSessionKeys?: ReadonlySet<string>;
}

interface ObservedRequest {
  tool: string | null;
  list: boolean;
  action: ObservedAction | null;
  pointer: ObservedPointer | "unplaced" | null;
  sessionId: string | null;
  session: DriverSession | null;
  connection: "begins" | "begins-versioned" | "ends" | null;
  typesText: boolean;
  input: boolean;
  controls: boolean;
  element: ElementTarget | null;
  readScope: WindowReadScope | null;
  limitMs: number | null;
  rpcId?: unknown;
  cancelledId?: unknown;
  notification?: boolean;
}

interface DriverSession {
  connectionId: string;
  label: string | null;
}

interface UsedSession extends DriverSession {
  lastCallAt: number | null;
  lastControlAt: number | null;
  window: ObservedAction | null;
  action: ObservedAction | null;
  pointer: ObservedPointer | null;
}

interface AgentTap {
  agentId: string;
  address: string;
  server: Server;
  sockets: Set<Socket>;
  sessions: Map<string, UsedSession>;
  endedSessions: Map<string, DriverSession>;
  reviveSessions: Set<string>;
  action: ObservedAction | null;
  pointer: ObservedPointer | null;
  lastCallAt: number | null;
  lastSession: UsedSession | null;
  endedSessionKeys: Set<string>;
  stoppedThreadIds: Set<string>;
}

interface TypingWaiter {
  agent: AgentTap | null;
  resume: () => void;
}

function driverSession(connectionId: string | null, args: DynamicRecord): DriverSession | null {
  if (connectionId === null) return null;
  return { connectionId, label: typeof args.session === "string" && args.session !== "" ? args.session : null };
}

function driverSessionKey({ connectionId, label }: DriverSession): string {
  return JSON.stringify([connectionId, label]);
}

function revivalKey({ connectionId, label }: DriverSession): string {
  return label === null ? driverSessionKey({ connectionId, label }) : JSON.stringify([label]);
}

const UNUSED = { lastCallAt: null, lastControlAt: null, window: null, action: null, pointer: null };

function useSession(agent: AgentTap, session: DriverSession): UsedSession {
  const key = driverSessionKey(session);
  const used = agent.sessions.get(key) ?? { ...session, ...UNUSED };
  agent.sessions.set(key, used);
  return used;
}

function lastWindowOf({ window }: UsedSession, { action, pointer }: ObservedRequest): ObservedAction | null {
  if (action) {
    const sameApp = action.windowId === null && action.pid !== null && action.pid === window?.pid;
    return sameApp ? { ...action, windowId: window.windowId } : action;
  }
  const desktopPoint = pointer !== null && pointer !== "unplaced" && pointer.windowId === null;
  return desktopPoint ? null : window;
}

function withSessionKey(request: ObservedRequest): ObservedRequest {
  if (!request.session) return request;
  const sessionKey = driverSessionKey(request.session);
  const { action, pointer } = request;
  return {
    ...request,
    action: action && { ...action, sessionKey },
    pointer: pointer && pointer !== "unplaced" ? { ...pointer, sessionKey } : pointer,
  };
}

function stillUsesDesktop(session: UsedSession, ended: DriverSession, now: number): boolean {
  const recent = (at: number | null) => at !== null && now - at <= COMPUTER_USE_SESSION_IDLE_MS;
  if (recent(session.lastControlAt)) return true;
  if (session.label === null && session.connectionId === ended.connectionId) return false;
  return recent(session.lastCallAt) && (session.action !== null || session.pointer !== null);
}

function lastUsedSession(agent: AgentTap, ended: DriverSession, now: number): UsedSession | null {
  let last: UsedSession | null = null;
  for (const session of agent.sessions.values()) {
    if (!stillUsesDesktop(session, ended, now)) continue;
    if (last === null || (session.lastCallAt ?? 0) >= (last.lastCallAt ?? 0)) last = session;
  }
  return last;
}

function forgetRefusedSession(agent: AgentTap, session: DriverSession, heldByOther: boolean): void {
  const key = driverSessionKey(session);
  agent.sessions.delete(key);
  if (heldByOther) agent.endedSessions.delete(key);
}

function forgetSession(agent: AgentTap, session: DriverSession): void {
  const key = driverSessionKey(session);
  agent.sessions.delete(key);
  agent.endedSessions.delete(key);
  agent.reviveSessions.delete(revivalKey(session));
}

function forgetConnection(agent: AgentTap, connectionId: string): void {
  for (const [key, session] of agent.sessions) if (session.connectionId === connectionId) agent.sessions.delete(key);
  forgetSession(agent, { connectionId, label: null });
}

function isStopped(agent: AgentTap | null): boolean {
  return agent !== null && agent.stoppedThreadIds.size > 0;
}

const NOTHING: ObservedRequest = {
  tool: null,
  list: false,
  action: null,
  pointer: null,
  sessionId: null,
  session: null,
  connection: null,
  typesText: false,
  input: false,
  controls: false,
  element: null,
  readScope: null,
  limitMs: null,
};
const TOOL_LIST: ObservedRequest = { ...NOTHING, list: true };

const DRIVER_CURSOR_TOOLS = ["set_agent_cursor", "get_agent_cursor_state"];

const UNSHIPPED_EXTENSION_TOOL = "parse_visual_regions";

const DRIVER_UPDATE_TOOL = "check_for_update";

export const HIDDEN_TOOLS: ReadonlySet<string> = new Set([
  ...DRIVER_CURSOR_TOOLS,
  UNSHIPPED_EXTENSION_TOOL,
  DRIVER_UPDATE_TOOL,
]);

const FOREGROUND_HIDDEN_TOOLS = new Set([...HIDDEN_TOOLS, "parallel_mouse_drag"]);

const FOREGROUND = "foreground";

const CLICK_TOOL = "click";
const HOVER_TOOL = "hover";
const POINTER_TOOLS = new Set(["click", HOVER_TOOL, "scroll", "drag"]);

const INPUT_TOOLS = new Set(["click", "drag", "parallel_mouse_drag", "scroll", "type_text", "press_key"]);

const CONTROL_TOOLS = new Set([...INPUT_TOOLS, "set_value", "invoke_menu", "browser_cdp", "select_browser_tab"]);

function readRequest(
  line: string,
  at: number,
  screenshotWidth: (windowId: number) => number | null,
  laneSessionId: string | null = null,
): ObservedRequest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return NOTHING;
  }
  if (!isDynamicRecord(parsed)) return NOTHING;
  if (laneSessionId !== null || parsed.jsonrpc === "2.0") {
    const rpcId = Object.hasOwn(parsed, "id") ? parsed.id : undefined;
    const method = typeof parsed.method === "string" ? parsed.method : "";
    if (rpcId === undefined) {
      const cancelledId =
        method === "notifications/cancelled" && isDynamicRecord(parsed.params) ? parsed.params.requestId : undefined;
      return { ...NOTHING, sessionId: laneSessionId, notification: true, cancelledId };
    }
    if (method === "tools/list") return { ...TOOL_LIST, sessionId: laneSessionId, rpcId };
    const envelope = parseToolCallEnvelope(parsed);
    if (envelope?.kind !== "v1") return { ...NOTHING, sessionId: laneSessionId, rpcId };
    return { ...readToolRequest(envelope, laneSessionId, at, screenshotWidth), rpcId };
  }
  const sessionId = typeof parsed.session_id === "string" ? parsed.session_id : null;
  if (parsed.method === "list") return { ...TOOL_LIST, sessionId };
  if (parsed.method === "session_begin")
    return { ...NOTHING, sessionId, connection: isVersionedSessionBegin(parsed) ? "begins-versioned" : "begins" };
  if (parsed.method === "session_end") return { ...NOTHING, sessionId, connection: "ends" };
  const envelope = parseToolCallEnvelope(parsed);
  return envelope?.kind === "legacy"
    ? readToolRequest(envelope, sessionId, at, screenshotWidth)
    : { ...NOTHING, sessionId };
}

function readToolRequest(
  { tool, args }: { tool: string; args: DynamicRecord },
  sessionId: string | null,
  at: number,
  screenshotWidth: (windowId: number) => number | null,
): ObservedRequest {
  const request = {
    tool,
    list: false,
    sessionId,
    session: driverSession(sessionId, args),
    connection: null,
    readScope: readScopeOf(tool, args),
  };
  if (tool === RUN_STEPS_TOOL) return { ...request, ...readSteps(args, at, screenshotWidth, sessionId) };
  return {
    ...request,
    action: readTarget(tool, args, at),
    pointer: readPointer(tool, args, at, screenshotWidth),
    typesText: tool === TYPE_TEXT_TOOL,
    input: INPUT_TOOLS.has(tool),
    controls: CONTROL_TOOLS.has(tool),
    element: elementOf(tool, args, sessionId, at),
    limitMs: inputLimitMs(tool, args),
  };
}

function isVersionedSessionBegin({ args, session_id }: DynamicRecord): boolean {
  return isDynamicRecord(args) && args.version !== undefined && session_id === undefined;
}

const START_SESSION_TOOL = "start_session";
const END_SESSION_TOOL = "end_session";
const SESSION_TOOLS: ReadonlySet<string> = new Set([
  START_SESSION_TOOL,
  END_SESSION_TOOL,
  "get_session",
  "list_sessions",
]);
const GET_CONFIG_TOOL = "get_config";
const RUN_STEPS_TOOL = "run_steps";
const TYPE_TEXT_TOOL = "type_text";
const STEP_KEYS = new Set(["tool", "args", "wait_for", "expect", "timeout_ms"]);
const WINDOW_KEYS = ["pid", "window_id", "app", "window"] as const;

function readSteps(
  args: DynamicRecord,
  at: number,
  screenshotWidth: (windowId: number) => number | null,
  sessionId: string | null,
): Pick<ObservedRequest, "action" | "pointer" | "typesText" | "input" | "controls" | "element" | "limitMs"> {
  let context = windowOf(args);
  let action: ObservedAction | null = null;
  let pointer: ObservedPointer | "unplaced" | null = null;
  let element: ElementTarget | null = null;
  let typesText = false;
  let input = false;
  let controls = false;
  const tools: string[] = [];
  for (const raw of Array.isArray(args.steps) ? args.steps : []) {
    const step = readStep(raw);
    if (!step) continue;
    tools.push(step.tool);
    const named = windowOf(step.args);
    if (named) context = named;
    const stepArgs = named || !context ? step.args : { ...context, ...step.args };
    action = readTarget(step.tool, stepArgs, at) ?? action;
    const stepPointer = readPointer(step.tool, stepArgs, at, screenshotWidth);
    const stepElement = elementOf(step.tool, stepArgs, sessionId, at);
    if (stepPointer) {
      pointer = stepPointer;
      element = null;
    } else if (stepElement) {
      element = stepElement;
      pointer = null;
    }
    typesText ||= step.tool === TYPE_TEXT_TOOL;
    input ||= INPUT_TOOLS.has(step.tool);
    controls ||= CONTROL_TOOLS.has(step.tool);
  }
  return { action, pointer, typesText, input, controls, element, limitMs: stepsLimitMs(tools) };
}

function readStep(raw: unknown): { tool: string; args: DynamicRecord } | null {
  if (!isDynamicRecord(raw)) return null;
  if (typeof raw.tool === "string") {
    if (isDynamicRecord(raw.args)) return { tool: raw.tool, args: raw.args };
    return { tool: raw.tool, args: Object.fromEntries(Object.entries(raw).filter(([key]) => !STEP_KEYS.has(key))) };
  }
  const named = Object.keys(raw).filter((key) => !STEP_KEYS.has(key));
  const tool = named[0];
  if (named.length !== 1 || tool === undefined) return null;
  const args = raw[tool];
  return isDynamicRecord(args) ? { tool, args } : null;
}

function windowOf(args: DynamicRecord): DynamicRecord | null {
  const fields = WINDOW_KEYS.filter((key) => args[key] !== undefined && args[key] !== null);
  return fields.length > 0 ? Object.fromEntries(fields.map((key) => [key, args[key]])) : null;
}

function deliveryModeTools(tools: readonly unknown[]): Set<string> {
  const names = new Set<string>();
  for (const tool of tools) {
    if (!isDynamicRecord(tool) || typeof tool.name !== "string") continue;
    const schema = isDynamicRecord(tool.input_schema)
      ? tool.input_schema
      : isDynamicRecord(tool.inputSchema)
        ? tool.inputSchema
        : null;
    const properties = schema?.properties;
    if (isDynamicRecord(properties) && properties.delivery_mode !== undefined) names.add(tool.name);
  }
  return names;
}

function inForeground(line: string, tools: ReadonlySet<string>): string {
  if (!line.includes('"call"') && !line.includes('"tools/call"')) return line;
  const parsed = parseAnswerLine(line);
  if (!parsed) return line;
  const envelope = parseToolCallEnvelope(parsed);
  if (!envelope || !tools.has(envelope.tool)) return line;
  const { args } = envelope;
  const steps =
    envelope.tool === RUN_STEPS_TOOL && Array.isArray(args.steps)
      ? { steps: args.steps.map((step) => (isDynamicRecord(step) ? stepInForeground(step) : step)) }
      : {};
  return JSON.stringify(withToolCallArgs(parsed, { ...args, ...steps, delivery_mode: FOREGROUND }));
}

function stepInForeground(step: DynamicRecord): DynamicRecord {
  return Object.fromEntries(
    Object.entries(step).map(([key, value]) => {
      if (key === "delivery_mode") return [key, FOREGROUND];
      if (isDynamicRecord(value) && value.delivery_mode !== undefined)
        return [key, { ...value, delivery_mode: FOREGROUND }];
      return [key, value];
    }),
  );
}

const WINDOW_HOVER_REFUSAL =
  "OpenBot sent nothing: on this desktop, hover with a window target is not available, because it can stop the user's keyboard. Do not send it again. Read controls that show only on hover with get_window_state and act on their element_token, and leave the hover out of run_steps.";

function hoversWindow(line: string): boolean {
  if (!line.includes(`"${HOVER_TOOL}"`)) return false;
  const parsed = parseAnswerLine(line);
  if (!parsed) return false;
  const envelope = parseToolCallEnvelope(parsed);
  if (!envelope) return false;
  if (envelope.tool === HOVER_TOOL) return targetsWindow(envelope.args);
  const { args } = envelope;
  if (envelope.tool !== RUN_STEPS_TOOL || !Array.isArray(args.steps)) return false;
  let context = windowOf(args);
  return args.steps.some((raw) => {
    const step = readStep(raw);
    if (!step) return false;
    context = windowOf(step.args) ?? context;
    return step.tool === HOVER_TOOL && targetsWindow({ ...context, ...step.args });
  });
}

const LEGACY_READ_REASON = "msaa_fallback_partial";
const LEGACY_CLICK_REFUSAL =
  "background_unavailable: OpenBot sent nothing, and no step of this call ran. Windows gives only an older accessibility tree for this window, so a background click on its element_token would raise the window and move the user's mouse. If nobody is using this screen or the user agrees, do two calls: bring_to_front with the pid and window_id of this window, then the same call again with delivery_mode foreground on this click only. Without bring_to_front, the user's window comes back after the click and an open menu closes. If the foreground click is refused too, do not send it again: tell the user that this window did not take the click.";

function clicksInBackground(line: string, legacySnapshots: ReadonlySet<string>): boolean {
  if (!line.includes('"element_token"')) return false;
  const parsed = parseAnswerLine(line);
  const envelope = parsed && parseToolCallEnvelope(parsed);
  if (!envelope) return false;
  const { args } = envelope;
  const steps = envelope.tool === RUN_STEPS_TOOL && Array.isArray(args.steps) ? args.steps.map(readStep) : [envelope];
  return steps.some((step) => {
    if (step?.tool !== CLICK_TOOL || (step.args.delivery_mode ?? args.delivery_mode) === FOREGROUND) return false;
    const element = elementOf(step.tool, step.args, null, 0);
    return element !== null && legacySnapshots.has(element.snapshotId);
  });
}

function targetsWindow(args: DynamicRecord): boolean {
  if (args.scope === "desktop") return false;
  if (isDynamicRecord(args.target)) return args.target.kind !== "desktop";
  return windowOf(args) !== null;
}

const WINDOW_READ_TOOL = "get_window_state";
const SCREENSHOT_FILE = "screenshot_out_file";
const EMPTY_SCREENSHOT_FILE = /"screenshot_out_file"\s*:\s*""/u;

function withoutEmptyScreenshotFiles(line: string): string {
  if (!EMPTY_SCREENSHOT_FILE.test(line)) return line;
  const parsed = parseAnswerLine(line);
  if (!parsed) return line;
  const envelope = parseToolCallEnvelope(parsed);
  if (!envelope) return line;
  const { args } = envelope;
  if (envelope.tool === WINDOW_READ_TOOL)
    return JSON.stringify(withToolCallArgs(parsed, withoutEmptyScreenshotFile(args)));
  if (envelope.tool !== RUN_STEPS_TOOL) return line;
  const observe = isDynamicRecord(args.observe) ? { observe: withoutEmptyScreenshotFile(args.observe) } : {};
  const steps = Array.isArray(args.steps)
    ? { steps: args.steps.map((step) => (isDynamicRecord(step) ? stepWithoutEmptyScreenshotFile(step) : step)) }
    : {};
  return JSON.stringify(withToolCallArgs(parsed, { ...args, ...observe, ...steps }));
}

function stepWithoutEmptyScreenshotFile(step: DynamicRecord): DynamicRecord {
  if (step.tool === WINDOW_READ_TOOL) {
    if (isDynamicRecord(step.args)) return { ...step, args: withoutEmptyScreenshotFile(step.args) };
    return withoutEmptyScreenshotFile(step);
  }
  const read = step[WINDOW_READ_TOOL];
  if (typeof step.tool === "string" || !isDynamicRecord(read)) return step;
  return { ...step, [WINDOW_READ_TOOL]: withoutEmptyScreenshotFile(read) };
}

function withoutEmptyScreenshotFile(args: DynamicRecord): DynamicRecord {
  if (args[SCREENSHOT_FILE] !== "") return args;
  return Object.fromEntries(Object.entries(args).filter(([key]) => key !== SCREENSHOT_FILE));
}

const PICTURE_ONLY_READ = { include_accessibility_tree: false, include_screenshot: true };

function withPictureOnlyRecovery(line: string, picturedWindows: ReadonlySet<number>): string {
  const parsed = parseAnswerLine(line);
  if (!parsed) return line;
  const envelope = parseToolCallEnvelope(parsed);
  if (!envelope) return line;
  const { args } = envelope;
  if (args.observe || !pointsAtWindowWithoutPicture(args, picturedWindows)) return line;
  return JSON.stringify(withToolCallArgs(parsed, { ...args, observe: PICTURE_ONLY_READ }));
}

function pointsAtWindowWithoutPicture(args: DynamicRecord, picturedWindows: ReadonlySet<number>): boolean {
  let context = windowOf(args);
  let withoutPicture = false;
  for (const raw of Array.isArray(args.steps) ? args.steps : []) {
    const step = readStep(raw);
    if (!step || !INPUT_TOOLS.has(step.tool) || readsWindowText(raw, step.args)) return false;
    const named = windowOf(step.args);
    if (named) context = named;
    const windowId = pixelWindow(named || !context ? step.args : { ...context, ...step.args });
    withoutPicture ||= windowId !== null && !picturedWindows.has(windowId);
  }
  return withoutPicture;
}

function readsWindowText(step: unknown, args: DynamicRecord): boolean {
  if (isDynamicRecord(step) && (step.wait_for !== undefined || step.expect !== undefined)) return true;
  return args.role !== undefined || args.name !== undefined;
}

function pixelWindow(args: DynamicRecord): number | null {
  if (numberIn(args.x) === null && numberIn(args.from_x) === null) return null;
  return pointerWindow(args) ?? null;
}

function readTarget(tool: string, args: DynamicRecord, at: number): ObservedAction | null {
  const target: DynamicRecord = isDynamicRecord(args.target) ? args.target : {};
  const pid = numberIn(args.pid) ?? numberIn(target.pid);
  const windowId = numberIn(args.window_id) ?? numberIn(target.window_id);
  if (pid === null && windowId === null) return namesWindowByText(args) ? { tool, pid, windowId, at } : null;
  return { tool, pid, windowId, at };
}

function namesWindowByText(args: DynamicRecord): boolean {
  return typeof args.app === "string" || typeof args.window === "string";
}

function readPointer(
  tool: string,
  args: DynamicRecord,
  at: number,
  screenshotWidth: (windowId: number) => number | null,
): ObservedPointer | "unplaced" | null {
  if (!POINTER_TOOLS.has(tool)) return null;
  const dragging = tool === "drag";
  const x = numberIn(dragging ? args.to_x : args.x);
  const y = numberIn(dragging ? args.to_y : args.y);
  if (x === null || y === null) return null;
  const windowId = pointerWindow(args);
  if (windowId === undefined) return "unplaced";
  const width = windowId === null ? null : screenshotWidth(windowId);
  if (windowId !== null && width === null) return "unplaced";
  const point = { tool, windowId, screenshotWidth: width, x, y, at };
  if (tool === "click" && args.post_action_wait === "none") return { ...point, rapid: true };
  if (!dragging) return point;
  const fromX = numberIn(args.from_x);
  const fromY = numberIn(args.from_y);
  const durationMs = numberIn(args.duration_ms) ?? 500;
  if (fromX === null || fromY === null || !Number.isInteger(durationMs) || durationMs < 0 || durationMs > 10000)
    return "unplaced";
  return { ...point, dragFrom: { x: fromX, y: fromY, durationMs } };
}

function pointerWindow(args: DynamicRecord): number | null | undefined {
  const target: DynamicRecord = isDynamicRecord(args.target) ? args.target : {};
  if (args.scope === "desktop" || args.coordinate_frame === "desktop" || target.kind === "desktop") return null;
  const windowId = numberIn(args.window_id) ?? numberIn(target.window_id);
  if (windowId === null && namesWindowByText(args)) return undefined;
  if (windowId === null && numberIn(args.pid) === null && numberIn(target.pid) === null) return null;
  if (windowId === null) return undefined;
  return windowId;
}

function windowStateOf(answer: DynamicRecord): DynamicRecord | null {
  const result = answer.ok === true && isDynamicRecord(answer.result) ? answer.result : null;
  const structured = result && isDynamicRecord(result.structuredContent) ? result.structuredContent : null;
  const observation = structured && isDynamicRecord(structured.observation) ? structured.observation : null;
  return observation && isDynamicRecord(observation.state) ? observation.state : structured;
}

export function windowReadOf(answer: DynamicRecord): { windowId: number; width: number | null } | null {
  const state = windowStateOf(answer);
  const windowId = numberIn(state?.window_id);
  const width = numberIn(state?.screenshot_width);
  return windowId === null ? null : { windowId, width: width !== null && width > 0 ? width : null };
}

function numberIn(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

type CompactScreenshot = (png: Buffer) => Buffer | null;

type AnswerCorrection = (answer: DynamicRecord) => DynamicRecord | null;

const MIN_COMPACTED_BASE64_CHARS = 262_144;

function withCompactImages(answer: DynamicRecord, compact: CompactScreenshot): DynamicRecord | null {
  const result = answer.ok === true && isDynamicRecord(answer.result) ? answer.result : null;
  if (!result || !Array.isArray(result.content)) return null;
  let changed = false;
  const content = result.content.map((item: unknown) => {
    const jpeg = compactedImageData(item, compact);
    if (jpeg === null || !isDynamicRecord(item)) return item;
    changed = true;
    return { ...item, data: jpeg, mimeType: "image/jpeg" };
  });
  return changed ? { ...answer, result: { ...result, content } } : null;
}

function compactedImageData(item: unknown, compact: CompactScreenshot): string | null {
  if (!isDynamicRecord(item) || item.type !== "image" || item.mimeType !== "image/png") return null;
  const { data } = item;
  if (typeof data !== "string" || data.length < MIN_COMPACTED_BASE64_CHARS) return null;
  return compact(Buffer.from(data, "base64"))?.toString("base64") ?? null;
}

export type ToolCallWait = () => Effect.Effect<void> | null;

interface ActionTapAddresses {
  upstream: string;
  tap: string;
  agentAddress?: (agentId: string) => string | null;
  removeStaleAgentAddress?: boolean;
}

export type CuaInputOutcome = "worked" | "failed" | "lost" | "dead" | "stuck";

export interface CuaCaptureOutcome {
  target: "window" | "desktop";
  blocked: boolean;
}

interface PendingCall {
  tool: string;
  at: number;
  input: boolean;
  atPoint: boolean;
  waylandShell: LinuxDesktopShell | null;
  onWindows: boolean;
  screenLocked: boolean;
  settle?: (() => void) | undefined;
  onAnswer?: ((answer: DynamicRecord) => void) | undefined;
  onInputLine?: ((line: Buffer) => void) | undefined;
  sessionRefused?: ((heldByOther: boolean) => void) | undefined;
  sessionEnded?: (() => void) | undefined;
  launchAsAsked?: (() => boolean) | undefined;
}

interface TapConnection {
  busy: () => boolean;
  giveUp: () => Promise<void>;
}

interface CheckedLaunch {
  line: string | null;
}

type RequestPiece = { kind: "line" | "tail" | "chunk"; text: string };

interface SessionRevival {
  revived: () => void;
}

type ExpectedAnswer = PendingCall | SessionRevival | "list";

interface LocalReply {
  reply: Buffer;
}

interface AnswerHandlers {
  answered: (tool: string, ms: number) => void;
  captured: (windowId: number, width: number) => void;
  refused: () => void;
  inputAnswered: (outcome: CuaInputOutcome) => void;
  captureAnswered: (outcome: CuaCaptureOutcome) => void;
  now: () => number;
  compact: CompactScreenshot | null;
  filterTools: (tools: readonly unknown[]) => unknown[] | null;
  screenLocked: () => boolean;
  windowControls: WindowControls | null;
}

abstract class AnswerLines extends Transform {
  protected line: "pass" | "hold" | null = null;
  #held: Buffer[] = [];
  #heldBytes = 0;

  protected readonly handlers: AnswerHandlers;

  constructor(handlers: AnswerHandlers) {
    super();
    this.handlers = handlers;
  }

  protected startLine(): boolean {
    return true;
  }

  protected finishLine(): void {
    this.line = null;
  }

  protected abstract handleLine(line: Buffer, whole: boolean): void;

  protected discardLine(): void {
    this.#held = [];
    this.#heldBytes = 0;
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    let start = 0;
    while (start < chunk.length) {
      this.line ??= this.startLine() ? "hold" : "pass";
      const newline = chunk.indexOf(NEWLINE, start);
      const end = newline < 0 ? chunk.length : newline + 1;
      const piece = chunk.subarray(start, end);
      start = end;
      if (this.line === "pass") this.push(piece);
      else {
        this.#held.push(piece);
        this.#heldBytes += piece.length;
        if (this.#heldBytes > MAX_ANSWER_LINE_BYTES) {
          this.#release(false);
          this.line = "pass";
        }
      }
      if (newline >= 0) {
        if (this.line === "hold") this.#release(true);
        this.finishLine();
      }
    }
    callback();
  }

  override _flush(callback: TransformCallback): void {
    this.#release(false);
    callback();
  }

  #release(whole: boolean): void {
    if (this.#heldBytes === 0) return;
    const line = Buffer.concat(this.#held, this.#heldBytes);
    this.discardLine();
    this.handleLine(line, whole);
  }

  protected correction(call: PendingCall | null): AnswerCorrection | null {
    const { windowControls, screenLocked } = this.handlers;
    const locked = call && takesWindowPicture(call.tool) && (call.screenLocked || screenLocked());
    if (!locked && !windowControls) return null;
    return (answer) => {
      const unlocked = locked && call ? withoutLockedScreenPicture(call.tool, answer) : null;
      return windowControls?.correct(unlocked ?? answer) ?? unlocked;
    };
  }

  protected readScreenshot(call: PendingCall | null, answer: DynamicRecord): void {
    if (!call || !takesWindowPicture(call.tool)) return;
    const read = windowReadOf(answer);
    if (read?.width) this.handlers.captured(read.windowId, read.width);
    const outcome = windowCaptureOutcome(answer);
    if (outcome) this.handlers.captureAnswered(outcome);
    call.onAnswer?.(answer);
  }

  protected report(call: PendingCall | null, line: Buffer, failed: boolean): void {
    if (failed && (line.includes("kAXErrorAPIDisabled") || line.includes("AXError -25211"))) this.handlers.refused();
    call?.onInputLine?.(line);
    if (call?.input) this.handlers.inputAnswered(failed ? inputOutcomeFromFailed(line) : "worked");
    if (call?.tool === DESKTOP_READ_TOOL && (!failed || line.includes(`Desktop screenshot failed: ${BLOCKED_CAPTURE}`)))
      this.handlers.captureAnswered({ target: "desktop", blocked: failed });
    if (failed && SESSION_REFUSAL_CODES.some((code) => line.includes(code)))
      call?.sessionRefused?.(line.includes(SESSION_HELD_BY_OTHER));
    if (!failed) call?.sessionEnded?.();
  }

  protected complete(call: PendingCall): void {
    this.handlers.answered(call.tool, this.handlers.now() - call.at);
    call.settle?.();
  }
}

class CallAnswerLines extends AnswerLines {
  readonly #expected: Array<ExpectedAnswer | LocalReply | null> = [];
  #answering: ExpectedAnswer | null = null;

  expect(request: ExpectedAnswer | null, _id?: unknown): void {
    this.#expected.push(request);
  }

  replyToolError(_id: unknown, message: string): void {
    const line = refusedAnswer(message);
    if (this.line === null && this.#expected.length === 0) this.push(line);
    else this.#expected.push({ reply: line });
  }

  #nextAnswer(): ExpectedAnswer | null {
    this.#sendReplies();
    const next = this.#expected.shift() ?? null;
    return next !== null && typeof next === "object" && "reply" in next ? null : next;
  }

  #sendReplies(): void {
    let next = this.#expected[0];
    while (next && typeof next === "object" && "reply" in next) {
      this.#expected.shift();
      this.push(next.reply);
      next = this.#expected[0];
    }
  }

  unanswered(): PendingCall[] {
    return [this.#answering, ...this.#expected].filter(
      (call): call is PendingCall => typeof call === "object" && call !== null && "tool" in call,
    );
  }

  takeUnanswered(): PendingCall[] {
    const calls = this.unanswered();
    this.#answering = null;
    this.#expected.length = 0;
    return calls;
  }

  giveUp(answer: Buffer, unsent: number): void {
    const waiting = this.line === "hold" ? [this.#answering, ...this.#expected] : [...this.#expected];
    if (this.line !== "pass") {
      for (const next of waiting) {
        if (typeof next === "object" && next !== null && "revived" in next) continue;
        this.push(typeof next === "object" && next !== null && "reply" in next ? next.reply : answer);
      }
      for (let line = 0; line < unsent; line += 1) this.push(answer);
    }
    this.discardLine();
    this.#answering = null;
    this.#expected.length = 0;
    this.end();
  }

  protected override startLine(): boolean {
    this.#answering = this.#nextAnswer();
    return Boolean(this.#answering);
  }

  protected override finishLine(): void {
    const answering = this.#answering;
    if (typeof answering === "object" && answering !== null && "tool" in answering) this.complete(answering);
    this.#answering = null;
    super.finishLine();
    this.#sendReplies();
  }

  protected handleLine(line: Buffer, whole: boolean): void {
    const call = this.#answering;
    if (typeof call === "object" && call !== null && "revived" in call) {
      if (whole && !isFailedAnswer(line)) call.revived();
    } else if (!whole) this.push(line);
    else if (call === "list") this.push(withListedTools(line, this.handlers.filterTools));
    else if (call?.launchAsAsked && launchStartedNothing(line) && call.launchAsAsked()) return;
    else {
      const failed = isFailedAnswer(line);
      this.push(this.#withCopy(line, call, failed));
      this.report(call, line, failed);
    }
  }

  #withCopy(line: Buffer, call: PendingCall | null, failed: boolean): Buffer {
    const { compact } = this.handlers;
    const correct = this.correction(call);
    const pngCompact = compact && line.includes('"image/png"') ? compact : null;
    if (!pngCompact && !correct && !failed && !line.includes('"structuredContent"')) return line;
    const parsed = parseAnswerLine(line.toString("utf8", 0, line.length - 1));
    if (!parsed) return line;
    const corrected = correct?.(parsed) ?? null;
    const answer = corrected ?? parsed;
    this.readScreenshot(call, answer);
    const compacted = (pngCompact ? withCompactImages(answer, pngCompact) : null) ?? corrected;
    const rewritten = rewriteCallAnswer(
      compacted ?? answer,
      call?.tool,
      call?.atPoint,
      call?.waylandShell,
      call?.onWindows,
    );
    if (rewritten !== null) return Buffer.from(`${rewritten}\n`, "utf8");
    return compacted ? Buffer.from(`${JSON.stringify(compacted)}\n`, "utf8") : line;
  }
}

function isFailedAnswer(line: Buffer): boolean {
  return line.includes('"ok":false') || line.includes('"isError":true');
}

const SESSION_HELD_BY_OTHER = '"session_owned_by_other_transport"';
const SESSION_REFUSAL_CODES = [
  '"session_ended"',
  '"session_unavailable"',
  '"session_not_started"',
  SESSION_HELD_BY_OTHER,
];

const INPUT_LOSS_MARKERS = [
  "foreground_timeout",
  "libei input backend did not become ready",
  "EIS did not acknowledge input",
  "EIS connection unavailable",
];

const DEAD_INPUT_MARKERS = ["libei worker channel closed", "libei worker reply channel closed"];

function inputOutcomeFromFailed(line: Buffer): CuaInputOutcome {
  if (DEAD_INPUT_MARKERS.some((marker) => line.includes(marker))) return "dead";
  return INPUT_LOSS_MARKERS.some((marker) => line.includes(marker)) ? "lost" : "failed";
}

const DESKTOP_READ_TOOL = "get_desktop_state";
const BLOCKED_CAPTURE = "a timed-out ScreenCaptureKit worker is still blocked";

function windowCaptureOutcome(answer: DynamicRecord): CuaCaptureOutcome | null {
  const state = windowStateOf(answer);
  const error = state?.screenshot_error;
  if (error === undefined) return numberIn(state?.screenshot_width) ? { target: "window", blocked: false } : null;
  if (!isDynamicRecord(error) || error.code !== "px_capture_unavailable" || typeof error.reason !== "string")
    return null;
  return error.reason.includes(BLOCKED_CAPTURE) ? { target: "window", blocked: true } : null;
}

function withListedTools(line: Buffer, filter: AnswerHandlers["filterTools"]): Buffer {
  const parsed = parseAnswerLine(line.toString("utf8", 0, line.length - 1));
  const result = parsed?.ok === true ? parsed.result : null;
  if (!parsed || !isDynamicRecord(result) || !Array.isArray(result.tools)) return line;
  const tools = filter(result.tools);
  if (!tools) return line;
  return Buffer.from(`${JSON.stringify({ ...parsed, result: { ...result, tools } })}\n`, "utf8");
}

function rpcIdKey(id: unknown): string {
  return JSON.stringify(id);
}

interface PendingV1Revive {
  onSuccess: () => void;
  onDone: () => void;
}

class V1AnswerLines extends AnswerLines {
  readonly #pending = new Map<string, PendingCall | "list">();
  readonly #revives = new Map<string, PendingV1Revive>();
  #outSeq = 0;

  expect(entry: PendingCall | "list" | null, id: unknown): void {
    if (entry !== null) this.#pending.set(rpcIdKey(id), entry);
  }

  expectRevive(id: string, onSuccess: () => void, onDone: () => void): void {
    this.#revives.set(rpcIdKey(id), { onSuccess, onDone });
  }

  cancel(id: unknown): void {
    if (id === undefined) return;
    const key = rpcIdKey(id);
    const entry = this.#pending.get(key);
    this.#pending.delete(key);
    if (entry && entry !== "list") entry.settle?.();
  }

  replyToolError(id: unknown, message: string): void {
    this.#emit({
      reply: {
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: message }], isError: true },
      },
    });
  }

  unanswered(): PendingCall[] {
    const calls: PendingCall[] = [];
    for (const entry of this.#pending.values()) {
      if (entry !== "list") calls.push(entry);
    }
    return calls;
  }

  takeUnanswered(): PendingCall[] {
    const calls = this.unanswered();
    this.#pending.clear();
    this.#revives.clear();
    return calls;
  }

  giveUp(message: string, unsentIds: readonly unknown[]): void {
    const pendingEntries = [...this.#pending.entries()];
    this.#pending.clear();
    this.#revives.clear();
    this.discardLine();
    this.line = null;
    for (const [key, entry] of pendingEntries) {
      let id: unknown;
      try {
        id = JSON.parse(key);
      } catch {
        continue;
      }
      if (entry === "list") {
        this.#emit({ reply: { jsonrpc: "2.0", id, error: { code: -32603, message } } });
      } else {
        this.replyToolError(id, message);
      }
    }
    for (const id of unsentIds) {
      this.replyToolError(id, message);
    }
    this.end();
  }

  #emit(record: DynamicRecord): void {
    this.#outSeq += 1;
    this.push(Buffer.from(`${JSON.stringify({ ...record, q: this.#outSeq })}\n`, "utf8"));
  }

  #settleRawLine(line: Buffer, whole: boolean): void {
    const fallback = parseV1ReplyId(line, whole);
    if (fallback) {
      const revive = this.#revives.get(fallback.idKey);
      if (revive) {
        this.#revives.delete(fallback.idKey);
        if (whole && !fallback.failed) revive.onSuccess();
        revive.onDone();
        if (whole) return;
      } else {
        const expected = this.#pending.get(fallback.idKey);
        if (expected !== undefined) {
          this.#pending.delete(fallback.idKey);
          if (expected !== "list") {
            this.report(expected, line, fallback.failed);
            this.complete(expected);
          }
        }
      }
    }
    this.#outSeq += 1;
    this.push(withV1Sequence(line, this.#outSeq));
  }

  protected handleLine(line: Buffer, whole: boolean): void {
    if (!whole) {
      this.#settleRawLine(line, false);
      return;
    }
    const parsed = parseAnswerLine(line.toString("utf8", 0, line.length - 1));
    if (!parsed) {
      this.#settleRawLine(line, true);
      return;
    }
    if (!isDynamicRecord(parsed.reply)) {
      this.#emit(parsed);
      return;
    }
    const reply = parsed.reply;
    const idKey = Object.hasOwn(reply, "id") ? rpcIdKey(reply.id) : null;
    if (idKey !== null) {
      const revive = this.#revives.get(idKey);
      if (revive) {
        this.#revives.delete(idKey);
        const failed = isDynamicRecord(reply.error) || (isDynamicRecord(reply.result) && reply.result.isError === true);
        if (!failed) revive.onSuccess();
        revive.onDone();
        return;
      }
    }
    const expected = idKey !== null ? this.#pending.get(idKey) : undefined;
    if (idKey !== null && expected !== undefined) this.#pending.delete(idKey);
    if (expected === "list") {
      if (isDynamicRecord(reply.result) && Array.isArray(reply.result.tools)) {
        const tools = this.handlers.filterTools(reply.result.tools);
        if (tools) {
          this.#emit({ ...parsed, reply: { ...reply, result: { ...reply.result, tools } } });
          return;
        }
      }
      this.#emit(parsed);
      return;
    }
    if (!expected) {
      this.#emit(parsed);
      return;
    }
    const call = expected;
    if (call.launchAsAsked && launchStartedNothingResult(reply.result) && call.launchAsAsked()) {
      return;
    }
    const rpcError = isDynamicRecord(reply.error) ? reply.error : null;
    const failed = rpcError !== null || isFailedAnswer(line);
    let reportLine = line;
    if (rpcError === null && isDynamicRecord(reply.result)) {
      const synthetic: DynamicRecord = { ok: true, result: reply.result };
      reportLine = Buffer.from(JSON.stringify(synthetic), "utf8");
      const corrected = this.correction(call)?.(synthetic) ?? null;
      const answer = corrected ?? synthetic;
      this.readScreenshot(call, answer);
      const rewrittenText = rewriteCallAnswer(answer, call.tool, call.atPoint, call.waylandShell, call.onWindows);
      const rewritten = rewrittenText !== null ? parseAnswerLine(rewrittenText) : null;
      const nextResult =
        rewritten && rewritten.ok === true && isDynamicRecord(rewritten.result)
          ? rewritten.result
          : corrected && corrected.ok === true && isDynamicRecord(corrected.result)
            ? corrected.result
            : reply.result;
      this.#emit({ ...parsed, reply: { ...reply, result: nextResult } });
    } else {
      if (rpcError !== null) {
        const errorText = typeof rpcError.message === "string" ? rpcError.message : JSON.stringify(rpcError);
        reportLine = Buffer.from(JSON.stringify({ ok: false, error: errorText }), "utf8");
      }
      this.#emit(parsed);
    }
    this.report(call, reportLine, failed);
    this.complete(call);
  }
}

function parseV1ReplyId(line: Buffer, whole: boolean): { idKey: string; failed: boolean } | null {
  const sample = whole
    ? line.toString("utf8", 0, Math.max(0, line.length - 1))
    : line.toString("utf8", 0, Math.min(line.length, 4_096));
  if (whole) {
    try {
      const raw = JSON.parse(sample);
      if (isDynamicRecord(raw) && isDynamicRecord(raw.reply) && Object.hasOwn(raw.reply, "id")) {
        const failed =
          isDynamicRecord(raw.reply.error) || (isDynamicRecord(raw.reply.result) && raw.reply.result.isError === true);
        return { idKey: rpcIdKey(raw.reply.id), failed };
      }
    } catch {}
  }
  const match = /"reply"\s*:\s*\{.*?"id"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|null)/su.exec(sample);
  if (!match?.[1]) return null;
  try {
    return { idKey: rpcIdKey(JSON.parse(match[1])), failed: isFailedAnswer(line) };
  } catch {
    return null;
  }
}

function withV1Sequence(line: Buffer, sequence: number): Buffer {
  const prefix = line.toString("utf8", 0, Math.min(line.length, 64));
  const leading = /^(\s*\{\s*"q"\s*:\s*)\d+/u.exec(prefix);
  if (leading) {
    const start = Buffer.byteLength(leading[1] ?? "", "utf8");
    const end = Buffer.byteLength(leading[0], "utf8");
    return Buffer.concat([line.subarray(0, start), Buffer.from(String(sequence), "utf8"), line.subarray(end)]);
  }
  const suffixStart = Math.max(0, line.length - 64);
  const suffix = line.toString("utf8", suffixStart);
  const trailing = /(,\s*"q"\s*:\s*)\d+(\s*\}\r?\n?)$/u.exec(suffix);
  if (trailing) {
    const before = suffixStart + Buffer.byteLength(suffix.slice(0, trailing.index) + (trailing[1] ?? ""), "utf8");
    const after =
      suffixStart +
      Buffer.byteLength(suffix.slice(0, trailing.index) + trailing[0], "utf8") -
      Buffer.byteLength(trailing[2] ?? "", "utf8");
    return Buffer.concat([line.subarray(0, before), Buffer.from(String(sequence), "utf8"), line.subarray(after)]);
  }
  return line;
}

function sessionCallLine(tool: string, { connectionId, label }: DriverSession): string {
  const args = label === null ? {} : { session: label };
  return `${JSON.stringify({ method: "call", name: tool, args, session_id: connectionId, observation_origin: "mcp_proxy" })}\n`;
}

function v1SessionCallLine(id: string, tool: string, label: string | null): string {
  const args = label === null ? {} : { session: label };
  return `${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: tool, arguments: args } })}\n`;
}

function refusedAnswer(error: string): Buffer {
  return Buffer.from(`${JSON.stringify({ ok: false, error })}\n`, "utf8");
}

function waitSocketConnect(socket: Socket, timeoutMs: number, isClosed: () => boolean): Promise<boolean> {
  if (isClosed() || socket.destroyed) return Promise.resolve(false);
  if (!socket.connecting) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeListener("connect", onConnect);
      socket.removeListener("error", onFail);
      socket.removeListener("close", onFail);
      resolve(ok);
    };
    const onConnect = () => finish(!isClosed());
    const onFail = () => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once("connect", onConnect);
    socket.once("error", onFail);
    socket.once("close", onFail);
  });
}

function writeSocketLine(socket: Socket, data: string, isClosed: () => boolean): Promise<boolean> {
  if (isClosed() || socket.destroyed) return Promise.resolve(false);
  return new Promise((resolve) => {
    socket.write(data, (error) => resolve(!error && !isClosed()));
  });
}

function readSocketLine(
  socket: Socket,
  timeoutMs: number,
  isClosed: () => boolean,
): Promise<{ line: Buffer; leftover: Buffer } | null> {
  if (isClosed() || socket.destroyed) return Promise.resolve(null);
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (result: { line: Buffer; leftover: Buffer } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.pause();
      socket.removeListener("data", onData);
      socket.removeListener("error", onFail);
      socket.removeListener("close", onFail);
      socket.removeListener("end", onFail);
      resolve(result);
    };
    const onFail = () => finish(null);
    const onData = (chunk: Buffer) => {
      const nl = chunk.indexOf(NEWLINE);
      if (nl >= 0) {
        const tail = chunk.subarray(0, nl + 1);
        const leftover = chunk.subarray(nl + 1);
        chunks.push(tail);
        total += tail.length;
        finish({ line: Buffer.concat(chunks, total), leftover });
        return;
      }
      chunks.push(chunk);
      total += chunk.length;
      if (total > MAX_REQUEST_LINE_BYTES) finish(null);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.on("data", onData);
    socket.once("error", onFail);
    socket.once("close", onFail);
    socket.once("end", onFail);
    socket.resume();
  });
}

function callDriverSession(
  upstream: string,
  tool: string,
  session: DriverSession,
): Effect.Effect<void, CuaDriverFailure> {
  return Effect.callback<void, CuaDriverFailure>((resume) => {
    const socket = connect(upstream);
    const finish = () => {
      socket.destroy();
      resume(Effect.void);
    };
    socket.once("error", (cause) => {
      socket.destroy();
      resume(Effect.fail(new CuaDriverFailure({ cause })));
    });
    socket.once("data", finish);
    socket.once("close", finish);
    socket.write(sessionCallLine(tool, session));
    return Effect.sync(() => socket.destroy());
  }).pipe(
    Effect.timeoutOrElse({
      duration: SESSION_CALL_TIMEOUT_MS,
      orElse: () =>
        Effect.fail(
          new CuaDriverFailure({ cause: new Error("The Computer Use driver did not answer a session call in time.") }),
        ),
    }),
  );
}

export class CuaDriverActionTap {
  #server: Server | null = null;
  #sockets = new Set<Socket>();
  readonly #connections = new Set<TapConnection>();
  #lastAnswerAt: number | null = null;
  #action: ObservedAction | null = null;
  #actionAgent: AgentTap | null = null;
  #pointer: ObservedPointer | null = null;
  #pointerAgent: AgentTap | null = null;
  #screenshotWidths = new Map<number, number>();
  readonly #picturedWindows = new Map<string, Set<number>>();
  #address: string | null = null;
  #upstream: string | null = null;
  #agentAddress: ((agentId: string) => string | null) | null = null;
  #removeStaleAgentAddress = false;
  readonly #agents = new Map<string, AgentTap>();
  readonly #unnamedConnections = new Set<string>();
  readonly #stoppedThreads = new Map<string, Set<string>>();
  readonly #runningThreadIds = new Map<string, Set<string>>();
  readonly #sessionListeners = new Set<(sessions: readonly ComputerUseAgentSession[]) => void>();
  #announcedSessions = "";
  #sessionExpiry: ReturnType<typeof setTimeout> | null = null;
  #now: () => number;
  #onAccessibilityRefused: (() => void) | null = null;
  #onInputAnswered: ((outcome: CuaInputOutcome) => void) | null = null;
  #onCaptureAnswered: ((outcome: CuaCaptureOutcome) => void) | null = null;
  readonly #toolCallListeners = new Set<() => void>();
  #waitBeforeToolCall: ToolCallWait | null = null;
  readonly #compact: CompactScreenshot | null;
  readonly #foregroundInput: boolean;
  readonly #screenLocked: () => boolean;
  readonly #windowControls: WindowControls | null;
  #deliveryModeTools: ReadonlySet<string> = new Set();
  #typing = false;
  readonly #typingWaiters: TypingWaiter[] = [];
  readonly #snapshots = new Map<string, ElementSnapshot>();
  readonly #legacySnapshots = new Set<string>();
  #latestFrames: { snapshot: ElementSnapshot; frames: ReadonlyMap<number, ElementFrame>; at: number } | null = null;
  readonly #elementReads = new CuaDriverDaemonClient(() => this.#upstream, ELEMENT_READ_SESSION_ID);
  #elementWanted: {
    agent: AgentTap | null;
    session: DriverSession | null;
    element: ElementTarget;
    snapshot: ElementSnapshot;
  } | null = null;
  #elementReading = false;
  readonly #appReads = new CuaDriverDaemonClient(() => this.#upstream, APP_READ_SESSION_ID);
  readonly #checksLaunches: boolean;
  readonly #openFinderFolders: OpenFinderFolders | null;
  readonly #limitsRecoveryReads: boolean;
  readonly #waylandShell: LinuxDesktopShell | null;
  readonly #onWindows: boolean;
  readonly #inputWatch: InputWatch | null;
  #desktopHeldSince: number | null = null;

  constructor(
    now: () => number = Date.now,
    compact: CompactScreenshot | null = null,
    foregroundInput = false,
    platform: NodeJS.Platform = process.platform,
    screenLocked: () => boolean = () => false,
    openFinderFolders: OpenFinderFolders | null = null,
    waylandShell: LinuxDesktopShell | null = null,
    inputTickMs?: number,
  ) {
    this.#now = now;
    this.#waylandShell = waylandShell;
    this.#onWindows = platform === "win32";
    this.#compact = compact;
    this.#foregroundInput = foregroundInput;
    this.#checksLaunches = platform === "win32";
    this.#openFinderFolders = openFinderFolders;
    this.#limitsRecoveryReads = platform === "win32";
    this.#inputWatch = platform === "win32" ? new InputWatch(inputTickMs) : null;
    this.#screenLocked = screenLocked;
    this.#windowControls = platform === "linux" ? new WindowControls() : null;
  }

  onAccessibilityRefused(listener: () => void): void {
    this.#onAccessibilityRefused = listener;
  }

  onInputAnswered(listener: (outcome: CuaInputOutcome) => void): void {
    this.#onInputAnswered = listener;
  }

  onCaptureAnswered(listener: (outcome: CuaCaptureOutcome) => void): void {
    this.#onCaptureAnswered = listener;
  }

  callInProgress(): boolean {
    return [...this.#connections].some((connection) => connection.busy());
  }

  giveUpWaitingCalls(): Effect.Effect<void> {
    return Effect.promise(async () => {
      await Promise.all([...this.#connections].map((connection) => connection.giveUp()));
    });
  }

  #inputLine(tool: string, line: Buffer): void {
    if (this.#desktopHeldSince === null && !mentionsHeldDesktop(line)) return;
    const now = this.#now();
    const inputs = desktopInputsOf(tool, line);
    for (const input of inputs) this.#desktopHeldSince = input === "worked" ? null : (this.#desktopHeldSince ?? now);
    if (inputs.at(-1) !== "held" || this.#desktopHeldSince === null) return;
    if (now - this.#desktopHeldSince >= INPUT_LIMIT_MS) this.#onInputAnswered?.("stuck");
  }

  get lastAnswerAt(): number | null {
    return this.#lastAnswerAt;
  }

  onToolCall(listener: () => void): () => void {
    this.#toolCallListeners.add(listener);
    return () => this.#toolCallListeners.delete(listener);
  }

  waitBeforeToolCall(wait: ToolCallWait): void {
    this.#waitBeforeToolCall = wait;
  }

  onSessionsChanged(listener: (sessions: readonly ComputerUseAgentSession[]) => void): () => void {
    this.#sessionListeners.add(listener);
    return () => this.#sessionListeners.delete(listener);
  }

  get address(): string | null {
    return this.#address;
  }

  openAddresses(): string[] {
    const agents = [...this.#agents.values()].filter((agent) => agent.server.listening).map((agent) => agent.address);
    return this.#address ? [this.#address, ...agents] : agents;
  }

  addressFor(agentId: string): string | null {
    const stopped = this.#stoppedThreads.get(agentId) ?? new Set<string>();
    this.#stoppedThreads.set(agentId, stopped);
    return this.#agents.get(agentId)?.address ?? this.#bindAgent(agentId, stopped)?.address ?? null;
  }

  releaseAgent(agentId: string): void {
    if (this.#runningThreadIds.has(agentId)) return;
    this.#stoppedThreads.delete(agentId);
    const agent = this.#agents.get(agentId);
    if (!agent) return;
    this.#agents.delete(agentId);
    this.#forgetActivity(agent);
    for (const socket of agent.sockets) socket.destroy();
    agent.server.close();
    this.#announceSessions();
  }

  lastAction(maxAgeMs: number): ObservedAction | null {
    const action = this.#action;
    if (!action) return null;
    return this.#now() - action.at <= maxAgeMs ? action : null;
  }

  lastPointer(maxAgeMs: number): ObservedPointer | null {
    const pointer = this.#pointer;
    if (!pointer) return null;
    return this.#now() - pointer.at <= maxAgeMs ? pointer : null;
  }

  sessions(): ComputerUseAgentSession[] {
    const now = this.#now();
    const sessions: ComputerUseAgentSession[] = [];
    for (const agent of this.#agents.values()) {
      if (isStopped(agent) || agent.lastCallAt === null || now - agent.lastCallAt > COMPUTER_USE_SESSION_IDLE_MS)
        continue;
      sessions.push({
        agentId: agent.agentId,
        lastCallAt: agent.lastCallAt,
        action: agent.action,
        pointer: agent.pointer,
        ownWindow: agent.lastSession?.window ?? null,
        endedSessionKeys: new Set(agent.endedSessionKeys),
      });
    }
    return sessions.sort((left, right) => right.lastCallAt - left.lastCallAt);
  }

  stopAgent = Effect.fn("CuaDriverActionTap.stopAgent")(function* (this: CuaDriverActionTap, agentId: string) {
    const stopped = this.#stoppedThreads.get(agentId);
    const runningThreadIds = this.#runningThreadIds.get(agentId);
    if (!stopped || !runningThreadIds || runningThreadIds.size === 0) return;
    for (const threadId of runningThreadIds) stopped.add(threadId);
    const agent = this.#agents.get(agentId);
    if (!agent) return;
    const upstream = this.#upstream;
    const sessions = [...agent.sessions.values()];
    for (const [key, session] of agent.sessions) {
      agent.endedSessions.set(key, session);
      this.#picturedWindows.delete(key);
    }
    agent.sessions.clear();
    for (const waiter of this.#typingWaiters.filter((waiting) => waiting.agent === agent)) {
      this.#stopWaitingToType(waiter.resume);
      waiter.resume();
    }
    this.#forgetActivity(agent);
    this.#announceSessions();
    yield* this.#endDriverSessions(upstream, sessions);
  });

  turnStarted(agentId: string, threadId: string): void {
    const running = this.#runningThreadIds.get(agentId) ?? new Set<string>();
    running.add(threadId);
    this.#runningThreadIds.set(agentId, running);
  }

  turnEnded(agentId: string, threadId: string): void {
    const running = this.#runningThreadIds.get(agentId);
    running?.delete(threadId);
    if (running?.size === 0) this.#runningThreadIds.delete(agentId);
    const stopped = this.#stoppedThreads.get(agentId);
    const endsStop = stopped?.delete(threadId) && stopped.size === 0;
    const agent = this.#agents.get(agentId);
    if (!agent) return;
    if (endsStop) {
      for (const session of agent.endedSessions.values()) agent.reviveSessions.add(revivalKey(session));
      agent.endedSessions.clear();
    }
    if (endsStop || (!isStopped(agent) && !running?.size)) {
      this.#forgetActivity(agent);
      this.#announceSessions();
    }
  }

  #endDriverSessions(upstream: string | null, sessions: readonly DriverSession[]): Effect.Effect<void> {
    if (!upstream) return Effect.void;
    return Effect.forEach(
      sessions,
      (session) =>
        callDriverSession(upstream, END_SESSION_TOOL, session).pipe(
          Effect.catch((failure) =>
            Effect.sync(() =>
              logger.info("Computer Use driver did not end a stopped session", {
                error: toLogValue(failure.cause),
              }),
            ),
          ),
        ),
      { concurrency: "unbounded", discard: true },
    );
  }

  #forgetActivity(agent: AgentTap): void {
    for (const session of agent.sessions.values()) Object.assign(session, UNUSED);
    agent.lastSession = null;
    agent.endedSessionKeys.clear();
    agent.lastCallAt = null;
    agent.action = null;
    agent.pointer = null;
    this.#forgetSharedActivity(agent);
  }

  #forgetSharedActivity(agent: AgentTap): void {
    if (this.#actionAgent === agent) {
      this.#action = null;
      this.#actionAgent = null;
    }
    if (this.#pointerAgent === agent) {
      this.#pointer = null;
      this.#pointerAgent = null;
    }
  }

  #screenshotWidth(windowId: number): number | null {
    return this.#screenshotWidths.get(windowId) ?? null;
  }

  listen = Effect.fn("CuaDriverActionTap.listen")(function* (
    this: CuaDriverActionTap,
    { upstream, tap, agentAddress, removeStaleAgentAddress }: ActionTapAddresses,
  ) {
    if (this.#server) return;
    const server = createServer((client) => this.#join(client, upstream, null));
    this.#server = server;
    const result = yield* Effect.result(
      Effect.callback<void, CuaDriverFailure>((resume) => {
        const fail = (cause: Error) => resume(Effect.fail(new CuaDriverFailure({ cause })));
        const ready = () => {
          server.removeListener("error", fail);
          resume(Effect.void);
        };
        server.once("error", fail);
        server.listen(tap, ready);
        return Effect.sync(() => {
          server.removeListener("error", fail);
          server.removeListener("listening", ready);
        });
      }),
    );
    server.on("error", () => undefined);
    if (Result.isFailure(result)) {
      yield* this.close();
      return yield* result.failure;
    }
    yield* cuaIO(() => chmod(tap, 0o600)).pipe(Effect.catch(() => Effect.void));
    this.#address = tap;
    this.#upstream = upstream;
    this.#agentAddress = agentAddress ?? null;
    this.#removeStaleAgentAddress = removeStaleAgentAddress === true;
    for (const [agentId, stopped] of this.#stoppedThreads) this.#bindAgent(agentId, stopped);
  }, Effect.uninterruptible);

  close = Effect.fn("CuaDriverActionTap.close")(function* (this: CuaDriverActionTap) {
    const server = this.#server;
    const agentServers = [...this.#agents.values()].map((agent) => agent.server);
    yield* this.#elementReads.close().pipe(Effect.catch(() => Effect.void));
    yield* this.#appReads.close().pipe(Effect.catch(() => Effect.void));
    this.#snapshots.clear();
    this.#legacySnapshots.clear();
    this.#latestFrames = null;
    this.#elementWanted = null;
    this.#server = null;
    this.#address = null;
    this.#upstream = null;
    this.#agentAddress = null;
    this.#action = null;
    this.#actionAgent = null;
    this.#pointer = null;
    this.#pointerAgent = null;
    this.#desktopHeldSince = null;
    this.#screenshotWidths.clear();
    this.#picturedWindows.clear();
    this.#agents.clear();
    this.#unnamedConnections.clear();
    for (const socket of this.#sockets) socket.destroy();
    this.#sockets.clear();
    this.#announceSessions();
    const closing = server ? [server, ...agentServers] : agentServers;
    yield* Effect.forEach(
      closing,
      (closed) =>
        Effect.callback<void>((resume) => {
          closed.close(() => resume(Effect.void));
        }),
      { concurrency: "unbounded", discard: true },
    );
  }, Effect.uninterruptible);

  #bindAgent(agentId: string, stoppedThreadIds: Set<string>): AgentTap | null {
    const upstream = this.#upstream;
    const address = this.#agentAddress?.(agentId) ?? null;
    if (!this.#server || !upstream || !address) return null;
    if (this.#removeStaleAgentAddress) {
      try {
        rmSync(address, { force: true });
      } catch (error) {
        logger.info("Computer Use tap did not remove an old agent socket", { error: toLogValue(error) });
      }
    }
    const server = createServer((client) => this.#join(client, upstream, agent));
    const agent: AgentTap = {
      agentId,
      address,
      server,
      sockets: new Set(),
      sessions: new Map(),
      endedSessions: new Map(),
      reviveSessions: new Set(),
      action: null,
      pointer: null,
      lastCallAt: null,
      lastSession: null,
      endedSessionKeys: new Set(),
      stoppedThreadIds,
    };
    server.on("error", (error) =>
      logger.warn("Computer Use tap did not listen for an agent", { error: toLogValue(error) }),
    );
    server.listen(address, () => {
      if (this.#removeStaleAgentAddress)
        Effect.runFork(cuaIO(() => chmod(address, 0o600)).pipe(Effect.catch(() => Effect.void)));
    });
    this.#agents.set(agentId, agent);
    return agent;
  }

  #noteAgentCall(agent: AgentTap, request: ObservedRequest, at: number): void {
    const wasActive = agent.lastCallAt !== null && at - agent.lastCallAt <= COMPUTER_USE_SESSION_IDLE_MS;
    agent.lastCallAt = at;
    if (request.session) {
      const used = useSession(agent, request.session);
      used.lastCallAt = at;
      if (request.controls) used.lastControlAt = at;
      used.window = lastWindowOf(used, request);
      agent.lastSession = used;
      agent.endedSessionKeys.delete(driverSessionKey(request.session));
      used.action = request.action ?? used.action;
      if (request.pointer) used.pointer = request.pointer === "unplaced" ? null : request.pointer;
    }
    if (request.action) {
      agent.action = request.action;
      this.#actionAgent = agent;
    }
    if (request.pointer) {
      agent.pointer = request.pointer === "unplaced" ? null : request.pointer;
      this.#pointerAgent = agent;
    }
    if (!wasActive) this.#announceSessions();
  }

  #endedAgentSession(agent: AgentTap, ended: DriverSession): void {
    const endedKey = driverSessionKey(ended);
    const usedAgain = (agent.sessions.get(endedKey)?.lastCallAt ?? null) !== null;
    if (usedAgain) return;
    const other = lastUsedSession(agent, ended, this.#now());
    if (other) {
      agent.lastSession = other;
      agent.lastCallAt = other.lastCallAt;
      agent.action = other.action;
      agent.pointer = other.pointer;
      this.#forgetSharedActivity(agent);
    } else this.#forgetActivity(agent);
    agent.endedSessionKeys.add(endedKey);
    this.#announceSessions();
  }

  #announceSessions(): void {
    if (this.#sessionExpiry) {
      clearTimeout(this.#sessionExpiry);
      this.#sessionExpiry = null;
    }
    const sessions = this.sessions();
    const oldest = sessions.at(-1);
    if (oldest) {
      const delay = Math.max(0, oldest.lastCallAt + COMPUTER_USE_SESSION_IDLE_MS - this.#now()) + 1;
      this.#sessionExpiry = setTimeout(() => this.#announceSessions(), delay);
      this.#sessionExpiry.unref?.();
    }
    const announced = sessions
      .map((session) => session.agentId)
      .sort()
      .join("\n");
    if (announced === this.#announcedSessions) return;
    this.#announcedSessions = announced;
    for (const listener of this.#sessionListeners) listener(sessions);
  }

  #join(client: Socket, upstream: string, agent: AgentTap | null): void {
    const daemon = connect(upstream);
    daemon.pause();
    this.#sockets.add(client);
    this.#sockets.add(daemon);
    agent?.sockets.add(client);
    agent?.sockets.add(daemon);
    const handlers: AnswerHandlers = {
      answered: (tool, ms) => this.#logAnswered(tool, ms),
      captured: (windowId, width) => this.#keepScreenshotWidth(windowId, width),
      refused: () => this.#onAccessibilityRefused?.(),
      inputAnswered: (outcome) => this.#onInputAnswered?.(outcome),
      captureAnswered: (outcome) => this.#onCaptureAnswered?.(outcome),
      now: this.#now,
      compact: this.#compact,
      filterTools: (tools) => this.#filterListedTools(tools),
      screenLocked: this.#screenLocked,
      windowControls: this.#windowControls,
    };
    const answers = new CallAnswerLines(handlers);
    let protocol: "pending" | "legacy" | "v1" = "pending";
    let v1Answers: V1AnswerLines | null = null;
    let closed = false;
    let handshakeHeld = false;
    let reviveHeld = false;
    let reviveAttempted = false;
    let reviveSeq = 0;
    const queue: RequestPiece[] = [];
    const currentUnanswered = () => (v1Answers ?? answers).unanswered();
    const busy = () => queue.length > 0 || currentUnanswered().length > 0 || client.writableLength > 0;
    let waitingToType: (() => void) | null = null;
    let typingWait: ReturnType<typeof setTimeout> | null = null;
    let skipTypingLock = false;
    let launchHeld = false;
    let checkedLaunch: CheckedLaunch | null = null;
    let callHeld = false;
    let callWaited = false;
    let begunConnectionId: string | null = null;
    const stopTypingWait = () => {
      if (typingWait) clearTimeout(typingWait);
      typingWait = null;
    };
    const attachLegacy = () => {
      if (protocol !== "pending") return;
      protocol = "legacy";
      daemon.pipe(answers).pipe(client);
      daemon.resume();
    };
    const end = () => {
      if (closed) return;
      closed = true;
      if (waitingToType) this.#stopWaitingToType(waitingToType);
      waitingToType = null;
      stopTypingWait();
      queue.length = 0;
      const pendingCalls = (v1Answers ?? answers).takeUnanswered();
      for (const call of pendingCalls) {
        this.#logUnanswered(call.tool, this.#now() - call.at);
        call.settle?.();
      }
      this.#connections.delete(connection);
      this.#sockets.delete(client);
      this.#sockets.delete(daemon);
      agent?.sockets.delete(client);
      agent?.sockets.delete(daemon);
      if (agent && begunConnectionId) forgetConnection(agent, begunConnectionId);
      if (begunConnectionId) this.#unnamedConnections.delete(begunConnectionId);
      client.destroy();
      daemon.destroy();
    };
    let givingUp: Promise<void> | null = null;
    const giveUp = () => {
      givingUp ??= new Promise<void>((done) => {
        const flushed = () => {
          clearTimeout(flushLimit);
          end();
          done();
        };
        const flushLimit = setTimeout(flushed, GIVE_UP_FLUSH_MS);
        client.once("finish", flushed);
        client.once("close", flushed);
        const pendingCalls = currentUnanswered();
        for (const call of pendingCalls) {
          this.#logUnanswered(call.tool, this.#now() - call.at);
          call.settle?.();
        }
        if (v1Answers) {
          daemon.unpipe(v1Answers);
          const unsentIds: unknown[] = [];
          for (const piece of queue) {
            if (piece.kind !== "line") continue;
            const parsed = parseAnswerLine(piece.text);
            if (parsed && Object.hasOwn(parsed, "id")) unsentIds.push(parsed.id);
          }
          queue.length = 0;
          v1Answers.giveUp(UNFINISHED_INPUT_ANSWER, unsentIds);
          return;
        }
        daemon.unpipe(answers);
        const unsent = queue.filter((piece) => piece.kind === "line").length;
        queue.length = 0;
        answers.giveUp(refusedAnswer(UNFINISHED_INPUT_ANSWER), unsent);
      });
      return givingUp;
    };
    const connection: TapConnection = { busy, giveUp };
    this.#connections.add(connection);
    client.on("error", end);
    daemon.on("error", end);
    client.on("close", end);
    daemon.on("close", (hadError: boolean) => {
      if (hadError || protocol === "pending" || handshakeHeld) end();
    });
    const startV1Handshake = async (line: string) => {
      const connected = await waitSocketConnect(daemon, LANE_HANDSHAKE_TIMEOUT_MS, () => closed);
      if (!connected) {
        end();
        return;
      }
      const wrote = await writeSocketLine(daemon, `${line}\n`, () => closed);
      if (!wrote) {
        end();
        return;
      }
      let ackLine: Buffer;
      let leftover: Buffer;
      let receivedFd: number | null = null;
      let leadingSpace = false;
      if (process.platform !== "win32") {
        const daemonFd = socketUnixFd(daemon);
        if (daemonFd === null) {
          end();
          return;
        }
        const first = await receiveLeadingByteAndFd(daemonFd, LANE_HANDSHAKE_TIMEOUT_MS, () => closed);
        if (!first) {
          end();
          return;
        }
        receivedFd = first.receivedFd;
        const rest = await readSocketLine(daemon, LANE_HANDSHAKE_TIMEOUT_MS, () => closed);
        if (!rest) {
          if (receivedFd !== null) closeUnixFd(receivedFd);
          end();
          return;
        }
        leftover = rest.leftover;
        if (first.byte === SPACE_BYTE) {
          leadingSpace = true;
          ackLine = rest.line;
        } else {
          ackLine = Buffer.concat([Buffer.from([first.byte]), rest.line]);
        }
      } else {
        const firstLine = await readSocketLine(daemon, LANE_HANDSHAKE_TIMEOUT_MS, () => closed);
        if (!firstLine) {
          end();
          return;
        }
        ackLine = firstLine.line;
        leftover = firstLine.leftover;
      }
      const ackParsed = parseAnswerLine(ackLine.toString("utf8", 0, Math.max(0, ackLine.length - 1)));
      const ackResult = ackParsed?.ok === true && isDynamicRecord(ackParsed.result) ? ackParsed.result : null;
      const accepted = ackResult?.session_begin === true;
      let sentAck = false;
      if (receivedFd !== null && leadingSpace) {
        try {
          const clientFd = socketUnixFd(client);
          if (clientFd !== null) {
            const payload = Buffer.concat([Buffer.from([SPACE_BYTE]), ackLine]);
            sentAck = await sendPayloadWithFd(clientFd, payload, receivedFd, LANE_HANDSHAKE_TIMEOUT_MS, () => closed);
          }
        } finally {
          closeUnixFd(receivedFd);
        }
      } else {
        if (receivedFd !== null) closeUnixFd(receivedFd);
        sentAck = await writeSocketLine(client, ackLine.toString("utf8"), () => closed);
      }
      if (!sentAck || !accepted || closed) {
        end();
        return;
      }
      begunConnectionId = typeof ackResult.session === "string" ? ackResult.session : null;
      protocol = "v1";
      v1Answers = new V1AnswerLines(handlers);
      daemon.pipe(v1Answers).pipe(client);
      if (leftover.length > 0) v1Answers.write(leftover);
      daemon.resume();
      handshakeHeld = false;
      drain();
    };
    const send = (
      line: string,
      at: number,
      request: ObservedRequest,
      settle: (() => void) | undefined,
      launchLine: string | null,
    ) => {
      const lane = v1Answers ?? answers;
      if (v1Answers && request.notification) {
        v1Answers.cancel(request.cancelledId);
        daemon.write(`${line}\n`);
        settle?.();
        return;
      }
      const { tool, list, pointer, element, readScope, sessionId, session, connection, rpcId } = request;
      const refusal =
        isStopped(agent) && tool !== null
          ? sourceText("error.computerUse.stoppedByUser")
          : this.#foregroundInput && hoversWindow(line)
            ? WINDOW_HOVER_REFUSAL
            : this.#onWindows && clicksInBackground(line, this.#legacySnapshots)
              ? LEGACY_CLICK_REFUSAL
              : null;
      if (refusal !== null) {
        lane.replyToolError(rpcId, refusal);
        settle?.();
        return;
      }
      if (!v1Answers) {
        if (connection === "begins") begunConnectionId = sessionId;
        else if (connection === "ends" && sessionId) this.#unnamedConnections.delete(sessionId);
      }
      const stopWatch =
        request.limitMs === null
          ? undefined
          : this.#inputWatch?.add(
              request.limitMs,
              () => lane.unanswered()[0] === call,
              () => {
                void giveUp();
                this.#onInputAnswered?.("stuck");
              },
            );
      const keptSession = this.#keepConnectionSession(upstream, request, settle);
      const settled = stopWatch
        ? () => {
            stopWatch();
            keptSession?.();
          }
        : keptSession;
      if (agent) {
        if (session && tool === END_SESSION_TOOL) forgetSession(agent, session);
        else if (session) {
          useSession(agent, session);
          const revival = v1Answers ? null : revivalKey(session);
          if (revival !== null && agent.reviveSessions.has(revival)) {
            const forgetPictures = () => this.#picturedWindows.delete(driverSessionKey(session));
            forgetPictures();
            daemon.write(sessionCallLine(START_SESSION_TOOL, session));
            answers.expect({
              revived: () => {
                agent.reviveSessions.delete(revival);
                forgetPictures();
              },
            });
          }
        } else if (!v1Answers && connection === "ends" && sessionId) forgetConnection(agent, sessionId);
      }
      if (session && tool === END_SESSION_TOOL) this.#picturedWindows.delete(driverSessionKey(session));
      daemon.write(`${this.#forwarded(launchLine ?? line, request)}\n`);
      const action = request.action ?? this.#elementAction(element);
      const onAnswer = (answer: DynamicRecord) => {
        if (readScope) this.#keepSnapshot(sessionId, readScope, answer);
        if (session) this.#keepPicturedWindow(session, answer);
        if (this.#onWindows) this.#keepLegacySnapshot(answer);
      };
      const sessionRefused =
        agent && session
          ? (heldByOther: boolean) => {
              forgetRefusedSession(agent, session, heldByOther);
              this.#picturedWindows.delete(driverSessionKey(session));
              if (!heldByOther && tool !== START_SESSION_TOOL) this.#endedAgentSession(agent, session);
            }
          : undefined;
      const sessionEnded =
        agent && session && tool === END_SESSION_TOOL ? () => this.#endedAgentSession(agent, session) : undefined;
      const screenLocked = tool !== null && takesWindowPicture(tool) && this.#screenLocked();
      const call: PendingCall | null =
        tool === null
          ? null
          : {
              tool,
              at,
              input: request.input,
              atPoint: pointer !== null,
              waylandShell: this.#waylandShell,
              onWindows: this.#onWindows,
              screenLocked,
              settle: settled,
              onAnswer,
              onInputLine: stopWatch ? (answer) => this.#inputLine(tool, answer) : undefined,
              sessionRefused,
              sessionEnded,
            };
      if (call && launchLine !== null)
        call.launchAsAsked = () => {
          if (isStopped(agent)) return false;
          daemon.write(`${this.#forwarded(line, request)}\n`);
          lane.expect({ ...call, settle: lane === answers ? undefined : call.settle, launchAsAsked: undefined }, rpcId);
          return true;
        };
      lane.expect(list ? "list" : call, rpcId);
      if (action) this.#action = action;
      if (pointer) this.#pointer = pointer === "unplaced" ? null : pointer;
      if (element) this.#placeOnElement(agent, session, element);
      if (tool !== null && agent) {
        if (!SESSION_TOOLS.has(tool)) this.#noteAgentCall(agent, withSessionKey({ ...request, action }), at);
      } else if (action || pointer) {
        if (action) this.#actionAgent = null;
        if (pointer) this.#pointerAgent = null;
      }
      if (tool !== null) for (const listener of this.#toolCallListeners) listener();
    };
    const resumeTyping = () => {
      stopTypingWait();
      waitingToType = null;
      drain();
    };
    const typeWithoutLock = () => {
      typingWait = null;
      if (!waitingToType) return;
      this.#stopWaitingToType(waitingToType);
      skipTypingLock = true;
      resumeTyping();
    };
    const resumeAfterLaunch = () => {
      launchHeld = false;
      drain();
    };
    const resumeAfterWait = () => {
      callHeld = false;
      callWaited = true;
      drain();
    };
    const drain = () => {
      while (waitingToType === null && !launchHeld && !callHeld && !handshakeHeld && !reviveHeld) {
        const piece = queue[0];
        if (!piece) return;
        if (piece.kind === "chunk") {
          attachLegacy();
          daemon.write(piece.text);
        } else if (piece.kind === "tail") {
          attachLegacy();
          daemon.write(`${piece.text}\n`);
          answers.expect(null);
        } else {
          if (protocol === "pending") {
            const first = readRequest(piece.text, this.#now(), (windowId) => this.#screenshotWidth(windowId));
            if (first.connection === "begins-versioned") {
              queue.shift();
              handshakeHeld = true;
              void startV1Handshake(piece.text);
              return;
            }
            attachLegacy();
          }
          const correctedLaunch = checkedLaunch || isStopped(agent) ? null : this.#correctedLaunch(piece.text);
          if (correctedLaunch) {
            launchHeld = true;
            Effect.runFork(
              Effect.map(correctedLaunch, (line) => {
                checkedLaunch = { line };
                resumeAfterLaunch();
              }),
            );
            return;
          }
          const launchLine = isStopped(agent) ? null : (checkedLaunch?.line ?? null);
          const at = this.#now();
          const request = readRequest(
            piece.text,
            at,
            (windowId) => this.#screenshotWidth(windowId),
            protocol === "v1" ? begunConnectionId : null,
          );
          if (
            protocol === "v1" &&
            v1Answers &&
            agent &&
            !isStopped(agent) &&
            !reviveAttempted &&
            request.session &&
            request.tool !== null &&
            request.tool !== END_SESSION_TOOL
          ) {
            const revival = revivalKey(request.session);
            if (agent.reviveSessions.has(revival)) {
              const session = request.session;
              const forgetPictures = () => this.#picturedWindows.delete(driverSessionKey(session));
              forgetPictures();
              reviveHeld = true;
              reviveAttempted = true;
              reviveSeq += 1;
              const reviveId = `openbot-revive-${reviveSeq}`;
              v1Answers.expectRevive(
                reviveId,
                () => {
                  agent.reviveSessions.delete(revival);
                  forgetPictures();
                },
                () => {
                  reviveHeld = false;
                  drain();
                },
              );
              daemon.write(v1SessionCallLine(reviveId, START_SESSION_TOOL, session.label));
              return;
            }
          }
          const waits = request.tool !== null && !isStopped(agent) && !callWaited;
          const wait = waits ? (this.#waitBeforeToolCall?.() ?? null) : null;
          if (wait) {
            callHeld = true;
            void Effect.runPromise(wait).then(resumeAfterWait, resumeAfterWait);
            return;
          }
          checkedLaunch = null;
          const locks = request.typesText && !isStopped(agent) && !skipTypingLock;
          if (locks && !this.#startTyping(agent, resumeTyping)) {
            waitingToType = resumeTyping;
            typingWait = setTimeout(typeWithoutLock, TYPING_WAIT_MAX_MS);
            typingWait.unref?.();
            return;
          }
          skipTypingLock = false;
          callWaited = false;
          reviveAttempted = false;
          launchHeld = launchLine !== null;
          const settle = launchHeld ? resumeAfterLaunch : locks ? this.#typingSettler() : undefined;
          send(piece.text, at, request, settle, launchLine);
        }
        queue.shift();
      }
    };
    let pending = "";
    let skipping = false;
    const decoder = new StringDecoder("utf8");
    client.on("data", (chunk: Buffer) => {
      if (givingUp) return;
      pending += decoder.write(chunk);
      let newline = pending.indexOf("\n");
      while (newline >= 0) {
        queue.push({ kind: skipping ? "tail" : "line", text: pending.slice(0, newline) });
        pending = pending.slice(newline + 1);
        skipping = false;
        newline = pending.indexOf("\n");
      }
      if (pending.length > MAX_REQUEST_LINE_BYTES) {
        if (isStopped(agent)) {
          end();
          return;
        }
        queue.push({ kind: "chunk", text: pending });
        pending = "";
        skipping = true;
      }
      drain();
    });
  }

  #keepConnectionSession(
    upstream: string,
    { tool, session }: ObservedRequest,
    settle: (() => void) | undefined,
  ): (() => void) | undefined {
    if (tool === null || !session) return settle;
    const { connectionId, label } = session;
    if (label === null) {
      if (tool === END_SESSION_TOOL) this.#unnamedConnections.delete(connectionId);
      else this.#unnamedConnections.add(connectionId);
      return settle;
    }
    if (!this.#unnamedConnections.has(connectionId)) return settle;
    const refresh = () => {
      if (this.#unnamedConnections.has(connectionId)) this.#refreshConnectionSession(upstream, connectionId);
    };
    refresh();
    const timer = setInterval(refresh, CONNECTION_SESSION_REFRESH_MS);
    timer.unref?.();
    return () => {
      clearInterval(timer);
      refresh();
      settle?.();
    };
  }

  #refreshConnectionSession(upstream: string, connectionId: string): void {
    Effect.runFork(
      callDriverSession(upstream, GET_CONFIG_TOOL, { connectionId, label: null }).pipe(
        Effect.catch((failure) =>
          Effect.sync(() =>
            logger.debug("Computer Use tap did not refresh a session", { error: toLogValue(failure.cause) }),
          ),
        ),
      ),
    );
  }

  #keepSnapshot(sessionId: string | null, scope: WindowReadScope, answer: DynamicRecord): void {
    const read = snapshotIn(answer);
    if (!read) return;
    const inherited = read.unchangedSince
      ? (this.#snapshots.get(snapshotKey(sessionId, read.unchangedSince))?.roles ?? null)
      : null;
    const key = snapshotKey(sessionId, read.snapshotId);
    this.#snapshots.delete(key);
    const snapshot = { pid: read.pid, windowId: read.windowId, scope, roles: read.roles ?? inherited };
    this.#snapshots.set(key, snapshot);
    this.#latestFrames = read.frames ? { snapshot, frames: read.frames, at: this.#now() } : null;
    const oldest = this.#snapshots.keys().next();
    if (this.#snapshots.size > MAX_ELEMENT_SNAPSHOTS && !oldest.done) this.#snapshots.delete(oldest.value);
  }

  #keepLegacySnapshot(answer: DynamicRecord): void {
    const state = windowStateOf(answer);
    if (typeof state?.snapshot_id !== "string") return;
    const { snapshot_id: id, degraded_reason: reason, since } = state;
    const legacy =
      (typeof reason === "string" && reason.startsWith(LEGACY_READ_REASON)) ||
      (state.since_status === "no_change" && typeof since === "string" && this.#legacySnapshots.has(since));
    this.#legacySnapshots.delete(id);
    if (!legacy) return;
    this.#legacySnapshots.add(id);
    const oldest = this.#legacySnapshots.values().next();
    if (this.#legacySnapshots.size > MAX_ELEMENT_SNAPSHOTS && !oldest.done) this.#legacySnapshots.delete(oldest.value);
  }

  #elementAction(element: ElementTarget | null): ObservedAction | null {
    const snapshot = element ? this.#snapshots.get(snapshotKey(element.sessionId, element.snapshotId)) : undefined;
    if (!element || !snapshot) return null;
    return { tool: element.tool, pid: snapshot.pid, windowId: snapshot.windowId, at: element.at };
  }

  #placeOnElement(agent: AgentTap | null, session: DriverSession | null, element: ElementTarget): void {
    const snapshot = this.#snapshots.get(snapshotKey(element.sessionId, element.snapshotId));
    if (!snapshot) return;
    const latest = this.#latestFrames;
    if (latest?.snapshot === snapshot && element.at >= latest.at && element.at - latest.at <= 200) {
      const frame = latest.frames.get(element.row);
      if (frame && roleMatches(snapshot, element.row, frame)) {
        this.#pointAtElement(agent, session, element, snapshot, frame);
        return;
      }
    }
    this.#elementWanted = { agent, session, element, snapshot };
    if (!this.#elementReading) this.#readNextElement();
  }

  #readNextElement(): void {
    const wanted = this.#elementWanted;
    this.#elementWanted = null;
    if (!wanted || !this.#upstream) return;
    this.#elementReading = true;
    const { agent, session, element, snapshot } = wanted;
    Effect.runFork(
      this.#elementReads.elementFrame(snapshot, element.row).pipe(
        Effect.match({
          onFailure: (failure) =>
            logger.debug("Computer Use tap did not read an element frame", { error: toLogValue(failure.cause) }),
          onSuccess: (found) => {
            if (found && roleMatches(snapshot, element.row, found))
              this.#pointAtElement(agent, session, element, snapshot, found);
          },
        }),
        Effect.ensuring(
          Effect.sync(() => {
            this.#elementReading = false;
            this.#readNextElement();
          }),
        ),
      ),
    );
  }

  #pointAtElement(
    agent: AgentTap | null,
    session: DriverSession | null,
    element: ElementTarget,
    snapshot: ElementSnapshot,
    found: ElementFrame,
  ): void {
    if (isStopped(agent) || (agent && !this.#agents.has(agent.agentId))) return;
    const center = elementCenterInWindow(found);
    const pointer: ObservedPointer = {
      tool: element.tool,
      windowId: snapshot.windowId,
      screenshotWidth: found.window.width,
      x: center.x,
      y: center.y,
      at: element.at,
      ...(element.rapid ? { rapid: true } : {}),
    };
    if (agent) {
      const used = session ? agent.sessions.get(driverSessionKey(session)) : undefined;
      if (session && !used) return;
      if (used && !(used.pointer && used.pointer.at > element.at)) used.pointer = pointer;
      if (agent.lastCallAt === null || (agent.pointer && agent.pointer.at > element.at)) return;
      agent.pointer = pointer;
    }
    if (this.#pointer && this.#pointer.at > element.at) return;
    this.#pointer = pointer;
    this.#pointerAgent = agent;
  }

  #startTyping(agent: AgentTap | null, resume: () => void): boolean {
    if (!this.#typing) {
      this.#typing = true;
      return true;
    }
    this.#typingWaiters.push({ agent, resume });
    return false;
  }

  #stopWaitingToType(resume: () => void): void {
    const at = this.#typingWaiters.findIndex((waiter) => waiter.resume === resume);
    if (at >= 0) this.#typingWaiters.splice(at, 1);
  }

  #typingSettler(): () => void {
    let settled = false;
    return () => {
      if (settled) return;
      settled = true;
      this.#typing = false;
      this.#typingWaiters.shift()?.resume();
    };
  }

  #correctedLaunch(line: string): Effect.Effect<string | null> | null {
    const executable = this.#checksLaunches ? executableLaunch(line) : null;
    if (executable) return this.#launchOfExecutable(executable);
    const openFolders = this.#openFinderFolders;
    const folders = openFolders ? finderFolderLaunch(line) : null;
    return openFolders && folders ? this.#launchWithOpenFolders(folders, openFolders) : null;
  }

  #launchOfExecutable(launch: ExecutableLaunch): Effect.Effect<string | null> {
    return this.#appReads.call("list_apps", {}, APP_READ_TIMEOUT_MS).pipe(
      Effect.match({
        onFailure: (failure) => {
          logger.debug("Computer Use tap did not read the apps", { error: toLogValue(failure.cause) });
          return null;
        },
        onSuccess: (answer) => (answer.ok ? launchOfRequestedExecutable(launch, answer.result) : null),
      }),
    );
  }

  #launchWithOpenFolders(launch: FinderFolderLaunch, open: OpenFinderFolders): Effect.Effect<string | null> {
    return launchAfterOpeningFolders(launch, open).pipe(
      Effect.catch((failure) =>
        Effect.sync(() => {
          logger.debug("Computer Use tap did not open a Finder folder", { error: toLogValue(failure.cause) });
          return null;
        }),
      ),
    );
  }

  #forwarded(line: string, { tool, session }: ObservedRequest): string {
    const cleaned = withoutEmptyScreenshotFiles(line);
    const placed = this.#foregroundInput ? inForeground(cleaned, this.#deliveryModeTools) : cleaned;
    if (!this.#limitsRecoveryReads || tool !== RUN_STEPS_TOOL || !session) return placed;
    return withPictureOnlyRecovery(placed, this.#picturedWindows.get(driverSessionKey(session)) ?? new Set());
  }

  #filterListedTools(tools: readonly unknown[]): unknown[] | null {
    if (this.#foregroundInput) this.#deliveryModeTools = deliveryModeTools(tools);
    const hidden = this.#foregroundInput ? FOREGROUND_HIDDEN_TOOLS : HIDDEN_TOOLS;
    const kept = tools.filter(
      (tool) => !(isDynamicRecord(tool) && typeof tool.name === "string" && hidden.has(tool.name)),
    );
    return kept.length === tools.length ? null : kept;
  }

  #keepScreenshotWidth(windowId: number, width: number): void {
    this.#screenshotWidths.delete(windowId);
    this.#screenshotWidths.set(windowId, width);
    const oldest = this.#screenshotWidths.keys().next();
    if (this.#screenshotWidths.size > MAX_SCREENSHOT_WINDOWS && !oldest.done)
      this.#screenshotWidths.delete(oldest.value);
  }

  #keepPicturedWindow(session: DriverSession, answer: DynamicRecord): void {
    const read = windowReadOf(answer);
    if (!read) return;
    const key = driverSessionKey(session);
    const windows = this.#picturedWindows.get(key) ?? new Set<number>();
    if (read.width === null) windows.delete(read.windowId);
    else windows.add(read.windowId);
    this.#picturedWindows.delete(key);
    this.#picturedWindows.set(key, windows);
    const oldest = this.#picturedWindows.keys().next();
    if (this.#picturedWindows.size > MAX_PICTURED_SESSIONS && !oldest.done) this.#picturedWindows.delete(oldest.value);
  }

  #logAnswered(tool: string, ms: number): void {
    this.#lastAnswerAt = this.#now();
    const log = ms >= SLOW_CALL_MS ? logger.info : logger.debug;
    log("Computer Use driver answered", { tool, ms });
  }

  #logUnanswered(tool: string, ms: number): void {
    logger.info("Computer Use driver did not answer", { tool, ms });
  }
}
