import {
  type ConnectorMessagingPlatform,
  type ConnectTelegramChatInput,
  decodeHostMessagingOverview,
  decodeHostWhatsAppAgentOverview,
  decodeHostWhatsAppFailureNotices,
  decodeHostWhatsAppLinkState,
  decodeHostWhatsAppOverview,
  decodeMessagingStatusSettings,
  isAddMessagingOrchestratorResult,
  isConnectWhatsAppAgentResult,
  isDiscordAccess,
  isDiscordRoleList,
  isWhatsAppEveryMessageList,
  isWhatsAppGroupList,
  isWhatsAppReadOnlyList,
  isWhatsAppStatusReactionsList,
  isWhatsAppWorkingMessageList,
  type MessagingInstallFinished,
  messagingPage,
  withWhatsAppSettings,
} from "@openbot/contracts/ipc";
import { decodeRecord, guardedDecoder, nullableString } from "@openbot/contracts/ipc-decoding";
import { CONNECTORS_CAPABILITY, CONNECTORS_ROUTES } from "@openbot/contracts/team-protocol/connectors-v1";
import { DISCORD_ACCESS_CAPABILITY, DISCORD_ACCESS_ROUTES } from "@openbot/contracts/team-protocol/discord-access-v1";
import {
  MESSAGING_STATUS_CAPABILITY,
  MESSAGING_STATUS_ROUTE,
} from "@openbot/contracts/team-protocol/messaging-status-v1";
import type { TeamProtocolV2Json } from "@openbot/contracts/team-protocol/v2";
import {
  WHATSAPP_AGENT_CONNECTOR_CAPABILITY,
  WHATSAPP_AGENT_CONNECTOR_ROUTES,
} from "@openbot/contracts/team-protocol/whatsapp-agent-connector-v1";
import {
  WHATSAPP_CONNECTOR_CAPABILITY,
  WHATSAPP_CONNECTOR_ROUTES,
} from "@openbot/contracts/team-protocol/whatsapp-connector-v1";
import {
  WHATSAPP_EVERY_MESSAGE_CAPABILITY,
  WHATSAPP_EVERY_MESSAGE_ROUTES,
} from "@openbot/contracts/team-protocol/whatsapp-every-message-v1";
import {
  WHATSAPP_FAILURE_NOTICES_CAPABILITY,
  WHATSAPP_FAILURE_NOTICES_ROUTES,
  WHATSAPP_NOTICE_LANGUAGE_CAPABILITY,
  WHATSAPP_NOTICE_LANGUAGE_CS_CAPABILITY,
  WHATSAPP_NOTICE_LANGUAGE_UZ_CAPABILITY,
} from "@openbot/contracts/team-protocol/whatsapp-failure-notices-v1";
import {
  WHATSAPP_READ_ONLY_CAPABILITY,
  WHATSAPP_READ_ONLY_ROUTES,
} from "@openbot/contracts/team-protocol/whatsapp-read-only-v1";
import {
  WHATSAPP_STATUS_REACTIONS_CAPABILITY,
  WHATSAPP_STATUS_REACTIONS_ROUTES,
} from "@openbot/contracts/team-protocol/whatsapp-status-reactions-v1";
import {
  WHATSAPP_UNLINK_CAPABILITY,
  WHATSAPP_UNLINK_ROUTES,
} from "@openbot/contracts/team-protocol/whatsapp-unlink-v1";
import {
  WHATSAPP_WORKING_MESSAGE_CAPABILITY,
  WHATSAPP_WORKING_MESSAGE_ROUTES,
} from "@openbot/contracts/team-protocol/whatsapp-working-message-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import { parseDeepLink } from "../deep-link-router";
import type { MessagingInstallAttempts } from "../messaging-install-attempts";
import {
  completeMessagingInstall,
  type RelayedMessagingInstalls,
  type RelayedPlatform,
} from "../relayed-messaging-installs";
import type { RemoteServerManager } from "../remote-server-manager";
import type { TeamApiConnectors } from "../team-api/dependencies";
import { capabilityPost } from "./capability-post";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import {
  parseAddMessagingOrchestratorInput,
  parseAddTelegramOrchestratorInput,
  parseAnswerWhatsAppRequestInput,
  parseConnectTelegramChatInput,
  parseConnectWhatsAppAgentInput,
  parseDisconnectWhatsAppNumberInput,
  parseFinishMessagingInstallInput,
  parseHostAddMessagingOrchestratorInput,
  parseHostMessagingConnectInput,
  parseHostMessagingPlatformInput,
  parseHostMessagingWorkspaceInput,
  parseHostSetMessagingEnabledInput,
  parseMessagingStatusInput,
  parseMessagingWorkspaceInput,
  parseRemoveWhatsAppSenderInput,
  parseSetDiscordAccessInput,
  parseSetMessagingEnabledInput,
  parseSetWhatsAppFailureNoticesInput,
  parseSetWhatsAppGroupEveryMessageInput,
  parseSetWhatsAppOwnNumberInput,
  parseSetWhatsAppSenderReadOnlyInput,
  parseSetWhatsAppStatusReactionsInput,
  parseSetWhatsAppWorkingMessageInput,
  parseStartWhatsAppLinkInput,
  parseWhatsAppSenderInput,
} from "./messaging-inputs";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

