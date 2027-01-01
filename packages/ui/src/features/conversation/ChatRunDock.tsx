import { type AgentTask, type ConversationSubagent, routineCardMessageId } from "@openbot/contracts/ipc";
import { createEffect, createMemo, createSignal, onCleanup, Show, untrack } from "solid-js";
import type { AgentMessage, AgentProfile, RoutineRunMarkerModel } from "../../data";
import { spotlight } from "../../spotlight";
import { useText } from "../../text";
import { agentTint } from "../agents/agent-tint";
import { routineCards } from "./chat-grouping";
import { spotlightMessage } from "./message-spotlight";
import { type RoutineCardProps, RoutineMenu, routineGroupModel, runningRoutine } from "./RoutineRunCard";
import { RunDock, type RunRow } from "./RunGroup";
import { subagentGroupModel } from "./Subagents";

interface ChatRunDockDeps {
  rows: () => readonly AgentMessage[];
  routineTasks?: () => readonly AgentTask[] | undefined;
  sourceThreadId?: () => string | undefined;
  drawnRows?: () => readonly { key: unknown }[];
  scrollElement: () => HTMLElement | undefined;
  hidden?: () => boolean;
  showSubagents?: () => boolean;
}

function newestRowOfEachSubagent(newestFirst: readonly AgentMessage[]): ConversationSubagent[] {
  const rows = new Map<string, ConversationSubagent>();
  for (const card of newestFirst)
    for (const subagent of card.subagents ?? []) if (!rows.has(subagent.id)) rows.set(subagent.id, subagent);
  return [...rows.values()];
}

export function createChatRunDock(deps: ChatRunDockDeps) {
  const cards = createMemo(() => {
    const runs = new Map<string, { run: RoutineRunMarkerModel; cardId: string }>();
    const routineIds: string[] = [];
    const loaded = new Set<string>();
    const subagentCards: AgentMessage[] = [];
    for (const message of deps.rows()) {
      if (message.kind === "subagents") {
        if (deps.showSubagents?.() !== false && message.subagents?.some((agent) => agent.status === "running"))
          subagentCards.unshift(message);
        continue;
      }
      const markers = routineCards(message.actionMarker);
      if (markers) for (const run of markers) loaded.add(run.runId);
      if (!markers?.some(runningRoutine)) continue;
      routineIds.push(message.id);
      for (const run of markers) runs.set(run.runId, { run, cardId: message.id });
    }
    const source = deps.sourceThreadId ? deps.sourceThreadId() : null;
    let offPage: string | undefined;
    for (const task of deps.routineTasks?.() ?? []) {
      if (!task.routineId || task.state === "closed") continue;
      for (const card of task.activeRoutineCards ?? []) {
        if (card.sourceThreadId !== source || loaded.has(card.runId)) continue;
        const cardId = routineCardMessageId(card.runId);
        runs.set(card.runId, {
          cardId,
          run: {
            kind: "routine-run",
            card: true,
            sourceAgentId: task.agentId,
            routineId: task.routineId,
            routineName: card.name,
            runId: card.runId,
            status: card.status,
            timestamp: card.createdAt,
          },
        });
        offPage ??= cardId;
        routineIds.push(cardId);
      }
    }
    return { runs, routineIds, subagentCards, offPage };
  });
  const [routineAway, setRoutineAway] = createSignal(false);
  const [subagentsAway, setSubagentsAway] = createSignal(false);
  let routineAnchor: string | undefined;
  let subagentAnchor: string | undefined;

  function article(id: string) {
    return deps.scrollElement()?.querySelector<HTMLElement>(`[data-chat-search-message="${CSS.escape(id)}"]`);
  }

  function header(id: string): HTMLElement | undefined {
    const element = article(id);
    return element?.querySelector<HTMLElement>(".subagents-group-header, .subagents-row") ?? element ?? undefined;
  }

  let updateFrame = 0;

  function runUpdate(): void {
    const scroller = deps.scrollElement();
    const { subagentCards, routineIds, offPage } = untrack(cards);
    if (!scroller || (!subagentCards.length && !routineIds.length)) {
      setRoutineAway(false);
      setSubagentsAway(false);
      return;
    }
    const view = scroller.getBoundingClientRect();
    const outside = (id: string) => {
      const element = header(id);
      if (!element) return !!deps.drawnRows && !untrack(deps.drawnRows).some((row) => row.key === id);
      const box = element.getBoundingClientRect();
      return box.bottom <= view.top || box.top >= view.bottom;
    };
    const away = offPage ?? routineIds.find(outside);
    if (away) routineAnchor = away;
    const awaySubagents = subagentCards.find((card) => outside(card.id));
    if (awaySubagents) subagentAnchor = awaySubagents.id;
    setRoutineAway(!!away);
    setSubagentsAway(!!awaySubagents);
  }

  function update(): void {
    const scroller = deps.scrollElement();
    const { subagentCards, routineIds } = untrack(cards);
    if (!scroller || (!subagentCards.length && !routineIds.length)) {
      if (updateFrame !== 0) {
        cancelAnimationFrame(updateFrame);
        updateFrame = 0;
      }
      setRoutineAway(false);
      setSubagentsAway(false);
      return;
    }
    if (updateFrame !== 0) return;
    updateFrame = requestAnimationFrame(() => {
      updateFrame = 0;
      runUpdate();
    });
  }

  onCleanup(() => {
    if (updateFrame !== 0) {
      cancelAnimationFrame(updateFrame);
      updateFrame = 0;
    }
  });

  function cardHeader(id: string | undefined): DOMRect | undefined {
    const scroller = deps.scrollElement();
    const element = id ? header(id) : undefined;
    if (!scroller || !element) return undefined;
    const view = scroller.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const top = Math.min(Math.max(box.top, view.top), view.bottom - box.height);
    return new DOMRect(box.left, top, box.width, box.height);
  }

  createEffect(
    () => [cards(), deps.drawnRows?.(), deps.hidden?.()] as const,
    () => {
      update();
    },
  );

  return {
    update,
    article,
    header,
    routines: () => (!deps.hidden?.() && routineAway() && cards().runs.size ? cards().runs : undefined),
    subagents: () =>
      !deps.hidden?.() && subagentsAway() && cards().subagentCards.length
        ? newestRowOfEachSubagent(cards().subagentCards)
        : undefined,
    subagentCardId: () => subagentAnchor,
    routineHeader: () => cardHeader(routineAnchor),
  };
}

