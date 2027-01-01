import type { ChatRunner, ChooseRunnerInput, RunnerChat, RunnerLook, RunnerSummary } from "@openbot/contracts/ipc";
import {
  decodeChooseRunner,
  decodeRunnerChat,
  RUNNER_CHOICES_CODECS,
  RUNNER_CHOICES_ROUTES,
} from "@openbot/contracts/team-protocol/runner-choices-v1";
import { sourceText } from "@openbot/i18n/source";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, validInput } from "./request-helpers";

export interface TeamApiRunnerChoices {
  list(): Promise<RunnerSummary[]>;
  read(chat: RunnerChat): ChatRunner;
  choose(input: ChooseRunnerInput): Promise<ChatRunner>;
  looks(): RunnerLook[];
}

type RunnerChoicesContext = Pick<TeamApiRequestContext, "json" | "method" | "request" | "url"> & {
  readonly member: Pick<TeamApiRequestContext["member"], "role">;
};

export async function routeRunnerChoices(
  context: RunnerChoicesContext,
  choices: TeamApiRunnerChoices | undefined,
): Promise<RouteOutcome> {
  const { method, url, request, json, member } = context;
  if (method !== "POST" || !RUNNER_CHOICES_CODECS.has(url.pathname)) return "unmatched";
  requireOwner(member.role);
  const invalid = sourceText("error.team.requestFailed");
  const body = await readJson(request);
  if (url.pathname === RUNNER_CHOICES_ROUTES.read) {
    const chat = validInput(decodeRunnerChat, body, invalid);
    return json(200, { chat: choices?.read(chat) ?? null });
  }
  if (url.pathname === RUNNER_CHOICES_ROUTES.list) return json(200, { runners: (await choices?.list()) ?? [] });
  if (url.pathname === RUNNER_CHOICES_ROUTES.looks) return json(200, { looks: choices?.looks() ?? [] });
  if (!choices) throw new HttpError(400, sourceText("error.runner.choicesUnsupported"));
  return json(200, await choices.choose(validInput(decodeChooseRunner, body, invalid)));
}

function requireOwner(role: string): void {
  if (role !== "owner") throw new HttpError(403, sourceText("error.runner.ownerOnly"));
}
