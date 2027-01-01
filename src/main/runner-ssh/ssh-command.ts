import { type ChildProcess, spawn } from "node:child_process";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { RunnerFailure } from "../../backend/runners/runner-failure";

const COMMAND_TIMEOUT_MS = 60_000;
const STOP_GRACE_MS = 1_000;
const OUTPUT_KEPT = 64 * 1024;
const ERROR_SHOWN = 400;
const HOST = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,252}$/u;
const IPV6 = /^[A-Fa-f0-9:.]{2,64}(?:%[A-Za-z0-9_.-]{1,64})?$/u;
const SIGN_IN_REFUSED = /Permission denied|Too many authentication failures|no such identity/iu;
const HOST_KEY_CHANGED = "REMOTE HOST IDENTIFICATION HAS CHANGED";
const HOST_KEY_UNKNOWN = "Host key verification failed";
const KEY_AGENT_FAILED = /agent refused operation|communication with agent failed/iu;
const USER = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/u;

export interface SshTarget {
  readonly host: string;
  readonly user: string | null;
  readonly port: number | null;
}

export type SshLaunch = (args: readonly string[]) => ChildProcess;

export const launchSsh: SshLaunch = (args) =>
  spawn(process.platform === "win32" ? "ssh.exe" : "ssh", args, {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

export function parseSshAddress(text: string): SshTarget | null {
  const address = text
    .trim()
    .replace(/^ssh:\/\//u, "")
    .replace(/^ssh\s+/u, "");
  const at = address.lastIndexOf("@");
  const user = at === -1 ? null : address.slice(0, at);
  const place = address.slice(at + 1);
  const bracketed = /^\[([^\]]+)\](?::(\d{1,5}))?$/u.exec(place);
  const named = /^([^:]+)(?::(\d{1,5}))?$/u.exec(place);
  const host = bracketed?.[1] ?? named?.[1] ?? (IPV6.test(place) ? place : "");
  const portText = bracketed?.[2] ?? named?.[2];
  const port = portText === undefined ? null : Number(portText);
  if (user !== null && !USER.test(user)) return null;
  if (!(host.includes(":") ? IPV6 : HOST).test(host)) return null;
  if (port !== null && (port < 1 || port > 65_535)) return null;
  return { host, user, port };
}

export function sshAddress({ host, user, port }: SshTarget): string {
  const place = host.includes(":") ? `[${host}]` : host;
  return `${user === null ? "" : `${user}@`}${place}${port === null ? "" : `:${port}`}`;
}

function terminalCommand({ host, user, port }: SshTarget): string {
  return `ssh ${port === null ? "" : `-p ${port} `}${user === null ? "" : `${user}@`}${host}`;
}

export function sshArguments(target: SshTarget, options: readonly string[], command: readonly string[]): string[] {
  return [
    ...[
      "BatchMode=yes",
      "ConnectTimeout=10",
      "RemoteCommand=none",
      "RequestTTY=no",
      "ForwardAgent=no",
      "ForwardX11=no",
      "ControlMaster=no",
      "ControlPath=none",
      "ControlPersist=no",
      "ServerAliveInterval=15",
      "ServerAliveCountMax=3",
      ...options,
    ].flatMap((option) => ["-o", option]),
    ...(target.port === null ? [] : ["-p", String(target.port)]),
    ...(target.user === null ? [] : ["-l", target.user]),
    "--",
    target.host,
    ...command,
  ];
}

function sshProblem(target: SshTarget, output: string): string {
  const command = terminalCommand(target);
  const address = sshAddress(target);
  if (output.includes(HOST_KEY_CHANGED)) return sourceText("error.runner.sshHostKeyChanged", { address });
  if (output.includes(HOST_KEY_UNKNOWN)) return sourceText("error.runner.sshHostKey", { command });
  if (SIGN_IN_REFUSED.test(output)) return sourceText("error.runner.sshSignIn", { address, command });
  if (/Could not resolve hostname|Name or service not known/iu.test(output))
    return sourceText("error.runner.sshUnknownHost", { address });
  if (/timed out|Connection refused|No route to host|Network is unreachable|Host is down/iu.test(output))
    return sourceText("error.runner.sshUnreachable", { address });
  const detail = output.trim().split("\n").at(-1)?.trim().slice(0, ERROR_SHOWN) ?? "";
  return sourceText("error.runner.sshFailed", { address, detail });
}

export type SshRefusal = "hostKey" | "changedHostKey" | "signIn";

class SshProblem extends Error {
  constructor(
    message: string,
    readonly refusal: SshRefusal | null,
  ) {
    super(message);
  }
}

function refusalOf(output: string): SshRefusal | null {
  if (output.includes(HOST_KEY_CHANGED)) return "changedHostKey";
  if (output.includes(HOST_KEY_UNKNOWN)) return "hostKey";
  return SIGN_IN_REFUSED.test(output) && !KEY_AGENT_FAILED.test(output) ? "signIn" : null;
}

export function sshStopped(target: SshTarget, output: string, wasOpen = false): Effect.Effect<never, RunnerFailure> {
  const refusal = wasOpen ? null : refusalOf(output);
  return Effect.fail(new RunnerFailure({ cause: new SshProblem(sshProblem(target, output), refusal) }));
}

export function refusesHostKey(refusal: SshRefusal | null): refusal is "hostKey" | "changedHostKey" {
  return refusal === "hostKey" || refusal === "changedHostKey";
}

export function refusalIn({ cause }: RunnerFailure): SshRefusal | null {
  return cause instanceof SshProblem ? cause.refusal : null;
}

export function sshFailed(problem: string): Effect.Effect<never, RunnerFailure> {
  return Effect.fail(new RunnerFailure({ cause: new Error(problem) }));
}

function endOf(text: string): string {
  return text.length > OUTPUT_KEPT ? text.slice(-OUTPUT_KEPT) : text;
}

export function endSsh(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), STOP_GRACE_MS);
  timer.unref();
  child.once("exit", () => clearTimeout(timer));
}

interface SshCommand {
  readonly launch: SshLaunch;
  readonly target: SshTarget;
  readonly command: readonly string[];
  readonly input: string;
  readonly timeoutMs?: number;
  readonly onLine?: (line: string) => void;
}

interface SshResult {
  readonly code: number | null;
  readonly output: string;
  readonly errors: string;
}

export function runSsh({ launch, target, command, input, timeoutMs, onLine }: SshCommand) {
  return Effect.callback<SshResult, RunnerFailure>((resume) => {
    const child = launch(sshArguments(target, ["ClearAllForwardings=yes"], command));
    let output = "";
    let errors = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      output = endOf(output + chunk);
      const line = chunk.trim().split("\n").at(-1)?.trim();
      if (line) onLine?.(line);
    });
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      errors = endOf(errors + chunk);
    });
    child.stdin?.on("error", () => undefined);
    child.once("error", () => resume(sshFailed(sourceText("error.runner.sshMissing"))));
    child.once("close", (code) => resume(Effect.succeed({ code, output, errors })));
    child.stdin?.end(input);
    return Effect.sync(() => endSsh(child));
  }).pipe(
    Effect.timeoutOrElse({
      duration: timeoutMs ?? COMMAND_TIMEOUT_MS,
      orElse: () => sshFailed(sourceText("error.runner.sshUnreachable", { address: sshAddress(target) })),
    }),
  );
}
