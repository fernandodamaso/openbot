import {
  UI_BLOCK_LIMITS,
  UI_BLOCK_SUBMIT_ACTION_ID,
  UI_BLOCK_TEXT_ACTION_ID,
  UI_CHOICE_VALUES_KEY,
  type UiBlockSpec,
  type UiChoiceOption,
} from "@openbot/contracts/ui-blocks";
import { Button, Input, Kbd } from "@openbot/ui";
import { createMemo, createStore, createUniqueId, For, Show, untrack } from "solid-js";
import { useText } from "../../../text";
import { cx } from "../../../utils";
import { UiBlockCard } from "./UiBlockCard";
import { createBlockInteraction, optionIndexForKey, optionLetter, type UiBlockProps } from "./ui-block-support";

type Selection = Extract<UiBlockSpec, { type: "choice" | "quick_replies" }>;

function createSelection(props: UiBlockProps<Selection>) {
  const interaction = createBlockInteraction(props);
  const { state, frozen, locked, respond } = interaction;
  const quick = () => props.spec.type === "quick_replies";
  const custom = () => props.spec.type === "quick_replies" && !!props.spec.allowText;
  const multi = () => props.spec.type === "choice" && !!props.spec.multiple;
  const options = (): UiChoiceOption[] => props.spec.options;
  const [draft, update] = createStore({
    text: "",
    ids: untrack(() => (quick() ? [] : options().flatMap((item) => (item.selected ? [item.id] : [])))),
  });
  const selected = createMemo(() => {
    if (!frozen()) return new Set(draft.ids);
    const recorded = state().response;
    if (quick()) return new Set(recorded?.actionId ? [recorded.actionId] : []);
    const values = recorded?.values?.[UI_CHOICE_VALUES_KEY];
    return new Set(Array.isArray(values) ? values : []);
  });
  const ordered = createMemo(() => options().flatMap((item) => (selected().has(item.id) ? [item.id] : [])));
  const canSubmit = () => !locked() && (quick() ? Boolean(draft.text.trim()) : ordered().length > 0);

  function choose(id: string) {
    if (locked()) return;
    const single = !multi();
    update((value) => {
      if (single) value.ids = [id];
      else {
        const index = value.ids.indexOf(id);
        if (index < 0) value.ids.push(id);
        else value.ids.splice(index, 1);
      }
    });
  }

  function activate(id: string) {
    choose(id);
    if (quick()) respond({ actionId: id });
  }

  function edit(text: string) {
    update((value) => {
      value.text = text;
      value.ids = [];
    });
  }

  function submit() {
    if (!canSubmit()) return;
    if (quick()) {
      edit(draft.text);
      respond({ actionId: UI_BLOCK_TEXT_ACTION_ID, text: draft.text.trim() });
    } else {
      respond({ actionId: UI_BLOCK_SUBMIT_ACTION_ID, values: { [UI_CHOICE_VALUES_KEY]: ordered() } });
    }
  }

  return {
    ...interaction,
    quick,
    multi,
    custom,
    options,
    draft,
    selected,
    ordered,
    canSubmit,
    choose,
    activate,
    edit,
    submit,
  };
}

export function UiChoiceBlock(props: UiBlockProps<Selection>) {
  const { t } = useText();
  const choice = createSelection(props);
  const hint = createUniqueId();
  const question = () => props.spec.title ?? t("uiBlock.quick.label");
  const buttonText = () => (props.spec.type === "choice" && props.spec.submit) || t("uiBlock.choice.submit");
  const instruction = () => (!choice.frozen() && choice.multi() ? t("prompt.question.chooseAll") : undefined);
  const type = () => (choice.multi() ? "checkbox" : "radio");
  const last = () => optionLetter(Math.min(25, choice.options().length - Number(!choice.custom())));
  let input: HTMLInputElement | undefined;
  let navigating = false;

  function shortcut(event: KeyboardEvent, id: string) {
    if (event.ctrlKey || event.metaKey || event.altKey || choice.locked()) return;
    navigating = event.key.startsWith("Arrow");
    if (navigating) return;
    const position = optionIndexForKey(event.key);
    const target = choice.options()[position];
    if (target) {
      event.preventDefault();
      choice.activate(target.id);
    } else if (choice.custom() && position === choice.options().length) {
      event.preventDefault();
      input?.focus();
    } else if (choice.quick() && (event.key === " " || event.key === "Enter")) {
      event.preventDefault();
      choice.activate(id);
    }
  }

  function optionRow(item: UiChoiceOption, index: () => number) {
    const checked = () => choice.selected().has(item.id);
    return (
      <label
        class="ui-block-option"
        data-disabled={choice.locked() ? "" : undefined}
        data-checked={checked() ? "" : undefined}
      >
        <Input
          type={type()}
          name={`${hint}-choice`}
          class="ui-block-option-input"
          aria-label={item.label}
          disabled={choice.locked()}
          checked={checked()}
          onKeyDown={(event) => shortcut(event, item.id)}
          onKeyUp={() => {
            navigating = false;
          }}
          onClick={() => {
            if (choice.quick() && !navigating) choice.activate(item.id);
            navigating = false;
          }}
          onChange={() => choice.choose(item.id)}
        />
        <Kbd aria-hidden="true" class="ui-block-option-key">
          {optionLetter(index())}
        </Kbd>
        <span class="ui-block-option-label">{item.label}</span>
        <Show when={item.meta}>
          <span class="ui-block-option-meta">{item.meta}</span>
        </Show>
      </label>
    );
  }

  function actions() {
    if (choice.quick() && !choice.custom()) return;
    return (
      <Button onClick={choice.submit} disabled={!choice.canSubmit()} size="sm" type="button">
        {buttonText()}
      </Button>
    );
  }

  return (
    <UiBlockCard
      {...choice.card}
      class={cx("ui-block-choice", props.class)}
      subtitle={instruction()}
      answerInBody={choice.ordered().length > 0}
      actions={actions()}
    >
      <fieldset class="ui-block-options" aria-describedby={choice.frozen() ? undefined : hint} aria-label={question()}>
        <For each={choice.options()}>{optionRow}</For>
        <Show when={choice.custom() && !choice.frozen()}>
          <label
            class="ui-block-option ui-block-option-custom"
            data-disabled={choice.locked() ? "" : undefined}
            data-checked={choice.draft.text.trim() ? "" : undefined}
          >
            <Kbd aria-hidden="true" class="ui-block-option-key">
              {optionLetter(choice.options().length)}
            </Kbd>
            <Input
              class="ui-block-option-custom-input"
              size="sm"
              type="text"
              ref={(element) => {
                input = element;
              }}
              disabled={choice.locked()}
              aria-label={t("prompt.question.customAnswerFor", { question: question() })}
              placeholder={t("prompt.question.somethingElse")}
              maxlength={UI_BLOCK_LIMITS.fieldValue}
              value={choice.draft.text}
              onValueChange={choice.edit}
              onKeyDown={(event) => {
                if (event.isComposing || event.keyCode === 229) return;
                if (event.key !== "Enter") return;
                event.preventDefault();
                choice.submit();
              }}
            />
          </label>
        </Show>
      </fieldset>
      <Show when={!choice.frozen()}>
        <p class="sr-only" id={hint}>
          {t("uiBlock.choice.shortcutHint", { first: optionLetter(0), last: last() })}
        </p>
      </Show>
    </UiBlockCard>
  );
}
