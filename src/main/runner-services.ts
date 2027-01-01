import { INSTALL_SERVER_SCRIPT_URL } from "@openbot/contracts/hosted-servers";
import type {
  ChatRunner,
  ChooseRunnerInput,
  RunnerChat,
  RunnerLook,
  SaveRunnerLookInput,
  ServerSummary,
} from "@openbot/contracts/ipc";
import { RUNNER_CAPABILITY } from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { AgentService } from "../backend/agent-service";
import { runCauseEffect } from "../backend/effect-boundary";
import {
  RunnerAnswerInvalid,
  RunnerClosed,
  RunnerFailure,
  RunnerProcessGone,
  RunnerRefused,
  toRunnerFailure,
} from "../backend/runners/runner-failure";
import type { RunnerComputer, RunnerComputers, RunnerService } from "../backend/runners/runner-service";
import { RemoteAnswerInvalid, RemoteProtocolError, RemoteRequestError } from "./remote-server-errors";
import type { RemoteServerManager } from "./remote-server-manager";
import type { RunnerSsh, RunnerSshOptions } from "./runner-ssh/runner-ssh";
import type { TeamApiRunnerChoices } from "./team-api/route-runner-choices";

function mayRun(server: ServerSummary): boolean {
  return server.kind === "remote" && server.role === "owner" && server.thisComputer !== true && server.hidden !== true;
}

const INSTALL_SCRIPT_MS = 30_000;
const SSH_REQUEST_MS = 30_000;
const REFUSED_STATUS: ReadonlySet<number> = new Set([400, 403, 404, 409]);

function serverFailure(cause: unknown, mayRecover: boolean): RunnerFailure {
  if (cause instanceof RemoteAnswerInvalid) return invalidAnswer(cause);
  if (!mayRecover && cause instanceof RemoteProtocolError && cause.code !== "server_safe_mode")
    return new RunnerFailure({ cause: new RunnerAnswerInvalid(cause.message, { cause }) });
  const refused = cause instanceof RemoteRequestError ? refusedWith(cause.status, cause.message) : null;
  return new RunnerFailure({ cause: refused ?? cause });
}

function invalidAnswer(cause: unknown): RunnerFailure {
  return new RunnerFailure({ cause: new RunnerAnswerInvalid(sourceText("error.remote.unsafeData"), { cause }) });
}

export function refusedWith(status: number | null, message: string): RunnerRefused | null {
  if (status === null || !REFUSED_STATUS.has(status)) return null;
  if (status === 404) return new RunnerProcessGone(message);
  return status === 400 ? new RunnerRefused(message) : new RunnerClosed(message);
}

type RunnerServers = Pick<RemoteServerManager, "connectionPath" | "list" | "request" | "supportsCapability">;

interface RunnerRoutes {
  readonly servers: () => RunnerServers | null;
  readonly ssh: () => Pick<RunnerSsh, "isUp" | "list" | "tunnel"> | null;
  readonly onChanged: (listener: () => void) => () => void;
}

export function runnerComputers({ servers, ssh, onChanged }: RunnerRoutes): RunnerComputers {
  const isOnline = (runnerId: string) =>
    servers()
      ?.list()
      .some(({ id, state }) => id === runnerId && state === "online") === true;
  const waitsForSsh = (runnerId: string) =>
    !isOnline(runnerId) &&
    ssh()
      ?.list()
      .some(({ serverId }) => serverId === runnerId) === true;
  const overServer = <Answer>(
    runnerId: string,
    path: string,
    body: unknown,
    decode: (value: unknown) => Answer,
    timeoutMs?: number,
  ): Effect.Effect<Answer, RunnerFailure> => {
    const manager = servers();
    if (!manager) return Effect.fail(new RunnerFailure({ cause: new Error("The servers are not ready.") }));
    const mayRecover = waitsForSsh(runnerId);
    return manager
      .request(runnerId, path, decode, { method: "POST", body, ...(timeoutMs === undefined ? {} : { timeoutMs }) })
      .pipe(Effect.mapError(({ cause }) => serverFailure(cause, mayRecover)));
  };
  return {
    ready: () => servers() !== null,
    onChanged,
    list: () =>
      (servers()?.list() ?? []).filter(mayRun).map((server): RunnerComputer => {
        const online = server.state === "online";
        const overSsh = ssh()?.isUp(server.id) === true;
        return {
          id: server.id,
          name: server.name,
          connection: overSsh ? "ssh" : online ? (servers()?.connectionPath(server.id) ?? null) : null,
          online: online || overSsh,
          supported: overSsh || !online || servers()?.supportsCapability(server.id, RUNNER_CAPABILITY) === true,
        };
      }),
    request: (runnerId, path, body, decode, timeoutMs = SSH_REQUEST_MS) =>
      Effect.suspend(() => {
        const tunnel = ssh()?.tunnel(runnerId) ?? null;
        if (!tunnel) return overServer(runnerId, path, body, decode, timeoutMs);
        return tunnel.request(path, JSON.stringify(body), timeoutMs).pipe(
          Effect.flatMap((answer) => Effect.try({ try: () => decode(JSON.parse(answer)), catch: invalidAnswer })),
          Effect.catchTag("SshRequestFailed", (failed) => {
            const refused = refusedWith(failed.status, failed.message);
            if (refused) return Effect.fail(new RunnerFailure({ cause: refused }));
            return isOnline(runnerId)
              ? overServer(runnerId, path, body, decode, timeoutMs)
              : Effect.fail(new RunnerFailure({ cause: failed }));
          }),
        );
      }),
  };
}

