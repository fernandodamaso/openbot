import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { parseAnswerLine } from "./cua-driver-structured-text";

const TICK_MS = 1_000;
export const INPUT_LIMIT_MS = 30_000;
const MENU_LIMIT_MS = 60_000;
const STEPS_LIMIT_MS = 120_000;
const LONGEST_LIMIT_MS = 135_000;
const SCRIPT_DEFAULT_MS = 30_000;
const SCRIPT_GRACE_MS = 15_000;
const TYPED_CHARACTER_MS = 50;

const DESKTOP_INPUT_TOOLS: ReadonlySet<string> = new Set([
  "click",
  "double_click",
  "right_click",
  "scroll",
  "drag",
  "mouse_drag",
  "parallel_mouse_drag",
  "move_cursor",
  "mouse_button_down",
  "mouse_button_up",
  "type_text",
  "press_key",
  "hotkey",
  "set_value",
  "set_window_frame",
  "invoke_menu",
  "bring_to_front",
]);

export const UNFINISHED_INPUT_ANSWER =
  "Computer Use did not finish this call in time, so OpenBot stopped waiting for it. The result is unknown: the input may have arrived. Do not repeat it yet. Call get_window_state for a new picture and check the result first; earlier element tokens are no longer valid. An app that does not respond, often the one in front, can cause this. If it occurs again, use delivery_mode background, or ask the user in one plain sentence to close or restart that app.";

const HELD_DESKTOP = "its worker still holds the desktop";

type DesktopInput = "worked" | "held";

function desktopInput(tool: unknown, ok: boolean, text: unknown): DesktopInput[] {
  if (typeof tool !== "string" || !DESKTOP_INPUT_TOOLS.has(tool)) return [];
  if (ok) return ["worked"];
  return typeof text === "string" && text.includes(HELD_DESKTOP) ? ["held"] : [];
}

export function desktopInputsOf(tool: string, line: Buffer): DesktopInput[] {
  const answer = parseAnswerLine(line.toString("utf8"));
  if (!answer) return [];
  if (answer.ok !== true) return desktopInput(tool, false, answer.error);
  if (!isDynamicRecord(answer.result)) return [];
  const { content, isError, structuredContent } = answer.result;
  const report = isDynamicRecord(structuredContent) ? structuredContent : {};
  if (tool === "run_script")
    return recordsIn(report.calls).flatMap(({ op, ok, detail }) => desktopInput(op, ok === true, detail));
  if (tool === "run_steps")
    return recordsIn(report.steps).flatMap(({ tool: step, ok, message }) => desktopInput(step, ok === true, message));
  return desktopInput(tool, isError !== true, recordsIn(content)[0]?.text);
}

function recordsIn(list: unknown): DynamicRecord[] {
  return Array.isArray(list) ? list.filter(isDynamicRecord) : [];
}

export function mentionsHeldDesktop(line: Buffer): boolean {
  return line.includes(HELD_DESKTOP);
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function inputLimitMs(tool: string, args: DynamicRecord): number | null {
  if (tool === "run_script")
    return Math.min(numberOr(args.timeout_ms, SCRIPT_DEFAULT_MS) + SCRIPT_GRACE_MS, LONGEST_LIMIT_MS);
  if (!DESKTOP_INPUT_TOOLS.has(tool)) return null;
  if (tool === "invoke_menu") return MENU_LIMIT_MS;
  if (tool !== "type_text") return INPUT_LIMIT_MS;
  const characters = typeof args.text === "string" ? args.text.length : 0;
  const typing = characters * (numberOr(args.delay_ms, 0) + TYPED_CHARACTER_MS);
  return Math.min(INPUT_LIMIT_MS + typing, LONGEST_LIMIT_MS);
}

export function stepsLimitMs(tools: readonly string[]): number | null {
  if (tools.some((tool) => tool.startsWith("browser_"))) return null;
  return tools.some((tool) => DESKTOP_INPUT_TOOLS.has(tool)) ? STEPS_LIMIT_MS : null;
}

interface WatchedInput {
  leftMs: number;
  runs: () => boolean;
  stuck: () => void;
}

export class InputWatch {
  readonly #queued = new Set<WatchedInput>();
  readonly #running = new Set<WatchedInput>();
  readonly #tickEveryMs: number;
  #timer: ReturnType<typeof setInterval> | null = null;

  constructor(tickEveryMs = TICK_MS) {
    this.#tickEveryMs = tickEveryMs;
  }

  add(limitMs: number, runs: () => boolean, stuck: () => void): () => void {
    const input = { leftMs: limitMs, runs, stuck };
    this.#queued.add(input);
    queueMicrotask(() => this.#noteRunning());
    if (!this.#timer) {
      this.#timer = setInterval(() => this.#tick(), this.#tickEveryMs);
      this.#timer.unref?.();
    }
    return () => this.#remove(input);
  }

  #noteRunning(): void {
    for (const input of this.#queued) {
      if (!input.runs()) continue;
      this.#queued.delete(input);
      this.#running.add(input);
    }
  }

  #tick(): void {
    this.#noteRunning();
    const [first] = this.#running;
    if (!first) return;
    first.leftMs -= TICK_MS;
    if (first.leftMs > 0) return;
    this.#remove(first);
    first.stuck();
  }

  #remove(input: WatchedInput): void {
    this.#queued.delete(input);
    this.#running.delete(input);
    if (this.#queued.size + this.#running.size > 0 || !this.#timer) return;
    clearInterval(this.#timer);
    this.#timer = null;
  }
}
