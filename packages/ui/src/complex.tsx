import * as AlertDialogPrimitive from "@kobalte/core/alert-dialog";
import * as ComboboxPrimitive from "@kobalte/core/combobox";
import * as ContextMenuPrimitive from "@kobalte/core/context-menu";
import * as DialogPrimitive from "@kobalte/core/dialog";
import * as DropdownMenuPrimitive from "@kobalte/core/dropdown-menu";
import * as ListboxPrimitive from "@kobalte/core/listbox";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import * as PopoverPrimitive from "@kobalte/core/popover";
import * as RadioGroupPrimitive from "@kobalte/core/radio-group";
import * as KobalteSelect from "@kobalte/core/select";
import * as TabsPrimitive from "@kobalte/core/tabs";
import * as TooltipPrimitive from "@kobalte/core/tooltip";
import type { JSX, ValidComponent } from "@solidjs/web";
import { HotkeysProvider } from "@tanstack/solid-hotkeys";
import {
  createContext,
  createEffect,
  createSignal,
  createUniqueId,
  flush,
  merge,
  onCleanup,
  onSettled,
  type ParentProps,
  untrack,
  useContext,
} from "solid-js";
import { useMenuMotion } from "./menu-motion";
import { useTypeAheadSpaceGuard } from "./menu-type-ahead";
import { createPressedPopupCue } from "./utils";

type OpenChangeHandler = (open: boolean) => void;

function withBaseClass(baseClass: string, className: string | undefined): string {
  return className ? `${baseClass} ${className}` : baseClass;
}

function returnsFromSubmenu(event: FocusEvent): boolean {
  const from = event.relatedTarget;
  const menu = event.currentTarget;
  return (
    event.target instanceof Element &&
    event.target.getAttribute("aria-haspopup") === "true" &&
    from instanceof Node &&
    menu instanceof Node &&
    !menu.contains(from)
  );
}

function focusInWithSettledKey<T>(
  upstream: () => JSX.EventHandlerUnion<T, FocusEvent> | undefined,
): JSX.EventHandler<T, FocusEvent> {
  return (event) => {
    const handler = upstream();
    if (typeof handler === "function") handler(event);
    else if (handler) handler[0](handler[1], event);
    if (returnsFromSubmenu(event)) flush();
  };
}

function focusRestoreHandler(upstream: () => OpenChangeHandler | undefined): OpenChangeHandler {
  let restoreTarget: HTMLElement | null = null;
  return (open) => {
    if (open) {
      restoreTarget = focusedElement();
    } else {
      const openTrigger = Array.from(
        document.querySelectorAll<HTMLElement>('[aria-haspopup][aria-expanded="true"][aria-controls]'),
      ).find((element) => {
        const controlledId = element.getAttribute("aria-controls");
        const controlledElement = controlledId ? document.getElementById(controlledId) : null;
        return controlledElement?.matches('[role="alertdialog"], [role="dialog"], [role="menu"]');
      });
      restoreTarget = openTrigger ?? restoreTarget;
    }
    const focusAtClose = document.activeElement;
    const surfaceOwnedFocus =
      focusAtClose === null ||
      focusAtClose === document.body ||
      focusAtClose === restoreTarget ||
      focusAtClose.closest('[role="dialog"], [role="alertdialog"]') !== null;

    upstream()?.(open);

    if (!open && surfaceOwnedFocus && restoreTarget?.isConnected) {
      const target = restoreTarget;
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => {
          const active = document.activeElement;
          if (active === null || active === document.body || active === focusAtClose) target.focus();
        }),
      );
    }
  };
}

function focusedElement(): HTMLElement | null {
  return document.activeElement instanceof HTMLElement && document.activeElement !== document.body
    ? document.activeElement
    : null;
}

interface MenuVisit {
  trigger: HTMLElement | null;
  phase: "open" | "dismissed" | "selected";
  pending?: (() => void) | undefined;
}

