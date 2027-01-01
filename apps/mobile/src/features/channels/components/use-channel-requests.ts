import { openRequestId } from "@openbot/contracts/ipc";
import type { Href } from "expo-router";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import {
  selectLiveState,
  useLiveKeySubscription,
  useThreadWaits,
} from "@/features/workspace/components/use-live-workspace";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import type { MobileAgentActivity, MobileAgentWaitReason } from "@/features/workspace/model/agent-activity";
import { type ChannelRequest, channelRequests, heaviestRequest, waitOutsideChannels } from "../model/channel-requests";
import { useChannelSubscription } from "./use-channels";
import { waitingChannelHref } from "./use-waiting-channel";

export interface ChannelRequests {
  live: readonly ChannelRequest[];
  known: ReadonlyMap<string, ChannelRequest>;
}

const NO_REQUESTS: ChannelRequests = { live: [], known: new Map() };

export function useChannelRequests(serverId: string): ChannelRequests {
  const { channelStore, subscribe } = useChannelSubscription(serverId);
  const waits = useThreadWaits(serverId);
  const select = useCallback(
    () => (waits.length === 0 ? "" : JSON.stringify(channelRequests(channelStore.get(serverId), waits))),
    [channelStore, serverId, waits],
  );
  const key = useSyncExternalStore(subscribe, select);
  const kept = useRef({ serverId, requests: NO_REQUESTS });
  return useMemo(() => {
    const live: ChannelRequest[] = key ? JSON.parse(key) : [];
    const { known } = kept.current.serverId === serverId ? kept.current.requests : NO_REQUESTS;
    if (live.length === 0 && known.size === 0) return NO_REQUESTS;
    const waiting = new Set(waits.map((wait) => openRequestId(wait.reason, wait.agentId, wait.requestId)));
    const requests = {
      live,
      known: new Map([
        ...[...known].filter(([id]) => !waiting.has(id)),
        ...live.map((request) => [request.id, request] as const),
      ]),
    };
    kept.current = { serverId, requests };
    return requests;
  }, [key, serverId, waits]);
}

export function useChannelWaitReason(
  serverId: string,
  channelId: string,
): { reason: MobileAgentWaitReason; href: Href } | null {
  const { channelStore, subscribe } = useChannelSubscription(serverId);
  const waits = useThreadWaits(serverId);
  const select = useCallback(() => {
    if (waits.length === 0) return "";
    const request = heaviestRequest(
      channelRequests(channelStore.get(serverId), waits).filter((item) => item.channelId === channelId),
    );
    return request ? JSON.stringify(request) : "";
  }, [channelStore, serverId, channelId, waits]);
  const key = useSyncExternalStore(subscribe, select);
  return useMemo(() => {
    if (!key) return null;
    const request: ChannelRequest = JSON.parse(key);
    return { reason: request.reason, href: channelRequestHref(request, serverId) };
  }, [key, serverId]);
}

export function channelRequestHref(request: ChannelRequest, serverId: string): Href {
  return waitingChannelHref({ id: request.channelId, sideThreadId: request.sideThreadId }, serverId, request.agentId, {
    phase: "waiting",
    reason: request.reason,
  });
}

export function useActivityOutsideChannels(
  agent: { id: string; serverId: string },
  activity: MobileAgentActivity | undefined,
): MobileAgentActivity | undefined {
  const { channelStore, subscribe } = useChannelSubscription(agent.serverId);
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const subscribeWaits = useLiveKeySubscription(liveState, "threadWaitsByServer");
  const subscribeBoth = useCallback(
    (listener: () => void) => {
      const stops = [subscribe(listener), subscribeWaits(listener)];
      return () => {
        for (const stop of stops) stop();
      };
    },
    [subscribe, subscribeWaits],
  );
  const threadId = activity?.phase === "waiting" ? activity.threadId : undefined;
  const select = useCallback(() => {
    if (!threadId) return "own";
    const waits = liveState.get().threadWaitsByServer[agent.serverId] ?? [];
    return waitOutsideChannels(channelStore.get(agent.serverId), waits, agent.id, threadId);
  }, [channelStore, liveState, agent.serverId, agent.id, threadId]);
  const found = useSyncExternalStore(subscribeBoth, select);
  return useMemo(() => {
    if (!activity || found === "own") return activity;
    if (found === "none") return { turnId: activity.turnId, phase: "working", detail: null };
    const wait: { threadId: string; reason: MobileAgentWaitReason } = JSON.parse(found);
    return { turnId: null, phase: "waiting", detail: null, ...wait };
  }, [activity, found]);
}
