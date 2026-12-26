import type { ComponentProps, JSX } from "@solidjs/web";
import { createContext, createUniqueId, flush, omit, Show, useContext } from "solid-js";
import { cx } from "./utils";

export type ControlSize = "sm" | "md" | "lg";

interface ControlOptions {
  size?: ControlSize;
  invalid?: boolean;
}

export interface FieldContextValue {
  controlId: string;
  describedBy?: string | undefined;
  invalid?: boolean;
  required?: boolean;
}

export const FieldContext = createContext<FieldContextValue | null>(null);

interface TextControlOptions extends ControlOptions {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

export type InputProps = ComponentProps<"input"> & TextControlOptions;

const TYPED_INPUT_TYPES = new Set<string>(["text", "search", "email", "url", "tel", "number"]);

export function Input(props: InputProps): JSX.Element {
  const field = useContext(FieldContext);
  const inputProps = omit(
    props,
    "class",
    "size",
    "invalid",
    "id",
    "aria-label",
    "aria-labelledby",
    "aria-describedby",
    "aria-invalid",
    "required",
    "onValueChange",
    "onInput",
    "value",
    "defaultValue",
  );
  const describedBy = () => [props["aria-describedby"], field?.describedBy].filter(Boolean).join(" ") || undefined;
  const typeCue = () => {
    const type = props.type;
    return type === undefined || (typeof type === "string" && TYPED_INPUT_TYPES.has(type)) ? "" : undefined;
  };
  const selectCue = () => (props.type === "radio" ? "" : undefined);
  if (!("value" in props)) {
    return (
      <input
        data-cuelume-type={typeCue()}
        data-cuelume-select={selectCue()}
        {...inputProps}
        defaultValue={props.defaultValue}
        class={cx("ui-input", props.class)}
        data-size={props.size ?? "md"}
        id={props.id ?? field?.controlId}
        aria-label={props["aria-label"]}
        aria-labelledby={props["aria-labelledby"]}
        aria-describedby={describedBy()}
        aria-invalid={props["aria-invalid"] ?? (props.invalid || field?.invalid ? "true" : undefined)}
        required={props.required ?? field?.required}
        onInput={
          props.onValueChange ? (event) => flush(() => props.onValueChange?.(event.currentTarget.value)) : props.onInput
        }
      />
    );
  }
  return (
    <input
      data-cuelume-type={typeCue()}
      data-cuelume-select={selectCue()}
      {...inputProps}
      value={props.value}
      class={cx("ui-input", props.class)}
      data-size={props.size ?? "md"}
      id={props.id ?? field?.controlId}
      aria-label={props["aria-label"]}
      aria-labelledby={props["aria-labelledby"]}
      aria-describedby={describedBy()}
      aria-invalid={props["aria-invalid"] ?? (props.invalid || field?.invalid ? "true" : undefined)}
      required={props.required ?? field?.required}
      onInput={
        props.onValueChange ? (event) => flush(() => props.onValueChange?.(event.currentTarget.value)) : props.onInput
      }
    />
  );
}

export type TextareaProps = ComponentProps<"textarea"> & TextControlOptions;

export function Textarea(props: TextareaProps): JSX.Element {
  const field = useContext(FieldContext);
  const textareaProps = omit(
    props,
    "class",
    "size",
    "invalid",
    "id",
    "aria-label",
    "aria-labelledby",
    "aria-describedby",
    "aria-invalid",
    "required",
    "onValueChange",
    "onInput",
    "value",
    "defaultValue",
  );
  const describedBy = () => [props["aria-describedby"], field?.describedBy].filter(Boolean).join(" ") || undefined;
  if (!("value" in props)) {
    return (
      <textarea
        data-cuelume-type=""
        {...textareaProps}
        defaultValue={props.defaultValue}
        class={cx("ui-textarea", props.class)}
        data-size={props.size ?? "md"}
        id={props.id ?? field?.controlId}
        aria-label={props["aria-label"]}
        aria-labelledby={props["aria-labelledby"]}
        aria-describedby={describedBy()}
        aria-invalid={props["aria-invalid"] ?? (props.invalid || field?.invalid ? "true" : undefined)}
        required={props.required ?? field?.required}
        onInput={
          props.onValueChange ? (event) => flush(() => props.onValueChange?.(event.currentTarget.value)) : props.onInput
        }
      />
    );
  }
  return (
    <textarea
      data-cuelume-type=""
      {...textareaProps}
      value={props.value}
      class={cx("ui-textarea", props.class)}
      data-size={props.size ?? "md"}
      id={props.id ?? field?.controlId}
      aria-label={props["aria-label"]}
      aria-labelledby={props["aria-labelledby"]}
      aria-describedby={describedBy()}
      aria-invalid={props["aria-invalid"] ?? (props.invalid || field?.invalid ? "true" : undefined)}
      required={props.required ?? field?.required}
      onInput={
        props.onValueChange ? (event) => flush(() => props.onValueChange?.(event.currentTarget.value)) : props.onInput
      }
    />
  );
}

export type NativeSelectProps = ComponentProps<"select"> & ControlOptions;

export function NativeSelect(props: NativeSelectProps): JSX.Element {
  const field = useContext(FieldContext);
  const others = omit(props, "class", "size", "invalid", "id", "aria-describedby", "aria-invalid", "required");
  const describedBy = () => [props["aria-describedby"], field?.describedBy].filter(Boolean).join(" ") || undefined;
  return (
    <select
      data-cuelume-select=""
      {...others}
      class={cx("ui-native-select", props.class)}
      data-size={props.size ?? "md"}
      id={props.id ?? field?.controlId}
      aria-describedby={describedBy()}
      aria-invalid={props["aria-invalid"] ?? (props.invalid || field?.invalid ? "true" : undefined)}
      required={props.required ?? field?.required}
    />
  );
}

export function Label(props: ComponentProps<"label">): JSX.Element {
  const field = useContext(FieldContext);
  const others = omit(props, "class", "children", "for");
  return (
    <label class={cx("ui-label", props.class)} for={props.for ?? field?.controlId} {...others}>
      {props.children}
    </label>
  );
}

export interface FieldProps extends JSX.HTMLAttributes<HTMLDivElement> {
  label: JSX.Element;
  description?: JSX.Element;
  error?: JSX.Element;
  required?: boolean;
  htmlFor?: string;
}

export function Field(props: FieldProps): JSX.Element {
  const generatedId = createUniqueId();
  const others = omit(props, "class", "children", "label", "description", "error", "required", "htmlFor");
  const descriptionId = `${generatedId}-description`;
  const errorId = `${generatedId}-error`;
  const fieldValue: FieldContextValue = {
    controlId: props.htmlFor ?? `${generatedId}-control`,
    get describedBy() {
      return props.error ? errorId : props.description ? descriptionId : undefined;
    },
    get invalid() {
      return Boolean(props.error);
    },
    get required() {
      return Boolean(props.required);
    },
  };
  return (
    <FieldContext value={fieldValue}>
      <div class={cx("ui-field", props.class)} data-invalid={props.error ? "" : undefined} {...others}>
        <Label>
          {props.label}
          <Show when={props.required}>
            <span class="ui-field-required" aria-hidden="true">
              *
            </span>
          </Show>
        </Label>
        {props.children}
        <Show when={props.description}>
          <div id={descriptionId} class="ui-field-description">
            {props.description}
          </div>
        </Show>
        <Show when={props.error}>
          <div id={errorId} class="ui-field-error" role="alert">
            {props.error}
          </div>
        </Show>
      </div>
    </FieldContext>
  );
}
