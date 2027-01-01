import { useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { View } from "react-native";
import { useText } from "@/shared/lib/text";
import { ListingResults, LoadFailedLine } from "../components/listing-results";
import { MarketplacePage } from "../components/marketplace-page";
import { APP_GROUP_LABELS, isAppGroup } from "../model/app-groups";
import type { MarketplaceListing } from "../model/marketplace-listings";
import { openListing } from "../model/open-listing";
import { useMarketplaceCatalog, useMarketplaceInstalled } from "../model/use-marketplace";

const NO_LISTINGS: MarketplaceListing[] = [];

export function MarketplaceCategoryScreen() {
  const { t } = useText();
  const { serverId, category } = useLocalSearchParams<{ serverId: string; category: string }>();
  const group = isAppGroup(category) ? category : null;
  const kind = group ? "app" : category === "agents" ? "agent" : "skill";
  const catalog = useMarketplaceCatalog({ serverId, kind });
  const installed = useMarketplaceInstalled(serverId);
  const isInstalled = installed.installed;
  const { agents, apps, skills } = catalog;
  const listings = useMemo(() => {
    const found =
      kind === "agent"
        ? agents
        : kind === "skill"
          ? skills
          : apps.filter((app) => app.kind === "app" && app.group === group);
    return [...found].sort((left, right) => Number(isInstalled(right)) - Number(isInstalled(left)));
  }, [kind, group, agents, apps, skills, isInstalled]);
  const title = group
    ? t(APP_GROUP_LABELS[group])
    : t(kind === "agent" ? "mobile.marketplace.kind.agents" : "mobile.marketplace.kind.skills");
  return (
    <MarketplacePage title={title}>
      <View className="gap-6">
        <LoadFailedLine load={catalog} />
        <ListingResults
          catalog={catalog}
          listings={listings}
          librarySkills={kind === "skill" ? catalog.librarySkills : NO_LISTINGS}
          installed={installed}
          showKind={false}
          emptyText={null}
          onOpen={(listing) => openListing(serverId, listing)}
        />
      </View>
    </MarketplacePage>
  );
}
