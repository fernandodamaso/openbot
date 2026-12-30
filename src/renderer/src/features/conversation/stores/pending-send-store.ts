import { type ConversationPage, LOCAL_SERVER_ID } from "@openbot/contracts/ipc";
import type { AgentMessage } from "@openbot/ui/data";
import { currentText } from "@openbot/ui/text";
import { errorReference } from "@openbot/user-errors";
import { createStore, onCleanup } from "solid-js";
import { formatMessageTime } from "../../../app-message-projection";
import { composerDraftKey } from "../conversation-keys";
import type { ComposerDraft, ConversationTarget, SendMessageResult } from "../conversation-types";
import {
  changedSavedSend,
  deletedSavedSendId,
  deleteSavedSend,
  readSavedSend,
  readSavedSends,
  type SavedSend,
  writeSavedSend,
} from "./pending-send-storage";

export const PENDING_SEND_ID_PREFIX = "pending:";

type PendingSendState = "waiting" | "sending" | "expired" | "failed" | "sent";

type UnsentDraft = Pick<ComposerDraft, "text" | "attachments"> & Pick<PendingSend, "channel">;

export interface PendingSend {
  clientMessageId: string;
  target: ConversationTarget;
  channel: boolean;
  draft: ComposerDraft;
  text: string;
  createdAt: string;
  approvedAt: string | null;
  firstAttemptAt: string | null;
  held: boolean;
  state: PendingSendState;
  messageId: string | null;
  error: string | null;
  errorReference: string | null;
  retrySafe: boolean;
  unconfirmed: boolean;
  voiceRecordingDraftId: string | null;
  spoken: boolean;
  queued: boolean;
  sentDuringWelcome: boolean;
  late: boolean;
  starting: boolean;
}

type DeliverPendingSend = (send: PendingSend) => Promise<SendMessageResult>;

export type PendingSendOutcome = "sent" | "unconfirmed" | { clientMessageId: string; error: string | null };

export interface PendingSendDelivery {
  deliver: DeliverPendingSend;
  online: () => boolean;
  onFailed: () => void;
  onResult?: ((outcome: PendingSendOutcome) => void) | undefined;
}

export function deliveryUncertain(error: unknown): boolean {
  const reference = errorReference(error);
  return !reference || !/^(?:http|host)\/(?!408)4[0-9]{2}(?:\/|$)/u.test(reference);
}

export interface PendingSendServer {
  online: boolean;
  repeatSafe: boolean | null;
}

export interface PendingSendLink {
  accountId: string;
  server: (serverId: string) => PendingSendServer;
  send: (send: PendingSend) => Promise<SendMessageResult | { delivered: true }>;
}

export type PendingSendSaving = "restore" | "window";

const PENDING_SEND_QUESTION_AGE_MS = 24 * 60 * 60 * 1000;

const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;

const START_GRACE_MS = 3000;

const QUEUED_REVEAL_MS = 400;

const CONNECTION_RETRY_FIRST_MS = 1_000;

const CONNECTION_RETRY_MAX_MS = 16_000;

const CONNECTION_RETRY_LIMIT = 6;

function connectionRetryDelay(attempt: number): number {
  return Math.min(CONNECTION_RETRY_FIRST_MS * 2 ** attempt, CONNECTION_RETRY_MAX_MS);
}

export function pendingSendRetrySafe(send: PendingSend, now = Date.now()): boolean {
  return send.firstAttemptAt === null || (send.retrySafe && now - Date.parse(send.firstAttemptAt) < RETRY_WINDOW_MS);
}

function pendingSendExpired(send: PendingSend, now = Date.now()): boolean {
  return now - Date.parse(send.approvedAt ?? send.createdAt) >= PENDING_SEND_QUESTION_AGE_MS;
}

export function absentSentMessageIds(
  page: Pick<ConversationPage, "messages" | "pageInfo">,
  messageIds: readonly string[],
  sentSince: number,
): string[] {
  const oldest = page.messages[0];
  const reachesSend = !page.pageInfo.hasOlder || (oldest !== undefined && Date.parse(oldest.createdAt) <= sentSince);
  if (!reachesSend) return [];
  const pageIds = new Set(page.messages.map((message) => message.id));
  return messageIds.filter((messageId) => !pageIds.has(messageId));
}

export function pendingSendRestorable({ draft }: PendingSend): boolean {
  return draft.text.trim() !== "" || draft.attachments.length > 0;
}

