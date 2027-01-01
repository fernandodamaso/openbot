import { useLocalSearchParams } from "expo-router";
import { Spinner } from "heroui-native";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { HeaderAddAction } from "@/features/servers/components/header-add-action";
import { useText } from "@/shared/lib/text";
import { LoadFailedLine } from "../components/listing-results";
import { MarketplacePage } from "../components/marketplace-page";
import { MarketplaceHeading, MarketplaceNote } from "../components/marketplace-parts";
import { MarketplaceSearchBar } from "../components/marketplace-search-bar";
import { YourAppRow } from "../components/your-app-parts";
import { APP_GROUP_LABELS } from "../model/app-groups";
import { addCustomApp } from "../model/open-listing";
import { useAppActions } from "../model/use-app-actions";
import { useYourApps } from "../model/use-marketplace";
import { appNeedsYou, type YourApp } from "../model/your-apps";

export function MarketplaceAppsScreen() {
  const { t } = useText();
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const yours = useYourApps(serverId);
  const actions = useAppActions(serverId);
  const [query, setQuery] = useState("");
  const { apps } = yours;
  const { needYou, connected } = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const found = apps
      .filter(({ listing }) =>
        [listing.name, listing.group ? t(APP_GROUP_LABELS[listing.group]) : ""].some((text) =>
          text.toLocaleLowerCase().includes(needle),
        ),
      )
      .sort((left, right) => left.listing.name.localeCompare(right.listing.name));
    return { needYou: found.filter(appNeedsYou), connected: found.filter((app) => !appNeedsYou(app)) };
  }, [apps, query, t]);
  const rows = (list: readonly YourApp[]) =>
    list.map((app) => <YourAppRow key={app.listing.id} app={app} actions={actions} />);
  return (
    <>
      <HeaderAddAction
        label={t("mobile.marketplace.app.addCustom")}
        hidden={!yours.canManage}
        onPress={() => addCustomApp(serverId)}
      />
      <MarketplacePage
        title={t("mobile.marketplace.yours.title")}
        searchBar={
          <MarketplaceSearchBar
            query={query}
            onQueryChange={setQuery}
            label={t("mobile.marketplace.yours.search")}
            placeholder={t("mobile.server.connectors.github.title")}
          />
        }
      >
        <View className="gap-6">
          <LoadFailedLine load={yours} message="mobile.marketplace.yours.loadFailed" />
          {needYou.length > 0 ? (
            <View>
              <MarketplaceHeading title={t("mobile.server.threads.section.needsYou")} />
              {rows(needYou)}
            </View>
          ) : null}
          {connected.length > 0 ? (
            <View>
              {needYou.length > 0 ? <MarketplaceHeading title={t("mobile.marketplace.app.connected")} /> : null}
              {rows(connected)}
            </View>
          ) : null}
          {yours.loading ? (
            <Spinner className="self-center" />
          ) : needYou.length + connected.length === 0 && !yours.failed ? (
            <MarketplaceNote>
              {t(query.trim() ? "mobile.marketplace.emptySearch" : "mobile.marketplace.yours.empty")}
            </MarketplaceNote>
          ) : null}
        </View>
      </MarketplacePage>
    </>
  );
}
