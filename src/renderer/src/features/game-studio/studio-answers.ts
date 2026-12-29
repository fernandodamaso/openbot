import type { StudioAnswersPage } from "@openbot/ui/features/game-studio/studio-answers";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, onSettled, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { createScopeGuard } from "../../scope-lifetime";
import type { StudioAppRequest } from "./studio-app-data";

const REFRESH_MS = 30_000;

export function createStudioAnswers(request: StudioAppRequest, selected: () => string | null) {
  const { t } = useText();
  const mounted = createScopeGuard();
  const [counts, setCounts] = createSignal<Readonly<Record<string, number>>>({});
  const [locked, setLocked] = createSignal<Readonly<Record<string, boolean>>>({});
  const setCount = (agentId: string, count: number) => {
    if (mounted()) setCounts((known) => (known[agentId] === count ? known : { ...known, [agentId]: count }));
  };
  async function read(agentId: string, from: number): Promise<StudioAnswersPage> {
    const page = await request({ kind: "answers", agentId, from });
    if (page.kind !== "answers") throw new Error("Answers were not read.");
    setCount(agentId, page.total);
    return page;
  }
  async function count(agentId: string) {
    const overview = await request({ kind: "overview", agentId });
    if (overview.kind !== "overview" || !mounted()) return;
    setCount(agentId, overview.answers);
    const isLocked = !overview.canChange;
    setLocked((known) => (known[agentId] === isLocked ? known : { ...known, [agentId]: isLocked }));
  }
  function refresh(agentId: string) {
    void count(agentId).catch(() => undefined);
  }
  async function clear(agentId: string) {
    try {
      const result = await request({ kind: "clear-answers", agentId });
      if (result.kind !== "written") throw new Error("Answers were not deleted.");
      setCount(agentId, 0);
      return true;
    } catch {
      actionToast.error(t("app.error.actionFailed"));
      return false;
    }
  }
  const current = createMemo(selected);
  createEffect(current, (agentId) => {
    if (agentId) refresh(agentId);
  });
  onSettled(() => {
    const refreshShown = () => {
      const agentId = untrack(current);
      if (agentId) refresh(agentId);
    };
    const timer = setInterval(() => document.hasFocus() && refreshShown(), REFRESH_MS);
    window.addEventListener("focus", refreshShown);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refreshShown);
    };
  });
  return {
    count: (agentId: string | null) => counts()[agentId ?? ""] ?? 0,
    canChange: (agentId: string | null) => !locked()[agentId ?? ""],
    read,
    refresh,
    clear,
  };
}