function menuTrigger(panel: HTMLElement | undefined) {
  if (!panel?.id) return null;
  for (const candidate of document.querySelectorAll<HTMLElement>('[aria-expanded="true"][aria-haspopup]')) {
    if (candidate.getAttribute("aria-controls") === panel.id) return candidate;
  }
  return null;
}

function menuLifecycle(props: DropdownMenuPrimitive.DropdownMenuRootProps) {
  let panel: HTMLElement | undefined;
  let visit: MenuVisit | undefined;

  function transition(open: boolean) {
    if (open) {
      if (visit?.phase !== "open") visit = { phase: "open", trigger: focusedElement() };
      return;
    }
    const current = visit;
    if (current?.phase !== "open") return;
    current.trigger = menuTrigger(panel) ?? current.trigger;
    current.phase = current.pending ? "selected" : "dismissed";
    if (current.phase === "dismissed" && current.trigger?.isConnected) {
      window.requestAnimationFrame(() => {
        if (visit !== current) return;
        window.requestAnimationFrame(() => {
          if (current === visit && current.trigger?.isConnected && acceptsFocus(false, panel)) {
            current.trigger.focus();
          }
        });
      });
    }
  }

  function acceptsFocus(opening: boolean, element: HTMLElement | undefined) {
    if (!visit || visit.pending || visit.phase !== (opening ? "open" : "dismissed")) return false;
    if (!opening && element !== panel) return false;
    const active = document.activeElement;
    return active === visit.trigger || active === document.body || Boolean(active && panel?.contains(active));
  }

  if (untrack(() => props.open ?? props.defaultOpen)) transition(true);
  createEffect(
    () => props.open,
    (value) => {
      if (value !== undefined) transition(value);
    },
  );
  onCleanup(() => {
    visit = undefined;
  });

  return {
    acceptsFocus,
    request(open: boolean) {
      if (props.open === undefined) transition(open);
      props.onOpenChange?.(open);
    },
    attach(element: HTMLElement) {
      panel = element;
    },
    defer(callback: () => void) {
      if (visit && !visit.pending) visit.pending = callback;
    },
    detach(element: HTMLElement | undefined) {
      const current = visit;
      if (element !== panel || current?.phase !== "selected" || !current.pending) return;
      const run = current.pending;
      current.pending = undefined;
      queueMicrotask(() => {
        if (visit !== current) return;
        if (current.trigger?.isConnected) current.trigger.focus();
        if (visit === current) run();
      });
    },
  };
}

const ActiveMenu = createContext<ReturnType<typeof menuLifecycle>>();

function managedMenu(Root: typeof DropdownMenuPrimitive.Root) {
  return (props: DropdownMenuPrimitive.DropdownMenuRootProps) => {
    const menu = menuLifecycle(props);
    return (
      <ActiveMenu value={menu}>
        <Root {...props} onOpenChange={menu.request} />
      </ActiveMenu>
    );
  };
}

function usePanelFocus(props: { onOpenAutoFocus?: (event: Event) => void; onCloseAutoFocus?: (event: Event) => void }) {
  const menu = useContext(ActiveMenu);
  let panel: HTMLElement | undefined;
  onCleanup(() => menu?.detach(panel));
  return {
    ref(node: HTMLElement) {
      panel = node;
      menu?.attach(node);
    },
    enter(event: Event) {
      props.onOpenAutoFocus?.(event);
      if (menu && !menu.acceptsFocus(true, panel)) event.preventDefault();
    },
    leave(event: Event) {
      props.onCloseAutoFocus?.(event);
      if (menu && !menu.acceptsFocus(false, panel)) event.preventDefault();
    },
  };
}

function ActionMenuItem<T extends ValidComponent = "div">(
  props: PolymorphicProps<T, DropdownMenuPrimitive.DropdownMenuItemProps<T>> & {
    onSelectAfterClose?: (() => void) | undefined;
  },
) {
  const menu = useContext(ActiveMenu);
  function select() {
    props.onSelect?.();
    const followUp = props.onSelectAfterClose;
    if (followUp) {
      if (!menu || props.closeOnSelect === false) followUp();
      else menu.defer(followUp);
    }
  }
  const itemProps = merge(props, { onSelect: select, onSelectAfterClose: undefined });
  return <DropdownMenuPrimitive.Item<T> data-cuelume-tap="" {...itemProps} />;
}

