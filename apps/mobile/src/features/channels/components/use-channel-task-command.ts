import { type AgentRuntimeChannelTurn, type ChannelTask, cancelEndsOtherChannelWork } from "@openbot/contracts/ipc";
import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useRef, useState } from "react";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { selectLiveState } from "@/features/workspace/components/use-live-workspace";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { haptics } from "@/shared/lib/haptics";
import { showConfirmSheet } from "@/shared/lib/state-feedback";
import { useText } from "@/shared/lib/text";
import { ChannelHistoryRefreshError, type MobileChannelStore } from "../model/channel-store";
import { channelTaskActive } from "../model/channel-task-actions";

export type ChannelTaskCommandType = "stop" | "resume" | "reassign" | "cancel" | "retry-now" | "pause-retry";

export function useChannelTaskCommand({
  store,
  serverId,
  channelId,
  online,
  archived,
  tasks,
}: {
  store: MobileChannelStore;
  serverId: string;
  channelId: string;
  online: boolean;
  archived: boolean | undefined;
  tasks: readonly ChannelTask[];
}) {
  const { t, errorMessage } = useText();
  const { interruptTurn } = useMobileWorkspaceActions();
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const [pending, setPending] = useState(false);
  const [historyPending, setHistoryPending] = useState(false);
  const lock = useRef(false);
  const operations = useRef(new Map<string, string>());
  const refreshHistory = useCallback(async () => {
    if (lock.current || !online) return;
    lock.current = true;
    setPending(true);
    try {
      await store.refreshHistory(serverId, channelId, t("mobile.channel.actions.historyStale"));
      setHistoryPending(false);
      void haptics.notification("success");
    } catch (cause) {
      showFailureAlert(
        cause,
        "team",
        t("mobile.channel.actions.refreshFailedTitle"),
        errorMessage(cause, t("mobile.channel.actions.refreshFailed")),
      );
    } finally {
      lock.current = false;
      setPending(false);
    }
  }, [store, serverId, channelId, online, t, errorMessage]);
  const run = useCallback(
    async (
      target: string | readonly string[],
      type: ChannelTaskCommandType,
      recipientAgentId: string | null = null,
      ownTurns: readonly AgentRuntimeChannelTurn[] = [],
    ) => {
      const ids = typeof target === "string" ? [target] : target;
      if (lock.current || historyPending || !online || archived !== false || ids.length + ownTurns.length === 0) return;
      lock.current = true;
      setPending(true);
      let signature = "";
      let sent = 0;
      try {
        for (const taskId of ids) {
          const current = store
            .peek(serverId)
            ?.pages.get(channelId)
            ?.tasks.find((item) => item.id === taskId);
          const task = type === "stop" ? current : tasks.find((item) => item.id === taskId);
          if (!task || task.revision !== current?.revision || task.state !== current.state) continue;
          if (type === "stop" && !channelTaskActive(current)) continue;
          signature = JSON.stringify([serverId, channelId, taskId, task.revision, type, recipientAgentId]);
          const operationId = operations.current.get(signature) ?? Crypto.randomUUID();
          operations.current.set(signature, operationId);
          const common = { operationId, channelId, taskId };
          await store.command(
            serverId,
            type === "retry-now" || type === "pause-retry"
              ? { ...common, type, revision: task.revision }
              : { ...common, type, recipientAgentId },
            { waitForRefresh: true },
          );
          operations.current.delete(signature);
          sent += 1;
        }
        const channelTurns = liveState.get().channelTurnsByServer[serverId] ?? [];
        const running = ownTurns.filter(({ turnId }) => channelTurns.some((turn) => turn.turnId === turnId));
        await Promise.all(running.map(({ agentId, turnId }) => interruptTurn(agentId, turnId, serverId)));
        sent += running.length;
        if (sent > 0) void haptics.notification("success");
      } catch (cause) {
        const historyStale = cause instanceof ChannelHistoryRefreshError;
        if (historyStale) {
          operations.current.delete(signature);
          setHistoryPending(true);
        }
        showFailureAlert(
          cause,
          "team",
          t(historyStale ? "mobile.channel.actions.refreshFailedTitle" : "mobile.channel.actions.changeFailedTitle"),
          errorMessage(cause, t("mobile.channel.actions.changeFailed")),
        );
      } finally {
        lock.current = false;
        setPending(false);
      }
    },
    [store, serverId, channelId, online, archived, tasks, historyPending, t, errorMessage, interruptTurn, liveState],
  );
  const latestRun = useRef(run);
  useEffect(() => {
    latestRun.current = run;
  }, [run]);
  const command = useCallback(
    async (...args: Parameters<typeof run>) => {
      const [target, type] = args;
      const pageTasks = store.peek(serverId)?.pages.get(channelId)?.tasks ?? [];
      const ids = typeof target === "string" ? [target] : target;
      if (type !== "cancel" || !ids.some((id) => cancelEndsOtherChannelWork(pageTasks, id))) return run(...args);
      showConfirmSheet(t("mobile.channel.task.cancel"), t("mobile.channel.task.confirmRequest"), [
        { text: t("common.back"), style: "cancel" },
        { text: t("mobile.channel.task.cancel"), style: "destructive", onPress: () => void latestRun.current(...args) },
      ]);
    },
    [run, store, serverId, channelId, t],
  );
  return { pending, historyPending, refreshHistory, command };
}
