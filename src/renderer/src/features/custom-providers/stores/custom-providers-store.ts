import type {
  CustomProviderRestart,
  CustomProviderSummary,
  CustomProvidersDesktopApi,
  SaveCustomProviderInput,
  UnreadableCustomProvider,
  UpdateCustomProviderInput,
} from "@openbot/contracts/ipc";
import { currentText } from "@openbot/ui/text";
import { createStore } from "solid-js";
import { desktopAnalytics } from "../../../analytics";

interface CustomProvidersState {
  providers: CustomProviderSummary[];
  unreadable: UnreadableCustomProvider[];
}

async function tracked<T>(
  action: "custom_provider_saved" | "custom_provider_removed",
  run: () => Promise<T>,
): Promise<T> {
  try {
    const result = await run();
    desktopAnalytics.track("provider_action", { action, result: "succeeded" });
    return result;
  } catch (error) {
    desktopAnalytics.track("provider_action", {
      action,
      result: "failed",
      failure_code: action === "custom_provider_saved" ? "update_failed" : "delete_failed",
    });
    throw error;
  }
}

export function createCustomProvidersStore(api: () => CustomProvidersDesktopApi | undefined) {
  const [state, setState] = createStore<CustomProvidersState>({ providers: [], unreadable: [] });
  let listVersion = 0;
  let unreadableVersion = 0;

  function apply(providers: CustomProviderSummary[]): void {
    listVersion += 1;
    setState((current) => {
      current.providers = providers;
    });
  }

  function customProviders(): CustomProviderSummary[] {
    return state.providers;
  }

  function unreadableCustomProviders(): UnreadableCustomProvider[] {
    return state.unreadable;
  }

  function applyUnreadable(unreadable: UnreadableCustomProvider[]): void {
    unreadableVersion += 1;
    setState((current) => {
      current.unreadable = unreadable;
    });
  }

  async function refreshCustomProviders(): Promise<void> {
    const group = api();
    if (!group) return;
    const readVersion = ++listVersion;
    const unreadable = refreshUnreadable(group);
    const providers = await group.list();
    if (listVersion === readVersion) apply(providers);
    await unreadable;
  }

  async function refreshUnreadable(group: CustomProvidersDesktopApi): Promise<void> {
    const readVersion = ++unreadableVersion;
    const unreadable = await group.listUnreadable().catch(() => null);
    if (unreadable && unreadableVersion === readVersion) applyUnreadable(unreadable);
  }

  async function saveCustomProvider(input: SaveCustomProviderInput): Promise<CustomProviderRestart> {
    const group = api();
    if (!group) throw new Error(currentText().t("customProvider.saveUnavailable"));
    const result = await tracked("custom_provider_saved", () => group.save(input));
    apply(result.providers);
    return result.restart;
  }

  async function updateCustomProvider(input: UpdateCustomProviderInput): Promise<CustomProviderRestart> {
    const group = api();
    if (!group) throw new Error(currentText().t("customProvider.saveUnavailable"));
    const result = await tracked("custom_provider_saved", () => group.update(input));
    apply(result.providers);
    return result.restart;
  }

  async function deleteCustomProvider(id: string): Promise<CustomProviderRestart> {
    const group = api();
    if (!group) throw new Error(currentText().t("customProvider.removeUnavailable"));
    const result = await tracked("custom_provider_removed", () => group.delete({ id }));
    apply(result.providers);
    return result.restart;
  }

  async function removeUnreadableCustomProvider(key: string): Promise<void> {
    const group = api();
    if (!group) throw new Error(currentText().t("customProvider.removeUnavailable"));
    try {
      applyUnreadable(await tracked("custom_provider_removed", () => group.removeUnreadable({ key })));
      const readVersion = ++listVersion;
      const providers = await group.list().catch(() => null);
      if (providers && listVersion === readVersion) apply(providers);
    } catch (error) {
      await refreshUnreadable(group);
      throw error;
    }
  }

  return {
    customProviders,
    unreadableCustomProviders,
    removeUnreadableCustomProvider,
    refreshCustomProviders,
    saveCustomProvider,
    updateCustomProvider,
    deleteCustomProvider,
  };
}
