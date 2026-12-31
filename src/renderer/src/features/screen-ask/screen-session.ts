import type { ChatWindowTarget, QueueDelivery, ScreenAskReplies } from "@openbot/contracts/ipc";
import type { TextValue } from "@openbot/ui/text";
import type { createVoiceConversation } from "../conversation/stores/voice-conversation-store";
import type { ScreenAskPort } from "./screen-ask-port";

type Voice = ReturnType<typeof createVoiceConversation>;

function screenPhrase(text: string): string {
  return text
    .trim()
    .replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, "")
    .replace(/['‘’ʻʼ]/gu, "")
    .toLowerCase();
}

export function screenStopCommand(text: string, localWord: string): boolean {
  const phrase = screenPhrase(text);
  return phrase === "stop" || phrase === screenPhrase(localWord);
}

export function screenEndCommand(text: string, localEnd: string): boolean {
  const phrase = screenPhrase(text);
  return (
    /^(?:(?:end|close) glide|hang up|end (?:the )?call|end screen mode)$/u.test(phrase) ||
    phrase === screenPhrase(localEnd)
  );
}

export function microphoneLabel(voice: Voice, t: TextValue["t"]): string {
  return voice.muted() ? t("conversation.voice.talkMode.open") : t("conversation.voice.mute");
}

export function voiceStatus(voice: Voice, { t, format }: Pick<TextValue, "t" | "format">, starting: string): string {
  if (voice.phase() === "thinking") return t("composer.voice.transcribing");
  if (voice.phase() !== "starting") return t("conversation.voice.phase.listening");
  const progress = voice.downloadProgress();
  return progress === null ? starting : t("conversation.voice.downloading", { progress: format.number(progress) });
}

export function screenSessionTasks(port: ScreenAskPort, { agentId, serverId }: ChatWindowTarget) {
  const sent = new Set<string>();
  const stopOnStart = new Set<string>();
  let running: ScreenAskReplies["running"];

  async function deliveries(ids: ReadonlySet<string>): Promise<QueueDelivery[]> {
    const active = await port.agent.listActiveQueues([agentId], serverId).catch(() => null);
    const queue =
      !active || active.omitted.includes(agentId)
        ? await port.agent.listQueue(agentId, serverId)
        : active.queues.find((row) => row.agentId === agentId);
    return (queue?.deliveries ?? []).filter(
      (row) => row.recipientAgentId === agentId && row.sender.kind === "user" && ids.has(row.id),
    );
  }

  async function followUp(deliveryId: string, cancelled: () => boolean): Promise<void> {
    sent.add(deliveryId);
    if (sent.size < 2) return;
    const queue = await deliveries(sent);
    if (cancelled() || !queue.some((item) => item.id === deliveryId && item.status === "queued" && !item.steerFallback))
      return;
    const expectedTurnId = queue.find((item) => item.status === "running")?.turnId;
    if (expectedTurnId) await port.agent.steerQueuedMessage({ agentId, deliveryId, expectedTurnId }, serverId);
  }

  async function interrupt(turnId: string) {
    await Promise.all([port.screenAsk.stopControl(), port.agent.interrupt({ agentId, turnId }, serverId)]);
  }

  async function observe(next: ScreenAskReplies["running"]) {
    running = next;
    if (next && stopOnStart.delete(next.deliveryId)) await interrupt(next.turnId);
  }

  async function stopRequests(ids: ReadonlySet<string>, retry = true): Promise<void> {
    if (!ids.size) return;
    const queue = await deliveries(ids);
    const turns = new Set<string>();
    const actions: Promise<void>[] = [];
    for (const item of queue) {
      if (item.status === "queued") {
        actions.push(
          port.agent.cancelQueuedMessage({ agentId, deliveryId: item.id }, serverId).catch(async (error) => {
            if (!retry) throw error;
            await stopRequests(new Set([item.id]), false);
          }),
        );
      } else if (item.status === "starting" || item.status === "running") {
        if (item.turnId) turns.add(item.turnId);
        else stopOnStart.add(item.id);
      }
    }
    if (running && stopOnStart.delete(running.deliveryId)) turns.add(running.turnId);
    for (const turnId of turns) actions.push(interrupt(turnId));
    await Promise.all(actions);
  }

  async function stop(inFlight: Promise<string> | undefined): Promise<void> {
    const settled = stopRequests(new Set(sent));
    const pending = inFlight?.then(
      (id) => {
        sent.add(id);
        return stopRequests(new Set([id]));
      },
      () => undefined,
    );
    await Promise.all([settled, pending]);
  }

  return { followUp, observe, stop };
}
