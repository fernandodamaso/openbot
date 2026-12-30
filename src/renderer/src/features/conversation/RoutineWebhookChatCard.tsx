import {
  type EventFilterDraft,
  eventFilterDraft,
  eventFilterDraftsValid,
  eventFiltersFromDrafts,
} from "@openbot/contracts/event-filter-value";
import type {
  EventFilter,
  EventRoutine,
  EventRoutineOwner,
  RoutineWebhookTrigger,
  WebhookSecret,
} from "@openbot/contracts/ipc-events";
import type { AgentMessage, ChatActionMarkerModel } from "@openbot/ui/data";
import type { ChangeMarkerActions } from "@openbot/ui/features/conversation/ChatActionMarker";
import {
  RoutineWebhookCard,
  type RoutineWebhookCardProps,
  type RoutineWebhookCardState,
} from "@openbot/ui/features/conversation/RoutineWebhookCard";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createProjection, createStore, merge, Show } from "solid-js";
import { remoteRoutineRecovery } from "../servers/server-capabilities";
import { useConversationViewScope } from "./conversation-scope";
import type { ConversationProps } from "./conversation-types";
import { chatEventRoutinesApi, type EventRoutinesApi } from "./routine-webhooks-api";
import { type AgentRoutinesApi, agentRoutinesPort } from "./routines-port";
import { createWebhookStatusRetry } from "./webhook-status-retry";

type ChatWebhookRoutine = EventRoutine & { trigger: RoutineWebhookTrigger };

function isWebhookRoutine(routine: EventRoutine): routine is ChatWebhookRoutine {
  return routine.trigger.kind === "webhook";
}

function plainOwner(routine: EventRoutine): EventRoutineOwner {
  return { kind: routine.owner.kind, id: routine.owner.id };
}

function eventsKey(events: { eventType: string | null; filters: readonly EventFilter[] }): string {
  return JSON.stringify({ eventType: events.eventType, filters: events.filters });
}

interface ChatWebhookRoutineSource {
  api: EventRoutinesApi;
  agentId: string;
  routines: AgentRoutinesApi | undefined;
  serverId: string | undefined;
  recovery: boolean;
}

function createChatWebhookRoutines(source: () => ChatWebhookRoutineSource | undefined, hostAnswers: () => boolean) {
  const [state, setState] = createStore<{
    routines: ChatWebhookRoutine[];
    connected: boolean | null;
    notionVerify: boolean;
    secrets: Record<string, WebhookSecret>;
  }>({ routines: [], connected: null, notionVerify: false, secrets: {} });
  let request = 0;
  const loadSource = () => ({ current: source(), answers: hostAnswers() });
  createEffect(loadSource, ({ current, answers }, previous) => {
    request += 1;
    if (current !== previous?.current)
      setState((draft) => {
        draft.routines = [];
        draft.connected = null;
        draft.notionVerify = false;
        draft.secrets = {};
      });
    if (!current || !answers) return;
    const owner = { kind: "agent", id: current.agentId } as const;
    const load = () => {
      const loading = ++request;
      void Promise.all([current.api.listRoutines({ owner }), current.api.getStatus()])
        .then(([routines, status]) => {
          if (loading !== request) return;
          setState((draft) => {
            draft.routines = routines.filter(isWebhookRoutine);
            draft.connected = status.connected;
            draft.notionVerify = status.notionVerify === true;
          });
        })
        .catch(() => undefined);
    };
    load();
    return agentRoutinesPort(current.agentId, { api: current.routines }).subscribe(load);
  });
  createWebhookStatusRetry(
    () => {
      const current = source();
      return current && state.connected === false && state.routines.some((routine) => routine.trigger.url)
        ? current.api
        : undefined;
    },
    (status) =>
      setState((draft) => {
        draft.connected = status.connected;
        draft.notionVerify = status.notionVerify === true;
      }),
  );
  return {
    state,
    setSecret(routineId: string, secret: WebhookSecret | null): void {
      setState((draft) => {
        const others = Object.entries(draft.secrets).filter(([id]) => id !== routineId);
        draft.secrets = Object.fromEntries(secret === null ? others : [...others, [routineId, secret]]);
      });
    },
  };
}

export function routineCardMarker(message: AgentMessage | undefined, marker: ChatActionMarkerModel | undefined) {
  return message?.turnId && marker?.kind === "routine-lifecycle" ? marker : undefined;
}