function SelectRootAdapter<Option, OptGroup = never, T extends ValidComponent = "div">(
  props: PolymorphicProps<T, KobalteSelect.SelectRootProps<Option, OptGroup, T>>,
) {
  return KobalteSelect.Root<Option, OptGroup, T>(props);
}

function ComboboxRootAdapter<Option, OptGroup = never, T extends ValidComponent = "div">(
  props: PolymorphicProps<T, ComboboxPrimitive.ComboboxRootProps<Option, OptGroup, T>>,
) {
  return ComboboxPrimitive.Root<Option, OptGroup, T>(props);
}

function ListboxRootAdapter<Option, OptGroup = never, T extends ValidComponent = "ul">(
  props: PolymorphicProps<T, ListboxPrimitive.ListboxRootProps<Option, OptGroup, T>>,
) {
  return ListboxPrimitive.Root<Option, OptGroup, T>(props);
}

interface DialogApi {
  Root: typeof DialogPrimitive.Root;
  Portal: typeof DialogPrimitive.Portal;
  Trigger: typeof DialogPrimitive.Trigger;
  Overlay: typeof DialogPrimitive.Overlay;
  Content: typeof DialogPrimitive.Content;
  Title: typeof DialogPrimitive.Title;
  Description: typeof DialogPrimitive.Description;
  CloseButton: typeof DialogPrimitive.CloseButton;
}

export function dialogOpen(): boolean {
  return document.querySelector(".ui-dialog-content") !== null;
}

const [mountedDialogs, setMountedDialogs] = createSignal(0);

export const dialogShown = () => mountedDialogs() > 0;

function DialogScope(props: ParentProps) {
  const scope = `dialog-${createUniqueId()}`;
  onSettled(() => {
    setMountedDialogs((count) => count + 1);
    return () => setMountedDialogs((count) => count - 1);
  });
  return (
    <HotkeysProvider scope={scope} exclusive>
      {props.children}
    </HotkeysProvider>
  );
}

export const Dialog: DialogApi = {
  Root: (props) => <DialogPrimitive.Root {...props} onOpenChange={focusRestoreHandler(() => props.onOpenChange)} />,
  Portal: (props) => <DialogPrimitive.Portal {...props} />,
  Trigger: (props) => <DialogPrimitive.Trigger data-cuelume-open="" {...props} />,
  Overlay: (props) => <DialogPrimitive.Overlay {...props} class={withBaseClass("ui-dialog-overlay", props.class)} />,
  Content: (props) => (
    <DialogScope>
      <DialogPrimitive.Content
        {...props}
        class={withBaseClass("ui-dialog-content", props.class)}
        onInteractOutside={(event) => {
          props.onInteractOutside?.(event);
          const target = event.detail.originalEvent.target;
          if (target instanceof Element && target.closest("[data-kb-top-layer]")) event.preventDefault();
        }}
      />
    </DialogScope>
  ),
  Title: (props) => <DialogPrimitive.Title {...props} />,
  Description: (props) => <DialogPrimitive.Description {...props} />,
  CloseButton: (props) => <DialogPrimitive.CloseButton data-cuelume-close="" {...props} />,
};

interface AlertDialogApi {
  Root: typeof AlertDialogPrimitive.Root;
  Portal: typeof AlertDialogPrimitive.Portal;
  Trigger: typeof AlertDialogPrimitive.Trigger;
  Overlay: typeof AlertDialogPrimitive.Overlay;
  Content: typeof AlertDialogPrimitive.Content;
  Title: typeof AlertDialogPrimitive.Title;
  Description: typeof AlertDialogPrimitive.Description;
  CloseButton: typeof AlertDialogPrimitive.CloseButton;
}

