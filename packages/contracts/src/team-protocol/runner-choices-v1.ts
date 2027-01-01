import {
  type ChatRunner,
  type ChooseRunnerInput,
  RUNNER_CONNECTIONS,
  RUNNER_ICONS,
  RUNNER_NAME_CHARACTERS,
  RUNNER_PICTURE_CHARACTERS,
  type RunnerChat,
  type RunnerConnection,
  type RunnerLook,
  type RunnerPicture,
  type RunnerSummary,
  type SaveRunnerLookInput,
} from "../ipc-runners";
import { isBoolean, isDynamicRecord, isNumber, isOneOf, isString } from "../runtime-values";
import { adminRoute, empty, type OptionalRouteCodec } from "./admin-wire";
import { RUNNER_LIMITS, RUNNER_PROVIDERS } from "./runner-v1";

export const RUNNER_CHOICES_ROUTES = {
  list: "/v1/runners/list",
  read: "/v1/runners/chat",
  choose: "/v1/runners/choose",
  looks: "/v1/runners/looks",
} as const;

const MAXIMUM_RUNNERS = 500;

function invalid(): never {
  throw new Error("Invalid runner choice.");
}

function identifier(value: unknown): string {
  return isString(value) && value.length > 0 && value.length <= RUNNER_LIMITS.id ? value : invalid();
}

function nullable<Value>(value: unknown, decode: (value: unknown) => Value): Value | null {
  return value === null ? null : decode(value);
}

function flag(value: unknown): boolean {
  return isBoolean(value) ? value : invalid();
}

function shortText(value: unknown): string {
  return isString(value) && value.length <= RUNNER_LIMITS.error ? value : invalid();
}

function count(value: unknown): number {
  return isNumber(value) && Number.isSafeInteger(value) && value >= 0 ? value : invalid();
}

function connection(value: unknown): RunnerConnection {
  return isOneOf(RUNNER_CONNECTIONS, value) ? value : invalid();
}

export function decodeRunnerSummary(value: unknown): RunnerSummary {
  if (!isDynamicRecord(value) || !Array.isArray(value.providers)) return invalid();
  return {
    id: identifier(value.id),
    name: shortText(value.name),
    added: flag(value.added),
    connection: nullable(value.connection, connection),
    online: flag(value.online),
    supported: flag(value.supported),
    enabled: flag(value.enabled),
    providers: value.providers.filter((provider) => isOneOf(RUNNER_PROVIDERS, provider)),
  };
}

export function decodeRunnerList(value: unknown): { runners: RunnerSummary[] } {
  if (!isDynamicRecord(value) || !Array.isArray(value.runners) || value.runners.length > MAXIMUM_RUNNERS)
    return invalid();
  return { runners: value.runners.map(decodeRunnerSummary) };
}

const PICTURE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/u;

function isPicture(value: unknown): value is RunnerPicture {
  return isString(value) && value.length <= RUNNER_PICTURE_CHARACTERS && PICTURE.test(value);
}

function runnerIcon(value: unknown): SaveRunnerLookInput["icon"] {
  return isOneOf(RUNNER_ICONS, value) || isPicture(value) ? value : invalid();
}

function givenName(value: unknown): string | null {
  if (!isString(value)) return invalid();
  const name = value
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, RUNNER_NAME_CHARACTERS)
    .trim();
  return name === "" ? null : name;
}

export function decodeSaveRunnerLook(value: unknown): SaveRunnerLookInput {
  if (!isDynamicRecord(value)) return invalid();
  return {
    id: identifier(value.id),
    name: nullable(value.name, givenName),
    icon: nullable(value.icon, runnerIcon),
  };
}

export function decodeRunnerLooks(value: unknown): { looks: RunnerLook[] } {
  if (!isDynamicRecord(value) || !Array.isArray(value.looks) || value.looks.length > MAXIMUM_RUNNERS + 1)
    return invalid();
  return {
    looks: value.looks.map((look: unknown) =>
      isDynamicRecord(look) ? { ...decodeSaveRunnerLook(look), originalName: shortText(look.originalName) } : invalid(),
    ),
  };
}

export function decodeRunnerChat(value: unknown): RunnerChat {
  if (!isDynamicRecord(value)) return invalid();
  return { agentId: identifier(value.agentId), taskId: nullable(value.taskId, identifier) };
}

export function decodeChooseRunner(value: unknown): ChooseRunnerInput {
  if (!isDynamicRecord(value)) return invalid();
  return { ...decodeRunnerChat(value), runnerId: nullable(value.runnerId, identifier) };
}

export function decodeChatRunner(value: unknown): ChatRunner {
  if (!isDynamicRecord(value)) return invalid();
  return {
    agentRunnerId: nullable(value.agentRunnerId, identifier),
    runnerId: nullable(value.runnerId, identifier),
    runnerName: nullable(value.runnerName, shortText),
    homeName: shortText(value.homeName),
    sync: nullable(value.sync, (sync) =>
      isDynamicRecord(sync) ? { done: count(sync.done), total: count(sync.total) } : invalid(),
    ),
    problem: nullable(value.problem, shortText),
  };
}

export function decodeChatRunnerReply(value: unknown): { chat: ChatRunner | null } {
  return isDynamicRecord(value) ? { chat: nullable(value.chat, decodeChatRunner) } : invalid();
}

export const RUNNER_CHOICES_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [RUNNER_CHOICES_ROUTES.list, adminRoute(empty, decodeRunnerList)],
  [RUNNER_CHOICES_ROUTES.read, adminRoute(decodeRunnerChat, decodeChatRunnerReply)],
  [RUNNER_CHOICES_ROUTES.choose, adminRoute(decodeChooseRunner, decodeChatRunner)],
  [RUNNER_CHOICES_ROUTES.looks, adminRoute(empty, decodeRunnerLooks)],
]);
