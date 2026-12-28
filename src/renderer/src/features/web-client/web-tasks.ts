import { runTeamRequest } from "@openbot/team-client";
import {
  agentTaskControl,
  listAgentTasks,
  readAgentTask,
  sendAgentTaskMessage,
  startAgentTask,
  type TeamApiRequest,
} from "@openbot/team-client/team-api-requests";
import { Effect } from "effect";
import { isTaskEvent, type TasksSource } from "../tasks/tasks-port";
import { withoutPreviewUrls } from "./web-agent-threads";
import type { WebWorkspace } from "./web-client-context";

export function webTasksSource(
  workspace: Pick<WebWorkspace, "state" | "onHostEvent" | "onHostResync">,
  hostRequest: (serverId?: string) => TeamApiRequest,
): TasksSource {
  return {
    list: (agentId, serverId) => runTeamRequest(listAgentTasks(hostRequest(serverId), agentId)),
    read: (input, serverId) =>
      runTeamRequest(readAgentTask(hostRequest(serverId), input).pipe(Effect.map(withoutPreviewUrls))),
    start: (input, serverId) => runTeamRequest(startAgentTask(hostRequest(serverId), input)),
    send: (input, serverId) => runTeamRequest(sendAgentTaskMessage(hostRequest(serverId), input)),
    stop: (input, serverId) => runTeamRequest(agentTaskControl(hostRequest(serverId), "stop", input)),
    close: (input, serverId) => runTeamRequest(agentTaskControl(hostRequest(serverId), "close", input)),
    reopen: (input, serverId) => runTeamRequest(agentTaskControl(hostRequest(serverId), "reopen", input)),
    onEvent(serverId, apply, reload) {
      const stopEvents = workspace.onHostEvent((event) => {
        if (workspace.state.host?.hostId !== serverId) return;
        if (event.type === "agent-task-conversation") apply({ ...event, snapshot: withoutPreviewUrls(event.snapshot) });
        else if (isTaskEvent(event)) apply(event);
      });
      const stopResync = workspace.onHostResync(() => {
        if (workspace.state.host?.hostId === serverId) reload();
      });
      return () => {
        stopEvents();
        stopResync();
      };
    },
  };
}