export const AlertDialog: AlertDialogApi = {
  Root: (props) => (
    <AlertDialogPrimitive.Root {...props} onOpenChange={focusRestoreHandler(() => props.onOpenChange)} />
  ),
  Portal: (props) => <AlertDialogPrimitive.Portal {...props} />,
  Trigger: (props) => <AlertDialogPrimitive.Trigger data-cuelume-open="" {...props} />,
  Overlay: (props) => (
    <AlertDialogPrimitive.Overlay {...props} class={withBaseClass("ui-dialog-overlay", props.class)} />
  ),
  Content: (props) => (
    <DialogScope>
      <AlertDialogPrimitive.Content {...props} class={withBaseClass("ui-dialog-content", props.class)} />
    </DialogScope>
  ),
  Title: (props) => <AlertDialogPrimitive.Title {...props} />,
  Description: (props) => <AlertDialogPrimitive.Description {...props} />,
  CloseButton: (props) => <AlertDialogPrimitive.CloseButton data-cuelume-close="" {...props} />,
};

interface DropdownMenuApi {
  Root: typeof DropdownMenuPrimitive.Root;
  Portal: typeof DropdownMenuPrimitive.Portal;
  Trigger: typeof DropdownMenuPrimitive.Trigger;
  Content: typeof DropdownMenuPrimitive.Content;
  Sub: typeof DropdownMenuPrimitive.Sub;
  SubTrigger: typeof DropdownMenuPrimitive.SubTrigger;
  SubContent: typeof DropdownMenuPrimitive.SubContent;
  Item: typeof ActionMenuItem;
  CheckboxItem: typeof DropdownMenuPrimitive.CheckboxItem;
  RadioGroup: typeof DropdownMenuPrimitive.RadioGroup;
  RadioItem: typeof DropdownMenuPrimitive.RadioItem;
  Separator: typeof DropdownMenuPrimitive.Separator;
}

export const DropdownMenu: DropdownMenuApi = {
  Root: managedMenu(DropdownMenuPrimitive.Root),
  Portal: (props) => <DropdownMenuPrimitive.Portal {...props} />,
  Trigger: (props) => {
    const press = createPressedPopupCue();
    return (
      <DropdownMenuPrimitive.Trigger
        data-cuelume-open={press.cue()}
        data-cuelume-emphasis="subtle"
        {...props}
        ref={[props.ref, press.ref]}
      />
    );
  },
  Content: (props) => {
    const motion = useMenuMotion();
    const typeAheadSpace = useTypeAheadSpaceGuard();
    const focus = usePanelFocus(props);
    return (
      <DropdownMenuPrimitive.Content
        data-kb-top-layer=""
        {...props}
        onFocusIn={focusInWithSettledKey(() => props.onFocusIn)}
        ref={[props.ref, motion, typeAheadSpace, focus.ref]}
        onOpenAutoFocus={focus.enter}
        onCloseAutoFocus={focus.leave}
        class={withBaseClass("ui-action-menu", props.class)}
      />
    );
  },
  Sub: (props) => <DropdownMenuPrimitive.Sub overlap {...props} />,
  SubTrigger: DropdownMenuPrimitive.SubTrigger,
  SubContent: (props) => {
    const motion = useMenuMotion();
    const typeAheadSpace = useTypeAheadSpaceGuard();
    return (
      <DropdownMenuPrimitive.SubContent
        data-kb-top-layer=""
        {...props}
        onFocusIn={focusInWithSettledKey(() => props.onFocusIn)}
        ref={[props.ref, motion, typeAheadSpace]}
      />
    );
  },
  Item: ActionMenuItem,
  CheckboxItem: (props) => <DropdownMenuPrimitive.CheckboxItem data-cuelume-toggle="" {...props} />,
  RadioGroup: (props) => <DropdownMenuPrimitive.RadioGroup {...props} />,
  RadioItem: (props) => <DropdownMenuPrimitive.RadioItem data-cuelume-select="" {...props} />,
  Separator: (props) => <DropdownMenuPrimitive.Separator {...props} />,
};

