import type { AgentApproval } from "@openbot/contracts/ipc";

export type WholeApprovalRead = "loading" | "failed" | "unsupported";

export type CutApproval = Pick<AgentApproval, "agentId" | "turnId" | "requestId">;

export type WholeApprovalReadStates = Readonly<Record<string, WholeApprovalRead>>;

export interface WholeApprovalControls {
  state: (approval: CutApproval) => WholeApprovalRead;
  retry: (approval: CutApproval) => void;
}

export function wholeApprovalKey(approval: CutApproval): string {
  return JSON.stringify([approval.agentId, approval.turnId, String(approval.requestId)]);
}

export function createWholeApprovalReads(options: {
  read: (approval: CutApproval) => Promise<AgentApproval | "unsupported">;
  apply: (whole: AgentApproval) => boolean;
  show: (states: WholeApprovalReadStates) => void;
}) {
  let states = new Map<string, WholeApprovalRead>();
  let open = new Set<string>();

  function show(next: Map<string, WholeApprovalRead>): void {
    const same = next.size === states.size && [...next].every(([key, state]) => states.get(key) === state);
    states = next;
    if (!same) options.show(Object.fromEntries(next));
  }

  function settle(key: string, state: WholeApprovalRead | null): void {
    const next = new Map(states);
    if (state) next.set(key, state);
    else next.delete(key);
    show(next);
  }

  async function read(approval: CutApproval): Promise<void> {
    const key = wholeApprovalKey(approval);
    if (open.has(key)) return;
    const reads = open;
    reads.add(key);
    const result = await options.read(approval).catch((): "failed" => "failed");
    reads.delete(key);
    if (reads !== open || !states.has(key)) return;
    if (result === "failed" || result === "unsupported") settle(key, result);
    else settle(key, options.apply(result) ? null : "failed");
  }

  return {
    follow(cut: readonly CutApproval[]): void {
      show(
        new Map(
          cut.map((approval) => {
            const key = wholeApprovalKey(approval);
            return [key, states.get(key) ?? "loading"];
          }),
        ),
      );
      for (const approval of cut) void read(approval);
    },
    retry(approval: CutApproval): void {
      const key = wholeApprovalKey(approval);
      if (!states.has(key)) return;
      settle(key, "loading");
      void read(approval);
    },
    reset(): void {
      open = new Set();
      show(new Map());
    },
  };
}
