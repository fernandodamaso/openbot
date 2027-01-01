import { isOneOf } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { RunnerFailure } from "../../backend/runners/runner-failure";
import { runSsh, type SshLaunch, type SshTarget, sshAddress, sshFailed, sshStopped } from "./ssh-command";

const INSTALL_TIMEOUT_MS = 25 * 60_000;
const SSH_ERROR_CODE = 255;
const DETAIL_SHOWN = 400;
const CLAIM = /^[A-Za-z0-9_-]{16,512}$/u;
const SERVER_NAME = /[^\p{L}\p{N} ._-]/gu;
const PROBE_MARK = "openbot-probe";

const PROBE = `
if [ "$(uname -s 2>/dev/null)" = Linux ] && [ -d /run/systemd/system ]; then system=linux; else system=other; fi
if [ "$(id -u)" -eq 0 ]; then admin=root; elif sudo -n true 2>/dev/null; then admin=sudo; else admin=none; fi
if [ -x /usr/local/bin/openbot ] || [ -d /Applications/OpenBot.app ] || [ -d "$HOME/Applications/OpenBot.app" ]; then openbot=installed; else openbot=none; fi
signed=no
if [ $admin = none ]; then signed=unknown; fi
if [ -x /usr/local/bin/openbot ]; then
  case $admin in root) status=$(/usr/local/bin/openbot status 2>/dev/null) ;; sudo) status=$(sudo -n /usr/local/bin/openbot status 2>/dev/null) ;; *) status= ;; esac
  case $status in *"Account: "*@*) signed=yes ;; esac
fi
echo "${PROBE_MARK} $system $admin $openbot $signed"
`;

export interface SshComputer {
  readonly system: "linux" | "other";
  readonly admin: "root" | "sudo" | "none";
  readonly installed: boolean;
  readonly signedIn: boolean | null;
}

export const probeComputer = Effect.fn("RunnerSsh.probe")(function* (launch: SshLaunch, target: SshTarget) {
  const { code, output, errors } = yield* runSsh({ launch, target, command: ["sh", "-s"], input: PROBE });
  const found = output
    .split("\n")
    .find((line) => line.startsWith(PROBE_MARK))
    ?.trim()
    .split(" ");
  if (!found && code !== null && code !== SSH_ERROR_CODE)
    return { system: "other", admin: "none", installed: false, signedIn: null } satisfies SshComputer;
  const [, system, admin, openbot, signed] = found ?? [];
  if (!isOneOf(["linux", "other"] as const, system) || !isOneOf(["root", "sudo", "none"] as const, admin))
    return yield* sshStopped(target, errors);
  return {
    system,
    admin,
    installed: openbot === "installed",
    signedIn: signed === "unknown" ? null : signed === "yes",
  } satisfies SshComputer;
});

interface SshInstall {
  readonly launch: SshLaunch;
  readonly target: SshTarget;
  readonly computer: SshComputer;
  readonly claim: Effect.Effect<string, RunnerFailure>;
  readonly script: Effect.Effect<string, RunnerFailure>;
  readonly name: string;
  readonly onLine: (line: string) => void;
}

export const installOpenBot = Effect.fn("RunnerSsh.install")(function* (install: SshInstall) {
  const { launch, target, computer, onLine } = install;
  const address = sshAddress(target);
  if (computer.system !== "linux") return yield* sshFailed(sourceText("error.runner.sshSystem", { address }));
  if (computer.admin === "none") return yield* sshFailed(sourceText("error.runner.sshSudo", { address }));
  const script = yield* install.script;
  const claim = yield* install.claim;
  if (!CLAIM.test(claim)) return yield* sshFailed(sourceText("error.auth.invalidServerClaim"));
  const name = install.name.replaceAll(SERVER_NAME, "").trim().slice(0, 60) || "OpenBot";
  const shell = computer.admin === "root" ? ["bash"] : ["sudo", "-n", "bash"];
  const { code, output, errors } = yield* runSsh({
    launch,
    target,
    command: [...shell, "-s", "--", "--name", `'${name}'`],
    input: `OPENBOT_CLAIM=${claim}\n${script}`,
    timeoutMs: INSTALL_TIMEOUT_MS,
    onLine,
  });
  if (code === 0) return;
  if (code === SSH_ERROR_CODE) return yield* sshStopped(target, errors);
  const detail = `${errors.trim() || output.trim()}`.split("\n").at(-1)?.replaceAll(claim, "").slice(0, DETAIL_SHOWN);
  return yield* sshFailed(sourceText("error.runner.sshInstall", { address, detail: detail ?? "" }));
});