interface ContextMenuApi {
  Root: typeof ContextMenuPrimitive.Root;
  Portal: typeof ContextMenuPrimitive.Portal;
  Trigger: typeof ContextMenuPrimitive.Trigger;
  Content: typeof ContextMenuPrimitive.Content;
  Sub: typeof ContextMenuPrimitive.Sub;
  SubTrigger: typeof ContextMenuPrimitive.SubTrigger;
  SubContent: typeof ContextMenuPrimitive.SubContent;
  Item: typeof ActionMenuItem;
  RadioGroup: typeof ContextMenuPrimitive.RadioGroup;
  RadioItem: typeof ContextMenuPrimitive.RadioItem;
  Separator: typeof ContextMenuPrimitive.Separator;
}

export const ContextMenu: ContextMenuApi = {
  Root: managedMenu(ContextMenuPrimitive.Root),
  Portal: (props) => <ContextMenuPrimitive.Portal {...props} />,
  Trigger: (props) => <ContextMenuPrimitive.Trigger {...props} />,
  Content: (props) => {
    const motion = useMenuMotion();
    const typeAheadSpace = useTypeAheadSpaceGuard();
    const focus = usePanelFocus(props);
    return (
      <ContextMenuPrimitive.Content
        data-kb-top-layer=""
        {...props}
        onFocusIn={focusInWithSettledKey(() => props.onFocusIn)}
        ref={[props.ref, motion, typeAheadSpace, focus.ref]}
        onOpenAutoFocus={focus.enter}
        onCloseAutoFocus={focus.leave}
        class={withBaseClass("ui-action-menu", props.class)}
      />
    );
  },
  Sub: (props) => <ContextMenuPrimitive.Sub overlap {...props} />,
  SubTrigger: ContextMenuPrimitive.SubTrigger,
  SubContent: (props) => {
    const motion = useMenuMotion();
    const typeAheadSpace = useTypeAheadSpaceGuard();
    return (
      <ContextMenuPrimitive.SubContent
        data-kb-top-layer=""
        {...props}
        onFocusIn={focusInWithSettledKey(() => props.onFocusIn)}
        ref={[props.ref, motion, typeAheadSpace]}
      />
    );
  },
  Item: ActionMenuItem,
  RadioGroup: (props) => <ContextMenuPrimitive.RadioGroup {...props} />,
  RadioItem: (props) => <ContextMenuPrimitive.RadioItem data-cuelume-select="" {...props} />,
  Separator: (props) => <ContextMenuPrimitive.Separator {...props} />,
};

interface PopoverApi {
  Root: typeof PopoverPrimitive.Root;
  Portal: typeof PopoverPrimitive.Portal;
  Trigger: typeof PopoverPrimitive.Trigger;
  Content: typeof PopoverPrimitive.Content;
  Title: typeof PopoverPrimitive.Title;
  Description: typeof PopoverPrimitive.Description;
  CloseButton: typeof PopoverPrimitive.CloseButton;
}

export const Popover: PopoverApi = {
  Root: (props) => <PopoverPrimitive.Root {...props} onOpenChange={focusRestoreHandler(() => props.onOpenChange)} />,
  Portal: (props) => <PopoverPrimitive.Portal {...props} />,
  Trigger: (props) => {
    const context = PopoverPrimitive.usePopoverContext();
    return (
      <PopoverPrimitive.Trigger
        data-cuelume-open={context.isOpen() ? "close" : ""}
        data-cuelume-emphasis="subtle"
        {...props}
      />
    );
  },
  Content: (props) => <PopoverPrimitive.Content {...props} />,
  Title: (props) => <PopoverPrimitive.Title {...props} />,
  Description: (props) => <PopoverPrimitive.Description {...props} />,
  CloseButton: (props) => (
    <PopoverPrimitive.CloseButton data-cuelume-close="" data-cuelume-emphasis="subtle" {...props} />
  ),
};

interface TooltipApi {
  Root: typeof TooltipPrimitive.Root;
  Portal: typeof TooltipPrimitive.Portal;
  Trigger: typeof TooltipPrimitive.Trigger;
  Content: typeof TooltipPrimitive.Content;
}

