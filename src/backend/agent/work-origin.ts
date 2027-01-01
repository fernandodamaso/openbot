import type { ChannelMessage, ChannelTask, RoutineRunSource, WorkflowRunSource } from "@openbot/contracts/ipc";
import { channelTaskLineage, requestPerson } from "../channel-management";
import { channelHandoffSenderAgentId, channelHandoffSenderTurnId } from "../channel-service";
import type { TurnWork } from "../mailbox-store";
import type { WorkflowRunStarter } from "../workflows/workflow-run-starter";
import { isMcpTaskSender } from "./mcp-task-access";

export type WorkOrigin = "inside" | "outside" | "unknown";

export interface StartedRoutineRun {
  source?: RoutineRunSource | undefined;
  outsideWork?: boolean;
}

interface TracedChannelTask {
  task: ChannelTask;
  tasks: readonly ChannelTask[];
}

export interface StartedWorkflowRun {
  source: WorkflowRunSource;
  starter: WorkflowRunStarter | null;
  outsideWork: boolean;
}

export interface WorkOriginSources {
  turnWork(agentId: string, turnId: string): readonly (TurnWork | null)[];
  deliveryWork(deliveryIds: readonly string[]): readonly (TurnWork | null)[];
  routineRun(runId: string): StartedRoutineRun | null;
  workflowRun(runId: string): StartedWorkflowRun | null;
  channelTask(deliveryId: string): TracedChannelTask | null;
  channelAnswerTask(taskId: string): TracedChannelTask | null;
  channelMessage(channelId: string, messageId: string): ChannelMessage | null;
  channelRoutineRun(requestMessageId: string): StartedRoutineRun | null;
}

function routineRunOrigin(run: StartedRoutineRun): WorkOrigin {
  if (run.outsideWork) return "outside";
  return run.source === undefined || run.source === "test" ? "inside" : "outside";
}

class WorkTrace {
  readonly #sources: WorkOriginSources;
  readonly #seen = new Set<string>();
  readonly #found = new Set<WorkOrigin>();

  constructor(sources: WorkOriginSources) {
    this.#sources = sources;
  }

  result(): WorkOrigin {
    if (this.#found.has("outside")) return "outside";
    return this.#found.has("unknown") || this.#found.size === 0 ? "unknown" : "inside";
  }

  works(works: readonly (TurnWork | null)[]): this {
    if (works.length === 0) this.#found.add("unknown");
    for (const work of works) {
      if (work) this.#work(work);
      else this.#found.add("unknown");
    }
    return this;
  }

  turn(agentId: string, turnId: string | null): void {
    if (turnId === null) {
      this.#found.add("unknown");
      return;
    }
    const key = `${agentId}:${turnId}`;
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    this.works(this.#sources.turnWork(agentId, turnId));
  }

  #work(work: TurnWork): void {
    if (work.outside) this.#found.add("outside");
    else if (work.startedItself) this.#found.add("unknown");
    else if (work.channelId !== null) this.#channelWork(this.#sources.channelTask(work.deliveryId));
    else if (work.channelAnswerTaskId !== null)
      this.#channelWork(this.#sources.channelAnswerTask(work.channelAnswerTaskId));
    else if (work.sender.kind === "agent") this.turn(work.sender.agentId, work.sourceTurnId);
    else if (work.sender.kind === "routine") this.#run(work.sender.runId);
    else {
      this.#person(work.senderMemberId);
      if (work.continuesTurnId !== null) this.turn(work.agentId, work.continuesTurnId);
    }
  }

  #person(memberId: string | null): void {
    this.#found.add(memberId !== null && isMcpTaskSender(memberId) ? "outside" : "inside");
  }

  #run(runId: string): void {
    const run = this.#sources.routineRun(runId);
    if (run) {
      this.#found.add(routineRunOrigin(run));
      return;
    }
    const workflow = this.#sources.workflowRun(runId);
    if (!workflow) this.#found.add("unknown");
    else if (workflow.outsideWork) this.#found.add("outside");
    else if (workflow.starter) this.turn(workflow.starter.agentId, workflow.starter.turnId);
    else this.#found.add(workflow.source === "manual" || workflow.source === "schedule" ? "inside" : "outside");
  }

  #channelWork(found: TracedChannelTask | null): void {
    if (!found) {
      this.#found.add("unknown");
      return;
    }
    for (const task of channelTaskLineage(found.task, found.tasks)) {
      this.#channelRequest(this.#sources.channelMessage(task.channelId, task.requestMessageId));
      for (const messageId of task.sourceMessageIds) {
        const message = this.#sources.channelMessage(task.channelId, messageId);
        if (!message || message.author.kind === "member") this.#channelRequest(message);
      }
    }
  }

  #channelRequest(request: ChannelMessage | null): void {
    if (!request) {
      this.#found.add("unknown");
      return;
    }
    const key = `channel:${request.id}`;
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    const senderAgentId = channelHandoffSenderAgentId(request);
    if (senderAgentId) {
      this.turn(senderAgentId, channelHandoffSenderTurnId(request));
      return;
    }
    const person = requestPerson(request);
    if (person) {
      this.#person(person.id);
      return;
    }
    const run = this.#sources.channelRoutineRun(request.id);
    this.#found.add(run ? routineRunOrigin(run) : "unknown");
  }
}

export function turnWorkOrigin(sources: WorkOriginSources, agentId: string, turnId: string): WorkOrigin {
  const trace = new WorkTrace(sources);
  trace.turn(agentId, turnId);
  return trace.result();
}

export function deliveriesWorkOrigin(sources: WorkOriginSources, deliveryIds: readonly string[]): WorkOrigin {
  return new WorkTrace(sources).works(sources.deliveryWork(deliveryIds)).result();
}
