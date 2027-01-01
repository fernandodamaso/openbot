import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { redactText } from "@openbot/logging";
import { Effect, Exit, Scope } from "effect";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import { MailboxSync } from "../src/backend/agent/mailbox-sync";
import {
  type RoutineHooks,
  RoutineScheduler,
  type RoutineSchedulerOptions,
} from "../src/backend/agent/routine-scheduler";
import { AgentRoutineStore } from "../src/backend/agent-routine-store";
import { AgentStore } from "../src/backend/agent-store";
import { AgentWaitStore } from "../src/backend/agent-waits/agent-wait-store";
import { AgentWaits } from "../src/backend/agent-waits/agent-waits";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { RoutineTimer } from "../src/backend/routine-timer";
import { routineTestThreads } from "./routine-test-threads";

type Services = Pick<RoutineSchedulerOptions, "store" | "mailbox" | "conversation">;
type TestHooks = Partial<
  Pick<
    RoutineHooks,
    | "emit"
    | "emitError"
    | "redactMcp"
    | "excludedAgents"
    | "usageLimited"
    | "routineThread"
    | "forkRun"
    | "runCheckScript"
    | "routineRunsOn"
    | "signInFailed"
    | "endNoticeShown"
  >
>;

export function startTestScheduler(
  services: Services,
  options: TestHooks = {},
  folderRetryDelaysMs?: readonly number[],
) {
  const { store, mailbox } = services;
  const idle = () => false;
  const ignore = () => {};
  const waitOptions = {
    hasRoutine: () => true,
    ownsRoutine: () => true,
    isSideThread: idle,
    wokenWaitClosed: () => null,
    requireKnownAgent: ignore,
    emit: ignore,
  };
  const waits = new AgentWaits({
    mailbox,
    hooks: waitOptions,
    store: new AgentWaitStore({ database: store.database }),
  });
  const hooks: RoutineHooks = {
    listAgents: () => store.list(),
    excludedAgents: () => new Set(),
    redactMcp: redactText,
    awaitsRecovery: idle,
    continuedRunEnded: ignore,
    hasOwnModel: idle,
    waitsForBackup: idle,
    archiveFinishedRoutine: ignore,
    endNoticeShown: () => Effect.void,
    usageLimited: idle,
    emit: ignore,
    emitQueue: ignore,
    emitError: ignore,
    syncMailboxMessages: ignore,
    queueHold: () => null,
    scheduleDrain: ignore,
    endStarts: () => undefined,
    releaseStarts: () => undefined,
    interrupt: () => Effect.void,
    waitThread: () => null,
    reportThreadHasRoom: () => true,
    openReportThread: () => true,
    routineThread: () => null,
    routineDeleted: () => Effect.void,
    runCheckScript: (_run, checkScript) => Effect.succeed({ kind: "wake", scriptName: checkScript }),
    forkRun(work) {
      Effect.runFork(work);
    },
    ...options,
  };
  const timer = new RoutineTimer(() => [], idle, hooks.emitError);
  const scheduler = new RoutineScheduler({
    ...services,
    waits,
    timer,
    hooks,
    timezone: () => "UTC",
    folderRetryDelaysMs,
  });
  return { scheduler, timer };
}

export function startTestMailboxSync(services: Services) {
  const { store, mailbox, conversation } = services;
  const { scheduler, timer } = startTestScheduler(services);
  const scope = Scope.makeUnsafe();
  const sync = new MailboxSync({
    database: store.database,
    mailbox,
    conversation,
    routines: scheduler,
    scope: () => scope,
    hooks: {
      emit: () => {},
      emitError: () => {},
      queueHold: () => null,
      channelRequests: () => [],
      threadRequestsChanged: () => {},
      agentExists: () => true,
    },
  });
  const stop = async () => {
    timer.dispose();
    conversation.dispose();
    await Effect.runPromise(Scope.close(scope, Exit.void));
  };
  return { sync, stop };
}

const defaultProfile = {
  name: "Schedule fixture",
  description: "Synthetic schedule fixture",
  avatarSeed: "routine-due",
};

interface ProfileOptions {
  profile?: typeof defaultProfile;
  hooks?: Pick<TestHooks, "emit" | "redactMcp" | "runCheckScript" | "routineRunsOn" | "signInFailed">;
  folderRetryDelaysMs?: readonly number[];
}

export async function openFixture(root: string, options: ProfileOptions = {}) {
  const state = join(root, "state");
  const database = new OpenBotDatabase(state);
  const errors: string[] = [];
  const limited = new Set<string>();
  let runtime: ConversationRuntime | undefined;
  let clock: RoutineTimer | undefined;
  function close() {
    try {
      clock?.dispose();
      runtime?.dispose();
    } finally {
      database.close();
    }
  }
  try {
    const store = new AgentStore(state, join(root, "home"), database);
    const mailbox = new MailboxStore(state, store.sharedRoot, database);
    await runCauseEffect(store.initialize());
    await runCauseEffect(mailbox.initialize());
    const profile = options.profile ?? defaultProfile;
    const existing = store.list().at(0);
    const agent = existing ?? (await runCauseEffect(store.createAgent({ ...profile, avatarHue: null })));
    const conversation = new ConversationRuntime(
      store,
      () => {},
      () => store.list(),
    );
    runtime = conversation;
    const { scheduler, timer } = startTestScheduler(
      { store, mailbox, conversation },
      {
        emitError: (code) => errors.push(code),
        routineThread: routineTestThreads(store, mailbox, conversation),
        usageLimited: (agentId) => limited.has(agentId),
        ...options.hooks,
      },
      options.folderRetryDelaysMs,
    );
    clock = timer;
    return {
      close,
      scheduler,
      agentId: agent.id,
      errors,
      database,
      mailbox,
      store,
      limited,
      runs: new AgentRoutineStore(database),
      conversation,
    };
  } catch (failure) {
    close();
    throw failure;
  }
}

export function fixtureText(text: string, paths: Iterable<string>) {
  let safe = redactText(text);
  for (const path of [...paths, resolve(import.meta.dirname, ".."), homedir()]) {
    const escaped = JSON.stringify(path).slice(1, -1);
    safe = safe.replaceAll(path, "[private-root]").replaceAll(escaped, "[private-root]");
  }
  return safe;
}
