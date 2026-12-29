import { createEffect, createSignal, onCleanup, untrack } from "solid-js";
import { useAuth } from "../account/account-context";
import { accountPort } from "../account/account-port";
import { channelsPort } from "../channels/channels-port";
import { useServers } from "../servers/servers-context";
import { serversPort } from "../servers/servers-port";
import { useConversation } from "./conversation-context";
import { type ConversationController, useConversationController } from "./conversation-controller-context";
import {
  deliverPendingChannelSend,
  forgetRemovedServers,
  pendingSendAttachmentIds,
  pendingSendServer,
} from "./pending-send-link";
import { keepSavedSendsOf } from "./stores/pending-send-storage";

export function PendingSendBridge(): null {
  const { servers, serversMatchAccount } = useServers();
  const { centralAuth, signedInAccount } = useAuth();
  const { deliverHeldMessage } = useConversation();
  const { pendingSends } = useConversationController();
  createEffect(
    () => {
      const auth = centralAuth();
      const states = new Map(
        serversMatchAccount() ? servers().map((server) => [server.id, pendingSendServer(server)]) : [],
      );
      return {
        accountId: auth.status === "signed_in" ? auth.user.id : null,
        signedOut: auth.status === "signed_out",
        states,
      };
    },
    ({ accountId, signedOut, states }) => {
      if (accountId === null) {
        if (signedOut) pendingSends.connect(null);
        return;
      }
      pendingSends.connect({
        accountId,
        server: (serverId) => states.get(serverId) ?? { online: false, repeatSafe: null },
        send: (send) =>
          send.channel
            ? deliverPendingChannelSend(
                {
                  channelCommand: (command) => channelsPort().agent.channelCommand(command, send.target.serverId),
                  channelThreadCommand: async (command) =>
                    channelsPort().agent.channelThreadCommand?.(command, send.target.serverId),
                },
                send,
              )
            : deliverHeldMessage(
                send.target.agentId,
                send.text,
                pendingSendAttachmentIds(send),
                send.draft.replyToMessageId,
                send.target.serverId,
                send.clientMessageId,
                send.voiceRecordingDraftId ?? undefined,
                send.spoken,
              ),
      });
    },
  );
  createEffect(
    () => signedInAccount()?.id,
    (accountId) => {
      if (accountId) void keepSendsOfSavedAccounts(accountId);
    },
  );

  async function keepSendsOfSavedAccounts(accountId: string): Promise<void> {
    const saved = await accountPort()
      .auth.getAccounts()
      .catch(() => null);
    if (!saved?.complete) return;
    const savedIds = saved.accounts.map((account) => account.id);
    if (savedIds.includes(accountId) || untrack(signedInAccount)?.id !== accountId) return;
    keepSavedSendsOf([accountId, ...savedIds]);
  }

  return null;
}

export function createRemovedServerForgetting(
  conversation: Pick<ConversationController, "pendingSends" | "settleTypedPromptAnswers">,
): void {
  const { servers, serversLoaded, serversLoadFailed, serversMatchAccount } = useServers();
  const { centralAuth } = useAuth();
  const [account, setAccount] = createSignal<{ accountId: string; serverIds: string[] } | null>(null);
  let reads = 0;

  const signedInId = () => {
    const auth = centralAuth();
    return auth.status === "signed_in" ? auth.user.id : null;
  };

  async function readAccountServers(accountId: string | null): Promise<void> {
    reads += 1;
    const current = reads;
    if (accountId === null) {
      setAccount(null);
      return;
    }
    const serverIds = await serversPort()
      .servers.accountServerIds()
      .catch(() => null);
    if (current === reads) setAccount(serverIds && { accountId, serverIds });
  }

  createEffect(signedInId, (accountId) => void readAccountServers(accountId));
  onCleanup(serversPort().servers.onEvent(() => void readAccountServers(untrack(signedInId))));

  forgetRemovedServers(conversation, () => {
    const accountId = signedInId();
    if (accountId === null || !serversLoaded() || serversLoadFailed() || !serversMatchAccount()) return null;
    const serverIds = servers().map((server) => server.id);
    const listed = account();
    return {
      accountId,
      serverIds,
      keep: listed?.accountId === accountId ? [...new Set([...listed.serverIds, ...serverIds])] : null,
    };
  });
}