export function runnerSshServers(
  servers: () => (RunnerServers & Pick<RemoteServerManager, "requestDirectoryRefresh">) | null,
): Pick<RunnerSshOptions, "refreshServers" | "request" | "servers"> {
  return {
    servers: () =>
      (servers()?.list() ?? []).filter(mayRun).map(({ id, state }) => ({
        id,
        online: state === "online",
        supported: servers()?.supportsCapability(id, RUNNER_CAPABILITY) === true,
      })),
    request: (serverId, path, body, decode) => {
      const manager = servers();
      if (!manager) return Effect.fail(new RunnerFailure({ cause: new Error("The servers are not ready.") }));
      return manager.request(serverId, path, decode, { method: "POST", body }).pipe(toRunnerFailure);
    },
    refreshServers: () => servers()?.requestDirectoryRefresh(),
  };
}

export const runnerInstallScript = Effect.tryPromise({
  try: async (signal) => {
    const response = await fetch(INSTALL_SERVER_SCRIPT_URL, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(INSTALL_SCRIPT_MS)]),
    });
    if (!response.ok) throw new Error(`The download failed with status ${response.status}.`);
    return await response.text();
  },
  catch: (cause) => new RunnerFailure({ cause: new Error(sourceText("error.runner.installScript"), { cause }) }),
});

interface RunnerChoicesOptions {
  runners: RunnerService;
  agents: Pick<AgentService, "chooseRunner" | "runnerThreadId" | "awaitsRunner">;
}

export interface RunnerChoices extends TeamApiRunnerChoices {
  saveLook(look: SaveRunnerLookInput): Promise<RunnerLook[]>;
  add(runnerId: string): Promise<void>;
  remove(runnerId: string): Promise<void>;
  release(runnerId: string): Promise<void>;
}

export function createRunnerChoices({ runners, agents }: RunnerChoicesOptions): RunnerChoices {
  const read = ({ agentId, taskId }: RunnerChat): ChatRunner => {
    const threadId = agents.runnerThreadId(agentId, taskId);
    const runnerId = runners.store.runnerFor(agentId, threadId);
    const sync = runnerId === null ? null : runners.syncOf(agentId, runnerId);
    const waits = runnerId !== null && (runners.linkLost(runnerId) || agents.awaitsRunner(agentId, taskId));
    const name = runnerId === null ? null : runners.name(runnerId);
    return {
      agentRunnerId: runners.store.agentRunner(agentId),
      runnerId,
      runnerName: name,
      homeName: runners.homeName(),
      sync: sync?.progress ?? null,
      problem: waits ? sourceText("error.runner.linkLost", { name: name ?? "" }) : (sync?.problem ?? null),
    };
  };
  return {
    list: async () =>
      (await Effect.runPromise(runners.states())).map(({ providers, ...state }) => ({
        ...state,
        providers: [...providers],
      })),
    read,
    choose: async (input: ChooseRunnerInput) => {
      await runCauseEffect(agents.chooseRunner(input));
      return read(input);
    },
    looks: () => runners.looks(),
    add: (runnerId) => runCauseEffect(runners.add(runnerId)),
    release: (runnerId) => runCauseEffect(runners.use(runnerId, false).pipe(Effect.ignore)),
    remove: (runnerId) => runCauseEffect(runners.remove(runnerId)),
    saveLook: async (look) => {
      await runCauseEffect(runners.store.setLook(look));
      return runners.looks();
    },
  };
}