interface MessagingIpcDependencies {
  messaging: TeamApiConnectors["messaging"];
  remoteServers: Pick<RemoteServerManager, "request" | "supportsCapability">;
  installAttempts: Pick<MessagingInstallAttempts, "opened" | "firstDelivery">;
  relayedInstalls: RelayedMessagingInstalls;
  reportInstallFinished: (finished: MessagingInstallFinished) => void;
  openExternal: (url: string) => Promise<void>;
}

const decodePage = (value: unknown): { url: string | null; nonce: string | null } => {
  const record = decodeRecord(value, "messaging page");
  return { url: nullableString(record, "url"), nonce: nullableString(record, "nonce") };
};

const decodeEmpty = (): null => null;

const INSTALL_NONCE_LIMIT = 128;
const INSTALL_GRANT_LIMIT = 16_384;

const decodeDiscordAccess = guardedDecoder(isDiscordAccess, "Discord access response");
const decodeDiscordRoles = guardedDecoder(isDiscordRoleList, "Discord roles response");
const decodeOrchestrator = guardedDecoder(isAddMessagingOrchestratorResult, "messaging orchestrator response");
const decodeWhatsAppWorkingMessages = guardedDecoder(isWhatsAppWorkingMessageList, "WhatsApp working message response");
const decodeWhatsAppReadOnly = guardedDecoder(isWhatsAppReadOnlyList, "WhatsApp read-only response");
const decodeWhatsAppEveryMessage = guardedDecoder(isWhatsAppEveryMessageList, "WhatsApp every message response");
const decodeWhatsAppStatusReactions = guardedDecoder(
  isWhatsAppStatusReactionsList,
  "WhatsApp status reactions response",
);
const decodeWhatsAppGroups = guardedDecoder(isWhatsAppGroupList, "WhatsApp groups response");
const decodeWhatsAppAgentConnect = guardedDecoder(isConnectWhatsAppAgentResult, "WhatsApp response");