export function createWebhookRoutineCards(
  view: Pick<ConversationProps, "agent" | "routines" | "runtime" | "server">,
  messages: () => readonly AgentMessage[],
) {
  const latestMessageIds = createMemo(() => {
    const latest = new Map<string, string>();
    for (const message of messages()) {
      const marker = routineCardMarker(message, message.actionMarker);
      if (marker) latest.set(marker.routineId, message.id);
    }
    return latest;
  });
  const routinesKnown = createMemo(() => view.routines !== undefined);
  const needed = createMemo(() => {
    if (!view.routines) return false;
    const scheduled = new Set(view.routines.map((routine) => routine.id));
    return messages().some((message) => {
      const marker = routineCardMarker(message, message.actionMarker);
      return marker !== undefined && marker.action !== "deleted" && !scheduled.has(marker.routineId);
    });
  });
  const source = createMemo(
    (previous?: ChatWebhookRoutineSource) => {
      const agentId = view.agent?.id;
      if (!routinesKnown())
        return previous?.agentId === agentId && previous?.serverId === view.server?.id ? previous : undefined;
      const api = needed() ? chatEventRoutinesApi(view.server, view.runtime) : undefined;
      return agentId && api
        ? {
            api,
            agentId,
            routines: view.runtime?.routines,
            serverId: view.server?.id,
            recovery: remoteRoutineRecovery(view.server),
          }
        : undefined;
    },
    {
      equals: (left, right) =>
        left?.agentId === right?.agentId && left?.serverId === right?.serverId && left?.recovery === right?.recovery,
    },
  );
  const { state, setSecret } = createChatWebhookRoutines(source, routinesKnown);
  return {
    latestMessageIds,
    state,
    setSecret,
    card(message: AgentMessage | undefined, marker: ChatActionMarkerModel | undefined) {
      const current = source();
      const cardMarker = routineCardMarker(message, marker);
      if (!current || !message || !cardMarker || cardMarker.action === "deleted") return undefined;
      if (latestMessageIds().get(cardMarker.routineId) !== message.id) return undefined;
      const routine = state.routines.find((candidate) => candidate.id === cardMarker.routineId);
      return routine && { api: current.api, action: cardMarker.action, routine };
    },
  };
}

type WebhookRoutineCards = ReturnType<typeof createWebhookRoutineCards>;

export function ConversationWebhookRoutineCard(props: {
  cards: WebhookRoutineCards;
  card: NonNullable<ReturnType<WebhookRoutineCards["card"]>>;
}) {
  const { props: view, openRoutineSettings } = useConversationViewScope();
  return (
    <RoutineWebhookChatCard
      api={props.card.api}
      action={props.card.action}
      routine={props.card.routine}
      connected={props.cards.state.connected}
      notionVerify={props.cards.state.notionVerify}
      agentName={view.agent?.name}
      secret={props.cards.state.secrets[props.card.routine.id] ?? null}
      onSecret={(secret) => props.cards.setSecret(props.card.routine.id, secret)}
      onOpenRoutine={openRoutineSettings}
    />
  );
}

export function useThreadWebhookRoutineCard(messages: () => readonly AgentMessage[]) {
  const { props: view, changeMarkerActions } = useConversationViewScope();
  const cards = createWebhookRoutineCards(view, messages);
  const shown = createProjection<Record<string, true>>(
    () =>
      Object.fromEntries(
        messages().flatMap((message) => (cards.card(message, message.actionMarker) ? [[message.id, true]] : [])),
      ),
    {},
  );
  const hasRoutine: ChangeMarkerActions["hasRoutine"] = (marker) =>
    changeMarkerActions.hasRoutine?.(marker) === true ||
    ("routineId" in marker && cards.state.routines.some((routine) => routine.id === marker.routineId));
  return {
    webhookRoutineCard: (message: AgentMessage) =>
      shown[message.id] ? (
        <Show when={cards.card(message, message.actionMarker)}>
          {(card) => <ConversationWebhookRoutineCard cards={cards} card={card()} />}
        </Show>
      ) : undefined,
    threadMarkerActions: merge(changeMarkerActions, { hasRoutine }),
  };
}

interface RoutineWebhookChatCardProps {
  api: EventRoutinesApi;
  action: "created" | "updated";
  routine: ChatWebhookRoutine;
  connected: boolean | null;
  notionVerify: boolean;
  agentName: string | undefined;
  secret: WebhookSecret | null;
  onSecret: (secret: WebhookSecret | null) => void;
  onOpenRoutine: (routine: { routineId: string; name: string }) => void;
}

type CardSave = { status: "idle" } | { status: "saving" } | { status: "saved" } | { status: "error"; message: string };

