import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  AGENT_DOCK_LIMITS,
  type ScreenAskConfiguration,
  type ScreenAskReplies,
  type ScreenAskTarget,
} from "@openbot/contracts/ipc";
import type { AgentMessage } from "@openbot/ui/data";
import { isDockMessage } from "@openbot/ui/features/agent-dock/AgentDockChat";
import { MAIN_THREAD_ID } from "@openbot/ui/features/conversation/threads/thread-types";
import { createEffect, createMemo, createSignal, onSettled } from "solid-js";
import { toAgentMessages } from "../../app-message-projection";
import { modeShortcut, screenShortcut } from "../../global-shortcut-preference";
import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { useTurns } from "../../turns";
import { dockAgent, dockMessage, useDockReader } from "../agent-dock/agent-dock-presentation";
import { useAgentThreads } from "../agent-threads/agent-threads-context";
import { attentionKey, sameData } from "../agents/agent-runtime-snapshot";
import { useAgents } from "../agents/agents-context";
import { useConversation } from "../conversation/conversation-context";
import { conversationPort } from "../conversation/conversation-port";
import { useVoiceTalkKey } from "../conversation/voice-talk-key";
import { useServers } from "../servers/servers-context";
import { useSettings } from "../settings/settings-context";
import { glidePreferences } from "./glide-preference";
import { screenAskPort } from "./screen-ask-port";

function fromQuestion(messages: readonly AgentMessage[], id: string, createdAt?: string) {
  const start = messages.findIndex((message) => message.id === id);
  if (start >= 0) return messages.slice(start).filter(isDockMessage);
  if (!createdAt) return null;
  const tail = messages.filter((row) => row.createdAt && row.createdAt > createdAt && isDockMessage(row));
  return tail.length ? tail : null;
}

