import {
  decodeChatRunner,
  decodeChatRunnerReply,
  decodeRunnerList,
  decodeRunnerLooks,
  RUNNER_CHOICES_ROUTES,
} from "@openbot/contracts/team-protocol/runner-choices-v1";
import type { TeamApiRequest } from "@openbot/team-client/team-api-requests";
import type { ChatRunnerCalls } from "../conversation/chat-runner";

export function webRunnerCalls(request: () => TeamApiRequest): ChatRunnerCalls {
  const listeners = new Set<() => void>();
  return {
    list: async () => (await request()("POST", RUNNER_CHOICES_ROUTES.list, decodeRunnerList, {})).runners,
    readChat: async (chat) =>
      (await request()("POST", RUNNER_CHOICES_ROUTES.read, decodeChatRunnerReply, { ...chat })).chat,
    choose: async (input) => {
      const chosen = await request()("POST", RUNNER_CHOICES_ROUTES.choose, decodeChatRunner, { ...input });
      for (const listener of listeners) listener();
      return chosen;
    },
    looks: async () => (await request()("POST", RUNNER_CHOICES_ROUTES.looks, decodeRunnerLooks, {})).looks,
    onChanged: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
