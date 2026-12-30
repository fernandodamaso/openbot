import { createListeners } from "@/shared/lib/listeners";

export function createConnectionOwners() {
  const copies: symbol[] = [];
  const { subscribe, notify } = createListeners();

  function close(copy: symbol) {
    const index = copies.indexOf(copy);
    if (index < 0) return;
    copies.splice(index, 1);
    notify();
  }

  function claim(copy: symbol) {
    const index = copies.indexOf(copy);
    if (index < 0 || index === copies.length - 1) return;
    copies.splice(index, 1);
    copies.push(copy);
    notify();
  }

  return {
    subscribe,
    owns: (copy: symbol) => copies.length === 0 || copies.at(-1) === copy,
    open(copy: symbol): () => void {
      copies.push(copy);
      notify();
      return () => close(copy);
    },
    claim,
  };
}