function rank(row: RunRow) {
  if (row.status === "waiting") return 0;
  if (row.status === "running") return 1;
  if (row.status === "queued") return 2;
  return 3;
}

export function ChatRunDock(props: {
  agent?: AgentProfile | null | undefined;
  dock: ReturnType<typeof createChatRunDock>;
  routineCard?: RoutineCardProps["controls"];
  hasRoutine?: RoutineCardProps["hasRoutine"];
  onOpenRoutine?: RoutineCardProps["onOpenRoutine"];
  onReveal: (id: string) => undefined | Promise<HTMLElement | undefined>;
}) {
  const text = useText();
  const subagents = createMemo(() => {
    const rows = props.dock.subagents();
    return rows && subagentGroupModel(rows, text);
  });
  const routines = createMemo(() => {
    const cards = props.dock.routines();
    if (!cards) return undefined;
    const runs = Array.from(cards.values(), ({ run }) => run);
    const group = routineGroupModel({ runs, controls: props.routineCard }, text);
    return { ...group, rows: group.rows.toSorted((a, b) => rank(a) - rank(b)) };
  });
  const reveal = async (cardId: string | undefined, runId?: string) => {
    if (!cardId) return;
    await props.onReveal(cardId);
    const header = props.dock.header(cardId);
    if (runId && header?.getAttribute("aria-expanded") === "false") {
      header.click();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    const findRow = () =>
      runId
        ? props.dock.article(cardId)?.querySelector<HTMLElement>(`[data-run-id="${CSS.escape(runId)}"]`)
        : undefined;
    const row = findRow();
    const target = row?.querySelector<HTMLElement>(".subagents-row") ?? header;
    target?.scrollIntoView({ block: "nearest" });
    target?.focus({ preventScroll: true });
    const agent = props.agent;
    if (row) spotlight(() => findRow() ?? null, { color: agent ? agentTint(agent) : undefined });
    else spotlightMessage(() => props.dock.article(cardId), agent);
  };
  const revealRun = (id = routines()?.rows[0]?.id) => {
    if (id) void reveal(props.dock.routines()?.get(id)?.cardId, id);
  };
  const menu = (id: string, close?: () => void) => (
    <Show when={props.dock.routines()?.get(id)?.run}>
      {(run) => (
        <RoutineMenu
          run={run()}
          controls={props.routineCard?.(run())}
          openSettings={props.hasRoutine?.(run()) ? props.onOpenRoutine : undefined}
          showInChat={() => revealRun(id)}
          close={close}
        />
      )}
    </Show>
  );
  return (
    <>
      <RunDock group={routines()} cardHeader={props.dock.routineHeader} onReveal={revealRun} menu={menu} />
      <RunDock group={subagents()} onReveal={() => void reveal(props.dock.subagentCardId())} />
    </>
  );
}
