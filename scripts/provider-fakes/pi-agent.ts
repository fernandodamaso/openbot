import { appendFileSync } from "node:fs";
import { createInterface, type Interface } from "node:readline";
import { isDynamicRecord, type DynamicRecord as RpcRecord } from "@openbot/contracts/runtime-values";

export type { RpcRecord };

export function log(entry: RpcRecord): void {
  const path = process.env.FAKE_LOG;
  if (path) appendFileSync(path, `${JSON.stringify({ ...entry, pid: process.pid })}\n`);
}

export function write(record: RpcRecord): void {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

export function answer(command: RpcRecord, data: RpcRecord = {}): void {
  write({ type: "response", id: command.id, command: command.type, success: true, data });
}

export function refuse(command: RpcRecord, error: string): void {
  write({ type: "response", id: command.id, command: command.type, success: false, error });
}

export function readPiCommands(handle: (command: RpcRecord) => void): Interface {
  return createInterface({ input: process.stdin }).on("line", (line) => {
    const command = line.trim() ? JSON.parse(line) : null;
    if (isDynamicRecord(command)) handle(command);
  });
}

export function runPiCommand<Result>(
  handlers: Readonly<Record<string, (command: RpcRecord) => Result>>,
  command: RpcRecord,
): Result | undefined {
  const handler = handlers[String(command.type)];
  if (handler) return handler(command);
  refuse(command, `The fake Pi does not implement ${String(command.type)}.`);
  return undefined;
}

export function serveFakePi(
  handlers: Readonly<Record<string, (command: RpcRecord) => void>>,
  onExit: (reason: "SIGTERM" | "stdin") => void = () => {},
): void {
  let exited = false;
  const exit = (reason: "SIGTERM" | "stdin") => {
    if (exited) return;
    exited = true;
    onExit(reason);
    process.exit(0);
  };
  process.on("SIGTERM", () => exit("SIGTERM"));
  readPiCommands((command) => runPiCommand(handlers, command)).on("close", () => exit("stdin"));
}
