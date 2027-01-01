import { type Href, router } from "expo-router";
import type { MarketplaceListing } from "./marketplace-listings";

function listingHref(serverId: string, listing: MarketplaceListing): Href {
  if (listing.kind === "app" && listing.source === "connector")
    return { pathname: "/server-settings/connector", params: { serverId, id: listing.connector } };
  if (listing.kind === "app" && listing.source === "custom")
    return { pathname: "/server-settings/mcp-server", params: { serverId, mcpServerId: listing.server.id } };
  if (listing.kind === "skill" && listing.source === "library")
    return { pathname: "/marketplace-listing/agents", params: { serverId, skillId: listing.id, source: "library" } };
  return {
    pathname: "/marketplace-listing",
    params: { serverId, kind: listing.kind, id: listing.id, name: listing.name },
  };
}

export function openListing(serverId: string, listing: MarketplaceListing): void {
  router.push(listingHref(serverId, listing));
}

export function addCustomApp(serverId: string): void {
  router.push({ pathname: "/server-settings/mcp-server", params: { serverId } });
}
