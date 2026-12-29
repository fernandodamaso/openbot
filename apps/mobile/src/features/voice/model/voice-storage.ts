import * as SecureStore from "expo-secure-store";
import { phoneDataLocked } from "@/features/shortcuts/shortcuts-native";
import { inOrder } from "@/shared/lib/locked-keychain";
import { isIOS } from "@/shared/lib/platform";

const READABLE_WHILE_LOCKED: SecureStore.SecureStoreOptions = isIOS
  ? { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }
  : {};
const UNLOCK_CHECK_MS = 1_000;

const madeReadable = new Set<string>();

async function makeReadableWhileLocked(key: string, value: string): Promise<void> {
  if (!isIOS || madeReadable.has(key)) return;
  try {
    await SecureStore.setItemAsync(key, value, READABLE_WHILE_LOCKED);
    madeReadable.add(key);
  } catch {
    return;
  }
}

export function getItemAsync(key: string): Promise<string | null> {
  return inOrder(key, async () => {
    const value = await SecureStore.getItemAsync(key);
    if (value !== null) await makeReadableWhileLocked(key, value);
    return value;
  });
}

export async function getItemOnceReadable(key: string): Promise<string | null> {
  for (;;) {
    try {
      return await getItemAsync(key);
    } catch {
      if (!(await phoneDataLocked())) return getItemAsync(key);
    }
    await new Promise((resolve) => setTimeout(resolve, UNLOCK_CHECK_MS));
  }
}

export function setItemAsync(key: string, value: string): Promise<void> {
  return inOrder(key, () => SecureStore.setItemAsync(key, value, READABLE_WHILE_LOCKED));
}

export function deleteItemAsync(key: string): Promise<void> {
  return inOrder(key, () => SecureStore.deleteItemAsync(key));
}
