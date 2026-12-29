import type { OpenBotDesktopApi, PromptCacheTtl } from "@openbot/contracts/ipc";
import type { ProviderPromptCache } from "@openbot/ui/features/settings/ProviderSettingsPage";
import { useText } from "@openbot/ui/text";
import { createHostSetting } from "./host-setting-state";

export type HostPromptCacheTtlCalls = Pick<
  OpenBotDesktopApi["hostAdmin"],
  "getPromptCacheTtl" | "setPromptCacheTtl" | "getCacheExpiryCompaction" | "setCacheExpiryCompaction"
>;

export interface HostPromptCacheTtlOptions {
  calls?: HostPromptCacheTtlCalls;
}

export interface ProviderPromptCacheSource extends HostPromptCacheTtlOptions {
  serverId: string;
  appliesToPi: boolean;
  compaction: boolean;
}

export function createProviderPromptCache(
  source: () => ProviderPromptCacheSource | undefined,
  status: () => unknown,
): () => ProviderPromptCache | undefined {
  const { t } = useText();
  const calls = (): HostPromptCacheTtlCalls => source()?.calls ?? window.openbot.hostAdmin;
  const setting = createHostSetting<PromptCacheTtl, PromptCacheTtl>({
    serverId: () => source()?.serverId,
    status,
    read: async (serverId) => (await calls().getPromptCacheTtl(serverId)).ttl,
    save: (serverId) => {
      const host = calls();
      return async (ttl) => (await host.setPromptCacheTtl(ttl, serverId)).ttl;
    },
    loadFailed: () => t("provider.settings.promptCacheLoadFailed"),
  });
  const compactionSetting = createHostSetting<boolean, boolean>({
    serverId: () => (source()?.compaction ? source()?.serverId : undefined),
    status,
    read: async (serverId) => (await calls().getCacheExpiryCompaction(serverId)).enabled,
    save: (serverId) => {
      const host = calls();
      return async (enabled) => (await host.setCacheExpiryCompaction(enabled, serverId)).enabled;
    },
    loadFailed: () => t("provider.settings.cacheExpiryCompactionLoadFailed"),
    shows: (enabled) => enabled,
  });
  const cache: ProviderPromptCache = {
    get value() {
      return setting.state.value;
    },
    get appliesToPi() {
      return source()?.appliesToPi === true;
    },
    get pending() {
      return setting.state.pending;
    },
    get error() {
      return setting.state.error;
    },
    get compaction() {
      return source()?.compaction ? compactionSetting.control : undefined;
    },
    onChange: (ttl) => void setting.choose(ttl),
  };
  return () => (source() ? cache : undefined);
}
