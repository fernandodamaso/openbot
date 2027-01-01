import { router, useLocalSearchParams } from "expo-router";
import { Spinner, Typography } from "heroui-native";
import { useCallback, useDeferredValue, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { HeaderAddAction } from "@/features/servers/components/header-add-action";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { showsOnline } from "@/features/workspace/model/server-status";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { typeScale } from "@/shared/lib/type-scale";
import { ChevronRight } from "@/shared/ui/icons";
import { AppFolder } from "../components/app-folder";
import { ListingResults, LoadFailedLine } from "../components/listing-results";
import { MarketplacePage } from "../components/marketplace-page";
import { ListingIcon, MarketplaceHeading, MarketplaceNote, PlainRow } from "../components/marketplace-parts";
import { MarketplaceSearchBar } from "../components/marketplace-search-bar";
import { YourAppRow, YourAppTile } from "../components/your-app-parts";
import { FOLDER_GAP, FOLDER_INSET, GRID_INSET, useAppGrid } from "../model/app-grid";
import { APP_GROUP_LABELS, APP_GROUPS } from "../model/app-groups";
import { findAppSettings } from "../model/app-settings-search";
import type { MarketplaceListing } from "../model/marketplace-listings";
import { addCustomApp, openListing } from "../model/open-listing";
import { type AppActions, useAppActions } from "../model/use-app-actions";
import {
  type MarketplaceCatalog,
  type MarketplaceInstalled,
  useMarketplaceCatalog,
  useMarketplaceInstalled,
  useYourApps,
  type YourApps,
} from "../model/use-marketplace";

const FIRST_FOLDER_ROWS = 2;

interface Folder {
  id: string;
  title: string;
  listings: MarketplaceListing[];
}

export function MarketplaceScreen() {
  const { t } = useText();
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const server = useMobileWorkspaceSelector((workspace) => workspace.servers.find((item) => item.id === serverId));
  const [query, setQuery] = useState("");
  const catalog = useMarketplaceCatalog({ serverId, query });
  const installed = useMarketplaceInstalled(serverId);
  const yours = useYourApps(serverId);
  const actions = useAppActions(serverId);
  const title = t("mobile.app.route.marketplace");
  if (!server)
    return (
      <MarketplacePage title={title}>
        <MarketplaceNote>{t("mobile.server.unavailable")}</MarketplaceNote>
      </MarketplacePage>
    );
  const offline = !showsOnline(server);
  const content = { serverId, catalog, installed, yours, actions };
  return (
    <>
      <HeaderAddAction
        label={t("mobile.marketplace.app.addCustom")}
        hidden={!yours.canManage}
        onPress={() => addCustomApp(serverId)}
      />
      <MarketplacePage
        title={title}
        searchBar={
          <MarketplaceSearchBar
            query={query}
            onQueryChange={setQuery}
            label={t("mobile.marketplace.search.label")}
            placeholder={t("mobile.server.connectors.whatsapp.title")}
          />
        }
      >
        <View className="gap-6">
          {offline ? <MarketplaceNote>{t("mobile.server.remoteDesktop.offline")}</MarketplaceNote> : null}
          {catalog.search ? <SearchResults {...content} /> : <Overview {...content} />}
        </View>
      </MarketplacePage>
    </>
  );
}

interface ContentProps {
  serverId: string;
  catalog: MarketplaceCatalog;
  installed: MarketplaceInstalled;
  yours: YourApps;
  actions: AppActions;
}

function SearchResults({ serverId, catalog, installed, yours, actions }: ContentProps) {
  const { t } = useText();
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const settings = findAppSettings(yours.apps, catalog.search, t);
  const matches = new Set(catalog.apps.map((app) => app.id));
  const own = yours.apps.filter((app) => matches.has(app.listing.id));
  const ownIds = new Set(own.map((app) => app.listing.id));
  const listings = [...catalog.agents, ...catalog.apps.filter((app) => !ownIds.has(app.id)), ...catalog.skills];
  const found = settings.length > 0 || own.length > 0;
  return (
    <View className="gap-6">
      <LoadFailedLine load={yours} message="mobile.marketplace.yours.loadFailed" />
      <LoadFailedLine load={catalog} />
      {settings.length > 0 ? (
        <View>
          <MarketplaceHeading title={t("mobile.app.route.settings")} />
          {settings.map(({ id, label, app }) => (
            <PlainRow
              key={id}
              icon={<ListingIcon listing={app.listing} />}
              title={label}
              detail={app.listing.name}
              trailing={<ChevronRight size={18} color={muted} style={MIRROR_IN_RTL} />}
              accessibilityLabel={`${label}, ${app.listing.name}`}
              onPress={() => {
                void haptics.impact("soft");
                actions.open(app);
              }}
            />
          ))}
        </View>
      ) : null}
      {own.length > 0 ? (
        <View>
          <MarketplaceHeading title={t("mobile.marketplace.yours.title")} />
          {own.map((app) => (
            <YourAppRow key={app.listing.id} app={app} actions={actions} />
          ))}
        </View>
      ) : null}
      <ListingResults
        catalog={catalog}
        listings={listings}
        librarySkills={catalog.librarySkills}
        installed={installed}
        showKind
        heading={found}
        emptyText={found ? null : t("mobile.marketplace.emptySearch")}
        onOpen={(listing) => openListing(serverId, listing)}
      />
    </View>
  );
}

function Overview({ serverId, catalog, installed, yours, actions }: ContentProps) {
  const { t } = useText();
  const { folderColumns, folderSize } = useAppGrid();
  const { agents, apps, skills, librarySkills } = catalog;
  const isInstalled = useDeferredValue(installed).installed;
  const folders = useMemo((): Folder[] => {
    const newFirst = (listings: readonly MarketplaceListing[]) =>
      [...listings].sort((left, right) => Number(isInstalled(left)) - Number(isInstalled(right)));
    const groups = APP_GROUPS.map(
      (group): Folder => ({
        id: group,
        title: t(APP_GROUP_LABELS[group]),
        listings: newFirst(apps.filter((app) => app.kind === "app" && app.group === group)),
      }),
    );
    return [
      { id: "agents", title: t("mobile.marketplace.kind.agents"), listings: newFirst(agents) },
      {
        id: "skills",
        title: t("mobile.marketplace.kind.skills"),
        listings: variedSkills(newFirst([...skills, ...librarySkills])),
      },
      ...groups,
    ].filter((folder) => folder.listings.length > 0);
  }, [agents, apps, skills, librarySkills, isInstalled, t]);
  const firstCount = folderColumns * FIRST_FOLDER_ROWS;
  const shownCount = useDeferredValue(folders.length, firstCount);
  const open = useCallback((listing: MarketplaceListing) => openListing(serverId, listing), [serverId]);
  const openAll = useCallback(
    (category: string) => router.push({ pathname: "/server-marketplace/category", params: { serverId, category } }),
    [serverId],
  );
  return (
    <View className="gap-6">
      <YourAppsGrid serverId={serverId} yours={yours} actions={actions} />
      <LoadFailedLine load={yours} message="mobile.marketplace.yours.loadFailed" />
      <LoadFailedLine load={catalog} />
      <View className="gap-3">
        <MarketplaceHeading title={t("mobile.marketplace.yours.addMore")} />
        <View
          className="flex-row flex-wrap"
          style={{ columnGap: FOLDER_GAP, rowGap: 14, paddingHorizontal: FOLDER_INSET }}
        >
          {folders.slice(0, shownCount).map((folder) => (
            <AppFolder
              key={folder.id}
              id={folder.id}
              title={folder.title}
              listings={folder.listings}
              size={folderSize}
              onOpen={open}
              onOpenAll={openAll}
            />
          ))}
        </View>
        {catalog.pending ? <Spinner className="self-center" /> : null}
      </View>
    </View>
  );
}

function variedSkills(skills: MarketplaceListing[]): MarketplaceListing[] {
  const seen = new Set<string | null>();
  const first = skills.filter(({ category }) => !seen.has(category) && seen.add(category));
  return [...first, ...skills.filter((skill) => !first.includes(skill))];
}

function YourAppsGrid({ serverId, yours, actions }: { serverId: string; yours: YourApps; actions: AppActions }) {
  const { t } = useText();
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const { tileWidth, limit } = useAppGrid();
  const { apps, needYou } = yours;
  if (apps.length === 0 && yours.loading) return <Spinner className="self-center" />;
  if (apps.length === 0)
    return yours.canManage && !yours.failed ? (
      <MarketplaceNote>{t("mobile.marketplace.yours.empty")}</MarketplaceNote>
    ) : null;
  return (
    <View>
      <View className="flex-row flex-wrap" style={{ rowGap: 12, paddingHorizontal: GRID_INSET }}>
        {apps.slice(0, limit).map((app) => (
          <View key={app.listing.id} style={{ width: tileWidth }}>
            <YourAppTile app={app} actions={actions} />
          </View>
        ))}
      </View>
      {apps.length > limit ? (
        <Pressable
          accessibilityRole="button"
          className="min-h-12 flex-row items-center justify-center gap-1.5 px-5"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          onPress={() => {
            void haptics.impact("soft");
            router.push({ pathname: "/server-marketplace/apps", params: { serverId } });
          }}
        >
          <Typography.Paragraph className="font-semibold" style={typeScale.body}>
            {t("mobile.marketplace.yours.all", { count: apps.length })}
          </Typography.Paragraph>
          {needYou > 0 ? (
            <Typography.Paragraph numberOfLines={1} className="shrink text-warning-text" style={typeScale.preview}>
              {t("mobile.workflow.drawer.needYou", { count: needYou })}
            </Typography.Paragraph>
          ) : null}
          <ChevronRight size={18} color={muted} style={MIRROR_IN_RTL} />
        </Pressable>
      ) : null}
    </View>
  );
}