function pendingSendHeld(send: PendingSend): boolean {
  return send.state === "waiting" && send.held;
}

function pendingSendMovable(send: PendingSend): boolean {
  return pendingSendHeld(send) && pendingSendRestorable(send) && send.firstAttemptAt === null;
}

function pendingSendRemovable(send: PendingSend): boolean {
  return send.state === "failed" || send.state === "expired" || pendingSendHeld(send);
}

export function pendingSendHoldsQueue(send: PendingSend): boolean {
  return send.state !== "sent" && !send.unconfirmed;
}

function savedSend(send: PendingSend, accountId: string, inOtherWindow: boolean): SavedSend {
  return {
    inOtherWindow,
    accountId,
    clientMessageId: send.clientMessageId,
    target: send.target,
    channel: send.channel,
    draft: send.draft,
    text: send.text,
    createdAt: send.createdAt,
    approvedAt: send.approvedAt,
    firstAttemptAt: send.firstAttemptAt,
    retrySafe: send.retrySafe,
    failed: send.state === "failed",
    voiceRecordingDraftId: send.voiceRecordingDraftId,
    spoken: send.spoken,
  };
}

function restoredSend(saved: SavedSend): PendingSend {
  return {
    clientMessageId: saved.clientMessageId,
    target: saved.target,
    channel: saved.channel,
    draft: saved.draft,
    text: saved.text,
    createdAt: saved.createdAt,
    approvedAt: saved.approvedAt,
    firstAttemptAt: saved.firstAttemptAt,
    retrySafe: saved.retrySafe,
    voiceRecordingDraftId: saved.voiceRecordingDraftId,
    spoken: saved.spoken,
    state: saved.failed ? "failed" : "waiting",
    held: !saved.failed,
    messageId: null,
    error: null,
    errorReference: null,
    unconfirmed: false,
    queued: false,
    sentDuringWelcome: false,
    late: false,
    starting: false,
  };
}