function RoutineWebhookChatCard(props: RoutineWebhookChatCardProps) {
  const text = useText();
  const [card, setCard] = createStore<{
    eventType: string;
    filters: EventFilterDraft[];
    base: string | null;
    save: CardSave;
    saved: ChatWebhookRoutine | null;
  }>({ eventType: "", filters: [], base: null, save: { status: "idle" }, saved: null });
  const routine = createMemo(() => {
    const saved = card.saved;
    return saved && saved.updatedAt > props.routine.updatedAt ? saved : props.routine;
  });
  const draft = () => ({ eventType: card.eventType.trim() || null, filters: eventFiltersFromDrafts(card.filters) });
  createEffect(
    () => (card.base !== null && eventsKey(draft()) !== card.base ? undefined : routine().trigger),
    (trigger) => {
      if (!trigger) return;
      setCard((next) => {
        next.eventType = trigger.eventType ?? "";
        next.filters = trigger.filters.map(eventFilterDraft);
        next.base = null;
      });
    },
  );
  const changed = () => eventsKey(draft()) !== eventsKey(routine().trigger);
  const valid = () => eventFilterDraftsValid(card.filters);
  const retry = () => card.save.status === "error" && card.base !== null && valid() && changed();
  const state = (): RoutineWebhookCardState => {
    if (retry()) return "changed";
    if (card.save.status === "saving" || card.save.status === "error") return card.save.status;
    if (card.base !== null && (!valid() || changed())) return valid() ? "changed" : "error";
    return card.save.status === "saved" ? "saved" : "idle";
  };
  const errorText = () => {
    if (card.save.status === "error") return card.save.message;
    return valid() ? undefined : text.t("routine.card.webhookFiltersInvalid");
  };

  let edits = 0;

  function edit(change: (next: { eventType: string; filters: EventFilterDraft[] }) => void): void {
    edits += 1;
    const base = card.base ?? eventsKey(routine().trigger);
    setCard((next) => {
      change(next);
      next.base = base;
      if (next.save.status !== "saving") next.save = { status: "idle" };
    });
  }

  async function save(): Promise<void> {
    if (card.save.status === "saving" || !valid()) return;
    const current = routine();
    const sent = draft();
    const sentEdits = edits;
    setCard((next) => {
      next.save = { status: "saving" };
    });
    try {
      const result = await props.api.saveRoutine({
        id: current.id,
        owner: plainOwner(current),
        name: current.name,
        instruction: current.instruction,
        active: current.active,
        timezone: current.timezone,
        trigger: { kind: "webhook", ...sent },
      });
      setCard((next) => {
        if (isWebhookRoutine(result.routine)) next.saved = result.routine;
        const editedSince = edits !== sentEdits;
        const { trigger } = result.routine;
        next.base = editedSince ? eventsKey(trigger.kind === "webhook" ? trigger : sent) : null;
        next.save = { status: editedSince ? "idle" : "saved" };
      });
    } catch (caught) {
      setCard((next) => {
        next.save = { status: "error", message: text.errorMessage(caught, text.t("routine.card.webhookSaveFailed")) };
      });
    }
  }

  function senderSecret(): ((secret: string) => Promise<void>) | undefined {
    const set = props.api.setSecret;
    if (!set) return undefined;
    return async (secret) => {
      await set({ owner: plainOwner(routine()), id: routine().id, secret });
      props.onSecret(null);
    };
  }

  function notionWebhookVerify(): RoutineWebhookCardProps["onVerifyNotionWebhook"] {
    const verify = props.api.verifyNotionWebhook;
    if (!verify || !props.notionVerify) return undefined;
    return async (action) => {
      const result = await verify({ owner: plainOwner(routine()), id: routine().id, action });
      if (result.state === "ready") props.onSecret(null);
      return result;
    };
  }

  function agentSecret(): RoutineWebhookCardProps["agentSecret"] {
    const give = props.api.giveSecretToAgent;
    const agentName = props.agentName;
    if (!give || !agentName || routine().owner.kind !== "agent") return undefined;
    return {
      routineId: routine().id,
      agentName,
      give: async () => {
        await give({ owner: plainOwner(routine()), id: routine().id });
        props.onSecret(null);
      },
    };
  }

  return (
    <RoutineWebhookCard
      action={props.action}
      routineName={routine().name}
      url={routine().trigger.url}
      connected={props.connected}
      secret={props.secret?.secret ?? null}
      urlToken={props.secret?.urlToken}
      onSecretDismiss={() => props.onSecret(null)}
      onRegenerateSecret={async () => {
        const result = await props.api.rotateSecret({ owner: plainOwner(routine()), id: routine().id });
        props.onSecret(result);
      }}
      onUseSenderSecret={senderSecret()}
      onVerifyNotionWebhook={notionWebhookVerify()}
      agentSecret={agentSecret()}
      secretUnreadable={routine().trigger.secretUnreadable === true}
      eventType={card.eventType}
      filters={card.filters}
      onEventTypeChange={(eventType) =>
        edit((next) => {
          next.eventType = eventType;
        })
      }
      onFiltersChange={(filters) =>
        edit((next) => {
          next.filters = filters;
        })
      }
      state={state()}
      errorText={errorText()}
      onSave={() => void save()}
      onOpenRoutine={() => props.onOpenRoutine({ routineId: routine().id, name: routine().name })}
    />
  );
}
