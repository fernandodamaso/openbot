import * as SecureStore from "expo-secure-store";
import { z } from "zod";
import { create } from "zustand";

const key = "openbot.mobile.marketplace-app-order.v1";
const MAX_FRONT_APPS = 12;
const MAX_SERVERS = 6;

const orderSchema = z.record(z.string(), z.array(z.string().min(1)));

type AppOrder = Readonly<Record<string, readonly string[]>>;
type OrderChange = (order: AppOrder) => AppOrder;

export const useMarketplaceAppOrder = create<{ order: AppOrder }>(() => ({ order: {} }));

let state: "loading" | "ready" | "unreadable" = "loading";
let generation = 0;
let writes: Promise<void> = Promise.resolve();
const pendingChanges: OrderChange[] = [];

function decode(raw: string | null): AppOrder {
  try {
    const parsed = orderSchema.safeParse(JSON.parse(raw ?? "{}"));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

function enqueueWrite(work: () => Promise<void>): void {
  writes = writes.then(work, work).catch(() => undefined);
}

function save(order: AppOrder): void {
  const expected = generation;
  const empty = Object.keys(order).length === 0;
  enqueueWrite(async () => {
    if (generation !== expected) return;
    if (empty) await SecureStore.deleteItemAsync(key);
    else await SecureStore.setItemAsync(key, JSON.stringify(order));
  });
}

function change(apply: OrderChange): void {
  const before = useMarketplaceAppOrder.getState().order;
  const order = apply(before);
  if (order !== before) useMarketplaceAppOrder.setState({ order });
  if (state === "loading") pendingChanges.push(apply);
  else if (state === "ready" && order !== before) save(order);
}

const started = generation;
void SecureStore.getItemAsync(key).then(
  (raw) => {
    if (generation !== started) return;
    state = "ready";
    const saved = decode(raw);
    const order = pendingChanges.splice(0).reduce((current, apply) => apply(current), saved);
    useMarketplaceAppOrder.setState({ order });
    if (order !== saved) save(order);
  },
  () => {
    if (generation !== started) return;
    state = "unreadable";
    pendingChanges.length = 0;
  },
);

export function moveAppToFront(serverId: string, appId: string): void {
  change((order) => {
    const front = [appId, ...(order[serverId] ?? []).filter((id) => id !== appId)].slice(0, MAX_FRONT_APPS);
    const others = Object.entries(order).filter(([id]) => id !== serverId);
    return Object.fromEntries([...others.slice(1 - MAX_SERVERS), [serverId, front]]);
  });
}

function keepAppOrders(test: (serverId: string) => boolean): void {
  change((order) => {
    const kept = Object.entries(order).filter(([serverId]) => test(serverId));
    return kept.length === Object.keys(order).length ? order : Object.fromEntries(kept);
  });
}

export function forgetMarketplaceAppOrders(serverIds: ReadonlySet<string>): void {
  keepAppOrders((serverId) => !serverIds.has(serverId));
}

export function retainMarketplaceAppOrders(serverIds: readonly string[]): void {
  const kept = new Set(serverIds);
  keepAppOrders((serverId) => kept.has(serverId));
}

export function deleteMarketplaceAppOrders(): void {
  generation += 1;
  state = "ready";
  pendingChanges.length = 0;
  useMarketplaceAppOrder.setState({ order: {} });
  enqueueWrite(() => SecureStore.deleteItemAsync(key));
}
