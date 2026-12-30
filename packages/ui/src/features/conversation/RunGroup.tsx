import { ProviderLogo, type ProviderLogoVariant } from "@openbot/brand";
import type { ConversationSubagentStatus, ConversationSubagentStepKind } from "@openbot/contracts/ipc";
import {
  Badge,
  Brain,
  Button,
  buttonVariants,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  Clock3,
  Code,
  File,
  Globe2,
  LoaderCircle,
  MessageCircle,
  Minus,
  Pencil,
  Popover,
  Puzzle,
  RadialProgress,
  Search,
  TriangleAlert,
  X,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { prefersReducedMotion } from "@openbot/ui/utils";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { ActivityShine } from "./ActivityShine";
import { formatChatTimestamp } from "./chat-timestamp";

export type RunStatus = ConversationSubagentStatus | "queued" | "waiting";

export interface RunRow {
  id: string;
  title: string;
  status: RunStatus;
  stateLabel: string;
  startedAt: string;
  endedAt: string | null | undefined;
  text: string;
  provider?: ProviderLogoVariant | undefined;
  glyph?: ConversationSubagentStepKind | undefined;
  description?: string | undefined;
  expanded?: boolean | undefined;
  onOpen?: (() => void) | undefined;
  onShow?: (() => void) | undefined;
}

export interface RunGroupModel {
  kind: "subagents" | "routines";
  repeated?: boolean;
  rows: readonly RunRow[];
}

const LABELS = {
  subagents: {
    label: "chat.subagents.label",
    running: "chat.subagents.running",
    ran: "chat.subagents.ran",
    stopped: "chat.subagents.stopped",
    progress: "chat.subagents.progressLabel",
  },
  routines: {
    label: "routine.settings.routines",
    running: "routine.card.running",
    ran: "routine.card.ran",
    stopped: "routine.card.stopped",
    progress: "routine.card.progressLabel",
  },
} as const;

const active = (row: RunRow) => row.status === "running" || row.status === "queued" || row.status === "waiting";

const ROUTINE_PREVIEW_ROWS = 5;
const ROUTINE_PAGE_ROWS = 10;

function previewRows(rows: readonly RunRow[], limit: number): readonly RunRow[] {
  return rows.length <= limit + 1 ? rows : rows.slice(-limit);
}

function nextPageCount(hidden: number): number {
  return hidden <= ROUTINE_PAGE_ROWS + 1 ? hidden : ROUTINE_PAGE_ROWS;
}

export function createClock(running: () => boolean) {
  const [now, setNow] = createSignal(Date.now());
  const isRunning = createMemo(running);
  createEffect(isRunning, (active) => {
    setNow(Date.now());
    if (!active) return;
    const nextSecond = () => 1_000 - (Date.now() % 1_000);
    const tick = () => {
      setNow(Date.now());
      timer = window.setTimeout(tick, nextSecond());
    };
    let timer = window.setTimeout(tick, nextSecond());
    return () => window.clearTimeout(timer);
  });
  return now;
}

function timeOf(value: string | null, fallback: number): number {
  const time = value === null ? Number.NaN : Date.parse(value);
  return Number.isFinite(time) ? time : fallback;
}

export function elapsedMs(row: { startedAt: string; endedAt: string | null }, now: number): number {
  return timeOf(row.endedAt, now) - timeOf(row.startedAt, now);
}

export function useDuration() {
  const { t } = useText();
  return (ms: number) => {
    const total = Math.max(0, Math.floor(ms / 1_000));
    if (total < 60) return t("chat.subagents.seconds", { seconds: total });
    return t("chat.subagents.minutes", {
      minutes: Math.floor(total / 60),
      seconds: String(total % 60).padStart(2, "0"),
    });
  };
}

export function useTurnDuration() {
  const duration = useDuration();
  return (ms: number) => duration(Math.round(ms / 1_000) * 1_000);
}

export function StepGlyph(props: { kind: ConversationSubagentStepKind; class: string }): JSX.Element {
  return (
    <Switch>
      <Match when={props.kind === "thinking"}>
        <Brain class={props.class} aria-hidden="true" />
      </Match>
      <Match when={props.kind === "search"}>
        <Search class={props.class} aria-hidden="true" />
      </Match>
      <Match when={props.kind === "read"}>
        <File class={props.class} aria-hidden="true" />
      </Match>
      <Match when={props.kind === "web"}>
        <Globe2 class={props.class} aria-hidden="true" />
      </Match>
      <Match when={props.kind === "edit"}>
        <Pencil class={props.class} aria-hidden="true" />
      </Match>
      <Match when={props.kind === "command"}>
        <Code class={props.class} aria-hidden="true" />
      </Match>
      <Match when={props.kind === "text"}>
        <MessageCircle class={props.class} aria-hidden="true" />
      </Match>
      <Match when={props.kind === "tool"}>
        <Puzzle class={props.class} aria-hidden="true" />
      </Match>
    </Switch>
  );
}

export function RunStatusIcon(props: { status: RunStatus; label: string; decorative?: boolean | undefined }) {
  const icon = () => (
    <>
      <Show when={props.status === "queued"}>
        <Clock3 class="subagents-status-icon" aria-hidden="true" />
      </Show>
      <Show when={props.status === "waiting"}>
        <TriangleAlert class="subagents-status-icon" aria-hidden="true" />
      </Show>
      <Show when={props.status === "running"}>
        <LoaderCircle class="subagents-status-icon" aria-hidden="true" />
      </Show>
      <Show when={props.status === "completed"}>
        <CircleCheck class="subagents-status-icon" aria-hidden="true" />
      </Show>
      <Show when={props.status === "failed"}>
        <X class="subagents-status-icon" aria-hidden="true" />
      </Show>
      <Show when={props.status === "stopped"}>
        <Minus class="subagents-status-icon" aria-hidden="true" />
      </Show>
    </>
  );
  return (
    <Show
      when={!props.decorative}
      fallback={
        <span class="subagents-status" data-state={props.status} aria-hidden="true">
          {icon()}
        </span>
      }
    >
      <span class="subagents-status" data-state={props.status} role="img" aria-label={props.label}>
        {icon()}
      </span>
    </Show>
  );
}

function LiveLine(props: { row: RunRow }) {
  return (
    <span class="subagents-live" data-state={props.row.status}>
      <Show when={props.row.glyph}>{(kind) => <StepGlyph kind={kind()} class="subagents-live-glyph" />}</Show>
      <span
        class={["subagents-live-text", { "agent-activity-label": props.row.status === "running" }]}
        title={props.row.text}
      >
        {props.row.text}
        <Show when={props.row.status === "running"}>
          <ActivityShine text={props.row.text} />
        </Show>
      </span>
    </span>
  );
}

function createGroupProgress(rows: () => readonly RunRow[]) {
  const duration = useDuration();
  const total = () => rows().length;
  const running = () => rows().filter(active).length;
  const failed = () => rows().filter((row) => row.status === "failed").length;
  const finished = () => total() - running();
  const now = createClock(() => running() > 0);
  const elapsed = createMemo(() => {
    const current = now();
    const start = Math.min(...rows().map((row) => timeOf(row.startedAt, current)));
    const end = running() > 0 ? current : Math.max(...rows().map((row) => timeOf(row.endedAt ?? null, Number.NaN)));
    return Number.isFinite(end) ? duration(end - start) : undefined;
  });
  return { total, running, failed, finished, now, elapsed };
}

const MAX_HEADER_PROVIDERS = 6;

interface HeaderProvider {
  id: string;
  provider: ProviderLogoVariant;
}

function headerProviders(rows: readonly RunRow[]): {
  shown: readonly HeaderProvider[];
  overflow: number;
} {
  const all: HeaderProvider[] = [];
  for (const row of rows) {
    if (row.provider) all.push({ id: row.id, provider: row.provider });
  }
  if (all.length <= MAX_HEADER_PROVIDERS) return { shown: all, overflow: 0 };
  return { shown: all.slice(0, MAX_HEADER_PROVIDERS), overflow: all.length - MAX_HEADER_PROVIDERS };
}

function ProviderStack(props: { providers: readonly HeaderProvider[]; overflow: number }) {
  return (
    <Show when={props.providers.length > 0}>
      <span class="subagents-provider-stack" aria-hidden="true">
        <For each={props.providers} keyed={(item) => item.id}>
          {(item) => (
            <span class="subagents-provider-chip">
              <ProviderLogo provider={item().provider} class="subagents-provider-logo" />
            </span>
          )}
        </For>
        <Show when={props.overflow > 0}>
          <span class="subagents-provider-chip subagents-provider-overflow" dir="ltr">{`+${props.overflow}`}</span>
        </Show>
      </span>
    </Show>
  );
}

function RunningProgress(props: { finished: number; total: number; kind: RunGroupModel["kind"] }) {
  const { t } = useText();
  const progress = () => t("chat.subagents.progress", { finished: props.finished, total: props.total });
  return (
    <Badge class="subagents-progress" data-tone="running">
      <RadialProgress
        class="subagents-ring"
        aria-label={t(LABELS[props.kind].progress)}
        aria-valuetext={progress()}
        value={(props.finished / Math.max(props.total, 1)) * 100}
      />
      <span aria-hidden="true">{progress()}</span>
    </Badge>
  );
}

type RunMenu = (id: string, close?: () => void) => JSX.Element;

function RunList(props: {
  id?: string;
  rows: readonly RunRow[];
  now: () => number;
  selectedId?: string | null | undefined;
  menu?: RunMenu | undefined;
  onSelect?: (row: RunRow) => void;
  close?: () => void;
  compact?: boolean;
  header?: JSX.Element;
}) {
  const { format } = useText();
  const duration = useDuration();
  const showsLiveLine = (row: RunRow) => !props.compact || row.text !== row.stateLabel;
  const elapsed = (row: RunRow) =>
    row.endedAt === undefined
      ? undefined
      : duration(elapsedMs({ startedAt: row.startedAt, endedAt: row.endedAt }, props.now()));

  return (
    <ul id={props.id} class="subagents-list" data-compact={props.compact ? "" : undefined}>
      {props.header}
      <For each={props.rows} keyed={(row) => row.id}>
        {(row) => {
          const selected = () => props.selectedId === row().id;
          const ariaCurrent = () => (selected() ? ("true" as const) : undefined);
          const isDisabled = () => !props.onSelect && !row().onOpen;
          const iconDecorative = () => showsLiveLine(row()) && row().text === row().stateLabel;
          let requested: RunStatus | undefined;
          createEffect(
            () => row(),
            ({ onShow, status }) => {
              if (!onShow || requested === status) return;
              requested = status;
              untrack(onShow);
            },
          );
          return (
            <li data-run-id={row().id}>
              <Button
                type="button"
                variant="ghost"
                class={["subagents-row", { "subagents-row-selected": selected() }]}
                aria-current={ariaCurrent()}
                aria-expanded={expandedState(row())}
                aria-description={row().description}
                disabled={isDisabled()}
                onClick={() => (props.onSelect ? props.onSelect(row()) : row().onOpen?.())}
              >
                <RunStatusIcon status={row().status} label={row().stateLabel} decorative={iconDecorative()} />
                <Show when={row().provider}>
                  {(provider) => (
                    <span class="subagents-provider" aria-hidden="true">
                      <ProviderLogo provider={provider()} class="subagents-provider-logo" />
                    </span>
                  )}
                </Show>
                <span class="subagents-row-copy">
                  <span class="subagents-row-title" title={row().title}>
                    {row().title}
                  </span>
                  <Show when={showsLiveLine(row())}>
                    <LiveLine row={row()} />
                  </Show>
                </span>
                <Show when={props.compact} fallback={<span class="subagents-elapsed">{elapsed(row())}</span>}>
                  <time class="subagents-row-time" datetime={row().startedAt}>
                    {formatChatTimestamp(new Date(row().startedAt), format, { compact: true })}
                  </time>
                </Show>
                <Show when={!props.compact}>
                  <ChevronRight class="subagents-row-chevron" aria-hidden="true" />
                </Show>
              </Button>
              {props.menu?.(row().id, props.close)}
            </li>
          );
        }}
      </For>
    </ul>
  );
}

function expandedState(row: RunRow): "true" | "false" | undefined {
  if (row.expanded === undefined) return undefined;
  return row.expanded ? "true" : "false";
}

export function RunGroup(props: {
  group: RunGroupModel;
  selectedId?: string | null | undefined;
  menu?: RunMenu | undefined;
  startFolded?: boolean | undefined;
}) {
  const { t } = useText();
  const listId = createUniqueId();
  const rows = () => props.group.rows;
  const labels = () => LABELS[props.group.kind];
  const { total, running, failed, finished, now, elapsed: groupElapsed } = createGroupProgress(rows);
  const stopped = () => rows().filter((row) => row.status === "stopped").length;
  const done = () => finished() - failed() - stopped();
  const [choice, setChoice] = createSignal<boolean>();
  const singleRoutine = () => props.group.kind === "routines" && total() === 1;
  const singleSubagent = () => props.group.kind === "subagents" && total() === 1 && !props.startFolded;
  const single = () => singleRoutine() || singleSubagent();
  const expanded = () => single() || (choice() ?? (!props.startFolded && running() > 0));
  const [limit, setLimit] = createSignal(ROUTINE_PREVIEW_ROWS);
  const finishedRoutines = () => props.group.kind === "routines" && running() === 0;
  const shownRows = createMemo(() => (finishedRoutines() ? previewRows(rows(), limit()) : rows()));
  const hiddenCount = () => total() - shownRows().length;
  const totalTime = () => (props.group.repeated && running() === 0 ? undefined : groupElapsed());
  const providers = createMemo(() =>
    props.group.kind === "subagents" ? headerProviders(rows()) : { shown: [], overflow: 0 },
  );
  const subagents = () => props.group.kind === "subagents";
  const allSubagentsDone = () => subagents() && failed() === 0 && stopped() === 0;
  const finishedTone = () => (failed() > 0 ? "failed" : stopped() > 0 ? "stopped" : "done");
  const headerExpanded = () => (expanded() ? ("true" as const) : ("false" as const));
  const headerControls = () => (expanded() ? listId : undefined);
  const listCompact = () => finishedRoutines() && !single();
  const toggle = () => {
    if (expanded()) setLimit(ROUTINE_PREVIEW_ROWS);
    setChoice(!expanded());
  };
  return (
    <section
      class="subagents-group"
      data-kind={props.group.kind}
      data-expanded={expanded() ? "" : undefined}
      data-running={running() > 0 ? "" : undefined}
      role={props.group.kind === "routines" ? "group" : undefined}
      aria-label={t(labels().label)}
      data-single-routine={singleRoutine() ? "" : undefined}
      data-single-subagent={singleSubagent() ? "" : undefined}
    >
      <Show when={!single()}>
        <Button
          type="button"
          variant="ghost"
          class="subagents-group-header"
          aria-expanded={headerExpanded()}
          aria-controls={headerControls()}
          onClick={toggle}
        >
          <ProviderStack providers={providers().shown} overflow={providers().overflow} />
          <span class="subagents-group-title">
            {running() > 0 ? t(labels().running, { count: total() }) : t(labels().ran, { count: total() })}
          </span>
          <Show
            when={running() > 0}
            fallback={
              <Badge class="subagents-progress" data-tone={finishedTone()}>
                <Show when={subagents()}>
                  <Show when={allSubagentsDone()}>
                    <CircleCheck class="subagents-ring" aria-hidden="true" />
                  </Show>
                  <Show when={failed() > 0}>
                    <TriangleAlert class="subagents-ring" aria-hidden="true" />
                  </Show>
                  <Show when={failed() === 0 && stopped() > 0}>
                    <Minus class="subagents-ring" aria-hidden="true" />
                  </Show>
                </Show>
                <Show
                  when={allSubagentsDone()}
                  fallback={
                    <>
                      <Show when={done() > 0}>
                        <span>{t("chat.subagents.done", { count: done() })}</span>
                      </Show>
                      <Show when={done() > 0 && stopped() > 0}>
                        <span aria-hidden="true">·</span>
                      </Show>
                      <Show when={stopped() > 0}>
                        <span>{t(labels().stopped, { count: stopped() })}</span>
                      </Show>
                      <Show when={(done() > 0 || stopped() > 0) && failed() > 0}>
                        <span aria-hidden="true">·</span>
                      </Show>
                      <Show when={failed() > 0}>
                        <span class="subagents-progress-failed">{t("chat.subagents.failed", { count: failed() })}</span>
                      </Show>
                    </>
                  }
                >
                  {t("chat.subagents.progress", { finished: done(), total: total() })}
                </Show>
              </Badge>
            }
          >
            <RunningProgress kind={props.group.kind} finished={finished()} total={total()} />
          </Show>
          <span class="subagents-group-trailing">
            <Show when={totalTime()}>{(time) => <span class="subagents-elapsed">{time()}</span>}</Show>
            <ChevronRight class="subagents-group-chevron" aria-hidden="true" />
          </span>
        </Button>
      </Show>
      <Show when={expanded()}>
        <RunList
          id={listId}
          rows={shownRows()}
          now={now}
          selectedId={props.selectedId}
          menu={props.menu}
          compact={listCompact()}
          header={
            <Show when={hiddenCount() > 0}>
              <li>
                <Button
                  type="button"
                  variant="ghost"
                  class="subagents-more"
                  onClick={() => setLimit((current) => current + ROUTINE_PAGE_ROWS)}
                >
                  <ChevronUp class="subagents-more-icon" aria-hidden="true" />
                  <span>{t("routine.card.showEarlier", { count: nextPageCount(hiddenCount()) })}</span>
                </Button>
              </li>
            </Show>
          }
        />
      </Show>
    </section>
  );
}

const DOCK_IN: KeyframeAnimationOptions = { duration: 340, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
const DOCK_OUT: KeyframeAnimationOptions = { ...DOCK_IN, duration: 260 };
const PILL_IN: KeyframeAnimationOptions = { duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
const PILL_OUT: KeyframeAnimationOptions = { duration: 180, easing: "cubic-bezier(0.4, 0, 1, 1)" };

function offset(from: DOMRect, to: DOMRect): string {
  return `translate(${from.left - to.left}px, ${from.top - to.top}px)`;
}

export interface RunDockProps {
  group: RunGroupModel | undefined;
  cardHeader?: () => DOMRect | undefined;
  onReveal: (id?: string) => void;
  menu?: RunMenu | undefined;
}

export function RunDock(props: RunDockProps) {
  const { t } = useText();
  const [shown, setShown] = createSignal<RunGroupModel>();
  const [open, setOpen] = createSignal(false);
  let bar: HTMLElement | undefined;
  let leaving: Animation | undefined;
  let restoreFocus = false;
  onSettled(() => () => {
    leaving?.cancel();
    leaving = undefined;
  });
  createEffect(
    () => ({ group: props.group, cardHeader: untrack(() => props.cardHeader) }),
    ({ group, cardHeader }) => {
      if (!group || group.rows.length <= 1) {
        restoreFocus = !!group && untrack(open);
        setOpen(false);
      }
      if (group) {
        leaving?.cancel();
        leaving = undefined;
        setShown(group);
        return;
      }
      if (leaving) return;
      const isSubagentPill = untrack(shown)?.kind === "subagents";
      const target = isSubagentPill ? undefined : cardHeader?.();
      if (!bar?.isConnected || prefersReducedMotion()) {
        setShown(undefined);
        return;
      }
      if (!isSubagentPill && !target) {
        setShown(undefined);
        return;
      }
      const animation = isSubagentPill
        ? bar.animate(
            [
              { transform: "translateY(0) scale(1)", opacity: 1 },
              { transform: "translateY(-10px) scale(0.96)", opacity: 0 },
            ],
            PILL_OUT,
          )
        : target
          ? bar.animate(
              [
                { transform: "none", opacity: 1 },
                { transform: offset(target, bar.getBoundingClientRect()), opacity: 0 },
              ],
              DOCK_OUT,
            )
          : undefined;
      if (!animation) {
        setShown(undefined);
        return;
      }
      leaving = animation;
      const done = () => {
        if (leaving !== animation) return;
        leaving = undefined;
        setShown(undefined);
      };
      animation.finished.then(done, done);
    },
  );
  const morphIn = (element: HTMLElement) => {
    bar = element;
    requestAnimationFrame(() => {
      if (!element.isConnected) return;
      if (restoreFocus && document.activeElement === document.body) element.focus({ preventScroll: true });
      restoreFocus = false;
      if (prefersReducedMotion()) return;
      if (untrack(shown)?.kind === "subagents") {
        element.animate(
          [
            { transform: "translateY(-10px) scale(0.96)", opacity: 0 },
            { transform: "translateY(0) scale(1)", opacity: 1 },
          ],
          PILL_IN,
        );
        return;
      }
      const from = props.cardHeader?.();
      if (!from) return;
      element.animate(
        [
          { transform: offset(from, element.getBoundingClientRect()), opacity: 0.2 },
          { transform: "none", opacity: 1 },
        ],
        DOCK_IN,
      );
    });
  };
  const focusFirstRun = (list: HTMLElement) => {
    queueMicrotask(() => {
      if (list.isConnected && bar === document.activeElement) {
        list.querySelector<HTMLButtonElement>(".subagents-row")?.focus({ preventScroll: true });
      }
    });
  };
  return (
    <div class="subagents-dock" data-routine-dock={shown()?.kind === "routines" ? "" : undefined}>
      <Show when={shown()}>
        {(group) => {
          const rows = () => group().rows;
          const progress = createGroupProgress(rows);
          const routine = () => group().kind === "routines";
          const singleRoutine = () => routine() && rows().length === 1;
          const singleSubagent = () => !routine() && rows().length === 1;
          const single = () => singleRoutine() || singleSubagent();
          const providers = createMemo(() =>
            group().kind === "subagents" ? headerProviders(rows()) : { shown: [], overflow: 0 },
          );
          const current = () => rows().find((row) => row.status === "waiting") ?? rows().find(active);
          const close = () => {
            setOpen(false);
          };
          const select = (row: RunRow) => {
            close();
            if (row.onOpen) row.onOpen();
            else props.onReveal(row.id);
          };
          const singleRoutineAttr = () => (singleRoutine() ? "" : undefined);
          const singleSubagentAttr = () => (singleSubagent() ? "" : undefined);
          const content = () => (
            <>
              <Show
                when={single() && current()}
                fallback={
                  <>
                    <ProviderStack providers={providers().shown} overflow={providers().overflow} />
                    <span class="subagents-group-title">
                      {t(LABELS[group().kind].running, { count: progress.total() })}
                    </span>
                    <RunningProgress kind={group().kind} finished={progress.finished()} total={progress.total()} />
                  </>
                }
              >
                {(row) => (
                  <>
                    <RunStatusIcon
                      status={row().status}
                      label={row().stateLabel}
                      decorative={row().text === row().stateLabel}
                    />
                    <Show when={row().provider}>
                      {(provider) => (
                        <span class="subagents-provider" aria-hidden="true">
                          <ProviderLogo provider={provider()} class="subagents-provider-logo" />
                        </span>
                      )}
                    </Show>
                    <span class="subagents-row-title" title={row().title}>
                      {row().title}
                    </span>
                  </>
                )}
              </Show>
              <Show when={current()}>
                {(row) => (
                  <span class="subagents-dock-live">
                    <LiveLine row={row()} />
                  </span>
                )}
              </Show>
              <span class="subagents-elapsed">{progress.elapsed()}</span>
              <ChevronRight class="subagents-dock-chevron" aria-hidden="true" />
            </>
          );
          return (
            <Show
              when={routine() && !single()}
              fallback={
                <Button
                  ref={morphIn}
                  type="button"
                  variant="ghost"
                  class="subagents-dock-bar no-drag"
                  data-single-routine={singleRoutineAttr()}
                  data-single-subagent={singleSubagentAttr()}
                  onClick={() => props.onReveal()}
                >
                  {content()}
                </Button>
              }
            >
              <Popover.Root open={open()} onOpenChange={setOpen} placement="bottom" gutter={4} sameWidth fitViewport>
                <Popover.Trigger
                  ref={morphIn}
                  class={buttonVariants({ variant: "ghost", class: "subagents-dock-bar no-drag" })}
                >
                  {content()}
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content class="ui-popover-menu-surface routine-dock-list" ref={focusFirstRun}>
                    <Popover.Title class="sr-only">{t("routine.settings.routines")}</Popover.Title>
                    <RunList rows={rows()} now={progress.now} menu={props.menu} onSelect={select} close={close} />
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </Show>
          );
        }}
      </Show>
    </div>
  );
}
