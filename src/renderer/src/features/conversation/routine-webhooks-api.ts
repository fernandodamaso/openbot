import { LOCAL_SERVER_ID, type ServerSummary } from "@openbot/contracts/ipc";
import type {
  AgentWebhookSecret,
  EventActivity,
  EventRoutine,
  EventRoutineRef,
  EventRoutineRun,
  EventStatus,
  ListEventActivityInput,
  ListEventRoutineRunsInput,
  ListEventRoutinesInput,
  NotionWebhookVerificationState,
  SaveEventRoutineInput,
  SaveEventRoutineResult,
  SetWebhookSecretInput,
  VerifyNotionWebhookInput,
  WebhookDomainSettings,
  WebhookSecret,
  WebhookTestResult,
} from "@openbot/contracts/ipc-events";
import { runTeamRequest } from "@openbot/team-client";
import {
  deleteEventRoutine,
  getEventStatus,
  getWebhookDomain,
  giveEventRoutineSecretToAgent,
  listEventActivity,
  listEventRoutineRuns,
  listEventRoutines,
  rotateEventRoutineSecret,
  saveEventRoutine,
  sendEventRoutineTestEvent,
  setEventRoutineSecret,
  setWebhookDomain,
  testEventRoutine,
  verifyNotionEventRoutineWebhook,
} from "@openbot/team-client/team-admin-requests";
import type { TeamApiRequest } from "@openbot/team-client/team-api-requests";
import {
  remoteRoutineRecovery,
  serverCanAdminister,
  serverGivesWebhookSecretToAgent,
  serverSendsWebhookTests,
  serverSetsWebhookDomain,
  serverSetsWebhookSenderSecret,
} from "../servers/server-capabilities";
import type { ConversationRuntime } from "./conversation-runtime";

export interface RoutineWebhooksApi {
  getStatus: () => Promise<EventStatus>;
  rotateSecret: (input: EventRoutineRef) => Promise<WebhookSecret>;
  listActivity: (input: ListEventActivityInput) => Promise<EventActivity[]>;
  readonly sendTestEvent?: ((input: EventRoutineRef) => Promise<WebhookTestResult>) | undefined;
  readonly setSecret?: ((input: SetWebhookSecretInput) => Promise<void>) | undefined;
  readonly verifyNotionWebhook?:
    | ((input: VerifyNotionWebhookInput) => Promise<NotionWebhookVerificationState>)
    | undefined;
  readonly giveSecretToAgent?: ((input: EventRoutineRef) => Promise<AgentWebhookSecret>) | undefined;
  readonly connectAgain?: (() => Promise<void>) | undefined;
  readonly webhookDomain?: WebhookDomainApi | undefined;
}

interface WebhookDomainApi {
  get: () => Promise<WebhookDomainSettings>;
  set: (input: WebhookDomainSettings) => Promise<WebhookDomainSettings>;
}

export interface EventRoutinesApi extends RoutineWebhooksApi {
  listRoutines: (input: ListEventRoutinesInput) => Promise<EventRoutine[]>;
  saveRoutine: (input: SaveEventRoutineInput) => Promise<SaveEventRoutineResult>;
  deleteRoutine: (input: EventRoutineRef) => Promise<void>;
  testRoutine: (input: EventRoutineRef) => Promise<void>;
  readonly listRuns?: ((input: ListEventRoutineRunsInput) => Promise<EventRoutineRun[]>) | undefined;
}

export function desktopChatEventRoutinesApi(
  server: ServerSummary | undefined,
  runtime: ConversationRuntime | undefined,
): EventRoutinesApi | undefined {
  return !runtime && serverCanAdminister(server, "events-v1")
    ? desktopEventRoutinesApi(
        server.id,
        remoteRoutineRecovery(server),
        serverSendsWebhookTests(server),
        serverSetsWebhookSenderSecret(server),
        serverGivesWebhookSecretToAgent(server),
        serverSetsWebhookDomain(server),
      )
    : undefined;
}

export function chatEventRoutinesApi(
  server: ServerSummary | undefined,
  runtime: ConversationRuntime | undefined,
): EventRoutinesApi | undefined {
  return runtime ? runtime.admin?.eventRoutines : desktopChatEventRoutinesApi(server, undefined);
}

