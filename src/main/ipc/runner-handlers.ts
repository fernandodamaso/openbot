import type { AddRunnerSshInput, ChooseRunnerInput, RunnerChat } from "@openbot/contracts/ipc";
import { isString } from "@openbot/contracts/runtime-values";
import {
  decodeChatRunner,
  decodeChatRunnerReply,
  decodeChooseRunner,
  decodeRunnerChat,
  decodeRunnerList,
  decodeRunnerLooks,
  decodeSaveRunnerLook,
  RUNNER_CHOICES_ROUTES,
} from "@openbot/contracts/team-protocol/runner-choices-v1";
import { RUNNER_CAPABILITY } from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteServerManager } from "../remote-server-manager";
import type { RunnerChoices } from "../runner-services";
import type { RunnerSsh } from "../runner-ssh/runner-ssh";
import { readSshHosts } from "../runner-ssh/ssh-hosts";
import type { TeamApiRunnerChoices } from "../team-api/route-runner-choices";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";
import { isObject } from "./validation";

export interface RunnerIpcDependencies {
  choices: RunnerChoices | null;
  ssh: Pick<RunnerSsh, "add" | "cancelAdd" | "disconnect" | "list" | "retry"> | null;
  runnerChanged: (runnerId: string) => void;
  remoteServers: Pick<RemoteServerManager, "request" | "supportsCapability">;
}

const SSH_TEXT_LIMIT = 400;

function parseSshText(value: unknown): string {
  if (!isString(value) || value.length === 0 || value.length > SSH_TEXT_LIMIT)
    throw new Error(sourceText("error.runner.sshAddress"));
  return value;
}

function parseSshAdd(value: unknown): AddRunnerSshInput {
  if (!isObject(value)) throw new Error(sourceText("error.runner.sshAddress"));
  return {
    address: parseSshText(value.address),
    install: value.install === true,
    trust: value.trust ? parseSshText(value.trust) : null,
  };
}

export function runnerIpcHandlers({
  choices,
  ssh,
  runnerChanged,
  remoteServers,
}: RunnerIpcDependencies): Pick<IpcGroupHandlers, "runners"> {
  function sshRunners() {
    if (!ssh) throw new Error(sourceText("error.runner.choicesUnsupported"));
    return ssh;
  }

  function post<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: unknown): Promise<T> {
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  }
  const serves = (serverId: string) => remoteServers.supportsCapability(serverId, RUNNER_CAPABILITY);
  return {
    runners: {
      list: scopedQueryHandler({
        local: () => choices?.list() ?? [],
        remote: async (serverId) =>
          serves(serverId) ? (await post(serverId, RUNNER_CHOICES_ROUTES.list, decodeRunnerList, {})).runners : [],
      }),
      readChat: scopedHandler<RunnerChat, Awaited<ReturnType<TeamApiRunnerChoices["choose"]>> | null>(
        decodeRunnerChat,
        {
          local: (chat) => choices?.read(chat) ?? null,
          remote: async (chat, serverId) =>
            serves(serverId)
              ? (await post(serverId, RUNNER_CHOICES_ROUTES.read, decodeChatRunnerReply, chat)).chat
              : null,
        },
      ),
      choose: scopedHandler<ChooseRunnerInput, Awaited<ReturnType<TeamApiRunnerChoices["choose"]>>>(
        decodeChooseRunner,
        {
          local: (input) => {
            if (!choices) throw new Error(sourceText("error.runner.choicesUnsupported"));
            return choices.choose(input);
          },
          remote: (input, serverId) => {
            if (!serves(serverId)) throw new Error(sourceText("error.runner.choicesUnsupported"));
            return post(serverId, RUNNER_CHOICES_ROUTES.choose, decodeChatRunner, input);
          },
        },
      ),
      looks: scopedQueryHandler({
        local: () => choices?.looks() ?? [],
        remote: async (serverId) =>
          serves(serverId) ? (await post(serverId, RUNNER_CHOICES_ROUTES.looks, decodeRunnerLooks, {})).looks : [],
      }),
      saveLook: payloadHandler(decodeSaveRunnerLook, (look) => {
        if (!choices) throw new Error(sourceText("error.runner.choicesUnsupported"));
        return choices.saveLook(look);
      }),
      add: payloadHandler(parseSshText, async (serverId) => {
        if (!choices) throw new Error(sourceText("error.runner.choicesUnsupported"));
        await choices.add(serverId);
      }),
      remove: payloadHandler(parseSshText, async (serverId) => {
        if (!choices) throw new Error(sourceText("error.runner.choicesUnsupported"));
        await choices.remove(serverId);
        await choices.release(serverId);
        if (ssh) await runCauseEffect(ssh.disconnect(serverId));
      }),
      sshHosts: handler(() => (ssh ? readSshHosts() : [])),
      sshRoutes: handler(() => ssh?.list() ?? []),
      retrySsh: payloadHandler(parseSshText, (serverId) => sshRunners().retry(serverId)),
      addOverSsh: payloadHandler(parseSshAdd, async (input) => {
        const added = await runCauseEffect(sshRunners().add(input));
        if (added.state === "added") {
          runnerChanged(added.serverId);
          await choices?.add(added.serverId);
        }
        return added;
      }),
      cancelAddOverSsh: handler(() => ssh?.cancelAdd()),
    },
  };
}