export const Tooltip: TooltipApi = {
  Root: (props) => <TooltipPrimitive.Root {...props} />,
  Portal: (props) => <TooltipPrimitive.Portal {...props} />,
  Trigger: (props) => <TooltipPrimitive.Trigger {...props} />,
  Content: (props) => <TooltipPrimitive.Content {...props} />,
};

interface TabsApi {
  Root: typeof TabsPrimitive.Root;
  List: typeof TabsPrimitive.List;
  Trigger: typeof TabsPrimitive.Trigger;
  Content: typeof TabsPrimitive.Content;
  Indicator: typeof TabsPrimitive.Indicator;
}

export const Tabs: TabsApi = {
  Root: (props) => <TabsPrimitive.Root {...props} />,
  List: (props) => <TabsPrimitive.List {...props} />,
  Trigger: (props) => <TabsPrimitive.Trigger data-cuelume-select="" {...props} />,
  Content: (props) => <TabsPrimitive.Content {...props} />,
  Indicator: (props) => <TabsPrimitive.Indicator {...props} />,
};

interface RadioGroupApi {
  Root: typeof RadioGroupPrimitive.Root;
  Label: typeof RadioGroupPrimitive.Label;
  Description: typeof RadioGroupPrimitive.Description;
  ErrorMessage: typeof RadioGroupPrimitive.ErrorMessage;
  Item: typeof RadioGroupPrimitive.Item;
  ItemInput: typeof RadioGroupPrimitive.ItemInput;
  ItemControl: typeof RadioGroupPrimitive.ItemControl;
  ItemIndicator: typeof RadioGroupPrimitive.ItemIndicator;
  ItemLabel: typeof RadioGroupPrimitive.ItemLabel;
  ItemDescription: typeof RadioGroupPrimitive.ItemDescription;
}

export const RadioGroup: RadioGroupApi = {
  Root: (props) => <RadioGroupPrimitive.Root {...props} />,
  Label: (props) => <RadioGroupPrimitive.Label {...props} />,
  Description: (props) => <RadioGroupPrimitive.Description {...props} />,
  ErrorMessage: (props) => <RadioGroupPrimitive.ErrorMessage {...props} />,
  Item: (props) => <RadioGroupPrimitive.Item {...props} />,
  ItemInput: (props) => <RadioGroupPrimitive.ItemInput {...props} />,
  ItemControl: (props) => <RadioGroupPrimitive.ItemControl {...props} />,
  ItemIndicator: (props) => <RadioGroupPrimitive.ItemIndicator {...props} />,
  ItemLabel: (props) => <RadioGroupPrimitive.ItemLabel {...props} />,
  ItemDescription: (props) => <RadioGroupPrimitive.ItemDescription {...props} />,
};

interface SelectPrimitiveApi {
  Root: typeof KobalteSelect.Root;
  Label: typeof KobalteSelect.Label;
  Description: typeof KobalteSelect.Description;
  ErrorMessage: typeof KobalteSelect.ErrorMessage;
  Trigger: typeof KobalteSelect.Trigger;
  Value: typeof KobalteSelect.Value;
  HiddenSelect: typeof KobalteSelect.HiddenSelect;
  Portal: typeof KobalteSelect.Portal;
  Content: typeof KobalteSelect.Content;
  Listbox: typeof KobalteSelect.Listbox;
  Item: typeof KobalteSelect.Item;
  ItemLabel: typeof KobalteSelect.ItemLabel;
  ItemIndicator: typeof KobalteSelect.ItemIndicator;
}