export function createPendingSendStore(saving: PendingSendSaving) {
  const queues = new Map<string, PendingSend[]>();
  const [sends, setSends] = createStore<Record<string, PendingSend[]>>({});
  const deliverers = new Map<string, PendingSendDelivery>();
  const connectionRetries = new Map<string, number>();
  const connectionTimers = new Map<string, number>();
  const savedIds = new Set<string>();
  let link: PendingSendLink | null = null;
  let listed: { accountId: string; serverIds: ReadonlySet<string> } | null = null;
  let closed = false;

  function save(send: PendingSend): void {
    if (send.state === "sent" || send.unconfirmed) {
      forget(send);
      return;
    }
    const accountId = link?.accountId;
    if (!accountId || send.target.serverId === LOCAL_SERVER_ID) return;
    if (writeSavedSend(savedSend(send, accountId, saving === "window"))) savedIds.add(send.clientMessageId);
  }

  function forget(send: PendingSend): void {
    if (savedIds.delete(send.clientMessageId)) deleteSavedSend(send.clientMessageId);
  }

  function report(send: PendingSend, outcome: PendingSendOutcome): void {
    deliverers.get(send.clientMessageId)?.onResult?.(outcome);
  }

  function drop(key: string, send: PendingSend): void {
    report(send, "unconfirmed");
    deliverers.delete(send.clientMessageId);
    stopConnectionWait(send.clientMessageId);
    forget(send);
    queues.set(
      key,
      (queues.get(key) ?? []).filter((item) => item !== send),
    );
  }

  function serverFor(send: PendingSend): PendingSendServer {
    if (link && send.target.serverId !== LOCAL_SERVER_ID) return link.server(send.target.serverId);
    return { online: deliverers.get(send.clientMessageId)?.online() ?? false, repeatSafe: null };
  }

  function savedElsewhere(send: PendingSend): SavedSend | "missing" | null {
    if (!savedIds.has(send.clientMessageId)) return null;
    const saved = readSavedSend(send.clientMessageId);
    if (saved === "unavailable") return null;
    return saved === "missing" ? saved : saved.entry;
  }

  function follow(send: PendingSend, saved: SavedSend): PendingSendState {
    const savedApproval = saved.approvedAt ?? "";
    const ownApproval = send.approvedAt ?? "";
    if (savedApproval < ownApproval) return send.state;
    if (saved.failed && send.state === "waiting") {
      stopConnectionWait(send.clientMessageId);
      send.approvedAt = saved.approvedAt;
      send.firstAttemptAt = saved.firstAttemptAt ?? send.firstAttemptAt;
      send.retrySafe = saved.retrySafe;
      send.state = "failed";
      send.held = false;
    } else if (!saved.failed && savedApproval > ownApproval && send.state !== "sending" && send.state !== "sent") {
      send.approvedAt = saved.approvedAt;
      send.error = null;
      send.errorReference = null;
      if (send.state !== "waiting") send.held = true;
      send.state = "waiting";
    }
    return send.state;
  }

  function finishElsewhere(key: string, send: PendingSend): void {
    drop(key, send);
    publish(key);
    pump(key);
  }

  function hold(key: string): boolean {
    const waiting = (queues.get(key) ?? []).filter((send) => send.state === "waiting" && !send.held);
    if (waiting.length === 0) return false;
    for (const send of waiting) {
      send.held = true;
      report(send, "unconfirmed");
    }
    publish(key);
    return true;
  }

  function publish(key: string): void {
    const queue = (queues.get(key) ?? []).map((send) => ({ ...send }));
    setSends((current) => {
      current[key] = queue;
    });
  }

  const find = (key: string, clientMessageId: string) =>
    queues.get(key)?.find((send) => send.clientMessageId === clientMessageId);

  function pump(key: string, trackedSend?: PendingSend): { saved: boolean; published: boolean } {
    if (closed) return { saved: false, published: false };
    const queue = queues.get(key) ?? [];
    if (queue.some((send) => send.state === "sending")) return { saved: false, published: false };
    const next = queue.find(pendingSendHoldsQueue);
    if (next?.state !== "waiting" || connectionTimers.has(next.clientMessageId))
      return { saved: false, published: false };
    const remote = next.target.serverId !== LOCAL_SERVER_ID;
    const elsewhere = savedElsewhere(next);
    if (elsewhere === "missing") {
      finishElsewhere(key, next);
      return { saved: false, published: true };
    }
    if (elsewhere) {
      next.firstAttemptAt = elsewhere.firstAttemptAt ?? next.firstAttemptAt;
      if (follow(next, elsewhere) === "failed") {
        publish(key);
        return { saved: false, published: true };
      }
    }
    if (remote && pendingSendExpired(next)) {
      next.state = "expired";
      next.held = false;
      publish(key);
      return { saved: false, published: true };
    }
    const delivery = deliverers.get(next.clientMessageId);
    const server = serverFor(next);
    const linked = remote ? link : null;
    const canDeliver = delivery && (!next.held || !linked) ? delivery.deliver : linked?.send;
    if (!canDeliver || (linked && !server.online) || (next.firstAttemptAt && linked && server.repeatSafe === null)) {
      return { saved: false, published: hold(key) };
    }
    if (server.repeatSafe !== null) next.retrySafe = next.channel || server.repeatSafe;
    if (!pendingSendRetrySafe(next)) {
      next.state = "failed";
      next.held = false;
      next.retrySafe = false;
      report(next, "unconfirmed");
      save(next);
      publish(key);
      return { saved: next === trackedSend, published: true };
    }
    const earlierAttemptAt = next.firstAttemptAt;
    next.state = "sending";
    next.firstAttemptAt = earlierAttemptAt ?? new Date().toISOString();
    next.error = null;
    next.errorReference = null;
    save(next);
    publish(key);
    void canDeliver({ ...next })
      .catch((error: unknown) => {
        const { t, errorDetails } = currentText();
        const fallback = t("chat.send.failed");
        const details = errorDetails(error, fallback);
        return {
          error: details.message === fallback ? null : details.message,
          reference: details.reference,
          deliveryUncertain: deliveryUncertain(error),
        };
      })
      .then((result) => {
        if (find(key, next.clientMessageId) !== next) {
          if ("delivered" in result || "messageId" in result) deleteSavedSend(next.clientMessageId);
          return;
        }
        const repeatedChannelSend = "unconfirmed" in result && next.channel && earlierAttemptAt !== null;
        if ("delivered" in result || repeatedChannelSend) {
          drop(key, next);
          publish(key);
          pump(key);
          return;
        }
        const latest = "messageId" in result ? null : savedElsewhere(next);
        if (latest === "missing") {
          finishElsewhere(key, next);
          return;
        }
        if ("messageId" in result) {
          report(next, "sent");
          deliverers.delete(next.clientMessageId);
          connectionRetries.delete(next.clientMessageId);
          next.state = "sent";
          next.messageId = result.messageId;
          next.starting = !next.queued;
          if (next.starting)
            window.setTimeout(() => {
              if (find(key, next.clientMessageId) !== next) return;
              next.starting = false;
              publish(key);
            }, START_GRACE_MS);
        } else if ("unconfirmed" in result) {
          next.state = "failed";
          next.retrySafe = false;
          next.unconfirmed = true;
          report(next, "unconfirmed");
          delivery?.onFailed();
        } else {
          if ("notDelivered" in result && result.notDelivered) next.firstAttemptAt = earlierAttemptAt;
          const again =
            ("connectionDrop" in result && result.connectionDrop) || ("notDelivered" in result && result.notDelivered);
          if (again && pendingSendRetrySafe(next)) {
            next.state = "waiting";
            const waits = !latest || follow(next, latest) === "waiting";
            if (waits && !waitForConnection(key, next)) failAfterConnectionDrop(next);
          } else {
            next.state = "failed";
            next.error = result.error;
            next.errorReference = result.reference ?? null;
            const uncertain = again || ("deliveryUncertain" in result && result.deliveryUncertain === true);
            report(next, uncertain ? "unconfirmed" : { clientMessageId: next.clientMessageId, error: result.error });
            delivery?.onFailed();
          }
        }
        if (next.state !== "waiting") next.held = false;
        save(next);
        publish(key);
        pump(key);
      });
    return { saved: next === trackedSend, published: true };
  }

  function holdsForServer(send: PendingSend): boolean {
    return link !== null && send.target.serverId !== LOCAL_SERVER_ID && !serverFor(send).online;
  }

  function waitForConnection(key: string, send: PendingSend): boolean {
    const id = send.clientMessageId;
    if (holdsForServer(send)) {
      connectionRetries.delete(id);
      send.state = "waiting";
      send.held = true;
      report(send, "unconfirmed");
      return true;
    }
    const attempt = connectionRetries.get(id) ?? 0;
    if (attempt >= CONNECTION_RETRY_LIMIT) return false;
    connectionRetries.set(id, attempt + 1);
    send.state = "waiting";
    connectionTimers.set(
      id,
      window.setTimeout(() => {
        connectionTimers.delete(id);
        if (find(key, id) !== send || send.state !== "waiting") return;
        if (savedElsewhere(send) === "missing") {
          finishElsewhere(key, send);
          return;
        }
        if (!serverFor(send).online && !waitForConnection(key, send)) {
          failAfterConnectionDrop(send);
          save(send);
        }
        publish(key);
        pump(key);
      }, connectionRetryDelay(attempt)),
    );
    return true;
  }

  function failAfterConnectionDrop(send: PendingSend): void {
    connectionRetries.delete(send.clientMessageId);
    send.state = "failed";
    send.error = currentText().t("chat.send.connectionLost");
    send.errorReference = null;
    send.held = false;
    report(send, "unconfirmed");
    deliverers.get(send.clientMessageId)?.onFailed();
  }

  function stopConnectionWait(clientMessageId: string): void {
    window.clearTimeout(connectionTimers.get(clientMessageId));
    connectionTimers.delete(clientMessageId);
    connectionRetries.delete(clientMessageId);
  }

  function add(
    target: ConversationTarget,
    input: Pick<PendingSend, "draft" | "text" | "retrySafe"> &
      Partial<Pick<PendingSend, "channel" | "voiceRecordingDraftId" | "spoken" | "queued" | "sentDuringWelcome">>,
    delivery: PendingSendDelivery,
  ): void {
    const key = composerDraftKey(target);
    const send: PendingSend = {
      channel: false,
      voiceRecordingDraftId: null,
      spoken: false,
      queued: false,
      sentDuringWelcome: false,
      ...input,
      target: { agentId: target.agentId, serverId: target.serverId },
      approvedAt: null,
      firstAttemptAt: null,
      held: false,
      starting: false,
      late: false,
      unconfirmed: false,
      clientMessageId: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      state: "waiting",
      messageId: null,
      error: null,
      errorReference: null,
    };
    deliverers.set(send.clientMessageId, delivery);
    queues.set(key, [...(queues.get(key) ?? []), send]);
    if (send.queued)
      window.setTimeout(() => {
        if (find(key, send.clientMessageId) !== send || send.state === "sent") return;
        send.late = true;
        publish(key);
      }, QUEUED_REVEAL_MS);
    const pumped = pump(key, send);
    if (!pumped.saved && find(key, send.clientMessageId) === send) save(send);
    if (!pumped.published) publish(key);
  }

  function retry(target: ConversationTarget, clientMessageId: string): void {
    const key = composerDraftKey(target);
    const send = find(key, clientMessageId);
    if (send?.state !== "expired" && (send?.state !== "failed" || send.unconfirmed)) return;
    if (!pendingSendRetrySafe(send)) {
      send.state = "failed";
      send.retrySafe = false;
      save(send);
      publish(key);
      return;
    }
    stopConnectionWait(clientMessageId);
    send.approvedAt = new Date().toISOString();
    send.state = "waiting";
    send.error = null;
    send.errorReference = null;
    save(send);
    publish(key);
    pump(key);
  }

  function confirm(target: ConversationTarget, clientMessageId: string, messageId: string): void {
    const key = composerDraftKey(target);
    const send = find(key, clientMessageId);
    if (send?.state !== "failed" || !send.unconfirmed) return;
    deliverers.delete(clientMessageId);
    send.state = "sent";
    send.unconfirmed = false;
    send.messageId = messageId;
    publish(key);
    pump(key);
  }

  function remove(target: ConversationTarget, clientMessageId: string): PendingSend | undefined {
    const key = composerDraftKey(target);
    const send = find(key, clientMessageId);
    if (!send || !pendingSendRemovable(send)) return undefined;
    drop(key, send);
    publish(key);
    pump(key);
    return send;
  }

  function unconfirmAbsent(target: ConversationTarget, absentIds: ReadonlySet<string>): void {
    const key = composerDraftKey(target);
    const absent = (queues.get(key) ?? []).filter(
      (send) => send.state === "sent" && send.messageId !== null && absentIds.has(send.messageId),
    );
    if (absent.length === 0) return;
    for (const send of absent) {
      send.state = "failed";
      send.retrySafe = false;
      send.unconfirmed = true;
      send.starting = false;
    }
    publish(key);
  }

  function connect(next: PendingSendLink | null): void {
    const account = link?.accountId;
    const changed = next?.accountId !== account;
    if (account !== undefined && changed) unloadRemote();
    link = next;
    if (next && changed) {
      restore(next.accountId);
      for (const send of [...queues.values()].flat()) if (!savedIds.has(send.clientMessageId)) save(send);
    }
    resume();
  }

  function unloadRemote(): void {
    for (const [key, queue] of queues) {
      const kept = queue.filter((send) => send.target.serverId === LOCAL_SERVER_ID);
      if (kept.length === queue.length) continue;
      for (const send of queue) {
        if (kept.includes(send)) continue;
        report(send, "unconfirmed");
        deliverers.delete(send.clientMessageId);
        stopConnectionWait(send.clientMessageId);
        savedIds.delete(send.clientMessageId);
      }
      queues.set(key, kept);
      publish(key);
    }
  }

  function resume(): void {
    for (const key of queues.keys()) pump(key);
  }

  function goneServer(saved: SavedSend): boolean {
    return listed?.accountId === saved.accountId && !listed.serverIds.has(saved.target.serverId);
  }

  function restore(accountId: string): void {
    if (saving !== "restore") return;
    for (const saved of readSavedSends()) {
      if (saved.accountId !== accountId) continue;
      if (goneServer(saved)) deleteSavedSend(saved.clientMessageId);
      else take(saved);
    }
  }

  function take(saved: SavedSend): void {
    const key = composerDraftKey(saved.target);
    const known = find(key, saved.clientMessageId);
    if (known) {
      if (!savedIds.has(saved.clientMessageId)) return;
      follow(known, saved);
      publish(key);
      return;
    }
    const send = restoredSend(saved);
    savedIds.add(saved.clientMessageId);
    queues.set(key, [...(queues.get(key) ?? []), send]);
    if (saved.inOtherWindow) save(send);
    publish(key);
  }

  function dropFinishedElsewhere(clientMessageId: string): void {
    for (const key of queues.keys()) {
      const send = find(key, clientMessageId);
      if (!send || send.state === "sending" || send.state === "sent") continue;
      finishElsewhere(key, send);
    }
  }

  function takeSavedChange(event: StorageEvent): void {
    const finishedId = deletedSavedSendId(event);
    if (finishedId) {
      dropFinishedElsewhere(finishedId);
      return;
    }
    const saved = changedSavedSend(event);
    if (!saved || saved.inOtherWindow || saved.accountId !== link?.accountId) return;
    take(saved);
    pump(composerDraftKey(saved.target));
  }

  function leaveToMainWindow(): void {
    const accountId = link?.accountId;
    if (!accountId) return;
    for (const send of [...queues.values()].flat())
      if (savedIds.has(send.clientMessageId) && savedElsewhere(send) !== "missing")
        writeSavedSend(savedSend(send, accountId, false));
  }

  if (saving === "restore") window.addEventListener("storage", takeSavedChange);
  if (saving === "window") window.addEventListener("pagehide", leaveToMainWindow);
  onCleanup(() => {
    window.removeEventListener("storage", takeSavedChange);
    window.removeEventListener("pagehide", leaveToMainWindow);
    closed = true;
    link = null;
    for (const timer of connectionTimers.values()) window.clearTimeout(timer);
    connectionTimers.clear();
  });

  function dropRemote(matches: (send: PendingSend) => boolean): PendingSend[] {
    const dropped: PendingSend[] = [];
    for (const [key, queue] of queues) {
      const removed = queue.filter((send) => send.target.serverId !== LOCAL_SERVER_ID && matches(send));
      if (removed.length === 0) continue;
      for (const send of removed) drop(key, send);
      dropped.push(...removed);
      publish(key);
    }
    return dropped;
  }

  function forgetServer(serverId: string): void {
    dropRemote((send) => send.target.serverId === serverId);
  }

  function keepServers(accountId: string, serverIds: readonly string[]): void {
    const current = { accountId, serverIds: new Set(serverIds) };
    listed = current;
    if (link?.accountId === accountId) dropRemote((send) => !current.serverIds.has(send.target.serverId));
    if (saving !== "restore") return;
    for (const saved of readSavedSends()) if (goneServer(saved)) deleteSavedSend(saved.clientMessageId);
  }

  function takeMovable(serverId: string, fits: (send: PendingSend) => boolean): PendingSend[] {
    return dropRemote((send) => send.target.serverId === serverId && pendingSendMovable(send) && fits(send));
  }

  function countOn(serverId: string, matches: (send: PendingSend) => boolean): number {
    return Object.values(sends)
      .flat()
      .filter((send) => send.target.serverId === serverId && matches(send)).length;
  }

  function holdsDraft(draftId: string): boolean {
    return [...queues.values()]
      .flat()
      .some(
        (send) =>
          send.state !== "sent" &&
          (send.voiceRecordingDraftId === draftId || send.draft.attachments.some(({ id }) => id === draftId)),
      );
  }

  const heldCount = (serverId: string) => countOn(serverId, pendingSendHeld);
  const movableCount = (serverId: string) => countOn(serverId, pendingSendMovable);

  function settle(target: ConversationTarget, drawnIds: ReadonlySet<string>): void {
    const key = composerDraftKey(target);
    const queue = queues.get(key) ?? [];
    const drawn = (send: PendingSend) =>
      (send.state === "sent" || send.unconfirmed) && send.messageId !== null && drawnIds.has(send.messageId);
    if (!queue.some(drawn)) return;
    queues.set(
      key,
      queue.filter((send) => !drawn(send)),
    );
    publish(key);
  }

  function unsentDrafts(): Record<string, UnsentDraft[]> {
    return Object.fromEntries(
      Object.entries(sends).flatMap(([key, queue]) => {
        const unsent = queue
          .filter((send) => pendingSendHoldsQueue(send) && !savedIds.has(send.clientMessageId))
          .map((send) => ({ text: send.draft.text, attachments: send.draft.attachments, channel: send.channel }));
        return unsent.length ? [[key, unsent]] : [];
      }),
    );
  }

  return {
    list: (target: ConversationTarget | undefined): readonly PendingSend[] =>
      target ? (sends[composerDraftKey(target)] ?? []) : [],
    unsentDrafts,
    add,
    retry,
    confirm,
    remove,
    unconfirmAbsent,
    settle,
    connect,
    forgetServer,
    keepServers,
    takeMovable,
    holdsDraft,
    heldCount,
    movableCount,
  };
}

export type PendingSendStore = ReturnType<typeof createPendingSendStore>;

export function pendingSendMessage(send: PendingSend): AgentMessage {
  return {
    id: `${PENDING_SEND_ID_PREFIX}${send.clientMessageId}`,
    author: "you",
    body: send.text,
    time: formatMessageTime(send.createdAt),
    createdAt: send.createdAt,
    replyToMessageId: send.draft.replyToMessageId,
    attachments: send.draft.attachments,
    animate: true,
  };
}
