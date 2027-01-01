import {
  type ChatRunner,
  RUNNER_SSH_STAGES,
  type RunnerLook,
  type RunnerSshAdded,
  type RunnerSshHost,
  type RunnerSshProgress,
  type RunnerSshRoute,
  type RunnerSummary,
} from "@openbot/contracts/ipc";
import { isBoolean, isDynamicRecord, isOneOf, isString } from "@openbot/contracts/runtime-values";
import {
  decodeChatRunner as decodeKnownChatRunner,
  decodeRunnerList,
  decodeRunnerLooks,
} from "@openbot/contracts/team-protocol/runner-choices-v1";

function invalid(): never {
  throw new Error("Invalid runner response.");
}

function textOrNull(value: unknown): string | null {
  return value === null || isString(value) ? value : invalid();
}

export function decodeRunnerSummaries(value: unknown): RunnerSummary[] {
  return decodeRunnerList({ runners: value }).runners;
}

export function decodeChatRunner(value: unknown): ChatRunner | null {
  return value === null ? null : decodeKnownChatRunner(value);
}

export function decodeRunnerLookList(value: unknown): RunnerLook[] {
  return decodeRunnerLooks({ looks: value }).looks;
}

function decodeRunnerSshRoute(value: unknown): RunnerSshRoute {
  if (
    !isDynamicRecord(value) ||
    !isString(value.serverId) ||
    !isString(value.address) ||
    !isBoolean(value.connected) ||
    !isBoolean(value.refused)
  )
    return invalid();
  const { serverId, address, connected, refused } = value;
  return { serverId, address, connected, problem: textOrNull(value.problem), refused };
}

export function decodeRunnerSshHosts(value: unknown): RunnerSshHost[] {
  if (!Array.isArray(value)) return invalid();
  return value.map((host: unknown) =>
    isDynamicRecord(host) && isString(host.name) ? { name: host.name, detail: textOrNull(host.detail) } : invalid(),
  );
}

export function decodeRunnerSshRoutes(value: unknown): RunnerSshRoute[] {
  return Array.isArray(value) ? value.map(decodeRunnerSshRoute) : invalid();
}

export function decodeRunnerSshAdded(value: unknown): RunnerSshAdded {
  if (!isDynamicRecord(value)) return invalid();
  if (value.state === "notInstalled" || value.state === "signedOut") return { state: value.state };
  if (value.state === "unknownHost" && isString(value.fingerprint) && isBoolean(value.changed))
    return { state: "unknownHost", fingerprint: value.fingerprint, changed: value.changed };
  return value.state === "added" && isString(value.serverId) ? { state: "added", serverId: value.serverId } : invalid();
}

export function decodeRunnerSshProgress(value: unknown): RunnerSshProgress {
  if (!isDynamicRecord(value) || !isOneOf(RUNNER_SSH_STAGES, value.stage)) return invalid();
  return { stage: value.stage, detail: textOrNull(value.detail) };
}
