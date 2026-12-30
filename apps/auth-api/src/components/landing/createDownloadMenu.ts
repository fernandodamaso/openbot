import { createSignal, onSettled } from "solid-js";

export function createDownloadMenu() {
  const [open, setOpen] = createSignal(false);
  let root: HTMLElement | undefined;
  let trigger: HTMLElement | undefined;

  const menuItems = () => Array.from(root?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  function closeMenu(restoreFocus = false): void {
    setOpen(false);
    if (restoreFocus) trigger?.focus();
  }

  function openMenu(focus: "first" | "last" | false = false): void {
    setOpen(true);
    if (!focus) return;
    queueMicrotask(() => {
      const items = menuItems();
      (focus === "first" ? items[0] : items.at(-1))?.focus();
    });
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape" && open()) {
      event.preventDefault();
      closeMenu(true);
      return;
    }

    if (event.target === trigger && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      openMenu(event.key === "ArrowDown" ? "first" : "last");
      return;
    }

    if (!open() || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = menuItems();
    const activeElement = document.activeElement;
    const activeIndex = activeElement instanceof HTMLElement ? items.indexOf(activeElement) : -1;
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    event.preventDefault();
    items[nextIndex]?.focus();
  }

  onSettled(() => {
    const handleOutsidePointer = (event: PointerEvent) => {
      if (open() && event.target instanceof Node && !root?.contains(event.target)) closeMenu();
    };
    document.addEventListener("pointerdown", handleOutsidePointer);
    return () => document.removeEventListener("pointerdown", handleOutsidePointer);
  });

  return {
    open,
    openMenu,
    closeMenu,
    handleKeyDown,
    setRoot: (element: HTMLElement) => {
      root = element;
    },
    setTrigger: (element: HTMLElement) => {
      trigger = element;
    },
  };
}
