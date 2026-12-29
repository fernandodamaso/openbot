import {
  answerField,
  answerFieldNames,
  answerForms,
  countedAnswers,
  type FieldSummary,
  summarizeAnswers,
} from "@openbot/contracts/studio-answers";
import type { StudioAnswer } from "@openbot/contracts/studio-apps";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  Download,
  IconButton,
  NativeSelect,
  SlidingTabs,
  Text,
  Trash2,
  X,
} from "@openbot/ui";
import { createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch, untrack } from "solid-js";
import { downloadCsv } from "../../csv";
import { useText } from "../../text";
import { answersTable, type ReadAnswers, readAllAnswers, shownAnswer } from "./studio-answers";

const ROWS_SHOWN = 200;

interface AnswersDialogProps {
  project: { id: string; name: string };
  count: number;
  onRead: ReadAnswers;
  onClear?: ((id: string) => Promise<boolean>) | undefined;
  onClose: () => void;
}

export function StudioAnswersDialog(props: AnswersDialogProps) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && props.onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay class="ui-confirm-dialog-overlay">
          <Dialog.Content as="section" class="ui-dialog-content studio-answers">
            <StudioAnswers {...props} />
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function StudioAnswers(props: AnswersDialogProps) {
  const { t, format } = useText();
  const [loaded, setLoaded] = createSignal<{ answers: StudioAnswer[]; stale: boolean }>();
  const [failed, setFailed] = createSignal(false);
  const [form, setForm] = createSignal<string>();
  const [view, setView] = createSignal("summary");
  const [rows, setRows] = createSignal(ROWS_SHOWN);
  const [deleting, setDeleting] = createSignal(false);
  const count = createMemo(() => props.count);
  let closed = false;
  let loading = false;
  let shownTotal: number | undefined;
  onCleanup(() => {
    closed = true;
  });
  async function load() {
    if (loading) return;
    loading = true;
    setFailed(false);
    const started = untrack(count);
    const { id, onRead } = untrack(() => ({ id: props.project.id, onRead: props.onRead }));
    try {
      const result = await readAllAnswers(onRead, id);
      if (closed) return;
      shownTotal = result.total;
      setLoaded(result);
    } catch {
      if (!closed) setFailed(true);
      return;
    } finally {
      loading = false;
    }
    const latest = untrack(count);
    if (latest !== started && latest !== shownTotal) void load();
  }
  createEffect(count, (latest) => {
    if (latest !== shownTotal) void load();
  });

  const forms = createMemo(() => answerForms(loaded()?.answers ?? []));
  const shownForm = createMemo(() => forms().find((name) => name === form()) ?? forms()[0]);
  const answers = createMemo(() => (loaded()?.answers ?? []).filter((answer) => answer.form === shownForm()));
  const counted = createMemo(() => countedAnswers(answers()));
  const summaries = createMemo(() => summarizeAnswers(counted()));
  const names = createMemo(() => answerFieldNames(answers()));

  function download() {
    const text = answersTable(answers(), {
      time: t("app.gameStudio.answersTime"),
      test: t("app.gameStudio.answersTest"),
      yes: t("app.gameStudio.answersTest"),
    });
    downloadCsv(t("app.gameStudio.answersFile", { name: props.project.name }), text);
  }
  async function clear() {
    if (!(await props.onClear?.(props.project.id)) || closed) return;
    setDeleting(false);
    props.onClose();
  }
  return (
    <>
      <header class="studio-answers-header">
        <Dialog.Title as="h2">{t("app.gameStudio.answersTitle", { name: props.project.name })}</Dialog.Title>
        <IconButton label={t("common.close")} variant="ghost" onClick={props.onClose}>
          <X />
        </IconButton>
      </header>
      <Show when={loaded()?.stale}>
        <Alert tone="warning">
          {t("app.gameStudio.answersStale")}
          <Button variant="outline" size="sm" onClick={() => void load()}>
            {t("common.tryAgain")}
          </Button>
        </Alert>
      </Show>
      <Show
        when={answers().length}
        fallback={
          <div class="studio-answers-empty">
            <Show
              when={failed()}
              fallback={
                <Text tone="muted" role="status">
                  {t(loaded() ? "app.gameStudio.answersEmpty" : "common.loading")}
                </Text>
              }
            >
              <Text role="alert">{t("app.gameStudio.answersFailed")}</Text>
              <Button variant="outline" onClick={() => void load()}>
                {t("common.tryAgain")}
              </Button>
            </Show>
          </div>
        }
      >
        <div class="studio-answers-bar">
          <SlidingTabs.Root value={view()} onChange={setView}>
            <SlidingTabs.List aria-label={t("app.gameStudio.answers")}>
              <SlidingTabs.Trigger value="summary">{t("app.gameStudio.answersSummary")}</SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="all">{t("app.gameStudio.answersAll")}</SlidingTabs.Trigger>
            </SlidingTabs.List>
          </SlidingTabs.Root>
          <Text tone="muted">
            {t("app.gameStudio.answersCount", { count: (view() === "all" ? answers() : counted()).length })}
          </Text>
          <Show when={forms().length > 1}>
            <NativeSelect
              size="sm"
              aria-label={t("app.gameStudio.answersForm")}
              value={shownForm()}
              onChange={(event) => {
                setForm(event.currentTarget.value);
                setRows(ROWS_SHOWN);
              }}
            >
              <For each={forms()}>{(name) => <option value={name}>{name}</option>}</For>
            </NativeSelect>
          </Show>
        </div>
        <div class="studio-answers-body">
          <Show
            when={view() === "all"}
            fallback={
              <div class="studio-answers-summary">
                <For each={summaries()}>{(summary) => <FieldAnswers summary={summary} />}</For>
              </div>
            }
          >
            <table class="studio-answers-table">
              <thead>
                <tr>
                  <th scope="col">{t("app.gameStudio.answersTime")}</th>
                  <For each={names()}>
                    {(name) => (
                      <th scope="col" dir="auto">
                        {name}
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <tbody>
                <For each={answers().slice(0, rows())}>
                  {(answer) => (
                    <tr>
                      <td class="studio-answers-time">
                        {format.date(answer.at, { dateStyle: "medium", timeStyle: "short" })}
                        <Show when={answer.test}>
                          <Badge class="studio-answers-test">{t("app.gameStudio.answersTest")}</Badge>
                        </Show>
                      </td>
                      <For each={names()}>{(name) => <td dir="auto">{shownAnswer(answerField(answer, name))}</td>}</For>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
            <Show when={answers().length > rows()}>
              <Button variant="ghost" onClick={() => setRows((count) => count + ROWS_SHOWN)}>
                {t("app.gameStudio.answersMore")}
              </Button>
            </Show>
          </Show>
        </div>
        <footer class="studio-answers-footer">
          <Show when={props.onClear}>
            <Button variant="ghost" onClick={() => setDeleting(true)}>
              <Trash2 aria-hidden="true" />
              {t("app.gameStudio.answersDelete")}
            </Button>
          </Show>
          <Button variant="outline" onClick={download}>
            <Download aria-hidden="true" />
            {t("common.download")}
          </Button>
        </footer>
      </Show>
      <Show when={deleting()}>
        <ConfirmDialog
          open
          initialFocus="cancel"
          title={t("app.gameStudio.answersDeleteTitle", { name: props.project.name })}
          description={t("app.gameStudio.answersDeleteWarning")}
          confirmLabel={t("app.gameStudio.answersDelete")}
          onCancel={() => setDeleting(false)}
          onConfirm={clear}
        />
      </Show>
    </>
  );
}

function FieldAnswers(props: { summary: FieldSummary }) {
  const { t, format } = useText();
  const number = (value: number) => format.number(value, { maximumFractionDigits: 2 });
  const average = () => {
    const { summary } = props;
    if (summary.kind === "texts" || summary.average === undefined) return undefined;
    return t("app.gameStudio.answersAverage", { number: number(summary.average) });
  };
  const choices = () => (props.summary.kind === "choices" ? props.summary.choices : undefined);
  const range = () =>
    props.summary.kind === "numbers"
      ? t("app.gameStudio.answersRange", {
          lowest: number(props.summary.lowest),
          highest: number(props.summary.highest),
        })
      : undefined;
  const texts = () => (props.summary.kind === "texts" ? props.summary.newest : undefined);
  return (
    <section class="studio-answer-field">
      <h3 dir="auto">{props.summary.name}</h3>
      <p class="studio-answer-note">
        {[t("app.gameStudio.answersCount", { count: props.summary.answered }), average(), range()]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <Switch>
        <Match when={choices()}>
          {(shown) => (
            <ul class="studio-answer-bars">
              <For each={shown()}>
                {(choice) => (
                  <li>
                    <span dir="auto">{choice.value}</span>
                    <span class="studio-answer-bar" aria-hidden="true">
                      <span style={{ width: `${(choice.count / props.summary.answered) * 100}%` }} />
                    </span>
                    <span class="studio-answer-number">
                      {format.number(choice.count)}{" "}
                      <span>{format.number(choice.count / props.summary.answered, { style: "percent" })}</span>
                    </span>
                  </li>
                )}
              </For>
            </ul>
          )}
        </Match>
        <Match when={texts()}>
          {(shown) => (
            <ul class="studio-answer-texts">
              <For each={shown()}>{(text) => <li dir="auto">{text}</li>}</For>
            </ul>
          )}
        </Match>
      </Switch>
    </section>
  );
}