export function desktopEventRoutinesApi(
  serverId: string,
  recovery = false,
  tests = false,
  senderSecret = false,
  agentSecret = false,
  domain = false,
): EventRoutinesApi {
  const events = window.openbot.events;
  return {
    ...(recovery ? { listRuns: (input: ListEventRoutineRunsInput) => events.listRoutineRuns(input, serverId) } : {}),
    ...(tests ? { sendTestEvent: (input: EventRoutineRef) => events.sendTestEvent(input, serverId) } : {}),
    ...(senderSecret ? { setSecret: (input: SetWebhookSecretInput) => events.setSecret(input, serverId) } : {}),
    verifyNotionWebhook: (input: VerifyNotionWebhookInput) => events.verifyNotionWebhook(input, serverId),
    ...(agentSecret
      ? { giveSecretToAgent: (input: EventRoutineRef) => events.giveSecretToAgent(input, serverId) }
      : {}),
    ...(domain
      ? {
          webhookDomain: {
            get: () => events.getWebhookDomain(serverId),
            set: (input: WebhookDomainSettings) => events.setWebhookDomain(input, serverId),
          },
        }
      : {}),
    ...(serverId === LOCAL_SERVER_ID ? { connectAgain: () => events.connectAgain() } : {}),
    getStatus: () => events.getStatus(serverId),
    listRoutines: (input) => events.listRoutines(input, serverId),
    saveRoutine: (input) => events.saveRoutine(input, serverId),
    deleteRoutine: (input) => events.deleteRoutine(input, serverId),
    testRoutine: (input) => events.testRoutine(input, serverId),
    rotateSecret: (input) => events.rotateSecret(input, serverId),
    listActivity: (input) => events.listActivity(input, serverId),
  };
}

type EventRoutinesPart =
  | "recovery"
  | "tests"
  | "senderSecret"
  | "runPlaces"
  | "once"
  | "pauseReasons"
  | "agentSecret"
  | "domain"
  | "endTimes"
  | "failureHolds"
  | "onceTimezone";

export function webEventRoutinesApi(
  request: TeamApiRequest,
  enabled: Partial<Record<EventRoutinesPart, () => boolean>> = {},
): EventRoutinesApi {
  const has = (part: EventRoutinesPart) => enabled[part]?.() ?? false;
  const listRuns = (input: ListEventRoutineRunsInput) => runTeamRequest(listEventRoutineRuns(request, input));
  const sendTestEvent = (input: EventRoutineRef) => runTeamRequest(sendEventRoutineTestEvent(request, input));
  const setSecret = (input: SetWebhookSecretInput) => runTeamRequest(setEventRoutineSecret(request, input));
  const giveSecretToAgent = (input: EventRoutineRef) => runTeamRequest(giveEventRoutineSecretToAgent(request, input));
  const webhookDomain: WebhookDomainApi = {
    get: () => runTeamRequest(getWebhookDomain(request)),
    set: (input) => runTeamRequest(setWebhookDomain(request, input)),
  };
  return {
    get listRuns() {
      return has("recovery") ? listRuns : undefined;
    },
    get sendTestEvent() {
      return has("tests") ? sendTestEvent : undefined;
    },
    get setSecret() {
      return has("senderSecret") ? setSecret : undefined;
    },
    verifyNotionWebhook: (input: VerifyNotionWebhookInput) =>
      runTeamRequest(verifyNotionEventRoutineWebhook(request, input)),
    get giveSecretToAgent() {
      return has("agentSecret") ? giveSecretToAgent : undefined;
    },
    get webhookDomain() {
      return has("domain") ? webhookDomain : undefined;
    },
    getStatus: () => runTeamRequest(getEventStatus(request)),
    listRoutines: (input) =>
      runTeamRequest(
        listEventRoutines(
          request,
          input,
          has("recovery"),
          has("runPlaces"),
          has("once"),
          has("pauseReasons"),
          has("endTimes"),
          has("failureHolds"),
        ),
      ),
    saveRoutine: (input) =>
      runTeamRequest(
        saveEventRoutine(request, input, has("recovery"), has("runPlaces"), has("once"), has("onceTimezone")),
      ),
    deleteRoutine: (input) => runTeamRequest(deleteEventRoutine(request, input)),
    testRoutine: (input) => runTeamRequest(testEventRoutine(request, input)),
    rotateSecret: (input) => runTeamRequest(rotateEventRoutineSecret(request, input)),
    listActivity: (input) => runTeamRequest(listEventActivity(request, input)),
  };
}
