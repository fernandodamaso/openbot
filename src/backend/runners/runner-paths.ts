import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { RunnerPlatform } from "@openbot/contracts/team-protocol/runner-v1";

export interface MachineRoot {
  readonly root: string;
  readonly platform: RunnerPlatform;
}

const SEPARATOR = String.raw`(?:\\{1,4}|/)`;
const ROOT_END = String.raw`(?![A-Za-z0-9_\-]|\.[A-Za-z0-9])`;
const NOT_IN_A_PATH = /[\r\n"'`<>|*?]/u;
const PATH_TAIL = /^[^\s"'`<>|*?]*/u;
const QUOTES = "\"'`";

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

function rootPattern({ root, platform }: MachineRoot): string {
  return root
    .replace(/[\\/]+$/u, "")
    .split(platform === "win32" ? /[\\/]/u : "/")
    .map(escaped)
    .join(platform === "win32" ? SEPARATOR : "/");
}

function tailOf(after: string, before: string): string {
  const [line = ""] = after.split(/[\r\n]/u, 1);
  const quoteEnd = before !== "" && QUOTES.includes(before) ? line.indexOf(before) : -1;
  return quoteEnd === -1 ? (PATH_TAIL.exec(after)?.[0] ?? "") : line.slice(0, quoteEnd);
}

export function slashRoot({ root, platform }: MachineRoot): string {
  return platform === "win32" ? root.replaceAll("\\", "/") : root;
}

function pathTranslator(from: MachineRoot, to: MachineRoot, aliases: readonly string[]): (text: string) => string {
  const pattern = [rootPattern(from), ...aliases.map(escaped)].join("|");
  const search = new RegExp(`(?:${pattern})${ROOT_END}`, from.platform === "win32" ? "giu" : "gu");
  const target = slashRoot(to);
  const windowsTail = from.platform === "win32";
  return (text) => {
    let result = "";
    let end = 0;
    const matches = [...text.matchAll(search)];
    const onlyPath = matches.length === 1 && matches[0]?.index === 0 && !NOT_IN_A_PATH.test(text);
    for (const [index, match] of matches.entries()) {
      result += text.slice(end, match.index) + target;
      end = match.index + match[0].length;
      if (!windowsTail) continue;
      const after = text.slice(end, matches[index + 1]?.index);
      const tail = onlyPath ? after : tailOf(after, text.charAt(match.index - 1));
      result += tail.replace(/\\{1,4}(?=[^\\])/gu, "/");
      end += tail.length;
    }
    return end === 0 ? text : result + text.slice(end);
  };
}

function translateLine(line: string, translate: (text: string) => string): string {
  try {
    return JSON.stringify(
      JSON.parse(line, (_key, value) => {
        if (typeof value === "string") return translate(value);
        return isDynamicRecord(value) ? withTranslatedKeys(value, translate) : value;
      }),
    );
  } catch {
    return translate(line);
  }
}

function withTranslatedKeys(value: DynamicRecord, translate: (text: string) => string): DynamicRecord {
  return Object.keys(value).some((key) => translate(key) !== key)
    ? Object.fromEntries(Object.entries(value).map(([key, item]) => [translate(key), item]))
    : value;
}

export class RunnerPaths {
  readonly toRunner: (text: string) => string;
  readonly toHome: (text: string) => string;
  readonly #homeName: string;
  readonly #runnerName: string;

  constructor(home: MachineRoot, runner: MachineRoot) {
    this.toRunner = pathTranslator(home, runner, ["~/OpenBot"]);
    this.toHome = pathTranslator(runner, home, []);
    this.#homeName = lastPart(home.root);
    this.#runnerName = lastPart(runner.root);
  }

  lineToRunner(line: string): string {
    return line.includes(this.#homeName) || line.includes("~/OpenBot") ? translateLine(line, this.toRunner) : line;
  }

  lineToHome(line: string): string {
    return line.includes(this.#runnerName) ? translateLine(line, this.toHome) : line;
  }
}

function lastPart(root: string): string {
  return root.split(/[\\/]+/u).findLast((part) => part !== "") ?? root;
}
