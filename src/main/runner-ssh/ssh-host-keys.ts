import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRunnerHostKey, RUNNER_LIMITS } from "@openbot/contracts/team-protocol/runner-v1";
import { Effect } from "effect";
import { type RunnerFailure, runnerIO } from "../../backend/runners/runner-failure";
import type { SshLaunch } from "./ssh-command";

const HOST_ALIAS = "openbot-runner";
const HOST_KEY_FILE = /^ssh_host_[a-z0-9]+_key\.pub$/u;

function hostKeyFolder(): string {
  return process.platform === "win32" ? join(process.env.ProgramData ?? "C:\\ProgramData", "ssh") : "/etc/ssh";
}

function keyOf(line: string): string {
  return line.trim().split(/\s+/u).slice(0, 2).join(" ");
}

export async function readHostKeys(folder = hostKeyFolder()): Promise<string[]> {
  const names = (await readdir(folder).catch(() => [])).filter((name) => HOST_KEY_FILE.test(name));
  const keys = await Promise.all(names.map((name) => readFile(join(folder, name), "utf8").then(keyOf, () => "")));
  return keys.filter(isRunnerHostKey).slice(0, RUNNER_LIMITS.hostKeys);
}

export function hostKeyFingerprint(key: string): string {
  const [, body = ""] = key.split(" ");
  const digest = createHash("sha256").update(Buffer.from(body, "base64")).digest("base64");
  return `SHA256:${digest.replace(/=+$/u, "")}`;
}

function withKnownHosts(launch: SshLaunch, file: string, unknownHosts: "yes" | "accept-new"): SshLaunch {
  const options = [
    `UserKnownHostsFile="${file.replaceAll("%", "%%")}"`,
    `HostKeyAlias=${HOST_ALIAS}`,
    `StrictHostKeyChecking=${unknownHosts}`,
    "HashKnownHosts=no",
    "UpdateHostKeys=no",
    "CheckHostIP=no",
  ];
  return (args) => launch([...options.flatMap((option) => ["-o", option]), ...args]);
}

export class SshHostKeys {
  readonly #folder: string;
  readonly #launch: SshLaunch;

  constructor(folder: string, launch: SshLaunch) {
    this.#folder = folder;
    this.#launch = launch;
  }

  only(keys: readonly string[]): Effect.Effect<SshLaunch, RunnerFailure> {
    const text = keys.map((key) => `${HOST_ALIAS} ${key}\n`).join("");
    const file = join(this.#folder, createHash("sha256").update(text).digest("hex").slice(0, 32));
    return runnerIO(async () => {
      await mkdir(this.#folder, { recursive: true, mode: 0o700 });
      await writeFile(file, text, { mode: 0o600 });
      return withKnownHosts(this.#launch, file, "yes");
    });
  }

  seenBy<Answer>(
    use: (launch: SshLaunch) => Effect.Effect<Answer, RunnerFailure>,
  ): Effect.Effect<{ answer: Answer; key: string | null }, RunnerFailure> {
    const file = join(this.#folder, `new-${randomUUID()}`);
    return Effect.gen({ self: this }, function* () {
      yield* runnerIO(() => mkdir(this.#folder, { recursive: true, mode: 0o700 }));
      const answer = yield* use(withKnownHosts(this.#launch, file, "accept-new"));
      const seen = yield* runnerIO(() => readFile(file, "utf8")).pipe(Effect.orElseSucceed(() => ""));
      const key = keyOf(seen.replace(HOST_ALIAS, ""));
      return { answer, key: isRunnerHostKey(key) ? key : null };
    }).pipe(Effect.ensuring(runnerIO(() => rm(file, { force: true })).pipe(Effect.ignore)));
  }
}
