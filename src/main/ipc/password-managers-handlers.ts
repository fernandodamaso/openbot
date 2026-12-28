import {
  decodeHostPasswordManagerList,
  decodeHostPasswordManagerStatus,
  isPasswordManagerId,
  type PasswordManagerConnectInput,
  type PasswordManagerConnectMethod,
  type PasswordManagerId,
} from "@openbot/contracts/ipc";
import {
  PASSWORD_MANAGERS_CAPABILITY,
  PASSWORD_MANAGERS_KEY_LIMIT,
  PASSWORD_MANAGERS_PASSWORD_LIMIT,
  PASSWORD_MANAGERS_ROUTES,
} from "@openbot/contracts/team-protocol/password-managers-v1";
import { sourceText } from "@openbot/i18n/source";
import { registerSecretValue } from "@openbot/logging";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { PasswordManagersService } from "../password-managers/password-managers-service";
import type { RemoteServerManager } from "../remote-server-manager";
import { capabilityPost } from "./capability-post";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";
import { isObject, requireString } from "./validation";

export interface PasswordManagersIpcDependencies {
  passwordManagers: Pick<PasswordManagersService, "list" | "connect" | "cancel" | "disconnect" | "signInPage">;
  remoteServers: Pick<RemoteServerManager, "request" | "supportsCapability">;
  openExternal: (url: string) => Promise<void>;
}

function decodeManager(value: unknown): PasswordManagerId {
  if (!isPasswordManagerId(value)) throw new Error("Invalid password manager.");
  return value;
}

function decodeMethod(value: unknown): PasswordManagerConnectMethod {
  if (!isObject(value)) throw new Error("Invalid password manager connect method.");
  if (value.kind === "browser") return { kind: "browser" };
  if (value.kind === "key") {
    const key = requireString(value.key, "key", PASSWORD_MANAGERS_KEY_LIMIT);
    registerSecretValue(key);
    return { kind: "key", key };
  }
  if (value.kind === "extra-password") {
    const password = requireString(value.password, "password", PASSWORD_MANAGERS_PASSWORD_LIMIT);
    registerSecretValue(password, { allowShort: true });
    return { kind: "extra-password", password };
  }
  throw new Error("Invalid password manager connect method.");
}

function decodeConnectInput(value: unknown): PasswordManagerConnectInput {
  if (!isObject(value)) throw new Error("Invalid password manager connect input.");
  return { manager: decodeManager(value.manager), method: decodeMethod(value.method) };
}

export function passwordManagersIpcHandlers({
  passwordManagers,
  remoteServers,
  openExternal,
}: PasswordManagersIpcDependencies): Pick<IpcGroupHandlers, "passwordManagers"> {
  const post = capabilityPost<PasswordManagerConnectInput | { manager: PasswordManagerId }>(
    remoteServers,
    PASSWORD_MANAGERS_CAPABILITY,
    sourceText("error.team.connectorsUnsupported"),
  );
  async function open(page: string | null): Promise<void> {
    if (!page) throw new Error(sourceText("error.connector.passwordManagerNoSignIn"));
    await openExternal(page);
  }
  const openLocal = (manager: PasswordManagerId) => open(passwordManagers.signInPage(manager));

  return {
    passwordManagers: {
      list: handler(() => passwordManagers.list()),
      connect: payloadHandler(decodeConnectInput, (input) => runCauseEffect(passwordManagers.connect(input))),
      cancel: payloadHandler(decodeManager, (manager) => runCauseEffect(passwordManagers.cancel(manager))),
      disconnect: payloadHandler(decodeManager, (manager) => runCauseEffect(passwordManagers.disconnect(manager))),
      openSignIn: payloadHandler(decodeManager, openLocal),
      hostList: scopedQueryHandler({
        local: () => passwordManagers.list(),
        remote: (serverId) => post(serverId, PASSWORD_MANAGERS_ROUTES.list, decodeHostPasswordManagerList),
      }),
      hostConnect: scopedHandler(decodeConnectInput, {
        local: (input) => runCauseEffect(passwordManagers.connect(input)),
        remote: (input, serverId) =>
          post(serverId, PASSWORD_MANAGERS_ROUTES.connect, decodeHostPasswordManagerStatus, input),
      }),
      hostCancel: scopedHandler(decodeManager, {
        local: (manager) => runCauseEffect(passwordManagers.cancel(manager)),
        remote: (manager, serverId) =>
          post(serverId, PASSWORD_MANAGERS_ROUTES.cancel, decodeHostPasswordManagerStatus, { manager }),
      }),
      hostDisconnect: scopedHandler(decodeManager, {
        local: (manager) => runCauseEffect(passwordManagers.disconnect(manager)),
        remote: (manager, serverId) =>
          post(serverId, PASSWORD_MANAGERS_ROUTES.disconnect, decodeHostPasswordManagerStatus, { manager }),
      }),
      hostOpenSignIn: scopedHandler(decodeManager, {
        local: openLocal,
        remote: async (manager, serverId) => {
          const managers = await post(serverId, PASSWORD_MANAGERS_ROUTES.list, decodeHostPasswordManagerList);
          const status = managers.find((entry) => entry.manager === manager);
          await open(status ? passwordManagers.signInPage(manager, status) : null);
        },
      }),
    },
  };
}
