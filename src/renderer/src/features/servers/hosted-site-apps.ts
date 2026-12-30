import type { StudioShareInput, StudioShareResult } from "@openbot/contracts/game-studio";
import type { ServerSummary } from "@openbot/contracts/ipc";
import type { StudioAppInput, StudioAppResult } from "@openbot/contracts/studio-apps";
import type { StudioExploreHostInput, StudioExploreHostResult } from "@openbot/contracts/studio-explore";
import { sourceText } from "@openbot/i18n/source";
import type { HostedSiteApps } from "@openbot/ui/features/settings/stores/hosted-sites-store";
import { trackedExploreHost, trackedShare } from "../game-studio/game-studio-analytics";

interface HostedSiteAppCalls {
  share: (input: StudioShareInput) => Promise<StudioShareResult>;
  exploreHost: (input: StudioExploreHostInput) => Promise<StudioExploreHostResult>;
  app: (input: StudioAppInput) => Promise<StudioAppResult>;
}

export function createHostedSiteApps(
  firstAppId: () => string | undefined,
  remixes: boolean,
  serverKind: ServerSummary["kind"] | undefined,
  calls: HostedSiteAppCalls,
): HostedSiteApps {
  return {
    async statuses() {
      const agentId = firstAppId();
      if (!agentId) return [];
      const result = await calls.exploreHost({ kind: "statuses", agentId });
      if (result.kind !== "statuses") throw new Error(sourceText("error.team.requestFailed"));
      return result.items;
    },
    share: (kind, agentId) => trackedShare({ kind, agentId }, serverKind, () => calls.share({ kind, agentId })),
    exploreHost: (input) => trackedExploreHost(input, serverKind, () => calls.exploreHost(input)),
    remix: remixes
      ? async (agentId, allow) => {
          const result = await calls.app({ kind: "remix", agentId, allow });
          return result.kind === "remix" ? result.allowed : null;
        }
      : undefined,
  };
}
