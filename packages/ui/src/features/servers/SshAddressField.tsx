import type { RunnerSshHost } from "@openbot/contracts/ipc";
import { createSignal, createUniqueId, flush, Show } from "solid-js";
import { IconButton } from "../../button";
import { Listbox } from "../../complex";
import { ChevronDown } from "../../icons";
import { Input, Popover } from "../../index";
import { useText } from "../../text";

export interface SshAddressFieldProps {
  value: string;
  hosts: readonly RunnerSshHost[];
  disabled: boolean;
  inputRef: (input: HTMLInputElement) => void;
  onValueChange: (value: string) => void;
  onPaste: (event: ClipboardEvent) => void;
  onPick: (host: RunnerSshHost) => void;
}

export function SshAddressField(props: SshAddressFieldProps) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  const [filters, setFilters] = createSignal(false);
  const [active, setActive] = createSignal(-1);
  const listId = `ssh-address-list-${createUniqueId()}`;
  const [box, setBox] = createSignal<HTMLDivElement>();
  let input: HTMLInputElement | undefined;
  const layer = () => box()?.closest("[role=dialog]") ?? document.body;
  const matches = () => {
    const typed = filters() ? props.value.trim().toLocaleLowerCase() : "";
    return props.hosts.filter(({ name, detail }) => `${name} ${detail ?? ""}`.toLocaleLowerCase().includes(typed));
  };
  const shown = () => open() && !props.disabled && matches().length > 0;
  const optionId = (index: number) => `${listId}-${index}`;
  const activeHost = () => (shown() ? matches()[active()] : undefined);
  const show = (filtered: boolean) => {
    setFilters(filtered);
    setActive(-1);
    setOpen(true);
  };
  const pick = (host: RunnerSshHost) => {
    setOpen(false);
    props.onPick(host);
    input?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!shown()) {
        show(false);
        flush();
      }
      const count = matches().length;
      const from = active() < 0 && event.key === "ArrowUp" ? 0 : active();
      if (count === 0) return;
      const next = (from + (event.key === "ArrowDown" ? 1 : count - 1)) % count;
      setActive(next);
      document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      const host = activeHost();
      if (!host) return;
      event.preventDefault();
      pick(host);
    } else if (event.key === "Escape" && shown()) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };
  return (
    <div ref={setBox} class="ssh-address-field">
      <Input
        ref={(element: HTMLInputElement) => {
          input = element;
          props.inputRef(element);
        }}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown() ? "true" : "false"}
        aria-controls={shown() ? listId : undefined}
        aria-activedescendant={activeHost() ? optionId(active()) : undefined}
        placeholder="203.0.113.7"
        value={props.value}
        disabled={props.disabled}
        autocomplete="off"
        spellcheck={false}
        onClick={() => show(false)}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        onPaste={(event: ClipboardEvent) => props.onPaste(event)}
        onValueChange={(value) => {
          props.onValueChange(value);
          show(true);
        }}
      />
      <Show when={props.hosts.length > 0}>
        <IconButton
          class="ssh-address-toggle"
          variant="ghost"
          size="icon-xs"
          type="button"
          tabindex={-1}
          label={t("server.settings.sharingHosts")}
          disabled={props.disabled}
          onPointerDown={(event: PointerEvent) => event.preventDefault()}
          onClick={() => {
            input?.focus();
            if (shown()) setOpen(false);
            else show(false);
          }}
        >
          <ChevronDown aria-hidden="true" />
        </IconButton>
      </Show>
      <Popover.Root
        open={shown()}
        onOpenChange={(next) => {
          if (!next) setOpen(false);
        }}
        anchorRef={box}
        placement="bottom-start"
        gutter={4}
        sameWidth
      >
        <Popover.Portal mount={layer()}>
          <Popover.Content
            class="ui-select-content ssh-address-list"
            onOpenAutoFocus={(event: Event) => event.preventDefault()}
            onCloseAutoFocus={(event: Event) => event.preventDefault()}
            onInteractOutside={(event) => {
              if (event.target instanceof Node && box()?.contains(event.target)) event.preventDefault();
            }}
          >
            <Listbox.Root<RunnerSshHost>
              as="div"
              id={listId}
              class="ui-select-listbox"
              aria-label={t("server.settings.sharingHosts")}
              options={matches()}
              optionValue="name"
              optionTextValue="name"
              selectionMode="single"
              allowDuplicateSelectionEvents={true}
              shouldUseVirtualFocus={true}
              shouldSelectOnPressUp={true}
              value={[]}
              onChange={(keys) => {
                const name = keys.values().next().value;
                const host = matches().find((candidate) => candidate.name === name);
                if (host) pick(host);
              }}
              renderItem={(item) => (
                <Listbox.Item
                  item={item}
                  id={optionId(matches().indexOf(item.rawValue))}
                  class="ui-select-item"
                  data-active={activeHost() === item.rawValue ? "" : undefined}
                  onPointerDown={(event: PointerEvent) => event.preventDefault()}
                >
                  <span class="ssh-address-name">{item.rawValue.name}</span>
                  <span class="ssh-address-detail">{item.rawValue.detail}</span>
                </Listbox.Item>
              )}
            />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
