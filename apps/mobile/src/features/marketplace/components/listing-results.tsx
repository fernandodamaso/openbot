import type { MobileTextKey } from "@openbot/i18n/mobile";
import { Button, Spinner } from "heroui-native";
import { View } from "react-native";
import { RetryLine } from "@/shared/components/states/state-views";
import { useText } from "@/shared/lib/text";
import type { MarketplaceListing } from "../model/marketplace-listings";
import type { MarketplaceCatalog, MarketplaceInstalled } from "../model/use-marketplace";
import { ListingRow, MarketplaceHeading, MarketplaceNote } from "./marketplace-parts";

function ListingRows({
  listings,
  installed,
  showKind,
  onOpen,
}: {
  listings: readonly MarketplaceListing[];
  installed: MarketplaceInstalled;
  showKind: boolean;
  onOpen: (listing: MarketplaceListing) => void;
}) {
  return listings.map((listing) => (
    <ListingRow
      key={`${listing.kind}:${listing.id}`}
      listing={listing}
      installed={installed.installed(listing)}
      showKind={showKind}
      onPress={() => onOpen(listing)}
    />
  ));
}

type LoadState = Pick<MarketplaceCatalog, "failed" | "retrying"> & { refetch: () => Promise<unknown> };

export function LoadFailedLine({
  load,
  message = "mobile.marketplace.loadFailed",
}: {
  load: LoadState;
  message?: MobileTextKey;
}) {
  const { t } = useText();
  return load.failed ? (
    <View className="px-5">
      <RetryLine message={t(message)} retrying={load.retrying} onRetry={() => void load.refetch()} />
    </View>
  ) : null;
}

export function ListingResults({
  catalog,
  listings,
  librarySkills,
  installed,
  showKind,
  heading = false,
  emptyText,
  onOpen,
}: {
  catalog: MarketplaceCatalog;
  listings: readonly MarketplaceListing[];
  librarySkills: readonly MarketplaceListing[];
  installed: MarketplaceInstalled;
  showKind: boolean;
  heading?: boolean;
  emptyText: string | null;
  onOpen: (listing: MarketplaceListing) => void;
}) {
  const { t } = useText();
  const { library } = catalog;
  const rows = { installed, showKind, onOpen };
  const empty = listings.length === 0 && librarySkills.length === 0;
  return (
    <View className="gap-6">
      {librarySkills.length > 0 ? (
        <View>
          <MarketplaceHeading title={t("mobile.marketplace.library.title")} />
          <ListingRows listings={librarySkills} {...rows} />
        </View>
      ) : null}
      {library.failed ? (
        <View className="px-5">
          <RetryLine
            message={t("mobile.marketplace.library.loadFailed")}
            retrying={library.retrying}
            onRetry={() => void library.refetch()}
          />
        </View>
      ) : null}
      {listings.length > 0 ? (
        <View>
          {heading || librarySkills.length > 0 ? (
            <MarketplaceHeading title={t("mobile.app.route.marketplace")} />
          ) : null}
          <ListingRows listings={listings} {...rows} />
        </View>
      ) : catalog.pending ? (
        <Spinner className="self-center" />
      ) : empty && emptyText && !library.failed && !catalog.failed ? (
        <MarketplaceNote>{emptyText}</MarketplaceNote>
      ) : null}
      {catalog.loadMoreFailed ? (
        <View className="px-5">
          <RetryLine
            message={t("mobile.marketplace.loadFailed")}
            retrying={catalog.loadingMore}
            onRetry={() => void catalog.loadMore()}
          />
        </View>
      ) : catalog.hasMore ? (
        <Button
          variant="secondary"
          className="self-center"
          isDisabled={catalog.loadingMore}
          onPress={() => void catalog.loadMore()}
        >
          <Button.Label>{t("mobile.marketplace.loadMore")}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}
