import { createSignal } from "solid-js";
import { z } from "zod";

export function createDismissalStore(key: string, limit: number) {
  const dismissalsSchema = z.array(z.string().min(1)).max(limit);

  function read(): string[] {
    try {
      const parsed = dismissalsSchema.safeParse(JSON.parse(window.localStorage.getItem(key) ?? "[]"));
      return parsed.success ? parsed.data : [];
    } catch {
      return [];
    }
  }

  const [dismissals, setDismissals] = createSignal<readonly string[]>(read());

  function save(entries: readonly string[]): void {
    const next = entries.slice(-limit);
    setDismissals(next);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {}
  }

  return { dismissals, read, save };
}
