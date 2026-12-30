import {
  parseBuyHostedSiteSlots,
  parseHostedSiteList,
  parseHostedSiteSlotPurchaseResult,
  parseHostedSiteSummary,
} from "@openbot/contracts/hosted-sites";
import type { HostedSiteList, HostedSiteSlotPurchaseResult, HostedSiteSummary } from "@openbot/contracts/ipc";
import { HOSTED_SITES_CAPABILITY, HOSTED_SITES_ROUTES } from "@openbot/contracts/team-protocol/hosted-sites-v1";
import { STUDIO_EXPLORE_CAPABILITY } from "@openbot/contracts/team-protocol/studio-explore-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { HostedSiteDesktopService } from "../hosted-site-service";
import { acceptEmpty } from "../remote-host-decoding";
import type { RemoteServerManager } from "../remote-server-manager";
import { parseDeleteHostedSite, parseSetHostedSiteLiveBudget } from "./app-inputs";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

function decodeRemoteSiteList(value: unknown): HostedSiteList {
  const list = parseHostedSiteList(value);
  if (!list) throw new Error("The host returned an invalid site list.");
  return list;
}

function decodeRemoteSiteSummary(value: unknown): HostedSiteSummary {
  const site = parseHostedSiteSummary(value);
  if (!site) throw new Error("The host returned an invalid site summary.");
  return site;
}

function decodeRemoteSlotPurchase(value: unknown): HostedSiteSlotPurchaseResult {
  const result = parseHostedSiteSlotPurchaseResult(value);
  if (!result) throw new Error("The host returned an invalid slot purchase result.");
  return result;
}

type HostedSiteRemoteServers = Pick<RemoteServerManager, "request" | "supportsCapability">;

export interface HostedSiteIpcDependencies {
  hostedSites: HostedSiteDesktopService;
  remoteServers: HostedSiteRemoteServers;
}

export function hostedSiteIpcHandlers({
  hostedSites,
  remoteServers,
}: HostedSiteIpcDependencies): Pick<IpcGroupHandlers, "hostedSites"> {
  function requireRemoteSupport(serverId: string): void {
    if (!remoteServers.supportsCapability(serverId, HOSTED_SITES_CAPABILITY))
      throw new Error(sourceText("error.team.hostedSitesUnsupported"));
  }

  function requireRemoteBudgetSupport(serverId: string): void {
    if (
      !remoteServers.supportsCapability(serverId, HOSTED_SITES_CAPABILITY) ||
      !remoteServers.supportsCapability(serverId, STUDIO_EXPLORE_CAPABILITY)
    ) {
      throw new Error(sourceText("error.team.hostedSitesUnsupported"));
    }
  }

  return {
    hostedSites: {
      list: scopedQueryHandler({
        local: () => runCauseEffect(hostedSites.list()),
        remote: (serverId) => {
          requireRemoteSupport(serverId);
          return runCauseEffect(
            remoteServers.request(serverId, HOSTED_SITES_ROUTES.list, decodeRemoteSiteList, {
              method: "POST",
              body: {},
            }),
          );
        },
      }),
      delete: scopedHandler(parseDeleteHostedSite, {
        local: ({ siteId }) => runCauseEffect(hostedSites.delete(siteId)),
        remote: ({ siteId }, serverId) => {
          requireRemoteSupport(serverId);
          return runCauseEffect(
            remoteServers.request(serverId, HOSTED_SITES_ROUTES.remove, acceptEmpty, {
              method: "POST",
              body: { siteId },
            }),
          );
        },
      }),
      setLiveCreditCap: scopedHandler(parseSetHostedSiteLiveBudget, {
        local: ({ siteId, liveCreditCap }) => runCauseEffect(hostedSites.setLiveCreditCap(siteId, liveCreditCap)),
        remote: ({ siteId, liveCreditCap }, serverId) => {
          requireRemoteBudgetSupport(serverId);
          return runCauseEffect(
            remoteServers.request(serverId, HOSTED_SITES_ROUTES.liveBudget, decodeRemoteSiteSummary, {
              method: "POST",
              body: { siteId, liveCreditCap },
            }),
          );
        },
      }),
      buySiteSlots: scopedHandler(parseBuyHostedSiteSlots, {
        local: (input) => runCauseEffect(hostedSites.buySiteSlots(input)),
        remote: ({ slots, requestId }, serverId) => {
          requireRemoteBudgetSupport(serverId);
          return runCauseEffect(
            remoteServers.request(serverId, HOSTED_SITES_ROUTES.buySlots, decodeRemoteSlotPurchase, {
              method: "POST",
              body: { slots, requestId },
            }),
          );
        },
      }),
    },
  };
}
