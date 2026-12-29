import * as SecureStore from "expo-secure-store";
import { z } from "zod";
import { create } from "zustand";

const key = "openbot.mobile.app-suggestion-dismissals.v1";
const MAX_DISMISSALS = 20;

const dismissalsSchema = z.array(z.string().min(1));

function decode(raw: string | null): string[] | null {
  try {
    const parsed = dismissalsSchema.safeParse(JSON.parse(raw ?? "[]"));
    return parsed.success ? parsed.data.slice(-MAX_DISMISSALS) : [];
  } catch {
    return null;
  }
}

function applyChange(ids: readonly string[], messageId: string, dismissed: boolean): string[] {
  const rest = ids.filter((id) => id !== messageId);
  return dismissed ? [...rest, messageId].slice(-MAX_DISMISSALS) : rest;
}

export const useAppSuggestionDismissals = create<{ ids: readonly string[] }>(() => ({ ids: [] }));

let hydrated = false;
let storageReadable = false;
const pendingChanges = new Map<string, boolean>();

void SecureStore.getItemAsync(key)
  .then((raw) => {
    const saved = decode(raw);
    hydrated = true;
    storageReadable = saved !== null;
    let next = saved ?? [...useAppSuggestionDismissals.getState().ids];
    for (const [messageId, dismissed] of pendingChanges) next = applyChange(next, messageId, dismissed);
    const hadPending = pendingChanges.size > 0;
    pendingChanges.clear();
    useAppSuggestionDismissals.setState({ ids: next });
    if (hadPending && storageReadable) SecureStore.setItemAsync(key, JSON.stringify(next)).catch(() => undefined);
  })
  .catch(() => {
    hydrated = true;
    storageReadable = false;
    pendingChanges.clear();
  });

export function dismissAppSuggestion(messageId: string, dismissed: boolean): void {
  const ids = applyChange(useAppSuggestionDismissals.getState().ids, messageId, dismissed);
  useAppSuggestionDismissals.setState({ ids });
  if (!hydrated) {
    pendingChanges.delete(messageId);
    pendingChanges.set(messageId, dismissed);
    return;
  }
  if (!storageReadable) return;
  SecureStore.setItemAsync(key, JSON.stringify(ids)).catch(() => undefined);
}