export const SelectPrimitive: SelectPrimitiveApi = {
  Root: SelectRootAdapter,
  Label: (props) => <KobalteSelect.Label {...props} />,
  Description: (props) => <KobalteSelect.Description {...props} />,
  ErrorMessage: (props) => <KobalteSelect.ErrorMessage {...props} />,
  Trigger: (props) => {
    const press = createPressedPopupCue();
    return (
      <KobalteSelect.Trigger
        data-cuelume-open={press.cue()}
        data-cuelume-emphasis="subtle"
        {...props}
        ref={[props.ref, press.ref]}
      />
    );
  },
  Value: (props) => <KobalteSelect.Value {...props} />,
  HiddenSelect: (props) => <KobalteSelect.HiddenSelect {...props} />,
  Portal: (props) => <KobalteSelect.Portal {...props} />,
  Content: (props) => <KobalteSelect.Content {...props} />,
  Listbox: (props) => <KobalteSelect.Listbox {...props} />,
  Item: (props) => <KobalteSelect.Item data-cuelume-select="" {...props} />,
  ItemLabel: (props) => <KobalteSelect.ItemLabel {...props} />,
  ItemIndicator: (props) => <KobalteSelect.ItemIndicator {...props} />,
};

interface ComboboxApi {
  Root: typeof ComboboxPrimitive.Root;
  Label: typeof ComboboxPrimitive.Label;
  Description: typeof ComboboxPrimitive.Description;
  ErrorMessage: typeof ComboboxPrimitive.ErrorMessage;
  Control: typeof ComboboxPrimitive.Control;
  Input: typeof ComboboxPrimitive.Input;
  Trigger: typeof ComboboxPrimitive.Trigger;
  HiddenSelect: typeof ComboboxPrimitive.HiddenSelect;
  Portal: typeof ComboboxPrimitive.Portal;
  Content: typeof ComboboxPrimitive.Content;
  Listbox: typeof ComboboxPrimitive.Listbox;
  Item: typeof ComboboxPrimitive.Item;
  ItemLabel: typeof ComboboxPrimitive.ItemLabel;
  ItemIndicator: typeof ComboboxPrimitive.ItemIndicator;
  Section: typeof ComboboxPrimitive.Section;
}

export const Combobox: ComboboxApi = {
  Root: ComboboxRootAdapter,
  Label: (props) => <ComboboxPrimitive.Label {...props} />,
  Description: (props) => <ComboboxPrimitive.Description {...props} />,
  ErrorMessage: (props) => <ComboboxPrimitive.ErrorMessage {...props} />,
  Control: (props) => <ComboboxPrimitive.Control {...props} />,
  Input: (props) => <ComboboxPrimitive.Input data-cuelume-type="" {...props} />,
  Trigger: (props) => {
    const press = createPressedPopupCue();
    return (
      <ComboboxPrimitive.Trigger
        data-cuelume-open={press.cue()}
        data-cuelume-emphasis="subtle"
        {...props}
        ref={[props.ref, press.ref]}
      />
    );
  },
  HiddenSelect: (props) => <ComboboxPrimitive.HiddenSelect {...props} />,
  Portal: (props) => <ComboboxPrimitive.Portal {...props} />,
  Content: (props) => <ComboboxPrimitive.Content {...props} />,
  Listbox: (props) => <ComboboxPrimitive.Listbox {...props} />,
  Item: (props) => <ComboboxPrimitive.Item data-cuelume-select="" {...props} />,
  ItemLabel: (props) => <ComboboxPrimitive.ItemLabel {...props} />,
  ItemIndicator: (props) => <ComboboxPrimitive.ItemIndicator {...props} />,
  Section: (props) => <ComboboxPrimitive.Section {...props} />,
};

interface ListboxApi {
  Root: typeof ListboxPrimitive.Root;
  Item: typeof ListboxPrimitive.Item;
  ItemLabel: typeof ListboxPrimitive.ItemLabel;
  ItemDescription: typeof ListboxPrimitive.ItemDescription;
  ItemIndicator: typeof ListboxPrimitive.ItemIndicator;
  Section: typeof ListboxPrimitive.Section;
}

export const Listbox: ListboxApi = {
  Root: ListboxRootAdapter,
  Item: (props) => <ListboxPrimitive.Item data-cuelume-select="" {...props} />,
  ItemLabel: (props) => <ListboxPrimitive.ItemLabel {...props} />,
  ItemDescription: (props) => <ListboxPrimitive.ItemDescription {...props} />,
  ItemIndicator: (props) => <ListboxPrimitive.ItemIndicator {...props} />,
  Section: (props) => <ListboxPrimitive.Section {...props} />,
};
