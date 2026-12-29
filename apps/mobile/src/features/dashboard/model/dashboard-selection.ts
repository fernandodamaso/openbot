import { router } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { z } from "zod";
import { create } from "zustand";
import { haptics } from "@/shared/lib/haptics";

const key = "openbot.mobile.dashboard-view.v1";
const MAX_SERVERS = 20;
const viewsSchema = z.array(z.tuple([z.string().min(1), z.string().min(1)]));

type SelectedViews = readonly (readonly [serverId: string, view: string])[];

function decode(raw: string | null): SelectedViews {
  try {
    const parsed = viewsSchema.safeParse(JSON.parse(raw ?? "[]"));
    return parsed.success ? parsed.data.slice(-MAX_SERVERS) : [];
  } catch {
    return [];
  }
}

function sameViews(left: SelectedViews, right: SelectedViews): boolean {
  return (
    left.length === right.length &&
    left.every(([server, view], index) => right[index]?.[0] === server && right[index]?.[1] === view)
  );
}

const useSelectedViews = create<{ views: SelectedViews }>(() => ({ views: [] }));
let hydrated = false;
let generation = 0;
let writeQueue: Promise<void> = Promise.resolve();
let pendingAddition = false;
const pendingOps: ((views: SelectedViews) => SelectedViews)[] = [];

function enqueueWrite(work: () => Promise<void>): void {
  writeQueue = writeQueue.then(work, work).catch(() => undefined);
}

function persist(views: SelectedViews, expected: number, deleteWhenEmpty = true): void {
  const serialized = views.length || !deleteWhenEmpty ? JSON.stringify(views) : null;
  enqueueWrite(async () => {
    if (generation !== expected) return;
    if (serialized !== null) await SecureStore.setItemAsync(key, serialized);
    else await SecureStore.deleteItemAsync(key);
  });
}

function finishHydration(saved: SelectedViews, expected: number, readFailed: boolean): void {
  if (generation !== expected) return;
  hydrated = true;
  let next = saved;
  const hadPending = pendingOps.length > 0;
  const hasAddition = pendingAddition;
  pendingAddition = false;
  for (const apply of pendingOps.splice(0)) next = apply(next);
  useSelectedViews.setState({ views: next });
  if (hadPending && (readFailed ? hasAddition : !sameViews(saved, next))) persist(next, expected);
}

const started = generation;
void SecureStore.getItemAsync(key).then(
  (raw) => finishHydration(decode(raw), started, false),
  () => finishHydration([], started, true),
);

export function useDashboardView(serverId: string): string | null {
  return useSelectedViews((state) => state.views.find(([server]) => server === serverId)?.[1] ?? null);
}

export function selectDashboardView(serverId: string, view: string | null): void {
  const transform = (current: SelectedViews): SelectedViews => {
    const rest = current.filter(([server]) => server !== serverId);
    return view === null ? rest : [...rest, [serverId, view] as const].slice(-MAX_SERVERS);
  };
  const views = transform(useSelectedViews.getState().views);
  useSelectedViews.setState({ views });
  if (!hydrated) {
    if (view !== null) pendingAddition = true;
    pendingOps.push(transform);
    return;
  }
  persist(views, generation, false);
}

function keepDashboardViews(test: (serverId: string) => boolean): void {
  const transform = (current: SelectedViews): SelectedViews => current.filter(([server]) => test(server));
  const { views } = useSelectedViews.getState();
  const kept = transform(views);
  if (!hydrated) {
    pendingOps.push(transform);
    if (kept.length !== views.length) useSelectedViews.setState({ views: kept });
    return;
  }
  if (kept.length === views.length) return;
  useSelectedViews.setState({ views: kept });
  persist(kept, generation);
}

export function forgetDashboardViews(serverIds: ReadonlySet<string>): void {
  keepDashboardViews((serverId) => !serverIds.has(serverId));
}

export function retainDashboardViews(serverIds: readonly string[]): void {
  const kept = new Set(serverIds);
  keepDashboardViews((serverId) => kept.has(serverId));
}

export function deleteDashboardViews(): void {
  generation += 1;
  hydrated = true;
  pendingAddition = false;
  pendingOps.length = 0;
  useSelectedViews.setState({ views: [] });
  enqueueWrite(() => SecureStore.deleteItemAsync(key));
}

export function leaveDashboardPage(serverId: string, pageId: string): void {
  const shown = useSelectedViews.getState().views.find(([server]) => server === serverId)?.[1];
  if (shown === pageId) selectDashboardView(serverId, null);
}

export function openDashboardPage(serverId: string, pageId: string): void {
  void haptics.selection();
  selectDashboardView(serverId, pageId);
  router.push({ pathname: "/server-dashboard", params: { serverId, pageId } });
}
