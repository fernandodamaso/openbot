import type { UnsavedWorkKind } from "@openbot/contracts/ipc";

interface ReportingWindow {
  readonly id: number;
  isDestroyed(): boolean;
  once(event: "destroyed", listener: () => void): unknown;
  on(event: "render-process-gone", listener: () => void): unknown;
}

export class UnsavedWork {
  readonly #reports = new Map<number, readonly UnsavedWorkKind[]>();
  readonly #watched = new Set<number>();

  report(window: ReportingWindow, kinds: readonly UnsavedWorkKind[]): void {
    if (window.isDestroyed()) return;
    const { id } = window;
    if (!this.#watched.has(id)) {
      this.#watched.add(id);
      window.once("destroyed", () => {
        this.#watched.delete(id);
        this.#reports.delete(id);
      });
      window.on("render-process-gone", () => this.#reports.delete(id));
    }
    if (kinds.length === 0) this.#reports.delete(id);
    else this.#reports.set(id, [...new Set(kinds)]);
  }

  kinds(): UnsavedWorkKind[] {
    return [...new Set([...this.#reports.values()].flat())];
  }
}
