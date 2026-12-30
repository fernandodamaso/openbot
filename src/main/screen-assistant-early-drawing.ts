import { Deferred, Effect } from "effect";
import type { ScreenButton } from "./screen-assistant-buttons";
import { canvasActions } from "./screen-assistant-canvas";
import type { ScreenTiles } from "./screen-assistant-frames";
import type { AssistantAction, AssistantImageSize, AssistantPlan } from "./screen-assistant-plan";

type DrawingPlan = AssistantPlan & Required<Pick<AssistantPlan, "actions" | "edits">>;

export interface DrawingItem {
  plan: DrawingPlan;
  from: number;
  to: number;
}

function isDrawingPlan(plan: AssistantPlan | null): plan is DrawingPlan {
  return !!plan?.edits && !!plan.actions;
}

export class EarlyDrawing {
  buttons: readonly ScreenButton[] | null = null;
  tiles: ScreenTiles | null = null;
  #plan: DrawingPlan | null = null;
  #drawn: readonly AssistantAction[] = [];
  #items: DrawingPlan["edits"]["items"] = [];
  #sent = 0;
  #started = false;
  #closed = false;
  #changed = Deferred.makeUnsafe<void>();

  get sent(): number {
    return this.#sent;
  }

  get started(): boolean {
    return this.#started;
  }

  get closed(): boolean {
    return this.#closed;
  }

  get startedItems(): DrawingPlan["edits"]["items"] {
    return this.#items;
  }

  get summary(): string {
    return this.#plan?.summary ?? "";
  }

  offer(plan: AssistantPlan | null): void {
    if (this.#closed || !isDrawingPlan(plan)) return;
    this.#plan = plan;
    this.#wake();
  }

  close(): void {
    this.#closed = true;
    this.#wake();
  }

  begin({ plan, to }: DrawingItem, size: AssistantImageSize): void {
    this.#started = true;
    this.#drawn = plan.actions.slice(0, to);
    const { items, tools } = plan.edits;
    const last = items.findLastIndex(
      (_, index) => (canvasActions(items.slice(0, index + 1), tools, size)?.length ?? Number.POSITIVE_INFINITY) <= to,
    );
    this.#items = items.slice(0, last + 1);
  }

  finish({ to }: DrawingItem): void {
    this.#sent = to;
  }

  continues(plan: AssistantPlan | null): plan is DrawingPlan {
    return (
      isDrawingPlan(plan) && JSON.stringify(plan.actions.slice(0, this.#drawn.length)) === JSON.stringify(this.#drawn)
    );
  }

  readonly next = Effect.fn("EarlyDrawing.next")(function* (this: EarlyDrawing) {
    while (!this.#closed) {
      const changed = this.#changed;
      const plan = this.#plan;
      if (plan && plan.actions.length > this.#sent) {
        if (!this.continues(plan)) return null;
        const from = this.#sent;
        const end = plan.actions.findIndex(
          (action, index) => index > 0 && index >= from && action.kind === "key" && action.name === "escape",
        );
        return end < 0 ? null : ({ plan, from, to: end + 1 } satisfies DrawingItem);
      }
      yield* Deferred.await(changed);
    }
    return null;
  });

  #wake(): void {
    const changed = this.#changed;
    this.#changed = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(changed, Effect.void);
  }
}
