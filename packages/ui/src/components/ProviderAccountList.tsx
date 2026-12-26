import { PROVIDER_ACCOUNT_LABEL_MAX_LENGTH } from "@openbot/contracts/ipc";
import { Input } from "@openbot/ui";
import { untrack } from "solid-js";

export function ProviderAccountRenameField(props: {
  value: string;
  placeholder: string;
  label: string;
  maxLength?: number | undefined;
  onDone: (value: string | null) => void;
}) {
  let done = false;
  const finish = (value: string | null) => {
    if (done) return;
    done = true;
    props.onDone(value === null ? null : value.trim());
  };
  const returnFocusFromClosingMenu = (input: HTMLInputElement, next: EventTarget | null) => {
    if (!(next instanceof Element) || !next.closest('[role="menuitem"]')) return false;
    requestAnimationFrame(() => {
      if (!done && input.isConnected) input.focus({ preventScroll: true });
    });
    return true;
  };
  return (
    <Input
      class="provider-picker-account-rename"
      aria-label={props.label}
      defaultValue={untrack(() => props.value)}
      placeholder={props.placeholder}
      maxlength={props.maxLength ?? PROVIDER_ACCOUNT_LABEL_MAX_LENGTH}
      size="sm"
      ref={(element) => queueMicrotask(() => element.select())}
      onKeyDown={(event) => {
        if (event.key === "Escape") event.stopPropagation();
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") finish(event.currentTarget.value);
        if (event.key === "Escape") finish(null);
      }}
      onBlur={(event) => {
        if (returnFocusFromClosingMenu(event.currentTarget, event.relatedTarget)) return;
        finish(event.currentTarget.value);
      }}
    />
  );
}