export function ScreenAskHost() {
  if (!window.openbot?.screenAsk) return null;
  const platform = usePlatform();
  const { activeServer } = useServers();
  const settings = useSettings();
  const { activeAgent, agentList, userHiddenAgentIds, userPausedAgentIds } = useAgents();
  const { asOwn } = useDockReader();
  const { conversations, loadLatestAgentMessages, watchConversation } = useConversation();
  const { selectAgent } = useNavigation();
  const threads = useAgentThreads();
  const { activeTurns, approvals, pendingPrompts, queues, failedTurns } = useTurns();
  const glideTalkKey = useVoiceTalkKey(undefined, "glide");
  const [watch, setWatch] = createSignal<ScreenAskTarget | null>(null);
  createEffect(
    () => watch()?.agentId ?? null,
    (agentId) => {
      if (!agentId) return;
      return watchConversation(agentId);
    },
  );
  const [page, setPage] = createSignal<{
    target: ScreenAskTarget;
    rows: AgentMessage[];
    questionAt: string | undefined;
  } | null>(null);
  const workspace = createMemo(
    (): ScreenAskConfiguration | null => {
      const server = activeServer();
      if (!server || (server.kind === "remote" && server.state !== "online")) return null;
      const current = activeAgent()?.id;
      const hidden = userHiddenAgentIds();
      const agents = agentList()
        .filter((agent) => !hidden.has(agent.id) || (agent.id === current && !userPausedAgentIds().has(agent.id)))
        .slice(0, INPUT_LIMITS.hostAgents)
        .map((agent) => ({
          ...dockAgent(agent),
          mainChat:
            !hidden.has(agent.id) &&
            threads.mainThreadSelected(agent.id) &&
            conversations[agent.id]?.windowMode !== "around",
        }));
      const selected = agents.find((agent) => agent.id === current) ?? agents[0];
      const glide = {
        serverId: server.id,
        serverName: server.name.slice(0, AGENT_DOCK_LIMITS.displayLabel),
        modeShortcut: modeShortcut.shortcut(),
        talkKey: glideTalkKey().key,
        glide: glidePreferences(),
      };
      return selected
        ? { ...glide, agentId: selected.id, agents, shortcut: screenShortcut.shortcut() }
        : { ...glide, agentId: null, agents: [], shortcut: null };
    },
    { equals: sameData },
  );

  let generation = 0;
  createEffect(
    () =>
      platform.appInfo() && platform.appInfoLoadedFromHost()
        ? { workspace: workspace(), change: screenShortcut.pending(), modeChange: modeShortcut.pending() }
        : undefined,
    (next) => {
      if (next === undefined) return;
      const request = ++generation;
      void screenAskPort()
        .screenAsk.configure(next.workspace)
        .then((status) => {
          if (generation !== request) return;
          screenShortcut.configured(next.workspace?.agentId ? status.askScreen : "unavailable", next.change);
          modeShortcut.configured(next.workspace ? status.screenMode : "unavailable", next.modeChange);
        })
        .catch(() => {
          if (generation !== request) return;
          screenShortcut.configured("unavailable", next.change);
          modeShortcut.configured("unavailable", next.modeChange);
        });
    },
  );

  onSettled(() => {
    const port = screenAskPort().screenAsk;
    const unsubscribe = port.onWatch((target) => {
      if (target && target.serverId !== activeServer()?.id) return;
      setWatch(target);
    });
    const stopTaken = port.onShortcutTaken(() => screenShortcut.configured("taken", null));
    const stopFocus = port.onFocusChat(({ serverId, agentId }) => {
      if (serverId !== activeServer()?.id || !selectAgent(agentId, MAIN_THREAD_ID)) return;
      if (conversations[agentId]?.windowMode === "around") void loadLatestAgentMessages(agentId);
    });
    const stopVoiceSettings = port.onFocusVoiceSettings(() => {
      settings.openAppSettingRow("voice", "settings.voice.dictation.section");
    });
    return () => {
      generation++;
      unsubscribe();
      stopTaken();
      stopFocus();
      stopVoiceSettings();
      void port.configure(null).catch(() => undefined);
    };
  });

  const questionTime = createMemo((previous?: { target: ScreenAskTarget; time: string } | null) => {
    const target = watch();
    if (!target || target.serverId !== activeServer()?.id) return null;
    if (previous?.target === target) return previous;
    const fallback = page();
    const time =
      conversations[target.agentId]?.messages?.find((row) => row.id === target.messageId)?.createdAt ??
      (fallback?.target === target ? fallback.questionAt : undefined);
    return time ? { target, time } : null;
  });
  const liveRows = createMemo(() => {
    const target = watch();
    if (!target || target.serverId !== activeServer()?.id) return null;
    const chat = conversations[target.agentId];
    if (!chat || chat.windowMode === "around") return null;
    return fromQuestion(chat.messages ?? [], target.messageId, questionTime()?.time);
  });
  const missingPage = createMemo(
    () => {
      const target = watch();
      if (!target || target.serverId !== activeServer()?.id || liveRows()) return null;
      const turn = activeTurns()[target.agentId];
      return { target, turn, revision: turn ? null : conversations[target.agentId]?.revision };
    },
    { equals: sameData },
  );
  createEffect(missingPage, (request) => {
    if (!request) {
      setPage(null);
      return;
    }
    const { target } = request;
    const { agentId, serverId, messageId } = target;
    let active = true;
    const { agent } = conversationPort();
    const knownTime = questionTime()?.time;
    void agent
      .readConversationPage({ agentId, limit: AGENT_DOCK_LIMITS.messages }, serverId)
      .then(async (result) => {
        if (!active) return;
        let questionAt = knownTime ?? result.messages.find((row) => row.id === messageId)?.createdAt;
        if (!questionAt && result.pageInfo.hasOlder) {
          const anchor = await agent.readConversationPage(
            { agentId, anchor: { type: "around", messageId }, limit: 1 },
            serverId,
          );
          questionAt = anchor.messages.find((row) => row.id === messageId)?.createdAt;
        }
        if (active) setPage({ target, rows: toAgentMessages(result.messages, agentId), questionAt });
      })
      .catch(() => {
        if (active) setPage({ target, rows: [], questionAt: knownTime });
      });
    return () => {
      active = false;
    };
  });

  const replies = createMemo(
    (): ScreenAskReplies | null => {
      const target = watch();
      if (!target || target.serverId !== activeServer()?.id) return null;
      const { agentId } = target;
      const threadId = agentList().find((agent) => agent.id === agentId)?.threadId ?? null;
      const prompt = pendingPrompts()[attentionKey(agentId, threadId)];
      const approval = approvals().some((item) => item.agentId === agentId && item.threadId === threadId);
      const fallback = page();
      const rows =
        liveRows() ??
        (fallback?.target === target ? fromQuestion(fallback.rows, target.messageId, questionTime()?.time) : undefined);
      const last = rows?.at(-1);
      const deliveryId = last?.author === "you" ? last.id : target.messageId;
      const deliveries = queues()[agentId]?.deliveries;
      const delivery = deliveries?.find((item) => item.id === deliveryId);
      const running = deliveries?.find((item) => item.status === "running" && item.turnId);
      const state = (): ScreenAskReplies["state"] => {
        if (delivery?.status === "queued") return "queued";
        if (delivery?.status === "failed") return "failed";
        if (rows === null) return "unavailable";
        if (!rows || activeTurns()[agentId] || delivery?.status === "starting" || delivery?.status === "running")
          return "working";
        if (last?.author === "you" && failedTurns()[agentId]) return "failed";
        return "idle";
      };
      return {
        ...target,
        messages: rows?.slice(-AGENT_DOCK_LIMITS.messages).map((row) => dockMessage(asOwn(row))) ?? [],
        state: state(),
        ...(running?.turnId ? { running: { deliveryId: running.id, turnId: running.turnId } } : {}),
        wait: approval ? "approval" : prompt?.type === "prompt" ? "question" : prompt ? "takeover" : null,
      };
    },
    { equals: sameData },
  );

  createEffect(replies, (next) => {
    if (next)
      void screenAskPort()
        .screenAsk.publishReplies(next)
        .catch(() => undefined);
  });

  return null;
}