export function messagingIpcHandlers({
  messaging,
  remoteServers,
  installAttempts,
  relayedInstalls,
  reportInstallFinished,
  openExternal,
}: MessagingIpcDependencies): Pick<IpcGroupHandlers, "messaging"> {
  const post = capabilityPost<TeamProtocolV2Json>(
    remoteServers,
    CONNECTORS_CAPABILITY,
    sourceText("error.team.connectorsUnsupported"),
  );
  const postAccess = capabilityPost<TeamProtocolV2Json>(
    remoteServers,
    DISCORD_ACCESS_CAPABILITY,
    sourceText("error.team.discordAccessUnsupported"),
  );
  const postWhatsAppAgent = capabilityPost<TeamProtocolV2Json>(
    remoteServers,
    WHATSAPP_AGENT_CONNECTOR_CAPABILITY,
    sourceText("error.team.connectorsUnsupported"),
  );
  const postWhatsApp = capabilityPost<TeamProtocolV2Json>(
    remoteServers,
    WHATSAPP_CONNECTOR_CAPABILITY,
    sourceText("error.team.connectorsUnsupported"),
  );
  async function open(
    serverId: string,
    platform: ConnectorMessagingPlatform,
    page: { url: string | null; nonce: string | null },
  ) {
    if (page.url === null) return null;
    const address = messagingPage(platform, page.url);
    if (!address) throw new Error(sourceText("error.team.connectorPageRefused"));
    if (platform !== "telegram" && page.nonce !== null) {
      relayedInstalls.remember(platform, page.nonce, serverId);
      installAttempts.opened(platform, page.nonce, serverId);
    }
    await openExternal(address);
    return address;
  }
  const connectWorkspace = async (platform: RelayedPlatform) => {
    const { nonce } = await runCauseEffect(
      platform === "slack" ? messaging.connectSlackWorkspace(true) : messaging.connectDiscordGuild(true),
    );
    if (nonce !== null) installAttempts.opened(platform, nonce, null);
  };
  const connectTelegram = (place: ConnectTelegramChatInput["place"]) =>
    runCauseEffect(
      Effect.map(messaging.connectTelegramChat(place, true), (page) => messagingPage("telegram", page.url)),
    );
  const finishInstall = async (link: string): Promise<boolean> => {
    const install = parseDeepLink(link);
    if (install?.kind !== "slack-workspace" && install?.kind !== "discord-guild") return false;
    if (install.nonce.length > INSTALL_NONCE_LIMIT || install.grant.length > INSTALL_GRANT_LIMIT) return false;
    const platform = install.kind === "slack-workspace" ? "slack" : "discord";
    const accepted = await runCauseEffect(
      completeMessagingInstall(messaging, relayedInstalls, platform, install.nonce, install.grant),
    );
    const attempt = accepted ? installAttempts.firstDelivery(platform, install.nonce) : null;
    if (attempt) reportInstallFinished({ platform, serverId: attempt.serverId, accepted });
    return accepted;
  };

  return {
    messaging: {
      getSlackOverview: handler(() => messaging.overview("slack")),
      connectSlackWorkspace: handler(() => connectWorkspace("slack")),
      disconnectSlackWorkspace: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.disconnectSlackWorkspace(workspaceId)),
      ),
      reconnectSlackWorkspace: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(Effect.asVoid(messaging.reconnect("slack", workspaceId, true))),
      ),
      setSlackEnabled: payloadHandler(parseSetMessagingEnabledInput, ({ workspaceId, enabled }) =>
        runCauseEffect(messaging.setEnabled("slack", workspaceId, enabled)),
      ),
      addSlackOrchestrator: payloadHandler(parseAddMessagingOrchestratorInput, (input) =>
        runCauseEffect(messaging.addOrchestrator("slack", input)),
      ),
      finishMessagingInstall: payloadHandler(parseFinishMessagingInstallInput, ({ link }) => finishInstall(link)),
      getDiscordOverview: handler(() => messaging.overview("discord")),
      connectDiscordGuild: handler(() => connectWorkspace("discord")),
      disconnectDiscordGuild: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.disconnectDiscordGuild(workspaceId)),
      ),
      reconnectDiscordGuild: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(Effect.asVoid(messaging.reconnect("discord", workspaceId, true))),
      ),
      setDiscordEnabled: payloadHandler(parseSetMessagingEnabledInput, ({ workspaceId, enabled }) =>
        runCauseEffect(messaging.setEnabled("discord", workspaceId, enabled)),
      ),
      addDiscordOrchestrator: payloadHandler(parseAddMessagingOrchestratorInput, (input) =>
        runCauseEffect(messaging.addOrchestrator("discord", input)),
      ),
      getDiscordAccess: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.discordAccess(workspaceId)),
      ),
      listDiscordRoles: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.listDiscordRoles(workspaceId)),
      ),
      setDiscordAccess: payloadHandler(parseSetDiscordAccessInput, (input) =>
        runCauseEffect(messaging.setDiscordAccess(input)),
      ),
      getTelegramOverview: handler(() => messaging.overview("telegram")),
      connectTelegramChat: payloadHandler(parseConnectTelegramChatInput, ({ place }) => connectTelegram(place)),
      disconnectTelegramChat: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.disconnectTelegramChat(workspaceId)),
      ),
      reconnectTelegramChat: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(Effect.asVoid(messaging.reconnect("telegram", workspaceId, true))),
      ),
      setTelegramEnabled: payloadHandler(parseSetMessagingEnabledInput, ({ workspaceId, enabled }) =>
        runCauseEffect(messaging.setEnabled("telegram", workspaceId, enabled)),
      ),
      addTelegramOrchestrator: payloadHandler(parseAddTelegramOrchestratorInput, (input) =>
        runCauseEffect(messaging.addTelegramOrchestrator(input)),
      ),
      getWhatsAppOverview: handler(() => ({
        ...messaging.whatsappOverview(),
        keepsOrchestrator: true,
        noticeLanguageForAll: true,
        noticeLanguageUz: true,
        noticeLanguageCs: true,
      })),
      startWhatsAppLink: payloadHandler(parseStartWhatsAppLinkInput, (input) =>
        runCauseEffect(messaging.startWhatsAppLink(input)),
      ),
      getWhatsAppLinkState: handler(() => messaging.whatsappLinkState()),
      cancelWhatsAppLink: handler(() => runCauseEffect(messaging.cancelWhatsAppLink())),
      disconnectWhatsAppNumber: payloadHandler(
        parseDisconnectWhatsAppNumberInput,
        ({ workspaceId, keepOrchestrator }) =>
          runCauseEffect(messaging.disconnectWhatsAppNumber(workspaceId, keepOrchestrator)),
      ),
      reconnectWhatsAppNumber: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(Effect.asVoid(messaging.reconnect("whatsapp", workspaceId, true))),
      ),
      setWhatsAppEnabled: payloadHandler(parseSetMessagingEnabledInput, ({ workspaceId, enabled }) =>
        runCauseEffect(messaging.setEnabled("whatsapp", workspaceId, enabled)),
      ),
      addWhatsAppOrchestrator: payloadHandler(parseAddTelegramOrchestratorInput, (input) =>
        runCauseEffect(messaging.addWhatsAppOrchestrator(input)),
      ),
      listWhatsAppGroups: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.listWhatsAppGroups(workspaceId)),
      ),
      addWhatsAppSender: payloadHandler(parseWhatsAppSenderInput, ({ workspaceId, sender }) =>
        runCauseEffect(messaging.addWhatsAppSender(workspaceId, sender)),
      ),
      removeWhatsAppSender: payloadHandler(parseRemoveWhatsAppSenderInput, ({ workspaceId, senderId }) =>
        runCauseEffect(messaging.removeWhatsAppSender(workspaceId, senderId)),
      ),
      answerWhatsAppRequest: payloadHandler(parseAnswerWhatsAppRequestInput, ({ workspaceId, code, approve }) =>
        runCauseEffect(messaging.answerWhatsAppRequest(workspaceId, code, approve)),
      ),
      setWhatsAppOwnNumber: payloadHandler(parseSetWhatsAppOwnNumberInput, ({ workspaceId, ownNumber }) =>
        runCauseEffect(messaging.setWhatsAppOwnNumber(workspaceId, ownNumber)),
      ),
      setWhatsAppWorkingMessage: payloadHandler(
        parseSetWhatsAppWorkingMessageInput,
        ({ workspaceId, workingMessage }) =>
          runCauseEffect(messaging.setWhatsAppWorkingMessage(workspaceId, workingMessage)),
      ),
      setWhatsAppSenderReadOnly: payloadHandler(
        parseSetWhatsAppSenderReadOnlyInput,
        ({ workspaceId, senderId, readOnly }) =>
          runCauseEffect(messaging.setWhatsAppSenderReadOnly(workspaceId, senderId, readOnly)),
      ),
      setWhatsAppGroupEveryMessage: payloadHandler(
        parseSetWhatsAppGroupEveryMessageInput,
        ({ workspaceId, groupId, everyMessage }) =>
          runCauseEffect(messaging.setWhatsAppGroupEveryMessage(workspaceId, groupId, everyMessage)),
      ),
      setWhatsAppStatusReactions: payloadHandler(
        parseSetWhatsAppStatusReactionsInput,
        ({ workspaceId, statusReactions }) =>
          runCauseEffect(messaging.setWhatsAppStatusReactions(workspaceId, statusReactions)),
      ),
      setWhatsAppFailureNotices: payloadHandler(
        parseSetWhatsAppFailureNoticesInput,
        ({ workspaceId, failureNotices }) =>
          runCauseEffect(messaging.setWhatsAppFailureNotices(workspaceId, failureNotices)),
      ),
      getWhatsAppAgentOverview: handler(() => messaging.whatsappAgentOverview()),
      connectWhatsAppAgent: payloadHandler(parseConnectWhatsAppAgentInput, (input) =>
        runCauseEffect(messaging.connectWhatsAppAgent(input)),
      ),
      disconnectWhatsAppAgent: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.disconnectWhatsAppAgent(workspaceId)),
      ),
      statusMessages: payloadHandler(parseMessagingStatusInput, (input) =>
        runCauseEffect(messaging.statusMessages(input)),
      ),
      hostStatusMessages: scopedHandler(parseMessagingStatusInput, {
        local: (input) => runCauseEffect(messaging.statusMessages(input)),
        remote: async (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, MESSAGING_STATUS_CAPABILITY)) return null;
          return runCauseEffect(
            remoteServers.request(serverId, MESSAGING_STATUS_ROUTE, decodeMessagingStatusSettings, {
              method: "POST",
              body: { ...input },
            }),
          );
        },
      }),
      hostOverview: scopedHandler(parseHostMessagingPlatformInput, {
        local: ({ platform }) => messaging.overview(platform),
        remote: ({ platform }, serverId) =>
          post(serverId, CONNECTORS_ROUTES.messagingOverview, decodeHostMessagingOverview, { platform }),
      }),
      hostConnect: scopedHandler(parseHostMessagingConnectInput, {
        local: async ({ platform, place }) => {
          if (platform === "telegram") return connectTelegram(place ?? "group");
          await connectWorkspace(platform);
          return null;
        },
        remote: async ({ platform, place }, serverId) => {
          const address = await open(
            serverId,
            platform,
            await post(serverId, CONNECTORS_ROUTES.messagingConnect, decodePage, { platform, place }),
          );
          return platform === "telegram" ? address : null;
        },
      }),
      hostDisconnect: scopedHandler(parseHostMessagingWorkspaceInput, {
        local: ({ platform, workspaceId }) =>
          runCauseEffect(
            platform === "slack"
              ? messaging.disconnectSlackWorkspace(workspaceId)
              : platform === "discord"
                ? messaging.disconnectDiscordGuild(workspaceId)
                : messaging.disconnectTelegramChat(workspaceId),
          ),
        remote: async ({ platform, workspaceId }, serverId) => {
          await post(serverId, CONNECTORS_ROUTES.messagingDisconnect, decodeEmpty, { platform, workspaceId });
        },
      }),
      hostReconnect: scopedHandler(parseHostMessagingWorkspaceInput, {
        local: ({ platform, workspaceId }) =>
          runCauseEffect(Effect.asVoid(messaging.reconnect(platform, workspaceId, true))),
        remote: async ({ platform, workspaceId }, serverId) => {
          await open(
            serverId,
            platform,
            await post(serverId, CONNECTORS_ROUTES.messagingReconnect, decodePage, { platform, workspaceId }),
          );
        },
      }),
      hostSetEnabled: scopedHandler(parseHostSetMessagingEnabledInput, {
        local: ({ platform, workspaceId, enabled }) =>
          runCauseEffect(messaging.setEnabled(platform, workspaceId, enabled)),
        remote: async ({ platform, workspaceId, enabled }, serverId) => {
          await post(serverId, CONNECTORS_ROUTES.messagingEnabled, decodeEmpty, { platform, workspaceId, enabled });
        },
      }),
      hostAddOrchestrator: scopedHandler(parseHostAddMessagingOrchestratorInput, {
        local: ({ platform, workspaceId }) =>
          runCauseEffect(
            platform === "telegram" || workspaceId === null
              ? messaging.addTelegramOrchestrator({})
              : messaging.addOrchestrator(platform, { workspaceId }),
          ),
        remote: ({ platform, workspaceId }, serverId) =>
          post(serverId, CONNECTORS_ROUTES.messagingOrchestrator, decodeOrchestrator, { platform, workspaceId }),
      }),
      hostGetDiscordAccess: scopedHandler(parseMessagingWorkspaceInput, {
        local: ({ workspaceId }) => runCauseEffect(messaging.discordAccess(workspaceId)),
        remote: ({ workspaceId }, serverId) =>
          postAccess(serverId, DISCORD_ACCESS_ROUTES.access, decodeDiscordAccess, { workspaceId }),
      }),
      hostListDiscordRoles: scopedHandler(parseMessagingWorkspaceInput, {
        local: ({ workspaceId }) => runCauseEffect(messaging.listDiscordRoles(workspaceId)),
        remote: ({ workspaceId }, serverId) =>
          postAccess(serverId, DISCORD_ACCESS_ROUTES.roles, decodeDiscordRoles, { workspaceId }),
      }),
      hostSetDiscordAccess: scopedHandler(parseSetDiscordAccessInput, {
        local: (input) => runCauseEffect(messaging.setDiscordAccess(input)),
        remote: ({ workspaceId, allowedRoles }, serverId) =>
          postAccess(serverId, DISCORD_ACCESS_ROUTES.update, decodeDiscordAccess, {
            workspaceId,
            allowedRoles: allowedRoles.map((role) => ({ id: role.id, name: role.name })),
          }),
      }),
      hostGetWhatsAppOverview: scopedQueryHandler({
        local: () => ({
          ...messaging.whatsappOverview(),
          keepsOrchestrator: true,
          noticeLanguageForAll: true,
          noticeLanguageUz: true,
          noticeLanguageCs: true,
        }),
        remote: async (serverId) => {
          const settings = await Promise.all([
            postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.overview, decodeHostWhatsAppOverview),
            remoteServers.supportsCapability(serverId, WHATSAPP_WORKING_MESSAGE_CAPABILITY)
              ? postWhatsApp(serverId, WHATSAPP_WORKING_MESSAGE_ROUTES.list, decodeWhatsAppWorkingMessages)
              : null,
            remoteServers.supportsCapability(serverId, WHATSAPP_STATUS_REACTIONS_CAPABILITY)
              ? postWhatsApp(serverId, WHATSAPP_STATUS_REACTIONS_ROUTES.list, decodeWhatsAppStatusReactions)
              : null,
            remoteServers.supportsCapability(serverId, WHATSAPP_READ_ONLY_CAPABILITY)
              ? postWhatsApp(serverId, WHATSAPP_READ_ONLY_ROUTES.list, decodeWhatsAppReadOnly)
              : null,
            remoteServers.supportsCapability(serverId, WHATSAPP_EVERY_MESSAGE_CAPABILITY)
              ? postWhatsApp(serverId, WHATSAPP_EVERY_MESSAGE_ROUTES.list, decodeWhatsAppEveryMessage)
              : null,
            remoteServers.supportsCapability(serverId, WHATSAPP_FAILURE_NOTICES_CAPABILITY)
              ? postWhatsApp(serverId, WHATSAPP_FAILURE_NOTICES_ROUTES.list, decodeHostWhatsAppFailureNotices)
              : null,
          ]);
          return {
            ...withWhatsAppSettings(...settings),
            keepsOrchestrator: remoteServers.supportsCapability(serverId, WHATSAPP_UNLINK_CAPABILITY),
            noticeLanguageForAll: remoteServers.supportsCapability(serverId, WHATSAPP_NOTICE_LANGUAGE_CAPABILITY),
            noticeLanguageUz: remoteServers.supportsCapability(serverId, WHATSAPP_NOTICE_LANGUAGE_UZ_CAPABILITY),
            noticeLanguageCs: remoteServers.supportsCapability(serverId, WHATSAPP_NOTICE_LANGUAGE_CS_CAPABILITY),
          };
        },
      }),
      hostStartWhatsAppLink: scopedHandler(parseStartWhatsAppLinkInput, {
        local: (input) => runCauseEffect(messaging.startWhatsAppLink(input)),
        remote: (input, serverId) =>
          postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.linkStart, decodeHostWhatsAppLinkState, { ...input }),
      }),
      hostGetWhatsAppLinkState: scopedQueryHandler({
        local: () => messaging.whatsappLinkState(),
        remote: (serverId) => postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.linkState, decodeHostWhatsAppLinkState),
      }),
      hostCancelWhatsAppLink: scopedQueryHandler({
        local: () => runCauseEffect(messaging.cancelWhatsAppLink()),
        remote: async (serverId) => {
          await postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.linkCancel, decodeEmpty);
        },
      }),
      hostDisconnectWhatsAppNumber: scopedHandler(parseDisconnectWhatsAppNumberInput, {
        local: ({ workspaceId, keepOrchestrator }) =>
          runCauseEffect(messaging.disconnectWhatsAppNumber(workspaceId, keepOrchestrator)),
        remote: async ({ workspaceId, keepOrchestrator }, serverId) => {
          if (keepOrchestrator) {
            if (!remoteServers.supportsCapability(serverId, WHATSAPP_UNLINK_CAPABILITY))
              throw new Error(sourceText("error.team.connectorsUnsupported"));
            await postWhatsApp(serverId, WHATSAPP_UNLINK_ROUTES.unlink, decodeEmpty, { workspaceId });
            return;
          }
          await postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.disconnect, decodeEmpty, { workspaceId });
        },
      }),
      hostReconnectWhatsAppNumber: scopedHandler(parseMessagingWorkspaceInput, {
        local: ({ workspaceId }) => runCauseEffect(Effect.asVoid(messaging.reconnect("whatsapp", workspaceId, true))),
        remote: async ({ workspaceId }, serverId) => {
          await postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.reconnect, decodeEmpty, { workspaceId });
        },
      }),
      hostSetWhatsAppEnabled: scopedHandler(parseSetMessagingEnabledInput, {
        local: ({ workspaceId, enabled }) => runCauseEffect(messaging.setEnabled("whatsapp", workspaceId, enabled)),
        remote: async ({ workspaceId, enabled }, serverId) => {
          await postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.enabled, decodeEmpty, { workspaceId, enabled });
        },
      }),
      hostAddWhatsAppOrchestrator: scopedQueryHandler({
        local: () => runCauseEffect(messaging.addWhatsAppOrchestrator({})),
        remote: (serverId) => postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.orchestrator, decodeOrchestrator),
      }),
      hostListWhatsAppGroups: scopedHandler(parseMessagingWorkspaceInput, {
        local: ({ workspaceId }) => runCauseEffect(messaging.listWhatsAppGroups(workspaceId)),
        remote: ({ workspaceId }, serverId) =>
          postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.groups, decodeWhatsAppGroups, { workspaceId }),
      }),
      hostAddWhatsAppSender: scopedHandler(parseWhatsAppSenderInput, {
        local: ({ workspaceId, sender }) => runCauseEffect(messaging.addWhatsAppSender(workspaceId, sender)),
        remote: async ({ workspaceId, sender }, serverId) => {
          await postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.senderAdd, decodeEmpty, {
            workspaceId,
            sender: { id: sender.id, kind: sender.kind, name: sender.name },
          });
        },
      }),
      hostRemoveWhatsAppSender: scopedHandler(parseRemoveWhatsAppSenderInput, {
        local: ({ workspaceId, senderId }) => runCauseEffect(messaging.removeWhatsAppSender(workspaceId, senderId)),
        remote: async ({ workspaceId, senderId }, serverId) => {
          await postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.senderRemove, decodeEmpty, { workspaceId, senderId });
        },
      }),
      hostAnswerWhatsAppRequest: scopedHandler(parseAnswerWhatsAppRequestInput, {
        local: ({ workspaceId, code, approve }) =>
          runCauseEffect(messaging.answerWhatsAppRequest(workspaceId, code, approve)),
        remote: async ({ workspaceId, code, approve }, serverId) => {
          await postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.requestAnswer, decodeEmpty, {
            workspaceId,
            code,
            approve,
          });
        },
      }),
      hostSetWhatsAppOwnNumber: scopedHandler(parseSetWhatsAppOwnNumberInput, {
        local: ({ workspaceId, ownNumber }) => runCauseEffect(messaging.setWhatsAppOwnNumber(workspaceId, ownNumber)),
        remote: async ({ workspaceId, ownNumber }, serverId) => {
          await postWhatsApp(serverId, WHATSAPP_CONNECTOR_ROUTES.ownNumber, decodeEmpty, { workspaceId, ownNumber });
        },
      }),
      hostSetWhatsAppWorkingMessage: scopedHandler(parseSetWhatsAppWorkingMessageInput, {
        local: ({ workspaceId, workingMessage }) =>
          runCauseEffect(messaging.setWhatsAppWorkingMessage(workspaceId, workingMessage)),
        remote: async ({ workspaceId, workingMessage }, serverId) => {
          if (!remoteServers.supportsCapability(serverId, WHATSAPP_WORKING_MESSAGE_CAPABILITY))
            throw new Error(sourceText("error.team.connectorsUnsupported"));
          await postWhatsApp(serverId, WHATSAPP_WORKING_MESSAGE_ROUTES.update, decodeEmpty, {
            workspaceId,
            workingMessage,
          });
        },
      }),
      hostSetWhatsAppStatusReactions: scopedHandler(parseSetWhatsAppStatusReactionsInput, {
        local: ({ workspaceId, statusReactions }) =>
          runCauseEffect(messaging.setWhatsAppStatusReactions(workspaceId, statusReactions)),
        remote: async ({ workspaceId, statusReactions }, serverId) => {
          if (!remoteServers.supportsCapability(serverId, WHATSAPP_STATUS_REACTIONS_CAPABILITY))
            throw new Error(sourceText("error.team.connectorsUnsupported"));
          await postWhatsApp(serverId, WHATSAPP_STATUS_REACTIONS_ROUTES.update, decodeEmpty, {
            workspaceId,
            statusReactions,
          });
        },
      }),
      hostSetWhatsAppFailureNotices: scopedHandler(parseSetWhatsAppFailureNoticesInput, {
        local: ({ workspaceId, failureNotices }) =>
          runCauseEffect(messaging.setWhatsAppFailureNotices(workspaceId, failureNotices)),
        remote: async ({ workspaceId, failureNotices }, serverId) => {
          if (
            !remoteServers.supportsCapability(serverId, WHATSAPP_FAILURE_NOTICES_CAPABILITY) ||
            (failureNotices.language === "uz" &&
              !remoteServers.supportsCapability(serverId, WHATSAPP_NOTICE_LANGUAGE_UZ_CAPABILITY)) ||
            (failureNotices.language === "cs" &&
              !remoteServers.supportsCapability(serverId, WHATSAPP_NOTICE_LANGUAGE_CS_CAPABILITY))
          )
            throw new Error(sourceText("error.team.connectorsUnsupported"));
          await postWhatsApp(serverId, WHATSAPP_FAILURE_NOTICES_ROUTES.update, decodeEmpty, {
            workspaceId,
            failureNotices,
          });
        },
      }),
      hostSetWhatsAppSenderReadOnly: scopedHandler(parseSetWhatsAppSenderReadOnlyInput, {
        local: ({ workspaceId, senderId, readOnly }) =>
          runCauseEffect(messaging.setWhatsAppSenderReadOnly(workspaceId, senderId, readOnly)),
        remote: async ({ workspaceId, senderId, readOnly }, serverId) => {
          if (!remoteServers.supportsCapability(serverId, WHATSAPP_READ_ONLY_CAPABILITY))
            throw new Error(sourceText("error.team.connectorsUnsupported"));
          await postWhatsApp(serverId, WHATSAPP_READ_ONLY_ROUTES.update, decodeEmpty, {
            workspaceId,
            senderId,
            readOnly,
          });
        },
      }),
      hostGetWhatsAppAgentOverview: scopedQueryHandler({
        local: () => messaging.whatsappAgentOverview(),
        remote: (serverId) =>
          postWhatsAppAgent(serverId, WHATSAPP_AGENT_CONNECTOR_ROUTES.overview, decodeHostWhatsAppAgentOverview, {}),
      }),
      hostConnectWhatsAppAgent: scopedHandler(parseConnectWhatsAppAgentInput, {
        local: (input) => runCauseEffect(messaging.connectWhatsAppAgent(input)),
        remote: ({ token, agentId, replaceWorkspaceId }, serverId) =>
          postWhatsAppAgent(serverId, WHATSAPP_AGENT_CONNECTOR_ROUTES.connect, decodeWhatsAppAgentConnect, {
            token,
            agentId,
            replaceWorkspaceId,
          }),
      }),
      hostDisconnectWhatsAppAgent: scopedHandler(parseMessagingWorkspaceInput, {
        local: ({ workspaceId }) => runCauseEffect(messaging.disconnectWhatsAppAgent(workspaceId)),
        remote: async ({ workspaceId }, serverId) => {
          await postWhatsAppAgent(serverId, WHATSAPP_AGENT_CONNECTOR_ROUTES.disconnect, decodeEmpty, { workspaceId });
        },
      }),
      hostSetWhatsAppGroupEveryMessage: scopedHandler(parseSetWhatsAppGroupEveryMessageInput, {
        local: ({ workspaceId, groupId, everyMessage }) =>
          runCauseEffect(messaging.setWhatsAppGroupEveryMessage(workspaceId, groupId, everyMessage)),
        remote: async ({ workspaceId, groupId, everyMessage }, serverId) => {
          if (!remoteServers.supportsCapability(serverId, WHATSAPP_EVERY_MESSAGE_CAPABILITY))
            throw new Error(sourceText("error.team.connectorsUnsupported"));
          await postWhatsApp(serverId, WHATSAPP_EVERY_MESSAGE_ROUTES.update, decodeEmpty, {
            workspaceId,
            groupId,
            everyMessage,
          });
        },
      }),
    },
  };
}
